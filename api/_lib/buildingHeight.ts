import { METRES_PER_FLOOR, buildingBase, buildingHeight } from "../../src/lib/buildingHeight.js";

/**
 * A building's height in metres for 3D extrusion, from the shared rules in
 * src/lib/buildingHeight.ts (so the 3D view and the property panel always
 * agree). `explicit` is true only for a mapped height or mapped floors:
 * anything else is an estimate, and the map colours it as one.
 *
 * Since 28 November 2026 (owner's rule) a building with no height, floors
 * or telling type is one floor, 3.2 m; it used to be drawn at 7 m.
 */
export function estimateBuildingHeight(tags: Record<string, string>): { meters: number; explicit: boolean; baseMeters: number } {
  const h = buildingHeight(tags);
  const baseMeters = buildingBase(tags);
  const explicit = h.source === "mapped" || h.source === "floors" || h.source === "tiles";
  // A top at or below its own bottom is a mapping slip, or an estimate that did not know the part is raised:
  // one floor above the bottom, and said to be an estimate.
  if (h.meters <= baseMeters) return { meters: Math.round((baseMeters + METRES_PER_FLOOR) * 10) / 10, explicit: false, baseMeters };
  return { meters: h.meters, explicit, baseMeters };
}
