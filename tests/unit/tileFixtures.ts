import geojsonvt from "geojson-vt";
import vtpbf from "vt-pbf";
import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";
import { vi } from "vitest";
import type { LoadedTile, TileXY } from "../../api/_lib/openfreemap";

/**
 * Map tiles for tests: a MOCK of OpenFreeMap's content, not a copy of it.
 *
 * The tiles are built here, in the same format OpenFreeMap serves (Mapbox
 * Vector Tile, OpenMapTiles layer names, zoom 14, 4096 units, a 64-unit
 * buffer like Planetiler's), from features placed by each test. One set of
 * features serves every tile, cut the way a real tile is cut, so features
 * near an edge appear in both tiles as they do in the real ones.
 */

export const BUILT = "2026-11-22T12:44:56Z";
export const TILEJSON = "https://tiles.openfreemap.org/planet";
export const TEMPLATE = "https://tiles.openfreemap.org/planet/20261122_124456_pt/{z}/{x}/{y}.pbf";

/** Near Darus Salam, Hyderabad: tile 14/11762/7388 (see propertySiteTiles.test.ts). */
export const HYD = { lat: 17.390436, lon: 78.454896 };
export const HYD_TILE: TileXY = { x: 11762, y: 7388 };

export const dLat = (m: number) => m / 111_320;
export const dLon = (m: number, atLat = HYD.lat) => m / (111_320 * Math.cos((atLat * Math.PI) / 180));

export type Feature = {
  type: "Feature";
  properties: Record<string, unknown>;
  geometry: { type: "Point" | "LineString" | "Polygon"; coordinates: unknown };
};

export const point = (lon: number, lat: number, properties: Record<string, unknown> = {}): Feature => ({
  type: "Feature",
  properties,
  geometry: { type: "Point", coordinates: [lon, lat] },
});
export const line = (coordinates: Array<[number, number]>, properties: Record<string, unknown> = {}): Feature => ({
  type: "Feature",
  properties,
  geometry: { type: "LineString", coordinates },
});
export const polygon = (rings: Array<Array<[number, number]>>, properties: Record<string, unknown> = {}): Feature => ({
  type: "Feature",
  properties,
  geometry: { type: "Polygon", coordinates: rings },
});
/** A square ring around a point, `halfM` metres to each side. */
export const square = (lon: number, lat: number, halfM: number): Array<[number, number]> => [
  [lon - dLon(halfM, lat), lat - dLat(halfM)],
  [lon + dLon(halfM, lat), lat - dLat(halfM)],
  [lon + dLon(halfM, lat), lat + dLat(halfM)],
  [lon - dLon(halfM, lat), lat + dLat(halfM)],
  [lon - dLon(halfM, lat), lat - dLat(halfM)],
];
/** A box ring by its edges. */
export const box = (west: number, south: number, east: number, north: number): Array<[number, number]> => [
  [west, south],
  [east, south],
  [east, north],
  [west, north],
  [west, south],
];

export type Layers = Record<string, Feature[]>;

/** The tile at x/y, encoded, holding whatever of these features reaches it. */
export function tileBytes(layers: Layers, xy: TileXY): Uint8Array {
  const encoded: Record<string, unknown> = {};
  for (const [name, features] of Object.entries(layers)) {
    if (!features.length) continue;
    const index = geojsonvt({ type: "FeatureCollection", features } as never, { maxZoom: 14, indexMaxZoom: 14, extent: 4096, buffer: 64 });
    const t = index.getTile(14, xy.x, xy.y);
    if (t) encoded[name] = t;
  }
  return vtpbf.fromGeojsonVt(encoded as never, { version: 2 });
}

/** The tile at x/y, decoded, as loadTile returns it. */
export function loadedTile(layers: Layers, xy: TileXY = HYD_TILE): LoadedTile {
  return { ...xy, zoom: 14, tile: new VectorTile(new Pbf(tileBytes(layers, xy))), builtAt: BUILT };
}

/**
 * Stands in for OpenFreeMap: its TileJSON, and every tile cut from these
 * features. Returns the addresses asked for.
 */
export function serveTiles(layers: Layers): { calls: string[] } {
  const calls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL) => {
      const url = String(input);
      calls.push(url);
      if (url === TILEJSON) return new Response(JSON.stringify({ tiles: [TEMPLATE] }), { status: 200 });
      const m = /\/(\d+)\/(\d+)\/(\d+)\.pbf$/.exec(url);
      if (!m) return new Response("not found", { status: 404 });
      return new Response(tileBytes(layers, { x: Number(m[2]), y: Number(m[3]) }), { status: 200 });
    })
  );
  return { calls };
}
