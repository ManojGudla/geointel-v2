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

/*
  Live incidents as icons (19 December 2026: "real time incidents also not
  working"). The incident TILES above are thin lines that look like the
  traffic colours; these are the same TomTom incidents as data, one zoom-10
  cell of the map at a time (api/_lib/mapIncidents.ts), so each gets an icon
  and says what it is when tapped.
*/

/** The map is asked about in zoom-10 cells: about 39 by 37 km around Hyderabad. */
export const INCIDENT_CELL_ZOOM = 10;
/** Icons from a city view in: further out a view needs too many cells, and the icons would pile up. */
export const INCIDENT_ICON_MIN_ZOOM = 11;
/** Queues are many, and the road colours already show them: their icons come in nearer. */
export const QUEUE_ICON_MIN_ZOOM = 13;
/** The most cells asked about at once. A computer's whole screen at zoom 11 can need twelve; at zoom 12, never more than six. */
export const MAX_INCIDENT_CELLS = 9;
/** How often the incidents are asked for again: the server and the edge keep each cell five minutes. */
export const INCIDENT_REFRESH_MS = 5 * 60 * 1000;

export type IncidentKind = "closed" | "lane-closed" | "works" | "accident" | "jam" | "flooding" | "hazard" | "construction";

/** One live incident, as /api/traffic?kind=incident-list answers it. */
export interface MapIncident {
  id: string;
  kind: IncidentKind;
  /** "Road closed", "Road works", "Queue", "Broken-down vehicle". */
  title: string;
  /** What TomTom says, and where: "Closed, from X to Y". */
  detail?: string;
  delaySeconds?: number;
  lengthMeters?: number;
  magnitude?: number;
  lat: number;
  lon: number;
  line?: Array<[number, number]>;
  startTime?: string;
  endTime?: string;
}

export interface IncidentCellAnswer {
  cell: { z: number; x: number; y: number };
  incidents: MapIncident[];
  /** How many TomTom listed: more than `incidents` when the cell was too busy to answer with all. */
  total: number;
  checkedAt: string;
  source: string;
}

export interface IncidentCell {
  x: number;
  y: number;
}

/** The five-minute window a moment falls in: everyone in the same window asks for the same address. */
export function incidentRefreshCount(now: number): number {
  return Math.floor(now / INCIDENT_REFRESH_MS);
}

export function fetchIncidentCell(cell: IncidentCell, refresh: number, signal?: AbortSignal): Promise<IncidentCellAnswer> {
  return apiGet<IncidentCellAnswer>("/api/traffic", { kind: "incident-list", z: INCIDENT_CELL_ZOOM, x: cell.x, y: cell.y, t: refresh }, signal);
}

/** Web Mercator's edge: a tile row is only defined up to here. */
const MAX_MERCATOR_LAT = 85.0511;

/**
 * The zoom-10 cells a view of the map covers, or why there are none to ask
 * about: zoomed out past the icons, or so wide a view that it would cost
 * more cells than are worth asking for at once.
 */
export function incidentCellsFor(
  bbox: { south: number; west: number; north: number; east: number } | null,
  zoom: number
): { cells: IncidentCell[] } | { reason: "no-view" | "zoom" | "too-many" } {
  if (!bbox) return { reason: "no-view" };
  if (!(zoom >= INCIDENT_ICON_MIN_ZOOM)) return { reason: "zoom" };
  const n = 2 ** INCIDENT_CELL_ZOOM;
  const column = (lon: number) => Math.floor(((lon + 180) / 360) * n);
  const row = (lat: number) => {
    const r = (Math.max(-MAX_MERCATOR_LAT, Math.min(MAX_MERCATOR_LAT, lat)) * Math.PI) / 180;
    return Math.min(n - 1, Math.max(0, Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n)));
  };
  // The map can show the world more than once side by side: its longitudes then run past 180.
  const west = column(bbox.west);
  const east = column(bbox.east);
  const top = row(bbox.north);
  const bottom = row(bbox.south);
  const count = (east - west + 1) * (bottom - top + 1);
  if (!(count > 0)) return { reason: "no-view" };
  if (count > MAX_INCIDENT_CELLS) return { reason: "too-many" };
  const cells: IncidentCell[] = [];
  const seen = new Set<string>();
  for (let x = west; x <= east; x += 1) {
    for (let y = top; y <= bottom; y += 1) {
      const wrapped = ((x % n) + n) % n;
      const key = `${wrapped}/${y}`;
      if (seen.has(key)) continue;
      seen.add(key);
      cells.push({ x: wrapped, y });
    }
  }
  return { cells };
}

/** How much each kind matters, most first: a closed road before a slow one. Matches api/_lib/mapIncidents.ts. */
export const INCIDENT_KIND_RANK: Record<IncidentKind, number> = {
  closed: 0,
  accident: 1,
  flooding: 2,
  "lane-closed": 3,
  works: 4,
  hazard: 5,
  jam: 6,
  construction: 7,
};

/** Most important first: by kind, then by the delay it adds, then by how much road it covers. */
export function byIncidentImportance(a: MapIncident, b: MapIncident): number {
  return (
    INCIDENT_KIND_RANK[a.kind] - INCIDENT_KIND_RANK[b.kind] ||
    (b.delaySeconds ?? 0) - (a.delaySeconds ?? 0) ||
    (b.lengthMeters ?? 0) - (a.lengthMeters ?? 0) ||
    a.id.localeCompare(b.id)
  );
}

/** One kind, counted: "1 road closure", "3 road works", "12 queues". */
const KIND_COUNT: Record<IncidentKind, [string, string]> = {
  closed: ["road closure", "road closures"],
  accident: ["accident", "accidents"],
  flooding: ["flooded road", "flooded roads"],
  "lane-closed": ["lane closure", "lane closures"],
  works: ["road works", "road works"],
  hazard: ["hazard", "hazards"],
  jam: ["queue", "queues"],
  construction: ["road being built", "roads being built"],
};

/** What is in view, in words, most important kind first: "2 road closures, 1 accident and 14 queues". */
export function incidentSummary(incidents: MapIncident[]): string {
  const counts = new Map<IncidentKind, number>();
  for (const incident of incidents) counts.set(incident.kind, (counts.get(incident.kind) ?? 0) + 1);
  const parts = [...counts.entries()]
    .sort((a, b) => INCIDENT_KIND_RANK[a[0]] - INCIDENT_KIND_RANK[b[0]])
    .map(([kind, count]) => `${count} ${KIND_COUNT[kind][count === 1 ? 0 : 1]}`);
  if (parts.length <= 1) return parts[0] ?? "";
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}
