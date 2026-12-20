# maNOWj GeoIntel

A free AI map for any place on Earth. Search a place or tap the map to see what is there and how sure the app is, ask AI agents that show their evidence, get there with live turn-by-turn navigation, look back through satellite history, play 10 free games in maNOWj PLAY and, on a computer, watch the water ripple under the mouse. Built by Manoj Kumar Gudla.

Live at [www.manowj.com](https://www.manowj.com).

## What it does

The same list as the app's [All features](https://www.manowj.com/features) page (`src/seo/productFeatures.ts`); a test keeps this section in step with it.

**Search and ask**

- **Search anywhere**: Search any place, address, landmark or coordinates in the world, with suggestions as you type, or start from your current location.
- **Find things on the map**: Type what you want in plain English, such as "hospitals within 2 km", and the answer is drawn on the map.

**Understand any place**

- **What's here**: Tap any point for its address and what the building is used for (residential, commercial, mixed use, institutional, industrial, open space or transport), with a confidence level and the evidence behind it.
- **Area evidence**: Land use and mapped features around a point, in a radius you choose from 100 m to 5 km, with building heights where mapped.
- **Population and officials**: Population with its census year, and the current elected officials for the area, from Wikidata.
- **Weather, air quality and news**: The forecast and air quality from Open-Meteo, and recent local news for the place.
- **Site plans and records**: Official land-record, planning and permit portals for India and 24 other countries, with construction records and a live news search for approvals near the place.

**AI that shows its evidence**

- **Six AI agents**: Search Intelligence, GIS Intelligence, Property Intelligence, Navigation, Travel Intelligence and Make My Trip (plans of 1 to 3 days from real nearby places); every answer shows its evidence, sources, confidence and the model that wrote it.
- **Ask the agents together**: One question answered by the agents suited to it, in a single combined answer.
- **Ask maNOWj**: A chat assistant for the app and for any place: the one you chose, or one named in the question (a name, an address, coordinates, a Plus Code or "near me"). Nearby questions are marked on the map and counted; other answers cite a knowledge base.

**Map and imagery**

- **Map styles and 3D**: Standard, satellite, dark and terrain maps, in 2D or 3D with real 3D buildings.
- **Live layers**: Rain radar, earthquakes and air quality drawn over the map as they update.
- **Satellite photos, new and old**: The date and cloud cover of the latest Sentinel-2 photo of a spot, and a timeline of past imagery: NASA daily views back to 2012 and sharp Esri versions since 2014.
- **Water ripples**: On a computer, move the mouse over any sea, lake or river and the water ripples: rings spread and cross, a wake follows the cursor and the waves fade at the shore.

**Get there**

- **Directions**: Routes by car, on foot or by bike, with alternatives, times and a list of turns.
- **Live navigation**: Turn-by-turn navigation with GPS, automatic rerouting and the screen kept on.
- **Nearby**: Fuel, ATMs, hospitals, food, metro and bus stops, pharmacies and cafés near any point.

**Measure, compare and share**

- **Radius search**: Count hospitals, schools, shops, ATMs and more within 100 m to 5 km of a point, and download the list as CSV or GeoJSON.
- **Measure**: Measure a distance, or draw a shape to measure an area.
- **Area report**: A printable neighbourhood report for any address, with its sources.
- **City pages and comparisons**: Pages for 12 Indian cities, and side-by-side comparisons of any two of them.
- **Share, import and export**: Links that reopen the same place on any device; import GeoJSON, KML or CSV; export GeoJSON or CSV.

**Play**

- **maNOWj PLAY** (in the menu): 10 free games, every one playable now:
  - **Fly maNOWj**: Tap to keep Manoj in the air. Thread the towers, grab the map pins.
  - **Ultimate Tic-Tac-Toe**: Nine boards. Your move decides where your opponent plays next.
  - **World Quiz**: Capitals, countries and regions. Ten questions.
  - **The Impostor**: Five statements. Four are true. Find the one that is lying.
  - **Crack the Code**: Every symbol hides a number. Work out what they are worth.
  - **Pattern Breaker**: Find the rule and carry it forward. Fifteen seconds a puzzle.
  - **Cricket Arena**: Bat, bowl or play a whole match after the toss, 2 to 20 overs, with full scorecards, milestones, DRS and a trophy.
  - **Find It**: Spot the one that matches before the clock does. Three mistakes and the run is over.
  - **Geo Memory**: Flip two flags; matching pairs stay up.
  - **Four in a Row**: Drop your colour and line up four, against the computer at three strengths or a friend beside you.

**Made for everyone**

- **Free, no account**: Free to use, with no sign-up.
- **Install as an app**: Add it to a phone's home screen, and it reopens instantly.
- **Your settings**: Light, dark or system theme, metric or imperial units, and less motion if you prefer.
- **Command palette**: Press Ctrl or Cmd + K to reach any tool.
- **Guide and tour**: A one-line guide to every tool, and a guided tour on a first visit.
## Quick start

```bash
npm install
npm run dev
```

Open `http://localhost:5173`. One command serves both the frontend and the API, see "Local API" below for why that matters.

The map, search, location identity, GIS evidence, property intelligence, weather, news, nearby places and routing all work with zero configuration. Nominatim, Overpass, OSRM, Open-Meteo and Google News RSS are free and keyless.

## Optional setup for AI and feedback

Ask maNOWj (the chat assistant, called the Copilot in the code), the AI agents and the feedback form need two free services. Without them the app shows a clear "not configured yet" message rather than crashing, so this is genuinely optional.

Copy `.env.example` to `.env.local`, then:

1. **Supabase.** Create a free project, run each file in `supabase/migrations/` against it in order (SQL Editor, paste and run). Set `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` from Project Settings, API. Use the service-role key, never the anon key, and never put either in client code.
2. **Seed the knowledge base.** `npm run seed:kb` inserts the documentation articles Ask maNOWj cites from (`supabase/seed/kb-documents.json`). Safe to re-run, it skips what is already there.
3. **AI providers.** `GROQ_API_KEY` and `GEMINI_API_KEY` are optional fast providers, asked first when set (`GROQ_MODEL` and `GEMINI_MODEL` choose a different model). Then OpenRouter: create a free API key and set `OPENROUTER_API_KEY`. `OPENROUTER_MODEL` defaults to `openrouter/free`, which is a router that picks whichever free model is available for each request rather than a model in its own right. The client re-rolls once when a model returns empty content, which reasoning models sometimes do when they spend their whole budget thinking.
4. **Live traffic (optional).** Set `TOMTOM_API_KEY` (a free key from developer.tomtom.com) for live traffic colours, incidents and road closures. Without it the traffic layer says live traffic isn't available rather than showing anything made up.
5. **Admin.** Set `GEOINTEL_ADMIN_KEY` to a long random string (20 characters or more) for the `/admin` dashboard. Without it every admin request is refused.

## Architecture

- **Frontend.** React 18 with TypeScript in strict mode, built by Vite. Styling is CSS custom-property design tokens with real light and dark palettes, not an invert filter.
- **State.** Zustand, split into focused stores (`mapStore`, `locationStore`, `searchStore`, `routeStore`, `uiStore`, `measureStore` and others) rather than one component holding everything.
- **Data fetching.** TanStack Query for every network call, which brings request cancellation, caching and consistent loading and error states for free.
- **Map.** MapLibre GL JS with raster basemaps (OSM standard, Esri World Imagery, Esri Dark Gray Canvas, OpenTopoMap). No paid key. Moving to a licensed vector provider is a one-file change in `src/features/map/basemaps.ts`. MapLibre is code-split into its own chunk so it only downloads on routes that actually show a map.
- **Backend.** Handlers in `api/`, shaped as Vercel serverless functions and deployed unchanged.
- **Local dev.** `plugins/vite-plugin-api.ts` mounts every handler onto Vite's dev server, so `npm run dev` serves both sides. No `vercel dev`, no second terminal, no proxy.

## Local API

There is no separate API server to run.

In production all 23 endpoints deploy as a **single** serverless function: they live under `api/_routes/` and are dispatched by the catch-all `api/[...path].ts`. That indirection is not stylistic. Vercel counts each file under `api/` as its own function and the Hobby plan caps a deployment at 12, so shipping them as separate files fails outright and leaves a frontend with no API behind it. The catch-all and the dev-server plugin resolve routes through the same `api/_routes/index.ts` table, so an unregistered handler 404s identically in both.

Two production-only details, both configured in `vercel.json`:

- **SPA fallback.** `/admin` is a client-side route. Vite falls back to `index.html` automatically, Vercel does not, so without the `rewrites` rule it looks for a file at `/admin` and returns 404 before the app loads. The negative lookahead in that rule is load-bearing: `/api/*` must keep reaching the serverless function instead of being rewritten to the SPA shell, or the whole API starts returning HTML.
- **`vercel.json` takes no comments.** It validates against a strict schema and rejects unknown keys, including `_comment` ones. Hence this note living here.

### Outbound identity

Overpass, Nominatim and OSRM are volunteer-run and block unidentified cloud clients. Every outbound request carries a `User-Agent` naming the app and its URL, applied as a default inside `fetchWithTimeout` (`api/_lib/cache.ts`) so a new handler cannot forget it.

## Testing

```bash
npm run test        # Vitest
npm run typecheck   # tsc -b --noEmit, strict, no `any`
npm run build       # production build
```

Over 2,000 unit tests across 181 files, plus 10 Playwright journeys run on a phone and a desktop screen. They cover the property analyzer (never fabricates a classification with no evidence, separates a verified subject from an inferred neighbourhood), the cache and rate limiter, every API handler's graceful-degradation path (a provider failure returns `{ok:false}` and never throws), the AI layer (missing key, provider error, empty response, leaked reasoning), the measurement math against known distances and areas, the travel provider URL builders, colour contrast against WCAG AA on every published air-quality band, and a set of guards that fail the build if a surface starts overclaiming.

Network calls are mocked, so run the checklist below on a real connection before trusting a change that touches a provider.

## Manual checklist

1. `npm run dev`, open the app. Header, search bar and map load with no console errors.
2. Search a well-known place. Selecting a suggestion centres the map, drops a marker and fills Location Identity, Property Intelligence and GIS Evidence.
3. Toggle GIS layers on the Evidence tab. Points appear and disappear on the map.
4. Weather and News both populate for the selected location.
5. Nearby returns results, and tapping a row opens Directions to that place.
6. Directions draws a route with a distance and duration.
7. With Overpass down (every public server has failed this app since 7 December 2026), GIS Evidence, Nearby, Site and 3D buildings answer from OpenFreeMap's map tiles and say so. If the tiles fail too, they say the map servers are busy while the rest keeps working.
8. Ask maNOWj "Why this classification?". The answer cites numbers already visible on screen.
9. Click bare ground on the map. An evidence popup appears with real counts for that point.
10. Run a couple of AI agents. Each cites the same data shown elsewhere.
11. Ctrl/Cmd+K opens the command palette and every listed command does something.
12. Submit feedback. A row appears in Supabase's `feedback` table.
13. Turn on 3D and zoom into a city. Real extruded footprints render, not generic blocks.
14. Measure a known 1km distance, then switch to Area and close a shape.
15. Travel opens two real provider sites per category, prefilled where the provider's URL scheme allows.
16. Settings, switch Metric to Imperial. Every distance readout in the app switches at once.
17. Features lists each item with an accurate Live, Partial or Planned badge.
18. At phone width the right-hand panel collapses to a bottom sheet you can tap open, rather than disappearing.

If something fails, the browser console and the `npm run dev` terminal name the provider call that broke.

## Design notes

- **Property classification.** The subject building wins outright over its surroundings. A distance-weighted score decides what the clicked place is, with raw counts kept separately for the Evidence tab so the reader can check the working. Confidence is reported honestly: high when a subject was identified, capped when only the neighbourhood could be inferred, and "unavailable" rather than a guess when there is no evidence at all.
- **3D buildings.** A separate Overpass query with `out geom;` fetches real footprint geometry within the visible bounds at zoom 16 and above, rendered as a MapLibre `fill-extrusion`. Height comes from `height` or `building:levels` tags when present and a per-type default otherwise, and every building reports which of the two it used.
- **Map-data backup.** Every feature that reads Overpass also reads OpenFreeMap's map tiles (free, no key, built from OpenStreetMap about weekly) when Overpass fails, is slower than 3 seconds, or failed in the last ten minutes (`api/_lib/mapBackup.ts`, `api/_lib/tileBackups.ts`). The tiles keep no building types, no OpenStreetMap ids and no building sites, so every answer read from them is marked incomplete and each panel says what it could not check.
- **AI grounding.** Ask maNOWj and the agents only reason over data already on screen plus knowledge-base excerpts. They say when they lack information instead of inventing an answer, and every answer names the model that produced it.
- **Motion.** Panel transitions, a marker drop and a route-draw fade, all gated behind `useMotionPreference()`. The OS-level `prefers-reduced-motion` setting always wins, and when motion is off the Framer Motion code path is skipped entirely rather than run with zero duration.
- **Nearby radius.** Where OpenStreetMap coverage is thin the server widens the search once instead of returning nothing, and the panel says so rather than quietly answering a different question.

## Known trade-offs

- **Bundle size.** MapLibre is around 800kB and Turf is not small. Both are split into their own chunks, so the first paint does not wait on them, but a map-heavy route still downloads a lot.
- **Basemap tiles.** OSM's public raster tiles have a fair-use policy. Real production traffic should move to a paid or self-hosted tile provider, which is a one-file change.
- **GIS layers.** Roads and administrative boundaries are listed but marked as planned rather than faked. Fetching full road and boundary geometry responsibly needs a tiled fetch strategy, not one Overpass call.
- **No accounts.** There is no per-user access control, and the Feature Status page says so rather than implying otherwise.

## Security posture

Security headers are set on every response, locally through the dev middleware in `plugins/vite-plugin-api.ts` and in production through `vercel.json`: `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, and a `Content-Security-Policy` scoped to this app's real dependencies, meaning same-origin `/api/*` calls plus the map-tile hosts listed in `basemaps.ts`. The dev CSP is looser so Vite's HMR works.

The Supabase service-role key and the OpenRouter key live only in `api/_lib/*` and never reach the client. Every handler validates its input and rate-limits by IP. No client-side code talks to Supabase directly. Retrieved geographic data is treated as untrusted input, so instructions embedded in external data are not followed.

**Admin and maintenance mode.** `/admin` and `POST /api/admin/maintenance` are gated by a single server-side secret (`GEOINTEL_ADMIN_KEY`) checked with a constant-time comparison in `api/_lib/adminAuth.ts`. Unset the key and every admin action is refused with a 503 rather than being left open. Enabling maintenance sets a flag in Supabase (`app_settings`, RLS-protected, service-role only) that every public handler checks through `withMaintenanceGuard`, so a direct API call cannot bypass it. Each change is written to `maintenance_audit_log` with a timestamp. Run `supabase/migrations/0004_maintenance_mode.sql` before using this.

## Feature status

`src/data/featureStatus.ts` is the source of truth for what is Live, Partial or Planned, and it renders as an in-app page under "Features" in the header. Update that file when something changes, not this README.
