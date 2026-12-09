import type { VectorTileFeature } from "@mapbox/vector-tile";
import { loadTile, tilesAround, type LoadedTile } from "./openfreemap.js";
import { distanceToRingM, metresBetween, pointInPolygon, type LonLat, type PolygonRings } from "./geometry.js";
import { NEARBY_PLACES_MAX, NEXT_TO_M, areaRank } from "./propertySite.js";
import type { PropertySite, SiteFeature } from "../../src/types/gis.js";

/*
  The property lookup's second backup (9 December 2026), read from
  OpenFreeMap's map tiles (api/_lib/openfreemap.ts) when Overpass is down and
  Nominatim knows nothing at the point: whether a building is drawn there,
  the land use around it, and the named places nearby.

  Tiles merge buildings into blocks and keep neither a building's type nor
  its OpenStreetMap id, so the building is "a building" (building=yes), with
  no size, and nothing is read as inside it. Ids are 0 for everything read
  here: the classifier then names "map tiles" as the source rather than an
  OpenStreetMap object, and the links open the map at the spot.
*/

export const TILES_SITE_SOURCE = "OpenStreetMap / OpenFreeMap map tiles (backup while Overpass is down)";
/** How far the nearby places are looked for, and so which neighbouring tiles are read. */
export const TILES_NEARBY_RADIUS_M = 150;

const at = (lat: number, lon: number, zoom: number) =>
  `https://www.openstreetmap.org/?mlat=${lat.toFixed(6)}&mlon=${lon.toFixed(6)}#map=${zoom}/${lat.toFixed(6)}/${lon.toFixed(6)}`;

function* featuresOf(tile: LoadedTile, layer: string): Generator<VectorTileFeature> {
  const l = tile.tile.layers[layer];
  if (!l) return;
  for (let i = 0; i < l.length; i++) yield l.feature(i);
}

function polygonsOf(feature: VectorTileFeature, t: LoadedTile): PolygonRings[] {
  if (feature.type !== 3) return [];
  const g = feature.toGeoJSON(t.x, t.y, t.zoom).geometry;
  const polygons = g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : [];
  return polygons
    .filter((rings) => rings.length && rings[0]!.length >= 4)
    .map((rings) => ({ outer: rings[0] as LonLat[], holes: rings.slice(1) as LonLat[][] }));
}

function pointOf(feature: VectorTileFeature, t: LoadedTile): LonLat | null {
  if (feature.type !== 1) return null;
  const g = feature.toGeoJSON(t.x, t.y, t.zoom).geometry;
  if (g.type === "Point") return g.coordinates as LonLat;
  if (g.type === "MultiPoint" && g.coordinates.length) return g.coordinates[0] as LonLat;
  return null;
}

const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 120) : undefined);

// OpenMapTiles keeps a place's OpenStreetMap value (`subclass`) but not its key; these sets put the key back.
const AMENITY = new Set(
  "restaurant fast_food cafe bar pub biergarten food_court ice_cream bank atm bureau_de_change pharmacy hospital clinic doctors dentist veterinary school college university kindergarten childcare library place_of_worship police fire_station post_office townhall courthouse community_centre theatre cinema arts_centre marketplace fuel charging_station parking bus_station car_wash car_rental bicycle_rental toilets drinking_water shelter nursing_home social_facility driving_school prison embassy".split(" ")
);
const TOURISM = new Set("hotel motel hostel guest_house apartment museum attraction viewpoint artwork gallery zoo theme_park information camp_site caravan_site chalet".split(" "));
const LEISURE = new Set("park playground sports_centre stadium pitch swimming_pool fitness_centre garden golf_course water_park dog_park ice_rink marina nature_reserve recreation_ground track".split(" "));
const HISTORIC = new Set("monument memorial castle ruins archaeological_site fort".split(" "));
const BARRIER = new Set("gate lift_gate entrance bollard".split(" "));

/** A place from the tiles' poi layer, as OpenStreetMap tags. */
export function poiTags(props: Record<string, unknown>): Record<string, string> {
  const cls = text(props.class) ?? "";
  const sub = text(props.subclass) ?? cls;
  const tags: Record<string, string> = {};
  if (!sub) return tags;
  if (AMENITY.has(sub)) tags.amenity = sub;
  else if (TOURISM.has(sub)) tags.tourism = sub;
  else if (LEISURE.has(sub)) tags.leisure = sub;
  else if (HISTORIC.has(sub)) tags.historic = sub;
  else if (BARRIER.has(sub)) tags.barrier = sub;
  else if (cls === "railway") tags.railway = sub;
  else if (cls === "bus") tags.highway = sub;
  else if (cls === "office") tags.office = sub;
  else tags.shop = sub;
  const name = text(props["name:en"]) ?? text(props.name);
  if (name) tags.name = name;
  return tags;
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

/** What the tiles say is at the point, or null when they show nothing the classifier can use. */
export function siteFromTiles(tiles: LoadedTile[], point: { lat: number; lon: number }, fetchedAt: string): PropertySite | null {
  const pt: LonLat = [point.lon, point.lat];

  // The building: one whose (merged) outline holds the point, or the nearest within NEXT_TO_M of it.
  let building: { containsPoint: boolean; distance: number } | null = null;
  search: for (const t of tiles) {
    for (const f of featuresOf(t, "building")) {
      for (const polygon of polygonsOf(f, t)) {
        if (pointInPolygon(pt, polygon)) {
          building = { containsPoint: true, distance: 0 };
          break search;
        }
        const d = distanceToRingM(pt, polygon.outer);
        if (d <= NEXT_TO_M && (!building || d < building.distance)) building = { containsPoint: false, distance: Math.round(d) };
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
          tags: { building: "yes" },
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
