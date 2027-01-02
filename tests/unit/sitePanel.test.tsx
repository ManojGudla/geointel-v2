import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, waitFor, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useLocationStore } from "../../src/stores/locationStore";
import type { SiteResult } from "../../src/services/site";

/**
 * The one claim this panel must never make.
 *
 * It shows two things side by side: real data from OpenStreetMap, and links to
 * government portals that hold records the app cannot read. Somebody deciding
 * whether to buy a plot is exactly the wrong person to let assume the second
 * half is as authoritative as the first, so the panel carries an explicit
 * paragraph saying the links are a handoff and open at the portal's front door
 * rather than at their parcel.
 *
 * That paragraph is not decoration and it is the easiest thing in the file for
 * a future edit to quietly drop, so it is pinned here. The rest of these tests
 * cover the same principle: the Overpass half failing must never look like
 * "nothing is being built", and the links half must survive that failure.
 */

const fetchSite = vi.hoisted(() => vi.fn());
const fetchConstructionNearby = vi.hoisted(() => vi.fn());
const fetchSatellitePasses = vi.hoisted(() => vi.fn());
vi.mock("../../src/services/site", () => ({ fetchSite, fetchConstructionNearby, WIDE_SEARCH_STEPS: [2000, 5000] }));
vi.mock("../../src/services/satellite", () => ({ fetchSatellitePasses }));
const fetchSiteNews = vi.hoisted(() => vi.fn());
vi.mock("../../src/services/intel", () => ({ fetchSiteNews, fetchNews: vi.fn() }));

const RESULT: SiteResult = {
  roads: [
    { name: "Tank Bund Road", kind: "primary", segments: 6, lanes: "4" },
    { name: "Necklace Road", kind: "residential", segments: 3, surface: "asphalt" },
  ],
  features: [
    { kind: "road-works", name: "Metro Corridor II", becoming: "primary", osm: "way/1" },
    { kind: "brownfield", name: null, osm: "way/2" },
  ],
  counts: { roads: 2, underConstruction: 1, awaitingDevelopment: 1 },
  radiusMeters: 600,
};

function setLocation() {
  useLocationStore.setState({
    selectedLocation: {
      lat: 17.385,
      lon: 78.4867,
      displayName: "Hyderabad, Telangana, India",
      name: "Hyderabad",
      address: { city: "Hyderabad", state: "Telangana", country: "India", countryCode: "IN" },
      source: "OpenStreetMap / Nominatim",
    },
  });
}

async function renderPanel() {
  const { SitePanel } = await import("../../src/features/site/SitePanel");
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <SitePanel />
    </QueryClientProvider>
  );
}

beforeEach(() => {
  fetchSite.mockReset();
  fetchConstructionNearby.mockReset();
  fetchSatellitePasses.mockReset();
  // A pending catalogue by default, so tests about other parts of the panel are not affected by it.
  fetchSatellitePasses.mockReturnValue(new Promise(() => {}));
  fetchSiteNews.mockReset();
  fetchSiteNews.mockReturnValue(new Promise(() => {}));
  useLocationStore.setState({ selectedLocation: null });
});
afterEach(cleanup);

describe("the site panel", () => {
  it("says plainly that the record links are a handoff, not a plot lookup", async () => {
    setLocation();
    fetchSite.mockResolvedValue(RESULT);
    await renderPanel();

    const caution = document.querySelector(".site__caution")?.textContent ?? "";
    expect(caution).toMatch(/not in any free map dataset/i);
    expect(caution).toMatch(/front door/i);
  });

  it("shows the roads and the construction it was given", async () => {
    setLocation();
    fetchSite.mockResolvedValue(RESULT);
    await renderPanel();

    await waitFor(() => expect(screen.getByText("Tank Bund Road")).toBeTruthy());
    expect(screen.getByText("Necklace Road")).toBeTruthy();
    expect(screen.getByText("Metro Corridor II")).toBeTruthy();
    // A road under construction should say what it will become; that tag is
    // the difference between "a road" and "a primary road".
    expect(document.body.textContent).toContain("will be a primary");
  });

  it("keeps the record links working when OpenStreetMap is down", async () => {
    // The two halves are independent on purpose. Someone who came for the land
    // records portal must not be blocked by an unrelated Overpass outage.
    setLocation();
    fetchSite.mockRejectedValue(new Error("overpass unreachable"));
    await renderPanel();

    await waitFor(() => expect(screen.getByText(/Bhu Bharati land records/i)).toBeTruthy());
    expect(screen.getByText(/Bhuvan \(ISRO\)/i)).toBeTruthy();
  });

  it("offers the state's own portals when it knows them", async () => {
    setLocation();
    fetchSite.mockResolvedValue(RESULT);
    await renderPanel();

    expect(screen.getByText(/Telangana records and plans/i)).toBeTruthy();
    // Telangana's Dharani was replaced by Bhu Bharati in 2025; linking the old
    // one would send people to a portal that no longer serves this.
    const links = [...document.querySelectorAll<HTMLAnchorElement>("a.site__portal")].map((a) => a.href);
    expect(links.some((h) => h.includes("bhubharati.telangana.gov.in"))).toBe(true);
  });

  it("opens every record link in a new tab, safely", async () => {
    setLocation();
    fetchSite.mockResolvedValue(RESULT);
    await renderPanel();

    for (const a of document.querySelectorAll<HTMLAnchorElement>("a.site__portal")) {
      expect(a.target).toBe("_blank");
      // Without noopener a government portal could reach back into this tab.
      expect(a.rel).toContain("noopener");
    }
  });

  it("asks for nothing until a place is chosen", async () => {
    await renderPanel();
    expect(fetchSite).not.toHaveBeenCalled();
  });
});

describe("construction records in the site panel", () => {
  const NEAR = { kind: "building-site" as const, name: "Tower B", osm: "way/11", lat: 17.3852, lon: 78.4869, updatedAt: "2026-10-02T08:15:00Z" };
  const FAR = { kind: "construction-area" as const, name: "Flyover works", osm: "way/12", lat: 17.39, lon: 78.49 };

  it("lists them nearest first, with a distance and when each was last updated", async () => {
    setLocation();
    fetchSite.mockResolvedValue({ ...RESULT, features: [FAR, NEAR], fetchedAt: new Date().toISOString() });
    await renderPanel();
    await waitFor(() => expect(screen.getByText("Tower B")).toBeTruthy());
    const names = [...document.querySelectorAll(".site__feature-name")].map((n) => n.textContent);
    expect(names).toEqual(["Tower B", "Flyover works"]);
    expect(document.body.textContent).toMatch(/m away · updated on the map Oct 2026/);
    expect(document.body.textContent).toMatch(/fetched today at/);
    // Says what it is not, so nobody reads a volunteer map as an official status.
    expect(document.body.textContent).toMatch(/not an official construction status/i);
  });

  /*
    Changed 30 November 2026. The owner tapped a record, was sent to its
    OpenStreetMap page and found "nothing info". A tap now opens the record's
    details in the app, with the official places to check it; the map entry is
    kept only as a small, labelled link inside. MOCK data (rendered in jsdom).
  */
  it("opens a record's details in the app when it is tapped, with the official places to check it", async () => {
    setLocation();
    fetchSite.mockResolvedValue({ ...RESULT, features: [NEAR] });
    await renderPanel();
    await waitFor(() => expect(screen.getByText("Tower B")).toBeTruthy());

    const row = screen.getByRole("button", { name: /Tower B/ });
    expect(row.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(row);
    expect(row.getAttribute("aria-expanded")).toBe("true");

    const details = document.getElementById(row.getAttribute("aria-controls")!)!;
    expect(details.textContent).toMatch(/Building under construction/);
    expect(details.textContent).toMatch(/Last updated on the map\s*Oct 2026/);
    // The official checks for Telangana, inside the record itself.
    const checks = [...details.querySelectorAll<HTMLAnchorElement>("a.site__portal")].map((a) => a.href);
    expect(checks).toEqual(["https://rerait.telangana.gov.in/SearchList/Search", "https://buildnow.telangana.gov.in/"]);
    // The volunteer map entry is still there, small and labelled for what it is.
    const entry = screen.getByRole("link", { name: /volunteer map entry for Tower B/i });
    expect(entry.getAttribute("href")).toBe("https://www.openstreetmap.org/way/11");
    expect(entry.getAttribute("target")).toBe("_blank");
    expect(details.textContent).toMatch(/not an official status/);
  });

  it("moves the map to the site, and lowers the phone sheet, from inside the details", async () => {
    const { useMapStore } = await import("../../src/stores/mapStore");
    const { useSheetCommandStore } = await import("../../src/features/shell/sheetCommandStore");
    const lower = vi.spyOn(useSheetCommandStore.getState(), "requestLower");
    setLocation();
    fetchSite.mockResolvedValue({ ...RESULT, features: [NEAR] });
    await renderPanel();
    await waitFor(() => expect(screen.getByText("Tower B")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: /Tower B/ }));
    fireEvent.click(screen.getByRole("button", { name: "Show it on the map" }));
    expect(useMapStore.getState().cameraRequest?.center).toEqual([78.4869, 17.3852]);
    expect(lower).toHaveBeenCalled();
    lower.mockRestore();
  });

  it("searches a wider area when nothing is mapped close by, and offers the nearest sites", async () => {
    setLocation();
    fetchSite.mockResolvedValue({ ...RESULT, features: [], counts: { roads: 2, underConstruction: 0, awaitingDevelopment: 0 } });
    let finish: (value: unknown) => void = () => {};
    fetchConstructionNearby.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    await renderPanel();
    // While it looks, it says so. It does not show an empty list and stop.
    // The first, quick step is 2 km.
    await waitFor(() => expect(document.body.textContent).toMatch(/Searching a wider area \(2 km\)/));
    finish({ roads: [], features: [FAR], counts: { roads: 0, underConstruction: 1, awaitingDevelopment: 0 }, radiusMeters: 5000 });
    await waitFor(() => expect(screen.getByText("Flyover works")).toBeTruthy());
    expect(document.body.textContent).toMatch(/Try these nearby sites/);
    expect(fetchConstructionNearby).toHaveBeenCalledWith(17.385, 78.4867, 2000, expect.anything());
    // Found at 2 km, so the heavier 5 km search is never made.
    expect(fetchConstructionNearby).toHaveBeenCalledTimes(1);
  });

  it("says plainly when nothing is mapped even in the wider area", async () => {
    setLocation();
    fetchSite.mockResolvedValue({ ...RESULT, features: [] });
    fetchConstructionNearby.mockResolvedValue({ roads: [], features: [], counts: { roads: 0, underConstruction: 0, awaitingDevelopment: 0 }, radiusMeters: 5000 });
    await renderPanel();
    await waitFor(() => expect(document.body.textContent).toMatch(/No construction or development is mapped within 5 km/));
    // It only says "nothing" after trying both distances.
    expect(fetchConstructionNearby.mock.calls.map((c) => c[2])).toEqual([2000, 5000]);
    expect(document.body.textContent).toMatch(/official portals below/);
  });

  it("does not run the wider search when there is something close by", async () => {
    setLocation();
    fetchSite.mockResolvedValue({ ...RESULT, features: [NEAR] });
    await renderPanel();
    await waitFor(() => expect(screen.getByText("Tower B")).toBeTruthy());
    expect(fetchConstructionNearby).not.toHaveBeenCalled();
  });

  it("puts the state's construction approval portals first", async () => {
    setLocation();
    fetchSite.mockResolvedValue(RESULT);
    await renderPanel();
    await waitFor(() => expect(screen.getByText("Tank Bund Road")).toBeTruthy());
    const titles = [...document.querySelectorAll(".site__group .site__subtitle")].map((n) => n.textContent);
    expect(titles[0]).toBe("Construction projects and approvals");
    expect(screen.getByRole("link", { name: /TG-RERA project search/ }).getAttribute("href")).toBe(
      "https://rerait.telangana.gov.in/SearchList/Search"
    );
    expect(screen.getByRole("link", { name: /BuildNow building permissions/ })).toBeTruthy();
  });
});

/*
  Added 26 November 2026: the owner reported construction results looking
  random. Old records are now flagged rather than counted as current, and a
  cut-short answer says so and offers to ask again. MOCK data (rendered in
  jsdom).
*/
describe("records that may be out of date", () => {
  it("flags a site that may be finished, and counts it separately", async () => {
    setLocation();
    fetchSite.mockResolvedValue({
      ...RESULT,
      features: [
        { kind: "rail-works", name: "Metro Phase 2", becoming: "subway", osm: "way/11", lat: 17.386, lon: 78.487 },
        { kind: "building-site", name: "Old Tower", osm: "way/12", lat: 17.387, lon: 78.488, mayBeFinished: "Not updated on the map since 2019. It may be complete." },
      ],
      counts: { roads: 2, underConstruction: 1, awaitingDevelopment: 0, mayBeFinished: 1 },
    });
    await renderPanel();
    await waitFor(() => expect(screen.getByText("Metro Phase 2")).toBeTruthy());
    expect(screen.getByText("Railway or metro under construction", { exact: false })).toBeTruthy();
    expect(screen.getByText("Not updated on the map since 2019. It may be complete.")).toBeTruthy();
    expect(screen.getByText("may be finished")).toBeTruthy();
  });

  it("says when the map server cut its answer short, and offers to ask again", async () => {
    setLocation();
    fetchSite.mockResolvedValue({ ...RESULT, incomplete: true });
    await renderPanel();
    await waitFor(() => expect(screen.getByText(/answer was cut short/)).toBeTruthy());
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });
});


/*
  Added 30 November 2026: the most current picture of the plot, anywhere on
  Earth. MOCK data: the catalogue answer is stubbed with the shape the real
  one had for Hyderabad that day.
*/
describe("the latest satellite photo", () => {
  const LATEST = { date: "2026-11-28", takenAt: "2026-11-28T05:11:49.024Z", cloudCover: 18.4, satellite: "Sentinel-2B" };

  it("links the newest photo, at this spot and on that day, in the Copernicus Browser", async () => {
    setLocation();
    fetchSite.mockResolvedValue(RESULT);
    fetchSatellitePasses.mockResolvedValue({ latest: LATEST, latestClear: LATEST, clearBelowPercent: 20, checkedAt: new Date().toISOString(), source: "Copernicus Sentinel-2" });
    await renderPanel();
    const link = await screen.findByRole("link", { name: /Latest photo: 28 Nov 2026/ });
    const url = new URL(link.getAttribute("href")!);
    expect(url.origin).toBe("https://browser.dataspace.copernicus.eu");
    expect(url.searchParams.get("lat")).toBe("17.38500");
    expect(url.searchParams.get("lng")).toBe("78.48670");
    expect(url.searchParams.get("datasetId")).toBe("S2_L2A_CDAS");
    expect(url.searchParams.get("layerId")).toBe("1_TRUE_COLOR");
    expect(url.searchParams.get("fromTime")).toBe("2026-11-28T00:00:00.000Z");
    expect(url.searchParams.get("toTime")).toBe("2026-11-28T23:59:59.999Z");
    expect(link.textContent).toMatch(/Sentinel-2B, 18% cloud/);
    // The same photo is also the latest clear one, so it is not listed twice.
    expect(screen.queryByRole("link", { name: /Latest clear photo/ })).toBeNull();
    expect(fetchSatellitePasses).toHaveBeenCalledWith(17.385, 78.4867, expect.anything());
  });

  it("adds the latest clear photo when the newest is cloudy", async () => {
    setLocation();
    fetchSite.mockResolvedValue(RESULT);
    fetchSatellitePasses.mockResolvedValue({
      latest: { ...LATEST, cloudCover: 100 },
      latestClear: { date: "2026-11-16", takenAt: "2026-11-16T05:11:39.024Z", cloudCover: 0.5, satellite: "Sentinel-2B" },
      clearBelowPercent: 20,
      checkedAt: new Date().toISOString(),
      source: "Copernicus Sentinel-2",
    });
    await renderPanel();
    const clear = await screen.findByRole("link", { name: /Latest clear photo: 16 Nov 2026/ });
    expect(clear.getAttribute("href")).toContain("fromTime=2026-11-16");
  });

  it("says plainly that no photo covers the open ocean", async () => {
    setLocation();
    fetchSite.mockResolvedValue(RESULT);
    fetchSatellitePasses.mockResolvedValue({ latest: null, latestClear: null, clearBelowPercent: 20, checkedAt: new Date().toISOString(), source: "Copernicus Sentinel-2" });
    await renderPanel();
    await waitFor(() => expect(document.body.textContent).toMatch(/No Sentinel-2 photo covers this exact spot/));
  });

  it("offers to try again when the catalogue cannot be reached", async () => {
    setLocation();
    fetchSite.mockResolvedValue(RESULT);
    fetchSatellitePasses.mockRejectedValue(new Error("catalogue down"));
    await renderPanel();
    // The panel retries once before saying so, about a second later.
    await waitFor(() => expect(document.body.textContent).toMatch(/satellite photo catalogue could not be reached/), { timeout: 4000 });
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("opens the app's own sharp archive at this spot to compare past years", async () => {
    const { useTimelineStore } = await import("../../src/stores/timelineStore");
    const { useShellStore } = await import("../../src/stores/shellStore");
    useTimelineStore.setState({ enabled: false, source: "nasa" });
    setLocation();
    fetchSite.mockResolvedValue(RESULT);
    await renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "Compare sharp photos from past years" }));
    expect(useTimelineStore.getState().enabled).toBe(true);
    expect(useTimelineStore.getState().source).toBe("sharp");
    expect(useShellStore.getState().section).toBe("layers");
  });
});

/*
  Added 30 November 2026: "not only hyderabad it need to work at every
  location overall world". MOCK data (rendered in jsdom).
*/
describe("places outside India", () => {
  function setPlace(lat: number, lon: number, address: Record<string, string>) {
    useLocationStore.setState({
      selectedLocation: { lat, lon, displayName: "somewhere", name: "somewhere", address, source: "OpenStreetMap / Nominatim" },
    });
  }

  it("lists England's own planning register and land registry in London", async () => {
    setPlace(51.507, -0.128, { city: "London", state: "England", country: "United Kingdom", countryCode: "GB" });
    fetchSite.mockResolvedValue({ ...RESULT, features: [] });
    fetchConstructionNearby.mockResolvedValue({ roads: [], features: [], counts: { roads: 0, underConstruction: 0, awaitingDevelopment: 0 }, radiusMeters: 5000 });
    await renderPanel();
    const hrefs = [...document.querySelectorAll<HTMLAnchorElement>("a.site__portal")].map((a) => a.href);
    expect(hrefs).toContain("https://www.gov.uk/search-register-planning-decisions");
    expect(hrefs).toContain("https://search-property-information.service.gov.uk/");
    expect(hrefs.some((h) => h.includes(".gov.in"))).toBe(false);
    expect(document.querySelector(".site__notice[role=note]")).toBeNull();
  });

  it("says so, rather than guessing, in a country with no checked portal", async () => {
    setPlace(-1.286, 36.817, { city: "Nairobi", state: "Nairobi", country: "Kenya", countryCode: "KE" });
    fetchSite.mockResolvedValue(RESULT);
    await renderPanel();
    expect(document.querySelector(".site__notice[role=note]")?.textContent).toMatch(/No official land records or planning portal for Kenya/);
    // Still useful there: the satellite and street-level views open at the spot.
    expect(screen.getByRole("link", { name: /Google Street View/ })).toBeTruthy();
  });

  it("still works in the open ocean, where there is no address at all", async () => {
    setPlace(0, -150, {});
    fetchSite.mockResolvedValue({ ...RESULT, roads: [], features: [] });
    fetchConstructionNearby.mockResolvedValue({ roads: [], features: [], counts: { roads: 0, underConstruction: 0, awaitingDevelopment: 0 }, radiusMeters: 5000 });
    await renderPanel();
    expect(document.querySelector(".site__notice[role=note]")?.textContent).toMatch(/No country could be identified/);
    expect(screen.getByRole("link", { name: /Apple Maps/ })).toBeTruthy();
  });

  /*
    Added 30 November 2026: in the Arabian Sea the automatic 2 km and 5 km
    searches took about 26 seconds of spinners to find nothing. Where not
    even a road is mapped, the wider search now waits to be asked for.
  */
  it("does not search wider by itself where nothing at all is mapped, and searches 5 km at once when asked", async () => {
    setPlace(19.412347, 59.613338, {});
    fetchSite.mockResolvedValue({ ...RESULT, roads: [], features: [], counts: { roads: 0, underConstruction: 0, awaitingDevelopment: 0 } });
    fetchConstructionNearby.mockResolvedValue({ roads: [], features: [], counts: { roads: 0, underConstruction: 0, awaitingDevelopment: 0 }, radiusMeters: 5000 });
    await renderPanel();
    await waitFor(() => expect(document.body.textContent).toMatch(/Nothing at all is mapped within 600 m of this point/));
    expect(fetchConstructionNearby).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Search 5 km around" }));
    await waitFor(() => expect(document.body.textContent).toMatch(/No construction or development is mapped within 5 km/));
    expect(fetchConstructionNearby.mock.calls.map((c) => c[2])).toEqual([5000]);
  });

  it("puts the official sources first, then the live news search, the roads blocked now, the satellite photo and the mapped construction", async () => {
    setLocation();
    fetchSite.mockResolvedValue(RESULT);
    await renderPanel();
    const titles = [...document.querySelectorAll(".site__title")].map((n) => n.textContent);
    expect(titles).toEqual([
      "Site plans, approvals and land records",
      "Live web search: building and approvals in the news",
      // 2 January 2027: what is blocked on the roads around the place right now (tests/unit/liveRoadsNearby.test.tsx).
      "Roads blocked near here now",
      "Latest satellite photo of this spot",
      "Construction and development nearby",
    ]);
  });

  it("lists Mexico's national land register in Mexico, and no link that failed to load when checked", async () => {
    setPlace(19.4326, -99.1332, { city: "Ciudad de México", state: "Ciudad de México", country: "México", countryCode: "MX" });
    fetchSite.mockResolvedValue(RESULT);
    await renderPanel();
    const hrefs = [...document.querySelectorAll<HTMLAnchorElement>("a.site__portal")].map((a) => a.href);
    expect(hrefs).toContain("https://www.gob.mx/ran");
    // Mexico City's SIG did not load on 30 November 2026, even from India, so it is not offered.
    expect(hrefs.some((h) => h.includes("sig.cdmx.gob.mx"))).toBe(false);
    expect(document.querySelector(".site__notice[role=note]")).toBeNull();
  });

  it("opens no site plan link on the bare OpenStreetMap website, anywhere", async () => {
    for (const address of [
      { state: "Telangana", country: "India", countryCode: "IN" },
      { state: "England", country: "United Kingdom", countryCode: "GB" },
      {},
    ]) {
      cleanup();
      setPlace(17.385, 78.4867, address);
      fetchSite.mockResolvedValue(RESULT);
      await renderPanel();
      const hrefs = [...document.querySelectorAll<HTMLAnchorElement>("a.site__portal")].map((a) => a.href);
      expect(hrefs.length).toBeGreaterThan(5);
      expect(hrefs.some((h) => h.includes("openstreetmap.org"))).toBe(false);
    }
  });
});

describe("the live web search (MOCK search results)", () => {
  const ARTICLES = [
    {
      title: "HMDA approves layout for 40-acre venture near Shamshabad",
      source: "The Hindu",
      category: "Approvals",
      url: "https://example.com/hmda-layout",
      publishedAt: "29 Nov 2026",
      publishedIso: new Date(Date.now() - 3 * 3600_000).toISOString(),
    },
    {
      title: "Flyover work begins on Tank Bund Road",
      source: "Deccan Chronicle",
      category: "Public works",
      url: "https://example.com/flyover",
      publishedAt: "20 Nov 2026",
    },
  ];

  it("searches the news for this place, in this country, and links each headline to the publisher", async () => {
    fetchSite.mockResolvedValue(RESULT);
    fetchSiteNews.mockResolvedValue({ articles: ARTICLES });
    setLocation();
    await renderPanel();
    const link = await screen.findByRole("link", { name: /HMDA approves layout/ });
    expect(link.getAttribute("href")).toBe("https://example.com/hmda-layout");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toContain("noopener");
    expect(link.closest("li")!.textContent).toContain("The Hindu · Approvals · 3 hours ago");
    expect(fetchSiteNews).toHaveBeenCalledWith("Hyderabad", undefined, "IN", expect.anything());
    // A news story is not an approval, and the block says so.
    expect(screen.getByText(/A news report is not an\s+official record/)).toBeTruthy();
  });

  it("says plainly when the news has nothing about building here", async () => {
    fetchSite.mockResolvedValue(RESULT);
    fetchSiteNews.mockResolvedValue({ articles: [] });
    setLocation();
    await renderPanel();
    expect(await screen.findByText(/No news about building permissions, approvals or construction in Hyderabad was found/)).toBeTruthy();
  });

  it("offers to try again when the search cannot be reached", async () => {
    fetchSite.mockResolvedValue(RESULT);
    // Two failures: the block asks once more by itself before saying it could not reach the search.
    fetchSiteNews.mockRejectedValueOnce(new Error("down")).mockRejectedValueOnce(new Error("down")).mockResolvedValue({ articles: ARTICLES });
    setLocation();
    await renderPanel();
    const web = (await screen.findByText("Live web search: building and approvals in the news")).closest("section")!;
    await waitFor(() => expect(web.textContent).toContain("could not be reached"), { timeout: 4000 });
    fireEvent.click([...web.querySelectorAll("button")].find((b) => b.textContent === "Try again")!);
    expect(await screen.findByRole("link", { name: /Flyover work begins/ })).toBeTruthy();
  });
});
