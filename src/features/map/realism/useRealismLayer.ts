import { useEffect, useRef, type RefObject } from "react";
import { useQuery } from "@tanstack/react-query";
import type { Map as MapLibreMap } from "maplibre-gl";
import { apiGet } from "@/services/apiClient";
import { tilePixelsNow } from "../waterMask";
import type { BuildingSource } from "./buildings";
import type { RealismEngine, RealismInputs } from "./RealismLayer";
import { useRealismStore } from "./realismStore";

/**
 * Puts the realistic view on the map while it is on, and takes it off
 * again with everything it changed put back.
 *
 * While it is on:
 *  - the flat 3D buildings are made invisible (opacity 0, not removed, so a
 *    tap on a building still finds it and opens its panel) and drawn by the
 *    realistic view instead;
 *  - the map may tilt further (up to 85 degrees instead of 60), so the sky
 *    can be seen over the horizon;
 *  - the clouds follow the weather reported at the map centre now.
 *
 * The view itself loads only when it is first turned on (a separate part of
 * the app, three.js and all), so the map costs nothing more for anyone who
 * never turns it on.
 */

export const NORMAL_MAX_PITCH = 60;
export const REALISTIC_MAX_PITCH = 85;

interface WeatherDto {
  weather: { weatherCode?: number };
}

export function useRealismLayer(
  mapRef: RefObject<MapLibreMap | null>,
  ready: boolean,
  buildings: ReadonlyArray<BuildingSource> | null,
  opts: { buildingsLayerId: string; buildingsOpacity: number }
): void {
  const enabled = useRealismStore((s) => s.enabled);
  const quality = useRealismStore((s) => s.quality);
  const grade = useRealismStore((s) => s.grade);
  const time = useRealismStore((s) => s.time);
  const setStatus = useRealismStore((s) => s.setStatus);

  // The weather at the map centre, to a tenth of a degree (so panning does not refetch), for the clouds.
  const centre = mapRef.current?.getCenter();
  const lat = centre ? Math.round(centre.lat * 10) / 10 : null;
  const lon = centre ? Math.round(centre.lng * 10) / 10 : null;
  const weather = useQuery({
    queryKey: ["realism-weather", lat, lon],
    queryFn: ({ signal }) => apiGet<WeatherDto>("/api/weather", { lat: lat!, lon: lon! }, signal),
    enabled: enabled && lat !== null && lon !== null,
    staleTime: 15 * 60 * 1000,
    retry: 1,
  });

  const inputs = useRef<RealismInputs>({ buildings, weatherCode: undefined, quality, grade, time });
  inputs.current = { buildings, weatherCode: weather.data?.weather.weatherCode, quality, grade, time };

  const engineRef = useRef<RealismEngine | null>(null);

  useEffect(() => {
    const map = mapRef.current;
    if (!enabled || !ready || !map) return;
    let cancelled = false;
    let engine: RealismEngine | null = null;
    const layerId = "geointel-realism";

    const hideFlatBuildings = () => {
      if (map.getLayer(opts.buildingsLayerId)) map.setPaintProperty(opts.buildingsLayerId, "fill-extrusion-opacity", 0);
    };
    /**
     * Into the layer order just above the flat buildings, once the map view's own layers are there
     * (after a basemap switch too, which replaces the style and the custom layer with it). MapLibre
     * refuses a layer while a style is still loading: then the next styledata or idle tries again.
     */
    const place = () => {
      if (!engine) return;
      if (map.getLayer(layerId)) {
        hideFlatBuildings();
        return;
      }
      if (!map.getLayer(opts.buildingsLayerId)) return;
      try {
        const layers = map.getStyle()?.layers ?? [];
        const at = layers.findIndex((l) => l.id === opts.buildingsLayerId);
        const before = at >= 0 ? layers[at + 1]?.id : undefined;
        map.addLayer(engine, before);
        hideFlatBuildings();
        map.triggerRepaint();
      } catch {
        /* not ready yet: tried again on the next styledata or idle */
      }
    };

    setStatus({ phase: "loading" });
    map.setMaxPitch(REALISTIC_MAX_PITCH);
    import("./RealismLayer")
      .then(({ RealismEngine }) => {
        if (cancelled) return;
        engine = new RealismEngine(
          () => inputs.current,
          (status) => {
            if (cancelled) return;
            setStatus(status);
            // It could not run here: leave the map as it was.
            if ((status.phase === "unsupported" || status.phase === "error") && map.getLayer(layerId)) {
              map.removeLayer(layerId);
              if (map.getLayer(opts.buildingsLayerId)) map.setPaintProperty(opts.buildingsLayerId, "fill-extrusion-opacity", opts.buildingsOpacity);
            }
          },
          tilePixelsNow
        );
        engineRef.current = engine;
        map.on("styledata", place);
        map.on("idle", place);
        place();
      })
      .catch(() => {
        if (!cancelled) setStatus({ phase: "error", message: "The realistic look could not be loaded. Check the connection and try again." });
      });

    return () => {
      cancelled = true;
      map.off("styledata", place);
      map.off("idle", place);
      if (map.getLayer(layerId)) map.removeLayer(layerId);
      engineRef.current = null;
      if (map.getLayer(opts.buildingsLayerId)) map.setPaintProperty(opts.buildingsLayerId, "fill-extrusion-opacity", opts.buildingsOpacity);
      if (map.getPitch() > NORMAL_MAX_PITCH) map.easeTo({ pitch: NORMAL_MAX_PITCH, duration: 400 });
      // After the ease, so the pitch is not clamped mid-animation (and not if it was turned back on meanwhile).
      window.setTimeout(() => {
        try {
          if (!useRealismStore.getState().enabled) map.setMaxPitch(NORMAL_MAX_PITCH);
        } catch {
          /* the map has gone */
        }
      }, 450);
      setStatus({ phase: "off" });
    };
    // opts are constants of the map view.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, ready, mapRef, setStatus]);

  useEffect(() => {
    setRealismEngineGetter(() => engineRef.current);
    return () => setRealismEngineGetter(null);
  }, []);

  // New buildings, weather or settings: draw a frame now rather than at the next tick.
  useEffect(() => {
    if (enabled) mapRef.current?.triggerRepaint();
  }, [enabled, buildings, quality, grade, time, weather.data, mapRef]);
}

/** The running realistic view, for the path-traced photo. */
let current: (() => RealismEngine | null) | null = null;
export function setRealismEngineGetter(get: (() => RealismEngine | null) | null): void {
  current = get;
}
export function realismEngine(): RealismEngine | null {
  return current?.() ?? null;
}
