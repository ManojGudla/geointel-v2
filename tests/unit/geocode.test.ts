import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { fakeReqRes } from "./testUtils";
import handler, { bboxFromNominatim } from "../../api/_routes/geocode";

function mockFetchOnce(status: number, body: unknown) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({
      ok: status >= 200 && status < 300,
      status,
      json: async () => body,
      text: async () => JSON.stringify(body),
    }))
  );
}

describe("api/geocode handler", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("requires a query parameter", async () => {
    const result = fakeReqRes({});
    await handler(result.req, result.res);
    expect(result.statusCode).toBe(400);
    expect((result.body as { ok: boolean }).ok).toBe(false);
  });

  it("returns an empty result set for very short queries without calling the provider", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const result = fakeReqRes({ q: "a" });
    await handler(result.req, result.res);
    expect(result.statusCode).toBe(200);
    expect((result.body as { results: unknown[] }).results).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("maps a successful Nominatim response into the DTO shape", async () => {
    mockFetchOnce(200, [
      { lat: "17.3616", lon: "78.4747", display_name: "Charminar, Hyderabad, Telangana, India", name: "Charminar", importance: 0.8 },
    ]);
    const result = fakeReqRes({ q: "Charminar Hyderabad" });
    await handler(result.req, result.res);
    expect(result.statusCode).toBe(200);
    const parsed = result.body as { ok: boolean; results: Array<{ lat: number; lon: number; name: string }> };
    expect(parsed.ok).toBe(true);
    expect(parsed.results[0]).toMatchObject({ lat: 17.3616, lon: 78.4747, name: "Charminar" });
  });

  it("degrades to an 'unavailable' response instead of throwing when the provider fails", async () => {
    mockFetchOnce(503, {});
    // Deliberately a different query than the earlier test - api/geocode.ts
    // caches successful responses by query text, and a shared cache key
    // would hit that cache instead of exercising the failure path here.
    const result = fakeReqRes({ q: "Unreachable Test Query" });
    await handler(result.req, result.res);
    expect(result.statusCode).toBe(502);
    const parsed = result.body as { ok: boolean; code: string };
    expect(parsed.ok).toBe(false);
    expect(parsed.code).toBe("PROVIDER_UNAVAILABLE");
  });
});

/*
  Added 30 November 2026, after a search for "Mexico" stayed at street level
  at the centre of the country. MOCK: Nominatim and Photon answers are stubbed
  in the shapes their documentation and live answers use.
*/
describe("the area box of a search result", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("turns Nominatim's [south, north, west, east] strings into [west, south, east, north]", () => {
    expect(bboxFromNominatim(["14.3886243", "32.7186553", "-118.6523001", "-86.4936021"])).toEqual([-118.6523001, 14.3886243, -86.4936021, 32.7186553]);
  });

  it("refuses a box that is missing, short, not numbers or off the globe", () => {
    expect(bboxFromNominatim(undefined)).toBeUndefined();
    expect(bboxFromNominatim(["1", "2", "3"])).toBeUndefined();
    expect(bboxFromNominatim(["a", "2", "3", "4"])).toBeUndefined();
    expect(bboxFromNominatim(["10", "5", "0", "1"])).toBeUndefined();
    expect(bboxFromNominatim(["-95", "5", "0", "1"])).toBeUndefined();
  });

  it("passes Nominatim's box through to the app with the result", async () => {
    mockFetchOnce(200, [
      { lat: "23.6585116", lon: "-102.0077097", display_name: "Mexico", name: "Mexico", type: "administrative", boundingbox: ["14.3886243", "32.7186553", "-118.6523001", "-86.4936021"] },
    ]);
    const result = fakeReqRes({ q: "Mexico area box test" });
    await handler(result.req, result.res);
    const parsed = result.body as { results: Array<{ bbox?: number[] }> };
    expect(parsed.results[0]?.bbox).toEqual([-118.6523001, 14.3886243, -86.4936021, 32.7186553]);
  });
});
