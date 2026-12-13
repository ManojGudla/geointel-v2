import { afterEach, describe, expect, it, vi } from "vitest";
import { buildingsFromTiles, evidenceFromTiles, nearbyFromTiles, roadKind, siteFromTiles } from "../../api/_lib/tileBackups";
import { resetOpenFreeMap, tileBox } from "../../api/_lib/openfreemap";
import { classifyFeatures } from "../../api/_routes/gis";
import { classify, groupRoads } from "../../api/_routes/site";
import { BUILT, HYD, HYD_TILE, box, dLat, dLon, line, point, polygon, serveTiles, square } from "./tileFixtures";

/**
 * The four backups added 14 December 2026, read from OpenFreeMap's map tiles
 * while Overpass is down. OpenFreeMap is stood in for (MOCK: tiles built in
 * the test from placed features), so this proves the reading and the
 * shapes the routes get, not what OpenFreeMap holds for Hyderabad.
 */

afterEach(() => {
  vi.unstubAllGlobals();
  resetOpenFreeMap();
});

const at = (east: number, north: number) => [HYD.lon + dLon(east), HYD.lat + dLat(north)] as const;

describe("Nearby places from the tiles", () => {
  it("lists the places within the radius as OpenStreetMap-shaped elements with made-up negative ids", async () => {
    serveTiles({
      poi: [
        point(...at(120, 0), { class: "hospital", subclass: "hospital", name: "Owaisi Hospital" }),
        point(...at(0, 300), { class: "fast_food", subclass: "fast_food", name: "Turkish Central" }),
        point(...at(0, 4000), { class: "hospital", subclass: "clinic", name: "Too far" }),
      ],
    });
    const read = await nearbyFromTiles(HYD.lat, HYD.lon, 1000);
    expect(read.dataAsOf).toBe(BUILT);
    expect(read.radiusMeters).toBe(1000);
    expect(read.elements.map((e) => e.tags?.name)).toEqual(["Owaisi Hospital", "Turkish Central"]);
    expect(read.elements.every((e) => e.type === "node" && e.id < 0)).toBe(true);
    expect(read.elements[0]!.tags).toEqual({ amenity: "hospital", name: "Owaisi Hospital" });
  });
});

describe("Area evidence from the tiles", () => {
  it("counts buildings, places, land use and railways the way the area report does", async () => {
    serveTiles({
      building: [
        polygon([square(...at(0, 0), 10)], { render_height: 5 }),
        polygon([square(...at(60, 0), 10)], { render_height: 8 }),
        polygon([square(...at(900, 0), 10)], { render_height: 5 }), // outside 250 m
      ],
      poi: [
        point(...at(20, 0), { class: "shop", subclass: "bakery", name: "Karachi Bakery" }),
        point(...at(0, 40), { class: "office", subclass: "it" }),
        point(...at(0, 80), { class: "bus", subclass: "bus_stop" }),
        point(...at(0, 100), { class: "mystery", subclass: "mystery", name: "Just a name" }),
      ],
      landuse: [polygon([square(...at(0, 0), 400)], { class: "residential" })],
      transportation: [line([at(-500, 200), at(500, 200)] as never, { class: "transit", subclass: "subway" })],
    });
    const read = await evidenceFromTiles(HYD.lat, HYD.lon, 250);
    const { counts, subject } = classifyFeatures(read.elements, HYD, 250);
    expect(counts.buildings).toBe(2);
    expect(counts.shops).toBe(1);
    expect(counts.offices).toBe(1);
    // landuse=residential is the only residential evidence: tiles keep no building types.
    expect(counts.residential).toBe(1);
    // The bus stop and the metro line.
    expect(counts.transport).toBe(2);
    // A name alone is not evidence.
    expect(read.elements.some((e) => e.tags?.name === "Just a name")).toBe(false);
    // The bakery 20 m away is the feature at the point.
    expect(subject?.name).toBe("Karachi Bakery");
  });
});

describe("Site and construction from the tiles", () => {
  it("lists named roads by kind and a road being built once, though both layers and two tiles hold it", async () => {
    const edge = tileBox(HYD_TILE).east;
    const works: Array<[number, number]> = [
      [edge - dLon(300), HYD.lat + dLat(50)],
      [edge + dLon(300), HYD.lat + dLat(50)],
    ];
    serveTiles({
      transportation_name: [
        line([at(-400, 100), at(400, 100)] as never, { class: "primary", name: "Darus Salam Road", ref: "SH 1" }),
        line([at(-400, -100), at(400, -100)] as never, { class: "minor", name: "Lane 4" }),
        line([at(-400, -150), at(400, -150)] as never, { class: "service", name: "Parking Lane" }),
        line(works, { class: "primary_construction", name: "Inner Ring Road extension" }),
      ],
      transportation: [line(works, { class: "primary_construction" }), line([at(-300, -250), at(-100, -250)] as never, { class: "minor_construction" })],
      poi: [point(...at(150, -150), { class: "brownfield", subclass: "brownfield", name: "Old mill" })],
    });
    const read = await siteFromTiles(HYD.lat, HYD.lon, 1500, false);
    const roads = groupRoads(read.elements);
    expect(roads.map((r) => [r.name, r.kind, r.ref])).toEqual([
      ["Darus Salam Road", "primary", "SH 1"],
      ["Lane 4", "minor", undefined],
    ]);
    const features = read.elements.map(classify).filter((f) => f !== null);
    const roadWorks = features.filter((f) => f!.kind === "road-works");
    // The named stretch once (it is in both layers and both tiles), and the separate unnamed one.
    expect(roadWorks.map((f) => [f!.name, f!.becoming])).toEqual([
      ["Inner Ring Road extension", "primary"],
      [null, "minor_road"],
    ]);
    const brownfield = features.find((f) => f!.kind === "brownfield")!;
    expect(brownfield.name).toBe("Old mill");
    // No OpenStreetMap entry to link to: the map at the spot instead.
    expect(brownfield.osm).toMatch(/^tiles\/\d+$/);
    expect(brownfield.url).toMatch(/^https:\/\/www\.openstreetmap\.org\/\?mlat=/);
  });

  it("leaves the roads out of the construction-only wider search", async () => {
    serveTiles({ transportation_name: [line([at(-400, 100), at(400, 100)] as never, { class: "primary", name: "Darus Salam Road" })] });
    const read = await siteFromTiles(HYD.lat, HYD.lon, 2000, true);
    expect(read.elements).toEqual([]);
  });

  it("lists only the road kinds the panel lists", () => {
    expect(roadKind({ class: "minor" })).toBe("minor");
    expect(roadKind({ class: "path", subclass: "pedestrian" })).toBe("pedestrian");
    expect(roadKind({ class: "path", subclass: "footway" })).toBeNull();
    expect(roadKind({ class: "service" })).toBeNull();
  });
});

describe("3D buildings from the tiles", () => {
  const cell = { south: HYD.lat - dLat(100), north: HYD.lat + dLat(100), west: HYD.lon - dLon(100), east: HYD.lon + dLon(100) };

  it("gives each outline reaching into the box with its height, marking OpenMapTiles' 5 m stand-in as estimated", async () => {
    serveTiles({
      building: [
        polygon([square(...at(0, 0), 10)], { render_height: 5, render_min_height: 0 }),
        polygon([square(...at(50, 0), 10)], { render_height: 37, render_min_height: 0 }),
        polygon([square(...at(95, 0), 10)], { render_height: 8 }), // reaches over the box's east edge
        polygon([square(...at(400, 0), 10)], { render_height: 8 }), // outside
        polygon([square(...at(-50, 0), 10)], { render_height: 60, hide_3d: true }),
      ],
    });
    const { buildings, dataAsOf } = await buildingsFromTiles(cell);
    expect(dataAsOf).toBe(BUILT);
    expect(buildings.map((b) => [b.heightMeters, b.heightIsEstimated]).sort((a, b) => Number(a[0]) - Number(b[0]))).toEqual([
      [5, true],
      [8, false],
      [37, false],
    ]);
    // Never an OpenStreetMap id.
    expect(buildings.every((b) => b.id < -1e12)).toBe(true);
  });

  it("gives a building read for two neighbouring cells the same id, so the map keeps it once", async () => {
    serveTiles({ building: [polygon([box(HYD.lon - dLon(10), HYD.lat - dLat(10), HYD.lon + dLon(10), HYD.lat + dLat(10))], { render_height: 12 })] });
    const west = await buildingsFromTiles({ ...cell, east: HYD.lon });
    const east = await buildingsFromTiles({ ...cell, west: HYD.lon });
    expect(west.buildings).toHaveLength(1);
    expect(east.buildings).toHaveLength(1);
    expect(west.buildings[0]!.id).toBe(east.buildings[0]!.id);
  });
});
