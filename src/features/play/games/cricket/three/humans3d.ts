import {
  BufferAttribute,
  BufferGeometry,
  Bone,
  Color,
  DataTexture,
  Group,
  Matrix4,
  MeshStandardMaterial,
  Quaternion,
  RGBAFormat,
  SRGBColorSpace,
  Skeleton as BoneSkeleton,
  SkinnedMesh,
  Vector3,
  type PerspectiveCamera,
  type Texture,
} from "three";
import { readWithProgress, setLoadProgress } from "../loadProgress";
import type { Skeleton } from "./body3d";
import { UP, basisQuat } from "./math3d";
import { People, type Look } from "./people3d";

/**
 * Cricket Arena's players: real human bodies (19 December 2026: "actual
 * human-like 3D cricket characters, not cubes, capsules, basic shapes").
 *
 * Each player is MakeHuman's CC0 human (scripts/cricket-humans/build_humans.py
 * makes public/play/cricket/humans-v1.bin from it): a sculpted body and face
 * with a real skeleton and its own skin weights, so a knee bends as a knee
 * and a shoulder rolls as a shoulder. The game's poses (poses3d.ts) already
 * say where every joint is for a drive, a bowling action or a dive; this puts
 * the body's 19 bones on those joints every frame. Every player is a
 * different person (build, height, face shape, skin, hair, facial hair) and
 * wears his team's kit, painted on the body by region, with his name and
 * number on his back. Pads, gloves, caps, helmets and hats are still the
 * People pieces (people3d.ts), put on over the body.
 *
 * Players far from the camera, in screen size, get a lighter body (about
 * 6,000 triangles against 27,000), and so do all of them on low graphics.
 */

export const HUMANS_URL = "/play/cricket/humans-v1.bin";

export const BONES = [
  "hips",
  "spine",
  "chest",
  "neck",
  "head",
  "lClavicle",
  "lUpperArm",
  "lForearm",
  "lHand",
  "rClavicle",
  "rUpperArm",
  "rForearm",
  "rHand",
  "lThigh",
  "lShin",
  "lFoot",
  "rThigh",
  "rShin",
  "rFoot",
] as const;
export type BoneName = (typeof BONES)[number];

export const REGIONS = ["skin", "hair", "shirt", "sleeve", "forearm", "hand", "trousers", "shoe", "eye", "iris", "lips", "brow"] as const;
export type Region = (typeof REGIONS)[number];

export const MORPHS = ["african", "asian", "caucasian", "muscular", "heavy", "slim", "tall", "short"] as const;
export type MorphName = (typeof MORPHS)[number];
export type BodyShape = Record<MorphName, number>;

interface ArrayRef {
  offset: number;
  length: number;
  type: string;
}

interface Header {
  format: string;
  license: string;
  positionStep: number;
  bones: string[];
  regions: string[];
  morphs: string[];
  grips: string[];
  relaxedGrip: number;
  baseRace: Record<string, number>;
  joints: Record<string, [number, number, number]>;
  morphJoints: Record<string, Record<string, [number, number, number]>>;
  lods: Array<{ vertexCount: number; triangleCount: number; prefix: string }>;
  arrays: Record<string, ArrayRef>;
}

export interface HumanLod {
  vertexCount: number;
  position: Int16Array;
  skinIndex: Uint8Array;
  skinWeight: Uint8Array;
  region: Uint8Array;
  limbT: Uint8Array;
  jerseyUv: Uint16Array;
  faceZone: Uint8Array;
  index: Uint16Array | Uint32Array;
  morphs: Record<MorphName, Int16Array>;
  /** Each hand from loosely curled (as stored) to a full grip. */
  grips: [Int16Array, Int16Array];
}

export interface HumanModel {
  step: number;
  baseRace: Record<string, number>;
  joints: Record<string, Vector3>;
  morphJoints: Record<MorphName, Record<string, Vector3>>;
  lods: [HumanLod, HumanLod];
}

const TYPED: Record<string, { new (buffer: ArrayBuffer, offset: number, length: number): ArrayLike<number> }> = {
  int16: Int16Array,
  uint8: Uint8Array,
  uint16: Uint16Array,
  uint32: Uint32Array,
};

/** Reads humans-v1.bin. Throws on anything that isn't one. */
export function parseHumanModel(buffer: ArrayBuffer): HumanModel {
  const bytes = new Uint8Array(buffer);
  if (bytes.length < 8 || String.fromCharCode(bytes[0]!, bytes[1]!, bytes[2]!, bytes[3]!) !== "MNH1") throw new Error("Not a Cricket Arena humans file.");
  const headerLength = new DataView(buffer).getUint32(4, true);
  const header = JSON.parse(new TextDecoder().decode(bytes.subarray(8, 8 + headerLength))) as Header;
  if (header.bones.join() !== BONES.join() || header.regions.join() !== REGIONS.join() || header.morphs.join() !== MORPHS.join()) {
    throw new Error("The humans file doesn't match this version of the game.");
  }
  const dataStart = 8 + headerLength;
  const array = <T>(name: string): T => {
    const ref = header.arrays[name];
    const Type = ref && TYPED[ref.type];
    if (!ref || !Type) throw new Error(`The humans file has no ${name}.`);
    const bytesPer = ref.type === "uint8" ? 1 : ref.type === "uint32" ? 4 : 2;
    // A copy at an aligned offset of its own, whatever the file's alignment.
    const start = dataStart + ref.offset;
    const copy = buffer.slice(start, start + ref.length * bytesPer);
    return new Type(copy, 0, ref.length) as T;
  };
  const lod = (i: number): HumanLod => {
    const { vertexCount, prefix } = header.lods[i]!;
    const morphs = {} as Record<MorphName, Int16Array>;
    for (const m of MORPHS) morphs[m] = array<Int16Array>(`${prefix}morph.${m}`);
    const grips: [Int16Array, Int16Array] = [array<Int16Array>(`${prefix}grip.lGrip`), array<Int16Array>(`${prefix}grip.rGrip`)];
    return {
      vertexCount,
      position: array<Int16Array>(`${prefix}position`),
      skinIndex: array<Uint8Array>(`${prefix}skinIndex`),
      skinWeight: array<Uint8Array>(`${prefix}skinWeight`),
      region: array<Uint8Array>(`${prefix}region`),
      limbT: array<Uint8Array>(`${prefix}limbT`),
      jerseyUv: array<Uint16Array>(`${prefix}jerseyUv`),
      faceZone: array<Uint8Array>(`${prefix}faceZone`),
      index: array<Uint16Array>(`${prefix}index`),
      morphs,
      grips,
    };
  };
  const v3 = (p: [number, number, number]) => new Vector3(p[0], p[1], p[2]);
  const joints: Record<string, Vector3> = {};
  for (const [k, p] of Object.entries(header.joints)) joints[k] = v3(p);
  const morphJoints = {} as Record<MorphName, Record<string, Vector3>>;
  for (const m of MORPHS) {
    morphJoints[m] = {};
    for (const [k, p] of Object.entries(header.morphJoints[m] ?? {})) morphJoints[m][k] = v3(p);
  }
  return { step: header.positionStep, baseRace: header.baseRace, joints, morphJoints, lods: [lod(0), lod(1)] };
}

let loading: Promise<HumanModel | null> | null = null;

/** Fetches and reads the players' bodies once; null when they can't be had (the game then keeps its simpler figures). */
export function loadHumanModel(url = HUMANS_URL): Promise<HumanModel | null> {
  if (!loading) {
    setLoadProgress(0);
    loading = fetch(url)
      .then((r) => (r.ok ? readWithProgress(r, (share) => setLoadProgress(share * 0.95)) : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((buf) => {
        const model = parseHumanModel(buf);
        setLoadProgress(1);
        return model;
      })
      .catch(() => {
        loading = null; // a later match can try again
        setLoadProgress(null);
        return null;
      });
  }
  return loading;
}

/** A small, steady random number from a seed (0..1): the same player is the same person every match. */
function hash01(seed: number, salt: number): number {
  let h = Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(salt + 0x632be5ab, 0xc2b2ae35);
  h ^= h >>> 13;
  h = Math.imul(h, 0x27d4eb2f);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

/**
 * A player's build and face shape from his seed: an even mix of ancestry
 * shapes, nudged a little either way (never decided by skin colour), and an
 * athlete's build (fit, some broad, a few heavier or slighter) and height.
 */
export function bodyShapeFor(seed: number): BodyShape {
  const r = (salt: number) => hash01(seed, salt);
  const race = [1 + (r(1) - 0.5) * 0.9, 1 + (r(2) - 0.5) * 0.9, 1 + (r(3) - 0.5) * 0.9];
  const sum = race[0]! + race[1]! + race[2]!;
  const build = r(4);
  const height = r(5);
  return {
    african: race[0]! / sum,
    asian: race[1]! / sum,
    caucasian: race[2]! / sum,
    // Cricketers: fit and athletic. A heavier build is rare and slight; some are lean.
    muscular: 0.35 + 0.4 * r(6),
    heavy: build > 0.9 ? (build - 0.9) * 1.2 : 0,
    slim: build < 0.4 ? 0.08 + (0.4 - build) * 0.9 : 0.05,
    tall: height > 0.5 ? (height - 0.5) * 1.2 : 0,
    short: height < 0.5 ? (0.5 - height) * 0.8 : 0,
  };
}

/** How much of each morph is added to the stored body, which already has an even ancestry mix. */
function morphAmounts(model: HumanModel, shape: BodyShape): Record<MorphName, number> {
  const out = {} as Record<MorphName, number>;
  for (const m of MORPHS) out[m] = shape[m] - (model.baseRace[m] ?? 0);
  return out;
}

/** The body's joints at rest for a shape, as the game's Skeleton names them, with its directions. */
export function restSkeleton(model: HumanModel, shape: BodyShape): Skeleton & Record<string, unknown> {
  const amounts = morphAmounts(model, shape);
  const j = (name: string) => {
    const p = model.joints[name]?.clone() ?? new Vector3();
    for (const m of MORPHS) {
      const d = model.morphJoints[m][name];
      if (d && amounts[m]) p.addScaledVector(d, amounts[m]);
    }
    return p;
  };
  const pelvis = j("pelvis");
  const chest = j("chest");
  const lHip = j("lHip");
  const rHip = j("rHip");
  const right = rHip.clone().sub(lHip).setY(0).normalize();
  const fwd = new Vector3().crossVectors(UP, right).normalize();
  const lShoulder = j("lShoulder");
  const rShoulder = j("rShoulder");
  const sk = {
    pelvis,
    chest,
    neckTop: j("neckTop"),
    head: j("head"),
    lHip,
    rHip,
    lKnee: j("lKnee"),
    rKnee: j("rKnee"),
    lAnkle: j("lAnkle"),
    rAnkle: j("rAnkle"),
    lToe: j("lToe"),
    rToe: j("rToe"),
    lShoulder,
    rShoulder,
    lElbow: j("lElbow"),
    rElbow: j("rElbow"),
    lHand: j("lHand"),
    rHand: j("rHand"),
    fwd,
    right,
    spineUp: chest.clone().sub(pelvis).normalize(),
    shoulderRight: rShoulder.clone().sub(lShoulder).normalize(),
    chestFwd: fwd.clone(),
    headFwd: fwd.clone(),
    scale: 1,
    // The extra points the bones hang from, which the game's skeleton doesn't name.
    lWrist: j("lWrist"),
    rWrist: j("rWrist"),
    lClavicleHead: j("lClavicleHead"),
    rClavicleHead: j("rClavicleHead"),
    spineHead: j("spineHead"),
    chestHead: j("chestHead"),
    neckHead: j("neckHead"),
  };
  return sk;
}

/** Where, between the game's joints, the bones without a joint of their own hang, for one body. */
export interface BoneFit {
  spineT: number;
  chestT: number;
  neckT: number;
  wristT: [number, number];
  /** Each clavicle's start, in the chest bone's own frame. */
  clavicle: [Vector3, Vector3];
}

const _a = new Vector3();
const _b = new Vector3();
const _c = new Vector3();
const _n = new Vector3();
const _f = new Vector3();
const _x = new Vector3();
const _q = new Quaternion();

/** How far along a→b the point p projects, as a fraction. */
function along(a: Vector3, b: Vector3, p: Vector3): number {
  _a.subVectors(b, a);
  const l2 = _a.lengthSq();
  return l2 > 1e-12 ? _b.subVectors(p, a).dot(_a) / l2 : 0;
}

const smoothstep = (a: number, b: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * The axis a two-bone limb bends about, which every bone of it rolls with.
 * Bent, it is square to both bones (for an elbow or a knee bending the
 * natural way, it points to the body's right); nearly straight, it is the
 * body's right, so a straight limb never spins.
 */
function hinge(upper: Vector3, lower: Vector3, flip: boolean, right: Vector3, out: Vector3): Vector3 {
  _b.copy(upper).normalize();
  _c.copy(lower).normalize();
  if (flip) out.crossVectors(_c, _b);
  else out.crossVectors(_b, _c);
  const bend = out.length();
  _x.copy(right).addScaledVector(_b, -right.dot(_b));
  if (_x.lengthSq() < 1e-8) _x.set(0, 1, 0).addScaledVector(_b, -_b.y);
  _x.normalize();
  if (bend < 1e-6) return out.copy(_x);
  out.divideScalar(bend);
  const w = smoothstep(0.12, 0.35, bend);
  return out.multiplyScalar(w).addScaledVector(_x, 1 - w).normalize();
}

/**
 * Every bone's place and turn for a pose: the same rules for the body at rest
 * and for the game's skeleton in any pose, so the difference between the two
 * is exactly how the pose has moved each bone.
 */
export function boneFrames(sk: Skeleton, fit: BoneFit, outP: Vector3[], outQ: Quaternion[]): void {
  const s = sk.scale;
  // hips
  outP[0]!.copy(sk.pelvis);
  basisQuat(UP, sk.right, outQ[0]!);
  // spine and chest: up the line from the pelvis to the chest, turning from the hips' way to the shoulders'.
  _a.subVectors(sk.chest, sk.pelvis);
  outP[1]!.copy(sk.pelvis).addScaledVector(_a, fit.spineT);
  _x.copy(sk.right).add(sk.shoulderRight);
  basisQuat(sk.spineUp, _x, outQ[1]!);
  outP[2]!.copy(sk.pelvis).addScaledVector(_a, fit.chestT);
  basisQuat(sk.spineUp, sk.shoulderRight, outQ[2]!);
  // neck and head
  _a.subVectors(sk.neckTop, sk.chest);
  outP[3]!.copy(sk.chest).addScaledVector(_a, fit.neckT);
  basisQuat(_a, sk.shoulderRight, outQ[3]!);
  _n.copy(sk.spineUp).addScaledVector(sk.headFwd, -sk.spineUp.dot(sk.headFwd));
  if (_n.lengthSq() < 1e-8) _n.copy(UP);
  _n.normalize();
  _x.crossVectors(sk.headFwd, _n);
  outP[4]!.copy(sk.neckTop);
  basisQuat(_n, _x, outQ[4]!);
  // each side's arm and leg
  for (let side = 0; side < 2; side++) {
    const l = side === 0;
    const o = l ? 0 : 4;
    const shoulder = l ? sk.lShoulder : sk.rShoulder;
    const elbow = l ? sk.lElbow : sk.rElbow;
    const hand = l ? sk.lHand : sk.rHand;
    // clavicle: from its start on the chest to the shoulder
    outP[5 + o]!.copy(fit.clavicle[side]!).multiplyScalar(s).applyQuaternion(outQ[2]!).add(outP[2]!);
    _a.subVectors(shoulder, outP[5 + o]!);
    basisQuat(_a, sk.spineUp, outQ[5 + o]!);
    // upper arm, forearm, hand
    _a.subVectors(elbow, shoulder);
    _f.subVectors(hand, elbow);
    hinge(_a, _f, false, sk.shoulderRight, _n);
    outP[6 + o]!.copy(shoulder);
    basisQuat(_a, _n, outQ[6 + o]!);
    outP[7 + o]!.copy(elbow);
    basisQuat(_f, _n, outQ[7 + o]!);
    outP[8 + o]!.copy(elbow).addScaledVector(_f, fit.wristT[side]!);
    outQ[8 + o]!.copy(outQ[7 + o]!);
    // thigh, shin, foot
    const hip = l ? sk.lHip : sk.rHip;
    const knee = l ? sk.lKnee : sk.rKnee;
    const ankle = l ? sk.lAnkle : sk.rAnkle;
    const toe = l ? sk.lToe : sk.rToe;
    const g = l ? 13 : 16;
    _a.subVectors(knee, hip);
    _f.subVectors(ankle, knee);
    hinge(_a, _f, true, sk.right, _n);
    outP[g]!.copy(hip);
    basisQuat(_a, _n, outQ[g]!);
    outP[g + 1]!.copy(knee);
    basisQuat(_f, _n, outQ[g + 1]!);
    _a.subVectors(toe, ankle);
    _x.crossVectors(_a, UP);
    if (_x.lengthSq() < 1e-8) _x.copy(sk.right);
    outP[g + 2]!.copy(ankle);
    basisQuat(_a, _x, outQ[g + 2]!);
  }
}

/** The bones' in-between points for a body at rest. */
export function fitBones(rest: ReturnType<typeof restSkeleton>): BoneFit {
  const P = BONES.map(() => new Vector3());
  const Q = BONES.map(() => new Quaternion());
  const fit: BoneFit = {
    spineT: along(rest.pelvis, rest.chest, rest.spineHead as Vector3),
    chestT: along(rest.pelvis, rest.chest, rest.chestHead as Vector3),
    neckT: along(rest.chest, rest.neckTop, rest.neckHead as Vector3),
    wristT: [
      (rest.lWrist as Vector3).distanceTo(rest.lElbow) / Math.max(1e-6, rest.lHand.distanceTo(rest.lElbow)),
      (rest.rWrist as Vector3).distanceTo(rest.rElbow) / Math.max(1e-6, rest.rHand.distanceTo(rest.rElbow)),
    ],
    clavicle: [new Vector3(), new Vector3()],
  };
  // The chest's frame at rest, to put each clavicle's start in it.
  boneFrames(rest, fit, P, Q);
  _q.copy(Q[2]!).invert();
  fit.clavicle[0].copy(rest.lClavicleHead as Vector3).sub(P[2]!).applyQuaternion(_q);
  fit.clavicle[1].copy(rest.rClavicleHead as Vector3).sub(P[2]!).applyQuaternion(_q);
  return fit;
}

const REGION = Object.fromEntries(REGIONS.map((r, i) => [r, i])) as Record<Region, number>;
/** Short sleeves end this far down the upper arm (0 the shoulder, 1 the elbow), as the old figures' did. */
const SHORT_SLEEVE = 0.62;
const EYE_WHITE = new Color("#ece8df");
const IRISES = ["#3b2416", "#2a1b10", "#4a3220", "#3d3a2e", "#2f2a22"].map((c) => new Color(c));
const LIP = new Color("#b0605a");
const GLOVE = new Color("#f3f4f7");

/** A body's geometry for a shape: the morphs added, normals worked out, and its kit's regions kept for colouring. */
export function bodyGeometry(model: HumanModel, lodIndex: 0 | 1, shape: BodyShape): BufferGeometry {
  const lod = model.lods[lodIndex];
  const n = lod.vertexCount;
  const amounts = morphAmounts(model, shape);
  const pos = new Float32Array(n * 3);
  const step = model.step;
  for (let i = 0; i < n * 3; i++) pos[i] = lod.position[i]! * step;
  for (const m of MORPHS) {
    const a = amounts[m] * step;
    if (!a) continue;
    const d = lod.morphs[m];
    for (let i = 0; i < n * 3; i++) pos[i]! += d[i]! * a;
  }
  const geo = new BufferGeometry();
  geo.setAttribute("position", new BufferAttribute(pos, 3));
  geo.setIndex(new BufferAttribute(lod.index, 1));
  dressBody(geo, lod);
  geo.computeVertexNormals();
  geo.setAttribute("skinIndex", new BufferAttribute(lod.skinIndex, 4));
  geo.setAttribute("skinWeight", new BufferAttribute(lod.skinWeight, 4, true));
  // Where on the shirt's print: the way round the body as a direction (cos, sin), so no seam runs down
  // the back where the name and number are (a wrapped u would squash the whole print into the triangles
  // across it), and the height up the shirt.
  const jersey = new Float32Array(n * 3);
  const mask = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const turn = (lod.jerseyUv[i * 2]! / 65535) * Math.PI * 2;
    jersey[i * 3] = Math.cos(turn);
    jersey[i * 3 + 1] = Math.sin(turn);
    jersey[i * 3 + 2] = lod.jerseyUv[i * 2 + 1]! / 65535;
    mask[i] = lod.region[i] === REGION.shirt ? 1 : 0;
  }
  geo.setAttribute("jersey", new BufferAttribute(jersey, 3));
  // The two hands' grips, as morph targets the pose sets every frame (Human.pose).
  geo.morphTargetsRelative = true;
  geo.morphAttributes.position = lod.grips.map((g) => {
    const d = new Float32Array(n * 3);
    for (let i = 0; i < n * 3; i++) d[i] = g[i]! * step;
    return new BufferAttribute(d, 3);
  });
  geo.setAttribute("shirtMask", new BufferAttribute(mask, 1));
  geo.setAttribute("color", new BufferAttribute(new Float32Array(n * 3), 3));
  return geo;
}

/** How far each kind of cloth stands off the skin, in metres: a shirt hangs, trousers are cut loose, a sleeve less so. */
const CLOTH_OFF: Partial<Record<Region, number>> = { shirt: 0.012, sleeve: 0.007, trousers: 0.017, shoe: 0.008 };

/**
 * Turns a body into a dressed one, in place, at rest: the shirt, sleeves and
 * trousers stood off the skin as cloth is (a bodysuit is what a painted-on kit
 * looks like), the trousers looser towards the ankle, and the feet smoothed
 * into shoes, the toes gone into the toe box.
 */
export function dressBody(geo: BufferGeometry, lod: HumanLod): void {
  const pos = geo.getAttribute("position") as BufferAttribute;
  const p = pos.array as Float32Array;
  const n = lod.vertexCount;
  const index = lod.index;
  const isShoe = (i: number) => lod.region[i] === REGION.shoe;
  // Shoes: a few rounds of averaging each shoe vertex with its neighbours.
  const neighbours: number[][] = Array.from({ length: n }, () => []);
  for (let t = 0; t < index.length; t += 3) {
    const a = index[t]!;
    const b = index[t + 1]!;
    const c = index[t + 2]!;
    if (!isShoe(a) && !isShoe(b) && !isShoe(c)) continue;
    neighbours[a]!.push(b, c);
    neighbours[b]!.push(a, c);
    neighbours[c]!.push(a, b);
  }
  const next = new Float32Array(p.length);
  for (let round = 0; round < 8; round++) {
    next.set(p);
    for (let i = 0; i < n; i++) {
      if (!isShoe(i)) continue;
      const near = neighbours[i]!;
      if (!near.length) continue;
      let x = 0;
      let y = 0;
      let z = 0;
      for (const j of near) {
        x += p[j * 3]!;
        y += p[j * 3 + 1]!;
        z += p[j * 3 + 2]!;
      }
      const k = 1 / near.length;
      // Keep the sole flat on the ground.
      const sole = p[i * 3 + 1]! < 0.03;
      next[i * 3] = p[i * 3]! * 0.4 + x * k * 0.6;
      next[i * 3 + 1] = sole ? p[i * 3 + 1]! : p[i * 3 + 1]! * 0.4 + y * k * 0.6;
      next[i * 3 + 2] = p[i * 3 + 2]! * 0.4 + z * k * 0.6;
    }
    p.set(next);
  }
  // Cloth: off the skin along the skin's own normals.
  geo.computeVertexNormals();
  const nrm = (geo.getAttribute("normal") as BufferAttribute).array as Float32Array;
  for (let i = 0; i < n; i++) {
    const region = REGIONS[lod.region[i]!]!;
    let off = CLOTH_OFF[region];
    if (!off) continue;
    // The sleeve's cloth only as far as a short sleeve goes.
    if (region === "sleeve" && lod.limbT[i]! / 100 > SHORT_SLEEVE) continue;
    const y = p[i * 3 + 1]!;
    // Trousers hang wider below the knee; the shirt flares a little to its hem.
    if (region === "trousers") off += 0.012 * Math.max(0, Math.min(1, (0.55 - y) / 0.5));
    if (region === "shirt") off += 0.006 * Math.max(0, Math.min(1, (1.15 - y) / 0.25));
    p[i * 3] = p[i * 3]! + nrm[i * 3]! * off;
    // Never down through the ground: a sole stays where it stands.
    p[i * 3 + 1] = Math.max(Math.min(y, 0), p[i * 3 + 1]! + nrm[i * 3 + 1]! * off);
    p[i * 3 + 2] = p[i * 3 + 2]! + nrm[i * 3 + 2]! * off;
  }
  pos.needsUpdate = true;
}

/** Paints a body's kit and person into its vertex colours. */
export function paintBody(geo: BufferGeometry, lod: HumanLod, look: Look, seed: number): void {
  const color = geo.getAttribute("color") as BufferAttribute;
  const out = color.array as Float32Array;
  const hasJersey = !!look.jersey;
  const bald = look.hairStyle === "bald";
  const hair = bald ? look.skin : look.hair;
  const crop = look.hairStyle === "crop";
  const iris = IRISES[Math.floor(hash01(seed, 9) * IRISES.length)]!;
  const shirt = hasJersey ? WHITE : look.shirt;
  // Close to the skin: the painted features read as a calm face; strong brows and dark lips made every player frown.
  const lips = _lip.copy(look.skin).lerp(LIP, 0.22).multiplyScalar(0.96);
  const brow = _brow.copy(look.hair).lerp(look.skin, 0.55);
  const stubble = _stub.copy(look.skin).lerp(look.hair, 0.32);
  const beard = _beard.copy(look.skin).lerp(look.hair, 0.85);
  const scalp = _scalp.copy(hair).lerp(look.skin, crop ? 0.14 : 0);
  for (let i = 0; i < lod.vertexCount; i++) {
    let c: Color;
    switch (lod.region[i]) {
      case REGION.hair:
        c = scalp;
        break;
      case REGION.shirt:
        c = shirt;
        break;
      case REGION.sleeve:
      case REGION.forearm:
        c = lod.limbT[i]! / 100 < SHORT_SLEEVE ? look.shirt : look.sleeve;
        break;
      case REGION.hand:
        c = look.gloves ? GLOVE : look.skin;
        break;
      case REGION.trousers:
        c = look.trousers;
        break;
      case REGION.shoe:
        c = look.shoe;
        break;
      case REGION.eye:
        c = EYE_WHITE;
        break;
      case REGION.iris:
        c = iris;
        break;
      case REGION.lips:
        c = lips;
        break;
      case REGION.brow:
        c = brow;
        break;
      default: {
        // Skin, with facial hair where it grows: 1 stubble, 2 a beard, 3 a moustache.
        const zone = lod.faceZone[i];
        c = look.skin;
        if (zone && look.face === 1) c = stubble;
        else if (zone && look.face === 2) c = beard;
        else if (zone === 1 && look.face === 3) c = beard;
      }
    }
    out[i * 3] = c.r;
    out[i * 3 + 1] = c.g;
    out[i * 3 + 2] = c.b;
  }
  color.needsUpdate = true;
}

const WHITE = new Color("#ffffff");
const _lip = new Color();
const _brow = new Color();
const _stub = new Color();
const _beard = new Color();
const _scalp = new Color();

let blankJersey: Texture | null = null;
function blank(): Texture {
  if (!blankJersey) {
    blankJersey = new DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, RGBAFormat);
    blankJersey.colorSpace = SRGBColorSpace;
    blankJersey.needsUpdate = true;
  }
  return blankJersey;
}

/** The kit's material: vertex colours for every region, and the player's own shirt print on the shirt. */
export function kitMaterial(jersey: Texture | null): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.72, metalness: 0 });
  const uniforms = { jerseyMap: { value: jersey ?? blank() } };
  material.userData.jersey = uniforms.jerseyMap;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.jerseyMap = uniforms.jerseyMap;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nattribute vec3 jersey;\nattribute float shirtMask;\nvarying vec3 vJersey;\nvarying float vShirtMask;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvJersey = jersey;\nvShirtMask = shirtMask;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform sampler2D jerseyMap;\nvarying vec3 vJersey;\nvarying float vShirtMask;")
      .replace("#include <color_fragment>", `#include <color_fragment>
      if (vShirtMask > 0.001) {
        // The way round, from the direction; the texture's own seam is the middle of the back.
        float turn = atan(vJersey.y, vJersey.x) / 6.2831853;
        float u = fract(turn);
        float uAcross = fract(turn + 0.5);
        // Sharpness from whichever of the two has no jump here, so the seam leaves no line.
        vec2 gx = vec2(dFdx(u), dFdx(vJersey.z));
        vec2 gy = vec2(dFdy(u), dFdy(vJersey.z));
        float ax = dFdx(uAcross);
        float ay = dFdy(uAcross);
        if (abs(ax) + abs(ay) < abs(gx.x) + abs(gy.x)) { gx.x = ax; gy.x = ay; }
        // Kept below the collar band at the very top of the print: a real body's shoulders and neck all sit
        // near the top, so the band spread over them as a ragged white fringe round every neck.
        vec3 print = textureGrad(jerseyMap, vec2(u, clamp(vJersey.z, 0.0, 0.965)), gx, gy).rgb;
        diffuseColor.rgb *= mix(vec3(1.0), print, vShirtMask);
      }`);
  };
  material.customProgramCacheKey = () => "cricket-arena-kit-v3";
  return material;
}

/** Hands: loosely curled (0, as the body is stored), or round a bat handle in gloves. */
const RELAXED: readonly [number, number] = [0, 0];
const GLOVED_GRIP: readonly [number, number] = [0.85, 0.85];

/** One player: his body (two levels of detail), his bones and his kit. */
class Human {
  readonly mesh: SkinnedMesh;
  private readonly bones: Bone[];
  private readonly fit: BoneFit;
  private readonly geos: [BufferGeometry | null, BufferGeometry | null] = [null, null];
  private readonly material: MeshStandardMaterial;
  private lodIndex: 0 | 1;
  private painted: [Look | null, Look | null] = [null, null];
  private readonly P = BONES.map(() => new Vector3());
  private readonly Q = BONES.map(() => new Quaternion());
  private readonly scale = new Vector3();

  constructor(
    private readonly model: HumanModel,
    private readonly shape: BodyShape,
    private readonly seed: number,
    private look: Look,
    lod: 0 | 1
  ) {
    const rest = restSkeleton(model, shape);
    this.fit = fitBones(rest);
    const P = BONES.map(() => new Vector3());
    const Q = BONES.map(() => new Quaternion());
    boneFrames(rest, this.fit, P, Q);
    const one = new Vector3(1, 1, 1);
    const inverses = BONES.map((_, i) => new Matrix4().compose(P[i]!, Q[i]!, one).invert());
    this.bones = BONES.map((name) => {
      const b = new Bone();
      b.name = name;
      b.matrixAutoUpdate = false;
      return b;
    });
    this.lodIndex = lod;
    this.material = kitMaterial(look.jersey);
    this.mesh = new SkinnedMesh(this.geometry(lod), this.material);
    this.mesh.updateMorphTargets();
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    // He moves all over the field: no stale bounding sphere deciding he is off screen.
    this.mesh.frustumCulled = false;
    for (const b of this.bones) this.mesh.add(b);
    this.mesh.bind(new BoneSkeleton(this.bones, inverses), new Matrix4());
  }

  private geometry(lod: 0 | 1): BufferGeometry {
    let geo = this.geos[lod];
    if (!geo) {
      geo = bodyGeometry(this.model, lod, this.shape);
      this.geos[lod] = geo;
    }
    if (this.painted[lod] !== this.look) {
      paintBody(geo, this.model.lods[lod], this.look, this.seed);
      this.painted[lod] = this.look;
    }
    return geo;
  }

  setLook(look: Look): void {
    if (look === this.look) return;
    this.look = look;
    (this.material.userData.jersey as { value: Texture }).value = look.jersey ?? blank();
    this.mesh.geometry = this.geometry(this.lodIndex);
  }

  setLod(lod: 0 | 1): void {
    if (lod === this.lodIndex) return;
    this.lodIndex = lod;
    this.mesh.geometry = this.geometry(lod);
    this.mesh.updateMorphTargets();
  }

  pose(sk: Skeleton): void {
    const grip = this.look.grip ?? (this.look.gloves ? GLOVED_GRIP : RELAXED);
    const influences = this.mesh.morphTargetInfluences;
    if (influences) {
      influences[0] = grip[0];
      influences[1] = grip[1];
    }
    boneFrames(sk, this.fit, this.P, this.Q);
    this.scale.setScalar(sk.scale);
    for (let i = 0; i < this.bones.length; i++) {
      const bone = this.bones[i]!;
      bone.matrix.compose(this.P[i]!, this.Q[i]!, this.scale);
      // Its matrix is set here, not from position and quaternion: tell the scene to carry it to the world matrix.
      bone.matrixWorldNeedsUpdate = true;
    }
    this.mesh.visible = true;
  }

  dispose(): void {
    for (const g of this.geos) g?.dispose();
    this.material.dispose();
  }
}

/** A player's on-screen height, in pixels, from his height in metres, how far he is and the camera. */
export function screenHeight(camera: PerspectiveCamera, viewportHeight: number, at: Vector3, metres = 1.85): number {
  const d = Math.max(0.1, camera.position.distanceTo(at));
  return (metres / (2 * d * Math.tan((camera.fov * Math.PI) / 360))) * viewportHeight;
}

/**
 * Players shown taller than this many pixels get the full body. The broadcast view shows the batter about
 * 150 px tall on a 900 px screen; a fielder in the deep in a wide shot is under 50.
 */
export const FULL_BODY_PX = 70;

/**
 * Everyone on the field, the same way the scene asked People for them:
 * begin(), add() each person with his skeleton and look, end(). A look is a
 * person, so the same look always gets the same body.
 */
export class Humans {
  readonly group = new Group();
  private readonly accessories: People;
  private readonly byLook = new Map<Look, Human>();
  private readonly used = new Set<Human>();
  private camera: PerspectiveCamera | null = null;
  private viewportHeight = 720;
  private lowGraphics = false;

  constructor(
    private readonly model: HumanModel,
    maxPeople: number,
    anisotropy = 4
  ) {
    this.accessories = new People(maxPeople, anisotropy, { bodyless: true });
    this.group.add(this.accessories.group);
  }

  /** The camera the players are seen through, for choosing each one's level of detail. */
  setView(camera: PerspectiveCamera, viewportHeight: number): void {
    this.camera = camera;
    this.viewportHeight = viewportHeight;
  }

  /** Low graphics: everyone gets the lighter body. */
  setLowGraphics(low: boolean): void {
    this.lowGraphics = low;
  }

  begin(): void {
    this.used.clear();
    this.accessories.begin();
  }

  add(sk: Skeleton, look: Look): void {
    let human = this.byLook.get(look);
    const lod: 0 | 1 = this.lowGraphics || (this.camera && screenHeight(this.camera, this.viewportHeight, sk.pelvis, 1.85 * sk.scale) < FULL_BODY_PX) ? 1 : 0;
    if (!human) {
      const seed = look.seed ?? this.byLook.size + 1;
      human = new Human(this.model, bodyShapeFor(seed), seed, look, lod);
      this.byLook.set(look, human);
      this.group.add(human.mesh);
    }
    human.setLod(lod);
    human.pose(sk);
    this.used.add(human);
    this.accessories.add(sk, look);
  }

  end(): void {
    for (const human of this.byLook.values()) if (!this.used.has(human)) human.mesh.visible = false;
    this.accessories.end();
  }

  /** Forgets the people whose looks are no longer in use (a new match's kits). */
  forget(keep: (look: Look) => boolean): void {
    for (const [look, human] of this.byLook) {
      if (keep(look)) continue;
      this.group.remove(human.mesh);
      human.dispose();
      this.byLook.delete(look);
    }
  }

  dispose(): void {
    for (const human of this.byLook.values()) human.dispose();
    this.byLook.clear();
    this.accessories.dispose();
  }
}
