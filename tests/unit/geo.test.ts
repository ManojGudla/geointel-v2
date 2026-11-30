import { describe, expect, it } from "vitest";
import { areaView } from "../../src/features/map/geo";

describe("showing a searched area whole (areaView)", () => {
  // Reported 30 November 2026: "Mexico" opened at street level in a field.
  it("fits a country's box, west-south to east-north", () => {
    // Nominatim's box for Mexico, as [west, south, east, north].
    expect(areaView([-118.65, 14.39, -86.49, 32.72], { lat: 23.66, lon: -102.01 })).toEqual({
      kind: "fit",
      bounds: [
        [-118.65, 14.39],
        [-86.49, 32.72],
      ],
    });
  });

  it("centres a world-wide box on the place itself, not on the box's middle", () => {
    // The United States' box runs from -180 to 180 because of its Pacific islands.
    expect(areaView([-180, -14.76, 180, 71.6], { lat: 39.78, lon: -100.45 })).toEqual({ kind: "wide", center: [-100.45, 39.78], zoom: 3 });
  });

  it("leaves a building or a street at street level", () => {
    expect(areaView([78.3477, 17.4195, 78.3482, 17.4199], { lat: 17.4197, lon: 78.3479 })).toBeNull();
    expect(areaView(undefined, { lat: 0, lon: 0 })).toBeNull();
  });

  it("ignores a box that is the wrong way round or not numbers", () => {
    expect(areaView([10, 5, -10, 6], { lat: 5.5, lon: 0 })).toBeNull();
    expect(areaView([0, 1, Number.NaN, 2], { lat: 1.5, lon: 0 })).toBeNull();
  });
});
