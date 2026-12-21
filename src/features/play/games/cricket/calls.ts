import type { BowlerType, Length } from "./timing";
import type { ShotResult } from "./shots";

/**
 * The commentator's words for one ball (20 December 2026: "commentary with
 * realistic cricket terminology"): what the bowler sent down and what the
 * batter did with it, the way a commentator says it. "Driven through the
 * covers!", "Through the gate! Bowled him.", "Beaten by the turn!".
 *
 * It comes before the line about the score and the chase. Which of the
 * phrasings is used goes by the ball's number in the innings, not by the
 * match's random numbers, so a seeded match still plays exactly the same.
 * Nothing for ordinary singles and twos: the score line says enough.
 */

export interface BallFacts {
  bowler: BowlerType;
  length: Length;
  speedKph: number;
  /** How much it moved off the pitch, metres per metre (the path's deviation, either way). */
  movement?: number;
}

/** Movement off the pitch big enough for the commentator to remark on: seam for the quicks, turn for the spinners. */
export const BIG_SEAM = 0.02;
export const BIG_TURN = 0.06;

function one(list: readonly string[], n: number): string {
  return list[Math.abs(n) % list.length]!;
}

function wicketCall(r: ShotResult, d: BallFacts, n: number): string | null {
  switch (r.howOut) {
    case "bowled":
      if (r.shot === null) return one(["Shouldered arms, and lost the off stump!", "Left it alone... and it's hit the top of off!"], n);
      if (d.length === "yorker") return one(["Yorker! Right in the blockhole, and the stumps are gone.", "Castled by a yorker!"], n);
      if (d.bowler === "spin") return one(["Turns through the gate! Bowled him.", "Beaten by the turn, and bowled!"], n);
      return one(["Through the gate! Bowled him.", "Cleaned him up!", "Bowled him! The stumps are rattled."], n);
    case "lbw":
      return d.bowler === "spin" ? one(["Skids on and traps him in front!", "Big appeal... trapped on the crease!"], n) : one(["Trapped in front!", "Plumb in front, struck on the pad!"], n);
    case "caught-behind":
      return d.bowler === "pace" ? one(["Nicked off! Pace and bounce did him.", "Edged, and the keeper takes it!"], n) : one(["Edged and taken behind!", "Feathered through to the keeper!"], n);
    case "caught":
      if (r.landing && r.landing.airborne && r.landing.distance > 0.6) return one(["Holed out in the deep!", "Skied it... and it's taken in the deep!"], n);
      return one(["Straight to the fielder. Caught!", "Chipped it, and it's taken!"], n);
    case "stumped":
      return one(["Stumped! Beaten in the flight, and the keeper does the rest.", "Down the track, missed it, stumped!"], n);
    case "hit-wicket":
      return "Hit wicket! He's knocked off his own bails.";
    default:
      // A run-out has its own call.
      return null;
  }
}

const SIX: Record<string, readonly string[]> = {
  Pull: ["Pulled into the stands!", "Pulled, and that's gone all the way!"],
  Hook: ["Hooked, and it's gone all the way!", "Hooked over fine leg for six!"],
  "Straight drive": ["Straight back over the bowler's head!", "Driven, and it carries all the way!"],
  "Lofted straight": ["Launched straight back over the bowler's head!", "Lofted over long-on for a maximum!"],
  "Lofted cover drive": ["Lofted over extra cover for six!", "Inside out, over the covers!"],
  "Upper cut": ["Upper-cut over third man for six!"],
  "Slog over midwicket": ["Slogged over cow corner!", "Clubbed over midwicket!"],
  "Slog sweep": ["Slog-swept into the crowd!", "Down on one knee, and slog-swept for six!"],
  Sweep: ["Swept, and it carries for six!"],
  "Dug out": ["Dug out, and it still goes for six!"],
};

const FOUR: Record<string, readonly string[]> = {
  "Cover drive": ["Driven through the covers!", "Creamed through extra cover!"],
  "Square cut": ["Cut hard past point!", "Square cut, and it races away!"],
  "Upper cut": ["Upper-cut over the slips!"],
  Pull: ["Pulled away through midwicket!", "Pulled in front of square!"],
  Hook: ["Hooked fine, one bounce over the rope!"],
  "Flick off the pads": ["Flicked off the pads, fine leg has no chance!", "Clipped off the toes through square leg!"],
  "Straight drive": ["Driven straight, past the bowler!", "Straight down the ground!"],
  "Lofted straight": ["Lofted, one bounce over the rope!"],
  "Lofted cover drive": ["Over the top of cover!"],
  "Slog over midwicket": ["Swung away over midwicket!"],
  Sweep: ["Swept fine!", "Swept hard, behind square!"],
  "Slog sweep": ["Slog-swept, one bounce and over!"],
  "Dug out": ["Squeezed out, and it beats the field!"],
  "Dug out to leg": ["Dug out to leg, and it runs away!"],
};

/** The words for this ball, or null when the score line says it all. `n` is the ball's number in the innings. */
export function ballCall(r: ShotResult, d: BallFacts, n: number): string | null {
  if (r.extra) return null;
  if (r.outcome === "out") return wicketCall(r, d, n);
  if (r.outcome === 6) return one(SIX[r.shotName] ?? ["Into the stands!", "That's huge!"], n);
  if (r.outcome === 4) {
    if (r.contact === "edge") return one(["Thick edge, and it flies past the slips for four!", "Edged... and it runs away to third man!"], n);
    return one(FOUR[r.shotName] ?? ["Into the gap, and four!"], n);
  }
  if (r.outcome !== 0) return null;
  // Dot balls.
  if (r.shot === null) {
    if (d.length === "bouncer") return one(["Bouncer, and he sways out of the way.", "Short and sharp, he ducks under it."], n);
    return one(["Left alone outside off.", "Shoulders arms."], n);
  }
  if (r.contact === "miss") {
    const moved = Math.abs(d.movement ?? 0);
    if (d.bowler === "spin" && moved >= BIG_TURN) return one(["Big turn! It spins past the outside edge.", "That's turned square! Beaten."], n);
    if (d.bowler !== "spin" && moved >= BIG_SEAM) return one(["Seamed away, past the outside edge!", "Nipped back off the seam, and beaten!"], n);
    if (d.bowler === "spin") return one(["Turns past the outside edge!", "Beaten by the turn!"], n);
    if (d.bowler === "pace" && d.speedKph >= 140) return `${Math.round(d.speedKph)} km/h, and he's beaten for pace!`;
    if (d.length === "yorker") return "Yorker, and he's beaten!";
    return one(["Beaten outside off!", "Played and missed!"], n);
  }
  if (r.shot.kind === "defend") return d.bowler === "spin" ? one(["Smothered the spin.", "Forward, and kills it dead."], n) : one(["Solid forward defence.", "Blocked, back to the bowler."], n);
  return null;
}
