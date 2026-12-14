/**
 * What the panels say when an answer was read from OpenFreeMap's map tiles
 * because Overpass, OpenStreetMap's live data server, did not answer
 * (14 December 2026; see api/_lib/tileBackups.ts on the server).
 *
 * One place for the wording, so every panel tells the same story: where the
 * answer came from, how old the tiles are, and what they cannot show. The
 * last part matters most for the site panel, where "0 building sites" read
 * from tiles that do not record building sites would be a false statement.
 */

export type MapBackup = "openfreemap";

/** "22 Nov 2026", from an ISO time; null when there is none. */
export function tilesDate(iso: string | null | undefined): string | null {
  if (!iso || !/^\d{4}-\d{2}-\d{2}T/.test(iso)) return null;
  return new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

/** The source line, in the same words everywhere. */
export const MAP_BACKUP_SOURCE = "OpenStreetMap, read from OpenFreeMap's map tiles (backup)";

export function mapBackupNote(what: "evidence" | "nearby" | "site" | "construction", dataAsOf?: string | null): string {
  const when = tilesDate(dataAsOf);
  const read = `OpenStreetMap's live data server isn't answering, so this was read from its map tiles${when ? ` (updated ${when})` : ""} instead.`;
  switch (what) {
    case "evidence":
      return `${read} The tiles don't record what each building is used for or every type of shop, so some counts may be low.`;
    case "nearby":
      return `${read} Some types of shop aren't in the tiles, so a few places may be missing.`;
    case "site":
      return `${read} They show road names, roads being built and brownfield land. Building sites, construction areas, greenfield land, railways being built and planned roads aren't in the tiles, so they couldn't be checked.`;
    case "construction":
      return `${read} Only roads being built and brownfield land are in the tiles, so building sites couldn't be checked.`;
  }
}
