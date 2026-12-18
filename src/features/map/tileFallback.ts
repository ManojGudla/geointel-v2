/**
 * Satellite tiles that never show "Map data not yet available".
 *
 * Reported 30 November 2026 at the centre of Mexico (23.66 N, 102.01 W),
 * zoom 18.2: grey cards over the whole map. Esri's World_Imagery is z19 in
 * cities but not everywhere, and where it has no tile it sends a grey
 * placeholder image instead of an error. MapLibre draws a 256 px raster at
 * zoom 18.2 with z19 tiles, so the placeholder is exactly what showed.
 *
 * Checked from a browser in India that day: the z18 tile there is a real
 * 16 KB photo, the z19 tile a 2.5 KB placeholder, and with blankTile=false
 * the z19 tile is refused instead, with no CORS headers, so fetch() rejects.
 * Wayback's older versions refuse their missing tiles the same way.
 *
 * Refusing alone is not enough. Tested with maplibre-gl 4.7.1 in Chrome
 * against a local server that serves z18 and refuses z19, opening at zoom
 * 18.2: with a 404 that carries CORS headers MapLibre drew the z18 tile
 * over 100% of the map; with a 404 without them, 0%, a blank map, because
 * the refusal reaches MapLibre as a network error. Esri's is the second
 * kind. So this
 * loader does the fallback itself: when a tile is refused, it fetches the
 * tile one level up (then two, up to MAX_LEVELS_UP), cuts out the quarter
 * that covers the missing tile, and scales it up. The result is the
 * sharpest real photo that exists for that spot, slightly soft, never a
 * grey card and never a hole.
 *
 * Tiles are addressed as `deepest://host/.../{z}/{y}/{x}` (the last three
 * numbers of the path are z, y and x, which fits both World_Imagery and the
 * Wayback archive, whose release number comes before them).
 */

export const TILE_FALLBACK_PROTOCOL = "deepest";
/** Six levels up is a 4 px corner of a tile, blown up to 256 px: no further is worth drawing. */
export const MAX_LEVELS_UP = 6;
const TILE = 256;

/** The same tile template, loaded through the fallback below. */
export function withTileFallback(httpsTemplate: string): string {
  return httpsTemplate.replace(/^https:\/\//, `${TILE_FALLBACK_PROTOCOL}://`);
}

export interface ParsedTile {
  z: number;
  y: number;
  x: number;
  /** The same address at another tile. */
  at: (z: number, y: number, x: number) => string;
}

/** Reads z, y, x from the end of a tile address, keeping any query string. */
export function parseTileUrl(url: string): ParsedTile | null {
  const m = /^(.*\/)(\d+)\/(\d+)\/(\d+)(\?[^#]*)?$/.exec(url);
  if (!m) return null;
  const [, prefix, z, y, x, query = ""] = m;
  return { z: Number(z), y: Number(y), x: Number(x), at: (zz, yy, xx) => `${prefix}${zz}/${yy}/${xx}${query}` };
}

/**
 * Which part of the tile `levelsUp` levels above covers tile (x, y): that
 * parent's x and y, and the square inside it, in pixels.
 */
export function parentCrop(x: number, y: number, levelsUp: number): { px: number; py: number; sx: number; sy: number; size: number } {
  const px = x >> levelsUp;
  const py = y >> levelsUp;
  const size = TILE >> levelsUp;
  return { px, py, sx: (x - (px << levelsUp)) * size, sy: (y - (py << levelsUp)) * size, size };
}

/** Browser pieces the loader needs, passed in so tests can stand in for them. */
export interface TileFallbackDeps {
  fetch: typeof fetch;
  /** Draws `size` x `size` pixels at (sx, sy) of the image, scaled to a whole tile, and returns the encoded tile. */
  cropToTile: (image: Blob, sx: number, sy: number, size: number) => Promise<ArrayBuffer>;
}

export async function cropToTileInBrowser(image: Blob, sx: number, sy: number, size: number): Promise<ArrayBuffer> {
  const bitmap = await createImageBitmap(image);
  try {
    if (typeof OffscreenCanvas !== "undefined") {
      const canvas = new OffscreenCanvas(TILE, TILE);
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("no 2D canvas");
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(bitmap, sx, sy, size, size, 0, 0, TILE, TILE);
      return await (await canvas.convertToBlob({ type: "image/jpeg", quality: 0.92 })).arrayBuffer();
    }
    // Older Safari: an ordinary canvas does the same.
    const canvas = document.createElement("canvas");
    canvas.width = TILE;
    canvas.height = TILE;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("no 2D canvas");
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(bitmap, sx, sy, size, size, 0, 0, TILE, TILE);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92));
    if (!blob) throw new Error("canvas did not encode");
    return await blob.arrayBuffer();
  } finally {
    bitmap.close();
  }
}

const BROWSER: TileFallbackDeps = { fetch: (...args) => fetch(...args), cropToTile: cropToTileInBrowser };

/**
 * Loads one tile, falling back to the nearest real tile above it.
 *
 * Throws only when nothing exists at any level up to MAX_LEVELS_UP, or when
 * the map cancelled the request; MapLibre then leaves the tile empty, which
 * is what it did before for any failed tile.
 */
export async function loadTileWithFallback(url: string, signal: AbortSignal, deps: TileFallbackDeps = BROWSER): Promise<{ data: ArrayBuffer }> {
  const httpsUrl = url.replace(new RegExp(`^${TILE_FALLBACK_PROTOCOL}://`), "https://");
  const tile = parseTileUrl(httpsUrl);
  const levels = tile ? Math.min(MAX_LEVELS_UP, tile.z) : 0;

  for (let up = 0; up <= levels; up++) {
    const { px, py, sx, sy, size } = tile ? parentCrop(tile.x, tile.y, up) : { px: 0, py: 0, sx: 0, sy: 0, size: TILE };
    const address = tile ? tile.at(tile.z - up, py, px) : httpsUrl;
    let response: Response;
    try {
      response = await deps.fetch(address, { signal });
    } catch (error) {
      // A refused tile (Esri's 404 has no CORS headers, so it arrives as a
      // network error) means "try the level above"; a cancelled one means stop.
      if (signal.aborted) throw error;
      continue;
    }
    if (!response.ok) continue;
    // The tile itself goes to MapLibre as it came; only a parent is decoded and cut.
    if (up === 0) return { data: await response.arrayBuffer() };
    return { data: await deps.cropToTile(await response.blob(), sx, sy, size) };
  }
  throw new Error(`No imagery for this tile, or for any of the ${levels} levels above it`);
}

let registered = false;

/**
 * Registers the `deepest://` loader with MapLibre once. Takes MapLibre's
 * addProtocol rather than importing MapLibre, so this file (and basemaps.ts,
 * which uses withTileFallback) stays importable where MapLibre is not loaded.
 */
export function ensureTileFallbackProtocol(
  addProtocol: (name: string, load: (params: { url: string }, abortController: AbortController) => Promise<{ data: ArrayBuffer }>) => void
): void {
  if (registered) return;
  registered = true;
  addProtocol(TILE_FALLBACK_PROTOCOL, (params, abortController) => loadTileWithFallback(params.url, abortController.signal));
}
