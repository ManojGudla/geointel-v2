/**
 * Cricket Arena's settings (20 December 2026: "a settings menu for sound,
 * graphics and controls") and the match conditions (pitch and weather), kept
 * in this browser. The site's own sound switch still mutes everything; these
 * are the finer ones under it.
 */

export interface CricketPrefs {
  /** Bat, ball, stumps, the crowd's roar: one-off sounds. */
  effects: boolean;
  /** The menu's music. */
  music: boolean;
  /** The ground's murmur and dhol between balls. */
  crowd: boolean;
  /** A buzz on a wicket or a boundary, on phones that can. */
  vibration: boolean;
  /** The early / perfect / late bar after each shot (never on Hard). */
  meter: boolean;
  /** The line of keys under the buttons. */
  keyHints: boolean;
  /** The fans' picture after a four, a six, a wicket or a milestone. */
  fanCam: boolean;
}

export const DEFAULT_PREFS: CricketPrefs = { effects: true, music: true, crowd: true, vibration: true, meter: true, keyHints: true, fanCam: true };

const PREFS_KEY = "manowj.cricket.prefs.v1";

function read(): CricketPrefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return { ...DEFAULT_PREFS };
    const v = JSON.parse(raw) as Partial<Record<keyof CricketPrefs, unknown>>;
    const out = { ...DEFAULT_PREFS };
    for (const k of Object.keys(DEFAULT_PREFS) as Array<keyof CricketPrefs>) if (typeof v[k] === "boolean") out[k] = v[k] as boolean;
    return out;
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

let current: CricketPrefs | null = null;

/** The settings now (read once, then kept here for the sound and vibration helpers). */
export function prefs(): CricketPrefs {
  if (!current) current = read();
  return current;
}

export function setPrefs(next: CricketPrefs): void {
  current = { ...next };
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(current));
  } catch {
    /* private mode: the settings last for this visit */
  }
}

// ── Match conditions ──────────────────────────────────────────────────────

/** How the pitch plays (20 December 2026: "different pitch conditions"). */
export type Pitch = "flat" | "green" | "dusty";
/** The sky (20 December 2026: "weather and stadium variations"). */
export type Weather = "clear" | "cloudy" | "hazy";

export const PITCHES: readonly Pitch[] = ["flat", "green", "dusty"];
export const WEATHERS: readonly Weather[] = ["clear", "cloudy", "hazy"];

export const PITCH_LABEL: Record<Pitch, string> = { flat: "Flat", green: "Green", dusty: "Dusty" };
export const PITCH_NOTE: Record<Pitch, string> = {
  flat: "A batter's pitch: true bounce, the ball comes on to the bat.",
  green: "Grass on it: the quicks get a little extra pace and bounce.",
  dusty: "Dry and cracked: the spinners turn it, and it grips.",
};
export const WEATHER_LABEL: Record<Weather, string> = { clear: "Clear", cloudy: "Overcast", hazy: "Hazy" };
export const WEATHER_NOTE: Record<Weather, string> = {
  clear: "Blue sky. Nothing in the air.",
  cloudy: "Low cloud: the medium-pacers find a little more movement.",
  hazy: "A warm haze over the ground: the light is softer.",
};

/** The stadium (21 December 2026: "weather and stadium variations"). Our own grounds, no real ones. */
export type Ground = "bowl" | "oval" | "fort";
export const GROUNDS: readonly Ground[] = ["bowl", "oval", "fort"];
export const GROUND_LABEL: Record<Ground, string> = { bowl: "Pearl Bowl", oval: "Harbour Oval", fort: "Fort Ground" };
export const GROUND_NOTE: Record<Ground, string> = {
  bowl: "A big two-tier bowl under a roof, with floodlights at four corners.",
  oval: "An open ground by the sea: one sandstone tier, then the sky.",
  fort: "An old ground: terracotta stands under a cream roof.",
};

export interface Conditions {
  pitch: Pitch | "random";
  weather: Weather | "random";
  /** Older saved settings have none: any stadium. */
  ground?: Ground | "random";
}

const CONDITIONS_KEY = "manowj.cricket.conditions.v1";

export function savedConditions(): Conditions {
  try {
    const v = JSON.parse(localStorage.getItem(CONDITIONS_KEY) ?? "null") as Partial<Conditions> | null;
    const pitch = v && (v.pitch === "random" || PITCHES.includes(v.pitch as Pitch)) ? (v.pitch as Conditions["pitch"]) : "random";
    const weather = v && (v.weather === "random" || WEATHERS.includes(v.weather as Weather)) ? (v.weather as Conditions["weather"]) : "random";
    const ground = v && GROUNDS.includes(v.ground as Ground) ? (v.ground as Ground) : "random";
    return { pitch, weather, ground };
  } catch {
    return { pitch: "random", weather: "random", ground: "random" };
  }
}

export function saveConditions(c: Conditions): void {
  try {
    localStorage.setItem(CONDITIONS_KEY, JSON.stringify(c));
  } catch {
    /* kept for this visit only */
  }
}

/** The day's actual conditions: a "random" choice settled by the match's seed, so a resumed match keeps them. */
export function settleConditions(c: Conditions, seed: number): { pitch: Pitch; weather: Weather; ground: Ground } {
  const n = Math.abs(Math.floor(seed));
  return {
    pitch: c.pitch === "random" ? PITCHES[n % PITCHES.length]! : c.pitch,
    weather: c.weather === "random" ? WEATHERS[Math.floor(n / 7) % WEATHERS.length]! : c.weather,
    ground: !c.ground || c.ground === "random" ? GROUNDS[Math.floor(n / 23) % GROUNDS.length]! : c.ground,
  };
}
