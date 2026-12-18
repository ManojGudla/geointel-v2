import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { SearchSuggestion } from "../../src/types/location";
import type { NearbyItem } from "../../src/types/intel";

/**
 * MOCK test: the AI, the place search and the nearby search are replaced by
 * stand-ins, so nothing here reaches a real service. What is checked is the
 * chat's own behaviour: which questions move the map, which are answered
 * from the map search without the AI, and which go to the AI about which
 * place.
 *
 * Asked for 14 December 2026: "if the person ask near by places … it need
 * to show and chat bot also if i ask about any thing by using adress or
 * coordinates or with any type it need to provide answer".
 */

const askCopilot = vi.fn();
const searchLocations = vi.fn();
const reverseGeocode = vi.fn();
const fetchNearbyResult = vi.fn();

vi.mock("../../src/services/ai", () => ({ askCopilot }));
vi.mock("../../src/services/geocode", () => ({ searchLocations, reverseGeocode }));
vi.mock("../../src/services/intel", async (original) => ({ ...(await original<typeof import("../../src/services/intel")>()), fetchNearbyResult }));
vi.mock("../../src/hooks/useMotionPreference", () => ({ useMotionPreference: () => false }));
// Manoj's office week (until 22 December 2026), set by each test rather than by today's date.
const inOfficeWeek = vi.fn(() => true);
vi.mock("../../src/lib/officeWeek", () => ({ inOfficeWeek, OFFICE_WEEK_ENDS: 0 }));

const { CopilotPanel } = await import("../../src/features/ai/CopilotPanel");
const { useAiStore } = await import("../../src/stores/aiStore");
const { useLocationStore } = await import("../../src/stores/locationStore");
const { useAnalysisStore } = await import("../../src/stores/analysisStore");
const { useMapStore } = await import("../../src/stores/mapStore");
const { resetLiveLocation } = await import("../../src/features/location/liveLocationStore");

const KOTI = { lat: 17.3857, lon: 78.4867, name: "Koti", displayName: "Koti, Hyderabad", address: { city: "Hyderabad" }, source: "test" };
const CHARMINAR: SearchSuggestion = { name: "Charminar", displayName: "Charminar, Hyderabad, Telangana", lat: 17.3616, lon: 78.4747, type: "attraction" };
const GACHIBOWLI: SearchSuggestion = { name: "Gachibowli", displayName: "Gachibowli, Hyderabad", lat: 17.4401, lon: 78.3489, type: "suburb" };

function hospital(i: number, distanceMeters: number, at = CHARMINAR): NearbyItem {
  return { id: `node/${i}`, name: `Hospital ${i}`, category: "hospitals", lat: at.lat + distanceMeters / 111_000, lon: at.lon, distanceMeters } as NearbyItem;
}

function nearbyAnswer(items: NearbyItem[], counts: Record<string, number>, radiusMeters = 2000) {
  return { items, counts, radiusMeters, requestedRadiusMeters: radiusMeters, widened: false, dataAsOf: null, stale: false, fetchedAt: null };
}

function ask(question: string) {
  fireEvent.change(screen.getByLabelText("Ask maNOWj a question"), { target: { value: question } });
  fireEvent.click(screen.getByRole("button", { name: "Ask" }));
}

beforeEach(() => {
  askCopilot.mockReset().mockResolvedValue({ answer: "An answer from the AI.", sources: [], model: "test-model", generatedAt: "2026-12-14T00:00:00Z", evidence: [] });
  searchLocations.mockReset().mockResolvedValue([]);
  reverseGeocode.mockReset().mockRejectedValue(new Error("not needed"));
  fetchNearbyResult.mockReset();
  useAiStore.setState({ isCopilotOpen: true, messages: [], isAsking: false });
  useLocationStore.setState({ selectedLocation: KOTI as never, radiusMeters: 1000 });
  useAnalysisStore.setState({ result: null, status: "idle", error: null, lastRequest: null });
  useMapStore.setState({ center: [KOTI.lon, KOTI.lat] });
  render(<CopilotPanel />);
});

afterEach(() => {
  cleanup();
  resetLiveLocation();
  vi.unstubAllGlobals();
});

describe("a nearby question that names a place (MOCK)", () => {
  it("moves the map there, marks the places, and answers with the full count, without the AI", async () => {
    searchLocations.mockResolvedValue([CHARMINAR]);
    fetchNearbyResult.mockResolvedValue(nearbyAnswer([hospital(1, 240), hospital(2, 380), hospital(3, 455)], { hospitals: 18 }));

    ask("hospitals near Charminar");

    expect(await screen.findByText(/There are 18 hospitals and clinics within 2 km of Charminar\./)).toBeTruthy();
    expect(screen.getByText(/The closest are Hospital 1 \(240 m\), Hospital 2 \(380 m\) and Hospital 3 \(455 m\)\./)).toBeTruthy();
    expect(searchLocations).toHaveBeenCalledWith("Charminar", undefined, { lat: KOTI.lat, lon: KOTI.lon });
    expect(fetchNearbyResult).toHaveBeenCalledWith(CHARMINAR.lat, CHARMINAR.lon, 2000, "hospitals");
    expect(askCopilot).not.toHaveBeenCalled();
    expect(useLocationStore.getState().selectedLocation).toMatchObject({ name: "Charminar", lat: CHARMINAR.lat });
    expect(useAnalysisStore.getState().result).toMatchObject({ kind: "within", total: 18, origin: { lat: CHARMINAR.lat, lon: CHARMINAR.lon } });
    expect(screen.getByRole("button", { name: "🗺 Show on map" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "☰ Full list" })).toBeTruthy();
  });

  it("gives each place it names a Directions button, from where it searched (17 December 2026)", async () => {
    const { useRouteStore } = await import("../../src/stores/routeStore");
    searchLocations.mockResolvedValue([CHARMINAR]);
    fetchNearbyResult.mockResolvedValue(nearbyAnswer([hospital(1, 240), hospital(2, 380), hospital(3, 455), hospital(4, 600)], { hospitals: 18 }));

    ask("hospitals near Charminar");

    const go = await screen.findByRole("button", { name: "Directions to Hospital 2" });
    // The three it names, and not the fourth.
    expect(screen.getByRole("button", { name: "Directions to Hospital 1" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Directions to Hospital 3" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Directions to Hospital 4" })).toBeNull();
    fireEvent.click(go);
    expect(useRouteStore.getState()).toMatchObject({ isPanelOpen: true, to: { name: "Hospital 2" }, from: { name: "Charminar", lat: CHARMINAR.lat } });
    // The chat closes so the route shows on a phone.
    expect(useAiStore.getState().isCopilotOpen).toBe(false);
    useRouteStore.getState().clear();
    useRouteStore.setState({ isPanelOpen: false });
  });

  it("asks a short follow-up ('and schools?') the same way, around the same place", async () => {
    searchLocations.mockResolvedValue([CHARMINAR]);
    fetchNearbyResult.mockResolvedValue(nearbyAnswer([hospital(1, 240)], { hospitals: 1 }));
    ask("hospitals near Charminar");
    await screen.findByText(/There is 1 hospital or clinic within 2 km of Charminar\./);

    fetchNearbyResult.mockResolvedValue(nearbyAnswer([], { }));
    ask("and schools?");
    expect(await screen.findByText(/I couldn't find any schools mapped within 2 km of Charminar\./)).toBeTruthy();
    expect(fetchNearbyResult).toHaveBeenLastCalledWith(CHARMINAR.lat, CHARMINAR.lon, 2000, "schools");
    expect(askCopilot).not.toHaveBeenCalled();
  });

  it("says so when the place cannot be found, and does not search around somewhere else", async () => {
    searchLocations.mockResolvedValue([]);
    ask("hospitals near Qwertyuiopabad");
    expect(await screen.findByText(/I couldn't find "Qwertyuiopabad" on the map\. Try adding the area or city after it \(for example "Qwertyuiopabad, Hyderabad"\)/)).toBeTruthy();
    expect(fetchNearbyResult).not.toHaveBeenCalled();
    expect(askCopilot).not.toHaveBeenCalled();
    expect(useLocationStore.getState().selectedLocation).toMatchObject({ name: "Koti" });
  });
});

describe("a nearby question about the selected place (MOCK)", () => {
  it("is answered from the map search around it", async () => {
    fetchNearbyResult.mockResolvedValue(nearbyAnswer([hospital(1, 300, KOTI as never)], { hospitals: 1 }, 1000));
    ask("how many hospitals within 1 km");
    expect(await screen.findByText(/There is 1 hospital or clinic within 1 km of Koti\./)).toBeTruthy();
    expect(searchLocations).not.toHaveBeenCalled();
    expect(askCopilot).not.toHaveBeenCalled();
  });
});

describe("a question about a place it names (MOCK)", () => {
  it("moves the map there and asks the AI about that place", async () => {
    searchLocations.mockResolvedValue([GACHIBOWLI]);
    ask("is Gachibowli safe at night?");
    expect(await screen.findByText("An answer from the AI.")).toBeTruthy();
    expect(askCopilot).toHaveBeenCalledTimes(1);
    const [question, anchor, , history] = askCopilot.mock.calls[0]!;
    expect(question).toBe("is Gachibowli safe at night?");
    expect(anchor).toMatchObject({ lat: GACHIBOWLI.lat, lon: GACHIBOWLI.lon });
    expect(history).toEqual([]);
    expect(useLocationStore.getState().selectedLocation).toMatchObject({ name: "Gachibowli" });
  });

  it("goes to coordinates and asks about that point when the question is only the coordinates", async () => {
    ask("17.4065, 78.4772");
    expect(await screen.findByText("An answer from the AI.")).toBeTruthy();
    const [question, anchor] = askCopilot.mock.calls[0]!;
    expect(question).toBe("Tell me about this place.");
    expect(anchor).toMatchObject({ lat: 17.4065, lon: 78.4772 });
    expect(searchLocations).not.toHaveBeenCalled();
    expect(useLocationStore.getState().selectedLocation).toMatchObject({ name: "Coordinates", lat: 17.4065 });
  });

  it("keeps the selected place when the question names it", async () => {
    ask("Is Koti a good place for a coffee shop?");
    await screen.findByText("An answer from the AI.");
    expect(searchLocations).not.toHaveBeenCalled();
    expect(askCopilot.mock.calls[0]![1]).toMatchObject({ lat: KOTI.lat, lon: KOTI.lon });
  });
});

describe("a name typed on its own (MOCK)", () => {
  it("does not move the map to a place that only starts with it", async () => {
    // "Jyothi" is a person here: the place search's "Jyothi Nagar" is not what was asked about.
    searchLocations.mockResolvedValue([{ name: "Jyothi Nagar", displayName: "Jyothi Nagar, Hyderabad", lat: 17.45, lon: 78.38, type: "suburb" }]);
    ask("Jyothi");
    await screen.findByText("An answer from the AI.");
    // During Manoj's office week it is asked as who that is, for the fun answers.
    expect(askCopilot.mock.calls[0]![0]).toBe("who is Jyothi");
    expect(askCopilot.mock.calls[0]![1]).toMatchObject({ lat: KOTI.lat, lon: KOTI.lon });
    expect(useLocationStore.getState().selectedLocation).toMatchObject({ name: "Koti" });
  });

  it("asks a lone name as written once the office week is over", async () => {
    inOfficeWeek.mockReturnValueOnce(false);
    searchLocations.mockResolvedValue([]);
    ask("Jyothi");
    await screen.findByText("An answer from the AI.");
    expect(askCopilot.mock.calls[0]![0]).toBe("Jyothi");
  });

  it("still moves the map to a place with exactly that name", async () => {
    searchLocations.mockResolvedValue([CHARMINAR]);
    ask("Charminar");
    await screen.findByText("An answer from the AI.");
    expect(askCopilot.mock.calls[0]![0]).toBe("Tell me about this place.");
    expect(askCopilot.mock.calls[0]![1]).toMatchObject({ lat: CHARMINAR.lat, lon: CHARMINAR.lon });
  });
});

describe("questions that name no place (MOCK)", () => {
  it("go to the AI as before, about the selected place", async () => {
    ask("who is Seema");
    await screen.findByText("An answer from the AI.");
    expect(askCopilot.mock.calls[0]![0]).toBe("who is Seema");
    expect(askCopilot.mock.calls[0]![1]).toMatchObject({ lat: KOTI.lat, lon: KOTI.lon });
    expect(searchLocations).not.toHaveBeenCalled();
    expect(fetchNearbyResult).not.toHaveBeenCalled();
  });

  it("explain how to share a place when given a short Google Maps link", async () => {
    ask("https://maps.app.goo.gl/AbCdEf123");
    expect(await screen.findByText(/short links don't include where they point/)).toBeTruthy();
    expect(askCopilot).not.toHaveBeenCalled();
  });
});

describe("near me (MOCK)", () => {
  it("searches around the person when the device gives a position", async () => {
    const position = { coords: { latitude: 17.4, longitude: 78.45, accuracy: 20, heading: null, speed: null }, timestamp: Date.now() };
    vi.stubGlobal("navigator", {
      ...navigator,
      onLine: true,
      // Answered a moment later, as browsers do.
      geolocation: { getCurrentPosition: (ok: (p: unknown) => void) => setTimeout(() => ok(position), 5), watchPosition: () => 1, clearWatch: () => {} },
    });
    fetchNearbyResult.mockResolvedValue(nearbyAnswer([], {}));
    ask("ATM near me");
    expect(await screen.findByText(/I couldn't find any ATMs mapped within 2 km of your location\./)).toBeTruthy();
    expect(fetchNearbyResult).toHaveBeenCalledWith(17.4, 78.45, 2000, "atms");
    expect(useLocationStore.getState().selectedLocation).toMatchObject({ name: "My Location" });
  });

  it("says when the location is blocked, and answers around the selected place instead", async () => {
    const denied = { code: 1, PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3, message: "denied" };
    vi.stubGlobal("navigator", {
      ...navigator,
      onLine: true,
      // Refused a moment later, as browsers do.
      geolocation: {
        getCurrentPosition: (_ok: unknown, fail: (e: unknown) => void) => setTimeout(() => fail(denied), 5),
        watchPosition: (_ok: unknown, fail: (e: unknown) => void) => {
          setTimeout(() => fail(denied), 5);
          return 1;
        },
        clearWatch: () => {},
      },
    });
    fetchNearbyResult.mockResolvedValue(nearbyAnswer([], {}));
    ask("ATM near me");
    expect(await screen.findByText(/I couldn't get your location, so this is about Koti instead\. Location is blocked for this site\./)).toBeTruthy();
    expect(await screen.findByText(/I couldn't find any ATMs mapped within 2 km of Koti\./)).toBeTruthy();
    await waitFor(() => expect(fetchNearbyResult).toHaveBeenCalledWith(KOTI.lat, KOTI.lon, 2000, "atms"));
  });
});
