import { describe, expect, it, vi } from "vitest";
import { loadTileWithFallback, parentCrop, parseTileUrl, withTileFallback, MAX_LEVELS_UP, type TileFallbackDeps } from "../../src/features/map/tileFallback";

/**
 * Satellite tiles that never show "Map data not yet available" (reported 30
 * November 2026, centre of Mexico at zoom 18.2).
 *
 * MOCK TESTS: fetch and the canvas crop are stood in for. The real browser
 * behaviour they rest on was checked separately: Esri refuses a missing tile
 * with blankTile=false (a CORS-less 404, so fetch rejects), and MapLibre
 * 4.7.1 leaves such a tile transparent unless this loader fills it.
 */

const ESRI = "deepest://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/19/226665/113584?blankTile=false";

function deps(available: (z: number) => boolean) {
  const asked: string[] = [];
  const crops: Array<[number, number, number]> = [];
  const d: TileFallbackDeps = {
    fetch: vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      asked.push(url);
      const z = Number(/\/tile\/(\d+)\//.exec(url)![1]);
      // Esri's refusal reaches the page as a network error, not a 404 response.
      if (!available(z)) throw new TypeError("Failed to fetch");
      return new Response(`tile z${z}`, { status: 200 });
    }) as unknown as typeof fetch,
    cropToTile: vi.fn(async (_image: Blob, sx: number, sy: number, size: number) => {
      crops.push([sx, sy, size]);
      return new TextEncoder().encode(`crop ${sx},${sy},${size}`).buffer as ArrayBuffer;
    }),
  };
  return { d, asked, crops };
}

describe("reading a tile address", () => {
  it("takes z, y, x from the end, so Esri's order and Wayback's release number both work", () => {
    const esri = parseTileUrl("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/19/226665/113584?blankTile=false")!;
    expect([esri.z, esri.y, esri.x]).toEqual([19, 226665, 113584]);
    expect(esri.at(18, 113332, 56792)).toBe("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/18/113332/56792?blankTile=false");
    const wayback = parseTileUrl("https://wayback.maptiles.arcgis.com/arcgis/rest/services/World_Imagery/WMTS/1.0.0/default028mm/MapServer/tile/43291/18/113332/56792")!;
    expect([wayback.z, wayback.y, wayback.x]).toEqual([18, 113332, 56792]);
    expect(wayback.at(17, 1, 2)).toContain("/tile/43291/17/1/2");
  });

  it("turns an https template into the fallback loader's address and nothing else", () => {
    expect(withTileFallback("https://a.example/{z}/{y}/{x}")).toBe("deepest://a.example/{z}/{y}/{x}");
    expect(parseTileUrl("https://a.example/no-tile-here")).toBeNull();
  });
});

describe("which part of a parent tile covers a missing tile", () => {
  it("one level up: the right quarter, 128 px", () => {
    // x 113584 and y 226665 are even and odd: left column, bottom row.
    expect(parentCrop(113584, 226665, 1)).toEqual({ px: 56792, py: 113332, sx: 0, sy: 128, size: 128 });
    expect(parentCrop(113585, 226664, 1)).toEqual({ px: 56792, py: 113332, sx: 128, sy: 0, size: 128 });
  });

  it("two levels up: a 64 px square in the right place", () => {
    // 113587 = 4 * 28396 + 3, 226666 = 4 * 56666 + 2.
    expect(parentCrop(113587, 226666, 2)).toEqual({ px: 28396, py: 56666, sx: 192, sy: 128, size: 64 });
  });
});

describe("loading a tile", () => {
  it("returns the tile itself when it exists, untouched", async () => {
    const { d, asked, crops } = deps(() => true);
    const out = await loadTileWithFallback(ESRI, new AbortController().signal, d);
    expect(new TextDecoder().decode(out.data)).toBe("tile z19");
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatch(/^https:\/\/server\.arcgisonline\.com\/.*\/tile\/19\/226665\/113584\?blankTile=false$/);
    expect(crops).toEqual([]);
  });

  it("where z19 is refused (the Mexico case), draws the matching quarter of the z18 photo", async () => {
    const { d, asked, crops } = deps((z) => z <= 18);
    const out = await loadTileWithFallback(ESRI, new AbortController().signal, d);
    expect(asked.map((u) => /\/tile\/(\d+\/\d+\/\d+)/.exec(u)![1])).toEqual(["19/226665/113584", "18/113332/56792"]);
    expect(crops).toEqual([[0, 128, 128]]);
    expect(new TextDecoder().decode(out.data)).toBe("crop 0,128,128");
  });

  it("climbs further when several levels are missing, and stops at the first real one", async () => {
    const { d, asked } = deps((z) => z <= 16);
    await loadTileWithFallback(ESRI, new AbortController().signal, d);
    expect(asked.map((u) => Number(/\/tile\/(\d+)\//.exec(u)![1]))).toEqual([19, 18, 17, 16]);
  });

  it("gives up after MAX_LEVELS_UP, so a place with no imagery at all costs a bounded number of requests", async () => {
    const { d, asked } = deps(() => false);
    await expect(loadTileWithFallback(ESRI, new AbortController().signal, d)).rejects.toThrow(/No imagery/);
    expect(asked).toHaveLength(MAX_LEVELS_UP + 1);
  });

  it("stops at once when the map cancels the tile, without asking the levels above", async () => {
    const { d, asked } = deps(() => false);
    const controller = new AbortController();
    controller.abort();
    await expect(loadTileWithFallback(ESRI, controller.signal, d)).rejects.toThrow();
    expect(asked).toHaveLength(1);
  });

  it("never climbs above zoom 0", async () => {
    const { d, asked } = deps(() => false);
    await expect(loadTileWithFallback("deepest://example.org/tile/1/0/1", new AbortController().signal, d)).rejects.toThrow();
    expect(asked.map((u) => /\/tile\/(\d+)\//.exec(u)![1])).toEqual(["1", "0"]);
  });
});
