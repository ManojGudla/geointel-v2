import { useEffect, useRef, useState, type RefObject } from "react";
import type { Map as MapLibreMap } from "maplibre-gl";
import { useMotionPreference } from "@/hooks/useMotionPreference";
import { useMapStore } from "@/stores/mapStore";
import { rippleWaterAtNow } from "../waterMask";
import { rippleTileZoom } from "../WaterRipples";
import { disturbWater } from "../waterBus";
import { SHIP_MIN_ZOOM, startMapLife, type LifeStatus } from "./engine";
import { useMapLifeStore } from "./lifeStore";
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
    return () => {
      life.stop();
      setStatus("ok");
    };
  }, [on, ready, motion, mapRef]);

  if (!on) return null;
  const hint = shipHint(status, asked);
  return (
    <>
      <div ref={layerRef} className={`map-life${night ? " map-life--night" : ""}`} aria-hidden="true">
        <canvas ref={canvasRef} className="map-life__trails" />
      </div>
      {/* 18 December 2026: "ships not coming". Ships only sail on water, so say where to look. */}
      {hint && (
        <p className="map-life__hint" role="status">
          <span aria-hidden="true">🚢</span> {hint}
        </p>
      )}
    </>
  );
}
