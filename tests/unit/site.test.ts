import { describe, expect, it } from "vitest";
import { buildSiteQuery, classify, groupRoads, latestDateIn, mayBeFinished } from "../../api/_routes/site";
import type { OverpassElement } from "../../api/_lib/overpass";
import {
  approvalPortals,
  bhuvanUrl,
  constructionPortals,
  coverageNote,
  globalPortals,
  portalGroups,
  statePortals,
} from "../../src/features/site/portals";
import { WORLD_PORTALS, worldPortals } from "../../src/features/site/worldPortals";

/**
 * Two things in this feature fail quietly rather than loudly, and these are
 * the tests for both.
 *
 * The Overpass query either asks for the right tags or it returns an empty
 * list, and an empty list looks exactly like "nothing is being built here" -
 * which is a wrong answer someone might act on. So the query text is asserted
 * tag by tag.
 *
 * The portal directory either matches a state or silently falls through to the
 * national links, which looks like a design decision rather than a bug. So the
 * matching is tested against the spellings geocoders actually return.
 */

function way(id: number, tags: Record<string, string>): OverpassElement {
  return { type: "way", id, tags, center: { lat: 17.4, lon: 78.4 } };
}

describe("the Overpass query", () => {
  const q = buildSiteQuery(17.385, 78.4867, 600);

  it("asks for every tag that carries development status", () => {
    // Each of these is a separate real-world way of recording the same thing,
    // and dropping any one of them loses a whole category of site.
    expect(q).toContain('way["highway"="construction"]');
    expect(q).toContain('way["proposed:highway"]');
    expect(q).toContain('way["building"="construction"]');
    expect(q).toContain('relation["building"="construction"]');
    expect(q).toContain('way["landuse"~"^(construction|brownfield|greenfield)$"]');
    expect(q).toContain('relation["landuse"~"^(construction|brownfield|greenfield)$"]');
  });

  it("asks for named roads", () => {
    expect(q).toContain('way["highway"]["name"]');
  });

  it("anchors every clause to the same point and radius", () => {
    const around = q.match(/\(around:600,17\.385,78\.4867\)/g) ?? [];
    // Eight clauses (railways under construction joined in November 2026),
    // one `around` each. If a future edit adds a clause without the anchor,
    // Overpass would happily query the whole planet.
    expect(around.length).toBe(8);
  });

  it("asks for tags and a centre point, not full geometry", () => {
    // Geometry would multiply the payload for a panel that only lists things.
    expect(q).toContain("out tags center");
    expect(q).not.toContain("out geom");
  });

  /*
    The bug this guards against is silent, and it is the worst kind this
    feature could have.

    Overpass applies an output cap to the whole result set, ordered by element
    id rather than by the order the clauses were written. Road segments
    outnumber construction sites heavily in any built-up area, and one street
    is routinely a dozen ways, so a single shared cap lets roads crowd the
    construction records out entirely. The panel would then report "0 under
    construction" for a street with three tower cranes on it - not because it
    found nothing, but because the answer was truncated.

    Development therefore gets its own `out` with its own budget.
  */
  it("gives development records their own output budget, so roads cannot crowd them out", () => {
    // Development prints with `out meta` (it carries the last-edited time the
    // panel shows); roads print with `out tags`. Two statements, two budgets.
    const outs = q.match(/out (tags|meta) center \d+;/g) ?? [];
    expect(outs).toEqual(["out meta center 250;", "out tags center 600;"]);

    // Development is collected and printed before the roads clause is reached.
    const devOut = q.indexOf("out meta center 250;");
    const roadsClause = q.indexOf('way["highway"]["name"]');
    expect(devOut).toBeGreaterThan(q.indexOf('way["building"="construction"]'));
    expect(roadsClause).toBeGreaterThan(devOut);
  });
});

describe("the wider construction-only search", () => {
  it("asks for the same development tags and no roads", async () => {
    const { buildConstructionQuery } = await import("../../api/_routes/site");
    const wide = buildConstructionQuery(17.385, 78.4867, 5000);
    for (const clause of [
      'way["highway"="construction"]',
      'way["building"="construction"]',
      'way["landuse"="construction"]',
      'way["landuse"="brownfield"]',
      'way["landuse"="greenfield"]',
      'way["proposed:highway"]',
    ]) {
      expect(wide).toContain(`${clause}(around:5000,17.385,78.4867)`);
    }
    expect(wide).not.toContain('["name"]');
    // Plain equality, not a regular expression: faster over a circle this size.
    expect(wide).not.toContain("~");
    expect(wide).toContain("out meta center 150;");
    expect(wide).not.toContain("out geom");
  });
});

describe("classifying what came back", () => {
  it("keeps when a record was last edited, so the panel can say how current it is", () => {
    const f = classify({ type: "way", id: 9, tags: { building: "construction" }, timestamp: "2026-10-02T08:15:00Z" });
    expect(f?.updatedAt).toBe("2026-10-02T08:15:00Z");
  });

  it("reads the class a road under construction will become", () => {
    const f = classify(way(1, { highway: "construction", construction: "motorway", name: "Outer Ring Road" }));
    expect(f?.kind).toBe("road-works");
    // The difference between "a road is being built" and "a motorway is being
    // built" is the whole value of this tag.
    expect(f?.becoming).toBe("motorway");
    expect(f?.name).toBe("Outer Ring Road");
  });

  it("separates work happening from land merely scheduled for it", () => {
    expect(classify(way(2, { landuse: "construction" }))?.kind).toBe("construction-area");
    expect(classify(way(3, { landuse: "brownfield" }))?.kind).toBe("brownfield");
    expect(classify(way(4, { landuse: "greenfield" }))?.kind).toBe("greenfield");
    expect(classify(way(5, { "proposed:highway": "primary" }))?.kind).toBe("road-proposed");
  });

  it("ignores anything that is not a development record", () => {
    expect(classify(way(6, { highway: "residential", name: "Tank Bund Road" }))).toBeNull();
    expect(classify(way(7, { building: "yes" }))).toBeNull();
  });
});

describe("grouping ways into roads", () => {
  it("collapses the many ways of one street into a single road", () => {
    // A street split at every junction is the normal case in OSM, not the
    // exception. Listing the raw ways would show this road four times.
    const roads = groupRoads([
      way(1, { highway: "residential", name: "Necklace Road" }),
      way(2, { highway: "residential", name: "Necklace Road" }),
      way(3, { highway: "residential", name: "Necklace Road", surface: "asphalt" }),
      way(4, { highway: "residential", name: "Necklace Road", lanes: "2" }),
    ]);
    expect(roads).toHaveLength(1);
    expect(roads[0]!.segments).toBe(4);
    // Detail is picked up from whichever segment happens to carry it.
    expect(roads[0]!.surface).toBe("asphalt");
    expect(roads[0]!.lanes).toBe("2");
  });

  it("orders roads by how significant they are, then alphabetically", () => {
    const roads = groupRoads([
      way(1, { highway: "residential", name: "Zebra Lane" }),
      way(2, { highway: "primary", name: "Bank Street" }),
      way(3, { highway: "residential", name: "Apple Lane" }),
      way(4, { highway: "motorway", name: "NH 44" }),
    ]);
    expect(roads.map((r) => r.name)).toEqual(["NH 44", "Bank Street", "Apple Lane", "Zebra Lane"]);
  });

  it("leaves out service roads, paths and unnamed ways", () => {
    // In a dense area these outnumber real streets several to one, and nobody
    // asking "what roads are here" means the parking aisle behind a shop.
    const roads = groupRoads([
      way(1, { highway: "service", name: "Parking aisle" }),
      way(2, { highway: "footway", name: "Shortcut" }),
      way(3, { highway: "residential" }),
      way(4, { highway: "construction", name: "Future Road" }),
      way(5, { highway: "residential", name: "Real Street" }),
    ]);
    expect(roads.map((r) => r.name)).toEqual(["Real Street"]);
  });
});

describe("the portal directory", () => {
  it("matches a state however the geocoder spells it", () => {
    expect(statePortals("Telangana").length).toBeGreaterThan(0);
    expect(statePortals("telangana").length).toBeGreaterThan(0);
    // Nominatim often returns the state inside a longer string.
    expect(statePortals("National Capital Territory of Delhi").length).toBeGreaterThan(0);
  });

  it("returns nothing rather than a guess for a state it has not checked", () => {
    // The alternative is inventing a URL from a pattern, which produces a
    // government link that 404s - worse than no link at all.
    expect(statePortals("Nagaland")).toEqual([]);
    expect(statePortals(undefined)).toEqual([]);
  });

  it("points Telangana at Bhu Bharati, not the retired Dharani portal", () => {
    const urls = statePortals("Telangana").map((p) => p.url);
    expect(urls.some((u) => u.includes("bhubharati"))).toBe(true);
    expect(urls.some((u) => u.includes("dharani"))).toBe(false);
  });

  it("gives Bhuvan a bounding box, because it does not accept a point", () => {
    const url = bhuvanUrl(17.385, 78.4867, 0.004);
    // l/b/r/t are west, south, east, north. Getting the order wrong opens the
    // viewer somewhere else entirely, and it fails silently.
    expect(url).toContain("l=78.482700");
    expect(url).toContain("r=78.490700");
    expect(url).toContain("b=17.381000");
    expect(url).toContain("t=17.389000");
  });

  it("builds global viewer links in each provider's own parameter order", () => {
    const byLabel = new Map(globalPortals(17.385, 78.4867, 16).map((p) => [p.label, p.url]));
    // Google requires api=1 and a percent-encoded comma.
    expect(byLabel.get("Google Maps")).toContain("api=1");
    expect(byLabel.get("Google Maps")).toContain("%2C");
    // Street View is Google's documented map_action=pano, at the nearest panorama to `viewpoint`.
    expect(byLabel.get("Google Street View")).toBe(
      "https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=17.385000%2C78.486700"
    );
    // Apple's unified Maps URLs: /place with a coordinate pin, /look-around for street level.
    expect(byLabel.get("Apple Maps")).toBe("https://maps.apple.com/place?coordinate=17.385000%2C78.486700&map=satellite");
    expect(byLabel.get("Apple Look Around")).toBe("https://maps.apple.com/look-around?coordinate=17.385000%2C78.486700");
    // Bing separates the pair with a tilde, not a comma.
    expect(byLabel.get("Bing Maps")).toContain("cp=17.385000~78.486700");
  });

  it("never sends someone looking for a site plan to the bare OpenStreetMap website", () => {
    // Reported 30 November 2026: a site plans link opened OpenStreetMap, which
    // showed a map and nothing about the plot. The data is still credited where
    // it is shown; it is no longer offered as a place to find plans.
    for (const [code, state] of [
      ["IN", "Telangana"],
      ["GB", "England"],
      ["FR", "Île-de-France"],
      ["KE", "Nairobi"],
      [undefined, undefined],
    ] as const) {
      for (const group of portalGroups(17.385, 78.4867, code, state)) {
        for (const p of group.portals) expect(p.url).not.toMatch(/openstreetmap\.org/);
      }
    }
  });

  it("points Telangana's construction search at the RERA search form itself", () => {
    const rera = constructionPortals("Telangana").find((p) => p.label === "TG-RERA project search");
    expect(rera?.url).toBe("https://rerait.telangana.gov.in/SearchList/Search");
  });

  it("shows Indian record portals only in India", () => {
    const inIndia = portalGroups(17.385, 78.4867, "IN", "Telangana");
    expect(inIndia.some((g) => g.title.includes("National (India)"))).toBe(true);

    // A directory of Indian revenue portals is noise to someone in Berlin.
    const elsewhere = portalGroups(52.52, 13.405, "DE", "Berlin");
    expect(elsewhere.some((g) => g.title.includes("India"))).toBe(false);
    expect(elsewhere.some((g) => g.title === "Satellite and street-level views")).toBe(true);
  });

  it("never lists a portal without a URL or an explanation", () => {
    // Every row in this directory is asking someone to leave the app. A row
    // with no note is a row that cannot say why.
    for (const group of portalGroups(17.385, 78.4867, "IN", "Maharashtra")) {
      for (const p of group.portals) {
        expect(p.url).toMatch(/^https?:\/\//);
        expect(p.note.length).toBeGreaterThan(10);
      }
    }
  });
});

describe("the worldwide directory", () => {
  /*
    Added 30 November 2026: "not only hyderabad it need to work at every
    location overall world", ahead of testing by map-data teams at real places.
  */
  it("lists only secure, explained links for every country it knows", () => {
    for (const [code, entry] of Object.entries(WORLD_PORTALS)) {
      const all = [...entry.portals, ...(entry.regions ?? []).flatMap((r) => r.portals)];
      expect(all.length, code).toBeGreaterThan(0);
      for (const p of all) {
        expect(p.url, `${code} ${p.label}`).toMatch(/^https:\/\//);
        expect(p.note.length, `${code} ${p.label}`).toBeGreaterThan(20);
        expect(["approvals", "records", "plans"]).toContain(p.kind);
      }
    }
  });

  it("matches a UK nation, so England and Scotland get their own registers", () => {
    const england = worldPortals("GB", "England").map((p) => p.url);
    const scotland = worldPortals("gb", "Scotland").map((p) => p.url);
    expect(england).toContain("https://www.planning.data.gov.uk/map/");
    expect(england).toContain("https://www.gov.uk/search-register-planning-decisions");
    expect(scotland).toEqual(["https://scotlis.ros.gov.uk/"]);
    // England's planning register is not Scotland's.
    expect(scotland).not.toContain("https://www.gov.uk/search-register-planning-decisions");
  });

  it("matches regions on whole words, so Victoria is not found inside another name", () => {
    expect(worldPortals("AU", "Victoria").length).toBe(1);
    expect(worldPortals("AU", "New South Wales").length).toBe(1);
    expect(worldPortals("AU", "Queensland")).toEqual([]);
  });

  it("groups a country's portals with approvals first, and the global views last", () => {
    const titles = portalGroups(51.507, -0.128, "GB", "England", "United Kingdom").map((g) => g.title);
    expect(titles).toEqual(["Construction projects and approvals", "England records and plans", "Satellite and street-level views"]);
    const paris = portalGroups(48.8566, 2.3522, "FR", "Île-de-France", "France").map((g) => g.title);
    expect(paris).toEqual(["France records and plans", "Satellite and street-level views"]);
  });

  it("gives a country it does not know only the global views, and says so plainly", () => {
    const groups = portalGroups(-1.286, 36.817, "KE", "Nairobi", "Kenya");
    expect(groups.map((g) => g.title)).toEqual(["Satellite and street-level views"]);
    expect(coverageNote("KE", "Nairobi", "Kenya")).toMatch(/No official land records or planning portal for Kenya has been checked/);
  });

  it("explains an empty list in the open ocean, where there is no country", () => {
    expect(portalGroups(0, -150, undefined, undefined).map((g) => g.title)).toEqual(["Satellite and street-level views"]);
    expect(coverageNote(undefined, undefined)).toMatch(/No country could be identified/);
  });

  it("names the covered regions when a country is known only in part", () => {
    expect(coverageNote("AU", "Queensland", "Australia")).toMatch(/New South Wales and Victoria only, not yet for Queensland/);
    expect(coverageNote("AU", "Victoria", "Australia")).toBeNull();
    expect(coverageNote("IN", "Nagaland", "India")).toBeNull();
  });

  it("offers the right official checks for a construction record", () => {
    expect(approvalPortals("IN", "Telangana").map((p) => p.label)).toEqual(["TG-RERA project search", "BuildNow building permissions"]);
    expect(approvalPortals("GB", "England").map((p) => p.label)).toEqual(["Council planning register (GOV.UK)"]);
    expect(approvalPortals("PL", "Mazowieckie").map((p) => p.label)).toEqual(["Building permit register (GUNB RWDZ)"]);
    // France has no national permit search, so nothing is invented.
    expect(approvalPortals("FR", "Île-de-France")).toEqual([]);
    expect(approvalPortals(undefined, undefined)).toEqual([]);
  });
});

describe("records that may describe finished work", () => {
  const now = new Date("2026-11-26T12:00:00Z");

  it("reads OSM dates as the last day they can mean", () => {
    expect(latestDateIn("2025")?.toISOString().slice(0, 10)).toBe("2025-12-31");
    expect(latestDateIn("2025-02")?.toISOString().slice(0, 10)).toBe("2025-02-28");
    expect(latestDateIn("~2027-06-15")?.toISOString().slice(0, 10)).toBe("2027-06-15");
    expect(latestDateIn("soon")).toBeNull();
  });

  it("flags work whose end date has passed, or that nobody has updated for three years", () => {
    expect(mayBeFinished({ kind: "road-works", endDate: "2024-03" }, now)).toContain("2024-03");
    expect(mayBeFinished({ kind: "building-site", updatedAt: "2021-01-01T00:00:00Z" }, now)).toContain("2021");
    expect(mayBeFinished({ kind: "building-site", updatedAt: "2025-01-01T00:00:00Z" }, now)).toBeUndefined();
    // A future end date means someone has looked at it recently enough.
    expect(mayBeFinished({ kind: "rail-works", endDate: "2028", updatedAt: "2019-01-01T00:00:00Z" }, now)).toBeUndefined();
  });

  it("never flags land statuses that can genuinely last for years", () => {
    expect(mayBeFinished({ kind: "brownfield", updatedAt: "2010-01-01T00:00:00Z" }, now)).toBeUndefined();
    expect(mayBeFinished({ kind: "road-proposed", endDate: "2012" }, now)).toBeUndefined();
  });

  it("asks for railways and metro lines under construction, in both searches", async () => {
    const { buildConstructionQuery } = await import("../../api/_routes/site");
    expect(buildSiteQuery(17.385, 78.4867, 600)).toContain('way["railway"="construction"](around:600,17.385,78.4867)');
    expect(buildConstructionQuery(17.385, 78.4867, 2000)).toContain('way["railway"="construction"](around:2000,17.385,78.4867)');
    expect(classify(way(8, { railway: "construction", construction: "light_rail" }))?.kind).toBe("rail-works");
  });
});

describe("Telangana approvals", () => {
  it("links the current building permission system and the RERA register", async () => {
    const { constructionPortals } = await import("../../src/features/site/portals");
    const urls = constructionPortals("Telangana").map((p) => p.url);
    expect(urls).toContain("https://buildnow.telangana.gov.in/");
    // The register's public search form (opened 30 November 2026), rather
    // than its home page, so the visitor lands where the search happens.
    expect(urls).toContain("https://rerait.telangana.gov.in/SearchList/Search");
  });
});

