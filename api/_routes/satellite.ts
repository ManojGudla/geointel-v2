import type { ApiHandler } from "../_lib/http.js";
import { withMaintenanceGuard } from "../_lib/maintenance.js";
import { ok, err, getClientIp, withEdgeCache, readLatLon, OUT_OF_RANGE_MESSAGE } from "../_lib/http.js";
import { TtlCache, RateLimiter, fetchWithTimeout } from "../_lib/cache.js";

/**
 * When a satellite last photographed this spot, anywhere on Earth.
 *
 * Asked for on 30 November 2026, when the owner said the site plans panel
 * needed to be "real time" and to "work at every location overall world".
 * No free source holds approved site plans worldwide (see portals.ts), but one
 * free, official source does photograph every land area on the planet every
 * few days: the European Space Agency's Sentinel-2 satellites. Their catalogue
 * says, for any point, when the last photo was taken and how cloudy it was.
 * That is the most current evidence of what is on a plot that exists anywhere:
 * a cleared site, a foundation, a building going up.
 *
 * Source: the Copernicus Data Space Ecosystem STAC catalogue, run for the
 * European Commission. Public, no key. Its answers were checked against real
 * places before this was written (30 November 2026):
 *   - Hyderabad: S2B, 28 Nov 2026, 18.4% cloud, on two overlapping tiles
 *     (T44QKE and T43QHV), which is why passes are merged by date below.
 *   - London: 28 Nov (100% cloud), 26 Nov, 23 Nov; with the cloud filter,
 *     16 Nov at 0.5%. So `filter=eo:cloud_cover<20` works as written here.
 *   - The open Pacific at 0°N 150°W: ONE result, from 2019, on tile T01MAV,
 *     which is 25 degrees of longitude away. An image footprint drawn across
 *     the 180th meridian is read by the catalogue as covering half the world.
 *     That is why every result is checked against the point before it is used
 *     (tileFitsPoint), and why the ocean answer here is "no photo covers this
 *     spot" rather than "last photographed in 2019".
 *
 * What a pass is NOT: a sharp picture. Sentinel-2 sees 10 m per pixel. That is
 * enough to see land being cleared or a large building rising, not a house.
 * The panel says so, and offers the app's own sharp archive alongside.
 */

export const STAC_SEARCH = "https://stac.dataspace.copernicus.eu/v1/search";
export const SOURCE = "Copernicus Sentinel-2 (European Space Agency)";
/** Below this much cloud over the image tile, a photo is likely to show the ground. */
export const CLEAR_MAX_CLOUD = 20;

export interface SatellitePass {
  /** YYYY-MM-DD, in UTC, the day the photo was taken. */
  date: string;
  /** The full acquisition time, ISO 8601. */
  takenAt: string;
  /** Percent of the whole 110 km image tile under cloud, 0-100, or null when the catalogue does not say. */
  cloudCover: number | null;
  /** "Sentinel-2B", or null when the catalogue does not say. */
  satellite: string | null;
}

export interface SatelliteResult {
  latest: SatellitePass | null;
  /** The newest photo with less than CLEAR_MAX_CLOUD percent cloud. May be the same as `latest`. */
  latestClear: SatellitePass | null;
  /** Under CLEAR_MAX_CLOUD percent, the threshold `latestClear` used. */
  clearBelowPercent: number;
  checkedAt: string;
  source: string;
}

/*
  Three hours. A new pass appears every two to five days at most places, so
  this keeps the answer at most a few hours behind the satellite while letting
  everyone looking at the same square kilometre share one catalogue query.
*/
const cache = new TtlCache<SatelliteResult>(3 * 60 * 60 * 1000);
const limiter = new RateLimiter(60_000, 20);

/**
 * The catalogue search for one point.
 *
 * The search takes a box, not a point, so the point becomes a box a few tens
 * of metres across, clamped so a point on the 180th meridian or a pole still
 * makes a valid box. `fields` keeps the answer to the five values used here:
 * without it two results came back as 143 KB, almost all of it download links.
 */
export function searchUrl(lat: number, lon: number, clearOnly: boolean): string {
  const half = 0.00025;
  const west = Math.max(-180, lon - half);
  const east = Math.min(180, lon + half);
  const south = Math.max(-90, lat - half);
  const north = Math.min(90, lat + half);
  const params = new URLSearchParams({
    collections: "sentinel-2-l2a",
    bbox: [west, south, east, north].map((n) => n.toFixed(5)).join(","),
    sortby: "-datetime",
    limit: "8",
    fields: "id,bbox,properties.datetime,properties.eo:cloud_cover,properties.platform",
  });
  if (clearOnly) params.set("filter", `eo:cloud_cover<${CLEAR_MAX_CLOUD}`);
  return `${STAC_SEARCH}?${params.toString()}`;
}

/** The UTM zone (1-60) a longitude falls in. */
export function utmZone(lon: number): number {
  return Math.min(60, Math.max(1, Math.floor((lon + 180) / 6) + 1));
}

/** How far apart two UTM zones are, going the short way round the world. */
function zoneDistance(a: number, b: number): number {
  const d = Math.abs(a - b);
  return Math.min(d, 60 - d);
}

/**
 * Whether a catalogue result can really be a photo of this point.
 *
 * Two independent checks, because the failure they guard against (a footprint
 * drawn across the 180th meridian, read as covering half the globe) produced a
 * confident and wrong answer in the open ocean:
 *
 *  1. The tile named in the product id is in the point's UTM zone, give or
 *     take two. Tiles overlap their neighbours, and Norway and Svalbard use
 *     wider zones, so one zone is not enough slack; two still rejects the
 *     Pacific case, which was four zones out.
 *  2. The result's bounding box, when given, is about as wide as a tile at
 *     this latitude. A tile is 109.8 km across, so this allows generous
 *     overlap and still rejects a box that spans the world.
 */
export function tileFitsPoint(id: string, bbox: unknown, lat: number, lon: number): boolean {
  const tile = /_T(\d{2})[A-Z]{3}_/.exec(id);
  if (!tile) return false;
  const zone = Number(tile[1]);
  if (zone < 1 || zone > 60 || zoneDistance(zone, utmZone(lon)) > 2) return false;

  if (Array.isArray(bbox) && bbox.length === 4 && bbox.every((n) => typeof n === "number" && Number.isFinite(n))) {
    const [west, south, east, north] = bbox as [number, number, number, number];
    const width = east >= west ? east - west : east - west + 360;
    const cosLat = Math.max(0.05, Math.cos((Math.min(Math.abs(lat), 89) * Math.PI) / 180));
    const tileWidthDeg = 109.8 / (111.32 * cosLat);
    if (width > tileWidthDeg * 2.5 + 1) return false;
    if (lat < south - 0.5 || lat > north + 0.5) return false;
  }
  return true;
}

function satelliteName(platform: unknown): string | null {
  if (typeof platform !== "string") return null;
  const m = /^sentinel-2([a-d])$/i.exec(platform.trim());
  return m ? `Sentinel-2${m[1]!.toUpperCase()}` : null;
}

/**
 * The catalogue's answer, reduced to the passes over this point, newest first.
 *
 * The catalogue is outside data, so nothing from it reaches the browser
 * unchecked: an id of the expected shape, a parseable time, a cloud figure in
 * range. Two products on one day (overlapping tiles, or a reprocessing) are
 * one pass to a person; the clearer of the two is kept.
 */
export function parsePasses(raw: unknown, lat: number, lon: number): SatellitePass[] {
  const features = raw && typeof raw === "object" ? (raw as { features?: unknown }).features : undefined;
  if (!Array.isArray(features)) return [];

  const byDate = new Map<string, SatellitePass>();
  for (const feature of features) {
    if (!feature || typeof feature !== "object") continue;
    const { id, bbox, properties } = feature as { id?: unknown; bbox?: unknown; properties?: Record<string, unknown> };
    if (typeof id !== "string" || !/^S2[A-D]_MSIL2A_\d{8}T\d{6}_/.test(id)) continue;
    if (!tileFitsPoint(id, bbox, lat, lon)) continue;

    const time = properties?.datetime;
    if (typeof time !== "string" || Number.isNaN(Date.parse(time))) continue;
    const takenAt = new Date(time).toISOString();
    const rawCloud = properties?.["eo:cloud_cover"];
    const cloudCover =
      typeof rawCloud === "number" && Number.isFinite(rawCloud) && rawCloud >= 0 && rawCloud <= 100 ? Math.round(rawCloud * 10) / 10 : null;

    const pass: SatellitePass = { date: takenAt.slice(0, 10), takenAt, cloudCover, satellite: satelliteName(properties?.platform) };
    const existing = byDate.get(pass.date);
    if (!existing || (pass.cloudCover ?? 101) < (existing.cloudCover ?? 101)) byDate.set(pass.date, pass);
  }
  return [...byDate.values()].sort((a, b) => b.takenAt.localeCompare(a.takenAt));
}

async function search(lat: number, lon: number, clearOnly: boolean): Promise<SatellitePass[]> {
  const response = await fetchWithTimeout(searchUrl(lat, lon, clearOnly), { headers: { Accept: "application/geo+json, application/json" } }, 8_000);
  if (!response.ok) throw new Error(`catalogue HTTP ${response.status}`);
  return parsePasses(await response.json(), lat, lon);
}

/** Only for tests: forget cached answers. */
export function resetSatelliteCache(): void {
  cache.clear();
}

const handler: ApiHandler = async (req, res) => {
  if (req.method && req.method !== "GET" && req.method !== "HEAD") return err(res, 405, "Use GET.");
  const point = readLatLon(req);
  if (!point.ok) {
    return err(res, 400, point.problem === "out_of_range" ? OUT_OF_RANGE_MESSAGE : "lat and lon are required and must be valid coordinates");
  }
  const { lat, lon } = point;

  const key = `${lat.toFixed(2)},${lon.toFixed(2)}`;
  const cached = cache.get(key);
  if (cached) return ok(res, cached);

  const rate = limiter.check(getClientIp(req));
  if (!rate.allowed) return err(res, 429, "Too many satellite lookups. Please wait a moment.", "RATE_LIMITED");

  const [latest, clear] = await Promise.allSettled([search(lat, lon, false), search(lat, lon, true)]);
  if (latest.status === "rejected" && clear.status === "rejected") {
    console.error("[api/satellite]", latest.reason instanceof Error ? latest.reason.message : latest.reason);
    return err(res, 502, "The satellite catalogue couldn't be reached just now.", "PROVIDER_UNAVAILABLE");
  }

  const latestPass = latest.status === "fulfilled" ? (latest.value[0] ?? null) : null;
  let clearPass = clear.status === "fulfilled" ? (clear.value[0] ?? null) : null;
  // If the cloud-filtered search failed but the newest photo is itself clear, it is the clear one.
  if (!clearPass && latestPass && latestPass.cloudCover !== null && latestPass.cloudCover < CLEAR_MAX_CLOUD) clearPass = latestPass;

  const result: SatelliteResult = {
    latest: latestPass,
    latestClear: clearPass,
    clearBelowPercent: CLEAR_MAX_CLOUD,
    checkedAt: new Date().toISOString(),
    source: SOURCE,
  };
  // A half answer (one of the two searches failed) is not kept, so the next visitor asks again.
  if (latest.status === "fulfilled" && clear.status === "fulfilled") cache.set(key, result);
  ok(res, result);
};

export default withMaintenanceGuard(withEdgeCache(3600)(handler));
