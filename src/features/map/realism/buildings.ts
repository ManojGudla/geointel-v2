import { BufferAttribute, BufferGeometry, Color, MeshStandardMaterial, ShapeUtils, Vector2 } from "three";
import type { BuildingDto } from "@/services/buildings";
import { FACADE_KINDS, FACADE_REPEAT, ROOF_TILE_METRES, facadeSet, roofTexture, seeded, type FacadeKind } from "./textures";
import { toLocal, type Anchor } from "./frame";

/**
 * The city's buildings for the realistic view: the same footprints and
 * heights as the 3D view (OpenStreetMap, heights mapped or estimated, parts
 * standing on their own bases), drawn as walls with windows and flat roofs
 * that cast and catch the sun's shadows.
 *
 * Which facade a building gets is a guess from what is known about it: its
 * kind where OpenStreetMap says (office, apartments, house...), otherwise
 * its height and footprint. It is a look, not a claim: the building panel
 * still says what is actually known.
 */

/** A building as the server sends it (kind and levels where OpenStreetMap has them). */
export type BuildingSource = BuildingDto;

/** Metres a window bay spans, and a floor's height when the levels are not mapped. */
const BAY: Record<FacadeKind, number> = { glass: 3, office: 3.6, apartment: 3.6, lowrise: 3.2 };
const FLOOR: Record<FacadeKind, number> = { glass: 3.9, office: 3.8, apartment: 3, lowrise: 3.1 };

/** Wall colours by facade: glass stays untinted; plaster and paint vary, as Hyderabad's do. */
// Mostly whites, creams and stone, with the odd painted house, as a city seen from the air is.
const TINTS: Record<FacadeKind, string[]> = {
  glass: ["#ffffff", "#eef4f6", "#f5f5f2"],
  office: ["#ffffff", "#f1ece3", "#e9eaeb", "#f3efe7"],
  apartment: ["#ffffff", "#f6efe4", "#efeeea", "#f3e9e1", "#eef0ea", "#f5f1e8"],
  lowrise: ["#ffffff", "#f7ece0", "#f4eed6", "#eaefe6", "#e9eef2", "#f3e4e2", "#f1e9d8", "#efece9"],
};

const OFFICE_KINDS = new Set(["office", "commercial", "retail", "hotel", "hospital", "university", "college", "government", "public", "civic", "bank"]);
const HOME_KINDS = new Set(["apartments", "residential", "dormitory", "house", "detached", "semidetached_house", "terrace", "bungalow", "hut"]);
const PLAIN_KINDS = new Set(["industrial", "warehouse", "shed", "garage", "garages", "service", "roof", "construction", "farm_auxiliary", "hangar"]);

export function footprintArea(ring: ReadonlyArray<Vector2>): number {
  let a = 0;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i]!;
    const q = ring[(i + 1) % ring.length]!;
    a += p.x * q.y - q.x * p.y;
  }
  return a / 2;
}

/** The facade a building gets. */
export function facadeFor(b: Pick<BuildingSource, "id" | "heightMeters" | "kind">, areaM2: number): FacadeKind {
  const h = b.heightMeters;
  const r = seeded(Math.abs(b.id) + 7)();
  const kind = b.kind?.toLowerCase();
  if (kind && PLAIN_KINDS.has(kind)) return "lowrise";
  if (kind && OFFICE_KINDS.has(kind)) return h > 30 && areaM2 > 400 ? "glass" : "office";
  if (kind && HOME_KINDS.has(kind)) return h > 14 ? "apartment" : "lowrise";
  if (h > 60 && areaM2 > 800) return r < 0.7 ? "glass" : "office";
  if (h > 35) return r < 0.3 ? "glass" : r < 0.6 ? "office" : "apartment";
  if (h >= 12) return r < 0.6 ? "apartment" : "office";
  return "lowrise";
}

interface Part {
  positions: number[];
  normals: number[];
  uvs: number[];
  colors: number[];
  indices: number[];
}

const newPart = (): Part => ({ positions: [], normals: [], uvs: [], colors: [], indices: [] });

/** Ground-contact darkening baked into the walls: the bottom of a wall gets less sky. */
export function groundAo(y: number): number {
  const t = Math.max(0, Math.min(1, y / 6));
  return 0.6 + 0.4 * (t * t * (3 - 2 * t));
}

function ringToLocal(anchor: Anchor, ring: ReadonlyArray<[number, number]>): Vector2[] {
  const out: Vector2[] = [];
  for (const [lng, lat] of ring) {
    const p = toLocal(anchor, lng, lat);
    const v = new Vector2(p.x, p.z);
    const last = out[out.length - 1];
    if (!last || last.distanceToSquared(v) > 1e-6) out.push(v);
  }
  if (out.length > 1 && out[0]!.distanceToSquared(out[out.length - 1]!) < 1e-6) out.pop();
  return out;
}

function addWalls(part: Part, ring: Vector2[], base: number, top: number, kind: FacadeKind, floor: number, tint: Color, outwardSign: number) {
  const bay = BAY[kind] * FACADE_REPEAT;
  const storey = floor * FACADE_REPEAT;
  // A row part-way up the wall on the ground, so the baked darkening can fade up it.
  const rows = base <= 0.01 && top - base > 5 ? [base, base + 3.5, top] : [base, top];
  let along = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const dx = b.x - a.x;
    const dz = b.y - a.y;
    const len = Math.hypot(dx, dz);
    if (len < 0.05) continue;
    // Outward: to the right of the edge for a ring that runs counter-clockwise in (x, z).
    const nx = (dz / len) * outwardSign;
    const nz = (-dx / len) * outwardSign;
    const start = part.positions.length / 3;
    for (const y of rows) {
      const ao = base <= 0.01 ? groundAo(y) : 1;
      for (const [p, u] of [
        [a, along],
        [b, along + len],
      ] as const) {
        part.positions.push(p.x, y, p.y);
        part.normals.push(nx, 0, nz);
        part.uvs.push(u / bay, y / storey);
        part.colors.push(tint.r * ao, tint.g * ao, tint.b * ao);
      }
    }
    for (let r = 0; r < rows.length - 1; r++) {
      const a0 = start + r * 2;
      const b0 = a0 + 1;
      const a1 = a0 + 2;
      const b1 = a0 + 3;
      // Wound so the face looks outward. The triangle (a0, b0, b1) faces (-dz, 0, dx)
      // (its edges' cross product); if that is the outward side keep it, else turn it round.
      const keeps = -dz * nx + dx * nz > 0;
      if (keeps) part.indices.push(a0, b0, b1, a0, b1, a1);
      else part.indices.push(a0, b1, b0, a0, a1, b1);
    }
    along += len;
  }
}

function addRoof(part: Part, outer: Vector2[], holes: Vector2[][], top: number, tint: Color) {
  let faces: number[][];
  try {
    faces = ShapeUtils.triangulateShape(outer, holes);
  } catch {
    return;
  }
  const all = [outer, ...holes].flat();
  const start = part.positions.length / 3;
  for (const p of all) {
    part.positions.push(p.x, top, p.y);
    part.normals.push(0, 1, 0);
    part.uvs.push(p.x / ROOF_TILE_METRES, p.y / ROOF_TILE_METRES);
    part.colors.push(tint.r, tint.g, tint.b);
  }
  for (const f of faces) {
    const [i, j, k] = f as [number, number, number];
    const a = all[i]!;
    const b = all[j]!;
    const c = all[k]!;
    // Facing up (+y): in (x, z), (b - a) x (c - a) has a negative y for an upward face.
    const up = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x) < 0;
    if (up) part.indices.push(start + i, start + j, start + k);
    else part.indices.push(start + i, start + k, start + j);
  }
}

export interface BuildingMeshData {
  geometry: BufferGeometry;
  /** How many buildings went in. */
  count: number;
}

/** Groups in the geometry: one per facade kind (FACADE_KINDS order), then the roofs. */
export const ROOF_GROUP = FACADE_KINDS.length;

export function buildBuildingGeometry(buildings: ReadonlyArray<BuildingSource>, anchor: Anchor): BuildingMeshData {
  const walls = FACADE_KINDS.map(newPart);
  const roofs = newPart();
  let count = 0;
  const tint = new Color();
  const roofTint = new Color();
  for (const b of buildings) {
    const top = b.heightMeters;
    const base = Math.max(0, b.baseMeters ?? 0);
    if (!(top > base) || !b.polygon || b.polygon.length < 3) continue;
    const outer = ringToLocal(anchor, b.polygon);
    if (outer.length < 3) continue;
    const area = footprintArea(outer);
    if (Math.abs(area) < 1) continue;
    const holes = (b.holes ?? []).map((h) => ringToLocal(anchor, h)).filter((h) => h.length >= 3);
    const kind = facadeFor(b, Math.abs(area));
    const k = FACADE_KINDS.indexOf(kind);
    const rnd = seeded(Math.abs(b.id) * 31 + 5);
    const palette = TINTS[kind];
    tint.set(palette[Math.floor(rnd() * palette.length)]!).convertSRGBToLinear();
    const floor = b.levels && b.levels > 0 ? Math.max(2.4, Math.min(6, top / b.levels)) : FLOOR[kind];
    const outward = area > 0 ? 1 : -1;
    addWalls(walls[k]!, outer, base, top, kind, floor, tint, outward);
    // A courtyard's walls face into the courtyard, away from the building.
    for (const hole of holes) addWalls(walls[k]!, hole, base, top, kind, floor, tint, footprintArea(hole) > 0 ? -1 : 1);
    roofTint.setScalar(0.85 + rnd() * 0.3);
    addRoof(roofs, outer, holes, top, roofTint);
    count++;
  }

  const parts = [...walls, roofs];
  const geometry = new BufferGeometry();
  const total = parts.reduce((n, p) => n + p.positions.length / 3, 0);
  const positions = new Float32Array(total * 3);
  const normals = new Float32Array(total * 3);
  const uvs = new Float32Array(total * 2);
  const colors = new Float32Array(total * 3);
  const indexCount = parts.reduce((n, p) => n + p.indices.length, 0);
  const index = new Uint32Array(indexCount);
  let v = 0;
  let i = 0;
  parts.forEach((p, group) => {
    positions.set(p.positions, v * 3);
    normals.set(p.normals, v * 3);
    uvs.set(p.uvs, v * 2);
    colors.set(p.colors, v * 3);
    for (let j = 0; j < p.indices.length; j++) index[i + j] = p.indices[j]! + v;
    geometry.addGroup(i, p.indices.length, group);
    v += p.positions.length / 3;
    i += p.indices.length;
  });
  geometry.setAttribute("position", new BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new BufferAttribute(normals, 3));
  geometry.setAttribute("uv", new BufferAttribute(uvs, 2));
  geometry.setAttribute("color", new BufferAttribute(colors, 3));
  geometry.setIndex(new BufferAttribute(index, 1));
  geometry.computeBoundingSphere();
  geometry.computeBoundingBox();
  return { geometry, count };
}

/** The materials, in the geometry's group order: the four facades, then the roofs. */
export function buildingMaterials(): MeshStandardMaterial[] {
  const facades = FACADE_KINDS.map((kind, n) => {
    const set = facadeSet(kind, 3 + n * 17);
    const m = new MeshStandardMaterial({
      name: `facade-${kind}`,
      vertexColors: true,
      map: set.map,
      roughnessMap: set.surface,
      metalnessMap: set.surface,
      roughness: 1,
      metalness: 1,
      emissiveMap: set.emissive,
      emissive: new Color(1, 1, 1),
      emissiveIntensity: 0,
      envMapIntensity: kind === "glass" ? 1.25 : 0.9,
    });
    return m;
  });
  const roof = roofTexture();
  const roofMaterial = new MeshStandardMaterial({
    name: "roof",
    vertexColors: true,
    map: roof.map,
    roughnessMap: roof.surface,
    roughness: 1,
    metalness: 0,
    envMapIntensity: 0.7,
  });
  return [...facades, roofMaterial];
}

/** Lit windows: none by day, the city's lights at night, as bright on screen whatever the exposure. */
export function setNightLights(materials: MeshStandardMaterial[], night: number, exposure = 1): void {
  for (const m of materials) if (m.emissiveMap) m.emissiveIntensity = (night * 1.5) / exposure;
}
