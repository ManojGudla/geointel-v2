import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeReqRes } from "./testUtils";
import { resetOverpassHealth } from "../../api/_lib/overpass";

/**
 * The status page lists OpenFreeMap's map tiles, the backup for every
 * map-data feature while Overpass is down (14 December 2026), with the date
 * the tiles were built. Every outside service is stood in for (MOCK): the
 * tiles' TileJSON answers, everything else fails at once.
 */

afterEach(() => {
  vi.unstubAllGlobals();
  resetOverpassHealth();
});

describe("api/status with Overpass down and the map tiles up", () => {
  it("lists the tiles as operational with their build date, and says the map-data features read them", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL) => {
        const url = String(input);
        if (url === "https://tiles.openfreemap.org/planet") {
          return new Response(JSON.stringify({ tiles: ["https://tiles.openfreemap.org/planet/20261122_124456_pt/{z}/{x}/{y}.pbf"] }), { status: 200 });
        }
        return new Response("down", { status: 503 });
      })
    );
    const { default: statusHandler } = await import("../../api/_routes/status");
    const res = fakeReqRes({});
    await statusHandler(res.req, res.res);
    const deps = (res.body as { dependencies: Array<{ id: string; status: string; detail: string; affects: string }> }).dependencies;
    const tiles = deps.find((d) => d.id === "openfreemap")!;
    expect(tiles.status).toBe("operational");
    expect(tiles.detail).toMatch(/built from OpenStreetMap on 2026-11-22/);
    expect(tiles.affects).toMatch(/while Overpass is down/);
    const overpass = deps.find((d) => d.id === "overpass")!;
    expect(overpass.status).toBe("down");
    expect(overpass.detail).toMatch(/read from OpenFreeMap's map tiles instead/);
  });
});
