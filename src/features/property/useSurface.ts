import { useQuery } from "@tanstack/react-query";
import { useLocationStore } from "@/stores/locationStore";
import { surfaceAt } from "@/features/map/waterMask";

/**
 * What the map draws at the selected point (see src/lib/water.ts): "water",
 * built-up "land", "open" land with nothing built drawn around it, or null
 * when the map tile could not be read, which counts as not known: the
 * property answer then goes on as it would on built-up land. Shared by the
 * Property panel and the report.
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
