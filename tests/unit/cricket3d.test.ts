import { afterEach, describe, expect, it, vi } from "vitest";
import { PerspectiveCamera, Vector3 } from "three";
import { PITCH_LENGTH, boundaryAlong, makeCamera, project, type SceneFrame } from "@/features/play/games/cricket/broadcast";
import { newSkeleton } from "@/features/play/games/cricket/three/body3d";
import { g2t, solveTwoBone } from "@/features/play/games/cricket/three/math3d";
import {
  RELEASE_T,
  batterPose,
  bowlerPose,
  newSpecBuf,
  shotDirection,
  sweetSpot,
  type BatPose,
  type StrokeInput,
} from "@/features/play/games/cricket/three/poses3d";
import { BROADCAST_POS, BROADCAST_TARGET, broadcastFov, createCricket3D, flightBallAt, flightFov, flightPath, replayFov } from "@/features/play/games/cricket/three/scene3d";
import { FIELD_CENTRE, standHeightAt } from "@/features/play/games/cricket/three/stadium3d";
import { REPLAY_BEFORE_MS, REPLAY_LEAD_MS, REPLAY_SPEED, replayFrameAt, replayLength, replaySpan, type Replay } from "@/features/play/games/cricket/replay";
import { saveGraphics, savedGraphics } from "@/features/play/games/cricket/teams";
import type { Shot } from "@/features/play/games/cricket/shots";

/*
  The 3D cricket view (18 December 2026: "cricket game ... need more
  realistic ... more interactive"). These check the parts that decide
  whether it plays right, without a GPU: the camera lines up with the 2D
  view (the timing ring is still drawn in 2D on top), the bat's middle is
  on the ball at the moment of contact, the hands stay on the handle, the
  bowler lets go of the ball where the game says the ball starts.
*/

const bat = (): BatPose => ({ grip: new Vector3(), dir: new Vector3(), face: new Vector3() });

describe("3D camera", () => {
  it("projects every point to the same pixel as the 2D broadcast camera", () => {
    const points: Array<[number, number, number]> = [
      [0, 0.711, 0],
      [0.32, 1.0, 0.95],
      [-0.25, 2.25, PITCH_LENGTH - 0.6],
      [0.1, 0.03, 5.8],
      [22, 0, 2],
      [-24, 0, -24],
      [0, 0, -50],
    ];
    for (const [W, H] of [
      [390, 488],
      [358, 448],
      [960, 600],
      [1280, 720],
      [390, 700],
    ]) {
      const cam = new PerspectiveCamera(broadcastFov(W, H), W / H, 0.5, 900);
      cam.position.copy(BROADCAST_POS);
      cam.lookAt(BROADCAST_TARGET);
      cam.updateMatrixWorld();
      cam.updateProjectionMatrix();
      const c2 = makeCamera(W, H);
      for (const [x, y, z] of points) {
        const p2 = project(c2, x, y, z)!;
        const v = g2t(x, y, z).project(cam);
        const sx = ((v.x + 1) / 2) * W;
        const sy = ((1 - v.y) / 2) * H;
        expect(Math.abs(sx - p2.x), `x of ${[x, y, z]} at ${W}x${H}`).toBeLessThan(0.01);
        expect(Math.abs(sy - p2.y), `y of ${[x, y, z]} at ${W}x${H}`).toBeLessThan(0.01);
      }
    }
  });

  it("keeps the flight and replay views wide enough across on an upright phone", () => {
    for (const aspect of [0.6, 0.8, 1, 1.6, 2.2]) {
      const v = (flightFov(aspect) * Math.PI) / 180;
      const across = 2 * Math.atan(Math.tan(v / 2) * aspect);
      expect(across).toBeGreaterThanOrEqual((47.9 * Math.PI) / 180 - 1e-6 - (v >= (70 * Math.PI) / 180 - 1e-6 ? 1 : 0));
      expect(flightFov(aspect)).toBeGreaterThanOrEqual(36);
      const r = (replayFov(aspect) * Math.PI) / 180;
      expect(2 * Math.atan(Math.tan(r / 2) * aspect)).toBeGreaterThanOrEqual((29.9 * Math.PI) / 180);
    }
  });
});

describe("3D view without WebGL", () => {
  afterEach(() => vi.restoreAllMocks());

  it("returns null, so the game keeps its 2D view", () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    expect(createCricket3D(document.createElement("canvas"))).toBeNull();
  });

  it("returns null when asking for a WebGL context throws", () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(createCricket3D(document.createElement("canvas"))).toBeNull();
  });
});

describe("two-bone reach", () => {
  it("puts the hand on a target in reach, with both bones their own length", () => {
    const root = new Vector3(0, 1.4, 0);
    const target = new Vector3(0.3, 1.0, 0.25);
    const mid = new Vector3();
    const end = new Vector3();
    solveTwoBone(root, target, 0.31, 0.3, new Vector3(0, -1, 0), mid, end);
    expect(end.distanceTo(target)).toBeLessThan(1e-6);
    expect(root.distanceTo(mid)).toBeCloseTo(0.31, 6);
    expect(mid.distanceTo(end)).toBeCloseTo(0.3, 6);
  });

  it("straightens toward a target out of reach instead of stretching", () => {
    const root = new Vector3();
    const mid = new Vector3();
    const end = new Vector3();
    solveTwoBone(root, new Vector3(2, 0, 0), 0.31, 0.3, new Vector3(0, -1, 0), mid, end);
    expect(end.x).toBeCloseTo(0.61, 3);
    expect(root.distanceTo(mid)).toBeCloseTo(0.31, 6);
  });
});

describe("the batter", () => {
  const shots: Shot[] = [
    { dir: "straight", kind: "ground" },
    { dir: "straight", kind: "loft" },
    { dir: "straight", kind: "defend" },
    { dir: "off", kind: "ground" },
    { dir: "off", kind: "loft" },
    { dir: "leg", kind: "ground" },
    { dir: "leg", kind: "loft" },
  ];
  // Where balls reach the batter (game metres): yorkers to chest height, leg stump to wide of off.
  const contacts: Array<[number, number]> = [];
  for (const x of [-0.3, -0.15, 0, 0.15, 0.3, 0.45]) for (const y of [0.08, 0.3, 0.55, 0.9, 1.25, 1.6]) contacts.push([x, y]);

  it("meets the ball with the middle of the bat at the moment of contact", () => {
    const buf = newSpecBuf();
    const sk = newSkeleton();
    const b = bat();
    for (const shot of shots) {
      for (const [x, y] of contacts) {
        const contact = g2t(x, y, 0.7);
        const stroke: StrokeInput = { shot, p: 0.5, angle: null, contact };
        batterPose({ backlift: 1, stroke, leave: 0, look: contact }, buf, sk, b);
        expect(sweetSpot(b).distanceTo(contact), `${shot.dir} ${shot.kind} at ${x},${y}`).toBeLessThan(1e-6);
      }
    }
  });

  it("keeps both hands on the handle through every stroke", () => {
    const buf = newSpecBuf();
    const sk = newSkeleton();
    const b = bat();
    let worst = 0;
    for (const shot of shots) {
      for (const [x, y] of contacts) {
        const contact = g2t(x, y, 0.7);
        for (let p = 0; p <= 1.0001; p += 0.05) {
          batterPose({ backlift: 1, stroke: { shot, p, angle: null, contact }, leave: 0, look: contact }, buf, sk, b);
          const top = b.grip.clone().addScaledVector(b.dir, -0.05);
          const bottom = b.grip.clone().addScaledVector(b.dir, 0.075);
          worst = Math.max(worst, sk.lHand.distanceTo(top), sk.rHand.distanceTo(bottom));
        }
      }
    }
    // A few centimetres at the very edge of reach (a wide ball at chest height) and no more.
    expect(worst).toBeLessThan(0.06);
  });

  it("stands, lifts the bat and leaves the ball with the hands on it too", () => {
    const buf = newSpecBuf();
    const sk = newSkeleton();
    const b = bat();
    for (const backlift of [0, 0.5, 1]) {
      for (const leave of [0, 0.5, 1]) {
        batterPose({ backlift, stroke: null, leave, look: null }, buf, sk, b);
        expect(sk.lHand.distanceTo(b.grip.clone().addScaledVector(b.dir, -0.05))).toBeLessThan(0.03);
        expect(sk.rHand.distanceTo(b.grip.clone().addScaledVector(b.dir, 0.075))).toBeLessThan(0.03);
        expect(b.dir.length()).toBeCloseTo(1, 6);
        expect(Math.abs(b.face.dot(b.dir))).toBeLessThan(1e-6);
      }
    }
    // In the stance the toe of the bat is down by the feet.
    batterPose({ backlift: 0, stroke: null, leave: 0, look: null }, buf, sk, b);
    expect(b.grip.clone().addScaledVector(b.dir, 0.72).y).toBeLessThan(0.12);
  });

  it("hits toward where the shot goes: straight down the ground, off side, leg side", () => {
    const contact = g2t(0, 0.5, 0.7);
    expect(shotDirection({ shot: { dir: "straight", kind: "ground" }, p: 0, angle: null, contact }).z).toBeCloseTo(1, 6);
    // Off side is screen left (negative x in three.js), leg side right.
    expect(shotDirection({ shot: { dir: "off", kind: "ground" }, p: 0, angle: null, contact }).x).toBeLessThan(-0.5);
    expect(shotDirection({ shot: { dir: "leg", kind: "ground" }, p: 0, angle: null, contact }).x).toBeGreaterThan(0.5);
    // The real landing angle wins over the shot's usual direction.
    expect(shotDirection({ shot: { dir: "off", kind: "ground" }, p: 0, angle: -90, contact }).x).toBeCloseTo(1, 6);
  });
});

describe("the bowler", () => {
  it("lets go of the ball exactly where the game starts it, with his hand there", () => {
    expect(RELEASE_T.distanceTo(g2t(-0.25, 2.25, PITCH_LENGTH - 0.6))).toBeLessThan(1e-9);
    const buf = newSpecBuf();
    const sk = newSkeleton();
    const ball = new Vector3();
    bowlerPose({ r: 1, walkBack: 0, celebrate: 0, t: 0 }, buf, sk, ball);
    expect(ball.distanceTo(RELEASE_T)).toBeLessThan(1e-9);
    expect(sk.rHand.distanceTo(RELEASE_T)).toBeLessThan(0.04);
  });

  it("holds the ball in his hand on the way in", () => {
    const buf = newSpecBuf();
    const sk = newSkeleton();
    const ball = new Vector3();
    for (const r of [0.1, 0.5, 0.85, 0.95]) {
      bowlerPose({ r, walkBack: 0, celebrate: 0, t: 0 }, buf, sk, ball);
      expect(ball.distanceTo(sk.rHand)).toBeLessThan(0.05);
    }
  });
});

describe("where the ball goes after the shot", () => {
  const start = g2t(0.05, 0.55, 0.7);

  it("starts at the bat and finishes where the shot says, on the off side for a positive angle", () => {
    const fl = { angle: 40, distance: 0.62, airborne: false, caught: false, runs: 2, p: 0 };
    const path = flightPath(fl, start);
    expect(flightBallAt(path, 0, new Vector3()).distanceTo(start)).toBeLessThan(1e-6);
    const end = flightBallAt(path, 1, new Vector3());
    expect(end.x).toBeLessThan(0);
    expect(Math.hypot(end.x, end.z)).toBeCloseTo(boundaryAlong(40) * 0.62, 3);
    // Along the ground once it is away.
    for (let p = 0.2; p <= 1; p += 0.1) expect(flightBallAt(path, p, new Vector3()).y).toBeLessThan(0.6);
  });

  it("lands a six in the stand, above the seats it lands on", () => {
    const path = flightPath({ angle: -20, distance: 1.25, airborne: true, caught: false, runs: 6, p: 0 }, start);
    const r = Math.hypot(path.end.x - FIELD_CENTRE.x, path.end.z - FIELD_CENTRE.z);
    expect(r).toBeGreaterThan(64);
    expect(path.end.y).toBeCloseTo(Math.max(0.036, standHeightAt(r) + 0.4), 6);
    const top = Math.max(...Array.from({ length: 21 }, (_, i) => flightBallAt(path, i / 20, new Vector3()).y));
    expect(top).toBeGreaterThan(12);
  });

  it("brings a catch down at hand height", () => {
    const path = flightPath({ angle: 30, distance: 0.5, airborne: true, caught: true, runs: 0, p: 0 }, start);
    expect(flightBallAt(path, 1, new Vector3()).y).toBeCloseTo(1.45, 6);
  });
});

describe("replays", () => {
  const frame = (at: number, z: number, p: number | null): { at: number; frame: SceneFrame } => ({
    at,
    frame: {
      t: 0,
      runup: 1 + at / 1000,
      ball: { x: 0, y: 1, z },
      marker: null,
      batAngle: 0,
      batLean: 0,
      stumpsBrokenFor: null,
      umpire: "none",
      excite: 0,
      stroke: p === null ? null : { shot: { dir: "straight", kind: "ground" }, p, angle: 0, contact: { x: 0, y: 0.5, z: 0.7 } },
    },
  });

  it("shows from a little before contact to the end of what was recorded", () => {
    const r: Replay = { frames: [frame(0, 19, null), frame(1000, 10, null), frame(2000, 0.7, 0.5), frame(2400, 5, 1)], contactAt: 2000, state: "recording", startAt: 0 };
    expect(replaySpan(r)).toEqual([2000 - REPLAY_BEFORE_MS, 2400]);
    expect(replayLength(r)).toBeCloseTo(REPLAY_LEAD_MS + (REPLAY_BEFORE_MS + 400) / REPLAY_SPEED + 250, 6);
  });

  it("blends the ball and the stroke between recorded frames", () => {
    const frames = [frame(0, 10, 0.2), frame(100, 8, 0.4)];
    const f = replayFrameAt(frames, 50);
    expect(f.ball!.z).toBeCloseTo(9, 6);
    expect(f.stroke!.p).toBeCloseTo(0.3, 6);
    expect(replayFrameAt(frames, -10).ball!.z).toBeCloseTo(10, 6);
    expect(replayFrameAt(frames, 500).ball!.z).toBeCloseTo(8, 6);
  });
});

describe("the 3D or simple view, remembered", () => {
  afterEach(() => localStorage.clear());

  it("is 3D unless 2D was picked on this device", () => {
    expect(savedGraphics()).toBe("3d");
    saveGraphics("2d");
    expect(savedGraphics()).toBe("2d");
    localStorage.setItem("manowj.cricket.graphics.v1", "nonsense");
    expect(savedGraphics()).toBe("3d");
  });
});
