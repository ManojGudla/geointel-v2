import {
  BoxGeometry,
  BufferAttribute,
  Color,
  CylinderGeometry,
  DoubleSide,
  ExtrudeGeometry,
  Group,
  InstancedMesh,
  LatheGeometry,
  Matrix4,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Object3D,
  Shape,
  Vector2,
  Vector3,
  type BufferGeometry,
} from "three";
import type { ShipKind } from "../life/sprites";
import { seeded } from "./textures";

/**
 * Ships and planes as 3D models, built from shapes when they are first
 * needed (no model files to download or license). Each is modelled one
 * unit long, bow or nose towards +x, deck or wings level with y up, then
 * scaled to its length on the map. Proportions follow the real thing: a
 * 190 m container ship is about 32 m wide with its boxes stacked five high,
 * a narrow-body airliner is about as wide across its wings as it is long.
 *
 * Still decoration (see life/engine.ts): no ship or flight here is real,
 * and none carries a real company's name or colours.
 */

export interface ModelLights {
  /** Local positions (model units) and colours of lights that show at night. */
  points: Array<{ at: Vector3; color: Color; strobe?: boolean }>;
  /** Where the engines' exhaust is, for contrails (planes). */
  exhausts: Vector3[];
  /** The bow, for spray (fast boats). */
  bow: Vector3 | null;
}

export interface Model {
  object: Group;
  lights: ModelLights;
  /** Beam (width) as a share of the length, for the wake. */
  beam: number;
}

const paint = (hex: string, rough = 0.5, metal = 0.1) => new MeshStandardMaterial({ color: new Color(hex), roughness: rough, metalness: metal });
const glassMat = () =>
  new MeshPhysicalMaterial({ color: new Color("#1d2a33"), roughness: 0.05, metalness: 0.2, transmission: 0, envMapIntensity: 1.4, clearcoat: 1, clearcoatRoughness: 0.05 });

/** A hull, seen from above: square stern, straight sides, a bow that narrows to a point. */
function hullShape(beam: number, bowStart: number, sternRound = 0.03): Shape {
  const s = new Shape();
  const h = beam / 2;
  s.moveTo(-0.5 + sternRound, -h);
  s.lineTo(bowStart, -h);
  s.bezierCurveTo(0.42, -h, 0.5, -h * 0.35, 0.5, 0);
  s.bezierCurveTo(0.5, h * 0.35, 0.42, h, bowStart, h);
  s.lineTo(-0.5 + sternRound, h);
  s.quadraticCurveTo(-0.5, h, -0.5, h - sternRound);
  s.lineTo(-0.5, -h + sternRound);
  s.quadraticCurveTo(-0.5, -h, -0.5 + sternRound, -h);
  return s;
}

/** The hull as a solid: the shape raised to its freeboard, hull colour on the sides and the waterline colour below. */
function hull(beam: number, height: number, draught: number, bowStart: number, top: string, bottom: string, deck: string): Mesh {
  const geometry = new ExtrudeGeometry(hullShape(beam, bowStart), { depth: height + draught, bevelEnabled: false, curveSegments: 10 });
  geometry.rotateX(-Math.PI / 2);
  geometry.translate(0, -draught, 0);
  const pos = geometry.getAttribute("position") as BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  const a = new Color(top).convertSRGBToLinear();
  const b = new Color(bottom).convertSRGBToLinear();
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const c = y < height * 0.12 ? b : a;
    colors.set([c.r, c.g, c.b], i * 3);
  }
  geometry.setAttribute("color", new BufferAttribute(colors, 3));
  const side = new MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.15 });
  const deckMat = paint(deck, 0.8, 0);
  // ExtrudeGeometry's groups: 0 the two caps (deck and keel), 1 the sides.
  return new Mesh(geometry, [deckMat, side]);
}

function box(w: number, h: number, d: number, material: MeshStandardMaterial | MeshPhysicalMaterial, x: number, y: number, z = 0): Mesh {
  const m = new Mesh(new BoxGeometry(w, h, d), material);
  m.position.set(x, y + h / 2, z);
  return m;
}

function shadowAll(object: Object3D): void {
  object.traverse((o) => {
    if ((o as Mesh).isMesh) {
      o.castShadow = true;
      o.receiveShadow = true;
    }
  });
}

const RED = new Color(4, 0.15, 0.1);
const GREEN = new Color(0.1, 3.5, 0.6);
const WHITE = new Color(3.5, 3.4, 3.1);
const AMBER = new Color(3.8, 2.4, 0.8);

const BOXES = ["#2f6fa8", "#a8442c", "#3a8454", "#7d858e", "#e2e6ea", "#c99417", "#2a5478", "#b3362a", "#4b6a7a", "#6a4a8a"];

function cargo(seed: number): Model {
  const rnd = seeded(seed);
  const beam = 0.17;
  const g = new Group();
  const hullColour = ["#1c2636", "#20262b", "#5a1f1f", "#1f3a2f"][Math.floor(rnd() * 4)]!;
  g.add(hull(beam, 0.052, 0.03, 0.3, hullColour, "#8a2a22", "#6d6a66"));
  // Containers, a stack per row and bay, some stacks taller than others.
  const boxL = 0.064;
  const boxW = 0.0128;
  const boxH = 0.0136;
  const bays = 8;
  const rows = 11;
  const count = bays * rows * 5;
  const boxes = new InstancedMesh(new BoxGeometry(boxL * 0.97, boxH * 0.96, boxW * 0.95), new MeshStandardMaterial({ roughness: 0.7, metalness: 0.2 }), count);
  const m = new Matrix4();
  const c = new Color();
  let n = 0;
  for (let bay = 0; bay < bays; bay++) {
    for (let row = 0; row < rows; row++) {
      const tiers = 2 + Math.floor(rnd() * 4);
      for (let tier = 0; tier < tiers; tier++) {
        const x = -0.28 + bay * (boxL + 0.004) + boxL / 2;
        const z = (row - (rows - 1) / 2) * boxW;
        m.makeTranslation(x, 0.052 + boxH * (tier + 0.5), z);
        boxes.setMatrixAt(n, m);
        boxes.setColorAt(n, c.set(BOXES[Math.floor(rnd() * BOXES.length)]!).convertSRGBToLinear());
        n++;
      }
    }
  }
  boxes.count = n;
  boxes.instanceMatrix.needsUpdate = true;
  if (boxes.instanceColor) boxes.instanceColor.needsUpdate = true;
  g.add(boxes);
  // The accommodation block and bridge at the stern, the funnel behind it.
  const white = paint("#eef0f1", 0.5, 0.05);
  g.add(box(0.085, 0.1, 0.13, white, -0.4, 0.052));
  g.add(box(0.03, 0.012, beam * 1.02, white, -0.37, 0.14));
  const windows = paint("#1c2a35", 0.1, 0.5);
  g.add(box(0.002, 0.012, 0.12, windows, -0.357, 0.13));
  const funnel = paint("#c9362b", 0.55, 0.1);
  g.add(box(0.03, 0.07, 0.03, funnel, -0.46, 0.13));
  g.add(box(0.031, 0.012, 0.031, paint("#1b1b1b", 0.6, 0.1), -0.46, 0.2));
  shadowAll(g);
  return {
    object: g,
    beam,
    lights: {
      points: [
        { at: new Vector3(-0.36, 0.2, 0), color: WHITE },
        { at: new Vector3(0.45, 0.09, 0), color: WHITE },
        { at: new Vector3(-0.37, 0.15, beam * 0.5), color: GREEN },
        { at: new Vector3(-0.37, 0.15, -beam * 0.5), color: RED },
      ],
      exhausts: [],
      bow: null,
    },
  };
}

function ferry(seed: number): Model {
  const rnd = seeded(seed);
  const beam = 0.24;
  const g = new Group();
  g.add(hull(beam, 0.05, 0.025, 0.28, rnd() < 0.5 ? "#f3f4f6" : "#e9eef2", "#1f4d8a", "#c9c2b5"));
  const white = paint("#f7f7f5", 0.45, 0.05);
  const windows = paint("#203241", 0.08, 0.6);
  const stripe = paint(rnd() < 0.5 ? "#1f6fb2" : "#0e8a7a", 0.5, 0.05);
  // Two decks of windows, the bridge on top.
  g.add(box(0.7, 0.07, beam * 0.86, white, -0.08, 0.05));
  g.add(box(0.701, 0.028, beam * 0.861, windows, -0.08, 0.072));
  g.add(box(0.5, 0.06, beam * 0.72, white, -0.12, 0.12));
  g.add(box(0.501, 0.024, beam * 0.721, windows, -0.12, 0.138));
  g.add(box(0.702, 0.01, beam * 0.862, stripe, -0.08, 0.05));
  g.add(box(0.14, 0.05, beam * 0.5, white, 0.08, 0.18));
  g.add(box(0.141, 0.02, beam * 0.5, windows, 0.08, 0.2));
  g.add(box(0.05, 0.08, 0.05, paint("#d8d8d6", 0.5, 0.1), -0.3, 0.18));
  shadowAll(g);
  return {
    object: g,
    beam,
    lights: {
      points: [
        { at: new Vector3(0.1, 0.28, 0), color: WHITE },
        { at: new Vector3(0.12, 0.22, beam * 0.45), color: GREEN },
        { at: new Vector3(0.12, 0.22, -beam * 0.45), color: RED },
        { at: new Vector3(-0.2, 0.16, 0), color: AMBER },
      ],
      exhausts: [],
      bow: null,
    },
  };
}

function sailboat(seed: number): Model {
  const rnd = seeded(seed);
  const beam = 0.32;
  const g = new Group();
  g.add(hull(beam, 0.08, 0.06, 0.1, "#f4f5f4", "#1d3557", "#a87a4f"));
  const white = paint("#f2f2f0", 0.5, 0.05);
  g.add(box(0.28, 0.06, beam * 0.5, white, -0.05, 0.08));
  g.add(box(0.281, 0.02, beam * 0.501, paint("#1c2a35", 0.1, 0.5), -0.05, 0.1));
  // The mast, the boom and two sails.
  const spar = paint("#c9ccd0", 0.35, 0.8);
  const mast = new Mesh(new CylinderGeometry(0.006, 0.008, 1.25, 8), spar);
  mast.position.set(0.08, 0.08 + 0.625, 0);
  g.add(mast);
  const boom = new Mesh(new CylinderGeometry(0.005, 0.005, 0.42, 6), spar);
  boom.rotation.z = Math.PI / 2;
  boom.position.set(-0.13, 0.2, 0);
  g.add(boom);
  const cloth = new MeshStandardMaterial({ color: new Color(rnd() < 0.8 ? "#f8f7f2" : "#f0e6d0"), roughness: 0.85, metalness: 0, side: DoubleSide });
  const main = new Shape();
  main.moveTo(0.075, 0.2);
  main.lineTo(-0.33, 0.2);
  main.quadraticCurveTo(-0.08, 0.7, 0.075, 1.3);
  main.lineTo(0.075, 0.2);
  const mainGeo = new ExtrudeGeometry(main, { depth: 0.002, bevelEnabled: false, curveSegments: 12 });
  const mainSail = new Mesh(mainGeo, cloth);
  mainSail.rotation.x = 0.0;
  mainSail.position.z = 0.02;
  g.add(mainSail);
  const jib = new Shape();
  jib.moveTo(0.09, 1.05);
  jib.lineTo(0.47, 0.12);
  jib.lineTo(0.1, 0.16);
  jib.lineTo(0.09, 1.05);
  const jibSail = new Mesh(new ExtrudeGeometry(jib, { depth: 0.002, bevelEnabled: false }), cloth);
  jibSail.position.z = -0.025;
  g.add(jibSail);
  shadowAll(g);
  return {
    object: g,
    beam,
    lights: {
      points: [
        { at: new Vector3(0.08, 1.33, 0), color: WHITE },
        { at: new Vector3(0.44, 0.12, beam * 0.3), color: GREEN },
        { at: new Vector3(0.44, 0.12, -beam * 0.3), color: RED },
      ],
      exhausts: [],
      bow: null,
    },
  };
}

function speedboat(seed: number): Model {
  const rnd = seeded(seed);
  const beam = 0.34;
  const g = new Group();
  const stripe = ["#c8102e", "#1f4e9a", "#111111", "#0b7a75"][Math.floor(rnd() * 4)]!;
  g.add(hull(beam, 0.09, 0.05, 0.05, "#f5f5f4", stripe, "#dcd6cc"));
  const glass = glassMat();
  const shield = new Mesh(new BoxGeometry(0.02, 0.07, beam * 0.75), glass);
  shield.position.set(0.12, 0.13, 0);
  shield.rotation.z = -0.6;
  g.add(shield);
  g.add(box(0.12, 0.05, beam * 0.5, paint("#e9e9e7", 0.5, 0.05), 0.0, 0.09));
  g.add(box(0.07, 0.11, 0.09, paint("#1a1a1a", 0.35, 0.6), -0.5, 0.02));
  shadowAll(g);
  return {
    object: g,
    beam,
    lights: {
      points: [
        { at: new Vector3(-0.1, 0.24, 0), color: WHITE },
        { at: new Vector3(0.35, 0.1, beam * 0.3), color: GREEN },
        { at: new Vector3(0.35, 0.1, -beam * 0.3), color: RED },
      ],
      exhausts: [],
      bow: new Vector3(0.5, 0.02, 0),
    },
  };
}

export function shipModel(kind: ShipKind, seed: number): Model {
  switch (kind) {
    case "cargo":
      return cargo(seed);
    case "ferry":
      return ferry(seed);
    case "sail":
      return sailboat(seed);
    default:
      return speedboat(seed);
  }
}

/** The app's own colours for the fictional "maNOWj Air", never a real airline's. */
const LIVERIES = [
  { tail: "#4338ca", stripe: "#22d3ee" },
  { tail: "#0f766e", stripe: "#f59e0b" },
  { tail: "#b91c1c", stripe: "#1e3a8a" },
];

/** A fuselage: a tube with a rounded nose and a tail that tapers up. */
function fuselage(radius: number): BufferGeometry {
  const pts: Vector2[] = [];
  const add = (x: number, r: number) => pts.push(new Vector2(Math.max(0.0005, r), x));
  // Nose (x = 0.5) to tail (x = -0.5), radius along it.
  for (let i = 0; i <= 8; i++) {
    const t = i / 8;
    add(0.5 - t * 0.09, radius * Math.sqrt(Math.sin((t * Math.PI) / 2)));
  }
  add(0.0, radius);
  add(-0.28, radius);
  for (let i = 1; i <= 8; i++) {
    const t = i / 8;
    add(-0.28 - t * 0.22, radius * (1 - t * 0.78));
  }
  pts.reverse();
  const geo = new LatheGeometry(pts, 20);
  // The lathe turns round y: lay it along x, nose forward.
  geo.rotateZ(-Math.PI / 2);
  return geo;
}

function planform(root: number, tip: number, span: number, sweep: number, thickness: number): BufferGeometry {
  const s = new Shape();
  s.moveTo(root / 2, 0);
  s.lineTo(root / 2 - sweep, span);
  s.lineTo(root / 2 - sweep - tip, span);
  s.lineTo(-root / 2, 0);
  s.lineTo(root / 2, 0);
  const geo = new ExtrudeGeometry(s, { depth: thickness, bevelEnabled: false });
  geo.translate(0, 0, -thickness / 2);
  return geo;
}

export function planeModel(seed: number): Model {
  const rnd = seeded(seed);
  const livery = LIVERIES[Math.floor(rnd() * LIVERIES.length)]!;
  const g = new Group();
  const radius = 0.053;
  // Both sides drawn: the lathe's faces are wound for a profile read the other way round.
  const body = new MeshStandardMaterial({ color: new Color("#f6f7f8"), roughness: 0.35, metalness: 0.15, side: DoubleSide });
  const fus = new Mesh(fuselage(radius), body);
  g.add(fus);
  // Windows: a dark line along each side; the cheat line below it.
  const dark = new MeshStandardMaterial({ color: new Color("#1c2530"), roughness: 0.15, metalness: 0.4 });
  const stripe = new MeshStandardMaterial({ color: new Color(livery.stripe), roughness: 0.4, metalness: 0.1 });
  for (const side of [-1, 1]) {
    const w = new Mesh(new BoxGeometry(0.6, 0.008, 0.002), dark);
    w.position.set(0.02, 0.012, side * radius * 0.99);
    g.add(w);
    const st = new Mesh(new BoxGeometry(0.66, 0.006, 0.002), stripe);
    st.position.set(0.0, -0.008, side * radius * 0.985);
    g.add(st);
  }
  const wingMat = new MeshStandardMaterial({ color: new Color("#d9dde2"), roughness: 0.4, metalness: 0.35 });
  // Wings: swept, thin, a little dihedral; ExtrudeGeometry's shape is in x/y, so turn it flat.
  for (const side of [-1, 1]) {
    const wing = new Mesh(planform(0.2, 0.05, 0.47, 0.2, 0.012), wingMat);
    wing.rotation.x = side * (Math.PI / 2 - 0.08);
    wing.position.set(0.02, -0.02, 0);
    g.add(wing);
    const stab = new Mesh(planform(0.09, 0.03, 0.17, 0.08, 0.006), wingMat);
    stab.rotation.x = side * (Math.PI / 2 - 0.1);
    stab.position.set(-0.42, 0.01, 0);
    g.add(stab);
    // An engine under each wing.
    const nacelle = new Mesh(new CylinderGeometry(0.022, 0.019, 0.1, 14), new MeshStandardMaterial({ color: new Color("#c8ccd2"), roughness: 0.3, metalness: 0.6 }));
    nacelle.rotation.z = Math.PI / 2;
    nacelle.position.set(0.1, -0.05, side * 0.165);
    g.add(nacelle);
  }
  const tailMat = new MeshStandardMaterial({ color: new Color(livery.tail), roughness: 0.35, metalness: 0.1 });
  const fin = new Mesh(planform(0.13, 0.05, 0.16, 0.1, 0.008), tailMat);
  fin.position.set(-0.4, 0.04, 0);
  g.add(fin);
  shadowAll(g);
  return {
    object: g,
    beam: 0.95,
    lights: {
      points: [
        { at: new Vector3(-0.2, 0.0, -0.48), color: RED },
        { at: new Vector3(-0.2, 0.0, 0.48), color: GREEN },
        { at: new Vector3(-0.2, 0.0, -0.485), color: WHITE, strobe: true },
        { at: new Vector3(-0.2, 0.0, 0.485), color: WHITE, strobe: true },
        { at: new Vector3(-0.05, radius + 0.004, 0), color: RED, strobe: true },
        { at: new Vector3(-0.5, 0.03, 0), color: WHITE },
      ],
      exhausts: [new Vector3(0.03, -0.05, -0.165), new Vector3(0.03, -0.05, 0.165)],
      bow: null,
    },
  };
}

/** Frees the geometries and materials a model made (clones share them, so only when all its copies are gone). */
export function disposeModel(object: Object3D): void {
  object.traverse((o) => {
    const mesh = o as Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry.dispose();
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) m.dispose();
  });
}
