import { afterEach, describe, expect, it, vi } from "vitest";
import { clipRing, poiTagsFromTile, readAreas, readBuildings, readLines, readPois } from "../../api/_lib/tileReader";
import { radiusWithinBudget, resetOpenFreeMap, tileBox, tilesAround } from "../../api/_lib/openfreemap";
import { ringAreaM2, type LonLat } from "../../api/_lib/geometry";
import { HYD, HYD_TILE, box, dLat, dLon, line, loadedTile, point, polygon, square } from "./tileFixtures";

/**
 * Reading OpenFreeMap's map tiles as OpenStreetMap data, for the backups
 * that answer while Overpass is down (14 December 2026). The tiles are a
 * MOCK built in the test (tests/unit/tileFixtures.ts); the tag lists they are
 * read with are OpenMapTiles' own (layers/poi/mapping.yaml).
 */

afterEach(() => {
  vi.unstubAllGlobals();
  resetOpenFreeMap();
});

const EAST = { x: HYD_TILE.x + 1, y: HYD_TILE.y };
const edge = tileBox(HYD_TILE).east; // the line between the two tiles

describe("poiTagsFromTile", () => {
  it("reads a metro station back as railway=station with station=subway", () => {
    expect(poiTagsFromTile({ class: "railway", subclass: "subway", name: "Ameerpet" })).toEqual({ railway: "station", station: "subway", name: "Ameerpet" });
    expect(poiTagsFromTile({ class: "railway", subclass: "station" })).toEqual({ railway: "station" });
    expect(poiTagsFromTile({ class: "railway", subclass: "halt" })).toEqual({ railway: "halt" });
  });

  it("keeps a place of worship one, with its religion, instead of calling it a shop", () => {
    expect(poiTagsFromTile({ class: "place_of_worship", subclass: "hindu", name: "Sri Ram Mandir" })).toEqual({
      amenity: "place_of_worship",
      religion: "hindu",
      name: "Sri Ram Mandir",
    });
  });

  it("reads pitches with their sport and information points with their kind", () => {
    expect(poiTagsFromTile({ class: "pitch", subclass: "cricket" })).toEqual({ leisure: "pitch", sport: "cricket" });
    expect(poiTagsFromTile({ class: "information", subclass: "board" })).toEqual({ tourism: "information", information: "board" });
  });

  it("puts the key back for shops, offices, amenities, bus stops and brownfield land", () => {
    expect(poiTagsFromTile({ class: "shop", subclass: "mobile_phone" })).toEqual({ shop: "mobile_phone" });
    expect(poiTagsFromTile({ class: "grocery", subclass: "supermarket" })).toEqual({ shop: "supermarket" });
    expect(poiTagsFromTile({ class: "office", subclass: "it" })).toEqual({ office: "it" });
    expect(poiTagsFromTile({ class: "hospital", subclass: "clinic" })).toEqual({ amenity: "clinic" });
    expect(poiTagsFromTile({ class: "bus", subclass: "bus_stop" })).toEqual({ highway: "bus_stop" });
    expect(poiTagsFromTile({ class: "brownfield", subclass: "brownfield" })).toEqual({ landuse: "brownfield" });
  });

  it("gives something it does not recognise no key, keeping its name", () => {
    expect(poiTagsFromTile({ class: "mystery", subclass: "mystery", name: "Somewhere" })).toEqual({ name: "Somewhere" });
  });
});

describe("clipRing", () => {
  const b = { west: 0, east: 10, south: 0, north: 10 };
  it("leaves a ring inside the box alone", () => {
    expect(clipRing(box(1, 1, 2, 2), b)).toEqual(box(1, 1, 2, 2));
  });
  it("cuts a ring that crosses the box's edge back to the edge", () => {
    const cut = clipRing(box(8, 4, 12, 6), b)!;
    expect(Math.max(...cut.map((p) => p[0]))).toBe(10);
    expect(ringAreaM2(cut)).toBeCloseTo(ringAreaM2(box(8, 4, 10, 6)), -3);
  });
  it("returns nothing for a ring outside the box", () => {
    expect(clipRing(box(11, 1, 12, 2), b)).toBeNull();
  });
});

describe("reading the tiles", () => {
  it("reads a place near a tile edge once, though both tiles hold it", () => {
    const layers = { poi: [point(edge - dLon(10), HYD.lat, { class: "hospital", subclass: "hospital", name: "Edge Hospital" })] };
    const tiles = [loadedTile(layers, HYD_TILE), loadedTile(layers, EAST)];
    // Both tiles carry it (the buffer), the reader keeps the one it belongs to.
    expect(tiles.every((t) => t.tile.layers.poi?.length === 1)).toBe(true);
    const found = readPois(tiles, [edge, HYD.lat], 500);
    expect(found).toHaveLength(1);
    expect(found[0]!.tags).toEqual({ amenity: "hospital", name: "Edge Hospital" });
  });

  it("keeps only places inside the radius, nearest first", () => {
    const layers = {
      poi: [
        point(HYD.lon + dLon(300), HYD.lat, { class: "cafe", subclass: "cafe", name: "Far" }),
        point(HYD.lon + dLon(50), HYD.lat, { class: "cafe", subclass: "cafe", name: "Near" }),
        point(HYD.lon + dLon(900), HYD.lat, { class: "cafe", subclass: "cafe", name: "Outside" }),
      ],
    };
    const found = readPois([loadedTile(layers)], [HYD.lon, HYD.lat], 500);
    expect(found.map((p) => p.tags.name)).toEqual(["Near", "Far"]);
    expect(found[0]!.distanceM).toBeGreaterThan(45);
    expect(found[0]!.distanceM).toBeLessThan(55);
  });

  it("counts an area cut by a tile edge once, and two separate areas twice", () => {
    const across = polygon([box(edge - dLon(200), HYD.lat - dLat(100), edge + dLon(200), HYD.lat + dLat(100))], { class: "residential" });
    const separate = [
      polygon([square(HYD.lon - dLon(400), HYD.lat, 50)], { class: "commercial" }),
      polygon([square(HYD.lon - dLon(600), HYD.lat, 50)], { class: "commercial" }),
    ];
    const layers = { landuse: [across, ...separate] };
    const tiles = [loadedTile(layers, HYD_TILE), loadedTile(layers, EAST)];
    const areas = readAreas(tiles, ["landuse"], [edge, HYD.lat], 2000);
    expect(areas.filter((a) => a.props.class === "residential")).toHaveLength(1);
    expect(areas.filter((a) => a.props.class === "commercial")).toHaveLength(2);
    const residential = areas.find((a) => a.props.class === "residential")!;
    expect(residential.containsPoint).toBe(true);
    // The middle of the whole area, not of one tile's half of it.
    expect(residential.centre[0]).toBeCloseTo(edge, 4);
  });

  it("cuts a building on a tile edge into two halves that meet there, and skips outlines drawn by their parts", () => {
    const ring = square(edge, HYD.lat, 20);
    const layers = {
      building: [
        polygon([ring], { render_height: 12, render_min_height: 0 }),
        polygon([square(HYD.lon, HYD.lat, 15)], { render_height: 30, hide_3d: true }),
      ],
    };
    const halves = readBuildings([loadedTile(layers, HYD_TILE), loadedTile(layers, EAST)]);
    expect(halves).toHaveLength(2);
    expect(halves.every((b) => b.renderHeight === 12)).toBe(true);
    const total = halves.reduce((sum, b) => sum + ringAreaM2(b.outer), 0);
    // No overlap: the halves add up to the building (within the tiles' 4096-unit grid).
    expect(total / ringAreaM2(ring)).toBeGreaterThan(0.97);
    expect(total / ringAreaM2(ring)).toBeLessThan(1.03);
  });

  it("finds lines within a radius by their nearest point", () => {
    const road = line(
      [
        [HYD.lon - dLon(500), HYD.lat + dLat(80)],
        [HYD.lon + dLon(500), HYD.lat + dLat(80)],
      ],
      { class: "primary", name: "Darus Salam Road" }
    );
    const far = line(
      [
        [HYD.lon - dLon(500), HYD.lat + dLat(900)],
        [HYD.lon + dLon(500), HYD.lat + dLat(900)],
      ],
      { class: "primary", name: "Far Road" }
    );
    const found = readLines([loadedTile({ transportation_name: [road, far] })], "transportation_name", [HYD.lon, HYD.lat], 300, () => true);
    expect(found).toHaveLength(1);
    expect(found[0]!.props.name).toBe("Darus Salam Road");
    expect(found[0]!.distanceM).toBeGreaterThan(75);
    expect(found[0]!.distanceM).toBeLessThan(85);
    const nearest: LonLat = found[0]!.nearest;
    expect(nearest[0]).toBeCloseTo(HYD.lon, 4);
  });
});

describe("how many tiles a backup reads", () => {
  it("reads every tile a wide circle covers, not only the corners", () => {
    // 1.5 km in Hyderabad spans two tiles a side or three; every one is read.
    const tiles = tilesAround(HYD.lat, HYD.lon, 1500);
    const xs = new Set(tiles.map((t) => t.x));
    const ys = new Set(tiles.map((t) => t.y));
    expect(tiles.length).toBe(xs.size * ys.size);
  });

  it("covers the 5 km wide search in Hyderabad, and searches a smaller circle in Oslo, where tiles are narrower", () => {
    expect(radiusWithinBudget(HYD.lat, HYD.lon, 5000)).toBe(5000);
    const oslo = radiusWithinBudget(59.9139, 10.7522, 5000);
    expect(oslo).toBeLessThan(5000);
    expect(tilesAround(59.9139, 10.7522, oslo).length).toBeLessThanOrEqual(36);
  });
});
