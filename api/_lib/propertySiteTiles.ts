import { loadTile, tilesAround, type LoadedTile } from "./openfreemap.js";
import { distanceToRingM, metresBetween, pointInPolygon, type LonLat } from "./geometry.js";
import { NEARBY_PLACES_MAX, NEXT_TO_M, areaRank } from "./propertySite.js";
import { TILES_SOURCE, featuresOf, poiTagsFromTile, pointOf, polygonsOf } from "./tileReader.js";
import type { PropertySite, SiteFeature } from "../../src/types/gis.js";
import { TILES_HEIGHT_TAG } from "../../src/lib/buildingHeight.js";

/*
  The property lookup's second backup (9 December 2026), read from
  OpenFreeMap's map tiles (api/_lib/openfreemap.ts) when Overpass is down and
  Nominatim knows nothing at the point: whether a building is drawn there,
  the land use around it, and the named places nearby.

  Tiles keep neither a building's type nor any OpenStreetMap id, and not
  which business is in which building, so the building is "a building"
  (building=yes), with no size, and nothing is read as inside it. Ids are 0
  for everything read here: the classifier then names "map tiles" as the
  source rather than an OpenStreetMap object, and the links open the map at
  the spot.
*/

export const TILES_SITE_SOURCE = TILES_SOURCE;
/** How far the nearby places are looked for, and so which neighbouring tiles are read. */
export const TILES_NEARBY_RADIUS_M = 150;

const at = (lat: number, lon: number, zoom: number) =>
  `https://www.openstreetmap.org/?mlat=${lat.toFixed(6)}&mlon=${lon.toFixed(6)}#map=${zoom}/${lat.toFixed(6)}/${lon.toFixed(6)}`;

const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 120) : undefined);

/** A place from the tiles' poi layer, as OpenStreetMap tags (see poiTagsFromTile). */
export function poiTags(props: Record<string, unknown>): Record<string, string> {
  return poiTagsFromTile(props);
}

const LANDUSE_AS: Record<string, [string, string]> = {
  school: ["amenity", "school"],
  university: ["amenity", "university"],
  kindergarten: ["amenity", "kindergarten"],
  college: ["amenity", "college"],
  library: ["amenity", "library"],
  hospital: ["amenity", "hospital"],
  bus_station: ["amenity", "bus_station"],
  stadium: ["leisure", "stadium"],
  pitch: ["leisure", "pitch"],
  playground: ["leisure", "playground"],
  track: ["leisure", "track"],
  theme_park: ["tourism", "theme_park"],
  zoo: ["tourism", "zoo"],
  dam: ["waterway", "dam"],
};
// Place areas, not land use: they say which neighbourhood, not what it is used for.
const NOT_LAND_USE = new Set(["suburb", "quarter", "neighbourhood"]);
const LANDCOVER_LEISURE = new Set(["park", "garden", "golf_course", "recreation_ground", "village_green", "playground"]);
const LANDCOVER_LANDUSE = new Set(["farmland", "farmyard", "orchard", "vineyard", "meadow", "forest", "grass", "allotments", "plant_nursery", "cemetery"]);

/** An area from the landuse, landcover or park layer, as OpenStreetMap tags; null when it says nothing about use. */
export function areaTags(layer: string, props: Record<string, unknown>): Record<string, string> | null {
  const cls = text(props.class);
  const sub = text(props.subclass);
  const tags: Record<string, string> = {};
  if (layer === "landuse") {
    if (!cls || NOT_LAND_USE.has(cls)) return null;
    const [key, value] = LANDUSE_AS[cls] ?? ["landuse", cls];
    tags[key] = value;
  } else if (layer === "landcover") {
    const value = sub ?? cls;
    if (!value) return null;
    tags[LANDCOVER_LEISURE.has(value) ? "leisure" : LANDCOVER_LANDUSE.has(value) ? "landuse" : "natural"] = value;
  } else if (layer === "park") {
    if (!cls) return null;
    if (cls === "nature_reserve") tags.leisure = "nature_reserve";
    else tags.boundary = cls;
  } else return null;
  const name = text(props["name:en"]) ?? text(props.name);
  if (name) tags.name = name;
  return tags;
}

/**
 * A building's height in the tiles, or null for OpenMapTiles' stand-in of
 * exactly 5 m, which means no height or floors are mapped (see
 * buildingsFromTiles in tileBackups.ts).
 */
export function tileHeight(renderHeight: unknown): number | null {
  const h = typeof renderHeight === "number" ? renderHeight : Number(renderHeight);
  return Number.isFinite(h) && h > 0 && h !== 5 && h < 1000 ? h : null;
}

/** What the tiles say is at the point, or null when they show nothing the classifier can use. */
export function siteFromTiles(tiles: LoadedTile[], point: { lat: number; lon: number }, fetchedAt: string): PropertySite | null {
  const pt: LonLat = [point.lon, point.lat];

  // The building: one whose (merged) outline holds the point, or the nearest within NEXT_TO_M of it.
  let building: { containsPoint: boolean; distance: number; height: number | null } | null = null;
  search: for (const t of tiles) {
    for (const f of featuresOf(t, "building")) {
      const height = tileHeight(f.properties.render_height);
      for (const polygon of polygonsOf(f, t)) {
        if (pointInPolygon(pt, polygon)) {
          building = { containsPoint: true, distance: 0, height };
          break search;
        }
        const d = distanceToRingM(pt, polygon.outer);
        if (d <= NEXT_TO_M && (!building || d < building.distance)) building = { containsPoint: false, distance: Math.round(d), height };
      }
    }
  }

  const areaSeen = new Set<string>();
  const areas: SiteFeature[] = [];
  for (const t of tiles) {
    for (const layer of ["landuse", "park", "landcover"]) {
      for (const f of featuresOf(t, layer)) {
        if (!polygonsOf(f, t).some((p) => pointInPolygon(pt, p))) continue;
        const tags = areaTags(layer, f.properties);
        const key = JSON.stringify(tags);
        if (!tags || areaSeen.has(key)) continue;
        areaSeen.add(key);
        areas.push({ osmType: "way", id: 0, url: at(point.lat, point.lon, 17), tags });
      }
    }
  }
  areas.sort((a, b) => areaRank(a.tags) - areaRank(b.tags));

  // Named places nearby, or shops, offices and clinics without a name: context only, never "inside the building".
  const placeSeen = new Set<string>();
  const nearby: Array<SiteFeature & { distanceMeters: number }> = [];
  for (const t of tiles) {
    for (const f of featuresOf(t, "poi")) {
      const where = pointOf(f, t);
      if (!where) continue;
      const d = metresBetween(pt, where);
      if (d > TILES_NEARBY_RADIUS_M) continue;
      const tags = poiTags(f.properties);
      if (!(tags.name || tags.shop || tags.office || tags.craft || tags.healthcare)) continue;
      // Tiles overlap at their edges, so the same place can come twice.
      const key = `${tags.name ?? ""}|${where[0].toFixed(5)}|${where[1].toFixed(5)}`;
      if (placeSeen.has(key)) continue;
      placeSeen.add(key);
      nearby.push({ osmType: "node", id: 0, url: at(where[1], where[0], 19), tags, distanceMeters: Math.round(d) });
    }
  }
  nearby.sort((a, b) => a.distanceMeters - b.distanceMeters);

  if (!building && !areas.length && !nearby.length) return null;
  const builtAt = tiles.map((t) => t.builtAt).find(Boolean) ?? null;
  return {
    lat: point.lat,
    lon: point.lon,
    building: building
      ? {
          osmType: "way",
          id: 0,
          url: at(point.lat, point.lon, 19),
          // The tiles' height, when they have a real one: without it, every building read as one floor (17 December 2026).
          tags: { building: "yes", ...(building.height !== null ? { [TILES_HEIGHT_TAG]: String(building.height) } : {}) },
          containsPoint: building.containsPoint,
          distanceMeters: building.distance,
          // Tiles merge neighbouring buildings into one outline, so its size is not this building's.
          footprintM2: 0,
        }
      : null,
    inside: [],
    areas,
    ...(nearby.length ? { nearby: nearby.slice(0, NEARBY_PLACES_MAX) } : {}),
    incomplete: true,
    fallback: "openfreemap",
    source: TILES_SITE_SOURCE,
    dataAsOf: builtAt,
    fetchedAt,
  };
}

export async function siteFromOpenFreeMap(lat: number, lon: number, fetchedAt = new Date().toISOString()): Promise<PropertySite | null> {
  const tiles = await Promise.all(tilesAround(lat, lon, TILES_NEARBY_RADIUS_M).map((xy) => loadTile(xy)));
  return siteFromTiles(tiles, { lat, lon }, fetchedAt);
}
