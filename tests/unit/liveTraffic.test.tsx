import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fakeReqRes } from "./testUtils";
import handler, { trafficTileUrl } from "../../api/_routes/traffic";
import { TRAFFIC_REFRESH_MS, trafficProblemFor, trafficRefreshCount, trafficTileTemplates } from "@/services/live";
import { LiveLayersPanel } from "@/features/live/LiveLayersPanel";
import { useLiveLayerStore } from "@/stores/liveLayerStore";
import { useMapStore } from "@/stores/mapStore";

/**
 * Live traffic as a map layer (18 December 2026: "not only driving, add new
 * layer in that I need to get real time"). MOCK: TomTom is a stubbed fetch;
 * no tile is fetched from TomTom here, and none can be from this sandbox.
 */

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

function tomtomAnswers(status: number) {
  const fetchMock = vi.fn(async (_url: string) => ({
    ok: status >= 200 && status < 300,
    status,
    arrayBuffer: async () => PNG.buffer.slice(PNG.byteOffset, PNG.byteOffset + PNG.byteLength),
  }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

async function call(query: Record<string, string>, method = "GET") {
  const r = fakeReqRes(query);
  (r.req as unknown as { method: string }).method = method;
  await handler(r.req, r.res);
  return r;
}

describe("api/traffic (MOCK TomTom)", () => {
  beforeEach(() => {
    delete process.env.TOMTOM_API_KEY;
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.TOMTOM_API_KEY;
  });

  it("says whether the site can draw live traffic, without ever saying the key", async () => {
    const off = await call({ kind: "status" });
    expect(off.body).toEqual({ ok: true, available: false, source: "TomTom Traffic" });
    process.env.TOMTOM_API_KEY = "secret-key-123";
    const on = await call({ kind: "status" });
    expect(on.body).toEqual({ ok: true, available: true, source: "TomTom Traffic" });
    expect(JSON.stringify(on.body)).not.toContain("secret");
  });

  it("refuses an unknown kind, a tile off the grid, and anything but GET", async () => {
    process.env.TOMTOM_API_KEY = "k";
    expect((await call({ kind: "satellite", z: "3", x: "1", y: "1" })).statusCode).toBe(400);
    expect((await call({ kind: "flow", z: "23", x: "0", y: "0" })).statusCode).toBe(400);
    expect((await call({ kind: "flow", z: "3", x: "8", y: "0" })).statusCode).toBe(400);
    expect((await call({ kind: "flow", z: "3", x: "-1", y: "0" })).statusCode).toBe(400);
    expect((await call({ kind: "flow", z: "3.5", x: "1", y: "1" })).statusCode).toBe(400);
    expect((await call({ kind: "flow", z: "3", x: "1", y: "1" }, "POST")).statusCode).toBe(405);
  });

  it("says plainly when the site has no key, and never caches that", async () => {
    const r = await call({ kind: "flow", z: "12", x: "2941", y: "1847", t: "5" });
    expect(r.statusCode).toBe(503);
    expect((r.body as { code: string }).code).toBe("NO_KEY");
    expect(r.header("cache-control")).toBe("no-store");
  });

  it("fetches the tile from TomTom with the site's key, and hands back the picture, cached at the edge for two minutes", async () => {
    process.env.TOMTOM_API_KEY = "a b/c";
    const fetchMock = tomtomAnswers(200);
    const r = await call({ kind: "flow", z: "12", x: "2941", y: "1847", t: "5" });
    expect(r.statusCode).toBe(200);
    expect(r.raw?.equals(PNG)).toBe(true);
    expect(r.header("content-type")).toBe("image/png");
    const cache = r.header("cache-control") ?? "";
    expect(cache).toContain("public");
    expect(cache).toContain("s-maxage=120");
    const url = fetchMock.mock.calls[0]![0];
    expect(url).toBe("https://api.tomtom.com/traffic/map/4/tile/flow/relative0/12/2941/1847.png?key=a%20b%2Fc");
    // TomTom refuses `thickness` with relative0 (400).
    expect(url).not.toContain("thickness");
  });

  it("asks for the dark styles on the dark map", () => {
    expect(trafficTileUrl("flow-dark", 1, 0, 0, "k")).toContain("/tile/flow/relative0-dark/1/0/0.png");
    expect(trafficTileUrl("incidents", 1, 0, 0, "k")).toContain("/tile/incidents/s0/1/0/0.png");
    expect(trafficTileUrl("incidents-dark", 1, 0, 0, "k")).toContain("/tile/incidents/s0-dark/1/0/0.png");
  });

  it("names TomTom's refusals, and never caches them", async () => {
    process.env.TOMTOM_API_KEY = "k";
    const cases: Array<[number, number, string]> = [
      [429, 503, "TRAFFIC_OVER_LIMIT"],
      [403, 502, "TRAFFIC_REFUSED"],
      [500, 502, "TRAFFIC_UNAVAILABLE"],
    ];
    for (const [tomtom, ours, code] of cases) {
      tomtomAnswers(tomtom);
      const r = await call({ kind: "incidents", z: "12", x: "2941", y: "1847" });
      expect(r.statusCode, String(tomtom)).toBe(ours);
      expect((r.body as { code: string }).code).toBe(code);
      expect(r.header("cache-control")).toBe("no-store");
    }
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new Error("aborted"))));
    const slow = await call({ kind: "flow", z: "12", x: "2941", y: "1847" });
    expect(slow.statusCode).toBe(504);
  });
});

describe("live traffic on the map", () => {
  it("gives every visitor in the same two-minute window the same tile addresses", () => {
    const t = trafficRefreshCount(Date.UTC(2026, 11, 18, 7, 30, 10));
    expect(trafficRefreshCount(Date.UTC(2026, 11, 18, 7, 31, 50))).toBe(t);
    expect(trafficRefreshCount(Date.UTC(2026, 11, 18, 7, 32, 0))).toBe(t + 1);
    expect(TRAFFIC_REFRESH_MS).toBe(120_000);
    expect(trafficTileTemplates(42, false)).toEqual({
      flow: "/api/traffic?kind=flow&z={z}&x={x}&y={y}&t=42",
      incidents: "/api/traffic?kind=incidents&z={z}&x={x}&y={y}&t=42",
    });
    expect(trafficTileTemplates(42, true).flow).toContain("kind=flow-dark");
    expect(trafficTileTemplates(42, true).incidents).toContain("kind=incidents-dark");
  });

  it("explains a refused tile in words", () => {
    expect(trafficProblemFor(503)).toMatch(/allowance/);
    expect(trafficProblemFor(502)).toMatch(/refused|answering/);
    expect(trafficProblemFor(429)).toMatch(/Wait a minute/);
    expect(trafficProblemFor(undefined)).toMatch(/didn't load/);
  });
});

describe("the Live traffic switch (MOCK site answer)", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    useLiveLayerStore.setState({ enabled: { earthquakes: false, radar: false, traffic: false }, trafficProblem: null });
  });

  function renderPanel(available: boolean) {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => ({
        ok: true,
        status: 200,
        headers: new Headers({ "content-type": "application/json" }),
        json: async () => (String(url).includes("/api/traffic") ? { ok: true, available, source: "TomTom Traffic" } : { ok: true }),
        text: async () => JSON.stringify(String(url).includes("/api/traffic") ? { ok: true, available, source: "TomTom Traffic" } : { ok: true }),
      }))
    );
    useMapStore.setState({ zoom: 12 });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={client}>
        <LiveLayersPanel />
      </QueryClientProvider>
    );
  }

  it("is off until switched on, then shows what the road colours mean", async () => {
    renderPanel(true);
    expect((screen.getByLabelText(/Live traffic/) as HTMLInputElement).checked).toBe(false);
    useLiveLayerStore.getState().toggle("traffic");
    expect(await screen.findByText("Live, refreshed every 2 minutes")).toBeTruthy();
    const legend = screen.getByRole("list", { name: "What the road colours mean" });
    expect(legend.querySelectorAll("li").length).toBe(5);
    expect(screen.getByText("Closed")).toBeTruthy();
  });

  it("says it isn't set up when the site has no key, instead of a switch that does nothing", async () => {
    renderPanel(false);
    useLiveLayerStore.getState().toggle("traffic");
    expect(await screen.findByText("Not set up yet: the site needs a TomTom key")).toBeTruthy();
    expect(screen.queryByRole("list", { name: "What the road colours mean" })).toBeNull();
  });

  it("passes on why the map was refused its tiles", async () => {
    renderPanel(true);
    useLiveLayerStore.getState().toggle("traffic");
    await screen.findByText("Live, refreshed every 2 minutes");
    useLiveLayerStore.getState().setTrafficProblem(trafficProblemFor(503));
    expect(await screen.findByText(/free monthly traffic allowance/)).toBeTruthy();
  });
});
