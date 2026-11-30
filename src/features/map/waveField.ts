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
/** Each step keeps this much of the motion. Lower dies out sooner: at 60 steps a second a ripple lasts about two seconds. */
export const DAMPING = 0.978;
/** How much each step leans towards the neighbours' average: enough to smooth grid-sized ripples, too little to slow real ones. */
export const SMOOTH = 0.02;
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
  step(damping = DAMPING, isWater?: (x: number, y: number) => boolean | undefined): boolean {
    if (!this.active) return false;
    // A wave travels at most one cell a step, so the area to compute grows by one each way.
    this.minX = Math.max(1, this.minX - 1);
    this.minY = Math.max(1, this.minY - 1);
    this.maxX = Math.min(this.w - 2, this.maxX + 1);
    this.maxY = Math.min(this.h - 2, this.maxY + 1);
    if (isWater) {
      // Any cell in the area not known yet is asked now (each is asked once, unless its tile was still loading).
      for (let y = this.minY; y <= this.maxY; y++) {
        for (let i = y * this.w + this.minX, x = this.minX; x <= this.maxX; x++, i++) if (this.mask[i] === -1) this.learn(x, y, isWater);
      }
    }
    const { w, cur, prev, mask } = this;
    let peak = 0;
    for (let y = this.minY; y <= this.maxY; y++) {
      for (let i = y * w + this.minX, end = y * w + this.maxX; i <= end; i++) {
        if (mask[i] !== 1) {
          prev[i] = 0;
          continue;
        }
        const around = cur[i - 1]! + cur[i + 1]! + cur[i - w]! + cur[i + w]!;
        // The wave equation, plus a touch of smoothing that calms only the grid-sized wiggles real water does not have.
        const v = ((around * 0.5 - prev[i]!) * (1 - SMOOTH) + around * 0.25 * SMOOTH) * damping;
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
   * Light on the water, into an RGBA image one pixel per cell: white where
   * the surface tilts towards the light (from the upper left), deep blue
   * where it tilts away, clear where it is flat and on land.
   */
  shade(data: Uint8ClampedArray): void {
    if (!this.active) return;
    const { w, cur, mask } = this;
    for (let y = this.minY; y <= this.maxY; y++) {
      for (let i = y * w + this.minX, end = y * w + this.maxX; i <= end; i++) {
        const o = i * 4;
        if (mask[i] !== 1) {
          data[o + 3] = 0;
          continue;
        }
        const slope = (cur[i + 1]! - cur[i - 1]! + cur[i + w]! - cur[i - w]!) * 3;
        if (slope > 0) {
          // A glint: brighter than linear at the steepest faces, as sunlight on ripples is.
          const s = Math.min(1, slope);
          data[o] = 255;
          data[o + 1] = 255;
          data[o + 2] = 255;
          data[o + 3] = Math.round(255 * Math.min(0.85, 0.55 * s + 0.35 * s * s));
        } else {
          const s = Math.min(1, -slope);
          data[o] = 6;
          data[o + 1] = 48;
          data[o + 2] = 86;
          data[o + 3] = Math.round(255 * 0.42 * s);
        }
      }
    }
  }
}
