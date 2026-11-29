import { apiGet } from "./apiClient";

/**
 * When a satellite last photographed a spot, from api/_routes/satellite.ts.
 * The shapes mirror that handler exactly.
 */

export interface SatellitePass {
  /** YYYY-MM-DD, in UTC. */
  date: string;
  takenAt: string;
  /** Percent of the 110 km image tile under cloud, or null when not reported. */
  cloudCover: number | null;
  satellite: string | null;
}

export interface SatelliteResult {
  latest: SatellitePass | null;
  latestClear: SatellitePass | null;
  clearBelowPercent: number;
  checkedAt: string;
  source: string;
}

export function fetchSatellitePasses(lat: number, lon: number, signal?: AbortSignal): Promise<SatelliteResult> {
  return apiGet<SatelliteResult>("/api/satellite", { lat, lon }, signal);
}
