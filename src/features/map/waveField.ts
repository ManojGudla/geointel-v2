/**
 * A small patch of water surface that ripples: the classic two-buffer wave
 * simulation, run on a coarse grid over the map and shaded like light on
 * water. Pure, with no browser in it, so it is tested on its own
 * (tests/unit/waterRipples.test.tsx). WaterRipples.tsx draws it.
 *
 * Asked for on 30 November 2026: "waves realistic". The first version drew
 * white rings; real water does not. A finger drawn across water pushes the
 * surface down, the dip spreads out as rings that cross, bend round the
 * shore and fade, and what the eye sees is light: bright where the surface
 * tilts towards the sky, dark where it tilts away. That is what this does.
 *
 * Each step, every water cell's new height is half the sum of its four
 * neighbours less its own height a step ago, damped a little: a discrete
 * wave equation that travels about one cell a step. Land cells stay at
 * zero, so waves reflect off the shore. Only the rectangle the waves have
 * reached is computed, and nothing at all runs once the water is calm.
 */

/** One grid cell covers this many screen pixels: coarse enough to be cheap, fine enough to look like water once smoothed. */
export const CELL_PX = 3;
/** Each step keeps this much of the motion. Lower dies out sooner: at 60 steps a second a ripple fades in about a second and a half. */
export const DAMPING = 0.97;
/** How much each step leans towards the neighbours' average: enough to smooth grid-sized ripples, too little to slow real ones. */
export const SMOOTH = 0.02;
/*
  The shore (3 December 2026, "glitches at the land borders"). Land cells
  never move, which is a hard wall: waves bounced off it with bright jagged
  lines that traced every 3 px step of the coast. Now the water near land
  behaves like a beach: within SHORE_CELLS of land (or of water not mapped
  yet) the waves lose energy fast and their light fades out, so they die
  away along the shore instead of ringing against it.
*/
/** How far from land, in cells, the water counts as shore. Distances are counted up to SHORE_CELLS + 1, which is open water. */
export const SHORE_CELLS = 8;
/**
 * How much motion a cell keeps each step, by its distance from land (1 is
 * next to land): losses that grow gently towards the land, so the waves are
 * soaked up rather than meeting a sudden change and bouncing off it. Measured
 * on a test basin: the water right by the shore moves about a tenth as much
 * as against a plain wall.
 */
const SHORE_KEEP = Array.from({ length: SHORE_CELLS + 2 }, (_, d) => (d === 0 ? 0 : d > SHORE_CELLS ? 1 : 1 - 0.5 * ((SHORE_CELLS + 1 - d) / SHORE_CELLS) ** 2));
/** How much of its light a cell shows, by its distance from land: dark next to it, full four cells out. */
const SHORE_LIGHT = Array.from({ length: SHORE_CELLS + 2 }, (_, d) => [0, 0.2, 0.5, 0.8][d] ?? 1);
/** At most this many cells are looked up on the map in one step; the rest wait for the next. */
export const LEARN_PER_STEP = 5000;
/** Below this height everywhere, the water is calm and the animation stops. */
export const CALM = 0.004;

/** Water is 1, land 0, not known yet -1 (treated as land until it is). */
type Cell = -1 | 0 | 1;

export class WaveField {
  readonly w: number;
  readonly h: number;
  cur: Float32Array;
  prev: Float32Array;
  readonly mask: Int8Array;
  /** Distance to the nearest land or unknown cell, 0 to SHORE_CELLS + 1 (open water), kept up to date around the waves each step. */
  readonly shore: Uint8Array;
  /** The rectangle the waves have reached; empty when minX > maxX. */
  minX = 1;
  minY = 1;
  maxX = 0;
  maxY = 0;

  constructor(w: number, h: number) {
    this.w = Math.max(3, w);
    this.h = Math.max(3, h);
    this.cur = new Float32Array(this.w * this.h);
    this.prev = new Float32Array(this.w * this.h);
    this.mask = new Int8Array(this.w * this.h).fill(-1);
    this.shore = new Uint8Array(this.w * this.h);
  }

  get active(): boolean {
    return this.minX <= this.maxX;
  }

  /** Calm the water and forget where it is: the map moved, so every cell now covers somewhere else. */
  reset(): void {
    this.cur.fill(0);
    this.prev.fill(0);
    this.mask.fill(-1);
    this.minX = 1;
    this.minY = 1;
    this.maxX = 0;
    this.maxY = 0;
  }

  /** Calm the water but keep knowing which cells are water. */
  calm(): void {
    this.cur.fill(0);
    this.prev.fill(0);
    this.minX = 1;
    this.minY = 1;
    this.maxX = 0;
    this.maxY = 0;
  }

  isWater(x: number, y: number): boolean {
    return this.mask[y * this.w + x] === 1;
  }

  /**
   * Learns which cells within `r` of (cx, cy) are water, asking `isWater`
   * only about cells not known yet. `isWater` answers undefined while it
   * cannot say (its map tile is loading); such cells are asked again later.
   */
  resolveAround(cx: number, cy: number, r: number, isWater: (x: number, y: number) => boolean | undefined): void {
    const x0 = Math.max(0, cx - r);
    const x1 = Math.min(this.w - 1, cx + r);
    const y0 = Math.max(0, cy - r);
    const y1 = Math.min(this.h - 1, cy + r);
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const i = y * this.w + x;
        if (this.mask[i] !== -1) continue;
        const water = isWater(x, y);
        if (water !== undefined) this.mask[i] = (water ? 1 : 0) as Cell;
      }
    }
  }

  /** Pushes the surface down around (cx, cy), in a smooth dip `radius` cells wide, on water only. */
  disturb(cx: number, cy: number, strength: number, radius = 2): void {
    const r = Math.max(1, radius);
    for (let y = Math.max(1, Math.floor(cy - r)); y <= Math.min(this.h - 2, Math.ceil(cy + r)); y++) {
      for (let x = Math.max(1, Math.floor(cx - r)); x <= Math.min(this.w - 2, Math.ceil(cx + r)); x++) {
        const d = Math.hypot(x - cx, y - cy);
        if (d > r) continue;
        const i = y * this.w + x;
        if (this.mask[i] !== 1) continue;
        this.cur[i]! -= strength * 0.5 * (1 + Math.cos((Math.PI * d) / r));
        if (!this.active) {
          this.minX = this.maxX = x;
          this.minY = this.maxY = y;
        } else {
          this.minX = Math.min(this.minX, x);
          this.maxX = Math.max(this.maxX, x);
          this.minY = Math.min(this.minY, y);
          this.maxY = Math.max(this.maxY, y);
        }
      }
    }
  }

  private learn(x: number, y: number, isWater: (x: number, y: number) => boolean | undefined): void {
    const i = y * this.w + x;
    if (this.mask[i] !== -1) return;
    const water = isWater(x, y);
    if (water !== undefined) this.mask[i] = (water ? 1 : 0) as Cell;
  }

  /**
   * One step of the waves. Returns whether anything is still moving. With
   * `isWater`, the cells the waves reach for the first time are asked
   * whether they are water, so the waves run on past the cursor's own
   * neighbourhood and stop only at the shore.
   */
  step(damping = DAMPING, isWater?: (x: number, y: number) => boolean | undefined, learnBudget = LEARN_PER_STEP): boolean {
    if (!this.active) return false;
    // A wave travels at most one cell a step, so the area to compute grows by one each way.
    this.minX = Math.max(1, this.minX - 1);
    this.minY = Math.max(1, this.minY - 1);
    this.maxX = Math.min(this.w - 2, this.maxX + 1);
    this.maxY = Math.min(this.h - 2, this.maxY + 1);
    if (isWater) {
      // Cells in reach not known yet are asked now, within a budget so one step never stalls a frame;
      // the rest count as shore until a later step asks them (or while their map tile is still loading).
      let budget = learnBudget;
      const x0 = Math.max(0, this.minX - 1);
      const x1 = Math.min(this.w - 1, this.maxX + 1);
      for (let y = Math.max(0, this.minY - 1); y <= Math.min(this.h - 1, this.maxY + 1) && budget > 0; y++) {
        for (let i = y * this.w + x0, x = x0; x <= x1 && budget > 0; x++, i++) {
          if (this.mask[i] === -1) {
            this.learn(x, y, isWater);
            budget--;
          }
        }
      }
    }
    this.measureShore();
    const { w, cur, prev, mask, shore } = this;
    let peak = 0;
    for (let y = this.minY; y <= this.maxY; y++) {
      for (let i = y * w + this.minX, end = y * w + this.maxX; i <= end; i++) {
        if (mask[i] !== 1) {
          prev[i] = 0;
          continue;
        }
        const around = cur[i - 1]! + cur[i + 1]! + cur[i - w]! + cur[i + w]!;
        // The wave equation, plus a touch of smoothing that calms only the grid-sized wiggles real water does not have,
        // and the shore soaking the waves up as they come near land.
        const keep = damping * SHORE_KEEP[shore[i]!]!;
        const v = ((around * 0.5 - prev[i]!) * (1 - SMOOTH) + around * 0.25 * SMOOTH) * keep;
        prev[i] = v;
        const a = v < 0 ? -v : v;
        if (a > peak) peak = a;
      }
    }
    this.prev = cur;
    this.cur = prev;
    if (peak < CALM) {
      this.calm();
      return false;
    }
    return true;
  }

  /**
   * How far each cell around the waves is from land or from water not mapped
   * yet, counting diagonal steps as one and stopping at SHORE_CELLS + 1: two
   * passes over the area, one forwards and one back.
   */
  private measureShore(): void {
    const { w, mask, shore } = this;
    const cap = SHORE_CELLS + 1;
    const x0 = Math.max(0, this.minX - cap);
    const x1 = Math.min(this.w - 1, this.maxX + cap);
    const y0 = Math.max(0, this.minY - cap);
    const y1 = Math.min(this.h - 1, this.maxY + cap);
    for (let y = y0; y <= y1; y++) for (let x = x0, i = y * w + x0; x <= x1; x++, i++) shore[i] = mask[i] === 1 ? cap : 0;
    for (let y = y0; y <= y1; y++) {
      for (let x = x0, i = y * w + x0; x <= x1; x++, i++) {
        let d = shore[i]!;
        if (d === 0) continue;
        if (x > x0) d = Math.min(d, shore[i - 1]! + 1);
        if (y > y0) {
          d = Math.min(d, shore[i - w]! + 1);
          if (x > x0) d = Math.min(d, shore[i - w - 1]! + 1);
          if (x < x1) d = Math.min(d, shore[i - w + 1]! + 1);
        }
        shore[i] = d;
      }
    }
    for (let y = y1; y >= y0; y--) {
      for (let x = x1, i = y * w + x1; x >= x0; x--, i--) {
        let d = shore[i]!;
        if (d === 0) continue;
        if (x < x1) d = Math.min(d, shore[i + 1]! + 1);
        if (y < y1) {
          d = Math.min(d, shore[i + w]! + 1);
          if (x < x1) d = Math.min(d, shore[i + w + 1]! + 1);
          if (x > x0) d = Math.min(d, shore[i + w - 1]! + 1);
        }
        shore[i] = d;
      }
    }
  }

  /**
   * Light on the water, into an RGBA image one pixel per cell: white where
   * the surface tilts towards the light (from the upper left), deep blue
   * where it tilts away, clear where it is flat and on land.
   */
  shade(data: Uint8ClampedArray): void {
    if (!this.active) return;
    const { w, cur, mask, shore } = this;
    for (let y = this.minY; y <= this.maxY; y++) {
      for (let i = y * w + this.minX, end = y * w + this.maxX; i <= end; i++) {
        const o = i * 4;
        if (mask[i] !== 1) {
          data[o + 3] = 0;
          continue;
        }
        // Fades out along the shore, so the waves never draw a bright line round the coast.
        const light = SHORE_LIGHT[shore[i]!]!;
        const slope = (cur[i + 1]! - cur[i - 1]! + cur[i + w]! - cur[i - w]!) * 2.8;
        if (slope > 0) {
          // A glint: a little brighter than linear at the steepest faces, as sunlight on ripples is, but never paint-white.
          const s = Math.min(1, slope);
          data[o] = 236;
          data[o + 1] = 248;
          data[o + 2] = 255;
          data[o + 3] = Math.round(255 * light * Math.min(0.55, 0.4 * s + 0.15 * s * s));
        } else {
          const s = Math.min(1, -slope);
          data[o] = 0;
          data[o + 1] = 36;
          data[o + 2] = 70;
          data[o + 3] = Math.round(255 * light * 0.36 * s);
        }
      }
    }
  }
}
