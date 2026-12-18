import { Matrix4, Quaternion, Vector3 } from "three";

/**
 * Small maths helpers for the 3D cricket view.
 *
 * Two coordinate systems meet here. The game (timing.ts, drs.ts,
 * broadcast.ts) works in "game metres": x is lateral with POSITIVE on the
 * batter's off side, y is up, z runs from the batter's stumps (z = 0) to the
 * bowler's (z = 20.12). The broadcast camera shows the off side on the LEFT,
 * so the 2D drawing mirrors x when it projects.
 *
 * three.js is right-handed with x to the right of the camera. Mirroring x
 * once, on the way in (g2t), makes the 3D world the right way round
 * physically: a right-handed batter really holds the bat in his right hand,
 * and the bowler's right arm really is on his right. Everything in the 3D
 * files after that point is in three.js coordinates.
 */

/** Straight up. Read it, never write to it. */
export const UP = new Vector3(0, 1, 0);

/** Game metres (x positive on the off side) to three.js coordinates. */
export function g2t(x: number, y: number, z: number, out: Vector3 = new Vector3()): Vector3 {
  return out.set(-x, y, z);
}

/** A direction on the ground for a heading: 0 faces +z (toward the bowler's end), PI faces the batter. */
export function yawDir(yaw: number, out: Vector3 = new Vector3()): Vector3 {
  return out.set(Math.sin(yaw), 0, Math.cos(yaw));
}

/** The heading that faces from one point toward another, on the ground. */
export function yawToward(from: Vector3, to: Vector3): number {
  return Math.atan2(to.x - from.x, to.z - from.z);
}

/** The smallest signed difference between two headings, in -PI..PI. */
export function yawDelta(from: number, to: number): number {
  let d = (to - from) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

export const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
export const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** Smoothstep on 0..1: eases in and out. */
export const smooth = (v: number) => {
  const x = clamp01(v);
  return x * x * (3 - 2 * x);
};
/** Where v sits between a and b, as 0..1. */
export const span = (v: number, a: number, b: number) => clamp01((v - a) / (b - a));

const _dir = new Vector3();
const _bend = new Vector3();

/**
 * Two-bone inverse kinematics: where the middle joint (a knee or an elbow)
 * goes so that a limb with bones of length a and b reaches from root toward
 * target, bending toward pole. A target out of reach is approached along the
 * same line; the limb straightens rather than stretching.
 */
export function solveTwoBone(root: Vector3, target: Vector3, a: number, b: number, pole: Vector3, mid: Vector3, end: Vector3): void {
  _dir.subVectors(target, root);
  let len = _dir.length();
  if (len < 1e-6) {
    _dir.set(0, -1, 0);
    len = 1e-6;
  } else _dir.divideScalar(len);
  const reach = clamp(len, Math.abs(a - b) + 1e-4, a + b - 1e-4);
  end.copy(root).addScaledVector(_dir, reach);
  const cosA = clamp((a * a + reach * reach - b * b) / (2 * a * reach), -1, 1);
  const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
  _bend.copy(pole).addScaledVector(_dir, -pole.dot(_dir));
  if (_bend.lengthSq() < 1e-10) {
    // Pole along the limb: bend any way at right angles to it.
    _bend.set(_dir.y, -_dir.x, 0);
    if (_bend.lengthSq() < 1e-10) _bend.set(0, _dir.z, -_dir.y);
  }
  _bend.normalize();
  mid.copy(root).addScaledVector(_dir, a * cosA).addScaledVector(_bend, a * sinA);
}

const _m = new Matrix4();
const _x = new Vector3();
const _y = new Vector3();
const _z = new Vector3();

/** An orientation whose local +y is yAxis and whose local +x is as close to xHint as it can be. */
export function basisQuat(yAxis: Vector3, xHint: Vector3, out: Quaternion): Quaternion {
  _y.copy(yAxis).normalize();
  _x.copy(xHint).addScaledVector(_y, -xHint.dot(_y));
  if (_x.lengthSq() < 1e-10) {
    _x.set(1, 0, 0).addScaledVector(_y, -_y.x);
    if (_x.lengthSq() < 1e-10) _x.set(0, 0, 1);
  }
  _x.normalize();
  _z.crossVectors(_x, _y);
  _m.makeBasis(_x, _y, _z);
  return out.setFromRotationMatrix(_m);
}

const _p0 = new Vector3();
const _p3 = new Vector3();

/**
 * A smooth curve through key positions at key times (Catmull-Rom). It passes
 * exactly through every key, so a key placed at the moment of contact puts
 * the bat on the ball at that moment.
 */
export function catmullRom(points: readonly Vector3[], times: readonly number[], t: number, out: Vector3): Vector3 {
  const n = points.length;
  if (n === 1 || t <= times[0]!) return out.copy(points[0]!);
  if (t >= times[n - 1]!) return out.copy(points[n - 1]!);
  let i = 0;
  while (i < n - 2 && t > times[i + 1]!) i++;
  const u = (t - times[i]!) / (times[i + 1]! - times[i]!);
  const p1 = points[i]!;
  const p2 = points[i + 1]!;
  // Ends: reflect the neighbour so the curve leaves the first key and reaches the last one heading straight.
  if (i > 0) _p0.copy(points[i - 1]!);
  else _p0.copy(p1).multiplyScalar(2).sub(p2);
  if (i + 2 < n) _p3.copy(points[i + 2]!);
  else _p3.copy(p2).multiplyScalar(2).sub(p1);
  const u2 = u * u;
  const u3 = u2 * u;
  const k0 = -0.5 * u3 + u2 - 0.5 * u;
  const k1 = 1.5 * u3 - 2.5 * u2 + 1;
  const k2 = -1.5 * u3 + 2 * u2 + 0.5 * u;
  const k3 = 0.5 * u3 - 0.5 * u2;
  return out
    .set(0, 0, 0)
    .addScaledVector(_p0, k0)
    .addScaledVector(p1, k1)
    .addScaledVector(p2, k2)
    .addScaledVector(_p3, k3);
}

/** Normalised blend between two directions (good enough for the short arcs of a bat swing). */
export function nlerp(a: Vector3, b: Vector3, t: number, out: Vector3): Vector3 {
  out.copy(a).multiplyScalar(1 - t).addScaledVector(b, t);
  if (out.lengthSq() < 1e-10) out.copy(t < 0.5 ? a : b);
  return out.normalize();
}
