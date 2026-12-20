import { describe, expect, it } from "vitest";
import { conditionedDelivery, inPowerplay, powerplayBalls, powerplayJustEnded, withPowerplay } from "@/features/play/games/cricket/conditions";
import type { ShotResult } from "@/features/play/games/cricket/shots";
import type { Delivery } from "@/features/play/games/cricket/timing";

/*
  20 December 2026: "powerplay", "pitch conditions", "weather and stadium
  variations".
*/

const PACE: Delivery = { bowler: "pace", length: "good", travelMs: 520, forgiveness: 1, speedKph: 140 };
const SPIN: Delivery = { bowler: "spin", length: "good", travelMs: 860, forgiveness: 1, speedKph: 85 };
const MEDIUM: Delivery = { bowler: "medium", length: "good", travelMs: 640, forgiveness: 1, speedKph: 122 };

describe("the powerplay", () => {
  it("is the first 30% of the innings, in balls, as for a shortened match", () => {
    expect(powerplayBalls(120)).toBe(36); // 6 overs of 20
    expect(powerplayBalls(60)).toBe(18); // 3 of 10
    expect(powerplayBalls(30)).toBe(9); // 1.3 of 5
    expect(powerplayBalls(12)).toBe(4); // four balls of 2
    expect(inPowerplay({ ballsBowled: 35, totalBalls: 120 })).toBe(true);
    expect(inPowerplay({ ballsBowled: 36, totalBalls: 120 })).toBe(false);
    // Never in a Super Over.
    expect(inPowerplay({ ballsBowled: 0, totalBalls: 6, superOver: true })).toBe(false);
    expect(powerplayJustEnded({ ballsBowled: 35, totalBalls: 120 }, { ballsBowled: 36 })).toBe(true);
    expect(powerplayJustEnded({ ballsBowled: 34, totalBalls: 120 }, { ballsBowled: 35 })).toBe(false);
  });

  const shot = (over: Partial<ShotResult>): ShotResult => ({
    outcome: 2,
    contact: "great",
    offsetMs: 0,
    detail: "",
    shot: { dir: "off", kind: "ground" },
    suited: true,
    landing: { angle: 60, distance: 0.66, airborne: false },
    shotName: "Cover drive",
    ...over,
  });

  it("a well-struck drive that would have been two beats the man who isn't on the rope", () => {
    const r = withPowerplay(shot({}));
    expect(r.outcome).toBe(4);
    expect(r.landing!.distance).toBeGreaterThan(1);
    // A good (not great) one is still two; a single is a single.
    expect(withPowerplay(shot({ contact: "good" })).outcome).toBe(2);
    expect(withPowerplay(shot({ outcome: 1 })).outcome).toBe(1);
  });

  it("a lofted catch in the deep, square of the wicket, lands where nobody is; a straight one is still caught", () => {
    const square = withPowerplay(shot({ outcome: "out", howOut: "caught", shot: { dir: "leg", kind: "loft" }, landing: { angle: -70, distance: 0.9, airborne: true } }));
    expect(square.outcome).toBe(4);
    expect(square.howOut).toBeUndefined();
    const straight = withPowerplay(shot({ outcome: "out", howOut: "caught", shot: { dir: "straight", kind: "loft" }, landing: { angle: 10, distance: 0.9, airborne: true } }));
    expect(straight.outcome).toBe("out");
    // A skied catch in the circle is still a catch.
    expect(withPowerplay(shot({ outcome: "out", howOut: "caught", shot: { dir: "leg", kind: "loft" }, landing: { angle: -70, distance: 0.5, airborne: true } })).outcome).toBe("out");
  });
});

describe("the pitch and the weather", () => {
  it("a flat pitch is easier to time for everyone", () => {
    for (const d of [PACE, SPIN, MEDIUM]) expect(conditionedDelivery(d, { pitch: "flat", weather: "clear" }).forgiveness).toBeGreaterThan(d.forgiveness);
  });

  it("a green top quickens the seamers and makes them harder to time; the spinner is unchanged", () => {
    const pace = conditionedDelivery(PACE, { pitch: "green", weather: "clear" });
    expect(pace.forgiveness).toBeLessThan(1);
    expect(pace.speedKph).toBe(143);
    expect(pace.travelMs).toBeLessThan(PACE.travelMs);
    expect(conditionedDelivery(SPIN, { pitch: "green", weather: "clear" })).toBe(SPIN);
  });

  it("a dusty pitch turns for the spinners and is slow and easy for the quicks", () => {
    expect(conditionedDelivery(SPIN, { pitch: "dusty", weather: "clear" }).forgiveness).toBeLessThan(1);
    expect(conditionedDelivery(PACE, { pitch: "dusty", weather: "clear" }).forgiveness).toBeGreaterThan(1);
  });

  it("overcast: the medium-pacers swing it; a clear or hazy sky changes nothing", () => {
    expect(conditionedDelivery(MEDIUM, { pitch: "green", weather: "cloudy" }).forgiveness).toBeCloseTo(0.94 * 0.9, 5);
    expect(conditionedDelivery(PACE, { pitch: "dusty", weather: "hazy" })).toEqual(conditionedDelivery(PACE, { pitch: "dusty", weather: "clear" }));
  });
});
