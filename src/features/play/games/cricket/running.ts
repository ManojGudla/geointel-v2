import type { Rng } from "../../lib/random";
import type { BowlerType, Delivery } from "./timing";
import type { ShotResult } from "./shots";

/**
 * Cricket Arena (19 December 2026): what happens after the bat, or the lack
 * of it. The shot engine (shots.ts) decides how well the ball was hit; this
 * decides the rest of the ball the way a real one goes: a ball that beats
 * the bat can beat the keeper too (byes), or come off the pad (leg-byes); a
 * spinner can have a batter stumped who came down the track and missed; the
 * batters can be run out going for a second or a third; and now and then a
 * batter on the back foot treads on his own stumps.
 *
 * Kept apart from shots.ts so the tuned chances there, and their tests, are
 * untouched: this only changes a result that shots.ts has already made.
 */

/** A ball that beats the bat and the keeper too: spin turns past him most. */
export const BYE_CHANCE: Record<BowlerType, number> = { pace: 0.04, medium: 0.03, spin: 0.06 };
/** Of the byes, how many race away for four. */
export const FOUR_BYES_SHARE = 0.25;
/** A shot that misses and hits the pad (not out) runs a leg-bye this often. */
export const LEG_BYE_CHANCE = 0.08;
/** Going for one, two or three: how often the throw beats them. */
export const RUN_OUT_CHANCE: Readonly<Record<1 | 2 | 3, number>> = { 1: 0.012, 2: 0.04, 3: 0.12 };
/** Down the track to a spinner and missed: the keeper has the bails off this often. */
export const STUMPED_CHANCE = 0.35;
/** Back foot to a short ball: treading on the stumps. Rare, as it is. */
export const HIT_WICKET_CHANCE = 0.004;

/** The batter's line from the stumps that still meets the pad: wider than this, the ball misses him. */
const PAD_LINE = 0.3;

export function runningAndKeeping(r: ShotResult, delivery: Delivery, lineX: number, rng: Rng): ShotResult {
  if (r.outcome === "out") return r;
  const attacking = r.shot !== null && r.shot.kind !== "defend";

  if (r.contact === "miss") {
    // Stumped: only off a spinner (the keeper stands up to the stumps), only when the batter went for it.
    if (attacking && delivery.bowler === "spin" && rng.next() < STUMPED_CHANCE) {
      return { ...r, outcome: "out", howOut: "stumped", detail: "Down the track and beaten. Stumped", landing: null };
    }
    if (r.outcome !== 0) return r;
    // Leg-byes need a shot played (Law 23): off the pad, and they run.
    if (r.shot !== null && Math.abs(lineX) < PAD_LINE && rng.next() < LEG_BYE_CHANCE) {
      return { ...r, outcome: 1, extra: "leg-bye", detail: "Off the pad, and they scamper a leg-bye", landing: null };
    }
    if (rng.next() < BYE_CHANCE[delivery.bowler]) {
      const four = rng.next() < FOUR_BYES_SHARE;
      return { ...r, outcome: four ? 4 : 1, extra: "bye", detail: four ? "Past the keeper and away. Four byes" : "Beats the keeper too. A bye", landing: null };
    }
    return r;
  }

  if (attacking && (delivery.length === "short" || delivery.length === "bouncer") && rng.next() < HIT_WICKET_CHANCE) {
    return { ...r, outcome: "out", howOut: "hit-wicket", detail: "Back in the crease, and he treads on his stumps. Hit wicket", landing: null };
  }

  if (typeof r.outcome === "number" && r.outcome >= 1 && r.outcome <= 3) {
    const going = r.outcome as 1 | 2 | 3;
    if (rng.next() < RUN_OUT_CHANCE[going]) {
      const completed = going - 1;
      return {
        ...r,
        outcome: "out",
        howOut: "run-out",
        runsBeforeOut: completed,
        // Either end: the striker short of the far end, or the non-striker coming back.
        nonStrikerOut: rng.next() < 0.5,
        detail: completed > 0 ? `${completed === 1 ? "One" : "Two"} run${completed === 1 ? "" : "s"}, then a direct hit. Run out` : "A risky single, and a direct hit. Run out",
      };
    }
  }
  return r;
}

/** The big word for the splash: RUN OUT!, STUMPED!, FOUR BYES... or null for an ordinary ball. */
export function specialBig(r: ShotResult): string | null {
  if (r.outcome === "out") {
    if (r.howOut === "run-out") return "RUN OUT!";
    if (r.howOut === "stumped") return "STUMPED!";
    if (r.howOut === "hit-wicket") return "HIT WICKET!";
    return null;
  }
  if (r.extra === "bye") return r.outcome === 4 ? "FOUR BYES" : "BYE";
  if (r.extra === "leg-bye") return "LEG BYE";
  return null;
}
