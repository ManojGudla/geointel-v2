import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { SearchSuggestion } from "../../src/types/location";
import type { NearbyItem, RouteResult } from "../../src/types/intel";

/**
 * MOCK test: the AI, the place search, the nearby search and the router are
 * stand-ins. Reported 17 December 2026: "How far is Golconda Fort from
 * here?" was answered "I do not have data for Golconda Fort", and "where can
 * I eat biryani near here?" only named the closest restaurant.
 */
const askCopilot = vi.fn();
const searchLocations = vi.fn();
const reverseGeocode = vi.fn();
const fetchNearbyResult = vi.fn();
const fetchRoute = vi.fn();

vi.mock("../../src/services/ai", () => ({ askCopilot }));
vi.mock("../../src/services/geocode", () => ({ searchLocations, reverseGeocode }));
vi.mock("../../src/services/route", () => ({ fetchRoute }));
vi.mock("../../src/services/intel", async (original) => ({ ...(await original<typeof import("../../src/services/intel")>()), fetchNearbyResult }));
vi.mock("../../src/hooks/useMotionPreference", () => ({ useMotionPreference: () => false }));

const { CopilotPanel } = await import("../../src/features/ai/CopilotPanel");
const { useAiStore } = await import("../../src/stores/aiStore");
const { useLocationStore } = await import("../../src/stores/locationStore");
const { useAnalysisStore } = await import("../../src/stores/analysisStore");
const { useMapStore } = await import("../../src/stores/mapStore");
const { useRouteStore } = await import("../../src/stores/routeStore");

const CHARMINAR = { lat: 17.3616, lon: 78.4747, name: "Charminar", displayName: "Charminar, Hyderabad", address: { city: "Hyderabad" }, source: "test" };
const GOLCONDA: SearchSuggestion = { name: "Golconda Fort", displayName: "Golconda Fort, Hyderabad, Telangana", lat: 17.3833, lon: 78.4011, type: "attraction" };
const KOTI: SearchSuggestion = { name: "Koti", displayName: "Koti, Hyderabad", lat: 17.3857, lon: 78.4867, type: "suburb" };

const ROUTE: RouteResult = { mode: "car", distanceMeters: 11_240, durationSeconds: 1_440, geometry: [], alternatives: 0, source: "OSRM", steps: [], options: [] };

function ask(question: string) {
  fireEvent.change(screen.getByLabelText("Ask maNOWj a question"), { target: { value: question } });
  fireEvent.click(screen.getByRole("button", { name: "Ask" }));
}

beforeEach(() => {
  askCopilot.mockReset().mockResolvedValue({ answer: "An answer from the AI.", sources: [], model: "test-model", generatedAt: "2026-12-17T00:00:00Z", evidence: [] });
  searchLocations.mockReset().mockResolvedValue([]);
  reverseGeocode.mockReset().mockRejectedValue(new Error("not needed"));
  fetchNearbyResult.mockReset();
  fetchRoute.mockReset().mockResolvedValue(ROUTE);
  useAiStore.setState({ isCopilotOpen: true, messages: [], isAsking: false });
  useLocationStore.setState({ selectedLocation: CHARMINAR as never, radiusMeters: 1000 });
  useAnalysisStore.setState({ result: null, status: "idle", error: null, lastRequest: null });
  useMapStore.setState({ center: [CHARMINAR.lon, CHARMINAR.lat] });
  render(<CopilotPanel />);
});

afterEach(() => {
  cleanup();
  useRouteStore.getState().clear();
  useRouteStore.setState({ isPanelOpen: false });
});

describe("how far is a named place (MOCK)", () => {
  it("measures the straight line and the route from the selected place, without the AI, and offers Directions", async () => {
    searchLocations.mockResolvedValue([GOLCONDA]);
    ask("How far is Golconda Fort from here?");

    expect(await screen.findByText(/Golconda Fort is [\d.]+ km west of Charminar in a straight line\./)).toBeTruthy();
    expect(screen.getByText(/By car it's about 11\.2 km and 24 min at typical speeds, from OSRM\. There's no live traffic in that time\./)).toBeTruthy();
    expect(askCopilot).not.toHaveBeenCalled();
    expect(fetchRoute).toHaveBeenCalledWith({ lat: CHARMINAR.lat, lon: CHARMINAR.lon, name: "Charminar" }, { lat: GOLCONDA.lat, lon: GOLCONDA.lon, name: "Golconda Fort" }, "car");
    // The map stays where it was.
    expect(useLocationStore.getState().selectedLocation).toMatchObject({ name: "Charminar" });

    fireEvent.click(screen.getByRole("button", { name: "Directions to Golconda Fort" }));
    expect(useRouteStore.getState()).toMatchObject({ isPanelOpen: true, from: { name: "Charminar" }, to: { name: "Golconda Fort" } });
  });

  it("measures between two named places", async () => {
    searchLocations.mockImplementation(async (q: string) => (/golconda/i.test(q) ? [GOLCONDA] : /koti/i.test(q) ? [KOTI] : []));
    ask("how far is Koti from Golconda Fort?");
    expect(await screen.findByText(/Koti is [\d.]+ km east of Golconda Fort in a straight line\./)).toBeTruthy();
    expect(askCopilot).not.toHaveBeenCalled();
  });

  it("says when it cannot find the place, and still answers the straight line when the router fails", async () => {
    ask("directions to Nowhereville");
    expect(await screen.findByText(/I couldn't find "Nowhereville" on the map\./)).toBeTruthy();

    searchLocations.mockResolvedValue([GOLCONDA]);
    fetchRoute.mockRejectedValue(new Error("router down"));
    ask("how do I get to Golconda Fort");
    expect(await screen.findByText(/I couldn't measure the route just now\. Directions will try again\./)).toBeTruthy();
    expect(screen.getAllByText(/Golconda Fort is [\d.]+ km west of Charminar in a straight line\./).length).toBeGreaterThan(0);
  });
});

describe("a question sent from an agent's Ask next (MOCK)", () => {
  it("is asked as soon as the chat is open, once", async () => {
    searchLocations.mockResolvedValue([GOLCONDA]);
    const { act } = await import("@testing-library/react");
    act(() => useAiStore.getState().askInChat("How far is Golconda Fort from here?"));
    expect(await screen.findByText(/Golconda Fort is [\d.]+ km west of Charminar in a straight line\./)).toBeTruthy();
    expect(useAiStore.getState().queuedQuestion).toBeNull();
    expect(screen.getAllByText("How far is Golconda Fort from here?")).toHaveLength(1);
  });
});

describe("a food question that names a dish (MOCK)", () => {
  function restaurant(i: number, name: string, distanceMeters: number): NearbyItem {
    return { id: `node/${i}`, name, category: "restaurants", lat: CHARMINAR.lat + distanceMeters / 111_000, lon: CHARMINAR.lon, distanceMeters } as NearbyItem;
  }

  it("searches restaurants and names the ones with the dish in their name first", async () => {
    fetchNearbyResult.mockResolvedValue({
      items: [restaurant(1, "Paradise", 67), restaurant(2, "Hotel Nayab", 300), restaurant(3, "Shah Ghouse Biryani", 900)],
      counts: { restaurants: 3 },
      radiusMeters: 2000,
      requestedRadiusMeters: 2000,
      widened: false,
      dataAsOf: null,
      stale: false,
      fetchedAt: null,
    });
    ask("Where can I eat biryani near here?");
    expect(await screen.findByText(/With "biryani" in the name: Shah Ghouse Biryani \(900 m\)\. The map doesn't list menus, so others may serve it too\./)).toBeTruthy();
    expect(fetchNearbyResult).toHaveBeenCalledWith(CHARMINAR.lat, CHARMINAR.lon, 2000, "restaurants");
    expect(askCopilot).not.toHaveBeenCalled();
    // Its Directions button comes first.
    const buttons = screen.getAllByRole("button", { name: /^Directions to / }).map((b) => b.getAttribute("aria-label"));
    expect(buttons[0]).toBe("Directions to Shah Ghouse Biryani");
  });
});
