import { fetchWithTimeout } from "./cache.js";
import { liveIncidentsIn, type LiveIncident, type RoadIssueKind } from "./roadIssues.js";
import type { LonLat } from "./geometry.js";

/**
 * Live incidents for the map (19 December 2026: "real time incidents also
 * not working").
 *
 * The Live traffic layer drew TomTom's incident TILES: thin red and striped
 * lines along the roads, which look just like the traffic colours under
 * them, carry no icon at city scale and can't be tapped. A closed road two
 * streets away looked like slow traffic. This reads the same incidents as
 * data, from TomTom's Traffic Incident Details, one cell of the map at a time,
 * so the map can put an icon on each and say what it is when it is tapped.
 *
 * A cell is a zoom-10 map tile: about 39 by 37 km around Hyderabad (1,450
 * km²), well inside TomTom's 10,000 km² a request, and one to four of them
 * cover a city view. A cell is the same for everyone, so its answer is kept
 * for five minutes on the server and at the edge: at most 288 requests a cell
 * a day, however many people look, against TomTom's free 2,500 a day.
 */
export const INCIDENT_CELL_ZOOM = 10;
/** How long a cell's answer is kept. TomTom updates incidents every minute; closures and works change far slower. */
export const INCIDENT_CACHE_SECONDS = 300;
/** The most a cell answers with, the most important first: a city at rush hour has a few hundred queues. */
export const MAX_CELL_INCIDENTS = 300;
/** Points kept of an incident's road, for drawing it when it is tapped. */
export const MAX_LINE_POINTS = 80;

/** An incident as the map draws it: where its icon goes, and what to say when it is tapped. */
export interface MapIncident {
  id: string;
  kind: RoadIssueKind;
  title: string;
  detail?: string;
  delaySeconds?: number;
  lengthMeters?: number;
  magnitude?: number;
  /** Where its icon goes: halfway along its stretch of road. */
  lat: number;
  lon: number;
  /** Its stretch of road, thinned, when it is more than a point. */
  line?: LonLat[];
  startTime?: string;
  endTime?: string;
}

/** The box of a web-map tile, in degrees. */
export function tileBox(z: number, x: number, y: number): { west: number; south: number; east: number; north: number } {
  const n = 2 ** z;
  const lon = (i: number) => (i / n) * 360 - 180;
  const lat = (j: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * j) / n))) * 180) / Math.PI;
  return { west: lon(x), east: lon(x + 1), north: lat(y), south: lat(y + 1) };
}

const toRad = (d: number) => (d * Math.PI) / 180;

function metres(a: LonLat, b: LonLat): number {
  const x = toRad(b[0] - a[0]) * Math.cos(toRad((a[1] + b[1]) / 2));
  const y = toRad(b[1] - a[1]);
  return Math.sqrt(x * x + y * y) * 6_371_000;
}

/** The point halfway along a line, by distance; the point itself for a single point. */
export function midpointAlong(line: LonLat[]): LonLat {
  if (line.length === 1) return line[0]!;
  const lengths = line.slice(1).map((p, i) => metres(line[i]!, p));
  const half = lengths.reduce((sum, l) => sum + l, 0) / 2;
  let run = 0;
  for (let i = 0; i < lengths.length; i += 1) {
    const seg = lengths[i]!;
    if (run + seg >= half && seg > 0) {
      const t = (half - run) / seg;
      const a = line[i]!;
      const b = line[i + 1]!;
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    }
    run += seg;
  }
  return line[Math.floor(line.length / 2)]!;
}

/** At most `max` points of a line, evenly picked, its two ends always kept. */
export function thinLine(line: LonLat[], max = MAX_LINE_POINTS): LonLat[] {
  if (line.length <= max) return line;
  return Array.from({ length: max }, (_, i) => line[Math.round((i * (line.length - 1)) / (max - 1))]!);
}

/** How much each kind matters on a map, most first: a closed road before a slow one. */
export const KIND_RANK: Record<RoadIssueKind, number> = {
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
export function byImportance(a: MapIncident, b: MapIncident): number {
  return (
    KIND_RANK[a.kind] - KIND_RANK[b.kind] ||
    (b.delaySeconds ?? 0) - (a.delaySeconds ?? 0) ||
    (b.lengthMeters ?? 0) - (a.lengthMeters ?? 0) ||
    a.id.localeCompare(b.id)
  );
}

/** About 10 cm: plenty for an icon, and a smaller answer. */
const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

export function toMapIncident(incident: LiveIncident): MapIncident {
  const [lon, lat] = midpointAlong(incident.line);
  return {
    id: incident.id,
    kind: incident.kind,
    title: incident.title,
    ...(incident.detail ? { detail: incident.detail } : {}),
    ...(incident.delaySeconds ? { delaySeconds: incident.delaySeconds } : {}),
    ...(incident.lengthMeters ? { lengthMeters: incident.lengthMeters } : {}),
    ...(incident.magnitude !== undefined ? { magnitude: incident.magnitude } : {}),
    lat: round6(lat),
    lon: round6(lon),
    ...(incident.line.length > 1 ? { line: thinLine(incident.line).map(([x, y]) => [round6(x), round6(y)] as LonLat) } : {}),
    ...(incident.startTime ? { startTime: incident.startTime } : {}),
    ...(incident.endTime ? { endTime: incident.endTime } : {}),
  };
}

/** The incidents in one zoom-10 cell of the map, most important first, at most MAX_CELL_INCIDENTS, and how many there were. */
export async function mapIncidentsIn(
  x: number,
  y: number,
  key: string,
  fetcher: typeof fetchWithTimeout = fetchWithTimeout
): Promise<{ incidents: MapIncident[]; total: number }> {
  const all = (await liveIncidentsIn(tileBox(INCIDENT_CELL_ZOOM, x, y), key, fetcher)).map(toMapIncident).sort(byImportance);
  return { incidents: all.slice(0, MAX_CELL_INCIDENTS), total: all.length };
}
