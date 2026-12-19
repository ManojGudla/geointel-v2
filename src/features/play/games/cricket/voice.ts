import { usePlayStore } from "../../progress/playStore";

/**
 * Spoken commentary (19 December 2026: "sounds ... like a real" match).
 *
 * The game already writes a commentator's line for every ball. This reads it
 * out with the voices built into the phone or computer (the Web Speech API,
 * speechSynthesis), so there is no download and nothing to fail to load. An
 * Indian English voice is preferred when the device has one.
 *
 * It follows the game's sound switch, and has its own switch (the microphone
 * button) for people who want the crowd but not the talking. A new line cuts
 * off the last one, as a commentator would, rather than queueing behind it.
 */

const KEY = "manowj.cricket.commentary.v1";

/** Commentary is on unless the player has turned it off. */
export function savedCommentary(): boolean {
  try {
    return localStorage.getItem(KEY) !== "off";
  } catch {
    return true;
  }
}

export function saveCommentary(on: boolean): void {
  try {
    localStorage.setItem(KEY, on ? "on" : "off");
  } catch {
    /* private mode: the choice lasts for this visit only */
  }
}

/** True when this browser can speak at all. */
export function canSpeak(): boolean {
  return typeof window !== "undefined" && "speechSynthesis" in window && typeof window.SpeechSynthesisUtterance === "function";
}

type VoiceLike = Pick<SpeechSynthesisVoice, "lang" | "name" | "localService" | "default">;

/** The best voice for cricket commentary: Indian English, then British, then any English. */
export function pickVoice<V extends VoiceLike>(voices: readonly V[]): V | null {
  let best: V | null = null;
  let bestScore = 0;
  for (const v of voices) {
    const lang = v.lang.toLowerCase().replace("_", "-");
    let score = 0;
    if (lang === "en-in") score = 50;
    else if (lang === "en-gb") score = 40;
    else if (lang === "en-au" || lang === "en-za" || lang === "en-nz" || lang === "en-ie") score = 30;
    else if (lang === "en-us") score = 25;
    else if (lang.startsWith("en")) score = 20;
    if (score === 0) continue;
    // The richer network voices (Google's, Microsoft's "Natural" ones) sound far more human.
    if (/natural|neural|google|online/i.test(v.name)) score += 5;
    if (v.default) score += 1;
    if (score > bestScore) {
      best = v;
      bestScore = score;
    }
  }
  return best;
}

/**
 * The line as it should be heard: shouted words ("SIX!") in lower case so
 * they are not spelled out letter by letter, abbreviations expanded, emoji
 * dropped.
 */
export function speakable(text: string): string {
  return text
    .replace(/\p{Extended_Pictographic}\uFE0F?/gu, "")
    .replace(/\bLBW\b/g, "L B W")
    .replace(/\bDRS\b/g, "D R S")
    .replace(/(\d+)\s*km\/h/g, "$1 kilometres per hour")
    .replace(/\b[A-Z]{2,}\b/g, (w) => w.toLowerCase())
    .replace(/\s+/g, " ")
    .trim();
}

/** A shout - a boundary, a wicket - is said a little faster and higher. */
export function isExcited(text: string): boolean {
  return /!|\b(SIX|FOUR|OUT|BOWLED|CAUGHT|HOWZAT)\b/.test(text);
}

let enabled = savedCommentary();

export function setCommentaryOn(on: boolean): void {
  enabled = on;
  saveCommentary(on);
  if (!on) stopSpeaking();
}

export function commentaryOn(): boolean {
  return enabled;
}

function soundOn(): boolean {
  try {
    return usePlayStore.getState().soundEnabled;
  } catch {
    return false;
  }
}

/** Says a commentary line, cutting off any line still being spoken. Does nothing when sound or commentary is off. */
export function speak(text: string): void {
  if (!enabled || !soundOn() || !canSpeak()) return;
  const words = speakable(text);
  if (!words) return;
  try {
    const synth = window.speechSynthesis;
    synth.cancel();
    const u = new window.SpeechSynthesisUtterance(words);
    const voice = pickVoice(synth.getVoices());
    if (voice) u.voice = voice;
    u.lang = voice?.lang ?? "en-IN";
    const excited = isExcited(text);
    u.rate = excited ? 1.1 : 1.02;
    u.pitch = excited ? 1.12 : 1;
    u.volume = 1;
    synth.speak(u);
  } catch {
    /* speech is a bonus; the game never depends on it */
  }
}

/** Stops whatever is being said. */
export function stopSpeaking(): void {
  if (!canSpeak()) return;
  try {
    window.speechSynthesis.cancel();
  } catch {
    /* nothing to stop */
  }
}

/**
 * Phones only let a page speak after a tap. Call this from a tap (starting a
 * match, switching commentary on) so later lines, said between taps, are heard.
 */
export function primeSpeech(): void {
  if (!enabled || !soundOn() || !canSpeak()) return;
  try {
    const u = new window.SpeechSynthesisUtterance(" ");
    u.volume = 0;
    window.speechSynthesis.speak(u);
  } catch {
    /* as above */
  }
}
