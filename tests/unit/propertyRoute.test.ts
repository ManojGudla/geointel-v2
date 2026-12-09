import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeReqRes } from "./testUtils";

/** GET /api/property, with Overpass replaced (MOCK: proves the wiring, not the data). */
const state = vi.hoisted(() => ({
  calls: [] as string[],
  fail: false,
  incomplete: false,
  /** Overpass never answers, so the backup's head start runs out. */
  hang: false,
  /** What this server last learned about Overpass. */
  health: "unknown" as "unknown" | "degraded",
  /** The Nominatim backup's answer (MOCK), and how often it was asked. */
  backup: null as null | Record<string, unknown>,
  backupCalls: 0,
  /** The map-tile backup's answer (MOCK), and how often it was asked. */
  tiles: null as null | Record<string, unknown>,
  tilesCalls: 0,
}));

vi.mock("../../api/_lib/propertySiteTiles", () => ({
  siteFromOpenFreeMap: vi.fn(async () => {
    state.tilesCalls++;
    return state.tiles;
  }),
}));

vi.mock("../../api/_lib/propertySiteNominatim", () => ({
  siteFromNominatim: vi.fn(async () => {
    state.backupCalls++;
    return state.backup;
  }),
}));

vi.mock("../../api/_lib/overpass", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../api/_lib/overpass")>();
  return {
    ...real,
    getOverpassHealth: vi.fn(() => (state.health === "degraded" ? { status: "degraded", checkedAt: "2026-12-09T08:52:09.000Z" } : real.getOverpassHealth())),
    runOverpassQueryDetailed: vi.fn(async (query: string) => {
      state.calls.push(query);
      if (state.hang) await new Promise(() => {});
      if (state.fail) throw new real.OverpassUnavailableError([]);
      return {
        incomplete: state.incomplete,
        dataAsOf: "2026-11-25T16:00:00Z",
        elements: [
          {
            type: "way",
            id: 630847222,
            tags: { building: "office", "building:levels": "9", name: "Wave Rock Tower 2.3", "fixme:private": "dropped" },
            geometry: [
              { lat: 17.419826, lon: 78.347406 }, { lat: 17.419193, lon: 78.347002 }, { lat: 17.419019, lon: 78.347297 },
              { lat: 17.419642, lon: 78.347726 }, { lat: 17.419826, lon: 78.347406 },
            ],
          },
        ],
      };
    }),
  };
});

import handler, { pickBackup } from "../../api/_routes/property";

async function get(query: Record<string, string>) {
  const r = fakeReqRes(query);
  r.req.method = "GET";
  (r.req.headers as Record<string, string>)["x-forwarded-for"] = `203.0.113.${Math.floor(Math.random() * 200)}`;
  await handler(r.req, r.res);
  return r;
}

beforeEach(() => {
  state.calls = [];
  state.fail = false;
  state.incomplete = false;
  state.hang = false;
  state.health = "unknown";
  state.backup = null;
  state.backupCalls = 0;
  state.tiles = null;
  state.tilesCalls = 0;
});

describe("GET /api/property", () => {
  it("returns the building at the exact point, with only the tags that matter", async () => {
    const r = await get({ lat: "17.419687", lon: "78.347545" });
    expect(r.statusCode).toBe(200);
    const site = (r.body as { site: { building: { id: number; containsPoint: boolean; tags: Record<string, string> } } }).site;
    expect(site.building.id).toBe(630847222);
    expect(site.building.containsPoint).toBe(true);
    expect(site.building.tags).toEqual({ building: "office", "building:levels": "9", name: "Wave Rock Tower 2.3" });
  });

  it("asks about the exact point (to about a metre), not a snapped one", async () => {
    // A point not asked about above: answers are cached per point.
    await get({ lat: "17.419611", lon: "78.347411" });
    expect(state.calls[0]).toContain("around:100,17.41961,78.34741");
    expect(state.calls[0]).toContain("is_in(17.41961,78.34741)");
  });

  it("keeps the answer in the visitor's own browser only", async () => {
    const r = await get({ lat: "17.419687", lon: "78.347545" });
    expect(r.header("cache-control")).toMatch(/^private/);
  });

  it("refuses coordinates that are missing or off the globe", async () => {
    expect((await get({ lat: "17.4" })).statusCode).toBe(400);
    expect((await get({ lat: "95", lon: "78" })).statusCode).toBe(400);
  });

  it("marks an answer the map server cut short, and lets no browser keep it", async () => {
    state.incomplete = true;
    const r = await get({ lat: "17.38843", lon: "78.42341" });
    expect(r.statusCode).toBe(200);
    expect((r.body as { site: { incomplete?: boolean } }).site.incomplete).toBe(true);
    expect(r.header("cache-control")).toBe("no-store");
    // Nor this server: the same point asked again goes back to the map servers.
    await get({ lat: "17.38843", lon: "78.42341" });
    expect(state.calls).toHaveLength(2);
  });

  it("says plainly when the map servers are overloaded", async () => {
    state.fail = true;
    const r = await get({ lat: "40.7128", lon: "-74.006" });
    expect(r.statusCode).toBe(502);
    expect((r.body as { error: string }).error).toMatch(/overloaded/);
  });
});

describe("when every map-data server is down (6 December 2026)", () => {
  it("answers with the last good reading of the same point, marked stale and kept by no browser", async () => {
    state.fail = false;
    state.incomplete = false;
    const at = { lat: "17.41942", lon: "78.34731" };
    const first = await get(at);
    expect(first.statusCode).toBe(200);
    // Past the ten-minute cache, with Overpass down.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 11 * 60_000);
    state.fail = true;
    const later = await get(at);
    expect(later.statusCode).toBe(200);
    const site = (later.body as { site: { building?: { tags: Record<string, string> }; stale?: boolean; fetchedAt: string } }).site;
    expect(site.stale).toBe(true);
    expect(site.building?.tags.name).toBe("Wave Rock Tower 2.3");
    expect(later.header("cache-control")).toBe("no-store");
    // After three hours it is too old to stand in.
    vi.setSystemTime(Date.now() + 3 * 60 * 60_000);
    const old = await get(at);
    expect(old.statusCode).toBe(502);
    vi.useRealTimers();
    state.fail = false;
  });
});

/**
 * Reported 9 December 2026: Property Intelligence was not working, because
 * every public Overpass server had failed this app since 7 December. The
 * route now reads the building from Nominatim instead (MOCK here: the
 * conversion itself is tested in propertySiteNominatim.test.ts).
 */
describe("the Nominatim backup (9 December 2026)", () => {
  const BACKUP = {
    lat: 17.41,
    lon: 78.34,
    building: { osmType: "way", id: 630847222, url: "https://www.openstreetmap.org/way/630847222", tags: { building: "office" }, containsPoint: true, distanceMeters: 0, footprintM2: 4200 },
    inside: [],
    areas: [],
    incomplete: true,
    fallback: "nominatim",
    source: "OpenStreetMap / Nominatim (backup while Overpass is down)",
    dataAsOf: null,
    fetchedAt: "2026-12-09T09:00:00.000Z",
  };

  it("answers from the backup when every Overpass server fails, and lets no browser keep it", async () => {
    state.fail = true;
    state.backup = BACKUP;
    const r = await get({ lat: "17.41001", lon: "78.34001" });
    expect(r.statusCode).toBe(200);
    expect((r.body as { site: { fallback?: string } }).site.fallback).toBe("nominatim");
    expect(r.header("cache-control")).toBe("no-store");
  });

  it("still says plainly that the map servers are overloaded when the backup has nothing either", async () => {
    state.fail = true;
    const r = await get({ lat: "17.41002", lon: "78.34002" });
    expect(state.backupCalls).toBe(1);
    expect(r.statusCode).toBe(502);
    expect((r.body as { error: string }).error).toMatch(/overloaded/);
  });

  it("asks the backup too when Overpass has not answered in 3 seconds, inside the agents' 8 seconds", async () => {
    vi.useFakeTimers();
    try {
      state.hang = true;
      state.backup = BACKUP;
      const pending = get({ lat: "17.41003", lon: "78.34003" });
      await vi.advanceTimersByTimeAsync(2_900);
      expect(state.backupCalls).toBe(0);
      await vi.advanceTimersByTimeAsync(200);
      const r = await pending;
      expect(state.backupCalls).toBe(1);
      expect(r.statusCode).toBe(200);
      expect((r.body as { site: { fallback?: string } }).site.fallback).toBe("nominatim");
    } finally {
      vi.useRealTimers();
    }
  });

  it("goes straight to the backup while Overpass is known to be failing on this server", async () => {
    state.health = "degraded";
    state.backup = BACKUP;
    const r = await get({ lat: "17.41004", lon: "78.34004" });
    expect(r.statusCode).toBe(200);
    expect(state.calls).toHaveLength(0);
    expect((r.body as { site: { fallback?: string } }).site.fallback).toBe("nominatim");
  });

  it("prefers a working Overpass: the backup is not asked when Overpass answers", async () => {
    state.backup = BACKUP;
    const r = await get({ lat: "17.419689", lon: "78.347547" });
    expect(r.statusCode).toBe(200);
    expect(state.backupCalls).toBe(0);
    expect((r.body as { site: { fallback?: string } }).site.fallback).toBeUndefined();
  });
});

/**
 * Reported 9 December 2026, after the Nominatim backup went live: still no
 * answer at 17.390436, 78.454896, because Nominatim only knows buildings with
 * a name or an address. The map tiles are the second backup (MOCK here: the
 * tile reading itself is tested in propertySiteTiles.test.ts).
 */
describe("the map-tile backup (9 December 2026)", () => {
  const site = (fallback: "nominatim" | "openfreemap", over: Record<string, unknown> = {}) => ({
    lat: 17.39,
    lon: 78.45,
    building: null,
    inside: [],
    areas: [],
    incomplete: true,
    fallback,
    source: fallback,
    dataAsOf: null,
    fetchedAt: "2026-12-09T09:30:00.000Z",
    ...over,
  });
  const BUILDING = { osmType: "way", id: 0, url: "https://www.openstreetmap.org/?mlat=17.39&mlon=78.45#map=19/17.39/78.45", tags: { building: "yes" }, containsPoint: true, distanceMeters: 0, footprintM2: 0 };

  it("answers from the map tiles when Nominatim finds no building at the point", async () => {
    state.fail = true;
    state.tiles = site("openfreemap", { building: BUILDING });
    const r = await get({ lat: "17.390436", lon: "78.454896" });
    expect(state.backupCalls).toBe(1);
    expect(state.tilesCalls).toBe(1);
    expect(r.statusCode).toBe(200);
    expect((r.body as { site: { fallback?: string } }).site.fallback).toBe("openfreemap");
    expect(r.header("cache-control")).toBe("no-store");
  });

  it("prefers Nominatim's building, which has its own tags, then the tiles, then what Nominatim had", () => {
    const named = site("nominatim", { building: { ...BUILDING, id: 630847222, tags: { building: "office" } } }) as never;
    const road = site("nominatim", { road: { osmType: "way", id: 28110546 } }) as never;
    const tiles = site("openfreemap", { building: BUILDING }) as never;
    expect(pickBackup(named, tiles)).toBe(named);
    expect(pickBackup(road, tiles)).toBe(tiles);
    expect(pickBackup(road, null)).toBe(road);
    expect(pickBackup(null, null)).toBeNull();
  });

  it("adds a campus Nominatim found to the tiles' reading", () => {
    const campus = { osmType: "way", id: 98765, url: "https://www.openstreetmap.org/way/98765", tags: { amenity: "hospital", name: "Care Hospital" } };
    const picked = pickBackup(site("nominatim", { areas: [campus] }) as never, site("openfreemap", { building: BUILDING }) as never)!;
    expect(picked.fallback).toBe("openfreemap");
    expect(picked.areas[0]!.tags).toEqual({ amenity: "hospital", name: "Care Hospital" });
  });
});
