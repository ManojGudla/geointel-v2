import { describe, expect, it } from "vitest";
import {
  ARRIVAL_METERS,
  OFF_ROUTE_BASE_METERS,
  announceDistance,
  bearingDegrees,
  distanceMeters,
  isOffRoute,
  navProgress,
  projectOntoSegment,
  routeLengthMeters,
  manoeuvrePositions,
  secondsLeft,
  snapToRoute,
  type Coord,
  type NavStep,
} from "@/features/routing/navigation/navMath";
import { trafficLine } from "@/features/routing/DirectionsPanel";
import { useNavigationStore } from "@/features/routing/navigation/navStore";

/** A straight west→east line at the equator, one point every ~0.01°. */
const straight: Coord[] = [
  [0, 0],
  [0.01, 0],
  [0.02, 0],
  [0.03, 0],
];

describe("geodesy", () => {
  it("measures known distances", () => {
    // 0.01° of longitude at the equator is about 1113 m.
    expect(distanceMeters([0, 0], [0.01, 0])).toBeCloseTo(1113, -1);
    expect(distanceMeters([0, 0], [0, 0])).toBe(0);
    // London -> Paris, ~344 km.
    expect(distanceMeters([-0.1278, 51.5074], [2.3522, 48.8566]) / 1000).toBeCloseTo(344, -1);
  });

  it("computes bearings as compass degrees", () => {
    expect(bearingDegrees([0, 0], [0, 1])).toBeCloseTo(0, 1); // north
    expect(bearingDegrees([0, 0], [1, 0])).toBeCloseTo(90, 1); // east
    expect(bearingDegrees([0, 0], [0, -1])).toBeCloseTo(180, 1); // south
    expect(bearingDegrees([0, 0], [-1, 0])).toBeCloseTo(270, 1); // west
  });

  it("never returns a negative bearing", () => {
    for (const target of [[-1, -1], [-1, 1], [1, -1]] as Coord[]) {
      const b = bearingDegrees([0, 0], target);
      expect(b).toBeGreaterThanOrEqual(0);
      expect(b).toBeLessThan(360);
    }
  });
});

describe("projecting a position onto a segment", () => {
  it("finds the perpendicular foot for a point beside the segment", () => {
    const r = projectOntoSegment([0.005, 0.001], [0, 0], [0.01, 0]);
    expect(r.t).toBeCloseTo(0.5, 2);
    expect(r.point[1]).toBeCloseTo(0, 5);
    // 0.001° of latitude is about 111 m.
    expect(r.distanceMeters).toBeCloseTo(111, -1);
  });

  it("clamps to the segment ends rather than extending the line", () => {
    expect(projectOntoSegment([-0.05, 0], [0, 0], [0.01, 0]).t).toBe(0);
    expect(projectOntoSegment([0.5, 0], [0, 0], [0.01, 0]).t).toBe(1);
  });

  it("survives a zero-length segment", () => {
    const r = projectOntoSegment([0.001, 0], [0, 0], [0, 0]);
    expect(r.t).toBe(0);
    expect(Number.isFinite(r.distanceMeters)).toBe(true);
  });
});

describe("snapping to the route", () => {
  it("returns null for a geometry too short to be a line", () => {
    expect(snapToRoute([0, 0], [])).toBeNull();
    expect(snapToRoute([0, 0], [[0, 0]])).toBeNull();
  });

  it("snaps a nearby position onto the line and reports the offset", () => {
    const snapped = snapToRoute([0.015, 0.0005], straight)!;
    expect(snapped.point[1]).toBeCloseTo(0, 5);
    expect(snapped.offRouteMeters).toBeCloseTo(55, -1);
    expect(snapped.index).toBe(1);
  });

  it("reports distance travelled along the route", () => {
    const start = snapToRoute([0, 0], straight)!;
    expect(start.travelledMeters).toBeCloseTo(0, 1);

    const middle = snapToRoute([0.015, 0], straight)!;
    expect(middle.travelledMeters).toBeCloseTo(routeLengthMeters(straight) / 2, -1);

    const end = snapToRoute([0.03, 0], straight)!;
    expect(end.travelledMeters).toBeCloseTo(routeLengthMeters(straight), -1);
  });

  it("only searches forward, so a route that doubles back can't send you backwards", () => {
    // Out and back along the same line: the midpoint is equally close to two
    // places on the route. Without a forward-only search, progress collapses.
    const outAndBack: Coord[] = [
      [0, 0],
      [0.02, 0],
      [0, 0],
    ];
    const onTheWayBack = snapToRoute([0.01, 0], outAndBack, 1)!;
    expect(onTheWayBack.index).toBe(1);
    // Travelled is past the turnaround, not back at the start.
    expect(onTheWayBack.travelledMeters).toBeGreaterThan(routeLengthMeters(outAndBack) / 2);
  });
});

describe("off-route detection", () => {
  it("tolerates ordinary GPS noise", () => {
    expect(isOffRoute(10, 10)).toBe(false);
    expect(isOffRoute(OFF_ROUTE_BASE_METERS - 1, 0)).toBe(false);
  });

  it("flags a genuine departure from the route", () => {
    expect(isOffRoute(300, 5)).toBe(true);
  });

  it("is more forgiving when the device admits its fix is vague", () => {
    // 80 m off with a 5 m fix is off-route; the same 80 m with a 50 m fix
    // is not, because the phone is telling us it doesn't really know.
    expect(isOffRoute(80, 5)).toBe(true);
    expect(isOffRoute(80, 50)).toBe(false);
  });

  it("treats a missing accuracy as no extra tolerance", () => {
    expect(isOffRoute(OFF_ROUTE_BASE_METERS + 1, null)).toBe(true);
  });
});

describe("trip progress", () => {
  const steps: NavStep[] = [
    { instruction: "Head east", distanceMeters: 1113, durationSeconds: 60, location: [0, 0], type: "depart" },
    { instruction: "Turn left", distanceMeters: 1113, durationSeconds: 60, location: [0.01, 0], type: "turn", modifier: "left" },
    { instruction: "Turn right", distanceMeters: 1113, durationSeconds: 60, location: [0.02, 0], type: "turn", modifier: "right" },
    { instruction: "Arrive at your destination", distanceMeters: 0, durationSeconds: 0, location: [0.03, 0], type: "arrive" },
  ];
  const total = 180;

  it("starts on the first instruction with the whole route ahead", () => {
    const snapped = snapToRoute([0, 0], straight)!;
    const p = navProgress(snapped, straight, steps, total);
    expect(p.currentStep).toBe(0);
    expect(p.metresRemaining).toBeCloseTo(routeLengthMeters(straight), -1);
    expect(p.secondsRemaining).toBeCloseTo(total, -1);
    expect(p.arrived).toBe(false);
  });

  /**
   * This test used to pin the bug rather than the behaviour.
   *
   * It asserted currentStep === 1 at a point where the driver still had to
   * make turn 1 - which is what the old code did, and was wrong. OSRM's
   * `step.distance` is the length travelled ALONG a step while its manoeuvre
   * sits at the step's START, and the old loop added the length before
   * comparing. The result on the road: at the exact moment you had to turn
   * left the banner read "Now - Head east", and standing on the turn it read
   * "In 1.1 km - Turn left". The turn you needed was in the small grey line
   * underneath. A whole trip of instructions, each one step behind.
   *
   * The rule the banner must follow: show the next manoeuvre you have NOT yet
   * performed, and the distance to it.
   */
  it("shows the turn you still have to make, not the one you just made", () => {
    // Manoeuvres sit at 0 m (depart), 1113 m (left), 2226 m (right),
    // 3339 m (arrive) - the cumulative sum of the steps BEFORE each one.
    const beforeFirstTurn = navProgress(snapToRoute([0.008, 0], straight)!, straight, steps, total);
    expect(beforeFirstTurn.currentStep, "still approaching the left turn").toBe(1);
    expect(beforeFirstTurn.metresToNextTurn).toBeGreaterThan(0);

    const pastFirstTurn = navProgress(snapToRoute([0.012, 0], straight, 1)!, straight, steps, total);
    expect(pastFirstTurn.currentStep, "left turn done, right turn is next").toBe(2);

    const pastSecondTurn = navProgress(snapToRoute([0.022, 0], straight, 2)!, straight, steps, total);
    expect(pastSecondTurn.currentStep, "both turns done, only arrival left").toBe(3);
  });

  it("counts down to the turn and reaches zero at it, not 1.1 km past it", () => {
    // The symptom that gave the bug away: standing ON the junction, the old
    // code reported the distance to the one after it.
    const atTheTurn = navProgress(snapToRoute([0.01, 0], straight)!, straight, steps, total);
    expect(atTheTurn.currentStep).toBe(1);
    expect(atTheTurn.metresToNextTurn, "on the turn, so the distance to it is ~0").toBeLessThan(60);
  });

  it("holds the instruction until you are genuinely past the junction", () => {
    // STEP_ADVANCE_METERS is a grace period AFTER the turn. The old code
    // subtracted it from the other side of the comparison, flipping the
    // instruction 20 m EARLY - the opposite of what its own comment promised.
    const justBefore = navProgress(snapToRoute([0.00995, 0], straight)!, straight, steps, total);
    expect(justBefore.currentStep, "10 m short of the turn, still says turn").toBe(1);
  });

  it("counts down the distance to the next turn", () => {
    const early = navProgress(snapToRoute([0.002, 0], straight)!, straight, steps, total);
    const later = navProgress(snapToRoute([0.008, 0], straight)!, straight, steps, total);
    expect(later.metresToNextTurn).toBeLessThan(early.metresToNextTurn);
  });

  it("scales remaining time by how much route is left, and never goes negative", () => {
    const half = navProgress(snapToRoute([0.015, 0], straight, 1)!, straight, steps, total);
    expect(half.secondsRemaining).toBeCloseTo(total / 2, -1);

    const past = navProgress(snapToRoute([0.03, 0], straight, 2)!, straight, steps, total);
    expect(past.metresRemaining).toBeGreaterThanOrEqual(0);
    expect(past.secondsRemaining).toBeGreaterThanOrEqual(0);
  });

  it("declares arrival only within the arrival radius", () => {
    const nearly = navProgress(snapToRoute([0.0298, 0], straight, 2)!, straight, steps, total);
    expect(nearly.metresRemaining).toBeLessThan(ARRIVAL_METERS);
    expect(nearly.arrived).toBe(true);

    const notYet = navProgress(snapToRoute([0.028, 0], straight, 2)!, straight, steps, total);
    expect(notYet.arrived).toBe(false);
  });

  it("handles a route with no steps without throwing", () => {
    const p = navProgress(snapToRoute([0.01, 0], straight)!, straight, [], total);
    expect(Number.isFinite(p.metresRemaining)).toBe(true);
    expect(p.currentStep).toBe(0);
  });
});

describe("announcements", () => {
  it("says Now when you're on top of the turn", () => {
    expect(announceDistance(0)).toBe("Now");
    expect(announceDistance(24)).toBe("Now");
  });

  it("rounds metres to a readable figure", () => {
    expect(announceDistance(203)).toBe("In 200 m");
    expect(announceDistance(97)).toBe("In 100 m");
  });

  it("switches to kilometres past 1 km", () => {
    expect(announceDistance(1200)).toBe("In 1.2 km");
    expect(announceDistance(15_400)).toBe("In 15.4 km");
  });
});

describe("navigation store", () => {
  it("starts idle and holds no position", () => {
    useNavigationStore.getState().stop();
    expect(useNavigationStore.getState().state).toBe("idle");
    expect(useNavigationStore.getState().position).toBeNull();
  });

  it("resets progress when a new trip starts", () => {
    useNavigationStore.getState().update({ searchFromIndex: 12, currentStep: 5, rerouteCount: 3 });
    useNavigationStore.getState().start();
    const s = useNavigationStore.getState();
    expect(s.state).toBe("locating");
    expect(s.searchFromIndex).toBe(0);
    expect(s.currentStep).toBe(0);
    expect(s.rerouteCount).toBe(0);
    expect(s.following).toBe(true);
  });

  it("clears the position on stop so a stale marker isn't left behind", () => {
    useNavigationStore.getState().update({ position: [1, 2], snapped: [1, 2], accuracyMeters: 8 });
    useNavigationStore.getState().stop();
    expect(useNavigationStore.getState().snapped).toBeNull();
    expect(useNavigationStore.getState().accuracyMeters).toBeNull();
  });

  it("counts a reroute without claiming it is done: the new route's arrival finishes it (useNavigation)", () => {
    // Changed 6 December 2026: the store used to jump back to "navigating" and restart the search here,
    // before the new route existed, so the old line vanished and a failed reroute left no route at all.
    useNavigationStore.getState().start();
    useNavigationStore.getState().update({ searchFromIndex: 30 });
    useNavigationStore.getState().setState("rerouting");
    useNavigationStore.getState().noteReroute();
    expect(useNavigationStore.getState().rerouteCount).toBe(1);
    expect(useNavigationStore.getState().searchFromIndex).toBe(30);
    expect(useNavigationStore.getState().state).toBe("rerouting");
  });

  it("stops following when asked, so panning away doesn't fight the camera", () => {
    useNavigationStore.getState().start();
    useNavigationStore.getState().setFollowing(false);
    expect(useNavigationStore.getState().following).toBe(false);
  });
});

describe("turning the map with the road", () => {
  it("turns part of the way towards the heading, the short way round", async () => {
    const { smoothBearing } = await import("../../src/features/routing/navigation/navMath");
    expect(smoothBearing(0, 90)).toBeCloseTo(36);
    // 350 to 10 is 20 degrees clockwise, not 340 back round.
    expect(smoothBearing(350, 10)).toBeCloseTo(358);
    expect(smoothBearing(10, 350)).toBeCloseTo(2);
    expect(smoothBearing(180, 180)).toBeCloseTo(180);
  });
});

/*
  2 January 2027: "directions and navigation need to be accurate". Three
  things a real trip in Hyderabad showed up: a U-turn at a gap in the median
  brings the route back along the other carriageway 15 to 20 m away; step
  lengths added up drift from the line over a long trip; and one speed for
  the whole trip makes the time left wrong on a fast road and a slow one.
*/
describe("the carriageway you are on (a U-turn at a median gap)", () => {
  // East for 2.2 km, a U-turn through the gap, and back west on the other carriageway, 20 m north.
  const uTurn: Coord[] = [
    [0, 0],
    [0.02, 0],
    [0.02, 0.00018],
    [0, 0.00018],
  ];

  it("stays on the way out when the way back is the nearer line", () => {
    // 11 m north of the way out, 9 m south of the way back: GPS being ten metres out.
    const fix: Coord = [0.005, 0.0001];
    const snapped = snapToRoute(fix, uTurn, 0)!;
    expect(snapped.index, "still on the first carriageway").toBe(0);
    expect(snapped.travelledMeters).toBeLessThan(1_000);
  });

  it("finds the way back once you are on it", () => {
    const snapped = snapToRoute([0.005, 0.00018], uTurn, 2)!;
    expect(snapped.index).toBe(2);
    expect(snapped.travelledMeters).toBeGreaterThan(routeLengthMeters(uTurn) / 2);
  });

  it("chooses a later stretch only when you are near no earlier one", () => {
    // Well off the way out, right on the way back: that is where you are.
    const snapped = snapToRoute([0.005, 0.00018], uTurn, 0);
    // 20 m from the way out counts as on it, so the first stretch wins even here...
    expect(snapped!.index).toBe(0);
    // ...but 60 m away from the way out, the way back (on it) is where you are.
    const farther: Coord[] = [
      [0, 0],
      [0.02, 0],
      [0.02, 0.0006],
      [0, 0.0006],
    ];
    expect(snapToRoute([0.005, 0.0006], farther, 0)!.index).toBe(2);
  });
});

describe("which way you are going tells the two carriageways apart", () => {
  const uTurn: Coord[] = [
    [0, 0],
    [0.02, 0],
    [0.02, 0.00018],
    [0, 0.00018],
  ];

  it("heading west, on the way back, even before progress has passed the U-turn", () => {
    // On the westbound carriageway, 20 m from the eastbound one: without the heading the way out would win.
    const snapped = snapToRoute([0.005, 0.00018], uTurn, 0, 270)!;
    expect(snapped.index).toBe(2);
  });

  it("heading east, on the way out, with the GPS a little nearer the other side", () => {
    expect(snapToRoute([0.005, 0.0001], uTurn, 0, 90)!.index).toBe(0);
  });

  it("a heading that points the wrong way does not pull you onto a line much farther than the one you are on", () => {
    // Right on the eastbound line with a westward heading (a bad reading): the line you are on stays.
    expect(snapToRoute([0.005, 0], uTurn, 0, 270)!.index).toBe(0);
  });
});

describe("where each turn is along the route", () => {
  it("is its own point on the line, not the rounded step lengths added up", () => {
    // Step lengths 100 m short each, as a router's sums can drift: the points are still on the line.
    const drifted: NavStep[] = [
      { instruction: "Head east", distanceMeters: 1013, durationSeconds: 60, location: [0, 0], type: "depart" },
      { instruction: "Turn left", distanceMeters: 1013, durationSeconds: 60, location: [0.01, 0], type: "turn", modifier: "left" },
      { instruction: "Arrive", distanceMeters: 0, durationSeconds: 0, location: [0.02, 0], type: "arrive" },
    ];
    const at = manoeuvrePositions(drifted, straight);
    expect(at[0]).toBeCloseTo(0, 0);
    expect(at[1]).toBeCloseTo(distanceMeters([0, 0], [0.01, 0]), 0);
    expect(at[2]).toBeCloseTo(distanceMeters([0, 0], [0.02, 0]), 0);
    // So at the turn, the distance to it is nought, not 100 m.
    const p = navProgress(snapToRoute([0.01, 0], straight)!, straight, drifted, 120);
    expect(p.metresToNextTurn).toBeLessThan(5);
  });

  it("falls back to the lengths added up for a turn whose point is off the line, and never goes backwards", () => {
    const odd: NavStep[] = [
      { instruction: "Head east", distanceMeters: 1113, durationSeconds: 60, location: [0, 0], type: "depart" },
      { instruction: "Turn left", distanceMeters: 1113, durationSeconds: 60, location: [0.01, 0.01], type: "turn", modifier: "left" },
      { instruction: "Arrive", distanceMeters: 0, durationSeconds: 0, location: [0.02, 0], type: "arrive" },
    ];
    const at = manoeuvrePositions(odd, straight);
    expect(at[1]).toBe(1113);
    expect(at[2]!).toBeGreaterThanOrEqual(at[1]!);
  });
});

describe("the time left, step by step", () => {
  // A fast kilometre (60 s) and a slow one (300 s): the ring road, then the old city.
  const mixed: NavStep[] = [
    { instruction: "Head east", distanceMeters: 1113, durationSeconds: 60, location: [0, 0], type: "depart" },
    { instruction: "Turn left", distanceMeters: 1113, durationSeconds: 300, location: [0.01, 0], type: "turn", modifier: "left" },
    { instruction: "Arrive", distanceMeters: 0, durationSeconds: 0, location: [0.02, 0], type: "arrive" },
  ];
  const line: Coord[] = [
    [0, 0],
    [0.01, 0],
    [0.02, 0],
  ];

  it("counts the slow stretch still ahead at its own pace", () => {
    const at = manoeuvrePositions(mixed, line);
    const total = routeLengthMeters(line);
    // Halfway along the fast kilometre: 30 s of it left, and all 300 s of the slow one.
    expect(secondsLeft(total / 4, at, mixed, total, 360)).toBe(330);
    // The old way, the share of the distance left times the whole time, said 270.
    expect(Math.round(360 * 0.75)).toBe(270);
    // Halfway along the slow kilometre: 150 s.
    expect(secondsLeft((total * 3) / 4, at, mixed, total, 360)).toBe(150);
  });

  it("adds up to the route's own total, whatever the steps' rounding", () => {
    const at = manoeuvrePositions(mixed, line);
    const total = routeLengthMeters(line);
    expect(secondsLeft(0, at, mixed, total, 372)).toBe(372);
  });

  it("without step times, the share of the distance left", () => {
    const noTimes = mixed.map((s) => ({ ...s, durationSeconds: 0 }));
    const total = routeLengthMeters(line);
    expect(secondsLeft(total / 2, manoeuvrePositions(noTimes, line), noTimes, total, 200)).toBe(100);
  });
});

describe("saying whether the time has the traffic in it", () => {
  const at = "2027-01-02T05:12:00.000Z";
  const live = { source: "TomTom (live traffic)", liveTraffic: { checkedAt: at, delaySeconds: 0, withoutTrafficSeconds: 1047 } };

  /*
    Changed 2 January 2027, after the first live check: HITEC City to
    Punjagutta at midday came back at 22 min, 5 min more than on empty
    roads, with no jams. The first wording spoke only of jams and said
    "moving freely" over that time. TomTom's time has the usual traffic for
    the hour in it as well as any jams, so the line says both.
  */
  it("says how much the traffic adds against empty roads, as on the first live check", () => {
    expect(trafficLine(live, { durationSeconds: 1332, withoutTrafficSeconds: 1047, trafficDelaySeconds: 0 }, "car")).toMatch(/^Includes about 5 min for traffic, against empty roads \(TomTom, .+\)\.$/);
  });

  it("and how much of it is jams or incidents, when there are any", () => {
    expect(trafficLine(live, { durationSeconds: 2100, withoutTrafficSeconds: 1320, trafficDelaySeconds: 480 }, "car")).toMatch(/^Includes about 13 min for traffic, against empty roads, 8 min of it from jams or incidents right now \(TomTom, .+\)\.$/);
  });

  it("says the roads are clear only when the time is the empty-roads time", () => {
    expect(trafficLine(live, { durationSeconds: 600, withoutTrafficSeconds: 590, trafficDelaySeconds: 0 }, "car")).toMatch(/^Traffic is moving freely on this route right now \(TomTom, .+\)\.$/);
  });

  it("without an empty-roads time, the jams alone", () => {
    expect(trafficLine(live, { durationSeconds: 900, withoutTrafficSeconds: null, trafficDelaySeconds: 300 }, "car")).toMatch(/^Includes 5 min of delay from jams or incidents right now/);
  });

  it("the picked option's own figures, not the fastest route's", () => {
    expect(trafficLine(live, { durationSeconds: 1778, withoutTrafficSeconds: 1500, trafficDelaySeconds: 0 }, "car")).toMatch(/^Includes about 5 min for traffic/);
  });

  it("without live traffic, for driving, that the time is free-flow; for walking and cycling, nothing about traffic", () => {
    const free = { durationSeconds: 900 };
    expect(trafficLine({ source: "routing.openstreetmap.de" }, free, "car")).toMatch(/^Free-flow time/);
    expect(trafficLine({ source: "routing.openstreetmap.de" }, free, "walk")).toBe("Walking time at a steady pace.");
    expect(trafficLine({ source: "routing.openstreetmap.de" }, free, "bike")).toBe("Cycling time at a steady pace.");
  });
});
