import { describe, expect, it } from "vitest";
import { Box3, Color, PerspectiveCamera, Vector3 } from "three";
import type { MapLife, Plane, Ship } from "@/features/map/life/engine";
import { SHIPS } from "@/features/map/life/sprites";
import { applyLocalCamera, localCamera, makeAnchor, mercatorX, mercatorY, projectLocal, toLocal } from "@/features/map/realism/frame";
import { Life3D } from "@/features/map/realism/life3d";
import { planeModel, shipModel } from "@/features/map/realism/models";
import { facadeSet, foamTexture, roofTexture, softDotTexture, waterNormalTexture } from "@/features/map/realism/textures";

/*
  Ships and planes in 3D, from a MOCK Ships & planes engine: the 3D models
  go where the engine's ships and planes are, face the way they go, and go
  away with them.
*/

const CENTRE = { lng: 78.4738, lat: 17.4239 };
const anchor = makeAnchor(CENTRE.lng, CENTRE.lat);
const W = 1280;
const H = 800;

function camera(pitch = 55, bearing = 0) {
  const state = { centerMx: mercatorX(CENTRE.lng), centerMy: mercatorY(CENTRE.lat), pitchDeg: pitch, bearingDeg: bearing, fovDeg: 36.87, width: W, height: H, offsetX: 0, offsetY: 0, worldSize: 512 * 2 ** 16 };
  return applyLocalCamera(new PerspectiveCamera(), localCamera(state, anchor));
}

function fakeShip(id: number, heading: number, lng = CENTRE.lng, lat = CENTRE.lat): Ship {
  const el = document.createElement("div");
  el.style.opacity = "1";
  return { id, model: SHIPS.ferry, name: "test", lng, lat, heading, target: heading, el, sinceFoam: 0, foam: [], nextLook: 0, bornAt: 0, lifeMs: 1e9, offscreenSince: null, blocked: false, stuckSince: null, leavingAt: null };
}

function fakePlane(id: number, x: number, y: number, heading: number, altitude = 0.8): Plane {
  return { id, x, y, heading, speed: 100, altitude, name: "MN 1", el: document.createElement("div"), shadow: document.createElement("div"), trail: [], sinceTrail: 0 };
}

function fakeLife(ships: Ship[], planes: Plane[]): MapLife {
  return { stop: () => undefined, ships: () => ships, planes: () => planes, step: () => undefined };
}

const frame = (life: MapLife, cam: PerspectiveCamera, now = 1) => ({
  life,
  camera: cam,
  anchor,
  width: W,
  height: H,
  zoom: 16,
  now,
  dt: 1 / 60,
  night: 0,
  light: new Color(1, 1, 1),
  glowScale: 1,
});

describe("ships and planes in 3D", () => {
  it("puts a ship where the engine's ship is, pointing where it goes", () => {
    const life3d = new Life3D(foamTexture(), softDotTexture(), 200);
    const cam = camera(55, 0);
    // Screen heading 0 is east (to the right); with north up, the ship should point east (+x).
    const ships = [fakeShip(1, 0)];
    const f = frame(fakeLife(ships, []), cam);
    for (let i = 0; i < 10; i++) life3d.update({ ...f, now: 1 + i / 60 });
    const [ship] = life3d.objects();
    expect(ship).toBeTruthy();
    const at = toLocal(anchor, CENTRE.lng, CENTRE.lat);
    expect(ship!.position.x).toBeCloseTo(at.x, 3);
    expect(ship!.position.z).toBeCloseTo(at.z, 3);
    // The model's bow is +x; turned by its yaw it points east.
    const bow = new Vector3(1, 0, 0).applyEuler(ship!.rotation);
    expect(bow.x).toBeGreaterThan(0.95);
    // At least its real length (70 m), as long on screen as the flat drawing where that is larger.
    expect(ship!.scale.x).toBeGreaterThanOrEqual(SHIPS.ferry.lengthM * 0.99);
  });

  it("takes a ship away when the engine does", () => {
    const life3d = new Life3D(foamTexture(), softDotTexture(), 200);
    const cam = camera();
    const ships = [fakeShip(1, 0), fakeShip(2, 1)];
    life3d.update(frame(fakeLife(ships, []), cam));
    expect(life3d.counts().ships).toBe(2);
    life3d.update(frame(fakeLife([ships[0]!], []), cam));
    expect(life3d.counts().ships).toBe(1);
  });

  it("flies a plane between the camera and the ground, over the engine's plane on screen", () => {
    const life3d = new Life3D(foamTexture(), softDotTexture(), 200);
    const cam = camera(50, 30);
    const planes = [fakePlane(7, 500, 300, 0.3, 0.9)];
    life3d.update(frame(fakeLife([], planes), cam));
    const plane = life3d.objects()[0]!;
    expect(plane.position.y).toBeGreaterThan(0);
    expect(plane.position.y).toBeLessThan(cam.position.y);
    const onScreen = projectLocal(cam, plane.position, W, H)!;
    expect(onScreen.x).toBeCloseTo(500, 0);
    expect(onScreen.y).toBeCloseTo(300, 0);
    // Never smaller than a real airliner.
    expect(plane.scale.x).toBeGreaterThanOrEqual(38);
  });
});

describe("the models", () => {
  it("builds every ship one unit long, its beam as declared", () => {
    for (const kind of ["cargo", "ferry", "sail", "speed"] as const) {
      const m = shipModel(kind, 3);
      const box = new Box3().setFromObject(m.object);
      expect(box.max.x - box.min.x).toBeGreaterThan(0.95);
      expect(box.max.x - box.min.x).toBeLessThan(1.15);
      expect(box.max.z - box.min.z).toBeCloseTo(m.beam, 1);
    }
  });

  it("builds a plane about as wide as it is long, with two engines", () => {
    const m = planeModel(5);
    const box = new Box3().setFromObject(m.object);
    expect(box.max.x - box.min.x).toBeGreaterThan(0.95);
    expect(box.max.z - box.min.z).toBeGreaterThan(0.85);
    expect(box.max.z - box.min.z).toBeLessThan(1.05);
    expect(m.lights.exhausts).toHaveLength(2);
  });
});

describe("the textures", () => {
  it("draws the same facade for the same seed, with some windows lit at night", () => {
    const a = facadeSet("apartment", 9);
    const b = facadeSet("apartment", 9);
    expect(Array.from((a.map.image.data as Uint8Array).slice(0, 400))).toEqual(Array.from((b.map.image.data as Uint8Array).slice(0, 400)));
    const glow = a.emissive.image.data as Uint8Array;
    let lit = 0;
    for (let i = 0; i < glow.length; i += 4) if (glow[i]! > 60) lit++;
    expect(lit).toBeGreaterThan(200);
    expect(lit).toBeLessThan(glow.length / 4 / 2);
  });

  it("puts water tanks on the roofs", () => {
    const roof = roofTexture(11).map.image.data as Uint8Array;
    let dark = 0;
    for (let i = 0; i < roof.length; i += 4) if (roof[i]! < 50) dark++;
    expect(dark).toBeGreaterThan(200);
  });

  it("makes water ripples that tile without a seam", () => {
    const n = waterNormalTexture(21).image.data as Uint8Array;
    const size = 256;
    let worst = 0;
    for (let y = 0; y < size; y++) {
      const left = (y * size) * 4;
      const right = (y * size + size - 1) * 4;
      worst = Math.max(worst, Math.abs(n[left]! - n[right]!));
    }
    // Neighbours across the seam differ no more than neighbours anywhere else do.
    expect(worst).toBeLessThan(60);
  });
});
