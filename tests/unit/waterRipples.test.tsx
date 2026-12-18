import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { createRef } from "react";
import type { Map as MapLibreMap } from "maplibre-gl";

/**
 * Waves under the cursor over water. Asked for on 30 November 2026, then
 * "waves realistic". The water surface itself (WaveField) is tested with
 * real numbers. MOCK: for the component, the map is a stand-in that records
 * listeners, the water check is replaced and the canvas is a recording
 * stub, so those tests prove when waves start, stop and clear, not how they
 * look (that was checked on screen in a real browser).
 */
const mask = vi.hoisted(() => ({ water: true as boolean | null | undefined, calls: [] as Array<[number, number, number]> }));
vi.mock("../../src/features/map/waterMask", () => ({
  rippleWaterAtNow: (lat: number, lon: number, z: number) => {
    mask.calls.push([lat, lon, z]);
    return mask.water;
  },
}));

import {
  DROP_SPACING_PX,
  MAX_STROKE_PX,
  STEPS_PER_FRAME,
  WaterRipples,
  rippleTileZoom,
  startWaves,
  type WaveDeps,
} from "../../src/features/map/WaterRipples";
import { CALM, CELL_PX, LEARN_PER_STEP, SHORE_CELLS, WaveField } from "../../src/features/map/waveField";

/* ------------------------------------------------------------------ the water surface */

/** A field that is all water, or water with land where `land` says. */
function field(w = 60, h = 60, land: (x: number, y: number) => boolean = () => false): WaveField {
  const f = new WaveField(w, h);
  f.resolveAround(0, 0, Math.max(w, h), (x, y) => !land(x, y));
  return f;
}
const energy = (f: WaveField) => f.cur.reduce((sum, v) => sum + v * v, 0);

describe("the water surface", () => {
  it("spreads a dip out as a ring: the middle rises back while water further out starts to move", () => {
    const f = field();
    f.disturb(30, 30, 2, 3);
    expect(f.cur[30 * 60 + 30]).toBeLessThan(-1);
    expect(f.cur[30 * 60 + 42]).toBe(0);
    for (let k = 0; k < 10; k++) f.step();
    expect(Math.abs(f.cur[30 * 60 + 40]!)).toBeGreaterThan(0.001);
    // Rings are round: the same distance up and to the side moves alike.
    expect(f.cur[20 * 60 + 30]).toBeCloseTo(f.cur[30 * 60 + 40]!, 6);
  });

  it("dies down to calm water by itself, and then stops", () => {
    const f = field();
    f.disturb(30, 30, 2, 3);
    const start = energy(f);
    let steps = 0;
    while (f.step() && steps < 2000) steps++;
    expect(steps).toBeGreaterThan(30);
    expect(steps).toBeLessThan(600);
    expect(f.active).toBe(false);
    expect(energy(f)).toBeLessThan(start * 1e-3);
    expect(f.step()).toBe(false);
  });

  it("soaks the waves up along the shore instead of bouncing them back, and draws no line round the coast", () => {
    // Land is the right third. The same dip is made 20 cells from it, and in open water.
    // (On a test basin the water by the shore moved about a tenth as much as against a plain wall.)
    const shore = field(60, 30, (x) => x >= 40);
    const open = field(60, 30, () => false);
    shore.disturb(20, 15, 2, 3);
    open.disturb(20, 15, 2, 3);
    // How high the water gets right by the shore as the wave arrives, against the same place in open water.
    let atShore = 0;
    let atSea = 0;
    for (let k = 0; k < 40; k++) {
      shore.step();
      open.step();
      for (let y = 1; y < 29; y++) {
        for (const x of [38, 39]) {
          atShore = Math.max(atShore, Math.abs(shore.cur[y * 60 + x]!));
          atSea = Math.max(atSea, Math.abs(open.cur[y * 60 + x]!));
        }
      }
    }
    expect(atSea).toBeGreaterThan(0.01);
    expect(atShore).toBeLessThan(atSea * 0.6);
    // The cell next to land is never lit more than a fifth as strongly as the water four cells out.
    const lit = field(60, 30, (x) => x >= 40);
    lit.disturb(36, 15, 2, 3);
    for (let k = 0; k < 3; k++) lit.step();
    const data = new Uint8ClampedArray(60 * 30 * 4);
    lit.shade(data);
    let edge = 0;
    for (let y = 1; y < 29; y++) edge = Math.max(edge, data[(y * 60 + 39) * 4 + 3]!);
    expect(lit.shore[15 * 60 + 39]).toBe(1);
    expect(lit.shore[15 * 60 + 30]).toBe(SHORE_CELLS + 1);
    expect(edge).toBeLessThanOrEqual(Math.ceil(255 * 0.2 * 0.55));
  });

  it("looks up no more than its budget of new cells in one step", () => {
    const f = new WaveField(200, 200);
    f.resolveAround(100, 100, 3, () => true);
    f.disturb(100, 100, 2, 3);
    // A wide area to learn at once, as after a quick sweep across the screen.
    f.disturb(20, 20, 0, 1);
    f.minX = 1;
    f.minY = 1;
    f.maxX = 198;
    f.maxY = 198;
    let asked = 0;
    f.step(undefined, () => (asked++, true));
    expect(asked).toBe(LEARN_PER_STEP);
    f.step(undefined, () => (asked++, true));
    expect(asked).toBe(2 * LEARN_PER_STEP);
  });

  it("never moves the land, and stops at the shore", () => {
    // Land is the right third; water the rest.
    const f = field(60, 30, (x) => x >= 40);
    f.disturb(20, 15, 2, 3);
    let peakBehindShore = 0;
    for (let k = 0; k < 120; k++) {
      f.step();
      for (let y = 0; y < 30; y++) for (let x = 40; x < 60; x++) peakBehindShore = Math.max(peakBehindShore, Math.abs(f.cur[y * 60 + x]!));
    }
    expect(peakBehindShore).toBe(0);
  });

  it("is not pushed down on land at all", () => {
    const f = field(20, 20, () => true);
    f.disturb(10, 10, 2, 3);
    expect(energy(f)).toBe(0);
    expect(f.active).toBe(false);
  });

  it("is lit like water: bright on one side of a wave, dark on the other, clear where flat and on land", () => {
    const f = field(40, 40, (x) => x >= 36);
    f.disturb(20, 20, 2, 3);
    for (let k = 0; k < 6; k++) f.step();
    const data = new Uint8ClampedArray(40 * 40 * 4);
    f.shade(data);
    let bright = 0;
    let dark = 0;
    for (let i = 0; i < 40 * 40; i++) {
      if (data[i * 4 + 3]! === 0) continue;
      // The sheen is a sky white (242, 250, 255); the shade is the water's deeper blue (16, 86, 120).
      if (data[i * 4]! > 200) bright++;
      else dark++;
    }
    expect(bright).toBeGreaterThan(10);
    expect(dark).toBeGreaterThan(10);
    for (let y = 0; y < 40; y++) expect(data[(y * 40 + 37) * 4 + 3]).toBe(0);
  });

  it("lights the water gently and in its own colours, never a white lip or a navy gash", () => {
    // 18 December 2026, "water effect was not natural": the old light went up to 55% white and 36% navy.
    const f = field(60, 60);
    f.disturb(30, 30, 3, 3.5);
    for (let k = 0; k < 4; k++) f.step();
    const data = new Uint8ClampedArray(60 * 60 * 4);
    f.shade(data);
    let glint = 0;
    let shade = 0;
    for (let i = 0; i < 60 * 60; i++) {
      const a = data[i * 4 + 3]!;
      if (a === 0) continue;
      if (data[i * 4]! > 200) glint = Math.max(glint, a);
      else {
        shade = Math.max(shade, a);
        // The shade is blue water, not navy: plenty of blue and green in it.
        expect(data[i * 4 + 2]!).toBeGreaterThanOrEqual(110);
        expect(data[i * 4 + 1]!).toBeGreaterThanOrEqual(80);
      }
    }
    expect(glint).toBeGreaterThan(40);
    expect(shade).toBeGreaterThan(25);
    expect(glint).toBeLessThanOrEqual(Math.round(255 * 0.42));
    expect(shade).toBeLessThanOrEqual(Math.round(255 * 0.26));
  });

  it("hands the WebGL water its slopes, shore light and where the water is", () => {
    const f = field(40, 20, (x) => x >= 34);
    f.disturb(15, 10, 2, 3.5);
    for (let k = 0; k < 3; k++) f.step();
    const data = new Uint8Array(40 * 20 * 4);
    f.encodeSurface(data);
    const at = (x: number, y: number) => Array.from(data.subarray((y * 40 + x) * 4, (y * 40 + x) * 4 + 4));
    // Land: nothing drawn.
    expect(at(36, 10)[3]).toBe(0);
    // Open water: drawn, in full light; right by the shore, much dimmer.
    expect(at(15, 10)[3]).toBe(255);
    expect(at(15, 10)[2]).toBe(255);
    expect(at(33, 10)[2]).toBeLessThanOrEqual(Math.round(255 * 0.2));
    // The wave's two sides slope opposite ways, across and down.
    expect(Math.sign(at(10, 10)[0]! - 128)).toBe(-Math.sign(at(20, 10)[0]! - 128));
    expect(Math.sign(at(15, 5)[1]! - 128)).toBe(-Math.sign(at(15, 15)[1]! - 128));
  });

  it("asks about each cell once, and again only if its map tile was still loading", () => {
    const f = new WaveField(10, 10);
    const asked = new Map<string, number>();
    const ask = (x: number, y: number) => {
      const key = `${x},${y}`;
      asked.set(key, (asked.get(key) ?? 0) + 1);
      return x === 5 && y === 5 && asked.get(key)! < 2 ? undefined : true;
    };
    f.resolveAround(5, 5, 2, ask);
    f.resolveAround(5, 5, 2, ask);
    expect(asked.get("4,4")).toBe(1);
    expect(asked.get("5,5")).toBe(2);
    expect(f.isWater(5, 5)).toBe(true);
  });

  it("learns where the water is as the waves reach it, so they run on past the cursor", () => {
    const f = new WaveField(60, 60);
    f.resolveAround(30, 30, 4, () => true);
    f.disturb(30, 30, 2, 3);
    for (let k = 0; k < 15; k++) f.step(undefined, () => true);
    expect(f.isWater(30, 44)).toBe(true);
    expect(Math.abs(f.cur[44 * 60 + 30]!)).toBeGreaterThan(CALM / 10);
  });
});

/* ------------------------------------------------------------------ the component (MOCK) */

type Handler = (e: { point: { x: number; y: number }; lngLat: { lat: number; lng: number } }) => void;
type WaterDeps = Omit<WaveDeps, "water">;

function fakeMap(zoom = 9) {
  const handlers: Record<string, Handler[]> = {};
  const map = {
    on: (type: string, fn: Handler) => (handlers[type] ??= []).push(fn),
    off: (type: string, fn: Handler) => (handlers[type] = (handlers[type] ?? []).filter((h) => h !== fn)),
    getZoom: () => zoom,
    unproject: ([x, y]: [number, number]) => ({ lng: 59.6 + x / 1000, lat: 19.4 - y / 1000 }),
    getContainer: () => ({ clientWidth: 300, clientHeight: 150 }),
  };
  const fire = (type: string, x = 0, y = 0) => handlers[type]?.forEach((h) => h({ point: { x, y }, lngLat: { lat: 19.4 - y / 1000, lng: 59.6 + x / 1000 } }));
  return { map: map as unknown as MapLibreMap, fire, handlers };
}

function stubContext() {
  return {
    clearRect: vi.fn(),
    putImageData: vi.fn(),
    drawImage: vi.fn(),
    createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
    imageSmoothingEnabled: true,
  };
}

/** Frames run only when the test says so. */
function frames() {
  let queue: Array<() => void> = [];
  const deps: WaterDeps = {
    requestFrame: (cb) => {
      queue.push(cb);
      return queue.length;
    },
    cancelFrame: () => {
      queue = [];
    },
  };
  const run = (n: number) => {
    for (let k = 0; k < n && queue.length; k++) {
      const next = queue;
      queue = [];
      next.forEach((cb) => cb());
    }
  };
  return { deps, run, pending: () => queue.length };
}

function setMedia({ reduce = false, hover = true }: { reduce?: boolean; hover?: boolean }) {
  window.matchMedia = ((query: string) => ({
    matches: query.includes("prefers-reduced-motion") ? reduce : query.includes("hover") ? hover : false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
}

let ctx: ReturnType<typeof stubContext>;
beforeEach(() => {
  mask.water = true;
  mask.calls = [];
  ctx = stubContext();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() => ctx as unknown as CanvasRenderingContext2D);
  setMedia({});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("waves under the cursor (MOCK map and canvas)", () => {
  it("stirs the water where the cursor moves over it, and draws the waves until they calm", () => {
    const { map, fire } = fakeMap();
    const f = frames();
    const waves = startWaves(map, document.createElement("canvas"), { water: (...a) => (mask.calls.push(a), mask.water), ...f.deps });
    fire("mousemove", 150, 75);
    fire("mousemove", 180, 80);
    expect(f.pending()).toBe(1);
    const field = waves.field()!;
    expect(field.w).toBe(Math.ceil(300 / CELL_PX));
    expect(field.active).toBe(true);
    f.run(5);
    expect(ctx.drawImage).toHaveBeenCalled();
    f.run(2000);
    expect(f.pending()).toBe(0);
    expect(field.active).toBe(false);
    waves.stop();
  });

  it("does nothing over land, or while the map tile is still loading", () => {
    const { map, fire } = fakeMap();
    const f = frames();
    const waves = startWaves(map, document.createElement("canvas"), { water: () => mask.water, ...f.deps });
    mask.water = false;
    fire("mousemove", 100, 100);
    mask.water = undefined;
    fire("mousemove", 140, 100);
    expect(f.pending()).toBe(0);
    expect(waves.field()).toBeNull();
    waves.stop();
  });

  it("starts a new wake after a long jump instead of cutting a straight line through the water", () => {
    const { map, fire } = fakeMap();
    const f = frames();
    const waves = startWaves(map, document.createElement("canvas"), { water: () => mask.water, ...f.deps });
    fire("mousemove", 20, 75);
    const field = waves.field()!;
    const midway = Math.floor(75 / CELL_PX) * field.w + Math.floor((20 + MAX_STROKE_PX + 40) / 2 / CELL_PX);
    fire("mousemove", 20 + MAX_STROKE_PX + 40, 75);
    expect(field.cur[midway]).toBe(0);
    waves.stop();
  });

  it("clears the waves when the map moves, and ignores the cursor while it is moving", () => {
    const { map, fire } = fakeMap();
    const f = frames();
    const waves = startWaves(map, document.createElement("canvas"), { water: () => mask.water, ...f.deps });
    fire("mousemove", 150, 75);
    expect(waves.field()!.active).toBe(true);
    fire("movestart");
    expect(waves.field()!.active).toBe(false);
    expect(f.pending()).toBe(0);
    fire("mousemove", 160, 75);
    expect(waves.field()!.active).toBe(false);
    fire("moveend");
    fire("mousemove", 170, 75);
    expect(waves.field()!.active).toBe(true);
    waves.stop();
  });

  it("drops a ring every few pixels of travel instead of dragging a trench, at most one a move", () => {
    // 18 December 2026: a continuous dip along the path lit up as a white lip and a dark gash.
    const { map, fire } = fakeMap();
    const f = frames();
    const drops = vi.spyOn(WaveField.prototype, "disturb");
    const waves = startWaves(map, document.createElement("canvas"), { water: () => mask.water, ...f.deps });
    // Ten px a move: a ring where the cursor first touches the water, then one each DROP_SPACING_PX.
    for (let x = 60; x <= 140; x += 10) fire("mousemove", x, 75);
    const at = drops.mock.calls.map(([cx]) => Math.round(cx * CELL_PX));
    expect(at[0]).toBe(60);
    expect(at.length).toBe(1 + Math.floor(80 / (Math.ceil(DROP_SPACING_PX / 10) * 10)));
    for (let k = 1; k < at.length; k++) expect(at[k]! - at[k - 1]!).toBeGreaterThanOrEqual(DROP_SPACING_PX);
    // A quick flick across the water: one ring where it lands, not a line of them.
    drops.mockClear();
    fire("mousemove", 140 + MAX_STROKE_PX - 5, 75);
    expect(drops).toHaveBeenCalledTimes(1);
    waves.stop();
  });

  it("spreads the waves two cells a frame, fast enough to keep up with a moving hand", () => {
    const { map, fire } = fakeMap();
    const f = frames();
    const waves = startWaves(map, document.createElement("canvas"), { water: () => mask.water, ...f.deps });
    fire("mousemove", 150, 75);
    const field = waves.field()!;
    const before = field.minX;
    f.run(1);
    expect(before - field.minX).toBe(STEPS_PER_FRAME);
    expect(STEPS_PER_FRAME).toBe(2);
    waves.stop();
  });

  it("draws with the WebGL water when there is one, reads the map under it while the waves run, and keeps the pin dry", () => {
    // MOCK WebGL: a recording stand-in for waterGl.ts.
    const { map, fire, handlers } = fakeMap();
    const f = frames();
    const calls: string[] = [];
    const zones: unknown[] = [];
    const gl = {
      setUnder: vi.fn(() => calls.push("setUnder")),
      hasUnder: () => true,
      resize: vi.fn(() => calls.push("resize")),
      draw: vi.fn((_field: unknown, keepClear: unknown) => {
        calls.push("draw");
        zones.push(keepClear);
      }),
      clear: vi.fn(() => calls.push("clear")),
      dispose: vi.fn(() => calls.push("dispose")),
    };
    const repaint = vi.fn();
    Object.assign(map, { getCanvas: () => document.createElement("canvas"), triggerRepaint: repaint });
    const waves = startWaves(map, document.createElement("canvas"), {
      water: () => mask.water,
      makeGl: () => gl,
      keepClear: () => [{ x: 150, y: 57, r: 26 }],
      ...f.deps,
    });
    fire("mousemove", 150, 75);
    expect(calls).toContain("resize");
    // The map is read in its next frame, and again each time it redraws while the waves run.
    expect(repaint).toHaveBeenCalled();
    expect(handlers.render?.length).toBe(1);
    fire("render");
    expect(gl.setUnder).toHaveBeenCalledTimes(1);
    f.run(3);
    expect(gl.draw).toHaveBeenCalled();
    expect(zones.at(-1)).toEqual([{ x: 150, y: 57, r: 26 }]);
    // Calm: cleared, and the map no longer read.
    f.run(2000);
    expect(gl.clear).toHaveBeenCalled();
    expect(handlers.render?.length ?? 0).toBe(0);
    waves.stop();
    expect(gl.dispose).toHaveBeenCalled();
  });

  it("on the Standard map, reads the very tiles it draws, up to level 19, so the waves meet the shore where it is drawn", () => {
    expect(rippleTileZoom(16.4, true)).toBe(17);
    expect(rippleTileZoom(18.7, true)).toBe(19);
    expect(rippleTileZoom(21, true)).toBe(19);
    // On another map each tile is a download: still never above 15.
    expect(rippleTileZoom(16.4, false)).toBe(15);
    const { map, fire } = fakeMap(16.4);
    const f = frames();
    const asked: number[] = [];
    const waves = startWaves(map, document.createElement("canvas"), {
      water: (_lat, _lon, z) => (asked.push(z), true),
      standardMapOn: () => true,
      ...f.deps,
    });
    fire("mousemove", 150, 75);
    expect(new Set(asked)).toEqual(new Set([17]));
    waves.stop();
  });

  it("reads the tile level the Standard map is drawn at, capped at 15", () => {
    expect(rippleTileZoom(9.2)).toBe(10);
    expect(rippleTileZoom(13.6)).toBe(15);
    expect(rippleTileZoom(18)).toBe(15);
    expect(rippleTileZoom(-1)).toBe(0);
    const { map, fire } = fakeMap(4.4);
    const ref = createRef<MapLibreMap | null>() as { current: MapLibreMap | null };
    ref.current = map;
    render(<WaterRipples mapRef={ref} ready={true} />);
    fire("mousemove", 10, 10);
    expect(mask.calls[0]?.[2]).toBe(5);
  });

  it("stays still for people who ask for less motion, and on touch screens", () => {
    const mount = (map: MapLibreMap) => {
      const ref = createRef<MapLibreMap | null>() as { current: MapLibreMap | null };
      ref.current = map;
      return render(<WaterRipples mapRef={ref} ready={true} />);
    };
    setMedia({ reduce: true });
    const still = fakeMap();
    mount(still.map);
    expect(still.handlers.mousemove ?? []).toHaveLength(0);
    cleanup();
    setMedia({ hover: false });
    const touch = fakeMap();
    mount(touch.map);
    expect(touch.handlers.mousemove ?? []).toHaveLength(0);
  });

  it("draws on a canvas that never takes a click, and lets go of the map when it unmounts", () => {
    const { map, handlers } = fakeMap();
    const ref = createRef<MapLibreMap | null>() as { current: MapLibreMap | null };
    ref.current = map;
    const view = render(<WaterRipples mapRef={ref} ready={true} />);
    const canvas = view.container.querySelector("canvas.water-ripples");
    expect(canvas?.getAttribute("aria-hidden")).toBe("true");
    expect(handlers.mousemove).toHaveLength(1);
    expect(handlers.movestart).toHaveLength(1);
    view.unmount();
    expect(handlers.mousemove).toHaveLength(0);
    expect(handlers.movestart).toHaveLength(0);
  });
});
