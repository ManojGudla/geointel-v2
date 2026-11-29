import { describe, expect, it, vi, afterEach, beforeEach } from "vitest";
import { fakeReqRes } from "./testUtils";
import handler, {
  parsePasses,
  searchUrl,
  tileFitsPoint,
  utmZone,
  resetSatelliteCache,
  CLEAR_MAX_CLOUD,
  type SatelliteResult,
} from "../../api/_routes/satellite";

/**
 * The latest satellite photo of a spot, anywhere on Earth.
 *
 * MOCK TESTS. No test here reaches the real catalogue: fetch is stubbed. The
 * fixtures copy the shape and values of real answers from the Copernicus STAC
 * catalogue, fetched on 30 November 2026 while this was written:
 *   Hyderabad 17.44N 78.38E -> S2B 28 Nov 2026, 18.44% cloud, on tiles T44QKE
 *     and T43QHV (the point sits where two UTM zones overlap).
 *   London 51.507N 0.128W -> 28 Nov (100%), 26 Nov (89.85%), 23 Nov (75.71%);
 *     with the cloud filter, 16 Nov (0.5%) and 13 Nov (0.6%).
 *   Open Pacific 0N 150W -> one result, from 2019, on tile T01MAV, which does
 *     not cover the point: a footprint drawn across the 180th meridian.
 */

const HYDERABAD = { lat: 17.44, lon: 78.38 };
const LONDON = { lat: 51.507, lon: -0.128 };
const PACIFIC = { lat: 0, lon: -150 };

const item = (id: string, datetime: string, cloud: number | undefined, platform: string, bbox?: number[]) => ({
  type: "Feature",
  id,
  ...(bbox ? { bbox } : {}),
  properties: { datetime, ...(cloud === undefined ? {} : { "eo:cloud_cover": cloud }), platform },
});

const HYDERABAD_LATEST = {
  type: "FeatureCollection",
  features: [
    item("S2B_MSIL2A_20261128T051149_N0513_R019_T44QKE_20261128T085114", "2026-11-28T05:11:49.024000Z", 18.44, "sentinel-2b", [77.9, 17.1, 78.95, 18.1]),
    item("S2B_MSIL2A_20261128T051149_N0513_R019_T43QHV_20261128T085114", "2026-11-28T05:11:49.024000Z", 21.02, "sentinel-2b", [77.8, 17.1, 78.85, 18.1]),
    item("S2C_MSIL2A_20261123T051121_N0513_R019_T44QKE_20261123T090000", "2026-11-23T05:11:21.024000Z", 3.1, "sentinel-2c", [77.9, 17.1, 78.95, 18.1]),
  ],
};

const LONDON_LATEST = {
  type: "FeatureCollection",
  features: [
    item("S2C_MSIL2A_20261128T110411_N0513_R094_T30UXC_20261128T124806", "2026-11-28T11:04:11.025000Z", 100, "sentinel-2c"),
    item("S2B_MSIL2A_20261126T111319_N0513_R137_T30UXC_20261126T143110", "2026-11-26T11:13:19.024000Z", 89.85, "sentinel-2b"),
    item("S2A_MSIL2A_20261123T111311_N0513_R137_T30UXC_20261123T160406", "2026-11-23T11:13:11.024000Z", 75.71, "sentinel-2a"),
  ],
};
const LONDON_CLEAR = {
  type: "FeatureCollection",
  features: [
    item("S2B_MSIL2A_20261116T111239_N0513_R137_T30UXC_20261116T131544", "2026-11-16T11:12:39.024000Z", 0.5, "sentinel-2b"),
    item("S2A_MSIL2A_20261113T111231_N0513_R137_T30UXC_20261113T175208", "2026-11-13T11:12:31.024000Z", 0.6, "sentinel-2a"),
  ],
};

const PACIFIC_ARTEFACT = {
  type: "FeatureCollection",
  features: [item("S2A_MSIL2A_20190216T222601_N0500_R072_T01MAV_20221128T090754", "2019-02-16T22:26:01.024000Z", 12, "sentinel-2a", [-180, -1, 180, 0.2])],
};

function stubCatalogue(answer: (url: string) => unknown) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    const body = answer(url);
    if (body instanceof Error) throw body;
    return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/geo+json" } });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

async function call(query: Record<string, string>) {
  const r = fakeReqRes(query);
  await handler(r.req, r.res);
  return r;
}

beforeEach(() => resetSatelliteCache());
afterEach(() => vi.unstubAllGlobals());

describe("the catalogue search", () => {
  it("asks for Sentinel-2 Level-2A, newest first, and only the fields it uses", () => {
    const url = new URL(searchUrl(HYDERABAD.lat, HYDERABAD.lon, false));
    expect(url.origin + url.pathname).toBe("https://stac.dataspace.copernicus.eu/v1/search");
    expect(url.searchParams.get("collections")).toBe("sentinel-2-l2a");
    expect(url.searchParams.get("sortby")).toBe("-datetime");
    expect(url.searchParams.get("fields")).toContain("properties.eo:cloud_cover");
    expect(url.searchParams.get("filter")).toBeNull();
  });

  it("adds the cloud filter, in the form the catalogue accepted, for the clear photo", () => {
    const url = new URL(searchUrl(LONDON.lat, LONDON.lon, true));
    expect(url.searchParams.get("filter")).toBe(`eo:cloud_cover<${CLEAR_MAX_CLOUD}`);
  });

  it("keeps the search box valid on the 180th meridian and at the poles", () => {
    for (const [lat, lon] of [
      [0, 180],
      [0, -180],
      [90, 0],
      [-90, 10],
    ] as const) {
      const [west, south, east, north] = new URL(searchUrl(lat, lon, false)).searchParams.get("bbox")!.split(",").map(Number);
      expect(west).toBeGreaterThanOrEqual(-180);
      expect(east).toBeLessThanOrEqual(180);
      expect(south).toBeGreaterThanOrEqual(-90);
      expect(north).toBeLessThanOrEqual(90);
      expect(west).toBeLessThanOrEqual(east);
      expect(south).toBeLessThanOrEqual(north);
    }
  });
});

describe("checking that a result really is a photo of the point", () => {
  it("knows the UTM zone of a longitude, including both ends of the world", () => {
    expect(utmZone(78.38)).toBe(44);
    expect(utmZone(-0.128)).toBe(30);
    expect(utmZone(-180)).toBe(1);
    expect(utmZone(180)).toBe(60);
  });

  it("accepts the overlapping tiles at a zone boundary", () => {
    expect(tileFitsPoint("S2B_MSIL2A_20261128T051149_N0513_R019_T44QKE_20261128T085114", undefined, HYDERABAD.lat, HYDERABAD.lon)).toBe(true);
    expect(tileFitsPoint("S2B_MSIL2A_20261128T051149_N0513_R019_T43QHV_20261128T085114", undefined, HYDERABAD.lat, HYDERABAD.lon)).toBe(true);
  });

  it("rejects the footprint drawn across the 180th meridian, both by zone and by width", () => {
    const id = PACIFIC_ARTEFACT.features[0]!.id;
    expect(tileFitsPoint(id, undefined, PACIFIC.lat, PACIFIC.lon)).toBe(false);
    // Even a tile in the right zone is refused if its box spans the world.
    expect(tileFitsPoint("S2A_MSIL2A_20190216T222601_N0500_R072_T05MAV_20221128T090754", [-180, -1, 180, 0.2], 0, -150)).toBe(false);
  });

  it("still accepts tiles across the 180th meridian when they are tile-sized", () => {
    // Fiji: a real tile can straddle the meridian, so its box runs 179.4 -> -179.6.
    expect(tileFitsPoint("S2A_MSIL2A_20261120T221941_N0513_R029_T60KXF_20261121T010000", [179.4, -17.2, -179.6, -16.2], -16.7, 179.9)).toBe(true);
  });

  it("rejects ids that are not Sentinel-2 tiles at all", () => {
    expect(tileFitsPoint("not-a-product", undefined, 0, 0)).toBe(false);
  });
});

describe("reading the catalogue's answer", () => {
  it("merges overlapping tiles into one pass per day, keeping the clearer", () => {
    const passes = parsePasses(HYDERABAD_LATEST, HYDERABAD.lat, HYDERABAD.lon);
    expect(passes.map((p) => p.date)).toEqual(["2026-11-28", "2026-11-23"]);
    expect(passes[0]).toEqual({ date: "2026-11-28", takenAt: "2026-11-28T05:11:49.024Z", cloudCover: 18.4, satellite: "Sentinel-2B" });
  });

  it("drops anything that is not a well-formed photo of the point", () => {
    const passes = parsePasses(
      {
        features: [
          item("S2B_MSIL2A_20261128T051149_N0513_R019_T44QKE_20261128T085114", "not a date", 5, "sentinel-2b"),
          item("S2B_MSIL1C_20261128T051149_N0513_R019_T44QKE_20261128T085114", "2026-11-28T05:11:49Z", 5, "sentinel-2b"),
          item("S2B_MSIL2A_20261128T051149_N0513_R019_T44QKE_20261128T085114", "2026-11-28T05:11:49Z", 140, "sentinel-x"),
          null,
          "junk",
        ],
      },
      HYDERABAD.lat,
      HYDERABAD.lon
    );
    // Only the third survives, and its impossible cloud figure and unknown platform are left out rather than shown.
    expect(passes).toEqual([{ date: "2026-11-28", takenAt: "2026-11-28T05:11:49.000Z", cloudCover: null, satellite: null }]);
    expect(parsePasses(null, 0, 0)).toEqual([]);
    expect(parsePasses({ features: "nope" }, 0, 0)).toEqual([]);
  });
});

describe("the satellite endpoint", () => {
  it("answers with the latest photo and the latest clear one (London, recorded shape)", async () => {
    stubCatalogue((url) => (url.includes("filter=") ? LONDON_CLEAR : LONDON_LATEST));
    const r = await call({ lat: String(LONDON.lat), lon: String(LONDON.lon) });
    expect(r.statusCode).toBe(200);
    const body = r.body as SatelliteResult & { ok: boolean };
    expect(body.latest?.date).toBe("2026-11-28");
    expect(body.latest?.cloudCover).toBe(100);
    expect(body.latestClear?.date).toBe("2026-11-16");
    expect(body.latestClear?.cloudCover).toBe(0.5);
    expect(body.source).toMatch(/Sentinel-2/);
    expect(r.header("cache-control")).toContain("public");
  });

  it("says no photo covers the open ocean instead of passing on the 2019 artefact", async () => {
    stubCatalogue(() => PACIFIC_ARTEFACT);
    const r = await call({ lat: "0", lon: "-150" });
    expect(r.statusCode).toBe(200);
    const body = r.body as SatelliteResult;
    expect(body.latest).toBeNull();
    expect(body.latestClear).toBeNull();
  });

  it("uses the newest photo as the clear one when the cloud search fails but the photo is clear", async () => {
    stubCatalogue((url) => (url.includes("filter=") ? new Error("filter search down") : HYDERABAD_LATEST));
    const r = await call({ lat: String(HYDERABAD.lat), lon: String(HYDERABAD.lon) });
    const body = r.body as SatelliteResult;
    expect(body.latest?.date).toBe("2026-11-28");
    expect(body.latestClear?.date).toBe("2026-11-28");
  });

  it("says the catalogue is unreachable, with the provider code, when both searches fail", async () => {
    stubCatalogue(() => new Error("network down"));
    const r = await call({ lat: "17.44", lon: "78.38" });
    expect(r.statusCode).toBe(502);
    expect((r.body as { code?: string }).code).toBe("PROVIDER_UNAVAILABLE");
  });

  it("answers the same square kilometre from memory the second time", async () => {
    const fetchMock = stubCatalogue((url) => (url.includes("filter=") ? LONDON_CLEAR : LONDON_LATEST));
    await call({ lat: "51.507", lon: "-0.128" });
    await call({ lat: "51.5071", lon: "-0.1279" });
    // Two searches (latest and clear) for the first request, none for the second.
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
