import { apiGet } from "@/services/apiClient";

export interface BuildingDto {
  id: number;
  polygon: Array<[number, number]>;
  /** Courtyards, for buildings drawn as multipolygons. */
  holes?: Array<Array<[number, number]>>;
  heightMeters: number;
  heightIsEstimated: boolean;
  /** Metres from the ground to the bottom of a raised part (a tower's upper floors, a walkway). Absent: on the ground. */
  baseMeters?: number;
  name?: string;
  /** What OpenStreetMap says it is (apartments, office, house...), where mapped. */
  kind?: string;
  /** building:levels, where mapped. */
  levels?: number;
}

export interface Bbox {
  south: number;
  west: number;
  north: number;
  east: number;
}

export async function fetchBuildings(bbox: Bbox, signal?: AbortSignal): Promise<BuildingDto[]> {
  const { buildings } = await apiGet<{ buildings: BuildingDto[] }>(
    "/api/buildings",
    { south: bbox.south, west: bbox.west, north: bbox.north, east: bbox.east },
    signal
  );
  return buildings;
}
