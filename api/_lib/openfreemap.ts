import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";
import { fetchWithTimeout } from "./cache.js";

/*
  OpenFreeMap's vector map tiles: OpenStreetMap data cut into tiles in the
  OpenMapTiles layout, free, with no key and no request limits, served from a
  CDN (https://openfreemap.org).

  Added 9 December 2026 as a source for the property lookup while Overpass is
  gone. On that day overpass-api.de answered "You are permanently banned from
  overpass-api.de. Please install your own Overpass API or use a commercial
  service", the kumi.systems and private.coffee servers answered with a
  missing database, and the others did not answer. Nominatim, the first
  backup, only knows buildings with a name or an address, which most
  buildings in Hyderabad do not have.

  A tile shows where buildings, land use, roads and places are mapped. It
  does not keep a building's type, any OpenStreetMap id, or which business is
  in which building. Buildings of the same height are grouped into one tile
  feature, but each keeps its own outline. What is read from it is labelled
  as such wherever it is shown.

  Since 14 December 2026 it is also the backup for Nearby places, Area
  evidence, Site and construction, and 3D buildings (api/_lib/tileReader.ts).
*/

const TILEJSON_URL = "https://tiles.openfreemap.org/planet";
const USER_AGENT = "maNOWj-GeoIntel (+https://www.manowj.com)";
/** The most detailed level OpenFreeMap serves. */
export const TILE_ZOOM = 14;

export interface TileXY {
  x: number;
  y: number;
}

/** The tile at `zoom` that holds a point (Web Mercator, like every web map). */
export function tileFor(lat: number, lon: number, zoom = TILE_ZOOM): TileXY {
  const n = 2 ** zoom;
  const latRad = (lat * Math.PI) / 180;
  const x = Math.floor(((lon + 180) / 360) * n);
  const y = Math.floor(((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n);
  return { x: Math.min(n - 1, Math.max(0, x)), y: Math.min(n - 1, Math.max(0, y)) };
}

export interface LonLatBox {
  south: number;
  west: number;
  north: number;
  east: number;
}

/**
 * Every tile a box touches.
 *
 * This used to take only the tiles under the box's four corners. That is
 * every tile for the property lookup's 150 m, which never spans more than two
 * tiles a side, and it misses the middle row for anything wider, such as a
 * 1.5 km Nearby search.
 */
export function tilesInBox(box: LonLatBox, zoom = TILE_ZOOM): TileXY[] {
  const nw = tileFor(box.north, box.west, zoom);
  const se = tileFor(box.south, box.east, zoom);
  const tiles: TileXY[] = [];
  for (let x = Math.min(nw.x, se.x); x <= Math.max(nw.x, se.x); x++) {
    for (let y = Math.min(nw.y, se.y); y <= Math.max(nw.y, se.y); y++) tiles.push({ x, y });
  }
  return tiles;
}

/** The box around a circle. */
export function boxAround(lat: number, lon: number, radiusMeters: number): LonLatBox {
  const dLat = radiusMeters / 111_320;
  const dLon = radiusMeters / (111_320 * Math.max(0.01, Math.cos((lat * Math.PI) / 180)));
  return { south: Math.max(-85, lat - dLat), north: Math.min(85, lat + dLat), west: lon - dLon, east: lon + dLon };
}

/** The tiles a circle around a point touches: one, or more next to a tile's edge or for a wide circle. */
export function tilesAround(lat: number, lon: number, radiusMeters: number, zoom = TILE_ZOOM): TileXY[] {
  return tilesInBox(boxAround(lat, lon, radiusMeters), zoom);
}

/**
 * The most tiles one backup answer reads: 6 by 6, which covers the widest
 * search (5 km, about 10 km across) in Hyderabad wherever it falls on the
 * tile grid; a tile there is about 2.3 km wide. Each is tens to a few
 * hundred kilobytes from OpenFreeMap's CDN.
 */
export const MAX_BACKUP_TILES = 36;

/**
 * The widest circle, up to the one asked for, whose tiles fit the budget.
 * Tiles narrow towards the poles, so 5 km fits in Hyderabad and not in Oslo;
 * the answer then reports the smaller radius it searched.
 */
export function radiusWithinBudget(lat: number, lon: number, radiusMeters: number, maxTiles = MAX_BACKUP_TILES): number {
  let radius = radiusMeters;
  while (radius > 100 && tilesAround(lat, lon, radius).length > maxTiles) radius = Math.max(100, Math.floor((radius * 0.8) / 50) * 50);
  return radius;
}

/** A tile's edges in degrees: west and north inclusive, east and south exclusive. */
export function tileBox(xy: TileXY, zoom = TILE_ZOOM): LonLatBox {
  const n = 2 ** zoom;
  const lonAt = (x: number) => (x / n) * 360 - 180;
  const latAt = (y: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI;
  return { west: lonAt(xy.x), east: lonAt(xy.x + 1), north: latAt(xy.y), south: latAt(xy.y + 1) };
}

/** "…/planet/20261122_124456_pt/{z}/{x}/{y}.pbf" → "2026-11-22T12:44:56Z": when the tiles were built from OpenStreetMap. */
export function tilesBuiltAt(template: string): string | null {
  const m = /\/(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})(\d{2})_/.exec(template);
  return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z` : null;
}

// The tile address changes when OpenFreeMap publishes new tiles (about weekly), so it is read from its TileJSON and kept 6 hours.
const TEMPLATE_TTL_MS = 6 * 60 * 60_000;
let template: { url: string; builtAt: string | null; at: number } | null = null;

let templatePending: Promise<{ url: string; builtAt: string | null }> | null = null;

async function tileTemplate(): Promise<{ url: string; builtAt: string | null }> {
  if (template && Date.now() - template.at < TEMPLATE_TTL_MS) return template;
  // One TileJSON request however many tiles are waiting for it.
  templatePending ??= (async () => {
    const response = await fetchWithTimeout(TILEJSON_URL, { headers: { "User-Agent": USER_AGENT, Accept: "application/json" } }, 5_000);
    if (!response.ok) throw new Error(`OpenFreeMap TileJSON answered ${response.status}`);
    const json = (await response.json()) as { tiles?: unknown };
    const url = Array.isArray(json.tiles) && typeof json.tiles[0] === "string" ? json.tiles[0] : null;
    if (!url || !url.startsWith("https://")) throw new Error("OpenFreeMap TileJSON has no tile address");
    template = { url, builtAt: tilesBuiltAt(url), at: Date.now() };
    return template;
  })().finally(() => {
    templatePending = null;
  });
  return templatePending;
}

/*
  Recent tiles, decoded: a tap and the taps around it usually fall in the
  same tile. 64, from 24, now that a Nearby or area search can read 25 at
  once; a decoded tile keeps only its few hundred kilobytes of bytes.
*/
const TILE_TTL_MS = 30 * 60_000;
const TILE_CACHE_MAX = 64;
const tileCache = new Map<string, { at: number; tile: VectorTile; builtAt: string | null }>();

export interface LoadedTile extends TileXY {
  zoom: number;
  tile: VectorTile;
  /** When OpenFreeMap built the tiles from OpenStreetMap. */
  builtAt: string | null;
}

/*
  Tiles being fetched right now. The map asks for up to sixteen 3D-building
  cells at once, and neighbouring cells share tiles: without this each of
  them fetched the same tile.
*/
const inFlight = new Map<string, Promise<{ tile: VectorTile; builtAt: string | null }>>();

export async function loadTile(xy: TileXY, zoom = TILE_ZOOM): Promise<LoadedTile> {
  const { url, builtAt } = await tileTemplate();
  const key = `${url}|${zoom}/${xy.x}/${xy.y}`;
  const kept = tileCache.get(key);
  if (kept && Date.now() - kept.at < TILE_TTL_MS) return { ...xy, zoom, tile: kept.tile, builtAt: kept.builtAt };
  let pending = inFlight.get(key);
  if (!pending) {
    pending = (async () => {
      const address = url.replace("{z}", String(zoom)).replace("{x}", String(xy.x)).replace("{y}", String(xy.y));
      const response = await fetchWithTimeout(address, { headers: { "User-Agent": USER_AGENT } }, 5_000);
      if (!response.ok) throw new Error(`OpenFreeMap tile answered ${response.status}`);
      const tile = new VectorTile(new Pbf(new Uint8Array(await response.arrayBuffer())));
      if (tileCache.size >= TILE_CACHE_MAX) tileCache.delete(tileCache.keys().next().value as string);
      tileCache.set(key, { at: Date.now(), tile, builtAt });
      return { tile, builtAt };
    })().finally(() => inFlight.delete(key));
    inFlight.set(key, pending);
  }
  const loaded = await pending;
  return { ...xy, zoom, tile: loaded.tile, builtAt: loaded.builtAt };
}

/** Several tiles at once. One failing fails the lot: a backup with a hole in it would read as "nothing here". */
export async function loadTiles(xys: TileXY[], zoom = TILE_ZOOM): Promise<LoadedTile[]> {
  return Promise.all(xys.map((xy) => loadTile(xy, zoom)));
}

/** When the tiles were built from OpenStreetMap: the first that says. */
export function builtAtOf(tiles: LoadedTile[]): string | null {
  return tiles.map((t) => t.builtAt).find(Boolean) ?? null;
}

/** Test hook: forget the tile address and the tiles. */
export function resetOpenFreeMap() {
  template = null;
  templatePending = null;
  tileCache.clear();
  inFlight.clear();
}
