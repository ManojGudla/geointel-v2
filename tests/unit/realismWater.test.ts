import { describe, expect, it } from "vitest";
import { OSM_WATER_RGB } from "@/lib/water";
import { classifyTile, closeHoles, MAX_TILES_ACROSS, mosaicBounds, mosaicZoom, TILE, WaterMosaic, type TilePixels } from "@/features/map/realism/waterMosaic";

/*
  Where the realistic look draws water: read from OpenStreetMap's standard
  tiles, pixel by pixel, as the waves and the ships already read them. The
  tiles here are made up (MOCK): a lake, land, and lettering on the lake.
*/

const LAND: [number, number, number] = [242, 239, 233];
// A ferry route's grey line or a label's dark strokes (the pale blue ones already read as water).
const LETTER: [number, number, number] = [112, 128, 144];

function tile(paint: (x: number, y: number) => [number, number, number]): TilePixels {
  const data = new Uint8ClampedArray(TILE * TILE * 4);
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      const [r, g, b] = paint(x, y);
      data.set([r, g, b, 255], (y * TILE + x) * 4);
    }
  }
  return { data };
}

/** Water on the left half, land on the right, a lake's name in 2-pixel strokes on the water. */
const LAKE = tile((x, y) => {
  if (x >= 128) return LAND;
  const stroke = y >= 60 && y < 62 && x > 20 && x < 100;
  const upright = x >= 40 && x < 42 && y > 50 && y < 70;
  return stroke || upright ? LETTER : [...OSM_WATER_RGB] as [number, number, number];
});

describe("reading the water from a map tile", () => {
  it("marks water pixels and leaves land", () => {
    const mask = classifyTile(LAKE.data);
    expect(mask[10 * TILE + 10]).toBe(255);
    expect(mask[10 * TILE + 200]).toBe(0);
    // The lettering reads as not water at first...
    expect(mask[60 * TILE + 50]).toBe(0);
  });

  it("closes the lettering over, and keeps the shore where it was", () => {
    const closed = closeHoles(classifyTile(LAKE.data), TILE, TILE);
    expect(closed[60 * TILE + 50]).toBe(255);
    expect(closed[60 * TILE + 41]).toBe(255);
    // The shore: still at x = 128.
    expect(closed[100 * TILE + 126]).toBe(255);
    expect(closed[100 * TILE + 130]).toBe(0);
  });
});

describe("the tiles it reads", () => {
  it("reads a level below the map's, between 10 and 16", () => {
    expect(mosaicZoom(16.4)).toBe(15);
    expect(mosaicZoom(19)).toBe(16);
    expect(mosaicZoom(8)).toBe(10);
  });

  it("goes coarser rather than read more than 6 x 6 tiles", () => {
    const wide = mosaicBounds({ x0: 0.7, y0: 0.45, x1: 0.71, y1: 0.46 }, 17);
    expect(wide.nx).toBeLessThanOrEqual(MAX_TILES_ACROSS);
    expect(wide.ny).toBeLessThanOrEqual(MAX_TILES_ACROSS);
    expect(wide.z).toBeLessThan(mosaicZoom(17));
    const small = mosaicBounds({ x0: 0.7, y0: 0.45, x1: 0.70001, y1: 0.45001 }, 17);
    expect(small.z).toBe(16);
    expect(small.nx).toBe(1);
  });
});

describe("the water mosaic", () => {
  const area = { x0: 0.7, y0: 0.45, x1: 0.70001, y1: 0.45001 };

  it("waits for tiles, then builds the mask from them", () => {
    let arrived = false;
    const mosaic = new WaterMosaic(() => (arrived ? LAKE : undefined));
    expect(mosaic.update(area, 17)).toBe(true);
    expect(mosaic.waiting).toBe(1);
    expect(mosaic.hasWater).toBe(false);
    arrived = true;
    expect(mosaic.update(area, 17)).toBe(true);
    expect(mosaic.waiting).toBe(0);
    expect(mosaic.hasWater).toBe(true);
    // Red: water; green: the shore's blur.
    const data = mosaic.texture!.image.data as Uint8Array;
    expect(data[(10 * TILE + 10) * 2]).toBe(255);
    expect(data[(10 * TILE + 200) * 2]).toBe(0);
    const nearShore = data[(100 * TILE + 126) * 2 + 1]!;
    expect(nearShore).toBeGreaterThan(0);
    expect(nearShore).toBeLessThan(255);
    // Nothing new: not rebuilt.
    expect(mosaic.update(area, 17)).toBe(false);
  });

  it("finds no water on land, and gives up on a tile that cannot be read", () => {
    const land = new WaterMosaic(() => tile(() => LAND));
    land.update(area, 17);
    expect(land.hasWater).toBe(false);
    const broken = new WaterMosaic(() => null);
    broken.update(area, 17);
    expect(broken.waiting).toBe(0);
    expect(broken.hasWater).toBe(false);
  });

  it("says where it is, in Mercator", () => {
    const mosaic = new WaterMosaic(() => LAKE);
    mosaic.update(area, 17);
    const r = mosaic.mercatorRect()!;
    expect(r.x0).toBeLessThanOrEqual(area.x0);
    expect(r.x1).toBeGreaterThanOrEqual(area.x1);
    expect(r.x1 - r.x0).toBeCloseTo(1 / 2 ** 16, 12);
  });
});
