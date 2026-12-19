import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  INCIDENT_ICON_MIN_ZOOM,
  MAX_INCIDENT_CELLS,
  byIncidentImportance,
  incidentCellsFor,
  incidentRefreshCount,
  incidentSummary,
  type MapIncident,
} from "@/services/live";
import { incidentsToGeoJSON } from "@/features/live/liveGeo";
import { formatDelay, formatRoadLength, formatWhen, incidentCardElement, incidentFacts } from "@/features/live/incidentCard";
import { INCIDENT_ICON, INCIDENT_LEGEND_KINDS, incidentIconId } from "@/features/live/incidentIcons";
import { LiveLayersPanel, incidentsLine, incidentsToList } from "@/features/live/LiveLayersPanel";
import { useIncidentFocusStore } from "@/features/live/incidentFocusStore";
import type { TrafficIncidents } from "@/features/live/useLiveLayers";
import { useLiveLayerStore } from "@/stores/liveLayerStore";
import { useMapStore } from "@/stores/mapStore";

/*
  Live incidents as icons on the map, and in the Layers panel (19 December
  2026: "real time incidents also not working"). MOCK: the site's answers are
  stubbed; nothing here reaches TomTom.
*/

const at = (id: string, kind: MapIncident["kind"], extra: Partial<MapIncident> = {}): MapIncident => ({ id, kind, title: INCIDENT_ICON[kind].label, lat: 17.4, lon: 78.47, ...extra });

describe("which cells of the map to ask about", () => {
  // A city view of central Hyderabad at zoom 12 on a computer.
  const CITY = { south: 17.36, west: 78.42, north: 17.45, east: 78.55 };

  it("asks about the zoom-10 cells a city view covers", () => {
    const plan = incidentCellsFor(CITY, 12);
    expect("cells" in plan).toBe(true);
    const cells = (plan as { cells: Array<{ x: number; y: number }> }).cells;
    expect(cells).toContainEqual({ x: 735, y: 461 });
    expect(cells.length).toBeGreaterThan(0);
    expect(cells.length).toBeLessThanOrEqual(MAX_INCIDENT_CELLS);
  });

  it("asks nothing zoomed out past the icons, for a view too wide, or before the map has a view", () => {
    expect(incidentCellsFor(CITY, INCIDENT_ICON_MIN_ZOOM - 0.1)).toEqual({ reason: "zoom" });
    expect(incidentCellsFor({ south: 16, west: 77, north: 19, east: 80 }, 11)).toEqual({ reason: "too-many" });
    expect(incidentCellsFor(null, 14)).toEqual({ reason: "no-view" });
  });

  it("wraps a view that runs past 180 degrees back onto the grid", () => {
    const plan = incidentCellsFor({ south: -17.8, west: 179.8, north: -17.6, east: 180.3 }, 12) as { cells: Array<{ x: number; y: number }> };
    // The columns either side of 180 degrees, each for the view's rows; none off the grid.
    expect([...new Set(plan.cells.map((c) => c.x))].sort((a, b) => a - b)).toEqual([0, 1023]);
    expect(plan.cells.every((c) => c.x >= 0 && c.x < 1024)).toBe(true);
  });

  it("gives everyone in the same five minutes the same address", () => {
    const t = incidentRefreshCount(Date.UTC(2026, 11, 19, 13, 0, 5));
    expect(incidentRefreshCount(Date.UTC(2026, 11, 19, 13, 4, 59))).toBe(t);
    expect(incidentRefreshCount(Date.UTC(2026, 11, 19, 13, 5, 0))).toBe(t + 1);
  });
});

describe("live incidents in words and icons", () => {
  it("puts the most important first, and says how many of each", () => {
    const incidents = [at("q1", "jam", { delaySeconds: 60 }), at("c1", "closed"), at("q2", "jam", { delaySeconds: 600 }), at("a1", "accident"), at("c2", "closed"), at("q3", "jam")].sort(
      byIncidentImportance
    );
    expect(incidents.map((i) => i.id)).toEqual(["c1", "c2", "a1", "q2", "q1", "q3"]);
    expect(incidentSummary(incidents)).toBe("2 road closures, 1 accident and 3 queues");
    expect(incidentSummary([at("w", "works")])).toBe("1 road works");
    expect(incidentSummary([])).toBe("");
  });

  it("gives every kind its own icon, the most important drawn on top where they meet", () => {
    const collection = incidentsToGeoJSON([at("c1", "closed"), at("q1", "jam", { lat: 17.41, lon: 78.48 })]);
    expect(collection.features).toHaveLength(2);
    expect(collection.features[0]!.geometry).toEqual({ type: "Point", coordinates: [78.47, 17.4] });
    expect(collection.features[0]!.properties).toEqual({ id: "c1", kind: "closed", icon: incidentIconId("closed"), rank: 0 });
    expect(collection.features[1]!.properties).toMatchObject({ kind: "jam", icon: "geointel-incident-jam", rank: 6 });
    // Every kind in the legend has a sign and a colour.
    for (const kind of INCIDENT_LEGEND_KINDS) {
      expect(INCIDENT_ICON[kind].sign.length).toBeGreaterThan(0);
      expect(INCIDENT_ICON[kind].ring).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });
});

describe("an incident's card", () => {
  it("says how long, how much road and since when, in plain words", () => {
    expect(formatDelay(40)).toBe("under a minute");
    expect(formatDelay(250)).toBe("4 min");
    expect(formatDelay(3900)).toBe("1 h 5 min");
    expect(formatDelay(7200)).toBe("2 h");
    expect(formatRoadLength(312)).toBe("310 m");
    expect(formatRoadLength(2120)).toBe("2.1 km");
    expect(formatWhen("2026-12-16T14:20:15Z", "Asia/Kolkata")).toBe("16 Dec, 19:50");
    expect(formatWhen("not a time")).toBeNull();
    expect(incidentFacts(at("c", "closed", { delaySeconds: 250, lengthMeters: 2120, startTime: "2026-12-16T14:20:15Z", endTime: "2026-12-22T12:30:00Z" }), "Asia/Kolkata")).toEqual([
      "Adds about 4 min",
      "2.1 km of road",
      "Since 16 Dec, 19:50",
      "Expected to end 22 Dec, 18:00",
    ]);
  });

  it("shows TomTom's words as words, never as markup", () => {
    const card = incidentCardElement(
      at("c", "closed", { title: "Road closed", detail: 'Closed, from <img src=x onerror="alert(1)"> to Abids' }),
      "2026-12-19T13:10:00Z",
      document,
      "Asia/Kolkata"
    );
    expect(card.querySelector("img")).toBeNull();
    expect(card.textContent).toContain('<img src=x onerror="alert(1)">');
    expect(card.querySelector(".incident-card__title")!.textContent).toBe("⛔ Road closed");
    expect(card.querySelector(".incident-card__source")!.textContent).toBe("Live from TomTom Traffic, checked 19 Dec, 18:40");
  });
});

describe("the Layers panel's line about incidents in view", () => {
  const state = (s: Partial<TrafficIncidents>): TrafficIncidents => ({ status: "ready", incidents: [], partial: false, truncated: false, ...s });

  it("says what to do when there is nothing to ask about", () => {
    expect(incidentsLine(state({ status: "zoom" }), 9)).toMatch(/Zoom in to a city \(zoom 11\)/);
    expect(incidentsLine(state({ status: "wide" }), 11)).toMatch(/too wide/);
    expect(incidentsLine(state({ status: "loading" }), 12)).toBe("Finding the incidents in view…");
    expect(incidentsLine(state({ status: "error", error: "TomTom's free traffic allowance is used up for now." }), 12)).toMatch(/allowance is used up for now\. The road colours still show\./);
  });

  it("says plainly when nothing is reported, never that it didn't look", () => {
    expect(incidentsLine(state({}), 12)).toBe("No closures, accidents, road works or queues reported in view right now.");
  });

  it("counts what is there, and says where queues' icons start", () => {
    const line = incidentsLine(state({ incidents: [at("c", "closed"), at("q", "jam")], partial: true }), 12);
    expect(line).toMatch(/^In view now: 1 road closure and 1 queue\. Tap an icon for details\. Queues get icons from zoom 13\./);
    expect(line).toMatch(/Part of the view didn't answer/);
    expect(incidentsLine(state({ incidents: [at("q", "jam")] }), 14)).not.toMatch(/zoom 13/);
  });

  it("names the five most important, and queues only when there is nothing else", () => {
    const many = [at("q", "jam"), ...Array.from({ length: 7 }, (_, i) => at(`c${i}`, "closed"))];
    expect(incidentsToList(many).map((i) => i.id)).toEqual(["c0", "c1", "c2", "c3", "c4"]);
    expect(incidentsToList([at("q1", "jam"), at("q2", "jam")]).map((i) => i.id)).toEqual(["q1", "q2"]);
  });
});

describe("live incidents in the Layers panel (MOCK site answers)", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    useLiveLayerStore.setState({ enabled: { earthquakes: false, radar: false, traffic: false }, trafficProblem: null });
    useMapStore.setState({ viewportBbox: null });
    useIncidentFocusStore.setState({ focus: null });
  });

  it("lists the incidents in view under Live traffic, and a tap on one asks the map to go to it", async () => {
    const asked: string[] = [];
    const answer = (url: string) => {
      if (url.includes("kind=incident-list")) {
        asked.push(url);
        return {
          ok: true,
          cell: { z: 10, x: 735, y: 461 },
          incidents: [
            at("closed-1", "closed", { title: "Road closed", detail: "Closed, from Narayanguda Main Road to Himayat Nagar Street No 12" }),
            at("q-1", "jam", { title: "Queue", delaySeconds: 300 }),
          ],
          total: 2,
          checkedAt: "2026-12-19T13:10:00Z",
          source: "TomTom Traffic (live)",
        };
      }
      if (url.includes("/api/traffic")) return { ok: true, available: true, source: "TomTom Traffic" };
      return { ok: true };
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => ({
        ok: true,
        status: 200,
        headers: new Headers({ "content-type": "application/json" }),
        json: async () => answer(String(url)),
        text: async () => JSON.stringify(answer(String(url))),
      }))
    );
    useMapStore.setState({ zoom: 12, viewportBbox: { south: 17.38, west: 78.45, north: 17.42, east: 78.5 } });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <LiveLayersPanel />
      </QueryClientProvider>
    );
    useLiveLayerStore.getState().toggle("traffic");

    expect(await screen.findByText(/^In view now: 1 road closure and 1 queue\./)).toBeTruthy();
    expect(asked.some((u) => /kind=incident-list&z=10&x=735&y=461&t=\d+/.test(u))).toBe(true);
    const list = screen.getByRole("list", { name: "The most important incidents in view" });
    // Queues are counted, but only closures and the like are named while there are any.
    expect(list.querySelectorAll("li")).toHaveLength(1);
    expect(screen.getByRole("list", { name: "What the incident icons mean" }).querySelectorAll("li")).toHaveLength(INCIDENT_LEGEND_KINDS.length);

    fireEvent.click(screen.getByRole("button", { name: /Road closed.*Narayanguda/ }));
    expect(useIncidentFocusStore.getState().focus?.incident.id).toBe("closed-1");
  });
});
