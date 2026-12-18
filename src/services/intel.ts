import { apiGet, ApiUnavailableError } from "@/services/apiClient";
import type { WeatherData, NewsItem, NearbyItem, NearbyCategory } from "@/types/intel";
import { mapBackupNote } from "@/lib/mapBackup";

export async function fetchWeather(lat: number, lon: number, signal?: AbortSignal): Promise<WeatherData> {
  const { weather } = await apiGet<{ weather: WeatherData }>("/api/weather", { lat, lon }, signal);
  return weather;
}

export interface NewsResult {
  articles: NewsItem[];
  /** Nothing recent was found, so the list includes older stories. */
  widened?: boolean;
}

/** News for a city, with an area inside it (a suburb, a neighbourhood) asked about first when given. */
export async function fetchNews(place: string, area?: string, signal?: AbortSignal): Promise<NewsResult> {
  const params: Record<string, string> = { place };
  if (area) params.area = area;
  const { articles, widened } = await apiGet<NewsResult>("/api/news", params, signal);
  return { articles, widened };
}

/**
 * The live web search in Site plans: news about building permissions,
 * approvals, construction and public works at a place, searched now in that
 * country's own Google News edition (api/_routes/news.ts, topic=site).
 * Resolves to an empty list when the search ran and found nothing.
 */
export async function fetchSiteNews(place: string, area: string | undefined, country: string | undefined, signal?: AbortSignal): Promise<NewsResult> {
  const params: Record<string, string> = { place, topic: "site" };
  if (area) params.area = area;
  if (country) params.country = country.toLowerCase();
  try {
    const { articles, widened } = await apiGet<NewsResult>("/api/news", params, signal);
    return { articles, widened };
  } catch (error) {
    if (error instanceof ApiUnavailableError && error.code === "NO_RESULT") return { articles: [] };
    throw error;
  }
}

/**
 * What the server actually searched, which is not always what was asked for.
 *
 * Where OpenStreetMap coverage is thin, a 1km search returns nothing and the
 * handler widens to 5km once (see api/_routes/nearby.ts). That is a better
 * answer than an empty list, but only if the reader is told, so this shape
 * carries the widening rather than hiding it behind an array.
 */
export interface NearbyResult {
  items: NearbyItem[];
  /** The radius the returned items actually came from. */
  radiusMeters: number;
  requestedRadiusMeters: number;
  widened: boolean;
  /** How current the OpenStreetMap data is, when the server knows. */
  dataAsOf: string | null;
  /** True when every live source failed and a saved answer was returned instead. */
  stale: boolean;
  /** When the server fetched this answer from OpenStreetMap. */
  fetchedAt: string | null;
  /** Read from OpenFreeMap's map tiles because Overpass did not answer; `dataAsOf` is then when the tiles were built. */
  fallback?: "openfreemap";
  /**
   * How many of each kind were found, all of them: `items` holds only the 60
   * closest places. Absent on answers from before 14 December 2026.
   */
  counts?: Partial<Record<NearbyCategory, number>>;
  /** The closest place of each kind, from everything found (like `counts`). */
  closest?: Partial<Record<NearbyCategory, { name: string; distanceMeters: number; lat: number; lon: number }>>;
}

export async function fetchNearbyResult(
  lat: number,
  lon: number,
  radiusMeters: number,
  category?: NearbyCategory,
  signal?: AbortSignal
): Promise<NearbyResult> {
  const data = await apiGet<Partial<NearbyResult> & { items: NearbyItem[] }>(
    "/api/nearby",
    { lat, lon, radius: radiusMeters, category },
    signal
  );
  return {
    items: data.items,
    // Defaults rather than assumptions: an edge-cached response from before
    // this shipped carries neither field, and must not read as "widened".
    radiusMeters: data.radiusMeters ?? radiusMeters,
    requestedRadiusMeters: data.requestedRadiusMeters ?? radiusMeters,
    widened: data.widened ?? false,
    dataAsOf: data.dataAsOf ?? null,
    stale: data.stale ?? false,
    fetchedAt: data.fetchedAt ?? null,
    ...(data.fallback === "openfreemap" ? { fallback: "openfreemap" as const } : {}),
    ...(data.counts && typeof data.counts === "object" ? { counts: data.counts } : {}),
    ...(data.closest && typeof data.closest === "object" ? { closest: data.closest } : {}),
  };
}

/**
 * How many places of one kind are within the radius: the server's full
 * count, or the length of the list on an answer from before it counted
 * (that list stops at 60). City and compare pages show this number.
 */
export async function fetchNearbyCount(lat: number, lon: number, radiusMeters: number, category: NearbyCategory, signal?: AbortSignal): Promise<number> {
  const result = await fetchNearbyResult(lat, lon, radiusMeters, category, signal);
  return result.counts?.[category] ?? result.items.length;
}

/**
 * One sentence on how fresh a Nearby answer is, or null when there is nothing
 * worth saying. The site promises "every answer shows its source and its
 * date", so a saved answer served during an outage says so plainly.
 */
export function nearbyFreshnessNote(result: Pick<NearbyResult, "stale" | "fetchedAt" | "dataAsOf" | "fallback">): string | null {
  if (result.fallback === "openfreemap") return mapBackupNote("nearby", result.dataAsOf);
  const day = (iso: string | null) => {
    if (!iso || !/^\d{4}-\d{2}-\d{2}T/.test(iso)) return null;
    return new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
  };
  if (result.stale) {
    const fetched = day(result.fetchedAt);
    return `OpenStreetMap's servers are busy, so this is the last saved answer${fetched ? ` (fetched ${fetched})` : ""}.`;
  }
  const asOf = day(result.dataAsOf);
  return asOf ? `OpenStreetMap data as of ${asOf}.` : null;
}

/**
 * The array-shaped call, kept because eight callers want exactly that and
 * have no use for the widening: city pages counting hospitals, the AI
 * context builder, spatial analysis. Only the Nearby panel shows a reader a
 * list they might question, so only it needs the fuller result.
 */
export async function fetchNearby(
  lat: number,
  lon: number,
  radiusMeters: number,
  category?: NearbyCategory,
  signal?: AbortSignal
): Promise<NearbyItem[]> {
  const { items } = await fetchNearbyResult(lat, lon, radiusMeters, category, signal);
  return items;
}
