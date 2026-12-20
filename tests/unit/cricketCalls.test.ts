import { describe, expect, it } from "vitest";
import { ballCall } from "@/features/play/games/cricket/calls";
import { shotName, type ShotResult } from "@/features/play/games/cricket/shots";
import { replayWorthy } from "@/features/play/games/cricket/CricketPro";

/*
  20 December 2026: "commentary with realistic cricket terminology", "shot
  types (drive, pull, cut, sweep and loft)" and "dynamic camera angles for
  important moments".
*/

const res = (over: Partial<ShotResult>): ShotResult => ({
  outcome: 0,
  contact: "good",
  offsetMs: 0,
  detail: "",
  shot: { dir: "straight", kind: "ground" },
  suited: true,
  landing: null,
  shotName: "Straight drive",
  ...over,
});
const PACE = { bowler: "pace" as const, length: "good" as const, speedKph: 146 };
const SPIN = { bowler: "spin" as const, length: "good" as const, speedKph: 84 };

describe("the commentator's words", () => {
  it("names the shot for a boundary", () => {
    expect(ballCall(res({ outcome: 4, shotName: "Cover drive" }), PACE, 0)).toBe("Driven through the covers!");
    expect(ballCall(res({ outcome: 4, shotName: "Square cut" }), PACE, 0)).toBe("Cut hard past point!");
    expect(ballCall(res({ outcome: 6, shotName: "Pull" }), PACE, 0)).toBe("Pulled into the stands!");
    expect(ballCall(res({ outcome: 6, shotName: "Slog sweep" }), SPIN, 1)).toBe("Down on one knee, and slog-swept for six!");
    expect(ballCall(res({ outcome: 4, contact: "edge", shotName: "Cover drive" }), PACE, 0)).toBe("Thick edge, and it flies past the slips for four!");
  });

  it("says how the wicket fell, in the bowler's terms", () => {
    expect(ballCall(res({ outcome: "out", howOut: "bowled", shot: null }), PACE, 0)).toBe("Shouldered arms, and lost the off stump!");
    expect(ballCall(res({ outcome: "out", howOut: "bowled" }), { ...PACE, length: "yorker" }, 0)).toBe("Yorker! Right in the blockhole, and the stumps are gone.");
    expect(ballCall(res({ outcome: "out", howOut: "bowled" }), SPIN, 0)).toBe("Turns through the gate! Bowled him.");
    expect(ballCall(res({ outcome: "out", howOut: "caught-behind" }), PACE, 0)).toBe("Nicked off! Pace and bounce did him.");
    expect(ballCall(res({ outcome: "out", howOut: "caught", landing: { angle: 0, distance: 0.9, airborne: true } }), PACE, 0)).toBe("Holed out in the deep!");
    expect(ballCall(res({ outcome: "out", howOut: "stumped" }), SPIN, 0)).toMatch(/^Stumped!/);
    // A run-out has its own call.
    expect(ballCall(res({ outcome: "out", howOut: "run-out" }), PACE, 0)).toBeNull();
  });

  it("dot balls: beaten for pace, beaten by the turn, the leave and the block", () => {
    expect(ballCall(res({ outcome: 0, contact: "miss" }), PACE, 0)).toBe("146 km/h, and he's beaten for pace!");
    expect(ballCall(res({ outcome: 0, contact: "miss" }), SPIN, 1)).toBe("Beaten by the turn!");
    expect(ballCall(res({ outcome: 0, shot: null }), { ...PACE, length: "bouncer" }, 0)).toBe("Bouncer, and he sways out of the way.");
    expect(ballCall(res({ outcome: 0, shot: { dir: "straight", kind: "defend" } }), PACE, 0)).toBe("Solid forward defence.");
  });

  it("says nothing extra for a single, or for byes", () => {
    expect(ballCall(res({ outcome: 1 }), PACE, 0)).toBeNull();
    expect(ballCall(res({ outcome: 4, extra: "bye" }), PACE, 0)).toBeNull();
  });

  it("picks its words by the ball's number, the same every time", () => {
    const r = res({ outcome: 4, shotName: "Cover drive" });
    expect(ballCall(r, PACE, 1)).toBe("Creamed through extra cover!");
    expect(ballCall(r, PACE, 3)).toBe(ballCall(r, PACE, 1));
  });
});

describe("the sweep", () => {
  it("to the spinner on a length or full, to leg: sweep, or slog sweep in the air", () => {
    expect(shotName({ dir: "leg", kind: "ground" }, "good", "spin")).toBe("Sweep");
    expect(shotName({ dir: "leg", kind: "loft" }, "full", "spin")).toBe("Slog sweep");
    // Not to the quicks, and not to a short ball.
    expect(shotName({ dir: "leg", kind: "ground" }, "good", "pace")).toBe("Flick off the pads");
    expect(shotName({ dir: "leg", kind: "ground" }, "short", "spin")).toBe("Pull");
    // Without the bowler's type, the names are as before.
    expect(shotName({ dir: "leg", kind: "ground" }, "good")).toBe("Flick off the pads");
  });
});

describe("replays (3D)", () => {
  it("for fours, sixes and wickets the camera saw", () => {
    expect(replayWorthy(res({ outcome: 4 }), true)).toBe(true);
    expect(replayWorthy(res({ outcome: 6 }), false)).toBe(true);
    expect(replayWorthy(res({ outcome: "out", howOut: "bowled" }), true)).toBe(true);
    expect(replayWorthy(res({ outcome: "out", howOut: "caught" }), false)).toBe(true);
    // An LBW you bowled: yes. One against you that you can still review: the review has its own pictures.
    expect(replayWorthy(res({ outcome: "out", howOut: "lbw" }), false)).toBe(true);
    expect(replayWorthy(res({ outcome: "out", howOut: "lbw" }), true)).toBe(false);
    // Not a run-out, four byes, a dot or a single.
    expect(replayWorthy(res({ outcome: "out", howOut: "run-out" }), true)).toBe(false);
    expect(replayWorthy(res({ outcome: 4, extra: "bye" }), true)).toBe(false);
    expect(replayWorthy(res({ outcome: 0 }), true)).toBe(false);
    expect(replayWorthy(res({ outcome: 1 }), true)).toBe(false);
    expect(replayWorthy(null, true)).toBe(false);
  });
});
