import { describe, expect, it } from "vitest";
import { parseDistanceQuestion } from "../../src/features/ai/distanceQuestion";

/*
  Reported 17 December 2026: "How far is Golconda Fort from here?" was
  answered "I do not have data for Golconda Fort", and "how far is Charminar
  from Golconda Fort" moved the map to Golconda Fort.
*/
describe("parseDistanceQuestion", () => {
  it("reads how far, directions and how-to-get-there questions", () => {
    expect(parseDistanceQuestion("How far is Golconda Fort from here?")).toEqual({ to: "Golconda Fort", from: null, fromMe: false, mode: "car" });
    expect(parseDistanceQuestion("how far is golconda fort")).toMatchObject({ to: "golconda fort", from: null });
    expect(parseDistanceQuestion("how far is Charminar from Golconda Fort")).toMatchObject({ to: "Charminar", from: "Golconda Fort" });
    expect(parseDistanceQuestion("distance to Hussain Sagar")).toMatchObject({ to: "Hussain Sagar", from: null });
    expect(parseDistanceQuestion("distance from Koti to Charminar")).toMatchObject({ to: "Charminar", from: "Koti" });
    expect(parseDistanceQuestion("What is the distance between Koti and Charminar?")).toMatchObject({ to: "Charminar", from: "Koti" });
    expect(parseDistanceQuestion("how do I get to Salar Jung Museum")).toMatchObject({ to: "Salar Jung Museum" });
    expect(parseDistanceQuestion("How to reach Gachibowli from my location")).toMatchObject({ to: "Gachibowli", from: null, fromMe: true });
    expect(parseDistanceQuestion("how long to reach Gachibowli from here")).toMatchObject({ to: "Gachibowli", from: null });
    expect(parseDistanceQuestion("directions to Hitech City")).toMatchObject({ to: "Hitech City" });
    expect(parseDistanceQuestion("take me to Inorbit Mall")).toMatchObject({ to: "Inorbit Mall" });
    expect(parseDistanceQuestion("Golconda ki route")).toMatchObject({ to: "Golconda" });
    expect(parseDistanceQuestion("Golconda kitna door hai")).toMatchObject({ to: "Golconda" });
    expect(parseDistanceQuestion("Golconda entha dooram")).toMatchObject({ to: "Golconda" });
  });

  it("reads the travel mode", () => {
    expect(parseDistanceQuestion("how long to walk to Charminar")).toMatchObject({ to: "Charminar", mode: "walk" });
    expect(parseDistanceQuestion("how far is Koti by bike")).toMatchObject({ to: "Koti", mode: "bike" });
  });

  it("leaves everything else alone", () => {
    for (const q of [
      "how far is it",
      "how do I get there",
      "how far is the nearest hospital",
      "directions not working",
      "how do I get to the 3D view",
      "hospitals near Charminar",
      "who is Seema",
      "is this area safe at night?",
      "how far is 5 km",
    ]) {
      expect(parseDistanceQuestion(q), q).toBeNull();
    }
  });
});
