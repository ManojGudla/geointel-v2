import type { ApiHandler } from "../_lib/http.js";
import { withMaintenanceGuard } from "../_lib/maintenance.js";
import { ok, err, getClientIp, withEdgeCache, getNumberParam } from "../_lib/http.js";
import { TtlCache, RateLimiter } from "../_lib/cache.js";
import { runOverpassQuery, buildBuildingGeometryQuery, type OverpassElement, type Bbox } from "../_lib/overpass.js";
import { estimateBuildingHeight } from "../_lib/buildingHeight.js";
import { closeRing, relationPolygons, ringAreaM2, type LonLat, type Ring } from "../_lib/geometry.js";
import { overpassOrBackup, BACKUP_CACHE_CONTROL } from "../_lib/mapBackup.js";
import { buildingsFromTiles } from "../_lib/tileBackups.js";
import { TILES_SOURCE } from "../_lib/tileReader.js";

// Caps how much viewport a single request can cover, so a fast pan/zoom
// can't trigger a multi-megabyte Overpass geometry pull. ~0.03deg is
// roughly a 3km square at the latitudes this app targets - plenty for a
// zoomed-in 3D view, since extrusions aren't meaningful once zoomed out.
const MAX_BBOX_DEGREES = 0.03;
/*
  2,500, from 1,500: a 1.1 km cell of a dense Indian or Egyptian neighbourhood
  holds more than 1,500 buildings, and the smallest were left flat. Rounding
  coordinates to 6 decimals (11 cm) keeps the larger answer about the size
  the smaller one was.
*/
export const MAX_BUILDINGS_RETURNED = 2500;

// OSM's built environment - buildings, shops, amenities, POIs - changes over
// days and weeks, not minutes, so a short TTL bought nothing and cost a great
// deal: every repeat view re-queried Overpass's free public mirrors, which are
// the least reliable dependency in this app and were actively rate-limiting us.
// Six hours matches what officials.ts already uses for similarly slow-moving
// data. This is a per-instance in-memory cache on serverless (see cache.ts), so
// it evaporates on a cold start - it reduces load and speeds up repeat views,
// it is not a durability guarantee.
const cache = new TtlCache<OverpassElement[]>(6 * 60 * 60 * 1000);
/*
  Footprints read from OpenFreeMap's map tiles while Overpass is down
  (api/_lib/tileBackups.ts), kept ten minutes.
*/
const backupCache = new TtlCache<{ buildings: BuildingDto[]; dataAsOf: string | null; fetchedAt: string }>(10 * 60 * 1000);
// 120: the map asks for up to sixteen fixed cells at once (see
// src/features/map/buildings3d.ts), and repeat cells are answered by the CDN
// without reaching this function at all.
const limiter = new RateLimiter(60_000, 120);

/** Footprint size in square degrees, only ever used to rank buildings against each other. */
export interface BuildingDto {
  /** The way id; for a multipolygon relation, minus (relation id x 100 + outline number), so the two can never collide. */
  id: number;
  polygon: Array<[number, number]>;
  /** Courtyards: rings cut out of the footprint. Only multipolygons have them. */
  holes?: Array<Array<[number, number]>>;
  heightMeters: number;
  heightIsEstimated: boolean;
  name?: string;
}

const round6 = (ring: Ring): Array<[number, number]> => ring.map(([lon, lat]) => [Math.round(lon * 1e6) / 1e6, Math.round(lat * 1e6) / 1e6]);

/** One footprint ready to extrude, with its area for the cap. */
interface Shape {
  dto: BuildingDto;
  areaM2: number;
}

/** Every building in the answer as footprints: a way is one; a multipolygon relation is one per outline. */
export function buildingShapes(elements: OverpassElement[]): Shape[] {
  const relations = elements.filter((el) => el.type === "relation" && el.tags?.building && el.members?.length);
  // A way that is an outline of a building relation would be drawn twice.
  const outlineWays = new Set(relations.flatMap((rel) => (rel.members ?? []).filter((m) => m.type === "way").map((m) => m.ref)));
  const shapes: Shape[] = [];

  for (const el of elements) {
    if (el.type !== "way" || !el.tags?.building || outlineWays.has(el.id)) continue;
    const ring = closeRing((el.geometry ?? []).map((pt): LonLat => [pt.lon, pt.lat]));
    if (!ring) continue;
    const { meters, explicit } = estimateBuildingHeight(el.tags);
    shapes.push({ dto: { id: el.id, polygon: round6(ring), heightMeters: meters, heightIsEstimated: !explicit, name: el.tags.name }, areaM2: ringAreaM2(ring) });
  }

  for (const rel of relations) {
    const { meters, explicit } = estimateBuildingHeight(rel.tags ?? {});
    relationPolygons(rel.members ?? []).forEach((polygon, index) => {
      shapes.push({
        dto: {
          id: -(rel.id * 100 + index),
          polygon: round6(polygon.outer),
          ...(polygon.holes.length ? { holes: polygon.holes.map(round6) } : {}),
          heightMeters: meters,
          heightIsEstimated: !explicit,
          name: rel.tags?.name,
        },
        areaM2: ringAreaM2(polygon.outer) - polygon.holes.reduce((sum, hole) => sum + ringAreaM2(hole), 0),
      });
    });
  }
  return shapes;
}

function parseBbox(req: Parameters<ApiHandler>[0]): Bbox | null {
  const south = getNumberParam(req, "south");
  const west = getNumberParam(req, "west");
  const north = getNumberParam(req, "north");
  const east = getNumberParam(req, "east");
  if (south === null || west === null || north === null || east === null) return null;
  // A box past a pole is not somewhere buildings can be.
  if (south < -90 || north > 90) return null;
  if (north <= south || east <= west) return null;
  return { south, west, north, east };
}

const handler: ApiHandler = async (req, res) => {
  const bbox = parseBbox(req);
  if (!bbox) return err(res, 400, "'south', 'west', 'north', and 'east' are required numbers describing a valid bounding box.");

  const width = bbox.east - bbox.west;
  const height = bbox.north - bbox.south;
  if (width > MAX_BBOX_DEGREES || height > MAX_BBOX_DEGREES) {
    return err(res, 400, `Bounding box is too large for building geometry (max ~${MAX_BBOX_DEGREES}° per side). Zoom in further.`, "BBOX_TOO_LARGE");
  }

  const ip = getClientIp(req);
  const rate = limiter.check(ip);
  if (!rate.allowed) return err(res, 429, "Too many building-geometry requests. Please slow down.", "RATE_LIMITED");

  const cacheKey = `bld:${bbox.south.toFixed(4)},${bbox.west.toFixed(4)},${bbox.north.toFixed(4)},${bbox.east.toFixed(4)}`;
  let elements = cache.get(cacheKey);

  if (!elements) {
    const outcome = await overpassOrBackup(
      async () => {
        const found = await runOverpassQuery(buildBuildingGeometryQuery(bbox));
        cache.set(cacheKey, found);
        return found;
      },
      /*
        Without Overpass: the outlines and heights in the map tiles. No names,
        and heights the tiles made up (5 m) are marked estimated, so those
        buildings show in the paler colours.
      */
      async () => {
        const kept = backupCache.get(cacheKey);
        if (kept) return kept;
        const read = await buildingsFromTiles(bbox);
        const value = {
          buildings: read.buildings
            .sort((a, b) => b.areaM2 - a.areaM2)
            .slice(0, MAX_BUILDINGS_RETURNED)
            .map(({ areaM2: _area, ...dto }): BuildingDto => dto),
          dataAsOf: read.dataAsOf,
          fetchedAt: new Date().toISOString(),
        };
        backupCache.set(cacheKey, value);
        return value;
      },
      { label: "api/buildings" }
    );
    if (outcome.kind === "failed") {
      console.error("[api/buildings]", outcome.error);
      const reason = outcome.error instanceof Error ? outcome.error.message : "unknown reason";
      return err(res, 502, `3D building data is temporarily unavailable (${reason}).`, "PROVIDER_UNAVAILABLE");
    }
    if (outcome.kind === "backup") {
      res.setHeader("Cache-Control", BACKUP_CACHE_CONTROL);
      const { buildings, dataAsOf, fetchedAt } = outcome.value;
      return ok(res, { buildings, source: TILES_SOURCE, fallback: "openfreemap", dataAsOf, fetchedAt });
    }
    elements = outcome.value;
  }

  /* When an area has more buildings than the cap, the ones left out used
     to be whichever Overpass happened to list last: an arbitrary scatter of
     missing buildings, large ones included. Largest first means the cap,
     when it bites, drops the smallest sheds and garages instead. */
  const buildings: BuildingDto[] = buildingShapes(elements)
    .sort((a, b) => b.areaM2 - a.areaM2)
    .slice(0, MAX_BUILDINGS_RETURNED)
    .map((shape) => shape.dto);

  ok(res, { buildings, source: "OpenStreetMap / Overpass", fetchedAt: new Date().toISOString() });
};

export default withMaintenanceGuard(withEdgeCache(21600)(handler));
