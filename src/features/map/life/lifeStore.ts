import { create } from "zustand";
import { track } from "@/services/analytics";

/**
 * "Ships & planes (for fun)" (18 December 2026: "add ships in water, flights
 * just they are flying ... not real data ... need to look realistic and while
 * ship moving ripples need to come"). Decoration, never data, and labelled
 * as such wherever it is offered.
 *
 * On by default (19 December 2026: "by default ships and flight need to
 * come if they want they can stop"). Whoever switches them off keeps them off
 * on that device: the choice is remembered. A device that asks for less
 * motion still sees none (MapLife, useMotionPreference).
 */

const KEY = "manowj.mapLife.v1";

/** On unless this device's person has switched them off. */
export function savedMapLife(): boolean {
  try {
    return localStorage.getItem(KEY) !== "off";
  } catch {
    return true;
  }
}

interface MapLifeState {
  enabled: boolean;
  /**
   * True once the person has switched them on themselves in this visit. Only
   * then does the map say where to look for ships ("zoom in on a lake"): on
   * by default, nobody who never asked for ships is told how to find them.
   */
  asked: boolean;
  toggle: () => void;
  setEnabled: (on: boolean) => void;
}

export const useMapLifeStore = create<MapLifeState>((set, get) => ({
  enabled: savedMapLife(),
  asked: false,
  toggle: () => get().setEnabled(!get().enabled),
  setEnabled: (enabled) => {
    if (enabled && !get().enabled) track("layer_opened", { layer: "map-life", kind: "fun" });
    try {
      localStorage.setItem(KEY, enabled ? "on" : "off");
    } catch {
      /* private mode: the choice lasts for this visit only */
    }
    set({ enabled, asked: enabled });
  },
}));
