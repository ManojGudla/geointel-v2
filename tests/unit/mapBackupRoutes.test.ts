import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeReqRes } from "./testUtils";
import type { TileElements, TileFootprint } from "../../api/_lib/tileBackups";

/**
 * Nearby places, Area evidence, Site and construction, and 3D buildings when
 * Overpass is down (14 December 2026: no public Overpass server had answered
 * this app since 7 December). MOCK: Overpass and the map-tile backups are
 * replaced, so this proves the routes' wiring (when the backup is asked,
 * what the answer says about itself, how long it may be kept), not the data.
 * tests/unit/tileBackups.test.ts covers reading the tiles.
 */

const state = vi.hoisted(() => ({
  fail: false,
  hang: false,
  health: "unknown" as "unknown" | "degraded",
  overpassCalls: 0,
  overpassElements: [] as unknown[],
  nearby: null as null | ((radius: number) => TileElements | null),
  evidence: null as null | TileElements,
  site: null as null | TileElements,
  buildings: null as null | { buildings: TileFootprint[]; dataAsOf: string | null },
  tileCalls: 0,
}));

vi.mock("../../api/_lib/tileBackups", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../api/_lib/tileBackups")>();
  const answer = <T,>(value: T | null): T => {
    state.tileCalls++;
    if (!value) throw new Error("OpenFreeMap tile answered 503");
    return value;
  };
  return {
    ...real,
    nearbyFromTiles: vi.fn(async (_lat: number, _lon: number, radius: number) => answer(state.nearby?.(radius) ?? null)),
    evidenceFromTiles: vi.fn(async () => answer(state.evidence)),
    siteFromTiles: vi.fn(async () => answer(state.site)),
    buildingsFromTiles: vi.fn(async () => answer(state.buildings)),
  };
});

vi.mock("../../api/_lib/overpass", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../api/_lib/overpass")>();
  const run = async () => {
    state.overpassCalls++;
    if (state.hang) await new Promise(() => {});
    if (state.fail) throw new real.OverpassUnavailableError(5);
    return { elements: state.overpassElements, dataAsOf: "2026-12-06T10:00:00Z", incomplete: false };
  };
  return {
    ...real,
    getOverpassHealth: vi.fn(() => (state.health === "degraded" ? { status: "degraded", checkedAt: "2026-12-14T00:00:00.000Z" } : { status: "unknown", checkedAt: null })),
    runOverpassQueryDetailed: vi.fn(run),
    runOverpassQuery: vi.fn(async () => (await run()).elements),
  };
});

import nearby from "../../api/_routes/nearby";
import gis from "../../api/_routes/gis";
import site from "../../api/_routes/site";
import buildings from "../../api/_routes/buildings";
import { BACKUP_CACHE_CONTROL } from "../../api/_lib/mapBackup";
import { TILES_SOURCE } from "../../api/_lib/tileReader";

const BUILT = "2026-11-22T12:44:56Z";

async function get(handler: typeof nearby, query: Record<string, string>) {
  const r = fakeReqRes(query);
  r.req.method = "GET";
  (r.req.headers as Record<string, string>)["x-forwarded-for"] = `198.51.100.${Math.floor(Math.random() * 250)}`;
  await handler(r.req, r.res);
  return r;
}

afterEach(() => {
  vi.useRealTimers();
  Object.assign(state, { fail: false, hang: false, health: "unknown", overpassCalls: 0, overpassElements: [], nearby: null, evidence: null, site: null, buildings: null, tileCalls: 0 });
});

const node = (id: number, lat: number, lon: number, tags: Record<string, string>) => ({ type: "node" as const, id, lat, lon, tags });

describe("Nearby places while Overpass is down", () => {
  const tiles = (radius: number): TileElements => ({
    elements: [node(-1, 17.3912, 78.4551, { amenity: "hospital", name: "Owaisi Hospital" }), node(-2, 17.3905, 78.455, { amenity: "restaurant", name: "Turkish Central" })],
    dataAsOf: BUILT,
    radiusMeters: radius,
  });

  it("answers from the map tiles, keeps only the category asked for, says where it came from, and is kept ten minutes", async () => {
    state.fail = true;
    state.nearby = tiles;
    const r = await get(nearby, { lat: "17.3904", lon: "78.4549", radius: "1000", category: "hospitals" });
    expect(r.statusCode).toBe(200);
    const body = r.body as { items: Array<{ id: string; name: string }>; source: string; fallback?: string; dataAsOf: string; radiusMeters: number };
    expect(body.items.map((i) => [i.id, i.name])).toEqual([["tiles/1", "Owaisi Hospital"]]);
    expect(body.source).toBe(TILES_SOURCE);
    expect(body.fallback).toBe("openfreemap");
    expect(body.dataAsOf).toBe(BUILT);
    expect(r.header("cache-control")).toBe(BACKUP_CACHE_CONTROL);
  });

  it("goes straight to the tiles while Overpass is known to be failing on this server", async () => {
    state.health = "degraded";
    state.nearby = tiles;
    const r = await get(nearby, { lat: "17.3914", lon: "78.4559", radius: "1000", category: "hospitals" });
    expect(r.statusCode).toBe(200);
    expect(state.overpassCalls).toBe(0);
    expect((r.body as { fallback?: string }).fallback).toBe("openfreemap");
  });

  it("asks the tiles too when Overpass has not answered in 3 seconds, inside the agents' 8 seconds", async () => {
    vi.useFakeTimers();
    state.hang = true;
    state.nearby = tiles;
    const pending = get(nearby, { lat: "17.3924", lon: "78.4569", radius: "1000", category: "hospitals" });
    await vi.advanceTimersByTimeAsync(2_900);
    expect(state.tileCalls).toBe(0);
    await vi.advanceTimersByTimeAsync(200);
    const r = await pending;
    expect(state.tileCalls).toBe(1);
    expect((r.body as { fallback?: string }).fallback).toBe("openfreemap");
  });

  it("widens once in the tiles, as it does in Overpass, when nothing in the category is near", async () => {
    state.fail = true;
    state.nearby = (radius) => (radius >= 5000 ? tiles(radius) : { elements: [], dataAsOf: BUILT, radiusMeters: radius });
    const r = await get(nearby, { lat: "17.3934", lon: "78.4579", radius: "1500", category: "hospitals" });
    const body = r.body as { items: unknown[]; widened: boolean; radiusMeters: number; requestedRadiusMeters: number };
    expect(body.items).toHaveLength(1);
    expect(body.widened).toBe(true);
    expect(body.radiusMeters).toBe(5000);
    expect(body.requestedRadiusMeters).toBe(1500);
  });

  it("still says the servers are overloaded when the tiles fail too", async () => {
    state.fail = true;
    const r = await get(nearby, { lat: "17.3944", lon: "78.4589", radius: "1000", category: "hospitals" });
    expect(r.statusCode).toBe(502);
    expect((r.body as { code?: string }).code).toBe("PROVIDER_UNAVAILABLE");
  });
});

describe("Area evidence while Overpass is down", () => {
  it("counts from the map tiles, marked incomplete and as the tile backup, over the radius the tiles covered", async () => {
    state.fail = true;
    state.evidence = {
      elements: [
        { type: "way", id: -1, center: { lat: 17.39044, lon: 78.4549 }, tags: { building: "yes" } },
        node(-2, 17.39046, 78.45492, { shop: "bakery", name: "Karachi Bakery" }),
        { type: "way", id: -3, center: { lat: 17.3904, lon: 78.4549 }, tags: { landuse: "residential" } },
      ],
      dataAsOf: BUILT,
      radiusMeters: 250,
    };
    const r = await get(gis, { lat: "17.3904", lon: "78.4549", radius: "250" });
    expect(r.statusCode).toBe(200);
    const { evidence } = r.body as { evidence: { counts: Record<string, number>; source: string; incomplete: boolean; fallback?: string; dataAsOf?: string; subject?: { name?: string } } };
    expect(evidence.counts.buildings).toBe(1);
    expect(evidence.counts.shops).toBe(1);
    expect(evidence.counts.residential).toBe(1);
    expect(evidence.source).toBe(TILES_SOURCE);
    expect(evidence.incomplete).toBe(true);
    expect(evidence.fallback).toBe("openfreemap");
    expect(evidence.dataAsOf).toBe(BUILT);
    expect(evidence.subject?.name).toBe("Karachi Bakery");
    expect(r.header("cache-control")).toBe(BACKUP_CACHE_CONTROL);
  });

  it("prefers the last good Overpass answer for the place, which has the building types, over the tiles", async () => {
    state.overpassElements = [node(7, 17.4197, 78.3476, { shop: "bakery", name: "Karachi Bakery" })];
    const at = { lat: "17.4197", lon: "78.3476", radius: "250" };
    expect((await get(gis, at)).statusCode).toBe(200);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 7 * 60 * 60_000);
    state.fail = true;
    state.evidence = { elements: [], dataAsOf: BUILT, radiusMeters: 250 };
    const later = await get(gis, at);
    expect(later.statusCode).toBe(200);
    expect(later.header("cache-control")).toBe("no-store");
    expect((later.body as { evidence: { source: string } }).evidence.source).toBe("OpenStreetMap / Overpass");
    expect(state.tileCalls).toBe(0);
  });
});

describe("Site and construction while Overpass is down", () => {
  it("answers from the map tiles with roads and road works, marked as the tile backup, linking to the map", async () => {
    state.fail = true;
    state.site = {
      elements: [
        { type: "way", id: -1, center: { lat: 17.391, lon: 78.455 }, tags: { highway: "primary", name: "Darus Salam Road" } },
        { type: "way", id: -2, center: { lat: 17.392, lon: 78.456 }, tags: { highway: "construction", construction: "primary", name: "Inner Ring Road extension" } },
      ],
      dataAsOf: BUILT,
      radiusMeters: 600,
    };
    const r = await get(site, { lat: "17.3904", lon: "78.4549", radius: "600" });
    expect(r.statusCode).toBe(200);
    const body = r.body as {
      roads: Array<{ name: string }>;
      features: Array<{ kind: string; osm: string; url?: string }>;
      counts: { underConstruction: number };
      incomplete?: boolean;
      fallback?: string;
      dataAsOf?: string;
    };
    expect(body.roads.map((x) => x.name)).toEqual(["Darus Salam Road"]);
    expect(body.features).toHaveLength(1);
    expect(body.features[0]!.kind).toBe("road-works");
    expect(body.features[0]!.osm).toBe("tiles/2");
    expect(body.features[0]!.url).toMatch(/^https:\/\/www\.openstreetmap\.org\/\?mlat=17\.392000/);
    expect(body.counts.underConstruction).toBe(1);
    expect(body.incomplete).toBe(true);
    expect(body.fallback).toBe("openfreemap");
    expect(body.dataAsOf).toBe(BUILT);
    expect(r.header("cache-control")).toBe(BACKUP_CACHE_CONTROL);
  });

  it("still says OpenStreetMap did not answer when the tiles fail too", async () => {
    state.fail = true;
    const r = await get(site, { lat: "17.3804", lon: "78.4449", radius: "600" });
    expect(r.statusCode).toBe(503);
  });
});

describe("3D buildings while Overpass is down", () => {
  const footprint = (id: number, size: number, height: number): TileFootprint => ({
    id,
    polygon: [
      [78.455, 17.39],
      [78.455 + size, 17.39],
      [78.455 + size, 17.39 + size],
      [78.455, 17.39],
    ],
    heightMeters: height,
    heightIsEstimated: height === 5,
    areaM2: size * size * 1e10,
  });

  it("answers with the tiles' footprints, largest first, as the tile backup, and the next answer after Overpass recovers is Overpass's", async () => {
    state.fail = true;
    state.buildings = { buildings: [footprint(-1e12 - 1, 0.0001, 5), footprint(-1e12 - 2, 0.0003, 37)], dataAsOf: BUILT };
    const cell = { south: "17.384", west: "78.485", north: "17.386", east: "78.488" };
    const r = await get(buildings, cell);
    expect(r.statusCode).toBe(200);
    const body = r.body as { buildings: Array<{ id: number; heightMeters: number; areaM2?: number }>; source: string; fallback?: string };
    expect(body.buildings.map((b) => b.heightMeters)).toEqual([37, 5]);
    expect(body.buildings.every((b) => b.areaM2 === undefined)).toBe(true);
    expect(body.source).toBe(TILES_SOURCE);
    expect(body.fallback).toBe("openfreemap");
    expect(r.header("cache-control")).toBe(BACKUP_CACHE_CONTROL);

    state.fail = false;
    state.overpassElements = [
      {
        type: "way",
        id: 42,
        tags: { building: "office", "building:levels": "9" },
        geometry: [
          { lat: 17.385, lon: 78.486 },
          { lat: 17.385, lon: 78.4862 },
          { lat: 17.3852, lon: 78.4862 },
          { lat: 17.385, lon: 78.486 },
        ],
      },
    ];
    const after = await get(buildings, cell);
    const recovered = after.body as { buildings: Array<{ id: number }>; source: string; fallback?: string };
    expect(recovered.source).toBe("OpenStreetMap / Overpass");
    expect(recovered.fallback).toBeUndefined();
    expect(recovered.buildings.map((b) => b.id)).toEqual([42]);
  });
});
