import { describe, expect, it } from "vitest";
import { buildingShapes } from "../../api/_routes/buildings";
import { buildBuildingGeometryQuery, type OverpassElement } from "../../api/_lib/overpass";
import { estimateBuildingHeight } from "../../api/_lib/buildingHeight";
import { buildingBase } from "../../src/lib/buildingHeight";
import { buildingsToGeoJSON } from "../../src/features/map/buildings3d";

/*
  3D buildings drawn from their parts (2 January 2027: "check with 3d
  buildings and it should be accurate"). OpenStreetMap maps a tall building
  as an outline and parts: a podium, a tower on it, a walkway between two
  blocks, each part with its own top and, when it does not start at the
  ground, its own bottom. Only outlines used to be drawn. MOCK: the Overpass
  answers are made-up elements in Hyderabad, not real buildings.
*/

/** A square of `size` degrees with its south-west corner at (lon, lat), as Overpass gives a way's geometry. */
function square(lon: number, lat: number, size: number) {
  return [
    { lat, lon },
    { lat, lon: lon + size },
    { lat: lat + size, lon: lon + size },
    { lat: lat + size, lon },
    { lat, lon },
  ];
}

const way = (id: number, tags: Record<string, string>, geometry: Array<{ lat: number; lon: number }>): OverpassElement => ({ type: "way", id, tags, geometry }) as OverpassElement;

describe("where a building or a part of one starts", () => {
  it("is its mapped bottom, or the floors left out below it, or the ground", () => {
    expect(buildingBase({ min_height: "12.5" })).toBe(12.5);
    expect(buildingBase({ min_height: "40 ft" })).toBe(12.2);
    expect(buildingBase({ "building:min_level": "3" })).toBe(9.6);
    expect(buildingBase({ building: "office" })).toBe(0);
    expect(buildingBase({ min_height: "oops" })).toBe(0);
  });

  it("a part's floors count from the ground, the floors left out below it included", () => {
    // Floors 5 to 30 of a tower: 30 floors from the ground, the lowest 5 left out.
    expect(estimateBuildingHeight({ "building:part": "yes", "building:levels": "30", "building:min_level": "5" })).toEqual({ meters: 96, explicit: true, baseMeters: 16 });
    expect(estimateBuildingHeight({ "building:part": "yes", height: "120", min_height: "20" })).toEqual({ meters: 120, explicit: true, baseMeters: 20 });
  });

  it("a raised part with no top mapped is one floor above its bottom, and said to be an estimate", () => {
    expect(estimateBuildingHeight({ "building:part": "yes", min_height: "30" })).toEqual({ meters: 33.2, explicit: false, baseMeters: 30 });
  });

  it("a whole building on the ground is as before", () => {
    expect(estimateBuildingHeight({ building: "office", "building:levels": "9" })).toEqual({ meters: 28.8, explicit: true, baseMeters: 0 });
    expect(estimateBuildingHeight({ building: "commercial" })).toEqual({ meters: 12, explicit: false, baseMeters: 0 });
  });
});

describe("drawing a building from its parts", () => {
  // An office block: the outline, a three-floor podium over all of it, and a 90 m tower on the podium's east half.
  const outline = way(1, { building: "commercial", name: "Cyber Pearl" }, square(78.38, 17.44, 0.001));
  const podium = way(2, { "building:part": "yes", "building:levels": "3" }, square(78.38, 17.44, 0.001));
  const tower = way(3, { "building:part": "yes", height: "90", "building:min_level": "3" }, square(78.3805, 17.4402, 0.0004));
  // A neighbour mapped the simple way, with no parts.
  const neighbour = way(4, { building: "apartments", "building:levels": "14" }, square(78.382, 17.44, 0.0005));

  it("draws the parts, each from its bottom to its top, and leaves out the outline they are inside", () => {
    const shapes = buildingShapes([outline, podium, tower, neighbour]).map((s) => s.dto);
    expect(shapes.map((s) => s.id).sort()).toEqual([2, 3, 4]);
    const byId = new Map(shapes.map((s) => [s.id, s]));
    expect(byId.get(2)).toMatchObject({ heightMeters: 9.6, heightIsEstimated: false });
    expect(byId.get(2)!.baseMeters).toBeUndefined();
    expect(byId.get(3)).toMatchObject({ heightMeters: 90, heightIsEstimated: false, baseMeters: 9.6 });
    // The neighbour is drawn as before: from the ground, at its floors.
    expect(byId.get(4)).toMatchObject({ heightMeters: 44.8, heightIsEstimated: false });
    expect(byId.get(4)!.baseMeters).toBeUndefined();
  });

  it("keeps an outline that has no parts inside it", () => {
    const shapes = buildingShapes([outline, neighbour]).map((s) => s.dto.id);
    expect(shapes.sort()).toEqual([1, 4]);
  });

  it("draws a part mapped as a multipolygon, like a building", () => {
    const rel = {
      type: "relation",
      id: 77,
      tags: { type: "multipolygon", "building:part": "yes", height: "30", min_height: "12" },
      members: [{ type: "way", ref: 900, role: "outer", geometry: square(78.39, 17.45, 0.0003) }],
    } as unknown as OverpassElement;
    const shapes = buildingShapes([rel]).map((s) => s.dto);
    expect(shapes).toHaveLength(1);
    expect(shapes[0]).toMatchObject({ id: -7700, heightMeters: 30, baseMeters: 12 });
  });

  it("carries the bottom to the map, nought for a building on the ground", () => {
    const geo = buildingsToGeoJSON([
      { id: 3, polygon: [[0, 0], [1, 0], [1, 1], [0, 0]], heightMeters: 90, heightIsEstimated: false, baseMeters: 9.6 },
      { id: 4, polygon: [[0, 0], [1, 0], [1, 1], [0, 0]], heightMeters: 44.8, heightIsEstimated: false },
    ]);
    expect(geo.features.map((f) => f.properties!.baseMeters)).toEqual([9.6, 0]);
  });

  it("asks Overpass for the parts as well as the outlines", () => {
    const query = buildBuildingGeometryQuery({ south: 17.44, west: 78.38, north: 17.45, east: 78.39 });
    expect(query).toContain('way["building:part"](17.44,78.38,17.45,78.39);');
    expect(query).toContain('relation["building:part"](17.44,78.38,17.45,78.39);');
    expect(query).toContain("way[building](17.44,78.38,17.45,78.39);");
  });
});
