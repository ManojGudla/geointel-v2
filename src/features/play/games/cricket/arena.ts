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

export type Format = 1 | 2 | 5 | 10 | 20;
export const FORMATS: readonly Format[] = [1, 2, 5, 10, 20];
export const DEFAULT_FORMAT: Format = 2;

/** Wickets an innings has: fewer in the shortest games, so a team can actually be bowled out in them. */
export function wicketsFor(format: Format): number {
  return format === 1 ? 2 : format === 2 ? 3 : format === 5 ? 5 : 10;
}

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

export interface Player {
  name: string;
  number: number;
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
}

/**
 * A side's batting order and the other side's five bowlers: the fielding
 * eleven's first, third, fourth, fifth and sixth (their second keeps wicket),
 * the same men the 3D field puts in those places.
 */
export function newScorecard(battingXI: readonly Player[], bowlingXI: readonly Player[]): Scorecard {
  // The bowlers are the tail, as in a real side: numbers 11, 10, 9, 8 and 7 in the order. (The
  // second player keeps wicket in the 3D field, and the top order are batters who seldom bowl.)
  const bowlers = [10, 9, 8, 7, 6].map((i) => bowlingXI[i]).filter((p): p is Player => !!p);
  return {
    batters: battingXI.map((p) => ({ ...p, runs: 0, balls: 0, fours: 0, sixes: 0 })),
    striker: 0,
    nonStriker: 1,
    nextIn: 2,
    bowlers: bowlers.map((p) => ({ ...p, balls: 0, runs: 0, wickets: 0, maidens: 0 })),
    bowler: 0,
    lastOverBowler: -1,
    overRuns: 0,
  };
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
  return { batters, striker, nonStriker, nextIn, bowlers, bowler, lastOverBowler, overRuns };
}

/**
 * Who bowls the next over: never the bowler who just bowled one, never more
 * than his share of the innings, and the ones taking wickets cheaply first.
 */
export function chooseBowler(card: Scorecard, format: Format): number {
  const cap = maxOversPerBowler(format) * BALLS_PER_OVER;
  let best = -1;
  let bestScore = -Infinity;
  card.bowlers.forEach((b, i) => {
    if (i === card.lastOverBowler && card.bowlers.length > 1) return;
    if (b.balls >= cap) return;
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
  // Everyone has bowled his share (a long innings with few bowlers): whoever didn't bowl the last over.
  return card.bowlers.findIndex((_, i) => i !== card.lastOverBowler);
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
