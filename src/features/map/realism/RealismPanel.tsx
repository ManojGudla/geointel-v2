import { lazy, Suspense } from "react";
import { useMapStore } from "@/stores/mapStore";
import { MIN_ZOOM_FOR_3D_BUILDINGS } from "../useBuildings3D";
import type { GradePreset } from "./looks";
import type { QualitySetting, Tier } from "./quality";
import { TIMES, useRealismStore, type RealismStatus } from "./realismStore";
import type { TimeOfDay } from "./sun";
import "./RealismPanel.css";

const PhotoDialog = lazy(() => import("./PhotoDialog"));

/**
 * The switch and settings for the realistic look, in Layers. It says what
 * it draws and what it costs in the same place as the switch, and while it
 * is on, what it is drawing and how fast, measured on this device.
 */

const TIER_NAMES: Record<Tier, string> = { low: "low", medium: "medium", high: "high", ultra: "ultra" };
const QUALITY_LABELS: Record<QualitySetting, string> = {
  auto: "Automatic (for this device)",
  low: "Low: phone-friendly",
  medium: "Medium",
  high: "High",
  ultra: "Ultra: a strong graphics card",
};
const TIME_LABELS: Record<TimeOfDay, string> = {
  now: "Now (the real sun here)",
  sunrise: "Sunrise",
  morning: "Morning",
  noon: "Noon",
  golden: "Golden hour",
  sunset: "Sunset",
  night: "Night",
};
const GRADE_LABELS: Record<GradePreset, string> = {
  natural: "Natural (the map's own colours)",
  cinematic: "Cinematic",
  golden: "Warm and golden",
  vivid: "Vivid",
  mono: "Black and white",
};

/** The status line under the switch. */
export function realismStatusText(enabled: boolean, status: RealismStatus, zoom: number): string {
  if (!enabled) return "Off";
  switch (status.phase) {
    case "loading":
      return "Loading the 3D engine…";
    case "unsupported":
    case "error":
      return status.message ?? "It could not start on this device.";
    case "on": {
      const parts = [`On · ${TIER_NAMES[status.tier ?? "medium"]} quality${status.lowered ? " (lowered to keep the map smooth)" : ""}`];
      if (status.fps) parts.push(`${status.fps} frames a second here`);
      if (zoom < MIN_ZOOM_FOR_3D_BUILDINGS) parts.push(`zoom in past level ${MIN_ZOOM_FOR_3D_BUILDINGS} for buildings`);
      else if (status.buildings !== undefined) parts.push(`${status.buildings.toLocaleString("en-IN")} buildings`);
      if (status.water) parts.push("water in view");
      return parts.join(" · ");
    }
    default:
      return "Off";
  }
}

export function RealismPanel() {
  const enabled = useRealismStore((s) => s.enabled);
  const status = useRealismStore((s) => s.status);
  const quality = useRealismStore((s) => s.quality);
  const grade = useRealismStore((s) => s.grade);
  const time = useRealismStore((s) => s.time);
  const setEnabled = useRealismStore((s) => s.setEnabled);
  const setQuality = useRealismStore((s) => s.setQuality);
  const setGrade = useRealismStore((s) => s.setGrade);
  const setTime = useRealismStore((s) => s.setTime);
  const photoOpen = useRealismStore((s) => s.photoOpen);
  const setPhotoOpen = useRealismStore((s) => s.setPhotoOpen);
  const zoom = useMapStore((s) => s.zoom);
  const set3D = useMapStore((s) => s.set3D);
  const requestCamera = useMapStore((s) => s.requestCamera);

  const toggle = () => {
    if (enabled) {
      setEnabled(false);
      return;
    }
    setEnabled(true);
    // It needs the buildings (3D, street level) and a tilt to show the sky.
    set3D(true);
    requestCamera({ zoom: Math.max(zoom, MIN_ZOOM_FOR_3D_BUILDINGS + 0.6), pitch: 64 });
  };

  return (
    <div className="live-layers__row realism-panel">
      <label className="live-layers__toggle">
        <input type="checkbox" checked={enabled} onChange={toggle} />
        <span>
          <strong>✨ Realistic look</strong>
          <span className="live-layers__status" role="status">
            {realismStatusText(enabled, status, zoom)}
          </span>
        </span>
      </label>
      <p className="live-layers__source">
        Draws the map like a photograph: a high-dynamic-range sky for the real sun here and now, with the clouds the weather reports;
        water that moves and mirrors the city; buildings with windows, soft shadows and shade in the corners; haze and shafts of
        sunlight; 3D ships with wakes and planes with contrails; and a colour grade. Heights are the same as in the 3D view: mapped
        where OpenStreetMap has them, estimated where not. It works the graphics chip hard, so a phone gets a lighter version.
      </p>
      {enabled && (
        <div className="realism-panel__settings">
          <label className="realism-panel__field">
            <span>Quality</span>
            <select value={quality} onChange={(e) => setQuality(e.target.value as QualitySetting)}>
              {(Object.keys(QUALITY_LABELS) as QualitySetting[]).map((q) => (
                <option key={q} value={q}>
                  {QUALITY_LABELS[q]}
                </option>
              ))}
            </select>
          </label>
          <label className="realism-panel__field">
            <span>Time of day</span>
            <select value={time} onChange={(e) => setTime(e.target.value as TimeOfDay)}>
              {TIMES.map((t) => (
                <option key={t} value={t}>
                  {TIME_LABELS[t]}
                </option>
              ))}
            </select>
          </label>
          <label className="realism-panel__field">
            <span>Colour</span>
            <select value={grade} onChange={(e) => setGrade(e.target.value as GradePreset)}>
              {(Object.keys(GRADE_LABELS) as GradePreset[]).map((g) => (
                <option key={g} value={g}>
                  {GRADE_LABELS[g]}
                </option>
              ))}
            </select>
          </label>
          {time !== "now" && <p className="realism-panel__note">The sun is where it is at that time today over this place; the map&apos;s data is still today&apos;s.</p>}
          <button type="button" className="realism-panel__photo" onClick={() => setPhotoOpen(true)} disabled={status.phase !== "on"}>
            📷 Path-traced photo
          </button>
          <p className="realism-panel__note">
            A still picture of this view made by tracing rays of light as they bounce, the way film studios render: far more true to
            life than the live view, and slow, so it takes a few seconds to a minute.
          </p>
        </div>
      )}
      {photoOpen && (
        <Suspense fallback={null}>
          <PhotoDialog onClose={() => setPhotoOpen(false)} />
        </Suspense>
      )}
    </div>
  );
}
