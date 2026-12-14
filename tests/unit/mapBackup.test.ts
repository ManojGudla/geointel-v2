import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * overpassOrBackup (api/_lib/mapBackup.ts): Overpass first, the backup when
 * it fails, is slow, or is known to be failing. Plain functions stand in for
 * both sides (MOCK), and the Overpass health this server keeps is replaced.
 */

const health = vi.hoisted(() => ({ status: "unknown" as "unknown" | "degraded" }));
vi.mock("../../api/_lib/overpass", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../api/_lib/overpass")>();
  return { ...real, getOverpassHealth: vi.fn(() => ({ status: health.status, checkedAt: null })) };
});

import { overpassOrBackup } from "../../api/_lib/mapBackup";

afterEach(() => {
  vi.useRealTimers();
  health.status = "unknown";
});

const never = () => new Promise<never>(() => {});

describe("overpassOrBackup", () => {
  it("never asks the backup when Overpass answers in time", async () => {
    const backup = vi.fn(async () => "tiles");
    expect(await overpassOrBackup(async () => "overpass", backup, { label: "test" })).toEqual({ kind: "overpass", value: "overpass" });
    expect(backup).not.toHaveBeenCalled();
  });

  it("gives the backup's answer when Overpass fails, and the failure when the backup has nothing", async () => {
    const error = new Error("all mirrors failed");
    expect(await overpassOrBackup(() => Promise.reject(error), async () => "tiles", { label: "test" })).toEqual({ kind: "backup", value: "tiles" });
    expect(await overpassOrBackup(() => Promise.reject(error), async () => null, { label: "test" })).toEqual({ kind: "failed", error });
  });

  it("treats a backup that throws as one with nothing, once", async () => {
    const backup = vi.fn(async () => {
      throw new Error("tiles down");
    });
    const result = await overpassOrBackup(() => Promise.reject(new Error("down")), backup, { label: "test" });
    expect(result.kind).toBe("failed");
    expect(backup).toHaveBeenCalledTimes(1);
  });

  it("asks the backup first while Overpass is known to be failing, and still tries Overpass when the backup has nothing", async () => {
    health.status = "degraded";
    const overpass = vi.fn(async () => "overpass");
    expect(await overpassOrBackup(overpass, async () => "tiles", { label: "test" })).toEqual({ kind: "backup", value: "tiles" });
    expect(overpass).not.toHaveBeenCalled();
    const backup = vi.fn(async () => null);
    expect(await overpassOrBackup(overpass, backup, { label: "test" })).toEqual({ kind: "overpass", value: "overpass" });
    expect(backup).toHaveBeenCalledTimes(1);
  });

  it("asks the backup after the head start, and waits for Overpass when the backup has nothing", async () => {
    vi.useFakeTimers();
    let answer: (value: string) => void = () => {};
    const slow = () => new Promise<string>((resolve) => (answer = resolve));
    const backup = vi.fn(async () => null);
    const pending = overpassOrBackup(slow, backup, { label: "test", headStartMs: 1_000 });
    await vi.advanceTimersByTimeAsync(999);
    expect(backup).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2);
    expect(backup).toHaveBeenCalledTimes(1);
    answer("overpass, late");
    expect(await pending).toEqual({ kind: "overpass", value: "overpass, late" });
  });

  it("takes the backup's answer when Overpass is still silent after the head start", async () => {
    vi.useFakeTimers();
    const pending = overpassOrBackup(never, async () => "tiles", { label: "test", headStartMs: 1_000 });
    await vi.advanceTimersByTimeAsync(1_001);
    expect(await pending).toEqual({ kind: "backup", value: "tiles" });
  });
});
