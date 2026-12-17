import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

/**
 * The tools under the search box, folded into one row on 6 December 2026
 * ("it is occupying more space, and people repeatedly ask how to use it").
 * MOCK: the evidence query, the near-me search and the place selection are
 * stand-ins, so these prove what the row offers and opens, not the searches.
 */
vi.mock("@/features/gis/useGisEvidence", () => ({ useGisEvidence: () => ({ data: undefined }) }));
const search = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("@/features/location/NearMeChips", async () => {
  const real = await vi.importActual<typeof import("../../src/features/location/NearMeChips")>("../../src/features/location/NearMeChips");
  return { ...real, useNearMeSearch: () => ({ busy: null, search }) };
});
vi.mock("@/features/location/selectPoint", () => ({ selectMapPoint: vi.fn(async () => undefined) }));

import { QuickActions } from "../../src/features/workspace/QuickActions";
import { useHelpStore } from "../../src/stores/helpStore";
import { useShellStore } from "../../src/stores/shellStore";

function renderRow() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <QuickActions />
    </QueryClientProvider>
  );
}

beforeEach(() => search.mockClear());
afterEach(cleanup);

describe("the tools under the search box", () => {
  it("is one row of seven tools, with the near-me categories folded into Nearby", () => {
    renderRow();
    const row = document.querySelector(".quick-actions__row")!;
    const labels = [...row.querySelectorAll("button")].map((b) => b.textContent!.replace(/\s+/g, " ").trim());
    expect(labels).toEqual(["Directions", "What's here", "Site plans", "Nearby ▾", "Measure", "PDF report", "Guide"]);
    // Each with its line icon, hidden from screen readers (emoji until 17 December 2026).
    for (const button of row.querySelectorAll("button")) expect(button.querySelector('svg[aria-hidden="true"]'), button.textContent!).not.toBeNull();
    // No second row of chips until asked for.
    expect(screen.queryByRole("button", { name: /Fuel/ })).toBeNull();
  });

  it("opens every near-me search from Nearby, and none is lost", () => {
    renderRow();
    const nearby = screen.getByRole("button", { name: /Nearby/ });
    expect(nearby.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(nearby);
    expect(nearby.getAttribute("aria-expanded")).toBe("true");
    for (const label of ["Everything nearby", "Fuel", "ATM", "Hospital", "Food", "Metro & bus", "Pharmacy", "Café"]) {
      expect(screen.getByRole("button", { name: new RegExp(label) })).toBeTruthy();
    }
    fireEvent.click(screen.getByRole("button", { name: /ATM/ }));
    expect(search).toHaveBeenCalledWith(expect.objectContaining({ id: "atms", label: "ATM" }));
  });

  it("closes the drawer with Escape, or by pressing Nearby again", () => {
    renderRow();
    const nearby = screen.getByRole("button", { name: /Nearby/ });
    fireEvent.click(nearby);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("button", { name: /Fuel/ })).toBeNull();
    fireEvent.click(nearby);
    fireEvent.click(nearby);
    expect(screen.queryByRole("button", { name: /Fuel/ })).toBeNull();
  });

  it("says in one line what each tool does, and links to the full guide", () => {
    renderRow();
    fireEvent.click(screen.getByRole("button", { name: /Guide/ }));
    const guide = document.getElementById("quick-actions-guide")!;
    for (const tool of ["Search", "Directions", "What's here", "Site plans", "Nearby", "Measure", "PDF report", "Ask maNOWj"]) {
      expect(guide.textContent).toContain(tool);
    }
    fireEvent.click(screen.getByRole("button", { name: "Full guide" }));
    expect(useHelpStore.getState().isOpen).toBe(true);
    expect(document.getElementById("quick-actions-guide")).toBeNull();
  });

  it("still opens everything near the place from inside Nearby", () => {
    renderRow();
    fireEvent.click(screen.getByRole("button", { name: /Nearby/ }));
    fireEvent.click(screen.getByRole("button", { name: /Everything nearby/ }));
    expect(useShellStore.getState().section).toBe("place");
    expect(useShellStore.getState().open).toBe(true);
  });
});
