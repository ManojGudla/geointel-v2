import type { RouteMode } from "@/types/intel";

/**
 * "How far is Golconda Fort from here?", "directions to Hitech City", "how
 * do I get to Salar Jung Museum", "distance between Koti and Charminar".
 *
 * Reported 17 December 2026 ("ask manowj … need to be accurate … if any
 * location suggest means need to get the directions"): Ask maNOWj answered
 * "I do not have data for Golconda Fort, as it is outside the area currently
 * selected", and "how far is Charminar from Golconda Fort" moved the map to
 * Golconda Fort and asked the AI "how far is Charminar from". The app can
 * find both places and measure the route itself, so it now does, with no AI.
 */
export interface DistanceQuestion {
  /** Where to go, as typed. */
  to: string;
  /** Where from, as typed; null for "here" (the selected place). */
  from: string | null;
  /** "from me", "from my location": the person's own position. */
  fromMe: boolean;
  mode: RouteMode;
}

const HERE = /^(?:here|this place|this location|this point|this spot|the selected place|there|it|that|this)$/i;
/** Parts of the app, not places: "how do I get to the 3D view", "directions not working". */
const NOT_A_PLACE = /\b(?:work(?:s|ing)?|broken|issue|problem|feature|button|panel|tab|option|settings?|help|view|mode|layers?|page|screen|menu|app|website|site|chat|nearest|closest)\b/i;
const ME = /^(?:me|my location|my current location|my position|where i am|current location|my place|my home)$/i;

/** "the", "please" and the question mark around a place name. */
function cleanPlace(text: string): string {
  return text
    .replace(/[?.!]+$/g, "")
    .replace(/\b(?:please|pls|plz|now|today|by (?:car|road|bike|cycle|bicycle|foot|walk(?:ing)?)|on foot|walking|driving)\b/gi, " ")
    .replace(/\s+/g, " ")
    .replace(/^(?:the)\s+/i, "")
    .trim();
}

function modeOf(question: string): RouteMode {
  if (/\b(?:walk|walking|on foot|by foot)\b/i.test(question)) return "walk";
  if (/\b(?:bike|cycle|cycling|bicycle)\b/i.test(question)) return "bike";
  return "car";
}

/** Splits "X from Y" into its two ends; Y may be "here" or "me". */
function withOrigin(target: string, origin: string | undefined, question: string): DistanceQuestion | null {
  const to = cleanPlace(target);
  const fromText = origin ? cleanPlace(origin) : "";
  if (!to || to.length < 2 || HERE.test(to) || ME.test(to) || NOT_A_PLACE.test(to)) return null;
  // A distance is not a place: "how far is 5 km" is not a trip.
  if (/^\d+(?:\.\d+)?\s*(?:km|m|mi|miles?|kilomet(?:er|re)s?)?$/i.test(to)) return null;
  const fromMe = ME.test(fromText);
  const from = !fromText || HERE.test(fromText) || fromMe ? null : fromText;
  return { to, from, fromMe, mode: modeOf(question) };
}

const PATTERNS: Array<{ re: RegExp; read: (m: RegExpExecArray) => [to: string, from?: string] }> = [
  // How far is X (from Y) · how far away is X · how far is it to X (from Y)
  { re: /^how far(?: away)? (?:is|are)(?: it)?(?: to)? (.+?)(?: from (.+))?$/i, read: (m) => [m[1]!, m[2]] },
  // How far (from Y) to X
  { re: /^how far (?:from (.+?) )?to (.+)$/i, read: (m) => [m[2]!, m[1]] },
  // Distance between X and Y
  { re: /^(?:what(?:'?s| is) the )?distance between (.+?) and (.+)$/i, read: (m) => [m[2]!, m[1]] },
  // Distance (from Y) to X · distance to X from Y
  { re: /^(?:what(?:'?s| is) the )?distance (?:from (.+?) )?to (.+?)(?: from (.+))?$/i, read: (m) => [m[2]!, m[3] ?? m[1]] },
  // How do I get / go / reach (to) X (from Y) · how can I reach X
  { re: /^how (?:do|can|should|would) (?:i|we|you) (?:get|go|reach|travel|drive|walk) (?:to )?(.+?)(?: from (.+))?$/i, read: (m) => [m[1]!, m[2]] },
  // How to get / go / reach (to) X (from Y)
  { re: /^how to (?:get|go|reach|travel) (?:to )?(.+?)(?: from (.+))?$/i, read: (m) => [m[1]!, m[2]] },
  // How long (does it take) to get / reach / drive / walk (to) X (from Y)
  {
    re: /^how (?:long|much time)(?: (?:does|will) it take| is it| will i take)? (?:to )?(?:get|go|reach|drive|walk|travel|cycle)(?: to)? (.+?)(?: from (.+))?$/i,
    read: (m) => [m[1]!, m[2]],
  },
  // Directions / route / way / navigate / take me (to) X (from Y)
  { re: /^(?:get |show |give )?(?:me )?(?:the )?(?:directions?|route|way|navigation|navigate|take me) (?:to )?(.+?)(?: from (.+))?$/i, read: (m) => [m[1]!, m[2]] },
  // Telugu and Hindi, the way they are typed in English letters: "Golconda ki route", "Golconda kitna door hai", "Golconda entha dooram"
  { re: /^(.+?) (?:ki|ku|ko|ke liye) (?:route|directions?|way|daari|dari)$/i, read: (m) => [m[1]!] },
  { re: /^(.+?) (?:kitna|kitni|kitne) (?:door|dur|doori)(?: hai)?$/i, read: (m) => [m[1]!] },
  { re: /^(.+?) (?:entha|enta|enni) (?:dooram|duram|kilometers?|km)(?: undi)?$/i, read: (m) => [m[1]!] },
];

/** A question about how far, or how to get to, a named place; null for anything else. */
export function parseDistanceQuestion(question: string): DistanceQuestion | null {
  const text = question
    .trim()
    .replace(/\s+/g, " ")
    .replace(/^(?:hey|hi|hello|ok|okay|so|and|also|please|pls|can you tell me|tell me|could you tell me)[,\s]+/i, "")
    .replace(/[?.!]+$/g, "")
    .trim();
  if (!text) return null;
  for (const { re, read } of PATTERNS) {
    const m = re.exec(text);
    if (!m) continue;
    const [to, from] = read(m);
    const found = withOrigin(to, from, question);
    if (found) return found;
  }
  return null;
}
