import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { estimatedEndTime, formatCountdown } from "../../src/features/maintenance/countdown";
import { MaintenancePage } from "../../src/features/maintenance/MaintenancePage";
import type { MaintenanceState } from "../../src/services/maintenance";

/**
 * "Show countdown" on the maintenance page (17 December 2026): the switch
 * was saved but the page never counted down.
 */

// 17 December 2026, 4:00 PM in India.
const SAVED = new Date("2026-12-17T10:30:00Z");
const at = (iso: string) => new Date(iso).toISOString();
const end = (text: string) => estimatedEndTime(text, SAVED)?.toISOString() ?? null;

describe("reading the end from the estimate", () => {
  it.each([
    ["About 15 minutes", "2026-12-17T10:45:00.000Z"],
    ["About 30 minutes", "2026-12-17T11:00:00.000Z"],
    ["About 1 hour", "2026-12-17T11:30:00.000Z"],
    ["About 2 hours", "2026-12-17T12:30:00.000Z"],
    ["an hour", "2026-12-17T11:30:00.000Z"],
    ["half an hour", "2026-12-17T11:00:00.000Z"],
    ["1h 30m", "2026-12-17T12:00:00.000Z"],
    ["1.5 hours", "2026-12-17T12:00:00.000Z"],
    ["10:30 PM", "2026-12-17T17:00:00.000Z"],
    ["10:30 pm IST", "2026-12-17T17:00:00.000Z"],
    ["22:30", "2026-12-17T17:00:00.000Z"],
    ["6 PM UTC", "2026-12-17T18:00:00.000Z"],
    // Earlier than when it was saved: the next day.
    ["9:00 AM", "2026-12-18T03:30:00.000Z"],
    ["2026-12-17T20:00:00+05:30", "2026-12-17T14:30:00.000Z"],
  ])("%s", (text, expected) => {
    expect(end(text)).toBe(expected);
  });

  it.each(["Later today", "Soon", "", "Back when it's done", "13:75", "25 pm"])("has no countdown for %j", (text) => {
    expect(end(text)).toBeNull();
  });
});

describe("the countdown's wording", () => {
  it("is short and stops at zero", () => {
    expect(formatCountdown(65 * 60_000)).toBe("1 h 05 min");
    expect(formatCountdown(23 * 60_000 + 10_000)).toBe("23 min 10 s");
    expect(formatCountdown(45_000)).toBe("45 s");
    expect(formatCountdown(0)).toBeNull();
    expect(formatCountdown(-5)).toBeNull();
  });
});

function state(partial: Partial<MaintenanceState>): MaintenanceState {
  return {
    enabled: true,
    type: "scheduled",
    title: "Back soon",
    message: "Upgrading the map.",
    estimatedEnd: "About 30 minutes",
    supportInfo: null,
    showStatus: false,
    showCountdown: true,
    startedAt: at("2026-12-17T10:29:00Z"),
    updatedAt: at("2026-12-17T10:30:00Z"),
    ...partial,
  };
}

describe("the maintenance page", () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("counts down to the estimate each second, then says it should be back", () => {
    vi.useFakeTimers({ now: new Date("2026-12-17T10:36:50Z") });
    render(<MaintenancePage state={state({})} lastChecked={null} />);
    expect(screen.getByRole("timer").textContent).toBe("Back in about 23 min 10 s");
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.getByRole("timer").textContent).toBe("Back in about 23 min 09 s");
    act(() => {
      vi.advanceTimersByTime(24 * 60_000);
    });
    expect(screen.getByRole("timer").textContent).toBe("Should be back any moment now.");
  });

  it("shows no countdown when the switch is off, or the estimate names no time", () => {
    vi.useFakeTimers({ now: new Date("2026-12-17T10:36:50Z") });
    const { rerender } = render(<MaintenancePage state={state({ showCountdown: false })} lastChecked={null} />);
    expect(screen.queryByRole("timer")).toBeNull();
    rerender(<MaintenancePage state={state({ estimatedEnd: "Later today" })} lastChecked={null} />);
    expect(screen.queryByRole("timer")).toBeNull();
    // The estimate itself still shows as typed.
    expect(screen.getByText("Later today")).toBeTruthy();
  });
});
