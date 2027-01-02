import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { loadSaved, useRealismStore } from "@/features/map/realism/realismStore";
import { RealismPanel, realismStatusText } from "@/features/map/realism/RealismPanel";
import PhotoDialog from "@/features/map/realism/PhotoDialog";
import { useMapStore } from "@/stores/mapStore";

/*
  The realistic look's switch in Layers: off until someone turns it on,
  remembered on the device, and honest about what it is doing.
*/

const KEY = "manowj.realism.v1";

describe("the realistic look's settings", () => {
  beforeEach(() => localStorage.removeItem(KEY));

  it("is off by default", () => {
    expect(loadSaved()).toEqual({ enabled: false, quality: "auto", grade: "natural" });
  });

  it("keeps what was chosen, and ignores what it does not know", () => {
    localStorage.setItem(KEY, JSON.stringify({ enabled: true, quality: "ultra", grade: "cinematic" }));
    expect(loadSaved()).toEqual({ enabled: true, quality: "ultra", grade: "cinematic" });
    localStorage.setItem(KEY, JSON.stringify({ enabled: "yes", quality: "extreme", grade: "sepia" }));
    expect(loadSaved()).toEqual({ enabled: false, quality: "auto", grade: "natural" });
    localStorage.setItem(KEY, "{broken");
    expect(loadSaved().enabled).toBe(false);
  });

  it("remembers a switch, a level and a grade", () => {
    useRealismStore.getState().setEnabled(true);
    useRealismStore.getState().setQuality("low");
    useRealismStore.getState().setGrade("golden");
    expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual({ enabled: true, quality: "low", grade: "golden" });
    useRealismStore.getState().setEnabled(false);
    expect(JSON.parse(localStorage.getItem(KEY)!).enabled).toBe(false);
  });
});

describe("what the switch says", () => {
  it("says what it is drawing, measured here", () => {
    expect(realismStatusText(false, { phase: "off" }, 17)).toBe("Off");
    expect(realismStatusText(true, { phase: "loading" }, 17)).toMatch(/Loading/);
    expect(realismStatusText(true, { phase: "on", tier: "high", fps: 52, buildings: 1615, water: true }, 17)).toBe(
      "On · high quality · 52 frames a second here · 1,615 buildings · water in view"
    );
    expect(realismStatusText(true, { phase: "on", tier: "medium", lowered: true, fps: 30 }, 14)).toBe(
      "On · medium quality (lowered to keep the map smooth) · 30 frames a second here · zoom in past level 16 for buildings"
    );
  });

  it("says why when it cannot run", () => {
    expect(realismStatusText(true, { phase: "unsupported", message: "This browser gives the map WebGL 1 only, and the realistic look needs WebGL 2." }, 17)).toMatch(/WebGL 2/);
  });
});

describe("the switch in Layers", () => {
  beforeEach(() => {
    localStorage.removeItem(KEY);
    useRealismStore.setState({ enabled: false, status: { phase: "off" }, photoOpen: false });
    useMapStore.setState({ is3D: false, zoom: 13, cameraRequest: null } as never);
  });
  afterEach(cleanup);

  it("turns on 3D and brings the camera to street level, tilted, when it is turned on", () => {
    render(<RealismPanel />);
    fireEvent.click(screen.getByRole("checkbox", { name: /Realistic look/ }));
    expect(useRealismStore.getState().enabled).toBe(true);
    expect(useMapStore.getState().is3D).toBe(true);
    const request = useMapStore.getState().cameraRequest as { zoom?: number; pitch?: number } | null;
    expect(request?.zoom).toBeGreaterThanOrEqual(16.6);
    expect(request?.pitch).toBe(64);
    // The settings show once it is on.
    expect(screen.getByLabelText("Quality")).toBeTruthy();
    expect(screen.getByLabelText("Time of day")).toBeTruthy();
    expect(screen.getByLabelText("Colour")).toBeTruthy();
  });

  it("offers the photo only once the view is running", () => {
    useRealismStore.setState({ enabled: true, status: { phase: "loading" } });
    render(<RealismPanel />);
    expect((screen.getByRole("button", { name: /Path-traced photo/ }) as HTMLButtonElement).disabled).toBe(true);
    cleanup();
    useRealismStore.setState({ enabled: true, status: { phase: "on", tier: "high" } });
    render(<RealismPanel />);
    expect((screen.getByRole("button", { name: /Path-traced photo/ }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("says it is heavy, and that the heights are as mapped or estimated", () => {
    render(<RealismPanel />);
    expect(screen.getByText(/works the graphics chip hard/)).toBeTruthy();
    expect(screen.getByText(/mapped\s+where OpenStreetMap has them, estimated where not/)).toBeTruthy();
  });
});

describe("the path-traced photo's dialog", () => {
  afterEach(cleanup);

  it("says so when there is no view to photograph, and closes on Escape", async () => {
    let closed = 0;
    render(<PhotoDialog onClose={() => closed++} />);
    expect(await screen.findByText(/not running, so there is no view to photograph/)).toBeTruthy();
    expect(screen.getByRole("dialog", { name: "Path-traced photo" })).toBeTruthy();
    expect((screen.getByRole("button", { name: "Save image" }) as HTMLButtonElement).disabled).toBe(true);
    // The shared dialog behaviour listens inside the dialog.
    fireEvent.keyDown(screen.getByRole("button", { name: "Close the photo" }), { key: "Escape" });
    expect(closed).toBe(1);
  });
});
