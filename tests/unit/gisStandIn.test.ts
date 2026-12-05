import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeReqRes } from "./testUtils";

/**
 * GET /api/gis when every map-data server is down (6 December 2026: on
 * 3 December the area report, property type and population all failed at
 * once). MOCK: Overpass is replaced, so this proves the stand-in, not the data.
 */
const state = vi.hoisted(() => ({ fail: false, calls: 0 }));
vi.mock("../../api/_lib/overpass", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../api/_lib/overpass")>();
  return {
    ...real,
    runOverpassQueryDetailed: vi.fn(async () => {
      state.calls += 1;
      if (state.fail) throw new real.OverpassUnavailableError([]);
      return { incomplete: false, dataAsOf: "2026-12-05T10:00:00Z", elements: [{ type: "node", id: 1, lat: 17.4197, lon: 78.3476, tags: { shop: "bakery", name: "Karachi Bakery" } }] };
    }),
  };
});

import handler from "../../api/_routes/gis";

async function get(query: Record<string, string>) {
  const r = fakeReqRes(query);
  r.req.method = "GET";
  (r.req.headers as Record<string, string>)["x-forwarded-for"] = `203.0.113.${Math.floor(Math.random() * 200)}`;
  await handler(r.req, r.res);
  return r;
}

afterEach(() => {
  vi.useRealTimers();
  state.fail = false;
});

describe("api/gis when every map-data server is down", () => {
  it("answers with the last good report for the place, marked stale and kept by no browser, for up to a day", async () => {
    const at = { lat: "17.4197", lon: "78.3476", radius: "250" };
    const first = await get(at);
    expect(first.statusCode).toBe(200);
    // Seven hours on, past the six-hour cache, with every mirror down.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 7 * 60 * 60_000);
    state.fail = true;
    const later = await get(at);
    expect(later.statusCode).toBe(200);
    expect(later.header("cache-control")).toBe("no-store");
    const before = state.calls;
    // A day and more later it is too old: the plain "overloaded" answer.
    vi.setSystemTime(Date.now() + 25 * 60 * 60_000);
    const old = await get(at);
    expect(old.statusCode).toBe(502);
    expect(state.calls).toBe(before + 1);
  });
});
