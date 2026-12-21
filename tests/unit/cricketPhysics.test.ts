import { describe, expect, it } from "vitest";
import { BOUNCE, CLOUD_SWING, MOVEMENT, computeTrajectory, reviewLbw, type DayPitch } from "@/features/play/games/cricket/drs";
import { APPROACH, bowlerRoot } from "@/features/play/games/cricket/three/poses3d";
import { BIG_SEAM, BIG_TURN, ballCall } from "@/features/play/games/cricket/calls";
import type { ShotResult } from "@/features/play/games/cricket/shots";
import type { Delivery } from "@/features/play/games/cricket/timing";
import { createRng } from "@/features/play/lib/random";

/*
  21 December 2026: "accurate ball trajectory and bounce physics",
  "realistic bowling animations" and "stadium variations".
*/

const PACE: Delivery = { bowler: "pace", length: "good", travelMs: 520, forgiveness: 1, speedKph: 140 };
const MEDIUM: Delivery = { bowler: "medium", length: "good", travelMs: 640, forgiveness: 1, speedKph: 122 };
const SPIN: Delivery = { bowler: "spin", length: "good", travelMs: 860, forgiveness: 1, speedKph: 85 };
const day = (pitch: DayPitch["pitch"], weather: DayPitch["weather"] = "clear"): DayPitch => ({ pitch, weather });

describe("the ball's path on the day's pitch", () => {
  it("pitches in the same place as before: the same random numbers, only the bounce and movement change", () => {
    for (const seed of ["a", "b", "c", "d"]) {
      const plain = computeTrajectory(PACE, "straight", createRng(seed));
      const green = computeTrajectory(PACE, "straight", createRng(seed), day("green"));
      expect(green.pitch).toEqual(plain.pitch);
      expect(green.deviation).toBeCloseTo(plain.deviation * MOVEMENT.green.pace, 10);
      expect(green.impact.y).toBeCloseTo(plain.impact.y * BOUNCE.green, 10);
      // Without a day, the path is exactly as it always was: no swing field.
      expect(plain.swing).toBeUndefined();
    }
  });

  it("a green top bounces more and seams for the quicks; a dusty one keeps lower and turns for the spinners", () => {
    expect(BOUNCE.green).toBeGreaterThan(BOUNCE.flat);
    expect(BOUNCE.dusty).toBeLessThan(BOUNCE.flat);
    expect(MOVEMENT.green.pace).toBeGreaterThan(MOVEMENT.flat.pace);
    expect(MOVEMENT.dusty.spin).toBeGreaterThan(MOVEMENT.green.spin);
    // Over many balls: the seamer moves it more on the green, the spinner more on the dust.
    const spread = (d: Delivery, p: DayPitch) => {
      const rng = createRng(`spread-${d.bowler}-${p.pitch}`);
      let sum = 0;
      for (let i = 0; i < 400; i++) sum += Math.abs(computeTrajectory(d, "straight", rng, p).deviation);
      return sum / 400;
    };
    expect(spread(PACE, day("green"))).toBeGreaterThan(spread(PACE, day("flat")) * 2);
    expect(spread(SPIN, day("dusty"))).toBeGreaterThan(spread(SPIN, day("flat")) * 1.8);
  });

  it("swings in the air only under cloud, and only for the seamers", () => {
    const rng = () => createRng("swing");
    expect(Math.abs(computeTrajectory(MEDIUM, "off", rng(), day("flat", "cloudy")).swing!)).toBeCloseTo(CLOUD_SWING.medium, 10);
    expect(computeTrajectory(MEDIUM, "off", rng(), day("flat", "clear")).swing).toBe(0);
    expect(computeTrajectory(SPIN, "off", rng(), day("dusty", "cloudy")).swing).toBe(0);
    // A quick keeps his usual drift, with the cloud's swing on top.
    const clear = computeTrajectory(PACE, "off", rng(), day("flat", "clear")).swing!;
    const cloudy = computeTrajectory(PACE, "off", rng(), day("flat", "cloudy")).swing!;
    expect(Math.abs(cloudy - clear)).toBeCloseTo(CLOUD_SWING.pace, 10);
  });

  it("the review reads the same path the batter saw", () => {
    const t = computeTrajectory(SPIN, "straight", createRng("review"), day("dusty"));
    const r = reviewLbw(t, true);
    expect(["in-line", "outside-off", "outside-leg"]).toContain(r.pitching);
    // The same ball reviewed twice gives the same answer.
    expect(reviewLbw(t, true)).toEqual(r);
  });
});

describe("the commentator sees the movement", () => {
  const miss: ShotResult = { outcome: 0, contact: "miss", offsetMs: 0, detail: "", shot: { dir: "straight", kind: "ground" }, suited: true, landing: null, shotName: "Straight drive" };
  it("seam for the quicks, turn for the spinners, when it moved a lot", () => {
    expect(ballCall(miss, { ...PACE, movement: BIG_SEAM + 0.005 }, 0)).toBe("Seamed away, past the outside edge!");
    expect(ballCall(miss, { ...SPIN, movement: -(BIG_TURN + 0.01) }, 0)).toBe("Big turn! It spins past the outside edge.");
    // A little movement: the usual words.
    expect(ballCall(miss, { ...SPIN, movement: 0.01 }, 0)).toBe("Turns past the outside edge!");
  });
});

describe("each type of bowler runs in his own way", () => {
  it("a quick from far back, a medium-pacer closer, a spinner a few steps; all release from the same spot", () => {
    const start = (s: "pace" | "medium" | "spin") => bowlerRoot(0, undefined, s).z;
    const release = (s: "pace" | "medium" | "spin") => bowlerRoot(1, undefined, s);
    expect(start("pace")).toBeGreaterThan(start("medium"));
    expect(start("medium")).toBeGreaterThan(start("spin"));
    for (const k of ["x", "y", "z"] as const) expect(release("spin")[k]).toBeCloseTo(release("pace")[k], 9);
    // Fewer strides, and a smaller leap, the slower he bowls.
    expect(APPROACH.spin.strides).toBeLessThan(APPROACH.medium.strides);
    expect(APPROACH.medium.strides).toBeLessThan(APPROACH.pace.strides);
    expect(APPROACH.spin.leap).toBeLessThan(APPROACH.pace.leap);
    // Without a type, a quick's run as before.
    expect(bowlerRoot(0).z).toBe(start("pace"));
  });
});
