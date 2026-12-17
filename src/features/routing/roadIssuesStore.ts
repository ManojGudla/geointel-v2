import { create } from "zustand";
import type { RoadIssue } from "@/services/roadIssues";

/** The road problems on the route shown, for the map to draw (17 December 2026). */
interface RoadIssuesState {
  issues: RoadIssue[];
  setIssues: (issues: RoadIssue[]) => void;
}

export const useRoadIssuesStore = create<RoadIssuesState>((set) => ({
  issues: [],
  setIssues: (issues) => set({ issues }),
}));
