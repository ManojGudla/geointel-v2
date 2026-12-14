import type { AnalysisPoint, AnalysisResult } from "@/stores/analysisStore";
import type { NearbyCategory } from "@/types/intel";
import { fetchNearby, fetchNearbyResult, nearbyFreshnessNote, type NearbyResult } from "@/services/intel";
import { fetchGISEvidence } from "@/services/gis";
import { formatDistance } from "@/features/map/geo";
import { bearingDegrees, compassPoint, nearest, scoreBand, weightedScore, within } from "./spatialMath";
import { buildFactors, SUITABILITY_PRESETS } from "./suitability";
import { categoryLabel, placeLabel } from "./categories";

/**
 * The single implementation of every spatial operation.
 *
 * Both entry points go through here - the Tools panel's controls and the AI
 * command bar - so a question asked in words and the same question asked
 * with dropdowns cannot produce different answers. That mattered enough to
 * be worth the indirection: "hospitals within 5 km" typed into the AI box
 * and selected from the panel are the same query, and a user who tried both
 * and got two answers would rightly stop trusting either.
 */
export interface AnalysisRequest {
  operation: "buffer" | "within" | "nearest" | "suitability";
  origin: { lat: number; lon: number };
  radiusMeters: number;
  category?: NearbyCategory;
  presetId?: string;
  /** Suitability only. Falls back to the preset's defaults. */
  weights?: Record<string, number>;
}

/** Appends the data's date (or the saved-answer warning) to a result's source note. */
function withFreshness(note: string, result: NearbyResult): string {
  const freshness = nearbyFreshnessNote(result);
  return freshness ? `${note} ${freshness}` : note;
}

/**
 * The server's count of everything it found, by kind, when it searched
 * exactly the radius asked: the list it sends is only the 60 closest places,
 * so in a busy area counting the list under-counts (14 December 2026: 13
 * hospitals within 1 km of Koti, where there are 18). Null when it did not
 * count (an answer from before it did) or searched a different radius.
 */
function fullCounts(result: NearbyResult, radiusMeters: number): Partial<Record<NearbyCategory, number>> | null {
  if (!result.counts || result.widened || result.radiusMeters !== radiusMeters) return null;
  return result.counts;
}

/** "The map shows the 60 closest.", when the list is shorter than the count. */
function shownNote(shown: number, total: number): string {
  return total > shown ? ` The map shows the ${shown} closest of ${total}.` : "";
}

/** Distance the "nearest" search is willing to look before reporting nothing found. */
const NEAREST_SEARCH_RADIUS_METERS = 10_000;

function toPoints(items: Awaited<ReturnType<typeof fetchNearby>>): AnalysisPoint[] {
  return items.map((item) => ({
    id: item.id,
    lat: item.lat,
    lon: item.lon,
    label: placeLabel(item),
    distanceMeters: item.distanceMeters,
  }));
}

/**
 * `units` is threaded in rather than read from a store because this function
 * is pure and has no React context. It defaults to metric so a caller that
 * genuinely has no preference to hand still gets sensible output, but every
 * real caller passes the reader's setting: these strings end up in analysis
 * results a person reads beside Directions, and the two disagreeing about
 * miles and kilometres is exactly the bug this change exists to close.
 */
export async function runAnalysis(
  request: AnalysisRequest,
  units: "metric" | "imperial" = "metric"
): Promise<AnalysisResult> {
  const { origin, radiusMeters } = request;

  if (request.operation === "buffer") {
    const nearbyResult = await fetchNearbyResult(origin.lat, origin.lon, radiusMeters);
    const items = nearbyResult.items;
    const inside = within(toPoints(items), radiusMeters);

    const counted = fullCounts(nearbyResult, radiusMeters);
    const byCategory = new Map<NearbyCategory, number>();
    if (counted) {
      for (const [cat, count] of Object.entries(counted) as Array<[NearbyCategory, number]>) if (count > 0) byCategory.set(cat, count);
    } else {
      for (const item of items) if (item.distanceMeters <= radiusMeters) byCategory.set(item.category, (byCategory.get(item.category) ?? 0) + 1);
    }
    const total = counted ? [...byCategory.values()].reduce((sum, n) => sum + n, 0) : inside.length;

    return {
      kind: "buffer",
      title: `${formatDistance(radiusMeters, units)} buffer`,
      origin,
      bufferMeters: radiusMeters,
      points: inside,
      total,
      counts: Object.fromEntries(byCategory) as Partial<Record<NearbyCategory, number>>,
      stats: [
        { label: "Places inside", value: String(total) },
        { label: "Radius", value: formatDistance(radiusMeters, units) },
        { label: "Categories present", value: String(byCategory.size) },
        ...[...byCategory.entries()]
          .sort((a, b) => b[1] - a[1])
          .slice(0, 3)
          .map(([cat, count]) => ({ label: categoryLabel(cat), value: String(count) })),
      ],
      note: withFreshness(`Counts are mapped OpenStreetMap features inside the ring, not a census. Coverage varies by area.${shownNote(inside.length, total)}`, nearbyResult),
    };
  }

  if (request.operation === "within") {
    const category = request.category ?? "hospitals";
    const nearbyResult = await fetchNearbyResult(origin.lat, origin.lon, radiusMeters, category);
    const inside = within(toPoints(nearbyResult.items), radiusMeters);
    const total = Math.max(inside.length, fullCounts(nearbyResult, radiusMeters)?.[category] ?? 0);

    return {
      kind: "within",
      title: `${categoryLabel(category)} within ${formatDistance(radiusMeters, units)}`,
      origin,
      bufferMeters: radiusMeters,
      points: inside,
      total,
      stats: [
        { label: "Found", value: String(total) },
        { label: "Closest", value: inside[0] ? formatDistance(inside[0].distanceMeters, units) : "-" },
        { label: "Furthest", value: inside.length ? formatDistance(inside[inside.length - 1]!.distanceMeters, units) : "-" },
      ],
      note: withFreshness(`Results are features tagged in OpenStreetMap. Somewhere unmapped will not appear here.${shownNote(inside.length, total)}`, nearbyResult),
    };
  }

  if (request.operation === "nearest") {
    const category = request.category ?? "hospitals";
    const nearbyResult = await fetchNearbyResult(origin.lat, origin.lon, NEAREST_SEARCH_RADIUS_METERS, category);
    const closest = nearest(toPoints(nearbyResult.items));
    const label = categoryLabel(category).toLowerCase();

    if (!closest) {
      return {
        kind: "nearest",
        title: `Nearest ${label}`,
        origin,
        points: [],
        stats: [{ label: "Found", value: `None within ${formatDistance(NEAREST_SEARCH_RADIUS_METERS, units)}` }],
        note: withFreshness("Nothing of this kind is mapped within 10 km in OpenStreetMap. That may mean none exists, or that it isn't mapped yet.", nearbyResult),
      };
    }

    const bearing = bearingDegrees(origin, closest);
    return {
      kind: "nearest",
      title: `Nearest ${label}`,
      origin,
      points: [closest],
      connector: [
        [origin.lon, origin.lat],
        [closest.lon, closest.lat],
      ],
      stats: [
        { label: "Name", value: closest.label },
        { label: "Straight-line distance", value: formatDistance(closest.distanceMeters, units) },
        { label: "Direction", value: `${compassPoint(bearing)} (${Math.round(bearing)}°)` },
      ],
      note: withFreshness("Straight-line distance, not travel distance. Use Directions for a road route.", nearbyResult),
    };
  }

  const preset = SUITABILITY_PRESETS.find((p) => p.id === request.presetId) ?? SUITABILITY_PRESETS[0]!;
  const [evidence, competitors] = await Promise.all([
    fetchGISEvidence(origin.lat, origin.lon, radiusMeters),
    fetchNearby(origin.lat, origin.lon, radiusMeters, preset.competition),
  ]);

  const factors = buildFactors(request.weights ?? preset.weights, { evidence, competitionCount: competitors.length, radiusMeters });
  const score = weightedScore(factors);

  return {
    kind: "suitability",
    title: `${preset.label} suitability`,
    origin,
    bufferMeters: radiusMeters,
    points: toPoints(competitors),
    stats: [
      { label: "Assessment radius", value: formatDistance(radiusMeters, units) },
      { label: "Existing similar facilities", value: String(competitors.length) },
      { label: "Mapped features considered", value: String(evidence.features.length) },
    ],
    suitability: { score, band: scoreBand(score), factors },
    note: "Scored from OpenStreetMap feature density within the radius. It does not include population statistics, land price or flood risk. No free source provides those at this level, so they are not modelled rather than guessed.",
  };
}

/** Zoom that frames a radius reasonably, so results never land off-screen. */
export function zoomForRadius(radiusMeters: number): number {
  if (radiusMeters > 8000) return 11;
  if (radiusMeters > 4000) return 12;
  if (radiusMeters > 1500) return 13.5;
  return 15;
}
