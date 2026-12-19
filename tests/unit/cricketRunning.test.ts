import { describe, expect, it } from "vitest";
import { createRng } from "@/features/play/lib/random";
import { runningAndKeeping, specialBig, BYE_CHANCE, LEG_BYE_CHANCE, RUN_OUT_CHANCE, STUMPED_CHANCE } from "@/features/play/games/cricket/running";
import { applyNoBall, protectFromDismissal, type ShotResult } from "@/features/play/games/cricket/shots";
import { applyBall, boundaryStreak, type Delivery, type MatchState } from "@/features/play/games/cricket/timing";
import { newScorecard, recordBall, type Player } from "@/features/play/games/cricket/arena";

const delivery = (bowler: Delivery["bowler"], length: Delivery["length"] = "good"): Delivery => ({ bowler, length, travelMs: 600 }) as Delivery;
const missed = (shot: ShotResult["shot"]): ShotResult => ({ outcome: 0, contact: "miss", offsetMs: 0, detail: "Played and missed", shot, suited: false, landing: null, shotName: "x" });
const hit = (outcome: ShotResult["outcome"]): ShotResult => ({
  outcome,
  contact: "good",
  offsetMs: 10,
  detail: "Driven",
  shot: { dir: "off", kind: "ground" },
  suited: true,
  landing: { angle: 40, distance: 0.6, airborne: false },
  shotName: "Cover drive",
});
const state = (): MatchState => ({ runs: 10, wickets: 1, ballsBowled: 6, totalBalls: 12, maxWickets: 3, target: 30, history: [] });

/** How often `pick` happens over many balls. */
function rate(n: number, make: () => ShotResult, d: Delivery, lineX: number, pick: (r: ShotResult) => boolean) {
  const rng = createRng("running");
  let k = 0;
  for (let i = 0; i < n; i++) if (pick(runningAndKeeping(make(), d, lineX, rng))) k++;
  return k / n;
}

describe("after the bat: byes, leg-byes, stumpings, run-outs", () => {
  it("only a spinner gets a batter stumped, and only one who went for it", () => {
    const loft = { dir: "straight", kind: "loft" } as const;
    const stumped = (r: ShotResult) => r.howOut === "stumped";
    expect(rate(4000, () => missed(loft), delivery("spin"), 0.5, stumped)).toBeCloseTo(STUMPED_CHANCE, 1);
    expect(rate(2000, () => missed(loft), delivery("pace"), 0.5, stumped)).toBe(0);
    expect(rate(2000, () => missed({ dir: "straight", kind: "defend" }), delivery("spin"), 0.5, stumped)).toBe(0);
    expect(rate(2000, () => missed(null), delivery("spin"), 0.5, stumped)).toBe(0);
  });

  it("leg-byes need a shot and a ball at the pad; byes beat the keeper, spin most", () => {
    const drive = { dir: "off", kind: "ground" } as const;
    const legBye = (r: ShotResult) => r.extra === "leg-bye";
    expect(rate(5000, () => missed(drive), delivery("pace"), 0.1, legBye)).toBeCloseTo(LEG_BYE_CHANCE, 1);
    expect(rate(2000, () => missed(drive), delivery("pace"), 0.6, legBye)).toBe(0);
    expect(rate(2000, () => missed(null), delivery("pace"), 0.1, legBye)).toBe(0);
    const bye = (r: ShotResult) => r.extra === "bye";
    const spinByes = rate(20000, () => missed(null), delivery("spin"), 0.6, bye);
    const medByes = rate(20000, () => missed(null), delivery("medium"), 0.6, bye);
    expect(spinByes).toBeCloseTo(BYE_CHANCE.spin, 2);
    expect(medByes).toBeLessThan(spinByes);
  });

  it("run-outs come going for runs, more for a third than a single, and keep the runs completed", () => {
    const out = (r: ShotResult) => r.howOut === "run-out";
    const three = rate(8000, () => hit(3), delivery("pace"), 0, out);
    const one = rate(8000, () => hit(1), delivery("pace"), 0, out);
    expect(three).toBeCloseTo(RUN_OUT_CHANCE[3], 1);
    expect(one).toBeLessThan(three);
    expect(rate(3000, () => hit(4), delivery("pace"), 0, out)).toBe(0);
    const rng = createRng("third");
    let r: ShotResult = hit(3);
    for (let i = 0; i < 200 && r.howOut !== "run-out"; i++) r = runningAndKeeping(hit(3), delivery("pace"), 0, rng);
    expect(r.howOut).toBe("run-out");
    expect(r.runsBeforeOut).toBe(2);
    expect(specialBig(r)).toBe("RUN OUT!");
    // Two runs count, and the wicket falls.
    expect(applyBall(state(), delivery("pace"), "off", r)).toMatchObject({ runs: 12, wickets: 2, ballsBowled: 7 });
  });

  it("a run-out still stands off a no-ball or a free hit; a stumping doesn't", () => {
    const runOut: ShotResult = { ...hit("out"), howOut: "run-out", runsBeforeOut: 1, detail: "Run out" };
    expect(protectFromDismissal(runOut, "free-hit").outcome).toBe("out");
    const noBall = applyNoBall(state(), protectFromDismissal(runOut, "no-ball"));
    expect(noBall).toMatchObject({ runs: 12, wickets: 2, extras: 1, freeHit: true });
    const stumped: ShotResult = { ...missed({ dir: "straight", kind: "loft" }), outcome: "out", howOut: "stumped" };
    expect(protectFromDismissal(stumped, "no-ball").outcome).toBe(0);
  });

  it("byes are the side's: they count, they're extras, and they're not a boundary streak", () => {
    const fourByes: ShotResult = { ...missed(null), outcome: 4, extra: "bye", detail: "Four byes" };
    const after = applyBall(state(), delivery("spin"), "straight", fourByes);
    expect(after).toMatchObject({ runs: 14, extras: 4 });
    expect(after.history.at(-1)).toMatchObject({ outcome: 4, extra: "bye" });
    expect(boundaryStreak(after.history)).toBe(0);
    expect(specialBig(fourByes)).toBe("FOUR BYES");
  });
});

describe("the scorecard after the bat", () => {
  const XI = (p: string): Player[] => Array.from({ length: 11 }, (_, i) => ({ name: `${p}${i + 1}`, number: i + 1 }));

  it("byes and leg-byes: the batter faced it, but the runs are nobody's, and a maiden stays a maiden", () => {
    let c = newScorecard(XI("H"), XI("M"));
    c = recordBall(c, { runs: 1, kind: "legal", wicket: false, extra: "leg-bye" }, 1);
    expect(c.batters[0]).toMatchObject({ runs: 0, balls: 1 });
    expect(c.bowlers[0]!.runs).toBe(0);
    // They ran one: the other batter has the strike.
    expect(c.batters[c.striker]!.name).toBe("H2");
    for (let b = 2; b <= 6; b++) c = recordBall(c, { runs: 0, kind: "legal", wicket: false }, b);
    expect(c.bowlers[0]!.maidens).toBe(1);
  });

  it("a run-out isn't the bowler's wicket, keeps the runs, and can be the non-striker", () => {
    let c = newScorecard(XI("H"), XI("M"));
    // One run completed, then the non-striker (now H1, after crossing) is run out going for the second.
    c = recordBall(c, { runs: 1, kind: "legal", wicket: true, howOut: "run out (M5)", runOut: true, nonStrikerOut: true }, 1);
    expect(c.bowlers[0]!.wickets).toBe(0);
    expect(c.batters[0]).toMatchObject({ runs: 1, balls: 1, out: "run out (M5)" });
    // H2 is on strike; H3 comes in at the other end.
    expect(c.batters[c.striker]!.name).toBe("H2");
    expect(c.batters[c.nonStriker]!.name).toBe("H3");
  });
});
