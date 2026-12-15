import { parseCoordinatePair, type CoordinatePair } from "@/features/search/coordinateSearch";
import { findPlusCode } from "@/features/search/plusCode";
import { looseMapCommand, parseDistanceMeters, parseMapCommand, type MapCommand } from "./mapCommands";

/**
 * Finds the place a question to Ask maNOWj is about, when the question says
 * where (14 December 2026, asked for by the owner: "if I ask about anything
 * by using address or coordinates or with any type it need to provide
 * answer").
 *
 * Until then Ask maNOWj only knew the place selected on the map. "Hospitals
 * near Charminar" was answered about whatever was selected, or about
 * nothing; "17.385, 78.4867" was a string of numbers.
 *
 * Read here, in the browser, without any AI: the map has to move to the
 * place anyway, and the same search the search box uses finds it. In order:
 *
 *  1. Coordinates anywhere in the question: Google Maps links (…/@17.38,78.48
 *     and ?q=17.38,78.48), geo: links, "lat 17.38 lon 78.48", signed
 *     decimals, decimals with N/S/E/W, and degrees-minutes-seconds.
 *  2. A Plus Code (Google's "CF7Q+2V Hyderabad"), looked up by the server.
 *  3. The person's own position: "near me", "my location", Telugu "naa
 *     daggara", Hindi "mere paas".
 *  4. A place name or address: after near, around, in, at, close to... ("in
 *     Ameerpet"), before Telugu daggara/lo and Hindi ke paas/mein
 *     ("Ameerpet lo"), as the subject of "where is…", "tell me about…", "is
 *     … safe", or a question that is nothing but an address.
 *
 * A phrase that names no place ("in 2 km", "near here", "in this area", "at
 * night") is left alone, so the selected place still answers it.
 */

export type PlaceInQuestion =
  | { kind: "coordinates"; point: CoordinatePair; text: string }
  | { kind: "plus-code"; query: string; text: string }
  | { kind: "my-location"; text: string }
  /** `strong`: named after a word like "near" or "in", so not finding it is worth saying. */
  | { kind: "place"; query: string; text: string; strong: boolean };

const inRange = (lat: number, lon: number): CoordinatePair | null =>
  Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && !(lat === 0 && lon === 0) ? { lat, lon } : null;

/** Coordinates written anywhere in a question, and the text that wrote them. */
export function findCoordinates(question: string): { point: CoordinatePair; text: string } | null {
  // A link: take the whole link out of the question, read the point from it.
  for (const link of question.match(/(?:https?:\/\/|geo:)\S+/gi) ?? []) {
    const decoded = (() => {
      try {
        return decodeURIComponent(link);
      } catch {
        return link;
      }
    })();
    const m =
      /@(-?\d{1,2}(?:\.\d+)?),\s*(-?\d{1,3}(?:\.\d+)?)/.exec(decoded) ??
      /[?&](?:q|query|ll|sll|center|destination|daddr|saddr|mlat)=(-?\d{1,2}(?:\.\d+)?)(?:,|&mlon=)\s*(-?\d{1,3}(?:\.\d+)?)/i.exec(decoded) ??
      /^geo:(-?\d{1,2}(?:\.\d+)?),(-?\d{1,3}(?:\.\d+)?)/i.exec(decoded) ??
      /#map=\d+(?:\.\d+)?\/(-?\d{1,2}(?:\.\d+)?)\/(-?\d{1,3}(?:\.\d+)?)/.exec(decoded);
    const point = m ? inRange(Number(m[1]), Number(m[2])) : null;
    if (point) return { point, text: link };
  }

  // "lat 17.385 lon 78.4867", "latitude: 17.38, longitude: 78.48", "lat=17.38&lng=78.48".
  const labelled = /\blat(?:itude)?\s*[:=]?\s*(-?\d{1,2}(?:\.\d+)?)\s*°?\s*[,;&/]?\s*(?:lon|lng|long|longitude)\s*[:=]?\s*(-?\d{1,3}(?:\.\d+)?)\s*°?/i.exec(question);
  if (labelled) {
    const point = inRange(Number(labelled[1]), Number(labelled[2]));
    if (point) return { point, text: labelled[0] };
  }

  // Degrees, minutes and seconds: 17°23'06.2"N 78°29'12.0"E.
  const dms =
    /(?:[NS]\s*)?\d{1,2}\s*[°ºd]\s*\d{1,2}(?:\.\d+)?\s*['′’m]\s*(?:\d{1,2}(?:\.\d+)?\s*["″”s]?\s*)?(?:[NS]\b)?[,;\s]*(?:[EW]\s*)?\d{1,3}\s*[°ºd]\s*\d{1,2}(?:\.\d+)?\s*['′’m]\s*(?:\d{1,2}(?:\.\d+)?\s*["″”s]?\s*)?(?:[EW]\b)?/i.exec(question);
  if (dms) {
    const point = parseCoordinatePair(dms[0]);
    if (point) return { point, text: dms[0].trim() };
  }

  // Decimals with N/S/E/W: 17.385° N, 78.4867° E · N 17.38 E 78.48.
  const hemisphere = /(?:\b[NS]\s*)?\d{1,2}(?:\.\d+)?\s*°?\s*(?:[NS]\b)?\s*[,;\s]\s*(?:\b[EW]\s*)?\d{1,3}(?:\.\d+)?\s*°?\s*(?:[EW]\b)?/gi;
  for (const m of question.matchAll(hemisphere)) {
    if (!/[NSEW]/i.test(m[0].replace(/\d|\.|°|,|;|\s/g, ""))) continue;
    const point = parseCoordinatePair(m[0]);
    if (point) return { point, text: m[0].trim() };
  }

  // Signed decimals, each with at least two decimal places so "1.5 km, 2 km" is never read as a point;
  // with one, only when a comma joins them and no unit follows ("17.4,78.5", not "1.5, 2.5 km").
  const decimal =
    /(?:^|[^\d.\-])(-?\d{1,2}\.\d{2,})\s*°?\s*[,\s/]\s*(-?\d{1,3}\.\d{2,})(?![\d.])/.exec(question) ??
    /(?:^|[^\d.\-])(-?\d{1,2}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)(?![\d.])(?!\s*(?:km|kms|kilomet|m\b|meters?|metres?|mi\b|miles?|%))/i.exec(question);
  if (decimal) {
    const point = inRange(Number(decimal[1]), Number(decimal[2]));
    if (point) return { point, text: decimal[0].replace(/^[^\d-]/, "").trim() };
  }
  return null;
}

const MY_LOCATION =
  /\b(?:near(?:by)? (?:to )?me|around me|close to me|next to me|near my (?:location|place|house|home|room|office)|(?:my|current|present) (?:current )?location|where i am(?: now)?|where i'm(?: now)?|where am i(?: now| right now)?|my area|naa daggara|naaku daggara|na daggara|mere paas|mere aas ?paas|mere nazdeek)\b/i;

/** Words that point at the selected place or say nothing about where: never looked up. */
const NOT_A_PLACE =
  /^(?:here|there|this|that|it|me|us|you|them|him|her|nearby|near ?by|around|close|map|the map|this map|area|this area|the area|that area|my area|place|this place|the place|that place|location|this location|the location|spot|this spot|point|this point|site|this site|building|this building|locality|this locality|neighbou?rhood|this neighbou?rhood|the neighbou?rhood|city|this city|the city|town|this town|the town|today|tomorrow|now|right now|tonight|night|the night|morning|the morning|evening|the evening|afternoon|weekend|the weekend|future|the future|general|total|detail|details|short|brief|english|telugu|hindi|tamil|numbers?|percent|kids|children|family|families|students|people|living|rent|sale|investment|business|budget|summer|winter|monsoon|rain|the rain|traffic|it all|all|everything|anything|something|future)$/i;

/**
 * Ends a place phrase: distances, times and filler after a place name.
 * " in " and " at " do not end it: "bus stand in Kukatpally" is one place,
 * looked up as "bus stand, Kukatpally".
 */
const PHRASE_END =
  /\s+(?:within|during|right now|now|today|tonight|tomorrow|yesterday|this (?:week|weekend|month|year|morning|evening|afternoon)|at night|in the (?:morning|evening|night|afternoon)|please|pls|plz|ah|aa|ra|anna|bro|sir|safe|for (?:living|kids|families|rent|sale|investment|business|students)|per|with (?:my|our|family|kids|friends)|(?:in|under|for|by|upto|up to)\s+\d[\w.]*|in (?:telugu|hindi|english|tamil|urdu|kannada|malayalam|marathi|bengali|short|brief|detail|details|simple words|points|one line))\b.*$|,\s*(?:is|are|was|what|whats|how|which|where|when|why|can|could|should|will|would|do|does|tell|show|any)\b.*$|\s*[?!]+.*$|\.\s.*$|\.$|\s+\d+(?:\.\d+)?\s*(?:km|kms|kilomet(?:er|re)s?|m|meters?|metres?|mi|miles?)\b.*$/i;

const KIND =
  "(?:(?:the|a|an|some|any|all|good|best|nearest|closest|cheap|famous|top|popular|\\d+)\\s+)*(?:hospitals?|clinics?|schools?|colleges?|restaurants?|caf[eé]s?|coffee shops?|hotels?|shops?|stores?|markets?|supermarkets?|malls?|parks?|gardens?|banks?|atms?|petrol (?:pumps?|bunks?|stations?)|gas stations?|fuel stations?|pharmacies|pharmacy|medical (?:shops?|stores?)|police(?: stations?)?|bus stops?|metro(?: stations?)?|train stations?|railway stations?|stations?|temples?|mosques?|churches?|places?|things?|spots?)";
/** Kinds of place a question can ask for; a phrase that is only these names no place ("near hospitals", "hospitals & clinics"). */
const ONLY_KINDS = new RegExp(`^${KIND}(?:\\s*(?:,|&|\\band\\b|\\bor\\b|/)\\s*${KIND})*$`, "i");

const QUOTES = /^["'“”‘’(]+|["'“”‘’),.;:!?]+$/g;

function cleanPhrase(raw: string): string {
  let phrase = raw.trim().replace(QUOTES, "");
  phrase = phrase.replace(PHRASE_END, "").trim();
  phrase = phrase.replace(/^(?:the)\s+/i, "").replace(/\s+/g, " ");
  return phrase.replace(QUOTES, "").replace(/[,.;:]+$/g, "").trim();
}

/** Topics, not places: "what is the weather like in…" names a topic before it names the place. */
const TOPICS =
  /^(?:(?:the|its|it's|this|that)\s+)?(?:weather|temperature|climate|traffic|rent|rents|price|prices|cost|costs|population|crime|safety|air|air quality|pollution|aqi|water|electricity|power|internet|food|life|nightlife|infrastructure|connectivity|transport|commute|news|history|area|locality|neighbou?rhood|property|land|soil|elevation|time|distance|route|way|road)$/i;
/** The app, its maker and the people the built-in help knows: never a place to look up. */
const NOT_LOOKED_UP =
  /\b(?:manoj|manowj|geointel|sreeja|seema|amruta|amrutha|claude|chatgpt|gemini|openai|openstreetmap|osm|overpass|nominatim|openfreemap|wikipedia|wikidata|google|apple maps|bing)\b/i;
/**
 * The people Ask maNOWj answers about (api/_lib/manojPeople.ts), typed on
 * their own: "Nagula Mahesh" is a person to ask the server about, not a
 * place to look up. Only the whole phrase, so "Mahesh Nagar" is still a place.
 */
const PEOPLE_NAMES =
  /^(?:(?:shaik|shaikh|sheikh)\s+)?(?:dileep|dilip)$|^(?:nagula\s+)?mahesh$|^kiran(?:\s+(?:penkay|penke|penkey))?$|^(?:akhila|akila|bhavya|anitha|anita|sailaja|shailaja|chandan|pramod|pramodh|sandeep|sandip|vali|wali|varun|vinay|quddus|kuddus|shaheen|shahin|sreeja|srija|seema|amruta|amrutha)$/i;

/** The app's own features and words: "show me 3D buildings", "explain the property score". */
const APP_WORDS =
  /\b(?:3d|2d|layers?|satellite|directions?|routes?|report|scores?|analysis|analy[sz]e|dashboard|settings?|theme|dark mode|light mode|features?|app|apps|website|web ?site|page|panel|button|tab|chat|chatbot|bot|ai|model|data|sources?|evidence|suitability|buffer|heat ?map|legend|labels?|terrain|compass|tour|login|account|api|code|github|vercel|bug|error|issue|answer|question|yourself|feature|option|options|search|results?|list|screen)\b/i;

function plausible(phrase: string): boolean {
  if (phrase.length < 2 || phrase.length > 120) return false;
  if (!/\p{L}/u.test(phrase)) return false;
  if (NOT_A_PLACE.test(phrase) || TOPICS.test(phrase) || ONLY_KINDS.test(phrase) || NOT_LOOKED_UP.test(phrase) || APP_WORDS.test(phrase)) return false;
  if (PEOPLE_NAMES.test(phrase)) return false;
  // A phrase that starts with a preposition is the end of a sentence, not a name ("on the map", "for me").
  if (/^(?:on|in|at|to|for|of|by|with|from|into|onto|me|my|your|our|their)\b/i.test(phrase) || /^it\b/.test(phrase)) return false;
  // A distance: "in 2 km".
  if (/^\d+(?:\.\d+)?\s*(?:km|kms|kilomet(?:er|re)s?|m|meters?|metres?|mi|miles?)\b/i.test(phrase)) return false;
  return true;
}

/** "bus stand in Kukatpally" -> "bus stand, Kukatpally": how the geocoder reads it best. */
const asQuery = (phrase: string) => phrase.replace(/\s+(?:in|at|near)\s+/gi, ", ");

/** English: the place follows the word that locates it. */
const LOCATING_WORDS = /\b(?:near(?:by)?(?: to)?|nearest to|closest to|close to|next to|around|beside|opposite(?: to)?|behind|in front of|in|at|from)\s+/gi;
/** Telugu and Hindi: the place comes first ("Ameerpet lo", "Charminar daggara", "Banjara Hills ke paas"). */
// Not Hindi "me": English "tell me", "show me" would read as places.
const PLACE_FIRST = /^(.+?)\s+(?:daggara|dagara|daggira|daggarlo|daggaralo|pakkana|pakka|chuttu|chuttupakkala|lo|loni|ke paas|ke pass|ke nazdeek|ke nazdik|ke aas ?paas|paas|mein)\b/i;
/** The place as the subject: "where is X", "tell me about X", "is X safe". */
const SUBJECT_PATTERNS: Array<{ pattern: RegExp; nameLike?: boolean }> = [
  { pattern: /\b(?:where is|where's|wheres|where are|tell me about|tell about|take me to|go to|zoom to|fly to|locate)\s+(.+)$/i },
  { pattern: /\b(?:weather|temperature|population|pin ?code|pincode|map|address|history|area)\s+(?:of|for)\s+(.+)$/i },
  {
    pattern:
      /^(?:is|are|how is|how's|hows|how are|what is|what's|whats)\s+(.+?)\s+(?:safe|good|expensive|cheap|costly|residential|commercial|crowded|busy|like|famous|known|popular|nice|developing|flooding|for living|to live|a good|an? (?:residential|commercial))\b/i,
  },
  // These also take things that are not places ("show me 3D buildings", "explain the score"): only a name or an address.
  { pattern: /\b(?:what about|how about|info(?:rmation)? (?:about|on)|details (?:of|about)|describe|explain|show me|find)\s+(.+)$/i, nameLike: true },
];
/** Written like a name ("Banjara Hills", "IKEA") or an address. */
const nameLike = (phrase: string) => /(?:^|\s)\p{Lu}/u.test(phrase) || looksLikeAddress(phrase);

/** Words that mark text typed as an address, when a question is nothing but that. */
const ADDRESS_WORDS =
  /\b(?:road|rd|street|st|nagar|colony|hills|layout|sector|phase|block|lane|marg|circle|chowk|junction|x ?roads|cross ?roads|metro|station|bus stand|mandal|district|village|apartments?|apts|towers?|plot|flat|house|h\.? ?no|door no|temple|mosque|masjid|church|fort|lake|mall|market|bazaa?r|gate|bridge|airport|university|college|hospital|pet|peta|guda|pally|palli|abad|puram|nagaram|halli|wadi|gunj|ganj|pur|garh|kota)\b/i;
const CHAT_WORDS =
  /^(?:ok|okay|k|kk|yes|yeah|yep|no|nope|cool|nice|great|good|super|wow|hmm+|lol|haha|sure|fine|thanks|thank you(?: so much| very much)?|thx|bye|good ?bye|hi|hello|hey|hii+|good (?:morning|afternoon|evening|night)|namaste|namaskaram|namaskar|welcome|sorry|help|menu|settings|about|contact|home|login|logout|test|testing|demo|start|stop|continue|next|again|more|done)(?:\s+(?:there|all|everyone|bro|anna|sir|madam))?$/i;

/** Text typed as an address: a number, a comma, or a word like Road, Nagar, Colony. */
export function looksLikeAddress(text: string): boolean {
  return /\d/.test(text) || text.includes(",") || ADDRESS_WORDS.test(text);
}
const QUESTION_WORDS = /\b(?:what|whats|how|why|when|which|who|whom|whose|is|are|was|were|do|does|did|can|could|should|would|will|tell|show|list|give|find|any|there|nearby|near|around|within|nearest|closest|best|good|bad)\b/i;

export function findPlaceInQuestion(question: string): PlaceInQuestion | null {
  const q = question.trim();
  if (!q) return null;

  const coordinates = findCoordinates(q);
  if (coordinates) return { kind: "coordinates", ...coordinates };

  const plus = findPlusCode(q);
  if (plus) {
    // The words after the code locate a short one ("CF7Q+2V Hyderabad"); question words around it do not.
    const start = q.toUpperCase().indexOf(plus.code);
    const after = q.slice(start + plus.code.length);
    // Up to the first question word: "CF7Q+2V Hyderabad what is here" is located by "Hyderabad".
    const context = cleanPhrase(after.replace(/^[\s,]+/, "").replace(/\s+(?:what|whats|how|is|are|tell|show|where|which|who|near|nearby|around)\b.*$/i, ""));
    const usable = context && plausible(context) && !QUESTION_WORDS.test(context);
    // The code and the place words after it are one location: "CF7Q+2V Hyderabad".
    const end = usable ? start + plus.code.length + after.indexOf(context) + context.length : start + plus.code.length;
    return { kind: "plus-code", query: usable ? `${plus.code} ${context}` : plus.code, text: q.slice(start, end) };
  }

  const mine = MY_LOCATION.exec(q);
  if (mine) return { kind: "my-location", text: mine[0] };

  const firstWords = PLACE_FIRST.exec(q);
  if (firstWords) {
    // "Ameerpet lo hospitals": drop leading question words ("ekkada", "evi").
    const phrase = cleanPhrase(firstWords[1]!.replace(/^(?:(?:what|whats|which|how many|ekkada|evi|em|emi)\s+)+/i, ""));
    if (plausible(phrase) && !QUESTION_WORDS.test(phrase)) return { kind: "place", query: asQuery(phrase), text: phrase, strong: true };
  }

  // After the word that locates it: "hospitals near Charminar", "weather in Gachibowli".
  for (const m of q.matchAll(LOCATING_WORDS)) {
    const phrase = cleanPhrase(q.slice(m.index! + m[0].length));
    if (plausible(phrase)) return { kind: "place", query: asQuery(phrase), text: phrase, strong: true };
  }

  // As the subject: "where is Charminar", "tell me about Banjara Hills", "is Gachibowli safe".
  for (const subject of SUBJECT_PATTERNS) {
    const m = subject.pattern.exec(q);
    if (!m) continue;
    const phrase = cleanPhrase(m[1]!);
    if (plausible(phrase) && (!subject.nameLike || nameLike(phrase))) return { kind: "place", query: asQuery(phrase), text: phrase, strong: true };
  }

  // A postal code alone: "500081".
  const postcode = /^(?:pin ?code|pincode|zip(?: code)?|postcode|postal code)?\s*:?\s*(\d{5,6})$/i.exec(q.replace(/[?.!]+$/, "").trim());
  if (postcode) return { kind: "place", query: postcode[1]!, text: postcode[1]!, strong: false };

  // A question that is nothing but an address: "Road No 12, Banjara Hills", "Plot 45 Madhapur 500081".
  const bare = cleanPhrase(q);
  const words = bare.split(" ");
  if (
    plausible(bare) &&
    !CHAT_WORDS.test(bare) &&
    !QUESTION_WORDS.test(bare) &&
    !NOT_LOOKED_UP.test(bare) &&
    words.length <= 10 &&
    (/\d/.test(bare) || bare.includes(",") || ADDRESS_WORDS.test(bare) || words.every((w) => /^\p{Lu}/u.test(w)))
  ) {
    return { kind: "place", query: asQuery(bare), text: bare, strong: false };
  }
  return null;
}

/**
 * The question with the place taken out, for reading what is being asked
 * about it: "hospitals near Charminar" -> "hospitals near".
 */
export function withoutPlace(question: string, place: PlaceInQuestion | null): string {
  if (!place) return question.trim();
  const at = question.toLowerCase().indexOf(place.text.toLowerCase());
  const rest = at >= 0 ? question.slice(0, at) + " " + question.slice(at + place.text.length) : question;
  return rest.replace(/\s+/g, " ").replace(/\s+([?!.,])/g, "$1").trim();
}

/**
 * True when what is left of a question asks nothing ("", "where is", "tell
 * me about"): the question was the place alone, so the answer is about the
 * place itself.
 */
export function asksNothingElse(rest: string): boolean {
  const left = rest
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\b(?:where is|where's|wheres|what is|what's|whats|tell me about|tell about|about|info(?:rmation)?|details|of|describe|explain|show me|show|take me to|go to|zoom to|fly to|locate|find|the|a|an|at|in|on|please|pls|this|place|location|coordinates?|point|address|here|evaru|enti|emiti|kya hai|kya|hai|ekkada|undi)\b/g, " ")
    .trim();
  return left.length === 0;
}

/** Telugu and Hindi words for "near" and "in", read as "near" once the place is taken out. */
const POSTPOSITIONS =
  /\b(?:daggara|dagara|daggira|daggarlo|daggaralo|pakkana|pakka|chuttu|chuttupakkala|lo|loni|ke paas|ke pass|ke nazdeek|ke nazdik|ke aas ?paas|mein|paas|aas ?paas)\b/gi;
const LOCATING = /\b(?:near(?:by)?|around|in|at|close to|next to|within|inside|of)\b/i;
/** "What's nearby?", "places near …", "what is around here", Telugu "daggara emunnayi", Hindi "paas kya hai". */
const WHAT_IS_NEARBY =
  /^(?:near ?by|near|around|close ?by|near here|around here|nearby places|surroundings)$|\b(?:what(?:'s| is| are)?(?: there)?|whats|anything|things?|places?|spots?|stuff|show(?: me)?|list|find|em|emi|emunnayi|emundi|enti|kya|kya hai)\b.*\b(?:near ?by|near|around|close ?by|close to|surrounding|surroundings)\b|\b(?:near ?by|near|around)\b.*\b(?:em|emi|emunnayi|emundi|enti|kya|kya hai|places|things|spots)\b|\bsurroundings?\b/i;
/** Questions about meaning, not about what is there. */
const EXPLAINING = /^(?:explain|describe|why|what does|what do|how does|how do|how accurate|how reliable|what is the meaning|meaning of|define|summari[sz]e|compare)\b/i;
/** "near me", "around me", "naa daggara", "mere paas": the person's position, as a place to search around. */
const NEAR_ME_WORDS = /\b(?:near|around|close|next|daggara|paas|nazdeek)\b/i;

/**
 * What a question asks: the place it names (if any), what is left of the
 * question, and the map search it amounts to (if it is one).
 *
 * A map search is a nearby question: a kind of place with a word that
 * locates it ("hospitals near Charminar", "schools in this area",
 * "Ameerpet lo restaurants"), the nearest of something, or "what is nearby"
 * with no kind (everything within 1 km). Anything else goes to the AI, with
 * the place it names.
 */
export function planQuestion(question: string): { place: PlaceInQuestion | null; rest: string; command: MapCommand | null } {
  const place = findPlaceInQuestion(question);
  const rest = withoutPlace(question, place).replace(POSTPOSITIONS, " near ").replace(/\s+/g, " ").trim();
  const nearMe = place?.kind === "my-location" && NEAR_ME_WORDS.test(place.text);
  let command = parseMapCommand(rest);
  if (!command) {
    const loose = looseMapCommand(rest);
    if (loose && loose.operation !== "buffer" && (LOCATING.test(rest) || nearMe)) command = loose;
    else if (!loose || loose.operation === "buffer") {
      if (WHAT_IS_NEARBY.test(rest) || (nearMe && !/\p{L}{3,}/u.test(rest.replace(/\b(?:what|whats|is|are|there|the|show|me|list|find|em|emi|kya|hai)\b/gi, "")))) {
        command = { operation: "buffer", radiusMeters: parseDistanceMeters(rest) ?? 1000 };
      }
    }
  }
  // "Is this a good place for a café?" is better answered in words, by the AI, with the facts.
  if (command?.operation === "suitability") command = null;
  // So is a question about what something means ("explain the hospitals result", "why so few schools?").
  if (EXPLAINING.test(question.trim())) command = null;
  return { place, rest, command };
}
