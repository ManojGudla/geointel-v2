import { useRef } from "react";
import type { SuggestedPlace } from "@/types/ai";
import { searchLocations } from "@/services/geocode";
import { useLocationStore } from "@/stores/locationStore";
import { useMapStore } from "@/stores/mapStore";
import { useRouteStore } from "@/stores/routeStore";
import { useSearchStore } from "@/stores/searchStore";
import { useUiStore } from "@/stores/uiStore";
import { useLiveLocationStore, waitForFix, type LiveFix } from "@/features/location/liveLocationStore";
import { inOfficeWeek } from "@/lib/officeWeek";
import { useRunAnalysis } from "@/features/analysis/useRunAnalysis";
import { formatCoordinateLabel } from "@/features/search/coordinateSearch";
import { selectSuggestion } from "@/features/search/SearchBar";
import type { AgentAnchor } from "@/types/ai";
import type { Location, SearchSuggestion } from "@/types/location";
import { buildAgentAnchor } from "./agentAnchor";
import { commandToRequest, looseMapCommand, type MapCommand } from "./mapCommands";
import { describeMapResult, describeSearching } from "./mapAnswer";
import { asksNothingElse, looksLikeAddress, planQuestion, type PlaceInQuestion } from "./placeInQuestion";
import { parseDistanceQuestion, type DistanceQuestion } from "./distanceQuestion";
import { describeDistance, dishIn, placesWithDish } from "./mapAnswer";
import { fetchRoute } from "@/services/route";
import { distanceMeters as metresBetween } from "@/features/analysis/spatialMath";
import type { RouteResult } from "@/types/intel";

/**
 * Ask maNOWj, for questions that say where or ask what is nearby
 * (14 December 2026, asked for by the owner).
 *
 *  - "hospitals near Charminar", "schools in this area", "nearest ATM to
 *    17.385, 78.4867", "what is near me", "Ameerpet lo restaurants": the map
 *    moves there, the places are marked on it, and the chat answers with the
 *    count and the closest ones. No AI: the numbers are the map's own.
 *  - "is Gachibowli safe?", "CF7Q+2V Hyderabad", a pasted Google Maps link,
 *    "Road No 12, Banjara Hills": the map moves there and the AI answers
 *    about that place, with the facts fetched there.
 *  - Anything else ("who is Seema", "how do I use 3D"): asked as before.
 */

export interface Point {
  lat: number;
  lon: number;
}

/** What the chat does with a question once the place in it is found. */
export interface MapQuestionOutcome {
  /** Said before the answer: "I couldn't get your location, so…". */
  notices: string[];
  /** The answer, written from the map search, with no AI. */
  reply?: { content: string; mapResult?: boolean; isError?: boolean; places?: SuggestedPlace[]; placesFrom?: { lat: number; lon: number; name: string } };
  /** Ask the AI this, about this place. */
  ask?: { question: string; anchor: AgentAnchor | null };
  /** Which place the question was about, for keeping the conversation's history to one place. */
  placeKey: string;
}

/** A question in progress: read at once (inside the tap), finished later. */
export interface StartedQuestion {
  finish: (onProgress: (label: string) => void) => Promise<MapQuestionOutcome>;
}

/** Google's short links say nothing about where they point until they are opened. */
const SHORT_MAP_LINK = /\b(?:maps\.app\.goo\.gl|goo\.gl\/maps|g\.co\/kgs)\/\S*/i;
export const SHORT_LINK_HELP =
  "That's a short Google Maps link, and short links don't include where they point, so I can't read the place from it. In Google Maps, open the place and copy its coordinates (they show when you drop a pin) or its Plus Code, and paste them here. Or just type the place's name.";

export const placeKeyOf = (point: Point | null) => (point ? `${point.lat},${point.lon}` : "none");

/** "Koti, Hyderabad": the area around a point, once the address lookup has filled it in. */
function areaOf(location: Location | null): string | null {
  if (!location) return null;
  const a = location.address;
  const parts = [a.suburb ?? a.district, a.city ?? a.state].filter((p): p is string => !!p);
  return parts.length ? [...new Set(parts)].join(", ") : null;
}

/**
 * The result's name agrees with what was typed: "Charminar" found
 * "Charminar", not "Charminar Bakery, Pune". One word must match exactly:
 * a person's name typed alone ("Jyothi") must not move the map to
 * "Jyothi Nagar".
 */
function sameName(typed: string, found: { name: string; displayName: string }): boolean {
  const norm = (text: string) => text.toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const want = norm(typed);
  const first = norm(found.displayName.split(",")[0] ?? "");
  const name = norm(found.name);
  if (!want) return false;
  if (name === want || first === want) return true;
  if (!want.includes(" ")) return false;
  return name.startsWith(`${want} `) || first.startsWith(`${want} `) || want.startsWith(`${name} `);
}

const routeNow = () => {
  const route = useRouteStore.getState();
  return { from: route.from, to: route.to, mode: route.mode };
};

type Found =
  | { kind: "found"; point: Point; name: string }
  | { kind: "no-location"; reason: string }
  | { kind: "not-found" };

export function useMapQuestions() {
  const runAnalysis = useRunAnalysis();
  const units = useUiStore((s) => s.units);
  /** The last map search the chat ran, so "and schools?" asks the same again for schools. */
  const lastSearch = useRef<{ command: MapCommand; placeKey: string } | null>(null);

  const selected = () => useLocationStore.getState().selectedLocation;
  const mapCentre = (): Point => {
    const [lon, lat] = useMapStore.getState().center;
    return { lat, lon };
  };

  /** Moves the map to a place the question named, the way picking it in the search box does. */
  const select = (suggestion: SearchSuggestion) => {
    void selectSuggestion(suggestion, useLocationStore.getState().setSelectedLocation, useSearchStore.getState().addRecentSearch);
  };

  async function locate(place: PlaceInQuestion, fix: Promise<{ fix?: LiveFix; error?: string }> | null): Promise<Found> {
    if (place.kind === "coordinates") {
      const label = formatCoordinateLabel(place.point);
      select({ lat: place.point.lat, lon: place.point.lon, name: "Coordinates", displayName: label });
      return { kind: "found", point: place.point, name: label };
    }
    if (place.kind === "my-location") {
      const got = await fix!;
      if (!got.fix) return { kind: "no-location", reason: got.error ?? "Your device didn't share it." };
      const point = { lat: got.fix.lat, lon: got.fix.lon };
      // Selected the way the near-me buttons select it, so the map and the panels say "My Location".
      useLocationStore.getState().setSelectedLocation({ ...point, displayName: "My Location", name: "My Location", address: {}, source: "Your device's location" });
      useLiveLocationStore.getState().setFollowing(false);
      return { kind: "found", point, name: "your location" };
    }

    // The place already selected, named in the question ("is Koti a good area?"): kept, not looked up again.
    const current = selected();
    if (place.kind === "place" && current && current.name !== "Coordinates" && current.name !== "My Location" && sameName(place.text, current)) {
      return { kind: "found", point: { lat: current.lat, lon: current.lon }, name: current.name };
    }

    const near = current ?? mapCentre();
    let results: SearchSuggestion[];
    try {
      results = await searchLocations(place.query, undefined, { lat: near.lat, lon: near.lon });
    } catch {
      return { kind: "not-found" };
    }
    /*
      A name typed on its own ("Charminar") is only taken when the result has
      that name: the geocoder finds something for almost any words, and
      "Good Morning" must not move the map to a bakery. An address, a Plus
      Code, or a name after "near" or "in" is what it looks like.
    */
    const usable = place.kind === "place" && !place.strong && !looksLikeAddress(place.text) ? results.filter((r) => sameName(place.text, r)) : results;
    const best = usable[0];
    if (!best) return { kind: "not-found" };
    select(best);
    return { kind: "found", point: { lat: best.lat, lon: best.lon }, name: best.name || place.text };
  }

  /** A place named in a trip question, found near `near`; the selected place when it is that place. */
  async function findNamed(text: string, near: Point): Promise<(Point & { name: string }) | null> {
    const current = selected();
    if (current && current.name !== "Coordinates" && current.name !== "My Location" && sameName(text, current)) {
      return { lat: current.lat, lon: current.lon, name: current.name };
    }
    let results: SearchSuggestion[];
    try {
      results = await searchLocations(text, undefined, near);
    } catch {
      return null;
    }
    const best = results.find((r) => sameName(text, r)) ?? results[0];
    return best ? { lat: best.lat, lon: best.lon, name: best.name || text } : null;
  }

  /**
   * "How far is Golconda Fort from here?": both ends found on the map, the
   * straight line and the route measured, and a Directions button (17
   * December 2026). No AI: every number is the map's or the router's own.
   */
  async function answerDistance(
    trip: DistanceQuestion,
    fix: Promise<{ fix?: LiveFix; error?: string }> | null,
    onProgress: (label: string) => void
  ): Promise<MapQuestionOutcome> {
    const notices: string[] = [];
    const placeKey = placeKeyOf(selected());
    const current = selected();

    let origin: (Point & { name: string }) | null = null;
    if (trip.from) {
      onProgress(`Finding ${trip.from} on the map…`);
      origin = await findNamed(trip.from, current ?? mapCentre());
      if (!origin) return { notices, reply: { content: `I couldn't find "${trip.from}" on the map. Try adding the area or city after it, or paste its coordinates.` }, placeKey };
    } else if (fix) {
      onProgress("Finding your location…");
      const got = await fix;
      if (got.fix) origin = { lat: got.fix.lat, lon: got.fix.lon, name: "your location" };
      else {
        origin = current ? { lat: current.lat, lon: current.lon, name: current.name } : { ...mapCentre(), name: "the centre of the map" };
        notices.push(`I couldn't get your location, so this is from ${origin.name} instead. ${got.error ?? "Your device didn't share it."}`);
      }
    } else if (current) {
      origin = { lat: current.lat, lon: current.lon, name: current.name };
    } else {
      origin = { ...mapCentre(), name: "the centre of the map" };
    }

    onProgress(`Finding ${trip.to} on the map…`);
    const destination = await findNamed(trip.to, origin);
    if (!destination) {
      const city = current?.address.city;
      return {
        notices,
        reply: { content: `I couldn't find "${trip.to}" on the map. Try adding the area or city after it${city ? ` (for example "${trip.to}, ${city}")` : ""}, or paste its coordinates.` },
        placeKey,
      };
    }

    const straight = metresBetween(origin, destination);
    let route: RouteResult | null = null;
    if (straight >= 50) {
      onProgress("Measuring the route…");
      try {
        route = await fetchRoute(origin, destination, trip.mode);
      } catch {
        route = null;
      }
    }
    return {
      notices,
      reply: {
        content: describeDistance({ from: origin, to: destination, straightMeters: straight, route, mode: trip.mode, units }),
        places: [{ name: destination.name, lat: destination.lat, lon: destination.lon, distanceMeters: Math.round(straight) }],
        placesFrom: origin,
      },
      placeKey,
    };
  }

  /**
   * Reads the question at once, so a "near me" question asks for the
   * location inside the tap (iOS only asks then), and returns how to finish
   * it, or null when it names no place and asks no map search.
   */
  function start(question: string): StartedQuestion | null {
    // "How far is X?", "directions to X": answered from the map and the router, before anything else.
    const trip = parseDistanceQuestion(question);
    if (trip) {
      // "From me", or "from here" with nothing selected: the person's own position, asked for inside the tap.
      const wantsFix = trip.fromMe || (!trip.from && !selected());
      const tripFix = wantsFix
        ? waitForFix(12_000).then(
            (f) => ({ fix: f }),
            (e: unknown) => ({ error: e instanceof Error ? e.message : undefined })
          )
        : null;
      return { finish: (onProgress) => answerDistance(trip, tripFix, onProgress) };
    }

    const { place, rest, command } = planQuestion(question);
    const shortLink = SHORT_MAP_LINK.test(question) && place?.kind !== "coordinates";

    // "and schools?" right after a map search: the same search, for schools.
    let mapCommand = command;
    if (!mapCommand && !place && lastSearch.current && lastSearch.current.placeKey === placeKeyOf(selected()) && rest.split(/\s+/).length <= 5) {
      const loose = looseMapCommand(rest);
      const previous = lastSearch.current.command;
      if (loose?.operation === "within") mapCommand = { ...loose, radiusMeters: "radiusMeters" in previous ? previous.radiusMeters : loose.radiusMeters };
      else if (loose?.operation === "nearest") mapCommand = loose;
    }

    if (!shortLink && !place && !mapCommand) return null;

    // Started now, inside the tap; waited for below. Never rejects.
    const fix =
      place?.kind === "my-location"
        ? waitForFix(12_000).then(
            (f) => ({ fix: f }),
            (e: unknown) => ({ error: e instanceof Error ? e.message : undefined })
          )
        : null;

    return {
      finish: async (onProgress) => {
        const notices: string[] = [];
        if (shortLink) return { notices, reply: { content: SHORT_LINK_HELP }, placeKey: placeKeyOf(selected()) };

        let origin: (Point & { name: string }) | null = null;
        if (place) {
          onProgress(place.kind === "my-location" ? "Finding your location…" : `Finding ${place.kind === "coordinates" ? "those coordinates" : place.text} on the map…`);
          const found = await locate(place, fix);
          if (found.kind === "found") {
            origin = { ...found.point, name: found.name };
          } else if (found.kind === "no-location") {
            // Answered anyway, around the selected place or the map, and said so: never passed off as where they are.
            const fallback = selected();
            const centre = mapCentre();
            origin = fallback ? { lat: fallback.lat, lon: fallback.lon, name: fallback.name } : { ...centre, name: "the centre of the map" };
            notices.push(`I couldn't get your location, so this is about ${origin.name} instead. ${found.reason}`);
          } else if ((place.kind !== "place" || place.strong || looksLikeAddress(place.text)) && (mapCommand || asksNothingElse(rest))) {
            // Clearly a place (a Plus Code, an address, a name after "near"): say it wasn't found.
            // A name typed on its own may be a person ("Jyothi"), and is asked as written, below.
            const where = place.kind === "plus-code" ? `the Plus Code ${place.text}` : `"${place.text}"`;
            const city = selected()?.address.city;
            const example = city ? ` (for example "${place.text}, ${city}")` : "";
            return {
              notices,
              reply: { content: `I couldn't find ${where} on the map. Try adding the area or city after it${example}, or paste its coordinates.` },
              placeKey: placeKeyOf(selected()),
            };
          } else if (place.kind === "place" && asksNothingElse(rest) && inOfficeWeek()) {
            // A name on its own that is no place: during Manoj's office week, asked as who it is ("Jyothi" → "who is Jyothi").
            return { notices, ask: { question: `who is ${place.text}`, anchor: buildAgentAnchor(selected(), useLocationStore.getState().radiusMeters, routeNow(), "") }, placeKey: placeKeyOf(selected()) };
          } else {
            // Perhaps not a place at all: asked as written, about the selected place.
            return { notices, placeKey: placeKeyOf(selected()) };
          }
        }

        if (mapCommand) {
          const current = selected();
          const at = origin ?? (current ? { lat: current.lat, lon: current.lon, name: current.name } : { ...mapCentre(), name: "the centre of the map" });
          onProgress(describeSearching(mapCommand, at.name));
          // Keyed as the chat keys the selected place, so a follow-up keeps this conversation.
          const placeKey = origin ? placeKeyOf(origin) : placeKeyOf(current);
          try {
            const result = await runAnalysis(commandToRequest(mapCommand, { lat: at.lat, lon: at.lon }));
            lastSearch.current = { command: mapCommand, placeKey };
            // By now the address lookup has usually named the area around typed coordinates.
            const area = place?.kind === "coordinates" ? areaOf(selected()) : null;
            const from = area && origin ? `${origin.name} (${area})` : at.name;
            // A food question that names a dish ("biryani"): places with it in their name come first.
            const dish = mapCommand.operation === "within" && (mapCommand.category === "restaurants" || mapCommand.category === "cafes") ? dishIn(question) : undefined;
            // The places the answer names (the closest three, or the nearest one), each with a Directions button.
            const withDish = placesWithDish(result.points, dish);
            const named =
              result.kind === "suitability"
                ? []
                : [...withDish, ...result.points.filter((p) => !withDish.includes(p))].slice(0, mapCommand.operation === "nearest" ? 1 : 3);
            const places = named.map((p) => ({ name: p.label, lat: p.lat, lon: p.lon, distanceMeters: p.distanceMeters }));
            return {
              notices,
              reply: { content: describeMapResult(mapCommand, result, { from, units, dish }), mapResult: true, places, placesFrom: { lat: result.origin.lat, lon: result.origin.lon, name: at.name } },
              placeKey,
            };
          } catch (error) {
            const reason = error instanceof Error && error.message ? ` (${error.message.replace(/\.$/, "")})` : "";
            return { notices, reply: { content: `I couldn't search the map just now${reason}. Try again in a moment.`, isError: true }, placeKey };
          }
        }

        // A question about the place itself: the AI answers it, with the facts fetched there.
        const radius = useLocationStore.getState().radiusMeters;
        const anchor = buildAgentAnchor(origin, radius, routeNow(), origin?.name ?? "");
        return {
          notices,
          ask: { question: asksNothingElse(rest) ? "Tell me about this place." : question, anchor },
          placeKey: placeKeyOf(origin),
        };
      },
    };
  }

  return { start };
}
