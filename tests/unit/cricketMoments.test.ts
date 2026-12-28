import { describe, expect, it } from "vitest";
import { PerspectiveCamera, Vector3 } from "three";
import { CLOSE_UP_AIM_2D, CLOSE_UP_ZOOM, makeCamera, project } from "@/features/play/games/cricket/broadcast";
import { BROADCAST_POS, CLOSE_UP_TARGET, broadcastFov, zoomFov } from "@/features/play/games/cricket/three/scene3d";

/*
  Cricket Arena's moments (28 December 2026): the director's close-up of the
  batter raising his bat for a fifty, a hundred or the winning runs.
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
