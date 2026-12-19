import { afterEach, describe, expect, it, vi } from "vitest";
import type { Map as MapLibreMap } from "maplibre-gl";
import { ZoomLevelControl, formatZoom } from "@/features/map/ZoomLevelControl";

/*
  The live zoom level (19 December 2026: "show the real time zoom level at
  any where where it fits"). MOCK: a stand-in map with a zoom and its events,
  and the test's own animation frames.
*/

function fakeMap(zoom: number) {
  const handlers = new Map<string, Set<() => void>>();
  return {
    map: {
      getZoom: () => zoom,
      on: (type: string, fn: () => void) => handlers.set(type, new Set([...(handlers.get(type) ?? []), fn])),
      off: (type: string, fn: () => void) => handlers.get(type)?.delete(fn),
    } as unknown as MapLibreMap,
    zoomTo: (z: number) => {
      zoom = z;
      for (const fn of handlers.get("zoom") ?? []) fn();
    },
    listeners: () => handlers.get("zoom")?.size ?? 0,
  };
}

function frames() {
  const queue = new Map<number, FrameRequestCallback>();
  let id = 0;
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    queue.set(++id, cb);
    return id;
  });
  vi.stubGlobal("cancelAnimationFrame", (n: number) => queue.delete(n));
  return {
    pending: () => queue.size,
    flush: () => {
      const due = [...queue.values()];
      queue.clear();
      for (const cb of due) cb(0);
    },
  };
}

afterEach(() => vi.unstubAllGlobals());

describe("the zoom level", () => {
  it("is written with one decimal place", () => {
    expect(formatZoom(12)).toBe("12.0");
    expect(formatZoom(9.43)).toBe("9.4");
    expect(formatZoom(11.96)).toBe("12.0");
    expect(formatZoom(0)).toBe("0.0");
  });

  it("shows the map's zoom from the start, and changes as the map zooms, at most once a frame", () => {
    const raf = frames();
    const m = fakeMap(9.43);
    const control = new ZoomLevelControl();
    const el = control.onAdd(m.map);
    expect(el.textContent).toBe("Zoom 9.4");
    expect(el.classList.contains("maplibregl-ctrl-group")).toBe(true);
    // A zoom animation fires many events in one frame: one redraw.
    m.zoomTo(10.2);
    m.zoomTo(10.6);
    m.zoomTo(11.98);
    expect(raf.pending()).toBe(1);
    raf.flush();
    expect(el.textContent).toBe("Zoom 12.0");
    m.zoomTo(12.44);
    raf.flush();
    expect(el.textContent).toBe("Zoom 12.4");
    control.onRemove();
  });

  it("lets go of the map when taken off it", () => {
    const raf = frames();
    const m = fakeMap(5);
    const control = new ZoomLevelControl();
    const el = control.onAdd(m.map);
    document.body.appendChild(el);
    expect(m.listeners()).toBe(1);
    m.zoomTo(6);
    control.onRemove();
    expect(m.listeners()).toBe(0);
    expect(raf.pending()).toBe(0);
    expect(document.body.contains(el)).toBe(false);
  });
});
