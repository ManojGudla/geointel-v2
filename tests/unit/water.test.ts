import { afterEach, describe, expect, it, vi } from "vitest";
import { deflateSync } from "node:zlib";
import { isWaterColour, isWaterishColour, openAround, rippleWaterAt, surfaceFromPixels, tilePixelAt, tileUrl, waterShareAround, BUILT_UP_RADIUS, OSM_WATER_RGB } from "../../src/lib/water";
import { decodePng } from "../../api/_lib/png";
import { surfaceAt, resetWaterTiles } from "../../api/_lib/waterTile";

/*
  "Is this point on water?", read from OpenStreetMap's standard map.

  REAL fixtures: the two tiles below were downloaded from tile.openstreetmap.org
  on 30 November 2026, in a browser, while this was written.
    SEA_Z16: z16/43620/29164, the open Arabian Sea at 19.41 N, 59.61 E (the
      owner's screenshot). A 1-bit palette PNG, every pixel #aad3df.
    SEA_Z8: z8/170/113, the same sea at level 8, a 4-bit palette PNG: water,
      with a maritime boundary drawn across its top edge. In the browser,
      pixel (15,0) was 170,191,208, pixel (16,0) 155,155,181, and the centre
      pixel water.
*/
const SEA_Z16 = "iVBORw0KGgoAAAANSUhEUgAAAQAAAAEAAQMAAABmvDolAAAAA1BMVEWq09/P7Lz1AAAAH0lEQVRoQ+3BAQ0AAADCoPdPbQ43oAAAAAAAAAAAvg0hAAABy+M9HgAAAABJRU5ErkJggg==";
const SEA_Z8 =
  "iVBORw0KGgoAAAANSUhEUgAAAQAAAAEABAMAAACuXLVVAAAAJ1BMVEWbjaybka+blbGbm7Wen7ifoLmipLynrMGqssaqtsmqu82qv9Cq09908px/AAACaElEQVR4XuXZK28UURxA8ZMs36ChX2AhtfsIj3QrGrAIgsaiwBRdV4vD4mrrNri6bh90zociLd0FQYIiR+xPXbHiJDN35n9n8Zdh+skE68XbA9uAr/u2Actd24DVyDbgZn5mGjBE24DN6vAgDjjZjwOWu3HAahQH3DTbgM1qmB6bBjg5iAOOFrYBp/txwHLPNuDikW3A1Y5twI/5uWnA8KEOmJ/VAd9sA2ZfjAOOTQOcbnvAkN8D83gX3NZPwptxHHBdv4wud7Z9Hli+tA34vNjysXxI3kX+eTQ73/LD6eleHHC4aANum3vQTcBqdN4GnDa3gJuAyaINuBoftwEnT00DhuoK+BBwMSrOhXceAt69MA24nL0xDXj9xDRgNX5vGTC8emYacLLT/FdxD/0+eW4Hb6fj4lC6hsvRR0OEz6B7XM+6LXiHZTQJrTFJPtL/RjWIrPHYFtUgskY1iPztQ2UCYxjDGMYwhjGMYQxjGMMYxjCGMYxhDGMYwxjGMIYxjGEMYxjDGMYwhjGMYQxjGMMYxjCGMYxhDGMYwxjGMIYxjGEMYxjDGMYwhjGMYQxjGMMYxjCGMYxhDGMYwxjGMIYxjGEMYxjDGMYwhjGMYQxjGMMYxjCGMYxhDGMYwxjGMIYxjGEMYxjDGMYwhjGMYQxjGMMYxjCGMYxhDGMYwxjGMIYxjGEMYxjDGMYwhjGMYQxjGMMYxjCGMYxhDGMYwxjGMIYxjGEMYxjDGMYwhjGMYQxjGMMYxjCGMYxhDGMYwxjGMIYxjGEMYxjDGMYwhjGMYQxjGMMYxjCGMYxhDGMY418/+N/ygJ+9B8kp87n5CwAAAABJRU5ErkJggg==";
const bytes = (b64: string) => new Uint8Array(Buffer.from(b64, "base64"));

/** A test PNG written here, so each colour type and every row filter is covered. */
function encodePng(width: number, height: number, colourType: 2 | 3 | 6, rows: number[][], palette?: number[], filter = (y: number) => y % 5): Buffer {
  const channels = colourType === 2 ? 3 : colourType === 6 ? 4 : 1;
  const crc = (buf: Buffer) => {
    let c = ~0;
    for (const byte of buf) {
      c ^= byte;
      for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
    return ~c >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(body));
    return Buffer.concat([len, body, sum]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = colourType;
  const stride = width * channels;
  const out: number[] = [];
  for (let y = 0; y < height; y++) {
    const f = filter(y);
    out.push(f);
    for (let i = 0; i < stride; i++) {
      const raw = rows[y]![i]!;
      const left = i >= channels ? rows[y]![i - channels]! : 0;
      const up = y > 0 ? rows[y - 1]![i]! : 0;
      const upLeft = y > 0 && i >= channels ? rows[y - 1]![i - channels]! : 0;
      const p = left + up - upLeft;
      const paeth = Math.abs(p - left) <= Math.abs(p - up) && Math.abs(p - left) <= Math.abs(p - upLeft) ? left : Math.abs(p - up) <= Math.abs(p - upLeft) ? up : upLeft;
      const predictor = [0, left, up, (left + up) >> 1, paeth][f]!;
      out.push((raw - predictor) & 0xff);
    }
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    ...(palette ? [chunk("PLTE", Buffer.from(palette))] : []),
    chunk("IDAT", deflateSync(Buffer.from(out))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

describe("where a point falls on a map tile", () => {
  it("finds the owner's Arabian Sea point on the same level-16 tile the browser fetched", () => {
    const t = tilePixelAt(19.412347, 59.613338, 16);
    expect([t.z, t.x, t.y]).toEqual([16, 43620, 29164]);
    expect(tileUrl(t)).toBe("https://tile.openstreetmap.org/16/43620/29164.png");
    expect(t.px).toBeGreaterThanOrEqual(0);
    expect(t.px).toBeLessThan(256);
  });

  it("stays on the map at the poles and the 180th meridian", () => {
    for (const [lat, lon] of [
      [89.9, 0],
      [-89.9, 0],
      [0, 180],
      [0, -180],
    ] as const) {
      const t = tilePixelAt(lat, lon, 16);
      expect(t.x).toBeGreaterThanOrEqual(0);
      expect(t.x).toBeLessThan(2 ** 16);
      expect(t.y).toBeGreaterThanOrEqual(0);
      expect(t.y).toBeLessThan(2 ** 16);
    }
  });
});

describe("reading water from the colours", () => {
  it("knows OpenStreetMap's water colour, and nothing near it that is land", () => {
    expect(isWaterColour(...OSM_WATER_RGB)).toBe(true);
    expect(isWaterColour(172, 210, 221)).toBe(true);
    // Land, residential land and buildings on the standard map, from a Hyderabad tile.
    expect(isWaterColour(242, 239, 233)).toBe(false);
    expect(isWaterColour(242, 218, 217)).toBe(false);
    expect(isWaterColour(217, 208, 201)).toBe(false);
  });

  it("goes by the patch around the point, so a label drawn on the sea does not turn it into land", () => {
    const water = [170, 211, 223] as const;
    const label = [100, 100, 120] as const;
    // A 7 x 7 patch with its middle row lettered: 7 of 49 pixels not water.
    const pixel = (_x: number, y: number) => (y === 128 ? label : water);
    expect(waterShareAround(pixel, 128, 128)).toBeCloseTo(42 / 49);
    expect(surfaceFromPixels(pixel, 128, 128)).toBe("water");
  });

  it("calls a shoreline point land when most of the patch is land", () => {
    const pixel = (x: number) => (x > 129 ? ([170, 211, 223] as const) : ([242, 239, 233] as const));
    expect(surfaceFromPixels(pixel, 128, 128)).toBe("land");
  });
});

describe("reading built-up land from the colours", () => {
  const BACKGROUND = [242, 239, 233] as const;
  const tile = (paint: (x: number, y: number) => readonly [number, number, number] | null) => (x: number, y: number) => paint(x, y) ?? BACKGROUND;

  it("calls land open when nothing built is drawn for about 100 m around the point", () => {
    const pixel = tile(() => null);
    expect(openAround(pixel, 128, 128)).toBe(true);
    expect(surfaceFromPixels(pixel, 128, 128, true)).toBe("open");
    // Without readCover (the waves) the answer is only water or land.
    expect(surfaceFromPixels(pixel, 128, 128)).toBe("land");
  });

  it("calls it built up when a building or a street of a settlement is drawn within reach", () => {
    const building = tile((x, y) => (x >= 150 && x < 156 && y >= 150 && y < 156 ? [217, 208, 201] : null));
    expect(openAround(building, 128, 128)).toBe(false);
    const street = tile((x) => (x === 160 || x === 161 ? [255, 255, 255] : null));
    expect(openAround(street, 128, 128)).toBe(false);
    const zone = tile((x, y) => (x < 20 && y < 20 ? null : [224, 223, 223]));
    expect(surfaceFromPixels(zone, 128, 128, true)).toBe("land");
  });

  it("ignores a highway, a track or a path through open country, and anything beyond reach", () => {
    const highway = tile((x) => (x >= 126 && x < 134 ? [252, 214, 164] : null));
    expect(openAround(highway, 128, 128)).toBe(true);
    const track = tile((x) => (x === 130 ? [153, 102, 0] : null));
    expect(openAround(track, 128, 128)).toBe(true);
    const farHouse = tile((x, y) => (x > 128 + BUILT_UP_RADIUS + 2 && y === 128 ? [217, 208, 201] : null));
    expect(openAround(farHouse, 128, 128)).toBe(true);
    // A few stray pixels of anti-aliasing are not a building.
    const stray = tile((x, y) => (x === 140 && y < 3 ? [255, 255, 255] : null));
    expect(openAround(stray, 140, 10)).toBe(true);
  });

  it("will not say open when too little of the area around the point is on this tile", () => {
    expect(openAround(tile(() => null), 0, 0)).toBeNull();
    expect(surfaceFromPixels(tile(() => null), 0, 0, true)).toBe("land");
  });

  it("reads water before anything else", () => {
    expect(surfaceFromPixels(() => OSM_WATER_RGB, 128, 128, true)).toBe("water");
  });
});

describe("water for the waves (read loosely, 3 December 2026)", () => {
  const WATER = [170, 211, 223] as const;
  const LAND = [242, 239, 233] as const;

  it("counts what OpenStreetMap draws on water as water, and nothing on land", () => {
    expect(isWaterishColour(...WATER)).toBe(true);
    expect(isWaterishColour(77, 128, 179)).toBe(true); // a blue water label
    expect(isWaterishColour(221, 237, 242)).toBe(true); // a label's white halo over water
    expect(isWaterishColour(...LAND)).toBe(false);
    expect(isWaterishColour(200, 250, 204)).toBe(false); // park
    expect(isWaterishColour(170, 224, 203)).toBe(false); // sports pitch, greener than blue
    expect(isWaterishColour(221, 236, 236)).toBe(false); // glacier, barely blue
    expect(isWaterishColour(141, 97, 139)).toBe(false); // a sea border line itself
  });

  it("does not make a wall of a sea border line or a ferry route across the water", () => {
    // A purple line 3 px wide through the middle of open water.
    const pixel = (x: number, y: number) => (y >= 127 && y <= 129 ? ([141, 97, 139] as const) : WATER);
    for (let y = 120; y <= 136; y++) expect(rippleWaterAt(pixel, 100, y)).toBe(true);
    // The exact-colour rule used for the property answer would call the line land.
    expect(waterShareAround(pixel, 100, 128)).toBeLessThan(0.6);
  });

  it("keeps a straight coast where it is drawn", () => {
    const pixel = (x: number) => (x < 128 ? LAND : WATER);
    expect(rippleWaterAt(pixel, 124, 100)).toBe(false);
    expect(rippleWaterAt(pixel, 127, 100)).toBe(false);
    expect(rippleWaterAt(pixel, 128, 100)).toBe(true);
    expect(rippleWaterAt(pixel, 131, 100)).toBe(true);
  });
});

describe("decoding PNG tiles on the server", () => {
  it("reads the real 1-bit tile of open sea as water everywhere", () => {
    const image = decodePng(bytes(SEA_Z16));
    expect([image.width, image.height]).toEqual([256, 256]);
    for (const [x, y] of [
      [0, 0],
      [128, 128],
      [255, 255],
    ]) {
      expect(image.pixel(x, y)).toEqual([170, 211, 223]);
    }
  });

  it("reads the real 4-bit tile with the same colours the browser saw", () => {
    const image = decodePng(bytes(SEA_Z8));
    expect(image.pixel(15, 0)).toEqual([170, 191, 208]);
    expect(image.pixel(16, 0)).toEqual([155, 155, 181]);
    expect(image.pixel(128, 128)).toEqual([170, 211, 223]);
  });

  it("reads 8-bit palette, RGB and RGBA images through every row filter", () => {
    const w = 6;
    const h = 10;
    const colours = Array.from({ length: h }, (_, y) => Array.from({ length: w }, (_, x) => [(x * 40 + y * 7) & 255, (y * 25) & 255, (x * y * 11) & 255]));
    const rgb = encodePng(w, h, 2, colours.map((row) => row.flat()));
    const rgba = encodePng(w, h, 6, colours.map((row) => row.flatMap((c) => [...c, 200])));
    const palette = colours.flat().flat();
    const indexed = encodePng(w, h, 3, colours.map((row, y) => row.map((_, x) => y * w + x)), palette);
    for (const png of [rgb, rgba, indexed]) {
      const image = decodePng(png);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) expect(image.pixel(x, y)).toEqual(colours[y]![x]);
    }
  });

  it("refuses what it cannot read instead of misreading it", () => {
    expect(() => decodePng(new Uint8Array([1, 2, 3]))).toThrow();
    expect(() => decodePng(bytes(SEA_Z16).subarray(0, 60))).toThrow();
  });
});

describe("the server's water check (MOCK: the tile server is stubbed with the real tiles above)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    resetWaterTiles();
  });

  it("says water for the Arabian Sea point, asking for the level-16 tile it is on", async () => {
    const fetchMock = vi.fn(async () => new Response(bytes(SEA_Z16), { status: 200, headers: { "Content-Type": "image/png" } }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await surfaceAt(19.412347, 59.613338)).toBe("water");
    expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toBe("https://tile.openstreetmap.org/16/43620/29164.png");
  });

  it("says land for a built-up tile, and asks for each tile only once", async () => {
    // Plain land (#f2efe9) with a white residential street across the middle and a building beside it.
    const rows = Array.from({ length: 256 }, (_, y) =>
      Array.from({ length: 256 }, (_, x) => (y >= 120 && y < 127 ? [255, 255, 255] : y >= 130 && y < 140 && x >= 100 && x < 120 ? [217, 208, 201] : [242, 239, 233])).flat()
    );
    const land = encodePng(256, 256, 2, rows);
    const fetchMock = vi.fn(async () => new Response(land, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await surfaceAt(20.81561, -102.761753)).toBe("land");
    expect(await surfaceAt(20.81562, -102.761752)).toBe("land");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("says open for land with nothing built drawn on it (desert, forest, mountain)", async () => {
    const empty = encodePng(256, 256, 2, Array.from({ length: 256 }, () => Array.from({ length: 256 }, () => [242, 239, 233]).flat()));
    vi.stubGlobal("fetch", vi.fn(async () => new Response(empty, { status: 200 })));
    expect(await surfaceAt(23.4162, 25.6628)).toBe("open");
  });

  it("says nothing (null) when the tile cannot be fetched or read", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("busy", { status: 503 })));
    expect(await surfaceAt(0, 0)).toBeNull();
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html>not a tile</html>", { status: 200 })));
    expect(await surfaceAt(1, 1)).toBeNull();
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new Error("offline"))));
    expect(await surfaceAt(2, 2)).toBeNull();
  });
});

describe("water tiles are downloaded a few at a time (19 December 2026: zooming out hung)", () => {
  it("never runs more than MAX_DOWNLOADS at once, and finishes them all", async () => {
    const { MAX_DOWNLOADS, downloadsInFlight, resetWaterMask, rippleWaterAtNow } = await import("@/features/map/waterMask");
    resetWaterMask();
    let running = 0;
    let most = 0;
    const releases: Array<() => void> = [];
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          running++;
          most = Math.max(most, running);
          releases.push(() => {
            running--;
            resolve(new Response(null, { status: 404 }));
          });
        })
    );
    // Twenty different tiles asked for at once, as a fast zoom does.
    for (let i = 0; i < 20; i++) rippleWaterAtNow(17.4 + i * 0.05, 78.4 + i * 0.05, 12);
    expect(downloadsInFlight().running).toBe(MAX_DOWNLOADS);
    while (releases.length) {
      releases.shift()!();
      await new Promise((r) => setTimeout(r, 0));
    }
    expect(most).toBeLessThanOrEqual(MAX_DOWNLOADS);
    expect(downloadsInFlight()).toEqual({ running: 0, waiting: 0 });
    fetchSpy.mockRestore();
    resetWaterMask();
  });
});
