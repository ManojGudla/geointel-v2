import { BATTING, FIELDING, type Kit } from "./human";

/**
 * Teams for Super Chase (17 December 2026: "need to get feel like real
 * game"). You bat for the team you pick, in its colours, against another
 * side in theirs, the way a coloured-clothing match looks on television.
 * Names and colours only: no badges, logos or players.
 */
export interface Team {
  code: string;
  name: string;
  shirt: string;
  shirtDark: string;
  trim: string;
}

export const TEAMS: readonly Team[] = [
  { code: "IND", name: "India", shirt: "#1f5fd1", shirtDark: "#163f8f", trim: "#ff9933" },
  { code: "AUS", name: "Australia", shirt: "#f2c200", shirtDark: "#b38f00", trim: "#00843d" },
  { code: "ENG", name: "England", shirt: "#1d3c8f", shirtDark: "#122860", trim: "#cf142b" },
  { code: "PAK", name: "Pakistan", shirt: "#11804a", shirtDark: "#0a5229", trim: "#ffffff" },
  { code: "SA", name: "South Africa", shirt: "#0b7a52", shirtDark: "#075237", trim: "#ffb612" },
  { code: "NZ", name: "New Zealand", shirt: "#1b1b1f", shirtDark: "#000000", trim: "#9adbe8" },
  { code: "SL", name: "Sri Lanka", shirt: "#173f9e", shirtDark: "#0f2a6b", trim: "#ffbe29" },
  { code: "WI", name: "West Indies", shirt: "#7b1830", shirtDark: "#521020", trim: "#ffc72c" },
  { code: "BAN", name: "Bangladesh", shirt: "#0a6b4e", shirtDark: "#064734", trim: "#f42a41" },
  { code: "AFG", name: "Afghanistan", shirt: "#1a4fa0", shirtDark: "#11356b", trim: "#d32011" },
];

export const DEFAULT_TEAM = "IND";

export function teamByCode(code: string | null | undefined): Team {
  return TEAMS.find((t) => t.code === code) ?? TEAMS[0]!;
}

/** The side you chase against: never your own, and a different one from match to match. */
export function opponentFor(code: string, seed: number): Team {
  const others = TEAMS.filter((t) => t.code !== code);
  return others[Math.abs(Math.floor(seed)) % others.length]!;
}

/** Your batter, in your team's colours. */
export function battingKit(team: Team): Kit {
  return { ...BATTING, shirt: team.shirt, shirtDark: team.shirtDark, trousers: team.shirt, trousersDark: team.shirtDark, trim: team.trim };
}

/** Their bowler and fielders, in theirs. */
export function fieldingKit(team: Team): Kit {
  return {
    ...FIELDING,
    shirt: team.shirt,
    shirtDark: team.shirtDark,
    trousers: team.shirt,
    trousersDark: team.shirtDark,
    trim: team.trim,
    capColour: team.shirtDark,
  };
}

const TEAM_KEY = "manowj.cricket.team.v1";
const DIFFICULTY_KEY = "manowj.cricket.difficulty.v1";

/** The team picked last time on this device, or null. Storage can be blocked; that is never an error. */
export function savedTeam(): string | null {
  try {
    const code = localStorage.getItem(TEAM_KEY);
    return code && TEAMS.some((t) => t.code === code) ? code : null;
  } catch {
    return null;
  }
}

export function saveTeam(code: string): void {
  try {
    localStorage.setItem(TEAM_KEY, code);
  } catch {
    /* private mode: the choice lasts for this visit only */
  }
}

/** The difficulty picked last time on this device, or null: a first match starts on Easy. */
export function savedDifficulty<T extends string>(allowed: readonly T[]): T | null {
  try {
    const level = localStorage.getItem(DIFFICULTY_KEY);
    return level && (allowed as readonly string[]).includes(level) ? (level as T) : null;
  } catch {
    return null;
  }
}

export function saveDifficulty(level: string): void {
  try {
    localStorage.setItem(DIFFICULTY_KEY, level);
  } catch {
    /* as above */
  }
}

const GRAPHICS_KEY = "manowj.cricket.graphics.v1";

/** "3d" (the default) or "2d", the simple view, as picked last time on this device. */
export type Graphics = "3d" | "2d";

export function savedGraphics(): Graphics {
  try {
    return localStorage.getItem(GRAPHICS_KEY) === "2d" ? "2d" : "3d";
  } catch {
    return "3d";
  }
}

export function saveGraphics(g: Graphics): void {
  try {
    localStorage.setItem(GRAPHICS_KEY, g);
  } catch {
    /* as above */
  }
}
