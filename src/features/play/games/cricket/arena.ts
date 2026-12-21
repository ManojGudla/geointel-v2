import type { Rng } from "../../lib/random";
import { aimForShot, suitedDirections, type Shot, type ShotKind } from "./shots";
import { BALLS_PER_OVER, LENGTHS, type Aim, type BowlerType, type Delivery, type Difficulty, type Length, type MatchState } from "./timing";

/**
 * Cricket Arena's whole match (19 December 2026: "play realistic cricket
 * against AI opponents ... both batting and bowling roles ... toss ... first
 * innings, second innings, target, match result").
 *
 * The ball-by-ball game (timing.ts, shots.ts) plays one innings at a time;
 * this is everything around it: the format, the toss, who bats first, each
 * side's batters and bowlers and their figures, the computer's batting when
 * you bowl, and the result. Pure, so every rule is tested without a screen.
 */

/**
 * Overs a side, 2 to 20 (asked 19 December 2026: "for 2 - 20 overs"). Any
 * number in between: the menu steps through them, with quick picks for the
 * usual ones.
 */
export type Format = number;
export const MIN_OVERS = 2;
export const MAX_OVERS = 20;
/** The quick picks beside the stepper. */
export const FORMATS: readonly Format[] = [2, 5, 10, 20];
export const DEFAULT_FORMAT: Format = 2;

/** Whole overs from 2 to 20: anything else (an old saved "1", a typo) comes back inside. */
export function clampOvers(overs: number): Format {
  return Number.isFinite(overs) ? Math.min(MAX_OVERS, Math.max(MIN_OVERS, Math.round(overs))) : DEFAULT_FORMAT;
}

/** Wickets an innings has: one per over up to ten, and at least three, so a short game's side can be bowled out. */
export function wicketsFor(format: Format): number {
  return Math.min(10, Math.max(3, Math.round(format)));
}

/**
 * The three ways to play (asked 19 December 2026: "three options only:
 * batting (with target and without target) ... and bowling or both as per
 * the toss").
 * - bat: you bat one innings, either setting a score (no target) or chasing
 *   one the computer made.
 * - bowl: you bowl one innings, defending a total your side made.
 * - match: the toss decides who bats first; you bat one innings and bowl
 *   the other.
 */
export type ArenaMode = "bat" | "bowl" | "match";
export const ARENA_MODES: readonly ArenaMode[] = ["bat", "bowl", "match"];

/** The most overs one bowler may bowl: a fifth of the innings, at least one. */
export function maxOversPerBowler(format: Format): number {
  return Math.max(1, Math.ceil(format / 5));
}

export type Side = "user" | "ai";
export type Coin = "heads" | "tails";
export type TossChoice = "bat" | "bowl";

export interface Toss {
  call: Coin;
  landed: Coin;
  winner: Side;
  choice: TossChoice;
}

/**
 * The toss: the user calls, the coin lands, the winner chooses. The computer,
 * when it wins, mostly bowls first in short games (a chase knows its target)
 * and bats first a little more often in longer ones.
 */
export function tossFor(call: Coin, rng: Rng, format: Format, userChoice?: TossChoice): Toss {
  const landed: Coin = rng.next() < 0.5 ? "heads" : "tails";
  const winner: Side = landed === call ? "user" : "ai";
  const aiBowlChance = format <= 5 ? 0.7 : 0.55;
  const choice: TossChoice = winner === "user" ? (userChoice ?? "bat") : rng.next() < aiBowlChance ? "bowl" : "bat";
  return { call, landed, winner, choice };
}

export function battingFirst(toss: Toss): Side {
  const winnerBats = toss.choice === "bat";
  return winnerBats ? toss.winner : toss.winner === "user" ? "ai" : "user";
}

// ── Scorecards ────────────────────────────────────────────────────────────

/**
 * What a player is in his side (20 December 2026: "check the score card and
 * next batsman or bowler or allrounder"). Every eleven is built the same way,
 * as a T20 side is: five batters and the keeper, who opens and keeps wicket
 * in the 3D field (the second man), then two all-rounders and three bowlers.
 */
export type Role = "bat" | "wk" | "ar" | "bowl";
export const ROLE_LABEL: Record<Role, string> = { bat: "Batter", wk: "Wicket-keeper", ar: "All-rounder", bowl: "Bowler" };
export const ROLE_SHORT: Record<Role, string> = { bat: "BAT", wk: "WK", ar: "AR", bowl: "BOWL" };
const ROLE_BY_PLACE: readonly Role[] = ["bat", "wk", "bat", "bat", "bat", "bat", "ar", "ar", "bowl", "bowl", "bowl"];
/** The role of the man at this place in the order (0 = the first opener). */
export function roleAt(place: number): Role {
  return ROLE_BY_PLACE[place] ?? "bowl";
}
/**
 * How each of the five who bowl bowls, by his place: the last two are the
 * quicks who open the bowling, the ninth a leg-spinner, the eighth a
 * medium-pacer and the seventh an off-spinning all-rounder.
 */
const STYLE_BY_PLACE: Partial<Record<number, BowlerType>> = { 10: "pace", 9: "pace", 8: "spin", 7: "medium", 6: "spin" };
export function styleAt(place: number): BowlerType {
  return STYLE_BY_PLACE[place] ?? "medium";
}

export interface Player {
  name: string;
  number: number;
  /** Absent on scorecards saved before 20 December 2026. */
  role?: Role;
}

export interface BatterCard extends Player {
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  /** How he was out, or undefined while not out. */
  out?: string;
}

export interface BowlerCard extends Player {
  /** Legal balls bowled. */
  balls: number;
  runs: number;
  wickets: number;
  maidens: number;
  /** Fast, medium or spin: what every ball of his overs is. Absent on older saved scorecards. */
  style?: BowlerType;
  /**
   * His wickets in a row, counted over his own deliveries (his next over too):
   * three is a hat-trick. A run-out, or any legal ball without a wicket of his,
   * starts it again; a wide or no-ball in between does not.
   */
  streak?: number;
}

/** A wicket as it fell: "1-23 (Rao, 3.2 ov)". */
export interface FallOfWicket {
  wicket: number;
  /** The side's score when it fell. */
  runs: number;
  /** Legal balls bowled when it fell. */
  balls: number;
  batter: string;
}

/** The innings' extras by kind. */
export interface ExtrasBy {
  wides: number;
  noBalls: number;
  byes: number;
  legByes: number;
}

export interface Scorecard {
  batters: BatterCard[];
  /** Indexes into batters. */
  striker: number;
  nonStriker: number;
  /** The next to come in, an index into batters (batters.length when all out). */
  nextIn: number;
  bowlers: BowlerCard[];
  /** Index into bowlers of whoever is bowling the current over. */
  bowler: number;
  /** The bowler of the over before, who can't bowl the next one. */
  lastOverBowler: number;
  /** Runs conceded in the current over so far, for maidens. */
  overRuns: number;
  /** The wickets in the order they fell (absent on older saved scorecards). */
  fow?: FallOfWicket[];
  /** The stand between the two batters in now: runs, and balls faced since the last wicket. */
  partnership?: { runs: number; balls: number };
  extrasBy?: ExtrasBy;
}

/**
 * A side's batting order and the other side's five bowlers: the fielding
 * eleven's first, third, fourth, fifth and sixth (their second keeps wicket),
 * the same men the 3D field puts in those places.
 */
export function newScorecard(battingXI: readonly Player[], bowlingXI: readonly Player[]): Scorecard {
  // The bowlers are the tail, as in a real side: numbers 11, 10, 9, 8 and 7 in the order. (The
  // second player keeps wicket in the 3D field, and the top order are batters who seldom bowl.)
  const places = [10, 9, 8, 7, 6].filter((i) => !!bowlingXI[i]);
  return {
    batters: battingXI.map((p, i) => ({ ...p, role: roleAt(i), runs: 0, balls: 0, fours: 0, sixes: 0 })),
    striker: 0,
    nonStriker: 1,
    nextIn: 2,
    bowlers: places.map((i) => ({ ...bowlingXI[i]!, role: roleAt(i), style: styleAt(i), balls: 0, runs: 0, wickets: 0, maidens: 0 })),
    bowler: 0,
    lastOverBowler: -1,
    overRuns: 0,
    fow: [],
    partnership: { runs: 0, balls: 0 },
    extrasBy: { wides: 0, noBalls: 0, byes: 0, legByes: 0 },
  };
}

/** The innings total the card adds up to: the batters' runs and the extras. Older saved cards have no extras by kind. */
export function cardTotal(card: Scorecard): number {
  const x = card.extrasBy;
  return card.batters.reduce((n, b) => n + b.runs, 0) + (x ? x.wides + x.noBalls + x.byes + x.legByes : 0);
}

/** The man in next, or null when nobody is left. */
export function nextBatter(card: Scorecard): BatterCard | null {
  return card.batters[card.nextIn] ?? null;
}

/** Everyone still to bat, in order. */
export function yetToBat(card: Scorecard): BatterCard[] {
  return card.batters.slice(card.nextIn).filter((b, k) => {
    const i = card.nextIn + k;
    return i !== card.striker && i !== card.nonStriker && !b.out && b.balls === 0;
  });
}

/**
 * Who the captain would give the next over to, as things stand: never the man
 * bowling this one. The figures can still change before the over ends, so the
 * screen says "likely".
 */
export function nextOverBowler(card: Scorecard, format: Format): BowlerCard | null {
  if (card.bowlers.length < 2) return null;
  const i = chooseBowler({ ...card, lastOverBowler: card.bowler }, format);
  return i === card.bowler ? null : (card.bowlers[i] ?? null);
}

export interface BallEvent {
  /** Runs off the bat (or run between the wickets) this ball. */
  runs: number;
  /** A legal ball, a wide (not faced, not part of the over) or a no-ball (faced, not part of the over). */
  kind: "legal" | "wide" | "no-ball";
  wicket: boolean;
  /** "b Desai", "c Rao b Desai", "lbw b Desai". */
  howOut?: string;
  /** The runs are byes or leg-byes: the side's, not the batter's, and not charged to the bowler. */
  extra?: "bye" | "leg-bye";
  /** A run-out: the bowler doesn't get the wicket. `runs` are the runs completed before it. */
  runOut?: boolean;
  /** A run-out at the other end: the non-striker is out. */
  nonStrikerOut?: boolean;
}

/** The scorecard after one ball: the batter's and bowler's figures, the strike, the next man in, and the end of an over. */
export function recordBall(card: Scorecard, e: BallEvent, ballsBowledAfter: number): Scorecard {
  const batters = card.batters.map((b) => ({ ...b }));
  const bowlers = card.bowlers.map((b) => ({ ...b }));
  const s = batters[card.striker];
  const bw = bowlers[card.bowler]!;
  const legal = e.kind === "legal";
  const extras = legal ? 0 : 1;
  let { striker, nonStriker, nextIn } = card;
  // Byes and leg-byes are nobody's: not the batter's runs, and not the bowler's (nor do they spoil a maiden).
  const batRuns = e.extra ? 0 : e.runs;
  let overRuns = card.overRuns + batRuns + extras;
  if (s) {
    s.runs += batRuns;
    if (e.kind !== "wide") s.balls++;
    if (batRuns === 4) s.fours++;
    if (batRuns === 6) s.sixes++;
  }
  // Wides and no-balls are charged to the bowler, with everything scored off them.
  bw.runs += batRuns + extras;
  if (legal) bw.balls++;
  if (e.wicket && !e.runOut) bw.streak = (bw.streak ?? 0) + 1;
  else if (legal) bw.streak = 0;
  if (e.wicket) {
    if (!e.runOut) bw.wickets++;
    // A run-out: the runs completed first change who is where.
    if (e.runOut && e.runs % 2 === 1) [striker, nonStriker] = [nonStriker, striker];
    const outAt = e.nonStrikerOut ? nonStriker : striker;
    const out = batters[outAt];
    if (out) out.out = e.howOut ?? `b ${bw.name}`;
    const next = nextIn < batters.length ? nextIn : -1;
    if (e.nonStrikerOut) nonStriker = next;
    else striker = next;
    nextIn = Math.min(batters.length, nextIn + 1);
  } else if (e.runs % 2 === 1) {
    [striker, nonStriker] = [nonStriker, striker];
  }
  const bowler = card.bowler;
  let lastOverBowler = card.lastOverBowler;
  const overEnded = legal && ballsBowledAfter > 0 && ballsBowledAfter % BALLS_PER_OVER === 0;
  if (overEnded) {
    if (overRuns === 0) bw.maidens++;
    overRuns = 0;
    // The batters change ends.
    if (striker >= 0) [striker, nonStriker] = [nonStriker, striker];
    lastOverBowler = card.bowler;
  }
  // Extras by kind, the stand, and the fall of wickets (an older saved card starts them here).
  const x = { ...(card.extrasBy ?? { wides: 0, noBalls: 0, byes: 0, legByes: 0 }) };
  if (e.kind === "wide") x.wides++;
  if (e.kind === "no-ball") x.noBalls++;
  if (e.extra === "bye") x.byes += e.runs;
  if (e.extra === "leg-bye") x.legByes += e.runs;
  const p0 = card.partnership ?? { runs: 0, balls: 0 };
  let partnership = { runs: p0.runs + batRuns + extras + (e.extra ? e.runs : 0), balls: p0.balls + (e.kind === "wide" ? 0 : 1) };
  let fow = card.fow ?? [];
  const next: Scorecard = { batters, striker, nonStriker, nextIn, bowlers, bowler, lastOverBowler, overRuns, extrasBy: x, partnership, fow };
  if (e.wicket) {
    // Whoever was given out on this ball (after a run-out the batters may have crossed).
    const fell = batters.find((b, i) => b.out && !card.batters[i]?.out);
    fow = [...fow, { wicket: fow.length + 1, runs: cardTotal(next), balls: ballsBowledAfter, batter: fell?.name ?? "" }];
    partnership = { runs: 0, balls: 0 };
    return { ...next, fow, partnership };
  }
  return next;
}

/**
 * Who bowls the next over: never the bowler who just bowled one, never more
 * than his share of the innings, and the ones taking wickets cheaply first.
 */
export function chooseBowler(card: Scorecard, format: Format): number {
  const cap = maxOversPerBowler(format) * BALLS_PER_OVER;
  // Overs left in the innings, this one included, and each bowler's overs left.
  const bowledOvers = Math.floor(card.bowlers.reduce((n, b) => n + b.balls, 0) / BALLS_PER_OVER);
  const left = Math.max(1, Math.round(format) - bowledOvers);
  const quota = card.bowlers.map((b) => Math.max(0, Math.floor((cap - b.balls) / BALLS_PER_OVER)));
  /*
    A captain plans ahead: whoever bowls this over, the overs after it must
    still be bowlable with nobody bowling two in a row and nobody past his
    share (a 20-over innings has exactly five bowlers' worth). Checked for
    each candidate: after he bowls this one, could the rest be shared out?
  */
  const canFinish = (j: number) => {
    const rest = left - 1;
    if (rest <= 0) return true;
    let room = 0;
    quota.forEach((q, k) => {
      const mine = k === j ? q - 1 : q;
      // Nobody can bowl more than every other over of what's left; the one bowling now, one fewer.
      const most = k === j ? Math.floor(rest / 2) : Math.ceil(rest / 2);
      room += Math.max(0, Math.min(mine, most));
    });
    return room >= rest;
  };
  let best = -1;
  let bestScore = -Infinity;
  card.bowlers.forEach((b, i) => {
    if (i === card.lastOverBowler && card.bowlers.length > 1) return;
    if (b.balls >= cap || !canFinish(i)) return;
    const overs = b.balls / BALLS_PER_OVER;
    const economy = overs > 0 ? b.runs / overs : 7;
    // Fresh bowlers and wicket-takers first; an expensive one waits. A small lean to the order so it is steady.
    const score = b.wickets * 3 - economy * 0.4 - overs * 0.6 - i * 0.05;
    if (score > bestScore) {
      bestScore = score;
      best = i;
    }
  });
  if (best >= 0) return best;
  // No plan works (it can't, from the start of an innings): whoever has the most overs left and didn't bowl the last.
  let most = -1;
  quota.forEach((q, i) => {
    if (i !== card.lastOverBowler && (most < 0 || q > quota[most]!)) most = i;
  });
  return most >= 0 ? most : 0;
}

/** "2-0-14-1": overs, maidens, runs, wickets. */
export function figures(b: BowlerCard): string {
  const overs = `${Math.floor(b.balls / BALLS_PER_OVER)}${b.balls % BALLS_PER_OVER ? `.${b.balls % BALLS_PER_OVER}` : ""}`;
  return `${overs}-${b.maidens}-${b.runs}-${b.wickets}`;
}

/** Runs per over so far. */
export function runRate(runs: number, balls: number): number {
  return balls > 0 ? (runs / balls) * BALLS_PER_OVER : 0;
}

// ── The result ────────────────────────────────────────────────────────────

export interface InningsSummary {
  batting: Side;
  runs: number;
  wickets: number;
  balls: number;
}

export interface MatchResult {
  winner: Side | "tie";
  /** "by 4 wickets (3 balls left)", "by 12 runs", "Match tied". */
  margin: string;
}

/** Who won, and by how much, from the two innings. */
export function arenaResult(first: InningsSummary, second: InningsSummary, maxWickets: number, totalBalls: number): MatchResult {
  const target = first.runs + 1;
  if (second.runs >= target) {
    const wicketsLeft = maxWickets - second.wickets;
    const ballsLeft = totalBalls - second.balls;
    return {
      winner: second.batting,
      margin: `by ${wicketsLeft} wicket${wicketsLeft === 1 ? "" : "s"}${ballsLeft > 0 ? ` (${ballsLeft} ball${ballsLeft === 1 ? "" : "s"} left)` : ""}`,
    };
  }
  if (second.runs === first.runs) return { winner: "tie", margin: "Match tied" };
  const by = first.runs - second.runs;
  return { winner: first.batting, margin: `by ${by} run${by === 1 ? "" : "s"}` };
}

// ── The computer's batting, when you bowl ─────────────────────────────────

export interface UserDelivery {
  bowler: BowlerType;
  length: Length;
  aim: Aim;
  /** How well it was bowled, 0 to 1, from the accuracy meter. */
  accuracy: number;
}

/** What a bowled ball actually is: a less accurate ball drifts a length and a line, and may be a wide or a no-ball. */
export function bowledBall(plan: UserDelivery, rng: Rng): { length: Length; aim: Aim; wide: boolean; noBall: boolean } {
  const miss = 1 - Math.max(0, Math.min(1, plan.accuracy));
  let length = plan.length;
  if (rng.next() < miss * 0.8) {
    const i = LENGTHS.indexOf(plan.length);
    const step = rng.next() < 0.5 ? -1 : 1;
    length = LENGTHS[Math.max(0, Math.min(LENGTHS.length - 1, i + step))]!;
  }
  let aim = plan.aim;
  const AIMS_ORDER: Aim[] = ["leg", "straight", "off"];
  if (rng.next() < miss * 0.6) {
    const i = AIMS_ORDER.indexOf(plan.aim);
    aim = AIMS_ORDER[Math.max(0, Math.min(2, i + (rng.next() < 0.5 ? -1 : 1)))]!;
  }
  const wide = rng.next() < 0.015 + miss * 0.12 && aim !== "straight";
  const noBall = !wide && rng.next() < 0.008 + miss * 0.05;
  return { length, aim, wide, noBall };
}

/** How good the computer's batters are: their timing spread, in milliseconds, by difficulty. */
export const AI_TIMING_SPREAD_MS: Record<Difficulty, number> = { easy: 125, normal: 82, hard: 52 };

export interface BattingSituation {
  /** null in the first innings. */
  runsNeeded: number | null;
  ballsLeft: number;
  wicketsLeft: number;
}

/**
 * How hard the computer's batter goes after this ball, 0 (survive) to 1 (all
 * out attack): the required rate in a chase, wickets in hand, the last overs.
 */
export function aggression(s: BattingSituation): number {
  let a = 0.5;
  if (s.runsNeeded !== null && s.ballsLeft > 0) {
    const perBall = s.runsNeeded / s.ballsLeft;
    a = 0.25 + Math.min(0.7, perBall * 0.35);
    if (s.runsNeeded <= 0) a = 0.2;
  } else if (s.ballsLeft <= BALLS_PER_OVER * 2) {
    a = 0.65;
  }
  // Few wickets left: more careful, unless the chase leaves no choice.
  if (s.wicketsLeft <= 1 && (s.runsNeeded === null || s.runsNeeded / Math.max(1, s.ballsLeft) < 1.6)) a -= 0.2;
  return Math.max(0.05, Math.min(0.98, a));
}

/** A normal-ish random number (mean 0, spread 1), from the game's own random numbers. */
function gauss(rng: Rng): number {
  return (rng.next() + rng.next() + rng.next() + rng.next() - 2) * 1.7;
}

/**
 * The computer batter's answer to a ball: the shot he plays (or none, a
 * leave) and how early or late he times it. A good ball is harder to time;
 * a bad one gets put away. Never the same thing ball after ball: the shot
 * follows the ball and the match.
 */
export function aiShot(delivery: Delivery, lineX: number, situation: BattingSituation, difficulty: Difficulty, accuracy: number, rng: Rng): { shot: Shot | null; offsetMs: number } {
  const attack = aggression(situation);
  const goodBall = delivery.length === "yorker" || delivery.length === "good";
  // Leave a ball well outside off when there's no hurry.
  if (lineX > 0.42 && attack < 0.6 && rng.next() < 0.7) return { shot: null, offsetMs: 0 };
  const dirs = suitedDirections(delivery.length, lineX);
  const skill = difficulty === "hard" ? 0.85 : difficulty === "normal" ? 0.7 : 0.5;
  const dir = rng.next() < skill ? dirs[0]! : rng.pick(["off", "straight", "leg"] as const);
  let kind: ShotKind;
  const r = rng.next();
  const loftChance = attack * (delivery.length === "short" || delivery.length === "full" ? 0.7 : 0.45);
  const defendChance = (1 - attack) * (goodBall ? 0.55 : 0.25);
  if (r < defendChance) kind = "defend";
  else if (r < defendChance + loftChance) kind = "loft";
  else kind = "ground";
  // Timing: the better the ball and the bowling, the harder it is to middle.
  const spread = AI_TIMING_SPREAD_MS[difficulty] * (1 + 0.55 * accuracy * (goodBall ? 1.2 : 0.8)) * (kind === "loft" ? 1.15 : 1);
  const offsetMs = gauss(rng) * spread * 0.5;
  return { shot: { dir, kind }, offsetMs };
}

/** How the user's aim is shown for a planned ball. */
export function aimLabel(aim: Aim): string {
  return aim === "leg" ? "Leg stump" : aim === "off" ? "Off stump" : "Middle";
}

export { aimForShot };

/** What a first innings looks like in numbers, for the second's target. */
export function inningsSummary(batting: Side, state: MatchState): InningsSummary {
  return { batting, runs: state.runs, wickets: state.wickets, balls: state.ballsBowled };
}

/* ------------------------------------------------------------------ *
 * An innings played out without the pictures: the computer's first
 * innings when you chase, or your side's when you defend a total.
 * ------------------------------------------------------------------ */

/** Runs an over that the level expects of a side, before the late-overs push. */
const PAR_RATE: Record<Difficulty, number> = { easy: 6.2, normal: 7.6, hard: 9.0 };

/** What a side "should" make in so many overs at a level: the target you're told to beat when you set a score. */
export function parScore(format: Format, difficulty: Difficulty): number {
  const overs = clampOvers(format);
  return Math.round(PAR_RATE[difficulty] * overs * (1 + Math.min(0.12, overs * 0.006)));
}

/** One ball of a simulated innings: what the batter got, by the level's mix. */
function simulatedBall(rng: Rng, difficulty: Difficulty, push: number): { runs: number; kind: BallEvent["kind"]; wicket: boolean; how: "b" | "c" | "lbw" | "run out" | "c†" } {
  const extra = rng.next();
  if (extra < 0.022) return { runs: 0, kind: "wide", wicket: false, how: "b" };
  if (extra < 0.032) return { runs: rng.next() < 0.3 ? 1 : 0, kind: "no-ball", wicket: false, how: "b" };
  // The harder the level, the better the batting: more boundaries, fewer wickets.
  const skill = difficulty === "easy" ? -0.04 : difficulty === "hard" ? 0.05 : 0;
  const wicketChance = 0.055 - skill * 0.3 + push * 0.03;
  const r = rng.next();
  if (r < wicketChance) {
    const h = rng.next();
    return { runs: 0, kind: "legal", wicket: true, how: h < 0.32 ? "b" : h < 0.68 ? "c" : h < 0.8 ? "lbw" : h < 0.9 ? "c†" : "run out" };
  }
  const x = rng.next();
  const six = 0.04 + skill * 0.3 + push * 0.06;
  const four = 0.11 + skill * 0.4 + push * 0.05;
  if (x < six) return { runs: 6, kind: "legal", wicket: false, how: "b" };
  if (x < six + four) return { runs: 4, kind: "legal", wicket: false, how: "b" };
  if (x < six + four + 0.03) return { runs: 3, kind: "legal", wicket: false, how: "b" };
  if (x < six + four + 0.14) return { runs: 2, kind: "legal", wicket: false, how: "b" };
  if (x < six + four + 0.48) return { runs: 1, kind: "legal", wicket: false, how: "b" };
  return { runs: 0, kind: "legal", wicket: false, how: "b" };
}

/**
 * A whole innings ball by ball, with the same scorecard rules as a played
 * one (strike, overs, bowler changes, extras): so the side you chase has
 * real figures, and the result lists real top scorers.
 */
export function simulateInnings(
  format: Format,
  difficulty: Difficulty,
  battingXI: readonly Player[],
  bowlingXI: readonly Player[],
  rng: Rng,
  batting: Side
): { summary: InningsSummary; card: Scorecard } {
  const overs = clampOvers(format);
  const totalBalls = overs * 6;
  const maxWickets = wicketsFor(overs);
  let card = newScorecard(battingXI, bowlingXI);
  let runs = 0;
  let wickets = 0;
  let balls = 0;
  let guard = 0;
  while (balls < totalBalls && wickets < maxWickets && guard++ < totalBalls * 3) {
    // The last fifth of the innings: going harder, more boundaries and more wickets.
    const push = balls >= totalBalls * 0.8 ? 1 : 0;
    const b = simulatedBall(rng, difficulty, push);
    const bowlerName = card.bowlers[card.bowler]?.name ?? "the bowler";
    const fielders = bowlingXI.filter((p, i) => i !== 1 && p.name !== bowlerName);
    const fielder = fielders[Math.floor(rng.next() * Math.max(1, fielders.length))]?.name ?? "a fielder";
    const keeper = bowlingXI[1]?.name ?? "the keeper";
    const howOut = b.how === "c" ? `c ${fielder} b ${bowlerName}` : b.how === "c†" ? `c †${keeper} b ${bowlerName}` : b.how === "lbw" ? `lbw b ${bowlerName}` : b.how === "run out" ? `run out (${fielder})` : `b ${bowlerName}`;
    if (b.kind === "legal") balls++;
    runs += b.runs + (b.kind === "legal" ? 0 : 1);
    if (b.wicket) wickets++;
    card = recordBall(card, { runs: b.runs, kind: b.kind, wicket: b.wicket, howOut: b.wicket ? howOut : undefined, runOut: b.how === "run out" && b.wicket }, balls);
    if (b.kind === "legal" && balls % 6 === 0 && balls < totalBalls && wickets < maxWickets) card = { ...card, bowler: chooseBowler(card, overs) };
  }
  return { summary: { batting, runs, wickets, balls }, card };
}
