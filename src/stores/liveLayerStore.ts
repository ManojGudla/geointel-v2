import { create } from "zustand";
import { track } from "@/services/analytics";

/**
 * Which live layers are switched on.
 *
 * All off by default, deliberately. A map that opens with earthquakes,
 * radar and air quality already drawn over it is a busier map, not a more
 * capable one - the point of a layer switch is that the user decides what
 * the map is about right now.
 */
export type LiveLayerId = "earthquakes" | "radar" | "traffic";

interface LiveLayerState {
  enabled: Record<LiveLayerId, boolean>;
  /** "day" = every quake in the last 24h; "week" = magnitude 2.5+ over 7 days. */
  quakeWindow: "day" | "week";
  /** Why the live traffic tiles are not showing, when the map was refused them; null when they are fine. */
  trafficProblem: string | null;
  toggle: (id: LiveLayerId) => void;
  setQuakeWindow: (window: "day" | "week") => void;
  setTrafficProblem: (problem: string | null) => void;
}

export const useLiveLayerStore = create<LiveLayerState>((set) => ({
  enabled: { earthquakes: false, radar: false, traffic: false },
  quakeWindow: "day",
  trafficProblem: null,
  toggle: (id) =>
    set((s) => {
      if (!s.enabled[id]) track("layer_opened", { layer: id, kind: "live" });
      return { enabled: { ...s.enabled, [id]: !s.enabled[id] }, ...(id === "traffic" ? { trafficProblem: null } : {}) };
    }),
  setQuakeWindow: (quakeWindow) => set({ quakeWindow }),
  setTrafficProblem: (trafficProblem) => set((s) => (s.trafficProblem === trafficProblem ? s : { trafficProblem })),
}));
