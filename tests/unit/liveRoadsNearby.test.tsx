import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { MapIncident } from "@/services/live";

/*
  Roads blocked near a place, live, on the Site & plans tab (2 January 2027:
  "realtime traffic blockage, construction status and construction plans
  need to show"). MOCK: the site's answers (TomTom's incidents, through
  /api/traffic) are stubbed; nothing here reaches TomTom.
*/

const live = vi.hoisted(() => ({ status: vi.fn(), cell: vi.fn() }));
vi.mock("@/services/live", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/services/live")>()),
  fetchTrafficStatus: live.status,
  fetchIncidentCell: live.cell,
}));

import { LiveRoadsNearby, distanceTo, howFar, nearestIncidents, LIVE_ROADS_RADIUS_METERS } from "@/features/site/LiveRoadsNearby";
import { useLiveLayerStore } from "@/stores/liveLayerStore";
import { useIncidentFocusStore } from "@/features/live/incidentFocusStore";

/** HITEC City, Hyderabad. */
const HERE = { lat: 17.4435, lon: 78.3772 };
/** A point `metres` north of HERE. */
const north = (metres: number) => HERE.lat + metres / 111_320;

const incident = (id: string, kind: MapIncident["kind"], metresNorth: number, extra: Partial<MapIncident> = {}): MapIncident => ({
  id,
  kind,
  title: kind === "closed" ? "Road closed" : kind === "works" ? "Road works" : "Queue",
  lat: north(metresNorth),
  lon: HERE.lon,
  ...extra,
});

function shown() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <LiveRoadsNearby at={HERE} />
    </QueryClientProvider>
  );
}

beforeEach(() => {
  live.status.mockReset();
  live.cell.mockReset();
  useLiveLayerStore.setState({ enabled: { earthquakes: false, radar: false, traffic: false } } as never);
  useIncidentFocusStore.setState({ focus: null });
});
afterEach(cleanup);

describe("which reports are near the place", () => {
  it("measures to the nearest point of the blocked stretch, not only its middle", () => {
    const long = incident("a", "closed", 3_000, { line: [[HERE.lon, north(3_000)], [HERE.lon, north(400)]] });
    expect(distanceTo(long, HERE)).toBeCloseTo(400, -1);
  });

  it("keeps those within 1.5 km, nearest first, each once", () => {
    const list = [incident("far", "closed", 2_500), incident("b", "jam", 900), incident("a", "works", 200), incident("a", "works", 200)];
    const near = nearestIncidents(list, HERE);
    expect(near.map((i) => i.id)).toEqual(["a", "b"]);
    expect(LIVE_ROADS_RADIUS_METERS).toBe(1_500);
  });

  it("puts a closure before a queue at the same distance", () => {
    const near = nearestIncidents([incident("q", "jam", 300), incident("c", "closed", 310)], HERE);
    expect(near.map((i) => i.kind)).toEqual(["closed", "jam"]);
  });

  it("says how far in plain words", () => {
    expect(howFar(10)).toBe("here");
    expect(howFar(244)).toBe("240 m away");
    expect(howFar(1_234)).toBe("1.2 km away");
  });
});

describe("the list on the Site & plans tab (MOCK site answers)", () => {
  it("lists what TomTom reports, with its words, and a way to see it on the map", async () => {
    live.status.mockResolvedValue({ available: true, source: "TomTom Traffic" });
    live.cell.mockResolvedValue({
      cell: { z: 10, x: 735, y: 461 },
      incidents: [
        incident("c1", "closed", 350, { detail: "Closed, from Road No. 2 to Road No. 36", startTime: "2026-12-20T04:00:00Z" }),
        incident("w1", "works", 800, { detail: "Roadworks on Old Mumbai Highway" }),
        incident("x1", "closed", 4_000, { detail: "Far away" }),
      ],
      total: 3,
      checkedAt: "2027-01-02T05:00:00.000Z",
      source: "TomTom Traffic",
    });
    shown();
    expect(await screen.findByText("1 road closure and 1 road works within 1.5 km, nearest first.")).toBeTruthy();
    expect(screen.getByText("Closed, from Road No. 2 to Road No. 36")).toBeTruthy();
    expect(screen.getByText("Roadworks on Old Mumbai Highway")).toBeTruthy();
    expect(screen.queryByText("Far away")).toBeNull();
    expect(screen.getByText(/· 350 m away/)).toBeTruthy();
    expect(screen.getByText(/^Live from TomTom Traffic, checked at /)).toBeTruthy();

    fireEvent.click(screen.getAllByRole("button", { name: "Show on map" })[0]!);
    // The map's traffic layer is switched on to draw the icons, and the map goes to this report.
    expect(useLiveLayerStore.getState().enabled.traffic).toBe(true);
    expect(useIncidentFocusStore.getState().focus?.incident.id).toBe("c1");
  });

  it("says plainly when nothing is reported", async () => {
    live.status.mockResolvedValue({ available: true, source: "TomTom Traffic" });
    live.cell.mockResolvedValue({ cell: { z: 10, x: 735, y: 461 }, incidents: [], total: 0, checkedAt: "2027-01-02T05:00:00.000Z", source: "TomTom Traffic" });
    shown();
    expect(await screen.findByText("No closures, road works or queues reported within 1.5 km right now.")).toBeTruthy();
  });

  it("says so when the site has no live traffic, and asks TomTom for nothing", async () => {
    live.status.mockResolvedValue({ available: false, source: "TomTom Traffic" });
    shown();
    expect(await screen.findByText("Live road reports are not available on this site right now.")).toBeTruthy();
    expect(live.cell).not.toHaveBeenCalled();
  });

  it("offers to try again when the reports do not load", async () => {
    live.status.mockResolvedValue({ available: true, source: "TomTom Traffic" });
    live.cell.mockRejectedValue(new Error("down"));
    shown();
    // Each cell is asked twice before it counts as failed (one retry, a second apart), as on the map.
    expect(await screen.findByText(/The live road reports did not load/, undefined, { timeout: 5_000 })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });
});
