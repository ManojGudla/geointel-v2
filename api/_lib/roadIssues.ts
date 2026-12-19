import { fetchWithTimeout } from "./cache.js";
import { loadTiles, tileFor, type TileXY } from "./openfreemap.js";
import { featuresOf, linesOf } from "./tileReader.js";
import type { LonLat } from "./geometry.js";

/**
 * Road problems on a route (17 December 2026: "here also it need to show
 * road blockages in live and accurate").
 *
 * Two kinds, never mixed up:
 *  - live: closures, road works, accidents, queues and flooding happening
 *    now, from TomTom's Traffic Incident Details (v5). Only when the site has
 *    a TOMTOM_API_KEY (TomTom's free plan: about 2,500 requests a day).
 *    Without one, the answer says live closures are not checked, never that
 *    there are none.
 *  - mapped: roads OpenStreetMap shows as being built (`*_construction` in
 *    OpenFreeMap's tiles). Real, but not live: a road may be finished or
 *    closed since it was mapped, and the answer says so.
 */
export type RoadIssueKind = "closed" | "lane-closed" | "works" | "accident" | "jam" | "flooding" | "hazard" | "construction";

export interface RoadIssue {
  kind: RoadIssueKind;
  /** "Road closed", "Road works", "Road being built". */
  title: string;
  /** What the provider says: "Closed from X to Y because of road works". */
  detail?: string;
  /** Extra time it adds, in seconds, when the provider says. */
  delaySeconds?: number;
  /** The point of it nearest the route. */
  lat: number;
  lon: number;
  /** How far along the route, from its start, in metres. */
  alongMeters: number;
  /** Its own line, for the map, when it has one. */
  line?: LonLat[];
  live: boolean;
  source: string;
  startTime?: string;
  endTime?: string;
}

export const LIVE_SOURCE = "TomTom Traffic (live)";
export const MAPPED_SOURCE = "OpenStreetMap via OpenFreeMap (mapped, not live)";

/** How close to the route something must be to be on it. */
const ON_ROUTE_M = 35;
/** TomTom's limit for one request is 10,000 km² of box. */
const MAX_LIVE_BOX_KM2 = 9_500;
/** Tiles read for roads being built, along the route at zoom 14 (about 2.4 km each in Hyderabad). */
const MAX_TILES = 40;

const toRad = (d: number) => (d * Math.PI) / 180;

/** Metres between two points, fine for the few kilometres compared here. */
function metres(a: LonLat, b: LonLat): number {
  const x = toRad(b[0] - a[0]) * Math.cos(toRad((a[1] + b[1]) / 2));
  const y = toRad(b[1] - a[1]);
  return Math.sqrt(x * x + y * y) * 6_371_000;
}

/** Distance from a point to a segment, in metres, and how far along the segment the nearest point is (0 to 1). */
function toSegment(p: LonLat, a: LonLat, b: LonLat): { d: number; t: number } {
  const k = Math.cos(toRad(p[1]));
  const ax = a[0] * k;
  const bx = b[0] * k;
  const px = p[0] * k;
  const dx = bx - ax;
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (p[1] - a[1]) * dy) / len2));
  const near: LonLat = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  return { d: metres(p, near), t };
}

/** Where a point is against a route: how far off it, and how far along. */
export function againstRoute(p: LonLat, route: LonLat[]): { offMeters: number; alongMeters: number } {
  let best = { offMeters: Infinity, alongMeters: 0 };
  let run = 0;
  for (let i = 0; i < route.length - 1; i += 1) {
    const a = route[i]!;
    const b = route[i + 1]!;
    const seg = metres(a, b);
    const { d, t } = toSegment(p, a, b);
    if (d < best.offMeters) best = { offMeters: d, alongMeters: run + seg * t };
    run += seg;
  }
  return best;
}

/** The nearest point of a line to a route, when it comes within `within` metres. */
function nearestOnRoute(line: LonLat[], route: LonLat[], within: number): { point: LonLat; alongMeters: number } | null {
  let best: { point: LonLat; off: number; alongMeters: number } | null = null;
  const consider = (p: LonLat) => {
    const r = againstRoute(p, route);
    if (r.offMeters <= within && (!best || r.offMeters < best.off)) best = { point: p, off: r.offMeters, alongMeters: r.alongMeters };
  };
  for (let i = 0; i < line.length; i += 1) {
    consider(line[i]!);
    if (i + 1 < line.length) consider([(line[i]![0] + line[i + 1]![0]) / 2, (line[i]![1] + line[i + 1]![1]) / 2]);
  }
  return best ? { point: (best as { point: LonLat }).point, alongMeters: Math.round((best as { alongMeters: number }).alongMeters) } : null;
}

/** The zoom-14 tiles a route passes through, in order, at most `max`. */
export function tilesAlong(route: LonLat[], max = MAX_TILES): TileXY[] {
  const seen = new Map<string, TileXY>();
  for (let i = 0; i < route.length; i += 1) {
    const a = route[i]!;
    const b = route[i + 1] ?? a;
    const steps = Math.max(1, Math.ceil(metres(a, b) / 400));
    for (let s = 0; s < steps; s += 1) {
      const t = s / steps;
      const xy = tileFor(a[1] + (b[1] - a[1]) * t, a[0] + (b[0] - a[0]) * t);
      seen.set(`${xy.x}/${xy.y}`, xy);
    }
  }
  const all = [...seen.values()];
  if (all.length <= max) return all;
  // Too many: evenly spaced along the route, so a long trip is sampled end to end.
  return Array.from({ length: max }, (_, i) => all[Math.round((i * (all.length - 1)) / (max - 1))]!);
}

/** Roads OpenStreetMap shows as being built, on or touching the route. */
export async function constructionAlong(route: LonLat[]): Promise<{ issues: RoadIssue[]; tilesRead: number; tilesWanted: number }> {
  const wanted = tilesAlong(route, Number.MAX_SAFE_INTEGER).length;
  const tiles = await loadTiles(tilesAlong(route));
  const issues: RoadIssue[] = [];
  for (const t of tiles) {
    for (const f of featuresOf(t, "transportation")) {
      const cls = String(f.properties.class ?? "");
      if (!cls.endsWith("_construction")) continue;
      for (const line of linesOf(f, t)) {
        const hit = nearestOnRoute(line, route, ON_ROUTE_M);
        if (!hit) continue;
        // One per place: a road cut by a tile edge is the same road on both sides.
        if (issues.some((i) => metres([i.lon, i.lat], hit.point) < 60)) continue;
        issues.push({
          kind: "construction",
          title: "Road being built",
          detail: `Mapped as a ${cls.replace(/_construction$/, "").replace(/_/g, " ")} road under construction. It may be open, finished or closed by now.`,
          lat: hit.point[1],
          lon: hit.point[0],
          alongMeters: hit.alongMeters,
          line,
          live: false,
          source: MAPPED_SOURCE,
        });
      }
    }
  }
  return { issues, tilesRead: tiles.length, tilesWanted: wanted };
}

/** TomTom's icon categories (Traffic Incident Details v5). */
const TOMTOM_KINDS: Record<number, { kind: RoadIssueKind; title: string }> = {
  1: { kind: "accident", title: "Accident" },
  2: { kind: "hazard", title: "Fog" },
  3: { kind: "hazard", title: "Dangerous conditions" },
  4: { kind: "hazard", title: "Heavy rain" },
  5: { kind: "hazard", title: "Ice" },
  6: { kind: "jam", title: "Queue" },
  7: { kind: "lane-closed", title: "Lane closed" },
  8: { kind: "closed", title: "Road closed" },
  9: { kind: "works", title: "Road works" },
  10: { kind: "hazard", title: "Strong wind" },
  11: { kind: "flooding", title: "Flooding" },
  14: { kind: "hazard", title: "Broken-down vehicle" },
};

interface TomTomIncident {
  geometry?: { type?: string; coordinates?: unknown };
  properties?: {
    id?: string;
    iconCategory?: number;
    magnitudeOfDelay?: number;
    events?: Array<{ description?: string }>;
    from?: string;
    to?: string;
    delay?: number | null;
    length?: number | null;
    startTime?: string | null;
    endTime?: string | null;
  };
}

/**
 * One live incident as TomTom describes it, read the same way for every use:
 * a route's problems (liveIncidentsAlong) and the map's icons
 * (mapIncidentsIn).
 */
export interface LiveIncident {
  /** TomTom's own id when it gives one, else one made from what and where it is. */
  id: string;
  kind: RoadIssueKind;
  title: string;
  /** What TomTom says, and where: "Closed, from Cyber Towers to Hitech City MMTS". */
  detail?: string;
  delaySeconds?: number;
  /** How long a stretch of road it covers, in metres, when TomTom says. */
  lengthMeters?: number;
  /** TomTom's magnitudeOfDelay: 0 unknown, 1 minor, 2 moderate, 3 major, 4 not known (closures and works). */
  magnitude?: number;
  /** Its own line, or a single point. */
  line: LonLat[];
  startTime?: string;
  endTime?: string;
}

/** The box around a route, padded, and its area. */
export function routeBox(route: LonLat[], padMeters = 300): { west: number; south: number; east: number; north: number; km2: number } {
  const lats = route.map((p) => p[1]);
  const lons = route.map((p) => p[0]);
  const padLat = padMeters / 111_320;
  const midLat = (Math.min(...lats) + Math.max(...lats)) / 2;
  const padLon = padMeters / (111_320 * Math.cos(toRad(midLat)));
  const box = { west: Math.min(...lons) - padLon, south: Math.min(...lats) - padLat, east: Math.max(...lons) + padLon, north: Math.max(...lats) + padLat };
  const km2 = ((box.east - box.west) * 111.32 * Math.cos(toRad(midLat))) * ((box.north - box.south) * 111.32);
  return { ...box, km2 };
}

const clean = (text: unknown, max: number) => (typeof text === "string" ? text.replace(/[\u0000-\u001f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "");

/** What is asked of TomTom for each incident. */
const INCIDENT_FIELDS =
  "{incidents{type,geometry{type,coordinates},properties{id,iconCategory,magnitudeOfDelay,events{description},from,to,delay,length,startTime,endTime}}}";

/** TomTom's Traffic Incident Details (v5) address for a box: only incidents happening now. */
export function incidentDetailsUrl(box: { west: number; south: number; east: number; north: number }, key: string): string {
  return (
    `https://api.tomtom.com/traffic/services/5/incidentDetails?key=${encodeURIComponent(key)}` +
    `&bbox=${[box.west, box.south, box.east, box.north].map((n) => n.toFixed(5)).join(",")}` +
    `&fields=${encodeURIComponent(INCIDENT_FIELDS)}&language=en-GB&timeValidityFilter=present`
  );
}

/** A refusal from TomTom, with its status, so a caller can say which kind it was. */
export class TomTomError extends Error {
  constructor(readonly status: number) {
    super(`TomTom answered ${status}`);
  }
}

/** The incidents happening now in a box (TomTom allows 10,000 km² a request), in the kinds this site names. */
export async function liveIncidentsIn(
  box: { west: number; south: number; east: number; north: number },
  key: string,
  fetcher: typeof fetchWithTimeout = fetchWithTimeout
): Promise<LiveIncident[]> {
  const response = await fetcher(incidentDetailsUrl(box, key), {}, 8_000);
  if (!response.ok) throw new TomTomError(response.status);
  const body = (await response.json()) as { incidents?: TomTomIncident[] };
  const incidents: LiveIncident[] = [];
  for (const incident of body.incidents ?? []) {
    const props = incident.properties ?? {};
    const known = TOMTOM_KINDS[props.iconCategory ?? -1];
    if (!known) continue;
    const coords = incident.geometry?.coordinates;
    const line: LonLat[] =
      incident.geometry?.type === "LineString" && Array.isArray(coords)
        ? (coords as unknown[]).filter((c): c is LonLat => Array.isArray(c) && typeof c[0] === "number" && typeof c[1] === "number")
        : incident.geometry?.type === "Point" && Array.isArray(coords) && typeof coords[0] === "number" && typeof coords[1] === "number"
          ? [coords as LonLat]
          : [];
    if (!line.length) continue;
    const description = clean(props.events?.map((e) => e.description).filter(Boolean).join(", "), 160);
    const where = [clean(props.from, 80), clean(props.to, 80)].filter(Boolean);
    const id = clean(props.id, 80) || `${known.kind}:${line[0]![0].toFixed(5)},${line[0]![1].toFixed(5)}:${line.length}`;
    incidents.push({
      id,
      kind: known.kind,
      title: known.title,
      detail: [description, where.length === 2 ? `from ${where[0]} to ${where[1]}` : where[0] ? `at ${where[0]}` : ""].filter(Boolean).join(", ") || undefined,
      ...(typeof props.delay === "number" && props.delay > 0 ? { delaySeconds: Math.round(props.delay) } : {}),
      ...(typeof props.length === "number" && props.length > 0 ? { lengthMeters: Math.round(props.length) } : {}),
      ...(typeof props.magnitudeOfDelay === "number" ? { magnitude: props.magnitudeOfDelay } : {}),
      line,
      ...(props.startTime ? { startTime: clean(props.startTime, 40) } : {}),
      ...(props.endTime ? { endTime: clean(props.endTime, 40) } : {}),
    });
  }
  return incidents;
}

/** Live incidents on the route from TomTom; null when there is no key or the route's box is too big for one request. */
export async function liveIncidentsAlong(
  route: LonLat[],
  key: string | undefined,
  fetcher: typeof fetchWithTimeout = fetchWithTimeout
): Promise<{ issues: RoadIssue[]; checked: boolean; note?: string }> {
  if (!key) return { issues: [], checked: false, note: "Live closures aren't checked: the site has no traffic provider key." };
  const box = routeBox(route);
  if (box.km2 > MAX_LIVE_BOX_KM2) return { issues: [], checked: false, note: "This route is too long for one live check (about 90 km across at most)." };
  const issues: RoadIssue[] = [];
  for (const incident of await liveIncidentsIn(box, key, fetcher)) {
    const hit = nearestOnRoute(incident.line, route, ON_ROUTE_M + 25);
    if (!hit) continue;
    issues.push({
      kind: incident.kind,
      title: incident.title,
      detail: incident.detail,
      ...(incident.delaySeconds ? { delaySeconds: incident.delaySeconds } : {}),
      lat: hit.point[1],
      lon: hit.point[0],
      alongMeters: hit.alongMeters,
      ...(incident.line.length > 1 ? { line: incident.line } : {}),
      live: true,
      source: LIVE_SOURCE,
      ...(incident.startTime ? { startTime: incident.startTime } : {}),
      ...(incident.endTime ? { endTime: incident.endTime } : {}),
    });
  }
  return { issues, checked: true };
}
