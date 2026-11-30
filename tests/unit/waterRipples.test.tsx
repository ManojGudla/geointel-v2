import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import { createRef } from "react";
import type { Map as MapLibreMap } from "maplibre-gl";

/**
 * Waves under the cursor over water. Asked for on 30 November 2026.
 * MOCK: the map is a stand-in that records listeners, and the water check
 * is replaced, so this proves when ripples appear, not how they look.
 */
const mask = vi.hoisted(() => ({ surface: "water" as "water" | "land" | null | undefined, calls: [] as Array<[number, number, number]> }));
vi.mock("../../src/features/map/waterMask", () => ({
  surfaceAtNow: (lat: number, lon: number, z: number) => {
    mask.calls.push([lat, lon, z]);
    return mask.surface;
  },
}));

import { WaterRipples, rippleTileZoom } from "../../src/features/map/WaterRipples";

type Handler = (e: { point: { x: number; y: number }; lngLat: { lat: number; lng: number } }) => void;

function fakeMap(zoom = 9) {
  const handlers: Record<string, Handler[]> = {};
  const map = {
    on: (type: string, fn: Handler) => (handlers[type] ??= []).push(fn),
    off: (type: string, fn: Handler) => (handlers[type] = (handlers[type] ?? []).filter((h) => h !== fn)),
    getZoom: () => zoom,
  };
  const move = (x: number, y: number) => act(() => handlers.mousemove?.forEach((h) => h({ point: { x, y }, lngLat: { lat: 19.4, lng: 59.6 } })));
  return { map: map as unknown as MapLibreMap, move, handlers };
}

function setMedia({ reduce = false, hover = true }: { reduce?: boolean; hover?: boolean }) {
  window.matchMedia = ((query: string) => ({
    matches: query.includes("prefers-reduced-motion") ? reduce : query.includes("hover") ? hover : false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
}

function mount(map: MapLibreMap) {
  const ref = createRef<MapLibreMap | null>() as { current: MapLibreMap | null };
  ref.current = map;
  return render(<WaterRipples mapRef={ref} ready={true} />);
}

let now = 0;
beforeEach(() => {
  mask.surface = "water";
  mask.calls = [];
  now = 1000;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  setMedia({});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("waves under the cursor", () => {
  it("ripples out from the cursor on water, one per stretch of movement", () => {
    const { map, move } = fakeMap();
    const { container } = mount(map);
    move(100, 100);
    now += 100;
    move(105, 102); // 5 px on: too close for a new ripple
    now += 100;
    move(140, 120);
    const ripples = container.querySelectorAll(".water-ripple");
    expect(ripples).toHaveLength(2);
    expect((ripples[0] as HTMLElement).style.left).toBe("100px");
    expect((ripples[1] as HTMLElement).style.top).toBe("120px");
  });

  it("does nothing over land, or while the map tile is still loading", () => {
    const { map, move } = fakeMap();
    const { container } = mount(map);
    mask.surface = "land";
    move(100, 100);
    mask.surface = undefined;
    now += 100;
    move(200, 200);
    expect(container.querySelectorAll(".water-ripple")).toHaveLength(0);
  });

  it("reads the tile level the Standard map is drawn at, capped at 15", () => {
    expect(rippleTileZoom(9.2)).toBe(10);
    expect(rippleTileZoom(13.6)).toBe(15);
    expect(rippleTileZoom(18)).toBe(15);
    expect(rippleTileZoom(-1)).toBe(0);
    const { map, move } = fakeMap(4.4);
    mount(map);
    move(10, 10);
    expect(mask.calls[0]?.[2]).toBe(5);
  });

  it("never piles up: at most 14 ripples at once", () => {
    const { map, move } = fakeMap();
    const { container } = mount(map);
    for (let i = 0; i < 30; i++) {
      now += 100;
      move(30 * i, 10);
    }
    expect(container.querySelectorAll(".water-ripple").length).toBeLessThanOrEqual(14);
  });

  it("stays still for people who ask for less motion, and on touch screens", () => {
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

  it("lets go of the map when it unmounts", () => {
    const { map, handlers } = fakeMap();
    const view = mount(map);
    expect(handlers.mousemove).toHaveLength(1);
    view.unmount();
    expect(handlers.mousemove).toHaveLength(0);
  });
});
