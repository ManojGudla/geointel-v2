import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Color, Matrix4, Quaternion, Vector3, BufferAttribute } from "three";
import {
  BONES,
  FULL_BODY_PX,
  MORPHS,
  REGIONS,
  bodyGeometry,
  bodyShapeFor,
  boneFrames,
  dressBody,
  fitBones,
  paintBody,
  parseHumanModel,
  restSkeleton,
  screenHeight,
  type BodyShape,
} from "@/features/play/games/cricket/three/humans3d";
import { lookFromKit } from "@/features/play/games/cricket/three/people3d";
import { newSkeleton, poseSkeleton } from "@/features/play/games/cricket/three/body3d";
import { FIELDING } from "@/features/play/games/cricket/human";

/*
  Cricket Arena's real players (19 December 2026: "actual human-like 3D
  cricket characters, not cubes, capsules, basic shapes"). These read the
  real body file (public/play/cricket/humans-v1.bin, built from MakeHuman's
  CC0 human by scripts/cricket-humans/build_humans.py) and check the maths
  that puts it on the game's poses. What they look like is checked by eye in
  a browser; this is what must hold for them to look right.
*/

const file = readFileSync(join(process.cwd(), "public/play/cricket/humans-v1.bin"));
const model = parseHumanModel(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength));
const EVEN: BodyShape = { african: 1 / 3, asian: 1 / 3, caucasian: 1 / 3, muscular: 0, heavy: 0, slim: 0, tall: 0, short: 0 };

function bindInverses(shape: BodyShape) {
  const rest = restSkeleton(model, shape);
  const fit = fitBones(rest);
  const P = BONES.map(() => new Vector3());
  const Q = BONES.map(() => new Quaternion());
  boneFrames(rest, fit, P, Q);
  return { rest, fit, inverses: BONES.map((_, i) => new Matrix4().compose(P[i]!, Q[i]!, new Vector3(1, 1, 1)).invert()) };
}

function bonesFor(sk: ReturnType<typeof newSkeleton>, fit: ReturnType<typeof fitBones>) {
  const P = BONES.map(() => new Vector3());
  const Q = BONES.map(() => new Quaternion());
  boneFrames(sk, fit, P, Q);
  const s = new Vector3(sk.scale, sk.scale, sk.scale);
  return BONES.map((_, i) => new Matrix4().compose(P[i]!, Q[i]!, s));
}

/** Linear blend skinning, as the GPU does it. */
function skin(p: Vector3, vertex: number, bones: Matrix4[], inverses: Matrix4[]): Vector3 {
  const lod = model.lods[0];
  const out = new Vector3();
  for (let k = 0; k < 4; k++) {
    const w = lod.skinWeight[vertex * 4 + k]! / 255;
    if (!w) continue;
    const b = lod.skinIndex[vertex * 4 + k]!;
    out.addScaledVector(p.clone().applyMatrix4(inverses[b]!).applyMatrix4(bones[b]!), w);
  }
  return out;
}

describe("the players' body file", () => {
  it("is MakeHuman's whole body and eyes, on the game's 19 bones, with a lighter version", () => {
    expect(model.lods[0].vertexCount).toBe(13524);
    expect(model.lods[0].index.length / 3).toBe(27036);
    expect(model.lods[1].index.length / 3).toBeLessThan(7000);
    expect(model.lods[1].index.length / 3).toBeGreaterThan(4000);
    for (const lod of model.lods) {
      // Every vertex's four weights add up to one, on bones that exist.
      for (let i = 0; i < lod.vertexCount; i++) {
        let sum = 0;
        for (let k = 0; k < 4; k++) {
          sum += lod.skinWeight[i * 4 + k]!;
          expect(lod.skinIndex[i * 4 + k]!).toBeLessThan(BONES.length);
        }
        expect(sum).toBe(255);
        expect(lod.region[i]!).toBeLessThan(REGIONS.length);
      }
    }
    // Standing on the ground, about 1.86 m tall, hips as high as the game's people's.
    const pos = model.lods[0].position;
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 1; i < pos.length; i += 3) {
      minY = Math.min(minY, pos[i]! * model.step);
      maxY = Math.max(maxY, pos[i]! * model.step);
    }
    expect(minY).toBeCloseTo(0, 2);
    expect(maxY).toBeGreaterThan(1.8);
    expect(maxY).toBeLessThan(1.95);
    expect(model.joints.pelvis!.y).toBeCloseTo(0.99, 2);
  });

  it("refuses a file that isn't one", () => {
    expect(() => parseHumanModel(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]).buffer)).toThrow(/Not a Cricket Arena humans file/);
  });
});

describe("putting a body on the game's poses", () => {
  it("leaves the body exactly as it is when the pose is the body's own rest", () => {
    const { rest, fit, inverses } = bindInverses(EVEN);
    const bones = bonesFor(rest, fit);
    const lod = model.lods[0];
    for (const i of [0, 777, 4000, 9000, 13000]) {
      const p = new Vector3(lod.position[i * 3]! * model.step, lod.position[i * 3 + 1]! * model.step, lod.position[i * 3 + 2]! * model.step);
      expect(skin(p, i, bones, inverses).distanceTo(p)).toBeLessThan(1e-5);
    }
  });

  it("puts each bone where the game's skeleton puts the joint it hangs from", () => {
    const { fit } = bindInverses(EVEN);
    const sk = newSkeleton();
    poseSkeleton({ root: new Vector3(3, 0, -2), yaw: 0.8, crouch: 0.4, leanFwd: 0.3, twist: 0.4, lHand: new Vector3(3.2, 1.1, -1.6), rHand: new Vector3(3.4, 1.2, -1.7) }, sk);
    const P = BONES.map(() => new Vector3());
    const Q = BONES.map(() => new Quaternion());
    boneFrames(sk, fit, P, Q);
    const at = (name: (typeof BONES)[number]) => P[BONES.indexOf(name)]!;
    expect(at("hips").distanceTo(sk.pelvis)).toBeLessThan(1e-9);
    expect(at("lUpperArm").distanceTo(sk.lShoulder)).toBeLessThan(1e-9);
    expect(at("rForearm").distanceTo(sk.rElbow)).toBeLessThan(1e-9);
    expect(at("lThigh").distanceTo(sk.lHip)).toBeLessThan(1e-9);
    expect(at("rShin").distanceTo(sk.rKnee)).toBeLessThan(1e-9);
    expect(at("lFoot").distanceTo(sk.lAnkle)).toBeLessThan(1e-9);
    expect(at("head").distanceTo(sk.neckTop)).toBeLessThan(1e-9);
  });

  it("carries the body's own elbow, knee and wrist to the pose's", () => {
    const { rest, fit, inverses } = bindInverses(EVEN);
    const sk = newSkeleton();
    poseSkeleton({ root: new Vector3(0, 0, 0), yaw: -1.2, crouch: 0.5, lHand: new Vector3(0.3, 1.3, -0.4), rHand: new Vector3(-0.2, 0.9, 0.3) }, sk);
    const bones = bonesFor(sk, fit);
    const moved = (name: (typeof BONES)[number], p: Vector3) => p.clone().applyMatrix4(inverses[BONES.indexOf(name)]!).applyMatrix4(bones[BONES.indexOf(name)]!);
    expect(moved("lForearm", rest.lElbow).distanceTo(sk.lElbow)).toBeLessThan(1e-6);
    expect(moved("rShin", rest.rKnee).distanceTo(sk.rKnee)).toBeLessThan(1e-6);
    // The hand bone's direction follows the forearm: the body's palm ends on the line from the elbow to the pose's hand.
    const palm = moved("lForearm", rest.lHand);
    const dir = sk.lHand.clone().sub(sk.lElbow).normalize();
    const along = palm.clone().sub(sk.lElbow);
    expect(along.clone().sub(dir.clone().multiplyScalar(along.dot(dir))).length()).toBeLessThan(1e-6);
  });

  it("bends an elbow smoothly, never spinning the forearm round as it straightens", () => {
    const { fit } = bindInverses(EVEN);
    const P = BONES.map(() => new Vector3());
    const Q = BONES.map(() => new Quaternion());
    const fore = BONES.indexOf("lForearm");
    let last: Quaternion | null = null;
    // From the arm hanging straight to the hand at the shoulder, a degree at a time.
    for (let deg = 0; deg <= 150; deg += 1) {
      const sk = newSkeleton();
      poseSkeleton({ root: new Vector3(), yaw: 0 }, sk);
      const upper = sk.lElbow.clone().sub(sk.lShoulder);
      const a = (deg * Math.PI) / 180;
      const hand = sk.lElbow.clone().add(new Vector3(0, -Math.cos(a), 0).addScaledVector(sk.fwd, Math.sin(a)).multiplyScalar(0.3));
      sk.lHand.copy(hand);
      boneFrames(sk, fit, P, Q);
      if (last) expect(Math.abs(last.dot(Q[fore]!))).toBeGreaterThan(0.995);
      last = Q[fore]!.clone();
      expect(upper.length()).toBeGreaterThan(0);
    }
  });
});

describe("each player a person of his own", () => {
  it("is the same person for the same seed, and people differ", () => {
    expect(bodyShapeFor(42)).toEqual(bodyShapeFor(42));
    expect(bodyShapeFor(42)).not.toEqual(bodyShapeFor(43));
    for (const seed of [1, 7, 99, 12345]) {
      const s = bodyShapeFor(seed);
      expect(s.african + s.asian + s.caucasian).toBeCloseTo(1, 9);
      for (const m of MORPHS) expect(s[m]).toBeGreaterThanOrEqual(0);
    }
  });

  it("is taller or shorter with the shape, and his skeleton moves with his body", () => {
    const tall = restSkeleton(model, { ...EVEN, tall: 1 });
    const short = restSkeleton(model, { ...EVEN, short: 1 });
    expect(tall.head.y).toBeGreaterThan(short.head.y + 0.05);
  });

  it("wears his kit: the shirt print on the shirt, gloves on his hands, the cloth off the skin", () => {
    const geo = bodyGeometry(model, 0, EVEN);
    const lod = model.lods[0];
    const look = lookFromKit(FIELDING, { gloves: true });
    look.jersey = { isTexture: true } as never;
    paintBody(geo, lod, look, 5);
    const col = (geo.getAttribute("color") as BufferAttribute).array as Float32Array;
    const glove = new Color("#f3f4f7");
    let checkedShirt = 0;
    let checkedHand = 0;
    for (let i = 0; i < lod.vertexCount; i++) {
      if (lod.region[i] === REGIONS.indexOf("shirt") && checkedShirt < 50) {
        // White, so the print shows in its own colours.
        expect([col[i * 3], col[i * 3 + 1], col[i * 3 + 2]]).toEqual([1, 1, 1]);
        checkedShirt++;
      }
      if (lod.region[i] === REGIONS.indexOf("hand") && checkedHand < 50) {
        expect(col[i * 3]).toBeCloseTo(glove.r, 5);
        checkedHand++;
      }
    }
    expect(checkedShirt).toBe(50);
    expect(checkedHand).toBe(50);
    // Dressing moved the trousers out from the skin, and kept the shoes' soles on the ground.
    const bare = new Float32Array(lod.vertexCount * 3);
    for (let i = 0; i < bare.length; i++) bare[i] = lod.position[i]! * model.step;
    const dressed = (geo.getAttribute("position") as BufferAttribute).array as Float32Array;
    let trousers = 0;
    let moved = 0;
    for (let i = 0; i < lod.vertexCount; i++) {
      if (lod.region[i] !== REGIONS.indexOf("trousers")) continue;
      trousers++;
      const d = Math.hypot(dressed[i * 3]! - bare[i * 3]!, dressed[i * 3 + 1]! - bare[i * 3 + 1]!, dressed[i * 3 + 2]! - bare[i * 3 + 2]!);
      if (d > 0.012) moved++;
    }
    expect(moved / trousers).toBeGreaterThan(0.95);
    let lowest = Infinity;
    for (let i = 0; i < lod.vertexCount; i++) if (lod.region[i] === REGIONS.indexOf("shoe")) lowest = Math.min(lowest, dressed[i * 3 + 1]!);
    expect(lowest).toBeGreaterThan(-0.005);
    expect(lowest).toBeLessThan(0.02);
    expect(typeof dressBody).toBe("function");
  });
});

describe("the lighter body for far players", () => {
  it("is chosen by how big a player looks on screen, not how far he is", () => {
    // A batter 30 m from the zoomed broadcast camera (20 degrees) fills about 157 px of a 900 px screen: the full body.
    const broadcast = { position: new Vector3(0, 1, 30), fov: 20 } as never;
    expect(screenHeight(broadcast, 900, new Vector3(0, 1, 0))).toBeGreaterThan(FULL_BODY_PX);
    // A fielder 70 m away in a wide shot (30 degrees) is about 44 px: the lighter body.
    const wide = { position: new Vector3(0, 1, 70), fov: 30 } as never;
    expect(screenHeight(wide, 900, new Vector3(0, 1, 0))).toBeLessThan(FULL_BODY_PX);
  });
});
