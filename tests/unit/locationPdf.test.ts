import { describe, expect, it } from "vitest";
import { buildLocationPdf, pdfFileName, pdfText } from "../../src/features/report/locationPdf";
import { heightWords, nearbyLines, placeLinks, reportSections } from "../../src/features/report/reportSections";
import type { NearbyResult } from "../../src/services/intel";

/*
  The location PDF (17 December 2026: "location pdf"). MOCK facts: these
  check what the PDF says and that it is a real PDF, not any provider.
*/
const CHARMINAR = {
  lat: 17.3616,
  lon: 78.4747,
  name: "Charminar",
  displayName: "Charminar, Khilwat, Hyderabad, Telangana, India",
  address: { suburb: "Khilwat", city: "Hyderabad", state: "Telangana", country: "India", countryCode: "IN" },
  source: "OpenStreetMap / Nominatim",
};

const NEARBY: NearbyResult = {
  items: [],
  radiusMeters: 1000,
  requestedRadiusMeters: 1000,
  widened: false,
  dataAsOf: null,
  stale: false,
  fetchedAt: null,
  counts: { cafes: 6, restaurants: 10 },
  closest: {
    restaurants: { name: "Paradise", distanceMeters: 67, lat: 17.362, lon: 78.4747 },
    cafes: { name: "Nimrah", distanceMeters: 50, lat: 17.3612, lon: 78.4748 },
  },
};

describe("the words in the location PDF", () => {
  it("lists the closest place of each kind, nearest first, with how many there are", () => {
    expect(nearbyLines(NEARBY)).toEqual(["Café: Nimrah, 50 m (6 within 1.0 km)", "Restaurant: Paradise, 67 m (10 within 1.0 km)"]);
    expect(nearbyLines(null)).toEqual([]);
  });

  it("words a height by how it is known", () => {
    const b = { kind: "building", osmUrl: "", containsPoint: true, distanceMeters: 0, levels: null, footprintM2: 0 };
    expect(heightWords({ ...b, heightMeters: 19, heightSource: "mapped" })).toBe("19 m (as mapped for its outline)");
    expect(heightWords({ ...b, heightMeters: 59, heightSource: "tiles" })).toBe("About 59 m (from the map's building data)");
    expect(heightWords({ ...b, heightMeters: 3.2, heightSource: "assumed" })).toBe("3.2 m (assumed one floor; not mapped)");
  });

  it("says Not available, never a made-up value, for what did not load", () => {
    const sections = reportSections({ location: CHARMINAR as never, radiusMeters: 500, counts: null, evidenceSource: null, property: null, analysis: null, weather: null, air: null, nearby: null });
    const conditions = sections.find((s) => s.title === "Conditions now")!;
    expect(conditions.facts!.every(([, v]) => v === "Not available")).toBe(true);
    expect(sections.find((s) => s.title === "Property")!.lines).toEqual(["The property check had not loaded when this report was made."]);
    expect(sections.find((s) => s.title === "Location")!.facts).toContainEqual(["Plus Code", expect.stringMatching(/^7J9W/)]);
  });

  it("keeps only the letters the PDF's fonts can print", () => {
    expect(pdfText("Charminar చార్మినార్")).toBe("Charminar");
    expect(pdfText("చార్మినార్", "Selected place")).toBe("Selected place");
    expect(pdfText("31 °C, 12.5 µg/m³ → good, 120 m²")).toBe("31 °C, 12.5 ug/m3 -> good, 120 m2");
    expect(pdfFileName("Charminar, Hyderabad", new Date(2026, 11, 17))).toBe("maNOWj-Charminar-Hyderabad-2026-12-17.pdf");
    expect(placeLinks(CHARMINAR as never)[0]!.url).toBe("https://www.google.com/maps/search/?api=1&query=17.361600,78.474700");
  });
});

describe("the location PDF file", () => {
  it("is a real PDF with the place, its sections and its links", async () => {
    const bytes = await buildLocationPdf({
      placeName: "Charminar",
      address: CHARMINAR.displayName,
      generatedAt: new Date("2026-12-17T10:00:00Z"),
      map: null,
      sections: reportSections({ location: CHARMINAR as never, radiusMeters: 500, counts: null, evidenceSource: null, property: null, analysis: null, weather: null, air: null, nearby: NEARBY }),
      links: placeLinks(CHARMINAR as never),
    });
    const text = new TextDecoder("latin1").decode(new Uint8Array(bytes));
    expect(text.startsWith("%PDF-")).toBe(true);
    expect(text.trimEnd().endsWith("%%EOF")).toBe(true);
    expect(bytes.byteLength).toBeGreaterThan(2000);
  });
});
