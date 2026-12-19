import { describe, expect, it } from "vitest";
import { createRng } from "@/features/play/lib/random";
import {
  DEFAULT_FORMAT,
  FORMATS,
  clampOvers,
  parScore,
  simulateInnings,
  aggression,
  aiShot,
  arenaResult,
  battingFirst,
  bowledBall,
  chooseBowler,
  figures,
  maxOversPerBowler,
  newScorecard,
  recordBall,
  runRate,
  tossFor,
  wicketsFor,
  type Scorecard,
} from "@/features/play/games/cricket/arena";
import type { Delivery } from "@/features/play/games/cricket/timing";

/*
  Cricket Arena's whole match (19 December 2026): format, toss, two innings,
  scorecards, the computer's batting when you bowl, and the result. Pure
  rules; no screen.
*/

const XI = (code: string) => Array.from({ length: 11 }, (_, i) => ({ name: `${code}${i + 1}`, number: i + 1 }));

describe("formats", () => {
  it("offers 1, 2, 5, 10 and 20 overs, 2 by default, with wickets and bowlers' shares to suit", () => {
    // 2 to 20 overs; the quick picks are the usual ones, and any number between is allowed.
    expect(FORMATS).toEqual([2, 5, 10, 20]);
    expect([2, 3, 5, 7, 10, 15, 20].map(wicketsFor)).toEqual([3, 3, 5, 7, 10, 10, 10]);
    expect([2, 5, 6, 10, 20].map(maxOversPerBowler)).toEqual([1, 1, 2, 2, 4]);
    expect([1, 0, 2.4, 21, Number.NaN].map(clampOvers)).toEqual([2, 2, 2, 20, 2]);
  });
});

describe("the toss", () => {
  it("is won by calling it right, and the winner chooses", () => {
    let userWins = 0;
    for (let seed = 0; seed < 400; seed++) {
      const t = tossFor("heads", createRng(seed), 2, "bowl");
      expect(t.winner).toBe(t.landed === "heads" ? "user" : "ai");
      if (t.winner === "user") {
        userWins++;
        expect(t.choice).toBe("bowl");
        expect(battingFirst(t)).toBe("ai");
      } else {
        expect(battingFirst(t)).toBe(t.choice === "bat" ? "ai" : "user");
      }
    }
    // A fair coin.
    expect(userWins).toBeGreaterThan(160);
    expect(userWins).toBeLessThan(240);
  });
});

describe("scorecards", () => {
  const card0 = () => newScorecard(XI("H"), XI("M"));

  it("starts with the openers in, and the tail to bowl (not the keeper)", () => {
    const c = card0();
    expect(c.batters[c.striker]!.name).toBe("H1");
    expect(c.batters[c.nonStriker]!.name).toBe("H2");
    // The fielding side's second player keeps wicket in the 3D field; numbers 11 to 7 bowl.
    expect(c.bowlers.map((b) => b.name)).toEqual(["M11", "M10", "M9", "M8", "M7"]);
  });

  it("credits the striker, rotates on odd runs and at the end of the over, and charges the bowler", () => {
    let c: Scorecard = card0();
    let balls = 0;
    const ball = (runs: number, kind: "legal" | "wide" | "no-ball" = "legal", wicket = false) => {
      if (kind === "legal") balls++;
      c = recordBall(c, { runs, kind, wicket }, balls);
    };
    ball(1); // H1 takes a single: H2 on strike
    expect(c.batters[0]).toMatchObject({ runs: 1, balls: 1 });
    expect(c.batters[c.striker]!.name).toBe("H2");
    ball(4); // H2 hits a four
    expect(c.batters[1]).toMatchObject({ runs: 4, balls: 1, fours: 1 });
    ball(0, "wide"); // not faced, one to the bowler
    expect(c.batters[1]!.balls).toBe(1);
    expect(c.bowlers[0]!.runs).toBe(6);
    ball(2, "no-ball"); // faced, two off the bat, plus one
    expect(c.batters[1]).toMatchObject({ runs: 6, balls: 2 });
    expect(c.bowlers[0]).toMatchObject({ runs: 9, balls: 2 });
    ball(0, "legal", true); // H2 out: H3 in, on strike
    expect(c.batters[1]!.out).toBe("b M11");
    expect(c.batters[c.striker]!.name).toBe("H3");
    expect(c.bowlers[0]!.wickets).toBe(1);
    ball(0);
    ball(0);
    ball(0); // the sixth legal ball: the over ends, the batters change ends
    expect(balls).toBe(6);
    expect(c.batters[c.striker]!.name).toBe("H1");
    expect(c.lastOverBowler).toBe(0);
    expect(figures(c.bowlers[0]!)).toBe("1-0-9-1");
  });

  it("counts a maiden, and never gives a bowler two overs in a row or more than his share", () => {
    let c: Scorecard = card0();
    for (let b = 1; b <= 6; b++) c = recordBall(c, { runs: 0, kind: "legal", wicket: false }, b);
    expect(c.bowlers[0]!.maidens).toBe(1);
    const next = chooseBowler(c, 20);
    expect(next).not.toBe(0);
    // In a 2-over game each bowler has one over at most.
    const full = { ...c, lastOverBowler: 1 };
    expect(chooseBowler(full, 2)).not.toBe(0);
  });
});

describe("the result", () => {
  it("names the winner and the margin, by wickets or by runs, or a tie", () => {
    expect(arenaResult({ batting: "ai", runs: 20, wickets: 2, balls: 12 }, { batting: "user", runs: 21, wickets: 1, balls: 10 }, 3, 12)).toEqual({
      winner: "user",
      margin: "by 2 wickets (2 balls left)",
    });
    expect(arenaResult({ batting: "user", runs: 30, wickets: 3, balls: 12 }, { batting: "ai", runs: 18, wickets: 3, balls: 11 }, 3, 12)).toEqual({ winner: "user", margin: "by 12 runs" });
    expect(arenaResult({ batting: "user", runs: 15, wickets: 1, balls: 12 }, { batting: "ai", runs: 15, wickets: 2, balls: 12 }, 3, 12)).toEqual({ winner: "tie", margin: "Match tied" });
    expect(runRate(15, 12)).toBe(7.5);
  });
});

describe("the computer's batting, when you bowl", () => {
  const delivery = (length: Delivery["length"]): Delivery => ({ bowler: "pace", length, travelMs: 1200, forgiveness: 1, speedKph: 140 });

  it("bowls the ball you planned when you bowl it well, and strays when you don't", () => {
    let strayed = 0;
    let extras = 0;
    for (let seed = 0; seed < 300; seed++) {
      const accurate = bowledBall({ bowler: "pace", length: "yorker", aim: "straight", accuracy: 1 }, createRng(seed));
      expect(accurate).toMatchObject({ length: "yorker", aim: "straight", wide: false });
      const loose = bowledBall({ bowler: "pace", length: "good", aim: "off", accuracy: 0.1 }, createRng(seed));
      if (loose.length !== "good" || loose.aim !== "off") strayed++;
      if (loose.wide || loose.noBall) extras++;
    }
    expect(strayed).toBeGreaterThan(150);
    expect(extras).toBeGreaterThan(10);
  });

  it("attacks when the chase demands it and defends when it doesn't", () => {
    expect(aggression({ runsNeeded: 30, ballsLeft: 6, wicketsLeft: 3 })).toBeGreaterThan(0.85);
    expect(aggression({ runsNeeded: 4, ballsLeft: 12, wicketsLeft: 3 })).toBeLessThan(0.45);
    expect(aggression({ runsNeeded: null, ballsLeft: 60, wicketsLeft: 10 })).toBeCloseTo(0.5, 5);
  });

  it("plays the shot the ball deserves more often, and times a good ball worse, the easier the setting", () => {
    const spread = (difficulty: "easy" | "hard", accuracy: number) => {
      let sum = 0;
      for (let seed = 0; seed < 400; seed++) sum += Math.abs(aiShot(delivery("good"), 0, { runsNeeded: null, ballsLeft: 30, wicketsLeft: 10 }, difficulty, accuracy, createRng(seed)).offsetMs);
      return sum / 400;
    };
    expect(spread("easy", 0.5)).toBeGreaterThan(spread("hard", 0.5));
    expect(spread("hard", 1)).toBeGreaterThan(spread("hard", 0));
    // Not the same thing every ball: a mix of shots over twenty balls.
    const kinds = new Set<string>();
    for (let seed = 0; seed < 20; seed++) kinds.add(aiShot(delivery("full"), 0, { runsNeeded: 20, ballsLeft: 12, wicketsLeft: 3 }, "normal", 0.6, createRng(seed)).shot?.kind ?? "leave");
    expect(kinds.size).toBeGreaterThanOrEqual(2);
    // A ball well outside off, with no hurry, is mostly left alone.
    let leaves = 0;
    for (let seed = 0; seed < 100; seed++) if (aiShot(delivery("good"), 0.6, { runsNeeded: null, ballsLeft: 60, wicketsLeft: 10 }, "normal", 0.6, createRng(seed)).shot === null) leaves++;
    expect(leaves).toBeGreaterThan(50);
  });
});

describe("an innings played out without the pictures", () => {
  const XI = (p: string) => Array.from({ length: 11 }, (_, i) => ({ name: `${p}${i + 1}`, number: i + 1 }));

  it("keeps to the rules: the overs, the wickets, a scorecard that adds up", () => {
    for (const overs of [2, 5, 20]) {
      for (let seed = 0; seed < 30; seed++) {
        const { summary, card } = simulateInnings(overs, "normal", XI("A"), XI("B"), createRng(`sim${overs}-${seed}`), "ai");
        expect(summary.balls).toBeLessThanOrEqual(overs * 6);
        expect(summary.wickets).toBeLessThanOrEqual(wicketsFor(overs));
        // All out or the overs bowled: an innings only ends one of those two ways.
        expect(summary.balls === overs * 6 || summary.wickets === wicketsFor(overs)).toBe(true);
        const batRuns = card.batters.reduce((n, b) => n + b.runs, 0);
        const bowlerRuns = card.bowlers.reduce((n, b) => n + b.runs, 0);
        expect(batRuns).toBeLessThanOrEqual(summary.runs);
        expect(bowlerRuns).toBe(summary.runs);
        expect(card.bowlers.reduce((n, b) => n + b.balls, 0)).toBe(summary.balls);
        expect(card.batters.filter((b) => b.out).length).toBe(summary.wickets);
        // Nobody bowls more than his share.
        for (const b of card.bowlers) expect(b.balls).toBeLessThanOrEqual(maxOversPerBowler(overs) * 6);
      }
    }
  });

  it("scores about par for the level, harder sides more", () => {
    const mean = (d: "easy" | "normal" | "hard") => {
      let total = 0;
      for (let seed = 0; seed < 400; seed++) total += simulateInnings(5, d, XI("A"), XI("B"), createRng(`par${d}${seed}`), "ai").summary.runs;
      return total / 400;
    };
    const easy = mean("easy");
    const normal = mean("normal");
    const hard = mean("hard");
    expect(easy).toBeLessThan(normal);
    expect(normal).toBeLessThan(hard);
    // Within a fifth of the par the menu quotes.
    expect(Math.abs(normal - parScore(5, "normal")) / parScore(5, "normal")).toBeLessThan(0.2);
    expect(parScore(2, "easy")).toBeLessThan(parScore(2, "hard"));
    expect(parScore(20, "normal")).toBeGreaterThan(parScore(10, "normal"));
  });
});
