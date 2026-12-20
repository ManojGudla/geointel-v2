import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import {
  cardTotal,
  chooseBowler,
  newScorecard,
  nextBatter,
  nextOverBowler,
  recordBall,
  roleAt,
  styleAt,
  yetToBat,
} from "@/features/play/games/cricket/arena";
import { LiveScorecard, extrasLine, fallOfWicketsLine } from "@/features/play/games/cricket/ArenaScorecard";
import { secondLifeState } from "@/features/play/games/cricket/CricketPro";
import { nextDelivery } from "@/features/play/games/cricket/timing";
import { createRng } from "@/features/play/lib/random";

/*
  20 December 2026: "while match is going player check the score card and
  next batman or bowler or allrounder", and the secret second life "show
  zero for that ball but do as it need replay i means playing again for
  that ball".
*/

const XI = (p: string) => Array.from({ length: 11 }, (_, i) => ({ name: `${p}${i + 1}`, number: i + 1 }));

describe("roles in every eleven", () => {
  it("has five batters and the keeper, two all-rounders and three bowlers, in that order", () => {
    const roles = Array.from({ length: 11 }, (_, i) => roleAt(i));
    expect(roles).toEqual(["bat", "wk", "bat", "bat", "bat", "bat", "ar", "ar", "bowl", "bowl", "bowl"]);
    const c = newScorecard(XI("H"), XI("M"));
    expect(c.batters.map((b) => b.role)).toEqual(roles);
  });

  it("gives the five who bowl their own styles: two quicks open, then spin and medium pace", () => {
    const c = newScorecard(XI("H"), XI("M"));
    expect(c.bowlers.map((b) => [b.name, b.role, b.style])).toEqual([
      ["M11", "bowl", "pace"],
      ["M10", "bowl", "pace"],
      ["M9", "bowl", "spin"],
      ["M8", "ar", "medium"],
      ["M7", "ar", "spin"],
    ]);
    expect(styleAt(10)).toBe("pace");
  });

  it("deals the same lengths and speeds with or without a style, so seeded games are unchanged", () => {
    const a = nextDelivery("normal", createRng(42));
    const b = nextDelivery("normal", createRng(42), "spin");
    expect(b.length).toBe(a.length);
    expect(b.bowler).toBe("spin");
  });
});

describe("the card keeps the stand, the extras and the fall of wickets", () => {
  it("adds them up ball by ball", () => {
    let c = newScorecard(XI("H"), XI("M"));
    c = recordBall(c, { runs: 1, kind: "legal", wicket: false }, 1);
    c = recordBall(c, { runs: 0, kind: "wide", wicket: false }, 1);
    c = recordBall(c, { runs: 2, kind: "legal", wicket: false, extra: "leg-bye" }, 2);
    c = recordBall(c, { runs: 4, kind: "no-ball", wicket: false }, 2);
    expect(c.extrasBy).toEqual({ wides: 1, noBalls: 1, byes: 0, legByes: 2 });
    expect(cardTotal(c)).toBe(1 + 4 + 1 + 1 + 2);
    expect(c.partnership).toEqual({ runs: 9, balls: 3 });
    expect(extrasLine(c, 9)).toBe("4 (w 1, nb 1, b 0, lb 2)");
    c = recordBall(c, { runs: 0, kind: "legal", wicket: true, howOut: "b M11" }, 3);
    expect(c.fow).toEqual([{ wicket: 1, runs: 9, balls: 3, batter: c.batters.find((b) => b.out)!.name }]);
    expect(c.partnership).toEqual({ runs: 0, balls: 0 });
    expect(fallOfWicketsLine(c)).toMatch(/^1-9 \(H\d, 0\.3 ov\)$/);
  });

  it("says who's in next and who's still to come", () => {
    let c = newScorecard(XI("H"), XI("M"));
    expect(nextBatter(c)?.name).toBe("H3");
    expect(yetToBat(c).map((b) => b.name)).toEqual(["H3", "H4", "H5", "H6", "H7", "H8", "H9", "H10", "H11"]);
    c = recordBall(c, { runs: 0, kind: "legal", wicket: true, howOut: "b M11" }, 1);
    expect(nextBatter(c)?.name).toBe("H4");
    expect(nextBatter(c)?.role).toBe("bat");
  });

  it("names the likely bowler of the next over: never the man bowling this one", () => {
    const c = newScorecard(XI("H"), XI("M"));
    const next = nextOverBowler(c, 20);
    expect(next).not.toBeNull();
    expect(next!.name).not.toBe(c.bowlers[c.bowler]!.name);
    expect(c.bowlers[chooseBowler({ ...c, lastOverBowler: c.bowler }, 20)]!.name).toBe(next!.name);
  });
});

describe("the live scorecard", () => {
  it("shows the stand, who's next with his role, the bowler on and both squads", () => {
    let c = newScorecard(XI("H"), XI("M"));
    c = recordBall(c, { runs: 4, kind: "legal", wicket: false }, 1);
    render(
      <LiveScorecard
        line="HYD 4/0 (0.1 ov)"
        innings={[{ team: "Hyderabad Pearls", code: "HYD", card: c, summary: { batting: "user", runs: 4, wickets: 0, balls: 1 } }]}
        format={5}
        squads={[{ team: "Hyderabad Pearls", code: "HYD", players: XI("H").map((p, i) => ({ ...p, role: roleAt(i) })) }]}
        onResume={() => undefined}
        onBack={() => undefined}
      />
    );
    const dialog = screen.getByRole("dialog", { name: "Scorecard" });
    expect(dialog.textContent).toContain("Partnership 4 off 1 ball (H1 and H2)");
    expect(dialog.textContent).toContain("Next in H3");
    expect(dialog.textContent).toContain("batting, on strike");
    expect(dialog.textContent).toContain("bowling now");
    expect(dialog.textContent).toContain("Likely next over");
    within(dialog).getByRole("tab", { name: "Squads" }).click();
  });
});

describe("the secret second life", () => {
  it("puts the match back exactly as it was before the ball, so that ball is bowled again", () => {
    const before = { runs: 40, wickets: 2, ballsBowled: 17, totalBalls: 30, maxWickets: 5, target: 61, history: [] };
    const back = secondLifeState(before);
    expect(back).toEqual(before);
    expect(back.ballsBowled).toBe(17);
    expect(back.history).not.toBe(before.history);
  });
});
