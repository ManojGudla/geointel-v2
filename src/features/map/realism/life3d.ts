import {
  BufferAttribute,
  BufferGeometry,
  Color,
  Group,
  Mesh,
  PerspectiveCamera,
  ShaderMaterial,
  Vector3,
  type Texture,
} from "three";
import type { MapLife, Plane, Ship } from "../life/engine";
import { FOAM_LIFE_MS, KELVIN, metresPerPixel, shipLengthPx } from "../life/engine";
import { PLANE_SIZE, type ShipKind } from "../life/sprites";
import { projectLocal, rayToHeight, toLocal, type Anchor } from "./frame";
import { disposeModel, planeModel, shipModel, type Model } from "./models";
import { Particles } from "./particles";
import { WATER_LEVEL } from "./water";

/**
 * Ships and planes in 3D (2 January 2027: "ships and flights need to be
 * more realistic").
 *
 * Where they go is still decided by Ships & planes (life/engine.ts): ships
 * are launched only on water and steer clear of land, planes cross the sky.
 * The engine's flat drawings are hidden while the realistic view is on
 * (they stay where they are, invisible, so a tap still toots a ship or
 * waggles a plane) and these models are drawn in their place: real hulls,
 * containers, sails and airliners, lit by the sun, casting shadows on the
 * water and the city, a wake that spreads at Kelvin's angle behind every
 * ship, spray off a speedboat's bow, contrails behind the planes and their
 * navigation lights at night.
 */

const VARIANTS = 3;

interface ShipState {
  object: Group;
  model: Model;
  heading: Vector3;
  wake: Wake;
  lastPos: Vector3 | null;
  speed: number;
}

interface PlaneState {
  object: Group;
  model: Model;
  heading: Vector3;
  lastTrail: number;
  waggleAt: number;
}

const WAKE_VERT = /* glsl */ `
attribute float aAlpha;
attribute vec2 aFoam;
varying float vAlpha;
varying vec2 vFoam;
void main() {
  vAlpha = aAlpha;
  vFoam = aFoam;
  gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
}`;

const WAKE_FRAG = /* glsl */ `
uniform sampler2D uFoam;
uniform vec3 uLight;
varying float vAlpha;
varying vec2 vFoam;
void main() {
  float edge = 1.0 - abs( vFoam.x * 2.0 - 1.0 );
  float foam = texture( uFoam, vec2( vFoam.x * 0.6, vFoam.y ) ).a;
  float a = vAlpha * smoothstep( 0.0, 0.5, edge ) * ( 0.35 + 0.65 * foam );
  if ( a < 0.004 ) discard;
  gl_FragColor = vec4( uLight * 0.9 * a, a );
}`;

/** The white water behind a ship: the churned track and the two arms of the V. */
class Wake {
  readonly mesh: Mesh;
  private readonly pos: Float32Array;
  private readonly alpha: Float32Array;
  private readonly foam: Float32Array;
  private static readonly POINTS = 64;

  constructor(material: ShaderMaterial) {
    const verts = Wake.POINTS * 2 * 3;
    this.pos = new Float32Array(verts * 3);
    this.alpha = new Float32Array(verts);
    this.foam = new Float32Array(verts * 2);
    const index: number[] = [];
    for (let strip = 0; strip < 3; strip++) {
      const base = strip * Wake.POINTS * 2;
      for (let i = 0; i < Wake.POINTS - 1; i++) {
        const a = base + i * 2;
        index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new BufferAttribute(this.pos, 3));
    geometry.setAttribute("aAlpha", new BufferAttribute(this.alpha, 1));
    geometry.setAttribute("aFoam", new BufferAttribute(this.foam, 2));
    geometry.setIndex(index);
    this.mesh = new Mesh(geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
  }

  /** Rebuilt every frame from the ship's recent track (oldest first). */
  update(track: ReadonlyArray<{ p: Vector3; age: number }>, length: number, beam: number, strength: number): void {
    this.alpha.fill(0);
    const n = Math.min(track.length, Wake.POINTS);
    if (n < 2) {
      (this.mesh.geometry.getAttribute("aAlpha") as BufferAttribute).needsUpdate = true;
      return;
    }
    const pts = track.slice(track.length - n);
    // Distance back from the ship along the track, newest (the ship) first.
    const back = new Float32Array(n);
    for (let i = n - 2; i >= 0; i--) back[i] = back[i + 1]! + pts[i]!.p.distanceTo(pts[i + 1]!.p);
    const side = new Vector3();
    for (let i = 0; i < n; i++) {
      const a = pts[Math.max(0, i - 1)]!.p;
      const b = pts[Math.min(n - 1, i + 1)]!.p;
      side.set(-(b.z - a.z), 0, b.x - a.x).normalize();
      const { p, age } = pts[i]!;
      const fade = Math.max(0, 1 - age);
      const strips: Array<[number, number, number]> = [
        // [centre offset, half width, alpha]
        // The churned water straight behind, spreading and fading fast; the two arms of the V, thinner, lasting longer.
        [0, beam * length * (0.55 + age * 2.6), fade ** 2.2 * 0.85 * strength],
        [-(KELVIN * back[i]! + beam * length * 0.45), length * 0.05 * (1 + age * 3), fade ** 1.3 * 0.6 * strength],
        [KELVIN * back[i]! + beam * length * 0.45, length * 0.05 * (1 + age * 3), fade ** 1.3 * 0.6 * strength],
      ];
      strips.forEach(([offset, half, alpha], s) => {
        const v = (s * Wake.POINTS + i) * 2;
        for (const [k, edge] of [
          [0, -1],
          [1, 1],
        ] as const) {
          const x = p.x + side.x * (offset + edge * half);
          const z = p.z + side.z * (offset + edge * half);
          this.pos.set([x, WATER_LEVEL + 0.08, z], (v + k) * 3);
          this.alpha[v + k] = alpha;
          this.foam.set([k, back[i]! / Math.max(1, length * 0.6)], (v + k) * 2);
        }
      });
    }
    const g = this.mesh.geometry;
    g.getAttribute("position").needsUpdate = true;
    g.getAttribute("aAlpha").needsUpdate = true;
    g.getAttribute("aFoam").needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
  }
}

export interface LifeFrame {
  life: MapLife | null;
  camera: PerspectiveCamera;
  anchor: Anchor;
  width: number;
  height: number;
  zoom: number;
  /** Seconds. */
  now: number;
  dt: number;
  night: number;
  /** The scene's light on a horizontal white surface (for foam, spray, contrails). */
  light: Color;
  /** How much to dim glowing lights so they look the same on screen at any exposure. */
  glowScale: number;
}

export class Life3D {
  readonly group = new Group();
  private readonly ships = new Map<number, ShipState>();
  private readonly planes = new Map<number, PlaneState>();
  private readonly templates = new Map<string, Model>();
  private readonly wakeMaterial: ShaderMaterial;
  private readonly spray: Particles;
  private readonly trails: Particles;
  private readonly lights: Particles;
  private strobe = 0;

  constructor(foam: Texture, dot: Texture, maxParticles: number) {
    this.group.name = "life";
    this.wakeMaterial = new ShaderMaterial({
      vertexShader: WAKE_VERT,
      fragmentShader: WAKE_FRAG,
      uniforms: { uFoam: { value: foam }, uLight: { value: new Color(1, 1, 1) } },
      transparent: true,
      depthWrite: false,
      premultipliedAlpha: true,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.spray = new Particles(Math.max(60, Math.round(maxParticles * 0.3)), dot);
    this.trails = new Particles(Math.max(120, Math.round(maxParticles * 0.6)), dot);
    this.lights = new Particles(96, dot, true);
    this.group.add(this.spray.points, this.trails.points, this.lights.points);
  }

  setParticleBudget(maxParticles: number): void {
    this.spray.limit = Math.max(40, Math.round(maxParticles * 0.3));
    this.trails.limit = Math.max(80, Math.round(maxParticles * 0.6));
  }

  private template(key: string, make: () => Model): Model {
    let t = this.templates.get(key);
    if (!t) {
      t = make();
      this.templates.set(key, t);
    }
    return t;
  }

  private shipFor(ship: Ship): ShipState {
    let s = this.ships.get(ship.id);
    if (s) return s;
    const kind: ShipKind = ship.model.kind;
    const variant = ship.id % VARIANTS;
    const model = this.template(`${kind}-${variant}`, () => shipModel(kind, 100 + variant * 37));
    const object = model.object.clone();
    const wake = new Wake(this.wakeMaterial);
    // Drawn on the water, not mirrored in it (camera layer 1, like the water).
    wake.mesh.layers.set(1);
    this.group.add(object, wake.mesh);
    s = { object, model, heading: new Vector3(1, 0, 0), wake, lastPos: null, speed: 0 };
    this.ships.set(ship.id, s);
    return s;
  }

  private planeFor(plane: Plane): PlaneState {
    let p = this.planes.get(plane.id);
    if (p) return p;
    const variant = plane.id % VARIANTS;
    const model = this.template(`plane-${variant}`, () => planeModel(200 + variant * 41));
    const object = model.object.clone();
    this.group.add(object);
    p = { object, model, heading: new Vector3(1, 0, 0), lastTrail: 0, waggleAt: -1 };
    this.planes.set(plane.id, p);
    return p;
  }

  /** The world direction a screen heading points along, at a height. */
  private worldHeading(f: LifeFrame, at: Vector3, screenHeading: number, height: number, out: Vector3): boolean {
    const s0 = projectLocal(f.camera, at, f.width, f.height);
    if (!s0) return false;
    const s1 = { x: s0.x + Math.cos(screenHeading) * 30, y: s0.y + Math.sin(screenHeading) * 30 };
    const g1 = rayToHeight(f.camera, s1.x, s1.y, f.width, f.height, height);
    if (!g1) return false;
    out.copy(g1).sub(at).setY(0);
    if (out.lengthSq() < 1e-8) return false;
    out.normalize();
    return true;
  }

  update(f: LifeFrame): void {
    const life = f.life;
    const ships = life ? life.ships() : [];
    const planes = life ? life.planes() : [];
    const glow: Array<{ x: number; y: number; z: number; size: number; alpha: number; color: Color }> = [];
    this.strobe = (this.strobe + f.dt) % 1.3;
    const strobeOn = this.strobe < 0.07;
    const lightsAlpha = (0.25 + f.night * 0.75) * f.glowScale;
    const tmp = new Vector3();

    // Ships.
    const seenShips = new Set<number>();
    for (const ship of ships) {
      seenShips.add(ship.id);
      const s = this.shipFor(ship);
      const pos = toLocal(f.anchor, ship.lng, ship.lat, WATER_LEVEL);
      if (this.worldHeading(f, pos, ship.heading, WATER_LEVEL, tmp)) s.heading.lerp(tmp, 0.35).normalize();
      const lengthM = shipLengthPx(ship.model, f.zoom, ship.lat) * metresPerPixel(f.zoom, ship.lat);
      const opacity = Math.max(0, Math.min(1, Number.parseFloat(ship.el.style.opacity || "1")));
      s.object.visible = opacity > 0.05;
      const bob = Math.sin(f.now * 0.9 + ship.id) * 0.004 * lengthM * 0.1;
      s.object.position.set(pos.x, pos.y + bob, pos.z);
      s.object.rotation.set(Math.sin(f.now * 0.7 + ship.id) * 0.02, Math.atan2(-s.heading.z, s.heading.x), Math.sin(f.now * 0.5 + ship.id * 2) * 0.012, "YXZ");
      s.object.scale.setScalar(lengthM * (0.85 + 0.15 * opacity));
      if (s.lastPos) s.speed = s.speed * 0.9 + (s.lastPos.distanceTo(pos) / Math.max(f.dt, 1 / 240)) * 0.1;
      s.lastPos = (s.lastPos ?? new Vector3()).copy(pos);
      // The wake, from the engine's track behind the stern.
      const track = ship.foam.map((p) => ({ p: toLocal(f.anchor, p.lng, p.lat, WATER_LEVEL), age: (f.now * 1000 - p.t) / FOAM_LIFE_MS }));
      s.wake.update(track, lengthM, s.model.beam, ship.model.wake * opacity);
      // Spray off a fast boat's bow.
      if (s.model.lights.bow && s.speed > 0.5 && Math.random() < 0.6) {
        const bow = s.model.lights.bow.clone().applyMatrix4(s.object.matrixWorld);
        for (const sideSign of [-1, 1]) {
          const out = new Vector3(-s.heading.z * sideSign, 0, s.heading.x * sideSign);
          this.spray.spawn({
            x: bow.x,
            y: WATER_LEVEL + 0.1,
            z: bow.z,
            vx: out.x * (1 + Math.random()) * 1.5 + s.heading.x * 0.5,
            vy: 1.2 + Math.random() * 1.4,
            vz: out.z * (1 + Math.random()) * 1.5 + s.heading.z * 0.5,
            size0: lengthM * 0.03,
            size1: lengthM * 0.09,
            life: 0.7 + Math.random() * 0.4,
            alpha: 0.6 * opacity,
            gravity: 4.5,
            drag: 0.6,
          });
        }
      }
      // Navigation lights, brighter at night.
      if (s.object.visible) {
        s.object.updateMatrixWorld();
        for (const l of s.model.lights.points) {
          tmp.copy(l.at).applyMatrix4(s.object.matrixWorld);
          glow.push({ x: tmp.x, y: tmp.y, z: tmp.z, size: Math.max(1.2, lengthM * 0.02), alpha: lightsAlpha * opacity, color: l.color });
        }
      }
    }
    for (const [id, s] of this.ships) {
      if (seenShips.has(id)) continue;
      this.group.remove(s.object, s.wake.mesh);
      s.wake.dispose();
      this.ships.delete(id);
    }

    // Planes.
    const seenPlanes = new Set<number>();
    const camHeight = f.camera.position.y;
    const fovScale = 2 * Math.tan(((f.camera.fov * Math.PI) / 180) / 2);
    for (const plane of planes) {
      seenPlanes.add(plane.id);
      const p = this.planeFor(plane);
      const height = camHeight * (0.22 + 0.33 * plane.altitude);
      const at = rayToHeight(f.camera, plane.x, plane.y, f.width, f.height, height);
      if (!at) {
        p.object.visible = false;
        continue;
      }
      p.object.visible = true;
      if (this.worldHeading(f, at, plane.heading, height, tmp)) p.heading.lerp(tmp, 0.5).normalize();
      // As big on screen as the flat drawing, never smaller than a real airliner (38 m), at most a little over twice that.
      const spanPx = PLANE_SIZE * (0.62 + 0.3 * plane.altitude);
      const distance = f.camera.position.distanceTo(at);
      const metres = Math.max(38, Math.min(84, spanPx * ((fovScale * distance) / f.height)));
      if (plane.el.classList.contains("life-plane--waggle") && p.waggleAt < 0) p.waggleAt = f.now;
      if (p.waggleAt >= 0 && f.now - p.waggleAt > 1.4) {
        p.waggleAt = -1;
        plane.el.classList.remove("life-plane--waggle");
      }
      const roll = p.waggleAt >= 0 ? Math.sin((f.now - p.waggleAt) * 11) * 0.45 * (1 - (f.now - p.waggleAt) / 1.4) : Math.sin(f.now * 0.3 + plane.id) * 0.02;
      p.object.position.copy(at);
      p.object.rotation.set(roll, Math.atan2(-p.heading.z, p.heading.x), Math.sin(f.now * 0.4 + plane.id) * 0.01, "YXZ");
      p.object.scale.setScalar(metres);
      p.object.updateMatrixWorld();
      // Contrails from the engines when high up.
      if (plane.altitude > 0.62 && f.now - p.lastTrail > 0.045) {
        p.lastTrail = f.now;
        for (const e of p.model.lights.exhausts) {
          tmp.copy(e).applyMatrix4(p.object.matrixWorld);
          this.trails.spawn({ x: tmp.x, y: tmp.y, z: tmp.z, size0: metres * 0.05, size1: metres * 0.45, life: 2.8, alpha: 0.42 * (plane.altitude - 0.55) * 2.2, drag: 0.2 });
        }
      }
      for (const l of p.model.lights.points) {
        if (l.strobe && !strobeOn) continue;
        tmp.copy(l.at).applyMatrix4(p.object.matrixWorld);
        glow.push({ x: tmp.x, y: tmp.y, z: tmp.z, size: metres * (l.strobe ? 0.05 : 0.03), alpha: l.strobe ? f.glowScale : lightsAlpha, color: l.color });
      }
    }
    for (const [id, p] of this.planes) {
      if (seenPlanes.has(id)) continue;
      this.group.remove(p.object);
      this.planes.delete(id);
    }

    const pixelScale = f.height / fovScale;
    this.spray.update(f.dt);
    this.trails.update(f.dt);
    this.spray.setView(f.light, pixelScale);
    this.trails.setView(f.light, pixelScale);
    this.lights.setStatic(glow);
    this.lights.setView(new Color(1, 1, 1), pixelScale);
    (this.wakeMaterial.uniforms.uLight!.value as Color).copy(f.light);
  }

  /** What is drawn now (tests, the photo). */
  counts(): { ships: number; planes: number } {
    return { ships: this.ships.size, planes: this.planes.size };
  }

  /** The ship and plane objects, for the path-traced photo. */
  objects(): Group[] {
    return [...[...this.ships.values()].map((s) => s.object), ...[...this.planes.values()].filter((p) => p.object.visible).map((p) => p.object)];
  }

  dispose(): void {
    for (const s of this.ships.values()) s.wake.dispose();
    this.ships.clear();
    this.planes.clear();
    for (const t of this.templates.values()) disposeModel(t.object);
    this.templates.clear();
    this.spray.dispose();
    this.trails.dispose();
    this.lights.dispose();
    this.wakeMaterial.dispose();
  }
}
