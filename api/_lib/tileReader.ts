import type { VectorTileFeature } from "@mapbox/vector-tile";
import { tileBox, type LoadedTile, type LonLatBox } from "./openfreemap.js";
import { distanceToRingM, metresBetween, pointInPolygon, type LonLat, type PolygonRings, type Ring } from "./geometry.js";

/*
  Reading OpenFreeMap's map tiles (api/_lib/openfreemap.ts) as OpenStreetMap
  data, for the backups that answer while Overpass is down (14 December 2026:
  every public Overpass server had failed this app since 7 December).

  The tiles use the OpenMapTiles layers, built by Planetiler. What they keep,
  checked against both projects' sources (openmaptiles/openmaptiles layers/
  and openmaptiles/planetiler-openmaptiles), and so what the backups can and
  cannot say:

  - poi: every place OpenMapTiles maps, at zoom 14 ("all POIs already need to
    be contained at z14"), with `class` and `subclass`. `subclass` is the
    OpenStreetMap value; the key is not kept, so poiTagsFromTile puts it back
    from the same lists OpenMapTiles maps. Not every shop type is in those
    lists, so shop counts read from tiles can be low.
  - building: each building's own outline, grouped into one feature with the
    others of the same height, with `render_height` (from height, else floors
    x 3.66 m, else 5 m) and `hide_3d` on outlines whose parts are drawn
    instead. No building type and no name.
  - landuse, landcover, park: areas, with the class.
  - transportation: roads and railways, including roads being built
    (`*_construction`). No names; transportation_name has those.
  - Not kept at all: building sites (building=construction), construction
    areas, greenfield land, railways being built, proposed roads, and every
    OpenStreetMap id. The backups say so where it matters.

  Tiles overlap their neighbours by a narrow buffer, so a place near an edge
  is in two tiles. Points and buildings are read only from the tile they
  belong to; areas cut by a tile edge are joined back up.
*/

export const TILES_SOURCE = "OpenStreetMap / OpenFreeMap map tiles (backup while Overpass is down)";

export function* featuresOf(tile: LoadedTile, layer: string): Generator<VectorTileFeature> {
  const l = tile.tile.layers[layer];
  if (!l) return;
  for (let i = 0; i < l.length; i++) yield l.feature(i);
}

/** West and north edges belong to the tile, east and south to the next one. */
export function inBox(pt: LonLat, box: LonLatBox): boolean {
  return pt[0] >= box.west && pt[0] < box.east && pt[1] <= box.north && pt[1] > box.south;
}

export function pointOf(feature: VectorTileFeature, t: LoadedTile): LonLat | null {
  if (feature.type !== 1) return null;
  const g = feature.toGeoJSON(t.x, t.y, t.zoom).geometry;
  if (g.type === "Point") return g.coordinates as LonLat;
  if (g.type === "MultiPoint" && g.coordinates.length) return g.coordinates[0] as LonLat;
  return null;
}

export function polygonsOf(feature: VectorTileFeature, t: LoadedTile): PolygonRings[] {
  if (feature.type !== 3) return [];
  const g = feature.toGeoJSON(t.x, t.y, t.zoom).geometry;
  const polygons = g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : [];
  return polygons
    .filter((rings) => rings.length && rings[0]!.length >= 4)
    .map((rings) => ({ outer: rings[0] as LonLat[], holes: rings.slice(1) as LonLat[][] }));
}

export function linesOf(feature: VectorTileFeature, t: LoadedTile): LonLat[][] {
  if (feature.type !== 2) return [];
  const g = feature.toGeoJSON(t.x, t.y, t.zoom).geometry;
  const lines = g.type === "LineString" ? [g.coordinates] : g.type === "MultiLineString" ? g.coordinates : [];
  return (lines as LonLat[][]).filter((line) => line.length >= 2);
}

/**
 * A ring cut to a box (Sutherland-Hodgman). Null when nothing of it is left.
 * Used to cut a building or an area back to its own tile, so the two halves
 * of one cut by a tile edge meet at the edge instead of overlapping.
 */
export function clipRing(ring: Ring, box: LonLatBox): Ring | null {
  const open = ring.length > 1 && ring[0]![0] === ring[ring.length - 1]![0] && ring[0]![1] === ring[ring.length - 1]![1] ? ring.slice(0, -1) : ring;
  if (open.every((p) => p[0] >= box.west && p[0] <= box.east && p[1] >= box.south && p[1] <= box.north)) {
    return open.length >= 3 ? [...open, open[0]!] : null;
  }
  const atX = (a: LonLat, b: LonLat, x: number): LonLat => [x, a[1] + ((b[1] - a[1]) * (x - a[0])) / (b[0] - a[0])];
  const atY = (a: LonLat, b: LonLat, y: number): LonLat => [a[0] + ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]), y];
  const edges: Array<[(p: LonLat) => boolean, (a: LonLat, b: LonLat) => LonLat]> = [
    [(p) => p[0] >= box.west, (a, b) => atX(a, b, box.west)],
    [(p) => p[0] <= box.east, (a, b) => atX(a, b, box.east)],
    [(p) => p[1] >= box.south, (a, b) => atY(a, b, box.south)],
    [(p) => p[1] <= box.north, (a, b) => atY(a, b, box.north)],
  ];
  let points = open;
  for (const [inside, cross] of edges) {
    if (points.length === 0) break;
    const kept: LonLat[] = [];
    for (let i = 0; i < points.length; i++) {
      const here = points[i]!;
      const before = points[(i + points.length - 1) % points.length]!;
      if (inside(here)) {
        if (!inside(before)) kept.push(cross(before, here));
        kept.push(here);
      } else if (inside(before)) {
        kept.push(cross(before, here));
      }
    }
    points = kept;
  }
  return points.length >= 3 ? [...points, points[0]!] : null;
}

/** The middle of a ring's bounding box: what Overpass's `out center` gives for a way. */
export function boxCentre(points: LonLat[]): LonLat {
  let west = Infinity;
  let east = -Infinity;
  let south = Infinity;
  let north = -Infinity;
  for (const [lon, lat] of points) {
    west = Math.min(west, lon);
    east = Math.max(east, lon);
    south = Math.min(south, lat);
    north = Math.max(north, lat);
  }
  return [(west + east) / 2, (south + north) / 2];
}

/** The nearest point of a line to a point, and how far it is. */
export function nearestOnLine(pt: LonLat, line: LonLat[]): { at: LonLat; distanceM: number } {
  const cos = Math.cos((pt[1] * Math.PI) / 180);
  let best: { at: LonLat; distanceM: number } = { at: line[0]!, distanceM: metresBetween(pt, line[0]!) };
  for (let i = 0; i < line.length - 1; i++) {
    const a = line[i]!;
    const b = line[i + 1]!;
    const dx = (b[0] - a[0]) * cos;
    const dy = b[1] - a[1];
    const lengthSquared = dx * dx + dy * dy;
    const t = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1, (((pt[0] - a[0]) * cos) * dx + (pt[1] - a[1]) * dy) / lengthSquared));
    const at: LonLat = [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
    const d = metresBetween(pt, at);
    if (d < best.distanceM) best = { at, distanceM: d };
  }
  return best;
}

const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 120) : undefined);
const words = (list: string) => new Set(list.split(" "));

/*
  The OpenStreetMap values OpenMapTiles puts in the poi layer, by key, as
  listed in its layers/poi/mapping.yaml. A value under two keys goes to the
  first that fits below (university and taxi: amenity; charity: shop).
*/
const AMENITY = words(
  "arts_centre atm bank bar bbq bicycle_parking bicycle_rental biergarten bus_station cafe charging_station cinema clinic college community_centre courthouse dentist doctors drinking_water fast_food ferry_terminal fire_station food_court fountain fuel grave_yard hospital ice_cream kindergarten library marketplace motorcycle_parking nightclub nursing_home parking pharmacy place_of_worship police parcel_locker post_box post_office prison pub public_building recycling restaurant school shelter swimming_pool taxi telephone theatre toilets townhall university veterinary waste_basket"
);
const TOURISM = words("alpine_hut aquarium artwork attraction bed_and_breakfast camp_site caravan_site chalet gallery guest_house hostel hotel information motel museum picnic_site theme_park viewpoint zoo");
const LEISURE = words("dog_park escape_game garden golf_course ice_rink hackerspace marina miniature_golf park pitch playground sports_centre stadium swimming_area water_park");
const HISTORIC = words("monument castle ruins");
const BARRIER = words("bollard border_control cycle_barrier gate lift_gate sally_port stile toll_booth");
const LANDUSE = words("basin brownfield cemetery reservoir winter_sports");
const ZOO = words("enclosure petting_zoo aviary wildlife_park birds safari_park butterfly falconry reptile terrarium");
const SHOP = words(
  "accessories alcohol antiques art bag bakery beauty bed beverages bicycle boat books boutique butcher camera car car_repair car_parts carpet charity chemist chocolate clothes coffee computer confectionery convenience copyshop cosmetics deli delicatessen department_store doityourself dry_cleaning electronics erotic fabric farm florist frozen_food furniture garden_centre general gift greengrocer hairdresser hardware hearing_aids hifi interior_decoration jewelry kiosk lamps laundry locksmith mall massage mobile_phone motorcycle music musical_instrument newsagent optician outdoor paint perfume perfumery pet photo seafood second_hand shoes sports stationery supermarket tailor tattoo tea ticket tobacco toys travel_agency video video_games watches weapons wholesale wine"
);
const OFFICE = words(
  "accountant advertising_agency architect association bail_bond_agent company construction_company consulting cooperative courier coworking diplomatic educational_institution employment_agency energy_supplier engineer estate_agent financial financial_advisor forestry foundation geodesist government graphic_design guide harbour_master health_insurance insurance interior_design it lawyer logistics marketing moving_company newspaper ngo notary physician political_party private_investigator property_management publisher quango religion research security surveyor tax_advisor telecommunication therapist translator travel_agent tutoring union water_utility web_design wedding_planner"
);
const SPORT = words(
  "american_football archery athletics australian_football badminton baseball basketball beachvolleyball billiards bmx boules bowls boxing canadian_football canoe chess climbing climbing_adventure cricket cricket_nets croquet curling cycling disc_golf diving dog_racing equestrian fatsal field_hockey free_flying gaelic_games golf gymnastics handball hockey horse_racing horseshoes ice_hockey ice_stock judo karting korfball long_jump model_aerodrome motocross motor multi netball orienteering paddle_tennis paintball paragliding pelota racquet rc_car rowing rugby rugby_league rugby_union running sailing scuba_diving shooting shooting_range skateboard skating skiing soccer surfing swimming table_soccer table_tennis team_handball tennis toboggan volleyball water_ski yoga"
);

/**
 * A place from the tiles' poi layer as OpenStreetMap tags.
 *
 * Planetiler rewrites three subclasses, so the class decides those: a
 * place of worship carries its religion, a pitch its sport, an information
 * point its kind. A metro station (railway=station with station=subway) is
 * subclass "subway". Anything not on OpenMapTiles' lists gets no key rather
 * than a guessed one: it used to become a shop, so a Hindu temple near a
 * building read as "a hindu shop".
 */
export function poiTagsFromTile(props: Record<string, unknown>): Record<string, string> {
  const cls = text(props.class) ?? "";
  const sub = text(props.subclass) ?? cls;
  const tags: Record<string, string> = {};
  if (cls === "railway" && (sub === "station" || sub === "subway")) {
    tags.railway = "station";
    if (sub === "subway") tags.station = "subway";
  } else if (cls === "railway" || cls === "entrance") tags.railway = sub;
  else if (cls === "aerialway") tags.aerialway = "station";
  else if (cls === "place_of_worship") {
    tags.amenity = "place_of_worship";
    if (sub && sub !== "place_of_worship") tags.religion = sub;
  } else if (cls === "pitch") {
    tags.leisure = "pitch";
    if (sub && sub !== "pitch") tags.sport = sub;
  } else if (cls === "information") {
    tags.tourism = "information";
    if (sub && sub !== "information") tags.information = sub;
  } else if (cls === "office" && OFFICE.has(sub)) tags.office = sub;
  else if (sub === "bus_stop") tags.highway = "bus_stop";
  else if (sub === "dormitory") tags.building = "dormitory";
  else if (sub === "dock") tags.waterway = "dock";
  else if (AMENITY.has(sub)) tags.amenity = sub;
  else if (TOURISM.has(sub)) tags.tourism = sub;
  else if (LEISURE.has(sub)) tags.leisure = sub;
  else if (HISTORIC.has(sub)) tags.historic = sub;
  else if (BARRIER.has(sub)) tags.barrier = sub;
  else if (LANDUSE.has(sub)) tags.landuse = sub;
  else if (ZOO.has(sub)) tags.zoo = sub;
  else if (SHOP.has(sub) || cls === "shop") tags.shop = sub;
  else if (OFFICE.has(sub)) tags.office = sub;
  else if (SPORT.has(sub)) tags.sport = sub;
  const name = text(props["name:en"]) ?? text(props.name);
  if (name) tags.name = name;
  return tags;
}

export interface TilePoi {
  at: LonLat;
  tags: Record<string, string>;
  distanceM: number;
}

/** Places within a radius, nearest first, each once. */
export function readPois(tiles: LoadedTile[], centre: LonLat, radiusM: number): TilePoi[] {
  const found: TilePoi[] = [];
  for (const t of tiles) {
    const box = tileBox(t, t.zoom);
    for (const f of featuresOf(t, "poi")) {
      const at = pointOf(f, t);
      if (!at || !inBox(at, box)) continue;
      const distanceM = metresBetween(centre, at);
      if (distanceM > radiusM) continue;
      found.push({ at, tags: poiTagsFromTile(f.properties), distanceM });
    }
  }
  return found.sort((a, b) => a.distanceM - b.distanceM);
}

export interface TileBuilding {
  outer: Ring;
  holes: Ring[];
  /** Metres: the height, else floors x 3.66, else 5 (OpenMapTiles' rule). */
  renderHeight: number | null;
  renderMinHeight: number | null;
}

const number = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** Building outlines, each cut back to its own tile, without outlines whose parts are drawn instead. */
export function readBuildings(tiles: LoadedTile[], keep: (outer: Ring) => boolean = () => true): TileBuilding[] {
  const found: TileBuilding[] = [];
  for (const t of tiles) {
    const box = tileBox(t, t.zoom);
    for (const f of featuresOf(t, "building")) {
      if (f.properties.hide_3d === true || f.properties.hide_3d === "true") continue;
      for (const polygon of polygonsOf(f, t)) {
        const outer = clipRing(polygon.outer, box);
        if (!outer || !keep(outer)) continue;
        const holes = polygon.holes.map((h) => clipRing(h, box)).filter((h): h is Ring => h !== null);
        found.push({ outer, holes, renderHeight: number(f.properties.render_height), renderMinHeight: number(f.properties.render_min_height) });
      }
    }
  }
  return found;
}

export interface TileArea {
  layer: string;
  props: Record<string, unknown>;
  /** The middle of the area's bounding box, as Overpass reports it. */
  centre: LonLat;
  containsPoint: boolean;
  distanceM: number;
}

/**
 * Areas from these layers within a radius, an area cut by tile edges counted
 * once: the pieces are cut to their own tiles, and pieces with the same
 * properties that meet along a tile edge are joined.
 */
export function readAreas(tiles: LoadedTile[], layers: string[], centre: LonLat, radiusM: number): TileArea[] {
  interface Piece {
    layer: string;
    props: Record<string, unknown>;
    key: string;
    box: LonLatBox;
    rings: PolygonRings[];
    /** Stretches of the tile's edges this piece runs along: "x=78.75" -> [[17.38, 17.39]]. */
    edges: Map<string, Array<[number, number]>>;
  }
  const pieces: Piece[] = [];
  for (const t of tiles) {
    const box = tileBox(t, t.zoom);
    for (const layer of layers) {
      for (const f of featuresOf(t, layer)) {
        const props = f.properties as Record<string, unknown>;
        const key = `${layer}|${JSON.stringify(props)}`;
        for (const polygon of polygonsOf(f, t)) {
          const outer = clipRing(polygon.outer, box);
          if (!outer) continue;
          const holes = polygon.holes.map((h) => clipRing(h, box)).filter((h): h is Ring => h !== null);
          const edges = new Map<string, Array<[number, number]>>();
          for (let i = 0; i < outer.length - 1; i++) {
            const a = outer[i]!;
            const b = outer[i + 1]!;
            for (const x of [box.west, box.east]) {
              if (a[0] === x && b[0] === x) edges.set(`x=${x}`, [...(edges.get(`x=${x}`) ?? []), [Math.min(a[1], b[1]), Math.max(a[1], b[1])]]);
            }
            for (const y of [box.south, box.north]) {
              if (a[1] === y && b[1] === y) edges.set(`y=${y}`, [...(edges.get(`y=${y}`) ?? []), [Math.min(a[0], b[0]), Math.max(a[0], b[0])]]);
            }
          }
          pieces.push({ layer, props, key, box, rings: [{ outer, holes }], edges });
        }
      }
    }
  }

  // Join pieces of one area: same properties, and both run along the same tile edge over an overlapping stretch.
  const parent = pieces.map((_, i) => i);
  const root = (i: number): number => (parent[i] === i ? i : (parent[i] = root(parent[i]!)));
  const sameProps = new Map<string, number[]>();
  pieces.forEach((p, i) => {
    if (p.edges.size) sameProps.set(p.key, [...(sameProps.get(p.key) ?? []), i]);
  });
  for (const group of sameProps.values()) {
    for (let gi = 0; gi < group.length; gi++) {
      for (let gj = gi + 1; gj < group.length; gj++) {
        const a = pieces[group[gi]!]!;
        const b = pieces[group[gj]!]!;
        if (a.box === b.box) continue;
        const touching = [...a.edges].some(([line, spans]) =>
          (b.edges.get(line) ?? []).some(([lo, hi]) => spans.some(([lo2, hi2]) => Math.min(hi, hi2) - Math.max(lo, lo2) > 0))
        );
        if (touching) parent[root(group[gj]!)] = root(group[gi]!);
      }
    }
  }
  const groups = new Map<number, Piece[]>();
  pieces.forEach((p, i) => groups.set(root(i), [...(groups.get(root(i)) ?? []), p]));

  const found: TileArea[] = [];
  for (const group of groups.values()) {
    const rings = group.flatMap((p) => p.rings);
    const containsPoint = rings.some((r) => pointInPolygon(centre, r));
    const distanceM = containsPoint ? 0 : Math.min(...rings.map((r) => distanceToRingM(centre, r.outer)));
    if (distanceM > radiusM) continue;
    found.push({ layer: group[0]!.layer, props: group[0]!.props, centre: boxCentre(rings.flatMap((r) => r.outer)), containsPoint, distanceM });
  }
  return found.sort((a, b) => a.distanceM - b.distanceM);
}

export interface TileLine {
  props: Record<string, unknown>;
  line: LonLat[];
  /** The line's nearest point to the centre, and how far it is. */
  nearest: LonLat;
  distanceM: number;
}

/** Lines in a layer within a radius, nearest first. A line crossing tiles comes once per tile. */
export function readLines(tiles: LoadedTile[], layer: string, centre: LonLat, radiusM: number, accept: (props: Record<string, unknown>) => boolean): TileLine[] {
  const found: TileLine[] = [];
  for (const t of tiles) {
    for (const f of featuresOf(t, layer)) {
      const props = f.properties as Record<string, unknown>;
      if (!accept(props)) continue;
      for (const line of linesOf(f, t)) {
        const near = nearestOnLine(centre, line);
        if (near.distanceM <= radiusM) found.push({ props, line, nearest: near.at, distanceM: near.distanceM });
      }
    }
  }
  return found.sort((a, b) => a.distanceM - b.distanceM);
}
