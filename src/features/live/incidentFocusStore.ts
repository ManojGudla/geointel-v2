import { create } from "zustand";
import type { MapIncident } from "@/services/live";

/**
 * An incident picked from the Layers panel's list, for the map to go to and
 * open its card (MapView owns the map, so a panel can only ask). `nonce`
 * makes picking the same one twice still move the map.
 */
interface IncidentFocusState {
  focus: { incident: MapIncident; nonce: number } | null;
  focusIncident: (incident: MapIncident) => void;
}

export const useIncidentFocusStore = create<IncidentFocusState>((set) => ({
  focus: null,
  focusIncident: (incident) => set({ focus: { incident, nonce: Date.now() + Math.random() } }),
}));
