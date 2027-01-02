import {
  ClampToEdgeWrapping,
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  NoColorSpace,
  RGBAFormat,
  RepeatWrapping,
  SRGBColorSpace,
  UnsignedByteType,
  type ColorSpace,
} from "three";

/**
 * The realistic view's textures, drawn by code when it starts: no image is
 * downloaded, so nothing is licensed from anyone and nothing waits on the
 * network. Each facade covers four window bays by four floors, so the
 * pattern repeats every four windows rather than every one, and the lit
 * windows at night are scattered, not a grid.
 */

/** A small fast generator with a seed, so the same city gets the same windows every time. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0 || 0x9e3779b9;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Smooth value noise that wraps at `period` cells, for textures that tile without a seam. */
export function tileNoise(seed: number, period: number): (x: number, y: number) => number {
  const rnd = seeded(seed);
  const grid = new Float32Array(period * period);
  for (let i = 0; i < grid.length; i++) grid[i] = rnd();
  const at = (x: number, y: number) => grid[(((y % period) + period) % period) * period + (((x % period) + period) % period)]!;
  return (x: number, y: number) => {
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const fx = x - x0;
    const fy = y - y0;
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    const a = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * sx;
    const b = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * sx;
    return a + (b - a) * sy;
  };
}

export const FACADE_SIZE = 256;
/** A facade texture spans this many bays across and floors up. */
export const FACADE_REPEAT = 4;

export type FacadeKind = "glass" | "office" | "apartment" | "lowrise";
export const FACADE_KINDS: readonly FacadeKind[] = ["glass", "office", "apartment", "lowrise"];

export interface FacadeSet {
  /** Colour (sRGB). */
  map: DataTexture;
  /** Green: roughness, blue: metalness (three.js reads them from those channels). */
  surface: DataTexture;
  /** Lit windows at night (sRGB). */
  emissive: DataTexture;
}

function texture(data: Uint8Array, size: number, colorSpace: ColorSpace): DataTexture {
  const t = new DataTexture(data, size, size, RGBAFormat, UnsignedByteType);
  t.wrapS = RepeatWrapping;
  t.wrapT = RepeatWrapping;
  t.magFilter = LinearFilter;
  t.minFilter = LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.colorSpace = colorSpace;
  t.needsUpdate = true;
  return t;
}

interface Px {
  rgb: [number, number, number];
  rough: number;
  metal: number;
  glow: [number, number, number];
}

/**
 * One facade, drawn pixel by pixel: `paint` says what is at a point in a
 * cell (u and v from 0 to 1, one bay by one floor) and which cell it is in.
 */
function drawFacade(seed: number, paint: (u: number, v: number, cell: number, rnd: number, noise: number) => Px): FacadeSet {
  const size = FACADE_SIZE;
  const cellPx = size / FACADE_REPEAT;
  const map = new Uint8Array(size * size * 4);
  const surface = new Uint8Array(size * size * 4);
  const emissive = new Uint8Array(size * size * 4);
  const rnd = seeded(seed);
  const cellRandom = Array.from({ length: FACADE_REPEAT * FACADE_REPEAT }, () => rnd());
  const noise = tileNoise(seed * 7 + 3, 32);
  const fine = tileNoise(seed * 13 + 5, 128);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const cx = Math.floor(x / cellPx);
      const cy = Math.floor(y / cellPx);
      const cell = cy * FACADE_REPEAT + cx;
      const u = (x % cellPx) / cellPx;
      // v counts up the wall: texture row 0 is the top of the image, so flip it.
      const v = 1 - (y % cellPx) / cellPx;
      const n = noise((x / size) * 32, (y / size) * 32) * 0.6 + fine((x / size) * 128, (y / size) * 128) * 0.4;
      const p = paint(u, v, cell, cellRandom[cell]!, n);
      const i = (y * size + x) * 4;
      map[i] = p.rgb[0];
      map[i + 1] = p.rgb[1];
      map[i + 2] = p.rgb[2];
      map[i + 3] = 255;
      surface[i] = 255;
      surface[i + 1] = Math.round(p.rough * 255);
      surface[i + 2] = Math.round(p.metal * 255);
      surface[i + 3] = 255;
      emissive[i] = p.glow[0];
      emissive[i + 1] = p.glow[1];
      emissive[i + 2] = p.glow[2];
      emissive[i + 3] = 255;
    }
  }
  return { map: texture(map, size, SRGBColorSpace), surface: texture(surface, size, NoColorSpace), emissive: texture(emissive, size, SRGBColorSpace) };
}

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const shade = (rgb: [number, number, number], k: number): [number, number, number] => [
  Math.max(0, Math.min(255, Math.round(rgb[0] * k))),
  Math.max(0, Math.min(255, Math.round(rgb[1] * k))),
  Math.max(0, Math.min(255, Math.round(rgb[2] * k))),
];
const DARK: [number, number, number] = [0, 0, 0];
/** Warm tungsten and cool LED light, as a city's windows are at night. */
const WARM: [number, number, number] = [255, 196, 120];
const COOL: [number, number, number] = [214, 228, 255];

/** Curtain-wall glass: the towers of HITEC City and the Financial District. */
function glass(seed: number): FacadeSet {
  return drawFacade(seed, (u, v, _cell, r, n) => {
    const mullion = u < 0.03 || Math.abs(u - 0.5) < 0.015 || u > 0.97;
    const spandrel = v < 0.13;
    if (mullion) return { rgb: shade([168, 176, 182], 0.9 + n * 0.2), rough: 0.35, metal: 0.9, glow: DARK };
    if (spandrel) return { rgb: shade([40, 56, 66], 0.9 + n * 0.2), rough: 0.25, metal: 0.6, glow: DARK };
    const panel = u < 0.5 ? 0 : 1;
    const tint = 0.85 + ((r * 7 + panel * 0.31) % 1) * 0.3;
    const lit = (r * 3.7 + panel * 0.53) % 1 < 0.38;
    return {
      rgb: shade([48, 82, 98], tint + n * 0.08),
      rough: 0.05 + n * 0.05,
      metal: 0.75,
      glow: lit ? shade((r * 11) % 1 < 0.5 ? COOL : WARM, 0.55 + n * 0.3) : DARK,
    };
  });
}

/** Ribbon windows between concrete bands: offices and commercial blocks. */
function office(seed: number): FacadeSet {
  return drawFacade(seed, (u, v, _cell, r, n) => {
    const band = v < 0.36;
    if (band) return { rgb: shade([214, 206, 190], 0.88 + n * 0.22), rough: 0.85, metal: 0, glow: DARK };
    const mullion = u % 0.25 < 0.03;
    if (mullion) return { rgb: shade([120, 126, 130], 0.9 + n * 0.2), rough: 0.4, metal: 0.8, glow: DARK };
    const lit = (r * 5.3 + Math.floor(u * 4) * 0.27) % 1 < 0.42;
    return { rgb: shade([58, 74, 86], 0.9 + n * 0.15), rough: 0.08, metal: 0.55, glow: lit ? shade(COOL, 0.6 + n * 0.3) : DARK };
  });
}

/** Punched windows, balconies and the odd air-conditioner: apartment blocks. */
function apartment(seed: number): FacadeSet {
  return drawFacade(seed, (u, v, _cell, r, n) => {
    const wall: Px = { rgb: shade([226, 222, 214], 0.86 + n * 0.24), rough: 0.9, metal: 0, glow: DARK };
    const inWindow = u > 0.2 && u < 0.8 && v > 0.28 && v < 0.86;
    const frame = inWindow && (u < 0.24 || u > 0.76 || v < 0.32 || v > 0.82 || Math.abs(u - 0.5) < 0.02);
    const balcony = r < 0.45 && v > 0.16 && v < 0.27 && u > 0.1 && u < 0.9;
    const railing = r < 0.45 && v > 0.27 && v < 0.42 && u > 0.1 && u < 0.9 && (u * 40) % 1 < 0.25;
    const ac = r > 0.78 && u > 0.82 && u < 0.97 && v > 0.32 && v < 0.5;
    if (ac) return { rgb: shade([196, 198, 196], 0.95 + n * 0.1), rough: 0.6, metal: 0.3, glow: DARK };
    if (railing) return { rgb: shade([70, 72, 74], 1), rough: 0.5, metal: 0.7, glow: DARK };
    if (balcony) return { rgb: shade([150, 146, 140], 0.9 + n * 0.2), rough: 0.9, metal: 0, glow: DARK };
    if (frame) return { rgb: shade([240, 240, 236], 0.95), rough: 0.6, metal: 0, glow: DARK };
    if (inWindow) {
      const lit = (r * 9.1) % 1 < 0.32;
      return { rgb: shade([40, 48, 56], 0.9 + n * 0.2), rough: 0.1, metal: 0.3, glow: lit ? shade(WARM, 0.6 + n * 0.35) : DARK };
    }
    return wall;
  });
}

/** Painted plaster with small windows and shutters: houses and shops. */
function lowrise(seed: number): FacadeSet {
  return drawFacade(seed, (u, v, _cell, r, n) => {
    const inWindow = u > 0.32 && u < 0.68 && v > 0.36 && v < 0.78;
    const shutter = r > 0.6 && inWindow && (u < 0.4 || u > 0.6);
    const sill = u > 0.29 && u < 0.71 && v > 0.32 && v < 0.36;
    if (shutter) return { rgb: shade(r > 0.8 ? [60, 110, 96] : [70, 96, 140], 0.85 + n * 0.2), rough: 0.7, metal: 0, glow: DARK };
    if (sill) return { rgb: shade([200, 196, 188], 0.9), rough: 0.9, metal: 0, glow: DARK };
    if (inWindow) {
      const lit = (r * 6.7) % 1 < 0.28;
      return { rgb: shade([44, 46, 50], 0.9 + n * 0.2), rough: 0.15, metal: 0.2, glow: lit ? shade(WARM, 0.55 + n * 0.3) : DARK };
    }
    // Weathering: darker towards the ground.
    const grime = mix(0.82, 1, Math.min(1, v * 1.4));
    return { rgb: shade([232, 226, 214], (0.84 + n * 0.26) * grime), rough: 0.93, metal: 0, glow: DARK };
  });
}

export function facadeSet(kind: FacadeKind, seed = 1): FacadeSet {
  switch (kind) {
    case "glass":
      return glass(seed);
    case "office":
      return office(seed + 1);
    case "apartment":
      return apartment(seed + 2);
    default:
      return lowrise(seed + 3);
  }
}

/** Metres of roof one roof texture covers. */
export const ROOF_TILE_METRES = 16;

/**
 * A flat concrete roof seen from above: stains, a tar seam, and the black
 * plastic water tanks that stand on most roofs in Indian cities.
 */
export function roofTexture(seed = 11): { map: DataTexture; surface: DataTexture } {
  const size = 256;
  const map = new Uint8Array(size * size * 4);
  const surface = new Uint8Array(size * size * 4);
  const noise = tileNoise(seed, 16);
  const fine = tileNoise(seed + 1, 96);
  const rnd = seeded(seed);
  const tanks = Array.from({ length: 2 }, () => ({ x: rnd() * size, y: rnd() * size, r: 8 + rnd() * 4 }));
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const n = noise((x / size) * 16, (y / size) * 16) * 0.7 + fine((x / size) * 96, (y / size) * 96) * 0.3;
      let rgb = shade([172, 168, 160], 0.78 + n * 0.34);
      let rough = 0.92;
      const seam = Math.abs(((x + y * 0.02) % 128) - 64) < 1.2;
      if (seam) rgb = shade([90, 88, 86], 1);
      for (const t of tanks) {
        // Wrapped distance, so a tank at the edge carries on across the seam.
        const dx = Math.min(Math.abs(x - t.x), size - Math.abs(x - t.x));
        const dy = Math.min(Math.abs(y - t.y), size - Math.abs(y - t.y));
        const d = Math.hypot(dx, dy);
        if (d < t.r) {
          rgb = shade([26, 28, 30], 0.9 + (1 - d / t.r) * 0.5);
          rough = 0.45;
        } else if (d < t.r + 3) {
          rgb = shade(rgb, 0.7);
        }
      }
      const i = (y * size + x) * 4;
      map.set([...rgb, 255], i);
      surface.set([255, Math.round(rough * 255), 0, 255], i);
    }
  }
  return { map: texture(map, size, SRGBColorSpace), surface: texture(surface, size, NoColorSpace) };
}

/**
 * Small waves for the water's surface, as a normal map that tiles: a sum of
 * waves whose wave numbers are whole, so the edges meet, plus a little noise.
 */
export function waterNormalTexture(seed = 21): DataTexture {
  const size = 256;
  const data = new Uint8Array(size * size * 4);
  const rnd = seeded(seed);
  const waves = Array.from({ length: 14 }, (_, i) => {
    const k = 1 + Math.floor(rnd() * (3 + i));
    const angle = rnd() * Math.PI * 2;
    return { kx: Math.round(Math.cos(angle) * k), ky: Math.round(Math.sin(angle) * k) || 1, a: 1 / (1 + i * 0.35), p: rnd() * Math.PI * 2 };
  });
  const noise = tileNoise(seed + 3, 64);
  const height = (x: number, y: number) => {
    let h = 0;
    for (const w of waves) h += w.a * Math.sin(((w.kx * x + w.ky * y) / size) * Math.PI * 2 + w.p);
    return h + noise((x / size) * 64, (y / size) * 64) * 0.8;
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = height(x + 1, y) - height(x - 1, y);
      const dy = height(x, y + 1) - height(x, y - 1);
      const nx = -dx * 0.35;
      const ny = -dy * 0.35;
      const len = Math.hypot(nx, ny, 1);
      const i = (y * size + x) * 4;
      data[i] = Math.round(((nx / len) * 0.5 + 0.5) * 255);
      data[i + 1] = Math.round(((ny / len) * 0.5 + 0.5) * 255);
      data[i + 2] = Math.round(((1 / len) * 0.5 + 0.5) * 255);
      data[i + 3] = 255;
    }
  }
  return texture(data, size, NoColorSpace);
}

/** White water: foam for the shore and the wakes, as a tiling alpha pattern. */
export function foamTexture(seed = 31): DataTexture {
  const size = 128;
  const data = new Uint8Array(size * size * 4);
  const a = tileNoise(seed, 16);
  const b = tileNoise(seed + 1, 48);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const n = a((x / size) * 16, (y / size) * 16) * 0.55 + b((x / size) * 48, (y / size) * 48) * 0.45;
      const v = Math.max(0, Math.min(1, (n - 0.42) * 3.2));
      const i = (y * size + x) * 4;
      data.set([255, 255, 255, Math.round(v * 255)], i);
    }
  }
  return texture(data, size, NoColorSpace);
}

/** A soft round dot for particles. */
export function softDotTexture(): DataTexture {
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x + 0.5 - size / 2, y + 0.5 - size / 2) / (size / 2);
      const v = Math.max(0, 1 - d);
      data.set([255, 255, 255, Math.round(v * v * (3 - 2 * v) * 255)], (y * size + x) * 4);
    }
  }
  const t = texture(data, size, NoColorSpace);
  t.wrapS = ClampToEdgeWrapping;
  t.wrapT = ClampToEdgeWrapping;
  return t;
}
