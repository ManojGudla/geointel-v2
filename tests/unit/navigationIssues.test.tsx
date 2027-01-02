import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { RoadIssue } from "@/services/roadIssues";

/*
  Road problems during a trip (2 January 2027: "realtime traffic blockage,
  construction status and construction plans need to show"). The Directions
  panel lists the closures, works and queues on a route and draws them on the
  map, but it closes when navigation starts, and they went with it. The
  banner now keeps them on the map and says the next one ahead. MOCK: the
  router, the road-problem check and the GPS are fakes.
*/

const answers = vi.hoisted(() => ({ issues: [] as RoadIssue[] }));
vi.mock("@/services/roadIssues", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/services/roadIssues")>()),
  fetchRoadIssues: vi.fn(async () => ({ issues: answers.issues, live: true, mappedChecked: true, sources: ["TomTom Traffic"], checkedAt: "2027-01-02T06:00:00.000Z" })),
}));
/** A straight route north, 2 km, in 21 points. */
const GEOMETRY: Array<[number, number]> = Array.from({ length: 21 }, (_, i) => [78.48, 17.38 + i * 0.0009]);
vi.mock("@/services/route", () => ({
  fetchRoute: vi.fn(async () => ({
    mode: "car",
    distanceMeters: 2000,
    durationSeconds: 300,
    geometry: GEOMETRY,
    alternatives: 0,
    source: "test",
    steps: [],
    options: [{ distanceMeters: 2000, durationSeconds: 300, geometry: GEOMETRY, steps: [{ instruction: "Head north", distanceMeters: 2000, durationSeconds: 300, location: GEOMETRY[0], type: "depart" }, { instruction: "Arrive", distanceMeters: 0, durationSeconds: 0, location: GEOMETRY[20], type: "arrive" }], summary: "Fastest" }],
  })),
}));

import { NavigationHud } from "@/features/routing/navigation/NavigationHud";
import { useNavigationStore } from "@/features/routing/navigation/navStore";
import { useRouteStore } from "@/stores/routeStore";
import { useRoadIssuesStore } from "@/features/routing/roadIssuesStore";
import { alongFullRoute, nextIssueAhead } from "@/features/routing/useRouteIssues";
import { routeLengthMeters } from "@/features/routing/navigation/navMath";

const issue = (kind: RoadIssue["kind"], alongMeters: number, extra: Partial<RoadIssue> = {}): RoadIssue => ({
  kind,
  title: kind === "closed" ? "Road closed" : kind === "jam" ? "Queue" : kind === "construction" ? "Road being built" : "Road works",
  lat: 17.39,
  lon: 78.48,
  alongMeters,
  live: kind !== "construction",
  source: kind === "construction" ? "OpenStreetMap" : "TomTom Traffic",
  ...extra,
});

describe("the next road problem ahead", () => {
  const line = GEOMETRY;

  it("is the nearest still in front of you", () => {
    const next = nextIssueAhead([issue("jam", 1_600), issue("closed", 900), issue("works", 100)], 300, line);
    expect(next?.kind).toBe("closed");
    expect(next?.aheadMeters).toBeCloseTo(600, 0);
  });

  it("counts one you are on until you are 50 m past where it starts", () => {
    expect(nextIssueAhead([issue("jam", 1_000)], 1_030, line)?.aheadMeters).toBe(0);
    expect(nextIssueAhead([issue("jam", 1_000)], 1_060, line)).toBeNull();
  });

  it("says nothing of one more than 5 km ahead", () => {
    expect(nextIssueAhead([issue("closed", 9_000)], 0, line)).toBeNull();
  });

  it("puts a live report before a mapped one at the same place", () => {
    expect(nextIssueAhead([issue("construction", 800), issue("works", 800)], 0, line)?.live).toBe(true);
  });

  it("measures along the full route, not the thinned one the check was sent", () => {
    // 1,000 points of a zigzag: thinned to 300 for the check, which cuts its corners and comes out shorter.
    const zigzag: Array<[number, number]> = Array.from({ length: 1_000 }, (_, i) => [78.48 + (i % 2) * 0.0002, 17.38 + i * 0.00005]);
    const scaled = alongFullRoute(1_000, zigzag);
    expect(scaled).toBeGreaterThan(1_000);
    expect(alongFullRoute(1_000, line)).toBe(1_000);
    expect(routeLengthMeters(zigzag)).toBeGreaterThan(0);
  });
});

describe("in the navigation banner (MOCK router, checks and GPS)", () => {
  beforeEach(() => {
    Object.defineProperty(navigator, "geolocation", { configurable: true, value: { watchPosition: () => 7, clearWatch: () => undefined } });
    useNavigationStore.getState().stop();
    useRoadIssuesStore.setState({ issues: [] });
    useRouteStore.setState({ from: { lat: 17.38, lon: 78.48, displayName: "A", name: "A" }, to: { lat: 17.398, lon: 78.48, displayName: "B", name: "B" }, mode: "car", selectedOption: 0 } as never);
  });
  afterEach(cleanup);

  async function onTheRoad(metresRemaining: number) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <NavigationHud />
      </QueryClientProvider>
    );
    await act(async () => {
      useNavigationStore.getState().start();
      useNavigationStore.setState({ state: "navigating", metresRemaining, secondsRemaining: 240 });
      await new Promise((r) => setTimeout(r, 0));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }

  it("says the next one ahead, and keeps the route's problems on the map", async () => {
    answers.issues = [issue("closed", 1_200, { detail: "Closed, from Road No. 2 to Road No. 36" }), issue("jam", 400, { delaySeconds: 240 })];
    // 200 m along the 2 km route: the queue is 200 m ahead, the closure 1 km.
    await onTheRoad(routeLengthMeters(GEOMETRY) - 200);
    expect(await screen.findByText(/Queue in 200 m, adds about 4 min/)).toBeTruthy();
    expect(useRoadIssuesStore.getState().issues).toHaveLength(2);
  });

  it("says a mapped road being built is not live", async () => {
    answers.issues = [issue("construction", 900)];
    await onTheRoad(routeLengthMeters(GEOMETRY) - 100);
    expect(await screen.findByText(/Road being built in 800 m \(mapped as being built, not live\)/)).toBeTruthy();
  });

  it("says nothing when the road ahead is clear", async () => {
    answers.issues = [];
    await onTheRoad(routeLengthMeters(GEOMETRY) - 100);
    expect(screen.queryByText(/ in \d/)).toBeNull();
  });
});
