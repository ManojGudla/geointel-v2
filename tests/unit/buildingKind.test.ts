import { describe, expect, it } from "vitest";
import { buildingKind, buildingLevels } from "../../api/_routes/buildings";

/*
  What the buildings answer says each building is (2 January 2027): its
  OpenStreetMap kind and floors, where mapped, for the realistic look's
  walls. Only plain words and whole numbers go out.
*/

describe("a building's kind", () => {
  it("is the building tag, or building:use where that only says yes", () => {
    expect(buildingKind({ building: "apartments" })).toBe("apartments");
    expect(buildingKind({ building: "yes", "building:use": "office" })).toBe("office");
    expect(buildingKind({ "building:part": "tower" })).toBe("tower");
  });

  it("is nothing for yes, no, or anything that is not a plain word", () => {
    expect(buildingKind({ building: "yes" })).toBeUndefined();
    expect(buildingKind({ building: "no" })).toBeUndefined();
    expect(buildingKind({ building: "<script>" })).toBeUndefined();
    expect(buildingKind({ building: "House" })).toBe("house");
    expect(buildingKind(undefined)).toBeUndefined();
  });
});

describe("a building's floors", () => {
  it("is building:levels as a whole number", () => {
    expect(buildingLevels({ "building:levels": "12" })).toBe(12);
    expect(buildingLevels({ "building:levels": "3.5" })).toBe(4);
  });

  it("is nothing when it is not a sensible number", () => {
    expect(buildingLevels({ "building:levels": "many" })).toBeUndefined();
    expect(buildingLevels({ "building:levels": "0" })).toBeUndefined();
    expect(buildingLevels({ "building:levels": "900" })).toBeUndefined();
    expect(buildingLevels({})).toBeUndefined();
  });
});
