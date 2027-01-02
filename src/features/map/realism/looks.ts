/**
 * The colour grades the realistic look offers, by name. Kept apart from
 * post.ts (which holds the shaders and pulls in three.js) so the settings
 * panel and its store can name them without loading the 3D engine: that
 * loads only when the look is turned on.
 */
export type GradePreset = "natural" | "cinematic" | "golden" | "vivid" | "mono";
export const GRADE_PRESETS: readonly GradePreset[] = ["natural", "cinematic", "golden", "vivid", "mono"];
