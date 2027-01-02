import { MAX_OVERS, MIN_OVERS, type ArenaMode, type Format } from "./arena";
import type { Difficulty } from "./timing";
import { CRICKET_URL } from "../../playLinks";

/**
 * "Challenge a friend" (29 December 2026).
 *
 * A finished innings becomes a link: /play/cricket?chase=155&overs=5&level=normal.
 * Whoever opens it lands in Cricket Arena with that chase waiting on the
 * menu: 155 to win in 5 overs, on the level it was set on. A shared result
 * used to link to the map's home page, so a friend who tapped it never
 * reached the game; this is the one thing in the game that can bring in
 * someone new by itself.
 *
 * Everything is in the address: plain numbers, no accounts, nothing stored
 * on a server. That also decides the wording. The link carries a number,
 * not a checked score (anyone can type one), so the menu says "Challenge:
 * chase 155" and never "your friend scored 154". The person sending it says
 * "my 154" in their own message, which is theirs to say.
 */
export interface Challenge {
  /** Runs to win: one more than the score to beat. */
  target: number;
  overs: Format;
  /** The level it was set on. A link without one keeps the player's own. */
  level?: Difficulty;
}

const LEVELS: readonly Difficulty[] = ["easy", "normal", "hard"];
const LEVEL_LABEL: Record<Difficulty, string> = { easy: "Easy", normal: "Normal", hard: "Hard" };

/**
 * More than any innings here can make (six sixes an over, plus extras), so
 * a typed chase=99999 is turned away instead of offered.
 */
export const MAX_RUNS_PER_OVER = 50;

/** The page a challenge opens on (with or without a slash at the end). */
const CRICKET_PATH = "/play/cricket";

function wholeNumber(raw: string | null, digits: number): number | null {
  if (raw === null || !new RegExp(`^\\d{1,${digits}}$`).test(raw)) return null;
  return Number(raw);
}

/** A challenge that adds up: whole overs from 2 to 20, and a target this game can reach. */
export function isChallenge(value: unknown): value is Challenge {
  if (!value || typeof value !== "object") return false;
  const c = value as Partial<Challenge>;
  if (!Number.isInteger(c.overs) || !Number.isInteger(c.target)) return false;
  const overs = c.overs as number;
  const target = c.target as number;
  if (overs < MIN_OVERS || overs > MAX_OVERS) return false;
  if (target < 1 || target > overs * MAX_RUNS_PER_OVER) return false;
  return c.level === undefined || LEVELS.includes(c.level);
}

/**
 * The challenge in an address's query ("?chase=155&overs=5&level=normal"),
 * or null when there is none or it does not add up. An unknown level is
 * dropped rather than spoiling the chase.
 */
export function parseChallenge(search: string): Challenge | null {
  const q = new URLSearchParams(search);
  const target = wholeNumber(q.get("chase"), 4);
  const overs = wholeNumber(q.get("overs"), 2);
  if (target === null || overs === null) return null;
  const level = LEVELS.find((l) => l === q.get("level")?.trim().toLowerCase());
  const found: Challenge = level ? { target, overs, level } : { target, overs };
  return isChallenge(found) ? found : null;
}

/** The challenge in this page's address, if it is Cricket Arena's page. */
export function challengeFromAddress(where: Pick<Location, "pathname" | "search"> | undefined = typeof window === "undefined" ? undefined : window.location): Challenge | null {
  if (!where) return null;
  if (where.pathname.replace(/\/+$/, "") !== CRICKET_PATH) return null;
  return parseChallenge(where.search);
}

/**
 * Takes the challenge out of the address once it is taken or set aside, so
 * a reload or the back button does not offer it again. Anything else in the
 * query (a campaign tag on a shared link, say) stays.
 */
export function forgetChallengeInAddress(): void {
  try {
    const url = new URL(window.location.href);
    if (!url.searchParams.has("chase")) return;
    for (const key of ["chase", "overs", "level"]) url.searchParams.delete(key);
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
  } catch {
    // An address that can't be rewritten: the offer just shows again on a reload.
  }
}

/** The link that sets this challenge. */
export function challengeLink(c: Challenge): string {
  const q = new URLSearchParams({ chase: String(c.target), overs: String(c.overs) });
  if (c.level) q.set("level", c.level);
  return `${CRICKET_URL}?${q.toString()}`;
}

/** "155 in 5 overs on Normal": how the menu and the shared text put it. */
export function challengeWords(c: Challenge): string {
  return `${c.target} in ${c.overs} overs${c.level ? ` on ${LEVEL_LABEL[c.level]}` : ""}`;
}

export type ChallengeOutcome = "won" | "tied" | "lost";

/** What a finished match hands on: the challenge, and the line that asks someone to take it. */
export interface PassOn {
  challenge: Challenge;
  invite: string;
}

function chasedInvite(c: Challenge, outcome: ChallengeOutcome): string {
  if (outcome === "won") return `I chased ${challengeWords(c)}. Can you?`;
  if (outcome === "tied") return `I tied chasing ${challengeWords(c)}. Can you win it?`;
  return `I couldn't chase ${challengeWords(c)}. Can you?`;
}

function beatInvite(runs: number, c: Challenge): string {
  return `Can you beat my ${runs}? Chase ${challengeWords(c)}.`;
}

/**
 * The challenge a finished match passes on, or null when there is nothing
 * of yours to chase: a Super Over, or a bowling innings (the score you
 * bowled at was the computer's batting, not yours).
 *
 * - A challenge you played: the same one, passed on.
 * - Your innings with no target: one more than your score.
 * - A chase, yours or the toss's: the target you faced.
 * - A match where you batted first: one more than your score.
 */
export function challengeAfter(m: {
  mode: ArenaMode;
  overs: Format;
  level: Difficulty;
  superOver: boolean;
  outcome: ChallengeOutcome;
  /** The challenge this match was, if it was one. */
  challenge?: Challenge | null;
  /** Your innings with no target: its runs. */
  setScore?: number | null;
  /** A two-innings match or a chase: the first innings. */
  firstInnings?: { batting: "user" | "ai"; runs: number } | null;
}): PassOn | null {
  if (m.superOver) return null;
  if (m.challenge) return { challenge: m.challenge, invite: chasedInvite(m.challenge, m.outcome) };
  if (typeof m.setScore === "number") {
    const c: Challenge = { target: m.setScore + 1, overs: m.overs, level: m.level };
    return isChallenge(c) ? { challenge: c, invite: beatInvite(m.setScore, c) } : null;
  }
  const first = m.firstInnings;
  if (!first) return null;
  const c: Challenge = { target: first.runs + 1, overs: m.overs, level: m.level };
  if (!isChallenge(c)) return null;
  if (first.batting === "user") return m.mode === "match" ? { challenge: c, invite: beatInvite(first.runs, c) } : null;
  return { challenge: c, invite: chasedInvite(c, m.outcome) };
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/**
 * How a challenge went, for the result screen: won by wickets (with the
 * balls to spare), lost by runs, or tied on the score it set.
 */
export function challengeResult(
  c: Challenge,
  s: { runs: number; wickets: number; ballsBowled: number; totalBalls: number; maxWickets: number }
): { outcome: ChallengeOutcome; headline: string } {
  if (s.runs >= c.target) {
    const balls = s.totalBalls - s.ballsBowled;
    const spare = balls > 0 ? `, with ${plural(balls, "ball")} to spare` : ", off the last ball";
    return { outcome: "won", headline: `Challenge won by ${plural(s.maxWickets - s.wickets, "wicket")}${spare}` };
  }
  if (s.runs === c.target - 1) return { outcome: "tied", headline: `Challenge tied on ${s.runs}` };
  return { outcome: "lost", headline: `Challenge lost by ${plural(c.target - 1 - s.runs, "run")}` };
}
