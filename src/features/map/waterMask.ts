import { rippleWaterAt, surfaceFromPixels, tilePixelAt, tileUrl, WATER_TILE_ZOOM } from "@/lib/water";

/**
 * The browser's half of "is this point on water?" (see src/lib/water.ts).
 *
 * Reads OpenStreetMap's standard tile, the same image the Standard basemap
 * draws (so with that basemap on, it usually comes straight from the
 * browser's cache), into a small canvas and looks at the pixels around the
 * point. Used by the property panel (no property type on water) and by the
 * waves under the cursor (WaterRipples.tsx).
 *
 * Tiles are kept in memory, at most MAX_TILES of them, so moving the cursor
 * across the sea costs one download per tile, not one per movement.
 */

type Pixels = { data: Uint8ClampedArray };

const MAX_TILES = 64;
const ready = new Map<string, Pixels | null>();
const pending = new Map<string, Promise<Pixels | null>>();

async function readTile(url: string): Promise<Pixels | null> {
  try {
    const response = await fetch(url, { mode: "cors" });
    if (!response.ok) return null;
    const bitmap = await createImageBitmap(await response.blob());
    try {
      if (typeof OffscreenCanvas !== "undefined") {
        const ctx = new OffscreenCanvas(256, 256).getContext("2d");
        if (!ctx) return null;
        ctx.drawImage(bitmap, 0, 0);
        return ctx.getImageData(0, 0, 256, 256);
      }
      const canvas = document.createElement("canvas");
      canvas.width = 256;
      canvas.height = 256;
      const ctx = canvas.getContext("2d");
      if (!ctx) return null;
      ctx.drawImage(bitmap, 0, 0);
      return ctx.getImageData(0, 0, 256, 256);
    } finally {
      bitmap.close();
    }
  } catch {
    return null;
  }
}

function remember(key: string, pixels: Pixels | null): void {
  ready.set(key, pixels);
  if (ready.size > MAX_TILES) ready.delete(ready.keys().next().value as string);
}

function loadTile(z: number, x: number, y: number): Promise<Pixels | null> {
  const key = `${z}/${x}/${y}`;
  if (ready.has(key)) return Promise.resolve(ready.get(key) ?? null);
  let job = pending.get(key);
  if (!job) {
    job = readTile(tileUrl({ z, x, y })).then((pixels) => {
      pending.delete(key);
      remember(key, pixels);
      return pixels;
    });
    pending.set(key, job);
  }
  return job;
}

function judge(pixels: Pixels, px: number, py: number, readCover = false): "water" | "land" | "open" {
  return surfaceFromPixels(
    (x, y) => {
      const i = (y * 256 + x) * 4;
      return [pixels.data[i]!, pixels.data[i + 1]!, pixels.data[i + 2]!];
    },
    px,
    py,
    readCover
  );
}

/**
 * Water, built-up land ("land") or open land with nothing built drawn
 * around it ("open") at the point, or null when the map tile could not be
 * read. The property panel asks this.
 */
export async function surfaceAt(lat: number, lon: number, z = WATER_TILE_ZOOM): Promise<"water" | "land" | "open" | null> {
  const t = tilePixelAt(lat, lon, z);
  const pixels = await loadTile(t.z, t.x, t.y);
  return pixels ? judge(pixels, t.px, t.py, z === WATER_TILE_ZOOM) : null;
}

/**
 * The same answer without waiting: undefined while the tile is still
 * loading (the load is started), so a cursor moving every few milliseconds
 * never waits on the network.
 */
export function surfaceAtNow(lat: number, lon: number, z: number): "water" | "land" | "open" | null | undefined {
  const t = tilePixelAt(lat, lon, z);
  const key = `${t.z}/${t.x}/${t.y}`;
  if (!ready.has(key)) {
    void loadTile(t.z, t.x, t.y);
    return undefined;
  }
  const pixels = ready.get(key);
  return pixels ? judge(pixels, t.px, t.py) : null;
}

/**
 * Whether the waves may run at the point (src/lib/water.ts, rippleWaterAt):
 * undefined while its tile is loading (asking starts the load), null when
 * the tile cannot be read.
 */
export function rippleWaterAtNow(lat: number, lon: number, z: number): boolean | null | undefined {
  const t = tilePixelAt(lat, lon, z);
  const key = `${t.z}/${t.x}/${t.y}`;
  if (!ready.has(key)) {
    void loadTile(t.z, t.x, t.y);
    return undefined;
  }
  const pixels = ready.get(key);
  if (!pixels) return null;
  return rippleWaterAt(
    (x, y) => {
      const i = (y * 256 + x) * 4;
      return [pixels.data[i]!, pixels.data[i + 1]!, pixels.data[i + 2]!];
    },
    t.px,
    t.py
  );
}

/** Only for tests. */
export function resetWaterMask(): void {
  ready.clear();
  pending.clear();
}
