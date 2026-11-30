import * as turf from "@turf/turf";
import type { Feature, Polygon } from "geojson";

/**
 * The same meridian, written between -180 and 180.
 *
 * The map repeats the world side by side, and a click on a repeated copy
 * reports its longitude unwrapped: New York on the copy to the east is 286,
 * not -74. Selected places, labels and API calls all want the plain form.
 */
export function wrapLongitude(lon: number): number {
  if (!Number.isFinite(lon) || (lon >= -180 && lon <= 180)) return lon;
  return ((((lon + 180) % 360) + 360) % 360) - 180;
}

export function circlePolygon(lat: number, lon: number, radiusMeters: number): Feature<Polygon> {
  return turf.circle([lon, lat], radiusMeters / 1000, { units: "kilometers", steps: 64 });
}

export function distanceMeters(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  return turf.distance([a.lon, a.lat], [b.lon, b.lat], { units: "kilometers" }) * 1000;
}

/**
 * The one distance formatter.
 *
 * There were two, both exported as `formatDistance`, and the other one took
 * no units at all: metres and kilometres to two decimal places, no imperial
 * branch. Three files imported this version and four imported that one, and
 * nothing at a call site told you which you had got. The result was that a
 * reader who chose Imperial in Settings got miles in Directions and metres
 * in the measurement tool, analysis results and the command bar, which is
 * the half of the product where a unit preference matters most.
 *
 * That is a correctness bug wearing the costume of a tidiness one, and it
 * survived because both functions were individually correct.
 */
export function formatDistance(
  meters: number,
  units: "metric" | "imperial" = "metric",
  /**
   * An extra decimal place, for a figure the reader is measuring rather than
   * travelling.
   *
   * The two formatters this replaces disagreed on precision as well as on
   * units, and unifying them exposed that only one of those disagreements
   * was a bug. Somebody dragging a line across a plot wants 10m resolution;
   * a route that reported "12.40 km" would look broken. So the unit SYSTEM
   * is now global and consistent, and precision stays a property of the
   * question being asked.
   */
  precise = false
): string {
  // A dash, never "NaN km": a missing figure must not print as one.
  if (!Number.isFinite(meters)) return "—";
  const dp = precise ? 2 : 1;
  if (units === "imperial") {
    const feet = meters * 3.28084;
    return feet < 1000 ? `${Math.round(feet)} ft` : `${(feet / 5280).toFixed(dp)} mi`;
  }
  return meters < 1000 ? `${Math.round(meters)} m` : `${(meters / 1000).toFixed(dp)} km`;
}

/**
 * Area, in the units the reader chose.
 *
 * Moved here from measureMath.ts alongside its distance counterpart, and
 * given the imperial branch it never had. Acres rather than square feet at
 * the middle of the range: nobody reads "218,000 sq ft" as a size, and
 * acres are what land is actually quoted in.
 */
export function formatArea(squareMeters: number, units: "metric" | "imperial" = "metric"): string {
  if (!Number.isFinite(squareMeters)) return "—";
  if (units === "imperial") {
    const squareFeet = squareMeters * 10.7639;
    if (squareFeet < 10_000) return `${Math.round(squareFeet)} sq ft`;
    const acres = squareMeters / 4046.86;
    if (acres < 640) return `${acres.toFixed(2)} acres`;
    return `${(squareMeters / 2_589_988).toFixed(2)} sq mi`;
  }
  if (squareMeters >= 1_000_000) return `${(squareMeters / 1_000_000).toFixed(2)} km²`;
  if (squareMeters >= 10_000) return `${(squareMeters / 10_000).toFixed(2)} ha`;
  return `${Math.round(squareMeters)} m²`;
}

/**
 * How to show a searched area: fit its box, or (for a box that wraps most of
 * the world, like the United States with its Pacific islands) a world-scale
 * view of its centre. Null for a box too small to be an area (a building or
 * a street), which keeps the usual street-level view of the point.
 *
 * Added 30 November 2026: a search for "Mexico" kept the zoom of the last
 * place (street level) at the centre of the country, a field in Zacatecas,
 * where the satellite photos run out.
 */
export function areaView(
  box: readonly [number, number, number, number] | undefined,
  point: { lat: number; lon: number }
): { kind: "fit"; bounds: [[number, number], [number, number]] } | { kind: "wide"; center: [number, number]; zoom: number } | null {
  if (!box || box.length !== 4 || !box.every(Number.isFinite)) return null;
  const [west, south, east, north] = box;
  if (west > east || south > north) return null;
  // About 500 m: anything smaller is a building, a plot or a street.
  if (east - west < 0.005 && north - south < 0.005) return null;
  // The box of a country with islands across the 180th meridian runs from
  // -180 to 180, and its middle is somewhere else entirely (the United
  // States' would be in Africa), so centre on the place's own point instead.
  if (east - west > 180) return { kind: "wide", center: [point.lon, point.lat], zoom: 3 };
  return { kind: "fit", bounds: [[west, south], [east, north]] };
}
