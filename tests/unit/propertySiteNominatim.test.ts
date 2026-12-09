import { describe, expect, it } from "vitest";
import { elementsFromNominatim, siteFromNominatimPlace, NOMINATIM_SITE_SOURCE } from "../../api/_lib/propertySiteNominatim";
import type { NominatimPlace } from "../../api/_lib/nominatim";
import { analyzeProperty } from "../../src/features/property/propertyAnalyzer";

/**
 * Reported 9 December 2026: Property Intelligence was not working. Every
 * public Overpass server had been refusing or timing out on this app's
 * server since 7 December, so the building at a point could not be read.
 * The backup reads it from Nominatim, which was answering, and runs it
 * through the same rules as an Overpass answer.
 *
 * The shapes below are Nominatim's jsonv2 reverse answers (extratags,
 * polygon_geojson), trimmed: the same tower the property route's own tests
 * use, Wave Rock Tower 2.3 in Hyderabad.
 */

const AT = "2026-12-09T09:00:00.000Z";
const INSIDE = { lat: 17.419687, lon: 78.347545 };
const TOWER: [number, number][] = [
  [78.347406, 17.419826],
  [78.347002, 17.419193],
  [78.347297, 17.419019],
  [78.347726, 17.419642],
  [78.347406, 17.419826],
];

const building = (over: Partial<NominatimPlace> = {}): NominatimPlace => ({
  osm_type: "way",
  osm_id: 630847222,
  lat: "17.4194",
  lon: "78.3473",
  display_name: "Wave Rock Tower 2.3, Nanakramguda, Hyderabad",
  name: "Wave Rock Tower 2.3",
  category: "building",
  type: "office",
  extratags: { "building:levels": "9" },
  geojson: { type: "Polygon", coordinates: [TOWER] },
  ...over,
});

describe("elementsFromNominatim", () => {
  it("turns the object's main tag, name and other tags back into OpenStreetMap tags, with its outline", () => {
    const [el] = elementsFromNominatim(building());
    expect(el).toMatchObject({ type: "way", id: 630847222, tags: { building: "office", name: "Wave Rock Tower 2.3", "building:levels": "9" } });
    expect(el!.geometry).toHaveLength(5);
    expect(el!.geometry![0]).toEqual({ lat: 17.419826, lon: 78.347406 });
  });

  it("keeps a multipolygon as a relation, holes included", () => {
    const hole: [number, number][] = [
      [78.3473, 17.4195],
      [78.34735, 17.4195],
      [78.34735, 17.41955],
      [78.3473, 17.4195],
    ];
    const [el] = elementsFromNominatim(building({ osm_type: "relation", geojson: { type: "MultiPolygon", coordinates: [[TOWER, hole]] } }));
    expect(el!.type).toBe("relation");
    expect(el!.members!.map((m) => m.role)).toEqual(["outer", "inner"]);
  });

  it("leaves out an object with no identity, or an area with no outline to test the point against", () => {
    expect(elementsFromNominatim(building({ osm_type: undefined }))).toEqual([]);
    expect(elementsFromNominatim(building({ geojson: { type: "Point", coordinates: [78.3473, 17.4194] } }))).toEqual([]);
  });
});

describe("siteFromNominatimPlace", () => {
  it("finds the building the point is inside, marked as a backup reading that may be missing things", () => {
    const site = siteFromNominatimPlace(building(), INSIDE, AT)!;
    expect(site.building).toMatchObject({ id: 630847222, containsPoint: true, distanceMeters: 0 });
    expect(site.building!.footprintM2).toBeGreaterThan(1000);
    expect(site.building!.tags).toEqual({ building: "office", "building:levels": "9", name: "Wave Rock Tower 2.3" });
    expect(site.fallback).toBe("nominatim");
    expect(site.incomplete).toBe(true);
    expect(site.source).toBe(NOMINATIM_SITE_SOURCE);
    expect(site.dataAsOf).toBeNull();
    expect(site.fetchedAt).toBe(AT);
    // One object says nothing about how many buildings stand around.
    expect(site.buildingsNearby).toBeUndefined();
  });

  it("does not hand the point a building it is not in or beside", () => {
    // About 120 m north of the tower: Nominatim answered with the nearest addressed building.
    expect(siteFromNominatimPlace(building(), { lat: 17.4208, lon: 78.3474 }, AT)).toBeNull();
  });

  it("reads a campus or site the point is inside as the land it stands on", () => {
    const campus = building({
      osm_id: 98765,
      name: "Care Hospital",
      category: "amenity",
      type: "hospital",
      extratags: {},
    });
    const site = siteFromNominatimPlace(campus, INSIDE, AT)!;
    expect(site.building).toBeNull();
    expect(site.areas[0]).toMatchObject({ id: 98765, tags: { amenity: "hospital", name: "Care Hospital" } });
  });

  it("keeps a nearby shop as context only, with its distance", () => {
    const shop: NominatimPlace = {
      osm_type: "node",
      osm_id: 4455,
      lat: "17.41975",
      lon: "78.34760",
      display_name: "Ratnadeep, Nanakramguda",
      name: "Ratnadeep",
      category: "shop",
      type: "supermarket",
      extratags: {},
      geojson: { type: "Point", coordinates: [78.3476, 17.41975] },
    };
    const site = siteFromNominatimPlace(shop, INSIDE, AT)!;
    expect(site.building).toBeNull();
    expect(site.nearby?.[0]).toMatchObject({ id: 4455, tags: { shop: "supermarket", name: "Ratnadeep" } });
    expect(site.nearby?.[0]!.distanceMeters).toBeGreaterThan(0);
  });

  it("gives nothing when Nominatim found nothing the classifier can use", () => {
    expect(siteFromNominatimPlace(null, INSIDE, AT)).toBeNull();
    const housePoint: NominatimPlace = { osm_type: "node", osm_id: 1, lat: "17.4197", lon: "78.3475", display_name: "12", category: "place", type: "house" };
    expect(siteFromNominatimPlace(housePoint, INSIDE, AT)).toBeNull();
  });
});

describe("the property classification from a backup reading", () => {
  it("classifies the building from its own mapped type, and says where the reading came from and what it cannot see", () => {
    const analysis = analyzeProperty(null, siteFromNominatimPlace(building(), INSIDE, AT), "land");
    expect(analysis.classification).toBe("Commercial");
    expect(analysis.trust).not.toBe("unavailable");
    expect(analysis.sources).toEqual(["OpenStreetMap / Nominatim (backup while Overpass is down)"]);
    expect(analysis.limitations.join(" ")).toMatch(/Read from Nominatim because every Overpass server was down/);
  });
});
