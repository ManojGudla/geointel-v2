import type { IControl, Map as MapLibreMap } from "maplibre-gl";

/** The zoom level as shown: one decimal place, "12.0", "9.4". */
export function formatZoom(zoom: number): string {
  return (Math.round(zoom * 10) / 10).toFixed(1);
}

/**
 * The map's zoom level, live (19 December 2026: "show the real time zoom
 * level at any where where it fits"). Ships come from zoom level 12, so
 * people need to see where they are.
 *
 * A map control at the top of the map's own button column: above + and -
 * on a computer, above the compass on a phone (where the zoom buttons are
 * hidden in favour of pinching). It changes with every frame of a zoom, at
 * most once a frame, not only when the map stops moving.
 */
export class ZoomLevelControl implements IControl {
  private map: MapLibreMap | null = null;
  private el: HTMLDivElement | null = null;
  private value: HTMLSpanElement | null = null;
  private frame = 0;
  private shown = "";

  onAdd(map: MapLibreMap): HTMLElement {
    this.map = map;
    const el = document.createElement("div");
    el.className = "maplibregl-ctrl maplibregl-ctrl-group zoom-level";
    el.title = "Zoom level";
    const label = document.createElement("span");
    label.className = "zoom-level__label";
    label.textContent = "Zoom";
    const value = document.createElement("span");
    value.className = "zoom-level__value";
    el.append(label, " ", value);
    this.el = el;
    this.value = value;
    map.on("zoom", this.onZoom);
    this.render();
    return el;
  }

  onRemove(): void {
    this.map?.off("zoom", this.onZoom);
    if (this.frame) cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.el?.remove();
    this.el = null;
    this.value = null;
    this.map = null;
  }

  private onZoom = () => {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.render();
    });
  };

  private render() {
    if (!this.map || !this.value) return;
    const text = formatZoom(this.map.getZoom());
    if (text === this.shown) return;
    this.shown = text;
    this.value.textContent = text;
  }
}
