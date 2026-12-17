import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Component, type ReactNode } from "react";

/**
 * MOCK: every fetch the report's panels make is a stand-in that never
 * answers, so this checks the report itself, not the providers.
 *
 * Found 17 December 2026 while adding the location PDF: the report called
 * a hook (useSurface) after "if (!isOpen) return null", so closing it, or
 * opening it before a place was picked, broke React's rules of hooks and
 * the panel crashed into its error message.
 */
vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));

const { AreaReport } = await import("../../src/features/report/AreaReport");
const { useReportStore } = await import("../../src/stores/reportStore");
const { useLocationStore } = await import("../../src/stores/locationStore");

const KOTI = { lat: 17.3857, lon: 78.4867, name: "Koti", displayName: "Koti, Hyderabad", address: { city: "Hyderabad", countryCode: "IN" }, source: "test" };

class Boundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    return this.state.error ? <p role="alert">crashed: {this.state.error.message}</p> : this.props.children;
  }
}

function renderReport() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <Boundary>
        <AreaReport />
      </Boundary>
    </QueryClientProvider>
  );
}

afterEach(() => {
  cleanup();
  useReportStore.setState({ isOpen: false });
  useLocationStore.setState({ selectedLocation: null });
});

describe("the area report", () => {
  it("opens, closes and opens again without crashing", () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    useLocationStore.setState({ selectedLocation: KOTI as never });
    useReportStore.setState({ isOpen: true });
    renderReport();
    expect(screen.getByRole("dialog", { name: "Area report" })).toBeTruthy();
    act(() => useReportStore.setState({ isOpen: false }));
    expect(screen.queryByRole("alert")).toBeNull();
    act(() => useReportStore.setState({ isOpen: true }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("dialog", { name: "Area report" })).toBeTruthy();
    quiet.mockRestore();
  });

  it("opens before a place is picked, then shows the place once one is", () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    useReportStore.setState({ isOpen: true });
    renderReport();
    act(() => useLocationStore.setState({ selectedLocation: KOTI as never }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("dialog", { name: "Area report" })).toBeTruthy();
    quiet.mockRestore();
  });
});
