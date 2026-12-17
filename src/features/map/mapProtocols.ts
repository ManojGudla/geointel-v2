import { ensureTileBackupProtocol } from "./tileBackup";
import { ensureTileFallbackProtocol } from "./tileFallback";

type AddProtocol = (name: string, load: (params: { url: string }, abortController: AbortController) => Promise<{ data: ArrayBuffer }>) => void;

/**
 * The custom tile addresses buildBasemapStyle uses: deepest:// for Esri's
 * photos (tileFallback.ts) and backup:// for the street and terrain maps
 * (tileBackup.ts). Every map made from buildBasemapStyle must call this
 * first. A browser cannot load those addresses on its own, so a map that
 * skips it shows no base map at all.
 *
 * Found on 17 December 2026: the landing page's satellite map
 * (/ai-map-search) never called it, so every one of its tiles failed with
 * 'URL scheme "deepest" is not supported', and visitors saw only the sea
 * colour behind the tour. tests/unit/mapProtocols.test.ts now checks every
 * file that builds a base map.
 */
export function ensureMapProtocols(addProtocol: AddProtocol): void {
  ensureTileFallbackProtocol(addProtocol);
  ensureTileBackupProtocol(addProtocol);
}
