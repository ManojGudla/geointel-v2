/**
 * Links and wording for the satellite photos in the site panel.
 *
 * The Copernicus Browser link format was read from the browser's own source
 * (github.com/eu-cdse/copernicus-browser, v1.65.0, URLParamsParser.js and
 * VisualizationUrlProvider.js) on 30 November 2026:
 *  - zoom, lat, lng position the map;
 *  - datasetId plus layerId choose the layer, and the browser fills in the
 *    layer's service address itself when the link does not carry one;
 *  - fromTime and toTime (ISO, UTC) choose the day.
 * S2_L2A_CDAS is the browser's id for Sentinel-2 Level-2A, and 1_TRUE_COLOR its
 * natural-colour layer for that dataset.
 */

const COPERNICUS = "https://browser.dataspace.copernicus.eu/";

/**
 * Sentinel-2 sees 10 m per pixel. Zoom 15 is about 5 m per screen pixel at the
 * equator: as close as is useful before the photo turns to blocks.
 */
export const SATELLITE_ZOOM = 15;

/** The Copernicus Browser at this spot, showing the natural-colour photo from `date` (YYYY-MM-DD) when given. */
export function copernicusPhotoUrl(lat: number, lon: number, date?: string): string {
  const position = `zoom=${SATELLITE_ZOOM}&lat=${lat.toFixed(5)}&lng=${lon.toFixed(5)}`;
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return `${COPERNICUS}?${position}`;
  const from = encodeURIComponent(`${date}T00:00:00.000Z`);
  const to = encodeURIComponent(`${date}T23:59:59.999Z`);
  return `${COPERNICUS}?${position}&datasetId=S2_L2A_CDAS&layerId=1_TRUE_COLOR&fromTime=${from}&toTime=${to}`;
}

/** "28 Nov 2026" from YYYY-MM-DD, in UTC so the date never shifts with the visitor's time zone. */
export function photoDate(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return date;
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

/** "today", "yesterday", "3 days ago", "5 weeks ago", "2 years ago". */
export function photoAge(date: string, now: Date = new Date()): string {
  const taken = Date.parse(`${date}T00:00:00Z`);
  if (Number.isNaN(taken)) return "";
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const days = Math.max(0, Math.round((today - taken) / 86_400_000));
  if (days === 0) return "today";
  if (days === 1) return "yesterday";
  if (days < 14) return `${days} days ago`;
  if (days < 60) return `${Math.round(days / 7)} weeks ago`;
  if (days < 730) return `${Math.round(days / 30)} months ago`;
  return `${Math.round(days / 365)} years ago`;
}
