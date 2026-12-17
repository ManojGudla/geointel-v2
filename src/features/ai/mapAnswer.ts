import type { AnalysisResult } from "@/stores/analysisStore";
import type { NearbyCategory } from "@/types/intel";
import { formatDistance } from "@/features/map/geo";
import { bearingDegrees } from "@/features/analysis/spatialMath";
import type { MapCommand } from "./mapCommands";
import type { RouteMode, RouteResult } from "@/types/intel";
import { formatDuration } from "@/features/routing/turnIcon";

/**
 * Ask maNOWj's answer to a nearby question, written from the map search
 * itself (14 December 2026): "hospitals near Charminar" marks them on the
 * map and says how many there are and which are closest, in a sentence.
 *
 * No AI writes this. The numbers are the search's own, so the chat and the
 * dots on the map cannot disagree, and a nearby question does not spend the
 * AI's small daily allowance.
 */

/** What to call one, and several, of each kind in a sentence. */
const WORDS: Record<NearbyCategory, [one: string, many: string]> = {
  hospitals: ["hospital or clinic", "hospitals and clinics"],
  schools: ["school", "schools"],
  pharmacies: ["pharmacy", "pharmacies"],
  police: ["police station", "police stations"],
  banks: ["bank", "banks"],
  atms: ["ATM", "ATMs"],
  petrol: ["fuel station", "fuel stations"],
  restaurants: ["restaurant", "restaurants"],
  cafes: ["café", "cafés"],
  hotels: ["hotel", "hotels"],
  shopping: ["shop", "shops"],
  parks: ["park", "parks"],
  publicTransport: ["bus stop or station", "bus stops and stations"],
};

export function kindWords(category: NearbyCategory, count: number): string {
  const [one, many] = WORDS[category] ?? [category, category];
  return count === 1 ? one : many;
}

/** "an ATM", "a park". */
const withArticle = (word: string) => `${/^[aeiouAEIOU]/.test(word) || /^(?:ATM|MRI)/.test(word) ? "an" : "a"} ${word}`;

/** A radius as people say it: "1 km", "2.5 km", "500 m". */
export function radiusWords(meters: number, units: "metric" | "imperial"): string {
  if (units === "imperial") return formatDistance(meters, units);
  if (meters < 1000) return `${Math.round(meters)} m`;
  const km = meters / 1000;
  return `${Number.isInteger(km) ? km : km.toFixed(1)} km`;
}

/** A bearing as a word: "north-east". Eight directions; sixteen ("east-north-east") reads as jargon in a sentence. */
export function directionWords(degrees: number): string {
  const words = ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"];
  return words[Math.round((((degrees % 360) + 360) % 360) / 45) % 8]!;
}

/** "A, B and C". */
function joinWords(parts: string[]): string {
  if (parts.length <= 1) return parts.join("");
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

export interface MapAnswerContext {
  /** Where the search was measured from, as the reader knows it: "Charminar", "your location", "the centre of the map". */
  from: string;
  units: "metric" | "imperial";
  /** Said first, when the search is not around what was asked: "I couldn't get your location…". */
  lead?: string;
  /** A dish or drink the question asked for ("biryani"), when it named one. */
  dish?: string;
}

/** Dishes and drinks a food question may name. The map lists no menus, only names. */
const DISHES = /\b(biryani|pizza|burger|dosa|idli|haleem|shawarma|kebab|momo|noodle|ice ?cream|bakery|cake|chai|tea|coffee|juice)s?\b/i;

/** The dish a question names, if any: "where can I eat biryani" → "biryani". */
export function dishIn(question: string): string | undefined {
  const m = DISHES.exec(question);
  return m ? m[1]!.toLowerCase().replace(/\s+/g, " ") : undefined;
}

/** The found places with the dish in their name ("Shah Ghouse Biryani"), closest first. */
export function placesWithDish<T extends { label: string }>(points: T[], dish: string | undefined): T[] {
  if (!dish) return [];
  const word = dish.replace(/\s+/g, "\\s*");
  const re = new RegExp(`\\b${word}`, "i");
  return points.filter((p) => re.test(p.label));
}

/** How many of the closest places to name in the chat. */
const NAMED = 3;

export function describeMapResult(command: MapCommand, result: AnalysisResult, context: MapAnswerContext): string {
  const { from, units } = context;
  const paragraphs: string[] = [];
  if (context.lead) paragraphs.push(context.lead);
  const shown = result.points.length;
  const total = result.total ?? shown;
  const closestNames = result.points.slice(0, NAMED).map((p) => `${p.label} (${formatDistance(p.distanceMeters, units)})`);

  if (command.operation === "within") {
    const radius = radiusWords(command.radiusMeters, units);
    if (total === 0) {
      paragraphs.push(
        `I couldn't find any ${kindWords(command.category, 2)} mapped within ${radius} of ${from}. That can mean there are none, or that they aren't in OpenStreetMap yet. Ask with a bigger distance, for example "${kindWords(command.category, 2)} within ${radiusWords(Math.min(command.radiusMeters * 2.5, 10_000), units)}", to look further.`
      );
    } else {
      paragraphs.push(
        `There ${total === 1 ? "is" : "are"} ${total} ${kindWords(command.category, total)} within ${radius} of ${from}. ${total === 1 ? "It is" : closestNames.length > 1 ? "The closest are" : "The closest is"} ${joinWords(closestNames)}.`
      );
      paragraphs.push(total > shown ? `The ${shown} closest are marked on the map.` : `${total === 1 ? "It's" : "They're all"} marked on the map.`);
      if (context.dish) {
        const named = placesWithDish(result.points, context.dish).slice(0, NAMED);
        paragraphs.push(
          named.length
            ? `With "${context.dish}" in the name: ${joinWords(named.map((p) => `${p.label} (${formatDistance(p.distanceMeters, units)})`))}. The map doesn't list menus, so others may serve it too.`
            : `The map doesn't list menus, so I can't tell which of them serve ${context.dish}.`
        );
      }
    }
  } else if (command.operation === "nearest") {
    const one = kindWords(command.category, 1);
    const closest = result.points[0];
    if (!closest) {
      paragraphs.push(`I couldn't find ${withArticle(one)} mapped within 10 km of ${from}. That can mean there is none, or that it isn't in OpenStreetMap yet.`);
    } else {
      const direction = directionWords(bearingDegrees(result.origin, closest));
      paragraphs.push(
        `The nearest ${one} to ${from} is ${closest.label}, ${formatDistance(closest.distanceMeters, units)} away to the ${direction} in a straight line.`
      );
      paragraphs.push("It's marked on the map with a line from where I measured. Directions gives the route by road.");
    }
  } else if (command.operation === "buffer") {
    const radius = radiusWords(command.radiusMeters, units);
    if (total === 0) {
      paragraphs.push(`I couldn't find any mapped places within ${radius} of ${from}. Ask with a bigger distance, for example "what is within 3 km", to look further.`);
    } else {
      const kinds = (Object.entries(result.counts ?? {}) as Array<[NearbyCategory, number]>)
        .filter(([, n]) => n > 0)
        .sort((a, b) => b[1] - a[1]);
      const top = kinds.slice(0, 4).map(([cat, n]) => `${n} ${kindWords(cat, n)}`);
      const others = kinds.length > 4 ? kinds.slice(4).reduce((sum, [, n]) => sum + n, 0) : 0;
      paragraphs.push(
        `Within ${radius} of ${from} there ${total === 1 ? "is" : "are"} ${total} mapped place${total === 1 ? "" : "s"}${top.length ? `: ${joinWords(others ? [...top, `${others} other${others === 1 ? "" : "s"}`] : top)}` : ""}.`
      );
      if (closestNames.length) paragraphs.push(`Closest: ${joinWords(closestNames)}.`);
      paragraphs.push(total > shown ? `The ${shown} closest are marked on the map.` : `${total === 1 ? "It's" : "They're all"} marked on the map.`);
    }
  } else {
    const suitability = result.suitability;
    paragraphs.push(
      suitability
        ? `${result.title} at ${from}: ${Math.round(suitability.score)} out of 100 (${suitability.band.toLowerCase()}), from what is mapped within ${radiusWords(command.radiusMeters, units)}.`
        : `${result.title} at ${from} is on the map.`
    );
    paragraphs.push("The full breakdown is in Analyse.");
  }

  paragraphs.push(result.note);
  return paragraphs.join("\n\n");
}

/** What the chat shows while a map search runs: "Finding hospitals and clinics near Charminar…". */
export function describeSearching(command: MapCommand, from: string | null): string {
  const near = from ? ` near ${from}` : "";
  switch (command.operation) {
    case "within":
      return `Finding ${kindWords(command.category, 2)}${near}…`;
    case "nearest":
      return `Finding the nearest ${kindWords(command.category, 1)}${from ? ` to ${from}` : ""}…`;
    case "buffer":
      return `Finding what's${near || " nearby"}…`;
    default:
      return `Scoring the site${from ? ` at ${from}` : ""}…`;
  }
}

const MODE_WORDS: Record<RouteMode, string> = { car: "By car", walk: "On foot", bike: "By bike" };

/**
 * The answer to "how far is Golconda Fort from here?" (17 December 2026):
 * the straight line and its direction, then the route by the asked mode,
 * from the routing provider, with its typical speeds said to be typical.
 */
export function describeDistance(input: {
  from: { lat: number; lon: number; name: string };
  to: { lat: number; lon: number; name: string };
  straightMeters: number;
  route: RouteResult | null;
  mode: RouteMode;
  units: "metric" | "imperial";
}): string {
  const { from, to, straightMeters, route, mode, units } = input;
  if (straightMeters < 50) return `${to.name} is right here: ${formatDistance(straightMeters, units)} from ${from.name}.`;
  const direction = directionWords(bearingDegrees(from, to));
  const paragraphs = [`${to.name} is ${formatDistance(straightMeters, units)} ${direction} of ${from.name} in a straight line.`];
  if (route) {
    paragraphs.push(
      `${MODE_WORDS[mode]} it's about ${formatDistance(route.distanceMeters, units)} and ${formatDuration(route.durationSeconds)} at typical speeds, from ${route.source || "the routing provider"}. There's no live traffic in that time.`
    );
    if (route.note) paragraphs.push(route.note);
  } else {
    paragraphs.push("I couldn't measure the route just now. Directions will try again.");
  }
  paragraphs.push("Tap Directions for the route and its turns.");
  return paragraphs.join("\n\n");
}
