/**
 * The players in a squad: names and shirt numbers, the same every time for a
 * team. The 3D shirts print them on the back (three/kit3d.ts) and Cricket
 * Arena's scorecards use the same ones (arena.ts), so the man on strike is
 * the man whose name is on the shirt. No three.js here, so the scoreboard
 * doesn't load the 3D engine.
 */

/** A shirt's back print. */
export interface BackPrint {
  name: string;
  number: number;
}

/** Surnames for the players on the backs of their shirts: common names, none of them a star's. */
const SURNAMES = [
  "RAO",
  "NAIDU",
  "VARMA",
  "MENON",
  "DESAI",
  "PATIL",
  "BHAT",
  "KULKARNI",
  "CHOWDARY",
  "PRASAD",
  "GOWDA",
  "PILLAI",
  "SETHI",
  "MALIK",
  "KHANNA",
  "SARKAR",
  "HEGDE",
  "SHETTY",
  "REDDY",
  "JOSHI",
  "NAIR",
  "BOSE",
  "GHOSH",
  "ARORA",
  "MEHTA",
  "SAXENA",
  "PANDEY",
  "DUTTA",
];

/** A squad's backs: n players with different surnames and numbers, the same every time for a team. */
export function squadPrints(code: string, n: number): BackPrint[] {
  let seed = 0;
  for (const ch of code) seed = (seed * 31 + ch.charCodeAt(0)) >>> 0;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const names = [...SURNAMES];
  const out: BackPrint[] = [];
  const used = new Set<number>();
  for (let i = 0; i < n; i++) {
    const k = Math.floor(rnd() * names.length);
    const name = names.splice(k, 1)[0] ?? `PLAYER ${i + 1}`;
    let number = 1 + Math.floor(rnd() * 99);
    while (used.has(number)) number = (number % 99) + 1;
    used.add(number);
    out.push({ name, number });
  }
  return out;
}
