import { describe, expect, it } from "vitest";
import { PerspectiveCamera, Vector3, Vector4 } from "three";
import { Transform } from "maplibre-gl/src/geo/transform";
import { LngLat } from "maplibre-gl/src/geo/lng_lat";
import {
  applyLocalCamera,
  fromLocal,
  localCamera,
  makeAnchor,
  mercatorPerMetre,
  projectLocal,
  rayToHeight,
  toLocal,
  type MapCameraState,
} from "@/features/map/realism/frame";

/*
  The realistic view's camera against MapLibre's own (its Transform class,
  from the installed maplibre-gl source): a point in the local frame must
  land on the same screen pixel as the same point through the matrix
  MapLibre gives custom layers. No mock: this is the map library's code.
*/

function maplibre(view: { lng: number; lat: number; zoom: number; pitch: number; bearing: number; w: number; h: number; padding?: { top: number; bottom: number; left: number; right: number } }) {
  const t = new Transform(0, 22, 0, 85, true);
  t.resize(view.w, view.h);
  // Zoom first: at zoom 0 the whole world is smaller than the screen and the centre is held at the equator.
  t.zoom = view.zoom;
  t.center = new LngLat(view.lng, view.lat);
  t.pitch = view.pitch;
  t.bearing = view.bearing;
  if (view.padding) t.padding = view.padding;
  return t;
}

function stateOf(t: Transform): MapCameraState {
  return {
    centerMx: (180 + t.center.lng) / 360,
    centerMy: (180 - (180 / Math.PI) * Math.log(Math.tan(Math.PI / 4 + (t.center.lat * Math.PI) / 360))) / 360,
    pitchDeg: t.pitch,
    bearingDeg: t.bearing,
    fovDeg: t.fov,
    width: t.width,
    height: t.height,
    offsetX: t.centerOffset.x,
    offsetY: t.centerOffset.y,
    worldSize: t.worldSize,
  };
}

/** Screen pixels of a local point through MapLibre's custom-layer matrix. */
function throughMapLibre(t: Transform, anchor: ReturnType<typeof makeAnchor>, p: Vector3) {
  const m = t.mercatorMatrix as unknown as number[];
  const mx = anchor.mx + p.x * anchor.scale;
  const my = anchor.my + p.z * anchor.scale;
  const mz = p.y * anchor.scale;
  const v = new Vector4(mx, my, mz, 1);
  const x = m[0]! * v.x + m[4]! * v.y + m[8]! * v.z + m[12]!;
  const y = m[1]! * v.x + m[5]! * v.y + m[9]! * v.z + m[13]!;
  const w = m[3]! * v.x + m[7]! * v.y + m[11]! * v.z + m[15]!;
  return { x: ((x / w + 1) / 2) * t.width, y: ((1 - y / w) / 2) * t.height };
}

const VIEWS = [
  { name: "flat, north up", lng: 78.4747, lat: 17.4239, zoom: 16, pitch: 0, bearing: 0, w: 1280, h: 800 },
  { name: "tilted and turned", lng: 78.4747, lat: 17.4239, zoom: 16.4, pitch: 60, bearing: 37, w: 1280, h: 800 },
  { name: "phone, steep", lng: 78.3772, lat: 17.4435, zoom: 17.2, pitch: 75, bearing: -120, w: 412, h: 860 },
  { name: "near the horizon", lng: -0.1276, lat: 51.5072, zoom: 15, pitch: 84, bearing: 200, w: 1440, h: 900 },
  { name: "with a side panel", lng: 78.4747, lat: 17.4239, zoom: 16, pitch: 55, bearing: 10, w: 1280, h: 800, padding: { top: 40, bottom: 0, left: 380, right: 0 } },
];

describe("the realistic view's camera against MapLibre's", () => {
  for (const view of VIEWS) {
    it(`puts every point on the same pixel: ${view.name}`, () => {
      const t = maplibre(view);
      // An anchor a little way off the centre, as after panning.
      const anchor = makeAnchor(view.lng + 0.004, view.lat - 0.003);
      const camera = applyLocalCamera(new PerspectiveCamera(), localCamera(stateOf(t), anchor));
      const centre = toLocal(anchor, view.lng, view.lat);
      let worst = 0;
      let checked = 0;
      for (const dx of [-600, -150, 0, 220, 700]) {
        for (const dz of [-900, -200, 0, 300, 650]) {
          for (const up of [0, 35, 180]) {
            const p = new Vector3(centre.x + dx, up, centre.z + dz);
            const ours = projectLocal(camera, p, t.width, t.height);
            const theirs = throughMapLibre(t, anchor, p);
            // Points behind MapLibre's camera are skipped by both.
            if (!ours || !Number.isFinite(theirs.x)) continue;
            if (Math.abs(theirs.x) > 20 * t.width) continue;
            worst = Math.max(worst, Math.hypot(ours.x - theirs.x, ours.y - theirs.y));
            checked++;
          }
        }
      }
      expect(checked).toBeGreaterThan(20);
      // Well under a pixel.
      expect(worst).toBeLessThan(0.01);
    });
  }

  it("puts the map centre in the middle, shifted by the padding", () => {
    const t = maplibre(VIEWS[4]!);
    const anchor = makeAnchor(VIEWS[4]!.lng, VIEWS[4]!.lat);
    const camera = applyLocalCamera(new PerspectiveCamera(), localCamera(stateOf(t), anchor));
    const at = projectLocal(camera, toLocal(anchor, VIEWS[4]!.lng, VIEWS[4]!.lat), t.width, t.height)!;
    expect(at.x).toBeCloseTo(1280 / 2 + 380 / 2, 3);
    expect(at.y).toBeCloseTo(800 / 2 + 40 / 2, 3);
  });

  it("finds the ground under a screen point, and the point back", () => {
    const t = maplibre(VIEWS[1]!);
    const anchor = makeAnchor(VIEWS[1]!.lng, VIEWS[1]!.lat);
    const camera = applyLocalCamera(new PerspectiveCamera(), localCamera(stateOf(t), anchor));
    const ground = rayToHeight(camera, 300, 500, t.width, t.height, 0)!;
    expect(ground.y).toBeCloseTo(0, 6);
    const back = projectLocal(camera, ground, t.width, t.height)!;
    expect(back.x).toBeCloseTo(300, 4);
    expect(back.y).toBeCloseTo(500, 4);
    // And that ground point is where MapLibre says the pixel is.
    const lngLat = t.pointLocation({ x: 300, y: 500 } as never);
    const local = toLocal(anchor, lngLat.lng, lngLat.lat);
    expect(Math.hypot(local.x - ground.x, local.z - ground.z)).toBeLessThan(0.01);
  });
});

describe("the local frame", () => {
  it("is a metre a unit at the anchor, x east and z south", () => {
    const anchor = makeAnchor(78.47, 17.42);
    const east = toLocal(anchor, 78.47 + 0.001, 17.42);
    const south = toLocal(anchor, 78.47, 17.42 - 0.001);
    // 0.001 degrees of longitude at 17.42 N is about 106 m; of latitude about 111 m.
    expect(east.x).toBeCloseTo(106.1, 0);
    expect(east.z).toBeCloseTo(0, 6);
    expect(south.z).toBeGreaterThan(110);
    expect(south.z).toBeLessThan(117);
    expect(mercatorPerMetre(17.42)).toBeCloseTo(anchor.scale, 15);
  });

  it("turns back into the same longitude and latitude", () => {
    const anchor = makeAnchor(78.47, 17.42);
    const p = toLocal(anchor, 78.4812, 17.4031);
    const back = fromLocal(anchor, p.x, p.z);
    expect(back.lng).toBeCloseTo(78.4812, 9);
    expect(back.lat).toBeCloseTo(17.4031, 9);
  });
});
