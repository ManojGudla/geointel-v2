import type { MapLife } from "./engine";

/**
 * The Ships & planes engine that is running, if any, so the realistic view
 * (realism/life3d.ts) can draw its ships and planes in 3D. One at a time:
 * MapLife.tsx starts one per map.
 */
let active: MapLife | null = null;

export function setActiveLife(life: MapLife | null): void {
  active = life;
}

export function getActiveLife(): MapLife | null {
  return active;
}
