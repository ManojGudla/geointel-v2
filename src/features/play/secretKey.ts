import { usePlayStore } from "./progress/playStore";
import { ACHIEVEMENTS as CRICKET_ACHIEVEMENTS, RECORDS_KEY as CRICKET_RECORDS_KEY } from "./games/cricket/achievementList";

/**
 * The secret key (20 December 2026: "Dont lock anything if you are going
 * lock i need secret key to unlock all").
 *
 * Nothing in maNOWj PLAY is locked: every game, and in Cricket Arena every
 * team, mode, length of match, level, ground and setting, is open from the
 * first visit. The only things that start "not yet" are the achievements,
 * badges for things done. The key marks every one of them done, in the
 * maNOWj PLAY profile and in Cricket Arena's records.
 *
 * The key itself is not written here, nor anywhere in this public
 * repository: only its fingerprint is, so it stays a secret for the person
 * it was given to. Typed in any case; spaces don't matter. It is a game's
 * cheat code, not a password: it guards nothing.
 */

/** A 53-bit string fingerprint (cyrb53), written in base 36. */
export function keyFingerprint(text: string): string {
  const s = text.replace(/\s+/g, "").toUpperCase();
  let h1 = 0xdeadbeef ^ 2026;
  let h2 = 0x41c6ce57 ^ 2026;
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/** The fingerprint of the key that was given to the site's owner. */
const KEY_FINGERPRINT = "16zysta0jgz";

/** The longest key worth checking a run of typed letters for. */
export const LONGEST_KEY = 16;

export function isSecretKey(text: string, fingerprint: string = KEY_FINGERPRINT): boolean {
  const s = text.replace(/\s+/g, "");
  return s.length > 0 && s.length <= LONGEST_KEY && keyFingerprint(s) === fingerprint;
}

/** Whether the letters typed so far end with the key (for typing it anywhere in a game). */
export function endsWithSecretKey(typed: string, fingerprint: string = KEY_FINGERPRINT): boolean {
  for (let n = 1; n <= Math.min(LONGEST_KEY, typed.length); n++) if (isSecretKey(typed.slice(-n), fingerprint)) return true;
  return false;
}

/** Cricket Arena's achievements, straight into its saved records (made if there are none yet). Returns how many were new. */
function unlockCricket(at: number): number {
  try {
    const raw = localStorage.getItem(CRICKET_RECORDS_KEY);
    let base: { v: 1; matches: unknown[]; players: Record<string, unknown>; achievements: Record<string, number> };
    if (raw) {
      const parsed = JSON.parse(raw) as { v?: unknown; achievements?: unknown } | null;
      // Records from another version, or not records at all: left as they are.
      if (!parsed || parsed.v !== 1) return 0;
      base = parsed as typeof base;
    } else base = { v: 1, matches: [], players: {}, achievements: {} };
    const achievements = { ...(base.achievements && typeof base.achievements === "object" ? base.achievements : {}) };
    let fresh = 0;
    for (const a of CRICKET_ACHIEVEMENTS) {
      if (!achievements[a.id]) {
        achievements[a.id] = at;
        fresh++;
      }
    }
    if (fresh > 0) localStorage.setItem(CRICKET_RECORDS_KEY, JSON.stringify({ ...base, achievements }));
    return fresh;
  } catch {
    // Storage blocked or full: the PLAY profile's are still unlocked for this visit.
    return 0;
  }
}

/** Every achievement marked done, everywhere in maNOWj PLAY. Returns how many were not done before. */
export function unlockEverything(at = Date.now()): number {
  const hub = usePlayStore.getState().unlockAll();
  return hub.length + unlockCricket(at);
}
