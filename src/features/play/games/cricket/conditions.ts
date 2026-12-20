import type { Delivery, MatchState } from "./timing";
import type { ShotResult } from "./shots";
import type { Pitch, Weather } from "./prefs";

/**
 * How the day's conditions and the powerplay change the cricket (20 December
 * 2026: "powerplay", "pitch conditions", "weather and stadium variations").
 * All of it works on what the game has already decided, with no random
 * numbers of its own, so a seeded match is the same match on the same day.
 */

// ── The powerplay ─────────────────────────────────────────────────────────

/**
 * The fielding restrictions' share of an innings: the first 30%, counted in
 * balls, as the ICC works it out for a shortened match: 6 overs of 20, 3 of
 * 10, 1.3 of 5 (nine balls), four balls of 2.
 */
export function powerplayBalls(totalBalls: number): number {
  return Math.round(totalBalls * 0.3);
}

/** The next ball is in the powerplay (never in a Super Over). */
export function inPowerplay(state: Pick<MatchState, "ballsBowled" | "totalBalls" | "superOver">): boolean {
  return !state.superOver && state.ballsBowled < powerplayBalls(state.totalBalls);
}

/** This ball took the innings out of the powerplay. */
export function powerplayJustEnded(before: Pick<MatchState, "ballsBowled" | "totalBalls" | "superOver">, after: Pick<MatchState, "ballsBowled">): boolean {
  const pp = powerplayBalls(before.totalBalls);
  return !before.superOver && pp > 0 && before.ballsBowled < pp && after.ballsBowled >= pp;
}

/**
 * Only two fielders outside the circle: a well-struck drive that would have
 * been two beats the man who isn't on the rope, and a lofted shot that would
 * have been caught in the deep, square of the wicket, lands where the deep
 * fielder would have stood. (The two men out are kept straight, long-on and
 * long-off.)
 */
export function withPowerplay(r: ShotResult): ShotResult {
  if (!r.shot || !r.landing) return r;
  if (r.shot.kind === "ground" && r.outcome === 2 && r.contact === "great") {
    return { ...r, outcome: 4, detail: `${r.shotName}. Four: no sweeper in the powerplay`, landing: { ...r.landing, distance: 1.02 } };
  }
  if (r.shot.kind === "loft" && r.outcome === "out" && r.howOut === "caught" && r.landing.distance >= 0.8 && Math.abs(r.landing.angle) >= 45) {
    const rest: ShotResult = { ...r };
    delete rest.howOut;
    return { ...rest, outcome: 4, detail: `${r.shotName}. Four: nobody out there in the powerplay`, landing: { ...r.landing, distance: 1.02, airborne: true } };
  }
  return r;
}

// ── The pitch and the weather ─────────────────────────────────────────────

export interface DayConditions {
  pitch: Pitch;
  weather: Weather;
}

/**
 * The ball as the day's conditions make it. Timing windows are the
 * "forgiveness": smaller is harder to time.
 *
 * - Flat: true bounce, the ball comes on to the bat. Easier for everyone.
 * - Green: the quicks get a little more pace and movement off the seam.
 * - Dusty: the spinners turn and grip it; the quicks find it slow and easy.
 * - Overcast: the medium-pacers swing it.
 * - Hazy, clear: no difference to the ball (hazy only softens the light).
 */
export function conditionedDelivery(d: Delivery, c: DayConditions): Delivery {
  let forgiveness = d.forgiveness;
  let speedKph = d.speedKph;
  if (c.pitch === "flat") forgiveness *= 1.08;
  if (c.pitch === "green" && d.bowler !== "spin") {
    forgiveness *= d.bowler === "pace" ? 0.9 : 0.94;
    speedKph += d.bowler === "pace" ? 3 : 2;
  }
  if (c.pitch === "dusty") forgiveness *= d.bowler === "spin" ? 0.88 : 1.05;
  if (c.weather === "cloudy" && d.bowler === "medium") forgiveness *= 0.9;
  if (forgiveness === d.forgiveness && speedKph === d.speedKph) return d;
  // A quicker ball gets there sooner.
  const travelMs = Math.round((d.travelMs * d.speedKph) / speedKph);
  return { ...d, forgiveness, speedKph, travelMs };
}

/** The day's colours for the 2D picture: the pitch, and a wash over the whole ground for the sky. */
export const PITCH_COLOURS: Record<Pitch, readonly [string, string, string]> = {
  flat: ["#d4bc8a", "#e6d3a6", "#d8c190"],
  green: ["#a9b97a", "#bfcb8c", "#aebd7c"],
  dusty: ["#e2c48e", "#efd7a8", "#dcbc84"],
};

export const WEATHER_WASH: Record<Weather, string | null> = {
  clear: null,
  cloudy: "rgba(96, 108, 122, 0.16)",
  hazy: "rgba(255, 210, 150, 0.12)",
};
