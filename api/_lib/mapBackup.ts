import { getOverpassHealth } from "./overpass.js";

/*
  Overpass first, the backup when it fails or is slow: the pattern the
  property lookup has used since 9 December 2026 (api/_routes/property.ts),
  shared by Nearby places, Area evidence, Site and construction, and 3D
  buildings since 14 December.

  - Overpass failed on this server in the last ten minutes: the backup is
    asked first, so nobody waits 9 seconds for servers that are down.
  - Otherwise Overpass gets a head start. If it has not answered by then,
    the backup is asked too, and the first useful answer wins. The AI agents
    give each source 8 seconds (api/_lib/evidence/gather.ts); a failing
    Overpass race takes longer than that to give up.
  - Overpass failed: the backup's answer, or the failure when the backup has
    nothing either.
*/

export const BACKUP_HEAD_START_MS = 3_000;

export type OverpassOrBackup<T, B> =
  | { kind: "overpass"; value: T }
  | { kind: "backup"; value: B }
  | { kind: "failed"; error: unknown };

export async function overpassOrBackup<T, B>(
  overpass: () => Promise<T>,
  backup: () => Promise<B | null>,
  options: { label: string; headStartMs?: number }
): Promise<OverpassOrBackup<T, B>> {
  // One backup per request, however many paths below ask for it.
  let asked: Promise<B | null> | undefined;
  const fromBackup = () =>
    (asked ??= backup().catch((error: unknown) => {
      console.error(`[${options.label}] backup`, error);
      return null;
    }));

  if (getOverpassHealth().status === "degraded") {
    const value = await fromBackup();
    if (value) return { kind: "backup", value };
  }

  const fromOverpass: Promise<OverpassOrBackup<T, B>> = overpass().then(
    (value) => ({ kind: "overpass", value }),
    (error: unknown) => ({ kind: "failed", error })
  );
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<"late">((resolve) => {
    timer = setTimeout(() => resolve("late"), options.headStartMs ?? BACKUP_HEAD_START_MS);
  });
  let outcome = await Promise.race([fromOverpass, late]);
  clearTimeout(timer);

  if (outcome === "late") {
    const first = await Promise.race([fromOverpass, fromBackup().then((value) => ({ kind: "backup-done" as const, value }))]);
    if (first.kind === "backup-done") {
      if (first.value) return { kind: "backup", value: first.value };
      outcome = await fromOverpass;
    } else {
      outcome = first;
    }
  }

  if (outcome.kind !== "failed") return outcome;
  const value = await fromBackup();
  return value ? { kind: "backup", value } : outcome;
}

/**
 * A backup answer may be kept by the CDN for ten minutes, not the six hours
 * an Overpass answer gets: when Overpass recovers, the full answer should
 * reach people soon. Only for routes that are public already (withEdgeCache).
 */
export const BACKUP_CACHE_CONTROL = "public, max-age=60, s-maxage=600, stale-while-revalidate=60";
