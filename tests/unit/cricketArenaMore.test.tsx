import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ScorecardTable, WinCelebration, economy, extrasOf, strikeRate } from "@/features/play/games/cricket/ArenaScorecard";
import { MilestoneBanner } from "@/features/play/games/cricket/ArenaUi";
import { newScorecard, recordBall, chooseBowler, maxOversPerBowler } from "@/features/play/games/cricket/arena";
import { clearMatch, loadMatch, saveMatch, SAVED_MATCH_MAX_AGE_MS } from "@/features/play/games/cricket/savedMatch";
import { celebrateLevel, pauseCanStart, reviewCardShown } from "@/features/play/games/cricket/CricketPro";
import type { MatchState } from "@/features/play/games/cricket/timing";

afterEach(() => {
  cleanup();
  clearMatch();
});

const XI = (p: string) => Array.from({ length: 11 }, (_, i) => ({ name: `${p}${i + 1}`, number: i + 1 }));

describe("the full scorecard", () => {
  it("lists who batted and how, the extras and the total, and the bowlers' figures", () => {
    let c = newScorecard(XI("H"), XI("M"));
    c = recordBall(c, { runs: 4, kind: "legal", wicket: false }, 1);
    c = recordBall(c, { runs: 0, kind: "wide", wicket: false }, 1);
    c = recordBall(c, { runs: 0, kind: "legal", wicket: true, howOut: "b M11" }, 2);
    c = recordBall(c, { runs: 6, kind: "legal", wicket: false }, 3);
    render(<ScorecardTable innings={[{ team: "Hyderabad Pearls", code: "HYD", card: c, summary: { batting: "user", runs: 11, wickets: 1, balls: 3 } }]} />);
    const card = screen.getByRole("region", { name: "Scorecard" });
    expect(card.textContent).toContain("Hyderabad Pearls");
    expect(card.textContent).toContain("H1");
    expect(card.textContent).toContain("b M11");
    expect(card.textContent).toContain("H3*");
    expect(card.textContent).toContain("not out");
    // 11 total, 10 off the bat: one extra (the wide), and since 20 December 2026 what kind it was.
    expect(card.querySelector(".cp-card__extras td")!.textContent).toBe("1 (w 1, nb 0, b 0, lb 0)");
    // The fall of wickets: H1 out at 5 (the four and the wide), off the second ball.
    expect(card.querySelector(".cp-card__fow")!.textContent).toBe("Fall of wickets 1-5 (H1, 0.2 ov)");
    // H2 is in (the other end, yet to face): listed, not out. The rest didn't bat.
    expect(card.textContent).toContain("H2*");
    expect(card.textContent).toContain("Did not bat: H4, H5");
    expect(strikeRate(4, 2)).toBe("200.0");
    expect(economy(11, 3)).toBe("22.00");
    expect(extrasOf(c, 11)).toBe(1);
  });

  it("has a tab for each innings", () => {
    const a = newScorecard(XI("H"), XI("M"));
    const b = newScorecard(XI("M"), XI("H"));
    render(
      <ScorecardTable
        innings={[
          { team: "Hyderabad Pearls", code: "HYD", card: a, summary: { batting: "user", runs: 20, wickets: 2, balls: 12 } },
          { team: "Mumbai Monsoons", code: "MUM", card: b, summary: { batting: "ai", runs: 21, wickets: 1, balls: 10 } },
        ]}
        initial={1}
      />
    );
    expect(screen.getByRole("tab", { name: "MUM 21/1" }).getAttribute("aria-selected")).toBe("true");
    fireEvent.click(screen.getByRole("tab", { name: "HYD 20/2" }));
    expect(screen.getByRole("region", { name: "Scorecard" }).textContent).toContain("Hyderabad Pearls");
  });
});

describe("celebrations", () => {
  it("the winner: congratulations and the trophy", () => {
    render(<WinCelebration team="Hyderabad Pearls" margin="by 12 runs" />);
    expect(screen.getByText("Congratulations!")).toBeTruthy();
    expect(screen.getByText("Hyderabad Pearls won by 12 runs")).toBeTruthy();
    expect(document.querySelector(".cp-win__trophy")).toBeTruthy();
  });

  it("a milestone banner says whose and what", () => {
    render(<MilestoneBanner milestone={{ big: "HUNDRED!", line: "DESAI 101* (58 balls, 9 fours, 4 sixes)", kind: "batter", ours: true }} />);
    expect(screen.getByRole("status").textContent).toContain("HUNDRED!");
    expect(document.querySelector(".cp-milestone.is-ours")).toBeTruthy();
  });

  it("the raised bat: up in under half a second, held, and down by three and a half", () => {
    expect(celebrateLevel(null, 1000)).toBe(0);
    expect(celebrateLevel(0, 225)).toBeCloseTo(0.5, 5);
    expect(celebrateLevel(0, 1500)).toBe(1);
    expect(celebrateLevel(0, 3250)).toBeCloseTo(0.5, 5);
    expect(celebrateLevel(0, 4000)).toBe(0);
  });
});

describe("a half-played match", () => {
  const state = (over: Partial<MatchState> = {}): MatchState => ({ runs: 24, wickets: 1, ballsBowled: 8, totalBalls: 12, maxWickets: 3, target: Number.POSITIVE_INFINITY, history: [], ...over });
  const base = { mode: "match" as const, chase: true, format: 2, difficulty: "normal" as const, teamCode: "HYD", matchSeed: 7, innings: 0 as const, userBats: true, cards: [null], firstInnings: null, toss: null };

  it("comes back as it was, a first innings' missing target included", () => {
    saveMatch({ ...base, state: state() }, 1000);
    const m = loadMatch(2000)!;
    expect(m.state.runs).toBe(24);
    expect(m.state.target).toBe(Number.POSITIVE_INFINITY);
    saveMatch({ ...base, innings: 1, state: state({ target: 31 }) }, 1000);
    expect(loadMatch(2000)!.state.target).toBe(31);
  });

  it("is forgotten after a day, or when cleared", () => {
    saveMatch({ ...base, state: state() }, 0);
    expect(loadMatch(SAVED_MATCH_MAX_AGE_MS + 1)).toBeNull();
    saveMatch({ ...base, state: state() }, 0);
    clearMatch();
    expect(loadMatch(10)).toBeNull();
  });
});

describe("the captain's plan", () => {
  it("twenty overs from five bowlers: nobody past four, nobody twice in a row", () => {
    let c = newScorecard(XI("H"), XI("M"));
    let balls = 0;
    let last = -1;
    for (let over = 0; over < 20; over++) {
      expect(c.bowler).not.toBe(last);
      for (let b = 0; b < 6; b++) {
        balls++;
        // An expensive one: bowler 0 goes for plenty, so the greedy choice would save him for the end.
        c = recordBall(c, { runs: c.bowler === 0 ? 4 : 0, kind: "legal", wicket: false }, balls);
      }
      last = c.bowler;
      if (over < 19) c = { ...c, bowler: chooseBowler(c, 20) };
    }
    for (const b of c.bowlers) expect(b.balls).toBeLessThanOrEqual(maxOversPerBowler(20) * 6);
    expect(c.bowlers.reduce((n, b) => n + b.balls, 0)).toBe(120);
  });
});

describe("the umpire's LBW card and the pause", () => {
  // 20 December 2026: the card sat on top of the pause panel's Resume button.
  const shout = { onField: "not-out" };
  it("is hidden while the match is paused, and back when it resumes", () => {
    expect(reviewCardShown({ shout, replaying: null, paused: true })).toBe(false);
    expect(reviewCardShown({ shout, replaying: null, paused: false })).toBe(true);
  });
  it("is not shown with no appeal, or while the review is being played", () => {
    expect(reviewCardShown({ shout: null, replaying: null, paused: false })).toBe(false);
    expect(reviewCardShown({ shout, replaying: { shout }, paused: false })).toBe(false);
  });
});

describe("a pause asked for during a ball", () => {
  // 20 December 2026: the panel opened while the next ball had begun, and that ball took a wicket behind it.
  it("waits while the game has started the next ball, even if React still shows the last one as dead", () => {
    expect(pauseCanStart("result", "runup")).toBe(false);
    expect(pauseCanStart("result", "delivery")).toBe(false);
    expect(pauseCanStart("idle", "runup")).toBe(false);
  });
  it("starts once the ball is dead in both", () => {
    expect(pauseCanStart("result", "result")).toBe(true);
    expect(pauseCanStart("idle", "idle")).toBe(true);
    expect(pauseCanStart("runup", "result")).toBe(false);
  });
});
