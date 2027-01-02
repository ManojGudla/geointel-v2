import { describe, expect, it } from "vitest";
import { BufferAttribute, Vector3 } from "three";
import { buildBuildingGeometry, facadeFor, groundAo, ROOF_GROUP, type BuildingSource } from "@/features/map/realism/buildings";
import { makeAnchor } from "@/features/map/realism/frame";
import { FACADE_KINDS, FACADE_REPEAT } from "@/features/map/realism/textures";

/*
  The realistic look's buildings: walls that face outward (or they would be
  culled and vanish), roofs that face up, courtyards open, raised parts on
  their own base, and windows a floor apart where the floors are mapped.
*/

const anchor = makeAnchor(78.47, 17.42);
const M = 1 / 106_100; // about a metre of longitude at 17.42 N, in degrees
const L = 1 / 110_700; // about a metre of latitude

/** A rectangle w x d metres at (x, z) metres from the anchor, counter-clockwise or clockwise. */
function rect(x: number, y: number, w: number, d: number, clockwise = false): Array<[number, number]> {
  const pts: Array<[number, number]> = [
    [78.47 + x * M, 17.42 + y * L],
    [78.47 + (x + w) * M, 17.42 + y * L],
    [78.47 + (x + w) * M, 17.42 + (y + d) * L],
    [78.47 + x * M, 17.42 + (y + d) * L],
  ];
  if (clockwise) pts.reverse();
  return [...pts, pts[0]!];
}

function building(over: Partial<BuildingSource> = {}): BuildingSource {
  return { id: 1, polygon: rect(0, 0, 20, 30), heightMeters: 18, heightIsEstimated: false, ...over };
}

/** Every triangle of a group: its face normal (from the winding) and its centre. */
function triangles(data: ReturnType<typeof buildBuildingGeometry>, group: number) {
  const g = data.geometry;
  const pos = g.getAttribute("position") as BufferAttribute;
  const nor = g.getAttribute("normal") as BufferAttribute;
  const index = g.getIndex()!;
  const grp = g.groups.find((x) => x.materialIndex === group)!;
  const out: Array<{ face: Vector3; normal: Vector3; centre: Vector3 }> = [];
  for (let i = grp.start; i < grp.start + grp.count; i += 3) {
    const [a, b, c] = [index.getX(i), index.getX(i + 1), index.getX(i + 2)].map((k) => new Vector3().fromBufferAttribute(pos, k));
    const face = new Vector3().subVectors(b!, a!).cross(new Vector3().subVectors(c!, a!)).normalize();
    out.push({ face, normal: new Vector3().fromBufferAttribute(nor, index.getX(i)), centre: a!.clone().add(b!).add(c!).divideScalar(3) });
  }
  return out;
}

describe("the realistic look's buildings", () => {
  for (const clockwise of [false, true]) {
    it(`winds every wall to face out and every roof to face up (${clockwise ? "clockwise" : "counter-clockwise"} footprint)`, () => {
      const data = buildBuildingGeometry([building({ polygon: rect(0, 0, 20, 30, clockwise) })], anchor);
      expect(data.count).toBe(1);
      const kind = FACADE_KINDS.indexOf(facadeFor(building(), 600));
      const walls = triangles(data, kind);
      expect(walls.length).toBeGreaterThan(8);
      for (const t of walls) {
        // The triangle's winding agrees with its normal, and the normal is level.
        expect(t.face.dot(t.normal)).toBeGreaterThan(0.99);
        expect(Math.abs(t.normal.y)).toBeLessThan(1e-6);
      }
      // Out from the middle: the walls' normals point away from the footprint's centre.
      const centre = walls.reduce((c, t) => c.add(t.centre), new Vector3()).divideScalar(walls.length).setY(0);
      for (const t of walls) expect(t.normal.dot(t.centre.clone().setY(0).sub(centre))).toBeGreaterThan(0);
      for (const t of triangles(data, ROOF_GROUP)) expect(t.face.y).toBeGreaterThan(0.99);
    });
  }

  it("turns a courtyard's walls to face into the courtyard", () => {
    const withHole = building({ polygon: rect(0, 0, 60, 60), holes: [rect(20, 20, 20, 20)] });
    const data = buildBuildingGeometry([withHole], anchor);
    const walls = triangles(data, FACADE_KINDS.indexOf(facadeFor(withHole, 3200)));
    const centre = walls.reduce((c, t) => c.add(t.centre), new Vector3()).divideScalar(walls.length).setY(0);
    // Near the middle (the courtyard's walls): facing the middle.
    const inner = walls.filter((t) => t.centre.clone().setY(0).distanceTo(centre) < 16);
    expect(inner.length).toBeGreaterThan(0);
    for (const t of inner) expect(t.normal.dot(centre.clone().sub(t.centre.clone().setY(0)))).toBeGreaterThan(0);
    // And the roof has the courtyard cut out: no roof triangle's centre inside it.
    for (const t of triangles(data, ROOF_GROUP)) expect(t.centre.clone().setY(0).distanceTo(centre) > 9).toBe(true);
  });

  it("stands a raised part on its own base", () => {
    const data = buildBuildingGeometry([building({ heightMeters: 90, baseMeters: 20 })], anchor);
    data.geometry.computeBoundingBox();
    expect(data.geometry.boundingBox!.min.y).toBeCloseTo(20, 5);
    expect(data.geometry.boundingBox!.max.y).toBeCloseTo(90, 5);
  });

  it("leaves out what cannot be drawn", () => {
    const data = buildBuildingGeometry(
      [
        building({ id: 1, heightMeters: 0 }),
        building({ id: 2, polygon: [[78.47, 17.42], [78.47, 17.42]] }),
        building({ id: 3, heightMeters: 10, baseMeters: 12 }),
        building({ id: 4 }),
      ],
      anchor
    );
    expect(data.count).toBe(1);
  });

  it("puts the windows a floor apart where the floors are mapped", () => {
    const data = buildBuildingGeometry([building({ heightMeters: 30, levels: 8, kind: "apartments" })], anchor);
    const uv = data.geometry.getAttribute("uv") as BufferAttribute;
    const pos = data.geometry.getAttribute("position") as BufferAttribute;
    const kind = FACADE_KINDS.indexOf("apartment");
    const grp = data.geometry.groups.find((g) => g.materialIndex === kind)!;
    const index = data.geometry.getIndex()!;
    let topV = 0;
    for (let i = grp.start; i < grp.start + grp.count; i++) {
      const k = index.getX(i);
      if (Math.abs(pos.getY(k) - 30) < 1e-6) topV = uv.getY(k);
    }
    // 30 m in 8 floors: 3.75 m a floor, and a texture spans FACADE_REPEAT floors.
    expect(topV).toBeCloseTo(30 / (3.75 * FACADE_REPEAT), 6);
  });

  it("darkens the foot of a wall, as the sky reaches it less", () => {
    expect(groundAo(0)).toBeCloseTo(0.6, 6);
    expect(groundAo(6)).toBeCloseTo(1, 6);
    expect(groundAo(3)).toBeGreaterThan(0.6);
    expect(groundAo(3)).toBeLessThan(1);
  });
});

describe("the facade a building gets", () => {
  it("follows what OpenStreetMap says it is", () => {
    expect(facadeFor({ id: 5, heightMeters: 80, kind: "office" }, 1500)).toBe("glass");
    expect(facadeFor({ id: 5, heightMeters: 12, kind: "office" }, 300)).toBe("office");
    expect(facadeFor({ id: 5, heightMeters: 45, kind: "apartments" }, 900)).toBe("apartment");
    expect(facadeFor({ id: 5, heightMeters: 8, kind: "house" }, 120)).toBe("lowrise");
    expect(facadeFor({ id: 5, heightMeters: 14, kind: "warehouse" }, 2000)).toBe("lowrise");
  });

  it("goes by height and size where it does not", () => {
    expect(facadeFor({ id: 9, heightMeters: 7 }, 100)).toBe("lowrise");
    expect(["apartment", "office"]).toContain(facadeFor({ id: 9, heightMeters: 20 }, 400));
    // The same building always gets the same facade.
    expect(facadeFor({ id: 12345, heightMeters: 50 }, 900)).toBe(facadeFor({ id: 12345, heightMeters: 50 }, 900));
  });
});
