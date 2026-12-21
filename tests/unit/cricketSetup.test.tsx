import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { DEFAULT_PREFS, GROUNDS, PITCHES, WEATHERS, prefs, savedConditions, saveConditions, setPrefs, settleConditions } from "@/features/play/games/cricket/prefs";
import { StadiumLoader, TeamCrest, TeamPicker } from "@/features/play/games/cricket/ArenaSetup";
import { RecordsDialog, AchievementToast } from "@/features/play/games/cricket/ArenaRecords";
import {
  ACHIEVEMENTS,
  addAppearance,
  addInnings,
  addMatch,
  average,
  ballAchievements,
  emptyRecords,
  loadRecords,
  matchAchievements,
  playerKey,
  playerOfMatch,
  saveRecords,
  unlock,
} from "@/features/play/games/cricket/records";
import { newScorecard, recordBall, type Scorecard } from "@/features/play/games/cricket/arena";
import { LEAGUE_TEAMS, NATIONAL_TEAMS, teamByCode } from "@/features/play/games/cricket/teams";
import type { MatchState } from "@/features/play/games/cricket/timing";

const XI = (p: string) => Array.from({ length: 11 }, (_, i) => ({ name: `${p}${i + 1}`, number: i + 1 }));
/** HYD batting against DEL (or the other way round). */
const card = (batting: "HYD" | "DEL") => (batting === "HYD" ? newScorecard(XI("H"), XI("D")) : newScorecard(XI("D"), XI("H")));

const legal = (runs: number, more: Partial<Parameters<typeof recordBall>[1]> = {}) => ({ kind: "legal" as const, runs, wicket: false, ...more });

/** A card after a list of balls, with the ball count kept as an innings would. */
function play(start: Scorecard, balls: Array<Parameters<typeof recordBall>[1]>): Scorecard {
  let n = 0;
  let c = start;
  for (const b of balls) {
    if (b.kind === "legal") n++;
    c = recordBall(c, b, n);
  }
  return c;
}

const STATE: MatchState = { runs: 0, wickets: 0, ballsBowled: 0, totalBalls: 12, maxWickets: 3, target: 99, history: [] };

describe("Cricket Arena settings", () => {
  beforeEach(() => localStorage.clear());

  it("are all on at first, are kept, and ignore anything broken in storage", () => {
    expect(prefs()).toEqual(DEFAULT_PREFS);
    setPrefs({ ...DEFAULT_PREFS, music: false, vibration: false });
    expect(prefs()).toEqual({ ...DEFAULT_PREFS, music: false, vibration: false });
    expect(JSON.parse(localStorage.getItem("manowj.cricket.prefs.v1")!)).toMatchObject({ music: false, vibration: false, effects: true });
  });

  it("conditions: kept as chosen; 'any' is settled by the match's seed, the same each time", () => {
    // Nothing saved: any pitch, any sky, any stadium.
    expect(savedConditions()).toEqual({ pitch: "random", weather: "random", ground: "random" });
    saveConditions({ pitch: "dusty", weather: "random", ground: "fort" });
    expect(savedConditions()).toEqual({ pitch: "dusty", weather: "random", ground: "fort" });
    // Settings saved before the stadiums (20 December 2026) have no ground: any stadium.
    localStorage.setItem("manowj.cricket.conditions.v1", JSON.stringify({ pitch: "green", weather: "clear" }));
    expect(savedConditions()).toEqual({ pitch: "green", weather: "clear", ground: "random" });
    localStorage.setItem("manowj.cricket.conditions.v1", JSON.stringify({ pitch: "lava", weather: 3, ground: "moon" }));
    expect(savedConditions()).toEqual({ pitch: "random", weather: "random", ground: "random" });
    localStorage.setItem("manowj.cricket.conditions.v1", "{not json");
    expect(savedConditions()).toEqual({ pitch: "random", weather: "random", ground: "random" });
    expect(settleConditions({ pitch: "green", weather: "hazy", ground: "oval" }, 12345)).toEqual({ pitch: "green", weather: "hazy", ground: "oval" });
    const a = settleConditions({ pitch: "random", weather: "random", ground: "random" }, 777);
    expect(settleConditions({ pitch: "random", weather: "random", ground: "random" }, 777)).toEqual(a);
    expect(PITCHES).toContain(a.pitch);
    expect(WEATHERS).toContain(a.weather);
    expect(GROUNDS).toContain(a.ground);
    // Over many matches every pitch, every sky and every stadium comes up.
    const seen = new Set<string>();
    for (let seed = 0; seed < 120; seed++) {
      const c = settleConditions({ pitch: "random", weather: "random" }, seed);
      seen.add(c.pitch);
      seen.add(c.weather);
      seen.add(c.ground);
    }
    expect(seen.size).toBe(PITCHES.length + WEATHERS.length + GROUNDS.length);
  });
});

describe("Cricket Arena records", () => {
  beforeEach(() => localStorage.clear());

  it("career figures: runs, balls, not-outs, the high score, fifties, and bowling with the best figures", () => {
    let inns = card("HYD");
    // The opener keeps the strike with a single off each over's last ball: 31, then 21, then he's out
    // first ball of the third over (52 off 13). The next man in hits a three: 3 not out.
    inns = play(inns, [legal(6), legal(6), legal(6), legal(6), legal(6), legal(1), legal(4), legal(4), legal(4), legal(4), legal(4), legal(1), legal(0, { wicket: true }), legal(3)]);
    expect(inns.batters[0]).toMatchObject({ runs: 52, balls: 13, fours: 5, sixes: 5 });
    let r = addInnings(emptyRecords(), "HYD", inns, "batting");
    const opener = r.players[playerKey("HYD", inns.batters[0]!)]!;
    expect(opener).toMatchObject({ innings: 1, notOuts: 0, runs: 52, balls: 13, fours: 5, sixes: 5, high: 52, highNotOut: false, fifties: 1, hundreds: 0 });
    // The non-striker who never faced a ball has no innings.
    expect(r.players[playerKey("HYD", inns.batters[1]!)]).toBeUndefined();
    expect(average(opener)).toBe("52.00");
    const next = r.players[playerKey("HYD", inns.batters[2]!)]!;
    expect(next).toMatchObject({ innings: 1, notOuts: 1, runs: 3, balls: 1, high: 3, highNotOut: true });
    expect(average(next)).toBe("–");
    // A second innings adds up, and the high score stays the higher one.
    r = addInnings(r, "HYD", play(card("HYD"), [legal(1), legal(0, { wicket: true })]), "batting");
    expect(r.players[playerKey("HYD", inns.batters[0]!)]).toMatchObject({ innings: 2, runs: 53, high: 52 });
    // Bowling: 2/9 is better than 2/14, which is better than 1/2.
    const spell = (balls: Array<Parameters<typeof recordBall>[1]>) => play(card("DEL"), balls);
    r = addInnings(r, "HYD", spell([legal(0, { wicket: true }), legal(4), legal(6), legal(4), legal(0, { wicket: true }), legal(0)]), "bowling");
    const first = Object.values(r.players).find((p) => p.ballsBowled > 0)!;
    expect(first).toMatchObject({ wickets: 2, ballsBowled: 6, conceded: 14, bestW: 2, bestR: 14 });
    r = addInnings(r, "HYD", spell([legal(0, { wicket: true }), legal(4), legal(1), legal(4), legal(0, { wicket: true }), legal(0)]), "bowling");
    expect(r.players[playerKey("HYD", first)]).toMatchObject({ wickets: 4, ballsBowled: 12, conceded: 23, bestW: 2, bestR: 9 });
    r = addInnings(r, "HYD", spell([legal(0, { wicket: true }), legal(2), legal(0), legal(0), legal(0), legal(0)]), "bowling");
    expect(r.players[playerKey("HYD", first)]).toMatchObject({ bestW: 2, bestR: 9 });
    // Appearances: every man of the eleven gets the match.
    r = addAppearance(r, "HYD", inns.batters);
    expect(Object.values(r.players).filter((p) => p.matches === 1)).toHaveLength(11);
  });

  it("keeps the last 30 matches, newest first, and survives a reload", () => {
    let r = emptyRecords();
    for (let i = 0; i < 35; i++) r = addMatch(r, { at: i, mode: "match", overs: 2, difficulty: "easy", team: "HYD", opponent: "DEL", result: i % 2 ? "won" : "lost", scores: [`HYD ${i}/1 (2)`] });
    expect(r.matches).toHaveLength(30);
    expect(r.matches[0]!.at).toBe(34);
    saveRecords(r);
    expect(loadRecords()).toEqual(r);
    localStorage.setItem("manowj.cricket.records.v1", "{broken");
    expect(loadRecords()).toEqual(emptyRecords());
    localStorage.setItem("manowj.cricket.records.v1", JSON.stringify({ v: 9, matches: [1] }));
    expect(loadRecords()).toEqual(emptyRecords());
  });

  it("achievements unlock once, with the day; only new ones are announced", () => {
    let { records, fresh } = unlock(emptyRecords(), ["first-win", "fifty", "first-win"], 1000);
    expect(fresh).toEqual(["first-win", "fifty"]);
    expect(records.achievements).toEqual({ "first-win": 1000, fifty: 1000 });
    ({ records, fresh } = unlock(records, ["fifty", "maiden"], 2000));
    expect(fresh).toEqual(["maiden"]);
    expect(records.achievements.fifty).toBe(1000);
    expect(ACHIEVEMENTS.map((a) => a.id)).toHaveLength(new Set(ACHIEVEMENTS.map((a) => a.id)).size);
  });

  it("a ball unlocks a fifty, ten sixes, a five-for and a maiden; the result unlocks the rest", () => {
    const tenSixes = play(card("HYD"), [legal(6), legal(6), legal(6), legal(6), legal(6), legal(1), legal(6), legal(6), legal(6), legal(6), legal(6)]);
    // 61 for the opener, with all ten sixes.
    expect(tenSixes.batters[0]).toMatchObject({ runs: 61, sixes: 10 });
    expect(ballAchievements({ userBats: true, state: STATE, card: tenSixes, overEnded: false })).toEqual(["fifty", "sixer-king"]);
    // Ten sixes shared between two batters still count; 36 and 24 is no fifty.
    const shared = play(card("HYD"), Array.from({ length: 10 }, () => legal(6)));
    expect(ballAchievements({ userBats: true, state: STATE, card: shared, overEnded: false })).toEqual(["sixer-king"]);
    // When you bowl, their batters' sixes unlock nothing of yours.
    expect(ballAchievements({ userBats: false, state: STATE, card: tenSixes, overEnded: false })).toEqual([]);
    // Bowling: a maiden is unlocked when the over ends without a run.
    const before = play(card("DEL"), [legal(0), legal(0), legal(0), legal(0), legal(0)]);
    const after = recordBall(before, legal(0), 6);
    expect(ballAchievements({ userBats: false, state: STATE, card: after, overEnded: true, bowlerBefore: before.bowlers[before.bowler], bowlerAfter: after.bowlers[before.bowler] })).toEqual(["maiden"]);
    expect(matchAchievements({ won: true, difficulty: "hard", overs: 20, superOver: false, chased: 154, defended: false, finished: true })).toEqual(["first-win", "beat-hard", "big-chase", "full-t20"]);
    expect(matchAchievements({ won: false, difficulty: "hard", overs: 20, superOver: false, defended: false, finished: true })).toEqual(["full-t20"]);
    expect(matchAchievements({ won: true, difficulty: "easy", overs: 2, superOver: true, defended: true, finished: true })).toEqual(["first-win", "super-over", "defend"]);
  });

  it("a hat-trick is one bowler's three wickets in a row, his next over too; a wide doesn't break it, a run-out or a dot does", () => {
    const hat = (balls: Array<Parameters<typeof recordBall>[1]>) => {
      const c = play(card("DEL"), balls);
      return ballAchievements({ userBats: false, state: STATE, card: c, overEnded: false, bowlerAfter: c.bowlers[c.bowler] }).includes("hat-trick");
    };
    const w = legal(0, { wicket: true });
    expect(hat([legal(1), w, w, w])).toBe(true);
    expect(hat([w, { kind: "wide", runs: 0, wicket: false }, w, w])).toBe(true);
    expect(hat([w, w, legal(0), w])).toBe(false);
    expect(hat([w, legal(1, { wicket: true, runOut: true }), w])).toBe(false);
    // Across his two overs: wickets with the last ball of one and the first two of his next.
    let c = play(card("DEL"), [legal(1), legal(1), legal(1), legal(1), legal(1), w]);
    const first = c.bowlers.findIndex((b) => b.balls === 6);
    expect(c.bowlers[first]!.streak).toBe(1);
    // Someone else bowls the next over (no wickets), then he comes back.
    c = { ...c, bowler: (first + 1) % c.bowlers.length };
    for (let i = 7; i <= 12; i++) c = recordBall(c, legal(1), i);
    c = { ...c, bowler: first };
    c = recordBall(c, w, 13);
    c = recordBall(c, w, 14);
    expect(c.bowlers[first]!.streak).toBe(3);
    expect(ballAchievements({ userBats: false, state: STATE, card: c, overEnded: false, bowlerAfter: c.bowlers[first] })).toContain("hat-trick");
  });

  it("the player of the match: the biggest contribution, with a nod to the winners", () => {
    const innings = (hyd: Scorecard, del: Scorecard) => [
      { card: hyd, batting: "HYD", bowling: "DEL" },
      { card: del, batting: "DEL", bowling: "HYD" },
    ];
    // A fifty with ten sixes beats a tidy 2/4 over.
    const big = play(card("HYD"), [legal(6), legal(6), legal(6), legal(6), legal(6), legal(1), legal(6), legal(6), legal(6), legal(6), legal(6)]);
    const tidy = play(card("DEL"), [legal(1), legal(0, { wicket: true }), legal(0), legal(1), legal(0, { wicket: true }), legal(2)]);
    expect(playerOfMatch(innings(big, tidy), "HYD")).toEqual({ name: "H1", team: "HYD", line: "61* (11)" });
    // Against modest batting, a three-wicket over wins it, and his line is his figures.
    const modest = play(card("HYD"), [legal(1), legal(1), legal(0), legal(1), legal(0), legal(1)]);
    const burst = play(card("DEL"), [legal(0, { wicket: true }), legal(0, { wicket: true }), legal(2), legal(0, { wicket: true }), legal(0), legal(0)]);
    expect(playerOfMatch(innings(modest, burst), "HYD")).toEqual({ name: "H11", team: "HYD", line: "3/2" });
    expect(playerOfMatch([{ card: undefined, batting: "HYD", bowling: "DEL" }], null)).toBeNull();
  });
});

describe("Cricket Arena setup pieces", () => {
  it("every side has its own crest in its colours, with unique ids even when drawn twice", () => {
    const hyd = teamByCode("HYD");
    const { container } = render(
      <div>
        <TeamCrest team={hyd} />
        <TeamCrest team={hyd} />
      </div>,
    );
    const ids = [...container.querySelectorAll("clipPath")].map((c) => c.id);
    expect(new Set(ids).size).toBe(2);
    expect(container.querySelector("svg > path")!.getAttribute("fill")).toBe(hyd.shirt);
  });

  it("the team picker: league sides and countries, the chosen one marked", () => {
    const onTeam = vi.fn();
    render(<TeamPicker team={teamByCode("HYD")} onTeam={onTeam} />);
    const group = screen.getByRole("group", { name: "Your team" });
    expect(group.querySelectorAll(".cp-team")).toHaveLength(LEAGUE_TEAMS.length);
    expect(screen.getByRole("button", { name: teamByCode("HYD").name }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("tab", { name: "Countries" }));
    expect(group.querySelectorAll(".cp-team")).toHaveLength(NATIONAL_TEAMS.length);
    fireEvent.click(screen.getByRole("button", { name: NATIONAL_TEAMS[0]!.name }));
    expect(onTeam).toHaveBeenCalledWith(NATIONAL_TEAMS[0]!.code);
  });

  it("the stadium loader shows the share loaded, or keeps moving while it can't tell", () => {
    const { rerender } = render(<StadiumLoader share={0.42} label="The players are walking out…" />);
    const bar = screen.getByRole("progressbar", { name: "The players are walking out…" });
    expect(bar.getAttribute("aria-valuenow")).toBe("42");
    expect(bar.textContent).toContain("42% · ");
    rerender(<StadiumLoader share={null} label="Getting the stadium ready…" />);
    expect(screen.getByRole("progressbar", { name: "Getting the stadium ready…" }).getAttribute("aria-valuenow")).toBeNull();
  });

  it("the records: matches, your players and the achievements", () => {
    let r = addMatch(emptyRecords(), { at: Date.UTC(2026, 11, 20), mode: "match", overs: 5, difficulty: "normal", team: "HYD", opponent: "DEL", result: "won", margin: "by 6 wickets", scores: ["DEL 41/5 (5)", "HYD 42/4 (4.3)"], mom: { name: "RAO", team: "HYD", line: "28* (14)" } });
    r = addInnings(r, "HYD", play(card("HYD"), [legal(4), legal(6), legal(1)]), "batting");
    r = unlock(r, ["first-win"], Date.UTC(2026, 11, 20)).records;
    render(<RecordsDialog records={r} teamCode="HYD" onClose={() => undefined} />);
    expect(screen.getByText(/1 match, 1 won · 1 of 12 achievements/)).toBeTruthy();
    expect(screen.getByText(/by 6 wickets/)).toBeTruthy();
    expect(screen.getByText(/RAO/)).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "HYD players" }));
    expect(screen.getAllByRole("table").length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("tab", { name: "Achievements" }));
    expect(screen.getAllByText("First win").length).toBeGreaterThan(0);
  });

  it("an achievement is announced in a toast", () => {
    render(<AchievementToast id="hat-trick" />);
    expect(screen.getByRole("status").textContent).toContain("Hat-trick");
  });
});
