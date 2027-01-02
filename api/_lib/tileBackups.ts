import { builtAtOf, loadTiles, radiusWithinBudget, tilesAround, tilesInBox, type LonLatBox } from "./openfreemap.js";
import { boxCentre, nearestOnLine, readAreas, readBuildings, readLines, readPois, type TileLine } from "./tileReader.js";
import { areaTags } from "./propertySiteTiles.js";
import { metresBetween, ringAreaM2, type LonLat, type Ring } from "./geometry.js";
import type { OverpassElement } from "./overpass.js";

/*
  The four backups added 14 December 2026, read from OpenFreeMap's map tiles
  (api/_lib/tileReader.ts) when Overpass is down. Each returns what its route
  would have built from an Overpass answer, so the routes keep one way of
  counting, classifying and listing: elements in the Overpass shape for
  Nearby, Area evidence and Site and construction, footprints for 3D
  buildings.

  Ids are negative and made up here: tiles keep no OpenStreetMap id, and a
  negative one can never be mistaken for one. Every answer says it came from
  the tiles, how old they are, and the radius actually read, which is smaller
  than the one asked for where 25 tiles do not cover it.
*/

export interface TileElements {
  elements: OverpassElement[];
  /** When OpenFreeMap built the tiles from OpenStreetMap. */
  dataAsOf: string | null;
  /** The radius the tiles were read over. */
  radiusMeters: number;
}

const point = (at: LonLat) => ({ lat: at[1], lon: at[0] });

/** Places for Nearby: everything the poi layer holds within the radius. */
export async function nearbyFromTiles(lat: number, lon: number, radiusMeters: number): Promise<TileElements> {
  const radius = radiusWithinBudget(lat, lon, radiusMeters);
  const tiles = await loadTiles(tilesAround(lat, lon, radius));
  const elements: OverpassElement[] = readPois(tiles, [lon, lat], radius).map((p, i) => ({ type: "node", id: -(i + 1), ...point(p.at), tags: p.tags }));
  return { elements, dataAsOf: builtAtOf(tiles), radiusMeters: radius };
}

/**
 * Area evidence: buildings, places, land use and railways within the radius,
 * as classifyFeatures (api/_routes/gis.ts) counts them. A building is
 * counted when the middle of its outline is inside the circle.
 */
export async function evidenceFromTiles(lat: number, lon: number, radiusMeters: number): Promise<TileElements> {
  const radius = radiusWithinBudget(lat, lon, radiusMeters);
  const tiles = await loadTiles(tilesAround(lat, lon, radius));
  const centre: LonLat = [lon, lat];
  const elements: OverpassElement[] = [];
  const next = () => -(elements.length + 1);

  for (const b of readBuildings(tiles)) {
    const middle = boxCentre(b.outer);
    if (metresBetween(centre, middle) <= radius) elements.push({ type: "way", id: next(), center: point(middle), tags: { building: "yes" } });
  }
  for (const p of readPois(tiles, centre, radius)) {
    // A name alone says nothing about use.
    if (Object.keys(p.tags).some((k) => k !== "name")) elements.push({ type: "node", id: next(), ...point(p.at), tags: p.tags });
  }
  for (const a of readAreas(tiles, ["landuse", "park", "landcover"], centre, radius)) {
    const tags = areaTags(a.layer, a.props);
    if (tags) elements.push({ type: "way", id: next(), center: point(a.centre), tags });
  }
  for (const l of readLines(tiles, "transportation", centre, radius, (p) => p.class === "rail" || p.class === "transit")) {
    elements.push({ type: "way", id: next(), center: point(boxCentre(l.line)), tags: { railway: typeof l.props.subclass === "string" ? l.props.subclass : "rail" } });
  }
  return { elements, dataAsOf: builtAtOf(tiles), radiusMeters: radius };
}

/** OpenMapTiles' road class as the road kind the site panel lists; null for roads it does not list. */
export function roadKind(props: Record<string, unknown>): string | null {
  const cls = typeof props.class === "string" ? props.class : "";
  if (["motorway", "trunk", "primary", "secondary", "tertiary"].includes(cls)) return cls;
  // Unclassified roads, residential streets, living streets and plain roads: one class in the tiles.
  if (cls === "minor") return "minor";
  if (cls === "path" && props.subclass === "pedestrian") return "pedestrian";
  return null;
}

const BEING_BUILT = /^([a-z]+)_construction$/;

/** "primary_construction" -> "primary"; "minor_construction" -> "minor". */
function becoming(props: Record<string, unknown>): string | null {
  const m = typeof props.class === "string" ? BEING_BUILT.exec(props.class) : null;
  return m ? m[1]! : null;
}

const SAME_WORKS_M = 40;
const sameStretch = (a: TileLine, b: TileLine) =>
  nearestOnLine(a.nearest, b.line).distanceM <= SAME_WORKS_M || nearestOnLine(b.nearest, a.line).distanceM <= SAME_WORKS_M;

/**
 * Site and construction: named roads (not for the construction-only wider
 * search), roads being built, and brownfield land.
 *
 * Roads being built come from two layers: transportation_name has the named
 * ones, transportation every one without a name. A stretch found in both,
 * or cut in two by a tile edge, is listed once.
 *
 * What the tiles cannot show is listed by the route: building sites,
 * construction areas, greenfield land, railways being built and proposed
 * roads.
 */
export async function siteFromTiles(lat: number, lon: number, radiusMeters: number, constructionOnly: boolean): Promise<TileElements> {
  const radius = radiusWithinBudget(lat, lon, radiusMeters);
  const tiles = await loadTiles(tilesAround(lat, lon, radius));
  const centre: LonLat = [lon, lat];
  const elements: OverpassElement[] = [];
  const next = () => -(elements.length + 1);
  const named = (p: Record<string, unknown>) => typeof p.name === "string" && p.name.trim() !== "";

  if (!constructionOnly) {
    for (const road of readLines(tiles, "transportation_name", centre, radius, (p) => named(p) && roadKind(p) !== null)) {
      const tags: Record<string, string> = { highway: roadKind(road.props)!, name: String(road.props.name).trim() };
      if (typeof road.props.ref === "string" && road.props.ref) tags.ref = road.props.ref;
      elements.push({ type: "way", id: next(), center: point(road.nearest), tags });
    }
  }

  const works: TileLine[] = [];
  const namedWorks = readLines(tiles, "transportation_name", centre, radius, (p) => named(p) && becoming(p) !== null);
  for (const w of namedWorks) {
    if (works.some((kept) => kept.props.name === w.props.name && becoming(kept.props) === becoming(w.props) && sameStretch(kept, w))) continue;
    works.push(w);
  }
  for (const w of readLines(tiles, "transportation", centre, radius, (p) => becoming(p) !== null)) {
    if (works.some((kept) => becoming(kept.props) === becoming(w.props) && sameStretch(kept, w))) continue;
    works.push(w);
  }
  for (const w of works) {
    // The tiles' "minor" covers unclassified roads and residential streets alike.
    const kind = becoming(w.props)!;
    const tags: Record<string, string> = { highway: "construction", construction: kind === "minor" ? "minor_road" : kind };
    if (named(w.props)) tags.name = String(w.props.name).trim();
    elements.push({ type: "way", id: next(), center: point(w.nearest), tags });
  }

  for (const p of readPois(tiles, centre, radius)) {
    if (p.tags.landuse !== "brownfield") continue;
    elements.push({ type: "way", id: next(), center: point(p.at), tags: { landuse: "brownfield", ...(p.tags.name ? { name: p.tags.name } : {}) } });
  }
  return { elements, dataAsOf: builtAtOf(tiles), radiusMeters: radius };
}

export interface TileFootprint {
  /** Made up from the outline: the same building read for two map cells gets the same id. Never an OpenStreetMap id. */
  id: number;
  polygon: Array<[number, number]>;
  holes?: Array<Array<[number, number]>>;
  heightMeters: number;
  heightIsEstimated: boolean;
  /** A raised part's bottom, in metres. */
  baseMeters?: number;
  areaM2: number;
}

/** Tile-made ids start here, below every id the Overpass answers use (ways are positive, relation outlines down to about -2e9). */
const TILE_ID_OFFSET = 1e12;

const round6 = (ring: Ring): Array<[number, number]> => ring.map(([x, y]) => [Math.round(x * 1e6) / 1e6, Math.round(y * 1e6) / 1e6]);

/** FNV-1a over the rounded outline. */
function outlineId(ring: Array<[number, number]>): number {
  let hash = 0x811c9dc5;
  const s = ring.map(([x, y]) => `${x},${y}`).join(";");
  for (let i = 0; i < s.length; i++) {
    hash ^= s.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return -(TILE_ID_OFFSET + (hash >>> 0));
}

const overlaps = (ring: Ring, box: LonLatBox) => {
  let west = Infinity;
  let east = -Infinity;
  let south = Infinity;
  let north = -Infinity;
  for (const [x, y] of ring) {
    west = Math.min(west, x);
    east = Math.max(east, x);
    south = Math.min(south, y);
    north = Math.max(north, y);
  }
  return west <= box.east && east >= box.west && south <= box.north && north >= box.south;
};

/**
 * 3D buildings: every outline reaching into the box, with its height.
 *
 * A height of exactly 5 m is OpenMapTiles' stand-in for a building with no
 * height or floors mapped (one floor is 4 m, two 8 m), so those are marked
 * estimated, as the Overpass answer marks buildings without either.
 */
export async function buildingsFromTiles(box: LonLatBox): Promise<{ buildings: TileFootprint[]; dataAsOf: string | null }> {
  const tiles = await loadTiles(tilesInBox(box));
  const buildings = readBuildings(tiles, (outer) => overlaps(outer, box)).map((b): TileFootprint => {
    const polygon = round6(b.outer);
    const height = b.renderHeight ?? 5;
    return {
      id: outlineId(polygon),
      polygon,
      ...(b.holes.length ? { holes: b.holes.map(round6) } : {}),
      heightMeters: Math.max(1, height),
      heightIsEstimated: height === 5,
      // The bottom of a raised part, as the tiles carry it (the tiles already draw parts instead of their outlines).
      ...(b.renderMinHeight && b.renderMinHeight > 0 && b.renderMinHeight < height ? { baseMeters: b.renderMinHeight } : {}),
      areaM2: ringAreaM2(b.outer) - b.holes.reduce((sum, h) => sum + ringAreaM2(h), 0),
    };
  });
  return { buildings, dataAsOf: builtAtOf(tiles) };
}
