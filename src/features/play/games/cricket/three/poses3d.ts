import { Vector3 } from "three";
import type { Shot } from "../shots";
import type { BowlerType } from "../timing";
import { BODY, poseLimbs, poseTrunk, strideFeet, strideHands, type BodySpec, type Skeleton } from "./body3d";
import { UP, catmullRom, clamp, clamp01, g2t, lerp, nlerp, smooth, span, yawDelta, yawDir, yawToward } from "./math3d";

/**
 * How each person on the field moves, as functions of what the game says is
 * happening (the run-up, the ball, the shot). Pure: same input, same pose,
 * no clock of their own. Three.js coordinates throughout (see math3d.ts).
 */

/* ------------------------------------------------------------------ *
 * The batter and the bat
 * ------------------------------------------------------------------ */

/** The batter faces the off side, left shoulder toward the bowler. */
export const BAT_F = new Vector3(-1, 0, 0);
export const BAT_B = new Vector3(0, 0, 1);
export const BATTER_YAW = -Math.PI / 2;
/** The ground point between the batter's feet: just to the leg side of middle, at the pad line. */
export const BATTER_BASE = g2t(-0.24, 0, 0.6);
/** From the grip (between the hands) to the middle of the blade, metres. */
export const SWEET_SPOT = 0.52;
/** From the grip to the toe of the bat. */
export const BAT_TOE = 0.72;
/** From the grip back to the top of the handle. */
export const BAT_TOP = 0.17;

export interface StrokeInput {
  shot: Shot | null;
  /** 0 top of the backlift, 0.5 bat on ball, 1 the end of the follow-through. */
  p: number;
  /** Where the ball went, degrees from straight (positive = off side), when known. */
  angle: number | null;
  /** Where bat meets ball. */
  contact: Vector3;
}

export interface BatterInput {
  /** 0 bat grounded in the stance, 1 at the top of the backlift. */
  backlift: number;
  stroke: StrokeInput | null;
  /** 0..1 into lifting the bat out of the way of a ball left alone. */
  leave: number;
  look: Vector3 | null;
  /**
   * 0..1 into a celebration (a fifty, a hundred, the winning runs): the bat
   * raised high in the top hand, blade to the sky, the other arm up. Kept
   * up while it is 1.
   */
  celebrate?: number;
  /** Seconds, for the wave of the raised bat. */
  t?: number;
}

export interface BatPose {
  /** Between the hands. */
  grip: Vector3;
  /** Unit vector from the grip toward the toe. */
  dir: Vector3;
  /** Unit vector the hitting face looks along. */
  face: Vector3;
}

export interface SpecBuf {
  spec: BodySpec;
  root: Vector3;
  lFoot: Vector3;
  rFoot: Vector3;
  lHand: Vector3;
  rHand: Vector3;
  look: Vector3;
}

export function newSpecBuf(): SpecBuf {
  const root = new Vector3();
  return {
    spec: { root, yaw: 0 },
    root,
    lFoot: new Vector3(),
    rFoot: new Vector3(),
    lHand: new Vector3(),
    rHand: new Vector3(),
    look: new Vector3(),
  };
}

/** Clears a buffer back to "standing at root, facing yaw". */
function reset(buf: SpecBuf, root: Vector3, yaw: number): BodySpec {
  buf.root.copy(root);
  const s = buf.spec;
  s.root = buf.root;
  s.yaw = yaw;
  s.scale = 1;
  s.crouch = 0;
  s.lift = 0;
  s.leanFwd = 0;
  s.leanSide = 0;
  s.twist = 0;
  s.lFoot = undefined;
  s.rFoot = undefined;
  s.lToeYaw = undefined;
  s.rToeYaw = undefined;
  s.lHand = undefined;
  s.rHand = undefined;
  s.look = null;
  s.nod = 0;
  return s;
}

/** The shot's direction on the ground (unit, three.js). */
export function shotDirection(stroke: StrokeInput): Vector3 {
  const high = stroke.contact.y > 1.0;
  const nominal = !stroke.shot || stroke.shot.dir === "straight" ? 0 : stroke.shot.dir === "off" ? (high ? 95 : 48) : high ? -85 : -40;
  const deg = stroke.angle ?? nominal;
  const a = (deg * Math.PI) / 180;
  return new Vector3(-Math.sin(a), 0, Math.cos(a));
}

const STROKE_T = [0, 0.28, 0.5, 0.74, 1];
const _keys = [new Vector3(), new Vector3(), new Vector3(), new Vector3(), new Vector3()];
const _dirs = [new Vector3(), new Vector3(), new Vector3(), new Vector3(), new Vector3()];
const _b = new Vector3();
const _h = new Vector3();
const _v1 = new Vector3();
const _v2 = new Vector3();
const _stanceToe = new Vector3();

/** How far through the swing's keyframes p is: which pair, and how far between them. */
function keySpan(p: number): [number, number] {
  let i = 0;
  while (i < STROKE_T.length - 2 && p > STROKE_T[i + 1]!) i++;
  return [i, smooth((p - STROKE_T[i]!) / (STROKE_T[i + 1]! - STROKE_T[i]!))];
}

/**
 * The batter's whole body and the bat for a moment.
 *
 * The bat follows keyframes: top of the backlift, the downswing, ON THE BALL
 * at p = 0.5 (the middle of the blade placed exactly at the contact point),
 * the extension and the finish. The keys bend with the shot: a vertical bat
 * for a drive, a horizontal one for a pull or a cut, a short angled push for
 * a defence. The body strides at the ball for a drive, rocks back for a short
 * one and turns its chest toward where the ball is going.
 */
export function batterPose(input: BatterInput, buf: SpecBuf, sk: Skeleton, bat: BatPose): void {
  const F = BAT_F;
  const B = BAT_B;
  const stroke = input.stroke;
  const p = stroke ? clamp01(stroke.p) : 0;

  // Shot shape.
  const K = stroke?.contact;
  const S = stroke ? shotDirection(stroke) : B.clone();
  const kind = stroke?.shot?.kind ?? "ground";
  const defend = kind === "defend";
  const v = K ? clamp01((K.y - 0.62) / 0.75) : 0; // 0 vertical bat, 1 horizontal
  _h.crossVectors(UP, S);
  if (_h.lengthSq() < 1e-6) _h.copy(F);
  _h.normalize();
  if (_h.dot(F) < 0) _h.negate();

  // The body moves to the ball: along its front for width, along the pitch for length.
  _b.copy(BATTER_BASE);
  if (K) {
    const along = _v1.subVectors(K, BATTER_BASE).dot(F);
    const lengthwise = _v1.dot(B);
    const shiftF = along < 0.26 ? clamp(along - 0.26, -0.38, 0) : along > 0.46 ? clamp(along - 0.46, 0, 0.42) : 0;
    const shiftB = clamp(lengthwise - clamp(lengthwise, -0.14, 0.14), -0.3, 0.3);
    const w = p <= 0.5 ? smooth(span(p, 0.02, 0.46)) : 1;
    _b.addScaledVector(F, shiftF * w).addScaledVector(B, shiftB * w);
  }

  const spec = reset(buf, _b, BATTER_YAW);
  const into = smooth(span(p, 0, 0.5));
  const out = smooth(span(p, 0.5, 1));
  const drive = stroke ? 1 - v : 0;
  const crouchContact = 0.18 + 0.14 * drive;
  const leanContact = 0.22 + 0.28 * drive;
  const sYaw = Math.atan2(S.x, S.z);
  const twistFinish = defend ? 0.15 : clamp(0.62 * yawDelta(BATTER_YAW, sYaw), -0.4, 1.35);
  if (stroke) {
    spec.crouch = p <= 0.5 ? lerp(0.2, crouchContact, into) : lerp(crouchContact, defend ? crouchContact : 0.12, out);
    spec.leanFwd = p <= 0.5 ? lerp(0.3, leanContact, into) : lerp(leanContact, defend ? leanContact : 0.2, out);
    spec.twist = p <= 0.5 ? lerp(-0.12, 0.05, into) : lerp(0.05, twistFinish, out);
  } else {
    spec.crouch = lerp(0.22, 0.17, input.backlift);
    spec.leanFwd = lerp(0.34, 0.28, input.backlift) - 0.1 * input.leave;
    spec.twist = -0.12 * input.backlift - 0.1 * input.leave;
  }

  // Feet: side-on, shoulder width along the pitch, front toe opened toward the bowler.
  buf.lFoot.copy(_b).addScaledVector(B, 0.21).setY(BODY.ankle);
  buf.rFoot.copy(_b).addScaledVector(B, -0.21).setY(BODY.ankle);
  if (stroke && v < 0.5) {
    // Front-foot stroke: the front foot strides toward the line of the ball.
    _v1.copy(B).multiplyScalar(0.7).addScaledVector(S, 0.3).addScaledVector(F, 0.15).setY(0).normalize();
    const strideLen = (defend ? 0.3 : 0.36) * (1 - v) * smooth(span(p, 0.04, 0.42));
    buf.lFoot.addScaledVector(_v1, strideLen);
  } else if (stroke) {
    // Back-foot stroke: back and across.
    const k = smooth(span(p, 0.04, 0.4));
    buf.rFoot.addScaledVector(B, -0.14 * k).addScaledVector(F, 0.16 * k);
  }
  // A heel lifts as the weight goes through.
  if (stroke && p > 0.55 && !defend) buf.rFoot.y += 0.05 * smooth(span(p, 0.55, 0.85));
  spec.lFoot = buf.lFoot;
  spec.rFoot = buf.rFoot;
  spec.lToeYaw = BATTER_YAW + 0.35 + (stroke ? 0.25 * out : 0);
  spec.rToeYaw = BATTER_YAW + (stroke ? 0.5 * out * (1 - v) : 0);
  if (input.look) {
    buf.look.copy(input.look);
    spec.look = buf.look;
  }
  poseTrunk(spec, sk);

  // The bat.
  const top = _keys[0]!.copy(_b).addScaledVector(UP, 1.3).addScaledVector(F, 0.12).addScaledVector(B, -0.3);
  const topDir = _dirs[0]!.copy(UP).multiplyScalar(0.78).addScaledVector(B, -0.55).addScaledVector(F, 0.12).normalize();
  if (!stroke) {
    // Stance, backlift, or a leave.
    const stanceGrip = _v1.copy(_b).addScaledVector(UP, 0.8).addScaledVector(F, 0.27).addScaledVector(B, -0.03);
    _stanceToe.copy(_b).addScaledVector(F, 0.42).addScaledVector(B, -0.1).setY(0.02);
    const stanceDir = _v2.subVectors(_stanceToe, stanceGrip).normalize();
    const k = smooth(input.backlift);
    bat.grip.copy(stanceGrip).lerp(top, k);
    nlerp(stanceDir, topDir, k, bat.dir);
    bat.face.copy(B).lerp(F, k);
    if (input.leave > 0) {
      const L = smooth(input.leave);
      const leaveGrip = _v1.copy(sk.chest).addScaledVector(UP, 0.42).addScaledVector(B, -0.08).addScaledVector(F, 0.06);
      const leaveDir = _v2.copy(UP).multiplyScalar(0.55).addScaledVector(B, -0.7).addScaledVector(F, -0.12).normalize();
      bat.grip.lerp(leaveGrip, L);
      nlerp(bat.dir, leaveDir, L, bat.dir);
      bat.face.lerp(UP, L * 0.5);
    }
  } else {
    // Keys 1-4 for this shot.
    _keys[1]!.copy(_b).addScaledVector(UP, 1.05).addScaledVector(F, 0.24).addScaledVector(B, -0.18);
    _dirs[1]!.copy(B).multiplyScalar(-0.9).addScaledVector(UP, 0.05).addScaledVector(F, 0.15).normalize();

    const vertical = _v1.copy(UP).negate();
    vertical.addScaledVector(S, defend ? -0.36 : kind === "loft" ? 0.1 : -0.22);
    vertical.normalize();
    const horizontal = _v2.copy(_h).addScaledVector(UP, -0.14).normalize();
    nlerp(vertical, horizontal, v, _dirs[2]!);
    _keys[2]!.copy(K!).addScaledVector(_dirs[2]!, -SWEET_SPOT);
    if (_keys[2]!.y > 1.72) _keys[2]!.y = 1.72; // a bouncer above the head: the bat goes as high as hands go

    if (defend) {
      _keys[3]!.copy(_keys[2]!).addScaledVector(S, 0.05);
      _dirs[3]!.copy(_dirs[2]!);
      _keys[4]!.copy(_keys[3]!);
      _dirs[4]!.copy(_dirs[3]!);
    } else {
      _keys[3]!.copy(_keys[2]!).addScaledVector(S, 0.36).addScaledVector(UP, 0.32 - 0.12 * v);
      _dirs[3]!.copy(S).multiplyScalar(0.7).addScaledVector(UP, 0.3 - 0.2 * v).addScaledVector(_h, 0.15 + 0.3 * v).normalize();
      // Finish: high over the front shoulder for a drive, round the body for a pull or a cut.
      const loftLift = kind === "loft" ? 0.12 : 0;
      _keys[4]!
        .copy(_b)
        .addScaledVector(UP, lerp(1.62 + loftLift, 1.28, v))
        .addScaledVector(F, lerp(0.12, -0.05, v))
        .addScaledVector(S, lerp(0.08, 0.25, v));
      _dirs[4]!
        .copy(UP)
        .multiplyScalar(lerp(0.7 + loftLift, 0.35, v))
        .addScaledVector(F, lerp(-0.5, -0.85, v))
        .addScaledVector(S, lerp(-0.25, -0.2, v))
        .normalize();
    }
    catmullRom(_keys, STROKE_T, p, bat.grip);
    const [i, u] = keySpan(p);
    nlerp(_dirs[i]!, _dirs[i + 1]!, u, bat.dir);
    // The face looks down the pitch in the backlift and along the shot at the ball.
    bat.face.copy(F).lerp(S, smooth(span(p, 0.15, 0.5)));
  }
  // The face is square to the blade.
  bat.face.addScaledVector(bat.dir, -bat.face.dot(bat.dir));
  if (bat.face.lengthSq() < 1e-8) bat.face.copy(F);
  bat.face.normalize();

  // Hands on the handle: the left (top) hand above the right.
  buf.lHand.copy(bat.grip).addScaledVector(bat.dir, -0.05);
  buf.rHand.copy(bat.grip).addScaledVector(bat.dir, 0.075);

  // A celebration: the bat raised in the top hand, blade to the sky and waved a little, the other arm up too.
  const c = smooth(Math.max(0, Math.min(1, input.celebrate ?? 0)));
  if (c > 0) {
    const wave = Math.sin((input.t ?? 0) * 3.2) * 0.12;
    _h.copy(sk.lShoulder).addScaledVector(UP, 0.62 * (spec.scale ?? 1)).addScaledVector(S, -0.05).addScaledVector(F, 0.08);
    bat.grip.lerp(_h, c);
    _v1.copy(UP).addScaledVector(S, wave - 0.1).addScaledVector(F, 0.15).normalize();
    // Grip to toe points up: the blade above the hand.
    nlerp(bat.dir, _v1, c, bat.dir);
    bat.face.lerp(F, c).addScaledVector(bat.dir, -bat.face.dot(bat.dir));
    if (bat.face.lengthSq() < 1e-8) bat.face.copy(F);
    bat.face.normalize();
    buf.lHand.copy(bat.grip).addScaledVector(bat.dir, -0.04);
    _v2.copy(sk.rShoulder).addScaledVector(UP, (0.55 - wave * 0.4) * (spec.scale ?? 1)).addScaledVector(S, 0.18);
    buf.rHand.lerp(_v2, c);
    spec.nod = -0.3 * c;
  }
  spec.lHand = buf.lHand;
  spec.rHand = buf.rHand;
  stayInReach(spec, sk, buf);
  poseLimbs(spec, sk);
}


const _ex = new Vector3();
const _best = new Vector3();

/**
 * Keeps hands that must hold something (a bat handle, the ball at release)
 * within reach: where a hand target is further from its shoulder than an arm
 * reaches, the body steps toward it, feet and all, and rises onto its toes
 * for a target overhead. A few passes, because moving the body moves the
 * shoulders. Call after poseTrunk, with spec.lHand and spec.rHand set.
 */
function stayInReach(spec: BodySpec, sk: Skeleton, buf: SpecBuf): void {
  const reach = (BODY.upperArm + BODY.forearm) * (spec.scale ?? 1) * 0.99;
  for (let pass = 0; pass < 4; pass++) {
    _best.set(0, 0, 0);
    let worst = 0;
    for (const side of [-1, 1] as const) {
      const target = side < 0 ? spec.lHand : spec.rHand;
      if (!target) continue;
      const shoulder = side < 0 ? sk.lShoulder : sk.rShoulder;
      _ex.subVectors(target, shoulder);
      const over = _ex.length() - reach;
      if (over > worst) {
        worst = over;
        _best.copy(_ex).setLength(over);
      }
    }
    if (worst <= 1e-4) return;
    const up = Math.max(0, Math.min(0.22 - (spec.lift ?? 0), _best.y));
    // A target down by the feet (a yorker): bend the knees and lean over it.
    const down = Math.max(0, -_best.y);
    if (down > 0) {
      spec.crouch = Math.min(1, (spec.crouch ?? 0) + down * 1.7);
      spec.leanFwd = (spec.leanFwd ?? 0) + down * 0.9;
    }
    _best.y = 0;
    if (_best.lengthSq() > 0.6 * 0.6) _best.setLength(0.6);
    buf.root.add(_best);
    if (spec.lFoot) spec.lFoot.add(_best);
    if (spec.rFoot) spec.rFoot.add(_best);
    spec.lift = (spec.lift ?? 0) + up;
    poseTrunk(spec, sk);
  }
}

/** The middle of the blade, for a bat pose. */
export function sweetSpot(bat: BatPose, out: Vector3 = new Vector3()): Vector3 {
  return out.copy(bat.grip).addScaledVector(bat.dir, SWEET_SPOT);
}

/* ------------------------------------------------------------------ *
 * The bowler
 * ------------------------------------------------------------------ */

/** Where the ball leaves the hand (three.js); matches RELEASE in CricketPro. */
export const RELEASE_T = g2t(-0.25, 2.25, 20.12 - 0.6);
export const BOWLER_SCALE = 1.08;
const RUN_FROM = new Vector3(-0.62, 0, 33);
const RELEASE_ROOT = new Vector3(RELEASE_T.x - 0.32, 0, RELEASE_T.z + 0.05);

/** Where the bowler is during the run-up (r 0..1) and follow-through (1..1.9). */
/**
 * Each type of bowler's approach (21 December 2026: "realistic bowling
 * animations"): a quick's long run from 13 m, a medium-pacer's shorter one,
 * a spinner's few walking steps. How far back he starts, how many strides
 * he takes, and how high he leaps into the delivery stride.
 */
export const APPROACH: Record<BowlerType, { share: number; strides: number; pace: number; leap: number }> = {
  pace: { share: 1, strides: 30, pace: 1, leap: 0.24 },
  medium: { share: 0.66, strides: 23, pace: 0.82, leap: 0.15 },
  spin: { share: 0.32, strides: 13, pace: 0.55, leap: 0.05 },
};

export function bowlerRoot(r: number, out: Vector3 = new Vector3(), style: BowlerType = "pace"): Vector3 {
  if (r <= 1) {
    const k = clamp01(r);
    const share = APPROACH[style].share;
    const fromX = lerp(RELEASE_ROOT.x, RUN_FROM.x, share);
    const fromZ = lerp(RELEASE_ROOT.z, RUN_FROM.z, share);
    return out.set(lerp(fromX, RELEASE_ROOT.x, smooth(k)), 0, lerp(fromZ, RELEASE_ROOT.z, k));
  }
  const k = clamp01((r - 1) / 0.9);
  const ease = 1 - (1 - k) * (1 - k);
  return out.set(RELEASE_ROOT.x - 1.15 * ease, 0, RELEASE_ROOT.z - 2.7 * ease);
}

export interface BowlerInput {
  /** 0..1 run-up, 1 release, up to 1.9 follow-through; past that he is walking back. */
  r: number;
  /** Seconds since the follow-through ended (walking back to the mark). */
  walkBack: number;
  /** A wicket: arms up. */
  celebrate: number;
  t: number;
  /** His type: how long his run-up is and how he gets into the delivery stride (a quick without). */
  style?: BowlerType;
}

const _arm = new Vector3();
const _f = new Vector3();
const _r = new Vector3();

/**
 * Both arms up, punching the air (0..1 how far into it): the fielders, the
 * keeper and the slip after a wicket (20 December 2026: "player
 * celebrations"). Lerps the hands already placed toward the cheer.
 */
function cheerHands(sk: Skeleton, buf: SpecBuf, c: number, t: number, seed: number): void {
  if (c <= 0) return;
  const pump = Math.sin(t * 9 + seed * 1.9) * 0.07;
  buf.lHand.lerp(_arm.copy(sk.lShoulder).addScaledVector(UP, 0.58 + pump).addScaledVector(sk.shoulderRight, -0.14), c);
  buf.rHand.lerp(_arm.copy(sk.rShoulder).addScaledVector(UP, 0.58 - pump).addScaledVector(sk.shoulderRight, 0.14), c);
}

/** A little jump now and then while celebrating, metres off the ground. */
function cheerHop(c: number, t: number, seed: number): number {
  if (c <= 0) return 0;
  const h = Math.max(0, Math.sin(t * 6.5 + seed * 2.3));
  return h * h * 0.15 * c;
}

/**
 * Run in, gather, bound, the windmill of the bowling arm over the top to
 * release the ball at exactly RELEASE_T at r = 1, then the follow-through off
 * the pitch. Writes where the ball is while he still holds it into ballOut.
 */
export function bowlerPose(input: BowlerInput, buf: SpecBuf, sk: Skeleton, ballOut: Vector3): void {
  const r = input.r;
  const style = input.style ?? "pace";
  const run = APPROACH[style];
  const root = r < 1.9 ? bowlerRoot(r, _v1, style) : bowlerRoot(1.9, _v1, style);
  let yaw = Math.PI; // facing the batter
  if (r >= 1.9 && input.walkBack > 0) {
    // Walking back to the mark, facing back up the ground.
    const w = input.walkBack;
    const turn = smooth(span(w, 0, 0.8));
    yaw = Math.PI - Math.PI * turn;
    root.z += Math.max(0, w - 0.5) * 1.3;
    root.x -= Math.min(0.6, Math.max(0, w - 0.5) * 0.25);
  }
  const spec = reset(buf, root, yaw);
  spec.scale = BOWLER_SCALE;
  const s = BOWLER_SCALE;
  yawDir(yaw, _f);
  _r.crossVectors(_f, UP).normalize();
  spec.look = null;

  if (r < 0.8) {
    // The run-up: a stride from the distance covered, building speed (a spinner walks in).
    const speed = (0.55 + 0.45 * r) * run.pace;
    const phase = r * run.strides;
    const { bob } = strideFeet(root, yaw, phase, speed, s, buf.lFoot, buf.rFoot);
    spec.lift = bob;
    spec.lFoot = buf.lFoot;
    spec.rFoot = buf.rFoot;
    spec.leanFwd = 0.12 + 0.1 * speed;
    poseTrunk(spec, sk);
    strideHands(sk, phase, speed, buf.lHand, buf.rHand);
    // The ball is held near the chest for the last few strides.
    const carry = smooth(span(r, 0.55, 0.8));
    buf.rHand.lerp(_arm.copy(sk.chest).addScaledVector(sk.chestFwd, 0.22).addScaledVector(sk.spineUp, -0.12), carry);
    spec.lHand = buf.lHand;
    spec.rHand = buf.rHand;
    poseLimbs(spec, sk);
    ballOut.copy(sk.rHand).addScaledVector(sk.chestFwd, 0.03);
    return;
  }

  if (r <= 1.0) {
    // Gather and bound (0.8-0.9), then land and deliver (0.9-1.0).
    const bound = span(r, 0.8, 0.9);
    const land = span(r, 0.9, 1.0);
    spec.lift = Math.sin(Math.PI * bound) * run.leap * (r < 0.9 ? 1 : 0);
    spec.leanFwd = lerp(0.18, -0.08, bound) + 0.32 * smooth(land);
    spec.leanSide = 0.24 * smooth(span(r, 0.88, 1.0));
    spec.twist = lerp(0, -0.55, smooth(bound)) + 0.75 * smooth(land);
    // Feet: tucked in the bound, then a long stride with the front foot braced at the crease.
    buf.lFoot.copy(root).addScaledVector(_r, -0.12 * s).addScaledVector(_f, lerp(0.1, 0.62, smooth(land)) * s);
    // The tuck in the bound goes with the leap: a quick gets well off the ground, a spinner barely.
    const tuck = run.leap / APPROACH.pace.leap;
    buf.lFoot.y = BODY.ankle * s + (r < 0.9 ? 0.2 * tuck * Math.sin(Math.PI * bound) + spec.lift : 0.1 * (1 - smooth(land)));
    buf.rFoot.copy(root).addScaledVector(_r, 0.12 * s).addScaledVector(_f, lerp(-0.1, -0.5, smooth(land)) * s);
    buf.rFoot.y = BODY.ankle * s + (r < 0.9 ? 0.32 * tuck * Math.sin(Math.PI * bound) + spec.lift : 0.04);
    spec.lFoot = buf.lFoot;
    spec.rFoot = buf.rFoot;
    spec.lToeYaw = yaw;
    spec.rToeYaw = yaw - 0.9 * smooth(land);
    poseTrunk(spec, sk);
    // Front arm: reaches high toward the batter, then pulls down as the bowling arm comes over.
    const reach = smooth(span(r, 0.8, 0.9)) * (1 - smooth(span(r, 0.95, 1.0)));
    buf.lHand
      .copy(sk.lShoulder)
      .addScaledVector(UP, lerp(-0.45, 0.58, reach) * s)
      .addScaledVector(sk.chestFwd, lerp(0.2, 0.25, reach) * s)
      .addScaledVector(sk.shoulderRight, -0.05 * s);
    // Bowling arm: a windmill from down by the side, back, over the top.
    const psi = lerp(0.6, 3.5, smooth(span(r, 0.8, 1.0)));
    const armLen = (BODY.upperArm + BODY.forearm) * s * 0.98;
    buf.rHand
      .copy(sk.rShoulder)
      .addScaledVector(UP, -Math.cos(psi) * armLen)
      .addScaledVector(_f, -Math.sin(psi) * armLen);
    // Arrive exactly at the release point.
    const atRelease = smooth(span(r, 0.93, 1.0));
    buf.rHand.lerp(RELEASE_T, atRelease);
    spec.lHand = undefined;
    spec.rHand = buf.rHand;
    if (atRelease > 0) stayInReach(spec, sk, buf);
    spec.lHand = buf.lHand;
    poseLimbs(spec, sk);
    if (r >= 1) ballOut.copy(RELEASE_T);
    else ballOut.copy(sk.rHand);
    return;
  }

  // Follow-through, then (if it was a wicket) the celebration, then the walk back.
  const k = span(r, 1, 1.9);
  const done = r >= 1.9;
  if (!done || input.walkBack <= 0.5) {
    const speed = 0.7 * (1 - k) + 0.15;
    const phase = 30 + k * 9;
    const { bob } = strideFeet(root, yaw, phase, speed, s, buf.lFoot, buf.rFoot);
    spec.lift = bob;
    spec.lFoot = buf.lFoot;
    spec.rFoot = buf.rFoot;
    spec.leanFwd = lerp(0.55, 0.12, smooth(k));
    spec.twist = lerp(0.75, 0.1, smooth(k));
    spec.leanSide = lerp(0.2, 0, smooth(k));
    poseTrunk(spec, sk);
    strideHands(sk, phase, speed * 0.6, buf.lHand, buf.rHand);
    // The bowling arm finishes across the body.
    const across = 1 - smooth(span(k, 0.15, 0.6));
    buf.rHand.lerp(_arm.copy(sk.lHip).addScaledVector(sk.chestFwd, 0.25 * s), across);
  } else {
    const walk = input.walkBack - 0.5;
    const phase = walk * 7;
    const { bob } = strideFeet(root, yaw, phase, 0.2, s, buf.lFoot, buf.rFoot);
    spec.lift = bob;
    spec.lFoot = buf.lFoot;
    spec.rFoot = buf.rFoot;
    spec.leanFwd = 0.05;
    poseTrunk(spec, sk);
    strideHands(sk, phase, 0.15, buf.lHand, buf.rHand);
  }
  if (input.celebrate > 0) {
    const c = smooth(input.celebrate);
    const pump = Math.sin(input.t * 9) * 0.06;
    buf.lHand.lerp(_arm.copy(sk.lShoulder).addScaledVector(UP, (0.6 + pump) * s).addScaledVector(sk.shoulderRight, -0.12), c);
    buf.rHand.lerp(_arm.copy(sk.rShoulder).addScaledVector(UP, (0.6 - pump) * s).addScaledVector(sk.shoulderRight, 0.12), c);
    spec.nod = -0.35 * c;
  }
  spec.lHand = buf.lHand;
  spec.rHand = buf.rHand;
  poseLimbs(spec, sk);
  ballOut.copy(sk.rHand);
}

/* ------------------------------------------------------------------ *
 * The field
 * ------------------------------------------------------------------ */

/**
 * The fielders, in game metres [x, z]: the same places the corner radar
 * shows (AERIAL_FIELDERS in broadcast.ts). The last one is the keeper.
 */
export const FIELD_GAME: ReadonlyArray<readonly [number, number]> = [
  [22, 2],
  [24, 18],
  [10, 40],
  [-10, 42],
  [-25, 20],
  [-22, 1],
  [-24, -24],
  [26, -22],
  [0.3, -2],
];
/** One slip, beside the keeper, in game metres. */
export const SLIP_GAME: readonly [number, number] = [1.35, -3.4];

const BATTER_LOOK = new Vector3(0, 1, 0.7);

export interface FielderInput {
  base: Vector3;
  /** 0..1: walking in with the bowler. */
  walkIn: number;
  /** Distance walked so far, for the stride. */
  walked: number;
  /** 0..1 crouched ready as the ball is bowled. */
  ready: number;
  look: Vector3 | null;
  t: number;
  /** Stable per-fielder number for small differences. */
  seed: number;
  /** 0..1: celebrating a wicket, arms up. */
  celebrate?: number;
}

/** A fielder: walks in as the bowler runs in, crouches ready at the delivery, watches the ball; arms up for a wicket. */
export function fielderPose(input: FielderInput, buf: SpecBuf, sk: Skeleton): void {
  const yaw0 = yawToward(input.base, BATTER_LOOK);
  const towards = _v1.subVectors(BATTER_LOOK, input.base).setY(0).normalize();
  const root = _v2.copy(input.base).addScaledVector(towards, 2.2 * input.walkIn);
  const spec = reset(buf, root, yaw0);
  const c = smooth(clamp01(input.celebrate ?? 0));
  const moving = input.walkIn > 0.02 && input.walkIn < 0.98 && input.ready < 0.5 && c < 0.1;
  if (moving) {
    const phase = input.walked * 2.6;
    const { bob } = strideFeet(root, yaw0, phase, 0.12, 1, buf.lFoot, buf.rFoot);
    spec.lift = bob;
    spec.lFoot = buf.lFoot;
    spec.rFoot = buf.rFoot;
  } else {
    // Feet apart, weight forward.
    const r = _r.crossVectors(yawDir(yaw0, _f), UP).normalize();
    const wide = 0.14 + 0.1 * input.ready;
    buf.lFoot.copy(root).addScaledVector(r, -wide).setY(BODY.ankle);
    buf.rFoot.copy(root).addScaledVector(r, wide).setY(BODY.ankle);
    spec.lFoot = buf.lFoot;
    spec.rFoot = buf.rFoot;
    spec.lToeYaw = yaw0 - 0.2;
    spec.rToeYaw = yaw0 + 0.2;
  }
  spec.crouch = lerp(0.08 + 0.3 * input.ready, 0.02, c);
  spec.leanFwd = lerp(0.06 + 0.32 * input.ready, -0.04, c);
  if (c > 0) {
    spec.lift = cheerHop(c, input.t, input.seed);
    // In the air, the feet go with him.
    if (spec.lift > 0.005) {
      spec.lFoot = undefined;
      spec.rFoot = undefined;
    }
  }
  if (input.look) {
    buf.look.copy(input.look);
    spec.look = buf.look;
  }
  poseTrunk(spec, sk);
  if (moving) strideHands(sk, input.walked * 2.6, 0.1, buf.lHand, buf.rHand);
  else {
    // Hands ready in front, a little apart; idle sway so nobody is a statue.
    const sway = Math.sin(input.t * 1.3 + input.seed * 2.1) * 0.02;
    for (const side of [-1, 1] as const) {
      const hand = side < 0 ? buf.lHand : buf.rHand;
      const shoulder = side < 0 ? sk.lShoulder : sk.rShoulder;
      hand
        .copy(shoulder)
        .addScaledVector(sk.spineUp, -lerp(0.5, 0.36, input.ready))
        .addScaledVector(sk.chestFwd, lerp(0.08, 0.3, input.ready) + sway)
        .addScaledVector(sk.shoulderRight, side * -0.04);
    }
  }
  cheerHands(sk, buf, c, input.t, input.seed);
  spec.lHand = buf.lHand;
  spec.rHand = buf.rHand;
  poseLimbs(spec, sk);
}

export interface KeeperInput {
  base: Vector3;
  /** 0 squatting, 1 risen to take the ball. */
  rise: number;
  /** The ball when it is coming to him, else null. */
  ball: Vector3 | null;
  look: Vector3 | null;
  /** 0..1: up on his feet, gloves in the air, for a wicket. */
  celebrate?: number;
  t?: number;
}

/** The wicketkeeper: squats behind the stumps, rises with the ball and takes it in his gloves. */
export function keeperPose(input: KeeperInput, buf: SpecBuf, sk: Skeleton): void {
  const spec = reset(buf, input.base, 0);
  const r = _r.crossVectors(yawDir(0, _f), UP).normalize();
  const c = smooth(clamp01(input.celebrate ?? 0));
  spec.crouch = lerp(lerp(0.92, 0.42, input.rise), 0.04, c);
  spec.leanFwd = lerp(lerp(0.42, 0.28, input.rise), 0, c);
  buf.lFoot.copy(input.base).addScaledVector(r, -0.27).setY(BODY.ankle);
  buf.rFoot.copy(input.base).addScaledVector(r, 0.27).setY(BODY.ankle);
  spec.lFoot = buf.lFoot;
  spec.rFoot = buf.rFoot;
  spec.lToeYaw = -0.4;
  spec.rToeYaw = 0.4;
  if (input.look) {
    buf.look.copy(input.look);
    spec.look = buf.look;
  }
  poseTrunk(spec, sk);
  // Gloves together in front, open toward the bowler; reaching for the ball when it is near.
  const ready = _v1.copy(sk.chest).addScaledVector(sk.chestFwd, 0.38).addScaledVector(UP, lerp(-0.62, -0.35, input.rise));
  if (input.ball) {
    const d = input.ball.distanceTo(ready);
    const reach = d < 2.2 ? smooth(1 - d / 2.2) : 0;
    ready.lerp(input.ball, reach);
  }
  buf.lHand.copy(ready).addScaledVector(r, -0.07);
  buf.rHand.copy(ready).addScaledVector(r, 0.07);
  cheerHands(sk, buf, c, input.t ?? 0, 7);
  spec.lHand = buf.lHand;
  spec.rHand = buf.rHand;
  poseLimbs(spec, sk);
}

/** A slip fielder: crouched, hands cupped low and ready; up with his arms raised for a wicket. */
export function slipPose(base: Vector3, ready: number, look: Vector3 | null, buf: SpecBuf, sk: Skeleton, celebrate = 0, t = 0): void {
  const yaw = lerp(0, yawToward(base, BATTER_LOOK), 0.3);
  const spec = reset(buf, base, yaw);
  const r = _r.crossVectors(yawDir(yaw, _f), UP).normalize();
  const c = smooth(clamp01(celebrate));
  spec.crouch = lerp(lerp(0.42, 0.55, ready), 0.03, c);
  spec.leanFwd = lerp(lerp(0.42, 0.55, ready), 0, c);
  buf.lFoot.copy(base).addScaledVector(r, -0.24).setY(BODY.ankle);
  buf.rFoot.copy(base).addScaledVector(r, 0.24).setY(BODY.ankle);
  spec.lFoot = buf.lFoot;
  spec.rFoot = buf.rFoot;
  if (look) {
    buf.look.copy(look);
    spec.look = buf.look;
  }
  poseTrunk(spec, sk);
  const cup = _v1.copy(sk.chest).addScaledVector(sk.chestFwd, 0.32).addScaledVector(UP, -0.5);
  buf.lHand.copy(cup).addScaledVector(r, -0.08);
  buf.rHand.copy(cup).addScaledVector(r, 0.08);
  cheerHands(sk, buf, c, t, 9);
  spec.lHand = buf.lHand;
  spec.rHand = buf.rHand;
  poseLimbs(spec, sk);
}

export type UmpireSignal = "none" | "out" | "four" | "six" | "wide";

/** The umpire at the bowler's end: bends with the delivery, signals the result. */
export function umpirePose(base: Vector3, bend: number, signal: UmpireSignal, signalAge: number, t: number, buf: SpecBuf, sk: Skeleton): void {
  const spec = reset(buf, base, Math.PI);
  spec.crouch = 0.06 + 0.12 * bend;
  spec.leanFwd = 0.04 + 0.3 * bend;
  const r = _r.crossVectors(yawDir(Math.PI, _f), UP).normalize();
  buf.lFoot.copy(base).addScaledVector(r, -0.15).setY(BODY.ankle);
  buf.rFoot.copy(base).addScaledVector(r, 0.15).setY(BODY.ankle);
  spec.lFoot = buf.lFoot;
  spec.rFoot = buf.rFoot;
  poseTrunk(spec, sk);
  const k = signal === "none" ? 0 : smooth(span(signalAge, 0, 0.35));
  // Default: hands on the knees as he bends, clasped in front when upright.
  const clasp = _v1.copy(sk.pelvis).addScaledVector(sk.chestFwd, 0.16).addScaledVector(UP, lerp(0.02, -0.3, bend));
  buf.lHand.copy(clasp).addScaledVector(sk.shoulderRight, lerp(-0.04, -0.17, bend));
  buf.rHand.copy(clasp).addScaledVector(sk.shoulderRight, lerp(0.04, 0.17, bend));
  const len = BODY.upperArm + BODY.forearm;
  if (k > 0) {
    if (signal === "out") {
      _v2.copy(sk.rShoulder).addScaledVector(UP, len * 0.98).addScaledVector(sk.chestFwd, 0.06);
      buf.rHand.lerp(_v2, k);
    } else if (signal === "six") {
      _v2.copy(sk.lShoulder).addScaledVector(UP, len * 0.97).addScaledVector(sk.shoulderRight, -0.06);
      buf.lHand.lerp(_v2, k);
      _v2.copy(sk.rShoulder).addScaledVector(UP, len * 0.97).addScaledVector(sk.shoulderRight, 0.06);
      buf.rHand.lerp(_v2, k);
    } else if (signal === "wide") {
      _v2.copy(sk.lShoulder).addScaledVector(sk.shoulderRight, -len * 0.97);
      buf.lHand.lerp(_v2, k);
      _v2.copy(sk.rShoulder).addScaledVector(sk.shoulderRight, len * 0.97);
      buf.rHand.lerp(_v2, k);
    } else if (signal === "four") {
      // The arm waved across the body, at chest height.
      const w = Math.sin(t * 9);
      _v2
        .copy(sk.rShoulder)
        .addScaledVector(sk.chestFwd, len * 0.75)
        .addScaledVector(sk.shoulderRight, w * len * 0.55)
        .addScaledVector(UP, -0.1);
      buf.rHand.lerp(_v2, k);
    }
  }
  spec.lHand = buf.lHand;
  spec.rHand = buf.rHand;
  poseLimbs(spec, sk);
}

/** The non-striker: backs up as the bowler runs in, bat in the right hand. Returns the bat. */
/**
 * The non-striker: backs up as the ball is bowled, walks back between balls.
 * `clap` (0..1): his partner has reached a fifty or a hundred, or hit the
 * winning runs, and he applauds him, bat raised, glove patting the handle.
 */
export function nonStrikerPose(base: Vector3, backUp: number, walked: number, buf: SpecBuf, sk: Skeleton, bat: BatPose, clap = 0, t = 0): void {
  const yaw = Math.PI;
  const root = _v1.copy(base).setZ(base.z - 1.5 * backUp);
  const spec = reset(buf, root, yaw);
  const moving = backUp > 0.03 && backUp < 0.97;
  if (moving) {
    const { bob } = strideFeet(root, yaw, walked * 2.8, 0.15, 1, buf.lFoot, buf.rFoot);
    spec.lift = bob;
    spec.lFoot = buf.lFoot;
    spec.rFoot = buf.rFoot;
  }
  spec.leanFwd = 0.12;
  poseTrunk(spec, sk);
  // The bat carried, toe trailing on the ground ahead and to his right.
  buf.rHand.copy(sk.rShoulder).addScaledVector(UP, -0.55).addScaledVector(sk.chestFwd, 0.12);
  buf.lHand.copy(sk.lShoulder).addScaledVector(UP, -0.55).addScaledVector(sk.chestFwd, 0.04);
  const c = smooth(clamp01(clap));
  if (c > 0) {
    // Bat up in front of him in the right hand; the left glove pats the handle.
    const pat = Math.max(0, Math.sin(t * 12)) * 0.07;
    buf.rHand.lerp(_arm.copy(sk.rShoulder).addScaledVector(UP, 0.08).addScaledVector(sk.chestFwd, 0.3), c);
    buf.lHand.lerp(_arm.copy(sk.chest).addScaledVector(UP, 0.1).addScaledVector(sk.chestFwd, 0.3 + pat).addScaledVector(sk.shoulderRight, 0.08), c);
  }
  spec.lHand = buf.lHand;
  spec.rHand = buf.rHand;
  poseLimbs(spec, sk);
  bat.grip.copy(sk.rHand);
  _v2.copy(sk.rHand).addScaledVector(sk.chestFwd, 0.42).addScaledVector(sk.shoulderRight, 0.12).setY(0.02);
  bat.dir.subVectors(_v2, bat.grip).normalize();
  if (c > 0) bat.dir.lerp(_v2.copy(UP).addScaledVector(sk.chestFwd, 0.25).normalize(), c).normalize();
  bat.face.copy(sk.chestFwd).addScaledVector(bat.dir, -sk.chestFwd.dot(bat.dir)).normalize();
}

/**
 * Someone running: a batter between the wickets (with the bat) or a fielder
 * chasing. Returns nothing; for a batter, fills bat.
 */
export function runnerPose(
  root: Vector3,
  yaw: number,
  phase: number,
  speed: number,
  look: Vector3 | null,
  buf: SpecBuf,
  sk: Skeleton,
  bat: BatPose | null
): void {
  const spec = reset(buf, root, yaw);
  const { bob } = strideFeet(root, yaw, phase, speed, 1, buf.lFoot, buf.rFoot);
  spec.lift = bob;
  spec.lFoot = buf.lFoot;
  spec.rFoot = buf.rFoot;
  spec.leanFwd = 0.08 + 0.2 * speed;
  if (look) {
    buf.look.copy(look);
    spec.look = buf.look;
  }
  poseTrunk(spec, sk);
  strideHands(sk, phase, speed, buf.lHand, buf.rHand);
  spec.lHand = buf.lHand;
  spec.rHand = buf.rHand;
  poseLimbs(spec, sk);
  if (bat) {
    // Bat in the right hand, held out ahead, toe down, ready to ground it at the crease.
    bat.grip.copy(sk.rHand);
    bat.dir.copy(sk.chestFwd).multiplyScalar(0.75).addScaledVector(UP, -0.65).normalize();
    bat.face.copy(sk.shoulderRight).addScaledVector(bat.dir, -sk.shoulderRight.dot(bat.dir)).normalize();
  }
}

/**
 * How a chase ends: a catch taken standing, a diving catch at full stretch
 * (28 December 2026: when the catch is a long way from where he started), a
 * dive at the rope, a ball watched over the rope, or a ball stopped.
 */
export type CatchStyle = "catch" | "divecatch" | "dive" | "watch" | "stop";

/** Further than this to run for a catch, and he takes it diving (metres). */
export const DIVE_CATCH_M = 9;

/** A fielder at the end of a chase: takes the catch, dives at the rope, or watches it sail over. */
export function chaseEndPose(root: Vector3, yaw: number, style: CatchStyle, k: number, ball: Vector3, buf: SpecBuf, sk: Skeleton): void {
  const spec = reset(buf, root, yaw);
  const r = _r.crossVectors(yawDir(yaw, _f), UP).normalize();
  buf.lFoot.copy(root).addScaledVector(r, -0.16).setY(BODY.ankle);
  buf.rFoot.copy(root).addScaledVector(r, 0.16).setY(BODY.ankle);
  spec.lFoot = buf.lFoot;
  spec.rFoot = buf.rFoot;
  buf.look.copy(ball);
  spec.look = buf.look;
  if (style === "dive") {
    const d = smooth(k);
    spec.lift = 0.25 * Math.sin(Math.PI * Math.min(1, d * 1.2)) + 0.1 * d;
    spec.leanFwd = 1.25 * d;
    spec.crouch = 0.2 * (1 - d);
    yawDir(yaw, _f);
    buf.lFoot.addScaledVector(_f, -0.6 * d).setY(BODY.ankle + 0.5 * d);
    buf.rFoot.addScaledVector(_f, -0.75 * d).setY(BODY.ankle + 0.45 * d);
  } else if (style === "divecatch") {
    // Launched forward, body flat out, coming down low as the ball goes into his hands just off the grass.
    const d = smooth(k);
    spec.lift = 0.25 * Math.sin(Math.PI * Math.min(1, d * 1.1)) - 0.36 * d;
    spec.leanFwd = 1.42 * d;
    spec.crouch = 0.25 * (1 - d);
    yawDir(yaw, _f);
    buf.lFoot.addScaledVector(_f, -0.75 * d).setY(BODY.ankle + 0.32 * d);
    buf.rFoot.addScaledVector(_f, -0.9 * d).setY(BODY.ankle + 0.28 * d);
  } else if (style === "catch") {
    spec.leanFwd = -0.12 * smooth(k);
    spec.crouch = 0.12;
  } else if (style === "stop") {
    spec.crouch = 0.35;
    spec.leanFwd = 0.5;
  }
  poseTrunk(spec, sk);
  if (style === "catch") {
    // Hands cupped at the ball, which is coming down into them.
    const cup = _v1.copy(sk.chest).addScaledVector(sk.chestFwd, 0.3).addScaledVector(UP, 0.12);
    cup.lerp(ball, 0.5 * smooth(k));
    buf.lHand.copy(cup).addScaledVector(r, -0.07);
    buf.rHand.copy(cup).addScaledVector(r, 0.07);
  } else if (style === "divecatch") {
    // Both hands out in front at full stretch, closing on the ball.
    const cup = _v1.copy(sk.chest).addScaledVector(sk.chestFwd, 0.62);
    cup.lerp(ball, 0.85 * smooth(k));
    buf.lHand.copy(cup).addScaledVector(r, -0.06);
    buf.rHand.copy(cup).addScaledVector(r, 0.06);
  } else if (style === "dive") {
    buf.lHand.copy(sk.lShoulder).addScaledVector(sk.chestFwd, 0.6).addScaledVector(r, -0.05);
    buf.rHand.copy(sk.rShoulder).addScaledVector(sk.chestFwd, 0.62).addScaledVector(r, 0.15);
  } else if (style === "stop") {
    buf.lHand.copy(sk.chest).addScaledVector(sk.chestFwd, 0.45).addScaledVector(UP, -0.75).addScaledVector(r, -0.06);
    buf.rHand.copy(sk.chest).addScaledVector(sk.chestFwd, 0.45).addScaledVector(UP, -0.75).addScaledVector(r, 0.06);
  } else {
    // Watching it go: hands on the head.
    buf.lHand.copy(sk.head).addScaledVector(r, -0.12).addScaledVector(UP, 0.08);
    buf.rHand.copy(sk.head).addScaledVector(r, 0.12).addScaledVector(UP, 0.08);
  }
  spec.lHand = buf.lHand;
  spec.rHand = buf.rHand;
  poseLimbs(spec, sk);
}

/**
 * The throw back to the keeper (28 December 2026): side-on to the target, the
 * throwing arm back behind the head, then over the top. `arm` 0..1 is the arm
 * coming over (let go at 1); `follow` 0..1 is the follow-through after it.
 * Returns where the ball is in his hand until he lets it go.
 */
export function throwPose(root: Vector3, yaw: number, arm: number, follow: number, look: Vector3, buf: SpecBuf, sk: Skeleton, hand: Vector3): void {
  const spec = reset(buf, root, yaw);
  const f = yawDir(yaw, _f);
  const r = _r.crossVectors(f, UP).normalize();
  const a = smooth(clamp01(arm));
  const fo = smooth(clamp01(follow));
  // Front foot toward the target, back foot behind; the body rocks through onto the front foot.
  buf.lFoot.copy(root).addScaledVector(f, 0.42 * (0.4 + 0.6 * a)).addScaledVector(r, -0.1).setY(BODY.ankle);
  buf.rFoot.copy(root).addScaledVector(f, -0.38).addScaledVector(r, 0.12).setY(BODY.ankle + 0.06 * fo);
  spec.lFoot = buf.lFoot;
  spec.rFoot = buf.rFoot;
  spec.twist = lerp(-0.9, 0.45, a) + 0.15 * fo;
  spec.leanFwd = lerp(-0.12, 0.35, a) + 0.25 * fo;
  spec.crouch = 0.12;
  buf.look.copy(look);
  spec.look = buf.look;
  poseTrunk(spec, sk);
  // The throwing hand: back and high behind the shoulder, over the top, then down and across.
  const back = _v1.copy(sk.rShoulder).addScaledVector(f, -0.55).addScaledVector(UP, 0.25).addScaledVector(r, 0.15);
  const over = _h.copy(sk.rShoulder).addScaledVector(f, 0.45).addScaledVector(UP, 0.38);
  buf.rHand.copy(back).lerp(over, a);
  if (fo > 0) buf.rHand.lerp(_v1.copy(sk.chest).addScaledVector(f, 0.5).addScaledVector(r, -0.3).addScaledVector(UP, -0.45), fo);
  // The other arm points at the target, then tucks in.
  buf.lHand.copy(sk.lShoulder).addScaledVector(f, 0.6 * (1 - 0.5 * a)).addScaledVector(UP, 0.12 * (1 - a));
  spec.lHand = buf.lHand;
  spec.rHand = buf.rHand;
  poseLimbs(spec, sk);
  hand.copy(sk.rHand);
}

/** A batter standing at the end of a shot that needed no running: bat down, watching. */
export function batterWatchPose(root: Vector3, yaw: number, look: Vector3, slump: number, buf: SpecBuf, sk: Skeleton, bat: BatPose): void {
  const spec = reset(buf, root, yaw);
  spec.leanFwd = 0.06 + 0.25 * slump;
  buf.look.copy(look);
  spec.look = buf.look;
  spec.nod = 0.45 * slump;
  poseTrunk(spec, sk);
  buf.rHand.copy(sk.rShoulder).addScaledVector(UP, -0.56).addScaledVector(sk.chestFwd, 0.08);
  buf.lHand.copy(sk.lShoulder).addScaledVector(UP, -0.56);
  spec.lHand = buf.lHand;
  spec.rHand = buf.rHand;
  poseLimbs(spec, sk);
  bat.grip.copy(sk.rHand);
  _v2.copy(sk.rHand).addScaledVector(sk.chestFwd, 0.25).setY(0.02);
  bat.dir.subVectors(_v2, bat.grip).normalize();
  bat.face.copy(sk.chestFwd).addScaledVector(bat.dir, -sk.chestFwd.dot(bat.dir)).normalize();
}
