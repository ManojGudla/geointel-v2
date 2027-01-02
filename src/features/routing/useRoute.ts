import { useQuery } from "@tanstack/react-query";
import { fetchRoute } from "@/services/route";
import { useRouteStore } from "@/stores/routeStore";
import { useNavigationStore } from "./navigation/navStore";

/**
 * Shared by DirectionsPanel (reads the result to show distance/duration)
 * and MapView (reads the geometry to draw the line) - same TanStack Query
 * key means both get the same cached response with a single network call.
 */
export function useRoute() {
  const from = useRouteStore((s) => s.from);
  const to = useRouteStore((s) => s.to);
  const mode = useRouteStore((s) => s.mode);
  // During a trip, a reroute moves the start to where you are, which is a new query. The line you are
  // following stays on the map (and the turn-by-turn keeps working) until the new one arrives: before
  // 6 December 2026 the route vanished at every reroute, and stayed gone if the new one failed.
  const onTrip = useNavigationStore((s) => s.state !== "idle" && s.state !== "arrived");

  // Which way you were moving when navigation asked for this route (a reroute on the move).
  const heading = from && "heading" in from ? from.heading : undefined;

  return useQuery({
    queryKey: ["route", from?.lat, from?.lon, to?.lat, to?.lon, mode, heading],
    queryFn: ({ signal }) => fetchRoute({ lat: from!.lat, lon: from!.lon }, { lat: to!.lat, lon: to!.lon }, mode, signal, heading),
    enabled: !!from && !!to,
    staleTime: 60_000,
    placeholderData: (previous) => (onTrip ? previous : undefined),
  });
}
