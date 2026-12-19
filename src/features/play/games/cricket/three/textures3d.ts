import { CanvasTexture, LinearMipmapLinearFilter, RepeatWrapping, SRGBColorSpace, type Texture } from "three";

/**
 * Textures painted at start-up on small canvases, so the 3D view needs no
 * image files: mown grass, the pitch, the crowd, the LED boards and a soft
 * glow. Each is painted once (a few milliseconds) and reused.
 */

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d");
  if (!ctx) throw new Error("2D canvas unavailable");
  return [c, ctx];
}

function finish(c: HTMLCanvasElement, repeat: boolean, anisotropy: number): CanvasTexture {
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  if (repeat) {
    t.wrapS = RepeatWrapping;
    t.wrapT = RepeatWrapping;
  }
  t.minFilter = LinearMipmapLinearFilter;
  t.anisotropy = anisotropy;
  t.needsUpdate = true;
  return t;
}

/** A small, fast, seeded random number generator, so the ground looks the same every time. */
function seeded(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hex(c: string): [number, number, number] {
  const n = parseInt(c.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/**
 * Outfield grass: one texture tile covers 10 x 10 metres with two mowing
 * stripes (5 m each, across the pitch like the stripes on television), and
 * fine speckle so it reads as grass close up and as a smooth colour far away.
 */
export function grassTexture(anisotropy: number): Texture {
  const N = 512;
  const [c, ctx] = canvas(N, N);
  const img = ctx.createImageData(N, N);
  const rnd = seeded(7);
  const light = hex("#6cae47");
  const dark = hex("#589a39");
  // Low-frequency patchiness, tiling: a few soft sine blotches.
  for (let y = 0; y < N; y++) {
    const v = y / N;
    // Soft edge between the stripes (a few pixels), so mipmaps do not shimmer.
    const band = 0.5 + 0.5 * Math.tanh(Math.sin(v * Math.PI * 2) * 6);
    for (let x = 0; x < N; x++) {
      const u = x / N;
      const patch = Math.sin(u * Math.PI * 4 + Math.sin(v * Math.PI * 6) * 1.5) * Math.sin(v * Math.PI * 2 * 3 + u * 2) * 6;
      const n = (rnd() - 0.5) * 22 + patch;
      const i = (y * N + x) * 4;
      img.data[i] = Math.max(0, Math.min(255, dark[0] + (light[0] - dark[0]) * band + n * 0.55));
      img.data[i + 1] = Math.max(0, Math.min(255, dark[1] + (light[1] - dark[1]) * band + n));
      img.data[i + 2] = Math.max(0, Math.min(255, dark[2] + (light[2] - dark[2]) * band + n * 0.4));
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  // Blades: short darker and lighter strokes.
  for (let k = 0; k < 9000; k++) {
    const x = rnd() * N;
    const y = rnd() * N;
    ctx.strokeStyle = rnd() < 0.5 ? "rgba(30,70,20,0.22)" : "rgba(190,230,140,0.16)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + (rnd() - 0.5) * 2, y - 2 - rnd() * 3);
    ctx.stroke();
  }
  return finish(c, true, anisotropy);
}

/** The square: the closely mown, paler grass the pitches are cut from. Soft-edged, laid over the outfield. */
export function squareTexture(anisotropy: number): Texture {
  const W = 256;
  const H = 512;
  const [c, ctx] = canvas(W, H);
  const img = ctx.createImageData(W, H);
  const rnd = seeded(11);
  const base = hex("#8cbd5c");
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const ex = Math.min(x, W - 1 - x) / (W * 0.18);
      const ey = Math.min(y, H - 1 - y) / (H * 0.12);
      const a = Math.max(0, Math.min(1, Math.min(ex, ey)));
      const n = (rnd() - 0.5) * 18;
      const i = (y * W + x) * 4;
      img.data[i] = base[0] + n * 0.5;
      img.data[i + 1] = base[1] + n;
      img.data[i + 2] = base[2] + n * 0.4;
      img.data[i + 3] = Math.round(a * a * (3 - 2 * a) * 150);
    }
  }
  ctx.putImageData(img, 0, 0);
  return finish(c, false, anisotropy);
}

/** Pitch metres covered by the pitch texture. */
export const PITCH_TEX = { halfWidth: 1.525, zFrom: -1.8, zTo: 20.12 + 1.8 } as const;

/**
 * The pitch: dry, rolled clay with a little grass, worn where the bowlers
 * land and the batters stand, and hairline cracks. Painted in three.js
 * coordinates: canvas x runs from x = -1.525 to +1.525, canvas y from the
 * batter's end (z = -1.8) to the bowler's (z = 21.92).
 */
export function pitchTexture(anisotropy: number): Texture {
  const W = 256;
  const H = 1024;
  const [c, ctx] = canvas(W, H);
  const rnd = seeded(23);
  const toX = (x: number) => ((x + PITCH_TEX.halfWidth) / (PITCH_TEX.halfWidth * 2)) * W;
  const toY = (z: number) => ((z - PITCH_TEX.zFrom) / (PITCH_TEX.zTo - PITCH_TEX.zFrom)) * H;
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, "#cdb07a");
  g.addColorStop(0.15, "#dcc391");
  g.addColorStop(0.5, "#e3cea0");
  g.addColorStop(0.85, "#dcc391");
  g.addColorStop(1, "#cdb07a");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  // Grass creeping in at the edges.
  const edge = ctx.createLinearGradient(0, 0, W, 0);
  edge.addColorStop(0, "rgba(120,160,70,0.55)");
  edge.addColorStop(0.12, "rgba(150,170,90,0.12)");
  edge.addColorStop(0.88, "rgba(150,170,90,0.12)");
  edge.addColorStop(1, "rgba(120,160,70,0.55)");
  ctx.fillStyle = edge;
  ctx.fillRect(0, 0, W, H);
  // Speckle.
  const img = ctx.getImageData(0, 0, W, H);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (rnd() - 0.5) * 16;
    img.data[i] = Math.max(0, Math.min(255, img.data[i]! + n));
    img.data[i + 1] = Math.max(0, Math.min(255, img.data[i + 1]! + n));
    img.data[i + 2] = Math.max(0, Math.min(255, img.data[i + 2]! + n * 0.8));
  }
  ctx.putImageData(img, 0, 0);
  // Worn patches: the bowlers' landing area, where the batter stands, the follow-through.
  const patches: Array<[number, number, number, number]> = [
    [-0.1, 3.4, 0.9, 3.6],
    [0.3, 0.9, 0.9, 1.7],
    [-0.25, 19.0, 1.1, 2.6],
    [0.25, 19.6, 0.7, 1.6],
  ];
  for (const [x, z, w, l] of patches) {
    // An elliptical soft patch: a unit radial gradient, scaled.
    ctx.save();
    ctx.translate(toX(x), toY(z));
    ctx.scale((w / (PITCH_TEX.halfWidth * 2)) * W * 0.6, (l / (PITCH_TEX.zTo - PITCH_TEX.zFrom)) * H * 0.6);
    const rg = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    rg.addColorStop(0, "rgba(150,118,72,0.42)");
    rg.addColorStop(1, "rgba(150,118,72,0)");
    ctx.fillStyle = rg;
    ctx.beginPath();
    ctx.arc(0, 0, 1, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  // Footmarks and scuffs.
  for (let k = 0; k < 140; k++) {
    const end = rnd() < 0.5 ? 0.9 + rnd() * 1.2 : 18.2 + rnd() * 2.4;
    const x = toX((rnd() - 0.5) * 1.6);
    const y = toY(end);
    ctx.fillStyle = `rgba(120,92,55,${0.12 + rnd() * 0.18})`;
    ctx.beginPath();
    ctx.ellipse(x, y, 2 + rnd() * 3, 4 + rnd() * 6, rnd() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }
  // Hairline cracks.
  ctx.lineWidth = 1;
  for (let k = 0; k < 70; k++) {
    let x = rnd() * W;
    let y = rnd() * H;
    ctx.strokeStyle = `rgba(110,86,50,${0.2 + rnd() * 0.25})`;
    ctx.beginPath();
    ctx.moveTo(x, y);
    const steps = 4 + Math.floor(rnd() * 6);
    for (let s = 0; s < steps; s++) {
      x += (rnd() - 0.5) * 12;
      y += (rnd() - 0.5) * 22;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  return finish(c, false, anisotropy);
}

/** Crowd texture layout: one tile is this many seats across and rows up. */
export const CROWD_GRID = { cols: 64, rows: 16 } as const;

/**
 * The crowd: rows of seats with people in them, laid out on an exact grid
 * (one person per cell) so the stand's shader can make each person jump on
 * their own when the crowd goes up.
 *
 * Seen from across a ground, a crowd is a mottled mass in muted colours with
 * blocks where one team's supporters sit together, not confetti: shirts are
 * toned down toward the seats, and each block of seats leans to one colour.
 */
export function crowdTexture(anisotropy: number, teamColours: readonly string[]): Texture {
  const cell = 16;
  const W = CROWD_GRID.cols * cell;
  const H = CROWD_GRID.rows * cell;
  const [c, ctx] = canvas(W, H);
  const rnd = seeded(41);
  const general = ["#c9ced8", "#3e5c9a", "#9b3b4a", "#c98a2e", "#2f7a6a", "#5a4a8a", "#2a2f3f", "#7a8aa8", "#b85c3a", "#3b4a5e", "#6d4c7d"];
  const skins = ["#e8c3a0", "#d2a07a", "#b07a52", "#8a5a3c", "#6b4430"];
  const mute = (hexc: string, k: number) => {
    const [r, g, b] = hex(hexc);
    const seat = [44, 52, 78];
    return `rgb(${Math.round(r * (1 - k) + seat[0]! * k)},${Math.round(g * (1 - k) + seat[1]! * k)},${Math.round(b * (1 - k) + seat[2]! * k)})`;
  };
  const blockCols = 16;
  for (let r = 0; r < CROWD_GRID.rows; r++) {
    ctx.fillStyle = r % 2 ? "#252d48" : "#2a3352";
    ctx.fillRect(0, r * cell, W, cell);
    ctx.fillStyle = "rgba(255,255,255,0.05)";
    ctx.fillRect(0, r * cell + cell - 3, W, 1);
    for (let k = 0; k < CROWD_GRID.cols; k++) {
      if (rnd() < 0.16) continue; // an empty seat
      const block = Math.floor(k / blockCols);
      const lean = teamColours[block % Math.max(1, teamColours.length)] ?? general[0]!;
      const colour = rnd() < (block === 3 ? 0.2 : 0.55) ? lean : general[Math.floor(rnd() * general.length)]!;
      const x = k * cell + cell / 2 + (rnd() - 0.5) * 3;
      const y = r * cell + cell * 0.64;
      ctx.fillStyle = mute(colour, 0.3 + rnd() * 0.2);
      ctx.beginPath();
      ctx.ellipse(x, y + 2, 4.8, 4.2, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = mute(skins[Math.floor(rnd() * skins.length)]!, 0.25);
      ctx.beginPath();
      ctx.arc(x, y - 4, 2.4, 0, Math.PI * 2);
      ctx.fill();
      if (rnd() < 0.02) {
        // A flag held up.
        ctx.fillStyle = mute(lean, 0.1);
        ctx.fillRect(x - 5, r * cell + 1, 10, 5);
      }
    }
  }
  return finish(c, true, anisotropy);
}

export type BoardMode = "normal" | "four" | "six" | "wicket" | "wide";

/** The LED advertising boards round the rope: the app's name normally, the moment when there is one. */
export function boardTexture(mode: BoardMode, anisotropy: number): Texture {
  const W = 1024;
  const H = 48;
  const [c, ctx] = canvas(W, H);
  const looks: Record<BoardMode, { bg: [string, string]; fg: string; words: string[] }> = {
    normal: { bg: ["#0d6e66", "#1d1a6e"], fg: "#ffffff", words: ["maNOWj PLAY", "CRICKET ARENA", "maNOWj", "CRICKET ARENA"] },
    four: { bg: ["#0b4fd6", "#0a2f8a"], fg: "#ffe14d", words: ["FOUR!", "FOUR!", "BOUNDARY", "FOUR!"] },
    six: { bg: ["#d6248a", "#ff7a00"], fg: "#ffffff", words: ["SIX!", "MAXIMUM", "SIX!", "SIX!"] },
    wicket: { bg: ["#b3122e", "#5c0a18"], fg: "#ffffff", words: ["WICKET!", "OUT!", "WICKET!", "OUT!"] },
    wide: { bg: ["#3a3f52", "#24283a"], fg: "#ffe14d", words: ["WIDE", "EXTRA", "WIDE", "EXTRA"] },
  };
  const look = looks[mode];
  const seg = W / look.words.length;
  look.words.forEach((word, i) => {
    ctx.fillStyle = look.bg[i % 2]!;
    ctx.fillRect(i * seg, 0, seg, H);
    ctx.fillStyle = look.fg;
    ctx.font = "800 30px system-ui, -apple-system, Segoe UI, Roboto, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(word, i * seg + seg / 2, H / 2 + 1);
  });
  // LED pixels: faint dark grid lines.
  ctx.fillStyle = "rgba(0,0,0,0.18)";
  for (let x = 0; x < W; x += 3) ctx.fillRect(x, 0, 1, H);
  for (let y = 0; y < H; y += 3) ctx.fillRect(0, y, W, 1);
  return finish(c, true, anisotropy);
}

/** A soft round glow: for the ball, the fireworks and the ball's shadow. */
export function glowTexture(): Texture {
  const N = 64;
  const [c, ctx] = canvas(N, N);
  const g = ctx.createRadialGradient(N / 2, N / 2, 0, N / 2, N / 2, N / 2);
  g.addColorStop(0, "rgba(255,255,255,1)");
  g.addColorStop(0.35, "rgba(255,255,255,0.55)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, N, N);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

/**
 * A floodlight's glare at night: a bright core, a wide soft halo and a faint
 * horizontal streak, the way a camera sees a bank of lamps.
 */
export function glareTexture(): Texture {
  const N = 128;
  const [c, ctx] = canvas(N, N);
  const g = ctx.createRadialGradient(N / 2, N / 2, 0, N / 2, N / 2, N / 2);
  g.addColorStop(0, "rgba(255,255,255,1)");
  g.addColorStop(0.08, "rgba(255,255,255,0.9)");
  g.addColorStop(0.3, "rgba(225,235,255,0.28)");
  g.addColorStop(1, "rgba(200,215,255,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, N, N);
  const streak = ctx.createLinearGradient(0, 0, N, 0);
  streak.addColorStop(0, "rgba(255,255,255,0)");
  streak.addColorStop(0.5, "rgba(255,255,255,0.35)");
  streak.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = streak;
  ctx.fillRect(0, N / 2 - 1.5, N, 3);
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** Floodlight panels: rows of lamps. */
export function lampTexture(): Texture {
  const [c, ctx] = canvas(128, 64);
  ctx.fillStyle = "#2a2f3a";
  ctx.fillRect(0, 0, 128, 64);
  for (let y = 0; y < 4; y++) {
    for (let x = 0; x < 8; x++) {
      const g = ctx.createRadialGradient(8 + x * 16, 8 + y * 16, 0, 8 + x * 16, 8 + y * 16, 7);
      g.addColorStop(0, "#ffffff");
      g.addColorStop(0.6, "#e8f0ff");
      g.addColorStop(1, "#7d8799");
      ctx.fillStyle = g;
      ctx.fillRect(2 + x * 16, 2 + y * 16, 12, 12);
    }
  }
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}
