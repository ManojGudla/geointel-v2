import { useEffect, useRef, type RefObject } from "react";
import type { Map as MapLibreMap, MapMouseEvent } from "maplibre-gl";
import { useMotionPreference } from "@/hooks/useMotionPreference";
import { useMapStore } from "@/stores/mapStore";
import { useLocationStore } from "@/stores/locationStore";
import { rippleWaterAtNow } from "./waterMask";
import { CELL_PX, DAMPING, WaveField } from "./waveField";
import { createWaterGl, type WaterGl } from "./waterGl";
import { onWaterDisturb } from "./waterBus";
import "./WaterRipples.css";

/**
 * Waves under the cursor over water.
 *
 * Asked for on 30 November 2026: "is it possible to add wave animation to
 * the oceans ... while I move my cursor", then "waves realistic". Moving the
 * mouse over the sea, a lake or a river pushes the water surface down along
 * its path; the dip spreads out as rings that cross, leave a wake behind a
 * moving cursor, bounce off the shore and fade, lit like sunlight on water
 * (waveField.ts). Nothing happens over land.
 *
 * Water is read from OpenStreetMap's standard map tile under the cursor
 * (waterMask.ts), at the level the Standard basemap is showing, so with that
 * basemap the tile is already in the browser's cache. With satellite on it
 * reads one tile per few hundred metres of cursor travel, never above level
 * 15. Which cells are water is learnt as the waves reach them, read loosely
 * (src/lib/water.ts, rippleWaterAt) so the lines and labels drawn on the
 * sea are not walls, and the waves fade out along the shore (waveField.ts)
 * rather than bouncing off it: both fixed on 3 December 2026 after "glitches
 * at the land borders".
 *
 * 18 December 2026, "water effect was not natural" and "borders". The
 * cursor dragged a continuous dip behind it, a trench whose two sides lit up
 * as a white lip and a dark gash, and since it moved faster than the waves
 * could spread, its rings piled into a horn. Now it drops a ring every
 * DROP_SPACING_PX of travel, as a fingertip or a water strider does, and the
 * waves take two steps a frame, so they spread twice as fast and a quick
 * sweep leaves a wake of overlapping rings. And on the Standard map the
 * shore is read from the very tiles the map is drawing (already in the
 * browser), not a coarser level: at street level the coarse one put the
 * shore up to 15 px from where it is drawn, in steps.
 *
 * Later on 18 December, "wave need more realistic ... more interactive": the
 * waves are drawn with WebGL where the browser has it (waterGl.ts), and
 * instead of light laid over the map they bend the map itself, the way you
 * see the bottom through moving water, with the sky's sheen and the sun's
 * glints on top. The map is read in the frame that drew it, and again each
 * time it redraws while the waves run. Without WebGL, the 2D light and shade
 * below are used as before.
 *
 * Cheap by construction: a coarse grid, only the area the waves have
 * reached, no work at all once the water is calm, and the waves are
 * cleared whenever the map moves. Off when the person asks for less motion
 * (the system setting, or the app's own animation setting), and on touch
 * screens, which have no cursor.
 */

/**
 * The tile level to read: the one the 256 px Standard tiles are drawn at.
 * With the Standard map on, those are the tiles on screen, already in the
 * browser, so the shore is read where it is drawn, up to level 19. With
 * another map on, each one is a download, so never above level 15.
 */
export function rippleTileZoom(mapZoom: number, standardMapOn = false): number {
  return Math.max(0, Math.min(standardMapOn ? 19 : 15, Math.round(mapZoom + 1)));
}

/** How far around the cursor (in cells) the water is mapped as it moves; beyond that, as the waves arrive. */
export const RESOLVE_CELLS = 6;
/** One ring is dropped for every this much cursor travel over the water, and where the cursor first touches it. */
export const DROP_SPACING_PX = 18;
/** How deep a drop pushes the water, give or take 15%: real touches are never all alike, and identical ones line up into stripes. */
const DROP = 1.5;
/** A drop three and a half cells wide: smooth enough to make round waves, not the grid's own chequered ones. */
const DROP_RADIUS = 3.5;
/** Steps of the waves per frame: two, so they spread at about 360 px a second, as fast as a hand moves the cursor. */
export const STEPS_PER_FRAME = 2;
/** A jump longer than this between two cursor positions starts a new wake instead of cutting one straight line through the water. */
export const MAX_STROKE_PX = 90;

/** A steady 0 to 1 from a position, for the give-or-take in each drop (no randomness: tests and replays stay the same). */
export function dropJitter(x: number, y: number): number {
  const s = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
  return s - Math.floor(s);
}

/** Whether the waves may run at a point: true, false, or undefined while its map tile is loading. */
type WaterAt = (lat: number, lon: number, z: number) => boolean | null | undefined;

export interface WaveDeps {
  water: WaterAt;
  requestFrame: (cb: () => void) => number;
  cancelFrame: (id: number) => void;
  /** Whether the Standard map is showing, so its own tiles can be read (rippleTileZoom). */
  standardMapOn?: () => boolean;
  /** The WebGL water for this canvas, or null for the 2D light and shade. Defaults to createWaterGl. */
  makeGl?: (canvas: HTMLCanvasElement) => WaterGl | null;
  /** Screen circles the water is not drawn in: the picked place's pin, which stands on the water rather than under it. */
  keepClear?: (map: MapLibreMap) => Array<{ x: number; y: number; r: number }>;
}

/** The pin of the picked place: drawn above its point, about 36 px tall. */
function pinZone(map: MapLibreMap): Array<{ x: number; y: number; r: number }> {
  const at = useLocationStore.getState().selectedLocation;
  if (!at) return [];
  const p = map.project([at.lon, at.lat]);
  return [{ x: p.x, y: p.y - 18, r: 26 }];
}

const browserDeps = (): WaveDeps => ({
  water: rippleWaterAtNow,
  requestFrame: (cb) => window.requestAnimationFrame(cb),
  cancelFrame: (id) => window.cancelAnimationFrame(id),
  standardMapOn: () => useMapStore.getState().basemap === "standard",
  keepClear: pinZone,
});

export interface Waves {
  stop(): void;
  /** For tests: the water surface being animated, once there is one. */
  field(): WaveField | null;
}

/** Runs the waves on a canvas laid over the map, until stop(). */
export function startWaves(map: MapLibreMap, canvas: HTMLCanvasElement, deps: WaveDeps = browserDeps()): Waves {
  // WebGL water when the browser can make it; a canvas holds one kind of context, so the 2D one only without it.
  const gl = (deps.makeGl ?? createWaterGl)(canvas);
  const ctx = gl ? null : canvas.getContext("2d");
  const buffer = document.createElement("canvas");
  const bctx = gl ? null : buffer.getContext("2d");
  /** The map, read in the frame that drew it, as what lies under the water. */
  const readUnder = () => gl?.setUnder(map.getCanvas());
  let readingUnder = false;
  let field: WaveField | null = null;
  let image: ImageData | null = null;
  let frame = 0;
  let moving = false;
  let last: { x: number; y: number } | null = null;
  /** Cursor travel over the water since the last drop. */
  let travelled = 0;
  const tileZoom = () => rippleTileZoom(map.getZoom(), deps.standardMapOn?.() ?? false);

  const fit = () => {
    const width = Math.max(1, Math.round(canvas.clientWidth || map.getContainer?.()?.clientWidth || 1));
    const height = Math.max(1, Math.round(canvas.clientHeight || map.getContainer?.()?.clientHeight || 1));
    canvas.width = width;
    canvas.height = height;
    field = new WaveField(Math.ceil(width / CELL_PX), Math.ceil(height / CELL_PX));
    if (gl) {
      gl.resize(width, height, field.w, field.h);
      return;
    }
    buffer.width = field.w;
    buffer.height = field.h;
    image = bctx ? bctx.createImageData(field.w, field.h) : null;
    ctx?.clearRect(0, 0, width, height);
  };

  /** Keeps the picture of the map current while the waves run: each time the map redraws, it is read again. */
  const watchMap = (on: boolean) => {
    if (!gl || on === readingUnder) return;
    readingUnder = on;
    if (on) {
      map.on("render", readUnder);
      map.triggerRepaint?.();
    } else {
      map.off("render", readUnder);
    }
  };

  const clearAll = () => {
    if (frame) deps.cancelFrame(frame);
    frame = 0;
    field?.reset();
    image?.data.fill(0);
    ctx?.clearRect(0, 0, canvas.width, canvas.height);
    watchMap(false);
    gl?.clear();
  };

  const draw = (f: WaveField) => {
    if (gl) {
      gl.draw(f, deps.keepClear?.(map), CELL_PX);
      return;
    }
    if (!ctx || !bctx || !image || !f.active) return;
    f.shade(image.data);
    const rx = f.minX - 1;
    const ry = f.minY - 1;
    const rw = f.maxX - f.minX + 3;
    const rh = f.maxY - f.minY + 3;
    bctx.putImageData(image, 0, 0, rx, ry, rw, rh);
    ctx.clearRect(rx * CELL_PX, ry * CELL_PX, rw * CELL_PX, rh * CELL_PX);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(buffer, rx, ry, rw, rh, rx * CELL_PX, ry * CELL_PX, rw * CELL_PX, rh * CELL_PX);
  };

  const tick = () => {
    frame = 0;
    const f = field;
    if (!f) return;
    let alive = f.step(DAMPING, waterCell);
    for (let k = 1; k < STEPS_PER_FRAME && alive; k++) alive = f.step(DAMPING, waterCell);
    if (alive) {
      draw(f);
      frame = deps.requestFrame(tick);
    } else {
      // Calm: nothing left to draw, and nothing runs until the cursor stirs the water again.
      image?.data.fill(0);
      ctx?.clearRect(0, 0, canvas.width, canvas.height);
      watchMap(false);
      gl?.clear();
    }
  };

  const waterCell = (cx: number, cy: number): boolean | undefined => {
    const at = map.unproject([cx * CELL_PX + CELL_PX / 2, cy * CELL_PX + CELL_PX / 2]);
    const w = deps.water(at.lat, at.lng, tileZoom());
    return w === undefined ? undefined : w === true;
  };

  const onMove = (e: MapMouseEvent) => {
    if (moving) return;
    const { x, y } = e.point;
    if (deps.water(e.lngLat.lat, e.lngLat.lng, tileZoom()) !== true) {
      last = null;
      return;
    }
    if (last && Math.hypot(x - last.x, y - last.y) > MAX_STROKE_PX) last = null;
    if (!field) fit();
    const f = field!;
    const cx = Math.floor(x / CELL_PX);
    const cy = Math.floor(y / CELL_PX);
    f.resolveAround(cx, cy, RESOLVE_CELLS, waterCell);
    // A ring where the cursor first touches the water, then one every DROP_SPACING_PX of travel:
    // at most one a move, so a fast flick leaves a few rings, like a skipped stone, not a solid line.
    travelled = last ? travelled + Math.hypot(x - last.x, y - last.y) : DROP_SPACING_PX;
    last = { x, y };
    if (travelled < DROP_SPACING_PX) return;
    travelled = 0;
    f.disturb(x / CELL_PX, y / CELL_PX, DROP * (0.85 + 0.3 * dropJitter(x, y)), DROP_RADIUS);
    watchMap(true);
    if (!frame) frame = deps.requestFrame(tick);
  };

  const onLeave = () => {
    last = null;
    travelled = 0;
  };
  // Waves belong to the water under them: when the map moves, they are cleared.
  const onMoveStart = () => {
    moving = true;
    last = null;
    clearAll();
  };
  const onMoveEnd = () => {
    moving = false;
  };
  const onResize = () => {
    clearAll();
    fit();
  };

  // Ships under Map life push the water as they sail (waterBus.ts): rings behind every hull.
  const offDisturb = onWaterDisturb((x, y, strength) => {
    if (moving) return;
    if (!field) fit();
    const f = field!;
    const cx = Math.floor(x / CELL_PX);
    const cy = Math.floor(y / CELL_PX);
    if (cx < 1 || cy < 1 || cx >= f.w - 1 || cy >= f.h - 1) return;
    f.resolveAround(cx, cy, RESOLVE_CELLS, waterCell);
    f.disturb(x / CELL_PX, y / CELL_PX, strength, DROP_RADIUS);
    watchMap(true);
    if (!frame) frame = deps.requestFrame(tick);
  });

  map.on("mousemove", onMove);
  map.on("mouseout", onLeave);
  map.on("movestart", onMoveStart);
  map.on("moveend", onMoveEnd);
  map.on("resize", onResize);

  return {
    stop() {
      map.off("mousemove", onMove);
      map.off("mouseout", onLeave);
      map.off("movestart", onMoveStart);
      map.off("moveend", onMoveEnd);
      map.off("resize", onResize);
      offDisturb();
      clearAll();
      gl?.dispose();
    },
    field: () => field,
  };
}

export function WaterRipples({ mapRef, ready }: { mapRef: RefObject<MapLibreMap | null>; ready: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const motion = useMotionPreference();

  useEffect(() => {
    const map = mapRef.current;
    const canvas = canvasRef.current;
    if (!ready || !map || !canvas || !motion) return;
    // A mouse or trackpad only: touch screens have no cursor to follow.
    if (!window.matchMedia?.("(hover: hover) and (pointer: fine)").matches) return;
    const waves = startWaves(map, canvas);
    return () => waves.stop();
  }, [mapRef, ready, motion]);

  return <canvas ref={canvasRef} className="water-ripples" aria-hidden="true" />;
}
