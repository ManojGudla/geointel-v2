import { afterEach, describe, expect, it, vi } from "vitest";
import geojsonvt from "geojson-vt";
import vtpbf from "vt-pbf";
import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";
import { areaTags, poiTags, siteFromTiles, tileHeight, TILES_SITE_SOURCE } from "../../api/_lib/propertySiteTiles";
import { buildingHeight } from "../../src/lib/buildingHeight";
import { loadTile, resetOpenFreeMap, tileFor, tilesAround, tilesBuiltAt, type LoadedTile } from "../../api/_lib/openfreemap";
import { analyzeProperty } from "../../src/features/property/propertyAnalyzer";

/**
 * Reported 9 December 2026: Property Intelligence still said "the building
 * at this point could not be checked" at 17.390436, 78.454896 in Hyderabad,
 * after the Nominatim backup went live. Nominatim answered with Darus Salm
 * Road, 45 m away: it only knows buildings with a name or an address. The
 * real OpenFreeMap tile for that point (14/11762/7388, built 22 November
 * 2026) showed a building outline holding the point, no land use, gates
 * 29 to 49 m away and Turkish Central (fast food) 109 m away.
 *
 * The tiles here are built in the test, in the same format and for the same
 * tile, from features placed like those: a MOCK of OpenFreeMap's content,
 * not a copy of it.
 */

const POINT = { lat: 17.390436, lon: 78.454896 };
const XY = { x: 11762, y: 7388 };
const BUILT = "2026-11-22T12:44:56Z";
const AT = "2026-12-09T09:30:00.000Z";

/** Degrees for metres at this latitude. */
const dLat = (m: number) => m / 111_320;
const dLon = (m: number) => m / (111_320 * Math.cos((POINT.lat * Math.PI) / 180));
const square = (lon: number, lat: number, halfM: number) => [
  [
    [lon - dLon(halfM), lat - dLat(halfM)],
    [lon + dLon(halfM), lat - dLat(halfM)],
    [lon + dLon(halfM), lat + dLat(halfM)],
    [lon - dLon(halfM), lat + dLat(halfM)],
    [lon - dLon(halfM), lat - dLat(halfM)],
  ],
];
const polygon = (coordinates: number[][][], properties: Record<string, unknown> = {}) => ({
  type: "Feature" as const,
  properties,
  geometry: { type: "Polygon" as const, coordinates },
});
const point = (lon: number, lat: number, properties: Record<string, unknown>) => ({
  type: "Feature" as const,
  properties,
  geometry: { type: "Point" as const, coordinates: [lon, lat] },
});

/** A tile in OpenFreeMap's format (Mapbox Vector Tile, OpenMapTiles layers) holding these layers. */
function tile(layers: Record<string, ReturnType<typeof polygon | typeof point>[]>, xy = XY): LoadedTile {
  const encoded: Record<string, unknown> = {};
  for (const [name, features] of Object.entries(layers)) {
    const index = geojsonvt({ type: "FeatureCollection", features } as never, { maxZoom: 14, indexMaxZoom: 14, extent: 4096, buffer: 64 });
    const t = index.getTile(14, xy.x, xy.y);
    if (t) encoded[name] = t;
  }
  const bytes = vtpbf.fromGeojsonVt(encoded as never, { version: 2 });
  return { ...xy, zoom: 14, tile: new VectorTile(new Pbf(bytes)), builtAt: BUILT };
}

const HYDERABAD = () =>
  tile({
    // A block of buildings holding the point, as the tiles merge them.
    building: [polygon(square(POINT.lon, POINT.lat, 60), { render_height: 5, render_min_height: 0 })],
    poi: [
      point(POINT.lon + dLon(29), POINT.lat, { class: "gate", subclass: "gate" }),
      point(POINT.lon + dLon(109), POINT.lat, { class: "fast_food", subclass: "fast_food", name: "Turkish Central" }),
      point(POINT.lon, POINT.lat + dLat(60), { class: "shop", subclass: "mobile_phone" }),
      point(POINT.lon - dLon(400), POINT.lat, { class: "fuel", subclass: "fuel", name: "HP" }),
    ],
  });

afterEach(() => {
  vi.unstubAllGlobals();
  resetOpenFreeMap();
});

describe("tile maths", () => {
  it("finds the same tile OpenFreeMap served for the reported point", () => {
    expect(tileFor(POINT.lat, POINT.lon)).toEqual(XY);
  });

  it("reads one tile in the middle of a tile, and its neighbour near an edge", () => {
    expect(tilesAround(POINT.lat, POINT.lon, 150)).toEqual([XY]);
    // About 0.0219 degrees of longitude per tile at zoom 14: this point is 50 m from the tile's west edge.
    const westEdge = (XY.x / 2 ** 14) * 360 - 180;
    expect(tilesAround(POINT.lat, westEdge + dLon(50), 150).map((t) => t.x).sort()).toEqual([XY.x - 1, XY.x]);
  });

  it("reads when the tiles were built from their address", () => {
    expect(tilesBuiltAt("https://tiles.openfreemap.org/planet/20261122_124456_pt/{z}/{x}/{y}.pbf")).toBe(BUILT);
    expect(tilesBuiltAt("https://example.com/{z}/{x}/{y}.pbf")).toBeNull();
  });
});

describe("tags from the tiles", () => {
  it("puts back the OpenStreetMap key that OpenMapTiles drops", () => {
    expect(poiTags({ class: "fast_food", subclass: "fast_food", name: "Turkish Central" })).toEqual({ amenity: "fast_food", name: "Turkish Central" });
    expect(poiTags({ class: "shop", subclass: "mobile_phone" })).toEqual({ shop: "mobile_phone" });
    expect(poiTags({ class: "lodging", subclass: "hotel", "name:en": "Taj", name: "తాజ్" })).toEqual({ tourism: "hotel", name: "Taj" });
    expect(poiTags({ class: "railway", subclass: "station", name: "Nampally" })).toEqual({ railway: "station", name: "Nampally" });
    expect(poiTags({ class: "gate", subclass: "gate" })).toEqual({ barrier: "gate" });
  });

  it("reads land use as land use, campuses as campuses, and skips neighbourhood names", () => {
    expect(areaTags("landuse", { class: "residential" })).toEqual({ landuse: "residential" });
    expect(areaTags("landuse", { class: "hospital" })).toEqual({ amenity: "hospital" });
    expect(areaTags("landuse", { class: "neighbourhood" })).toBeNull();
    expect(areaTags("landcover", { class: "grass", subclass: "park" })).toEqual({ leisure: "park" });
    expect(areaTags("landcover", { class: "wood", subclass: "wood" })).toEqual({ natural: "wood" });
  });
});

describe("siteFromTiles", () => {
  it("finds the building drawn at the reported point, without inventing its type, size or id", () => {
    const site = siteFromTiles([HYDERABAD()], POINT, AT)!;
    expect(site.building).toMatchObject({ id: 0, tags: { building: "yes" }, containsPoint: true, distanceMeters: 0, footprintM2: 0 });
    expect(site.building!.url).toContain("mlat=17.390436");
    expect(site.inside).toEqual([]);
    expect(site.fallback).toBe("openfreemap");
    expect(site.incomplete).toBe(true);
    expect(site.source).toBe(TILES_SITE_SOURCE);
    expect(site.dataAsOf).toBe(BUILT);
    expect(site.fetchedAt).toBe(AT);
  });

  it("keeps named places and unnamed shops nearby as context, nearest first, and leaves out gates and far places", () => {
    const site = siteFromTiles([HYDERABAD()], POINT, AT)!;
    expect(site.nearby!.map((p) => [p.tags.name ?? p.tags.shop, p.distanceMeters])).toEqual([
      ["mobile_phone", 60],
      ["Turkish Central", 109],
    ]);
  });

  it("reads the land the point is on", () => {
    const site = siteFromTiles([tile({ landuse: [polygon(square(POINT.lon, POINT.lat, 300), { class: "residential" })] })], POINT, AT)!;
    expect(site.building).toBeNull();
    expect(site.areas.map((a) => a.tags)).toEqual([{ landuse: "residential" }]);
  });

  it("reads the same place once when two tiles both hold it", () => {
    const shop = [point(POINT.lon, POINT.lat + dLat(20), { class: "shop", subclass: "bakery", name: "Karachi Bakery" })];
    const site = siteFromTiles([tile({ poi: shop }), tile({ poi: shop })], POINT, AT)!;
    expect(site.nearby).toHaveLength(1);
  });

  it("gives nothing when the tiles show nothing here", () => {
    expect(siteFromTiles([tile({ poi: [point(POINT.lon - dLon(400), POINT.lat, { class: "fuel", subclass: "fuel", name: "HP" })] })], POINT, AT)).toBeNull();
  });
});

describe("the building's height from the tiles", () => {
  /*
    Reported 17 December 2026: "building height it is not showing". With
    Overpass down, every building read from the tiles came back as
    { building: "yes" } and Property Intelligence called it one floor,
    3.2 m (assumed). The tiles carry the height: at Wave Rock the live 3D
    layer had 59 m for the same building.
  */
  it("keeps a real height, and says where it came from", () => {
    const site = siteFromTiles([tile({ building: [polygon(square(POINT.lon, POINT.lat, 20), { render_height: 59, render_min_height: 0 })] })], POINT, AT)!;
    expect(site.building!.tags).toEqual({ building: "yes", "height:tiles": "59" });
    const analysis = analyzeProperty(null, site, "land");
    expect(analysis.building).toMatchObject({ heightMeters: 59, heightSource: "tiles", levels: null });
  });

  it("leaves out OpenMapTiles' 5 m stand-in, which means no height is mapped", () => {
    const site = siteFromTiles([tile({ building: [polygon(square(POINT.lon, POINT.lat, 20), { render_height: 5, render_min_height: 0 })] })], POINT, AT)!;
    expect(site.building!.tags).toEqual({ building: "yes" });
    expect(tileHeight(5)).toBeNull();
    expect(tileHeight(33)).toBe(33);
    expect(tileHeight(undefined)).toBeNull();
  });

  it("never lets the tiles' height outrank a mapped height or mapped floors", () => {
    expect(buildingHeight({ building: "yes", "height:tiles": "40", height: "28.8" })).toMatchObject({ meters: 28.8, source: "mapped" });
    expect(buildingHeight({ building: "yes", "height:tiles": "40", "building:levels": "10" })).toMatchObject({ meters: 32, source: "floors" });
    expect(buildingHeight({ building: "yes", "height:tiles": "40" })).toMatchObject({ meters: 40, source: "tiles" });
  });
});

describe("the property classification from map tiles", () => {
  it("gives a type on residential land, says where it came from, and names no made-up OpenStreetMap id", () => {
    const site = siteFromTiles(
      [tile({ building: [polygon(square(POINT.lon, POINT.lat, 20))], landuse: [polygon(square(POINT.lon, POINT.lat, 300), { class: "residential" })] })],
      POINT,
      AT
    );
    const analysis = analyzeProperty(null, site, "land");
    expect(analysis.trust).not.toBe("unavailable");
    expect(analysis.classification).toBe("Residential");
    expect(analysis.sources).toEqual(["OpenStreetMap / OpenFreeMap map tiles (backup while Overpass is down)"]);
    expect(analysis.limitations.join(" ")).toMatch(/OpenFreeMap map tiles because every Overpass server was down/);
    const said = JSON.stringify(analysis);
    expect(said).not.toMatch(/(way|node|relation) 0\b/);
  });

  it("still gives an answer at the reported point, where only the building and places around it are drawn", () => {
    const analysis = analyzeProperty(null, siteFromTiles([HYDERABAD()], POINT, AT), "land");
    expect(analysis.trust).not.toBe("unavailable");
    expect(analysis.limitations.join(" ")).toMatch(/map tiles/);
  });
});

describe("loadTile", () => {
  it("reads the tile address from OpenFreeMap's TileJSON once, then fetches and decodes the tile", async () => {
    const bytes = vtpbf.fromGeojsonVt(
      { building: geojsonvt({ type: "FeatureCollection", features: [polygon(square(POINT.lon, POINT.lat, 60))] } as never, { maxZoom: 14, indexMaxZoom: 14 }).getTile(14, XY.x, XY.y) } as never,
      { version: 2 }
    );
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        calls.push(url);
        if (url === "https://tiles.openfreemap.org/planet") {
          return new Response(JSON.stringify({ tiles: ["https://tiles.openfreemap.org/planet/20261122_124456_pt/{z}/{x}/{y}.pbf"] }), { status: 200 });
        }
        return new Response(bytes, { status: 200 });
      })
    );
    const first = await loadTile(XY);
    expect(first.builtAt).toBe(BUILT);
    expect(first.tile.layers.building!.length).toBe(1);
    await loadTile(XY);
    expect(calls).toEqual([
      "https://tiles.openfreemap.org/planet",
      "https://tiles.openfreemap.org/planet/20261122_124456_pt/14/11762/7388.pbf",
    ]);
  });
});
