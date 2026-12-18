import { apiPost } from "@/services/apiClient";

/** One problem on a route, as /api/road-issues answers (see api/_lib/roadIssues.ts). */
export interface RoadIssue {
  kind: "closed" | "lane-closed" | "works" | "accident" | "jam" | "flooding" | "hazard" | "construction";
  title: string;
  detail?: string;
  delaySeconds?: number;
  lat: number;
  lon: number;
  alongMeters: number;
  line?: Array<[number, number]>;
  live: boolean;
  source: string;
  startTime?: string;
  endTime?: string;
}

export interface RoadIssuesAnswer {
  issues: RoadIssue[];
  live: boolean;
  liveNote?: string;
  mappedChecked: boolean;
  mappedPartial?: boolean;
  sources: string[];
  checkedAt: string;
}

/** At most this many points of the route are sent: the server refuses more than 400. */
export const MAX_ROUTE_POINTS = 300;

/** A route thinned to at most `max` points, ends kept, so a long trip is still checked end to end. */
export function thinRoute(line: Array<[number, number]>, max = MAX_ROUTE_POINTS): Array<[number, number]> {
  if (line.length <= max) return line;
  const step = (line.length - 1) / (max - 1);
  return Array.from({ length: max }, (_, i) => line[Math.round(i * step)]!);
}

export function fetchRoadIssues(line: Array<[number, number]>, signal?: AbortSignal): Promise<RoadIssuesAnswer> {
  return apiPost<RoadIssuesAnswer>("/api/road-issues", { line: thinRoute(line) }, signal, 15_000);
}
