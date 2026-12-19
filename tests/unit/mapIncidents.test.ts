import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeReqRes } from "./testUtils";
import handler from "../../api/_routes/traffic";
import {
  INCIDENT_CELL_ZOOM,
  MAX_CELL_INCIDENTS,
  byImportance,
  mapIncidentsIn,
  midpointAlong,
  thinLine,
  tileBox,
  type MapIncident,
} from "../../api/_lib/mapIncidents";

/*
  Live incidents as icons on the map (19 December 2026: "real time incidents
  also not working"). MOCK: TomTom's Traffic Incident Details answer is built
  here, in its format; nothing reaches TomTom from these tests.
*/

// The zoom-10 cell over central Hyderabad (17.40 N, 78.47 E).
const HYD = { x: 735, y: 461 };

const LINE_EAST: Array<[number, number]> = [
  [78.47, 17.4],
  [78.48, 17.4],
  [78.49, 17.4],
];

/** TomTom's answer: a closure, works, two queues, a hazard at a point, and a category this site doesn't draw. */
function tomtomAnswer(extra: unknown[] = []) {
  return {
    incidents: [
      { type: "Feature", geometry: { type: "LineString", coordinates: [[78.471, 17.401], [78.472, 17.402]] }, properties: { id: "q-small", iconCategory: 6, magnitudeOfDelay: 1, delay: 40, length: 300 } },
      {
        type: "Feature",
        geometry: { type: "LineString", coordinates: LINE_EAST },
        properties: { id: "closed-1", iconCategory: 8, magnitudeOfDelay: 4, events: [{ description: "Closed" }], from: "Narayanguda Main Road", to: "Himayat Nagar Street No 12", length: 2120, startTime: "2026-12-16T14:20:15Z" },
      },
      { type: "Feature", geometry: { type: "LineString", coordinates: [[78.46, 17.41], [78.461, 17.411]] }, properties: { id: "works-1", iconCategory: 9, events: [{ description: "Roadworks" }], from: "Tank Bund Road" } },
      { type: "Feature", geometry: { type: "LineString", coordinates: [[78.45, 17.42], [78.452, 17.42]] }, properties: { id: "q-big", iconCategory: 6, magnitudeOfDelay: 3, delay: 600, length: 1800 } },
      { type: "Feature", geometry: { type: "Point", coordinates: [78.44, 17.43] }, properties: { iconCategory: 14, events: [{ description: "Broken down vehicle" }] } },
      { type: "Feature", geometry: { type: "LineString", coordinates: [[78.43, 17.44], [78.431, 17.44]] }, properties: { id: "unknown-kind", iconCategory: 13 } },
      ...extra,
    ],
  };
}

function tomtomFetch(status: number, body: unknown = tomtomAnswer()) {
  return vi.fn(async (_url: string) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));
}

describe("cells of the map for live incidents", () => {
  it("are zoom-10 tiles, small enough for one TomTom request", () => {
    const box = tileBox(INCIDENT_CELL_ZOOM, HYD.x, HYD.y);
    expect(box.west).toBeLessThan(78.47);
    expect(box.east).toBeGreaterThan(78.47);
    expect(box.south).toBeLessThan(17.4);
    expect(box.north).toBeGreaterThan(17.4);
    const km2 = (box.east - box.west) * 111.32 * Math.cos((17.4 * Math.PI) / 180) * ((box.north - box.south) * 111.32);
    expect(km2).toBeGreaterThan(1_000);
    expect(km2).toBeLessThan(10_000);
  });

  it("put an icon halfway along its stretch of road", () => {
    const [lon, lat] = midpointAlong(LINE_EAST);
    expect(lon).toBeCloseTo(78.48, 4);
    expect(lat).toBeCloseTo(17.4, 6);
    expect(midpointAlong([[78.4, 17.4]])).toEqual([78.4, 17.4]);
    // Uneven segments: halfway by distance, not by point count.
    const [lon2] = midpointAlong([
      [78.0, 17.4],
      [78.001, 17.4],
      [78.01, 17.4],
    ]);
    expect(lon2).toBeCloseTo(78.005, 4);
  });

  it("keep at most a set number of a line's points, and both its ends", () => {
    const long = Array.from({ length: 500 }, (_, i) => [78 + i / 1000, 17.4] as [number, number]);
    const thin = thinLine(long, 80);
    expect(thin).toHaveLength(80);
    expect(thin[0]).toEqual(long[0]);
    expect(thin[79]).toEqual(long[499]);
    expect(thinLine(LINE_EAST, 80)).toBe(LINE_EAST);
  });
});

describe("the incidents in a cell (MOCK TomTom)", () => {
  it("asks TomTom for exactly that cell, now, and names each incident", async () => {
    const fetcher = tomtomFetch(200);
    const { incidents, total } = await mapIncidentsIn(HYD.x, HYD.y, "k e y", fetcher as never);
    const url = new URL(String(fetcher.mock.calls[0]![0]));
    expect(url.origin + url.pathname).toBe("https://api.tomtom.com/traffic/services/5/incidentDetails");
    expect(url.searchParams.get("key")).toBe("k e y");
    expect(url.searchParams.get("timeValidityFilter")).toBe("present");
    const box = tileBox(INCIDENT_CELL_ZOOM, HYD.x, HYD.y);
    expect(url.searchParams.get("bbox")).toBe([box.west, box.south, box.east, box.north].map((n) => n.toFixed(5)).join(","));
    for (const field of ["id", "iconCategory", "magnitudeOfDelay", "length", "delay", "from", "to"]) expect(url.searchParams.get("fields")).toContain(field);

    // The category this site has no name for is left out, not guessed at.
    expect(total).toBe(5);
    expect(incidents.map((i) => i.id)).toEqual(["closed-1", "works-1", "hazard:78.44000,17.43000:1", "q-big", "q-small"]);
    expect(incidents[0]).toMatchObject({
      kind: "closed",
      title: "Road closed",
      detail: "Closed, from Narayanguda Main Road to Himayat Nagar Street No 12",
      lengthMeters: 2120,
      magnitude: 4,
      startTime: "2026-12-16T14:20:15Z",
    });
    expect(incidents[0]!.lon).toBeCloseTo(78.48, 4);
    expect(incidents[0]!.line).toEqual(LINE_EAST);
    expect(incidents[1]).toMatchObject({ kind: "works", title: "Road works", detail: "Roadworks, at Tank Bund Road" });
    // A point incident has its point for an icon and no line.
    expect(incidents[2]).toMatchObject({ kind: "hazard", title: "Broken-down vehicle", lat: 17.43, lon: 78.44 });
    expect(incidents[2]!.line).toBeUndefined();
    // The bigger queue first.
    expect(incidents[3]).toMatchObject({ kind: "jam", delaySeconds: 600 });
  });

  it("answers with the most important ones when a cell has very many", async () => {
    const queues = Array.from({ length: MAX_CELL_INCIDENTS + 50 }, (_, i) => ({
      type: "Feature",
      geometry: { type: "LineString", coordinates: [[78.4 + i / 10000, 17.4], [78.4001 + i / 10000, 17.4]] },
      properties: { id: `q${i}`, iconCategory: 6, delay: i },
    }));
    const { incidents, total } = await mapIncidentsIn(HYD.x, HYD.y, "k", tomtomFetch(200, tomtomAnswer(queues)) as never);
    expect(total).toBe(5 + MAX_CELL_INCIDENTS + 50);
    expect(incidents).toHaveLength(MAX_CELL_INCIDENTS);
    // Every closure, works and hazard kept; only the smallest queues dropped.
    expect(incidents.slice(0, 3).map((i) => i.kind)).toEqual(["closed", "works", "hazard"]);
    expect(incidents.some((i) => i.id === "q0")).toBe(false);
  });

  it("orders closures, accidents and flooding before works, hazards and queues", () => {
    const at = (id: string, kind: MapIncident["kind"], delaySeconds?: number): MapIncident => ({ id, kind, title: kind, lat: 0, lon: 0, ...(delaySeconds ? { delaySeconds } : {}) });
    const sorted = [at("a", "jam", 900), at("b", "works"), at("c", "accident"), at("d", "closed"), at("e", "flooding"), at("f", "hazard"), at("g", "lane-closed")].sort(byImportance);
    expect(sorted.map((i) => i.kind)).toEqual(["closed", "accident", "flooding", "lane-closed", "works", "hazard", "jam"]);
  });
});

async function call(query: Record<string, string>) {
  const r = fakeReqRes(query);
  (r.req as unknown as { method: string }).method = "GET";
  await handler(r.req, r.res);
  return r;
}

describe("GET /api/traffic?kind=incident-list (MOCK TomTom)", () => {
  beforeEach(() => {
    delete process.env.TOMTOM_API_KEY;
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.TOMTOM_API_KEY;
  });

  it("only answers for a zoom-10 cell on the grid", async () => {
    process.env.TOMTOM_API_KEY = "k";
    expect((await call({ kind: "incident-list", z: "12", x: "2941", y: "1847" })).statusCode).toBe(400);
    expect((await call({ kind: "incident-list", z: "10", x: "1024", y: "1" })).statusCode).toBe(400);
    expect((await call({ kind: "incident-list", z: "10", x: "-1", y: "1" })).statusCode).toBe(400);
    expect((await call({ kind: "incident-list", x: "735", y: "461" })).statusCode).toBe(400);
  });

  it("says plainly when the site has no key, and never caches that", async () => {
    const r = await call({ kind: "incident-list", z: "10", x: "735", y: "461" });
    expect(r.statusCode).toBe(503);
    expect((r.body as { code: string }).code).toBe("NO_KEY");
    expect(r.header("cache-control")).toBe("no-store");
  });

  it("answers with the cell's incidents, kept five minutes at the edge and on the server, never saying the key", async () => {
    process.env.TOMTOM_API_KEY = "secret-key-123";
    const fetchMock = tomtomFetch(200);
    vi.stubGlobal("fetch", fetchMock);
    const r = await call({ kind: "incident-list", z: "10", x: "736", y: "461", t: "9" });
    expect(r.statusCode).toBe(200);
    const body = r.body as { ok: boolean; cell: unknown; incidents: MapIncident[]; total: number; checkedAt: string; source: string };
    expect(body).toMatchObject({ ok: true, cell: { z: 10, x: 736, y: 461 }, total: 5, source: "TomTom Traffic (live)" });
    expect(body.incidents[0]!.title).toBe("Road closed");
    expect(Number.isNaN(Date.parse(body.checkedAt))).toBe(false);
    expect(JSON.stringify(body)).not.toContain("secret");
    const cache = r.header("cache-control") ?? "";
    expect(cache).toContain("public");
    expect(cache).toContain("s-maxage=300");
    // The next visitor in those five minutes costs TomTom nothing.
    const again = await call({ kind: "incident-list", z: "10", x: "736", y: "461", t: "9" });
    expect(again.statusCode).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("names TomTom's refusals, and never caches them", async () => {
    process.env.TOMTOM_API_KEY = "k";
    const cases: Array<[number, number, string, string]> = [
      [429, 503, "TRAFFIC_OVER_LIMIT", "737"],
      [403, 502, "TRAFFIC_REFUSED", "738"],
      [500, 502, "TRAFFIC_UNAVAILABLE", "739"],
    ];
    for (const [tomtom, ours, code, x] of cases) {
      vi.stubGlobal("fetch", tomtomFetch(tomtom, { error: "no" }));
      const r = await call({ kind: "incident-list", z: "10", x, y: "461" });
      expect(r.statusCode, String(tomtom)).toBe(ours);
      expect((r.body as { code: string }).code).toBe(code);
      expect(r.header("cache-control")).toBe("no-store");
    }
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(Object.assign(new Error("The operation was aborted"), { name: "AbortError" }))));
    const slow = await call({ kind: "incident-list", z: "10", x: "740", y: "461" });
    expect(slow.statusCode).toBe(504);
  });
});
