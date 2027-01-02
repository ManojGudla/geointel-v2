import { apiGet } from "@/services/apiClient";
import { track } from "@/services/analytics";
import type { RouteResult, RouteMode } from "@/types/intel";

export async function fetchRoute(
  from: { lat: number; lon: number },
  to: { lat: number; lon: number },
  mode: RouteMode,
  signal?: AbortSignal,
  /** Which way you are moving, for a new route on the move (navigation's reroutes). */
  heading?: number
): Promise<RouteResult> {
  const started = Date.now();
  const { route } = await apiGet<{ route: RouteResult }>(
    "/api/route",
    { fromLat: from.lat, fromLon: from.lon, toLat: to.lat, toLon: to.lon, mode, ...(typeof heading === "number" && Number.isFinite(heading) ? { heading: Math.round(heading) } : {}) },
    signal
  );
  track("route_started", { mode, durationMs: Date.now() - started });
  return route;
}
