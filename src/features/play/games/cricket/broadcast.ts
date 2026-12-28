import type { BowlerType } from "./timing";
import type { BackPrint } from "./squad";
import type { Shot } from "./shots";
import { BATTING, FIELDING, STAND, UMPIRE, drawHuman, runPose, type Kit, type Pose } from "./human";

/**
 * The broadcast-view renderer.
 *
 * Draws the match the way it looks on television: a camera high behind the
 * bowler, looking down the pitch at the batter, with the ground, the stands
 * and the floodlights around them. Everything is placed in real metres (the
 * pitch is 20.12 m, the stumps 71 cm) and projected through one camera, so
 * the ball's size, speed and bounce read correctly without any hand-tuned
 * screen positions.
 *
 * World coordinates match drs.ts: x is lateral (positive = OFF side for a
 * right-hander), y is height, z is distance from the batter's stumps toward
 * the bowler. The broadcast camera shows the off side on the LEFT of the
 * screen, so x is mirrored when projected.
 *
 * Pure drawing: no state, no clock, no React. The component passes in what
 * is happening and this paints one frame.
 */

export const PITCH_LENGTH = 20.12;
const FIELD_CENTRE_Z = PITCH_LENGTH / 2;
const BOUNDARY_R = 64;

export interface Cam {
  W: number;
  H: number;
  f: number;
  px: number;
  py: number;
  pz: number;
  r: [number, number, number];
  u: [number, number, number];
  fw: [number, number, number];
}

/**
 * The milestone close-up (28 December 2026): a fifty, a hundred or the winning
 * runs, and the director zooms the same long lens in on the striker as he
 * raises his bat. At its tightest the lens is CLOSE_UP_ZOOM times longer,
 * aimed at CLOSE_UP_AIM_2D (game metres: his chest at the crease, so the
 * raised bat stays in the picture).
 */
export const CLOSE_UP_ZOOM = 2.6;
export const CLOSE_UP_AIM_2D: readonly [number, number, number] = [0.32, 1.3, 0.95];

export function makeCamera(W: number, H: number, closeUp = 0): Cam {
  // A long lens from high behind the bowler, as on television: the batter
  // stands just above the middle of the picture, the ball is released low in
  // the frame and the bowler runs in from below the bottom edge. Phones held
  // upright get the same framing because the focal length follows height.
  //
  // A little tighter than before (the lens was H x 3.45): on a phone the
  // batter was about 60 pixels tall and the ball at the bat a few pixels
  // across, which is the first thing that made the game hard to play.
  // Aimed a little nearer the batter so the extra zoom lands on him.
  const pos: [number, number, number] = [0, 6.5, 35];
  const c = Math.max(0, Math.min(1, closeUp));
  const k = c * c * (3 - 2 * c);
  const A = CLOSE_UP_AIM_2D;
  // The camera works in mirrored x (project's -x): the striker at game x 0.32 is at -0.32 here.
  const target: [number, number, number] = [-A[0] * k, 1.1 + (A[1] - 1.1) * k, 6.5 + (A[2] - 6.5) * k];
  const fw = norm([target[0] - pos[0], target[1] - pos[1], target[2] - pos[2]]);
  const r = norm(cross(fw, [0, 1, 0]));
  const u = cross(r, fw);
  const f = Math.min(H * 4.1, W * 4.6) * (1 + (CLOSE_UP_ZOOM - 1) * k);
  return { W, H, f, px: pos[0], py: pos[1], pz: pos[2], r, u, fw };
}

function norm(v: [number, number, number]): [number, number, number] {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}
function cross(a: [number, number, number], b: [number, number, number]): [number, number, number] {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

export interface Proj {
  x: number;
  y: number;
  /** Pixels per metre at this depth. */
  s: number;
  d: number;
}

/** World (metres) → screen (CSS pixels). Off side (x > 0) is drawn on the left. */
export function project(c: Cam, x: number, y: number, z: number): Proj | null {
  const vx = -x - c.px;
  const vy = y - c.py;
  const vz = z - c.pz;
  const d = vx * c.fw[0] + vy * c.fw[1] + vz * c.fw[2];
  if (d < 0.5) return null;
  const cx = vx * c.r[0] + vy * c.r[1] + vz * c.r[2];
  const cy = vx * c.u[0] + vy * c.u[1] + vz * c.u[2];
  const s = c.f / d;
  return { x: c.W / 2 + cx * s, y: c.H / 2 - cy * s, s, d };
}

function hash(n: number) {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

function quad(ctx: CanvasRenderingContext2D, c: Cam, pts: Array<[number, number, number]>, fill: string | CanvasGradient) {
  const ps = pts.map((p) => project(c, p[0], p[1], p[2]));
  if (ps.some((p) => !p)) return;
  ctx.fillStyle = fill;
  ctx.beginPath();
  ps.forEach((p, i) => (i ? ctx.lineTo(p!.x, p!.y) : ctx.moveTo(p!.x, p!.y)));
  ctx.closePath();
  ctx.fill();
}

function line3(ctx: CanvasRenderingContext2D, c: Cam, a: [number, number, number], b: [number, number, number], color: string, width: number) {
  const pa = project(c, ...a);
  const pb = project(c, ...b);
  if (!pa || !pb) return;
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1, width * ((pa.s + pb.s) / 2));
  ctx.beginPath();
  ctx.moveTo(pa.x, pa.y);
  ctx.lineTo(pb.x, pb.y);
  ctx.stroke();
}

/* ------------------------------------------------------------------ *
 * Stadium
 * ------------------------------------------------------------------ */

/** Each stadium's stands in 2D: their colours, top and bottom, and how far up they reach. */
const STANDS_2D: Record<"bowl" | "oval" | "fort", { top: string; bottom: string; height: number }> = {
  bowl: { top: "#3b4566", bottom: "#59617f", height: 0.3 },
  oval: { top: "#b8ab8c", bottom: "#d6cbb0", height: 0.16 },
  fort: { top: "#6e3a28", bottom: "#9a5a3e", height: 0.26 },
};

function drawStadium(ctx: CanvasRenderingContext2D, c: Cam, t: number, excite: number, ground: "bowl" | "oval" | "fort" = "bowl") {
  const { W, H } = c;
  const horizon = project(c, 0, 0, FIELD_CENTRE_Z - BOUNDARY_R - 6)?.y ?? H * 0.3;
  const look = STANDS_2D[ground];

  // A bright afternoon, like a day match on television.
  const sky = ctx.createLinearGradient(0, 0, 0, horizon);
  sky.addColorStop(0, "#7fbfe9");
  sky.addColorStop(1, "#cfe8f7");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, horizon + 2);

  // Stands: a tiered bowl from the horizon up, with the crowd as dots (low and open at the Oval).
  const top = Math.max(0, horizon - H * look.height);
  const stand = ctx.createLinearGradient(0, top, 0, horizon);
  stand.addColorStop(0, look.top);
  stand.addColorStop(1, look.bottom);
  ctx.fillStyle = stand;
  ctx.fillRect(0, top, W, horizon - top);
  // Tier lines.
  ctx.strokeStyle = "rgba(255,255,255,0.06)";
  ctx.lineWidth = 1;
  for (let i = 1; i < 5; i++) {
    const y = top + ((horizon - top) * i) / 5;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(W, y);
    ctx.stroke();
  }
  // Crowd.
  const palette = ["#f4b942", "#e84f6a", "#3fa7f5", "#ffffff", "#7b6cff", "#2ec4a6", "#ff8c3a"];
  const rows = 14;
  for (let r = 0; r < rows; r++) {
    const y = top + 6 + ((horizon - top - 12) * r) / rows;
    const step = 7 + r * 0.25;
    for (let x = (r % 2) * 3; x < W; x += step) {
      const k = hash(r * 997 + Math.floor(x));
      if (k < 0.25) continue;
      const bounce = excite > 0 ? Math.sin(t * 14 + k * 30) * excite * 2.2 : 0;
      ctx.fillStyle = palette[Math.floor(k * palette.length)]!;
      ctx.globalAlpha = 0.55 + 0.35 * k;
      ctx.fillRect(x, y + bounce, 2.2, 2.6);
    }
  }
  ctx.globalAlpha = 1;
  // Phone flashes when the crowd is up.
  if (excite > 0.2) {
    for (let i = 0; i < 30 * excite; i++) {
      const fx = hash(i * 7 + Math.floor(t * 9)) * W;
      const fy = top + hash(i * 13 + Math.floor(t * 9)) * (horizon - top);
      ctx.fillStyle = "rgba(255,255,255,0.9)";
      ctx.fillRect(fx, fy, 2, 2);
    }
  }

  // Roof shade over the top tier.
  ctx.fillStyle = "rgba(20,24,44,0.55)";
  ctx.fillRect(0, top, W, Math.max(4, (horizon - top) * 0.12));
}

function drawField(ctx: CanvasRenderingContext2D, c: Cam) {
  const zBack = FIELD_CENTRE_Z - BOUNDARY_R;
  // Outfield with mowing stripes, far to near.
  for (let z = zBack - 2, i = 0; z < 46; z += 5, i++) {
    quad(
      ctx,
      c,
      [
        [-120, 0, z],
        [120, 0, z],
        [120, 0, z + 5],
        [-120, 0, z + 5],
      ],
      i % 2 ? "#5b9e3c" : "#67ad45"
    );
  }
  // Ad boards along the back boundary.
  // The app's own name: "GEOINTEL" was its old name, still on the boards until 17 December 2026.
  const boards = ["PLAY", "CRICKET", "maNOWj", "PLAY", "maNOWj", "PLAY", "maNOWj", "CRICKET", "PLAY"];
  const bw = 16;
  for (let i = 0; i < 9; i++) {
    const x0 = -72 + i * bw;
    const z = zBack + Math.abs(x0 + bw / 2) * 0.18;
    const a = project(c, x0, 0.9, z);
    const b = project(c, x0 + bw, 0, z);
    if (!a || !b) continue;
    ctx.fillStyle = i % 2 ? "#1d1a6e" : "#0d6e66";
    ctx.fillRect(a.x, a.y, b.x - a.x, b.y - a.y);
    ctx.fillStyle = "#ffffff";
    ctx.font = `800 ${Math.max(6, (b.y - a.y) * 0.62)}px system-ui, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(boards[i % boards.length]!, (a.x + b.x) / 2, (a.y + b.y) / 2 + 0.5);
  }
  // Boundary rope and the 30-yard circle.
  for (const [radius, color, dash] of [
    [BOUNDARY_R - 1.5, "rgba(255,255,255,0.85)", false],
    [27.4, "rgba(255,255,255,0.45)", true],
  ] as const) {
    ctx.strokeStyle = color;
    ctx.setLineDash(dash ? [6, 6] : []);
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    let started = false;
    for (let k = 0; k <= 180; k++) {
      const a = (k / 180) * Math.PI * 2;
      const p = project(c, Math.sin(a) * radius, 0, FIELD_CENTRE_Z + Math.cos(a) * radius);
      if (!p || p.d < 2) {
        started = false;
        continue;
      }
      if (!started) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
      started = true;
    }
    ctx.stroke();
  }
  ctx.setLineDash([]);
}

function drawPitch(ctx: CanvasRenderingContext2D, c: Cam, colours: readonly [string, string, string] = ["#d4bc8a", "#e6d3a6", "#d8c190"]) {
  const half = 1.52;
  const a = project(c, 0, 0, -1.8);
  const b = project(c, 0, 0, PITCH_LENGTH + 1.8);
  const g = a && b ? ctx.createLinearGradient(0, a.y, 0, b.y) : colours[1];
  if (typeof g !== "string") {
    g.addColorStop(0, colours[0]);
    g.addColorStop(0.5, colours[1]);
    g.addColorStop(1, colours[2]);
  }
  quad(
    ctx,
    c,
    [
      [-half, 0, -1.8],
      [half, 0, -1.8],
      [half, 0, PITCH_LENGTH + 1.8],
      [-half, 0, PITCH_LENGTH + 1.8],
    ],
    g
  );
  // Worn patches where the bowlers land and the batters stand.
  ctx.globalAlpha = 0.25;
  for (const [x, z, w, l] of [
    [0.1, 3.5, 0.9, 3.5],
    [-0.35, 1.2, 0.9, 1.6],
    [0.2, 18.5, 1.1, 2.4],
  ] as const) {
    quad(
      ctx,
      c,
      [
        [x - w / 2, 0.001, z - l / 2],
        [x + w / 2, 0.001, z - l / 2],
        [x + w / 2, 0.001, z + l / 2],
        [x - w / 2, 0.001, z + l / 2],
      ],
      "#a98f5c"
    );
  }
  ctx.globalAlpha = 1;
  // Creases at both ends.
  for (const [stumpZ, dir] of [
    [0, 1],
    [PITCH_LENGTH, -1],
  ] as const) {
    const popping = stumpZ + dir * 1.22;
    line3(ctx, c, [-1.83, 0.002, popping], [1.83, 0.002, popping], "rgba(255,255,255,0.92)", 0.05);
    line3(ctx, c, [-1.32, 0.002, stumpZ], [1.32, 0.002, stumpZ], "rgba(255,255,255,0.85)", 0.05);
    for (const x of [-1.32, 1.32]) line3(ctx, c, [x, 0.002, stumpZ - dir * 0.6], [x, 0.002, popping], "rgba(255,255,255,0.85)", 0.05);
  }
}

/* ------------------------------------------------------------------ *
 * Stumps and people
 * ------------------------------------------------------------------ */

function drawStumps(ctx: CanvasRenderingContext2D, c: Cam, z: number, brokenFor: number | null) {
  const xs = [-0.114, 0, 0.114];
  xs.forEach((x, i) => {
    const lean = brokenFor !== null ? Math.min(1, brokenFor * 4) * (i - 1 || 0.6) * 0.5 : 0;
    const base = project(c, x, 0, z);
    const topP = project(c, x + lean * 0.4, 0.711 - Math.abs(lean) * 0.2, z - Math.abs(lean) * 0.4);
    if (!base || !topP) return;
    ctx.strokeStyle = "#f6efe0";
    ctx.lineWidth = Math.max(1.5, base.s * 0.038);
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(base.x, base.y);
    ctx.lineTo(topP.x, topP.y);
    ctx.stroke();
    // Red sponsor band near the top.
    ctx.strokeStyle = "#d33";
    ctx.beginPath();
    ctx.moveTo(base.x + (topP.x - base.x) * 0.72, base.y + (topP.y - base.y) * 0.72);
    ctx.lineTo(base.x + (topP.x - base.x) * 0.8, base.y + (topP.y - base.y) * 0.8);
    ctx.stroke();
  });
  // Bails: on top, or flying.
  for (const side of [-1, 1]) {
    const flyT = brokenFor ?? 0;
    const bx = side * 0.057 + (brokenFor !== null ? side * flyT * 2.2 : 0);
    const by = 0.72 + (brokenFor !== null ? flyT * 3.2 - flyT * flyT * 6 : 0);
    const bz = z - (brokenFor !== null ? flyT * 2.5 : 0);
    if (by < 0) continue;
    const p = project(c, bx, by, bz);
    if (!p) continue;
    ctx.fillStyle = "#f6efe0";
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(brokenFor !== null ? flyT * 12 * side : 0);
    ctx.fillRect(-p.s * 0.055, -p.s * 0.012, p.s * 0.11, p.s * 0.024);
    ctx.restore();
  }
}

/** The batter in his stance, with the bat held in both hands. batAngle: degrees, 0 = toe straight down, + toward the leg side (screen right). */
function drawBatter(ctx: CanvasRenderingContext2D, p: Proj, batAngle: number, lean: number, kit: Kit = BATTING, celebrate = 0, t = 0) {
  const s = p.s;
  const rad0 = (batAngle * Math.PI) / 180;
  // The hands travel round the body with the bat: low by the back pad in the
  // stance, high behind the shoulder at the top of the backlift, over the
  // front shoulder at the finish.
  const held = { x: 0.04 + Math.sin(rad0) * 0.33, y: -1.02 + Math.cos(rad0) * 0.3 };
  const swingBody = Math.max(-1, Math.min(1, -Math.sin(rad0) * (batAngle < 0 ? 1 : 0.4)));
  // A fifty, a hundred, the winning runs (28 December 2026): the bat goes up in
  // the top hand, blade to the sky, waving, and the other arm goes up beside it,
  // as the 3D batter does.
  const c = Math.max(0, Math.min(1, celebrate));
  const e = c * c * (3 - 2 * c);
  const wave = Math.sin(t * 5) * 0.06 * e;
  // The short way round to "blade up" (pi), so a finish behind the head doesn't swing the bat through the ground.
  const turn = Math.atan2(Math.sin(Math.PI + wave - rad0), Math.cos(Math.PI + wave - rad0));
  const rad = rad0 + turn * e;
  const top = { x: held.x + 0.03 + (0.12 + wave - held.x - 0.03) * e, y: held.y - 0.03 + (-2.05 - held.y + 0.03) * e };
  const other = { x: held.x - 0.03 + (-0.38 - held.x + 0.03) * e, y: held.y + 0.02 + (-1.86 - held.y - 0.02) * e };
  const hands = { x: top.x - 0.03 * (1 - e), y: top.y + 0.03 * (1 - e) };
  const pose: Pose = {
    lThigh: 0.35 + lean * 0.3,
    lKnee: 0.6,
    rThigh: 0.3,
    rKnee: 0.55,
    lSpread: 0.16 + lean * 0.1,
    rSpread: 0.14,
    lArm: 0,
    lElbow: 0,
    rArm: 0,
    rElbow: 0,
    lean: swingBody * 0.12 - lean * 0.1,
    crouch: 0.15,
    facing: 1,
  };
  drawHuman(ctx, p.x, p.y, s, kit, pose, { l: other, r: top });
  // The bat.
  const hx = p.x + hands.x * s;
  const hy = p.y + hands.y * s;
  ctx.save();
  ctx.translate(hx, hy);
  ctx.rotate(-rad);
  ctx.strokeStyle = "rgba(20,20,30,0.5)";
  ctx.lineWidth = Math.max(0.6, s * 0.01);
  ctx.fillStyle = "#1d1d1d";
  ctx.fillRect(-s * 0.016, -s * 0.12, s * 0.032, s * 0.24);
  const blade = ctx.createLinearGradient(-s * 0.055, 0, s * 0.055, 0);
  blade.addColorStop(0, "#d6b06c");
  blade.addColorStop(0.6, "#f2dcab");
  blade.addColorStop(1, "#caa463");
  ctx.fillStyle = blade;
  ctx.beginPath();
  ctx.roundRect(-s * 0.055, s * 0.11, s * 0.11, s * 0.56, s * 0.02);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = "#0d9488";
  ctx.fillRect(-s * 0.055, s * 0.2, s * 0.11, s * 0.05);
  ctx.restore();
  // Gloves over the handle, and the other glove once it has left the bat.
  ctx.fillStyle = "#ffffff";
  ctx.strokeStyle = "rgba(20,20,30,0.45)";
  ctx.beginPath();
  ctx.arc(hx, hy, s * 0.055, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  if (e > 0.25) {
    ctx.beginPath();
    ctx.arc(p.x + other.x * s, p.y + other.y * s, s * 0.05, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
}

// Thighs toward the camera and knees folded: a squat, seen from the front.
const KEEPER: Pose = { lThigh: 1.1, lKnee: 2.0, rThigh: 1.1, rKnee: 2.0, lSpread: 0.55, rSpread: 0.55, lArm: 0.12, lElbow: 0.05, rArm: -0.12, rElbow: -0.05, lean: 0, crouch: 0.6, facing: 1 };
const SLIP: Pose = { lThigh: 0.6, lKnee: 1.0, rThigh: 0.6, rKnee: 1.0, lSpread: 0.35, rSpread: 0.35, lArm: 0.3, lElbow: -0.5, rArm: -0.3, rElbow: 0.5, lean: 0, crouch: 0.3, facing: 1 };
const READY: Pose = { lThigh: 0.25, lKnee: 0.45, rThigh: 0.25, rKnee: 0.45, lSpread: 0.18, rSpread: 0.18, lArm: -0.25, lElbow: 0.7, rArm: 0.25, rElbow: -0.7, lean: 0, crouch: 0.15, facing: 1 };

function umpirePose(signal: SceneFrame["umpire"], t: number): Pose {
  const base: Pose = { ...STAND, facing: -1, lArm: -0.15, lElbow: 0.5, rArm: 0.15, rElbow: -0.5 };
  if (signal === "six") return { ...base, lArm: -Math.PI + 0.15, lElbow: 0, rArm: Math.PI - 0.15, rElbow: 0 };
  if (signal === "out") return { ...base, rArm: Math.PI - 0.05, rElbow: 0 };
  if (signal === "wide") return { ...base, lArm: -Math.PI / 2, lElbow: 0, rArm: Math.PI / 2, rElbow: 0 };
  if (signal === "four") return { ...base, rArm: Math.PI / 2 + Math.sin(t * 9) * 0.7, rElbow: 0 };
  return base;
}

/* ------------------------------------------------------------------ *
 * The frame
 * ------------------------------------------------------------------ */

export interface BallDraw {
  x: number;
  y: number;
  z: number;
}

export interface SceneFrame {
  /** 0..1: the striker raising his bat (a fifty, a hundred, the winning runs) and the non-striker's applause. */
  batterCelebrate?: number;
  /** 0..1: the director's close-up on the striker for that moment (CLOSE_UP_ZOOM). Live broadcast view only. */
  closeUp?: number;
  /** The pitch's colours, near end to far (a green top, a dusty one); the usual straw without. 2D only. */
  pitchColours?: readonly [string, string, string];
  /** The bowler's type: his run-up and delivery stride (a quick without). */
  bowlerStyle?: BowlerType;
  /** The stadium: the stands' colours and the sky over them in 2D (the big bowl without). */
  ground?: "bowl" | "oval" | "fort";
  t: number;
  /** 0..1 through the bowler's run-up; above 1 is the follow-through. */
  runup: number;
  ball: BallDraw | null;
  /** Where the ball was over the last few frames, oldest first: drawn as a fading tail. */
  trail?: BallDraw[];
  marker: { x: number; z: number; alpha: number } | null;
  batAngle: number;
  batLean: number;
  stumpsBrokenFor: number | null;
  umpire: "none" | "out" | "four" | "six" | "wide";
  excite: number;
  /** The two sides' colours: yours batting, theirs in the field. The default kits without. */
  kits?: {
    batting: Kit;
    fielding: Kit;
    /** Who is in (Cricket Arena's scorecard), for their names on their shirts; each squad's first players without. */
    names?: { striker: BackPrint; nonStriker: BackPrint; bowler: BackPrint };
  };
  /**
   * For the 3D view, which moves the batter's whole body rather than a bat
   * angle: how far the bat is lifted (0 grounded, 1 top of the backlift),
   * the shot being played with how far through it the bat is (0 top of the
   * backlift, 0.5 on the ball at the contact point, 1 the follow-through)
   * and how far into lifting the bat out of the way of a ball left alone.
   * The 2D drawing ignores these and uses batAngle.
   */
  backlift?: number;
  stroke?: { shot: Shot | null; p: number; angle: number | null; contact: BallDraw } | null;
  leave?: number;
}

const FIELDERS: Array<[number, number]> = [
  [21, 1.5],
  [17, 10],
  [-17, 9],
  [-21, -0.5],
  [22, -24],
  [-20, -26],
  [7, 28],
  [-8, 29],
];

/**
 * The fielding side after a wicket (20 December 2026: "player celebrations"):
 * up off the crouch, both arms in the air, pumping, with a little jump now
 * and then. `seed` keeps each man a beat apart from the next.
 */
export function cheeringPose(base: Pose, t: number, seed: number): Pose {
  const pump = Math.sin(t * 9 + seed * 1.9) * 0.16;
  return { ...base, lThigh: -0.05, lKnee: 0.08, rThigh: 0.05, rKnee: 0.08, lSpread: 0.12, rSpread: 0.12, lArm: -2.65 + pump, lElbow: 0.3, rArm: 2.65 - pump, rElbow: -0.3, lean: 0, crouch: 0 };
}

/** Metres off the ground in that jump. */
export function cheeringHop(t: number, seed: number): number {
  const h = Math.max(0, Math.sin(t * 6.5 + seed * 2.3));
  return h * h * 0.15;
}

export function drawBroadcast(ctx: CanvasRenderingContext2D, c: Cam, f: SceneFrame) {
  const BATTING_KIT = f.kits?.batting ?? BATTING;
  const FIELDING_KIT = f.kits?.fielding ?? FIELDING;
  drawStadium(ctx, c, f.t, f.excite, f.ground);
  drawField(ctx, c);
  drawPitch(ctx, c, f.pitchColours);
  const wicket = f.umpire === "out" || f.stumpsBrokenFor !== null;

  // Fielders deeper than the batter first.
  FIELDERS.forEach(([x, z], i) => {
    if (z > 18) return;
    const p = project(c, x, wicket ? cheeringHop(f.t, i) : 0, z);
    if (p) drawHuman(ctx, p.x, p.y, p.s, FIELDING_KIT, wicket ? cheeringPose(READY, f.t, i) : READY);
  });
  // Keeper and two slips, crouched behind the stumps.
  ([
    [2.25, -3.2, SLIP],
    [1.25, -3.6, SLIP],
    [0.25, -2.2, KEEPER],
  ] as const).forEach(([x, z, pose], i) => {
    const p = project(c, x, wicket ? cheeringHop(f.t, 8 + i) : 0, z);
    if (p) drawHuman(ctx, p.x, p.y, p.s, { ...FIELDING_KIT, gloves: pose === KEEPER, pads: pose === KEEPER }, wicket ? cheeringPose(pose, f.t, 8 + i) : pose);
  });

  const ballBehindBatter = f.ball && f.ball.z < 0.45;
  if (f.ball && ballBehindBatter) drawBall(ctx, c, f.ball, f.trail);
  drawStumps(ctx, c, 0, f.stumpsBrokenFor);

  // Pitch marker: where this ball will land.
  if (f.marker && f.marker.alpha > 0) {
    const m = f.marker;
    ctx.save();
    ctx.globalAlpha = m.alpha;
    const ring = 0.28 + Math.sin(f.t * 8) * 0.03;
    ctx.strokeStyle = "#ffe14d";
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let k = 0; k <= 32; k++) {
      const a = (k / 32) * Math.PI * 2;
      const p = project(c, m.x + Math.cos(a) * ring, 0.005, m.z + Math.sin(a) * ring);
      if (!p) continue;
      if (k) ctx.lineTo(p.x, p.y);
      else ctx.moveTo(p.x, p.y);
    }
    ctx.stroke();
    ctx.fillStyle = "rgba(255,225,77,0.35)";
    ctx.fill();
    ctx.restore();
  }

  const bat = project(c, 0.32, 0, 0.95);
  if (bat) drawBatter(ctx, bat, f.batAngle, f.batLean, BATTING_KIT, f.batterCelebrate ?? 0, f.t);

  if (f.ball && !ballBehindBatter) drawBall(ctx, c, f.ball, f.trail);

  // Bowler's end: stumps, non-striker, umpire, bowler (nearest last).
  drawStumps(ctx, c, PITCH_LENGTH, null);
  const ns = project(c, -2.1, 0, PITCH_LENGTH - 0.9);
  // His partner's fifty, hundred or winning hit: he applauds, hands meeting in front of him.
  const clap = Math.max(0, Math.min(1, f.batterCelebrate ?? 0));
  const pat = clap > 0 ? Math.max(0, Math.sin(f.t * 12)) * 0.25 * clap : 0;
  if (ns)
    drawHuman(
      ctx,
      ns.x,
      ns.y,
      ns.s,
      { ...BATTING_KIT, skin: "#9a6a45" },
      clap > 0 ? { ...READY, facing: -1, lean: 0.05, lArm: -0.35 - pat, lElbow: 1.9 * clap, rArm: 0.35 + pat, rElbow: -1.9 * clap } : { ...READY, facing: -1, lean: 0.05 },
    );
  const ump = project(c, -0.95, 0, PITCH_LENGTH + 2.4);
  if (ump) drawHuman(ctx, ump.x, ump.y, ump.s, UMPIRE, umpirePose(f.umpire, f.t));

  // The bowler: runs in from behind the camera, delivers, follows through. A quick runs from
  // far back; a medium-pacer from closer; a spinner walks in a few steps.
  const r = f.runup;
  if (r > 0 && r < 1.9) {
    const style = f.bowlerStyle ?? "pace";
    const share = style === "spin" ? 0.32 : style === "medium" ? 0.66 : 1;
    const strides = style === "spin" ? 13 : style === "medium" ? 23 : 30;
    const runZ = r <= 1 ? 33 - 12.4 * (1 - share) - r * 12.4 * share : PITCH_LENGTH + 0.6 - (r - 1) * 2.4;
    const runX = r <= 1 ? 0.55 - r * 0.25 : 0.3 + (r - 1) * 0.9;
    const p = project(c, runX, 0, runZ);
    if (p) {
      const kit = { ...FIELDING_KIT, number: "11" };
      let pose: Pose;
      if (r <= 0.82) {
        pose = runPose(r * strides, -1, (0.7 + r * 0.4) * (style === "spin" ? 0.55 : style === "medium" ? 0.82 : 1));
      } else if (r <= 1.05) {
        // Gather, leap and deliver: front arm high, bowling arm over the top.
        const k = Math.min(1, (r - 0.82) / 0.23);
        pose = {
          lThigh: -0.5,
          lKnee: 0.1,
          rThigh: 0.6,
          rKnee: 1.4,
          lSpread: 0.15,
          rSpread: 0.1,
          lArm: -Math.PI * 0.9 * (1 - k) - 0.3 * k,
          lElbow: 0.2,
          rArm: Math.PI * 0.25 + Math.PI * 1.1 * k,
          rElbow: 0,
          lean: -0.15 + 0.3 * k,
          crouch: 0,
          facing: -1,
        };
      } else {
        // Follow-through.
        const k = Math.min(1, (r - 1.05) / 0.5);
        pose = runPose(9 + k * 6, -1, 0.6 * (1 - k * 0.6));
        pose.lean = 0.25 * (1 - k);
      }
      drawHuman(ctx, p.x, p.y, p.s, kit, pose);
    }
  }
}

/** The small field radar in the corner: where the fielders are, seen from above. */
export function drawRadar(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  ctx.save();
  ctx.globalAlpha = 0.9;
  ctx.fillStyle = "rgba(40,90,40,0.55)";
  ctx.strokeStyle = "rgba(255,255,255,0.75)";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.setLineDash([3, 3]);
  ctx.beginPath();
  ctx.arc(x, y, r * 0.43, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = "#e6d3a6";
  ctx.fillRect(x - r * 0.05, y - r * 0.16, r * 0.1, r * 0.32);
  const k = r / BOUNDARY_R;
  ctx.fillStyle = "#ffffff";
  for (const [fx, fz] of AERIAL_FIELDERS) {
    ctx.beginPath();
    ctx.arc(x - fx * k, y + (fz - FIELD_CENTRE_Z) * k, Math.max(1.6, r * 0.055), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/**
 * The ball, drawn to be SEEN rather than to scale.
 *
 * At true size a cricket ball 20 metres away is two or three pixels on a
 * phone, and white on the batter's white pads at the very moment you have
 * to hit it: the owner reported the game as very hard to play, and on a
 * phone-sized screenshot the ball at the bat could not be found. It is now
 * about twice true size with a dark rim, so it reads against the pads, the
 * pitch and the grass alike, and it leaves a short tail so its speed and
 * direction show at a glance, the way television graphics do.
 */
export function ballRadius(pixelsPerMetre: number): number {
  return Math.max(4.5, pixelsPerMetre * 0.085);
}

function drawBall(ctx: CanvasRenderingContext2D, c: Cam, b: BallDraw, trail?: BallDraw[]) {
  const shadow = project(c, b.x, 0, b.z);
  const p = project(c, b.x, b.y, b.z);
  if (!p) return;
  if (shadow) {
    ctx.fillStyle = `rgba(0,0,0,${Math.max(0.15, 0.45 - b.y * 0.08)})`;
    ctx.beginPath();
    ctx.ellipse(shadow.x, shadow.y, Math.max(3, shadow.s * 0.08), Math.max(1.4, shadow.s * 0.03), 0, 0, Math.PI * 2);
    ctx.fill();
  }
  const r = ballRadius(p.s);
  if (trail && trail.length > 1) {
    ctx.save();
    ctx.lineCap = "round";
    for (let i = 1; i < trail.length; i++) {
      const a = project(c, trail[i - 1]!.x, trail[i - 1]!.y, trail[i - 1]!.z);
      const z = project(c, trail[i]!.x, trail[i]!.y, trail[i]!.z);
      if (!a || !z) continue;
      const k = i / trail.length;
      ctx.strokeStyle = `rgba(255,236,150,${0.12 + 0.45 * k})`;
      ctx.lineWidth = r * (0.5 + 1.1 * k);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(z.x, z.y);
      ctx.stroke();
    }
    ctx.restore();
  }
  const g = ctx.createRadialGradient(p.x - r * 0.3, p.y - r * 0.3, r * 0.2, p.x, p.y, r);
  g.addColorStop(0, "#ffffff");
  g.addColorStop(1, "#e4e6ee");
  ctx.fillStyle = g;
  ctx.shadowColor = "rgba(255,240,170,0.95)";
  ctx.shadowBlur = r * 1.6;
  ctx.beginPath();
  ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.lineWidth = Math.max(1.4, r * 0.28);
  ctx.strokeStyle = "rgba(18,22,38,0.9)";
  ctx.stroke();
}

/**
 * The timing ring: a circle around the spot where bat meets ball, with a
 * second ring closing in on it that lands exactly at the moment of contact.
 * "Swing when the rings meet" is a cue anyone can follow at any speed, and
 * it is drawn from the same clock the swing is scored against, so it cannot
 * disagree with the result. Shown on Easy and Normal; Hard is played by eye.
 */
export interface TimingRing {
  x: number;
  y: number;
  z: number;
  /** Milliseconds until the perfect moment; negative once it has passed. */
  msToContact: number;
  /** How many milliseconds the ring takes to close: it appears this long before contact. */
  leadMs: number;
  /** Half-width of the "great" window for this ball, in milliseconds: the ring turns green inside it. */
  greatMs: number;
}

export function drawTimingRing(ctx: CanvasRenderingContext2D, c: Cam, ring: TimingRing) {
  const p = project(c, ring.x, ring.y, ring.z);
  if (!p) return;
  if (ring.msToContact > ring.leadMs || ring.msToContact < -ring.greatMs * 2) return;
  const base = Math.max(16, p.s * 0.42);
  const fade = ring.msToContact < 0 ? Math.max(0, 1 + ring.msToContact / (ring.greatMs * 2)) : Math.min(1, (ring.leadMs - ring.msToContact) / 120);
  const inWindow = Math.abs(ring.msToContact) <= ring.greatMs;
  ctx.save();
  ctx.globalAlpha = fade;
  // The target: where, and how big, the closing ring has to get.
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = inWindow ? "rgba(70,230,140,0.95)" : "rgba(255,255,255,0.85)";
  ctx.fillStyle = inWindow ? "rgba(70,230,140,0.18)" : "rgba(255,255,255,0.08)";
  ctx.beginPath();
  ctx.arc(p.x, p.y, base, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  // The closing ring.
  if (ring.msToContact > 0) {
    const k = ring.msToContact / ring.leadMs;
    ctx.lineWidth = 3;
    ctx.strokeStyle = inWindow ? "rgba(70,230,140,1)" : "rgba(255,214,64,0.95)";
    ctx.beginPath();
    ctx.arc(p.x, p.y, base * (1 + 2.6 * k), 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
}

/* ------------------------------------------------------------------ *
 * Aerial view: where the ball went
 * ------------------------------------------------------------------ */

export interface Flight {
  /** Degrees from straight; positive = off side. */
  angle: number;
  /** Fraction of the boundary along that line. Over 1 clears it. */
  distance: number;
  airborne: boolean;
  caught: boolean;
  runs: number;
  /** 0..1 through the animation. */
  p: number;
}

/**
 * The throw back after a ball is stopped in the field (28 December 2026): the
 * fielder gathers it, throws it in flat, and the keeper takes it over the
 * stumps. Both views draw it while the result is on screen, from the same
 * numbers here, in game metres. `after` is seconds since the ball reached the
 * fielder. Null when nobody fields it: a boundary, a catch, a six, or a ball
 * that barely left the square.
 */
export interface ThrowIn {
  /** Where the fielder gathered it, on the ground. */
  from: { x: number; z: number };
  /** The keeper's gloves. */
  to: { x: number; y: number; z: number };
  /** The ball now: in the fielder's hand, in the air, or in the keeper's gloves. */
  ball: { x: number; y: number; z: number };
  /** 0 gathering, 0..1 the throwing arm coming over, 1 let go. */
  arm: number;
  /** 0..1 through the ball's flight to the keeper. */
  flight: number;
  /** Seconds the ball is in the air. */
  airTime: number;
}

/** He has it in his hands this long after it reaches him, and lets it go this long after. */
export const THROW_GATHER_S = 0.3;
export const THROW_RELEASE_S = 0.62;
/** A flat throw from the outfield, metres a second. */
const THROW_SPEED = 27;
/** The keeper's gloves over the stumps (he stands at 0.3, -2). */
const KEEPER_GLOVES = { x: 0.3, y: 0.85, z: -1.35 };

export function throwIn(fl: Flight, after: number): ThrowIn | null {
  if (fl.caught || fl.distance > 1 || fl.runs >= 4 || fl.distance <= 0.15 || !(after > 0)) return null;
  const total = boundaryAlong(fl.angle) * fl.distance;
  const a = (fl.angle * Math.PI) / 180;
  // Where the chasing fielder ends up in both views: just short of the ball's end.
  const from = { x: Math.sin(a) * total * 0.92, z: Math.cos(a) * total * 0.92 };
  const to = KEEPER_GLOVES;
  const dist = Math.hypot(to.x - from.x, to.z - from.z);
  // Home before the next ball is bowled (NEXT_BALL_MS, 2 seconds after the result): a deep throw comes in flatter and faster.
  const airTime = Math.min(1.25, Math.max(0.55, dist / THROW_SPEED));
  const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
  const arm = clamp01((after - THROW_GATHER_S) / (THROW_RELEASE_S - THROW_GATHER_S));
  const flight = clamp01((after - THROW_RELEASE_S) / airTime);
  // Picked up from the grass, up to the throwing hand above the shoulder, then the throw.
  const handY = 0.12 + 1.8 * Math.min(1, after / THROW_GATHER_S) * (arm > 0 ? 1 : 0.6);
  const startY = 1.95;
  const apex = Math.min(5, Math.max(0.8, dist * 0.07));
  const ball =
    flight <= 0
      ? { x: from.x, y: arm > 0 ? startY : handY, z: from.z }
      : flight >= 1
        ? { ...to }
        : {
          x: from.x + (to.x - from.x) * flight,
          y: startY + (to.y - startY) * flight + apex * 4 * flight * (1 - flight),
          z: from.z + (to.z - from.z) * flight,
        };
  return { from, to, ball, arm, flight, airTime };
}

/** Where the boundary is along a line from the batter, in metres. */
export function boundaryAlong(angleDeg: number): number {
  const a = (angleDeg * Math.PI) / 180;
  const dz = Math.cos(a);
  // Batter at z = 0, centre at FIELD_CENTRE_Z: solve |(0,0)+t(dx,dz) - (0,cz)| = R.
  const b = -2 * dz * FIELD_CENTRE_Z;
  const cc = FIELD_CENTRE_Z * FIELD_CENTRE_Z - BOUNDARY_R * BOUNDARY_R;
  return (-b + Math.sqrt(b * b - 4 * cc)) / 2;
}

const AERIAL_FIELDERS: Array<[number, number]> = [
  [22, 2],
  [24, 18],
  [10, 40],
  [-10, 42],
  [-25, 20],
  [-22, 1],
  [-24, -24],
  [26, -22],
  [0.3, -2],
];

/** Each stadium from above: the stands' colour round the field, and how many rows of crowd (fewer at the open Oval). */
const AERIAL_2D: Record<"bowl" | "oval" | "fort", { stands: string; rows: number }> = {
  bowl: { stands: "#3b4566", rows: 4 },
  oval: { stands: "#8f8466", rows: 2 },
  fort: { stands: "#6e3a28", rows: 3 },
};

export function drawAerial(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  t: number,
  fl: Flight,
  excite: number,
  kits?: SceneFrame["kits"],
  ground: "bowl" | "oval" | "fort" = "bowl",
  /** Seconds since the ball's path ended (the result on screen): the throw back to the keeper. */
  after = 0,
) {
  const look = AERIAL_2D[ground];
  ctx.fillStyle = look.stands;
  ctx.fillRect(0, 0, W, H);
  // Sits a little high so the scoreboard strip at the bottom never hides the ball.
  const k = (Math.min(W, H * 0.92) * 0.4) / BOUNDARY_R;
  const cx = W / 2;
  const cy = H * 0.44;
  // World → screen: off side (x > 0) left, bowler's end down.
  const S = (x: number, z: number): [number, number] => [cx - x * k, cy + (z - FIELD_CENTRE_Z) * k];

  // Crowd ring.
  for (let i = 0; i < 360; i += 1.2) {
    const a = (i * Math.PI) / 180;
    for (let j = 0; j < look.rows; j++) {
      const rr = (BOUNDARY_R + 6 + j * 4) * k;
      const h = hash(i * 13 + j);
      if (h < 0.3) continue;
      ctx.fillStyle = ["#f4b942", "#e84f6a", "#3fa7f5", "#ffffff", "#7b6cff", "#2ec4a6"][Math.floor(h * 6)]!;
      const jump = excite * Math.sin(t * 16 + h * 40) * 1.5;
      ctx.fillRect(cx + Math.cos(a) * (rr + jump), cy + Math.sin(a) * (rr + jump), 2, 2);
    }
  }
  // Grass with stripes, clipped to the boundary.
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, BOUNDARY_R * k, 0, Math.PI * 2);
  ctx.clip();
  for (let i = -14; i < 14; i++) {
    ctx.fillStyle = i % 2 ? "#5b9e3c" : "#67ad45";
    ctx.fillRect(0, cy + i * 5 * k, W, 5 * k + 1);
  }
  ctx.restore();
  ctx.strokeStyle = "rgba(255,255,255,0.9)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cy, BOUNDARY_R * k, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([5, 5]);
  ctx.strokeStyle = "rgba(255,255,255,0.45)";
  ctx.beginPath();
  ctx.arc(cx, cy, 27.4 * k, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
  // Pitch.
  const [p0x, p0y] = S(1.52, -1.5);
  const [p1x, p1y] = S(-1.52, PITCH_LENGTH + 1.5);
  ctx.fillStyle = "#d8c290";
  ctx.fillRect(p0x, p0y, p1x - p0x, p1y - p0y);

  // The ball's path, then the throw back to the keeper if a fielder stopped it.
  const total = boundaryAlong(fl.angle) * fl.distance;
  const a = (fl.angle * Math.PI) / 180;
  const ease = fl.airborne ? fl.p : 1 - Math.pow(1 - fl.p, 2.2);
  const dist = total * ease;
  const thrown = throwIn(fl, after);
  const bx = thrown ? thrown.ball.x : Math.sin(a) * dist;
  const bz = thrown ? thrown.ball.z : Math.cos(a) * dist;

  // Fielders: the nearest one chases the ball; for a catch, one is waiting under it.
  const endX = Math.sin(a) * total;
  const endZ = Math.cos(a) * total;
  let chaser = 0;
  let best = Infinity;
  AERIAL_FIELDERS.forEach(([fx, fz], i) => {
    const d = Math.hypot(fx - endX, fz - endZ);
    if (d < best && i < AERIAL_FIELDERS.length - 1) {
      best = d;
      chaser = i;
    }
  });
  AERIAL_FIELDERS.forEach(([fx, fz], i) => {
    let x = fx;
    let z = fz;
    if (i === chaser && !(fl.caught && fl.distance <= 0.12)) {
      const towardX = fl.caught ? endX : endX * 0.92;
      const towardZ = fl.caught ? endZ : endZ * 0.92;
      const m = fl.caught ? Math.min(1, fl.p * 1.6) : Math.min(1, fl.p * 1.2);
      x = fx + (towardX - fx) * m;
      z = fz + (towardZ - fz) * m;
    }
    const [sx, sy] = S(x, z);
    ctx.fillStyle = "rgba(0,0,0,0.3)";
    ctx.beginPath();
    ctx.arc(sx + 1.5, sy + 1.5, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = kits?.fielding.shirt ?? "#e0e4ee";
    ctx.beginPath();
    ctx.arc(sx, sy, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = kits?.fielding.trim ?? "#14306e";
    ctx.beginPath();
    ctx.arc(sx, sy, 2.2, 0, Math.PI * 2);
    ctx.fill();
  });

  // Batters running between the wickets.
  if (fl.runs > 0 && fl.runs < 4 && !fl.caught) {
    const leg = Math.min(fl.runs, fl.p * fl.runs * 1.15);
    const along = leg % 2 < 1 ? leg % 1 : 1 - (leg % 1);
    for (const [start, off] of [
      [0, 0.8],
      [PITCH_LENGTH, -0.8],
    ] as const) {
      const z = start === 0 ? along * PITCH_LENGTH : PITCH_LENGTH - along * PITCH_LENGTH;
      const [sx, sy] = S(off, z);
      ctx.fillStyle = kits?.batting.shirt ?? "#4c5fe0";
      ctx.beginPath();
      ctx.arc(sx, sy, 5, 0, Math.PI * 2);
      ctx.fill();
    }
  } else {
    for (const [z, off] of [
      [0.6, 0.6],
      [PITCH_LENGTH + 0.6, -0.8],
    ] as const) {
      const [sx, sy] = S(off, z);
      ctx.fillStyle = kits?.batting.shirt ?? "#4c5fe0";
      ctx.beginPath();
      ctx.arc(sx, sy, 5, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Ball trail, shadow and the ball (bigger when it is high). A throw's trail starts at the fielder.
  const height = thrown
    ? Math.max(0, Math.min(1, (thrown.ball.y - 0.6) / 5))
    : fl.airborne
      ? Math.sin(Math.min(1, fl.p) * Math.PI) * (fl.distance > 1 ? 1 : 0.7)
      : 0;
  const [tx, ty] = thrown ? S(thrown.from.x, thrown.from.z) : S(0, 0);
  const [gx, gy] = S(bx, bz);
  const trail = ctx.createLinearGradient(tx, ty, gx, gy);
  trail.addColorStop(0, "rgba(255,255,255,0)");
  trail.addColorStop(1, "rgba(255,255,255,0.75)");
  ctx.strokeStyle = trail;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(tx, ty);
  ctx.lineTo(gx, gy - height * 26);
  ctx.stroke();
  ctx.fillStyle = "rgba(0,0,0,0.35)";
  ctx.beginPath();
  ctx.arc(gx, gy, 3.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#ffffff";
  ctx.shadowColor = "#fff";
  ctx.shadowBlur = 10;
  ctx.beginPath();
  ctx.arc(gx, gy - height * 26, 4 + height * 4, 0, Math.PI * 2);
  ctx.fill();
  ctx.shadowBlur = 0;

  // A burst where a six lands in the crowd.
  if (fl.distance > 1 && fl.p > 0.92) {
    const q = (fl.p - 0.92) / 0.08;
    ctx.strokeStyle = `rgba(255,225,77,${1 - q})`;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(gx, gy, 8 + q * 30, 0, Math.PI * 2);
    ctx.stroke();
  }
}

/** The bat angle for the moment, from the shot and how far through the swing it is. */
export function batAngleFor(shot: Shot | null, swing: number | null, backlift: number): number {
  const stance = 18;
  const lifted = 150;
  if (swing === null) return stance + (lifted - stance) * backlift;
  const keys: number[] =
    shot === null
      ? [lifted, 60, 25]
      : shot.kind === "defend"
        ? [lifted, 8, 2]
        : shot.dir === "off"
          ? shot.kind === "loft"
            ? [lifted, 10, -120, -175]
            : [lifted, 20, -70, -140]
          : shot.dir === "leg"
            ? shot.kind === "loft"
              ? [lifted, 70, 120, 190]
              : [lifted, 55, 95, 150]
            : shot.kind === "loft"
              ? [lifted, 0, -150, -200]
              : [lifted, 0, -110, -165];
  const p = Math.max(0, Math.min(1, swing)) * (keys.length - 1);
  const i = Math.min(keys.length - 2, Math.floor(p));
  const t = p - i;
  return keys[i]! + (keys[i + 1]! - keys[i]!) * t;
}
