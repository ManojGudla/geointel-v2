import type { ArenaMode, InningsSummary, Scorecard, Toss } from "./arena";
import type { Ground, Pitch, Weather } from "./prefs";
import type { Difficulty, MatchState } from "./timing";
import { isChallenge, type Challenge } from "./challenge";

/**
 * A match left half-played (19 December 2026: "there is no resume button"):
 * kept in this browser after every ball, offered as "Resume match" on the
 * menu, and gone when the match ends or a new one starts. Nothing leaves
 * the device.
 */
export interface SavedMatch {
  v: 1;
  savedAt: number;
  mode: ArenaMode;
  chase: boolean;
  format: number;
  difficulty: Difficulty;
  teamCode: string;
  matchSeed: number;
  innings: 0 | 1;
  userBats: boolean;
  state: MatchState;
  cards: Array<Scorecard | null>;
  firstInnings: InningsSummary | null;
  toss: Toss | null;
  /** The pitch and the sky it started with (absent on matches saved before 20 December 2026). */
  conditions?: { pitch: Pitch; weather: Weather; ground?: Ground };
  /** A challenge from a link being chased (29 December 2026): the innings is the whole match. */
  challenge?: Challenge;
}

const KEY = "manowj.cricket.saved.v1";
/** A day: older than this, a half-played match isn't worth offering. */
export const SAVED_MATCH_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/** JSON has no Infinity: a first innings (no target) is stored as -1. */
function encodeState(s: MatchState): unknown {
  return { ...s, target: Number.isFinite(s.target) ? s.target : -1 };
}

function decodeState(raw: unknown): MatchState | null {
  if (!raw || typeof raw !== "object") return null;
  const s = raw as MatchState;
  if (typeof s.runs !== "number" || typeof s.wickets !== "number" || typeof s.ballsBowled !== "number" || typeof s.totalBalls !== "number" || !Array.isArray(s.history)) return null;
  return { ...s, target: typeof s.target === "number" && s.target >= 0 ? s.target : Number.POSITIVE_INFINITY };
}

export function saveMatch(m: Omit<SavedMatch, "v" | "savedAt">, now = Date.now()): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...m, v: 1, savedAt: now, state: encodeState(m.state) }));
  } catch {
    /* full or blocked: the match just can't be resumed */
  }
}

export function loadMatch(now = Date.now()): SavedMatch | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const m = JSON.parse(raw) as SavedMatch;
    if (m?.v !== 1 || typeof m.savedAt !== "number" || now - m.savedAt > SAVED_MATCH_MAX_AGE_MS) return null;
    const state = decodeState(m.state);
    if (!state) return null;
    // A finished innings that ends the match isn't half-played.
    if (state.ballsBowled === 0 && state.runs === 0 && m.innings === 0) return null;
    // A challenge that no longer adds up is dropped with the match, not chased with a wrong target.
    if (m.challenge !== undefined && !isChallenge(m.challenge)) return null;
    return { ...m, state };
  } catch {
    return null;
  }
}

export function clearMatch(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* nothing to clear */
  }
}
