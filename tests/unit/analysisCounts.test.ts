import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NearbyItem } from "../../src/types/intel";

/**
 * MOCK test: the nearby service is replaced, so no network is involved; what
 * is checked is how the analysis turns the server's answer into its numbers.
 *
 * The list the server sends stops at the 60 closest places. Counting the
 * list under-counted any busy area (14 December 2026: 13 hospitals within
 * 1 km of Koti, where there are 18), so the analysis now takes the server's
 * own count of everything it found, when it searched exactly the radius
 * asked.
 */

const fetchNearbyResult = vi.fn();
vi.mock("../../src/services/intel", async (original) => ({ ...(await original<typeof import("../../src/services/intel")>()), fetchNearbyResult }));

const { runAnalysis } = await import("../../src/features/analysis/runAnalysis");

const ORIGIN = { lat: 17.385, lon: 78.4867 };

function item(i: number, category: NearbyItem["category"], distanceMeters: number): NearbyItem {
  return { id: `node/${i}`, name: `${category} ${i}`, category, lat: ORIGIN.lat + distanceMeters / 111_000, lon: ORIGIN.lon, distanceMeters } as NearbyItem;
}

function answer(items: NearbyItem[], extra: Record<string, unknown> = {}) {
  return { items, radiusMeters: 1000, requestedRadiusMeters: 1000, widened: false, dataAsOf: null, stale: false, fetchedAt: null, ...extra };
}

beforeEach(() => fetchNearbyResult.mockReset());

describe("how many of one kind (MOCK)", () => {
  it("is the server's full count when the list stops at 60", async () => {
    const items = Array.from({ length: 60 }, (_, i) => item(i, "hospitals", 10 + i * 15));
    fetchNearbyResult.mockResolvedValue(answer(items, { counts: { hospitals: 72 } }));
    const result = await runAnalysis({ operation: "within", origin: ORIGIN, radiusMeters: 1000, category: "hospitals" });
    expect(result.points).toHaveLength(60);
    expect(result.total).toBe(72);
    expect(result.stats[0]).toEqual({ label: "Found", value: "72" });
    expect(result.note).toContain("The map shows the 60 closest of 72.");
  });

  it("is the list's own length when the server searched a wider radius than asked", async () => {
    fetchNearbyResult.mockResolvedValue(answer([item(1, "parks", 400)], { counts: { parks: 9 }, widened: true, radiusMeters: 5000 }));
    const result = await runAnalysis({ operation: "within", origin: ORIGIN, radiusMeters: 1000, category: "parks" });
    expect(result.total).toBe(1);
    expect(result.note).not.toContain("closest of");
  });

  it("is the list's own length on an answer from before the server counted", async () => {
    fetchNearbyResult.mockResolvedValue(answer([item(1, "atms", 100), item(2, "atms", 300)]));
    const result = await runAnalysis({ operation: "within", origin: ORIGIN, radiusMeters: 1000, category: "atms" });
    expect(result.total).toBe(2);
  });
});

describe("everything within a radius (MOCK)", () => {
  it("totals the server's counts of every kind", async () => {
    const items = [...Array.from({ length: 50 }, (_, i) => item(i, "shopping", 10 + i)), ...Array.from({ length: 10 }, (_, i) => item(100 + i, "restaurants", 70 + i))];
    fetchNearbyResult.mockResolvedValue(answer(items, { counts: { shopping: 120, restaurants: 40, hospitals: 18 } }));
    const result = await runAnalysis({ operation: "buffer", origin: ORIGIN, radiusMeters: 1000 });
    expect(result.total).toBe(178);
    expect(result.counts).toEqual({ shopping: 120, restaurants: 40, hospitals: 18 });
    expect(result.stats.find((s) => s.label === "Places inside")?.value).toBe("178");
    expect(result.stats.find((s) => s.label === "Categories present")?.value).toBe("3");
    expect(result.note).toContain("The map shows the 60 closest of 178.");
  });

  it("counts the list, inside the ring only, when the server did not count", async () => {
    fetchNearbyResult.mockResolvedValue(answer([item(1, "banks", 200), item(2, "banks", 900), item(3, "cafes", 1200)]));
    const result = await runAnalysis({ operation: "buffer", origin: ORIGIN, radiusMeters: 1000 });
    expect(result.total).toBe(2);
    expect(result.counts).toEqual({ banks: 2 });
  });
});
