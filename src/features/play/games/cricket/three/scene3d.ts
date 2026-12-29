import {
  AdditiveBlending,
  BackSide,
  BufferAttribute,
  BufferGeometry,
  CircleGeometry,
  Color,
  DirectionalLight,
  DoubleSide,
  DynamicDrawUsage,
  HemisphereLight,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  NeutralToneMapping,
  PCFShadowMap,
  PerspectiveCamera,
  Points,
  PointsMaterial,
  Quaternion,
  RingGeometry,
  SRGBColorSpace,
  Scene,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  Vector3,
  WebGLRenderer,
  type Texture,
} from "three";
import { BATTING, FIELDING, UMPIRE, type Kit } from "../human";
import { CLOSE_UP_ZOOM, PITCH_LENGTH, THROW_GATHER_S, boundaryAlong, throwIn, type BallDraw, type Flight, type SceneFrame } from "../broadcast";
import { newSkeleton, type Skeleton } from "./body3d";
import { UP, clamp, clamp01, g2t, lerp, smooth, span, yawToward } from "./math3d";
import { FACE_KINDS, jerseyTexture, squadPrints, type BackPrint } from "./kit3d";
import { Bat, People, lookFromKit, type Look } from "./people3d";
import { Humans, loadHumanModel } from "./humans3d";
import type { Ground, Pitch, Weather } from "../prefs";
import {
  FIELD_GAME,
  SLIP_GAME,
  batterPose,
  batterWatchPose,
  bowlerPose,
  bowlerRoot,
  chaseEndPose,
  DIVE_CATCH_M,
  fielderPose,
  keeperPose,
  newSpecBuf,
  nonStrikerPose,
  runnerPose,
  slipPose,
  throwPose,
  umpirePose,
  type BatPose,
  type CatchStyle,
  type SpecBuf,
  type StrokeInput,
  type UmpireSignal,
} from "./poses3d";
import { FIELD_CENTRE, ROPE_R, SUN_DIR, buildStadium, standHeightAt, type Stadium } from "./stadium3d";
import { glowTexture, type BoardMode } from "./textures3d";

/**
 * The cricket match in 3D (three.js).
 *
 * Draws the same moment the 2D broadcast view draws, from the same data
 * (SceneFrame), through a camera built to match makeCamera() exactly: same
 * position, same aim, same focal length. Anything the game overlays in 2D
 * (the timing ring) therefore lands in the same place on the 3D picture.
 *
 * After a shot, renderFlight follows the ball round the ground with a
 * moving camera: fielders chase, catches are taken, sixes land in the crowd
 * under fireworks.
 *
 * createCricket3D returns null where there is no WebGL 2; the game then
 * keeps its 2D view. It also watches its own frame time and steps the
 * quality down (resolution, then shadows) on a device that cannot keep up,
 * because a stuttering ball is harder to time.
 */

/** The broadcast camera: matches makeCamera() in broadcast.ts. */
export const BROADCAST_POS = new Vector3(0, 6.5, 35);
export const BROADCAST_TARGET = new Vector3(0, 1.1, 6.5);

/** The vertical field of view (degrees) that gives makeCamera's focal length for a W x H picture. */
export function broadcastFov(W: number, H: number): number {
  const f = Math.min(H * 4.1, W * 4.6);
  return (2 * Math.atan(H / (2 * f)) * 180) / Math.PI;
}

/** The flight camera's vertical field of view: wide enough across on an upright phone too. */
export function flightFov(aspect: number): number {
  const minH = (48 * Math.PI) / 180;
  const minV = (36 * Math.PI) / 180;
  const fromH = 2 * Math.atan(Math.tan(minH / 2) / Math.max(0.2, aspect));
  return (Math.max(minV, Math.min(fromH, (70 * Math.PI) / 180)) * 180) / Math.PI;
}

export interface FlightFrame {
  t: number;
  flight: Flight;
  excite: number;
  kits?: SceneFrame["kits"];
  /** Where the ball left the bat (game metres). */
  start?: BallDraw | null;
  /** Seconds since the ball's path ended (the result on screen): the throw back to the keeper, if a fielder stopped it. */
  after?: number;
}

/** The milestone close-up aims here: the striker's chest at his crease, three.js metres (his bat goes up above it). */
export const CLOSE_UP_TARGET = new Vector3(0.24, 1.45, 0.6);

/** A lens zoom: the vertical field of view (degrees) of the same lens made `zoom` times longer. */
export function zoomFov(fovDeg: number, zoom: number): number {
  return (2 * Math.atan(Math.tan((fovDeg * Math.PI) / 360) / Math.max(1, zoom)) * 180) / Math.PI;
}

/** How to look at a broadcast frame: live from behind the bowler, or side-on for a replay (k 0..1 through it). */
export type BroadcastView = { camera: "live" } | { camera: "replay"; k: number };

/** The replay camera's vertical field of view: about 34 degrees, wider on an upright phone. */
export function replayFov(aspect: number): number {
  const minH = (30 * Math.PI) / 180;
  const fromH = 2 * Math.atan(Math.tan(minH / 2) / Math.max(0.2, aspect));
  return (Math.max((34 * Math.PI) / 180, fromH) * 180) / Math.PI;
}

export type QualityMode = "auto" | "high" | "low";

export interface Cricket3D {
  /** One broadcast frame; a replay passes the same recorded frames with the replay camera. */
  renderBroadcast(f: SceneFrame, view?: BroadcastView): void;
  renderFlight(f: FlightFrame): void;
  resize(W: number, H: number, dpr: number): void;
  /** A night match under the floodlights, or back to a bright afternoon. */
  setNight(on: boolean): void;
  /** The day's pitch and sky: the pitch's colour, and an overcast or hazy light. */
  setConditions(c: { pitch: Pitch; weather: Weather; ground?: Ground }): void;
  /**
   * Graphics: "auto" starts high and steps down if the device can't keep up;
   * "high" stays high (sharpest picture, soft shadows); "low" is the lightest
   * (no shadows, a coarser picture, simpler bodies) for a slow phone.
   */
  setQuality(mode: QualityMode): void;
  /** True once the GPU has dropped the context: draw the 2D view instead. */
  readonly lost: boolean;
  dispose(): void;
}

export interface FlightPath {
  start: Vector3;
  end: Vector3;
  /** Height of the arc above the straight line, metres (0 along the ground). */
  apex: number;
  airborne: boolean;
  /** For "one bounce, four": the fraction of the flight where it lands. */
  bounceAt: number | null;
}

/** Where the ball goes after the shot, in three.js metres, from the shot's angle and distance. */
export function flightPath(fl: Flight, start: Vector3): FlightPath {
  const a = (fl.angle * Math.PI) / 180;
  const total = boundaryAlong(fl.angle) * fl.distance;
  const end = new Vector3(-Math.sin(a) * total, 0.036, Math.cos(a) * total);
  if (fl.distance > 1 && fl.airborne) end.y = Math.max(0.036, standHeightAt(Math.hypot(end.x - FIELD_CENTRE.x, end.z - FIELD_CENTRE.z)) + 0.4);
  else if (fl.caught) end.y = 1.45;
  const run = Math.hypot(end.x - start.x, end.z - start.z);
  const apex = !fl.airborne ? 0 : fl.distance > 1 ? clamp(run * 0.34, 12, 32) : fl.caught ? clamp(run * 0.38, 4, 26) : clamp(run * 0.2, 4, 14);
  const bounceAt = fl.airborne && !fl.caught && fl.distance <= 1.05 ? 0.72 : null;
  return { start: start.clone(), end, apex, airborne: fl.airborne, bounceAt };
}

/** The ball on that path at p (0..1, the same p the 2D aerial view uses). */
export function flightBallAt(path: FlightPath, p: number, out: Vector3): Vector3 {
  const { start, end } = path;
  const q = clamp01(p);
  if (path.airborne) {
    if (path.bounceAt !== null) {
      const landX = lerp(start.x, end.x, 0.86);
      const landZ = lerp(start.z, end.z, 0.86);
      if (q <= path.bounceAt) {
        const k = q / path.bounceAt;
        return out.set(lerp(start.x, landX, k), lerp(start.y, 0.036, k) + 4 * path.apex * k * (1 - k), lerp(start.z, landZ, k));
      }
      const u = (q - path.bounceAt) / (1 - path.bounceAt);
      return out.set(lerp(landX, end.x, u), 0.036 + Math.sin(Math.PI * u) * path.apex * 0.16, lerp(landZ, end.z, u));
    }
    return out.set(lerp(start.x, end.x, q), lerp(start.y, end.y, q) + 4 * path.apex * q * (1 - q), lerp(start.z, end.z, q));
  }
  // Along the ground: quick off the bat, slowing, a skip or two early on.
  const ease = 1 - Math.pow(1 - q, 2.2);
  const hop = Math.max(0, Math.sin(ease * Math.PI * 3)) * 0.45 * Math.pow(1 - ease, 2);
  const drop = Math.max(0, start.y - 0.036) * Math.max(0, 1 - ease * 8);
  return out.set(lerp(start.x, end.x, ease), 0.036 + hop + drop, lerp(start.z, end.z, ease));
}

const SKINS = ["#b98458", "#8d5a3b", "#d9a77c", "#6b4228", "#c99366", "#a8724a", "#e0b48c", "#7a4a2e", "#b07a52"];
const BOWLER_HEAD = new Vector3(-0.1, 1.95, 21);
const BATTER_EYE = new Vector3(0.2, 1.4, 0.7);
const NS_BASE = g2t(-2.1, 0, PITCH_LENGTH - 0.9);
const UMP_BASE = g2t(-0.95, 0, PITCH_LENGTH + 2.4);
const FIELD_T = FIELD_GAME.map(([x, z]) => g2t(x, 0, z));
const KEEPER_INDEX = FIELD_GAME.length - 1;
const SLIP_T = g2t(SLIP_GAME[0], 0, SLIP_GAME[1]);

class Fireworks {
  readonly points: Points;
  private readonly max = 1800;
  private readonly pos: Float32Array;
  private readonly col: Float32Array;
  private readonly vel: Float32Array;
  private readonly base: Float32Array;
  private readonly life: Float32Array;
  private readonly span: Float32Array;
  private next = 0;
  private readonly geo: BufferGeometry;
  private readonly mat: PointsMaterial;
  private alive = 0;

  constructor(map: Texture) {
    this.pos = new Float32Array(this.max * 3);
    this.col = new Float32Array(this.max * 3);
    this.vel = new Float32Array(this.max * 3);
    this.base = new Float32Array(this.max * 3);
    this.life = new Float32Array(this.max);
    this.span = new Float32Array(this.max).fill(1);
    this.geo = new BufferGeometry();
    this.geo.setAttribute("position", new BufferAttribute(this.pos, 3).setUsage(DynamicDrawUsage));
    this.geo.setAttribute("color", new BufferAttribute(this.col, 3).setUsage(DynamicDrawUsage));
    this.mat = new PointsMaterial({ size: 1.3, map, vertexColors: true, transparent: true, blending: AdditiveBlending, depthWrite: false, sizeAttenuation: true });
    this.points = new Points(this.geo, this.mat);
    this.points.frustumCulled = false;
  }

  burst(at: Vector3, color: Color, n: number): void {
    for (let k = 0; k < n; k++) {
      const i = this.next;
      this.next = (this.next + 1) % this.max;
      // A random direction on a sphere.
      const u = Math.random() * 2 - 1;
      const th = Math.random() * Math.PI * 2;
      const s = Math.sqrt(1 - u * u);
      const speed = 11 + Math.random() * 6;
      this.pos.set([at.x, at.y, at.z], i * 3);
      this.vel.set([s * Math.cos(th) * speed, u * speed, s * Math.sin(th) * speed], i * 3);
      const tint = 0.75 + Math.random() * 0.25;
      this.base.set([color.r * tint, color.g * tint, color.b * tint], i * 3);
      this.span[i] = 1.4 + Math.random() * 0.8;
      this.life[i] = this.span[i]!;
    }
    this.alive = this.max;
  }

  update(dt: number): void {
    if (this.alive <= 0) return;
    let any = 0;
    for (let i = 0; i < this.max; i++) {
      const L = this.life[i]!;
      if (L <= 0) {
        this.col[i * 3] = this.col[i * 3 + 1] = this.col[i * 3 + 2] = 0;
        continue;
      }
      any++;
      const life = L - dt;
      this.life[i] = life;
      const j = i * 3;
      this.vel[j + 1]! -= 4.2 * dt;
      const drag = Math.exp(-1.4 * dt);
      this.vel[j]! *= drag;
      this.vel[j + 1]! *= drag;
      this.vel[j + 2]! *= drag;
      this.pos[j]! += this.vel[j]! * dt;
      this.pos[j + 1]! += this.vel[j + 1]! * dt;
      this.pos[j + 2]! += this.vel[j + 2]! * dt;
      const fade = Math.max(0, life / this.span[i]!);
      const twinkle = fade < 0.35 ? (Math.random() < 0.5 ? 1 : 0.3) : 1;
      const k = fade * fade * 1.8 * twinkle;
      this.col[j] = this.base[j]! * k;
      this.col[j + 1] = this.base[j + 1]! * k;
      this.col[j + 2] = this.base[j + 2]! * k;
    }
    this.alive = any;
    this.geo.getAttribute("position").needsUpdate = true;
    this.geo.getAttribute("color").needsUpdate = true;
  }

  clear(): void {
    this.life.fill(0);
    this.col.fill(0);
    this.alive = 0;
    this.geo.getAttribute("color").needsUpdate = true;
  }

  dispose(): void {
    this.geo.dispose();
    this.mat.dispose();
  }
}

interface Person {
  sk: Skeleton;
  buf: SpecBuf;
}
const person = (): Person => ({ sk: newSkeleton(), buf: newSpecBuf() });
const newBatPose = (): BatPose => ({ grip: new Vector3(), dir: new Vector3(0, -1, 0), face: new Vector3(0, 0, 1) });

/** Kits to Looks, rebuilt only when the teams change: each player with his own shirt, name and number, face and hair. */
class Looks {
  key = "";
  striker!: Look;
  nonStriker!: Look;
  bowler!: Look;
  keeper!: Look;
  slip!: Look;
  umpire!: Look;
  field: Look[] = [];
  private textures: Texture[] = [];

  constructor(private readonly anisotropy: number) {}

  /** True when the teams changed (the crowd's colours follow them). */
  update(kits: NonNullable<SceneFrame["kits"]>): boolean {
    const names = kits.names;
    const who = names ? `|${names.striker.name}${names.striker.number}|${names.nonStriker.name}${names.nonStriker.number}|${names.bowler.name}${names.bowler.number}` : "";
    const key = `${kits.batting.shirt}|${kits.fielding.shirt}|${kits.batting.trim}|${kits.fielding.trim}|${kits.batting.jersey?.code ?? ""}|${kits.fielding.jersey?.code ?? ""}${who}|${this.night ? "n" : "d"}`;
    if (key === this.key) return false;
    this.key = key;
    for (const t of this.textures) t.dispose();
    this.textures = [];
    const batPrints = names ? [names.striker, names.nonStriker] : squadPrints(kits.batting.jersey?.code ?? "BAT", 2);
    const fieldPrints = squadPrints(kits.fielding.jersey?.code ?? "FLD", 11);
    // Whoever is bowling this over wears his own shirt (the keeper keeps his).
    if (names) {
      const at = fieldPrints.findIndex((p) => p.name === names.bowler.name && p.number === names.bowler.number);
      if (at > 0 && at !== 1) [fieldPrints[0], fieldPrints[at]] = [fieldPrints[at]!, fieldPrints[0]!];
      else if (at < 0) fieldPrints[0] = names.bowler;
    }
    const dress = (look: Look, kit: Kit, print: BackPrint, i: number): Look => {
      const style = kit.jersey;
      if (style) {
        const tex = jerseyTexture({ shirt: kit.shirt, shirtDark: kit.shirtDark, trim: kit.trim }, style, print, this.anisotropy);
        if (tex) {
          this.textures.push(tex);
          look.jersey = tex;
        }
      }
      look.face = (i * 3 + (style?.code.length ?? 0)) % FACE_KINDS;
      look.hairStyle = HAIR[(i * 5 + 1) % HAIR.length]!;
      // His own body (humans3d.ts): the same player (team, name, number) is the same person every time.
      look.seed = `${style?.code ?? kit.shirt}|${print.name}|${print.number}`.split("").reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) % 1000003, 7 + i);
      return look;
    };
    this.striker = dress(lookFromKit(kits.batting), kits.batting, batPrints[0]!, 1);
    this.nonStriker = dress(lookFromKit({ ...kits.batting, skin: "#9a6a45" }), kits.batting, batPrints[1]!, 2);
    this.bowler = dress(lookFromKit({ ...kits.fielding, skin: "#8d5a3b" }, { head: "none" }), kits.fielding, fieldPrints[0]!, 3);
    // The bowler's fingers round the ball in his right hand.
    this.bowler.grip = [0.2, 0.7];
    this.keeper = dress(lookFromKit({ ...kits.fielding, skin: "#c99366" }, { gloves: true, pads: true }), kits.fielding, fieldPrints[1]!, 4);
    this.slip = dress(lookFromKit({ ...kits.fielding, skin: SKINS[8]! }), kits.fielding, fieldPrints[2]!, 5);
    this.field = SKINS.slice(0, 8).map((skin, i) => dress(lookFromKit({ ...kits.fielding, skin }), kits.fielding, fieldPrints[3 + i]!, 6 + i));
    // Sunglasses: the bowler, the slip and most of the fielders, as in a day game; nobody at night.
    if (!this.night) {
      this.bowler.shades = true;
      this.slip.shades = true;
      this.field.forEach((f, i) => (f.shades = i % 3 !== 2));
    }
    this.umpire = lookFromKit(UMPIRE);
    this.umpire.face = 1;
    this.umpire.seed = 424242;
    return true;
  }

  /** Night: no sunglasses. Set by the view; the next dress-up follows it. */
  night = false;

  /** Everyone dressed now. */
  all(): Look[] {
    return [this.striker, this.nonStriker, this.bowler, this.keeper, this.slip, this.umpire, ...this.field];
  }

  dispose(): void {
    for (const t of this.textures) t.dispose();
    this.textures = [];
  }
}

const HAIR: ReadonlyArray<Look["hairStyle"]> = ["short", "crop", "long", "short", "bald", "crop", "short", "long"];

/** Supporters' blocks in the stands: the two teams' shirt and trim colours (from the Looks key). */
function crowdColours(key: string): string[] {
  const [bShirt, fShirt, bTrim, fTrim] = key.split("|");
  return [bShirt, fShirt, bTrim, fTrim].filter((c): c is string => !!c && c.startsWith("#"));
}

export function createCricket3D(canvas: HTMLCanvasElement): Cricket3D | null {
  let gl: WebGL2RenderingContext | null = null;
  try {
    gl = canvas.getContext("webgl2", {
      antialias: true,
      alpha: false,
      depth: true,
      stencil: false,
      powerPreference: "high-performance",
      preserveDrawingBuffer: false,
    }) as WebGL2RenderingContext | null;
  } catch {
    gl = null;
  }
  if (!gl) return null;
  let renderer: WebGLRenderer;
  try {
    renderer = new WebGLRenderer({ canvas, context: gl, antialias: true });
  } catch {
    return null;
  }
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = NeutralToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  const anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());

  let lost = false;
  const onLost = (e: Event) => {
    e.preventDefault();
    lost = true;
  };
  canvas.addEventListener("webglcontextlost", onLost);

  const scene = new Scene();
  const camera = new PerspectiveCamera(20, 1, 0.5, 900);

  // Light: a bright afternoon, sun high behind the broadcast camera.
  const hemi = new HemisphereLight("#dcecff", "#5b7a3a", 1.25);
  scene.add(hemi);
  const sun = new DirectionalLight("#fff3df", 2.7);
  sun.castShadow = true;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.035;
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 240;
  scene.add(sun, sun.target);
  /*
    By night the key light is the floodlight tower behind the bowler's arm
    on the left, high and steep, and the other three towers fill in: soft
    shadows on every side, as under real lights.
  */
  let keyDir = SUN_DIR;
  const FLOOD_DIR = new Vector3(0.62, 1.55, -0.7).normalize();
  const fills = [new Vector3(-0.7, 1.4, -0.6), new Vector3(0.66, 1.3, 0.7), new Vector3(-0.6, 1.3, 0.72)].map((dir) => {
    const light = new DirectionalLight("#e9efff", 0);
    light.position.copy(FIELD_CENTRE).addScaledVector(dir.normalize(), 100);
    light.target.position.copy(FIELD_CENTRE);
    scene.add(light, light.target);
    return light;
  });
  const aimSun = (focus: Vector3, half: number) => {
    const sc = sun.shadow.camera;
    if (sc.right !== half) {
      sc.left = -half;
      sc.right = half;
      sc.top = half;
      sc.bottom = -half;
      sc.updateProjectionMatrix();
    }
    sun.target.position.copy(focus);
    sun.position.copy(focus).addScaledVector(keyDir, 100);
    sun.target.updateMatrixWorld();
  };

  // Supporters' blocks in the stands lean to these colours.
  const teamColours = ["#3d55d6", "#e0b52a", "#0d9488", "#c0392b"];
  const stadium: Stadium = buildStadium(anisotropy, teamColours);
  scene.add(stadium.group);

  // The simple figures first (and for good, if the real bodies can't be had); the real bodies once they've loaded.
  const people = new People(16, anisotropy);
  scene.add(people.group);
  let humans: Humans | null = null;
  let figures: People | Humans = people;
  let disposed = false;
  void loadHumanModel().then((model) => {
    if (!model || disposed) return;
    try {
      humans = new Humans(model, 16, anisotropy);
    } catch {
      return;
    }
    humans.setLowGraphics(quality < 2);
    scene.remove(people.group);
    scene.add(humans.group);
    figures = humans;
  });
  const batStriker = new Bat("#0d9488");
  const batNonStriker = new Bat("#0d9488");
  scene.add(batStriker.group, batNonStriker.group);

  // The ball: drawn bigger than life and outlined, as in the 2D view, so it can be seen at the bat on a phone.
  const glow = glowTexture();
  const ballGeo = new SphereGeometry(1, 20, 14);
  const ballMat = new MeshStandardMaterial({ color: "#ffffff", emissive: new Color("#ffffff"), emissiveIntensity: 0.3, roughness: 0.35 });
  const ball = new Mesh(ballGeo, ballMat);
  const rimMat = new MeshBasicMaterial({ color: "#121626", side: BackSide });
  const rim = new Mesh(ballGeo, rimMat);
  rim.scale.setScalar(1.3);
  ball.add(rim);
  const halo = new Sprite(new SpriteMaterial({ map: glow, color: "#fff0aa", blending: AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.75 }));
  scene.add(ball, halo);
  const shadowGeo = new CircleGeometry(1, 24);
  shadowGeo.rotateX(-Math.PI / 2);
  const shadowMat = new MeshBasicMaterial({ map: glow, color: "#000000", transparent: true, depthWrite: false, opacity: 0.4 });
  const ballShadow = new Mesh(shadowGeo, shadowMat);
  scene.add(ballShadow);
  const TRAIL = 10;
  const trailGeo = new SphereGeometry(1, 10, 8);
  const trailMat = new MeshBasicMaterial({ color: "#ffffff", transparent: true, blending: AdditiveBlending, depthWrite: false });
  const trail = new InstancedMesh(trailGeo, trailMat, TRAIL);
  trail.instanceMatrix.setUsage(DynamicDrawUsage);
  trail.frustumCulled = false;
  trail.count = 0;
  scene.add(trail);

  // The pitch marker: where this ball will land.
  const markerRingGeo = new RingGeometry(0.86, 1.12, 48);
  markerRingGeo.rotateX(-Math.PI / 2);
  const markerFillGeo = new CircleGeometry(0.86, 48);
  markerFillGeo.rotateX(-Math.PI / 2);
  const markerRingMat = new MeshBasicMaterial({ color: "#ffe14d", transparent: true, depthWrite: false, side: DoubleSide });
  const markerFillMat = new MeshBasicMaterial({ color: "#ffe14d", transparent: true, depthWrite: false, side: DoubleSide, opacity: 0.3 });
  const marker = new Mesh(markerRingGeo, markerRingMat);
  marker.add(new Mesh(markerFillGeo, markerFillMat));
  marker.renderOrder = 2;
  scene.add(marker);

  const fireworks = new Fireworks(glow);
  scene.add(fireworks.points);

  // People.
  const striker = person();
  const nonStriker = person();
  const bowler = person();
  const umpire = person();
  const keeper = person();
  const slip = person();
  const fielders = FIELD_T.slice(0, KEEPER_INDEX).map(() => person());
  const looks = new Looks(anisotropy);
  const strikerBat = newBatPose();
  const nsBat = newBatPose();

  // State carried between frames.
  let W = 1;
  let H = 1;
  let dpr = 1;
  let pixelRatio = 1;
  let quality = 2;
  let qualityMode: QualityMode = "auto";
  let lastNow = -1;
  const frameLog: number[] = [];
  /** Frames to let pass (shaders compiling, textures uploading) before judging the frame rate. */
  let warmUp = 60;
  let strokeShown = 0;
  let strokeActive = false;
  let prevRunup = 0;
  let delivered = false;
  let postAt = -1;
  let wicketAt = -1;
  let replayWicketAt = -1;
  let walkIn = 0;
  let walked = 0;
  let nsBack = 0;
  let nsWalked = 0;
  let keeperRise = 0;
  let signal: UmpireSignal = "none";
  let signalAt = 0;
  let boardMode: BoardMode = "normal";
  let boardAt = -1e9;
  let lastFlight: Flight | null = null;
  let flightStart = new Vector3();
  let fired = false;
  let path: FlightPath | null = null;
  /** This flight's catch is taken diving: the catcher had a long way to go (DIVE_CATCH_M). */
  let diveCatch = false;
  /** The camera has cut to the reverse angle for the throw back to the keeper. */
  let throwCam = false;
  const thrownBall = new Vector3();
  const throwHand = new Vector3();
  const flightCam = new Vector3();
  let flightCamSet = false;
  const history: Vector3[] = [];
  const ballInHand = new Vector3();
  const tmp = new Vector3();
  const tmp2 = new Vector3();
  const lookAt = new Vector3();
  const m4 = new Matrix4();
  const q4 = new Quaternion();
  const s3 = new Vector3();
  const trailColor = new Color();

  const applyQuality = () => {
    pixelRatio = quality >= 2 ? Math.min(2, dpr) : quality === 1 ? Math.min(1.25, dpr) : 1;
    renderer.setPixelRatio(pixelRatio);
    renderer.setSize(W, H, false);
    const big = Math.max(W, H) * pixelRatio > 1300;
    const size = quality >= 2 ? (big ? 2048 : 1024) : 1024;
    if (sun.shadow.mapSize.x !== size) {
      sun.shadow.mapSize.set(size, size);
      sun.shadow.map?.dispose();
      sun.shadow.map = null;
    }
    const shadows = quality >= 1;
    if (renderer.shadowMap.enabled !== shadows) {
      renderer.shadowMap.enabled = shadows;
      // Materials compiled with or without shadows need recompiling.
      scene.traverse((o) => {
        const mat = (o as Mesh).material as { needsUpdate?: boolean } | undefined;
        if (mat) mat.needsUpdate = true;
      });
    }
  };

  /** Steps the quality down when the device cannot keep up (frames slower than about 40 a second). */
  const watchFrames = (dt: number) => {
    if (warmUp > 0) {
      warmUp--;
      return;
    }
    if (dt <= 0 || dt > 0.25) return;
    frameLog.push(dt);
    if (frameLog.length < 90) return;
    const avg = frameLog.reduce((a, b) => a + b, 0) / frameLog.length;
    frameLog.length = 0;
    if (avg > 0.025 && quality > 0 && qualityMode === "auto") {
      quality--;
      applyQuality();
      // A struggling device gets the lighter bodies for everyone.
      humans?.setLowGraphics(quality < 2);
      warmUp = 30;
    }
  };

  const tick = (): number => {
    const now = performance.now();
    const dt = lastNow < 0 ? 0 : clamp((now - lastNow) / 1000, 0, 0.1);
    lastNow = now;
    watchFrames(dt);
    return dt;
  };

  /** Focal length in pixels for the current camera. */
  const focalPx = () => H / 2 / Math.tan((camera.fov * Math.PI) / 360);

  const showBall = (at: Vector3 | null, minPx: number, minR: number, effects: boolean) => {
    if (!at) {
      ball.visible = halo.visible = ballShadow.visible = false;
      return;
    }
    tmp.subVectors(at, camera.position);
    camera.getWorldDirection(tmp2);
    const d = Math.max(0.5, tmp.dot(tmp2));
    const r = Math.max((minPx * d) / focalPx(), minR);
    ball.visible = true;
    ball.position.copy(at);
    ball.scale.setScalar(r);
    halo.visible = effects;
    halo.position.copy(at);
    halo.scale.setScalar(r * 5.5);
    ballShadow.visible = effects;
    ballShadow.position.set(at.x, 0.012, at.z);
    const sr = Math.max(r * 1.1, 0.06) * (1 + Math.min(2, at.y * 0.12));
    ballShadow.scale.set(sr, 1, sr * 0.8);
    shadowMat.opacity = Math.max(0.12, 0.45 - at.y * 0.06);
  };

  const showTrail = (points: Vector3[], r: number) => {
    const n = Math.min(TRAIL, points.length);
    for (let i = 0; i < n; i++) {
      const k = (i + 1) / n;
      q4.identity();
      s3.setScalar(r * (0.35 + 0.65 * k));
      m4.compose(points[points.length - n + i]!, q4, s3);
      trail.setMatrixAt(i, m4);
      trailColor.setRGB(1, 0.92, 0.6).multiplyScalar(0.08 + 0.4 * k);
      trail.setColorAt(i, trailColor);
    }
    trail.count = n;
    trail.instanceMatrix.needsUpdate = true;
    if (trail.instanceColor) trail.instanceColor.needsUpdate = true;
  };

  const setBoards = (mode: BoardMode | null, now: number) => {
    if (mode) {
      boardMode = mode;
      boardAt = now;
    } else if (now - boardAt > 4500) boardMode = "normal";
    stadium.setBoards(boardMode);
  };

  const render = () => {
    stadium.sky.position.copy(camera.position);
    renderer.render(scene, camera);
  };
  /** The camera the players are seen through this frame, for each one's level of detail. Call before adding them. */
  const viewPeople = () => humans?.setView(camera, H);

  // Compile every shader now rather than on first use, so the first six's fireworks do not stutter.
  try {
    renderer.compile(scene, camera);
  } catch {
    /* compiling early is only an optimisation */
  }

  /*
    The light: day or night, and the day's sky (20 December 2026: "weather
    and stadium variations"). Overcast is flatter, cooler and softer, with
    weaker shadows; a haze warms the sun a little. Under lights the weather
    hardly shows.
  */
  let nightOn = false;
  let weatherNow: Weather = "clear";
  const light = () => {
    const on = nightOn;
    const cloudy = weatherNow === "cloudy";
    const hazy = weatherNow === "hazy";
    // Under lights: a cooler, deeper picture than the afternoon, blue in the shade, the field still bright.
    hemi.color.set(on ? "#4a5c9a" : cloudy ? "#e2e8ee" : hazy ? "#f2e7d8" : "#dcecff");
    hemi.groundColor.set(on ? "#14240f" : "#5b7a3a");
    hemi.intensity = on ? 0.45 : cloudy ? 1.55 : 1.25;
    sun.color.set(on ? "#eef3ff" : cloudy ? "#f1f2f2" : hazy ? "#ffe6c2" : "#fff3df");
    sun.intensity = on ? 2.0 : cloudy ? 1.5 : hazy ? 2.3 : 2.7;
    for (const f of fills) f.intensity = on ? 0.55 : 0;
    renderer.toneMappingExposure = on ? 0.92 : cloudy ? 0.97 : 1.0;
  };

  const api: Cricket3D = {
    get lost() {
      return lost;
    },

    setQuality(mode) {
      qualityMode = mode;
      quality = mode === "low" ? 0 : 2;
      frameLog.length = 0;
      warmUp = 60;
      applyQuality();
      humans?.setLowGraphics(quality < 2);
    },

    setNight(on) {
      // Sunglasses off under the lights: the looks dress again on the next frame.
      looks.night = on;
      keyDir = on ? FLOOD_DIR : SUN_DIR;
      nightOn = on;
      light();
      stadium.setNight(on);
    },

    setConditions(c) {
      weatherNow = c.weather;
      light();
      stadium.setConditions(c.pitch, c.weather);
      stadium.setGround(c.ground ?? "bowl");
    },

    resize(w, h, ratio) {
      W = Math.max(1, Math.round(w));
      H = Math.max(1, Math.round(h));
      dpr = ratio;
      applyQuality();
      humans?.setLowGraphics(quality < 2);
    },

    renderBroadcast(f, view = { camera: "live" }) {
      if (lost) return;
      const now = performance.now();
      const dt = tick();
      const t = f.t;
      if (looks.update(f.kits ?? { batting: BATTING, fielding: FIELDING })) {
        stadium.setCrowdColours(crowdColours(looks.key));
        // Players who have left the field (a new batter, a change of bowler) take their bodies with them.
        const current = new Set(looks.all());
        humans?.forget((look) => current.has(look));
      }
      fireworks.update(dt);
      lastFlight = null;

      // The bowler's cycle: run-up, delivery, follow-through, then (between balls) the walk back.
      const rIn = f.runup;
      if (rIn > 0 && rIn < 1 && (prevRunup === 0 || prevRunup >= 1)) {
        delivered = false;
        postAt = -1;
        wicketAt = -1;
        fireworks.clear();
      }
      if (rIn >= 1) delivered = true;
      if ((rIn >= 1.9 || (rIn === 0 && delivered)) && postAt < 0) postAt = now;
      prevRunup = rIn;
      const bowlerR = rIn > 0 ? rIn : delivered ? 1.9 : 0;
      const walkBack = postAt >= 0 && bowlerR >= 1.9 ? Math.max(0, (now - postAt) / 1000 - 0.9) : 0;
      const wicket = f.umpire === "out" || f.stumpsBrokenFor !== null;
      // A replay keeps its own clock for the celebration, so nobody celebrates before the wicket in it.
      const replayCam = view.camera === "replay";
      if (replayCam) {
        if (!wicket) replayWicketAt = -1;
        else if (replayWicketAt < 0) replayWicketAt = now;
      } else {
        replayWicketAt = -1;
        if (wicket && wicketAt < 0) wicketAt = now;
      }
      const wAt = replayCam ? replayWicketAt : wicketAt;
      const celebrate = wAt >= 0 ? smooth((now - wAt) / 450) : 0;
      // The fielding side after a wicket: arms up, one after another, for about three seconds.
      const fieldCheer = (k: number) => (wAt < 0 ? 0 : clamp01((now - wAt - 120 - k * 70) / 380) * (1 - clamp01((now - wAt - 3400) / 700)));

      if (f.umpire !== signal) {
        signal = f.umpire;
        signalAt = now;
      }
      setBoards(signal === "out" ? "wicket" : signal === "four" ? "four" : signal === "six" ? "six" : signal === "wide" ? "wide" : null, now);
      stadium.tick(dt, f.excite);

      const ballT = f.ball ? g2t(f.ball.x, f.ball.y, f.ball.z, new Vector3()) : null;

      // Fielders walk in with the bowler and drift back between balls.
      const walkTarget = rIn > 0 ? smooth(span(rIn, 0.2, 1.0)) : 0;
      const prevWalk = walkIn;
      walkIn += (walkTarget - walkIn) * (1 - Math.exp(-dt / (walkTarget > walkIn ? 0.08 : 1.1)));
      walked += Math.abs(walkIn - prevWalk) * 2.2;
      const ready = rIn >= 0.8 ? smooth(span(rIn, 0.85, 1.05)) : 0;
      const nsTarget = rIn > 0 ? smooth(span(rIn, 0.3, 1.05)) : 0;
      const prevNs = nsBack;
      nsBack += (nsTarget - nsBack) * (1 - Math.exp(-dt / (nsTarget > nsBack ? 0.06 : 1.0)));
      nsWalked += Math.abs(nsBack - prevNs) * 1.5;
      const riseTarget = rIn >= 0.9 ? smooth(span(rIn, 0.93, 1.12)) : 0;
      keeperRise += (riseTarget - keeperRise) * (1 - Math.exp(-dt / (riseTarget > keeperRise ? 0.05 : 0.6)));

      // The batter and his stroke.
      let stroke: StrokeInput | null = null;
      if (f.stroke) {
        const target = clamp01(f.stroke.p);
        if (!strokeActive || target < strokeShown - 0.25) strokeShown = target;
        else strokeShown += (target - strokeShown) * (1 - Math.exp(-dt / 0.016));
        strokeActive = true;
        stroke = { shot: f.stroke.shot, p: strokeShown, angle: f.stroke.angle, contact: g2t(f.stroke.contact.x, f.stroke.contact.y, f.stroke.contact.z, new Vector3()) };
      } else {
        strokeActive = false;
        strokeShown = 0;
      }
      batterPose({ backlift: f.backlift ?? 0, stroke, leave: f.leave ?? 0, look: ballT ?? BOWLER_HEAD, celebrate: f.batterCelebrate ?? 0, t }, striker.buf, striker.sk, strikerBat);
      nonStrikerPose(NS_BASE, nsBack, nsWalked, nonStriker.buf, nonStriker.sk, nsBat, f.batterCelebrate ?? 0, t);
      bowlerPose({ r: bowlerR, walkBack, celebrate, t, style: f.bowlerStyle }, bowler.buf, bowler.sk, ballInHand);
      const bend = rIn > 0.5 && rIn < 1.6 ? smooth(span(rIn, 0.55, 0.92)) * (1 - smooth(span(rIn, 1.15, 1.6))) : 0;
      umpirePose(UMP_BASE, bend, signal, (now - signalAt) / 1000, t, umpire.buf, umpire.sk);
      const toKeeper = ballT && ballT.z < 1.2 ? ballT : null;
      keeperPose({ base: FIELD_T[KEEPER_INDEX]!, rise: keeperRise, ball: toKeeper, look: ballT ?? BATTER_EYE, celebrate: fieldCheer(0), t }, keeper.buf, keeper.sk);
      slipPose(SLIP_T, keeperRise, ballT ?? BATTER_EYE, slip.buf, slip.sk, fieldCheer(1), t);
      fielders.forEach((p, i) => fielderPose({ base: FIELD_T[i]!, walkIn, walked: walked + i * 0.7, ready, look: ballT ?? BATTER_EYE, t, seed: i, celebrate: fieldCheer(2 + i) }, p.buf, p.sk));

      viewPeople();
      figures.begin();
      figures.add(striker.sk, looks.striker);
      figures.add(nonStriker.sk, looks.nonStriker);
      figures.add(bowler.sk, looks.bowler);
      figures.add(umpire.sk, looks.umpire);
      figures.add(keeper.sk, looks.keeper);
      figures.add(slip.sk, looks.slip);
      fielders.forEach((p, i) => figures.add(p.sk, looks.field[i]!));
      figures.end();
      batStriker.place(strikerBat);
      batNonStriker.place(nsBat);
      stadium.stumpsBatter.update(f.stumpsBrokenFor, t);
      stadium.stumpsBowler.update(null, t);

      // Camera first: the ball's drawn size depends on its distance from it.
      const replay = view.camera === "replay";
      camera.aspect = W / H;
      if (replay) {
        // Side-on from the off side, level with the batter, drifting slowly round him.
        const k = clamp01(view.k);
        camera.fov = replayFov(W / H);
        camera.position.set(lerp(-7.6, -6.4, k), lerp(1.45, 1.8, k), lerp(3.4, -0.4, k));
        lookAt.set(0.1, 1.0, lerp(1.6, 0.7, k));
        camera.lookAt(lookAt);
      } else {
        // A fifty, a hundred, the winning runs: the director zooms the same long lens in on the striker.
        const k = smooth(clamp01(f.closeUp ?? 0));
        camera.fov = zoomFov(broadcastFov(W, H), 1 + (CLOSE_UP_ZOOM - 1) * k);
        camera.position.copy(BROADCAST_POS);
        lookAt.copy(BROADCAST_TARGET).lerp(CLOSE_UP_TARGET, k);
        camera.lookAt(lookAt);
      }
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();

      if (ballT) {
        if (replay) showBall(ballT, 3, 0.05, true);
        else showBall(ballT, 4.5, 0.085, true);
        const pts = (f.trail ?? []).map((b) => g2t(b.x, b.y, b.z, new Vector3()));
        if (pts.length > 1) showTrail(pts, ball.scale.x);
        else trail.count = 0;
      } else if (bowlerR > 0 && bowlerR < 1) {
        showBall(ballInHand, 2.5, 0.045, false);
        trail.count = 0;
      } else {
        showBall(null, 0, 0, false);
        trail.count = 0;
      }

      if (f.marker && f.marker.alpha > 0) {
        marker.visible = true;
        g2t(f.marker.x, 0.016, f.marker.z, marker.position);
        marker.scale.setScalar(0.28 + Math.sin(t * 8) * 0.03);
        markerRingMat.opacity = f.marker.alpha;
        markerFillMat.opacity = 0.3 * f.marker.alpha;
      } else marker.visible = false;

      aimSun(tmp.set(0, 0, 9), 24);
      render();
    },

    renderFlight(ff) {
      if (lost) return;
      const now = performance.now();
      const dt = tick();
      const t = ff.t;
      const fl = ff.flight;
      if (looks.update(ff.kits ?? { batting: BATTING, fielding: FIELDING })) {
        stadium.setCrowdColours(crowdColours(looks.key));
        const current = new Set(looks.all());
        humans?.forget((look) => current.has(look));
      }

      if (fl !== lastFlight) {
        // A new flight: work out its path once.
        lastFlight = fl;
        fired = false;
        flightCamSet = false;
        history.length = 0;
        if (ff.start) g2t(ff.start.x, Math.max(0.05, ff.start.y), ff.start.z, flightStart);
        else flightStart.set(-0.1, 0.6, 0.7);
        path = flightPath(fl, flightStart);
        throwCam = false;
        // A catch a long way from the nearest fielder is taken diving, low down at full stretch.
        diveCatch = false;
        if (fl.caught && fl.distance > 0.12) {
          let nearest = Infinity;
          for (let i = 0; i < KEEPER_INDEX; i++) nearest = Math.min(nearest, Math.hypot(FIELD_T[i]!.x - path.end.x, FIELD_T[i]!.z - path.end.z));
          if (nearest > DIVE_CATCH_M) {
            diveCatch = true;
            path.end.y = 0.55;
          }
        }
      }
      const pth = path!;
      const p = clamp01(fl.p);
      // After a ball is stopped in the field: the throw back to the keeper (game metres, shared with the 2D view).
      const thr = throwIn(fl, ff.after ?? 0);
      const ballPos = thr ? g2t(thr.ball.x, thr.ball.y, thr.ball.z, thrownBall) : flightBallAt(pth, p, new Vector3());
      // The tail: where the ball was a moment ago along its path, the same at any frame rate.
      history.length = 0;
      for (let k = TRAIL; k >= 1; k--) history.push(flightBallAt(pth, Math.max(0, p - k * 0.011), new Vector3()));
      const six = fl.distance > 1 && fl.airborne;
      const four = fl.runs === 4;

      // The crowd, the boards and, for a six, fireworks over the stand where it landed.
      setBoards(six && p > 0.55 ? "six" : four && p > 0.8 ? "four" : fl.caught && p > 0.97 ? "wicket" : null, now);
      stadium.tick(dt, ff.excite);
      if (six && p >= 0.62 && !fired) {
        fired = true;
        const out = tmp.copy(pth.end).sub(FIELD_CENTRE).setY(0).normalize();
        const side = tmp2.crossVectors(UP, out).normalize();
        const palette = ["#ffd34d", "#ff4fa3", "#4fd8ff", "#ffffff", "#7dff6a", "#ff8a3d"];
        for (let k = 0; k < 5; k++) {
          const at = new Vector3()
            .copy(pth.end)
            .setY(0)
            .addScaledVector(out, 14 + Math.random() * 10)
            .addScaledVector(side, (k - 2) * 11 + (Math.random() - 0.5) * 5)
            .setY(pth.end.y + 20 + Math.random() * 10);
          fireworks.burst(at, new Color(palette[k % palette.length]!), 230);
        }
      }
      fireworks.update(dt);

      // Who chases: the fielder nearest where the ball is going (the keeper takes the edges behind).
      const E = pth.end;
      const caughtBehind = fl.caught && fl.distance <= 0.12;
      let chaser = -1;
      if (!caughtBehind && fl.distance > 0.15) {
        let best = Infinity;
        for (let i = 0; i < KEEPER_INDEX; i++) {
          const d = Math.hypot(FIELD_T[i]!.x - E.x, FIELD_T[i]!.z - E.z);
          if (d < best) {
            best = d;
            chaser = i;
          }
        }
      }
      const target = new Vector3(E.x, 0, E.z);
      if (!fl.caught) target.multiplyScalar(0.92);
      // Never past the rope.
      tmp.subVectors(target, FIELD_CENTRE).setY(0);
      if (tmp.length() > ROPE_R - 1.2) target.copy(FIELD_CENTRE).addScaledVector(tmp.normalize(), ROPE_R - 1.2).setY(0);

      viewPeople();
      figures.begin();
      fielders.forEach((pp, i) => {
        if (i === chaser) {
          const base = FIELD_T[i]!;
          const m = fl.caught ? Math.min(1, p * 1.6) : Math.min(1, p * 1.2);
          const at = tmp.copy(base).lerp(target, m);
          const yaw = yawToward(base, target);
          if (m < 1) runnerPose(at, yaw, base.distanceTo(at) * 1.9, 1, ballPos, pp.buf, pp.sk, null);
          else if (thr && (ff.after ?? 0) > THROW_GATHER_S) {
            // Up, side-on to the keeper, and the throw: the ball is in his hand until he lets it go.
            const keeperAt = FIELD_T[KEEPER_INDEX]!;
            throwPose(at, yawToward(at, keeperAt), thr.arm, thr.flight > 0 ? Math.min(1, thr.flight * thr.airTime * 2.5) : 0, keeperAt, pp.buf, pp.sk, throwHand);
            if (thr.flight <= 0) ballPos.copy(throwHand);
          } else {
            const style: CatchStyle = fl.caught ? (diveCatch ? "divecatch" : "catch") : six ? "watch" : four ? "dive" : "stop";
            const k = fl.caught ? span(p, diveCatch ? 0.7 : 0.62, 1) : four ? span(p, 0.83, 1) : span(p, 0.83, 1);
            // A catcher stands just behind where the ball comes down, so it drops into his hands;
            // a diving catcher takes off a body length short of it and flies on to it.
            if (fl.caught) at.addScaledVector(tmp2.set(Math.sin(yaw), 0, Math.cos(yaw)), diveCatch ? -1.15 : -0.32);
            chaseEndPose(at, yaw, style, k, ballPos, pp.buf, pp.sk);
          }
        } else {
          fielderPose({ base: FIELD_T[i]!, walkIn: 1, walked: 0, ready: 0.25, look: ballPos, t, seed: i }, pp.buf, pp.sk);
        }
        figures.add(pp.sk, looks.field[i]!);
      });

      // Batters: running between the wickets, or meeting mid-pitch after a boundary.
      const runs = fl.runs > 0 && fl.runs < 4 && !fl.caught ? fl.runs : 0;
      if (runs > 0) {
        const leg = Math.min(runs, p * runs * 1.15);
        const along = leg % 2 < 1 ? leg % 1 : 1 - (leg % 1);
        const outward = leg % 2 < 1;
        const done = leg >= runs;
        const zS = along * PITCH_LENGTH;
        const zN = PITCH_LENGTH - along * PITCH_LENGTH;
        const sAt = tmp.set(-0.8, 0, Math.max(0.6, Math.min(PITCH_LENGTH - 0.6, zS)));
        const nAt = tmp2.set(0.8, 0, Math.max(0.6, Math.min(PITCH_LENGTH - 0.6, zN)));
        if (done) {
          batterWatchPose(sAt, outward ? 0 : Math.PI, ballPos, 0, striker.buf, striker.sk, strikerBat);
          batterWatchPose(nAt, outward ? Math.PI : 0, ballPos, 0, nonStriker.buf, nonStriker.sk, nsBat);
        } else {
          const phase = leg * PITCH_LENGTH * 1.7;
          runnerPose(sAt, outward ? 0 : Math.PI, phase, 1, ballPos, striker.buf, striker.sk, strikerBat);
          runnerPose(nAt, outward ? Math.PI : 0, phase + 1.3, 1, ballPos, nonStriker.buf, nonStriker.sk, nsBat);
        }
      } else if ((six || four) && !fl.caught) {
        // They walk down to meet in the middle.
        const k = smooth(span(p, 0.3, 1));
        const sAt = tmp.set(lerp(0.24, -0.25, k), 0, lerp(0.7, 9.4, k));
        const nAt = tmp2.set(lerp(2.1, 0.25, k), 0, lerp(19.2, 10.7, k));
        if (k > 0 && k < 1) {
          runnerPose(sAt, 0, k * 9 * 2.2, 0.2, ballPos, striker.buf, striker.sk, strikerBat);
          runnerPose(nAt, Math.PI, k * 9 * 2.2, 0.2, ballPos, nonStriker.buf, nonStriker.sk, nsBat);
        } else {
          batterWatchPose(sAt, 0, k >= 1 ? nAt : ballPos, 0, striker.buf, striker.sk, strikerBat);
          batterWatchPose(nAt, Math.PI, k >= 1 ? sAt : ballPos, 0, nonStriker.buf, nonStriker.sk, nsBat);
        }
      } else {
        batterWatchPose(tmp.set(0.24, 0, 0.7), -Math.PI / 2, ballPos, fl.caught ? smooth(span(p, 0.8, 1)) : 0, striker.buf, striker.sk, strikerBat);
        batterWatchPose(tmp2.copy(NS_BASE).setZ(NS_BASE.z - 1.2), Math.PI, ballPos, 0, nonStriker.buf, nonStriker.sk, nsBat);
      }
      figures.add(striker.sk, looks.striker);
      figures.add(nonStriker.sk, looks.nonStriker);
      batStriker.place(strikerBat);
      batNonStriker.place(nsBat);

      // The bowler watches from the end of his follow-through; the keeper and slip from behind the stumps.
      fielderPose({ base: bowlerRoot(1.9, new Vector3()), walkIn: 0, walked: 0, ready: 0, look: ballPos, t, seed: 11 }, bowler.buf, bowler.sk);
      figures.add(bowler.sk, looks.bowler);
      const sig: UmpireSignal = p > 0.92 ? (six ? "six" : four ? "four" : fl.caught ? "out" : "none") : "none";
      if (sig !== signal) {
        signal = sig;
        signalAt = now;
      }
      umpirePose(UMP_BASE, 0, signal, (now - signalAt) / 1000, t, umpire.buf, umpire.sk);
      figures.add(umpire.sk, looks.umpire);
      // The keeper takes the throw over the stumps, as he takes an edge.
      const takesThrow = !!thr && thr.flight > 0.45;
      keeperPose({ base: FIELD_T[KEEPER_INDEX]!, rise: 1, ball: caughtBehind || takesThrow ? ballPos : null, look: ballPos }, keeper.buf, keeper.sk);
      figures.add(keeper.sk, looks.keeper);
      slipPose(SLIP_T, 0.3, ballPos, slip.buf, slip.sk);
      figures.add(slip.sk, looks.slip);
      figures.end();
      stadium.stumpsBatter.update(null, t);
      stadium.stumpsBowler.update(null, t);
      marker.visible = false;

      // The camera: a "spider-cam" that chases the ball from behind and above,
      // so the ball, the fielder going after it and the catch or the rope
      // are all close enough to see. It trails a fraction of a second behind,
      // so a hard-hit ball runs ahead in the picture instead of whipping it round.
      const S = pth.start;
      const D = tmp.set(E.x - S.x, 0, E.z - S.z);
      const run = D.length();
      if (run < 1e-3) D.set(0, 0, 1);
      D.normalize();
      const Q = tmp2.crossVectors(UP, D).normalize();
      // Further back once a six is coming down, so the landing, the crowd and the fireworks fit.
      const behind = 12.5 + run * 0.06 + (six ? 9 * smooth(span(p, 0.6, 1)) : 0);
      // Always above the ball, looking down on it: a white ball reads against grass, not against sky.
      const camY = Math.max(8 + ballPos.y * 0.55, ballPos.y + 4.5);
      const want = new Vector3(ballPos.x, 0, ballPos.z)
        .addScaledVector(D, -behind)
        .addScaledVector(Q, 4.5)
        .addScaledVector(UP, camY);
      if (thr && (ff.after ?? 0) > THROW_GATHER_S) {
        // The throw: cut to behind the fielder, looking past him to the keeper, so the ball is
        // seen all the way in. A cut, not a pan, as a TV director makes it.
        const from = g2t(thr.from.x, 0, thr.from.z, tmp);
        const toward = tmp2.copy(FIELD_T[KEEPER_INDEX]!).sub(from).setY(0);
        const reach = toward.length();
        toward.normalize();
        const side = new Vector3().crossVectors(UP, toward).normalize();
        want.copy(from).addScaledVector(toward, -9).addScaledVector(side, 2.6).addScaledVector(UP, 4.2);
        if (!throwCam) flightCam.copy(want);
        else flightCam.lerp(want, 1 - Math.exp(-Math.max(0, dt) / 0.3));
        throwCam = true;
        camera.position.copy(flightCam);
        lookAt.copy(from).addScaledVector(toward, reach * 0.55).setY(1.1);
      } else {
        if (!flightCamSet || dt <= 0) flightCam.copy(want);
        else flightCam.lerp(want, 1 - Math.exp(-dt / 0.12));
        camera.position.copy(flightCam);
        lookAt.copy(ballPos).addScaledVector(D, 4).addScaledVector(UP, -1.2);
        // A six: tilt up toward the fireworks once it is in the crowd.
        if (six) lookAt.y += 9 * smooth(span(p, 0.8, 1));
      }
      flightCamSet = true;
      camera.fov = flightFov(W / H);
      camera.aspect = W / H;
      camera.lookAt(lookAt);
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();

      showBall(ballPos, 3.5, 0.08, true);
      if (p < 1 && history.length > 1) showTrail(history, ball.scale.x);
      else trail.count = 0;
      aimSun(tmp.set(ballPos.x, 0, ballPos.z), 30);
      render();
    },

    dispose() {
      canvas.removeEventListener("webglcontextlost", onLost);
      stadium.dispose();
      disposed = true;
      people.dispose();
      humans?.dispose();
      looks.dispose();
      batStriker.dispose();
      batNonStriker.dispose();
      for (const g of [ballGeo, shadowGeo, trailGeo, markerRingGeo, markerFillGeo]) g.dispose();
      for (const m of [ballMat, rimMat, shadowMat, trailMat, markerRingMat, markerFillMat, halo.material]) m.dispose();
      glow.dispose();
      fireworks.dispose();
      sun.shadow.map?.dispose();
      renderer.dispose();
      lost = true;
    },
  };
  return api;
}
