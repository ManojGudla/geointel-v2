import type { Map as MapLibreMap } from "maplibre-gl";
import type { IncidentKind } from "@/services/live";

/**
 * The icons for live incidents on the map (19 December 2026: "real time
 * incidents also not working"): a white disc with a ring in the kind's colour
 * and its sign, so a closed road no longer reads as one more red line in the
 * traffic colours. The same signs head the Layers panel's legend and each
 * incident's card.
 */
export const INCIDENT_ICON: Record<IncidentKind, { sign: string; ring: string; label: string }> = {
  closed: { sign: "⛔", ring: "#d92d20", label: "Road closed" },
  accident: { sign: "💥", ring: "#b42318", label: "Accident" },
  flooding: { sign: "🌊", ring: "#1570ef", label: "Flooding" },
  "lane-closed": { sign: "🚧", ring: "#f79009", label: "Lane closed" },
  works: { sign: "👷", ring: "#dc6803", label: "Road works" },
  hazard: { sign: "⚠️", ring: "#ca8504", label: "Hazard: a broken-down vehicle, fog, heavy rain, ice or strong wind" },
  jam: { sign: "🚗", ring: "#c4320a", label: "Queue" },
  construction: { sign: "🏗️", ring: "#f79009", label: "Road being built" },
};

/** The kinds in the order a legend lists them: the most important first. */
export const INCIDENT_LEGEND_KINDS: IncidentKind[] = ["closed", "accident", "flooding", "lane-closed", "works", "hazard", "jam"];

/** The map's name for a kind's icon. */
export function incidentIconId(kind: IncidentKind): string {
  return `geointel-incident-${kind}`;
}

/** An icon's size on screen, in CSS pixels, and how much sharper it is drawn. */
export const INCIDENT_ICON_SIZE = 30;
const SHARPNESS = 2;

/** One icon's picture. Null where the browser can't draw (tests without a canvas). */
export function drawIncidentIcon(kind: IncidentKind, doc: Document = document): ImageData | null {
  const canvas = doc.createElement("canvas");
  canvas.width = INCIDENT_ICON_SIZE * SHARPNESS;
  canvas.height = INCIDENT_ICON_SIZE * SHARPNESS;
  let ctx: CanvasRenderingContext2D | null = null;
  try {
    ctx = canvas.getContext("2d");
  } catch {
    return null;
  }
  if (!ctx) return null;
  const { sign, ring } = INCIDENT_ICON[kind];
  const c = INCIDENT_ICON_SIZE / 2;
  const radius = 12;
  ctx.scale(SHARPNESS, SHARPNESS);
  // A soft shadow below, so the disc stands off a white road on the standard map.
  ctx.beginPath();
  ctx.arc(c, c + 1, radius + 1.5, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(16, 24, 40, 0.3)";
  ctx.fill();
  ctx.beginPath();
  ctx.arc(c, c, radius, 0, Math.PI * 2);
  ctx.fillStyle = "#ffffff";
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = ring;
  ctx.stroke();
  ctx.font = '14px "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif';
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#101828";
  ctx.fillText(sign, c, c + 1);
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

/** Gives the map every kind's icon it doesn't have yet. A new map style (another basemap) starts with none. */
export function ensureIncidentIcons(map: MapLibreMap): void {
  for (const kind of Object.keys(INCIDENT_ICON) as IncidentKind[]) {
    const id = incidentIconId(kind);
    if (map.hasImage(id)) continue;
    const picture = drawIncidentIcon(kind);
    if (picture) map.addImage(id, picture, { pixelRatio: SHARPNESS });
  }
}
