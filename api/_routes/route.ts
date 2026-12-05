import type { ApiHandler } from "../_lib/http.js";
import { withMaintenanceGuard } from "../_lib/maintenance.js";
import { ok, err, getQueryParam, getClientIp, withPrivateCache, readLatLon } from "../_lib/http.js";
import { TtlCache, RateLimiter, fetchWithTimeout } from "../_lib/cache.js";

// Multiple free OSRM-compatible mirrors, tried in order - the same
// multi-provider failover pattern used for search/GIS.
const ROUTERS: Record<string, string[]> = {
  car: ["https://routing.openstreetmap.de/routed-car/route/v1/driving", "https://router.project-osrm.org/route/v1/driving"],
  walk: ["https://routing.openstreetmap.de/routed-foot/route/v1/foot"],
  bike: ["https://routing.openstreetmap.de/routed-bike/route/v1/bike"],
};

const cache = new TtlCache<unknown>(60 * 1000);
const limiter = new RateLimiter(60_000, 20);

interface OsrmManeuver {
  type: string;
  modifier?: string;
  exit?: number;
  /** [lon, lat] - where the manoeuvre happens. */
  location?: [number, number];
}

interface OsrmStep {
  distance: number;
  duration?: number;
  name?: string;
  maneuver: OsrmManeuver;
}

interface OsrmLeg {
  steps?: OsrmStep[];
}

interface OsrmRoute {
  distance: number;
  duration: number;
  geometry: { coordinates: Array<[number, number]> };
  legs?: OsrmLeg[];
}

interface OsrmResponse {
  code: string;
  routes?: OsrmRoute[];
}

const MODIFIER_TEXT: Record<string, string> = {
  uturn: "and make a U-turn",
  "sharp right": "sharp right",
  right: "right",
  "slight right": "slightly right",
  straight: "straight ahead",
  "slight left": "slightly left",
  left: "left",
  "sharp left": "sharp left",
};

/**
 * Turns one OSRM step's `maneuver` (a {type, modifier} pair from a fixed,
 * documented vocabulary - https://project-osrm.org/docs/.../StepManeuver)
 * into a human sentence. Never invents a street name or direction that
 * isn't in the maneuver/step data itself.
 */
function describeStep(step: OsrmStep): string {
  const { maneuver, name } = step;
  const streetPart = name ? ` onto ${name}` : "";
  const mod = maneuver.modifier ? MODIFIER_TEXT[maneuver.modifier] ?? maneuver.modifier : "";

  switch (maneuver.type) {
    case "depart":
      return `Head${mod ? ` ${mod}` : ""}${streetPart}`.trim() || "Start your route";
    case "arrive":
      return "Arrive at your destination";
    case "roundabout":
    case "rotary":
    case "roundabout turn":
      return `At the roundabout, take exit ${maneuver.exit ?? "1"}${streetPart}`.trim();
    case "turn":
      return `Turn ${mod || "onto the road"}${streetPart}`.trim();
    case "merge":
      return `Merge${mod ? ` ${mod}` : ""}${streetPart}`.trim();
    case "fork":
      return `Keep ${mod || "straight ahead"}${streetPart}`.trim();
    case "end of road":
      return `Turn ${mod || "onto the road"}${streetPart}`.trim();
    case "use lane":
      return `Continue${streetPart}`.trim();
    case "continue":
    case "new name":
      return `Continue${mod ? ` ${mod}` : ""}${streetPart}`.trim();
    default:
      return `Continue${streetPart}`.trim();
  }
}

const handler: ApiHandler = async (req, res) => {
  const from = readLatLon(req, "fromLat", "fromLon");
  const to = readLatLon(req, "toLat", "toLon");
  const mode = (getQueryParam(req, "mode") || "car") as keyof typeof ROUTERS;

  if (!from.ok || !to.ok) {
    const missing = (!from.ok && from.problem === "missing") || (!to.ok && to.problem === "missing");
    return err(
      res,
      400,
      missing ? "fromLat, fromLon, toLat and toLon are required numbers." : "Both ends of a route must have a latitude between -90 and 90."
    );
  }
  const { lat: fromLat, lon: fromLon } = from;
  const { lat: toLat, lon: toLon } = to;
  // Object.hasOwn, not a plain lookup: `?mode=constructor` walks the
  // prototype chain, passes a truthy check, and then throws "not iterable"
  // at the for-of below, which sits outside the try.
  const routers = Object.hasOwn(ROUTERS, mode) ? ROUTERS[mode] : undefined;
  if (!routers) return err(res, 400, `Unknown travel mode '${mode}'. Use car, walk or bike.`);

  const ip = getClientIp(req);
  const rate = limiter.check(ip);
  if (!rate.allowed) return err(res, 429, "Too many routing requests. Please slow down.", "RATE_LIMITED");

  const cacheKey = `${mode}:${fromLat.toFixed(5)},${fromLon.toFixed(5)}->${toLat.toFixed(5)},${toLon.toFixed(5)}`;
  const cached = cache.get(cacheKey) as OsrmResponse | undefined;
  let data = cached;
  let source = "";

  // Walking and cycling times re-estimated from a driving route, when their own router is down.
  let estimatedFromRoads = false;

  if (!data) {
    const path = `${fromLon},${fromLat};${toLon},${toLat}?alternatives=true&steps=true&geometries=geojson&overview=full`;
    const started = Date.now();
    const left = () => ROUTE_DEADLINE_MS - (Date.now() - started);
    const own = await firstRoute(routers.map((base) => `${base}/${path}`), left);
    let lastError = own.error;
    if (own.data) {
      data = own.data;
      source = own.source;
    } else if (mode !== "car" && !own.noRoute && left() > 1_500) {
      /*
        Walking and cycling have one free router each. When it is down, a
        route along the roads from the driving routers is still a usable
        way there (6 December 2026: "it should not fail"), so it is offered,
        with the times worked out at walking or cycling speed and a note
        that footpaths and shortcuts are not in it.
      */
      const roads = await firstRoute(ROUTERS.car!.map((base) => `${base}/${path}`), left);
      if (roads.data) {
        data = roads.data;
        source = roads.source;
        estimatedFromRoads = true;
      } else {
        lastError = `${lastError}; ${roads.error}`;
      }
    }

    if (!data) {
      console.error("[api/route]", mode, lastError);
      /*
        "Routing is temporarily unavailable" was the same sentence whether
        the router was down, the profile has no second mirror to fall back
        to, or the two points simply cannot be connected by road. Those need
        different reactions from the reader and only one of them is worth
        waiting out.

        Walk and bike have a single provider each (routing.openstreetmap.de
        is the only free public OSRM with those profiles), so when it is
        unreachable there is no failover, and saying so is more use than
        implying a retry will help.
      */
      const noRouteFound = own.noRoute || lastError.includes("NoRoute") || lastError.includes("no route");
      if (noRouteFound) {
        return err(
          res,
          502,
          `No ${mode === "car" ? "driving" : mode === "walk" ? "walking" : "cycling"} route connects these two points. They may be separated by water, or one of them may not be near a mapped road.`,
          "NO_ROUTE"
        );
      }
      if (routers.length === 1) {
        return err(
          res,
          502,
          `${mode === "walk" ? "Walking" : "Cycling"} directions come from a single free provider and it is not responding right now. Driving directions have a second provider and should still work.`,
          "PROVIDER_UNAVAILABLE"
        );
      }
      return err(res, 502, "Every routing provider is unreachable right now. Please try again shortly.", "PROVIDER_UNAVAILABLE");
    }
    // A stand-in from the driving routers is not kept: the next request tries the real walking or cycling router first.
    if (!estimatedFromRoads) cache.set(cacheKey, data);
  }

  if (estimatedFromRoads) data = atSpeed(data, mode === "walk" ? WALK_MPS : BIKE_MPS);

  const routes = data.routes!;
  const primary = routes[0]!;

  /**
   * Flattens every leg's steps into one ordered list. There's only ever one
   * leg for a simple from->to route, but multi-leg still works. Zero-distance
   * "notification" steps are dropped (OSRM emits them) so the list isn't a
   * wall of near-duplicates - except "arrive", which is always the last thing
   * you want to read.
   */
  const stepsOf = (route: OsrmRoute) =>
    (route.legs ?? [])
      .flatMap((leg) => leg.steps ?? [])
      .filter((step) => step.maneuver.type === "arrive" || step.distance > 0)
      .map((step) => ({
        instruction: describeStep(step),
        distanceMeters: Math.round(step.distance),
        durationSeconds: Math.round(step.duration ?? 0),
        // Falls back to the route's own first coordinate rather than a made-up
        // point, so a step always has somewhere real to fly to.
        location: step.maneuver.location ?? route.geometry.coordinates[0] ?? [0, 0],
        type: step.maneuver.type,
        modifier: step.maneuver.modifier,
      }));

  /**
   * How each alternative differs from the fastest one, in the words a person
   * would use. Computed from the real numbers - never a generic label like
   * "scenic route", which OSRM does not tell us and we would be inventing.
   */
  const summarise = (route: OsrmRoute, index: number): string => {
    if (index === 0) return "Fastest";
    const dt = Math.round((route.duration - primary.duration) / 60);
    const dd = (route.distance - primary.distance) / 1000;
    const parts: string[] = [];
    if (Math.abs(dt) >= 1) parts.push(`${Math.abs(dt)} min ${dt > 0 ? "slower" : "faster"}`);
    if (Math.abs(dd) >= 0.1) parts.push(`${Math.abs(dd).toFixed(1)} km ${dd > 0 ? "longer" : "shorter"}`);
    return parts.length ? parts.join(" · ") : "About the same";
  };

  const options = routes.map((route, index) => ({
    distanceMeters: Math.round(route.distance),
    durationSeconds: Math.round(route.duration),
    geometry: route.geometry.coordinates,
    steps: stepsOf(route),
    summary: summarise(route, index),
  }));

  ok(res, {
    route: {
      mode,
      distanceMeters: options[0]!.distanceMeters,
      durationSeconds: options[0]!.durationSeconds,
      geometry: options[0]!.geometry,
      alternatives: routes.length - 1,
      source: source || "OSRM",
      steps: options[0]!.steps,
      options,
      ...(estimatedFromRoads
        ? {
            note: `The ${mode === "walk" ? "walking" : "cycling"} router is not responding, so this follows the roads from the driving router, with times worked out at ${mode === "walk" ? "4.7" : "15"} km/h. Footpaths and shortcuts are not included.`,
          }
        : {}),
    },
  });
};

/** The most a route lookup may take, inside the 20 seconds the app waits for any answer. */
export const ROUTE_DEADLINE_MS = 15_000;
/** If a router has not answered by then, the next one is asked alongside it. */
export const ROUTE_STAGGER_MS = 4_000;
const WALK_MPS = 1.3;
const BIKE_MPS = 4.2;

/** The same route with every time worked out at a steady speed (walking or cycling along driving roads). */
function atSpeed(data: OsrmResponse, metresPerSecond: number): OsrmResponse {
  return {
    ...data,
    routes: (data.routes ?? []).map((route) => ({
      ...route,
      duration: route.distance / metresPerSecond,
      legs: (route.legs ?? []).map((leg) => ({
        ...leg,
        steps: (leg.steps ?? []).map((step) => ({ ...step, duration: step.distance / metresPerSecond })),
      })),
    })),
  };
}

/**
 * The first good answer from a list of OSRM routers, asked a few seconds
 * apart rather than one after another: a router that hangs no longer holds
 * the whole answer past the app's 20 seconds (two in turn could take 24).
 * "No route" from any of them is final: another router has the same roads.
 */
async function firstRoute(urls: string[], left: () => number): Promise<{ data?: OsrmResponse; source: string; error: string; noRoute: boolean }> {
  const errors: string[] = [];
  let noRoute = false;
  return new Promise((resolve) => {
    let pending = urls.length;
    let done = false;
    const finish = (value: { data?: OsrmResponse; source: string; error: string; noRoute: boolean }) => {
      if (done) return;
      done = true;
      resolve(value);
    };
    const failed = (message: string) => {
      errors.push(message);
      pending -= 1;
      if (pending === 0) finish({ source: "", error: errors.join("; "), noRoute });
    };
    urls.forEach((url, index) => {
      const start = () => {
        if (done) return;
        const budget = Math.max(1_000, Math.min(12_000, left()));
        fetchWithTimeout(url, {}, budget)
          .then(async (response) => {
            if (!response.ok) return failed(`${new URL(url).hostname} returned HTTP ${response.status}`);
            const json = (await response.json()) as OsrmResponse;
            if (json.code !== "Ok" || !json.routes?.length) {
              if (json.code === "NoRoute") {
                noRoute = true;
                return finish({ source: "", error: `${new URL(url).hostname} returned no route (NoRoute)`, noRoute: true });
              }
              return failed(`${new URL(url).hostname} returned no route (${json.code})`);
            }
            finish({ data: json, source: new URL(url).hostname, error: "", noRoute: false });
          })
          .catch((error: unknown) => failed(error instanceof Error ? error.message : `${new URL(url).hostname} request failed`));
      };
      if (index === 0) start();
      else later(start, ROUTE_STAGGER_MS * index);
    });
    // Whatever has happened by the deadline is the answer.
    later(() => finish({ source: "", error: errors.length ? errors.join("; ") : "no router answered in time", noRoute }), Math.max(0, left()));
  });
}

/** A timer that never keeps the server process alive on its own once the answer has gone. */
function later(fn: () => void, ms: number): void {
  const timer = setTimeout(fn, ms) as unknown as { unref?: () => void };
  timer.unref?.();
}

// Private, not shared: this URL carries where the visitor is and where they
// are going.
export default withMaintenanceGuard(withPrivateCache(60)(handler));
