import { afterEach, describe, expect, it, vi } from "vitest";
import geojsonvt from "geojson-vt";
import vtpbf from "vt-pbf";
import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";
import type { LoadedTile } from "../../api/_lib/openfreemap";

/*
  Road problems on a route (17 December 2026: "road blockages in live and
  accurate"). MOCK: TomTom's answer and OpenFreeMap's tiles are built here,
  in their formats; nothing reaches either service.
*/
const loadTiles = vi.fn<(xys: Array<{ x: number; y: number }>) => Promise<LoadedTile[]>>();
vi.mock("../../api/_lib/openfreemap", async (original) => ({ ...(await original<typeof import("../../api/_lib/openfreemap")>()), loadTiles }));

const { againstRoute, constructionAlong, liveIncidentsAlong, routeBox, tilesAlong } = await import("../../api/_lib/roadIssues");
const { tileFor } = await import("../../api/_lib/openfreemap");
const handler = (await import("../../api/_routes/road-issues")).default;
const { fakeReqRes } = await import("./testUtils");

// A 2 km route east along a Hyderabad street, and a road being built that crosses it halfway.
const ROUTE: Array<[number, number]> = [
  [78.38, 17.44],
  [78.39, 17.44],
  [78.399, 17.44],
];
const CROSSING: Array<[number, number]> = [
  [78.3895, 17.436],
  [78.3895, 17.444],
];
const FAR_AWAY: Array<[number, number]> = [
  [78.385, 17.46],
  [78.395, 17.46],
];

function tileWith(lines: Array<{ coords: Array<[number, number]>; cls: string }>, xy: { x: number; y: number }): LoadedTile {
  const features = lines.map((l) => ({ type: "Feature" as const, properties: { class: l.cls }, geometry: { type: "LineString" as const, coordinates: l.coords } }));
  const index = geojsonvt({ type: "FeatureCollection", features } as never, { maxZoom: 14, indexMaxZoom: 14, extent: 4096, buffer: 64 });
  const t = index.getTile(14, xy.x, xy.y);
  const bytes = vtpbf.fromGeojsonVt(t ? ({ transportation: t } as never) : ({} as never), { version: 2 });
  return { ...xy, zoom: 14, tile: new VectorTile(new Pbf(bytes)) } as LoadedTile;
}

afterEach(() => {
  loadTiles.mockReset();
  vi.unstubAllEnvs();
});

describe("a point against a route", () => {
  it("measures how far off and how far along", () => {
    const r = againstRoute([78.39, 17.4405], ROUTE);
    expect(r.offMeters).toBeGreaterThan(50);
    expect(r.offMeters).toBeLessThan(60);
    expect(r.alongMeters).toBeGreaterThan(1000);
    expect(r.alongMeters).toBeLessThan(1100);
  });

  it("reads the tiles the route passes through, and samples a long route end to end", () => {
    const tiles = tilesAlong(ROUTE);
    expect(tiles[0]).toEqual(tileFor(17.44, 78.38));
    expect(tiles.at(-1)).toEqual(tileFor(17.44, 78.399));
    const long: Array<[number, number]> = [
      [78.0, 17.0],
      [79.5, 18.5],
    ];
    expect(tilesAlong(long, 10)).toHaveLength(10);
  });
});

describe("roads being built, from the map tiles (mapped, not live)", () => {
  it("finds a road being built across the route, and leaves out one that is not on it", async () => {
    loadTiles.mockImplementation(async (xys) => xys.map((xy) => tileWith([{ coords: CROSSING, cls: "primary_construction" }, { coords: FAR_AWAY, cls: "secondary_construction" }, { coords: ROUTE, cls: "primary" }], xy)));
    const { issues } = await constructionAlong(ROUTE);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ kind: "construction", title: "Road being built", live: false, source: "OpenStreetMap via OpenFreeMap (mapped, not live)" });
    expect(issues[0]!.detail).toMatch(/primary road under construction\. It may be open, finished or closed by now\./);
    expect(issues[0]!.alongMeters).toBeGreaterThan(900);
    expect(issues[0]!.alongMeters).toBeLessThan(1100);
  });
});

describe("live incidents (TomTom)", () => {
  const ANSWER = {
    incidents: [
      {
        type: "Feature",
        geometry: { type: "LineString", coordinates: [[78.3895, 17.4401], [78.392, 17.4401]] },
        properties: { iconCategory: 8, events: [{ description: "Closed" }], from: "Cyber Towers", to: "Hitech City MMTS", delay: null, startTime: "2026-12-17T03:00:00Z" },
      },
      { type: "Feature", geometry: { type: "Point", coordinates: [78.3, 17.5] }, properties: { iconCategory: 6, delay: 300 } },
    ],
  };

  it("says live closures were not checked without a key, never that there are none", async () => {
    const r = await liveIncidentsAlong(ROUTE, undefined);
    expect(r).toEqual({ issues: [], checked: false, note: "Live closures aren't checked: the site has no traffic provider key." });
  });

  it("keeps the incidents on the route, with what TomTom says about them", async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify(ANSWER), { status: 200 }));
    const r = await liveIncidentsAlong(ROUTE, "test-key", fetcher as never);
    expect(r.checked).toBe(true);
    expect(r.issues).toHaveLength(1);
    expect(r.issues[0]).toMatchObject({ kind: "closed", title: "Road closed", detail: "Closed, from Cyber Towers to Hitech City MMTS", live: true, source: "TomTom Traffic (live)" });
    const url = String(fetcher.mock.calls[0]![0]);
    expect(url).toMatch(/^https:\/\/api\.tomtom\.com\/traffic\/services\/5\/incidentDetails\?key=test-key&bbox=78\.37\d+,17\.43\d+,78\.40\d+,17\.44\d+&fields=/);
    expect(url).toContain("timeValidityFilter=present");
  });

  it("does not ask for a box bigger than TomTom allows", async () => {
    const fetcher = vi.fn();
    const long: Array<[number, number]> = [
      [77.5, 17.0],
      [79.5, 18.5],
    ];
    expect(routeBox(long).km2).toBeGreaterThan(10_000);
    const r = await liveIncidentsAlong(long, "test-key", fetcher as never);
    expect(fetcher).not.toHaveBeenCalled();
    expect(r).toMatchObject({ checked: false, note: expect.stringMatching(/too long for one live check/) });
  });
});

describe("POST /api/road-issues", () => {
  it("answers with what it checked and what it found, and refuses a bad line", async () => {
    loadTiles.mockImplementation(async (xys) => xys.map((xy) => tileWith([{ coords: CROSSING, cls: "primary_construction" }], xy)));
    const bad = fakeReqRes({});
    bad.req.method = "POST";
    (bad.req as { body?: unknown }).body = { line: [[78.38, 17.44]] };
    await handler(bad.req, bad.res);
    expect(bad.statusCode).toBe(400);

    const good = fakeReqRes({});
    good.req.method = "POST";
    (good.req as { body?: unknown }).body = { line: ROUTE };
    await handler(good.req, good.res);
    const body = good.body as { ok: boolean; issues: unknown[]; live: boolean; liveNote: string; mappedChecked: boolean; sources: string[] };
    expect(body).toMatchObject({ ok: true, live: false, mappedChecked: true, sources: ["OpenStreetMap via OpenFreeMap (mapped, not live)"] });
    expect(body.liveNote).toMatch(/no traffic provider key/);
    expect(body.issues).toHaveLength(1);
  });
});
