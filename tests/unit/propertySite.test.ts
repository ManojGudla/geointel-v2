import { describe, expect, it } from "vitest";
import { buildPropertySiteQuery, extractSite } from "../../api/_lib/propertySite";
import { assembleRings, pointInPolygon, relationPolygons } from "../../api/_lib/geometry";
import type { OverpassElement } from "../../api/_lib/overpass";
import { analyzeProperty, residentialDefault } from "../../src/features/property/propertyAnalyzer";
import { heightFromTags, parseHeight } from "../../src/features/property/buildingUse";
import type { GISEvidence, PropertySite } from "../../src/types/gis";

/**
 * The building at the exact point decides the property type.
 *
 * Reported 25 November 2026: clicking Wave Rock Tower 2.3, an office tower
 * in Hyderabad, gave "RESIDENTIAL, VERIFIED, 95%: a residential building
 * mapped 28m from this point". The footprints below are the real ones,
 * read from the live site's building data on that day (OpenStreetMap ways
 * 630847222 and 342668624); the click is the reporter's own.
 */
const CLICK = { lat: 17.419687, lon: 78.347545 };
const META = { dataAsOf: "2026-11-25T16:00:00Z", fetchedAt: "2026-11-25T17:30:00.000Z" };

const geom = (ring: Array<[number, number]>) => ring.map(([lon, lat]) => ({ lat, lon }));
const WAVE_ROCK_RING: Array<[number, number]> = [
  [78.347406, 17.419826], [78.347002, 17.419193], [78.347108, 17.419139], [78.347084, 17.4191], [78.347157, 17.419062],
  [78.347174, 17.419093], [78.347297, 17.419019], [78.347726, 17.419642], [78.347406, 17.419826],
];
const HOUSE_RING: Array<[number, number]> = [[78.347756, 17.420242], [78.347734, 17.420151], [78.347807, 17.420135], [78.347829, 17.420226], [78.347756, 17.420242]];

const way = (id: number, tags: Record<string, string>, ring: Array<[number, number]>): OverpassElement => ({ type: "way", id, tags, geometry: geom(ring) });
const node = (id: number, lat: number, lon: number, tags: Record<string, string>): OverpassElement => ({ type: "node", id, lat, lon, tags });
const area = (wayId: number, tags: Record<string, string>): OverpassElement => ({ type: "area" as never, id: 2_400_000_000 + wayId, tags });

/** A square footprint of `half` metres either side of a centre. */
function square(lat: number, lon: number, half: number): Array<[number, number]> {
  const dLat = half / 111_320;
  const dLon = half / (111_320 * Math.cos((lat * Math.PI) / 180));
  return [[lon - dLon, lat - dLat], [lon + dLon, lat - dLat], [lon + dLon, lat + dLat], [lon - dLon, lat + dLat], [lon - dLon, lat - dLat]];
}

const AREA_EVIDENCE: GISEvidence = {
  trust: "verified",
  radiusMeters: 2000,
  counts: { buildings: 2437, shops: 82, offices: 57, residential: 374, industrial: 4, institutional: 22, amenities: 142, tourism: 0, transport: 9 },
  scores: { commercial: 40, residential: 90, industrial: 2, institutional: 5, landmark: 0, transport: 3 },
  subject: { kind: "residential building", category: "residential", distanceMeters: 28 },
  features: [],
  source: "OpenStreetMap / Overpass",
  fetchedAt: META.fetchedAt,
};

function site(elements: OverpassElement[], at = CLICK): PropertySite {
  return extractSite(elements, at, META);
}

describe("the reported office tower", () => {
  const elements = [
    way(630847222, { building: "office", "building:levels": "9", name: "Wave Rock Tower 2.3" }, WAVE_ROCK_RING),
    way(342668624, { building: "residential" }, HOUSE_RING),
  ];

  it("finds the building the click is inside, not the nearest centre", () => {
    const s = site(elements);
    expect(s.building).toMatchObject({ id: 630847222, osmType: "way", containsPoint: true, distanceMeters: 0, url: "https://www.openstreetmap.org/way/630847222" });
  });

  it("is Commercial, verified from the building's own tag, however residential the area is", () => {
    const analysis = analyzeProperty(AREA_EVIDENCE, site(elements));
    expect(analysis.classification).toBe("Commercial");
    expect(analysis.trust).toBe("verified");
    expect(analysis.confidence).toBe(90);
    expect(analysis.reasoning).toBe('"Wave Rock Tower 2.3" is mapped in OpenStreetMap as an office building (building=office), and this point is inside it.');
    expect(analysis.basis).toBe("building");
  });

  it("gives the building's height and floors, and how the height is known", () => {
    const { building } = analyzeProperty(AREA_EVIDENCE, site(elements));
    expect(building).toMatchObject({ name: "Wave Rock Tower 2.3", kind: "office building", heightMeters: 28.8, heightSource: "floors", levels: 9 });
    expect(building!.footprintM2).toBeGreaterThan(3000);
  });

  it("links the building on OpenStreetMap, and keeps the area as context only", () => {
    const analysis = analyzeProperty(AREA_EVIDENCE, site(elements));
    expect(analysis.links?.[0]).toEqual({ label: "Wave Rock Tower 2.3 on OpenStreetMap", url: "https://www.openstreetmap.org/way/630847222" });
    expect(analysis.surroundings).toBe(
      "Around it, within 2000 m: 374 residential buildings, 82 shops, 57 offices, 4 industrial features, 22 public or institutional features. That describes the area, not this property."
    );
  });

  it("calls the house next door a house", () => {
    const house = analyzeProperty(AREA_EVIDENCE, site(elements, { lat: 17.42019, lon: 78.34778 }));
    expect(house.classification).toBe("Residential");
    expect(house.trust).toBe("verified");
  });
});

describe("what a building's type cannot settle", () => {
  const CENTRE = { lat: 51.5145, lon: -0.1235 };
  const FOOT = square(CENTRE.lat, CENTRE.lon, 15);

  it("homes with a shop mapped inside are Mixed Use", () => {
    const a = analyzeProperty(null, site([way(1, { building: "apartments", "building:levels": "5" }, FOOT), node(11, CENTRE.lat + 0.00003, CENTRE.lon, { shop: "convenience", name: "Corner Shop" })], CENTRE));
    expect(a.classification).toBe("Mixed Use");
    expect(a.trust).toBe("verified");
    expect(a.reasoning).toContain("Corner Shop (convenience shop)");
  });

  it("an untyped building full of offices is Commercial, from what is inside it", () => {
    const a = analyzeProperty(
      null,
      site(
        [
          way(2, { building: "yes" }, FOOT),
          node(21, CENTRE.lat + 0.00002, CENTRE.lon, { office: "it", name: "Accenture" }),
          node(22, CENTRE.lat - 0.00002, CENTRE.lon, { office: "company" }),
          // Outside the footprint: must not count.
          node(23, CENTRE.lat + 0.001, CENTRE.lon, { amenity: "school" }),
        ],
        CENTRE
      )
    );
    expect(a.classification).toBe("Commercial");
    expect(a.basis).toBe("inside");
    expect(a.confidence).toBe(80);
  });

  it("an untyped building on commercial land is Commercial, said as an inference", () => {
    const a = analyzeProperty(null, site([way(3, { building: "yes" }, FOOT), area(900, { landuse: "commercial", name: "Wave Rock SEZ" })], CENTRE));
    expect(a.classification).toBe("Commercial");
    expect(a.trust).toBe("inferred");
    expect(a.confidence).toBe(60);
    expect(a.reasoning).toContain("commercial land (Wave Rock SEZ)");
    expect(a.links?.some((l) => l.url === "https://www.openstreetmap.org/way/900")).toBe(true);
  });

  it("a campus says more than a zone", () => {
    const a = analyzeProperty(null, site([way(4, { building: "yes" }, FOOT), area(901, { landuse: "residential" }), area(902, { amenity: "university", name: "City College" })], CENTRE));
    expect(a.classification).toBe("Institutional");
    expect(a.confidence).toBe(70);
  });

  it("falls back to a telling word in the name, and only a weak one", () => {
    const a = analyzeProperty(null, site([way(5, { building: "yes", name: "Sunshine Apartments" }, FOOT)], CENTRE));
    expect(a.classification).toBe("Residential");
    expect(a.trust).toBe("inferred");
    expect(a.confidence).toBe(45);
  });

  /*
    This used to say Unknown whatever surrounded the building. Changed at the
    owner's request on 26 November 2026: a tap on open ground beside a
    building read the surroundings, and a tap on the building itself said
    Unknown, so the more precise tap said less. The building now gets the
    same reading, held lower and called a guess.
  */
  /*
    Changed 28 November 2026 (owner's rule: accurate, never a wrong guess;
    Residential when nothing is available). The neighbourhood used to give
    its reading as a guess here; now it is context only.
  */
  it("when nothing says what the building is for, the neighbourhood never decides: Residential by default", () => {
    const shoppingStreet: GISEvidence = {
      ...AREA_EVIDENCE,
      scores: { commercial: 95, residential: 10, industrial: 0, institutional: 0, landmark: 0, transport: 0 },
    };
    const a = analyzeProperty(shoppingStreet, site([way(6, { building: "yes" }, FOOT)], CENTRE));
    expect(a.classification).toBe("Residential");
    expect(a.basis).toBe("default");
    expect(a.reasoning).toMatch(/^A building is mapped here, but nothing on the map says what it is used for/);
    expect(a.reasoning).toContain("does not change the answer");
    expect(a.surroundings).toContain("374 residential buildings");
  });

  /*
    Changed on 28 November 2026 at the owner's request: when nothing says
    what a building is used for, even after the wider look, the answer is
    Residential as a default (most buildings are homes), never Unknown. It
    must say it is a default, and it stays low.
  */
  it("says Residential by default when the surroundings say nothing either, and says it is a default", () => {
    const bare = analyzeProperty(null, site([way(6, { building: "yes" }, FOOT)], CENTRE));
    expect(bare.classification).toBe("Residential");
    expect(bare.trust).toBe("inferred");
    expect(bare.basis).toBe("default");
    // A 30 x 30 m footprint: the size of a house or an apartment block.
    expect(bare.confidence).toBe(25);
    expect(bare.reasoning).toContain("shown as residential by default");
    expect(bare.reasoning).toContain("This is a default, not a finding.");
    const untyped: GISEvidence = {
      ...AREA_EVIDENCE,
      counts: { buildings: 227, shops: 0, offices: 0, residential: 0, industrial: 0, institutional: 0, amenities: 0, tourism: 0, transport: 0 },
      scores: { commercial: 0, residential: 0, industrial: 0, institutional: 0, landmark: 0, transport: 0 },
      subject: null,
    };
    const fromArea = analyzeProperty(untyped, site([way(6, { building: "yes" }, FOOT)], CENTRE));
    expect(fromArea.classification).toBe("Residential");
    expect(fromArea.basis).toBe("default");
  });

  it("a tap just outside a wall still reads that building, and says it was next to it", () => {
    const tap = { lat: CENTRE.lat + 20 / 111_320, lon: CENTRE.lon }; // 5 m beyond the 15 m half-width
    const a = analyzeProperty(null, site([way(7, { building: "house" }, FOOT)], tap));
    expect(a.classification).toBe("Residential");
    expect(a.confidence).toBe(75);
    expect(a.reasoning).toContain("this point is 5 m from its outline");
  });

  it("with no building and no land use, gives the default at its lowest, and says to tap a building", () => {
    const a = analyzeProperty(AREA_EVIDENCE, site([], CENTRE));
    expect(a.classification).toBe("Residential");
    expect(a.basis).toBe("default");
    expect(a.confidence).toBe(10);
    expect(a.reasoning).toContain("Tap directly on a building");
  });

  it("open land mapped as residential is read as land, not as a building", () => {
    const a = analyzeProperty(null, site([area(903, { landuse: "residential" })], CENTRE));
    expect(a.classification).toBe("Residential");
    expect(a.basis).toBe("land");
    expect(a.confidence).toBe(50);
  });
});

/**
 * Land read from its outline.
 *
 * Reported 26 November 2026 with screenshots from the live site: two untagged
 * buildings in Abids, Hyderabad, read "Unknown ... no land use around it",
 * and a tap near Malakpet read "Nothing is mapped at this exact point". Both
 * places are inside land-use outlines on OpenStreetMap, but unnamed ones, and
 * the area index the lookup relied on (Overpass `is_in`) only holds named
 * land. The outlines and the building below are the real ones (ways
 * 436472873, 1124088497 and 358752595, read from the OpenStreetMap API that
 * day); the points are the reporter's.
 */
const ABIDS = { lat: 17.38342, lon: 78.46975 };
const MALAKPET = { lat: 17.38216, lon: 78.50894 };
const ABIDS_BUILDING: Array<[number, number]> = [
  [78.4697252, 17.3834693], [78.4698082, 17.3834574], [78.4697947, 17.3833721], [78.4697117, 17.3833841], [78.4697252, 17.3834693],
];
const ABIDS_RESIDENTIAL: Array<[number, number]> = [
  [78.4724396, 17.3821103], [78.4726113, 17.3826146], [78.4728125, 17.382932], [78.4731826, 17.3832724], [78.4729814, 17.3836948],
  [78.4725979, 17.3843168], [78.472453, 17.3842605], [78.4717798, 17.3855403], [78.4711307, 17.3866819], [78.4710261, 17.3869712],
  [78.4708115, 17.3872143], [78.4704923, 17.3874344], [78.4703234, 17.3876392], [78.4699291, 17.3884148], [78.4704092, 17.3887629],
  [78.4706828, 17.389175], [78.4701624, 17.3898661], [78.4699183, 17.3899992], [78.4693551, 17.3901016], [78.468699, 17.3902899],
  [78.467707, 17.3904479], [78.4676546, 17.3900018], [78.4675205, 17.3893465], [78.4673166, 17.3888397], [78.4671396, 17.3877186],
  [78.466866, 17.3868636], [78.466689, 17.3861725], [78.4664851, 17.3849132], [78.4662759, 17.3840173], [78.4659648, 17.383147],
  [78.4699023, 17.3825992], [78.4724396, 17.3821103],
];
const MALAKPET_FARMLAND: Array<[number, number]> = [
  [78.5087662, 17.3822851], [78.5090024, 17.3823931], [78.5091594, 17.3820571], [78.5089205, 17.3819574], [78.5087662, 17.3822851],
];

describe("land read from its outline", () => {
  const abids = () => [way(358752595, { building: "yes" }, ABIDS_BUILDING), way(436472873, { landuse: "residential" }, ABIDS_RESIDENTIAL)];

  it("finds the unnamed residential zone the untagged building stands in, with its size", () => {
    const s = site(abids(), ABIDS);
    expect(s.building?.id).toBe(358752595);
    expect(s.building?.footprintM2).toBe(86);
    expect(s.areas.map((a) => a.id)).toEqual([436472873]);
    expect(s.areas[0]!.url).toBe("https://www.openstreetmap.org/way/436472873");
    expect(s.areas[0]!.areaM2).toBeGreaterThan(400_000);
    expect(s.areas[0]!.areaM2).toBeLessThan(420_000);
  });

  it("reads that building as Residential, inferred, at the lower figure a neighbourhood-sized zone earns", () => {
    const a = analyzeProperty(AREA_EVIDENCE, site(abids(), ABIDS));
    expect(a.classification).toBe("Residential");
    expect(a.trust).toBe("inferred");
    expect(a.basis).toBe("land");
    expect(a.confidence).toBe(50);
    expect(a.reasoning).toContain("It stands on residential land (one area of 0.41 km² on the map), so it is most likely residential.");
    expect(a.reasoning).toContain("describes the area this building is in more than the building itself");
    expect(a.evidence).toContain("Land: residential land, 0.41 km² (OpenStreetMap way 436472873, landuse=residential)");
    expect(a.links?.map((l) => l.url)).toContain("https://www.openstreetmap.org/way/436472873");
    // Still not verified: nothing on the map is about this building's use.
    expect(a.limitations.join(" ")).toMatch(/inferred and not checked against the building/);
  });

  it("keeps the usual 60% for land drawn plot by plot", () => {
    const plot = square(ABIDS.lat, ABIDS.lon, 40); // 80 m x 80 m
    const a = analyzeProperty(null, site([way(358752595, { building: "yes" }, ABIDS_BUILDING), way(77, { landuse: "residential" }, plot)], ABIDS));
    expect(a.classification).toBe("Residential");
    expect(a.confidence).toBe(60);
    expect(a.reasoning).not.toContain("whole neighbourhood");
  });

  it("reads the tap near Malakpet as farmland: Agricultural, inferred", () => {
    const s = site([way(1124088497, { landuse: "farmland" }, MALAKPET_FARMLAND)], MALAKPET);
    expect(s.building).toBeNull();
    expect(s.areas.map((a) => a.id)).toEqual([1124088497]);
    const a = analyzeProperty(null, s);
    expect(a.classification).toBe("Agricultural");
    expect(a.trust).toBe("inferred");
    expect(a.confidence).toBe(50);
    expect(a.reasoning).toBe("No building is mapped at this exact point. The land here is mapped as farmland (one area of 1,120 m²).");
  });

  it("reads a park as Open Space", () => {
    const a = analyzeProperty(null, site([way(281519628, { leisure: "park" }, square(ABIDS.lat, ABIDS.lon, 20))], ABIDS));
    expect(a.classification).toBe("Open Space");
    expect(a.basis).toBe("land");
  });

  it("ignores land the point is not inside, and lines that never close", () => {
    const elsewhere = square(ABIDS.lat + 0.003, ABIDS.lon, 30); // about 330 m north
    const line: Array<[number, number]> = ABIDS_RESIDENTIAL.slice(0, -1); // the same outline, not closed
    const s = site([way(78, { landuse: "commercial" }, elsewhere), way(79, { landuse: "industrial" }, line)], ABIDS);
    expect(s.areas).toEqual([]);
  });

  it("puts the closest-fitting land first, so a shop's own outline beats the zone around it", () => {
    const shop = square(ABIDS.lat, ABIDS.lon, 12);
    const s = site([way(358752595, { building: "yes" }, ABIDS_BUILDING), way(436472873, { landuse: "residential" }, ABIDS_RESIDENTIAL), way(80, { landuse: "retail", name: "Cut Works" }, shop)], ABIDS);
    expect(s.areas.map((a) => a.id)).toEqual([80, 436472873]);
    const a = analyzeProperty(null, s);
    expect(a.classification).toBe("Commercial");
    expect(a.confidence).toBe(60);
    expect(a.reasoning).toContain("retail land (Cut Works)");
  });

  it("does not list the same land twice when the area index also has it", () => {
    const s = site([way(436472873, { landuse: "residential" }, ABIDS_RESIDENTIAL), area(436472873, { landuse: "residential" }), area(905, { landuse: "residential", name: "Agapura" })], ABIDS);
    expect(s.areas.map((a) => a.id)).toEqual([436472873, 905]);
    // Read from the outline, so it has a size; the index-only one has none.
    expect(s.areas[0]!.areaM2).toBeGreaterThan(0);
    expect(s.areas[1]!.areaM2).toBeUndefined();
  });

  it("asks the server for land outlines with their geometry, not only the area index", () => {
    const q = buildPropertySiteQuery(ABIDS.lat, ABIDS.lon);
    expect(q).toMatch(/way\(around:300,17\.38342,78\.46975\)\[landuse\]\[!building\];\s*out geom;/);
    expect(q).toMatch(/way\(around:150,17\.38342,78\.46975\)\[~"\^\(amenity\|leisure\|[^"]*\)\$"~"\."\]\[!building\];\s*out geom;/);
    expect(q).toContain("is_in(17.38342,78.46975)->.a;");
    // And the closed ways the area index finds, unnamed ones included, on servers that return them.
    expect(q).toMatch(/way\.a\[~"\^\(landuse\|amenity\|[^"]*\)\$"~"\."\]\[!building\];\s*out geom;/);
  });
});

/**
 * Found 26 November 2026 while checking a building near NH163, Hyderabad,
 * that read Unknown on the live site: the businesses query printed nodes
 * with `out tags`, which carries no coordinates, so no business could ever
 * be placed inside a building. The fixtures elsewhere in this file give
 * nodes a position, which is why every test passed while the live site
 * never found one. This checks the query itself, and what a node without a
 * position does to the reading.
 */
describe("businesses come back with a position", () => {
  const CENTRE = { lat: 17.38843, lon: 78.42341 };
  const FOOT = square(CENTRE.lat, CENTRE.lon, 15);

  it("asks for businesses with their coordinates, not just their tags", () => {
    const q = buildPropertySiteQuery(17.38843, 78.42341);
    expect(q).toMatch(/node\(around:100,17\.38843,78\.42341\)\[~"\^\(shop\|[^"]*\)\$"~"\."\];\s*out;/);
    // The Overpass manual: "All output modes except out ids and out tags include the coordinates of the nodes".
    expect(q).not.toMatch(/node\([^)]*\)\[[^\]]*\];\s*out tags;/);
  });

  it("a business without a position cannot be placed inside anything, which is what the old query caused", () => {
    const shopNoPosition: OverpassElement = { type: "node", id: 31, tags: { shop: "supermarket", name: "Ratnadeep" } };
    const withPosition = node(31, CENTRE.lat, CENTRE.lon, { shop: "supermarket", name: "Ratnadeep" });
    expect(site([way(30, { building: "yes" }, FOOT), shopNoPosition], CENTRE).inside).toEqual([]);
    const fixed = analyzeProperty(null, site([way(30, { building: "yes" }, FOOT), withPosition], CENTRE));
    expect(fixed.classification).toBe("Commercial");
    expect(fixed.basis).toBe("inside");
  });
});

/**
 * The nearest mapped places, as context for a building that says nothing
 * itself. The two places are the ones mapped near the NH163 building that
 * prompted this (a Nayara fuel station 47 m away, a Ratnadeep supermarket
 * 90 m away, on 26 November 2026); their positions here are placed at those
 * distances, not copied.
 */
describe("the nearest mapped places", () => {
  const NH163 = { lat: 17.38843, lon: 78.42341 };
  const north = (m: number) => NH163.lat + m / 111_320;
  const elements = () => [
    way(1300, { building: "yes" }, square(NH163.lat, NH163.lon, 6)),
    node(13227600337, north(47), NH163.lon, { amenity: "fuel", brand: "Nayara", name: "Nayara" }),
    node(13227600336, north(90), NH163.lon, { shop: "supermarket", name: "Ratnadeep" }),
    node(1, north(20), NH163.lon, { amenity: "bench" }), // not a place anyone means
    node(2, north(60), NH163.lon, { amenity: "waste_basket" }),
  ];

  it("lists the nearest named places and businesses with their distances, not benches or bins", () => {
    const s = site(elements(), NH163);
    expect(s.nearby?.map((p) => [p.id, p.distanceMeters])).toEqual([
      [13227600337, 47],
      [13227600336, 90],
    ]);
  });

  it("shows them when the building says nothing itself, and not when it does", () => {
    const unknown = analyzeProperty(null, site(elements(), NH163));
    expect(unknown.classification).toBe("Residential");
    expect(unknown.basis).toBe("default");
    expect(unknown.evidence).toContain("Nearest mapped places: Nayara (fuel station), 47 m; Ratnadeep (supermarket shop), 90 m.");
    expect(unknown.reasoning).toContain("What is mapped nearby is listed below as context only, and does not change the answer.");

    const typed = [way(1300, { building: "house" }, square(NH163.lat, NH163.lon, 6)), ...elements().slice(1)];
    const known = analyzeProperty(null, site(typed, NH163));
    expect(known.classification).toBe("Residential");
    expect(known.evidence.join(" ")).not.toContain("Nearest mapped places");
  });
});

describe("an answer the map server cut short", () => {
  const CENTRE = { lat: 17.38843, lon: 78.42341 };
  const FOOT = square(CENTRE.lat, CENTRE.lon, 15);

  it("does not treat what is missing from it as absent", () => {
    const partial = { ...site([way(6, { building: "yes" }, FOOT)], CENTRE), incomplete: true };
    const a = analyzeProperty(null, partial);
    // Shown as the residential default, and the reader is told to try again.
    expect(a.basis).toBe("default");
    expect(a.reasoning).toContain("The map server's answer was cut short just now, so something mapped here may be missing: try again.");
    expect(a.limitations.join(" ")).toContain("cut short");
    const complete = analyzeProperty(null, site([way(6, { building: "yes" }, FOOT)], CENTRE));
    expect(complete.reasoning).not.toContain("cut short");
  });
});

describe("buildings drawn as multipolygons", () => {
  const CENTRE = { lat: 48.8566, lon: 2.3522 };

  it("join an outline split into several ways, in any order and direction", () => {
    const ring = square(CENTRE.lat, CENTRE.lon, 30);
    const rings = assembleRings([ring.slice(2, 4), ring.slice(0, 3).reverse(), ring.slice(3)]);
    expect(rings).toHaveLength(1);
    expect(pointInPolygon([CENTRE.lon, CENTRE.lat], { outer: rings[0]!, holes: [] })).toBe(true);
  });

  it("a point in the courtyard is not inside the building", () => {
    const outer = square(CENTRE.lat, CENTRE.lon, 60);
    const inner = square(CENTRE.lat, CENTRE.lon, 40);
    const polygons = relationPolygons([
      { type: "way", role: "outer", geometry: geom(outer) },
      { type: "way", role: "inner", geometry: geom(inner) },
    ]);
    expect(pointInPolygon([CENTRE.lon, CENTRE.lat], polygons[0]!)).toBe(false);
    const inTheWing = { lat: CENTRE.lat + 50 / 111_320, lon: CENTRE.lon };
    const s = site(
      [{ type: "relation", id: 77, tags: { building: "commercial", type: "multipolygon" }, members: [{ type: "way", ref: 1, role: "outer", geometry: geom(outer) }, { type: "way", ref: 2, role: "inner", geometry: geom(inner) }] }],
      inTheWing
    );
    expect(s.building).toMatchObject({ osmType: "relation", id: 77, containsPoint: true, url: "https://www.openstreetmap.org/relation/77" });
  });

  it("a building larger than the search reaches is still found through the area index", () => {
    const s = site([area(555, { building: "retail", name: "Grand Mall" })], CENTRE);
    expect(s.building).toMatchObject({ osmType: "way", id: 555, containsPoint: true });
    expect(analyzeProperty(null, s).classification).toBe("Commercial");
  });

  it("picks the smallest footprint when one building sits inside another", () => {
    const s = site([way(10, { building: "yes" }, square(CENTRE.lat, CENTRE.lon, 80)), way(11, { building: "house" }, square(CENTRE.lat, CENTRE.lon, 8))], CENTRE);
    expect(s.building?.id).toBe(11);
  });
});

describe("heights", () => {
  it("reads a mapped height in metres or feet", () => {
    expect(parseHeight("28.8")).toBe(28.8);
    expect(parseHeight("28.8 m")).toBe(28.8);
    expect(parseHeight("95 ft")).toBeCloseTo(28.96, 2);
    expect(parseHeight("tall")).toBeNull();
  });

  // Changed 28 November 2026 (owner's rule): nothing mapped means one floor, never "no height".
  it("prefers a mapped height, works one out from floors, then the type's usual height, then one floor", () => {
    expect(heightFromTags({ height: "40", "building:levels": "9" })).toEqual({ meters: 40, source: "mapped", levels: 9 });
    expect(heightFromTags({ "building:levels": "9" })).toEqual({ meters: 28.8, source: "floors", levels: 9 });
    expect(heightFromTags({ building: "office" })).toEqual({ meters: 14, source: "type", levels: null });
    expect(heightFromTags({ building: "yes" })).toEqual({ meters: 3.2, source: "assumed", levels: null });
    expect(heightFromTags({ building: "house" })).toEqual({ meters: 3.2, source: "assumed", levels: null });
  });

  it("draws the 3D view with the same heights, marking every estimate as one", async () => {
    const { estimateBuildingHeight } = await import("../../api/_lib/buildingHeight");
    // baseMeters since 2 January 2027: where a raised part starts (tests/unit/buildingParts.test.ts); nought on the ground.
    expect(estimateBuildingHeight({ building: "yes" })).toEqual({ meters: 3.2, explicit: false, baseMeters: 0 });
    expect(estimateBuildingHeight({ building: "apartments" })).toEqual({ meters: 15, explicit: false, baseMeters: 0 });
    expect(estimateBuildingHeight({ building: "yes", "building:levels": "4" })).toEqual({ meters: 12.8, explicit: true, baseMeters: 0 });
    expect(estimateBuildingHeight({ building: "yes", height: "95 ft" })).toEqual({ meters: 29, explicit: true, baseMeters: 0 });
  });
});

/*
  Added 28 November 2026, at the owner's request: when no source says what
  a building is, research further (land use within 800 m), and if that does
  not settle it, answer Residential as a default.
*/
describe("researching the building itself before the residential default", () => {
  /*
    Owner's rules, 28 November 2026: research further when nothing describes
    a building, but never answer wrong; if nothing is found, Residential.
    The research is about the building itself: businesses drawn just outside
    its wall (a ground-floor shop drawn on the road side of the outline).
  */
  const CENTRE = { lat: 17.4, lon: 78.4 };
  const FOOT = square(CENTRE.lat, CENTRE.lon, 10);
  const metresNorth = (m: number) => CENTRE.lat + m / 111_320;

  it("reads a shop drawn just outside the wall as the building's own", () => {
    const s1 = site([way(1, { building: "yes" }, FOOT), node(50, metresNorth(13), CENTRE.lon, { shop: "bakery", name: "Karachi Bakery" })], CENTRE);
    expect(s1.attached?.map((a) => a.id)).toEqual([50]);
    const a = analyzeProperty(null, s1);
    expect(a.classification).toBe("Commercial");
    expect(a.basis).toBe("attached");
    expect(a.trust).toBe("inferred");
    expect(a.confidence).toBe(65);
    expect(a.reasoning).toContain("Karachi Bakery");
  });

  it("reads one shop under a building of several floors as homes above shops", () => {
    const a = analyzeProperty(null, site([way(1, { building: "yes", "building:levels": "4" }, FOOT), node(51, metresNorth(12), CENTRE.lon, { shop: "mobile_phone" })], CENTRE));
    expect(a.classification).toBe("Mixed Use");
    expect(a.reasoning).toContain("homes above shops");
  });

  it("never gives a shop to the wrong building: one nearer another building is not this one's", () => {
    const neighbour = square(metresNorth(30), CENTRE.lon, 10);
    const s1 = site([way(1, { building: "yes" }, FOOT), way(2, { building: "yes" }, neighbour), node(52, metresNorth(17), CENTRE.lon, { shop: "tailor" })], CENTRE);
    expect(s1.attached ?? []).toEqual([]);
    expect(analyzeProperty(null, s1).basis).toBe("default");
  });

  it("ignores street furniture and anything further than 8 m from the wall", () => {
    const s1 = site([way(1, { building: "yes" }, FOOT), node(53, metresNorth(12), CENTRE.lon, { amenity: "bench" }), node(54, metresNorth(25), CENTRE.lon, { shop: "kiosk" })], CENTRE);
    expect(s1.attached ?? []).toEqual([]);
  });

  it("holds the default lower the bigger the building, since big buildings are less often homes", () => {
    expect(residentialDefault(200).confidence).toBe(30);
    expect(residentialDefault(1500).confidence).toBe(25);
    expect(residentialDefault(6000).confidence).toBe(15);
    expect(residentialDefault(20000).confidence).toBe(10);
    expect(residentialDefault(20000).note).toContain("the default is weak here");
    expect(residentialDefault(undefined).confidence).toBe(20);
  });

  it("never lets the default outrank real evidence: a typed building still reads as itself", () => {
    const a = analyzeProperty(null, site([way(1, { building: "commercial" }, FOOT), node(55, metresNorth(12), CENTRE.lon, { shop: "bakery" })], CENTRE));
    expect(a.classification).toBe("Commercial");
    expect(a.trust).toBe("verified");
  });
});

/*
  Added 30 November 2026. The owner asked for a property type everywhere on
  land again ("in some countries buildings were not digitised"), and for
  none in the sea ("how ocean will be residential"). His example: a search
  for a bar in Tepatitlán, Mexico, where no building outline is drawn, put
  the pin on the bar. MOCK: Overpass answers built here from fixtures.
*/
describe("no building drawn at the point", () => {
  const BAR = { lat: 20.81561, lon: -102.761753 };

  it("reads the bar mapped at the point when no building outline is drawn: Commercial, inferred", () => {
    const s = site([node(901, BAR.lat, BAR.lon, { amenity: "bar", name: "Bar" })], BAR);
    expect(s.building).toBeNull();
    const a = analyzeProperty(null, s, "land");
    expect(a.classification).toBe("Commercial");
    expect(a.trust).toBe("inferred");
    expect(a.confidence).toBe(60);
    expect(a.basis).toBe("point");
    expect(a.reasoning).toContain('"Bar" is mapped at this point as a bar (amenity=bar)');
    expect(a.reasoning).toContain("No building outline is drawn here");
    expect(a.links?.[0]?.url).toBe("https://www.openstreetmap.org/node/901");
  });

  it("counts a place 5 to 15 m away a little less, and one further away not at all", () => {
    const ten = site([node(902, BAR.lat + 10 / 111_320, BAR.lon, { shop: "bakery", name: "Panadería" })], BAR);
    expect(analyzeProperty(null, ten, "land")).toMatchObject({ basis: "point", confidence: 50, classification: "Commercial" });
    const thirty = site([node(903, BAR.lat + 30 / 111_320, BAR.lon, { shop: "bakery", name: "Panadería" })], BAR);
    expect(analyzeProperty(null, thirty, "land")).toMatchObject({ basis: "default", classification: "Residential", confidence: 10 });
  });

  it("still uses the land use, then the Residential default, when nothing is mapped at the point", () => {
    const fields = site([way(904, { landuse: "farmland" }, square(BAR.lat, BAR.lon, 60))], BAR);
    expect(analyzeProperty(null, fields, "land")).toMatchObject({ basis: "land", classification: "Agricultural" });
    const empty = site([], BAR);
    const a = analyzeProperty(null, empty, "land");
    expect(a).toMatchObject({ basis: "default", classification: "Residential", confidence: 10 });
    expect(a.reasoning).toContain("default, not a finding");
  });

  it("gives no type at all on water, and says why", () => {
    const sea = site([], { lat: 19.412347, lon: 59.613338 });
    const a = analyzeProperty(null, sea, "water");
    expect(a.classification).toBe("Unknown");
    expect(a.trust).toBe("unavailable");
    expect(a.confidence).toBe(0);
    expect(a.basis).toBe("water");
    expect(a.reasoning).toContain("This point is on water");
    expect(a.reasoning).not.toMatch(/residential/i);
  });

  it("says water even when the building lookup failed, since the map itself shows the sea", () => {
    expect(analyzeProperty(AREA_EVIDENCE, null, "water").basis).toBe("water");
  });

  it("lets a building mapped at the point win over water (a pier, a stilt house)", () => {
    const pier = site([way(905, { building: "house" }, square(BAR.lat, BAR.lon, 6))], BAR);
    expect(analyzeProperty(null, pier, "water")).toMatchObject({ basis: "building", classification: "Residential" });
  });

  it("goes on as on land when nobody knows whether it is water", () => {
    expect(analyzeProperty(null, site([], BAR), null).basis).toBe("default");
    expect(analyzeProperty(null, site([], BAR)).basis).toBe("default");
  });
});

/*
  Accuracy review, 30 November 2026 ("property type must be accurate: the
  Apple spec team will review this"). Points that used to fall through to
  the residential default: a road, a railway, a forest, the desert, a car
  park, a power substation, a multi-storey car park, a barn.
*/
describe("roads and railways at the point", () => {
  const P = { lat: 17.4, lon: 78.5 };
  const east = (m: number) => m / (111_320 * Math.cos((P.lat * Math.PI) / 180));
  const north = (m: number) => m / 111_320;
  /** A straight way running north-south through a point `offset` metres east of P. */
  const line = (id: number, tags: Record<string, string>, offset = 0): OverpassElement => ({
    type: "way",
    id,
    tags,
    geometry: [
      { lat: P.lat - north(60), lon: P.lon + east(offset) },
      { lat: P.lat + north(60), lon: P.lon + east(offset) },
    ],
  });

  it("finds the road the point is on, within its width of the centre line", () => {
    const s = site([line(11, { highway: "primary", name: "Tank Bund Road" }, 3)], P);
    expect(s.road?.id).toBe(11);
    expect(s.road?.distanceMeters).toBeCloseTo(3, 0);
    expect(s.road?.halfWidthMeters).toBe(7.5);
    // 10 m from a residential street's centre line is beside it, not on it.
    expect(site([line(12, { highway: "residential" }, 10)], P).road).toBeUndefined();
  });

  it("uses the mapped width or lanes when there are any, and ignores tunnels and footpaths", () => {
    expect(site([line(13, { highway: "residential", width: "20" }, 9)], P).road?.halfWidthMeters).toBe(10);
    expect(site([line(14, { highway: "secondary", lanes: "6" }, 9)], P).road?.halfWidthMeters).toBe(10.5);
    expect(site([line(15, { highway: "primary", tunnel: "yes" }, 0)], P).road).toBeUndefined();
    expect(site([line(16, { highway: "footway" }, 0)], P).road).toBeUndefined();
    expect(site([line(17, { railway: "rail" }, 1)], P).road?.id).toBe(17);
  });

  it("reads a point on a road as Transport, naming the road", () => {
    const a = analyzeProperty(AREA_EVIDENCE, site([line(11, { highway: "primary", name: "Tank Bund Road" }, 2)], P), "land");
    expect(a.classification).toBe("Transport");
    expect(a.basis).toBe("road");
    expect(a.confidence).toBe(70);
    expect(a.reasoning).toContain("Tank Bund Road, a primary road (highway=primary)");
    expect(a.links?.[0]?.url).toBe("https://www.openstreetmap.org/way/11");
  });

  it("reads a railway line as Transport", () => {
    const a = analyzeProperty(null, site([line(17, { railway: "rail" }, 1)], P));
    expect(a.classification).toBe("Transport");
    expect(a.reasoning).toContain("a railway line (railway=rail)");
  });

  it("a tap in the middle of a street is the street, not the house beside it", () => {
    // The house's wall is 6 m east of the point; the street's centre line 1 m west.
    const house = way(21, { building: "house" }, square(P.lat, P.lon + east(11), 5));
    const a = analyzeProperty(null, site([house, line(22, { highway: "residential", name: "Lane 4" }, -1)], P));
    expect(a.classification).toBe("Transport");
    expect(a.evidence.join(" ")).toContain("Nearest building: 6 m away");
  });

  it("a tap at a wall, nearer the building than the road's centre, is still the building", () => {
    const house = way(21, { building: "house" }, square(P.lat, P.lon + east(7), 5));
    const a = analyzeProperty(null, site([house, line(22, { highway: "residential" }, -1.5)], P));
    expect(a.classification).toBe("Residential");
    expect(a.basis).toBe("building");
  });

  it("a place mapped within 5 m still wins over the road it is drawn on", () => {
    const shop = node(31, P.lat, P.lon + east(2), { shop: "bakery", name: "Karachi Bakery" });
    const a = analyzeProperty(null, site([shop, line(11, { highway: "primary" }, 0)], P));
    expect(a.classification).toBe("Commercial");
    expect(a.basis).toBe("point");
  });

  it("a campus keeps its own service roads", () => {
    const campus = way(41, { amenity: "university", name: "University of Hyderabad" }, square(P.lat, P.lon, 200));
    const a = analyzeProperty(null, site([campus, line(42, { highway: "service" }, 0)], P));
    expect(a.classification).toBe("Institutional");
    expect(a.basis).toBe("land");
  });
});

describe("land that is not built on", () => {
  const P = { lat: 23.4162, lon: 25.6628 };

  it("reads woods, desert, rock and ice as Open Space, by name", () => {
    for (const [natural, kind] of [
      ["wood", "woodland"],
      ["sand", "sand"],
      ["bare_rock", "bare rock"],
      ["glacier", "glacier"],
      ["wetland", "wetland"],
    ]) {
      const a = analyzeProperty(null, site([way(51, { natural: natural! }, square(P.lat, P.lon, 50))], P));
      expect(a.classification).toBe("Open Space");
      expect(a.reasoning).toContain(kind!);
    }
  });

  it("asks the server for natural land outlines, by value, never coastlines", () => {
    const q = buildPropertySiteQuery(P.lat, P.lon);
    expect(q).toMatch(/way\(around:150,[^)]*\)\[natural~"\^\(wood\|/);
    expect(q).not.toContain("coastline");
    expect(q).toMatch(/way\(around:25,[^)]*\)\[highway~/);
  });

  it("a zone mapped as homes beats the woods drawn inside it", () => {
    const a = analyzeProperty(null, site([way(52, { natural: "wood" }, square(P.lat, P.lon, 30)), way(53, { landuse: "residential" }, square(P.lat, P.lon, 200))], P));
    expect(a.classification).toBe("Residential");
  });

  it("reads open country, with nothing built mapped or drawn around it, as Open Space, not Residential", () => {
    const a = analyzeProperty(null, site([], P), "open");
    expect(a.classification).toBe("Open Space");
    expect(a.basis).toBe("open");
    expect(a.confidence).toBe(45);
    expect(a.reasoning).toContain("not a home");
  });

  it("keeps the residential default where the map draws streets or buildings around the point", () => {
    const a = analyzeProperty(null, site([], P), "land");
    expect(a.classification).toBe("Residential");
    expect(a.basis).toBe("default");
  });

  it("does not call it open land when a building or a business is mapped nearby, or the answer was cut short", () => {
    const shed = way(54, { building: "yes" }, square(P.lat + 60 / 111_320, P.lon, 4));
    expect(analyzeProperty(null, site([shed], P), "open").classification).toBe("Residential");
    const kiosk = node(55, P.lat + 50 / 111_320, P.lon, { shop: "kiosk" });
    expect(analyzeProperty(null, site([kiosk], P), "open").classification).toBe("Residential");
    expect(analyzeProperty(null, { ...site([], P), incomplete: true }, "open").classification).toBe("Residential");
  });
});

describe("uses the map spells out, that used to fall to the default", () => {
  const P = { lat: 17.4, lon: 78.5 };
  it("reads a car park, a substation, a quarry and a stadium by what they are", () => {
    const read = (tags: Record<string, string>) => analyzeProperty(null, site([way(61, tags, square(P.lat, P.lon, 40))], P)).classification;
    expect(read({ amenity: "parking" })).toBe("Transport");
    expect(read({ power: "substation" })).toBe("Industrial");
    expect(read({ landuse: "quarry" })).toBe("Industrial");
    expect(read({ leisure: "stadium" })).toBe("Commercial");
    expect(read({ landuse: "brownfield" })).toBe("Open Space");
    expect(read({ landuse: "construction", construction: "residential" })).toBe("Residential");
  });

  it("reads a multi-storey car park, a barn and a greenhouse from the building's own type", () => {
    const read = (tags: Record<string, string>) => analyzeProperty(null, site([way(62, tags, square(P.lat, P.lon, 10))], P));
    expect(read({ building: "parking" }).classification).toBe("Transport");
    expect(read({ building: "barn" }).classification).toBe("Agricultural");
    expect(read({ building: "greenhouse" }).classification).toBe("Agricultural");
    expect(read({ building: "parking" }).trust).toBe("verified");
  });

  it("water inside a hotel's own grounds is the hotel's pool, not the sea", () => {
    const hotel = way(63, { tourism: "hotel", name: "Taj Krishna" }, square(P.lat, P.lon, 80));
    const pool = analyzeProperty(null, site([hotel], P), "water");
    expect(pool.classification).toBe("Commercial");
    expect(pool.basis).toBe("land");
    // The sea, with no grounds around it, has no property type.
    expect(analyzeProperty(null, site([], P), "water").basis).toBe("water");
  });
});
