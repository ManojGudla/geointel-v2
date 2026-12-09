import type { ApiHandler } from "../_lib/http.js";
import { withMaintenanceGuard } from "../_lib/maintenance.js";
import { ok, err, getClientIp, readLatLon, withPrivateCache, OUT_OF_RANGE_MESSAGE } from "../_lib/http.js";
import { TtlCache, RateLimiter } from "../_lib/cache.js";
import { runOverpassQueryDetailed, OverpassUnavailableError, getOverpassHealth, type OverpassResult } from "../_lib/overpass.js";
import { buildPropertySiteQuery, extractSite } from "../_lib/propertySite.js";
import { siteFromNominatim } from "../_lib/propertySiteNominatim.js";
import { siteFromOpenFreeMap } from "../_lib/propertySiteTiles.js";
import type { PropertySite } from "../../src/types/gis.js";

/**
 * GET /api/property?lat=&lon=
 *
 * The building at one exact point, what is mapped inside it and the land it
 * stands on. See api/_lib/propertySite.ts for why this is a separate lookup:
 * /api/gis answers for an area around a snapped point, and the property
 * classification needs the exact point the visitor chose.
 *
 * Cached privately, like reverse-geocode: the coordinates are the exact spot,
 * which can be the visitor's own position.
 */
// Ten minutes, the same as reverse-geocode: the key is an exact point, which
// can be the visitor's own position, so it is not kept for long.
const cache = new TtlCache<PropertySite>(10 * 60 * 1000);
/*
  The last good answer for each point, kept 3 hours as a stand-in for when
  every map-data server is overloaded (it happened on 3 December 2026, and
  property type, the area report and population all failed at once). Memory
  only, never logged; it goes out marked stale and is never cached by the
  browser, and the answer carries the time it was read.
*/
const lastGood = new TtlCache<PropertySite>(3 * 60 * 60 * 1000);
const limiter = new RateLimiter(60_000, 30);
/*
  The Nominatim backup (api/_lib/propertySiteNominatim.ts), added 9 December
  2026 after every public Overpass server had failed this app since 7
  December. Its answers are kept 10 minutes, as Nominatim's usage policy
  asks, and go to the browser marked as a backup, never cached there.
*/
const backupCache = new TtlCache<PropertySite>(10 * 60 * 1000);
/*
  Overpass gets this long on its own before the backup is asked as well. The
  agents give each source 8 seconds (api/_lib/evidence/gather.ts), and a
  failing Overpass race takes longer than that to give up.
*/
export const BACKUP_HEAD_START_MS = 3_000;

type OverpassOutcome = { kind: "overpass"; answer: OverpassResult } | { kind: "failed"; error: unknown };

/**
 * Which backup reading to give. Nominatim's, when it found the building
 * itself: it has the building's own tags. Otherwise the map tiles', which
 * see buildings that have no name or address (most of them), with any land
 * Nominatim found added to theirs. Otherwise whatever Nominatim had.
 */
export function pickBackup(fromNominatim: PropertySite | null, fromTiles: PropertySite | null): PropertySite | null {
  if (fromNominatim?.building) return fromNominatim;
  if (fromTiles) {
    const extra = (fromNominatim?.areas ?? []).filter((a) => !fromTiles.areas.some((b) => JSON.stringify(b.tags) === JSON.stringify(a.tags)));
    return extra.length ? { ...fromTiles, areas: [...extra, ...fromTiles.areas] } : fromTiles;
  }
  return fromNominatim;
}

const quietly = (what: string) => (error: unknown) => {
  console.error(`[api/property] ${what} backup`, error);
  return null;
};

/** The best answer without a fresh Overpass one: the last good Overpass reading of this point, then the backups. */
async function fallbackSite(key: string, lat: number, lon: number): Promise<PropertySite | null> {
  const earlier = lastGood.get(key);
  if (earlier) return { ...earlier, stale: true };
  const kept = backupCache.get(key);
  if (kept) return kept;
  const [fromNominatim, fromTiles] = await Promise.all([
    siteFromNominatim(lat, lon).catch(quietly("Nominatim")),
    siteFromOpenFreeMap(lat, lon).catch(quietly("OpenFreeMap")),
  ]);
  const site = pickBackup(fromNominatim, fromTiles);
  if (site) backupCache.set(key, site);
  return site;
}

const handler: ApiHandler = async (req, res) => {
  const point = readLatLon(req);
  if (!point.ok) {
    return err(res, 400, point.problem === "missing" ? "Query parameters 'lat' and 'lon' are required numbers." : OUT_OF_RANGE_MESSAGE);
  }
  // About 1 m. Enough to tell two buildings apart, and lets a repeat click reuse the answer.
  const lat = Number(point.lat.toFixed(5));
  const lon = Number(point.lon.toFixed(5));

  const rate = limiter.check(getClientIp(req));
  if (!rate.allowed) return err(res, 429, "Too many property lookups. Please slow down.", "RATE_LIMITED");

  const key = `${lat},${lon}`;
  const cached = cache.get(key);
  if (cached) return ok(res, { site: cached });

  const sendFallback = (site: PropertySite) => {
    res.setHeader("Cache-Control", "no-store");
    return ok(res, { site });
  };

  // Overpass failed on this server in the last ten minutes: answer from the backup at once.
  if (getOverpassHealth().status === "degraded") {
    const site = await fallbackSite(key, lat, lon);
    if (site) return sendFallback(site);
  }

  const overpass: Promise<OverpassOutcome> = runOverpassQueryDetailed(buildPropertySiteQuery(lat, lon)).then(
    (answer) => ({ kind: "overpass", answer }),
    (error: unknown) => ({ kind: "failed", error })
  );
  let headStart: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<"late">((resolve) => {
    headStart = setTimeout(() => resolve("late"), BACKUP_HEAD_START_MS);
  });
  let outcome: OverpassOutcome | "late" = await Promise.race([overpass, late]);
  clearTimeout(headStart);

  let backup: Promise<PropertySite | null> | undefined;
  if (outcome === "late") {
    // Overpass is slow: ask the backup too, and take the first useful answer.
    backup = fallbackSite(key, lat, lon);
    const first = await Promise.race([overpass, backup.then((site) => ({ kind: "backup" as const, site }))]);
    if (first.kind === "backup" && first.site) return sendFallback(first.site);
    outcome = first.kind === "backup" ? await overpass : first;
  }

  if (outcome.kind === "overpass") {
    const answer = outcome.answer;
    const site = extractSite(answer.elements, { lat, lon }, { dataAsOf: answer.dataAsOf, fetchedAt: new Date().toISOString() });
    if (answer.incomplete) {
      /*
        Cut short by the map server, so it can be missing the building or the
        land: said so in the answer, and kept by nobody. It used to go out
        with the hour-long private cache like any other answer, so a building
        read from a partial answer ("no land use around it") stayed that way
        in the visitor's browser for an hour, however often they tapped it.
      */
      res.setHeader("Cache-Control", "no-store");
      return ok(res, { site: { ...site, incomplete: true } });
    }
    cache.set(key, site);
    lastGood.set(key, site);
    return ok(res, { site });
  }

  console.error("[api/property]", outcome.error);
  const site = await (backup ?? fallbackSite(key, lat, lon));
  if (site) return sendFallback(site);
  const message =
    outcome.error instanceof OverpassUnavailableError
      ? "OpenStreetMap's free map-data servers are overloaded right now, so the building at this point can't be checked. Please try again in a minute."
      : "The building at this point could not be checked just now. Please try again in a minute.";
  return err(res, 502, message, "PROVIDER_UNAVAILABLE");
};

export default withMaintenanceGuard(withPrivateCache(3600)(handler));
