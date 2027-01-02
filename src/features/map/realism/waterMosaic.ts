import { DataTexture, LinearFilter, LinearMipmapLinearFilter, NoColorSpace, RGFormat, UnsignedByteType } from "three";
import { isWaterColour, isWaterishColour } from "@/lib/water";

/**
 * Where the water is, as a texture for the realistic view's water shader.
 *
 * The maps here are pictures (raster tiles), not shapes, so there is no
 * outline of a lake to draw. What the app already has is OpenStreetMap's
 * standard tile, where water is always the same pale blue: the waves under
 * the cursor and the ships read it (waterMask.ts, src/lib/water.ts). The
 * same tiles, read for every pixel and laid side by side, make a mask of the
 * water in view: red is water or not, green is the same blurred, which says
 * how near the shore a point is (for the foam along it).
 *
 * Lettering and lines drawn on the water (a lake's name, a ferry route) are
 * other colours, so on their own they would punch holes in it: a small
 * closing (grow the water, then shrink it back) fills anything a few pixels
 * wide, as the letters are.
 */

export type TilePixels = { data: Uint8ClampedArray };
export type TileSource = (z: number, x: number, y: number) => TilePixels | null | undefined;

export const TILE = 256;
/** The most tiles across (and down) the mosaic takes: 6 x 6 = 1536 px square. */
export const MAX_TILES_ACROSS = 6;
/** Letters and thin lines on the water up to about this many pixels either side are closed over. */
export const CLOSE_RADIUS = 2;
/** The shore's blur, in pixels, for the foam. */
export const SHORE_BLUR = 4;

/** Water (255) or not (0) for every pixel of a tile. */
export function classifyTile(pixels: Uint8ClampedArray): Uint8Array {
  const out = new Uint8Array(TILE * TILE);
  for (let i = 0, p = 0; i < out.length; i++, p += 4) {
    const r = pixels[p]!;
    const g = pixels[p + 1]!;
    const b = pixels[p + 2]!;
    out[i] = isWaterColour(r, g, b) || isWaterishColour(r, g, b) ? 255 : 0;
  }
  return out;
}

/** A running maximum (grow) or minimum (shrink) along rows then columns. */
function morph(mask: Uint8Array, w: number, h: number, r: number, grow: boolean): Uint8Array {
  const tmp = new Uint8Array(mask.length);
  const out = new Uint8Array(mask.length);
  const pick = grow ? Math.max : Math.min;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let v = mask[y * w + x]!;
      for (let k = 1; k <= r; k++) {
        v = pick(v, mask[y * w + Math.max(0, x - k)]!, mask[y * w + Math.min(w - 1, x + k)]!);
      }
      tmp[y * w + x] = v;
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let v = tmp[y * w + x]!;
      for (let k = 1; k <= r; k++) {
        v = pick(v, tmp[Math.max(0, y - k) * w + x]!, tmp[Math.min(h - 1, y + k) * w + x]!);
      }
      out[y * w + x] = v;
    }
  }
  return out;
}

/** Grow then shrink: fills gaps up to 2r pixels wide inside the water and leaves the shore where it was. */
export function closeHoles(mask: Uint8Array, w: number, h: number, r = CLOSE_RADIUS): Uint8Array {
  if (r <= 0) return mask;
  return morph(morph(mask, w, h, r, true), w, h, r, false);
}

/** A box blur, rows then columns. */
export function boxBlur(mask: Uint8Array, w: number, h: number, r: number): Uint8Array {
  const tmp = new Float32Array(mask.length);
  const out = new Uint8Array(mask.length);
  const n = 2 * r + 1;
  for (let y = 0; y < h; y++) {
    let sum = 0;
    for (let k = -r; k <= r; k++) sum += mask[y * w + Math.min(w - 1, Math.max(0, k))]!;
    for (let x = 0; x < w; x++) {
      tmp[y * w + x] = sum / n;
      sum += mask[y * w + Math.min(w - 1, x + r + 1)]! - mask[y * w + Math.max(0, x - r)]!;
    }
  }
  for (let x = 0; x < w; x++) {
    let sum = 0;
    for (let k = -r; k <= r; k++) sum += tmp[Math.min(h - 1, Math.max(0, k)) * w + x]!;
    for (let y = 0; y < h; y++) {
      out[y * w + x] = Math.round(sum / n);
      sum += tmp[Math.min(h - 1, y + r + 1) * w + x]! - tmp[Math.max(0, y - r) * w + x]!;
    }
  }
  return out;
}

/** The level to read for a map zoom: a level below the map's, so one tile covers more ground. */
export function mosaicZoom(mapZoom: number): number {
  return Math.max(10, Math.min(16, Math.round(mapZoom) - 1));
}

export interface MosaicBounds {
  z: number;
  x0: number;
  y0: number;
  /** Tiles across and down. */
  nx: number;
  ny: number;
}

/**
 * The tiles to read for an area (Mercator, 0 to 1): as fine as the map's
 * zoom asks for, coarser when the area would need more than 6 x 6 of them.
 */
export function mosaicBounds(area: { x0: number; y0: number; x1: number; y1: number }, mapZoom: number): MosaicBounds {
  let z = mosaicZoom(mapZoom);
  for (;;) {
    const n = 2 ** z;
    const x0 = Math.floor(Math.max(0, area.x0) * n);
    const y0 = Math.floor(Math.max(0, area.y0) * n);
    const x1 = Math.floor(Math.min(0.999999, area.x1) * n);
    const y1 = Math.floor(Math.min(0.999999, area.y1) * n);
    const nx = x1 - x0 + 1;
    const ny = y1 - y0 + 1;
    if ((nx <= MAX_TILES_ACROSS && ny <= MAX_TILES_ACROSS) || z <= 8) {
      return { z, x0, y0, nx: Math.min(nx, MAX_TILES_ACROSS), ny: Math.min(ny, MAX_TILES_ACROSS) };
    }
    z--;
  }
}

const key = (z: number, x: number, y: number) => `${z}/${x}/${y}`;

export class WaterMosaic {
  /** Red: water; green: the water blurred (near the shore it is between 0 and 1). */
  texture: DataTexture | null = null;
  bounds: MosaicBounds | null = null;
  /** Tiles still loading in the current mosaic. */
  waiting = 0;
  /** Any water at all in it. */
  hasWater = false;
  private masks = new Map<string, Uint8Array | null>();
  private built = "";

  constructor(private readonly source: TileSource) {}

  /** The mask for a tile, worked out once; undefined while it loads. */
  private tileMask(z: number, x: number, y: number): Uint8Array | null | undefined {
    const k = key(z, x, y);
    if (this.masks.has(k)) return this.masks.get(k)!;
    const pixels = this.source(z, x, y);
    if (pixels === undefined) return undefined;
    const mask = pixels ? closeHoles(classifyTile(pixels.data), TILE, TILE) : null;
    this.masks.set(k, mask);
    if (this.masks.size > 96) this.masks.delete(this.masks.keys().next().value as string);
    return mask;
  }

  /**
   * Brings the mosaic up to date for an area. Returns true when the texture
   * changed (new tiles, or a new area).
   */
  update(area: { x0: number; y0: number; x1: number; y1: number }, mapZoom: number): boolean {
    const b = mosaicBounds(area, mapZoom);
    let waiting = 0;
    const tiles: Array<Uint8Array | null | undefined> = [];
    for (let ty = 0; ty < b.ny; ty++) {
      for (let tx = 0; tx < b.nx; tx++) {
        const m = this.tileMask(b.z, b.x0 + tx, b.y0 + ty);
        if (m === undefined) waiting++;
        tiles.push(m);
      }
    }
    const state = `${b.z}/${b.x0}/${b.y0}/${b.nx}/${b.ny}:${tiles.map((t) => (t === undefined ? "w" : t ? "m" : "n")).join("")}`;
    this.waiting = waiting;
    if (state === this.built) return false;
    this.built = state;
    const w = b.nx * TILE;
    const h = b.ny * TILE;
    const water = new Uint8Array(w * h);
    let any = false;
    tiles.forEach((m, i) => {
      if (!m) return;
      const ox = (i % b.nx) * TILE;
      const oy = Math.floor(i / b.nx) * TILE;
      for (let y = 0; y < TILE; y++) {
        const row = m.subarray(y * TILE, (y + 1) * TILE);
        water.set(row, (oy + y) * w + ox);
        if (!any && row.some((v) => v > 0)) any = true;
      }
    });
    const shore = boxBlur(water, w, h, SHORE_BLUR);
    const data = new Uint8Array(w * h * 2);
    for (let i = 0; i < water.length; i++) {
      data[i * 2] = water[i]!;
      data[i * 2 + 1] = shore[i]!;
    }
    this.texture?.dispose();
    const t = new DataTexture(data, w, h, RGFormat, UnsignedByteType);
    t.magFilter = LinearFilter;
    t.minFilter = LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.colorSpace = NoColorSpace;
    t.unpackAlignment = 1;
    t.needsUpdate = true;
    this.texture = t;
    this.bounds = b;
    this.hasWater = any;
    return true;
  }

  /** The mosaic's corners in Mercator. */
  mercatorRect(): { x0: number; y0: number; x1: number; y1: number } | null {
    const b = this.bounds;
    if (!b) return null;
    const n = 2 ** b.z;
    return { x0: b.x0 / n, y0: b.y0 / n, x1: (b.x0 + b.nx) / n, y1: (b.y0 + b.ny) / n };
  }

  dispose(): void {
    this.texture?.dispose();
    this.texture = null;
    this.masks.clear();
    this.built = "";
  }
}
