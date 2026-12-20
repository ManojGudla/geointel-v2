import { BALLS_PER_OVER, type Difficulty, type MatchState } from "./timing";
import type { ArenaMode, BatterCard, BowlerCard, Scorecard } from "./arena";

/**
 * Cricket Arena's records, kept in this browser (20 December 2026: "player
 * performance statistics", "Man of the Match", "match history and saved
 * progress", "trophy and achievement system"). Nothing leaves the device.
 *
 * - The last 30 matches, with the scores, the result and the player of the
 *   match.
 * - Career figures for every player of the sides you have played as.
 * - Achievements, each unlocked once, with the day it happened.
 */

export interface MatchRecord {
  at: number;
  mode: ArenaMode;
  overs: number;
  difficulty: Difficulty;
  team: string;
  opponent: string;
  result: "won" | "lost" | "tied";
  /** "by 6 wickets", "by 23 runs". */
  margin?: string;
  /** "HYD 154/6 (20)", in the order they batted. */
  scores: string[];
  mom?: PlayerOfMatch;
}

export interface PlayerOfMatch {
  name: string;
  team: string;
  /** "64 (38) and 1/22". */
  line: string;
}

export interface CareerStats {
  name: string;
  number: number;
  team: string;
  matches: number;
  innings: number;
  notOuts: number;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  high: number;
  highNotOut: boolean;
  fifties: number;
  hundreds: number;
  wickets: number;
  ballsBowled: number;
  conceded: number;
  maidens: number;
  /** Best bowling in an innings: most wickets, then fewest runs. */
  bestW: number;
  bestR: number;
}

export interface Records {
  v: 1;
  matches: MatchRecord[];
  players: Record<string, CareerStats>;
  achievements: Partial<Record<AchievementId, number>>;
}

export type AchievementId =
  | "first-win"
  | "fifty"
  | "hundred"
  | "five-for"
  | "hat-trick"
  | "maiden"
  | "big-chase"
  | "sixer-king"
  | "beat-hard"
  | "super-over"
  | "full-t20"
  | "defend";

export const ACHIEVEMENTS: ReadonlyArray<{ id: AchievementId; title: string; how: string; icon: string }> = [
  { id: "first-win", title: "First win", how: "Win a match.", icon: "🏆" },
  { id: "fifty", title: "Fifty up", how: "One of your batters makes 50.", icon: "🏏" },
  { id: "hundred", title: "Centurion", how: "One of your batters makes 100.", icon: "💯" },
  { id: "five-for", title: "Five-for", how: "One of your bowlers takes five wickets in an innings.", icon: "🎯" },
  { id: "hat-trick", title: "Hat-trick", how: "Three wickets in three balls when you bowl.", icon: "🎩" },
  { id: "maiden", title: "Maiden over", how: "Bowl an over without a run off it.", icon: "🧱" },
  { id: "big-chase", title: "Big chase", how: "Chase down a target of 100 or more.", icon: "🚀" },
  { id: "sixer-king", title: "Sixer king", how: "Hit ten sixes in an innings.", icon: "💥" },
  { id: "beat-hard", title: "Hard as nails", how: "Win a match on Hard.", icon: "🔥" },
  { id: "super-over", title: "Super Over hero", how: "Win a Super Over.", icon: "⚡" },
  { id: "full-t20", title: "Full T20", how: "Finish a 20-over match.", icon: "⏱️" },
  { id: "defend", title: "Defended it", how: "Win a match by bowling the other side out or keeping them short.", icon: "🛡️" },
];

const KEY = "manowj.cricket.records.v1";
const MAX_MATCHES = 30;

export function emptyRecords(): Records {
  return { v: 1, matches: [], players: {}, achievements: {} };
}

export function loadRecords(): Records {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return emptyRecords();
    const r = JSON.parse(raw) as Partial<Records>;
    if (r.v !== 1) return emptyRecords();
    return { v: 1, matches: Array.isArray(r.matches) ? r.matches.slice(0, MAX_MATCHES) : [], players: r.players && typeof r.players === "object" ? r.players : {}, achievements: r.achievements && typeof r.achievements === "object" ? r.achievements : {} };
  } catch {
    return emptyRecords();
  }
}

export function saveRecords(r: Records): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(r));
  } catch {
    /* kept for this visit only */
  }
}

/** The key a player's career is kept under: his side, his name and his shirt number. */
export function playerKey(team: string, p: { name: string; number: number }): string {
  return `${team}:${p.name}:${p.number}`;
}

/** "2/18" from a bowler's card. */
function bowlingLine(b: BowlerCard): string {
  return `${b.wickets}/${b.runs}`;
}

/**
 * The player of the match: runs (and a little extra for boundaries), wickets
 * (worth a good innings each), maidens, an economical spell, and a nod to the
 * winning side, as the match referee would weigh it.
 */
export function playerOfMatch(innings: ReadonlyArray<{ card: Scorecard | undefined; batting: string; bowling: string }>, winner: string | null): PlayerOfMatch | null {
  const pts = new Map<string, { name: string; team: string; points: number; bat?: BatterCard; bowl?: BowlerCard }>();
  const at = (team: string, name: string) => {
    const k = `${team}:${name}`;
    let v = pts.get(k);
    if (!v) {
      v = { name, team, points: 0 };
      pts.set(k, v);
    }
    return v;
  };
  for (const inn of innings) {
    if (!inn.card) continue;
    for (const b of inn.card.batters) {
      if (b.balls === 0 && !b.out) continue;
      const v = at(inn.batting, b.name);
      v.bat = b;
      v.points += b.runs + b.fours + b.sixes * 2 + (b.runs >= 50 ? 10 : 0) + (b.runs >= 100 ? 20 : 0);
    }
    for (const b of inn.card.bowlers) {
      if (b.balls === 0) continue;
      const v = at(inn.bowling, b.name);
      v.bowl = b;
      const overs = b.balls / BALLS_PER_OVER;
      v.points += b.wickets * 22 + b.maidens * 8 + (b.wickets >= 3 ? 10 : 0) - Math.max(-12, Math.min(20, (b.runs / Math.max(overs, 0.5) - 7.5) * overs * 2));
    }
  }
  let best: { name: string; team: string; points: number; bat?: BatterCard; bowl?: BowlerCard } | null = null;
  for (const v of pts.values()) {
    const score = v.points + (winner && v.team === winner ? 12 : 0);
    if (!best || score > best.points + (winner && best.team === winner ? 12 : 0)) best = v;
  }
  if (!best || best.points <= 0) return null;
  const parts: string[] = [];
  if (best.bat) parts.push(`${best.bat.runs}${best.bat.out ? "" : "*"} (${best.bat.balls})`);
  if (best.bowl) parts.push(bowlingLine(best.bowl));
  return { name: best.name, team: best.team, line: parts.join(" and ") };
}

/** Adds one innings of your side's batting, or bowling, to the careers. */
function blankStats(team: string, p: { name: string; number: number }): CareerStats {
  return { name: p.name, number: p.number, team, matches: 0, innings: 0, notOuts: 0, runs: 0, balls: 0, fours: 0, sixes: 0, high: 0, highNotOut: false, fifties: 0, hundreds: 0, wickets: 0, ballsBowled: 0, conceded: 0, maidens: 0, bestW: 0, bestR: -1 };
}

/** Adds one innings of your side's batting, or bowling, to the careers. */
export function addInnings(r: Records, team: string, card: Scorecard, as: "batting" | "bowling"): Records {
  const players = { ...r.players };
  if (as === "batting") {
    for (const b of card.batters) {
      if (b.balls === 0 && !b.out) continue;
      const k = playerKey(team, b);
      const c = { ...(players[k] ?? blankStats(team, b)) };
      c.innings++;
      if (!b.out) c.notOuts++;
      c.runs += b.runs;
      c.balls += b.balls;
      c.fours += b.fours;
      c.sixes += b.sixes;
      if (b.runs > c.high || (b.runs === c.high && !b.out)) {
        c.high = b.runs;
        c.highNotOut = !b.out;
      }
      if (b.runs >= 100) c.hundreds++;
      else if (b.runs >= 50) c.fifties++;
      players[k] = c;
    }
  } else {
    for (const b of card.bowlers) {
      if (b.balls === 0) continue;
      const k = playerKey(team, b);
      const c = { ...(players[k] ?? blankStats(team, b)) };
      c.wickets += b.wickets;
      c.ballsBowled += b.balls;
      c.conceded += b.runs;
      c.maidens += b.maidens;
      if (c.bestR < 0 || b.wickets > c.bestW || (b.wickets === c.bestW && b.runs < c.bestR)) {
        c.bestW = b.wickets;
        c.bestR = b.runs;
      }
      players[k] = c;
    }
  }
  return { ...r, players };
}

/** A match played for every man of your eleven. */
export function addAppearance(r: Records, team: string, xi: ReadonlyArray<{ name: string; number: number }>): Records {
  const players = { ...r.players };
  for (const p of xi) {
    const k = playerKey(team, p);
    const c = players[k];
    players[k] = c ? { ...c, matches: c.matches + 1 } : { ...blankStats(team, p), matches: 1 };
  }
  return { ...r, players };
}

export function addMatch(r: Records, m: MatchRecord): Records {
  return { ...r, matches: [m, ...r.matches].slice(0, MAX_MATCHES) };
}

/** Unlocks these achievements (the ones not already unlocked) and says which are new. */
export function unlock(r: Records, ids: readonly AchievementId[], at = Date.now()): { records: Records; fresh: AchievementId[] } {
  const fresh = [...new Set(ids)].filter((id) => !r.achievements[id]);
  if (fresh.length === 0) return { records: r, fresh };
  const achievements = { ...r.achievements };
  for (const id of fresh) achievements[id] = at;
  return { records: { ...r, achievements }, fresh };
}

/** Achievements one ball can unlock: a fifty or hundred, a five-for, a hat-trick, a maiden, ten sixes. */
export function ballAchievements(s: { userBats: boolean; state: MatchState; card: Scorecard; overEnded: boolean; bowlerBefore?: BowlerCard; bowlerAfter?: BowlerCard }): AchievementId[] {
  const out: AchievementId[] = [];
  if (s.userBats) {
    if (s.card.batters.some((b) => b.runs >= 100)) out.push("hundred");
    if (s.card.batters.some((b) => b.runs >= 50)) out.push("fifty");
    if (s.card.batters.reduce((n, b) => n + b.sixes, 0) >= 10) out.push("sixer-king");
  } else {
    if (s.card.bowlers.some((b) => b.wickets >= 5)) out.push("five-for");
    // The same bowler's three in a row (his wickets only: a run-out doesn't count).
    if ((s.bowlerAfter?.streak ?? 0) >= 3) out.push("hat-trick");
    if (s.overEnded && s.bowlerBefore && s.bowlerAfter && s.bowlerAfter.maidens > s.bowlerBefore.maidens) out.push("maiden");
  }
  return out;
}

/** Achievements the result can unlock. */
export function matchAchievements(s: { won: boolean; difficulty: Difficulty; overs: number; superOver: boolean; chased?: number; defended: boolean; finished: boolean }): AchievementId[] {
  const out: AchievementId[] = [];
  if (s.won) out.push("first-win");
  if (s.won && s.difficulty === "hard") out.push("beat-hard");
  if (s.won && s.superOver) out.push("super-over");
  if (s.won && s.chased !== undefined && s.chased >= 100) out.push("big-chase");
  if (s.won && s.defended) out.push("defend");
  if (s.finished && s.overs >= 20) out.push("full-t20");
  return out;
}

/** "34.50", "–" before a dismissal. */
export function average(c: CareerStats): string {
  const outs = c.innings - c.notOuts;
  return outs > 0 ? (c.runs / outs).toFixed(2) : c.innings > 0 ? "–" : "";
}
