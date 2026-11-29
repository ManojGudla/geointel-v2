/**
 * The shape of one link in the site plans directory.
 *
 * In its own file so the India directory (portals.ts) and the world directory
 * (worldPortals.ts) can share it without importing each other.
 */

/**
 * What a portal is for, which decides the heading it is listed under.
 *  - "approvals": building permits, planning applications, registered projects.
 *  - "records": land registry and cadastre, who owns what and where its edges are.
 *  - "plans": zoning, master plans and development plans.
 */
export type PortalKind = "approvals" | "records" | "plans";

export interface Portal {
  label: string;
  url: string;
  note: string;
  /** Shown as a warning chip. Used sparingly and only where it is true. */
  caveat?: string;
  /** Leave unset in the India tables, which are grouped by state instead. */
  kind?: PortalKind;
}

export interface PortalGroup {
  title: string;
  blurb: string;
  portals: Portal[];
}
