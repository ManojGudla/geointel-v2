import { TtlCache, fetchWithTimeout } from "./cache.js";
import { decodePng, type DecodedImage } from "./png.js";
import { WATER_TILE_ZOOM, surfaceFromPixels, tilePixelAt, tileUrl } from "../../src/lib/water.js";

/**
 * The server's half of "is this point on water?" (see src/lib/water.ts).
 *
 * The AI agents gather their own evidence on the server, so they read the
 * same map tile the browser does: OpenStreetMap's standard tile at level 16,
 * where all water is #aad3df. Asked only when no building is mapped at the
 * point, so most questions never pay for it.
 *
 * One tile is a few hundred metres across and changes rarely, so tiles are
 * kept for a day. OpenStreetMap's tile policy asks for an identifying
 * User-Agent, which fetchWithTimeout adds, and for modest use: one tile per
 * place asked about, cached, is that.
 */

const tiles = new TtlCache<DecodedImage>(24 * 60 * 60 * 1000);

/**
 * "water", "land", "open" (land with nothing built drawn around it), or null
 * when the tile could not be read (then nobody knows, and nothing is claimed).
 */
export async function surfaceAt(lat: number, lon: number): Promise<"water" | "land" | "open" | null> {
  const t = tilePixelAt(lat, lon, WATER_TILE_ZOOM);
  const key = `${t.z}/${t.x}/${t.y}`;
  let image = tiles.get(key);
  if (!image) {
    try {
      const response = await fetchWithTimeout(tileUrl(t), { headers: { Accept: "image/png" } }, 4_000);
      if (!response.ok) return null;
      image = decodePng(new Uint8Array(await response.arrayBuffer()));
      if (image.width !== 256 || image.height !== 256) return null;
      tiles.set(key, image);
    } catch (error) {
      console.error("[water tile]", error instanceof Error ? error.message : error);
      return null;
    }
  }
  return surfaceFromPixels(image.pixel, t.px, t.py, true);
}

/** Only for tests. */
export function resetWaterTiles(): void {
  tiles.clear();
}
