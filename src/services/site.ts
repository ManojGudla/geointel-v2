import { apiGet } from "./apiClient";

/**
 * Roads and development status for a place, from api/_routes/site.ts.
 *
 * The shapes here mirror that handler exactly. Kept in a service rather than
 * fetched inline so the panel stays a rendering concern and the endpoint has
 * one caller to change if it ever moves.
 */

export interface RoadGroup {
  name: string;
  kind: string;
  segments: number;
  ref?: string;
  surface?: string;
  lanes?: string;
}

export type SiteFeatureKind =
  | "road-works"
  | "rail-works"
  | "road-proposed"
  | "building-site"
  | "construction-area"
  | "brownfield"
  | "greenfield";

export interface SiteFeature {
  kind: SiteFeatureKind;
  name: string | null;
  becoming?: string;
  startDate?: string;
  endDate?: string;
  operator?: string;
  lat?: number;
  lon?: number;
  /** "way/123"; "tiles/3" for a record read from the map tiles, which keep no OpenStreetMap id. */
  osm: string;
  /** Set for records read from the map tiles: opens the map at the spot, as there is no OpenStreetMap entry. */
  url?: string;
  /** When this record was last edited in OpenStreetMap. */
  updatedAt?: string;
  /** Why the work may already be finished (end date passed, or not updated for years). */
  mayBeFinished?: string;
}

export interface SiteResult {
  roads: RoadGroup[];
  features: SiteFeature[];
  /** `mayBeFinished` is absent on answers cached before it existed. */
  counts: { roads: number; underConstruction: number; awaitingDevelopment: number; mayBeFinished?: number };
  radiusMeters: number;
  /** When the server fetched this from OpenStreetMap. Absent on answers cached before this field existed. */
  fetchedAt?: string;
  /** How current the map server's copy of OpenStreetMap was. */
  dataAsOf?: string | null;
  /** The map server's answer was cut short, so something may be missing. */
  incomplete?: boolean;
  /**
   * Read from OpenFreeMap's map tiles because Overpass did not answer. Road
   * names, roads being built and brownfield land only: the panel says what
   * could not be checked rather than showing none.
   */
  fallback?: "openfreemap";
}

export async function fetchSite(
  lat: number,
  lon: number,
  radiusMeters: number,
  signal?: AbortSignal
): Promise<SiteResult> {
  return apiGet<SiteResult>("/api/site", { lat, lon, radius: radiusMeters }, signal);
}

/**
 * The wider search, in two steps: 2 km, then 5 km only if that found nothing.
 *
 * It used to go straight to 5 km. In a city that is a heavy question (146
 * records around Gachibowli, 8 seconds on a cold cache) asked in order to show
 * the dozen nearest, nearly all of which are inside 2 km anyway. The small
 * circle answers quickly and is usually enough; the big one is kept for places
 * where it is genuinely needed, which are the quiet ones where it is cheap.
 */
export const WIDE_SEARCH_STEPS = [2000, 5000] as const;

export async function fetchConstructionNearby(
  lat: number,
  lon: number,
  radiusMeters: number,
  signal?: AbortSignal
): Promise<SiteResult> {
  return apiGet<SiteResult>("/api/site", { lat, lon, radius: radiusMeters, scope: "construction" }, signal);
}
