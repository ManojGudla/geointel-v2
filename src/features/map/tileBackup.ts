import { cropToTileInBrowser, loadTileWithFallback, withTileFallback, type TileFallbackDeps } from "./tileFallback";

/**
 * Base-map tiles from a second provider when the first one fails
 * (17 December 2026, "it should not fail any feature in future").
 *
 * The street map came only from OpenStreetMap's own tile servers and the
 * terrain map only from OpenTopoMap, a volunteer service. If either was
 * down, slow or blocked this site, that map turned grey and stayed grey.
 * Now every tile is asked of the first provider, and if that fails or does
 * not answer within PER_TRY_MS, of Esri's matching map, which the app
 * already uses for satellite and dark.
 *
 * A provider that fails FAILS_TO_REST times in a row is rested for
 * REST_MS: it is asked last, not first, so a dead server does not make
 * every tile wait for its timeout. It is asked first again after that.
 *
 * Tiles are addressed as `backup://<map>/{z}/{x}/{y}`.
 */

export const TILE_BACKUP_PROTOCOL = "backup";

export type BackedUpBasemap = "standard" | "terrain";

interface Provider {
  name: string;
  /** {z}, {x}, {y} and, where there is a list of servers, {s}. */
  template: string;
  servers?: string[];
  /** Esri: a missing tile is refused, and filled from the level above (tileFallback.ts). */
  deepest?: boolean;
}

export const BASEMAP_PROVIDERS: Record<BackedUpBasemap, Provider[]> = {
  standard: [
    { name: "OpenStreetMap", template: "https://tile.openstreetmap.org/{z}/{x}/{y}.png" },
    {
      name: "Esri World Street Map",
      template: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}?blankTile=false",
      deepest: true,
    },
  ],
  terrain: [
    { name: "OpenTopoMap", template: "https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png", servers: ["a", "b", "c"] },
    {
      name: "Esri World Topographic Map",
      template: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}?blankTile=false",
      deepest: true,
    },
  ],
};

/** How long one provider gets for one tile before the next is asked. */
export const PER_TRY_MS = 8_000;
export const FAILS_TO_REST = 3;
export const REST_MS = 2 * 60_000;

/** The address MapLibre is given for a base map with a backup. */
export function withTileBackup(basemap: BackedUpBasemap): string {
  return `${TILE_BACKUP_PROTOCOL}://${basemap}/{z}/{x}/{y}`;
}

export function tileAddress(provider: Provider, z: number, x: number, y: number): string {
  const server = provider.servers ? provider.servers[(x + y) % provider.servers.length]! : "";
  return provider.template.replace("{s}", server).replace("{z}", String(z)).replace("{x}", String(x)).replace("{y}", String(y));
}

export interface TileBackupDeps extends TileFallbackDeps {
  now: () => number;
}

const health = new Map<string, { fails: number; restUntil: number }>();

/** Forgets which providers failed (tests). */
export function resetTileBackupHealth(): void {
  health.clear();
}

/** Whether a provider is resting after failing repeatedly. */
export function isResting(name: string, now: number): boolean {
  return (health.get(name)?.restUntil ?? 0) > now;
}

function recordFailure(name: string, now: number): void {
  const h = health.get(name) ?? { fails: 0, restUntil: 0 };
  h.fails += 1;
  if (h.fails >= FAILS_TO_REST) {
    h.restUntil = now + REST_MS;
    h.fails = 0;
  }
  health.set(name, h);
}

/** A signal that aborts when the map cancels the tile or the try runs out of time. */
function tryWithin(mapSignal: AbortSignal, ms: number): { signal: AbortSignal; done: () => void } {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  if (mapSignal.aborted) controller.abort();
  else mapSignal.addEventListener("abort", cancel, { once: true });
  const timer = setTimeout(() => controller.abort(), ms);
  return {
    signal: controller.signal,
    done: () => {
      clearTimeout(timer);
      mapSignal.removeEventListener("abort", cancel);
    },
  };
}

async function loadFrom(provider: Provider, address: string, signal: AbortSignal, deps: TileBackupDeps): Promise<ArrayBuffer> {
  if (provider.deepest) return (await loadTileWithFallback(withTileFallback(address), signal, deps)).data;
  const response = await deps.fetch(address, { signal });
  if (!response.ok) throw new Error(`${provider.name}: HTTP ${response.status}`);
  return await response.arrayBuffer();
}

const BROWSER: TileBackupDeps = {
  fetch: (...args) => fetch(...args),
  // Only Esri's tiles are cut from the level above, drawn as tileFallback.ts draws them.
  cropToTile: cropToTileInBrowser,
  now: () => Date.now(),
};

/**
 * Loads one base-map tile from the first provider that has it. Throws only
 * when every provider failed, or when the map cancelled the tile; MapLibre
 * then leaves the tile empty, as it does for any failed tile.
 */
export async function loadTileWithBackup(url: string, mapSignal: AbortSignal, deps: TileBackupDeps = BROWSER): Promise<{ data: ArrayBuffer }> {
  const m = /^backup:\/\/(standard|terrain)\/(\d+)\/(\d+)\/(\d+)$/.exec(url);
  if (!m) throw new Error(`Not a base-map tile address: ${url}`);
  const basemap = m[1] as BackedUpBasemap;
  const [z, x, y] = [Number(m[2]), Number(m[3]), Number(m[4])];
  const providers = BASEMAP_PROVIDERS[basemap];
  const now = deps.now();
  // Resting providers go last, not out: with every provider failing, the first is still worth a last try.
  const order = [...providers.filter((p) => !isResting(p.name, now)), ...providers.filter((p) => isResting(p.name, now))];

  let lastError: unknown = new Error("No provider was asked");
  for (const provider of order) {
    const attempt = tryWithin(mapSignal, PER_TRY_MS);
    try {
      const data = await loadFrom(provider, tileAddress(provider, z, x, y), attempt.signal, deps);
      health.delete(provider.name);
      return { data };
    } catch (error) {
      if (mapSignal.aborted) throw error;
      recordFailure(provider.name, deps.now());
      lastError = error;
    } finally {
      attempt.done();
    }
  }
  throw lastError;
}

let registered = false;

/** Registers the `backup://` loader with MapLibre once (see mapProtocols.ts). */
export function ensureTileBackupProtocol(
  addProtocol: (name: string, load: (params: { url: string }, abortController: AbortController) => Promise<{ data: ArrayBuffer }>) => void
): void {
  if (registered) return;
  registered = true;
  addProtocol(TILE_BACKUP_PROTOCOL, (params, abortController) => loadTileWithBackup(params.url, abortController.signal));
}
