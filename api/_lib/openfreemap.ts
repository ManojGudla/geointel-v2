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

  A tile shows where buildings, land use and named places are mapped. It does
  not keep each building's type, its OpenStreetMap id, or which business is
  in which building: buildings are merged into blocks. What is read from it is
  labelled as such wherever it is shown.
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

/** The tiles a circle around a point touches: one, or up to four next to a tile's edge. */
export function tilesAround(lat: number, lon: number, radiusMeters: number, zoom = TILE_ZOOM): TileXY[] {
  const dLat = radiusMeters / 111_320;
  const dLon = radiusMeters / (111_320 * Math.max(0.01, Math.cos((lat * Math.PI) / 180)));
  const seen = new Map<string, TileXY>();
  for (const [la, lo] of [
    [lat + dLat, lon - dLon],
    [lat + dLat, lon + dLon],
    [lat - dLat, lon - dLon],
    [lat - dLat, lon + dLon],
  ] as const) {
    const t = tileFor(la, lo, zoom);
    seen.set(`${t.x}/${t.y}`, t);
  }
  return [...seen.values()];
}

/** "…/planet/20261122_124456_pt/{z}/{x}/{y}.pbf" → "2026-11-22T12:44:56Z": when the tiles were built from OpenStreetMap. */
export function tilesBuiltAt(template: string): string | null {
  const m = /\/(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})(\d{2})_/.exec(template);
  return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z` : null;
}

// The tile address changes when OpenFreeMap publishes new tiles (about weekly), so it is read from its TileJSON and kept 6 hours.
const TEMPLATE_TTL_MS = 6 * 60 * 60_000;
let template: { url: string; builtAt: string | null; at: number } | null = null;

async function tileTemplate(): Promise<{ url: string; builtAt: string | null }> {
  if (template && Date.now() - template.at < TEMPLATE_TTL_MS) return template;
  const response = await fetchWithTimeout(TILEJSON_URL, { headers: { "User-Agent": USER_AGENT, Accept: "application/json" } }, 5_000);
  if (!response.ok) throw new Error(`OpenFreeMap TileJSON answered ${response.status}`);
  const json = (await response.json()) as { tiles?: unknown };
  const url = Array.isArray(json.tiles) && typeof json.tiles[0] === "string" ? json.tiles[0] : null;
  if (!url || !url.startsWith("https://")) throw new Error("OpenFreeMap TileJSON has no tile address");
  template = { url, builtAt: tilesBuiltAt(url), at: Date.now() };
  return template;
}

// A few recent tiles, decoded: a tap and the taps around it usually fall in the same tile.
const TILE_TTL_MS = 30 * 60_000;
const TILE_CACHE_MAX = 24;
const tileCache = new Map<string, { at: number; tile: VectorTile; builtAt: string | null }>();

export interface LoadedTile extends TileXY {
  zoom: number;
  tile: VectorTile;
  /** When OpenFreeMap built the tiles from OpenStreetMap. */
  builtAt: string | null;
}

export async function loadTile(xy: TileXY, zoom = TILE_ZOOM): Promise<LoadedTile> {
  const { url, builtAt } = await tileTemplate();
  const key = `${url}|${zoom}/${xy.x}/${xy.y}`;
  const kept = tileCache.get(key);
  if (kept && Date.now() - kept.at < TILE_TTL_MS) return { ...xy, zoom, tile: kept.tile, builtAt: kept.builtAt };
  const address = url.replace("{z}", String(zoom)).replace("{x}", String(xy.x)).replace("{y}", String(xy.y));
  const response = await fetchWithTimeout(address, { headers: { "User-Agent": USER_AGENT } }, 5_000);
  if (!response.ok) throw new Error(`OpenFreeMap tile answered ${response.status}`);
  const tile = new VectorTile(new Pbf(new Uint8Array(await response.arrayBuffer())));
  if (tileCache.size >= TILE_CACHE_MAX) tileCache.delete(tileCache.keys().next().value as string);
  tileCache.set(key, { at: Date.now(), tile, builtAt });
  return { ...xy, zoom, tile, builtAt };
}

/** Test hook: forget the tile address and the tiles. */
export function resetOpenFreeMap() {
  template = null;
  tileCache.clear();
}
