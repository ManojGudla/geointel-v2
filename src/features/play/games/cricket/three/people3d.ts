import {
  BoxGeometry,
  BufferGeometry,
  Color,
  CylinderGeometry,
  DoubleSide,
  DynamicDrawUsage,
  Group,
  InstancedMesh,
  LatheGeometry,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Quaternion,
  SphereGeometry,
  Vector2,
  Vector3,
  type Texture,
} from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { Kit } from "../human";
import { BODY, type Skeleton } from "./body3d";
import { UP, basisQuat } from "./math3d";
import { FACE_KINDS, faceTexture, grilleTexture, padTexture } from "./kit3d";
import { BAT_TOP, type BatPose } from "./poses3d";

/**
 * The people's skin: tapered limbs, round joints, a shaped torso, shoes and
 * headgear, in kit colours.
 *
 * Everyone on the field is drawn with a handful of instanced meshes (one
 * for all the limbs, one for all the joints, and so on), each piece with its
 * own colour, so fifteen people cost eight draw calls rather than two
 * hundred. That matters on a phone, where the game has to keep a steady
 * frame rate for the timing to feel right.
 */

export interface Look {
  shirt: Color;
  trousers: Color;
  trim: Color;
  skin: Color;
  hair: Color;
  shoe: Color;
  sleeve: Color;
  head: Kit["head"];
  cap: Color;
  pads: boolean;
  gloves: boolean;
  /** The player's own shirt (pattern, chest, name and number), or null for a plain one in the shirt colour. */
  jersey: Texture | null;
  /** Which face: 0 clean-shaven, 1 stubble, 2 a beard, 3 a moustache. */
  face: number;
  hairStyle: "short" | "crop" | "long" | "bald";
  /** Who this is, for a body of his own (humans3d.ts): the same seed, the same person, every match. */
  seed?: number;
  /** Wraparound sunglasses. */
  shades?: boolean;
  /** How tightly each hand (left, right) closes, 0 loosely curled to 1 a full grip; gloves grip a bat when left out. */
  grip?: readonly [number, number];
}

const PAD = new Color("#f3f4f7");
const SHADES = new Color("#0b0f14");
const GRILLE = new Color("#dde2ea");
const WHITE = new Color("#ffffff");

export function lookFromKit(kit: Kit, overrides: Partial<Pick<Kit, "pads" | "gloves" | "head">> = {}): Look {
  const head = overrides.head ?? kit.head;
  return {
    shirt: new Color(kit.shirt),
    trousers: new Color(kit.trousers),
    trim: new Color(kit.trim),
    skin: new Color(kit.skin),
    hair: new Color(kit.hair),
    shoe: new Color("#f1f2f5"),
    // The umpire wears long sleeves; players short ones.
    sleeve: head === "hat" ? new Color(kit.shirt) : new Color(kit.skin),
    head,
    cap: new Color(head === "helmet" ? kit.shirtDark : head === "hat" ? "#f2ead8" : (kit.capColour ?? kit.shirtDark)),
    pads: overrides.pads ?? kit.pads ?? false,
    gloves: overrides.gloves ?? kit.gloves ?? false,
    jersey: null,
    face: 0,
    hairStyle: "short",
  };
}

function limbGeometry(): BufferGeometry {
  // Thick at the joint it hangs from (y = 0), tapering to the next (y = 1).
  const g = new CylinderGeometry(0.8, 1, 1, 9, 1, true);
  g.translate(0, 0.5, 0);
  return g;
}

function torsoGeometry(): BufferGeometry {
  // Waist at y = 0, shoulders at y = 1: a narrow waist, a fuller chest and
  // rounded shoulders, turned on a lathe and drawn elliptical by the instance scale.
  const profile = [
    [0.001, 0],
    [0.8, 0],
    // A short straight hem, so the bottom of the shirt is lit like the shirt, not like the underside.
    [0.8, 0.025],
    [0.84, 0.1],
    [0.8, 0.3],
    [0.87, 0.55],
    [0.98, 0.76],
    [1, 0.85],
    [0.9, 0.95],
    [0.58, 1],
    [0.001, 1.02],
  ].map(([r, y]) => new Vector2(r!, y!));
  const g = new LatheGeometry(profile, 24);
  // Texture height by height up the body (the lathe's own v goes by point count): the shirt's print sits where it should.
  const pos = g.getAttribute("position");
  const uv = g.getAttribute("uv");
  for (let i = 0; i < pos.count; i++) uv.setY(i, Math.min(1, pos.getY(i) / 1.0));
  uv.needsUpdate = true;
  return g;
}

function capGeometry(): BufferGeometry {
  const crown = new SphereGeometry(1, 14, 7, 0, Math.PI * 2, 0, Math.PI / 2);
  const brim = new BoxGeometry(1.1, 0.09, 0.8);
  brim.translate(0, 0.03, -0.85); // local -z is where the face looks
  return mergeGeometries([crown, brim])!;
}

function helmetGeometry(): BufferGeometry {
  const shell = new SphereGeometry(1, 16, 9, 0, Math.PI * 2, 0, Math.PI * 0.62);
  const peak = new BoxGeometry(1.15, 0.07, 0.45);
  peak.translate(0, 0.05, -0.98);
  return mergeGeometries([shell, peak])!;
}

function grilleGeometry(): BufferGeometry {
  // A cage round the face: an open half-cylinder at the front, below the peak.
  const g = new CylinderGeometry(0.98, 0.9, 0.78, 12, 3, true, Math.PI - 0.95, 1.9);
  g.translate(0, -0.38, 0);
  return g;
}

function hatGeometry(): BufferGeometry {
  const crown = new CylinderGeometry(0.92, 1, 0.72, 14);
  crown.translate(0, 0.36, 0);
  const brim = new CylinderGeometry(1.75, 1.75, 0.06, 20);
  brim.translate(0, 0.03, 0);
  return mergeGeometries([crown, brim])!;
}

interface Part {
  mesh: InstancedMesh;
  n: number;
}

interface TorsoSlot {
  mesh: Mesh;
  mat: MeshStandardMaterial;
}

const _m = new Matrix4();
const _q = new Quaternion();
const _s = new Vector3();
const _d = new Vector3();
const _p = new Vector3();
const _r = new Vector3();
const _u = new Vector3();
const _e = new Vector3();

export class People {
  readonly group = new Group();
  private readonly material: MeshStandardMaterial;
  private readonly materials: MeshStandardMaterial[] = [];
  private readonly textures: Texture[] = [];
  private readonly parts: Part[] = [];
  private readonly limbs: Part;
  private readonly pads: Part;
  private readonly joints: Part;
  private readonly heads: Part[];
  private readonly shoes: Part;
  private readonly caps: Part;
  private readonly helmets: Part;
  private readonly grilles: Part;
  private readonly hats: Part;
  private readonly torsoGeo: BufferGeometry;
  private readonly torsos: TorsoSlot[] = [];
  private nTorso = 0;

  /** Only the kit over a body: pads, gloves and headgear, for the real bodies of humans3d.ts. */
  private readonly bodyless: boolean;

  constructor(maxPeople: number, anisotropy = 4, options: { bodyless?: boolean } = {}) {
    this.bodyless = options.bodyless ?? false;
    this.material = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.74, metalness: 0 });
    const textured = (tex: Texture | null, extra: Partial<MeshStandardMaterial> = {}) => {
      if (tex) this.textures.push(tex);
      const m = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.74, metalness: 0, map: tex });
      Object.assign(m, extra);
      this.materials.push(m);
      return m;
    };
    const make = (geo: BufferGeometry, perPerson: number, material: MeshStandardMaterial = this.material): Part => {
      const mesh = new InstancedMesh(geo, material, Math.max(1, Math.ceil(maxPeople * perPerson)));
      mesh.instanceMatrix.setUsage(DynamicDrawUsage);
      mesh.castShadow = true;
      mesh.receiveShadow = false;
      // Instances move all over the ground every frame: skip the bounding-sphere test.
      mesh.frustumCulled = false;
      mesh.count = 0;
      this.group.add(mesh);
      const part = { mesh, n: 0 };
      this.parts.push(part);
      return part;
    };
    this.limbs = make(limbGeometry(), 12);
    // Batting pads: ridged white guards, their own texture. Two legs each for the striker, the non-striker and the keeper.
    this.pads = make(limbGeometry(), 1, textured(padTexture()));
    this.joints = make(new SphereGeometry(1, 12, 9), 16);
    // Heads: one mesh per kind of face, the face painted in greys and multiplied by each player's skin.
    const headGeo = new SphereGeometry(1, 20, 14);
    this.heads = Array.from({ length: FACE_KINDS }, (_, k) => make(headGeo, 1, textured(faceTexture(k, anisotropy))));
    this.shoes = make(new BoxGeometry(1, 1, 1), 2);
    this.caps = make(capGeometry(), 1);
    this.helmets = make(helmetGeometry(), 0.25);
    // The grille: silver bars, the face seen between them.
    this.grilles = make(grilleGeometry(), 0.25, textured(grilleTexture(), { alphaTest: 0.5, side: DoubleSide, metalness: 0.6, roughness: 0.35 }));
    this.hats = make(hatGeometry(), 0.25);
    this.torsoGeo = torsoGeometry();
  }

  begin(): void {
    for (const p of this.parts) p.n = 0;
    this.nTorso = 0;
  }

  end(): void {
    for (const p of this.parts) {
      p.mesh.count = p.n;
      p.mesh.instanceMatrix.needsUpdate = true;
      if (p.mesh.instanceColor) p.mesh.instanceColor.needsUpdate = true;
    }
    for (let i = this.nTorso; i < this.torsos.length; i++) this.torsos[i]!.mesh.visible = false;
  }

  /**
   * Torsos are one mesh each rather than instanced: every player's shirt is
   * its own texture (the name and number on the back). Fifteen draw calls.
   */
  private torso(m: Matrix4, look: Look): void {
    let slot = this.torsos[this.nTorso];
    if (!slot) {
      const mat = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.78, metalness: 0 });
      const mesh = new Mesh(this.torsoGeo, mat);
      mesh.matrixAutoUpdate = false;
      mesh.castShadow = true;
      mesh.frustumCulled = false;
      this.group.add(mesh);
      slot = { mesh, mat };
      this.torsos.push(slot);
    }
    this.nTorso++;
    slot.mesh.visible = true;
    slot.mesh.matrix.copy(m);
    slot.mesh.matrixWorldNeedsUpdate = true;
    const map = look.jersey;
    if (slot.mat.map !== map) {
      const had = slot.mat.map !== null;
      slot.mat.map = map;
      if (had !== (map !== null)) slot.mat.needsUpdate = true;
    }
    slot.mat.color.copy(map ? WHITE : look.shirt);
  }

  private put(part: Part, m: Matrix4, color: Color): void {
    if (part.n >= part.mesh.instanceMatrix.count) return;
    part.mesh.setMatrixAt(part.n, m);
    part.mesh.setColorAt(part.n, color);
    part.n++;
  }

  private limb(a: Vector3, b: Vector3, r: number, color: Color): void {
    _d.subVectors(b, a);
    const len = _d.length();
    if (len < 1e-5) return;
    _d.divideScalar(len);
    _q.setFromUnitVectors(UP, _d);
    _s.set(r, len, r);
    _m.compose(a, _q, _s);
    this.put(this.limbs, _m, color);
  }

  private limbIn(part: Part, a: Vector3, b: Vector3, r: number, color: Color): void {
    _d.subVectors(b, a);
    const len = _d.length();
    if (len < 1e-5) return;
    _d.divideScalar(len);
    _q.setFromUnitVectors(UP, _d);
    _s.set(r, len, r);
    _m.compose(a, _q, _s);
    this.put(part, _m, color);
  }

  private joint(at: Vector3, r: number, color: Color): void {
    _q.identity();
    _s.set(r, r, r);
    _m.compose(at, _q, _s);
    this.put(this.joints, _m, color);
  }

  private blob(at: Vector3, q: Quaternion, sx: number, sy: number, sz: number, color: Color): void {
    _s.set(sx, sy, sz);
    _m.compose(at, q, _s);
    this.put(this.joints, _m, color);
  }

  /** Adds one person, posed. */
  add(sk: Skeleton, look: Look): void {
    if (this.bodyless) {
      this.kitOver(sk, look);
      return;
    }
    const s = sk.scale;
    // Torso: waist to shoulders, wider across than front to back.
    basisQuat(sk.spineUp, sk.shoulderRight, _q);
    _p.copy(sk.pelvis).addScaledVector(sk.spineUp, -0.05 * s);
    _s.set(0.215 * s, (BODY.spine + 0.06) * s, 0.128 * s);
    _m.compose(_p, _q, _s);
    this.torso(_m, look);
    // Collar in the trim colour.
    _p.copy(sk.chest).addScaledVector(sk.spineUp, 0.005 * s);
    this.blob(_p, _q, 0.09 * s, 0.03 * s, 0.08 * s, look.trim);
    // Hips (the top of the trousers), tucked under the shirt's hem rather than bulging out below it.
    basisQuat(UP, sk.right, _q);
    _p.copy(sk.pelvis).addScaledVector(UP, -0.05 * s);
    this.blob(_p, _q, 0.17 * s, 0.105 * s, 0.098 * s, look.trousers);

    // Legs.
    for (const side of [-1, 1] as const) {
      const hip = side < 0 ? sk.lHip : sk.rHip;
      const knee = side < 0 ? sk.lKnee : sk.rKnee;
      const ankle = side < 0 ? sk.lAnkle : sk.rAnkle;
      const toe = side < 0 ? sk.lToe : sk.rToe;
      this.limb(hip, knee, 0.088 * s, look.trousers);
      if (look.pads) {
        // Batting pads: a thick ridged guard from above the knee to the boot.
        _p.copy(knee).addScaledVector(UP, 0.07 * s);
        this.limbIn(this.pads, _p, ankle, 0.085 * s, PAD);
        this.joint(knee, 0.09 * s, PAD);
      } else {
        this.joint(knee, 0.064 * s, look.trousers);
        this.limb(knee, ankle, 0.064 * s, look.trousers);
      }
      // Shoe: a box from the heel to the toe, flat on the ground.
      _d.subVectors(toe, ankle).setY(0);
      const footLen = Math.max(0.12, _d.length());
      _d.normalize();
      _r.crossVectors(_d, UP).normalize();
      basisQuat(UP, _r, _q);
      _p.addVectors(ankle, toe).multiplyScalar(0.5);
      _p.addScaledVector(_d, 0.015 * s);
      _p.y = Math.max(0.038 * s, Math.min(ankle.y, toe.y) - 0.01);
      _s.set(0.105 * s, 0.075 * s, footLen + 0.09 * s);
      _m.compose(_p, _q, _s);
      this.put(this.shoes, _m, look.shoe);
    }

    // Arms.
    for (const side of [-1, 1] as const) {
      const shoulder = side < 0 ? sk.lShoulder : sk.rShoulder;
      const elbow = side < 0 ? sk.lElbow : sk.rElbow;
      const hand = side < 0 ? sk.lHand : sk.rHand;
      this.joint(shoulder, 0.064 * s, look.shirt);
      // A short sleeve, ending a little above the elbow; then the bare arm (or the umpire's long sleeve).
      // (limb() uses _d as scratch, so the sleeve's end has a vector of its own.)
      _e.lerpVectors(shoulder, elbow, 0.62);
      this.limb(shoulder, _e, 0.053 * s, look.shirt);
      this.limb(_e, elbow, 0.045 * s, look.sleeve);
      this.joint(elbow, 0.043 * s, look.sleeve);
      this.limb(elbow, hand, 0.042 * s, look.sleeve);
      if (look.gloves) this.joint(hand, 0.06 * s, PAD);
      else this.joint(hand, 0.047 * s, look.skin);
    }

    // Neck and head.
    _p.copy(sk.chest).addScaledVector(sk.spineUp, -0.02 * s);
    _d.copy(sk.head).addScaledVector(sk.spineUp, -0.07 * s);
    this.limb(_p, _d, 0.05 * s, look.skin);
    _u.copy(sk.spineUp).addScaledVector(sk.headFwd, -sk.spineUp.dot(sk.headFwd)).normalize();
    _r.crossVectors(sk.headFwd, _u).normalize();
    basisQuat(_u, _r, _q);
    // The head, with the face of its kind.
    _s.set(0.098 * s, 0.116 * s, 0.106 * s);
    _m.compose(sk.head, _q, _s);
    this.put(this.heads[Math.max(0, Math.min(FACE_KINDS - 1, look.face))]!, _m, look.skin);
    // Ears.
    for (const side of [-1, 1]) {
      _p.copy(sk.head).addScaledVector(_r, side * 0.097 * s).addScaledVector(_u, -0.005 * s);
      this.blob(_p, _q, 0.016 * s, 0.032 * s, 0.024 * s, look.skin);
    }
    // Hair: over the top and the back of the head, so you can tell which way someone faces.
    if (look.hairStyle !== "bald") {
      const long = look.hairStyle === "long";
      const crop = look.hairStyle === "crop";
      _p.copy(sk.head)
        .addScaledVector(sk.headFwd, (long ? -0.03 : -0.024) * s)
        .addScaledVector(_u, (long ? 0.004 : crop ? 0.02 : 0.014) * s);
      this.blob(_p, _q, (long ? 0.104 : crop ? 0.097 : 0.1) * s, (long ? 0.118 : crop ? 0.108 : 0.112) * s, (long ? 0.106 : crop ? 0.096 : 0.1) * s, look.hair);
    }
    if (look.head === "cap") {
      _p.copy(sk.head).addScaledVector(_u, 0.04 * s);
      _m.compose(_p, _q, _s.setScalar(0.113 * s));
      this.put(this.caps, _m, look.cap);
    } else if (look.head === "helmet") {
      _p.copy(sk.head).addScaledVector(_u, 0.012 * s);
      _m.compose(_p, _q, _s.setScalar(0.13 * s));
      this.put(this.helmets, _m, look.cap);
      this.put(this.grilles, _m, GRILLE);
    } else if (look.head === "hat") {
      _p.copy(sk.head).addScaledVector(_u, 0.06 * s);
      _m.compose(_p, _q, _s.setScalar(0.118 * s));
      this.put(this.hats, _m, look.cap);
    }
  }

  /**
   * Just what goes over a real body: pads on the shins, gloves on the hands,
   * and the cap, helmet (with its grille) or umpire's hat, sized for a real head.
   */
  private kitOver(sk: Skeleton, look: Look): void {
    const s = sk.scale;
    for (const side of [-1, 1] as const) {
      const knee = side < 0 ? sk.lKnee : sk.rKnee;
      const ankle = side < 0 ? sk.lAnkle : sk.rAnkle;
      if (look.pads) {
        // In front of the shin, round its sides: a real calf would poke out of a guard centred on the bone.
        _p.copy(knee).addScaledVector(UP, 0.07 * s).addScaledVector(sk.fwd, 0.022 * s);
        _e.copy(ankle).addScaledVector(sk.fwd, 0.03 * s);
        this.limbIn(this.pads, _p, _e, 0.08 * s, PAD);
        // The knee roll: a flatter cushion over the front of the knee, not a ball.
        _e.copy(knee).addScaledVector(sk.fwd, 0.045 * s).addScaledVector(UP, 0.03 * s);
        basisQuat(UP, sk.right, _q);
        this.blob(_e, _q, 0.07 * s, 0.06 * s, 0.045 * s, PAD);
      }
      if (look.gloves) {
        // A padded glove over the whole hand: longer than it is wide, along the forearm.
        const elbow = side < 0 ? sk.lElbow : sk.rElbow;
        const hand = side < 0 ? sk.lHand : sk.rHand;
        _d.subVectors(hand, elbow).normalize();
        basisQuat(_d, sk.shoulderRight, _q);
        _p.copy(hand).addScaledVector(_d, 0.015 * s);
        this.blob(_p, _q, 0.05 * s, 0.085 * s, 0.045 * s, PAD);
      }
    }
    if (look.head === "none" && !look.shades) return;
    _u.copy(sk.spineUp).addScaledVector(sk.headFwd, -sk.spineUp.dot(sk.headFwd)).normalize();
    _r.crossVectors(sk.headFwd, _u).normalize();
    basisQuat(_u, _r, _q);
    // Wraparound sunglasses, as most fielders and many bowlers wear: dark lenses across the eyes.
    if (look.shades) {
      _p.copy(sk.head).addScaledVector(_u, -0.032 * s).addScaledVector(sk.headFwd, 0.085 * s);
      this.blob(_p, _q, 0.072 * s, 0.018 * s, 0.032 * s, SHADES);
    }
    if (look.head === "none") return;
    if (look.head === "cap") {
      _p.copy(sk.head).addScaledVector(_u, 0.045 * s).addScaledVector(sk.headFwd, -0.008 * s);
      _m.compose(_p, _q, _s.set(0.098 * s, 0.1 * s, 0.112 * s));
      this.put(this.caps, _m, look.cap);
    } else if (look.head === "helmet") {
      _p.copy(sk.head).addScaledVector(_u, 0.022 * s).addScaledVector(sk.headFwd, -0.006 * s);
      _m.compose(_p, _q, _s.set(0.112 * s, 0.122 * s, 0.13 * s));
      this.put(this.helmets, _m, look.cap);
      this.put(this.grilles, _m, GRILLE);
    } else if (look.head === "hat") {
      _p.copy(sk.head).addScaledVector(_u, 0.062 * s);
      _m.compose(_p, _q, _s.setScalar(0.11 * s));
      this.put(this.hats, _m, look.cap);
    }
  }

  dispose(): void {
    const geos = new Set<BufferGeometry>(this.parts.map((p) => p.mesh.geometry));
    geos.add(this.torsoGeo);
    for (const g of geos) g.dispose();
    this.material.dispose();
    for (const m of this.materials) m.dispose();
    for (const t of this.textures) t.dispose();
    for (const t of this.torsos) t.mat.dispose();
  }
}

/** A cricket bat: handle with its grip, the willow blade, the sticker. Placed from a BatPose. */
export class Bat {
  readonly group = new Group();
  private readonly geos: BufferGeometry[] = [];
  private readonly mats: MeshStandardMaterial[] = [];

  constructor(sticker: string) {
    const part = (geo: BufferGeometry, color: string, roughness: number) => {
      const mat = new MeshStandardMaterial({ color, roughness, metalness: 0 });
      const mesh = new Mesh(geo, mat);
      mesh.castShadow = true;
      this.geos.push(geo);
      this.mats.push(mat);
      this.group.add(mesh);
      return mesh;
    };
    // Local +y runs from the grip toward the toe; local +z is the hitting face.
    const handle = new CylinderGeometry(0.017, 0.017, BAT_TOP + 0.17, 8);
    handle.translate(0, (0.17 - BAT_TOP) / 2, 0);
    part(handle, "#1c1d22", 0.9);
    const blade = new BoxGeometry(0.108, 0.56, 0.04);
    blade.translate(0, 0.16 + 0.28, 0);
    part(blade, "#ead29d", 0.62);
    // The back of the blade: the ridge that gives a bat its weight.
    const spine = new BoxGeometry(0.06, 0.4, 0.03);
    spine.translate(0, 0.5, -0.03);
    part(spine, "#d9bd85", 0.62);
    const stickerGeo = new BoxGeometry(0.11, 0.09, 0.042);
    stickerGeo.translate(0, 0.27, 0.001);
    part(stickerGeo, sticker, 0.5);
  }

  place(pose: BatPose): void {
    this.group.position.copy(pose.grip);
    _r.crossVectors(pose.dir, pose.face);
    basisQuat(pose.dir, _r, this.group.quaternion);
  }

  dispose(): void {
    for (const g of this.geos) g.dispose();
    for (const m of this.mats) m.dispose();
  }
}
