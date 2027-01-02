import { Matrix4, PerspectiveCamera, Vector3 } from "three";

/**
 * Where things are in the realistic view (2 January 2027: "HDRI sky, water
 * shader, planar reflection, textures, soft shadows, ambient occlusion,
 * particles, volumetric light, path tracing and colour grade").
 *
 * The map is drawn by MapLibre in Web Mercator. The realistic view is drawn
 * by three.js into the same picture, so its camera has to see exactly what
 * MapLibre's camera sees, or a lake's water would float off the lake and a
 * building off its footprint. Both are worked out here.
 *
 * The local frame is Mercator space around an anchor point, scaled so that
 * one unit is a metre at the anchor's latitude: x east, y up, z south
 * (three.js's own convention, y up, so its sky, lights and water examples
 * work unchanged). Because it is Mercator scaled evenly on every axis, a
 * footprint converted to it lands on the map exactly where the map draws it,
 * and MapLibre's camera converts to it without any approximation. Lengths
 * are true to within a fraction of a percent across a city (Mercator's scale
 * changes with latitude: 0.05% over 10 km north of Hyderabad).
 */

/** MapLibre's own earth radius (mercator_coordinate.ts), so heights match its 3D buildings. */
export const EARTH_RADIUS = 6371008.8;
export const EARTH_CIRCUMFERENCE = 2 * Math.PI * EARTH_RADIUS;

export const mercatorX = (lng: number) => (180 + lng) / 360;
export const mercatorY = (lat: number) => (180 - (180 / Math.PI) * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360))) / 360;
export const lngFromMercatorX = (x: number) => x * 360 - 180;
export const latFromMercatorY = (y: number) => (360 / Math.PI) * Math.atan(Math.exp(((180 - y * 360) * Math.PI) / 180)) - 90;

/** Mercator units in a metre at a latitude (MapLibre's mercatorZfromAltitude(1, lat)). */
export const mercatorPerMetre = (lat: number) => 1 / (EARTH_CIRCUMFERENCE * Math.cos((lat * Math.PI) / 180));

export interface Anchor {
  lng: number;
  lat: number;
  /** Mercator x and y of the anchor. */
  mx: number;
  my: number;
  /** Mercator units per local unit (a metre at the anchor). */
  scale: number;
}

export function makeAnchor(lng: number, lat: number): Anchor {
  return { lng, lat, mx: mercatorX(lng), my: mercatorY(lat), scale: mercatorPerMetre(lat) };
}

/** A longitude and latitude (and metres up) in the local frame. */
export function toLocal(anchor: Anchor, lng: number, lat: number, up = 0, out = new Vector3()): Vector3 {
  return out.set((mercatorX(lng) - anchor.mx) / anchor.scale, up, (mercatorY(lat) - anchor.my) / anchor.scale);
}

/** The longitude and latitude of a local point. */
export function fromLocal(anchor: Anchor, x: number, z: number): { lng: number; lat: number } {
  return { lng: lngFromMercatorX(anchor.mx + x * anchor.scale), lat: latFromMercatorY(anchor.my + z * anchor.scale) };
}

/** What MapLibre's transform knows about its camera, read at the moment of drawing. */
export interface MapCameraState {
  /** Map centre, in Mercator. */
  centerMx: number;
  centerMy: number;
  pitchDeg: number;
  bearingDeg: number;
  /** Vertical field of view. */
  fovDeg: number;
  /** The map's size in CSS pixels. */
  width: number;
  height: number;
  /** Where the centre sits away from the middle of the map, in CSS pixels (padding). */
  offsetX: number;
  offsetY: number;
  /** 512 * 2^zoom. */
  worldSize: number;
}

/** Reads the state from a MapLibre map (its transform is not public, but stable across 4.x). */
export function readMapCamera(map: {
  transform: unknown;
  getPitch(): number;
  getBearing(): number;
}): MapCameraState {
  const t = map.transform as {
    center: { lng: number; lat: number };
    fov: number;
    width: number;
    height: number;
    centerOffset: { x: number; y: number };
    worldSize: number;
  };
  return {
    centerMx: mercatorX(t.center.lng),
    centerMy: mercatorY(t.center.lat),
    pitchDeg: map.getPitch(),
    bearingDeg: map.getBearing(),
    fovDeg: t.fov,
    width: t.width,
    height: t.height,
    offsetX: t.centerOffset.x,
    offsetY: t.centerOffset.y,
    worldSize: t.worldSize,
  };
}

export interface LocalCamera {
  position: Vector3;
  target: Vector3;
  up: Vector3;
  fovDeg: number;
  aspect: number;
  /** Camera to the map centre, local units (metres). */
  distance: number;
  /** Height of the camera above the ground. */
  height: number;
  offsetX: number;
  offsetY: number;
  width: number;
  height_px: number;
}

/**
 * MapLibre's camera in the local frame (transform.ts, _calcMatrices): it
 * stands cameraToCenterDistance pixels from the centre, tilted back by the
 * pitch, turned by the bearing, with the same field of view, and the centre
 * shifted by the padding.
 */
export function localCamera(state: MapCameraState, anchor: Anchor): LocalCamera {
  const fov = (state.fovDeg * Math.PI) / 180;
  const cameraToCenterPx = (0.5 / Math.tan(fov / 2)) * state.height;
  // Pixels to Mercator units to local units, the same scale on every axis.
  const distance = cameraToCenterPx / state.worldSize / anchor.scale;
  const pitch = (state.pitchDeg * Math.PI) / 180;
  const bearing = (state.bearingDeg * Math.PI) / 180;
  const target = new Vector3((state.centerMx - anchor.mx) / anchor.scale, 0, (state.centerMy - anchor.my) / anchor.scale);
  // The direction the top of the screen faces, on the ground: north is -z, east is +x.
  const forward = new Vector3(Math.sin(bearing), 0, -Math.cos(bearing));
  const position = target
    .clone()
    .addScaledVector(forward, -distance * Math.sin(pitch))
    .add(new Vector3(0, distance * Math.cos(pitch), 0));
  const up = forward.clone().multiplyScalar(Math.cos(pitch)).add(new Vector3(0, Math.sin(pitch), 0)).normalize();
  return {
    position,
    target,
    up,
    fovDeg: state.fovDeg,
    aspect: state.width / state.height,
    distance,
    height: position.y,
    offsetX: state.offsetX,
    offsetY: state.offsetY,
    width: state.width,
    height_px: state.height,
  };
}

/**
 * Puts a three.js camera where MapLibre's is. Near and far are ours (the
 * realistic view keeps its own depth), chosen for the distance: the ground
 * plane runs to the horizon.
 */
export function applyLocalCamera(camera: PerspectiveCamera, cam: LocalCamera): PerspectiveCamera {
  camera.fov = cam.fovDeg;
  camera.aspect = cam.aspect;
  camera.near = Math.max(0.5, cam.distance * 0.01);
  camera.far = Math.max(5_000, cam.distance * 400);
  camera.position.copy(cam.position);
  camera.up.copy(cam.up);
  camera.lookAt(cam.target);
  camera.updateProjectionMatrix();
  // The padding moves the centre of perspective, as MapLibre does (m[8], m[9]).
  camera.projectionMatrix.elements[8] = (-cam.offsetX * 2) / cam.width;
  camera.projectionMatrix.elements[9] = (cam.offsetY * 2) / cam.height_px;
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
  camera.updateMatrixWorld(true);
  return camera;
}

/** Screen pixels (CSS, from the top left) of a local point, or null behind the camera. */
export function projectLocal(camera: PerspectiveCamera, point: Vector3, width: number, height: number): { x: number; y: number } | null {
  const m = new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  const v = point.clone().applyMatrix4(m);
  const w = point.x * m.elements[3]! + point.y * m.elements[7]! + point.z * m.elements[11]! + m.elements[15]!;
  if (w <= 0) return null;
  return { x: ((v.x + 1) / 2) * width, y: ((1 - v.y) / 2) * height };
}

/**
 * Where a screen point's ray meets the horizontal plane at a height (the
 * ground at 0), or null when it points above the horizon.
 */
export function rayToHeight(camera: PerspectiveCamera, x: number, y: number, width: number, height: number, atHeight = 0): Vector3 | null {
  const ndc = new Vector3((x / width) * 2 - 1, 1 - (y / height) * 2, 0.5);
  const dir = ndc.unproject(camera).sub(camera.position).normalize();
  if (Math.abs(dir.y) < 1e-6) return null;
  const t = (atHeight - camera.position.y) / dir.y;
  if (t <= 0) return null;
  return camera.position.clone().addScaledVector(dir, t);
}

/** How far the anchor may drift from the map centre before everything is rebuilt around a new one. */
export const REANCHOR_METRES = 8_000;
