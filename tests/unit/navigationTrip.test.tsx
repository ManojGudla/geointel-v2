import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

/**
 * A live trip, 6 December 2026 ("real time navigation not working properly").
 * MOCK: the GPS (watchPosition) and the router (fetchRoute) are fakes driven
 * by the test, so these prove how the trip reacts to them, not the real GPS.
 */
const routes = vi.hoisted(() => ({ next: [] as Array<() => Promise<unknown>>, calls: 0 }));
vi.mock("@/services/route", () => ({
  fetchRoute: vi.fn(() => {
    routes.calls += 1;
    const make = routes.next.shift();
    return make ? make() : new Promise(() => {});
  }),
}));

import { fetchRoute } from "@/services/route";
import { useNavigation, WEAK_SIGNAL } from "../../src/features/routing/navigation/useNavigation";
import { useNavigationStore } from "../../src/features/routing/navigation/navStore";
import { useRouteStore } from "../../src/stores/routeStore";
import { useRoute } from "../../src/features/routing/useRoute";

/** A straight route north along a meridian, 2 km long. */
function line(startLat: number) {
  const geometry: Array<[number, number]> = Array.from({ length: 21 }, (_, i) => [78.48, startLat + i * 0.0009]);
  return {
    mode: "car",
    distanceMeters: 2000,
    durationSeconds: 300,
    geometry,
    alternatives: 0,
    source: "test",
    steps: [],
    options: [{ distanceMeters: 2000, durationSeconds: 300, geometry, steps: [{ instruction: "Head north", distanceMeters: 2000, durationSeconds: 300, location: geometry[0], type: "depart" }, { instruction: "Arrive", distanceMeters: 0, durationSeconds: 0, location: geometry[20], type: "arrive" }], summary: "Fastest" }],
  };
}

let gps: { ok?: PositionCallback; fail?: PositionErrorCallback; cleared: number };
function fix(lat: number, lon = 78.48) {
  act(() => gps.ok!({ coords: { latitude: lat, longitude: lon, accuracy: 8, heading: null, speed: null, altitude: null, altitudeAccuracy: null }, timestamp: Date.now() } as unknown as GeolocationPosition));
}

let shownGeometry: unknown = undefined;
function Trip() {
  useNavigation();
  shownGeometry = useRoute().data?.options?.[0]?.geometry;
  return null;
}

async function flush() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

beforeEach(() => {
  routes.next = [];
  routes.calls = 0;
  gps = { cleared: 0 };
  Object.defineProperty(navigator, "geolocation", {
    configurable: true,
    value: {
      watchPosition: (ok: PositionCallback, fail: PositionErrorCallback) => {
        gps.ok = ok;
        gps.fail = fail;
        return 7;
      },
      clearWatch: () => (gps.cleared += 1),
    },
  });
  useNavigationStore.getState().stop();
  useRouteStore.setState({ from: { lat: 17.38, lon: 78.48, displayName: "A", name: "A" }, to: { lat: 17.398, lon: 78.48, displayName: "B", name: "B" }, mode: "car", selectedOption: 0 } as never);
});
afterEach(cleanup);

async function startTrip() {
  routes.next.push(async () => line(17.38));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <Trip />
    </QueryClientProvider>
  );
  await flush();
  act(() => useNavigationStore.getState().start());
  await flush();
}

describe("a live trip", () => {
  it("carries on through a gap in the GPS instead of ending", async () => {
    await startTrip();
    fix(17.381);
    expect(useNavigationStore.getState().state).toBe("navigating");
    act(() => gps.fail!({ code: 3, TIMEOUT: 3, PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, message: "timeout" } as GeolocationPositionError));
    expect(useNavigationStore.getState().state).toBe("navigating");
    expect(useNavigationStore.getState().error).toBe(WEAK_SIGNAL);
    expect(gps.cleared).toBe(0);
    // The next fix clears the note and the trip goes on.
    fix(17.382);
    expect(useNavigationStore.getState().error).toBeNull();
    expect(useNavigationStore.getState().metresRemaining).toBeGreaterThan(0);
  });

  it("ends only when location permission is refused", async () => {
    await startTrip();
    act(() => gps.fail!({ code: 1, TIMEOUT: 3, PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, message: "denied" } as GeolocationPositionError));
    expect(useNavigationStore.getState().state).toBe("denied");
  });

  it("keeps the old route on screen through a reroute, then follows the new one from its start", async () => {
    await startTrip();
    fix(17.381);
    const oldLine = shownGeometry;
    // The new route will be slow to come.
    let arrive!: (value: unknown) => void;
    routes.next.push(() => new Promise((r) => (arrive = r)));
    // Three fixes 300 m east of the line: off route.
    for (let i = 0; i < 3; i++) fix(17.385, 78.4828);
    await flush();
    expect(useNavigationStore.getState().state).toBe("rerouting");
    expect(useNavigationStore.getState().rerouteCount).toBe(1);
    // The old line is still there to follow while the new one is fetched.
    expect(shownGeometry).toBe(oldLine);
    // The new route arrives: the trip is navigating again, searching the new line from its start.
    await act(async () => {
      arrive(line(17.385));
      await new Promise((r) => setTimeout(r, 0));
    });
    await flush();
    expect(useNavigationStore.getState().state).toBe("navigating");
    expect(useNavigationStore.getState().searchFromIndex).toBe(0);
    expect(shownGeometry).not.toBe(oldLine);
  });

  it("goes back to the old route when the new one cannot be had", async () => {
    await startTrip();
    fix(17.381);
    const start = useRouteStore.getState().from;
    routes.next.push(async () => {
      throw new Error("router down");
    });
    for (let i = 0; i < 3; i++) fix(17.385, 78.4828);
    await flush();
    await flush();
    expect(useNavigationStore.getState().state).toBe("navigating");
    expect(useRouteStore.getState().from).toEqual(start);
  });
});

/*
  2 January 2027: a new route on the move starts the way you are going, so it
  does not begin on the other carriageway of a divided road with "make a
  U-turn". MOCK: the GPS and the router are fakes, as above.
*/
describe("a reroute on the move", () => {
  function moving(lat: number, lon: number, heading: number | null, speed: number | null) {
    act(() => gps.ok!({ coords: { latitude: lat, longitude: lon, accuracy: 8, heading, speed, altitude: null, altitudeAccuracy: null }, timestamp: Date.now() } as unknown as GeolocationPosition));
  }

  it("asks for the new route in the direction of travel", async () => {
    await startTrip();
    moving(17.381, 78.48, 0, 9);
    routes.next.push(async () => line(17.385));
    for (let i = 0; i < 3; i++) moving(17.385, 78.4828, 90, 9);
    await flush();
    // A new route was asked for (the first call was the trip's own route)...
    expect(routes.calls).toBe(2);
    expect(useNavigationStore.getState().rerouteCount).toBe(1);
    // ...from where you are, the way you are going.
    expect(useRouteStore.getState().from).toMatchObject({ name: "Current location", heading: 90 });
    const call = vi.mocked(fetchRoute).mock.calls.at(-1)!;
    expect(call[4], "the heading goes with the request").toBe(90);
  });

  it("leaves the heading out when standing still: a parked phone's heading is noise", async () => {
    await startTrip();
    moving(17.381, 78.48, null, null);
    routes.next.push(async () => line(17.385));
    for (let i = 0; i < 3; i++) moving(17.385, 78.4828, 200, 0.2);
    await flush();
    expect(routes.calls).toBe(2);
    expect(useRouteStore.getState().from).toMatchObject({ name: "Current location" });
    expect(useRouteStore.getState().from).not.toHaveProperty("heading");
    expect(vi.mocked(fetchRoute).mock.calls.at(-1)![4]).toBeUndefined();
  });
});
