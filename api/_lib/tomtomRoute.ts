import { fetchWithTimeout } from "./cache.js";

/**
 * Driving directions with live traffic, from TomTom's Routing API
 * (2 January 2027: "directions and navigation need to be accurate").
 *
 * The free routers (OSRM) know the roads but not the traffic: every time
 * they give is a free-flow time, as if the roads were empty. In Hyderabad
 * at rush hour that is often half the real time. The site has had a TomTom
 * key since 18 December 2026 for the traffic layer, and the same key can
 * plan routes with the traffic on the roads now: TomTom gives the time
 * with traffic, the delay the traffic adds, and its own turn-by-turn
 * instructions. TomTom's free plan covers 2,500 routes a day (checked 2
 * January 2027); past that it refuses, and the driving routers take over
 * (api/_routes/route.ts), with the times said to be free-flow again.
 *
 * Only driving: walking and cycling times do not depend on traffic, and
 * their routers know footpaths and cycle tracks.
 *
 * The key is in the request address. It never goes into an error message,
 * a log line or an answer: every error here is written without the URL.
 */

export const TOMTOM_ROUTE_SOURCE = "TomTom (live traffic)";
const TOMTOM_ROUTE_URL = "https://api.tomtom.com/routing/1/calculateRoute";
/** TomTom gets this long; the free routers get what is left of the route's deadline. */
export const TOMTOM_ROUTE_TIMEOUT_MS = 6_000;
/** Alternatives asked for, besides the fastest: the same as the free routers usually give. */
const ALTERNATIVES = 2;

interface TomTomPoint {
  latitude: number;
  longitude: number;
}

export interface TomTomInstruction {
  routeOffsetInMeters: number;
  travelTimeInSeconds: number;
  point: TomTomPoint;
  maneuver?: string;
  message?: string;
  street?: string;
  roadNumbers?: string[];
  signpostText?: string;
  exitNumber?: string;
  roundaboutExitNumber?: number | string;
  turnAngleInDecimalDegrees?: number;
  junctionType?: string;
}

interface TomTomSummary {
  lengthInMeters: number;
  travelTimeInSeconds: number;
  trafficDelayInSeconds?: number;
  noTrafficTravelTimeInSeconds?: number;
}

export interface TomTomRoute {
  summary: TomTomSummary;
  legs?: Array<{ points?: TomTomPoint[] }>;
  guidance?: { instructions?: TomTomInstruction[] };
}

export interface TomTomRouteResponse {
  routes?: TomTomRoute[];
}

/** One turn, in the shape the app's directions and navigation already read (the same as the free routers' steps). */
export interface RouteStepOut {
  instruction: string;
  distanceMeters: number;
  durationSeconds: number;
  location: [number, number];
  type: string;
  modifier?: string;
}

export interface TrafficOption {
  distanceMeters: number;
  durationSeconds: number;
  geometry: Array<[number, number]>;
  steps: RouteStepOut[];
  /** Seconds the traffic on the roads now adds to this route. */
  trafficDelaySeconds: number;
  /** The same route with empty roads, when TomTom gives it. */
  withoutTrafficSeconds: number | null;
}

export class TomTomRouteError extends Error {
  constructor(
    message: string,
    /** The HTTP status TomTom answered with, or null for a timeout or a network failure. */
    readonly status: number | null,
    /** TomTom could not join the two points by road (it answers 400 for that). */
    readonly noRoute = false
  ) {
    super(message);
    this.name = "TomTomRouteError";
  }
}

const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

/** The request for a driving route with the traffic now, the fastest first. `heading`: which way the car is facing, for a route that starts the way it is going. */
export function tomtomRouteUrl(from: { lat: number; lon: number }, to: { lat: number; lon: number }, key: string, heading?: number | null): string {
  const q = new URLSearchParams({
    key,
    traffic: "true",
    travelMode: "car",
    routeType: "fastest",
    maxAlternatives: String(ALTERNATIVES),
    instructionsType: "text",
    language: "en-GB",
    computeTravelTimeFor: "all",
  });
  if (typeof heading === "number" && Number.isFinite(heading)) q.set("vehicleHeading", String(Math.round(((heading % 360) + 360) % 360) % 360));
  return `${TOMTOM_ROUTE_URL}/${round6(from.lat)},${round6(from.lon)}:${round6(to.lat)},${round6(to.lon)}/json?${q.toString()}`;
}

/**
 * TomTom's manoeuvre codes in the words the app's turn arrows and its free
 * routers already use (OSRM's type and modifier), so a TomTom turn and an
 * OSRM turn look the same on screen.
 */
const MANOEUVRES: Record<string, { type: string; modifier?: string }> = {
  DEPART: { type: "depart" },
  ARRIVE: { type: "arrive" },
  ARRIVE_LEFT: { type: "arrive", modifier: "left" },
  ARRIVE_RIGHT: { type: "arrive", modifier: "right" },
  WAYPOINT_REACHED: { type: "arrive" },
  WAYPOINT_LEFT: { type: "arrive", modifier: "left" },
  WAYPOINT_RIGHT: { type: "arrive", modifier: "right" },
  STRAIGHT: { type: "continue", modifier: "straight" },
  FOLLOW: { type: "continue", modifier: "straight" },
  SWITCH_PARALLEL_ROAD: { type: "continue", modifier: "straight" },
  SWITCH_MAIN_ROAD: { type: "continue", modifier: "straight" },
  KEEP_RIGHT: { type: "fork", modifier: "slight right" },
  KEEP_LEFT: { type: "fork", modifier: "slight left" },
  BEAR_RIGHT: { type: "turn", modifier: "slight right" },
  BEAR_LEFT: { type: "turn", modifier: "slight left" },
  TURN_RIGHT: { type: "turn", modifier: "right" },
  TURN_LEFT: { type: "turn", modifier: "left" },
  SHARP_RIGHT: { type: "turn", modifier: "sharp right" },
  SHARP_LEFT: { type: "turn", modifier: "sharp left" },
  MAKE_UTURN: { type: "turn", modifier: "uturn" },
  TRY_MAKE_UTURN: { type: "turn", modifier: "uturn" },
  ENTER_MOTORWAY: { type: "on ramp" },
  ENTER_FREEWAY: { type: "on ramp" },
  ENTER_HIGHWAY: { type: "on ramp" },
  ENTRANCE_RAMP: { type: "on ramp" },
  TAKE_EXIT: { type: "off ramp" },
  MOTORWAY_EXIT_LEFT: { type: "off ramp", modifier: "slight left" },
  MOTORWAY_EXIT_RIGHT: { type: "off ramp", modifier: "slight right" },
  TAKE_FERRY: { type: "notification" },
  ROUNDABOUT_CROSS: { type: "roundabout", modifier: "straight" },
  ROUNDABOUT_RIGHT: { type: "roundabout", modifier: "right" },
  ROUNDABOUT_LEFT: { type: "roundabout", modifier: "left" },
  ROUNDABOUT_BACK: { type: "roundabout", modifier: "uturn" },
};

/** Which side a ramp or exit is on, from TomTom's turn angle: negative is left, positive right. */
function sideOf(angle: number | undefined): string {
  if (typeof angle !== "number" || !Number.isFinite(angle) || Math.abs(angle) < 10) return "straight";
  return angle < 0 ? "slight left" : "slight right";
}

export function manoeuvreOf(ins: TomTomInstruction): { type: string; modifier?: string } {
  const known = ins.maneuver ? MANOEUVRES[ins.maneuver] : undefined;
  if (!known) return { type: "continue", modifier: "straight" };
  if ((known.type === "on ramp" || known.type === "off ramp") && !known.modifier) return { type: known.type, modifier: sideOf(ins.turnAngleInDecimalDegrees) };
  return known;
}

/** The road an instruction is onto: its name, or its number when it has no name ("NH 65"). */
function roadOf(ins: TomTomInstruction): string {
  return ins.street?.trim() || ins.roadNumbers?.filter(Boolean).join(" / ") || "";
}

/**
 * TomTom writes its own instruction ("Turn right onto Road No. 36", "At the
 * roundabout take the 2nd exit"). When an instruction comes without one,
 * a plain sentence from the same facts; nothing is added that TomTom did
 * not say.
 */
export function instructionOf(ins: TomTomInstruction, kind: { type: string; modifier?: string }): string {
  const message = ins.message?.trim();
  if (message) return message;
  const road = roadOf(ins);
  const onto = road ? ` onto ${road}` : "";
  switch (kind.type) {
    case "depart":
      return road ? `Leave from ${road}` : "Start your route";
    case "arrive":
      return "Arrive at your destination";
    case "roundabout":
      return `At the roundabout, take exit ${ins.roundaboutExitNumber ?? 1}${onto}`;
    case "on ramp":
      return `Take the ramp${onto}`;
    case "off ramp":
      return `Take the exit${ins.exitNumber ? ` ${ins.exitNumber}` : ""}${onto}`;
    case "fork":
      return `Keep ${kind.modifier === "slight left" ? "left" : "right"}${onto}`;
    case "turn":
      return kind.modifier === "uturn" ? `Make a U-turn${onto}` : `Turn ${(kind.modifier ?? "").replace("slight", "slightly")}${onto}`.replace(/\s+/g, " ").trim();
    default:
      return `Continue${onto}`;
  }
}

/**
 * The turns of one route. TomTom gives each instruction's distance and time
 * from the start; a step here is what the free routers give: the length and
 * the time from this manoeuvre to the next, with the manoeuvre's own point.
 */
export function stepsOf(route: TomTomRoute): RouteStepOut[] {
  const list = (route.guidance?.instructions ?? []).filter((ins) => ins && ins.point && Number.isFinite(ins.point.latitude) && Number.isFinite(ins.point.longitude));
  return list.map((ins, i) => {
    const next = list[i + 1];
    const kind = manoeuvreOf(ins);
    return {
      instruction: instructionOf(ins, kind),
      distanceMeters: next ? Math.max(0, Math.round(next.routeOffsetInMeters - ins.routeOffsetInMeters)) : 0,
      durationSeconds: next ? Math.max(0, Math.round(next.travelTimeInSeconds - ins.travelTimeInSeconds)) : 0,
      location: [round6(ins.point.longitude), round6(ins.point.latitude)],
      type: kind.type,
      ...(kind.modifier ? { modifier: kind.modifier } : {}),
    };
  });
}

/** Every route in an answer, the fastest first, as the app's route options. A route without a line or turns is left out. */
export function optionsFromTomTom(data: TomTomRouteResponse): TrafficOption[] {
  const options: TrafficOption[] = [];
  for (const route of data.routes ?? []) {
    const summary = route?.summary;
    if (!summary || !Number.isFinite(summary.lengthInMeters) || !Number.isFinite(summary.travelTimeInSeconds)) continue;
    const geometry = (route.legs ?? []).flatMap((leg) => (leg.points ?? []).map((p): [number, number] => [round6(p.longitude), round6(p.latitude)]));
    const steps = stepsOf(route);
    if (geometry.length < 2 || steps.length === 0) continue;
    options.push({
      distanceMeters: Math.round(summary.lengthInMeters),
      durationSeconds: Math.round(summary.travelTimeInSeconds),
      geometry,
      steps,
      trafficDelaySeconds: Math.max(0, Math.round(summary.trafficDelayInSeconds ?? 0)),
      withoutTrafficSeconds: Number.isFinite(summary.noTrafficTravelTimeInSeconds) ? Math.round(summary.noTrafficTravelTimeInSeconds!) : null,
    });
  }
  return options;
}

/** A driving route with the traffic now, or a TomTomRouteError saying why not (without the key). */
export async function tomtomRoute(
  from: { lat: number; lon: number },
  to: { lat: number; lon: number },
  key: string,
  options: { heading?: number | null; timeoutMs?: number } = {}
): Promise<TrafficOption[]> {
  let response: Response;
  try {
    response = await fetchWithTimeout(tomtomRouteUrl(from, to, key, options.heading), { headers: { Accept: "application/json" } }, options.timeoutMs ?? TOMTOM_ROUTE_TIMEOUT_MS);
  } catch (error) {
    const timedOut = error instanceof Error && error.name === "AbortError";
    throw new TomTomRouteError(timedOut ? "TomTom routing did not answer in time" : "TomTom routing could not be reached", null);
  }
  // 400 is TomTom's answer for points the roads do not join, or a point too far from any road.
  if (!response.ok) throw new TomTomRouteError(`TomTom routing answered HTTP ${response.status}`, response.status, response.status === 400);
  let data: TomTomRouteResponse;
  try {
    data = (await response.json()) as TomTomRouteResponse;
  } catch {
    throw new TomTomRouteError("TomTom routing sent an answer that could not be read", response.status);
  }
  const found = optionsFromTomTom(data);
  if (!found.length) throw new TomTomRouteError("TomTom routing returned no usable route", response.status, true);
  return found;
}

/**
 * A short pause after TomTom refuses or fails, so a day's free routes
 * running out, or TomTom being down, costs each later request nothing
 * (it goes straight to the free routers) instead of six seconds of
 * waiting. Per server instance, like the caches.
 */
export const TOMTOM_PAUSE_MS = { refused: 15 * 60 * 1000, failed: 2 * 60 * 1000 } as const;
let pausedUntil = 0;

export function tomtomPaused(now = Date.now()): boolean {
  return now < pausedUntil;
}

/** After a failure: 429 or 403 (the day's free routes are used up, or the key may not plan routes) pause longest. A "no route" answer pauses nothing. */
export function pauseTomTomAfter(error: TomTomRouteError, now = Date.now()): void {
  if (error.noRoute) return;
  const refused = error.status === 429 || error.status === 403;
  pausedUntil = now + (refused ? TOMTOM_PAUSE_MS.refused : TOMTOM_PAUSE_MS.failed);
}

/** For tests. */
export function resetTomTomPause(): void {
  pausedUntil = 0;
}
