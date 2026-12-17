import { useLocationStore } from "@/stores/locationStore";
import { useRouteStore, type RoutePoint } from "@/stores/routeStore";
import { useUiStore } from "@/stores/uiStore";
import { formatDistance } from "@/features/map/geo";
import type { EvidenceItem, SuggestedPlace } from "@/types/ai";
import "./PlaceDirections.css";

/**
 * A Directions button for every place an answer suggests (17 December 2026:
 * "if any location suggest means need to get the directions"). Nearby, the
 * Analyse results and the agents' route already had one; the places named
 * in Ask maNOWj, in the agents' answers and in a trip plan did not, so a
 * suggestion was a dead end: read the name, then type it into Directions.
 */

/** Opens Directions to a place, starting where the answer measured from (or the selected place). */
export function useDirectionsTo() {
  const setFrom = useRouteStore((s) => s.setFrom);
  const openPanel = useRouteStore((s) => s.openPanel);
  return (place: SuggestedPlace, from?: RoutePoint | null) => {
    const start = from ?? useLocationStore.getState().selectedLocation;
    if (start) setFrom(start);
    openPanel({ lat: place.lat, lon: place.lon, name: place.name, displayName: place.name });
  };
}

/** A start point for a route from where an answer measured, as the selected place when it is that place. */
export function startPoint(at: { lat: number; lon: number; name: string } | undefined): RoutePoint | null {
  if (!at) return null;
  const selected = useLocationStore.getState().selectedLocation;
  if (selected && Math.abs(selected.lat - at.lat) < 1e-6 && Math.abs(selected.lon - at.lon) < 1e-6) return selected;
  return { lat: at.lat, lon: at.lon, name: at.name, displayName: at.name };
}

/** How many suggested places to list under one answer. */
const MAX_PLACES = 4;

function sameName(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/**
 * The places in the evidence that an answer actually names, in the order it
 * names them. A place only in the evidence list, which the answer never
 * mentions, is not a suggestion.
 */
export function placesNamedIn(text: string, evidence: EvidenceItem[] | undefined): SuggestedPlace[] {
  if (!evidence?.length || !text) return [];
  const lower = text.toLowerCase();
  const found: Array<{ at: number; place: SuggestedPlace }> = [];
  for (const item of evidence) {
    const place = item.place;
    if (!place || place.name.trim().length < 3) continue;
    const at = lower.indexOf(place.name.trim().toLowerCase());
    if (at < 0 || found.some((f) => sameName(f.place.name, place.name))) continue;
    found.push({ at, place });
  }
  return found
    .sort((a, b) => a.at - b.at)
    .slice(0, MAX_PLACES)
    .map((f) => f.place);
}

export function PlaceDirections({
  places,
  from,
  onGo,
  title = "Get directions",
}: {
  places: SuggestedPlace[];
  /** Where the route starts; the selected place when absent. */
  from?: RoutePoint | null;
  /** After Directions opens: the chat closes on a phone, so the route shows. */
  onGo?: () => void;
  title?: string;
}) {
  const units = useUiStore((s) => s.units);
  const directionsTo = useDirectionsTo();
  if (places.length === 0) return null;

  return (
    <div className="place-directions">
      <span className="place-directions__title">{title}</span>
      <ul>
        {places.slice(0, MAX_PLACES).map((place) => (
          <li key={`${place.name}-${place.lat}-${place.lon}`}>
            <span className="place-directions__name">
              <span aria-hidden="true">📍</span> {place.name}
              {place.distanceMeters !== undefined && <small> · {formatDistance(place.distanceMeters, units)}</small>}
            </span>
            <button
              type="button"
              onClick={() => {
                directionsTo(place, from);
                onGo?.();
              }}
              aria-label={`Directions to ${place.name}`}
            >
              Directions
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
