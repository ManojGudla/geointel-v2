import { useEffect, useRef, type RefObject } from "react";
import type { Map as MapLibreMap, MapMouseEvent } from "maplibre-gl";
import { useMotionPreference } from "@/hooks/useMotionPreference";
import { surfaceAtNow } from "./waterMask";
import "./WaterRipples.css";

/**
 * Waves under the cursor over water.
 *
 * Asked for on 30 November 2026: "is it possible to add wave animation to
 * the oceans ... while I move my cursor". When the mouse moves over the sea,
 * a lake or a river, small rings ripple out from it and fade, like a finger
 * drawn across water. Nothing happens over land.
 *
 * Water is read from OpenStreetMap's standard map tile under the cursor
 * (waterMask.ts), at the level the Standard basemap is showing, so with that
 * basemap the tile is already in the browser's cache. With satellite on it
 * reads one tile per few hundred metres of cursor travel, never one per
 * movement, and never above level 15.
 *
 * Off when the person asks for less motion (the system setting, or the
 * app's own animation setting), and on touch screens, which have no cursor.
 */

/** A new ripple at most every this many pixels of cursor travel... */
const SPACING_PX = 22;
/** ...and at most this often. */
const MIN_INTERVAL_MS = 70;
/** Never more than this many on screen; older ones finish first. */
const MAX_RIPPLES = 14;
/** The ring animation's length; keep in step with WaterRipples.css. */
const RIPPLE_MS = 1400;

/** The tile level to read: the one the 256 px Standard tiles are drawn at, capped so satellite browsing stays cheap. */
export function rippleTileZoom(mapZoom: number): number {
  return Math.max(0, Math.min(15, Math.round(mapZoom + 1)));
}

export function WaterRipples({ mapRef, ready }: { mapRef: RefObject<MapLibreMap | null>; ready: boolean }) {
  const layerRef = useRef<HTMLDivElement | null>(null);
  const motion = useMotionPreference();

  useEffect(() => {
    const map = mapRef.current;
    const layer = layerRef.current;
    if (!ready || !map || !layer || !motion) return;
    // A mouse or trackpad only: touch screens have no cursor to follow.
    if (!window.matchMedia?.("(hover: hover) and (pointer: fine)").matches) return;

    let last: { x: number; y: number; t: number } | null = null;

    const spawn = (x: number, y: number) => {
      while (layer.childElementCount >= MAX_RIPPLES) layer.firstElementChild?.remove();
      const ripple = document.createElement("span");
      ripple.className = "water-ripple";
      ripple.style.left = `${x}px`;
      ripple.style.top = `${y}px`;
      layer.appendChild(ripple);
      window.setTimeout(() => ripple.remove(), RIPPLE_MS + 100);
    };

    const onMove = (e: MapMouseEvent) => {
      const { x, y } = e.point;
      const now = performance.now();
      if (last && now - last.t < MIN_INTERVAL_MS) return;
      if (last && Math.hypot(x - last.x, y - last.y) < SPACING_PX) return;
      const surface = surfaceAtNow(e.lngLat.lat, e.lngLat.lng, rippleTileZoom(map.getZoom()));
      if (surface !== "water") return;
      last = { x, y, t: now };
      spawn(x, y);
    };

    const onLeave = () => {
      last = null;
    };

    map.on("mousemove", onMove);
    map.on("mouseout", onLeave);
    return () => {
      map.off("mousemove", onMove);
      map.off("mouseout", onLeave);
      layer.replaceChildren();
    };
  }, [mapRef, ready, motion]);

  return <div ref={layerRef} className="water-ripples" aria-hidden="true" />;
}
