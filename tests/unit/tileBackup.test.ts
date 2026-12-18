import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BASEMAP_PROVIDERS,
  FAILS_TO_REST,
  PER_TRY_MS,
  REST_MS,
  isResting,
  loadTileWithBackup,
  resetTileBackupHealth,
  tileAddress,
  withTileBackup,
  type TileBackupDeps,
} from "../../src/features/map/tileBackup";
import { buildBasemapStyle } from "../../src/features/map/basemaps";

/**
 * The street and terrain maps switch to Esri's tiles when their own provider
 * fails (17 December 2026). MOCK test: fetch is a stand-in, so nothing here
 * reaches a real tile server; what is checked is which servers are asked,
 * in which order, and what MapLibre gets back.
 */

type Answer = "ok" | "fail" | "hang";

function deps(answer: (url: string) => Answer, clock = { now: 0 }) {
  const asked: string[] = [];
  const d: TileBackupDeps = {
    now: () => clock.now,
    fetch: (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      asked.push(url);
      const how = answer(url);
      if (how === "hang") {
        // Answers only by being cancelled, like a server that never replies.
        return await new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))));
      }
      return how === "ok" ? new Response(`tile from ${new URL(url).hostname}`) : new Response("", { status: 503 });
    }) as typeof fetch,
    cropToTile: async () => new TextEncoder().encode("crop").buffer as ArrayBuffer,
  };
  return { d, asked, clock };
}

const text = (data: ArrayBuffer) => new TextDecoder().decode(data);
const fresh = () => new AbortController().signal;

beforeEach(() => resetTileBackupHealth());
afterEach(() => vi.useRealTimers());

describe("the street map", () => {
  it("comes from OpenStreetMap while it answers, with nothing else asked", async () => {
    const { d, asked } = deps(() => "ok");
    const out = await loadTileWithBackup("backup://standard/12/2924/1834", fresh(), d);
    expect(text(out.data)).toBe("tile from tile.openstreetmap.org");
    expect(asked).toEqual(["https://tile.openstreetmap.org/12/2924/1834.png"]);
  });

  it("comes from Esri's street map when OpenStreetMap refuses, at the same tile (Esri orders it z/y/x)", async () => {
    const { d, asked } = deps((url) => (url.includes("openstreetmap") ? "fail" : "ok"));
    const out = await loadTileWithBackup("backup://standard/12/2924/1834", fresh(), d);
    expect(text(out.data)).toBe("tile from server.arcgisonline.com");
    expect(asked).toEqual([
      "https://tile.openstreetmap.org/12/2924/1834.png",
      "https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/12/1834/2924?blankTile=false",
    ]);
  });

  it("fills a tile Esri lacks from the level above, rather than showing its grey card", async () => {
    // OpenStreetMap down, Esri without z19 here: the z18 tile is cut and scaled.
    const { d, asked } = deps((url) => (url.includes("openstreetmap") || /\/tile\/19\//.test(url) ? "fail" : "ok"));
    const out = await loadTileWithBackup("backup://standard/19/374000/233000", fresh(), d);
    expect(text(out.data)).toBe("crop");
    expect(asked.at(-1)).toContain("/tile/18/116500/187000?blankTile=false");
  });

  it("moves on to Esri when OpenStreetMap does not answer in time", async () => {
    vi.useFakeTimers();
    const { d, asked } = deps((url) => (url.includes("openstreetmap") ? "hang" : "ok"));
    const loading = loadTileWithBackup("backup://standard/5/22/14", fresh(), d);
    await vi.advanceTimersByTimeAsync(PER_TRY_MS + 1);
    expect(text((await loading).data)).toBe("tile from server.arcgisonline.com");
    expect(asked).toHaveLength(2);
  });

  it("rests OpenStreetMap after it fails three times in a row, then asks it first again", async () => {
    const { d, asked, clock } = deps((url) => (url.includes("openstreetmap") ? "fail" : "ok"));
    for (let i = 0; i < FAILS_TO_REST; i++) await loadTileWithBackup(`backup://standard/10/${i}/0`, fresh(), d);
    expect(isResting("OpenStreetMap", clock.now)).toBe(true);

    asked.length = 0;
    await loadTileWithBackup("backup://standard/10/9/9", fresh(), d);
    // Esri straight away: no tile waits on a server that keeps failing.
    expect(asked).toEqual(["https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/10/9/9?blankTile=false"]);

    clock.now += REST_MS + 1;
    asked.length = 0;
    await loadTileWithBackup("backup://standard/10/8/8", fresh(), d);
    expect(asked[0]).toBe("https://tile.openstreetmap.org/10/8/8.png");
  });

  it("forgets earlier failures once OpenStreetMap answers again", async () => {
    let down = true;
    const { d, clock } = deps((url) => (url.includes("openstreetmap") && down ? "fail" : "ok"));
    for (let i = 0; i < FAILS_TO_REST - 1; i++) await loadTileWithBackup(`backup://standard/10/${i}/0`, fresh(), d);
    down = false;
    await loadTileWithBackup("backup://standard/10/5/5", fresh(), d);
    down = true;
    await loadTileWithBackup("backup://standard/10/6/6", fresh(), d);
    expect(isResting("OpenStreetMap", clock.now)).toBe(false);
  });

  it("stops at once when the map cancels the tile", async () => {
    const { d, asked } = deps(() => "hang");
    const controller = new AbortController();
    const loading = loadTileWithBackup("backup://standard/3/4/2", controller.signal, d);
    controller.abort();
    await expect(loading).rejects.toThrow();
    expect(asked).toHaveLength(1);
  });

  it("fails only when every provider fails", async () => {
    const { d, asked } = deps(() => "fail");
    await expect(loadTileWithBackup("backup://standard/3/4/2", fresh(), d)).rejects.toThrow();
    expect(asked[0]).toContain("openstreetmap");
    expect(asked.some((u) => u.includes("arcgisonline"))).toBe(true);
  });
});

describe("the terrain map", () => {
  it("spreads its tiles over OpenTopoMap's three servers, and backs up to Esri's topographic map", async () => {
    expect([0, 1, 2].map((x) => new URL(tileAddress(BASEMAP_PROVIDERS.terrain[0]!, 8, x, 0)).hostname)).toEqual([
      "a.tile.opentopomap.org",
      "b.tile.opentopomap.org",
      "c.tile.opentopomap.org",
    ]);
    const { d, asked } = deps((url) => (url.includes("opentopomap") ? "fail" : "ok"));
    const out = await loadTileWithBackup("backup://terrain/8/183/113", fresh(), d);
    expect(text(out.data)).toBe("tile from server.arcgisonline.com");
    expect(asked[1]).toBe("https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/8/113/183?blankTile=false");
  });
});

describe("the styles", () => {
  it("load the street and terrain maps through the backup, and credit it", () => {
    for (const basemap of ["standard", "terrain"] as const) {
      const base = buildBasemapStyle(basemap).sources.base as { tiles: string[]; attribution: string };
      expect(base.tiles).toEqual([withTileBackup(basemap)]);
      expect(base.attribution).toContain("backup tiles © Esri");
    }
  });

  it("refuse an address that is not a base-map tile", async () => {
    await expect(loadTileWithBackup("backup://satellite/1/1/1", fresh(), deps(() => "ok").d)).rejects.toThrow(/Not a base-map tile/);
  });
});
