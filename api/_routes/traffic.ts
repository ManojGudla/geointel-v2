import type { ApiHandler } from "../_lib/http.js";
import { withMaintenanceGuard } from "../_lib/maintenance.js";
import { ok, err, getClientIp, getNumberParam, getQueryParam, withEdgeCache } from "../_lib/http.js";
import { RateLimiter, TtlCache, fetchWithTimeout } from "../_lib/cache.js";
import { INCIDENT_CACHE_SECONDS, INCIDENT_CELL_ZOOM, mapIncidentsIn, type MapIncident } from "../_lib/mapIncidents.js";
import { LIVE_SOURCE, TomTomError } from "../_lib/roadIssues.js";

/**
 * Live traffic on the map, as a layer (18 December 2026: "not only driving,
 * add new layer ... I need to get real time"). Road problems along a route
 * (road-issues.ts) answered for one drive; this colours every road in view
 * by how fast traffic is moving now, with closures, jams and works drawn
 * over it, wherever the map is.
 *
 * TomTom's raster traffic tiles (Traffic API v4): flow, every road coloured
 * by its speed against its free-flow speed, and incidents. They are fetched
 * here rather than by the browser so the site's TOMTOM_API_KEY never reaches
 * a visitor: a key in a tile address is a key anyone can copy. The site's
 * content security policy only allows images from known hosts, which is a
 * second reason.
 *
 *   GET /api/traffic?kind=status                       { available }
 *   GET /api/traffic?kind=flow&z=12&x=2930&y=1880      a 256 px PNG
 *       kind: flow | flow-dark | incidents | incidents-dark
 *       t:    the client's two-minute refresh count, only to make a new address
 *   GET /api/traffic?kind=incident-list&z=10&x=732&y=461
 *       { incidents, total, checkedAt, source }: the incidents in one
 *       zoom-10 cell as data, for icons that can be tapped (mapIncidents.ts).
 *       t: the client's five-minute refresh count.
 *
 * Traffic is the same for everyone at a given moment, so every tile is
 * cached at the edge for two minutes: twenty people looking at Hyderabad at
 * once cost TomTom one set of tiles, not twenty. TomTom's free plan covers
 * 200,000 raster traffic tiles a month (checked 18 December 2026); when it
 * refuses, this says why and the map simply shows no traffic.
 */

/** Where each kind comes from in TomTom's v4 raster tiles. relative0: green when moving freely, through yellow, orange and red to a dashed dark red for a closed road. */
export const TRAFFIC_STYLES = {
  flow: "flow/relative0",
  "flow-dark": "flow/relative0-dark",
  incidents: "incidents/s0",
  "incidents-dark": "incidents/s0-dark",
} as const;
export type TrafficKind = keyof typeof TRAFFIC_STYLES;

/** TomTom serves levels 0 to 22. */
export const TRAFFIC_MAX_ZOOM = 22;
/** Seconds a tile is kept at the edge: traffic is updated every minute, the map asks again every two. */
export const TRAFFIC_EDGE_SECONDS = 120;

/** The TomTom address of one tile. 256 px, the standard tile grid. No `thickness`: TomTom refuses it with relative0. */
export function trafficTileUrl(kind: TrafficKind, z: number, x: number, y: number, key: string): string {
  return `https://api.tomtom.com/traffic/map/4/tile/${TRAFFIC_STYLES[kind]}/${z}/${x}/${y}.png?key=${encodeURIComponent(key)}`;
}

/** A whole number inside [min, max], or null. */
function intParam(value: number | null, min: number, max: number): number | null {
  return value !== null && Number.isInteger(value) && value >= min && value <= max ? value : null;
}

const isKind = (k: string | undefined): k is TrafficKind => !!k && Object.hasOwn(TRAFFIC_STYLES, k);

/** Tiles come in bursts of thirty or so as the map moves; this stops a script, not a person panning. */
const limiter = new RateLimiter(60_000, 900);

const handler: ApiHandler = async (req, res) => {
  if (req.method && req.method !== "GET") return err(res, 405, "Use GET.");
  const key = process.env.TOMTOM_API_KEY?.trim() || "";
  const kind = getQueryParam(req, "kind");

  if (kind === "status") return ok(res, { available: key.length > 0, source: "TomTom Traffic" });
  if (kind === "incident-list") return incidentList(req, res, key);
  if (!isKind(kind)) return err(res, 400, `'kind' must be status, incident-list, ${Object.keys(TRAFFIC_STYLES).join(", ")}.`);

  const z = intParam(getNumberParam(req, "z"), 0, TRAFFIC_MAX_ZOOM);
  const n = z === null ? 0 : 2 ** z;
  const x = intParam(getNumberParam(req, "x"), 0, n - 1);
  const y = intParam(getNumberParam(req, "y"), 0, n - 1);
  if (z === null || x === null || y === null) return err(res, 400, `'z' must be 0 to ${TRAFFIC_MAX_ZOOM}, and 'x' and 'y' 0 to 2^z - 1.`);

  if (!key) return err(res, 503, "Live traffic isn't set up on this site: it has no TomTom key.", "NO_KEY");
  const rate = limiter.check(getClientIp(req));
  if (!rate.allowed) return err(res, 429, "Too many traffic tiles. Please wait a minute.", "RATE_LIMITED");

  let response: Response;
  try {
    response = await fetchWithTimeout(trafficTileUrl(kind, z, x, y, key), {}, 8_000);
  } catch {
    return err(res, 504, "TomTom's traffic service didn't answer in time.", "TRAFFIC_TIMEOUT");
  }
  if (response.status === 429) return err(res, 503, "TomTom's free traffic allowance is used up for now.", "TRAFFIC_OVER_LIMIT");
  if (response.status === 403) return err(res, 502, "TomTom refused this site's key for traffic tiles.", "TRAFFIC_REFUSED");
  if (!response.ok) return err(res, 502, `TomTom's traffic service answered ${response.status}.`, "TRAFFIC_UNAVAILABLE");

  const bytes = Buffer.from(await response.arrayBuffer());
  res.setHeader("Content-Type", "image/png");
  res.setHeader("Content-Length", String(bytes.length));
  res.status(200);
  res.end(bytes);
  return undefined;
};

/** A cell's incidents, kept on this server as long as at the edge: the same for everyone who looks. */
const incidentCache = new TtlCache<{ incidents: MapIncident[]; total: number; checkedAt: string }>(INCIDENT_CACHE_SECONDS * 1000);

/** The live incidents in one zoom-10 cell, as data (see api/_lib/mapIncidents.ts). */
async function incidentList(req: Parameters<ApiHandler>[0], res: Parameters<ApiHandler>[1], key: string) {
  const n = 2 ** INCIDENT_CELL_ZOOM;
  const z = intParam(getNumberParam(req, "z"), INCIDENT_CELL_ZOOM, INCIDENT_CELL_ZOOM);
  const x = intParam(getNumberParam(req, "x"), 0, n - 1);
  const y = intParam(getNumberParam(req, "y"), 0, n - 1);
  if (z === null || x === null || y === null) return err(res, 400, `For incident-list, 'z' must be ${INCIDENT_CELL_ZOOM}, and 'x' and 'y' 0 to ${n - 1}.`);
  if (!key) return err(res, 503, "Live traffic isn't set up on this site: it has no TomTom key.", "NO_KEY");
  const rate = limiter.check(getClientIp(req));
  if (!rate.allowed) return err(res, 429, "Too many traffic requests. Please wait a minute.", "RATE_LIMITED");

  const cacheKey = `${x}/${y}`;
  let answer = incidentCache.get(cacheKey);
  if (!answer) {
    try {
      const found = await mapIncidentsIn(x, y, key);
      answer = { ...found, checkedAt: new Date().toISOString() };
      incidentCache.set(cacheKey, answer);
    } catch (e) {
      if (e instanceof TomTomError) {
        if (e.status === 429) return err(res, 503, "TomTom's free traffic allowance is used up for now.", "TRAFFIC_OVER_LIMIT");
        if (e.status === 403) return err(res, 502, "TomTom refused this site's key for live incidents.", "TRAFFIC_REFUSED");
        return err(res, 502, `TomTom's incident service answered ${e.status}.`, "TRAFFIC_UNAVAILABLE");
      }
      const timedOut = e instanceof Error && (e.name === "AbortError" || /abort|time/i.test(e.message));
      if (timedOut) return err(res, 504, "TomTom's traffic service didn't answer in time.", "TRAFFIC_TIMEOUT");
      return err(res, 502, "TomTom's incident answer couldn't be read.", "TRAFFIC_UNAVAILABLE");
    }
  }
  res.setHeader("Cache-Control", `public, max-age=60, s-maxage=${INCIDENT_CACHE_SECONDS}, stale-while-revalidate=60`);
  return ok(res, { cell: { z: INCIDENT_CELL_ZOOM, x, y }, incidents: answer.incidents, total: answer.total, checkedAt: answer.checkedAt, source: LIVE_SOURCE });
}

export default withMaintenanceGuard(withEdgeCache(TRAFFIC_EDGE_SECONDS, 60)(handler));
