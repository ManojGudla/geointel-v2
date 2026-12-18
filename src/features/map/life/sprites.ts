/**
 * Ships and a plane seen from straight above, bow or nose pointing east (to
 * the right): each drawing's viewBox is its length by its beam, so it can be
 * scaled to a length in pixels and turned to its heading. Map life
 * (engine.ts) puts them on the map; nothing here moves.
 *
 * Drawn to read as the real thing at 15 to 120 px long: a container ship's
 * hull, stacked boxes and white bridge aft; a ferry's white decks and rows
 * of windows; a sailboat's teak deck and filled sail; a speedboat's
 * windscreen. The lights are only shown on the dark map (MapLife.css).
 */

export type ShipKind = "cargo" | "ferry" | "sail" | "speed";

export interface ShipModel {
  kind: ShipKind;
  /** Real length in metres, for its size on the map. */
  lengthM: number;
  /** Smallest and largest it is ever drawn, in pixels, so it stays a ship at every zoom. */
  minPx: number;
  maxPx: number;
  /** viewBox width and height. */
  w: number;
  h: number;
  /** Cruising speed on screen, px a second. */
  speed: number;
  /** How fast it can turn, radians a second. */
  turn: number;
  /** How hard its hull pushes the water (a cursor drop is about 1.5). */
  wake: number;
  /** How much open water it needs round it, in its own lengths, before one is launched. */
  room: number;
}

export const SHIPS: Record<ShipKind, ShipModel> = {
  cargo: { kind: "cargo", lengthM: 190, minPx: 46, maxPx: 130, w: 120, h: 22, speed: 16, turn: 0.35, wake: 1.1, room: 3.2 },
  ferry: { kind: "ferry", lengthM: 70, minPx: 32, maxPx: 96, w: 90, h: 24, speed: 24, turn: 0.7, wake: 0.9, room: 2.4 },
  sail: { kind: "sail", lengthM: 12, minPx: 22, maxPx: 48, w: 44, h: 30, speed: 12, turn: 1.1, wake: 0.45, room: 2 },
  speed: { kind: "speed", lengthM: 9, minPx: 20, maxPx: 40, w: 38, h: 15, speed: 44, turn: 1.8, wake: 0.8, room: 2 },
};

/** Container colours seen on real ships: Maersk blue, rust, green, grey, white, yellow. */
const BOX_COLOURS = ["#3b82c4", "#b5482f", "#3f8f5a", "#8a929c", "#e9ecef", "#d9a21b", "#2f5d8a", "#c0392b"];

function cargo(seed: number): string {
  let boxes = "";
  for (let bay = 0; bay < 6; bay++) {
    for (let row = 0; row < 3; row++) {
      const colour = BOX_COLOURS[(seed + bay * 3 + row * 5) % BOX_COLOURS.length];
      boxes += `<rect x="${30 + bay * 11}" y="${5 + row * 4.2}" width="10" height="3.8" rx="0.4" fill="${colour}"/>`;
    }
  }
  return `<svg viewBox="0 0 120 22" xmlns="http://www.w3.org/2000/svg">
<path d="M1 3.5 H94 C112 4.5 119 9 119.5 11 C119 13 112 17.5 94 18.5 H1 Z" fill="#1f2a3d"/>
<path d="M3 5 H93 C108 6 115 9.5 115.5 11 C115 12.5 108 16 93 17 H3 Z" fill="#7a2f2a"/>
<path d="M98 8 C106 9 110 10.2 110.5 11 C110 11.8 106 13 98 14 Z" fill="#5c2420"/>
${boxes}
<rect x="5" y="4.5" width="17" height="13" rx="1" fill="#f3f4f6"/>
<rect x="7" y="6" width="2" height="10" fill="#cfd6df"/>
<rect x="11" y="7.5" width="5" height="7" rx="0.8" fill="#d6312b"/>
<rect x="11.5" y="8.5" width="4" height="1.2" fill="#1f2a3d"/>
<circle class="life-light life-light--port" cx="20" cy="4.8" r="0.9" fill="#ff4d4d"/>
<circle class="life-light life-light--starboard" cx="20" cy="17.2" r="0.9" fill="#3be36b"/>
<circle class="life-light life-light--mast" cx="100" cy="11" r="1" fill="#ffffff"/>
</svg>`;
}

const FERRY = `<svg viewBox="0 0 90 24" xmlns="http://www.w3.org/2000/svg">
<path d="M3 3 H70 C84 3.5 89 9 89.5 12 C89 15 84 20.5 70 21 H3 C1.5 21 1 19 1 12 C1 5 1.5 3 3 3 Z" fill="#f5f7fa"/>
<path d="M3 3 H70 C84 3.5 89 9 89.5 12 C89 15 84 20.5 70 21 H3" fill="none" stroke="#1d4e89" stroke-width="1.4"/>
<rect x="8" y="6" width="58" height="12" rx="3" fill="#e3e8ef"/>
<g fill="#24364d">${Array.from({ length: 11 }, (_, i) => `<rect x="${10 + i * 5}" y="7.2" width="3" height="1.6" rx="0.4"/><rect x="${10 + i * 5}" y="15.2" width="3" height="1.6" rx="0.4"/>`).join("")}</g>
<rect x="66" y="8" width="7" height="8" rx="2" fill="#c9d3df"/>
<rect x="14" y="10.2" width="40" height="3.6" rx="1.8" fill="#1d4e89"/>
<rect x="20" y="3.6" width="6" height="2" rx="1" fill="#f28c28"/><rect x="40" y="3.6" width="6" height="2" rx="1" fill="#f28c28"/>
<rect x="20" y="18.4" width="6" height="2" rx="1" fill="#f28c28"/><rect x="40" y="18.4" width="6" height="2" rx="1" fill="#f28c28"/>
<circle class="life-light life-light--port" cx="66" cy="3.6" r="0.9" fill="#ff4d4d"/>
<circle class="life-light life-light--starboard" cx="66" cy="20.4" r="0.9" fill="#3be36b"/>
<circle class="life-light life-light--mast" cx="72" cy="12" r="1" fill="#ffffff"/>
</svg>`;

const SAIL = `<svg viewBox="0 0 44 30" xmlns="http://www.w3.org/2000/svg">
<path d="M2 10.5 H30 C38 11 42.5 14 43 15 C42.5 16 38 19 30 19.5 H2 C1 19.5 0.6 18 0.6 15 C0.6 12 1 10.5 2 10.5 Z" fill="#fbfbf8"/>
<path d="M4 12 H29 C35 12.6 38.5 14.2 39 15 C38.5 15.8 35 17.4 29 18 H4 Z" fill="#b98a55"/>
<path d="M9 14.2 H27 M9 15.8 H27" stroke="#9c7244" stroke-width="0.4"/>
<path d="M24 15 C21 8 14 3 6 1.5 C9 7 12 12 24 15 Z" fill="#ffffff" stroke="#d9dde3" stroke-width="0.5"/>
<path d="M24 15 C20 10 15 6 9 4.4" fill="none" stroke="#e6e9ee" stroke-width="0.6"/>
<path d="M24 15 L7 2.4" stroke="#6b5a45" stroke-width="0.9"/>
<circle cx="24" cy="15" r="1.1" fill="#4a3b2a"/>
<circle class="life-light life-light--mast" cx="24" cy="15" r="0.9" fill="#ffffff"/>
</svg>`;

const SPEED = `<svg viewBox="0 0 38 15" xmlns="http://www.w3.org/2000/svg">
<path d="M1.5 2 H24 C33 2.5 37.5 6.5 37.8 7.5 C37.5 8.5 33 12.5 24 13 H1.5 C0.8 13 0.5 11 0.5 7.5 C0.5 4 0.8 2 1.5 2 Z" fill="#ffffff"/>
<path d="M1.5 2 H24 C33 2.5 37.5 6.5 37.8 7.5" fill="none" stroke="#c62f3a" stroke-width="1.2"/>
<path d="M1.5 13 H24 C33 12.5 37.5 8.5 37.8 7.5" fill="none" stroke="#c62f3a" stroke-width="1.2"/>
<path d="M18 3.8 C22 4.2 24 6 24.4 7.5 C24 9 22 10.8 18 11.2 C19 9.6 19.3 8.6 19.3 7.5 C19.3 6.4 19 5.4 18 3.8 Z" fill="#23334a"/>
<rect x="5" y="4.5" width="10" height="6" rx="1.5" fill="#e6e9ee"/>
<rect x="1" y="5.5" width="2.5" height="4" rx="0.6" fill="#3a3f47"/>
<circle class="life-light life-light--mast" cx="10" cy="7.5" r="0.8" fill="#ffffff"/>
</svg>`;

/** The drawing of a ship. `seed` varies the container colours, so no two cargo ships match. */
export function shipSvg(kind: ShipKind, seed = 0): string {
  if (kind === "cargo") return cargo(seed);
  if (kind === "ferry") return FERRY;
  if (kind === "sail") return SAIL;
  return SPEED;
}

/** Wingspan of the plane drawing, in its own units (the viewBox is 64 by 64). */
export const PLANE_SIZE = 64;

/** An airliner from above, nose east, in the brand's violet on the tail; its shadow is the same outline. */
export function planeSvg(shadow = false): string {
  const body = shadow ? "#0b1020" : "#f7f8fb";
  const wing = shadow ? "#0b1020" : "#dde2ea";
  const tail = shadow ? "#0b1020" : "#5b4cf0";
  const engine = shadow ? "#0b1020" : "#9aa3b2";
  const lights = shadow
    ? ""
    : `<circle class="life-light life-light--port life-light--always" cx="26" cy="5.4" r="1.2" fill="#ff4d4d"/>
<circle class="life-light life-light--starboard life-light--always" cx="26" cy="58.6" r="1.2" fill="#3be36b"/>
<circle class="life-strobe" cx="6.5" cy="32" r="1.4" fill="#ffffff"/>`;
  return `<svg viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg">
<path d="M36 28.5 L24 5 L19.5 5 L25 28.5 Z" fill="${wing}"/>
<path d="M36 35.5 L24 59 L19.5 59 L25 35.5 Z" fill="${wing}"/>
<path d="M12 30.6 L4.5 21 L2 21 L5.5 30.6 Z" fill="${tail}"/>
<path d="M12 33.4 L4.5 43 L2 43 L5.5 33.4 Z" fill="${tail}"/>
<rect x="27" y="14" width="7" height="3.4" rx="1.7" fill="${engine}"/>
<rect x="27" y="46.6" width="7" height="3.4" rx="1.7" fill="${engine}"/>
<path d="M3 32 C3 29.8 6 28.8 12 28.8 L52 28.6 C58 28.6 62 30.5 62.5 32 C62 33.5 58 35.4 52 35.4 L12 35.2 C6 35.2 3 34.2 3 32 Z" fill="${body}"/>
${shadow ? "" : `<path d="M54.5 30 C57 30.3 58.8 31.1 59.5 32 C58.8 32.9 57 33.7 54.5 34 Z" fill="#2b3645"/><rect x="8" y="31.2" width="8" height="1.6" rx="0.8" fill="${tail}"/>`}
${lights}
</svg>`;
}

/** Names for the toot of a tapped ship: a little local colour, and never a real vessel's registration. */
export const SHIP_NAMES = [
  "Charminar Star",
  "Hussain Sagar Queen",
  "Golconda Pearl",
  "Deccan Breeze",
  "Biryani Express",
  "maNOWj Explorer",
  "Irani Chai",
  "Monsoon Dancer",
  "Banjara Wave",
  "Kohinoor Line",
];

/** Flights for the tapped plane: maNOWj Air, which flies nowhere. */
export const FLIGHTS = ["MN 101 to Goa", "MN 202 to Dubai", "MN 303 to Singapore", "MN 404 to Delhi", "MN 505 to London", "MN 606 to Chennai"];
