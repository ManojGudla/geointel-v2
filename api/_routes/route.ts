import type { ApiHandler } from "../_lib/http.js";
import { withMaintenanceGuard } from "../_lib/maintenance.js";
import { ok, err, getQueryParam, getClientIp, withPrivateCache, readLatLon, getNumberParam } from "../_lib/http.js";
import { TtlCache, RateLimiter, fetchWithTimeout } from "../_lib/cache.js";
import { TOMTOM_ROUTE_SOURCE, TOMTOM_ROUTE_TIMEOUT_MS, TomTomRouteError, pauseTomTomAfter, tomtomPaused, tomtomRoute, type TrafficOption } from "../_lib/tomtomRoute.js";

// Multiple free OSRM-compatible mirrors, tried in order - the same
// multi-provider failover pattern used for search/GIS.
const ROUTERS: Record<string, string[]> = {
  car: ["https://routing.openstreetmap.de/routed-car/route/v1/driving", "https://router.project-osrm.org/route/v1/driving"],
  walk: ["https://routing.openstreetmap.de/routed-foot/route/v1/foot"],
  bike: ["https://routing.openstreetmap.de/routed-bike/route/v1/bike"],
};

const cache = new TtlCache<unknown>(60 * 1000);
/* Driving routes with the traffic now (api/_lib/tomtomRoute.ts): a minute, like the free routers' answers. Traffic moves slower than that. */
const trafficCache = new TtlCache<{ options: TrafficOption[]; checkedAt: string }>(60 * 1000);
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
  /** The road's number, when it has one ("NH65"). Many roads in India have a number and no name. */
  ref?: string;
  /** Where a ramp or a fork is signposted to ("Gachibowli, Kondapur"). */
  destinations?: string;
  /** The exit's number on a motorway, when it has one. */
  exits?: string;
  /** A large roundabout's own name ("Punjagutta circle"). */
  rotary_name?: string;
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
export function describeStep(step: OsrmStep): string {
  const { maneuver } = step;
  // The road's name, or its number when it has none: "Turn right onto NH65", not a bare "Turn right".
  const road = step.name?.trim() || step.ref?.trim() || "";
  const streetPart = road ? ` onto ${road}` : "";
  const towards = step.destinations?.trim() ? ` towards ${step.destinations.trim()}` : "";
  const mod = maneuver.modifier ? MODIFIER_TEXT[maneuver.modifier] ?? maneuver.modifier : "";
  // Ramps, forks and the end of a road are on one side or the other, not "slightly".
  const side = maneuver.modifier?.includes("left") ? "left" : maneuver.modifier?.includes("right") ? "right" : "";

  switch (maneuver.type) {
    case "depart":
      return `Head${mod ? ` ${mod}` : ""}${streetPart}`.trim() || "Start your route";
    case "arrive":
      return "Arrive at your destination";
    case "roundabout":
    case "rotary": {
      const at = maneuver.type === "rotary" && step.rotary_name?.trim() ? `At ${step.rotary_name.trim()}` : "At the roundabout";
      return `${at}, take exit ${maneuver.exit ?? "1"}${streetPart}`.trim();
    }
    case "roundabout turn":
      return `At the roundabout, ${side ? `turn ${side}` : `take exit ${maneuver.exit ?? "1"}`}${streetPart}`.trim();
    case "exit roundabout":
    case "exit rotary":
      return `Leave the roundabout${streetPart}`.trim();
    case "turn":
      return `Turn ${mod || "onto the road"}${streetPart}`.trim();
    case "merge":
      return `Merge${mod ? ` ${mod}` : ""}${streetPart}`.trim();
    case "on ramp":
      return `Take the ramp${side ? ` on the ${side}` : ""}${streetPart}${towards}`.trim();
    case "off ramp":
      return `Take the exit${step.exits?.trim() ? ` ${step.exits.trim()}` : ""}${side ? ` on the ${side}` : ""}${streetPart}${towards}`.trim();
    case "fork":
      return `Keep ${side || "straight ahead"}${streetPart}${towards}`.trim();
    case "end of road":
      return `At the end of the road, turn ${side || mod || "onto the road"}${streetPart}`.trim();
    case "use lane":
      return `Continue${streetPart}`.trim();
    case "continue":
    case "new name":
      return `Continue${mod ? ` ${mod}` : ""}${streetPart}`.trim();
    default:
      return `Continue${streetPart}`.trim();
  }
}

/** One route option as the app reads it: the free routers' and TomTom's alike. */
interface OptionOut {
  distanceMeters: number;
  durationSeconds: number;
  geometry: Array<[number, number]>;
  steps: Array<{ instruction: string; distanceMeters: number; durationSeconds: number; location: [number, number]; type: string; modifier?: string }>;
  summary: string;
  /** With live traffic only: the seconds jams and incidents on the roads now add to this route. */
  trafficDelaySeconds?: number;
  /** With live traffic only: the same route with empty roads, when TomTom gives it. */
  withoutTrafficSeconds?: number | null;
}

/**
 * How each alternative differs from the fastest one, in the words a person
 * would use. Computed from the real numbers - never a generic label like
 * "scenic route", which the router does not tell us and we would be inventing.
 */
function summarise(route: { durationSeconds: number; distanceMeters: number }, index: number, primary: { durationSeconds: number; distanceMeters: number }): string {
  if (index === 0) return "Fastest";
  const dt = Math.round((route.durationSeconds - primary.durationSeconds) / 60);
  const dd = (route.distanceMeters - primary.distanceMeters) / 1000;
  const parts: string[] = [];
  if (Math.abs(dt) >= 1) parts.push(`${Math.abs(dt)} min ${dt > 0 ? "slower" : "faster"}`);
  if (Math.abs(dd) >= 0.1) parts.push(`${Math.abs(dd).toFixed(1)} km ${dd > 0 ? "longer" : "shorter"}`);
  return parts.length ? parts.join(" · ") : "About the same";
}

/**
 * Which way the car is facing, from the navigation's last fix (0 to 360,
 * north 0), when it asks for a new route on the move. Without it a new
 * route could start on the other carriageway of a divided road and open
 * with "make a U-turn".
 */
function readHeading(req: Parameters<ApiHandler>[0]): number | null {
  const heading = getNumberParam(req, "heading");
  return heading !== null && heading >= 0 && heading <= 360 ? heading : null;
}

/** OSRM's way of saying the same: the start's bearing, give or take 60 degrees, and nothing for the destination. */
export function bearingsParam(heading: number | null): string {
  return heading === null ? "" : `&bearings=${Math.round(heading) % 360},60;`;
}

const handler: ApiHandler = async (req, res) => {
  const from = readLatLon(req, "fromLat", "fromLon");
  const to = readLatLon(req, "toLat", "toLon");
  const mode = (getQueryParam(req, "mode") || "car") as keyof typeof ROUTERS;
  const heading = readHeading(req);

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

  // The heading to the nearest 15 degrees: a new route on the move is not the same as one from a standing start.
  const headingKey = heading === null ? "" : `@${(Math.round(heading / 15) * 15) % 360}`;
  const cacheKey = `${mode}:${fromLat.toFixed(5)},${fromLon.toFixed(5)}${headingKey}->${toLat.toFixed(5)},${toLon.toFixed(5)}`;
  const started = Date.now();
  const left = () => ROUTE_DEADLINE_MS - (Date.now() - started);

  /*
    Driving: with the traffic on the roads now, from TomTom (api/_lib/tomtomRoute.ts),
    when the site has its key and TomTom has not just refused. Anything else it
    answers (its free routes for the day used up, down, slow, no route) goes to
    the free routers below, whose times are free-flow and say so.
  */
  const tomtomKey = process.env.TOMTOM_API_KEY?.trim();
  if (mode === "car" && tomtomKey) {
    let traffic = trafficCache.get(cacheKey);
    if (!traffic && !tomtomPaused()) {
      try {
        const options = await tomtomRoute({ lat: fromLat, lon: fromLon }, { lat: toLat, lon: toLon }, tomtomKey, { heading, timeoutMs: Math.min(TOMTOM_ROUTE_TIMEOUT_MS, left() - 4_000) });
        traffic = { options, checkedAt: new Date().toISOString() };
        trafficCache.set(cacheKey, traffic);
      } catch (error) {
        if (error instanceof TomTomRouteError) {
          pauseTomTomAfter(error);
          console.warn("[api/route] TomTom:", error.message, "- using the free routers");
        } else {
          console.warn("[api/route] TomTom: unexpected failure - using the free routers");
        }
      }
    }
    if (traffic) {
      const primary = traffic.options[0]!;
      const options: OptionOut[] = traffic.options.map((option, index) => ({
        distanceMeters: option.distanceMeters,
        durationSeconds: option.durationSeconds,
        geometry: option.geometry,
        steps: option.steps,
        summary: summarise(option, index, primary),
        trafficDelaySeconds: option.trafficDelaySeconds,
        withoutTrafficSeconds: option.withoutTrafficSeconds,
      }));
      return ok(res, {
        route: {
          mode,
          distanceMeters: primary.distanceMeters,
          durationSeconds: primary.durationSeconds,
          geometry: primary.geometry,
          alternatives: options.length - 1,
          source: TOMTOM_ROUTE_SOURCE,
          steps: primary.steps,
          options,
          liveTraffic: { checkedAt: traffic.checkedAt, delaySeconds: primary.trafficDelaySeconds, withoutTrafficSeconds: primary.withoutTrafficSeconds },
        },
      });
    }
  }

  const cached = cache.get(cacheKey) as OsrmResponse | undefined;
  let data = cached;
  let source = "";

  // Walking and cycling times re-estimated from a driving route, when their own router is down.
  let estimatedFromRoads = false;

  if (!data) {
    const path = `${fromLon},${fromLat};${toLon},${toLat}?alternatives=true&steps=true&geometries=geojson&overview=full`;
    let own = await firstRoute(routers.map((base) => `${base}/${path}${bearingsParam(heading)}`), left);
    /*
      The heading can find no road going that way near the start (a fix
      on the wrong side of a building, say): the same route without it
      is better than none.
    */
    if (!own.data && !own.noRoute && heading !== null && left() > 1_500) own = await firstRoute(routers.map((base) => `${base}/${path}`), left);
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

  const measured = routes.map((route) => ({ distanceMeters: Math.round(route.distance), durationSeconds: Math.round(route.duration) }));
  const options: OptionOut[] = routes.map((route, index) => ({
    ...measured[index]!,
    geometry: route.geometry.coordinates,
    steps: stepsOf(route),
    summary: summarise(measured[index]!, index, measured[0]!),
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
