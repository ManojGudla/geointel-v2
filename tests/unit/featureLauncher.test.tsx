import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";

/*
  "Everything you can do" (17 December 2026: "people unable to understand
  where the remaining features [are] and how to use, make it easy and simple
  and interactive"). MOCK: the address lookup for the map centre.
*/
const selectMapPoint = vi.fn(async () => {});
vi.mock("../../src/features/location/selectPoint", () => ({ selectMapPoint }));
vi.mock("../../src/hooks/useMotionPreference", () => ({ useMotionPreference: () => false }));

const { FeatureLauncher } = await import("../../src/features/launcher/FeatureLauncher");
const { useLauncherStore } = await import("../../src/stores/launcherStore");
const { useLocationStore } = await import("../../src/stores/locationStore");
const { useMapStore } = await import("../../src/stores/mapStore");
const { useShellStore } = await import("../../src/stores/shellStore");
const { useIntelTabStore } = await import("../../src/stores/intelTabStore");
const { useRouteStore } = await import("../../src/stores/routeStore");
const { useGamesStore } = await import("../../src/stores/gamesStore");
const { useReportStore } = await import("../../src/stores/reportStore");

const KOTI = { lat: 17.3857, lon: 78.4867, name: "Koti", displayName: "Koti, Hyderabad", address: {}, source: "test" };

beforeEach(() => {
  useLauncherStore.setState({ isOpen: true });
  useMapStore.setState({ center: [78.4, 17.4] });
  render(<FeatureLauncher />);
});

afterEach(() => {
  cleanup();
  selectMapPoint.mockClear();
  useLocationStore.setState({ selectedLocation: null });
  useRouteStore.setState({ isPanelOpen: false });
  useGamesStore.setState({ isOpen: false, activeGame: null });
  useReportStore.setState({ isOpen: false });
});

const tile = (name: RegExp) => screen.getByRole("button", { name });

describe("the feature launcher", () => {
  it("shows every main feature as a tile that says what it is for", () => {
    const dialog = screen.getByRole("dialog", { name: "Everything you can do" });
    for (const title of ["Search", "Nearby places", "What's here", "Ask maNOWj", "AI agents", "Make My Trip", "Property & building", "Site plans", "PDF report", "Directions", "Plan travel", "Measure", "Satellite & layers", "Compare cities", "Take the tour", "Cricket: Super Chase", "All games"]) {
      expect(within(dialog).getByText(title), title).toBeTruthy();
    }
    expect(dialog.querySelectorAll(".launcher__tile").length).toBe(17);
  });

  it("uses the middle of the map for a tile that needs a place, then opens it", () => {
    fireEvent.click(tile(/^Nearby places/));
    expect(selectMapPoint).toHaveBeenCalledWith(17.4, 78.4, undefined, "Map centre");
    expect(useIntelTabStore.getState().tab).toBe("nearby");
    expect(useShellStore.getState()).toMatchObject({ open: true, section: "place" });
    expect(useLauncherStore.getState().isOpen).toBe(false);
  });

  it("uses the picked place when there is one", () => {
    useLocationStore.setState({ selectedLocation: KOTI as never });
    fireEvent.click(tile(/^PDF report/));
    expect(selectMapPoint).not.toHaveBeenCalled();
    expect(useReportStore.getState().isOpen).toBe(true);
  });

  it("opens Directions to the picked place, and the cricket game straight away", () => {
    useLocationStore.setState({ selectedLocation: KOTI as never });
    fireEvent.click(tile(/^Directions/));
    expect(useRouteStore.getState()).toMatchObject({ isPanelOpen: true, to: { name: "Koti" } });

    useLauncherStore.setState({ isOpen: true });
    fireEvent.click(tile(/^Cricket: Super Chase/));
    expect(useGamesStore.getState()).toMatchObject({ isOpen: true, activeGame: "cricket" });
  });
});
