/**
 * Is this point on water? Read from the map itself.
 *
 * Asked for on 30 November 2026, twice over. The owner wanted waves when the
 * cursor moves over the sea, and wanted a property type everywhere on land
 * again ("in some countries buildings were not digitised") but never in the
 * sea ("how ocean will be residential").
 *
 * OpenStreetMap's standard map, the one this app shows as "Standard", paints
 * every kind of water (sea, lakes, rivers, reservoirs) in one colour,
 * #aad3df. Checked that day from a browser: a tile of the open Arabian Sea is
 * that colour in every pixel; Hussain Sagar in Hyderabad likewise; land tiles
 * have none of it. The sea itself is not an object in OpenStreetMap's data
 * (only its coastline is), so asking the data "what is here?" in the sea
 * gets "nothing", which is how the sea came to be called residential. The
 * rendered map has already worked out which side of the coastline is water.
 *
 * Shared by the browser (src/features/map/waterMask.ts) and the server
 * (api/_lib/waterTile.ts), so the panel, the waves and the AI agents agree.
 * Only relative imports: the server loads this file.
 */

export const OSM_TILE_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
/** OpenStreetMap Carto's water colour, #aad3df. */
export const OSM_WATER_RGB: readonly [number, number, number] = [170, 211, 223];
/**
 * The level the property check reads: about 2.4 m per pixel at the equator,
 * fine enough for a coastline, and one tile covers a few hundred metres so a
 * whole neighbourhood is one download.
 */
export const WATER_TILE_ZOOM = 16;
/**
 * How much of the patch around the point must be water. Labels and shoreline
 * edges are drawn over water in other colours, so a single pixel can mislead.
 */
export const WATER_SHARE = 0.6;
/** Half the patch's width in pixels: a 7 x 7 patch, about 17 m across at level 16. */
export const PATCH_RADIUS = 3;

const MAX_MERCATOR_LAT = 85.0511287798;

export interface TilePixel {
  z: number;
  x: number;
  y: number;
  /** The point's pixel inside that 256 px tile. */
  px: number;
  py: number;
}

/** Which standard 256 px tile holds the point at level z, and where in it. */
export function tilePixelAt(lat: number, lon: number, z: number): TilePixel {
  const n = 2 ** z;
  const clampedLat = Math.max(-MAX_MERCATOR_LAT, Math.min(MAX_MERCATOR_LAT, lat));
  const wrappedLon = ((((lon + 180) % 360) + 360) % 360) - 180;
  const fx = ((wrappedLon + 180) / 360) * n;
  const r = (clampedLat * Math.PI) / 180;
  const fy = ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n;
  const x = Math.min(n - 1, Math.max(0, Math.floor(fx)));
  const y = Math.min(n - 1, Math.max(0, Math.floor(fy)));
  return {
    z,
    x,
    y,
    px: Math.min(255, Math.max(0, Math.floor((fx - x) * 256))),
    py: Math.min(255, Math.max(0, Math.floor((fy - y) * 256))),
  };
}

export function tileUrl(t: Pick<TilePixel, "z" | "x" | "y">): string {
  return OSM_TILE_URL.replace("{z}", String(t.z)).replace("{x}", String(t.x)).replace("{y}", String(t.y));
}

/** Exactly the water colour, give or take the rounding of an image decoder. */
export function isWaterColour(r: number, g: number, b: number): boolean {
  return Math.abs(r - OSM_WATER_RGB[0]) <= 3 && Math.abs(g - OSM_WATER_RGB[1]) <= 3 && Math.abs(b - OSM_WATER_RGB[2]) <= 3;
}

/**
 * The share of water-coloured pixels in the patch around (px, py), the patch
 * clipped to the tile. `pixel` returns [r, g, b] for a pixel inside the tile.
 */
export function waterShareAround(pixel: (x: number, y: number) => readonly [number, number, number], px: number, py: number, radius = PATCH_RADIUS): number {
  let water = 0;
  let total = 0;
  for (let y = Math.max(0, py - radius); y <= Math.min(255, py + radius); y++) {
    for (let x = Math.max(0, px - radius); x <= Math.min(255, px + radius); x++) {
      const [r, g, b] = pixel(x, y);
      total++;
      if (isWaterColour(r, g, b)) water++;
    }
  }
  return total === 0 ? 0 : water / total;
}

/*
  Water for the waves (3 December 2026: "water ripples ... glitches at the
  land borders"). The exact-colour rule above is right for the property
  answer, but for the waves it turned everything drawn ON the sea into
  walls: sea borders, ferry routes, the halo round a sea label. Waves hit
  invisible walls in open sea (most visible on the satellite map, where those
  lines are not drawn) and the coast came out jagged.

  So the waves read water more loosely: any bluish colour of the kind
  OpenStreetMap draws on water (the water itself #aad3df, blue water labels
  #4d80b3, white halos over water, about #ddedf2), and a place is water when
  at least half the 7 x 7 patch around it is. A line three pixels wide or a
  word never fills half of that, so it is not a wall, and a straight coast
  stays where it is drawn. Pitches (#aae0cb, greener than blue) and glaciers
  (#ddecec, barely blue) are not water.
*/
/** A colour that reads as water, or as something drawn on water, on the standard map. For the waves only. */
export function isWaterishColour(r: number, g: number, b: number): boolean {
  return b - r >= 20 && g - r >= 12 && b - g >= -5 && b >= 150;
}
/** The share of the patch that must read as water for the waves to run there. */
export const RIPPLE_WATER_SHARE = 0.5;
/** Whether the waves may run at (px, py): half or more of the 7 x 7 patch reads as water. */
export function rippleWaterAt(pixel: (x: number, y: number) => readonly [number, number, number], px: number, py: number, radius = PATCH_RADIUS): boolean {
  let water = 0;
  let total = 0;
  for (let y = Math.max(0, py - radius); y <= Math.min(255, py + radius); y++) {
    for (let x = Math.max(0, px - radius); x <= Math.min(255, px + radius); x++) {
      const [r, g, b] = pixel(x, y);
      total++;
      if (isWaterishColour(r, g, b)) water++;
    }
  }
  return total > 0 && water >= total * RIPPLE_WATER_SHARE;
}

/*
  Built-up land, read from the same tile (30 November 2026, for an accuracy
  review). A tap in a desert, a forest or on a mountain, with nothing mapped
  at the point, fell through to "Residential". The map draws every building
  and every street of a settlement in a few colours of its own, so a patch
  with none of them for about 100 m around is open land, whatever is or is
  not tagged there. OpenStreetMap Carto's colours: building fill #d9d0c9;
  minor roads (residential, service, unclassified, tertiary) #ffffff; living
  streets #ededed; pedestrian streets #dddde8; residential land #e0dfdf;
  commercial #f2dad9; retail #ffd6d1; industrial #ebdbe8. Major roads,
  tracks and paths are left out on purpose: a highway or a farm track
  through open country does not make it built up.
*/
export const BUILT_UP_RGB: ReadonlyArray<readonly [number, number, number]> = [
  [217, 208, 201],
  [255, 255, 255],
  [237, 237, 237],
  [221, 221, 232],
  [224, 223, 223],
  [242, 218, 217],
  [255, 214, 209],
  [235, 219, 232],
];
/** Half the width of the square searched for built-up colours: 40 px, about 95 m at the equator at level 16. */
export const BUILT_UP_RADIUS = 40;
/** This many built-up pixels or more mean the place is built up: fewer is stray anti-aliasing. */
export const BUILT_UP_MIN_PIXELS = 8;

const isBuiltUpColour = (r: number, g: number, b: number) =>
  BUILT_UP_RGB.some(([br, bg, bb]) => Math.abs(r - br) <= 2 && Math.abs(g - bg) <= 2 && Math.abs(b - bb) <= 2);

/**
 * Whether the map draws nothing built (no building, no street of a
 * settlement, no built-up land) within BUILT_UP_RADIUS pixels of the point.
 * Null when too little of that square lies inside this tile to say.
 */
export function openAround(pixel: (x: number, y: number) => readonly [number, number, number], px: number, py: number, radius = BUILT_UP_RADIUS): boolean | null {
  const x0 = Math.max(0, px - radius);
  const x1 = Math.min(255, px + radius);
  const y0 = Math.max(0, py - radius);
  const y1 = Math.min(255, py + radius);
  const seen = (x1 - x0 + 1) * (y1 - y0 + 1);
  if (seen < 0.5 * (2 * radius + 1) ** 2) return null;
  let built = 0;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const [r, g, b] = pixel(x, y);
      if (isBuiltUpColour(r, g, b) && ++built >= BUILT_UP_MIN_PIXELS) return false;
    }
  }
  return true;
}

/**
 * "water" when most of the patch around the point is water, otherwise
 * "land". With `readCover`, land with nothing built drawn around it is
 * "open" (see openAround); the waves only ask about water and skip that.
 */
export function surfaceFromPixels(
  pixel: (x: number, y: number) => readonly [number, number, number],
  px: number,
  py: number,
  readCover = false
): "water" | "land" | "open" {
  if (waterShareAround(pixel, px, py) >= WATER_SHARE) return "water";
  return readCover && openAround(pixel, px, py) === true ? "open" : "land";
}
