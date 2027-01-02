/**
 * How much the realistic view draws, by the device it runs on.
 *
 * Every effect costs the graphics chip: a planar reflection draws the whole
 * scene a second time, shadows a third, and ambient occlusion, light shafts
 * and bloom each add passes over every pixel. A desktop graphics card has
 * room for all of it; a phone does not, and a phone that runs hot drains its
 * battery and slows down. So there are four levels, one picked for the
 * device to start with, and a governor that steps down a level while the
 * frames come too slowly (and never back up on its own, so it does not
 * flicker between two).
 */

export type Tier = "low" | "medium" | "high" | "ultra";
export type QualitySetting = "auto" | Tier;

export interface TierSettings {
  /** Share of the screen's pixels the 3D scene is drawn at (the map itself stays sharp). */
  renderScale: number;
  /** Shadow map size; 0 for no shadows. */
  shadowMapSize: number;
  /** Softness of the shadow edge (PCF filter radius). */
  shadowRadius: number;
  /** Planar reflection at this share of the scene's size; 0 reflects only the sky. */
  reflectionScale: number;
  ambientOcclusion: boolean;
  /** Light shafts from the sun (screen-space volumetric light). */
  godRays: boolean;
  bloom: boolean;
  /** Multisampled antialiasing samples. */
  msaa: number;
  /** The most frames a second it asks for. */
  maxFps: number;
  /** The most particles alive at once (spray, wakes, contrails, dust). */
  particles: number;
}

export const TIERS: Record<Tier, TierSettings> = {
  low: { renderScale: 0.6, shadowMapSize: 1024, shadowRadius: 2, reflectionScale: 0, ambientOcclusion: false, godRays: false, bloom: false, msaa: 0, maxFps: 30, particles: 300 },
  medium: { renderScale: 0.8, shadowMapSize: 2048, shadowRadius: 3, reflectionScale: 0.35, ambientOcclusion: true, godRays: true, bloom: false, msaa: 0, maxFps: 45, particles: 700 },
  high: { renderScale: 1, shadowMapSize: 2048, shadowRadius: 4, reflectionScale: 0.5, ambientOcclusion: true, godRays: true, bloom: true, msaa: 4, maxFps: 60, particles: 1500 },
  ultra: { renderScale: 1, shadowMapSize: 4096, shadowRadius: 5, reflectionScale: 1, ambientOcclusion: true, godRays: true, bloom: true, msaa: 4, maxFps: 60, particles: 2500 },
};

export const TIER_ORDER: readonly Tier[] = ["low", "medium", "high", "ultra"];

export interface DeviceInfo {
  /** A touch screen is the main pointer: a phone or tablet. */
  coarsePointer: boolean;
  /** navigator.hardwareConcurrency. */
  cores: number;
  /** navigator.deviceMemory, where the browser gives it (Chrome), in GB. */
  memoryGb?: number;
  /** window.devicePixelRatio. */
  pixelRatio: number;
  /** Screen size in CSS pixels. */
  width: number;
  height: number;
  /** The graphics chip's name, where the browser gives it (WEBGL_debug_renderer_info). */
  gpu?: string;
}

/** Software rendering, or a chip too weak for more than the lightest level. */
const SOFTWARE_GPU = /swiftshader|llvmpipe|software|basic render/i;
const WEAK_GPU = /mali-[gt]?[4-7]\d|adreno \(tm\) [3-5]\d\d|powervr|intel\(r\) (hd|uhd) graphics [1-6]\d\d\b/i;
const STRONG_GPU = /nvidia|geforce|rtx|radeon rx|apple m[1-9]|apple gpu/i;

/** The level a device starts at. */
export function autoTier(device: DeviceInfo): Tier {
  const gpu = device.gpu ?? "";
  if (SOFTWARE_GPU.test(gpu)) return "low";
  if (device.coarsePointer) {
    // Phones and tablets: light, lighter still on a weak chip or little memory.
    if (WEAK_GPU.test(gpu) || (device.memoryGb !== undefined && device.memoryGb <= 4) || device.cores <= 4) return "low";
    return "medium";
  }
  if (WEAK_GPU.test(gpu) || device.cores <= 2) return "medium";
  // A big, dense screen has far more pixels to fill.
  const pixels = device.width * device.height * device.pixelRatio * device.pixelRatio;
  if (STRONG_GPU.test(gpu) && device.cores >= 8 && pixels <= 5_000_000) return "ultra";
  return "high";
}

export function resolveTier(setting: QualitySetting, device: DeviceInfo): Tier {
  return setting === "auto" ? autoTier(device) : setting;
}

/**
 * Steps down a level when the frames are too slow for a while: below 24
 * frames a second over two seconds of drawing, after a few seconds' grace
 * at the start (shaders compile, tiles arrive). Only with automatic quality:
 * a level the person picked is kept.
 */
export class FrameGovernor {
  private times: number[] = [];
  private startedAt: number | null = null;
  private lastChangeAt = -Infinity;
  constructor(
    private readonly graceMs = 4000,
    private readonly windowMs = 2000,
    private readonly minFps = 24
  ) {}

  /** Records a frame; returns true when it is time to step down. */
  frame(now: number): boolean {
    this.startedAt ??= now;
    this.times.push(now);
    while (this.times.length > 2 && now - this.times[0]! > this.windowMs) this.times.shift();
    if (now - this.startedAt < this.graceMs || now - this.lastChangeAt < this.graceMs) return false;
    if (this.times.length < 3) return false;
    const span = now - this.times[0]!;
    if (span < this.windowMs * 0.9) return false;
    return this.fps() < this.minFps;
  }

  fps(): number {
    if (this.times.length < 2) return 0;
    const span = this.times[this.times.length - 1]! - this.times[0]!;
    return span > 0 ? ((this.times.length - 1) * 1000) / span : 0;
  }

  /** After a step down: start measuring afresh. */
  changed(now: number): void {
    this.lastChangeAt = now;
    this.times = [];
  }
}

export function lowerTier(tier: Tier): Tier | null {
  const i = TIER_ORDER.indexOf(tier);
  return i > 0 ? TIER_ORDER[i - 1]! : null;
}
