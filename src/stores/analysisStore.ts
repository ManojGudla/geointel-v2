import { create } from "zustand";
import type { SuitabilityFactor } from "@/features/analysis/spatialMath";
import type { AnalysisRequest } from "@/features/analysis/runAnalysis";
import type { NearbyCategory } from "@/types/intel";

/**
 * The result of the most recent spatial analysis, held here so the map can
 * draw it while the panel that produced it explains it - and so it survives
 * the panel being closed. Only one analysis is live at a time on purpose: a
 * map carrying three overlapping result sets stops communicating anything.
 */
export interface AnalysisPoint {
  id: string;
  lat: number;
  lon: number;
  label: string;
  distanceMeters: number;
}

export interface AnalysisResult {
  kind: "buffer" | "within" | "nearest" | "suitability" | "trip";
  title: string;
  origin: { lat: number; lon: number };
  /** Draws a ring on the map when set. */
  bufferMeters?: number;
  points: AnalysisPoint[];
  /** A straight line from origin to a single result - used by "nearest". */
  connector?: [[number, number], [number, number]];
  /** Lines through several points in order, [lon, lat] - used by a trip plan, one line per day. */
  paths?: Array<Array<[number, number]>>;
  stats: Array<{ label: string; value: string }>;
  /**
   * How many places the search found in all. `points` holds at most the 60
   * closest, so in a busy area this is the larger number (buffer and within).
   */
  total?: number;
  /** How many of each kind were found in all (buffer). */
  counts?: Partial<Record<NearbyCategory, number>>;
  suitability?: { score: number; band: string; factors: SuitabilityFactor[] };
  /**
   * Which map layers this analysis switched on, so the panel can show what
   * it changed rather than silently altering the map underneath the user.
   */
  layersUsed?: string[];
  /** Where the numbers came from. Always rendered; never optional in the UI. */
  note: string;
}

interface AnalysisState {
  result: AnalysisResult | null;
  status: "idle" | "running" | "error";
  error: string | null;
  /**
   * What was last asked, from any entry point (panel, search box, onboarding
   * chip, shared link). Lets the panel show the controls that match the
   * answer on screen, and lets "Try again" re-ask exactly the same question.
   */
  lastRequest: AnalysisRequest | null;
  setRunning: (request?: AnalysisRequest) => void;
  setResult: (result: AnalysisResult) => void;
  setError: (message: string) => void;
  clear: () => void;
}

export const useAnalysisStore = create<AnalysisState>((set) => ({
  result: null,
  status: "idle",
  error: null,
  lastRequest: null,
  setRunning: (request) => set(request ? { status: "running", error: null, lastRequest: request } : { status: "running", error: null }),
  setResult: (result) => set({ result, status: "idle", error: null }),
  setError: (error) => set({ status: "error", error }),
  clear: () => set({ result: null, status: "idle", error: null }),
}));
