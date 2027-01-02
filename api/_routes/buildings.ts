import type { ApiHandler } from "../_lib/http.js";
import { withMaintenanceGuard } from "../_lib/maintenance.js";
import { ok, err, getClientIp, withEdgeCache, getNumberParam } from "../_lib/http.js";
import { TtlCache, RateLimiter } from "../_lib/cache.js";
import { runOverpassQuery, buildBuildingGeometryQuery, type OverpassElement, type Bbox } from "../_lib/overpass.js";
import { estimateBuildingHeight } from "../_lib/buildingHeight.js";
import { closeRing, pointInPolygon, relationPolygons, ringAreaM2, type LonLat, type Ring } from "../_lib/geometry.js";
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
  /** Metres from the ground to its bottom, for a raised part (a tower's upper floors, a walkway). Absent: on the ground. */
  baseMeters?: number;
  name?: string;
  /**
   * What OpenStreetMap says the building is (building=apartments, office,
   * house...; building:use where the building tag is only "yes"). Absent
   * when not mapped. The realistic look picks its walls from it (2 January 2027).
   */
  kind?: string;
  /** building:levels, where mapped: floors from the ground, so the windows can be a floor apart. */
  levels?: number;
}

/** The building's kind, from its tags: a plain word, or nothing when it only says "yes". */
export function buildingKind(tags: Record<string, string> | undefined): string | undefined {
  const value = [tags?.building, tags?.["building:use"], tags?.["building:part"]].find((v) => v && v !== "yes" && v !== "no");
  const kind = value?.trim().toLowerCase();
  return kind && /^[a-z_]{2,24}$/.test(kind) ? kind : undefined;
}

/** building:levels as a number of floors, when it is one. */
export function buildingLevels(tags: Record<string, string> | undefined): number | undefined {
  const n = Number.parseFloat(tags?.["building:levels"] ?? "");
  return Number.isFinite(n) && n > 0 && n < 200 ? Math.round(n) : undefined;
}

const round6 = (ring: Ring): Array<[number, number]> => ring.map(([lon, lat]) => [Math.round(lon * 1e6) / 1e6, Math.round(lat * 1e6) / 1e6]);

/** One footprint ready to extrude, with its area for the cap. */
interface Shape {
  dto: BuildingDto;
  areaM2: number;
}

/** A building's own shape in 3D, or a part of one (OpenStreetMap's 3D buildings scheme: `building:part`). */
const isPart = (tags: Record<string, string> | undefined) => !!tags?.["building:part"] && !tags.building;

/**
 * Every building in the answer as footprints: a way is one; a multipolygon
 * relation is one per outline.
 *
 * And its parts (2 January 2027: "check with 3D buildings and it should be
 * accurate"). A tall building is often mapped as an outline plus parts: a
 * podium of three floors and a tower of thirty, each part with its own
 * height and, for a part that starts above the ground, its own bottom. Only
 * the outlines were asked for, so such a tower stood at the outline's height
 * (or one floor, when only the parts had heights), and a walkway between two
 * blocks was a solid wall to the ground. Now the parts are drawn, each from
 * its bottom to its top, and an outline with parts inside it is left out, as
 * the scheme says: it is the footprint, and the parts are the building.
 */
export function buildingShapes(elements: OverpassElement[]): Shape[] {
  const relations = elements.filter((el) => el.type === "relation" && (el.tags?.building || isPart(el.tags)) && el.members?.length);
  // A way that is an outline of a building relation would be drawn twice.
  const outlineWays = new Set(relations.flatMap((rel) => (rel.members ?? []).filter((m) => m.type === "way").map((m) => m.ref)));
  const shapes: Array<Shape & { part: boolean }> = [];

  const add = (dto: Omit<BuildingDto, "heightMeters" | "heightIsEstimated" | "baseMeters">, tags: Record<string, string>, areaM2: number, part: boolean) => {
    const { meters, explicit, baseMeters } = estimateBuildingHeight(tags);
    const kind = buildingKind(tags);
    const levels = buildingLevels(tags);
    shapes.push({
      dto: { ...dto, heightMeters: meters, heightIsEstimated: !explicit, ...(baseMeters > 0 ? { baseMeters } : {}), ...(kind ? { kind } : {}), ...(levels ? { levels } : {}) },
      areaM2,
      part,
    });
  };

  for (const el of elements) {
    if (el.type !== "way" || !(el.tags?.building || isPart(el.tags)) || outlineWays.has(el.id)) continue;
    const ring = closeRing((el.geometry ?? []).map((pt): LonLat => [pt.lon, pt.lat]));
    if (!ring) continue;
    add({ id: el.id, polygon: round6(ring), name: el.tags!.name }, el.tags!, ringAreaM2(ring), isPart(el.tags));
  }

  for (const rel of relations) {
    relationPolygons(rel.members ?? []).forEach((polygon, index) => {
      add(
        {
          id: -(rel.id * 100 + index),
          polygon: round6(polygon.outer),
          ...(polygon.holes.length ? { holes: polygon.holes.map(round6) } : {}),
          name: rel.tags?.name,
        },
        rel.tags ?? {},
        ringAreaM2(polygon.outer) - polygon.holes.reduce((sum, hole) => sum + ringAreaM2(hole), 0),
        isPart(rel.tags)
      );
    });
  }

  // An outline with a part inside it is the footprint of the parts: the parts are drawn, not it.
  const parts = shapes.filter((s) => s.part);
  if (!parts.length) return shapes.map(({ part: _part, ...shape }) => shape);
  const inside = parts.map((p) => centreOf(p.dto.polygon));
  return shapes
    .filter((shape) => shape.part || !inside.some((pt) => pointInPolygon(pt, { outer: shape.dto.polygon, holes: shape.dto.holes ?? [] })))
    .map(({ part: _part, ...shape }) => shape);
}

/** A point inside a ring, for testing which outline a part belongs to: the centre of its corners, or its first corner when that falls outside (an L-shaped part). */
function centreOf(ring: Array<[number, number]>): LonLat {
  const corners = ring.length > 1 ? ring.slice(0, -1) : ring;
  const centre: LonLat = [corners.reduce((sum, p) => sum + p[0], 0) / corners.length, corners.reduce((sum, p) => sum + p[1], 0) / corners.length];
  return pointInPolygon(centre, { outer: ring, holes: [] }) ? centre : ring[0]!;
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
