/**
 * Is this point on water? Read from the map itself.
 *
 * Asked for on 30 November 2026, twice over. The owner wanted waves when the
 * cursor moves over the sea, and wanted a property type everywhere on land
 * again ("in some countries buildings were not digitised") but never in the
 * sea ("how ocean will be residential").
 *
 * OpenStreetMap's standard map, the one this app shows as "Standard", paints
 * every kind of water (sea, lakes, rivers, reservoirs) in one colour,
 * #aad3df. Checked that day from a browser: a tile of the open Arabian Sea is
 * that colour in every pixel; Hussain Sagar in Hyderabad likewise; land tiles
 * have none of it. The sea itself is not an object in OpenStreetMap's data
 * (only its coastline is), so asking the data "what is here?" in the sea
 * gets "nothing", which is how the sea came to be called residential. The
 * rendered map has already worked out which side of the coastline is water.
 *
 * Shared by the browser (src/features/map/waterMask.ts) and the server
 * (api/_lib/waterTile.ts), so the panel, the waves and the AI agents agree.
 * Only relative imports: the server loads this file.
 */

export const OSM_TILE_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
/** OpenStreetMap Carto's water colour, #aad3df. */
export const OSM_WATER_RGB: readonly [number, number, number] = [170, 211, 223];
/**
 * The level the property check reads: about 2.4 m per pixel at the equator,
 * fine enough for a coastline, and one tile covers a few hundred metres so a
 * whole neighbourhood is one download.
 */
export const WATER_TILE_ZOOM = 16;
/**
 * How much of the patch around the point must be water. Labels and shoreline
 * edges are drawn over water in other colours, so a single pixel can mislead.
 */
export const WATER_SHARE = 0.6;
/** Half the patch's width in pixels: a 7 x 7 patch, about 17 m across at level 16. */
export const PATCH_RADIUS = 3;

const MAX_MERCATOR_LAT = 85.0511287798;

export interface TilePixel {
  z: number;
  x: number;
  y: number;
  /** The point's pixel inside that 256 px tile. */
  px: number;
  py: number;
}

/** Which standard 256 px tile holds the point at level z, and where in it. */
export function tilePixelAt(lat: number, lon: number, z: number): TilePixel {
  const n = 2 ** z;
  const clampedLat = Math.max(-MAX_MERCATOR_LAT, Math.min(MAX_MERCATOR_LAT, lat));
  const wrappedLon = ((((lon + 180) % 360) + 360) % 360) - 180;
  const fx = ((wrappedLon + 180) / 360) * n;
  const r = (clampedLat * Math.PI) / 180;
  const fy = ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n;
  const x = Math.min(n - 1, Math.max(0, Math.floor(fx)));
  const y = Math.min(n - 1, Math.max(0, Math.floor(fy)));
  return {
    z,
    x,
    y,
    px: Math.min(255, Math.max(0, Math.floor((fx - x) * 256))),
    py: Math.min(255, Math.max(0, Math.floor((fy - y) * 256))),
  };
}

export function tileUrl(t: Pick<TilePixel, "z" | "x" | "y">): string {
  return OSM_TILE_URL.replace("{z}", String(t.z)).replace("{x}", String(t.x)).replace("{y}", String(t.y));
}

/** Exactly the water colour, give or take the rounding of an image decoder. */
export function isWaterColour(r: number, g: number, b: number): boolean {
  return Math.abs(r - OSM_WATER_RGB[0]) <= 3 && Math.abs(g - OSM_WATER_RGB[1]) <= 3 && Math.abs(b - OSM_WATER_RGB[2]) <= 3;
}

/**
 * The share of water-coloured pixels in the patch around (px, py), the patch
 * clipped to the tile. `pixel` returns [r, g, b] for a pixel inside the tile.
 */
export function waterShareAround(pixel: (x: number, y: number) => readonly [number, number, number], px: number, py: number, radius = PATCH_RADIUS): number {
  let water = 0;
  let total = 0;
  for (let y = Math.max(0, py - radius); y <= Math.min(255, py + radius); y++) {
    for (let x = Math.max(0, px - radius); x <= Math.min(255, px + radius); x++) {
      const [r, g, b] = pixel(x, y);
      total++;
      if (isWaterColour(r, g, b)) water++;
    }
  }
  return total === 0 ? 0 : water / total;
}

/** "water" when most of the patch around the point is water, otherwise "land". */
export function surfaceFromPixels(pixel: (x: number, y: number) => readonly [number, number, number], px: number, py: number): "water" | "land" {
  return waterShareAround(pixel, px, py) >= WATER_SHARE ? "water" : "land";
}
