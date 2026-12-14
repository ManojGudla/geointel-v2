import type { ApiHandler } from "../_lib/http.js";
import { withMaintenanceGuard } from "../_lib/maintenance.js";
import { ok, err, getQueryParam, getClientIp, withEdgeCache, readLatLon } from "../_lib/http.js";
import { TtlCache, RateLimiter } from "../_lib/cache.js";
import { runOverpassQueryDetailed, normalizeElement, OverpassUnavailableError, type OverpassElement } from "../_lib/overpass.js";
import { overpassOrBackup, BACKUP_CACHE_CONTROL } from "../_lib/mapBackup.js";
import { nearbyFromTiles } from "../_lib/tileBackups.js";
import { TILES_SOURCE } from "../_lib/tileReader.js";

interface TagFilter {
  key: string;
  /** Omitted = "has this key, any value" (an Overpass `[key]` presence filter). */
  value?: string;
}

// Reported bug: "Nearby" showed no results for real, populated locations.
// Root cause - every category here used to require an EXACT single tag
// value (e.g. amenity=restaurant only), built from a hand-parsed regex over
// strings like "[amenity=restaurant]". That missed two things constantly
// present in real-world OSM data: (1) common synonym tags real mappers use
// (amenity=fast_food, tourism=motel, healthcare=hospital, leisure=garden,
// railway=station...), and (2) "shopping" only matched shop=mall/
// supermarket/department_store - it never matched the far more common case
// of individual small shops (shop=clothes, shop=convenience, shop=bakery,
// ...), even though the GIS evidence scorer (api/gis.ts) already treats ANY
// shop=* tag as real commercial evidence. A `{ key }` filter with no value
// now means "has this key, any value" so "Shopping" and "Transit" match the
// same way the evidence scorer already does, instead of a narrow allowlist.
const CATEGORY_FILTERS: Record<string, TagFilter[]> = {
  restaurants: [{ key: "amenity", value: "restaurant" }, { key: "amenity", value: "fast_food" }],
  cafes: [{ key: "amenity", value: "cafe" }],
  hotels: [{ key: "tourism", value: "hotel" }, { key: "tourism", value: "guest_house" }, { key: "tourism", value: "motel" }],
  hospitals: [{ key: "amenity", value: "hospital" }, { key: "amenity", value: "clinic" }, { key: "healthcare", value: "hospital" }],
  schools: [{ key: "amenity", value: "school" }],
  atms: [{ key: "amenity", value: "atm" }],
  banks: [{ key: "amenity", value: "bank" }],
  petrol: [{ key: "amenity", value: "fuel" }],
  shopping: [{ key: "shop" }],
  parks: [{ key: "leisure", value: "park" }, { key: "leisure", value: "garden" }],
  pharmacies: [{ key: "amenity", value: "pharmacy" }],
  police: [{ key: "amenity", value: "police" }],
  publicTransport: [{ key: "highway", value: "bus_stop" }, { key: "public_transport" }, { key: "railway", value: "station" }],
};

// OSM's built environment - buildings, shops, amenities, POIs - changes over
// days and weeks, not minutes, so a short TTL bought nothing and cost a great
// deal: every repeat view re-queried Overpass's free public mirrors, which are
// the least reliable dependency in this app and were actively rate-limiting us.
// Six hours matches what officials.ts already uses for similarly slow-moving
// data. This is a per-instance in-memory cache on serverless (see cache.ts), so
// it evaporates on a cold start - it reduces load and speeds up repeat views,
// it is not a durability guarantee.
interface CachedSearch {
  elements: OverpassElement[];
  dataAsOf: string | null;
  fetchedAt: string;
}

const cache = new TtlCache<CachedSearch>(6 * 60 * 60 * 1000);
/**
 * The last good answer for each search, kept for a week.
 *
 * Only ever read when every mirror has failed. Hospitals and schools do not
 * move in a week, so an answer from a few days ago, clearly labelled with its
 * date, is far more use to someone than "temporarily unavailable" - which is
 * what every visitor got during the November 2026 Overpass overload.
 */
const lastGood = new TtlCache<CachedSearch>(7 * 24 * 60 * 60 * 1000);
/*
  Answers read from OpenFreeMap's map tiles while Overpass is down
  (api/_lib/tileBackups.ts), kept ten minutes: long enough to spare the tiles
  a repeat read, short enough that the full answer returns soon after
  Overpass does.
*/
const backupCache = new TtlCache<CachedSearch & { radiusMeters: number }>(10 * 60 * 1000);
const limiter = new RateLimiter(60_000, 20);

function haversineMeters(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.asin(Math.sqrt(h));
}

/** `{key:"amenity",value:"restaurant"}` -> `[amenity=restaurant]`; `{key:"shop"}` -> `[shop]` (any value). */
function overpassClause(f: TagFilter): string {
  return f.value !== undefined ? `[${f.key}=${f.value}]` : `[${f.key}]`;
}

function matchesFilter(tags: Record<string, string>, f: TagFilter): boolean {
  return f.value !== undefined ? tags[f.key] === f.value : !!tags[f.key];
}

function categoryOf(tags: Record<string, string>): string | null {
  for (const [cat, filterList] of Object.entries(CATEGORY_FILTERS)) {
    if (filterList.some((f) => matchesFilter(tags, f))) return cat;
  }
  return null;
}

const handler: ApiHandler = async (req, res) => {
  const point = readLatLon(req);
  const radius = Number(getQueryParam(req, "radius") ?? "1000");
  const category = getQueryParam(req, "category");

  if (!point.ok) {
    return err(res, 400, point.problem === "missing" ? "'lat' and 'lon' are required numbers." : "'lat' and 'lon' are out of range.");
  }
  const { lat, lon } = point;
  /**
   * The radius cap. This route had none, while /api/gis capped at 5000 and
   * /api/poi-evidence at 150.
   *
   * Without it, `?radius=20000000` with no category built 21 Overpass clauses
   * each searching a 20,000 km circle, and sent that to the volunteer-run
   * public mirrors. Repeat it and the mirrors ban this deployment's IP - which
   * takes out GIS evidence, Nearby, click-to-inspect, Property Intelligence
   * and every AI agent that reads them. Not a data leak; an outage, caused by
   * a query string.
   */
  if (!Number.isFinite(radius) || radius <= 0 || radius > 5000) {
    return err(res, 400, "'radius' must be between 1 and 5000 metres.");
  }
  /**
   * `Object.hasOwn`, not `CATEGORY_FILTERS[category]`.
   *
   * A plain lookup walks the prototype chain, so `?category=constructor` and
   * `?category=toString` returned something truthy, passed this check, and
   * then produced a garbage Overpass clause that threw where nothing caught
   * it. Same class of bug as the route dispatcher in api/[...path].ts.
   */
  if (category && !Object.hasOwn(CATEGORY_FILTERS, category)) return err(res, 400, `Unknown category '${category}'.`);

  const ip = getClientIp(req);
  const rate = limiter.check(ip);
  if (!rate.allowed) return err(res, 429, "Too many nearby requests. Please slow down.", "RATE_LIMITED");

  const categories = category ? [category] : Object.keys(CATEGORY_FILTERS);
  const filters = categories.flatMap((c) => CATEGORY_FILTERS[c]!);

  /**
   * One widening, and only when the first search genuinely found nothing.
   *
   * OpenStreetMap coverage is wildly uneven. In a dense city a 1 km search
   * returns more than anyone can read; across rural Canada, the American
   * interior, or any thinly-mapped region, the same search returns an empty
   * array and the panel says nothing is nearby. That is a true statement
   * about a 1 km circle and a useless one about the place, and it is what
   * users outside dense cities actually experience.
   *
   * Strictly bounded, because Overpass is volunteer-run and this route is
   * public: the retry happens at most once, only on a zero-length result
   * (never on an error, where a second query just doubles the load on a
   * service already struggling), and never when the caller already asked for
   * a radius at or above the widened one. The response reports which radius
   * the results actually came from, so the UI can say so rather than quietly
   * changing the question it answered.
   */
  const WIDENED_RADIUS_METERS = 5000;
  const shouldWiden = radius < WIDENED_RADIUS_METERS;

  const keyFor = (metres: number) => `${lat.toFixed(4)},${lon.toFixed(4)},${metres},${categories.join(",")}`;

  const searchAt = async (metres: number): Promise<CachedSearch> => {
    const key = keyFor(metres);
    const hit = cache.get(key);
    if (hit) return hit;
    const clauses = filters.map((f) => `nwr(around:${metres},${lat},${lon})${overpassClause(f)};`).join("\n");
    const found = await runOverpassQueryDetailed(`[out:json][timeout:20];(${clauses});out center tags;`);
    const entry: CachedSearch = { ...found, fetchedAt: new Date().toISOString() };
    // Empty answers are not kept, same rule as api/_routes/gis.ts: a mirror
    // occasionally returns nothing for a well-mapped place, and pinning that
    // for hours made a busy street read as empty long after it recovered.
    if (entry.elements.length > 0) {
      cache.set(key, entry);
      lastGood.set(key, entry);
    }
    return entry;
  };

  interface Answer {
    search: CachedSearch;
    searchedRadius: number;
    widened: boolean;
    stale?: boolean;
    fromTiles?: boolean;
  }

  const fromOverpass = async (): Promise<Answer> => {
    const first = await searchAt(radius);
    if (first.elements.length === 0 && shouldWiden) {
      const wider = await searchAt(WIDENED_RADIUS_METERS);
      if (wider.elements.length > 0) return { search: wider, searchedRadius: WIDENED_RADIUS_METERS, widened: true };
    }
    return { search: first, searchedRadius: radius, widened: false };
  };

  /*
    Without a fresh Overpass answer: the last good one for this search, then
    the map tiles. The tiles hold every kind of place, so only the ones in
    the categories asked for are kept, and the search widens once on an
    empty answer, the same rule as above.
  */
  const inCategories = (el: OverpassElement) => filters.some((f) => matchesFilter(el.tags ?? {}, f));
  const fromTilesAt = async (metres: number) => {
    const key = keyFor(metres);
    const kept = backupCache.get(key);
    if (kept) return kept;
    const read = await nearbyFromTiles(lat, lon, metres);
    const found = { elements: read.elements.filter(inCategories), dataAsOf: read.dataAsOf, fetchedAt: new Date().toISOString(), radiusMeters: read.radiusMeters };
    backupCache.set(key, found);
    return found;
  };
  const fromBackup = async (): Promise<Answer | null> => {
    const earlier = lastGood.get(keyFor(radius));
    if (earlier) return { search: earlier, searchedRadius: radius, widened: false, stale: true };
    const first = await fromTilesAt(radius);
    if (first.elements.length === 0 && shouldWiden) {
      const wider = await fromTilesAt(WIDENED_RADIUS_METERS);
      if (wider.elements.length > 0) return { search: wider, searchedRadius: wider.radiusMeters, widened: true, fromTiles: true };
    }
    return { search: first, searchedRadius: first.radiusMeters, widened: false, fromTiles: true };
  };

  const outcome = await overpassOrBackup(fromOverpass, fromBackup, { label: "api/nearby" });
  if (outcome.kind === "failed") {
    console.error("[api/nearby]", outcome.error);
    /*
      Plain language, no internals. The old message was "Nearby places are
      temporarily unavailable (All 6 OpenStreetMap data mirrors failed to
      respond.)" - accurate, but it told a visitor about mirrors, and not
      what to do. This says what happened and the one useful action.
    */
    const message =
      outcome.error instanceof OverpassUnavailableError
        ? "OpenStreetMap's free map-data servers are overloaded right now, so places can't be counted. Please try again in a minute."
        : "Nearby places could not be loaded just now. Please try again in a minute.";
    return err(res, 502, message, "PROVIDER_UNAVAILABLE");
  }
  const { search, searchedRadius, widened } = outcome.value;
  const stale = Boolean(outcome.value.stale);
  const fromTiles = Boolean(outcome.value.fromTiles);

  // A fallback answer must not be pinned in the CDN for six hours: the next
  // visitor should get a fresh one as soon as the mirrors recover.
  if (stale) res.setHeader("Cache-Control", "public, max-age=0, s-maxage=120");
  else if (fromTiles) res.setHeader("Cache-Control", BACKUP_CACHE_CONTROL);

  const elements = search.elements;

  const found = elements
    .map((el) => {
      const coords = normalizeElement(el);
      if (!coords) return null;
      const tags = el.tags || {};
      const cat = categoryOf(tags);
      if (!cat) return null;
      return {
        // Places read from the map tiles have no OpenStreetMap id (see api/_lib/tileBackups.ts).
        id: el.id > 0 ? `${el.type}/${el.id}` : `tiles/${-el.id}`,
        name: tags.name || cat,
        category: cat,
        lat: coords.lat,
        lon: coords.lon,
        distanceMeters: Math.round(haversineMeters({ lat, lon }, coords)),
        tags,
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null)
    .sort((a, b) => a.distanceMeters - b.distanceMeters);
  const items = found.slice(0, 60);

  /*
    How many of each kind there are, and the closest of each, counted over
    everything found, not over the 60 closest places listed.

    Reported 14 December 2026: Ask maNOWj said "13 hospitals and clinics
    within 1 km" of Koti, then "6" a minute later. There are 18. The AI
    counted the list, and the list is the 60 closest places of every kind,
    so hospitals beyond the 60th place were left out, and how many depended
    on how many shops happened to be closer. City pages counted the same
    capped list and could never show more than 60.
  */
  const counts: Record<string, number> = {};
  const closest: Record<string, { name: string; distanceMeters: number; lat: number; lon: number }> = {};
  for (const item of found) {
    // Counted where the map draws it, at its middle. OpenStreetMap's search
    // also returns a building or campus that only reaches into the circle,
    // with its middle outside; counting those made Ask maNOWj say one or two
    // more than the dots it marked on the map (14 December 2026).
    if (item.distanceMeters > searchedRadius) continue;
    counts[item.category] = (counts[item.category] ?? 0) + 1;
    closest[item.category] ??= { name: item.name, distanceMeters: item.distanceMeters, lat: item.lat, lon: item.lon };
  }

  ok(res, {
    items,
    counts,
    closest,
    source: fromTiles ? TILES_SOURCE : "OpenStreetMap / Overpass",
    // Read from OpenFreeMap's map tiles because Overpass did not answer: the
    // panel says so, and that some kinds of shop are not in the tiles.
    ...(fromTiles ? { fallback: "openfreemap" as const } : {}),
    // The radius the results actually came from, which is not always the one
    // that was asked for. `requestedRadiusMeters` is kept alongside it so the
    // UI can tell the reader the search was widened rather than silently
    // answering a different question.
    radiusMeters: searchedRadius,
    requestedRadiusMeters: radius,
    widened,
    // How current the OpenStreetMap data is (the mirror's replica timestamp),
    // and - only when every mirror failed and a saved answer was used instead
    // - that this is a saved answer and when it was fetched. The UI shows both.
    dataAsOf: search.dataAsOf,
    stale,
    fetchedAt: search.fetchedAt,
  });
};

export default withMaintenanceGuard(withEdgeCache(21600)(handler));
