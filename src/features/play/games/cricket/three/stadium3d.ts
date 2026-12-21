import {
  AdditiveBlending,
  BackSide,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  CircleGeometry,
  Color,
  CylinderGeometry,
  DoubleSide,
  Group,
  LatheGeometry,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  SRGBColorSpace,
  ShaderMaterial,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  TorusGeometry,
  Vector2,
  Vector3,
  type Material,
  type Texture,
} from "three";
import { PITCH_LENGTH } from "../broadcast";
import type { Ground, Pitch, Weather } from "../prefs";
import { UP } from "./math3d";
import {
  CROWD_GRID,
  PITCH_TEX,
  boardTexture,
  crowdTexture,
  glareTexture,
  grassTexture,
  lampTexture,
  pitchTexture,
  squareTexture,
  type BoardMode,
} from "./textures3d";

/**
 * The ground: grass, the square and the pitch with its creases, the rope,
 * the LED boards, two tiers of stands full of people, the sightscreens and
 * the floodlight towers, under a sky. Built once.
 *
 * Measurements follow broadcast.ts so the 3D ground lines up with the game:
 * the boundary is a circle of 64 m round the middle of the pitch.
 */

export const FIELD_CENTRE = new Vector3(0, 0, PITCH_LENGTH / 2);
export const BOUNDARY_R = 64;
export const ROPE_R = BOUNDARY_R - 1.5;
export const BOARD_R = 65.5;
export const STAND_FRONT_R = 70;

/** The stands' cross-section: radius from the middle, height. */
const LOWER: [Vector2, Vector2] = [new Vector2(70, 2.4), new Vector2(92, 14.5)];
const UPPER: [Vector2, Vector2] = [new Vector2(92, 17.8), new Vector2(112, 33)];
const ROOF_Y = 39.5;

/** How high the stand is at a distance from the middle of the ground: where a six comes down. */
export function standHeightAt(r: number): number {
  if (r < STAND_FRONT_R) return 0;
  if (r <= LOWER[1].x) return LOWER[0].y + ((r - LOWER[0].x) / (LOWER[1].x - LOWER[0].x)) * (LOWER[1].y - LOWER[0].y);
  if (r <= UPPER[1].x) return UPPER[0].y + ((r - UPPER[0].x) / (UPPER[1].x - UPPER[0].x)) * (UPPER[1].y - UPPER[0].y);
  return UPPER[1].y;
}

/** Direction to the sun (three.js): high, behind the broadcast camera and to its left. */
export const SUN_DIR = new Vector3(-0.5, 1.0, 0.55).normalize();

const SKY_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww; // on the far plane, behind everything
}`;

const SKY_FRAG = /* glsl */ `
uniform vec3 zenith;
uniform vec3 horizon;
uniform vec3 haze;
uniform vec3 sunDir;
uniform float time;
uniform float night;
varying vec3 vDir;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  vec3 col = mix(horizon, zenith, pow(clamp(h, 0.0, 1.0), 0.55));
  col = mix(col, haze, smoothstep(0.06, -0.04, h));
  // Fair-weather clouds: soft, drifting, thinning toward the horizon.
  if (h > 0.0) {
    vec2 p = d.xz / (h + 0.18) * 1.7 + vec2(time * 0.006, 0.0);
    float c = noise(p) * 0.55 + noise(p * 2.1) * 0.28 + noise(p * 4.3) * 0.17;
    c = smoothstep(0.56, 0.86, c) * smoothstep(0.0, 0.25, h);
    // By night the clouds are faint grey, lit from below by the ground's floodlights.
    col = mix(col, mix(vec3(1.0), vec3(0.16, 0.18, 0.26), night), c * mix(0.7, 0.45, night));
    // A few stars, high up, where the floodlights' glow doesn't reach.
    float star = step(0.9985, hash(floor(d.xz / (h + 0.05) * 160.0))) * smoothstep(0.25, 0.6, h) * night;
    col += vec3(star * 0.8);
  }
  float s = max(dot(d, sunDir), 0.0);
  col += vec3(1.0, 0.95, 0.86) * (pow(s, 900.0) * 5.0 + pow(s, 10.0) * 0.16) * (1.0 - night);
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const CROWD_VERT = /* glsl */ `
varying vec2 vUv;
varying vec3 vWorld;
varying vec3 vNormalW;
void main() {
  vUv = uv;
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  vNormalW = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const CROWD_FRAG = /* glsl */ `
uniform sampler2D map;
uniform vec2 tiles;
uniform vec2 grid;
uniform float time;
uniform float excite;
uniform vec3 sunDir;
uniform vec3 centre;
uniform float roofY;
uniform float lightLevel;
varying vec2 vUv;
varying vec3 vWorld;
varying vec3 vNormalW;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
void main() {
  vec2 uv = vUv * tiles;
  vec2 cell = floor(uv * grid);
  vec2 inCell = fract(uv * grid);
  float h = hash(cell);
  // Everyone jumps on their own beat when the crowd is up...
  float jump = max(0.0, sin(time * 13.0 + h * 40.0)) * excite * 0.42;
  // ...and a Mexican wave runs round the ground.
  float crestAt = fract(time * 0.07);
  float d = abs(fract(vUv.x - crestAt + 0.5) - 0.5);
  float wave = smoothstep(0.035, 0.0, d) * clamp(excite * 1.6, 0.0, 1.0);
  float lift = jump + wave * 0.55;
  vec2 suv = (cell + vec2(inCell.x, max(0.02, inCell.y - lift))) / grid;
  vec4 tex = textureGrad(map, suv, dFdx(uv), dFdy(uv));
  vec3 n = normalize(vNormalW);
  if (dot(n, centre - vWorld) < 0.0) n = -n;
  float light = 0.62 + 0.55 * clamp(dot(n, sunDir), 0.0, 1.0);
  light *= 1.0 - 0.42 * smoothstep(roofY - 10.0, roofY - 3.0, vWorld.y);
  light *= lightLevel;
  vec3 col = tex.rgb * light * (1.0 + wave * 0.35);
  // Phone torches and camera flashes.
  float flash = step(1.0 - 0.008 * excite, hash(cell + floor(time * 9.0))) * step(0.3, excite);
  col = mix(col, vec3(1.0), flash);
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export class Stumps {
  readonly group = new Group();
  private readonly stumps: Mesh[] = [];
  private readonly bails: Mesh[] = [];
  private readonly material: MeshStandardMaterial;
  private readonly bailMaterial: MeshStandardMaterial;
  private readonly stumpGeo: BufferGeometry;
  private readonly bailGeo: BufferGeometry;
  private readonly texture: Texture;
  private readonly z: number;

  constructor(z: number) {
    this.z = z;
    // White stumps with the sponsor band near the top (as in the 2D view).
    const c = document.createElement("canvas");
    c.width = 4;
    c.height = 64;
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "#f6efe0";
    ctx.fillRect(0, 0, 4, 64);
    ctx.fillStyle = "#d33";
    ctx.fillRect(0, Math.round(64 * 0.2), 4, Math.round(64 * 0.08));
    this.texture = new CanvasTexture(c);
    this.texture.colorSpace = SRGBColorSpace;
    this.material = new MeshStandardMaterial({ map: this.texture, roughness: 0.55, emissive: new Color("#ff2a4d"), emissiveIntensity: 0 });
    this.bailMaterial = new MeshStandardMaterial({ color: "#f6efe0", roughness: 0.55, emissive: new Color("#ff2a4d"), emissiveIntensity: 0 });
    this.stumpGeo = new CylinderGeometry(0.019, 0.019, 0.711, 10);
    this.stumpGeo.translate(0, 0.711 / 2, 0);
    this.bailGeo = new CylinderGeometry(0.009, 0.009, 0.11, 6);
    this.bailGeo.rotateZ(Math.PI / 2);
    for (const x of [-0.114, 0, 0.114]) {
      const m = new Mesh(this.stumpGeo, this.material);
      m.position.set(x, 0, z);
      m.castShadow = true;
      this.stumps.push(m);
      this.group.add(m);
    }
    for (const side of [-1, 1]) {
      const b = new Mesh(this.bailGeo, this.bailMaterial);
      b.position.set(side * 0.057, 0.72, z);
      b.castShadow = true;
      this.bails.push(b);
      this.group.add(b);
    }
  }

  /** brokenFor: seconds since the ball hit them, or null. Follows the 2D view's animation, mirrored into three.js. */
  update(brokenFor: number | null, t: number): void {
    const dir = new Vector3();
    this.stumps.forEach((m, i) => {
      if (brokenFor === null) {
        m.quaternion.identity();
        return;
      }
      const lean = Math.min(1, brokenFor * 4) * ((i - 1) || 0.6) * 0.5;
      dir.set(lean * 0.4, 0.711 - Math.abs(lean) * 0.2, -Math.abs(lean) * 0.4).normalize();
      m.quaternion.setFromUnitVectors(UP, dir);
    });
    this.bails.forEach((b, i) => {
      const side = i === 0 ? -1 : 1;
      if (brokenFor === null) {
        b.position.set(side * 0.057, 0.72, this.z);
        b.rotation.set(0, 0, 0);
        return;
      }
      const f = brokenFor;
      const y = 0.72 + f * 3.2 - f * f * 6;
      b.position.set(side * (0.057 + f * 2.2), Math.max(0.01, y), this.z - f * 2.5);
      b.rotation.set(0, 0, y > 0.01 ? f * 12 * side : 0);
    });
    // LED stumps: they flash when the bails come off.
    const glow = brokenFor === null ? 0 : Math.max(0, 1 - brokenFor / 2.2) * (Math.sin(t * 28) > 0 ? 1.6 : 0.5);
    this.material.emissiveIntensity = glow;
    this.bailMaterial.emissiveIntensity = glow;
  }

  dispose(): void {
    this.stumpGeo.dispose();
    this.bailGeo.dispose();
    this.material.dispose();
    this.bailMaterial.dispose();
    this.texture.dispose();
  }
}

export interface Stadium {
  group: Group;
  sky: Mesh;
  skyMaterial: ShaderMaterial;
  setBoards(mode: BoardMode): void;
  /** A night match: a dark sky with a few stars, the floodlights glaring, the stands dimmer than the field. */
  setNight(on: boolean): void;
  /** The day's pitch (its colour: straw, a green top, dry dust) and sky (clear, overcast, hazy). */
  setConditions(pitch: Pitch, weather: Weather): void;
  /** The stadium: the big two-tier bowl, the open sandstone Oval by the sea, or the old terracotta Fort Ground. */
  setGround(ground: Ground): void;
  /** Repaints the crowd with blocks of each side's supporters. */
  setCrowdColours(colours: readonly string[]): void;
  /** Moves the LED boards' text along and the crowd's clock on; excite 0..1 is how loud the crowd is. */
  tick(dt: number, excite: number): void;
  stumpsBatter: Stumps;
  stumpsBowler: Stumps;
  dispose(): void;
}

/** A flat strip on the ground from a to b (centre line), w wide, as triangles. */
function stripes(segments: Array<[number, number, number, number, number]>, y: number): BufferGeometry {
  const pos: number[] = [];
  for (const [x1, z1, x2, z2, w] of segments) {
    const dx = x2 - x1;
    const dz = z2 - z1;
    const len = Math.hypot(dx, dz) || 1;
    const nx = (-dz / len) * (w / 2);
    const nz = (dx / len) * (w / 2);
    const a = [x1 + nx, y, z1 + nz];
    const b = [x2 + nx, y, z2 + nz];
    const c = [x2 - nx, y, z2 - nz];
    const d = [x1 - nx, y, z1 - nz];
    // Wound so the face points up.
    pos.push(...a, ...b, ...c, ...a, ...c, ...d);
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
  g.computeVertexNormals();
  return g;
}

function lathe(a: Vector2, b: Vector2, segments: number): LatheGeometry {
  return new LatheGeometry([a, b], segments);
}

export function buildStadium(anisotropy: number, teamColours: readonly string[]): Stadium {
  const group = new Group();
  const disposables: Array<{ dispose(): void }> = [];
  const keep = <T extends { dispose(): void }>(x: T): T => {
    disposables.push(x);
    return x;
  };
  const add = (geo: BufferGeometry, mat: Material, cast = false, receive = false): Mesh => {
    keep(geo);
    const m = new Mesh(geo, mat);
    m.castShadow = cast;
    m.receiveShadow = receive;
    group.add(m);
    return m;
  };
  const cx = FIELD_CENTRE.x;
  const cz = FIELD_CENTRE.z;

  // Sky dome (follows the camera).
  const skyMaterial = keep(
    new ShaderMaterial({
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
      uniforms: {
        zenith: { value: new Color("#4f9be0") },
        horizon: { value: new Color("#cfe6f6") },
        haze: { value: new Color("#b9cfdc") },
        sunDir: { value: SUN_DIR },
        time: { value: 0 },
        night: { value: 0 },
      },
      side: BackSide,
      depthWrite: false,
    })
  );
  const skyGeo = keep(new SphereGeometry(500, 32, 16));
  const sky = new Mesh(skyGeo, skyMaterial);
  sky.frustumCulled = false;
  sky.renderOrder = -10;
  group.add(sky);

  // Grass: a disc out to the stands, textured in world metres (one tile = 10 m, two stripes).
  const grass = keep(grassTexture(anisotropy));
  const groundGeo = new CircleGeometry(STAND_FRONT_R + 0.6, 160);
  groundGeo.rotateX(-Math.PI / 2);
  groundGeo.translate(cx, 0, cz);
  const gp = groundGeo.getAttribute("position");
  const guv = groundGeo.getAttribute("uv");
  for (let i = 0; i < gp.count; i++) guv.setXY(i, gp.getX(i) / 10, -gp.getZ(i) / 10);
  guv.needsUpdate = true;
  add(groundGeo, keep(new MeshStandardMaterial({ map: grass, roughness: 0.96, metalness: 0 })), false, true);

  // The square, paler and close-mown.
  const squareTex = keep(squareTexture(anisotropy));
  const squareGeo = new PlaneGeometry(24, 36);
  squareGeo.rotateX(-Math.PI / 2);
  squareGeo.translate(cx, 0.004, cz);
  add(
    squareGeo,
    keep(new MeshStandardMaterial({ map: squareTex, transparent: true, depthWrite: false, roughness: 0.95, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 })),
    false,
    true
  );

  // The pitch.
  const pitchTex = keep(pitchTexture(anisotropy));
  const pitchGeo = new PlaneGeometry(PITCH_TEX.halfWidth * 2, PITCH_TEX.zTo - PITCH_TEX.zFrom);
  pitchGeo.rotateX(-Math.PI / 2);
  pitchGeo.translate(0, 0.008, (PITCH_TEX.zFrom + PITCH_TEX.zTo) / 2);
  const pitchMat = keep(new MeshStandardMaterial({ map: pitchTex, roughness: 0.92, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
  add(pitchGeo, pitchMat, false, true);

  // Creases at both ends (the 2D view's lines, in metres).
  const crease: Array<[number, number, number, number, number]> = [];
  for (const [stumpZ, dir] of [
    [0, 1],
    [PITCH_LENGTH, -1],
  ] as const) {
    const popping = stumpZ + dir * 1.22;
    crease.push([-1.83, popping, 1.83, popping, 0.05]);
    crease.push([-1.32, stumpZ, 1.32, stumpZ, 0.05]);
    for (const x of [-1.32, 1.32]) crease.push([x, stumpZ - dir * 0.6, x, popping, 0.05]);
  }
  add(
    stripes(crease, 0.013),
    keep(new MeshStandardMaterial({ color: "#ffffff", emissive: new Color("#8a8a8a"), roughness: 0.8, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 })),
    false,
    true
  );

  // The 30-yard circle, dashed.
  const dashes: Array<[number, number, number, number, number]> = [];
  const R30 = 27.4;
  const nDash = 76;
  for (let k = 0; k < nDash; k++) {
    const a0 = (k / nDash) * Math.PI * 2;
    const a1 = a0 + (Math.PI * 2) / nDash / 2;
    dashes.push([cx + Math.sin(a0) * R30, cz + Math.cos(a0) * R30, cx + Math.sin(a1) * R30, cz + Math.cos(a1) * R30, 0.08]);
  }
  add(stripes(dashes, 0.006), keep(new MeshBasicMaterial({ color: "#ffffff", transparent: true, opacity: 0.55, depthWrite: false })));

  // The rope.
  const ropeGeo = new TorusGeometry(ROPE_R, 0.065, 6, 480);
  ropeGeo.rotateX(Math.PI / 2);
  ropeGeo.translate(cx, 0.065, cz);
  add(ropeGeo, keep(new MeshStandardMaterial({ color: "#f5f5f0", roughness: 0.6 })), true, false);

  // LED boards round the field.
  const boardTextures: Record<BoardMode, Texture> = {
    normal: keep(boardTexture("normal", anisotropy)),
    four: keep(boardTexture("four", anisotropy)),
    six: keep(boardTexture("six", anisotropy)),
    wicket: keep(boardTexture("wicket", anisotropy)),
    wide: keep(boardTexture("wide", anisotropy)),
  };
  for (const t of Object.values(boardTextures)) t.repeat.set(-26, 1);
  const boardMat = keep(new MeshBasicMaterial({ map: boardTextures.normal, side: BackSide }));
  const boardGeo = new CylinderGeometry(BOARD_R, BOARD_R, 0.9, 240, 1, true);
  boardGeo.translate(cx, 0.45, cz);
  add(boardGeo, boardMat);
  // A dark lip along the top of the boards.
  const lipGeo = new TorusGeometry(BOARD_R + 0.05, 0.05, 4, 240);
  lipGeo.rotateX(Math.PI / 2);
  lipGeo.translate(cx, 0.92, cz);
  add(lipGeo, keep(new MeshStandardMaterial({ color: "#14182a", roughness: 0.8 })));

  // Stands.
  const concrete = keep(new MeshStandardMaterial({ color: "#2a3352", roughness: 0.9, side: DoubleSide }));
  const crowdTex = keep(crowdTexture(anisotropy, teamColours));
  const crowdMaterial = keep(
    new ShaderMaterial({
      vertexShader: CROWD_VERT,
      fragmentShader: CROWD_FRAG,
      uniforms: {
        map: { value: crowdTex },
        tiles: { value: new Vector2(15, 2.4) },
        grid: { value: new Vector2(CROWD_GRID.cols, CROWD_GRID.rows) },
        time: { value: 0 },
        excite: { value: 0 },
        sunDir: { value: SUN_DIR },
        centre: { value: FIELD_CENTRE },
        roofY: { value: ROOF_Y },
        lightLevel: { value: 1 },
      },
      side: DoubleSide,
    })
  );
  const SEG = 180;
  const ring = (geo: LatheGeometry, mat: Material) => {
    geo.translate(cx, 0, cz);
    return add(geo, mat);
  };
  ring(lathe(new Vector2(STAND_FRONT_R, 0), LOWER[0], SEG), concrete);
  ring(lathe(LOWER[0], LOWER[1], SEG), crowdMaterial);
  const bandMat = keep(new MeshStandardMaterial({ color: "#1b2136", roughness: 0.8, side: DoubleSide }));
  ring(lathe(LOWER[1], UPPER[0], SEG), bandMat);
  // The upper tier has more seats per row: more tiles round, the same rows up.
  const upperMat = crowdMaterial.clone();
  keep(upperMat);
  upperMat.uniforms.tiles = { value: new Vector2(19, 2.2) };
  upperMat.uniforms.map = crowdMaterial.uniforms.map!;
  const upperTier = ring(lathe(UPPER[0], UPPER[1], SEG), upperMat);
  const upperWall = ring(lathe(UPPER[1], new Vector2(UPPER[1].x, ROOF_Y - 2), SEG), concrete);
  // Roof canopy over the upper tier.
  // The underside is lit mostly by light bounced off the grass: a little glow keeps it grey, not olive.
  const canopyMat = keep(new MeshStandardMaterial({ color: "#8a909c", emissive: new Color("#3a3f4a"), roughness: 0.7, side: DoubleSide }));
  const canopy = ring(lathe(new Vector2(86, ROOF_Y), new Vector2(UPPER[1].x + 1.5, ROOF_Y - 2), SEG), canopyMat);
  const roofEdgeMat = keep(new MeshStandardMaterial({ color: "#e9edf3", roughness: 0.5, side: DoubleSide }));
  const roofEdge = ring(lathe(new Vector2(86, ROOF_Y - 0.9), new Vector2(86, ROOF_Y), SEG), roofEdgeMat);
  /*
    The three stadiums (21 December 2026: "weather and stadium variations"),
    our own designs. The Pearl Bowl is the big two-tier ground under a roof.
    The Harbour Oval is open, one sandstone tier with the sky over it. The
    Fort Ground is old: terracotta stands under a cream roof with a gold edge.
  */
  const GROUND_LOOK: Record<Ground, { concrete: string; band: string; canopy: string; canopyGlow: string; edge: string; upper: boolean }> = {
    bowl: { concrete: "#2a3352", band: "#1b2136", canopy: "#8a909c", canopyGlow: "#3a3f4a", edge: "#e9edf3", upper: true },
    oval: { concrete: "#cdbf9e", band: "#b09f7c", canopy: "#8a909c", canopyGlow: "#3a3f4a", edge: "#e9edf3", upper: false },
    fort: { concrete: "#7a3e2a", band: "#55291c", canopy: "#efe4cc", canopyGlow: "#5a4c38", edge: "#c9a24a", upper: true },
  };
  const setGround = (ground: Ground) => {
    const look = GROUND_LOOK[ground];
    concrete.color.set(look.concrete);
    bandMat.color.set(look.band);
    canopyMat.color.set(look.canopy);
    canopyMat.emissive.set(look.canopyGlow);
    roofEdgeMat.color.set(look.edge);
    for (const m of [upperTier, upperWall, canopy, roofEdge]) m.visible = look.upper;
  };

  // Sightscreens at both ends, standing on posts just behind the boards:
  // black, so a white ball shows against them.
  const screenMat = keep(new MeshStandardMaterial({ color: "#0e121c", roughness: 0.95 }));
  const frameMat = keep(new MeshStandardMaterial({ color: "#3a4256", roughness: 0.7, metalness: 0.2 }));
  for (const sgn of [-1, 1]) {
    const z = cz + sgn * (BOARD_R + 2.2);
    const screen = new BoxGeometry(24, 6.4, 0.35);
    screen.translate(0, 4.4, z);
    add(screen, screenMat);
    const frame = new BoxGeometry(24.6, 0.35, 0.5);
    frame.translate(0, 7.7, z);
    add(frame, frameMat);
    for (const x of [-11, -3.7, 3.7, 11]) {
      const post = new BoxGeometry(0.3, 1.25, 0.3);
      post.translate(x, 0.62, z);
      add(post, frameMat);
    }
  }

  // Floodlight towers.
  const poleMat = keep(new MeshStandardMaterial({ color: "#8a919e", roughness: 0.6, metalness: 0.3 }));
  const lampTex = keep(lampTexture());
  const headMat = keep(new MeshStandardMaterial({ color: "#ffffff", map: lampTex, emissiveMap: lampTex, emissive: new Color("#ffffff"), emissiveIntensity: 0.5, roughness: 0.5 }));
  // The lamps' glare at night: a soft white glow on each head, seen from anywhere in the ground.
  const glareTex = keep(glareTexture());
  const glareMat = keep(new SpriteMaterial({ map: glareTex, color: "#f4f7ff", blending: AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.95 }));
  const glares: Sprite[] = [];
  for (const deg of [45, 135, 225, 315]) {
    const a = (deg * Math.PI) / 180;
    const R = 120;
    const px = cx + Math.sin(a) * R;
    const pz = cz + Math.cos(a) * R;
    const pole = new CylinderGeometry(0.7, 1.1, 56, 10);
    pole.translate(px, 28, pz);
    add(pole, poleMat);
    const head = new BoxGeometry(15, 7, 1.2);
    const m = add(head, headMat);
    m.position.set(px, 58, pz);
    m.lookAt(cx, 0, cz);
    const glare = new Sprite(glareMat);
    // Just in front of the lamps, towards the ground, so the head's own box doesn't hide it.
    glare.position.set(px + (cx - px) * 0.02, 58, pz + (cz - pz) * 0.02);
    glare.scale.setScalar(30);
    glare.visible = false;
    glare.renderOrder = 5;
    group.add(glare);
    glares.push(glare);
  }

  // Stumps.
  const stumpsBatter = new Stumps(0);
  const stumpsBowler = new Stumps(PITCH_LENGTH);
  group.add(stumpsBatter.group, stumpsBowler.group);

  let boardMode: BoardMode = "normal";
  let crowdTime = 0;
  // The sky's colours: by day they follow the weather; at night it is dark whatever the weather.
  let night = false;
  let weather: Weather = "clear";
  const DAY_SKY: Record<Weather, readonly [string, string, string]> = {
    clear: ["#4f9be0", "#cfe6f6", "#b9cfdc"],
    cloudy: ["#7f8b98", "#c3cad1", "#aeb6be"],
    hazy: ["#93abc0", "#ecdcc2", "#e0cdb0"],
  };
  const NIGHT_SKY: Record<Weather, readonly [string, string, string]> = {
    clear: ["#03060f", "#1a2540", "#2b3550"],
    cloudy: ["#0c1018", "#262c38", "#333a48"],
    hazy: ["#090b14", "#2a2a3a", "#3a3746"],
  };
  const paintSky = () => {
    const u = skyMaterial.uniforms;
    const [z, h, hz] = (night ? NIGHT_SKY : DAY_SKY)[weather];
    (u.zenith!.value as Color).set(z);
    (u.horizon!.value as Color).set(h);
    (u.haze!.value as Color).set(hz);
  };
  return {
    group,
    sky,
    skyMaterial,
    setGround,
    setConditions(pitch, w) {
      weather = w;
      paintSky();
      // Multiplies the pitch's own picture: grass on it, or dry and pale.
      pitchMat.color.set(pitch === "green" ? "#c4dc9c" : pitch === "dusty" ? "#f6dfb6" : "#ffffff");
    },
    setNight(on) {
      const u = skyMaterial.uniforms;
      u.night!.value = on ? 1 : 0;
      night = on;
      paintSky();
      // Under lights the stands are darker than the field, as on television.
      for (const m of [crowdMaterial, upperMat]) m.uniforms.lightLevel!.value = on ? 0.6 : 1;
      headMat.emissiveIntensity = on ? 3.2 : 0.5;
      for (const g of glares) g.visible = on;
    },
    setCrowdColours(colours) {
      const next = crowdTexture(anisotropy, colours);
      const old = crowdMaterial.uniforms.map!.value as Texture;
      crowdMaterial.uniforms.map!.value = next;
      upperMat.uniforms.map!.value = next;
      if (old !== crowdTex) old.dispose();
      keep(next);
    },
    setBoards(mode) {
      if (mode === boardMode) return;
      boardMode = mode;
      boardMat.map = boardTextures[mode];
    },
    tick(dt, excite) {
      const t = boardTextures[boardMode];
      t.offset.x = (t.offset.x + dt * (boardMode === "normal" ? 0.04 : 0.12)) % 1;
      crowdTime += dt;
      skyMaterial.uniforms.time!.value = crowdTime;
      for (const m of [crowdMaterial, upperMat]) {
        m.uniforms.time!.value = crowdTime;
        m.uniforms.excite!.value = excite;
      }
    },
    stumpsBatter,
    stumpsBowler,
    dispose() {
      for (const d of disposables) d.dispose();
      stumpsBatter.dispose();
      stumpsBowler.dispose();
    },
  };
}

