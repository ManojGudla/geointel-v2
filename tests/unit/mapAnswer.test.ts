import { describe, expect, it } from "vitest";
import { describeMapResult, describeSearching, directionWords, kindWords, radiusWords } from "../../src/features/ai/mapAnswer";
import type { AnalysisPoint, AnalysisResult } from "../../src/stores/analysisStore";

/**
 * Ask maNOWj's answer to a nearby question is written from the map search,
 * not by an AI, so the count in the chat is the count on the map.
 */

const KOTI = { lat: 17.385, lon: 78.4867 };
const NOTE = "Results are features tagged in OpenStreetMap.";

function point(label: string, distanceMeters: number, lat = KOTI.lat + distanceMeters / 111_000, lon = KOTI.lon): AnalysisPoint {
  return { id: label, lat, lon, label, distanceMeters };
}

function result(partial: Partial<AnalysisResult>): AnalysisResult {
  return { kind: "within", title: "", origin: KOTI, points: [], stats: [], note: NOTE, ...partial };
}

describe("a search for one kind of place", () => {
  it("says how many, names the closest three, and that they are on the map", () => {
    const text = describeMapResult(
      { operation: "within", category: "hospitals", radiusMeters: 1000 },
      result({ points: [point("Osmania General Hospital", 240), point("Sri Sai Clinic", 380), point("Care Clinic", 455), point("Fourth", 700)], total: 4 }),
      { from: "Koti", units: "metric" }
    );
    expect(text).toContain("There are 4 hospitals and clinics within 1 km of Koti.");
    expect(text).toContain("The closest are Osmania General Hospital (240 m), Sri Sai Clinic (380 m) and Care Clinic (455 m).");
    expect(text).toContain("They're all marked on the map.");
    expect(text.endsWith(NOTE)).toBe(true);
  });

  it("gives the full count when the map shows only the closest 60", () => {
    const points = Array.from({ length: 60 }, (_, i) => point(`Shop ${i}`, 10 + i));
    const text = describeMapResult({ operation: "within", category: "shopping", radiusMeters: 2000 }, result({ points, total: 173 }), { from: "Koti", units: "metric" });
    expect(text).toContain("There are 173 shops within 2 km of Koti.");
    expect(text).toContain("The 60 closest are marked on the map.");
  });

  it("speaks of one as one", () => {
    const text = describeMapResult({ operation: "within", category: "atms", radiusMeters: 500 }, result({ points: [point("SBI ATM", 120)], total: 1 }), { from: "Koti", units: "metric" });
    expect(text).toContain("There is 1 ATM within 500 m of Koti. It is SBI ATM (120 m).");
    expect(text).toContain("It's marked on the map.");
  });

  it("says plainly when nothing is mapped, and how to look further", () => {
    const text = describeMapResult({ operation: "within", category: "parks", radiusMeters: 2000 }, result({ points: [], total: 0 }), { from: "Charminar", units: "metric" });
    expect(text).toContain("I couldn't find any parks mapped within 2 km of Charminar.");
    expect(text).toContain('"parks within 5 km"');
  });

  it("uses the reader's units", () => {
    const text = describeMapResult({ operation: "within", category: "cafes", radiusMeters: 1609 }, result({ points: [point("Blue Tokai", 300)], total: 1 }), { from: "Koti", units: "imperial" });
    expect(text).toContain("within 1.0 mi of Koti");
    expect(text).toContain("Blue Tokai (984 ft)");
  });

  it("puts a notice first when the search is not where they asked", () => {
    const text = describeMapResult({ operation: "within", category: "atms", radiusMeters: 2000 }, result({ points: [], total: 0 }), { from: "Koti", units: "metric", lead: "I couldn't get your location." });
    expect(text.startsWith("I couldn't get your location.\n\n")).toBe(true);
  });
});

describe("the nearest of a kind", () => {
  it("names it, how far, and which way", () => {
    const text = describeMapResult(
      { operation: "nearest", category: "publicTransport" },
      result({ kind: "nearest", points: [point("MGBS Metro Station", 900, KOTI.lat + 0.006, KOTI.lon + 0.006)] }),
      { from: "Koti", units: "metric" }
    );
    expect(text).toContain("The nearest bus stop or station to Koti is MGBS Metro Station, 900 m away to the north-east in a straight line.");
    expect(text).toContain("Directions gives the route by road.");
  });

  it("says when there is none within 10 km", () => {
    const text = describeMapResult({ operation: "nearest", category: "atms" }, result({ kind: "nearest", points: [] }), { from: "Koti", units: "metric" });
    expect(text).toContain("I couldn't find an ATM mapped within 10 km of Koti.");
  });
});

describe("what is nearby, of every kind", () => {
  it("gives the total and the biggest kinds, with the rest summed", () => {
    const text = describeMapResult(
      { operation: "buffer", radiusMeters: 1000 },
      result({
        kind: "buffer",
        points: [point("Paradise", 50), point("SBI", 80)],
        total: 120,
        counts: { shopping: 52, restaurants: 31, hospitals: 18, atms: 9, parks: 6, banks: 4 },
      }),
      { from: "Charminar", units: "metric" }
    );
    expect(text).toContain("Within 1 km of Charminar there are 120 mapped places: 52 shops, 31 restaurants, 18 hospitals and clinics, 9 ATMs and 10 others.");
    expect(text).toContain("Closest: Paradise (50 m) and SBI (80 m).");
    expect(text).toContain("The 2 closest are marked on the map.");
  });

  it("says when nothing is mapped", () => {
    const text = describeMapResult({ operation: "buffer", radiusMeters: 500 }, result({ kind: "buffer", total: 0 }), { from: "the centre of the map", units: "metric" });
    expect(text).toContain("I couldn't find any mapped places within 500 m of the centre of the map.");
  });
});

describe("words", () => {
  it("are what people say", () => {
    expect(radiusWords(2000, "metric")).toBe("2 km");
    expect(radiusWords(2500, "metric")).toBe("2.5 km");
    expect(radiusWords(800, "metric")).toBe("800 m");
    expect(kindWords("hospitals", 1)).toBe("hospital or clinic");
    expect(kindWords("atms", 3)).toBe("ATMs");
    expect(directionWords(0)).toBe("north");
    expect(directionWords(44)).toBe("north-east");
    expect(directionWords(181)).toBe("south");
    expect(directionWords(-90)).toBe("west");
  });

  it("say what is being looked for while the search runs", () => {
    expect(describeSearching({ operation: "within", category: "hospitals", radiusMeters: 2000 }, "Charminar")).toBe("Finding hospitals and clinics near Charminar…");
    expect(describeSearching({ operation: "nearest", category: "atms" }, "your location")).toBe("Finding the nearest ATM to your location…");
    expect(describeSearching({ operation: "buffer", radiusMeters: 1000 }, null)).toBe("Finding what's nearby…");
  });
});
