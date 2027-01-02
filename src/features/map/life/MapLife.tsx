import { useEffect, useRef, useState, type RefObject } from "react";
import type { Map as MapLibreMap } from "maplibre-gl";
import { useMotionPreference } from "@/hooks/useMotionPreference";
import { useMapStore } from "@/stores/mapStore";
import { rippleWaterAtNow } from "../waterMask";
import { rippleTileZoom } from "../WaterRipples";
import { disturbWater } from "../waterBus";
import { SHIP_MIN_ZOOM, startMapLife, type LifeStatus } from "./engine";
import { useMapLifeStore } from "./lifeStore";
import { setActiveLife } from "./lifeRegistry";
import { useRealismStore } from "../realism/realismStore";
import "./MapLife.css";

/**
 * What the map says about finding ships, or nothing. Only for someone who
 * switched ships on themselves: they are on by default, and a hint about
 * zooming in to find ships would otherwise greet everyone who opens the map.
 */
export function shipHint(status: LifeStatus, asked: boolean): string | null {
  if (!asked || status === "ok") return null;
  return status === "zoom-in" ? `Ships show from zoom level ${SHIP_MIN_ZOOM}: zoom in on a lake or the sea` : "Ships sail on water: move the map to a lake or the sea";
}

/** How long the hint about finding ships stays, how long it takes to fade, and how soon the same one may come back. */
export const HINT_SHOW_MS = 5000;
export const HINT_FADE_MS = 400;
export const HINT_AGAIN_MS = 45_000;

/**
 * A hint that shows for a few seconds and then gets out of the way
 * (19 December 2026: "Pop up got stucked": it stayed on the map for as long
 * as you were zoomed out). The same hint comes back only after a while; a
 * different one, at once. With no hint to give, it goes at once.
 */
export function useTransientHint(text: string | null): { text: string | null; leaving: boolean } {
  const [state, setState] = useState<{ text: string | null; leaving: boolean }>({ text: null, leaving: false });
  const lastShown = useRef(new Map<string, number>());
  useEffect(() => {
    if (!text) {
      setState({ text: null, leaving: false });
      return;
    }
    const now = Date.now();
    const last = lastShown.current.get(text);
    if (last !== undefined && now - last < HINT_AGAIN_MS) return;
    lastShown.current.set(text, now);
    setState({ text, leaving: false });
    const fade = window.setTimeout(() => setState({ text, leaving: true }), HINT_SHOW_MS);
    const gone = window.setTimeout(() => setState({ text: null, leaving: false }), HINT_SHOW_MS + HINT_FADE_MS);
    return () => {
      window.clearTimeout(fade);
      window.clearTimeout(gone);
    };
  }, [text]);
  return state;
}

/**
 * Ships & planes (for fun) over the map: see engine.ts. On by default
 * (lifeStore.ts), loaded once the map is up, and running only while it is on
 * and motion is allowed. Water is read from the same tiles as the waves, so a
 * ship is only ever launched, and only ever sails, where the map is water.
 */
export default function MapLife({ mapRef, ready }: { mapRef: RefObject<MapLibreMap | null>; ready: boolean }) {
  const layerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const on = useMapLifeStore((s) => s.enabled);
  const asked = useMapLifeStore((s) => s.asked);
  const motion = useMotionPreference();
  const night = useMapStore((s) => s.basemap === "dark");
  // With the realistic look drawing them in 3D, the flat drawings stay (invisible) only to be tapped.
  const realistic = useRealismStore((s) => s.enabled && s.status.phase === "on");
  // What it takes to see a ship from here: zoom in, find some water, or nothing.
  const [status, setStatus] = useState<LifeStatus>("ok");

  useEffect(() => {
    const map = mapRef.current;
    const layer = layerRef.current;
    const canvas = canvasRef.current;
    if (!on || !ready || !motion || !map || !layer || !canvas) return;
    const life = startMapLife(map, layer, canvas, {
      water: (lat, lon) => rippleWaterAtNow(lat, lon, rippleTileZoom(map.getZoom(), useMapStore.getState().basemap === "standard")),
      disturbWater,
      requestFrame: (cb) => window.requestAnimationFrame(cb),
      cancelFrame: (id) => window.cancelAnimationFrame(id),
      now: () => performance.now(),
      random: Math.random,
      onStatus: setStatus,
    });
    setActiveLife(life);
    return () => {
      setActiveLife(null);
      life.stop();
      setStatus("ok");
    };
  }, [on, ready, motion, mapRef]);

  const hint = useTransientHint(on ? shipHint(status, asked) : null);
  if (!on) return null;
  return (
    <>
      <div ref={layerRef} className={`map-life${night ? " map-life--night" : ""}${realistic ? " map-life--realistic" : ""}`} aria-hidden="true">
        <canvas ref={canvasRef} className="map-life__trails" />
      </div>
      {/* 18 December 2026: "ships not coming". Ships only sail on water, so say where to look. */}
      {hint.text && (
        <p className={`map-life__hint${hint.leaving ? " map-life__hint--leaving" : ""}`} role="status">
          <span aria-hidden="true">🚢</span> {hint.text}
        </p>
      )}
    </>
  );
}
