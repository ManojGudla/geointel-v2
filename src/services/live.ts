import { apiGet } from "./apiClient";

export interface EarthquakeEvent {
  id: string;
  magnitude: number;
  place: string;
  time: number | null;
  url: string | null;
  lat: number;
  lon: number;
  depthKm: number;
}

export interface EarthquakeFeed {
  events: EarthquakeEvent[];
  source: string;
  fetchedAt: string;
}

export interface RadarFrame {
  tileUrl: string;
  frameTime: number;
  source: string;
  fetchedAt: string;
}

export interface AirQualityReading {
  europeanAqi: number | null;
  usAqi: number | null;
  pm25: number | null;
  pm10: number | null;
  no2: number | null;
  ozone: number | null;
  observedAt: string | null;
  source: string;
  fetchedAt: string;
}

export function fetchEarthquakes(window: "day" | "week", signal?: AbortSignal): Promise<EarthquakeFeed> {
  return apiGet<EarthquakeFeed>("/api/live", { layer: "earthquakes", window }, signal);
}

export function fetchRadarFrame(signal?: AbortSignal): Promise<RadarFrame> {
  return apiGet<RadarFrame>("/api/live", { layer: "radar" }, signal);
}

export function fetchAirQuality(lat: number, lon: number, signal?: AbortSignal): Promise<AirQualityReading> {
  return apiGet<AirQualityReading>("/api/live", { layer: "air-quality", lat, lon }, signal);
}

export interface TrafficStatus {
  /** Whether the site has a TomTom key, so live traffic tiles can be drawn. */
  available: boolean;
  source: string;
}

export function fetchTrafficStatus(signal?: AbortSignal): Promise<TrafficStatus> {
  return apiGet<TrafficStatus>("/api/traffic", { kind: "status" }, signal);
}

/** How often the live traffic tiles are asked for again: TomTom updates traffic every minute. */
export const TRAFFIC_REFRESH_MS = 2 * 60 * 1000;

/**
 * The tile addresses for live traffic (api/_routes/traffic.ts), for the
 * two-minute window `refresh` counts. Every visitor in the same window asks
 * for the same addresses, so the edge cache answers all but the first.
 */
export function trafficTileTemplates(refresh: number, dark: boolean): { flow: string; incidents: string } {
  const tile = (kind: string) => `/api/traffic?kind=${kind}&z={z}&x={x}&y={y}&t=${refresh}`;
  return { flow: tile(dark ? "flow-dark" : "flow"), incidents: tile(dark ? "incidents-dark" : "incidents") };
}

/** The two-minute window a moment falls in. */
export function trafficRefreshCount(now: number): number {
  return Math.floor(now / TRAFFIC_REFRESH_MS);
}

/** Below this map zoom the traffic flow is not drawn, nor its tiles asked for: a whole region's roads are unreadable, and every tile counts against the free allowance. */
export const TRAFFIC_FLOW_MIN_ZOOM = 6;
/** Jams, closures and works, from a city view in. */
export const TRAFFIC_INCIDENT_MIN_ZOOM = 9;

/** What to tell the person when the map was refused a traffic tile, by the status api/_routes/traffic.ts answered. */
export function trafficProblemFor(status: number | undefined): string {
  if (status === 503) return "TomTom's free monthly traffic allowance may be used up, so no traffic is drawn for now.";
  if (status === 502) return "TomTom refused the site's key, or isn't answering, so no traffic is drawn for now.";
  if (status === 504) return "TomTom's traffic service is slow to answer right now.";
  if (status === 429) return "Too many traffic tiles were asked for at once. Wait a minute.";
  return "Live traffic tiles didn't load.";
}
