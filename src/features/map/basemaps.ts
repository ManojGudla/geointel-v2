import type { StyleSpecification } from "maplibre-gl";
import type { Basemap } from "@/stores/mapStore";
import { withTileFallback } from "./tileFallback";
import { withTileBackup } from "./tileBackup";

/**
 * All raster, no API key required. Trade-off, made explicit in the audit
 * answers: no photorealistic satellite/terrain provider key was available,
 * so this uses Esri World Imagery (free) for satellite and OSM/CARTO raster
 * tiles for standard/dark. Swapping to a licensed vector provider (MapTiler,
 * Mapbox) later is a one-file change - just replace the `tiles` URLs below
 * and drop in the key.
 */
/**
 * The OpenStreetMap credit, character-for-character the same string the
 * data overlays in MapView.tsx carry. MapLibre drops an attribution that is
 * identical to (or contained in) another one, but only if it matches exactly:
 * this used to be plain text here and a link there, so phones showed
 * "© OpenStreetMap contributors | © OpenStreetMap contributors", which on an
 * iPhone SE wrapped onto two lines over the map-style button.
 */
export const OSM_CREDIT = '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors';

/** Credited on the maps that switch to Esri's tiles when their own provider fails (tileBackup.ts). */
export const BACKUP_CREDIT = "backup tiles © Esri, HERE, Garmin";

const RASTER_ATTRIBUTION: Record<Basemap, string> = {
  // OSM_CREDIT is kept whole inside it, so MapLibre still drops the data overlays' identical credit.
  standard: `${OSM_CREDIT} · ${BACKUP_CREDIT}`,
  satellite: "Imagery © Esri, Maxar, Earthstar Geographics",
  dark: `© Esri, HERE, Garmin, ${OSM_CREDIT}`,
  terrain: `© OpenTopoMap (CC-BY-SA) ${OSM_CREDIT} · ${BACKUP_CREDIT}`,
};

// CARTO's legacy basemaps.cartocdn.com free raster endpoint now serves
// "API key required" watermark tiles for unregistered domains - a policy
// change on their end, not something fixable by request headers. Replaced
// with Esri's Dark Gray Canvas service, the same no-key-required Esri
// ArcGIS Online tier already used for the satellite basemap below.
const RASTER_TILES: Record<Basemap, string[]> = {
  // OpenStreetMap first, Esri's street map when it fails (tileBackup.ts).
  standard: [withTileBackup("standard")],
  // blankTile=false and the deepest:// loader: see SATELLITE_NO_PLACEHOLDER below.
  satellite: [withTileFallback("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}?blankTile=false")],
  dark: ["https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}"],
  // OpenTopoMap first, Esri's topographic map when it fails (tileBackup.ts).
  terrain: [withTileBackup("terrain")],
};

// Esri's Dark Gray Canvas base ships with no labels - this reference overlay
// (place names, roads, boundaries) is the matching free layer that goes on
// top of it, same key-free ArcGIS Online tier.
const DARK_LABELS_TILES = ["https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}"];

// Real bug, not a guess: World_Imagery (satellite) genuinely has tiles out
// to z19, but Esri's Dark Gray Canvas base/reference layers are a lower-
// resolution cartographic basemap whose native level-of-detail tops out
// around z16 - past that, ArcGIS Online doesn't have a real tile to serve
// and instead returns its own "Map data not yet available" placeholder
// image, which is exactly the empty grey checkerboard the Dark style shows
// when zoomed in past that point. Every other basemap here (standard,
// satellite, terrain) really does have z19 coverage, so only "dark" gets
// the lower cap - MapLibre then correctly over-zooms (upscales) the last
// real z16 tile instead of requesting tiles that don't exist.
const RASTER_MAXZOOM: Record<Basemap, number> = { standard: 19, satellite: 19, dark: 16, terrain: 17 };

/*
  SATELLITE_NO_PLACEHOLDER. World_Imagery is z19 in cities but not
  everywhere. Where it has no tile at a level, it answers with a grey
  "Map data not yet available" image instead of an error, and MapLibre
  paints that over the map. Reported 30 November 2026 at the centre of
  Mexico (23.66 N, 102.01 W) at zoom 18.2, which MapLibre draws with z19
  tiles.

  Checked from a browser in India that day: the z18 tile there is a real
  16 KB photo, the z19 tile a 2.5 KB placeholder, and the same z19 tile with
  blankTile=false is refused, with no CORS headers, so the browser sees only a
  failed request; z18 still loads. MapLibre does not fill a tile refused that
  way from the level above (tested, see tileFallback.ts), so the tiles go
  through the deepest:// loader, which does: a slightly soft photo where Esri
  has no z19, instead of a grey card.
*/
export const SATELLITE_NO_PLACEHOLDER = "blankTile=false";

export function buildBasemapStyle(basemap: Basemap): StyleSpecification {
  const sources: StyleSpecification["sources"] = {
    base: {
      type: "raster",
      tiles: RASTER_TILES[basemap],
      tileSize: 256,
      attribution: RASTER_ATTRIBUTION[basemap],
      maxzoom: RASTER_MAXZOOM[basemap],
    },
  };
  const layers: StyleSpecification["layers"] = [{ id: "base", type: "raster", source: "base" }];

  if (basemap === "dark") {
    sources.labels = { type: "raster", tiles: DARK_LABELS_TILES, tileSize: 256, maxzoom: RASTER_MAXZOOM.dark };
    layers.push({ id: "labels", type: "raster", source: "labels" });
  }

  return { version: 8, sources, layers };
}
