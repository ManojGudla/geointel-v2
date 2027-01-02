import { create } from "zustand";
import { track } from "@/services/analytics";
import { GRADE_PRESETS, type GradePreset } from "./looks";
import type { QualitySetting, Tier } from "./quality";
import type { TimeOfDay } from "./sun";

/**
 * The realistic look's settings (2 January 2027). Off until someone turns
 * it on: it changes how the whole map looks and it works the graphics chip
 * hard, so nobody gets it without asking, and whoever turns it on keeps it
 * on, on that device, with their quality and colour choices.
 */

const KEY = "manowj.realism.v1";

export type RealismPhase = "off" | "loading" | "on" | "unsupported" | "error";

export interface RealismStatus {
  phase: RealismPhase;
  /** The level drawing now. */
  tier?: Tier;
  /** Frames a second, measured on this device. */
  fps?: number;
  /** Stepped down by itself because the frames were slow. */
  lowered?: boolean;
  buildings?: number;
  /** Water found in view. */
  water?: boolean;
  /** Why it could not start, in plain words. */
  message?: string;
}

interface Saved {
  enabled: boolean;
  quality: QualitySetting;
  grade: GradePreset;
}

const QUALITIES: readonly QualitySetting[] = ["auto", "low", "medium", "high", "ultra"];
export const TIMES: readonly TimeOfDay[] = ["now", "sunrise", "morning", "noon", "golden", "sunset", "night"];

export function loadSaved(): Saved {
  const fallback: Saved = { enabled: false, quality: "auto", grade: "natural" };
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return fallback;
    const v = JSON.parse(raw) as Partial<Saved>;
    return {
      enabled: v.enabled === true,
      quality: QUALITIES.includes(v.quality as QualitySetting) ? (v.quality as QualitySetting) : "auto",
      grade: GRADE_PRESETS.includes(v.grade as GradePreset) ? (v.grade as GradePreset) : "natural",
    };
  } catch {
    return fallback;
  }
}

function save(s: Saved): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* private mode: the choice lasts for this visit */
  }
}

interface RealismState extends Saved {
  /** Not remembered: a look for now, back to the real time on the next visit. */
  time: TimeOfDay;
  status: RealismStatus;
  photoOpen: boolean;
  setEnabled: (on: boolean) => void;
  toggle: () => void;
  setQuality: (q: QualitySetting) => void;
  setGrade: (g: GradePreset) => void;
  setTime: (t: TimeOfDay) => void;
  setStatus: (s: RealismStatus) => void;
  setPhotoOpen: (open: boolean) => void;
}

export const useRealismStore = create<RealismState>((set, get) => ({
  ...loadSaved(),
  time: "now",
  status: { phase: "off" },
  photoOpen: false,
  setEnabled: (enabled) => {
    if (enabled && !get().enabled) track("layer_opened", { layer: "realistic-look", kind: "look" });
    set({ enabled, status: enabled ? { phase: "loading" } : { phase: "off" }, photoOpen: enabled ? get().photoOpen : false });
    const { quality, grade } = get();
    save({ enabled, quality, grade });
  },
  toggle: () => get().setEnabled(!get().enabled),
  setQuality: (quality) => {
    set({ quality });
    const { enabled, grade } = get();
    save({ enabled, quality, grade });
  },
  setGrade: (grade) => {
    set({ grade });
    const { enabled, quality } = get();
    save({ enabled, quality, grade });
  },
  setTime: (time) => set({ time }),
  setStatus: (status) => set({ status }),
  setPhotoOpen: (photoOpen) => set({ photoOpen }),
}));
