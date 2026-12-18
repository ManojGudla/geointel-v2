import { create } from "zustand";
import { track } from "@/services/analytics";

/**
 * "Ships & planes (for fun)" (18 December 2026: "add ships in water, flights
 * just they are flying ... not real data ... need to look realistic and while
 * ship moving ripples need to come"). Decoration, never data: off until
 * someone switches it on, and labelled as such wherever it is offered.
 */
interface MapLifeState {
  enabled: boolean;
  toggle: () => void;
  setEnabled: (on: boolean) => void;
}

export const useMapLifeStore = create<MapLifeState>((set, get) => ({
  enabled: false,
  toggle: () => get().setEnabled(!get().enabled),
  setEnabled: (enabled) => {
    if (enabled && !get().enabled) track("layer_opened", { layer: "map-life", kind: "fun" });
    set({ enabled });
  },
}));
