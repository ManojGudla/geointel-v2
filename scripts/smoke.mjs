#!/usr/bin/env node
/**
 * Smoke test of a live deployment: every feature's server route, once.
 *
 *   node scripts/smoke.mjs https://www.manowj.com [--no-ai]
 *
 * Why it exists. On 29 November 2026 a change passed every unit test and
 * the build, deployed, and took the whole API down (every route answered
 * HTTP 500) because the server could not load one import. Nothing had
 * asked the real deployment a single question. This does, right after each
 * production deploy and every few hours (.github/workflows/smoke.yml), and
 * fails loudly so GitHub emails the owner.
 *
 * It tells our breakage from someone else's outage:
 *   FAIL  the route crashed (HTTP 500), answered something that is not our
 *         JSON envelope, or answered 200 without the data it promises.
 *         That is a bug in a deploy: roll back, then fix.
 *   WARN  an outside service is down or busy (OpenStreetMap's map servers,
 *         Nominatim, Wikidata, Google News, the AI providers), reported by
 *         the route in its proper error envelope. Not a deploy problem.
 * Only FAILs make the run fail.
 *
 * One AI question is asked (a single short agent answer) unless --no-ai.
 *
 * It also fetches one small picture from each map provider that visitors'
 * browsers load directly (street, terrain, satellite and dark maps, and the
 * Esri backups), since no route of ours touches those.
 */

const args = process.argv.slice(2);
const base = (args.find((a) => /^https?:\/\//.test(a)) || "").replace(/\/$/, "");
const withAi = !args.includes("--no-ai");
if (!base) {
  console.error("Usage: node scripts/smoke.mjs https://<deployment> [--no-ai]");
  process.exit(2);
}

const HYD = { lat: 17.385, lon: 78.4867 };
const WAVE_ROCK = { lat: 17.4197, lon: 78.3475 };
const qs = (o) => new URLSearchParams(Object.entries(o).map(([k, v]) => [k, String(v)])).toString();

/** Each check: a request, and what a working answer must contain. */
/** Said beside a PASS that came from a backup (api/_lib/tileBackups.ts, api/_lib/propertySiteNominatim.ts). */
const backupNote = (fallback) =>
  fallback === "openfreemap" ? "answered from the map-tile backup (Overpass is down)" : fallback === "nominatim" ? "answered from the Nominatim backup (Overpass is down)" : undefined;

const CHECKS = [
  { name: "Home page", path: "/", html: true, expect: (t) => /maNOWj/i.test(t) },
  { name: "Health", path: "/api/health", expect: (d) => d && typeof d === "object" },
  { name: "Status", path: "/api/status", expect: (d) => Array.isArray(d.dependencies) && d.dependencies.length > 0 },
  { name: "Search", path: `/api/geocode?${qs({ q: "Charminar" })}`, expect: (d) => Array.isArray(d.results) },
  { name: "Address of a point", path: `/api/reverse-geocode?${qs(HYD)}`, expect: (d) => d.location && typeof d.location.lat === "number" },
  { name: "Weather", path: `/api/weather?${qs(HYD)}`, expect: (d) => d.weather && typeof d.weather === "object" },
  { name: "Area evidence (GIS)", path: `/api/gis?${qs({ ...HYD, radius: 500 })}`, expect: (d) => d.evidence && d.evidence.counts, noteIf: (d) => backupNote(d.evidence?.fallback) },
  { name: "Property type", path: `/api/property?${qs(WAVE_ROCK)}`, expect: (d) => d.site && "building" in d.site, noteIf: (d) => backupNote(d.site?.fallback) },
  { name: "Site and construction", path: `/api/site?${qs({ ...HYD, radius: 600 })}`, expect: (d) => Array.isArray(d.features) && d.counts, noteIf: (d) => backupNote(d.fallback) },
  { name: "Nearby places", path: `/api/nearby?${qs({ ...HYD, radius: 1000, category: "hospitals" })}`, expect: (d) => Array.isArray(d.items), noteIf: (d) => backupNote(d.fallback) },
  { name: "3D buildings", path: `/api/buildings?${qs({ south: 17.384, west: 78.485, north: 17.386, east: 78.488 })}`, expect: (d) => Array.isArray(d.buildings), noteIf: (d) => backupNote(d.fallback) },
  { name: "Population", path: `/api/population?${qs(HYD)}`, expect: (d) => "population" in d },
  { name: "Officials", path: `/api/officials?${qs({ country: "India", countryCode: "IN", state: "Telangana", city: "Hyderabad" })}`, expect: (d) => Array.isArray(d.officials) },
  { name: "News", path: `/api/news?${qs({ place: "Hyderabad", area: "Gachibowli" })}`, expect: (d) => Array.isArray(d.articles) && d.articles.length > 0 },
  { name: "Directions", path: `/api/route?${qs({ fromLat: 17.385, fromLon: 78.4867, toLat: 17.4474, toLon: 78.3762, mode: "car" })}`, expect: (d) => d && typeof d === "object" },
  // Road problems on a short Hitech City route (v3.7.24). Live closures need a TomTom key; without one this still reads the map tiles.
  {
    name: "Road problems on a route",
    path: "/api/road-issues",
    method: "POST",
    body: { line: [[78.3762, 17.4474], [78.3815, 17.4475], [78.3874, 17.4435]] },
    expect: (d) => Array.isArray(d.issues) && typeof d.live === "boolean",
    warnIf: (d) => (!d.mappedChecked ? "the map tiles for roads being built didn't answer" : null),
    noteIf: (d) => (d.live ? "live check by TomTom" : "no live check (no TomTom key)"),
  },
  // Live traffic (v3.7.28): whether the site has a TomTom key, and with one, a Hyderabad tile as a visitor's map loads it.
  {
    name: "Live traffic",
    path: `/api/traffic?${qs({ kind: "status" })}`,
    expect: (d) => typeof d.available === "boolean",
    noteIf: (d) => (d.available ? "TomTom key set" : "no TomTom key: the layer says it isn't set up"),
    next: (d) => (d.available ? { name: "Live traffic picture", url: `${base}/api/traffic?${qs({ kind: "flow", z: 12, x: 2941, y: 1847, t: 0 })}`, image: true } : null),
  },
  { name: "Air quality", path: `/api/live?${qs({ layer: "air-quality", ...HYD })}`, expect: (d) => d && typeof d === "object" },
  // The live map layers (17 December 2026): only air quality was asked before.
  {
    name: "Rain radar",
    path: `/api/live?${qs({ layer: "radar" })}`,
    expect: (d) => typeof d.tileUrl === "string" && d.tileUrl.includes("{z}"),
    // Then one picture of India from the frame it named, as a visitor's map loads it.
    next: (d) => ({ name: "Rain radar picture", url: d.tileUrl.replace("{z}", "3").replace("{x}", "5").replace("{y}", "3"), image: true }),
  },
  { name: "Earthquakes", path: `/api/live?${qs({ layer: "earthquakes", window: "day" })}`, expect: (d) => Array.isArray(d.events) },
  { name: "Imagery dates", path: "/api/imagery-versions", expect: (d) => Array.isArray(d.versions) },
  // The anonymous visit count (src/features/analytics/visitCount.ts). Vercel
  // serves this script only while Web Analytics is switched on for the
  // project; off is a setting, not breakage, so it is a WARN, not a FAIL.
  {
    name: "Visit counting script",
    path: "/_vercel/insights/script.js",
    script: true,
    warnWhy: (status) => `HTTP ${status}: visitor counting is off (Vercel, project, Analytics, Enable, then redeploy)`,
  },
  // Sentinel-2 passes every land area every few days, so a photo older than
  // 30 days on land means the lookup is broken, not that there is none.
  {
    name: "Latest satellite photo",
    path: `/api/satellite?${qs({ lat: 17.39, lon: 78.49 })}`,
    expect: (d) => d.latest && /^\d{4}-\d{2}-\d{2}$/.test(d.latest.date) && Date.now() - Date.parse(d.latest.date) < 30 * 86_400_000,
  },
  // The open Pacific: must be "no photo", never the 2019 world-wide footprint.
  { name: "Satellite photo, open ocean", path: `/api/satellite?${qs({ lat: 0, lon: -150 })}`, expect: (d) => d.latest === null },
  ...(withAi
    ? [
        {
          name: "AI agent (one short answer)",
          path: "/api/ai/agent",
          method: "POST",
          body: { kind: "property", anchor: { ...WAVE_ROCK, radiusMeters: 250 } },
          timeoutMs: 45_000,
          expect: (d) => d.result && typeof d.result.summary === "string" && d.result.summary.length > 0,
          // An answer that fell back to facts only is a provider problem, not ours.
          warnIf: (d) => (d.result?.aiUnavailable ? `no written answer (${String(d.result.aiUnavailable).slice(0, 80)})` : null),
        },
      ]
    : []),
];

/*
  The map pictures themselves (17 December 2026). Visitors' browsers load
  them straight from the providers, not through the site, so no route above
  ever asked them: had OpenStreetMap blocked the site, every check would
  still have passed over a grey map. One small tile of India from each
  (src/features/map/basemaps.ts, tileBackup.ts). Down is an outside
  service, so a WARN; the street and terrain maps then switch to their Esri
  backup by themselves.
*/
const ESRI = "https://server.arcgisonline.com/ArcGIS/rest/services";
// OpenStreetMap's tile policy asks for a User-Agent that says who is asking.
const TILE_HEADERS = { "User-Agent": "maNOWj-live-check/1.0 (+https://www.manowj.com)", Referer: "https://www.manowj.com/" };
CHECKS.push(
  ...[
    { name: "Street map tiles", url: "https://tile.openstreetmap.org/4/11/7.png" },
    { name: "Street map backup tiles", url: `${ESRI}/World_Street_Map/MapServer/tile/4/7/11` },
    { name: "Terrain map tiles", url: "https://a.tile.opentopomap.org/4/11/7.png" },
    { name: "Terrain map backup tiles", url: `${ESRI}/World_Topo_Map/MapServer/tile/4/7/11` },
    { name: "Satellite map tiles", url: `${ESRI}/World_Imagery/MapServer/tile/4/7/11` },
    { name: "Dark map tiles", url: `${ESRI}/Canvas/World_Dark_Gray_Base/MapServer/tile/4/7/11` },
  ].map((check) => ({ ...check, image: true }))
);

/** Errors a route reports when an OUTSIDE service failed: a WARN, not a FAIL. */
const PROVIDER_CODES = new Set(["PROVIDER_UNAVAILABLE", "NO_RESULT", "NO_ROUTE", "RATE_LIMITED", "AI_UNAVAILABLE"]);

async function run(check) {
  const started = Date.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), check.timeoutMs ?? 30_000);
  try {
    if (check.image) {
      const res = await fetch(check.url, { headers: TILE_HEADERS, signal: ctrl.signal });
      const type = res.headers.get("content-type") ?? "";
      const bytes = (await res.arrayBuffer()).byteLength;
      const ms = Date.now() - started;
      return res.ok && type.startsWith("image/") && bytes > 0
        ? { level: "PASS", ms }
        : { level: "WARN", ms, why: `outside service: HTTP ${res.status}, ${type || "no type"}, ${bytes} bytes` };
    }
    const res = await fetch(base + check.path, {
      method: check.method ?? "GET",
      headers: check.body ? { "Content-Type": "application/json" } : { Accept: check.html ? "text/html" : check.script ? "*/*" : "application/json" },
      body: check.body ? JSON.stringify(check.body) : undefined,
      signal: ctrl.signal,
    });
    const ms = Date.now() - started;
    const text = await res.text();
    if (check.script) {
      // A page instead of a script means the path fell through to the app.
      const isScript = res.ok && !/^\s*</.test(text);
      return isScript ? { level: "PASS", ms } : { level: "WARN", ms, why: check.warnWhy(res.status) };
    }
    if (check.html) {
      return res.ok && check.expect(text) ? { level: "PASS", ms } : { level: "FAIL", ms, why: `HTTP ${res.status}, page not served` };
    }
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      return { level: "FAIL", ms, why: `HTTP ${res.status}, not JSON (the route crashed or is missing): ${text.slice(0, 80).replace(/\s+/g, " ")}` };
    }
    if (res.status >= 500 && res.status !== 502 && res.status !== 503 && res.status !== 504) {
      return { level: "FAIL", ms, why: `HTTP ${res.status}: ${body?.error ?? "server error"}` };
    }
    if (!res.ok || body?.ok === false) {
      const code = body?.code ?? "";
      const why = `HTTP ${res.status} ${code}: ${String(body?.error ?? "").slice(0, 100)}`;
      return PROVIDER_CODES.has(code) || res.status === 502 || res.status === 503 || res.status === 504 || res.status === 429
        ? { level: "WARN", ms, why: `outside service: ${why}` }
        : { level: "FAIL", ms, why };
    }
    const data = body?.data ?? body;
    if (!check.expect(data)) return { level: "FAIL", ms, why: "answered 200 without the data it promises" };
    const warn = check.warnIf?.(data);
    // A pass that came from a backup says so, so a reader can see Overpass is still down.
    return warn ? { level: "WARN", ms, why: warn } : { level: "PASS", ms, why: check.noteIf?.(data), data };
  } catch (error) {
    const ms = Date.now() - started;
    // A map provider that cannot be reached is an outside service too.
    if (check.image) return { level: "WARN", ms, why: `outside service: ${ctrl.signal.aborted ? "timed out" : String(error)}` };
    return { level: ctrl.signal.aborted ? "WARN" : "FAIL", ms, why: ctrl.signal.aborted ? "timed out (slow outside service?)" : String(error) };
  } finally {
    clearTimeout(timer);
  }
}

const results = [];
const queue = [...CHECKS];
while (queue.length) {
  const check = queue.shift();
  const r = await run(check);
  results.push({ ...check, ...r });
  const mark = r.level === "PASS" ? "PASS" : r.level === "WARN" ? "WARN" : "FAIL";
  console.log(`${mark}  ${check.name.padEnd(28)} ${String(r.ms).padStart(6)} ms${r.why ? `  ${r.why}` : ""}`);
  // A check whose answer names something to fetch next (the radar's picture).
  if (r.level === "PASS" && check.next && r.data) {
    const follow = check.next(r.data);
    if (follow) queue.unshift(follow);
  }
}

const fails = results.filter((r) => r.level === "FAIL");
const warns = results.filter((r) => r.level === "WARN");
console.log(`\n${base}: ${results.length - fails.length - warns.length} passed, ${warns.length} warnings (outside services), ${fails.length} failed`);
if (fails.length) {
  console.log("\nA FAIL is a broken deployment. Roll back in Vercel (Deployments, the previous Ready one, Instant Rollback), then fix.");
  process.exit(1);
}
