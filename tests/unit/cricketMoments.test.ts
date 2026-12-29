import { describe, expect, it } from "vitest";
import { PerspectiveCamera, Vector3 } from "three";
import { CLOSE_UP_AIM_2D, CLOSE_UP_ZOOM, THROW_GATHER_S, THROW_RELEASE_S, boundaryAlong, makeCamera, project, throwIn, type Flight } from "@/features/play/games/cricket/broadcast";
import { newSkeleton } from "@/features/play/games/cricket/three/body3d";
import { g2t, yawToward } from "@/features/play/games/cricket/three/math3d";
import { DIVE_CATCH_M, FIELD_GAME, chaseEndPose, newSpecBuf, throwPose } from "@/features/play/games/cricket/three/poses3d";
import { BROADCAST_POS, CLOSE_UP_TARGET, broadcastFov, zoomFov } from "@/features/play/games/cricket/three/scene3d";
import { milestoneLine } from "@/features/play/games/cricket/CricketPro";

/*
  Cricket Arena's moments (28 December 2026): the director's close-up of the
  batter raising his bat for a fifty, a hundred or the winning runs; the
  throw back to the keeper after a ball is stopped in the field; and a
  diving catch when the catch is a long way from the nearest fielder.
*/

const SIZES: Array<[number, number]> = [
  [390, 488],
  [960, 600],
  [1280, 720],
];

describe("the milestone close-up", () => {
  it("is the usual broadcast camera when it is off", () => {
    for (const [W, H] of SIZES) expect(makeCamera(W, H, 0)).toEqual(makeCamera(W, H));
  });

  it("zooms the 2D lens in on the striker, keeping his raised bat and his feet in the picture", () => {
    for (const [W, H] of SIZES) {
      const wide = makeCamera(W, H);
      const close = makeCamera(W, H, 1);
      const [x, y, z] = CLOSE_UP_AIM_2D;
      const aim = project(close, x, y, z)!;
      expect(Math.abs(aim.x - W / 2)).toBeLessThan(1);
      expect(Math.abs(aim.y - H / 2)).toBeLessThan(1);
      // About CLOSE_UP_ZOOM times bigger than in the usual picture.
      const ratio = aim.s / project(wide, x, y, z)!.s;
      expect(ratio).toBeGreaterThan(CLOSE_UP_ZOOM * 0.97);
      expect(ratio).toBeLessThan(CLOSE_UP_ZOOM * 1.03);
      expect(project(close, x, 2.75, z)!.y).toBeGreaterThan(0);
      expect(project(close, x, 0, z)!.y).toBeLessThan(H);
    }
  });

  it("goes in and comes out smoothly, never past its tightest", () => {
    const [W, H] = [960, 600];
    const sizes = [0, 0.25, 0.5, 0.75, 1].map((k) => makeCamera(W, H, k).f);
    for (let i = 1; i < sizes.length; i++) expect(sizes[i]).toBeGreaterThan(sizes[i - 1]!);
    expect(makeCamera(W, H, 2).f).toBe(makeCamera(W, H, 1).f);
  });

  it("aims the 3D camera at the 3D striker with the same zoom", () => {
    expect(zoomFov(30, 1)).toBeCloseTo(30, 9);
    for (const [W, H] of SIZES) {
      const cam = new PerspectiveCamera(zoomFov(broadcastFov(W, H), CLOSE_UP_ZOOM), W / H, 0.5, 900);
      cam.position.copy(BROADCAST_POS);
      cam.lookAt(CLOSE_UP_TARGET);
      cam.updateMatrixWorld();
      cam.updateProjectionMatrix();
      const screen = (v: Vector3) => {
        const p = v.clone().project(cam);
        return { x: ((p.x + 1) / 2) * W, y: ((1 - p.y) / 2) * H };
      };
      const aim = screen(CLOSE_UP_TARGET);
      expect(Math.abs(aim.x - W / 2)).toBeLessThan(1);
      expect(Math.abs(aim.y - H / 2)).toBeLessThan(1);
      expect(screen(new Vector3(CLOSE_UP_TARGET.x, 2.7, CLOSE_UP_TARGET.z)).y).toBeGreaterThan(0);
      expect(screen(new Vector3(CLOSE_UP_TARGET.x, 0, CLOSE_UP_TARGET.z)).y).toBeLessThan(H);
    }
  });
});

describe("the throw back to the keeper", () => {
  const stopped: Flight = { angle: 30, distance: 0.6, airborne: false, caught: false, runs: 1, p: 1 };

  it("happens only when a fielder stopped the ball", () => {
    expect(throwIn({ ...stopped, caught: true }, 1)).toBeNull();
    expect(throwIn({ ...stopped, runs: 4, distance: 1 }, 1)).toBeNull();
    expect(throwIn({ ...stopped, distance: 1.2, airborne: true, runs: 6 }, 1)).toBeNull();
    expect(throwIn({ ...stopped, distance: 0.1 }, 1)).toBeNull();
    expect(throwIn(stopped, 0)).toBeNull();
    expect(throwIn(stopped, 0.1)).not.toBeNull();
  });

  it("starts where both views leave the chasing fielder", () => {
    const t = throwIn(stopped, 0.1)!;
    const total = boundaryAlong(30) * 0.6;
    expect(t.from.x).toBeCloseTo(Math.sin(Math.PI / 6) * total * 0.92, 9);
    expect(t.from.z).toBeCloseTo(Math.cos(Math.PI / 6) * total * 0.92, 9);
    // The keeper stands at FIELD_GAME's last place; the ball goes to his gloves in front of him.
    const [kx, kz] = FIELD_GAME[FIELD_GAME.length - 1]!;
    expect(Math.hypot(t.to.x - kx, t.to.z - kz)).toBeLessThan(1);
  });

  it("gathers, throws, flies in an arc and lands in the keeper's gloves", () => {
    const gather = throwIn(stopped, 0.1)!;
    expect(gather.arm).toBe(0);
    expect(gather.flight).toBe(0);
    expect(gather.ball.x).toBeCloseTo(gather.from.x, 9);
    const letGo = throwIn(stopped, THROW_RELEASE_S)!;
    expect(letGo.arm).toBe(1);
    expect(letGo.flight).toBe(0);
    const half = throwIn(stopped, THROW_RELEASE_S + gather.airTime / 2)!;
    expect(half.flight).toBeCloseTo(0.5, 6);
    // Above the straight line between hand and gloves: an arc, not a dart.
    expect(half.ball.y).toBeGreaterThan((letGo.ball.y + half.to.y) / 2 + 0.5);
    const home = throwIn(stopped, THROW_RELEASE_S + gather.airTime + 0.2)!;
    expect(home.flight).toBe(1);
    expect(home.ball).toEqual(home.to);
    expect(THROW_GATHER_S).toBeLessThan(THROW_RELEASE_S);
  });

  it("takes longer from the deep than from the ring, and is home before the next ball", () => {
    const near = throwIn({ ...stopped, distance: 0.3 }, 0.1)!;
    const deep = throwIn({ ...stopped, distance: 0.8 }, 0.1)!;
    expect(deep.airTime).toBeGreaterThan(near.airTime);
    for (const d of [0.2, 0.3, 0.5, 0.8, 1]) {
      const t = throwIn({ ...stopped, distance: d }, 0.1)!;
      expect(t.airTime).toBeGreaterThanOrEqual(0.55);
      // The next ball comes 2 seconds after the result (NEXT_BALL_MS in CricketPro.tsx).
      expect(THROW_RELEASE_S + t.airTime).toBeLessThan(2);
    }
  });
});

describe("the fielders' new moves", () => {
  it("throws with the arm back behind him, then over the top toward the keeper", () => {
    const root = g2t(15, 0, 25);
    const keeper = g2t(0.3, 0, -2);
    const yaw = yawToward(root, keeper);
    const toward = keeper.clone().sub(root).setY(0).normalize();
    const hand = new Vector3();
    const sk = newSkeleton();
    throwPose(root, yaw, 0, 0, keeper, newSpecBuf(), sk, hand);
    const back = hand.clone().sub(sk.rShoulder).dot(toward);
    throwPose(root, yaw, 1, 0, keeper, newSpecBuf(), sk, hand);
    const over = hand.clone().sub(sk.rShoulder).dot(toward);
    expect(back).toBeLessThan(-0.2);
    expect(over).toBeGreaterThan(0.2);
    expect(hand.y).toBeGreaterThan(sk.rShoulder.y);
    expect(hand.distanceTo(sk.rHand)).toBe(0);
  });

  it("takes a far catch diving, low, with both hands at the ball", () => {
    expect(DIVE_CATCH_M).toBeGreaterThan(5);
    const root = g2t(10, 0, 30);
    const yaw = 0.4;
    const ahead = new Vector3(Math.sin(yaw), 0, Math.cos(yaw));
    const ball = root.clone().addScaledVector(ahead, 1.3).setY(0.55);
    const standing = newSkeleton();
    chaseEndPose(root, yaw, "catch", 1, ball.clone().setY(1.45), newSpecBuf(), standing);
    const diving = newSkeleton();
    chaseEndPose(root, yaw, "divecatch", 1, ball, newSpecBuf(), diving);
    expect(diving.chest.y).toBeLessThan(standing.chest.y - 0.3);
    expect(diving.lHand.distanceTo(ball)).toBeLessThan(0.45);
    expect(diving.rHand.distanceTo(ball)).toBeLessThan(0.45);
  });
});

describe("the milestone caption", () => {
  it("says one four and one six, not one fours and one sixes", () => {
    expect(milestoneLine({ name: "BOSE", runs: 53, balls: 34, fours: 1, sixes: 1 })).toBe("BOSE 53* (34 balls, 1 four, 1 six)");
    expect(milestoneLine({ name: "BOSE", runs: 100, balls: 61, fours: 9, sixes: 4 })).toBe("BOSE 100* (61 balls, 9 fours, 4 sixes)");
    expect(milestoneLine({ name: "BOSE", runs: 50, balls: 1, fours: 0, sixes: 0 })).toBe("BOSE 50* (1 ball, 0 fours, 0 sixes)");
  });
});
