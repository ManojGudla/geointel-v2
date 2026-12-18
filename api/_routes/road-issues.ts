import type { ApiHandler } from "../_lib/http.js";
import { withMaintenanceGuard } from "../_lib/maintenance.js";
import { ok, err, getClientIp } from "../_lib/http.js";
import { RateLimiter, TtlCache } from "../_lib/cache.js";
import { constructionAlong, liveIncidentsAlong, LIVE_SOURCE, MAPPED_SOURCE, type RoadIssue } from "../_lib/roadIssues.js";
import type { LonLat } from "../_lib/geometry.js";

/**
 * POST /api/road-issues { line: [[lon, lat], ...] }: what is wrong on this
 * route (17 December 2026: "road blockages in live and accurate"). See
 * api/_lib/roadIssues.ts for the two kinds, live and mapped, and why the
 * answer always says which it checked.
 */
const MAX_POINTS = 400;
const limiter = new RateLimiter(60_000, 30);
/** Live incidents change by the minute; two minutes keeps a busy route from spending the daily allowance. */
const cache = new TtlCache<RoadIssuesAnswer>(2 * 60_000);

export interface RoadIssuesAnswer {
  issues: RoadIssue[];
  /** True when the live provider was asked and answered for this route. */
  live: boolean;
  /** Why live closures are not in the answer, when they are not. */
  liveNote?: string;
  /** False when the map tiles could not be read, so roads being built are not known either. */
  mappedChecked: boolean;
  /** Part of a long route was sampled, not all of it. */
  mappedPartial?: boolean;
  sources: string[];
  checkedAt: string;
}

function readLine(body: unknown): LonLat[] | null {
  const raw = (body as { line?: unknown } | null)?.line;
  if (!Array.isArray(raw) || raw.length < 2 || raw.length > MAX_POINTS) return null;
  const line: LonLat[] = [];
  for (const p of raw) {
    if (!Array.isArray(p) || p.length < 2) return null;
    const lon = Number(p[0]);
    const lat = Number(p[1]);
    if (!Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lat) > 85 || Math.abs(lon) > 180) return null;
    line.push([lon, lat]);
  }
  return line;
}

const handler: ApiHandler = async (req, res) => {
  if (req.method !== "POST") return err(res, 405, "Use POST.");
  const rate = limiter.check(getClientIp(req));
  if (!rate.allowed) return err(res, 429, "Too many route checks. Please wait a minute.", "RATE_LIMITED");

  const line = readLine(req.body);
  if (!line) return err(res, 400, `'line' must be 2 to ${MAX_POINTS} [lon, lat] points.`);

  const key = line.map(([lon, lat]) => `${lon.toFixed(4)},${lat.toFixed(4)}`).join(";");
  const cached = cache.get(key);
  if (cached) return ok(res, cached);

  const [live, mapped] = await Promise.all([
    liveIncidentsAlong(line, process.env.TOMTOM_API_KEY?.trim() || undefined).catch((e: unknown) => ({
      issues: [] as RoadIssue[],
      checked: false,
      note: `The live traffic check didn't answer (${e instanceof Error ? e.message.slice(0, 80) : "error"}).`,
    })),
    constructionAlong(line).catch(() => null),
  ]);

  const issues = [...live.issues, ...(mapped?.issues ?? [])].sort((a, b) => a.alongMeters - b.alongMeters);
  const answer: RoadIssuesAnswer = {
    issues,
    live: live.checked,
    ...(live.note ? { liveNote: live.note } : {}),
    mappedChecked: mapped !== null,
    ...(mapped && mapped.tilesRead < mapped.tilesWanted ? { mappedPartial: true } : {}),
    sources: [...(live.checked ? [LIVE_SOURCE] : []), ...(mapped ? [MAPPED_SOURCE] : [])],
    checkedAt: new Date().toISOString(),
  };
  cache.set(key, answer);
  return ok(res, answer);
};

export default withMaintenanceGuard(handler);
