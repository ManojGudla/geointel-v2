import type { Rng } from "../../lib/random";
import { CONTACT_WINDOWS as WINDOWS, contactFor, type Aim, type BallResult, type BowlerType, type Contact, type Delivery, type Length, type MatchState, type Outcome } from "./timing";

/**
 * Shot selection for the broadcast-view cricket game.
 *
 * The first version had one input (press when the ball arrives) plus an aim
 * chosen between balls, which made every ball the same decision. Real batting
 * is three decisions made in the moment: WHEN (timing), WHERE (direction) and
 * HOW HARD (defend, keep it on the ground, or go over the top). This file is
 * those rules, pure and testable; the screen only draws what they decide.
 *
 * Direction is in the batter's terms for a right-hander: "off" is the off
 * side (cover, point), "leg" the leg side (midwicket, square leg). In the
 * broadcast view from behind the bowler the off side is on the LEFT of the
 * screen, so a swipe to the left plays through the off side.
 */

export type ShotDir = "off" | "straight" | "leg";
export type ShotKind = "defend" | "ground" | "loft";

export interface Shot {
  dir: ShotDir;
  kind: ShotKind;
  /**
   * Where a swipe pointed, in degrees from straight (off side positive): the
   * ball goes there, within the side the swipe chose. Without it (a button
   * or a key), the timing places the ball within that side.
   */
  aim?: number;
}

export const SHOT_KIND_LABEL: Record<ShotKind, string> = {
  defend: "Defend",
  ground: "Ground shot",
  loft: "Loft",
};

/**
 * A swipe on the screen, in pixels (dx right, dy down). Down defends; the
 * horizontal component picks the side; a long swipe, or the LOFT switch,
 * goes over the top.
 */
export function shotFromSwipe(dx: number, dy: number, loft: boolean): Shot {
  const len = Math.hypot(dx, dy);
  if (dy > 24 && dy > Math.abs(dx) * 1.1) return { dir: "straight", kind: "defend" };
  const dir: ShotDir = len < 16 ? "straight" : dx < -Math.abs(dy) * 0.45 ? "off" : dx > Math.abs(dy) * 0.45 ? "leg" : "straight";
  const shot: Shot = { dir, kind: loft || len > 150 ? "loft" : "ground" };
  // A long enough swipe aims the shot: up the screen is straight, left is the off side.
  if (len >= 40) shot.aim = (Math.atan2(-dx, -dy) * 180) / Math.PI;
  return shot;
}

/** Keyboard: arrows or WASD pick the side, Space plays straight, S/Down defends, Shift lofts. */
export function shotFromKey(code: string, shift: boolean, loft: boolean): Shot | null {
  const kind: ShotKind = shift || loft ? "loft" : "ground";
  switch (code) {
    case "ArrowLeft":
    case "KeyA":
      return { dir: "off", kind };
    case "ArrowRight":
    case "KeyD":
      return { dir: "leg", kind };
    case "ArrowUp":
    case "KeyW":
    case "Space":
    case "Enter":
      return { dir: "straight", kind };
    case "ArrowDown":
    case "KeyS":
      return { dir: "straight", kind: "defend" };
    default:
      return null;
  }
}

/**
 * Which directions suit this ball. A short ball is pulled to the leg side or
 * cut square on the off side; a ball outside off is driven through the off
 * side; one on the pads is flicked to leg; a full straight one goes back past
 * the bowler. Playing against the line still connects, just worse - which is
 * what "playing across the line" means.
 */
export function suitedDirections(length: Length, lineX: number): ShotDir[] {
  if (length === "short" || length === "bouncer") return lineX > 0.1 ? ["leg", "off"] : ["leg"];
  if (length === "yorker") return ["straight", lineX < -0.05 ? "leg" : "off"];
  if (lineX > 0.08) return ["off", "straight"];
  if (lineX < -0.08) return ["leg", "straight"];
  return ["straight", "off", "leg"];
}

const DOWNGRADE: Record<Contact, Contact> = {
  perfect: "great",
  great: "good",
  good: "ok",
  ok: "edge",
  edge: "edge",
  miss: "miss",
};

export type HowOut = "bowled" | "lbw" | "caught" | "caught-behind" | "run-out" | "stumped" | "hit-wicket";

export interface ShotResult extends BallResult {
  shot: Shot | null;
  /** True when the shot suited the ball. */
  suited: boolean;
  howOut?: HowOut;
  /** Where the ball goes, for the aerial camera. Angle in degrees from straight (positive = off side), distance as a fraction of the boundary. */
  landing: { angle: number; distance: number; airborne: boolean } | null;
  /** "Cover drive", "Pull", "Lofted straight"... */
  shotName: string;
}

export function shotName(shot: Shot, length: Length, bowler?: BowlerType): string {
  const loft = shot.kind === "loft";
  if (shot.kind === "defend") return "Forward defence";
  // To the spinner, on a length or full, to leg: down on one knee (20 December 2026: "shot types ... sweep").
  if (bowler === "spin" && shot.dir === "leg" && (length === "good" || length === "full")) return loft ? "Slog sweep" : "Sweep";
  if (shot.dir === "off") {
    if (length === "short" || length === "bouncer") return loft ? "Upper cut" : "Square cut";
    return loft ? "Lofted cover drive" : "Cover drive";
  }
  if (shot.dir === "leg") {
    if (length === "short" || length === "bouncer") return loft ? "Hook" : "Pull";
    if (length === "yorker") return "Dug out to leg";
    return loft ? "Slog over midwicket" : "Flick off the pads";
  }
  if (length === "yorker") return "Dug out";
  return loft ? "Lofted straight" : "Straight drive";
}

function between(rng: Rng, a: number, b: number) {
  return a + rng.next() * (b - a);
}

/** Each side's arc, in degrees from straight (off side positive). */
const SIDE_ARC: Record<ShotDir, readonly [number, number]> = { off: [32, 108], straight: [-16, 16], leg: [-108, -32] };

/**
 * The aerial angle for a shot: straight is 0, off side positive.
 *
 * Accurate rather than random (19 December 2026: "need more accuracy"): it
 * used to be anywhere in the side's 65 degrees. Now a swipe's own angle is
 * where the ball goes, a few degrees either way; and with a button or a
 * key the timing places it, as a real bat does: early sends it to the leg
 * side of the arc (a straighter off drive, a squarer flick), late to the
 * off (a squarer cut, a straighter on drive). `lateness` is -1 (early) to 1.
 */
export function angleFor(shot: Shot, rng: Rng, lateness = 0, edge = false): number {
  const dir = shot.dir;
  if (edge) return dir === "leg" ? -between(rng, 140, 165) : between(rng, 140, 165);
  const [lo, hi] = SIDE_ARC[dir];
  const jitter = between(rng, -5, 5);
  if (shot.aim !== undefined && Number.isFinite(shot.aim)) return Math.min(hi, Math.max(lo, shot.aim + jitter));
  const late = Math.max(-1, Math.min(1, lateness));
  const mid = (lo + hi) / 2;
  const half = (hi - lo) / 2 - 6;
  return Math.min(hi, Math.max(lo, mid + late * half + jitter));
}

const BOWLED_CHANCE: Record<Length, number> = { yorker: 0.92, full: 0.8, good: 0.6, short: 0.2, bouncer: 0.05 };

export interface ResolveOptions {
  /**
   * Easy mode: any direction is allowed to meet the ball cleanly. Picking the
   * line as well as the moment is two decisions inside one second, and it is
   * what made the game feel impossible to first-time players; on Easy only
   * the moment counts, and the direction just decides where the ball goes.
   */
  anyDirection?: boolean;
}

/**
 * One ball. `offsetMs` is how far from the perfect moment the shot was played
 * (negative early, positive late), or null if no shot was played.
 */
export function resolveShot(offsetMs: number | null, delivery: Delivery, shot: Shot | null, lineX: number, rng: Rng, options: ResolveOptions = {}): ShotResult {
  const base = { offsetMs: offsetMs ?? 0 };

  if (offsetMs === null || shot === null) {
    if (rng.next() < BOWLED_CHANCE[delivery.length] * (Math.abs(lineX) < 0.14 ? 1 : 0.25)) {
      return { ...base, outcome: "out", contact: "miss", detail: "Left it. Bowled", shot: null, suited: false, howOut: "bowled", landing: null, shotName: "No shot" };
    }
    return { ...base, outcome: 0, contact: "miss", detail: "Left alone", shot: null, suited: false, landing: null, shotName: "Leave" };
  }

  const suited = suitedDirections(delivery.length, lineX).includes(shot.dir);
  let contact = contactFor(offsetMs, delivery);
  // How early (-1) or late (1) the bat met the ball, against the "good" window: it places the shot.
  const lateness = offsetMs / Math.max(1, WINDOWS.good * delivery.forgiveness);
  if (!suited && !options.anyDirection) contact = DOWNGRADE[contact];
  const name = shotName(shot, delivery.length, delivery.bowler);
  const timing = contact === "perfect" || contact === "great" ? "" : offsetMs < 0 ? " (early)" : " (late)";
  const r = (outcome: Outcome, detail: string, landing: ShotResult["landing"], howOut?: HowOut): ShotResult => ({
    ...base,
    outcome,
    contact,
    detail: detail + (outcome === "out" ? "" : timing),
    shot,
    suited,
    howOut,
    landing,
    shotName: name,
  });

  if (contact === "miss") {
    const bowledChance = BOWLED_CHANCE[delivery.length] * (shot.kind === "defend" ? 0.75 : 1) * (Math.abs(lineX) < 0.14 ? 1 : 0.4);
    if (rng.next() < bowledChance) return r("out", "Beaten. Bowled", null, "bowled");
    return r(0, "Played and missed", null);
  }

  if (contact === "edge") {
    const caughtChance = shot.kind === "loft" ? 0.5 : shot.kind === "defend" ? 0.14 : shot.dir === "off" ? 0.38 : 0.22;
    if (rng.next() < caughtChance) {
      if (shot.kind === "loft") return r("out", "Top edge, skied. Caught", { angle: angleFor(shot, rng, lateness), distance: between(rng, 0.3, 0.6), airborne: true }, "caught");
      return r("out", "Edged. Caught behind", { angle: between(rng, 172, 180) * (rng.next() < 0.5 ? 1 : -1), distance: 0.08, airborne: true }, "caught-behind");
    }
    const roll = rng.next();
    if (roll < 0.25) return r(4, "Thick edge, runs away for four", { angle: angleFor(shot, rng, 0, true), distance: 1.02, airborne: false });
    if (roll < 0.6) return r(1, "Edged for a single", { angle: angleFor(shot, rng, 0, true), distance: 0.35, airborne: false });
    return r(0, "Inside edge, no run", { angle: angleFor(shot, rng, 0, true), distance: 0.1, airborne: false });
  }

  const angle = angleFor(shot, rng, lateness);

  if (shot.kind === "defend") {
    if ((contact === "perfect" || contact === "great") && rng.next() < 0.3) return r(1, "Dabbed into the gap for one", { angle, distance: 0.3, airborne: false });
    return r(0, "Solid defence", { angle, distance: between(rng, 0.04, 0.12), airborne: false });
  }

  if (shot.kind === "ground") {
    if (contact === "perfect") return r(4, `${name}. FOUR!`, { angle, distance: 1.02, airborne: false });
    if (contact === "great") {
      if (rng.next() < 0.72) return r(4, `${name}. Four`, { angle, distance: 1.02, airborne: false });
      return r(2, `${name} for two`, { angle, distance: 0.66, airborne: false });
    }
    if (contact === "good") {
      const roll = rng.next();
      if (roll < 0.22) return r(4, `${name}. Four`, { angle, distance: 1.02, airborne: false });
      if (roll < 0.62) return r(2, `${name}, two runs`, { angle, distance: 0.62, airborne: false });
      return r(1, `${name}, a single`, { angle, distance: 0.42, airborne: false });
    }
    // ok
    return rng.next() < 0.6 ? r(1, "Pushed for one", { angle, distance: 0.38, airborne: false }) : r(0, "Straight to the fielder", { angle, distance: 0.3, airborne: false });
  }

  // Loft: the big shot, and the risky one.
  if (contact === "perfect") return r(6, `${name}. SIX!`, { angle, distance: between(rng, 1.15, 1.4), airborne: true });
  if (contact === "great") {
    if (rng.next() < 0.6) return r(6, `${name}. Six!`, { angle, distance: between(rng, 1.08, 1.25), airborne: true });
    if (rng.next() < 0.12) return r("out", `${name}. Caught on the rope!`, { angle, distance: 0.97, airborne: true }, "caught");
    return r(4, `${name}. One bounce, four`, { angle, distance: 1.02, airborne: true });
  }
  if (contact === "good") {
    const roll = rng.next();
    if (roll < 0.22) return r("out", `${name}. Caught in the deep`, { angle, distance: between(rng, 0.82, 0.95), airborne: true }, "caught");
    if (roll < 0.62) return r(4, `${name}. Four`, { angle, distance: 1.02, airborne: true });
    return r(2, `${name}, drops short, two`, { angle, distance: 0.7, airborne: true });
  }
  // ok: mistimed lofts are how you get out
  if (rng.next() < 0.45) return r("out", `${name}. Mistimed. Caught`, { angle, distance: between(rng, 0.45, 0.7), airborne: true }, "caught");
  return r(1, "Mistimed, lands safe. One", { angle, distance: 0.5, airborne: true });
}

/** Map a shot direction to the aim the match engine records. */
export function aimForShot(shot: Shot | null): Aim {
  return shot?.dir ?? "straight";
}

/**
 * A wide: one run, and the ball is bowled again. A free hit that was due
 * stays due, as in the Laws: it carries over to the next legal ball.
 */
export function applyWide(state: MatchState): MatchState {
  return { ...state, runs: state.runs + 1, extras: (state.extras ?? 0) + 1 };
}

/** Roughly one ball in thirty is a wide, slightly more from the quick bowlers. */
export function isWide(delivery: Delivery, rng: Rng): boolean {
  return rng.next() < (delivery.bowler === "pace" ? 0.045 : 0.03);
}

// ── No-balls and free hits ────────────────────────────────────────────────

/**
 * How often the bowler oversteps. Quick bowlers, running in hardest, do it
 * most; a spinner barely ever. About one in thirty overall, which is roughly
 * one a match: rare enough to be an event when it happens.
 */
export const NO_BALL_CHANCE: Record<Delivery["bowler"], number> = { pace: 0.05, medium: 0.035, spin: 0.015 };

export function isNoBall(delivery: Delivery, rng: Rng): boolean {
  return rng.next() < NO_BALL_CHANCE[delivery.bowler];
}

/**
 * On a no-ball, and on the free hit that follows it, the batter cannot be
 * out bowled, caught or LBW (Law 21.18 and the playing conditions for
 * limited-overs cricket). A catch still lets the batters cross, so it is
 * worth a run; a ball that would have bowled you is just a dot.
 */
export function protectFromDismissal(r: ShotResult, why: "no-ball" | "free-hit"): ShotResult {
  if (r.outcome !== "out") return r;
  // A batter can still be run out off a no-ball or a free hit (Law 21.18).
  if (r.howOut === "run-out") return r;
  const crossed = r.howOut === "caught";
  const label = why === "no-ball" ? "No-ball" : "Free hit";
  const detail =
    r.howOut === "caught"
      ? `Caught, but it is a ${label.toLowerCase()}. Not out, and they ran one`
      : r.howOut === "caught-behind"
        ? `Edged behind, but it is a ${label.toLowerCase()}. Not out`
        : `Would have been out, but it is a ${label.toLowerCase()}. Not out`;
  return { ...r, outcome: crossed ? 1 : 0, howOut: undefined, detail };
}

/**
 * A no-ball: one run to the batting side, whatever came off the bat on top,
 * the ball does not count, and the next ball is a free hit.
 */
export function applyNoBall(state: MatchState, result: ShotResult): MatchState {
  const batRuns = typeof result.outcome === "number" ? result.outcome : (result.runsBeforeOut ?? 0);
  // Byes off a no-ball are extras as well; a run-out off one still stands.
  const byes = result.extra ? batRuns : 0;
  return {
    ...state,
    runs: state.runs + 1 + batRuns,
    extras: (state.extras ?? 0) + 1 + byes,
    wickets: state.wickets + (result.outcome === "out" ? 1 : 0),
    freeHit: true,
  };
}
