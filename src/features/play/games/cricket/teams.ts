import { BATTING, FIELDING, type JerseyStyle, type Kit } from "./human";

/**
 * Teams for Super Chase (17 December 2026: "need to get feel like real
 * game"; 19 December: "it should look like IPL teams and real jersey").
 *
 * Two groups. The maNOWj T20 League is eight city sides of our own: their
 * own names, badges and patterned kits, the way a franchise league looks on
 * television. They are deliberately not the IPL's: its team names, logos,
 * jerseys, sponsors and players belong to the BCCI, the franchises and the
 * players, and only licensed games may show them. And the national sides,
 * in their colours. You bat for the team you pick against another side
 * from the same group.
 */
export type JerseyPattern = "waves" | "pinstripe" | "diagonal" | "sash" | "hexes" | "chevrons" | "gradient" | "diamonds";
export type BadgeIcon = "pearl" | "wave" | "drop" | "comet" | "chip" | "cyclone" | "kite" | "gem" | "star";

export interface Team {
  code: string;
  name: string;
  shirt: string;
  shirtDark: string;
  trim: string;
  /** League sides; national sides are not. */
  league?: boolean;
  /** Across the chest. */
  wordmark?: string;
  pattern?: JerseyPattern;
  badge?: BadgeIcon;
}

export const LEAGUE_NAME = "maNOWj T20 League";

export const LEAGUE_TEAMS: readonly Team[] = [
  { code: "HYD", name: "Hyderabad Pearls", shirt: "#0f8b8d", shirtDark: "#0a5e60", trim: "#f2c14e", league: true, wordmark: "PEARLS", pattern: "pinstripe", badge: "pearl" },
  { code: "VIZ", name: "Vizag Tides", shirt: "#0b3d91", shirtDark: "#082a63", trim: "#ff6f59", league: true, wordmark: "TIDES", pattern: "waves", badge: "wave" },
  { code: "MUM", name: "Mumbai Monsoons", shirt: "#2e7d5b", shirtDark: "#1d5a40", trim: "#d9e2e8", league: true, wordmark: "MONSOONS", pattern: "diagonal", badge: "drop" },
  { code: "DEL", name: "Delhi Comets", shirt: "#3b2c85", shirtDark: "#271d5c", trim: "#b5e61d", league: true, wordmark: "COMETS", pattern: "sash", badge: "comet" },
  { code: "BLR", name: "Bengaluru Bytes", shirt: "#08a4c4", shirtDark: "#056f86", trim: "#111827", league: true, wordmark: "BYTES", pattern: "hexes", badge: "chip" },
  { code: "CHE", name: "Chennai Cyclones", shirt: "#7a1f2b", shirtDark: "#521520", trim: "#f4e3c1", league: true, wordmark: "CYCLONES", pattern: "chevrons", badge: "cyclone" },
  { code: "KOL", name: "Kolkata Kites", shirt: "#d9641e", shirtDark: "#9c4512", trim: "#1b3a5c", league: true, wordmark: "KITES", pattern: "gradient", badge: "kite" },
  { code: "JAI", name: "Jaipur Jewels", shirt: "#a31d3f", shirtDark: "#6f1229", trim: "#f5c542", league: true, wordmark: "JEWELS", pattern: "diamonds", badge: "gem" },
];

export const NATIONAL_TEAMS: readonly Team[] = [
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

/** Every side, league first. */
export const TEAMS: readonly Team[] = [...LEAGUE_TEAMS, ...NATIONAL_TEAMS];

/** The home side, for someone who has not picked one yet. */
export const DEFAULT_TEAM = "HYD";

export function teamByCode(code: string | null | undefined): Team {
  return TEAMS.find((t) => t.code === code) ?? TEAMS[0]!;
}

/** The side you chase against: from the same group (league or nations), never your own, and different from match to match. */
export function opponentFor(code: string, seed: number): Team {
  const mine = teamByCode(code);
  const pool = mine.league ? LEAGUE_TEAMS : NATIONAL_TEAMS;
  const others = pool.filter((t) => t.code !== mine.code);
  return others[Math.abs(Math.floor(seed)) % others.length]!;
}

/** How a team's shirt is made up, for the 3D view: the pattern, the word across the chest, the badge. */
export function jerseyOf(team: Team): JerseyStyle {
  return {
    pattern: team.pattern ?? "gradient",
    wordmark: team.wordmark ?? team.name.toUpperCase(),
    badge: team.badge ?? "star",
    code: team.code,
  };
}

/** Your batter, in your team's colours. */
export function battingKit(team: Team): Kit {
  return { ...BATTING, shirt: team.shirt, shirtDark: team.shirtDark, trousers: team.shirt, trousersDark: team.shirtDark, trim: team.trim, jersey: jerseyOf(team) };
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
    jersey: jerseyOf(team),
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

const FORMAT_KEY = "manowj.cricket.format.v1";

/** Cricket Arena's last chosen number of overs, if it is one of the formats. */
export function savedFormat<T extends number>(allowed: readonly T[]): T | null {
  try {
    const overs = Number(localStorage.getItem(FORMAT_KEY));
    return (allowed as readonly number[]).includes(overs) ? (overs as T) : null;
  } catch {
    return null;
  }
}

export function saveFormat(overs: number): void {
  try {
    localStorage.setItem(FORMAT_KEY, String(overs));
  } catch {
    /* the choice just isn't remembered */
  }
}

const LIGHTS_KEY = "manowj.cricket.lights.v1";

/** Cricket Arena's stadium: a day match, or a night one under the floodlights. Day the first time. */
export function savedNight(): boolean {
  try {
    return localStorage.getItem(LIGHTS_KEY) === "night";
  } catch {
    return false;
  }
}

export function saveNight(night: boolean): void {
  try {
    localStorage.setItem(LIGHTS_KEY, night ? "night" : "day");
  } catch {
    /* the choice just isn't remembered */
  }
}

const QUALITY_KEY = "manowj.cricket.quality.v1";

/** Cricket Arena's 3D picture quality: Auto (the default), High or Low. */
export function savedQuality(): "auto" | "high" | "low" {
  try {
    const q = localStorage.getItem(QUALITY_KEY);
    return q === "high" || q === "low" ? q : "auto";
  } catch {
    return "auto";
  }
}

export function saveQuality(q: "auto" | "high" | "low"): void {
  try {
    localStorage.setItem(QUALITY_KEY, q);
  } catch {
    /* the choice just isn't remembered */
  }
}

const MODE_KEY = "manowj.cricket.mode.v1";

/** Cricket Arena's way to play: batting (with or without a target), bowling, or both after the toss. */
export function savedMode(): { mode: "bat" | "bowl" | "match"; chase: boolean } {
  try {
    const raw = localStorage.getItem(MODE_KEY) ?? "";
    const [mode, chase] = raw.split(":");
    return { mode: mode === "bat" || mode === "bowl" ? mode : "match", chase: chase !== "set" };
  } catch {
    return { mode: "match", chase: true };
  }
}

export function saveMode(mode: "bat" | "bowl" | "match", chase: boolean): void {
  try {
    localStorage.setItem(MODE_KEY, `${mode}:${chase ? "chase" : "set"}`);
  } catch {
    /* the choice just isn't remembered */
  }
}

/** The overs chosen last time, 2 to 20 (an old "1" comes back as 2). */
export function savedOvers(): number | null {
  try {
    const raw = localStorage.getItem(FORMAT_KEY);
    if (raw === null) return null;
    const overs = Math.round(Number(raw));
    return Number.isFinite(overs) ? Math.min(20, Math.max(2, overs)) : null;
  } catch {
    return null;
  }
}
