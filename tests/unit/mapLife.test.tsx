import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { Map as MapLibreMap } from "maplibre-gl";
import { MAX_SHIPS, SHIP_MIN_ZOOM, metresPerPixel, shipLengthPx, startMapLife, type LifeDeps } from "@/features/map/life/engine";
import { SHIPS } from "@/features/map/life/sprites";
import { MapLifeToggle } from "@/features/map/life/MapLifeToggle";
import { useMapLifeStore } from "@/features/map/life/lifeStore";

/**
 * Ships & planes (for fun), 18 December 2026. MOCK: the map is a flat
 * stand-in (1 px = 0.001 degree) with water east of x = 300, and the clock
 * and the dice are the test's own.
 */

const W = 800;
const H = 500;

function fakeMap(zoom = 13) {
  const map = {
    getZoom: () => zoom,
    getContainer: () => ({ clientWidth: W, clientHeight: H }),
    project: ([lng, lat]: [number, number]) => ({ x: (lng - 78) * 1000, y: (17.5 - lat) * 1000 }),
    unproject: ([x, y]: [number, number]) => ({ lng: 78 + x / 1000, lat: 17.5 - y / 1000 }),
  };
  return map as unknown as MapLibreMap;
}

/** Seeded dice, so a run is the same every time. */
function dice(seed = 7) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const COAST_X = 300;
const isWater = (lat: number, lng: number) => (lng - 78) * 1000 > COAST_X && lat > 17 && lat < 17.5;

function run(opts: { zoom?: number; water?: LifeDeps["water"] } = {}) {
  let clock = 0;
  const disturb = vi.fn();
  const layer = document.createElement("div");
  const canvas = document.createElement("canvas");
  const life = startMapLife(fakeMap(opts.zoom), layer, canvas, {
    water: opts.water ?? isWater,
    disturbWater: disturb,
    requestFrame: () => 1,
    cancelFrame: () => {},
    now: () => clock,
    random: dice(),
  });
  const advance = (ms: number) => {
    for (let t = 0; t < ms; t += 16) {
      clock += 16;
      life.step();
    }
  };
  return { life, layer, disturb, advance };
}

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useMapLifeStore.setState({ enabled: false });
});

describe("ships (MOCK map)", () => {
  it("launches ships only on water, and never sails one onto land", () => {
    const { life, advance } = run();
    let seen = 0;
    for (let k = 0; k < 120; k++) {
      advance(160);
      for (const ship of life.ships()) {
        seen++;
        expect(isWater(ship.lat, ship.lng), `${ship.model.kind} at ${ship.lng},${ship.lat}`).toBe(true);
      }
    }
    expect(seen).toBeGreaterThan(0);
    expect(life.ships().length).toBeLessThanOrEqual(MAX_SHIPS);
    life.stop();
  });

  it("pushes the water behind each ship as it sails, so the water ripples in its wake", () => {
    const { life, disturb, advance } = run();
    advance(20_000);
    expect(disturb).toHaveBeenCalled();
    for (const [x] of disturb.mock.calls) expect(x as number).toBeGreaterThan(COAST_X - 40);
    life.stop();
  });

  it("launches none on dry land, or when the map is zoomed out to a whole region", () => {
    const dry = run({ water: () => false });
    dry.advance(10_000);
    expect(dry.life.ships().length).toBe(0);
    dry.life.stop();
    const far = run({ zoom: SHIP_MIN_ZOOM - 1 });
    far.advance(10_000);
    expect(far.life.ships().length).toBe(0);
    far.life.stop();
  });

  it("draws a ship at its real length when zoomed in, and never smaller than a readable ship", () => {
    const cargo = SHIPS.cargo;
    expect(metresPerPixel(16, 0)).toBeCloseTo(40075016.686 / (512 * 65536), 6);
    expect(shipLengthPx(cargo, 16, 17.4)).toBeCloseTo(Math.min(cargo.maxPx, cargo.lengthM / metresPerPixel(16, 17.4)), 6);
    expect(shipLengthPx(cargo, 9, 17.4)).toBe(cargo.minPx);
    expect(shipLengthPx(SHIPS.sail, 20, 17.4)).toBe(SHIPS.sail.maxPx);
  });

  it("toots when tapped: a ring in the water, and a bubble that says it isn't a real ship", () => {
    const { life, layer, disturb, advance } = run();
    advance(3000);
    const ship = life.ships()[0]!;
    expect(ship).toBeTruthy();
    disturb.mockClear();
    fireEvent.click(ship.el);
    expect(disturb).toHaveBeenCalledWith(expect.any(Number), expect.any(Number), 2.6);
    const bubble = layer.querySelector(".life-bubble");
    expect(bubble?.textContent).toContain(`Toot! ${ship.name}`);
    expect(bubble?.textContent).toContain("Just for fun: not a real ship");
    life.stop();
  });
});

describe("planes (MOCK map)", () => {
  it("sends planes across with contrails, at most two at once, and lets them go when they leave", () => {
    const { life, layer, advance } = run({ water: () => false });
    advance(4000);
    expect(life.planes().length).toBeGreaterThanOrEqual(1);
    expect(life.planes()[0]!.trail.length).toBeGreaterThan(0);
    expect(layer.querySelectorAll(".life-plane-shadow").length).toBe(life.planes().length);
    const first = life.planes()[0]!;
    for (let k = 0; k < 60; k++) {
      advance(1000);
      expect(life.planes().length).toBeLessThanOrEqual(2);
    }
    expect(life.planes()).not.toContain(first);
    expect(first.el.isConnected).toBe(false);
    life.stop();
  });

  it("waggles its wings when tapped, and says it isn't a real flight", () => {
    const { life, layer, advance } = run({ water: () => false });
    advance(4000);
    const plane = life.planes()[0]!;
    fireEvent.click(plane.el);
    expect(plane.el.classList.contains("life-plane--waggle")).toBe(true);
    expect(layer.querySelector(".life-bubble")?.textContent).toContain("Just for fun: not a real flight");
    life.stop();
  });

  it("takes every ship, plane and bubble off the map when switched off", () => {
    const { life, layer, advance } = run();
    advance(8000);
    fireEvent.click(life.planes()[0]?.el ?? layer);
    life.stop();
    expect(layer.querySelectorAll(".life-ship, .life-plane, .life-plane-shadow, .life-bubble").length).toBe(0);
  });
});

describe("the switch", () => {
  it("says what this is in the same breath: decoration, not real ships or flights", () => {
    // No request for less motion.
    window.matchMedia = ((query: string) => ({ matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {} })) as unknown as typeof window.matchMedia;
    render(<MapLifeToggle />);
    expect(screen.getByText(/Decoration only: these are not real ships or flights/)).toBeTruthy();
    const box = screen.getByLabelText(/Ships & planes/) as HTMLInputElement;
    expect(box.checked).toBe(false);
    fireEvent.click(box);
    expect(useMapLifeStore.getState().enabled).toBe(true);
  });
});
