import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useLocationStore } from "../../src/stores/locationStore";
import type { SiteResult } from "../../src/services/site";
import type { GISEvidence } from "../../src/types/gis";
import { mapBackupNote } from "../../src/lib/mapBackup";
import { nearbyFreshnessNote } from "../../src/services/intel";

/**
 * What the panels say about an answer read from OpenFreeMap's map tiles
 * while Overpass is down (14 December 2026). The service calls are replaced
 * (MOCK), so this pins the wording and the one claim the site panel must not
 * make: that nothing is being built, when the tiles cannot show building
 * sites at all.
 */

const fetchSite = vi.hoisted(() => vi.fn());
const fetchConstructionNearby = vi.hoisted(() => vi.fn());
vi.mock("../../src/services/site", () => ({ fetchSite, fetchConstructionNearby, WIDE_SEARCH_STEPS: [2000, 5000] }));
vi.mock("../../src/services/satellite", () => ({ fetchSatellitePasses: vi.fn(() => new Promise(() => {})) }));
const fetchGISEvidence = vi.hoisted(() => vi.fn());
vi.mock("../../src/services/gis", () => ({ fetchGISEvidence }));
vi.mock("../../src/services/intel", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/services/intel")>()),
  fetchSiteNews: vi.fn(() => new Promise(() => {})),
}));

const BUILT = "2026-11-22T12:44:56Z";

function setLocation() {
  useLocationStore.setState({
    selectedLocation: {
      lat: 17.390436,
      lon: 78.454896,
      displayName: "Darus Salam, Hyderabad, Telangana, India",
      name: "Darus Salam",
      address: { city: "Hyderabad", state: "Telangana", country: "India", countryCode: "IN" },
      source: "OpenStreetMap / Nominatim",
    },
  });
}

function withQueries(node: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{node}</QueryClientProvider>);
}

beforeEach(() => {
  fetchSite.mockReset();
  fetchConstructionNearby.mockReset();
  fetchGISEvidence.mockReset();
  useLocationStore.setState({ selectedLocation: null });
});
afterEach(cleanup);

describe("the wording", () => {
  it("says where the answer came from, how old the tiles are, and what they leave out", () => {
    const site = mapBackupNote("site", BUILT);
    expect(site).toMatch(/live data server isn't answering/);
    expect(site).toMatch(/updated .*2026/);
    expect(site).toMatch(/Building sites, construction areas, greenfield land, railways being built and planned roads aren't in the tiles/);
    expect(mapBackupNote("evidence", BUILT)).toMatch(/don't record what each building is used for/);
  });

  it("gives the AI context the same note for a Nearby answer from the tiles", () => {
    expect(nearbyFreshnessNote({ stale: false, fetchedAt: null, dataAsOf: BUILT, fallback: "openfreemap" })).toBe(mapBackupNote("nearby", BUILT));
    expect(nearbyFreshnessNote({ stale: false, fetchedAt: null, dataAsOf: null })).toBeNull();
  });
});

describe("the site panel with an answer from the map tiles", () => {
  const FROM_TILES: SiteResult = {
    roads: [{ name: "Darus Salam Road", kind: "minor", segments: 2 }],
    features: [
      {
        kind: "road-works",
        name: "Inner Ring Road extension",
        becoming: "primary",
        lat: 17.3915,
        lon: 78.4561,
        osm: "tiles/2",
        url: "https://www.openstreetmap.org/?mlat=17.391500&mlon=78.456100#map=18/17.391500/78.456100",
      },
    ],
    counts: { roads: 1, underConstruction: 1, awaitingDevelopment: 0, mayBeFinished: 0 },
    radiusMeters: 600,
    dataAsOf: BUILT,
    incomplete: true,
    fallback: "openfreemap",
  };

  it("counts roads being built, not 'under construction', and says building sites could not be checked", async () => {
    setLocation();
    fetchSite.mockResolvedValue(FROM_TILES);
    const { SitePanel } = await import("../../src/features/site/SitePanel");
    withQueries(<SitePanel />);
    // The count's own label (the note below also mentions roads being built).
    expect(await screen.findByText("roads being built")).toBeTruthy();
    // The count's usual label is not used (a road-works record still reads "Road under construction").
    expect(screen.queryByText("under construction")).toBeNull();
    expect(screen.getByText(/Building sites, construction areas, greenfield land, railways being built and planned roads aren't in the tiles/)).toBeTruthy();
    // Not the "cut short" message: this answer was not cut short, it came from elsewhere.
    expect(screen.queryByText(/answer was cut short/)).toBeNull();
    expect(screen.getByText("Minor road or street")).toBeTruthy();
  });

  it("links a record read from the tiles to the map at the spot, as there is no OpenStreetMap entry", async () => {
    setLocation();
    fetchSite.mockResolvedValue(FROM_TILES);
    const { SitePanel } = await import("../../src/features/site/SitePanel");
    withQueries(<SitePanel />);
    fireEvent.click(await screen.findByRole("button", { name: /Inner Ring Road extension/ }));
    const link = screen.getByRole("link", { name: /Inner Ring Road extension on the OpenStreetMap map/ });
    expect(link.getAttribute("href")).toBe(FROM_TILES.features[0]!.url);
    expect(link.textContent).toBe("See it on the map");
  });

  it("does not say nothing is being built when the wider search from the tiles finds nothing", async () => {
    setLocation();
    fetchSite.mockResolvedValue({ ...FROM_TILES, features: [], counts: { roads: 1, underConstruction: 0, awaitingDevelopment: 0 } });
    fetchConstructionNearby.mockResolvedValue({ ...FROM_TILES, roads: [], features: [], counts: { roads: 0, underConstruction: 0, awaitingDevelopment: 0 } });
    const { SitePanel } = await import("../../src/features/site/SitePanel");
    withQueries(<SitePanel />);
    expect(await screen.findByText(/No roads being built or brownfield land are mapped within 5 km/)).toBeTruthy();
    expect(screen.getByText(/building sites couldn't be checked/)).toBeTruthy();
    expect(screen.queryByText(/No construction or development is mapped/)).toBeNull();
  });
});

describe("the area evidence panel with counts from the map tiles", () => {
  const EVIDENCE: GISEvidence = {
    trust: "verified",
    radiusMeters: 250,
    counts: { buildings: 41, shops: 3, offices: 1, residential: 1, industrial: 0, institutional: 0, amenities: 6, tourism: 0, transport: 2 },
    scores: { commercial: 9, residential: 2, institutional: 0, industrial: 0, landmark: 0, transport: 3 },
    subject: null,
    features: [],
    source: "OpenStreetMap / OpenFreeMap map tiles (backup while Overpass is down)",
    fetchedAt: "2026-12-14T00:30:00.000Z",
    incomplete: true,
    fallback: "openfreemap",
    dataAsOf: BUILT,
  };

  it("says up front that the counts came from the tiles and which can be low", async () => {
    setLocation();
    fetchGISEvidence.mockResolvedValue(EVIDENCE);
    const { GISEvidencePanel } = await import("../../src/features/gis/GISEvidencePanel");
    withQueries(<GISEvidencePanel />);
    expect(await screen.findByText(/don't record what each building is used for/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Why this result?" }));
    expect(screen.getByText(/based on map tiles, a weekly copy of OpenStreetMap/)).toBeTruthy();
    expect(screen.queryByText(/stopped this query part-way/)).toBeNull();
  });
});
