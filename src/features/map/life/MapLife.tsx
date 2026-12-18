import { useEffect, useRef, type RefObject } from "react";
import type { Map as MapLibreMap } from "maplibre-gl";
import { useMotionPreference } from "@/hooks/useMotionPreference";
import { useMapStore } from "@/stores/mapStore";
import { rippleWaterAtNow } from "../waterMask";
import { rippleTileZoom } from "../WaterRipples";
import { disturbWater } from "../waterBus";
import { startMapLife } from "./engine";
import { useMapLifeStore } from "./lifeStore";
import "./MapLife.css";

/**
 * Ships & planes (for fun) over the map: see engine.ts. Loaded only once
 * someone switches it on, and runs only while it is on and motion is
 * allowed. Water is read from the same tiles as the waves, so a ship is only
 * ever launched, and only ever sails, where the map is water.
 */
export default function MapLife({ mapRef, ready }: { mapRef: RefObject<MapLibreMap | null>; ready: boolean }) {
  const layerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const on = useMapLifeStore((s) => s.enabled);
  const motion = useMotionPreference();
  const night = useMapStore((s) => s.basemap === "dark");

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
    });
    return () => life.stop();
  }, [on, ready, motion, mapRef]);

  if (!on) return null;
  return (
    <div ref={layerRef} className={`map-life${night ? " map-life--night" : ""}`} aria-hidden="true">
      <canvas ref={canvasRef} className="map-life__trails" />
    </div>
  );
}
