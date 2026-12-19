import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import type { Map as MapLibreMap } from "maplibre-gl";
import { KELVIN, MAX_SHIPS, SHIP_MIN_ZOOM, metresPerPixel, shipLengthPx, startMapLife, wakeArm, wakeTrack, type LifeDeps } from "@/features/map/life/engine";
import { SHIPS } from "@/features/map/life/sprites";
import { MapLifeToggle } from "@/features/map/life/MapLifeToggle";
import { useMapLifeStore } from "@/features/map/life/lifeStore";
import { HINT_AGAIN_MS, HINT_FADE_MS, HINT_SHOW_MS, shipHint, useTransientHint } from "@/features/map/life/MapLife";

/**
 * Ships & planes (for fun), 18 December 2026. MOCK: the map is a flat
 * stand-in (1 px = 0.001 degree) with water east of x = 300, and the clock
 * and the dice are the test's own.
 */

const W = 800;
const H = 500;

function fakeMap(zoom = 13) {
  const handlers = new Map<string, Array<() => void>>();
  const map = {
    setZoom: (z: number) => {
      zoom = z;
    },
    on: (type: string, fn: () => void) => handlers.set(type, [...(handlers.get(type) ?? []), fn]),
    off: (type: string, fn: () => void) => handlers.set(type, (handlers.get(type) ?? []).filter((f) => f !== fn)),
    fire: (type: string) => (handlers.get(type) ?? []).forEach((f) => f()),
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

function run(opts: { zoom?: number; water?: LifeDeps["water"]; onStatus?: LifeDeps["onStatus"] } = {}) {
  let clock = 0;
  const disturb = vi.fn();
  const layer = document.createElement("div");
  const canvas = document.createElement("canvas");
  const map = fakeMap(opts.zoom);
  const life = startMapLife(map, layer, canvas, {
    water: opts.water ?? isWater,
    disturbWater: disturb,
    requestFrame: () => 1,
    cancelFrame: () => {},
    now: () => clock,
    random: dice(),
    onStatus: opts.onStatus,
  });
  const advance = (ms: number) => {
    for (let t = 0; t < ms; t += 16) {
      clock += 16;
      life.step();
    }
  };
  const fake = map as unknown as { fire(t: string): void; setZoom(z: number): void };
  return { life, layer, disturb, advance, fire: (type: string) => fake.fire(type), setZoom: (z: number) => fake.setZoom(z) };
}

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useMapLifeStore.setState({ enabled: false, asked: false });
  localStorage.clear();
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

  // 19 December 2026: "while ships are moving waves are also not accurate and realistic". Rings
  // dropped behind every hull looked like nothing a ship leaves; the wake is now drawn as a real
  // one is: a V at Kelvin's angle, churned water behind, a bow wave.
  it("leaves a drawn V wake, not rings in the water, as it sails", () => {
    const { life, disturb, advance } = run();
    advance(20_000);
    expect(life.ships().length).toBeGreaterThan(0);
    expect(disturb).not.toHaveBeenCalled();
    for (const ship of life.ships()) expect(ship.foam.length).toBeGreaterThan(1);
    life.stop();
  });

  it("spreads the wake's arms at Kelvin's angle, about 19.5 degrees either side of the track", () => {
    // A straight track heading west from the stern at x = 0: points every 4 px.
    const track = wakeTrack(Array.from({ length: 30 }, (_, i) => ({ x: i * 4, y: 50 })));
    const beam = 8;
    for (const side of [-1, 1] as const) {
      const arm = wakeArm(track, side, beam);
      for (let i = 0; i < arm.length; i++) {
        expect(Math.abs(arm[i]!.y - 50)).toBeCloseTo(beam / 2 + i * 4 * Math.tan((19.47 * Math.PI) / 180), 6);
        expect(arm[i]!.x).toBeCloseTo(i * 4, 6);
      }
    }
    expect(KELVIN).toBeCloseTo(0.3535, 3);
    // The two arms are on opposite sides.
    expect(Math.sign(wakeArm(track, -1, beam)[5]!.y - 50)).toBe(-Math.sign(wakeArm(track, 1, beam)[5]!.y - 50));
  });

  // 19 December 2026: a container ship sitting on dry land after zooming out (the lake had shrunk
  // to a few pixels; a ship is never drawn smaller than a readable size).
  it("fades away a ship that no longer fits its water after the map moves", () => {
    let sea = true;
    const { life, advance, fire } = run({ water: (lat, lng) => (sea ? isWater(lat, lng) : false) });
    advance(6_000);
    const before = life.ships().length;
    expect(before).toBeGreaterThan(0);
    fire("movestart");
    sea = false; // the view after zooming out: that water is now too small to hold the ships
    fire("moveend");
    advance(2_000);
    expect(life.ships().length).toBe(0);
    life.stop();
  });

  it("shows no boats once zoomed out past their level, and brings them back on zooming in", () => {
    expect(SHIP_MIN_ZOOM).toBe(12);
    const { life, advance, setZoom } = run({ zoom: 13 });
    advance(6_000);
    expect(life.ships().length).toBeGreaterThan(0);
    setZoom(SHIP_MIN_ZOOM - 0.5);
    advance(1_200);
    expect(life.ships().length).toBe(0);
    advance(6_000);
    expect(life.ships().length, "none launched while zoomed out").toBe(0);
    setZoom(13);
    advance(6_000);
    expect(life.ships().length).toBeGreaterThan(0);
    life.stop();
  });

  it("fades away a ship boxed in by land instead of turning on the spot for ever", () => {
    let sea = true;
    const { life, advance } = run({ water: (lat, lng) => (sea ? isWater(lat, lng) : false) });
    advance(6_000);
    expect(life.ships().length).toBeGreaterThan(0);
    sea = false;
    advance(3_000);
    expect(life.ships().length).toBe(0);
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

  // 18 December 2026: "ships not coming". A city lake is a few per cent of the view (Hussain Sagar
  // with Hyderabad round it); ships used to need a twentieth of the view to be water before one came.
  it("puts a boat on a lake that is only a sliver of the view", () => {
    // A round lake 45 px across the middle-right: under 2% of the view.
    const lake = (lat: number, lng: number) => Math.hypot((lng - 78) * 1000 - 600, (17.5 - lat) * 1000 - 250) < 45;
    const { life, advance } = run({ water: lake });
    let first = -1;
    for (let k = 0; k < 100 && first < 0; k++) {
      advance(160);
      if (life.ships().length) first = k;
    }
    expect(first, "a boat within 16 seconds").toBeGreaterThanOrEqual(0);
    for (const ship of life.ships()) {
      expect(lake(ship.lat, ship.lng)).toBe(true);
      // Small craft only: no container ship in a city lake.
      expect(ship.model.kind === "speed" || ship.model.kind === "sail" || ship.model.kind === "ferry").toBe(true);
    }
    life.stop();
  });

  // 19 December 2026: ships and planes are on by default, so every visitor's view would ask about the
  // water, and every question is a download of a map picture. Zoomed out too far for ships, none is asked.
  it("asks nothing about the water while zoomed out too far for any ship", () => {
    const water = vi.fn(isWater);
    const far = run({ zoom: SHIP_MIN_ZOOM - 1, water });
    far.advance(10_000);
    expect(water).not.toHaveBeenCalled();
    // Zoom in: it looks for water again, and ships come.
    far.setZoom(SHIP_MIN_ZOOM + 1);
    far.advance(8_000);
    expect(water).toHaveBeenCalled();
    expect(far.life.ships().length).toBeGreaterThan(0);
    far.life.stop();
  });

  it("says where to look when no ship can sail: zoom in, or find some water", () => {
    const seen: string[] = [];
    const dry = run({ water: () => false, onStatus: (s) => seen.push(s) });
    dry.advance(5_000);
    expect(seen.at(-1)).toBe("find-water");
    dry.life.stop();
    const far: string[] = [];
    const zoomedOut = run({ zoom: SHIP_MIN_ZOOM - 1, onStatus: (s) => far.push(s) });
    zoomedOut.advance(1_000);
    expect(far.at(-1)).toBe("zoom-in");
    zoomedOut.life.stop();
    const wet: string[] = [];
    const sea = run({ onStatus: (s) => wet.push(s) });
    sea.advance(5_000);
    expect(wet).not.toContain("find-water");
    expect(wet.at(-1)).toBe("ok");
    sea.life.stop();
  });

  // 19 December 2026: "while zooming out it is hanging". Every zoom level on the way out meant new
  // water lookups, and every lookup a tile download.
  it("holds the ships still and asks nothing about water while the map is moving", () => {
    const water = vi.fn(isWater);
    const { life, advance, fire } = run({ water });
    advance(6_000);
    expect(life.ships().length).toBeGreaterThan(0);
    const before = life.ships().map((s) => [s.lng, s.lat]);
    fire("movestart");
    water.mockClear();
    advance(2_000);
    expect(water).not.toHaveBeenCalled();
    expect(life.ships().map((s) => [s.lng, s.lat])).toEqual(before);
    fire("moveend");
    advance(2_000);
    expect(water).toHaveBeenCalled();
    life.stop();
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
    useMapLifeStore.setState({ enabled: true, asked: false });
    render(<MapLifeToggle />);
    expect(screen.getByText(/Decoration only: these are not real ships or flights/)).toBeTruthy();
    const box = screen.getByLabelText(/Ships & planes/) as HTMLInputElement;
    expect(box.checked).toBe(true);
    fireEvent.click(box);
    expect(useMapLifeStore.getState().enabled).toBe(false);
    expect(box.checked).toBe(false);
    fireEvent.click(box);
    expect(useMapLifeStore.getState().enabled).toBe(true);
  });

  // 19 December 2026: "by default ships and flight need to come if they want they can stop".
  it("has ships and planes on for someone who has never touched the switch", async () => {
    localStorage.clear();
    vi.resetModules();
    const fresh = await import("@/features/map/life/lifeStore");
    expect(fresh.useMapLifeStore.getState().enabled).toBe(true);
  });

  it("keeps them off, next visit too, for someone who switched them off", async () => {
    localStorage.clear();
    vi.resetModules();
    const first = await import("@/features/map/life/lifeStore");
    first.useMapLifeStore.getState().setEnabled(false);
    vi.resetModules();
    const nextVisit = await import("@/features/map/life/lifeStore");
    expect(nextVisit.useMapLifeStore.getState().enabled).toBe(false);
    // And on again when switched back on.
    nextVisit.useMapLifeStore.getState().setEnabled(true);
    vi.resetModules();
    const third = await import("@/features/map/life/lifeStore");
    expect(third.useMapLifeStore.getState().enabled).toBe(true);
  });

  it("tells only someone who switched ships on where to find them, not everyone who opens the map", () => {
    expect(shipHint("zoom-in", false)).toBeNull();
    expect(shipHint("find-water", false)).toBeNull();
    expect(shipHint("zoom-in", true)).toBe(`Ships show from zoom level ${SHIP_MIN_ZOOM}: zoom in on a lake or the sea`);
    expect(shipHint("find-water", true)).toBe("Ships sail on water: move the map to a lake or the sea");
    expect(shipHint("ok", true)).toBeNull();
    useMapLifeStore.setState({ enabled: false, asked: false });
    useMapLifeStore.getState().setEnabled(true);
    expect(useMapLifeStore.getState().asked).toBe(true);
  });
});

// 19 December 2026: "Pop up got stucked". The hint stayed on the map for as long as you were zoomed out.
describe("the hint about finding ships", () => {
  afterEach(() => vi.useRealTimers());

  it("shows for a few seconds, fades, and is gone", () => {
    vi.useFakeTimers();
    const { result } = renderHook(({ text }) => useTransientHint(text), { initialProps: { text: "Zoom in" as string | null } });
    expect(result.current).toEqual({ text: "Zoom in", leaving: false });
    act(() => void vi.advanceTimersByTime(HINT_SHOW_MS));
    expect(result.current).toEqual({ text: "Zoom in", leaving: true });
    act(() => void vi.advanceTimersByTime(HINT_FADE_MS));
    expect(result.current.text).toBeNull();
    // Still zoomed out a minute later: it does not come back on its own.
    act(() => void vi.advanceTimersByTime(60_000));
    expect(result.current.text).toBeNull();
  });

  it("goes at once when there is nothing to say, and the same hint comes back only after a while", () => {
    vi.useFakeTimers();
    const { result, rerender } = renderHook(({ text }) => useTransientHint(text), { initialProps: { text: "Zoom in" as string | null } });
    rerender({ text: null });
    expect(result.current.text).toBeNull();
    // Zoomed out again straight away: not again so soon.
    rerender({ text: "Zoom in" });
    expect(result.current.text).toBeNull();
    // A different hint shows at once.
    rerender({ text: "Find water" });
    expect(result.current.text).toBe("Find water");
    rerender({ text: null });
    act(() => void vi.advanceTimersByTime(HINT_AGAIN_MS));
    rerender({ text: "Zoom in" });
    expect(result.current.text).toBe("Zoom in");
  });
});
