import { useQuery } from "@tanstack/react-query";
import { useLocationStore } from "@/stores/locationStore";
import { surfaceAt } from "@/features/map/waterMask";

/**
 * Whether the selected point is on water, read from the map (see
 * src/lib/water.ts). Shared by the Property panel and the report. "water",
 * "land", or null when the map tile could not be read, which counts as not
 * known: the property answer then goes on as it would on land.
 */
export function useSurface() {
  const location = useLocationStore((s) => s.selectedLocation);
  return useQuery({
    queryKey: ["surface", location?.lat, location?.lon],
    queryFn: () => surfaceAt(location!.lat, location!.lon),
    enabled: !!location,
    staleTime: Infinity,
    retry: 0,
  });
}
