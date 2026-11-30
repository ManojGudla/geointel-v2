import { inflateSync } from "node:zlib";

/**
 * Just enough PNG decoding to read map tiles on the server.
 *
 * OpenStreetMap's tiles are palette PNGs whose bit depth depends on how many
 * colours a tile has: checked on 30 November 2026, a tile of open sea is
 * 1-bit (one colour, 103 bytes), a mostly-sea tile 4-bit, and a city tile
 * 8-bit. This reads those, and plain 8-bit grey, grey-alpha, RGB and RGBA
 * for safety. Interlaced images are refused rather than misread.
 */

export interface DecodedImage {
  width: number;
  height: number;
  /** [r, g, b] of one pixel. */
  pixel: (x: number, y: number) => readonly [number, number, number];
}

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

export function decodePng(bytes: Uint8Array): DecodedImage {
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (buf.length < 33 || !SIGNATURE.every((v, i) => buf[i] === v)) throw new Error("not a PNG");

  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colourType = -1;
  let palette: Buffer | null = null;
  const data: Buffer[] = [];

  for (let at = 8; at + 8 <= buf.length; ) {
    const length = buf.readUInt32BE(at);
    const type = buf.toString("latin1", at + 4, at + 8);
    const body = buf.subarray(at + 8, at + 8 + length);
    if (body.length !== length) throw new Error("PNG chunk runs past the end");
    if (type === "IHDR") {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      bitDepth = body[8]!;
      colourType = body[9]!;
      if (body[12] !== 0) throw new Error("interlaced PNG");
    } else if (type === "PLTE") {
      palette = Buffer.from(body);
    } else if (type === "IDAT") {
      data.push(body);
    } else if (type === "IEND") {
      break;
    }
    at += 12 + length;
  }

  const channels = CHANNELS[colourType];
  if (!width || !height || channels === undefined) throw new Error("unsupported PNG");
  if (colourType === 3 ? ![1, 2, 4, 8].includes(bitDepth) || !palette : bitDepth !== 8) throw new Error("unsupported PNG bit depth");

  const bitsPerPixel = channels * bitDepth;
  const stride = Math.ceil((width * bitsPerPixel) / 8);
  const step = Math.max(1, bitsPerPixel >> 3);
  const raw = inflateSync(Buffer.concat(data));
  if (raw.length < (stride + 1) * height) throw new Error("PNG data is short");

  // Undo each row's filter, in place, into `rows`.
  const rows = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!;
    const src = y * (stride + 1) + 1;
    const out = y * stride;
    for (let i = 0; i < stride; i++) {
      const value = raw[src + i]!;
      const left = i >= step ? rows[out + i - step]! : 0;
      const up = y > 0 ? rows[out - stride + i]! : 0;
      const upLeft = y > 0 && i >= step ? rows[out - stride + i - step]! : 0;
      const decoded =
        filter === 0 ? value : filter === 1 ? value + left : filter === 2 ? value + up : filter === 3 ? value + ((left + up) >> 1) : filter === 4 ? value + paeth(left, up, upLeft) : NaN;
      if (Number.isNaN(decoded)) throw new Error("unknown PNG filter");
      rows[out + i] = decoded & 0xff;
    }
  }

  const pixel = (x: number, y: number): readonly [number, number, number] => {
    const row = y * stride;
    if (colourType === 3) {
      const bitIndex = x * bitDepth;
      const byte = rows[row + (bitIndex >> 3)]!;
      const index = (byte >> (8 - bitDepth - (bitIndex & 7))) & ((1 << bitDepth) - 1);
      return [palette![index * 3] ?? 0, palette![index * 3 + 1] ?? 0, palette![index * 3 + 2] ?? 0];
    }
    const at = row + x * channels;
    if (colourType === 0 || colourType === 4) return [rows[at]!, rows[at]!, rows[at]!];
    return [rows[at]!, rows[at + 1]!, rows[at + 2]!];
  };

  return { width, height, pixel };
}
