import { CanvasTexture, LinearMipmapLinearFilter, RepeatWrapping, SRGBColorSpace, type Texture } from "three";
import type { JerseyStyle } from "../human";

/**
 * Shirts, faces, helmet grilles and pads for the 3D players, painted on
 * small canvases (19 December 2026: "players like a real human" and "real
 * jersey").
 *
 * A shirt is a T20 kit of the team's own: a pattern in the team colours,
 * shoulder yoke and side panels, the collar in the trim colour, the league
 * sponsor (maNOWj) and the team's word across the chest, its badge on the
 * left breast, and the player's surname and number on the back. All the
 * designs are our own: no real team's logo, kit or sponsor.
 *
 * The painters take a 2D context, so the tests can check what goes where
 * with a recording context and no real canvas.
 */

/** The shirt texture wraps the torso: x = 0 is the middle of the back, x = W/2 the middle of the chest; y = 0 is the shoulders. */
export const JERSEY_W = 512;
export const JERSEY_H = 256;
const FRONT = JERSEY_W / 2;

export interface ShirtColours {
  shirt: string;
  shirtDark: string;
  trim: string;
}

export interface BackPrint {
  name: string;
  number: number;
}

type Ctx = Pick<
  CanvasRenderingContext2D,
  | "fillStyle"
  | "strokeStyle"
  | "lineWidth"
  | "font"
  | "textAlign"
  | "textBaseline"
  | "globalAlpha"
  | "fillRect"
  | "beginPath"
  | "moveTo"
  | "lineTo"
  | "closePath"
  | "fill"
  | "stroke"
  | "arc"
  | "ellipse"
  | "quadraticCurveTo"
  | "fillText"
  | "strokeText"
  | "save"
  | "restore"
  | "translate"
  | "rotate"
  | "createLinearGradient"
>;

/** The kit's pattern, faint, over the base colour. */
function paintPattern(ctx: Ctx, pattern: JerseyStyle["pattern"], c: ShirtColours): void {
  const W = JERSEY_W;
  const H = JERSEY_H;
  ctx.save();
  switch (pattern) {
    case "pinstripe":
      ctx.globalAlpha = 0.22;
      ctx.fillStyle = c.trim;
      for (let x = 4; x < W; x += 14) ctx.fillRect(x, 0, 2, H);
      break;
    case "waves":
      ctx.globalAlpha = 0.28;
      ctx.strokeStyle = c.shirtDark;
      ctx.lineWidth = 7;
      for (let y = 40; y < H + 20; y += 26) {
        ctx.beginPath();
        for (let x = 0; x <= W; x += 8) {
          const yy = y + Math.sin((x / W) * Math.PI * 8) * 6;
          if (x === 0) ctx.moveTo(x, yy);
          else ctx.lineTo(x, yy);
        }
        ctx.stroke();
      }
      break;
    case "diagonal":
      ctx.globalAlpha = 0.2;
      ctx.fillStyle = c.shirtDark;
      for (let x = -H; x < W; x += 24) {
        ctx.beginPath();
        ctx.moveTo(x, H);
        ctx.lineTo(x + 9, H);
        ctx.lineTo(x + 9 + H, 0);
        ctx.lineTo(x + H, 0);
        ctx.closePath();
        ctx.fill();
      }
      break;
    case "sash":
      // A broad band from the right shoulder across the chest, and the same across the back.
      ctx.globalAlpha = 0.9;
      ctx.fillStyle = c.trim;
      for (const cx of [FRONT, 0, W]) {
        ctx.beginPath();
        ctx.moveTo(cx - 70, 30);
        ctx.lineTo(cx - 40, 30);
        ctx.lineTo(cx + 70, H);
        ctx.lineTo(cx + 40, H);
        ctx.closePath();
        ctx.fill();
      }
      break;
    case "hexes": {
      ctx.globalAlpha = 0.22;
      ctx.strokeStyle = c.shirtDark;
      ctx.lineWidth = 2;
      const r = 12;
      for (let row = 0; row * r * 1.5 < H + r; row++) {
        for (let col = 0; col * r * 1.732 < W + r; col++) {
          const cx = col * r * 1.732 + (row % 2 ? r * 0.866 : 0);
          const cy = row * r * 1.5;
          ctx.beginPath();
          for (let k = 0; k < 6; k++) {
            const a = (Math.PI / 3) * k + Math.PI / 6;
            const x = cx + Math.cos(a) * r;
            const y = cy + Math.sin(a) * r;
            if (k === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.closePath();
          ctx.stroke();
        }
      }
      break;
    }
    case "chevrons":
      ctx.globalAlpha = 0.22;
      ctx.strokeStyle = c.shirtDark;
      ctx.lineWidth = 8;
      for (let y = 60; y < H + 40; y += 34) {
        for (const cx of [FRONT, 0, W]) {
          ctx.beginPath();
          ctx.moveTo(cx - 120, y - 40);
          ctx.lineTo(cx, y);
          ctx.lineTo(cx + 120, y - 40);
          ctx.stroke();
        }
      }
      break;
    case "diamonds":
      ctx.globalAlpha = 0.2;
      ctx.fillStyle = c.trim;
      for (let y = 30; y < H; y += 36) {
        for (let x = (y / 36) % 2 ? 18 : 0; x < W; x += 36) {
          ctx.beginPath();
          ctx.moveTo(x, y - 12);
          ctx.lineTo(x + 8, y);
          ctx.lineTo(x, y + 12);
          ctx.lineTo(x - 8, y);
          ctx.closePath();
          ctx.fill();
        }
      }
      break;
    case "gradient":
    default: {
      // Dark at the hem, the team colour across the chest, a lighter sweep over one shoulder.
      const g = ctx.createLinearGradient(0, H, 0, 0);
      g.addColorStop(0, c.shirtDark);
      g.addColorStop(0.7, c.shirt);
      ctx.globalAlpha = 0.9;
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
      ctx.globalAlpha = 0.12;
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.moveTo(FRONT - 30, 0);
      ctx.lineTo(FRONT + 60, 0);
      ctx.lineTo(FRONT - 40, H);
      ctx.lineTo(FRONT - 130, H);
      ctx.closePath();
      ctx.fill();
      break;
    }
  }
  ctx.restore();
}

/** A team badge: a shield in the trim colour with a small emblem. Our own emblems, nobody's logo. */
export function paintBadge(ctx: Ctx, badge: JerseyStyle["badge"], x: number, y: number, r: number, c: ShirtColours): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = c.trim;
  ctx.strokeStyle = c.shirtDark;
  ctx.lineWidth = Math.max(1, r * 0.12);
  ctx.beginPath();
  ctx.moveTo(-r, -r);
  ctx.lineTo(r, -r);
  ctx.lineTo(r, r * 0.2);
  ctx.quadraticCurveTo(r * 0.9, r * 0.95, 0, r * 1.25);
  ctx.quadraticCurveTo(-r * 0.9, r * 0.95, -r, r * 0.2);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = c.shirtDark;
  ctx.strokeStyle = c.shirtDark;
  ctx.lineWidth = Math.max(1, r * 0.16);
  const s = r * 0.55;
  ctx.beginPath();
  switch (badge) {
    case "pearl":
      ctx.arc(0, 0, s * 0.75, 0, Math.PI * 2);
      ctx.fill();
      break;
    case "wave":
      ctx.moveTo(-s, s * 0.2);
      ctx.quadraticCurveTo(-s * 0.5, -s * 0.6, 0, s * 0.1);
      ctx.quadraticCurveTo(s * 0.5, s * 0.8, s, -s * 0.1);
      ctx.stroke();
      break;
    case "drop":
      ctx.moveTo(0, -s);
      ctx.quadraticCurveTo(s * 0.9, s * 0.2, 0, s * 0.8);
      ctx.quadraticCurveTo(-s * 0.9, s * 0.2, 0, -s);
      ctx.fill();
      break;
    case "comet":
      ctx.arc(s * 0.35, -s * 0.3, s * 0.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(s * 0.1, -s * 0.1);
      ctx.lineTo(-s, s * 0.8);
      ctx.stroke();
      break;
    case "chip":
      ctx.fillRect(-s * 0.6, -s * 0.6, s * 1.2, s * 1.2);
      break;
    case "cyclone":
      ctx.arc(0, 0, s * 0.8, 0, Math.PI * 1.5);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, s * 0.35, Math.PI, Math.PI * 2.5);
      ctx.stroke();
      break;
    case "kite":
      ctx.moveTo(0, -s);
      ctx.lineTo(s * 0.7, 0);
      ctx.lineTo(0, s);
      ctx.lineTo(-s * 0.7, 0);
      ctx.closePath();
      ctx.fill();
      break;
    case "gem":
      ctx.moveTo(-s * 0.8, -s * 0.2);
      ctx.lineTo(-s * 0.4, -s * 0.7);
      ctx.lineTo(s * 0.4, -s * 0.7);
      ctx.lineTo(s * 0.8, -s * 0.2);
      ctx.lineTo(0, s * 0.9);
      ctx.closePath();
      ctx.fill();
      break;
    case "star":
    default:
      for (let k = 0; k < 10; k++) {
        const a = -Math.PI / 2 + (Math.PI / 5) * k;
        const rr = k % 2 ? s * 0.4 : s;
        if (k === 0) ctx.moveTo(Math.cos(a) * rr, Math.sin(a) * rr);
        else ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
      }
      ctx.closePath();
      ctx.fill();
      break;
  }
  ctx.restore();
}

/** Text with a dark outline, so it reads on any colour. */
function outlined(ctx: Ctx, text: string, x: number, y: number, fill: string, outline: string, width: number): void {
  ctx.lineWidth = width;
  ctx.strokeStyle = outline;
  ctx.strokeText(text, x, y);
  ctx.fillStyle = fill;
  ctx.fillText(text, x, y);
}

/** Paints a whole shirt: pattern, yoke, side panels, collar, sponsor, chest word, badge, and the back print. */
export function paintJersey(ctx: Ctx, c: ShirtColours, style: JerseyStyle, back: BackPrint | null): void {
  const W = JERSEY_W;
  const H = JERSEY_H;
  ctx.fillStyle = c.shirt;
  ctx.fillRect(0, 0, W, H);
  paintPattern(ctx, style.pattern, c);
  // Side panels.
  ctx.save();
  ctx.globalAlpha = 0.85;
  ctx.fillStyle = c.shirtDark;
  for (const x of [W * 0.25, W * 0.75]) ctx.fillRect(x - 16, 34, 32, H - 34);
  ctx.restore();
  // Shoulder yoke with a trim line under it.
  const yoke = ctx.createLinearGradient(0, 0, 0, 38);
  yoke.addColorStop(0, c.shirtDark);
  yoke.addColorStop(1, c.shirt);
  ctx.fillStyle = yoke;
  ctx.fillRect(0, 0, W, 38);
  ctx.fillStyle = c.trim;
  ctx.fillRect(0, 36, W, 3);
  // Collar: a band round the neck and a V at the front.
  ctx.fillRect(0, 0, W, 6);
  ctx.beginPath();
  ctx.moveTo(FRONT - 22, 0);
  ctx.lineTo(FRONT, 30);
  ctx.lineTo(FRONT + 22, 0);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = c.shirtDark;
  ctx.beginPath();
  ctx.moveTo(FRONT - 14, 0);
  ctx.lineTo(FRONT, 21);
  ctx.lineTo(FRONT + 14, 0);
  ctx.closePath();
  ctx.fill();
  // The front: the league sponsor, the team's word, the badge on the left breast.
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = "800 22px system-ui, -apple-system, Segoe UI, Roboto, sans-serif";
  outlined(ctx, "maNOWj", FRONT, 76, "#ffffff", c.shirtDark, 4);
  const word = style.wordmark;
  const size = word.length > 7 ? 30 : 36;
  ctx.font = `italic 900 ${size}px system-ui, -apple-system, Segoe UI, Roboto, sans-serif`;
  outlined(ctx, word, FRONT, 122, c.trim, c.shirtDark, 6);
  paintBadge(ctx, style.badge, FRONT + 52, 54, 12, c);
  // The back: surname over a big number, drawn either side of the seam so it wraps round.
  if (back) {
    for (const x of [0, W]) {
      ctx.font = "800 24px system-ui, -apple-system, Segoe UI, Roboto, sans-serif";
      outlined(ctx, back.name, x, 62, "#ffffff", c.shirtDark, 4);
      ctx.font = "900 92px system-ui, -apple-system, Segoe UI, Roboto, sans-serif";
      outlined(ctx, String(back.number), x, 140, c.trim, c.shirtDark, 8);
    }
  }
  // Hem.
  ctx.fillStyle = c.shirtDark;
  ctx.fillRect(0, H - 8, W, 8);
}

/** Face texture size: the head is a sphere, the face at u = 0.75 (x = 192), the top of the head at y = 0. */
export const FACE_W = 256;
export const FACE_H = 128;
/** The kinds of face: clean-shaven, stubble, a beard, a moustache. */
export const FACE_KINDS = 4;

/**
 * A face, in white and greys: it is multiplied by each player's skin colour,
 * so one texture serves every skin tone. Brows, eyes, the shading of the nose,
 * the mouth, the ears' shadow, and facial hair by kind.
 */
export function paintFace(ctx: Ctx, kind: number): void {
  const cx = FACE_W * 0.75;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, FACE_W, FACE_H);
  // Shading: the sides of the face and under the jaw a little darker, for depth.
  ctx.save();
  ctx.globalAlpha = 0.16;
  ctx.fillStyle = "#5a4636";
  for (const x of [cx - 46, cx + 46]) {
    ctx.beginPath();
    ctx.ellipse(x, 66, 14, 34, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillRect(0, 104, FACE_W, 24);
  ctx.restore();
  // Ears, at the sides of the head.
  ctx.save();
  ctx.globalAlpha = 0.28;
  ctx.fillStyle = "#6b5040";
  for (const x of [FACE_W * 0.5, 0, FACE_W]) {
    ctx.beginPath();
    ctx.ellipse(x, 62, 5, 9, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
  // Brows.
  ctx.fillStyle = "#2b1a12";
  for (const side of [-1, 1]) {
    ctx.save();
    ctx.translate(cx + side * 13, 49);
    ctx.rotate(side * -0.12);
    ctx.fillRect(-6, -1.6, 12, 3.2);
    ctx.restore();
  }
  // Eyes: the white, then the iris.
  for (const side of [-1, 1]) {
    ctx.fillStyle = "#f3eee8";
    ctx.beginPath();
    ctx.ellipse(cx + side * 12, 57, 5.2, 2.8, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#1c120c";
    ctx.beginPath();
    ctx.ellipse(cx + side * 12, 57, 2.6, 2.6, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  // Nose: a soft shadow down one side and the nostrils.
  ctx.save();
  ctx.globalAlpha = 0.22;
  ctx.fillStyle = "#4a3428";
  ctx.fillRect(cx + 1, 58, 3, 12);
  ctx.globalAlpha = 0.5;
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.ellipse(cx + side * 3, 71, 1.6, 1.1, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
  // Mouth.
  ctx.strokeStyle = "#5a2a24";
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(cx - 7, 80);
  ctx.quadraticCurveTo(cx, 82.5, cx + 7, 80);
  ctx.stroke();
  // Facial hair.
  ctx.fillStyle = "#1e140e";
  if (kind === 1) {
    // Stubble: a fine dark shadow along the jaw.
    ctx.save();
    ctx.globalAlpha = 0.3;
    ctx.beginPath();
    ctx.ellipse(cx, 88, 30, 16, 0, 0, Math.PI);
    ctx.fill();
    ctx.restore();
  } else if (kind === 2) {
    // A full beard round the jaw and over the lip, the mouth left clear.
    ctx.save();
    ctx.globalAlpha = 0.85;
    ctx.beginPath();
    ctx.ellipse(cx, 84, 31, 20, 0, 0, Math.PI);
    ctx.fill();
    ctx.fillRect(cx - 9, 74, 18, 4);
    ctx.globalAlpha = 1;
    ctx.fillStyle = "#7a3a30";
    ctx.fillRect(cx - 6, 79, 12, 2.4);
    ctx.restore();
  } else if (kind === 3) {
    // A moustache.
    ctx.fillRect(cx - 9, 74.5, 18, 3.5);
  }
}

/** The helmet's grille: silver bars, see-through between them (used with alphaTest). */
export function paintGrille(ctx: Ctx): void {
  ctx.fillStyle = "rgba(0,0,0,0)";
  ctx.fillRect(0, 0, 64, 64);
  ctx.fillStyle = "#e8edf3";
  for (const y of [6, 22, 38, 54]) ctx.fillRect(0, y, 64, 5);
  for (const x of [30]) ctx.fillRect(x, 0, 5, 64);
}

/** Batting pads: white with the raised ridges down the front. */
export function paintPad(ctx: Ctx): void {
  ctx.fillStyle = "#f7f7f5";
  ctx.fillRect(0, 0, 64, 64);
  ctx.fillStyle = "#cfd3da";
  for (let x = 2; x < 64; x += 8) ctx.fillRect(x, 0, 2, 64);
  ctx.fillStyle = "#dfe3e8";
  ctx.fillRect(0, 0, 64, 6);
}

function canvasTexture(w: number, h: number, paint: (ctx: CanvasRenderingContext2D) => void, anisotropy: number, wrap = false): Texture | null {
  if (typeof document === "undefined") return null;
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d");
  if (!ctx) return null;
  paint(ctx);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.minFilter = LinearMipmapLinearFilter;
  t.anisotropy = anisotropy;
  if (wrap) t.wrapS = RepeatWrapping;
  t.needsUpdate = true;
  return t;
}

export function jerseyTexture(c: ShirtColours, style: JerseyStyle, back: BackPrint | null, anisotropy: number): Texture | null {
  return canvasTexture(JERSEY_W, JERSEY_H, (ctx) => paintJersey(ctx, c, style, back), anisotropy, true);
}

export function faceTexture(kind: number, anisotropy: number): Texture | null {
  return canvasTexture(FACE_W, FACE_H, (ctx) => paintFace(ctx, kind), anisotropy, true);
}

export function grilleTexture(): Texture | null {
  return canvasTexture(64, 64, paintGrille, 1);
}

export function padTexture(): Texture | null {
  return canvasTexture(64, 64, paintPad, 1, true);
}

/** Surnames for the players on the backs of their shirts: common names, none of them a star's. */
const SURNAMES = [
  "RAO",
  "NAIDU",
  "VARMA",
  "MENON",
  "DESAI",
  "PATIL",
  "BHAT",
  "KULKARNI",
  "CHOWDARY",
  "PRASAD",
  "GOWDA",
  "PILLAI",
  "SETHI",
  "MALIK",
  "KHANNA",
  "SARKAR",
  "HEGDE",
  "SHETTY",
  "REDDY",
  "JOSHI",
  "NAIR",
  "BOSE",
  "GHOSH",
  "ARORA",
  "MEHTA",
  "SAXENA",
  "PANDEY",
  "DUTTA",
];

/** A squad's backs: n players with different surnames and numbers, the same every time for a team. */
export function squadPrints(code: string, n: number): BackPrint[] {
  let seed = 0;
  for (const ch of code) seed = (seed * 31 + ch.charCodeAt(0)) >>> 0;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const names = [...SURNAMES];
  const out: BackPrint[] = [];
  const used = new Set<number>();
  for (let i = 0; i < n; i++) {
    const k = Math.floor(rnd() * names.length);
    const name = names.splice(k, 1)[0] ?? `PLAYER ${i + 1}`;
    let number = 1 + Math.floor(rnd() * 99);
    while (used.has(number)) number = (number % 99) + 1;
    used.add(number);
    out.push({ name, number });
  }
  return out;
}
