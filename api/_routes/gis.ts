import type { ApiHandler } from "../_lib/http.js";
import { withMaintenanceGuard } from "../_lib/maintenance.js";
import { ok, err, getQueryParam, getClientIp, withEdgeCache, readLatLon, OUT_OF_RANGE_MESSAGE } from "../_lib/http.js";
import { TtlCache, RateLimiter } from "../_lib/cache.js";
import { runOverpassQueryDetailed, buildEvidenceQuery, normalizeElement, OverpassUnavailableError, type OverpassElement } from "../_lib/overpass.js";
import { overpassOrBackup, BACKUP_CACHE_CONTROL } from "../_lib/mapBackup.js";
import { evidenceFromTiles } from "../_lib/tileBackups.js";
import { TILES_SOURCE } from "../_lib/tileReader.js";

const ALLOWED_RADII = [100, 250, 500, 1000, 2000, 5000];
const MAX_CUSTOM_RADIUS = 5000;

export interface GISFeatureDto {
  id: number;
  osmType: "node" | "way" | "relation";
  lat: number;
  lon: number;
  tags: Record<string, string>;
}

// OSM's built environment - buildings, shops, amenities, POIs - changes over
// days and weeks, not minutes, so a short TTL bought nothing and cost a great
// deal: every repeat view re-queried Overpass's free public mirrors, which are
// the least reliable dependency in this app and were actively rate-limiting us.
// Six hours matches what officials.ts already uses for similarly slow-moving
// data. This is a per-instance in-memory cache on serverless (see cache.ts), so
// it evaporates on a cold start - it reduces load and speeds up repeat views,
// it is not a durability guarantee.
/*
  The retrieval time is cached WITH the data. It used to be stamped fresh on
  every response, so an answer up to six hours old went out labelled as
  fetched this second, and the panel's "retrieved at" was a claim about the
  request, not about the data.
*/
interface Reading {
  elements: OverpassElement[];
  fetchedAt: string;
  incomplete?: boolean;
}
const cache = new TtlCache<Reading>(6 * 60 * 60 * 1000);
// The last good answer for each place, kept a day as a stand-in when every map-data server is down (see property.ts).
const lastGood = new TtlCache<Reading>(24 * 60 * 60 * 1000);
/*
  Readings from OpenFreeMap's map tiles while Overpass is down
  (api/_lib/tileBackups.ts), kept ten minutes, with the radius they cover.
*/
const backupCache = new TtlCache<Reading & { radiusMeters: number; dataAsOf: string | null }>(10 * 60 * 1000);
const limiter = new RateLimiter(60_000, 20);

/** Score buckets, shared by the weighted totals and the subject feature. */
export type ScoreCategory = "commercial" | "residential" | "industrial" | "institutional" | "landmark" | "transport";

/**
 * The feature you are actually standing on.
 *
 * Reported by users in three countries, and correct: Waverock in Hyderabad
 * is a large commercial office complex, and this app called it RESIDENTIAL
 * at 68% confidence with a VERIFIED badge. The arithmetic was working
 * exactly as written: 40 residential buildings within 250m scored 80, the 6
 * shops and 10 offices scored 43, and residential won.
 *
 * The flaw was never the weights. It was that every feature inside the
 * radius counted the same whether it sat under the pin or 249 metres away,
 * so the question being answered was "what is this neighbourhood mostly
 * made of" while the panel presented the answer as "what is this property".
 * Residential buildings are the most numerous building type in nearly every
 * populated place on earth, so any commercial building surrounded by
 * ordinary city fabric lost. That is structural, not regional, which is why
 * it was wrong on roughly two thirds of locations tested worldwide.
 *
 * A property classification has an obvious primary source of truth: the
 * mapped feature at the point. If there is one, it IS the property, and the
 * surroundings are context. A house in a business district is a house.
 */
export interface SubjectFeature {
  /** The OSM name, when it has one, so the reader can check the claim. */
  name?: string;
  /** Plain-language description of the tag that classified it. */
  kind: string;
  category: ScoreCategory;
  distanceMeters: number;
}

/** How close a feature has to be to count as "the thing you clicked". */
const SUBJECT_RADIUS_M = 35;

/**
 * Metres between two points, flat-earth.
 *
 * Accurate to well under a metre across the few hundred metres this works
 * over, and deliberately not turf: this file runs in a serverless function
 * where cold-start time is paid on every request that misses the cache.
 */
function metresBetween(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const perDegree = 111_320;
  const dLat = (a.lat - b.lat) * perDegree;
  const dLon = (a.lon - b.lon) * perDegree * Math.cos(((a.lat + b.lat) / 2) * (Math.PI / 180));
  return Math.hypot(dLat, dLon);
}

/**
 * Distance decay. 1.0 at the pin, 0.5 at `halfMetres`, and falling away
 * roughly with the square after that.
 *
 * `halfMetres` scales with the chosen radius rather than being fixed: a user
 * who widens the search to 1 km is explicitly asking about a wider area, and
 * should not get an answer still dominated by the 50 metres around the pin.
 */
function distanceWeight(distanceMetres: number, halfMetres: number): number {
  const ratio = distanceMetres / halfMetres;
  return 1 / (1 + ratio * ratio);
}

/**
 * Amenities that are a business occupying a building. Everything else tagged
 * amenity=* (benches, bins, parking, toilets, fountains, post boxes, charging
 * points, an ATM on a wall) is street furniture or infrastructure: real, and
 * counted for the area, but never the use of the building you clicked.
 */
const COMMERCIAL_AMENITIES = new Set([
  "restaurant", "cafe", "fast_food", "food_court", "bar", "pub", "biergarten", "ice_cream",
  "bank", "bureau_de_change", "money_transfer", "pharmacy", "marketplace", "fuel",
  "car_wash", "car_rental", "cinema", "theatre", "nightclub", "casino", "internet_cafe",
  "coworking_space", "dentist", "doctors", "clinic", "veterinary", "driving_school",
]);

/** Places to stay: a business, whatever the tourism tag calls it. */
const LODGING = new Set(["hotel", "hostel", "guest_house", "motel", "apartment", "chalet"]);

/** Visitor sites that are a place in their own right, not a sign or a view. */
const VISITOR_SITES = new Set(["museum", "gallery", "attraction", "theme_park", "zoo", "aquarium"]);

/** Which score bucket a feature belongs to, most specific tag first, or null. */
function categoryOf(tags: Record<string, string>): { category: ScoreCategory; kind: string } | null {
  if (tags.shop) return { category: "commercial", kind: `${tags.shop.replace(/_/g, " ")} shop` };
  if (tags.office) return { category: "commercial", kind: `${tags.office.replace(/_/g, " ")} office` };
  if (tags.building === "office") return { category: "commercial", kind: "office building" };
  if (["commercial", "retail", "supermarket", "kiosk", "shop"].includes(tags.building ?? ""))
    return { category: "commercial", kind: `${tags.building} building` };
  if (["industrial", "warehouse", "factory"].includes(tags.building ?? ""))
    return { category: "industrial", kind: `${tags.building} building` };
  if (["school", "hospital", "college", "university", "government", "civic"].includes(tags.building ?? ""))
    return { category: "institutional", kind: `${tags.building} building` };
  if (["residential", "house", "apartments", "detached", "terrace"].includes(tags.building ?? ""))
    return { category: "residential", kind: `${tags.building} building` };
  if (["school", "college", "university", "hospital", "place_of_worship", "police", "townhall"].includes(tags.amenity ?? ""))
    return { category: "institutional", kind: (tags.amenity ?? "").replace(/_/g, " ") };
  /*
    Only things that ARE a use of a building can be "the thing you clicked".

    This used to take any amenity as commercial, any tourism tag as a
    landmark and any transit tag as transport. So a bench, a parking space,
    a waste bin or a drinking fountain within 35m made the building you were
    pointing at "Commercial", at VERIFIED confidence, overruling everything
    around it. A bus-stop pole outside an apartment block made the block
    "Transport"; a tourist information board made it a "Landmark". Those are
    still counted as evidence about the AREA below. They just cannot claim to
    be the building.
  */
  if (tags.amenity && COMMERCIAL_AMENITIES.has(tags.amenity))
    return { category: "commercial", kind: tags.amenity.replace(/_/g, " ") };
  if (tags.tourism && LODGING.has(tags.tourism)) return { category: "commercial", kind: tags.tourism.replace(/_/g, " ") };
  if (tags.tourism && VISITOR_SITES.has(tags.tourism)) return { category: "landmark", kind: tags.tourism.replace(/_/g, " ") };
  if (
    tags.railway === "station" ||
    tags.railway === "halt" ||
    tags.public_transport === "station" ||
    tags.amenity === "bus_station" ||
    tags.building === "train_station" ||
    tags.building === "transportation"
  )
    return { category: "transport", kind: "station" };
  /*
    Landuse is deliberately last and never a subject. A landuse=residential
    polygon can cover a whole suburb, so its centroid says nothing about
    where you are standing - treating one as "the thing you clicked" is how
    a single zoning polygon could overrule the building you are inside.
  */
  if (tags.landuse === "residential") return { category: "residential", kind: "residential land" };
  if (tags.landuse === "commercial" || tags.landuse === "retail")
    return { category: "commercial", kind: `${tags.landuse} land` };
  if (tags.landuse === "industrial" || tags.industrial) return { category: "industrial", kind: "industrial land" };
  return null;
}

const NEVER_A_SUBJECT = new Set(["residential land", "commercial land", "retail land", "industrial land"]);

export function classifyFeatures(
  elements: OverpassElement[],
  /**
   * The point being asked about. Optional so the click-to-inspect route and
   * the existing tests keep their unweighted behaviour; when it is absent
   * every feature weighs 1, which is exactly what this used to do.
   */
  center?: { lat: number; lon: number },
  radiusMeters = 250
) {
  const counts = {
    buildings: 0,
    shops: 0,
    offices: 0,
    residential: 0,
    industrial: 0,
    institutional: 0,
    amenities: 0,
    tourism: 0,
    transport: 0,
  };

  /*
    Raw counts and weighted counts are kept apart on purpose.

    `counts` stays exactly as it was: "40 residential buildings within 250m"
    is a true and useful statement about the area, and the Evidence tab
    should keep saying it. Only the SCORES, which decide the classification,
    are weighted by distance. Changing the counts to fractions would have
    made the evidence list unreadable to fix a problem the evidence list
    never had.
  */
  const weighted = { shops: 0, offices: 0, residential: 0, industrial: 0, institutional: 0, amenities: 0, tourism: 0, transport: 0 };
  const halfMetres = Math.max(40, radiusMeters * 0.2);
  let subject: SubjectFeature | null = null;

  for (const el of elements) {
    const tags = el.tags || {};

    // Distance from the pin, and the weight that follows from it.
    let weight = 1;
    if (center) {
      const at = el.lat !== undefined && el.lon !== undefined ? { lat: el.lat, lon: el.lon } : el.center;
      if (!at) continue;
      const distance = metresBetween(center, at);
      weight = distanceWeight(distance, halfMetres);

      const classified = categoryOf(tags);
      if (
        classified &&
        !NEVER_A_SUBJECT.has(classified.kind) &&
        distance <= SUBJECT_RADIUS_M &&
        (!subject || distance < subject.distanceMeters)
      ) {
        subject = {
          name: typeof tags.name === "string" ? tags.name : undefined,
          kind: classified.kind,
          category: classified.category,
          distanceMeters: Math.round(distance),
        };
      }
    }

    if (tags.building) {
      counts.buildings += 1;
      if (["residential", "house", "apartments", "detached", "terrace"].includes(tags.building)) {
        counts.residential += 1;
        weighted.residential += weight;
      }
      if (["industrial", "warehouse", "factory"].includes(tags.building)) {
        counts.industrial += 1;
        weighted.industrial += weight;
      }
      if (["school", "hospital", "college", "university", "government", "civic"].includes(tags.building)) {
        counts.institutional += 1;
        weighted.institutional += weight;
      }
      // A building's own `building=*` subtype can directly say "this is a
      // commercial building" (building=commercial/retail/supermarket/kiosk/
      // shop) or "this is an office building" (building=office), even when
      // nothing else on that same way carries a separate shop=/office= tag.
      // Before this, only residential/industrial/institutional building
      // subtypes fed their matching score - a building tagged
      // building=commercial or building=retail contributed NOTHING to the
      // commercial score below, so a genuinely 100% commercial property
      // sitting anywhere near ordinary residential buildings (true of
      // almost every real address) lost to Residential purely because
      // commercial building subtypes were invisible to the scorer while
      // residential ones weren't. Reported bug: a real commercial property
      // was classified Residential.
      if (["commercial", "retail", "supermarket", "kiosk", "shop"].includes(tags.building)) {
        counts.shops += 1;
        weighted.shops += weight;
      }
      if (tags.building === "office") {
        counts.offices += 1;
        weighted.offices += weight;
      }
    }
    if (tags.shop) {
      counts.shops += 1;
      weighted.shops += weight;
    }
    if (tags.office) {
      counts.offices += 1;
      weighted.offices += weight;
    }
    if (tags.landuse === "residential") {
      counts.residential += 1;
      weighted.residential += weight;
    }
    // Same asymmetry one level up: landuse=residential counted, but a zone
    // explicitly tagged landuse=commercial/landuse=retail (very common for
    // a business district) never did - the other half of the same bug.
    if (tags.landuse === "commercial" || tags.landuse === "retail") {
      counts.shops += 1;
      weighted.shops += weight;
    }
    if (tags.landuse === "industrial" || tags.industrial) {
      counts.industrial += 1;
      weighted.industrial += weight;
    }
    if (tags.amenity) {
      counts.amenities += 1;
      weighted.amenities += weight;
      if (["school", "college", "university", "hospital", "place_of_worship", "police", "townhall"].includes(tags.amenity)) {
        counts.institutional += 1;
        weighted.institutional += weight;
      }
    }
    // buildEvidenceQuery already fetches tourism=* (attractions, monuments,
    // museums, viewpoints, hotels, ...) and transit infrastructure
    // (railway=*, public_transport=*, highway=bus_stop) alongside
    // buildings/shops/offices/amenities, but until now nothing ever counted
    // them. A landmark like the Eiffel Tower is tagged tourism=attraction
    // with no building/shop/office/amenity tag on its own node at all - so
    // its own OSM entry contributed ZERO evidence, and the location came
    // back "Unknown" despite Overpass returning real data for
    // exactly the thing being looked up. Same blind spot for a location
    // dominated by a transit hub. See analyzeProperty() in
    // propertyAnalyzer.ts, which is the other half of this fix.
    if (tags.tourism) {
      counts.tourism += 1;
      weighted.tourism += weight;
    }
    if (tags.railway || tags.public_transport || tags.highway === "bus_stop") {
      counts.transport += 1;
      weighted.transport += weight;
    }
  }

  // Same multipliers as before. They were never the problem, and changing
  // them at the same time as the weighting would make it impossible to tell
  // which change moved a given result.
  const commercial = weighted.shops * 3 + weighted.offices * 2 + weighted.amenities * 0.5;
  const residential = weighted.residential * 2;
  const industrial = weighted.industrial * 3;
  const institutional = weighted.institutional * 2.5;
  const landmark = weighted.tourism * 2.5;
  const transport = weighted.transport * 2;

  const round = (n: number) => Math.round(n);

  return {
    counts,
    scores: {
      commercial: round(commercial),
      residential: round(residential),
      industrial: round(industrial),
      institutional: round(institutional),
      landmark: round(landmark),
      transport: round(transport),
    },
    subject,
  };
}

/**
 * How much real evidence Overpass actually returned, across every bucket
 * classifyFeatures tracks - used to decide "Unknown" (api/gis.ts's
 * GIS Evidence panel and analyzeProperty() both need this same number, so it
 * lives here once rather than drifting between two hand-copied sums, which
 * is exactly how the Eiffel Tower bug above happened: totalEvidence used to
 * only sum 4 of the (now 9) count buckets, so real evidence sitting in the
 * other buckets read as zero.
 */
export function totalEvidenceCount(counts: ReturnType<typeof classifyFeatures>["counts"]): number {
  return Object.values(counts).reduce((sum, n) => sum + n, 0);
}

const handler: ApiHandler = async (req, res) => {
  const point = readLatLon(req);
  const radius = Number(getQueryParam(req, "radius") ?? "250");

  if (!point.ok) {
    return err(res, 400, point.problem === "missing" ? "Query parameters 'lat' and 'lon' are required numbers." : OUT_OF_RANGE_MESSAGE);
  }
  const { lat, lon } = point;
  if (!Number.isFinite(radius) || radius <= 0 || radius > MAX_CUSTOM_RADIUS) {
    return err(res, 400, `Radius must be between 1 and ${MAX_CUSTOM_RADIUS} meters.`);
  }

  const ip = getClientIp(req);
  const rate = limiter.check(ip);
  if (!rate.allowed) return err(res, 429, "Too many GIS requests. Please slow down.", "RATE_LIMITED");

  const cacheKey = `${lat.toFixed(4)},${lon.toFixed(4)},${radius}`;
  let cached: Reading | undefined = cache.get(cacheKey);
  let stale = false;
  let tiles: { radiusMeters: number; dataAsOf: string | null } | null = null;

  if (!cached) {
    const outcome = await overpassOrBackup(
      async () => {
        const answer = await runOverpassQueryDetailed(buildEvidenceQuery(lat, lon, radius));
        const reading: Reading = { elements: answer.elements, fetchedAt: new Date().toISOString(), incomplete: Boolean(answer.incomplete) };
        /*
          An empty answer is not kept for six hours. Overpass mirrors do
          occasionally return nothing for a well-mapped place, and caching that
          here and at the CDN made the spot read "Unknown" for hours after the
          mirror had recovered. Empty results are rare and cheap to ask again.
        */
        // A result Overpass flagged as cut short is not kept either: the next
        // request may well get the whole list.
        if (reading.elements.length > 0 && !reading.incomplete) {
          cache.set(cacheKey, reading);
          lastGood.set(cacheKey, reading);
        }
        return reading;
      },
      // Without a fresh Overpass answer: the last good one for this place, then the map tiles.
      async () => {
        const earlier = lastGood.get(cacheKey);
        if (earlier) return { reading: earlier, stale: true };
        let read = backupCache.get(cacheKey);
        if (!read) {
          const fromTiles = await evidenceFromTiles(lat, lon, radius);
          // Always incomplete: tiles keep no building types and not every kind of shop.
          read = { elements: fromTiles.elements, fetchedAt: new Date().toISOString(), incomplete: true, radiusMeters: fromTiles.radiusMeters, dataAsOf: fromTiles.dataAsOf };
          backupCache.set(cacheKey, read);
        }
        return { reading: read, tiles: { radiusMeters: read.radiusMeters, dataAsOf: read.dataAsOf } };
      },
      { label: "api/gis" }
    );

    if (outcome.kind === "failed") {
      console.error("[api/gis]", outcome.error);
      // Plain language, same as /api/nearby: say what happened and what to do,
      // not which internal mirrors failed.
      const message =
        outcome.error instanceof OverpassUnavailableError
          ? "OpenStreetMap's free map-data servers are overloaded right now, so this place can't be analysed. Please try again in a minute."
          : "Map data for this place could not be loaded just now. Please try again in a minute.";
      return err(res, 502, message, "PROVIDER_UNAVAILABLE");
    }
    if (outcome.kind === "overpass") cached = outcome.value;
    else {
      cached = outcome.value.reading;
      stale = Boolean(outcome.value.stale);
      tiles = outcome.value.tiles ?? null;
    }
  }

  const { elements, fetchedAt, incomplete } = cached;
  if (elements.length === 0 || incomplete) res.setHeader("Cache-Control", "public, max-age=60, s-maxage=300, stale-while-revalidate=60");
  // The last good answer, as it was and with the time it was read (fetchedAt), kept by nobody.
  if (stale) res.setHeader("Cache-Control", "no-store");
  else if (tiles) res.setHeader("Cache-Control", BACKUP_CACHE_CONTROL);
  const features: GISFeatureDto[] = elements
    .map((el) => {
      const coords = normalizeElement(el);
      if (!coords) return null;
      return { id: el.id, osmType: el.type, lat: coords.lat, lon: coords.lon, tags: el.tags || {} };
    })
    .filter((f): f is GISFeatureDto => f !== null);

  // The point being asked about, and the radius, so the scores are weighted
  // toward what is actually at that point. See classifyFeatures. A tile
  // reading can cover a smaller circle than the one asked for.
  const radiusRead = tiles?.radiusMeters ?? radius;
  const { counts, scores, subject } = classifyFeatures(elements, { lat, lon }, radiusRead);

  ok(res, {
    evidence: {
      trust: "verified" as const,
      radiusMeters: radiusRead,
      counts,
      scores,
      subject,
      features,
      source: tiles ? TILES_SOURCE : "OpenStreetMap / Overpass",
      fetchedAt,
      // Overpass stopped part-way, so the counts above may be low. The panels
      // say so instead of presenting them as complete.
      incomplete: Boolean(incomplete),
      // Read from OpenFreeMap's map tiles because Overpass did not answer,
      // and when the tiles were built. The panels say which counts can be low.
      ...(tiles ? { fallback: "openfreemap" as const, dataAsOf: tiles.dataAsOf } : {}),
    },
    allowedRadii: ALLOWED_RADII,
  });
};

export default withMaintenanceGuard(withEdgeCache(21600)(handler));
