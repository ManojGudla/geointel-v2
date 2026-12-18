import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { RoadIssuesAnswer } from "../../src/services/roadIssues";

/*
  MOCK: the server's answer is a stand-in. Asked for 17 December 2026: "it
  need to show road blockages in live and accurate". The panel must say
  which check ran, so "nothing found" never reads as "nothing there".
*/
const fetchRoadIssues = vi.fn<() => Promise<RoadIssuesAnswer>>();
vi.mock("../../src/services/roadIssues", async (original) => ({ ...(await original<typeof import("../../src/services/roadIssues")>()), fetchRoadIssues }));

const { RouteIssues } = await import("../../src/features/routing/RouteIssues");
const { useRoadIssuesStore } = await import("../../src/features/routing/roadIssuesStore");
const { thinRoute } = await import("../../src/services/roadIssues");

const LINE: Array<[number, number]> = [
  [78.38, 17.44],
  [78.39, 17.44],
  [78.4, 17.44],
];

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <RouteIssues geometry={LINE} />
    </QueryClientProvider>
  );
}

afterEach(() => {
  cleanup();
  fetchRoadIssues.mockReset();
  useRoadIssuesStore.setState({ issues: [] });
});

describe("road problems on a route", () => {
  it("without a live check: shows the roads being built as not live, and says live closures weren't checked", async () => {
    fetchRoadIssues.mockResolvedValue({
      issues: [{ kind: "construction", title: "Road being built", detail: "Mapped as a primary road under construction.", lat: 17.44, lon: 78.39, alongMeters: 1060, live: false, source: "OpenStreetMap via OpenFreeMap (mapped, not live)" }],
      live: false,
      liveNote: "Live closures aren't checked: the site has no traffic provider key.",
      mappedChecked: true,
      sources: ["OpenStreetMap via OpenFreeMap (mapped, not live)"],
      checkedAt: "2026-12-17T12:00:00Z",
    });
    show();
    expect(await screen.findByText("Road being built")).toBeTruthy();
    const box = screen.getByRole("region", { name: "Road problems on this route" });
    expect(box.textContent).toContain("Not live");
    expect(box.textContent).toMatch(/\(mapped, not live\), 1\.1 km from the start/);
    expect(box.textContent).toContain("Live closures aren't checked: the site has no traffic provider key. Roads being built come from OpenStreetMap and may be out of date.");
    // The map draws what the list shows.
    expect(useRoadIssuesStore.getState().issues).toHaveLength(1);
  });

  it("with a live check and nothing on the route: says so, with the time it checked", async () => {
    fetchRoadIssues.mockResolvedValue({ issues: [], live: true, mappedChecked: true, sources: ["TomTom Traffic (live)"], checkedAt: "2026-12-17T12:00:00Z" });
    show();
    expect(await screen.findByText("No closures, road works or accidents reported on this route right now.")).toBeTruthy();
    expect(screen.getByText(/^Live from TomTom Traffic, checked at /)).toBeTruthy();
  });

  it("lists a live closure with the delay it adds", async () => {
    fetchRoadIssues.mockResolvedValue({
      issues: [{ kind: "closed", title: "Road closed", detail: "Closed, from Cyber Towers to Hitech City MMTS", delaySeconds: 420, lat: 17.44, lon: 78.39, alongMeters: 980, live: true, source: "TomTom Traffic (live)" }],
      live: true,
      mappedChecked: true,
      sources: ["TomTom Traffic (live)"],
      checkedAt: "2026-12-17T12:00:00Z",
    });
    show();
    expect(await screen.findByText("Road closed")).toBeTruthy();
    expect(screen.getByRole("region", { name: "Road problems on this route" }).textContent).toMatch(/980 m from the start, adds about 7 min/);
  });

  it("sends a long route thinned, ends kept", () => {
    const long = Array.from({ length: 1000 }, (_, i) => [78 + i / 1000, 17] as [number, number]);
    const thin = thinRoute(long);
    expect(thin).toHaveLength(300);
    expect(thin[0]).toEqual(long[0]);
    expect(thin.at(-1)).toEqual(long.at(-1));
  });
});
