import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ChatAnswer } from "../../src/features/ai/ChatAnswer";
import { PlaceDirections, placesNamedIn, startPoint } from "../../src/features/routing/PlaceDirections";
import { useLocationStore } from "../../src/stores/locationStore";
import { useRouteStore } from "../../src/stores/routeStore";
import type { EvidenceItem } from "../../src/types/ai";

/*
  Reported 17 December 2026: "if any location suggest means need to get the
  directions". Places named in Ask maNOWj, the agents' answers and trip
  plans had no way to get there.
*/
const CHARMINAR = { lat: 17.3616, lon: 78.4747, name: "Charminar", displayName: "Charminar, Hyderabad", address: { city: "Hyderabad", countryCode: "IN" }, source: "OpenStreetMap / Nominatim" };

const evidence = (label: string, place?: EvidenceItem["place"]): EvidenceItem => ({ id: label, label, value: "1", kind: "retrieved", source: "OpenStreetMap", ...(place ? { place } : {}) });

// jsdom has no matchMedia; the chat answer asks it whether to animate. No reduced-motion preference here.
window.matchMedia ??= ((query: string) => ({
  matches: false,
  media: query,
  onchange: null,
  addEventListener: () => {},
  removeEventListener: () => {},
  addListener: () => {},
  removeListener: () => {},
  dispatchEvent: () => false,
})) as unknown as typeof window.matchMedia;

afterEach(() => {
  cleanup();
  useRouteStore.getState().clear();
  useRouteStore.setState({ isPanelOpen: false });
  useLocationStore.setState({ selectedLocation: null });
});

describe("placesNamedIn", () => {
  const items = [
    evidence("Hospitals", { name: "Osmania General Hospital", lat: 17.37, lon: 78.47, distanceMeters: 900 }),
    evidence("Cafés", { name: "Nimrah Cafe", lat: 17.362, lon: 78.475, distanceMeters: 40 }),
    evidence("Parks", { name: "Public Garden", lat: 17.39, lon: 78.47 }),
    evidence("Temperature now"),
  ];

  it("lists only the places the answer names, in the order it names them", () => {
    const text = "Have tea at Nimrah Cafe, then the nearest hospital is Osmania General Hospital.";
    expect(placesNamedIn(text, items).map((p) => p.name)).toEqual(["Nimrah Cafe", "Osmania General Hospital"]);
  });

  it("finds nothing when the answer names no place, or there is no evidence", () => {
    expect(placesNamedIn("It is 31 °C and sunny.", items)).toEqual([]);
    expect(placesNamedIn("Nimrah Cafe", undefined)).toEqual([]);
  });

  it("starts the route at the selected place when the answer measured from it", () => {
    useLocationStore.setState({ selectedLocation: CHARMINAR as never });
    expect(startPoint({ lat: CHARMINAR.lat, lon: CHARMINAR.lon, name: "Charminar" })).toBe(useLocationStore.getState().selectedLocation);
    expect(startPoint({ lat: 17.4, lon: 78.4, name: "your location" })).toEqual({ lat: 17.4, lon: 78.4, name: "your location", displayName: "your location" });
  });
});

describe("a Directions button for every suggested place", () => {
  it("opens Directions from where the answer measured to the place, and closes the chat", () => {
    const close = vi.fn();
    render(
      <ChatAnswer
        text="There are 2 hospitals within 1 km of Charminar."
        animate={false}
        places={{
          items: [
            { name: "Osmania General Hospital", lat: 17.37, lon: 78.47, distanceMeters: 900 },
            { name: "Care Clinic", lat: 17.365, lon: 78.476, distanceMeters: 400 },
          ],
          from: { lat: 17.3616, lon: 78.4747, name: "Charminar", displayName: "Charminar" },
          onGo: close,
        }}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: "Directions to Care Clinic" }));
    const route = useRouteStore.getState();
    expect(route.isPanelOpen).toBe(true);
    expect(route.to).toMatchObject({ name: "Care Clinic", lat: 17.365, lon: 78.476 });
    expect(route.from).toMatchObject({ name: "Charminar", lat: 17.3616, lon: 78.4747 });
    expect(close).toHaveBeenCalledOnce();
  });

  it("starts at the selected place when the answer gives no start", () => {
    useLocationStore.setState({ selectedLocation: CHARMINAR as never });
    render(<PlaceDirections places={[{ name: "Public Garden", lat: 17.39, lon: 78.47 }]} />);
    fireEvent.click(screen.getByRole("button", { name: "Directions to Public Garden" }));
    expect(useRouteStore.getState().from).toMatchObject({ name: "Charminar" });
  });

  it("shows nothing when there is no place", () => {
    const { container } = render(<PlaceDirections places={[]} />);
    expect(container.textContent).toBe("");
  });
});
