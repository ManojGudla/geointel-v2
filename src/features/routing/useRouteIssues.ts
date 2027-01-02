import { useQuery } from "@tanstack/react-query";
import { fetchRoadIssues, thinRoute, type RoadIssue } from "@/services/roadIssues";
import { routeLengthMeters, type Coord } from "./navigation/navMath";

/** The sign beside each kind of road problem, in the Directions panel and the navigation banner alike. */
export const ROAD_ISSUE_ICON: Record<RoadIssue["kind"], string> = {
  closed: "⛔",
  "lane-closed": "🚧",
  works: "🚧",
  accident: "💥",
  jam: "🚗",
  flooding: "🌊",
  hazard: "⚠️",
  construction: "🏗️",
};

/** The same name for the same route everywhere, so the Directions panel and the navigation banner share one answer. */
export function routeIssuesKey(geometry: Array<[number, number]> | undefined): string | null {
  return geometry && geometry.length >= 2
    ? `${geometry.length}:${geometry[0]!.join(",")}:${geometry.at(-1)!.join(",")}:${geometry[Math.floor(geometry.length / 2)]!.join(",")}`
    : null;
}

/**
 * Road problems on a route (api/road-issues): live closures, works,
 * accidents and queues from TomTom, and roads mapped as being built.
 * `refetchMs`: asked again this often (the navigation banner, during a
 * trip); the site keeps each answer two minutes, so asking more often gains
 * nothing.
 */
export function useRouteIssues(geometry: Array<[number, number]> | undefined, options: { enabled?: boolean; refetchMs?: number } = {}) {
  const key = routeIssuesKey(geometry);
  const query = useQuery({
    queryKey: ["road-issues", key],
    queryFn: ({ signal }) => fetchRoadIssues(geometry!, signal),
    enabled: !!key && (options.enabled ?? true),
    staleTime: 2 * 60 * 1000,
    retry: 1,
    ...(options.refetchMs ? { refetchInterval: options.refetchMs } : {}),
  });
  return { key, query };
}

/**
 * How far along the full route a problem is. The site measures along the
 * route as it was sent, thinned to 300 points for a long trip, which cuts
 * the corners and comes out a little short; this scales it back to the
 * route the navigation follows.
 */
export function alongFullRoute(alongMeters: number, geometry: Coord[]): number {
  return alongMeters * scaleFor(geometry);
}

const scales = new WeakMap<Coord[], number>();

/** The full route's length over the thinned one's, worked out once for each route. */
function scaleFor(geometry: Coord[]): number {
  const kept = scales.get(geometry);
  if (kept !== undefined) return kept;
  const thinned = thinRoute(geometry);
  let scale = 1;
  if (thinned.length !== geometry.length) {
    const sent = routeLengthMeters(thinned);
    if (sent > 0) scale = routeLengthMeters(geometry) / sent;
  }
  scales.set(geometry, scale);
  return scale;
}

/** A problem you are on counts as ahead until you are this far past where it starts. */
const ON_IT_METERS = 50;

/**
 * The next road problem ahead on the route, within `withinMeters` (2
 * January 2027: "realtime traffic blockage ... need to show"). During a
 * trip the Directions panel, which listed them, is closed; the banner now
 * says the nearest one still in front of you.
 */
export function nextIssueAhead(
  issues: RoadIssue[],
  travelledMeters: number,
  geometry: Coord[],
  withinMeters = 5_000
): (RoadIssue & { aheadMeters: number }) | null {
  let best: (RoadIssue & { aheadMeters: number }) | null = null;
  for (const issue of issues) {
    const ahead = alongFullRoute(issue.alongMeters, geometry) - travelledMeters;
    if (ahead < -ON_IT_METERS || ahead > withinMeters) continue;
    // The nearer first; at the same distance, a live report before a mapped one.
    if (!best || ahead < best.aheadMeters - 1 || (Math.abs(ahead - best.aheadMeters) <= 1 && issue.live && !best.live)) best = { ...issue, aheadMeters: Math.max(0, ahead) };
  }
  return best;
}
