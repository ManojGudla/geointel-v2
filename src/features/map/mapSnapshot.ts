/**
 * A picture of the main map for the location PDF (17 December 2026). The
 * map registers how to take one; the report asks for it. The picture is the
 * map exactly as drawn on screen, never moved for it, with where the place
 * is on it, so the PDF can mark it, or no pin when the place is out of view.
 */
export interface MapSnapshot {
  dataUrl: string;
  /** Pixels of the picture. */
  width: number;
  height: number;
  /** Where the place is, 0 to 1 across and down; null when it is not in the picture. */
  pin: { x: number; y: number } | null;
}

type Source = (at: { lat: number; lon: number }) => Promise<MapSnapshot | null>;

let source: Source | null = null;

export function setMapSnapshotSource(next: Source | null): void {
  source = next;
}

/** The map as drawn now, or null when there is no map or it cannot be read. */
export async function takeMapSnapshot(at: { lat: number; lon: number }): Promise<MapSnapshot | null> {
  if (!source) return null;
  try {
    return await source(at);
  } catch {
    return null;
  }
}

/** What a MapLibre map needs to offer for a snapshot. */
export interface SnapshotMap {
  getCanvas(): HTMLCanvasElement;
  project(lngLat: [number, number]): { x: number; y: number };
  once(event: "render", listener: () => void): unknown;
  triggerRepaint(): void;
}

/**
 * Reads the map in its next frame: a WebGL picture can only be read in the
 * frame that drew it, before the browser clears it. Gives up after 3 seconds.
 */
export function snapshotOf(map: SnapshotMap): Source {
  return (at) =>
    new Promise((resolve) => {
      let settled = false;
      const finish = (value: MapSnapshot | null) => {
        if (settled) return;
        settled = true;
        resolve(value);
      };
      map.once("render", () => {
        try {
          const canvas = map.getCanvas();
          const cssW = canvas.clientWidth || canvas.width;
          const cssH = canvas.clientHeight || canvas.height;
          const dataUrl = canvas.toDataURL("image/jpeg", 0.85);
          const p = map.project([at.lon, at.lat]);
          const inView = p.x >= 0 && p.y >= 0 && p.x <= cssW && p.y <= cssH;
          finish({ dataUrl, width: canvas.width, height: canvas.height, pin: inView ? { x: p.x / cssW, y: p.y / cssH } : null });
        } catch {
          finish(null);
        }
      });
      map.triggerRepaint();
      window.setTimeout(() => finish(null), 3000);
    });
}
