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
const mask = vi.hoisted(() => ({ surface: "water" as "water" | "land" | null | undefined, calls: [] as Array<[number, number, number]> }));
vi.mock("../../src/features/map/waterMask", () => ({
  surfaceAtNow: (lat: number, lon: number, z: number) => {
    mask.calls.push([lat, lon, z]);
    return mask.surface;
  },
}));

import { WaterRipples, rippleTileZoom, startWaves, type WaveDeps } from "../../src/features/map/WaterRipples";
import { CALM, CELL_PX, WaveField } from "../../src/features/map/waveField";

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
      if (data[i * 4]! === 255) bright++;
      else dark++;
    }
    expect(bright).toBeGreaterThan(10);
    expect(dark).toBeGreaterThan(10);
    for (let y = 0; y < 40; y++) expect(data[(y * 40 + 37) * 4 + 3]).toBe(0);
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
  const deps: Omit<WaveDeps, "surface"> = {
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
  mask.surface = "water";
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
    const waves = startWaves(map, document.createElement("canvas"), { surface: (...a) => (mask.calls.push(a), mask.surface), ...f.deps });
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
    const waves = startWaves(map, document.createElement("canvas"), { surface: () => mask.surface, ...f.deps });
    mask.surface = "land";
    fire("mousemove", 100, 100);
    mask.surface = undefined;
    fire("mousemove", 140, 100);
    expect(f.pending()).toBe(0);
    expect(waves.field()).toBeNull();
    waves.stop();
  });

  it("clears the waves when the map moves, and ignores the cursor while it is moving", () => {
    const { map, fire } = fakeMap();
    const f = frames();
    const waves = startWaves(map, document.createElement("canvas"), { surface: () => mask.surface, ...f.deps });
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
