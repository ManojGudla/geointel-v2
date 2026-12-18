import { Vector3 } from "three";
import { UP, clamp, solveTwoBone, yawDelta, yawDir } from "./math3d";

/**
 * A person as a small skeleton.
 *
 * Every figure on the field is the same set of joints (hips, knees, ankles,
 * shoulders, elbows, hands, neck and head) worked out from a few numbers: where
 * the person stands, which way they face, how much they crouch, lean and turn,
 * and where their hands and feet should be. Knees and elbows come from
 * two-bone inverse kinematics, so a hand put on a bat handle or a ball gets
 * an arm that bends the way an arm bends.
 *
 * Pure maths in three.js coordinates (see math3d.ts), no drawing: people3d.ts
 * puts the skin on, and the unit tests check the joints directly.
 */

/** Body proportions in metres, for a person about 1.8 m tall. */
export const BODY = {
  ankle: 0.08,
  shin: 0.45,
  thigh: 0.46,
  hipHalf: 0.095,
  spine: 0.5,
  shoulderHalf: 0.19,
  neck: 0.08,
  head: 0.115,
  upperArm: 0.31,
  forearm: 0.3,
} as const;

export const HIP_HEIGHT = BODY.ankle + BODY.shin + BODY.thigh;

export interface BodySpec {
  /** The point on the ground under the pelvis. */
  root: Vector3;
  /** Heading the hips face (see yawDir). */
  yaw: number;
  /** 1 is the usual size; a fast bowler is a little taller. */
  scale?: number;
  /** 0 standing tall, 1 a deep squat. */
  crouch?: number;
  /** Metres the whole body is off the ground (a leap). */
  lift?: number;
  /** Radians the spine tips forward (toward where the shoulders face). */
  leanFwd?: number;
  /** Radians the spine tips toward the body's right. */
  leanSide?: number;
  /** Radians the shoulders turn relative to the hips (positive turns the chest the same way as a positive yaw). */
  twist?: number;
  /** Ankle positions; standing under the hips when left out. */
  lFoot?: Vector3;
  rFoot?: Vector3;
  /** Which way each foot points; the hips' heading when left out. */
  lToeYaw?: number;
  rToeYaw?: number;
  /** Where the hands should be; hanging by the sides when left out. */
  lHand?: Vector3;
  rHand?: Vector3;
  /** The head turns toward this point, as far as a neck turns. */
  look?: Vector3 | null;
  /** Head tipped down (positive) or up, radians, on top of any look. */
  nod?: number;
}

export interface Skeleton {
  pelvis: Vector3;
  chest: Vector3;
  neckTop: Vector3;
  head: Vector3;
  lHip: Vector3;
  rHip: Vector3;
  lKnee: Vector3;
  rKnee: Vector3;
  lAnkle: Vector3;
  rAnkle: Vector3;
  lToe: Vector3;
  rToe: Vector3;
  lShoulder: Vector3;
  rShoulder: Vector3;
  lElbow: Vector3;
  rElbow: Vector3;
  lHand: Vector3;
  rHand: Vector3;
  /** Which way the hips face, on the ground. */
  fwd: Vector3;
  /** The hips' right, on the ground. */
  right: Vector3;
  /** Along the spine, pelvis to chest. */
  spineUp: Vector3;
  /** Across the shoulders, toward the right shoulder, square to the spine. */
  shoulderRight: Vector3;
  /** Which way the chest faces. */
  chestFwd: Vector3;
  /** Which way the face points. */
  headFwd: Vector3;
  /** The size it was posed at. */
  scale: number;
}

export function newSkeleton(): Skeleton {
  const v = () => new Vector3();
  return {
    pelvis: v(),
    chest: v(),
    neckTop: v(),
    head: v(),
    lHip: v(),
    rHip: v(),
    lKnee: v(),
    rKnee: v(),
    lAnkle: v(),
    rAnkle: v(),
    lToe: v(),
    rToe: v(),
    lShoulder: v(),
    rShoulder: v(),
    lElbow: v(),
    rElbow: v(),
    lHand: v(),
    rHand: v(),
    fwd: v(),
    right: v(),
    spineUp: v(),
    shoulderRight: v(),
    chestFwd: v(),
    headFwd: v(),
    scale: 1,
  };
}

const _sf = new Vector3();
const _sr = new Vector3();
const _foot = new Vector3();
const _hand = new Vector3();
const _pole = new Vector3();
const _look = new Vector3();
const _tmp = new Vector3();

/** Works out every joint for a pose. Writes into (and returns) sk. */
export function poseSkeleton(spec: BodySpec, sk: Skeleton): Skeleton {
  poseTrunk(spec, sk);
  return poseLimbs(spec, sk);
}

/**
 * The pelvis, spine, shoulders and head: everything that does not depend on
 * where the hands and feet go. A pose that places the hands relative to the
 * shoulders (a running arm swing) calls this first, then poseLimbs.
 */
export function poseTrunk(spec: BodySpec, sk: Skeleton): Skeleton {
  const s = spec.scale ?? 1;
  sk.scale = s;
  const crouch = clamp(spec.crouch ?? 0, 0, 1);
  const lift = spec.lift ?? 0;
  const fwd = yawDir(spec.yaw, sk.fwd);
  const right = sk.right.crossVectors(fwd, UP).normalize();

  // Pelvis: lower as the knees bend.
  sk.pelvis.copy(spec.root).addScaledVector(UP, HIP_HEIGHT * s * (1 - 0.55 * crouch) + lift);
  sk.lHip.copy(sk.pelvis).addScaledVector(right, -BODY.hipHalf * s);
  sk.rHip.copy(sk.pelvis).addScaledVector(right, BODY.hipHalf * s);

  // Spine: tipped forward and sideways in the frame the shoulders face.
  const sYaw = spec.yaw + (spec.twist ?? 0);
  yawDir(sYaw, _sf);
  _sr.crossVectors(_sf, UP).normalize();
  const lf = spec.leanFwd ?? 0;
  const ls = spec.leanSide ?? 0;
  sk.spineUp
    .copy(UP)
    .multiplyScalar(Math.cos(lf))
    .addScaledVector(_sf, Math.sin(lf));
  sk.spineUp.multiplyScalar(Math.cos(ls)).addScaledVector(_sr, Math.sin(ls)).normalize();
  sk.shoulderRight.copy(_sr).addScaledVector(sk.spineUp, -_sr.dot(sk.spineUp)).normalize();
  sk.chestFwd.crossVectors(sk.spineUp, sk.shoulderRight).normalize();
  sk.chest.copy(sk.pelvis).addScaledVector(sk.spineUp, BODY.spine * s);
  sk.lShoulder
    .copy(sk.chest)
    .addScaledVector(sk.shoulderRight, -BODY.shoulderHalf * s)
    .addScaledVector(sk.spineUp, -0.035 * s);
  sk.rShoulder
    .copy(sk.chest)
    .addScaledVector(sk.shoulderRight, BODY.shoulderHalf * s)
    .addScaledVector(sk.spineUp, -0.035 * s);

  // Neck and head.
  sk.neckTop.copy(sk.chest).addScaledVector(sk.spineUp, BODY.neck * s);
  sk.head.copy(sk.neckTop).addScaledVector(sk.spineUp, BODY.head * 0.95 * s);
  sk.headFwd.copy(sk.chestFwd);
  if (spec.look) {
    _look.subVectors(spec.look, sk.head);
    const dist = Math.hypot(_look.x, _look.z);
    if (dist > 0.05) {
      const chestYaw = Math.atan2(sk.chestFwd.x, sk.chestFwd.z);
      const want = Math.atan2(_look.x, _look.z);
      const turn = clamp(yawDelta(chestYaw, want), -1.35, 1.35);
      const pitch = clamp(Math.atan2(_look.y, dist), -0.7, 0.6);
      yawDir(chestYaw + turn, sk.headFwd);
      sk.headFwd.multiplyScalar(Math.cos(pitch)).addScaledVector(UP, Math.sin(pitch)).normalize();
    }
  }
  if (spec.nod) {
    sk.headFwd.addScaledVector(UP, -Math.sin(spec.nod)).normalize();
  }
  return sk;
}

/** Legs and arms, from the trunk poseTrunk worked out. */
export function poseLimbs(spec: BodySpec, sk: Skeleton): Skeleton {
  const s = sk.scale;
  const lift = spec.lift ?? 0;
  const fwd = sk.fwd;
  const right = sk.right;

  // Legs: hip to ankle, knees bending forward and a touch outward.
  for (const side of [-1, 1] as const) {
    const hip = side < 0 ? sk.lHip : sk.rHip;
    const target = side < 0 ? spec.lFoot : spec.rFoot;
    if (target) _foot.copy(target);
    else
      _foot
        .copy(spec.root)
        .addScaledVector(right, side * 0.11 * s)
        .addScaledVector(UP, BODY.ankle * s + lift);
    _pole.copy(fwd).addScaledVector(right, side * 0.25);
    const knee = side < 0 ? sk.lKnee : sk.rKnee;
    const ankle = side < 0 ? sk.lAnkle : sk.rAnkle;
    solveTwoBone(hip, _foot, BODY.thigh * s, BODY.shin * s, _pole, knee, ankle);
    const toeYaw = (side < 0 ? spec.lToeYaw : spec.rToeYaw) ?? spec.yaw;
    const toe = side < 0 ? sk.lToe : sk.rToe;
    toe.copy(ankle).addScaledVector(yawDir(toeYaw, _tmp), 0.17 * s);
    toe.y = Math.max(0.025, toe.y - 0.05 * s);
  }

  // Arms: shoulder to hand, elbows down, out and a little back.
  for (const side of [-1, 1] as const) {
    const shoulder = side < 0 ? sk.lShoulder : sk.rShoulder;
    const target = side < 0 ? spec.lHand : spec.rHand;
    if (target) _hand.copy(target);
    else
      _hand
        .copy(shoulder)
        .addScaledVector(sk.spineUp, -0.56 * s)
        .addScaledVector(sk.shoulderRight, side * 0.05 * s)
        .addScaledVector(sk.chestFwd, 0.04 * s);
    _pole
      .copy(sk.spineUp)
      .multiplyScalar(-0.6)
      .addScaledVector(sk.shoulderRight, side * 0.6)
      .addScaledVector(sk.chestFwd, -0.35);
    const elbow = side < 0 ? sk.lElbow : sk.rElbow;
    const hand = side < 0 ? sk.lHand : sk.rHand;
    solveTwoBone(shoulder, _hand, BODY.upperArm * s, BODY.forearm * s, _pole, elbow, hand);
  }
  return sk;
}

/** A running (or walking) stride. phase in radians; speed 0 standing to 1 sprinting. */
export function strideFeet(root: Vector3, yaw: number, phase: number, speed: number, scale: number, lFoot: Vector3, rFoot: Vector3): { bob: number } {
  const f = yawDir(yaw, _sf);
  const r = _sr.crossVectors(f, UP).normalize();
  const stride = (0.18 + 0.5 * speed) * scale;
  const lift = (0.05 + 0.22 * speed) * scale;
  const s = Math.sin(phase);
  const c = Math.cos(phase);
  lFoot
    .copy(root)
    .addScaledVector(f, s * stride)
    .addScaledVector(r, -0.1 * scale)
    .addScaledVector(UP, BODY.ankle * scale + Math.max(0, c) * lift);
  rFoot
    .copy(root)
    .addScaledVector(f, -s * stride)
    .addScaledVector(r, 0.1 * scale)
    .addScaledVector(UP, BODY.ankle * scale + Math.max(0, -c) * lift);
  // The body is highest mid-stride, lowest as each foot lands.
  return { bob: Math.abs(Math.cos(phase)) * 0.045 * speed * scale };
}

/** Hands swinging against the legs in a stride. */
export function strideHands(sk: Skeleton, phase: number, speed: number, lHand: Vector3, rHand: Vector3): void {
  const s = Math.sin(phase);
  const swing = (0.12 + 0.3 * speed) * sk.scale;
  const bend = 0.12 + 0.2 * speed;
  for (const side of [-1, 1] as const) {
    const shoulder = side < 0 ? sk.lShoulder : sk.rShoulder;
    const out = side < 0 ? lHand : rHand;
    // The left hand goes forward with the right foot.
    const k = side < 0 ? -s : s;
    out
      .copy(shoulder)
      .addScaledVector(sk.spineUp, -(0.5 - bend * 0.5) * sk.scale)
      .addScaledVector(sk.chestFwd, k * swing + bend * 0.5 * sk.scale)
      .addScaledVector(sk.shoulderRight, side * 0.06 * sk.scale);
  }
}
