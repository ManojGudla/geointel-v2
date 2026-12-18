import { describe, expect, it } from "vitest";
import { bookingRegion, regionFromCountry, regionFromTimeZone } from "../../src/lib/bookingRegion";
import { busLinks, movieLinks, trainLinks } from "../../src/features/travel/providers";
import { bookingLinks } from "../../src/features/routing/bookingLinks";
import type { RoutePoint } from "../../src/stores/routeStore";

/*
  Reported 17 December 2026: "in plan outside india for travel, movies like
  district, redbus these apps wont be available fix that". The Travel
  planner offered IRCTC, redBus, BookMyShow and District, and "Book a ride"
  offered Rapido and Ola, for a place anywhere in the world.
*/
const INDIA_ONLY = ["IRCTC", "ConfirmTkt", "redBus", "AbhiBus", "BookMyShow", "District", "Rapido", "Ola"];

describe("the booking region", () => {
  it("comes from the place's country first", () => {
    expect(regionFromCountry("IN")).toBe("in");
    expect(regionFromCountry("in")).toBe("in");
    expect(regionFromCountry("GB")).toBe("gb");
    expect(regionFromCountry("FR")).toBe("eu");
    expect(regionFromCountry("US")).toBe("us");
    expect(regionFromCountry("CA")).toBe("ca");
    expect(regionFromCountry("TH")).toBe("sea");
    expect(regionFromCountry("AE")).toBe("me");
    expect(regionFromCountry("JP")).toBe("world");
    expect(regionFromCountry("")).toBeNull();
    expect(regionFromCountry(undefined)).toBeNull();
    expect(bookingRegion("FR", "Asia/Kolkata")).toEqual({ region: "eu", basis: "place" });
  });

  it("falls back to the browser's time zone, then to India", () => {
    expect(regionFromTimeZone("Asia/Kolkata")).toBe("in");
    expect(regionFromTimeZone("Asia/Calcutta")).toBe("in");
    expect(regionFromTimeZone("Europe/London")).toBe("gb");
    expect(regionFromTimeZone("Europe/Berlin")).toBe("eu");
    expect(regionFromTimeZone("Europe/Moscow")).toBe("world");
    expect(regionFromTimeZone("America/New_York")).toBe("us");
    expect(regionFromTimeZone("America/Indiana/Indianapolis")).toBe("us");
    expect(regionFromTimeZone("America/Toronto")).toBe("ca");
    expect(regionFromTimeZone("America/Sao_Paulo")).toBe("world");
    expect(regionFromTimeZone("Asia/Singapore")).toBe("sea");
    expect(regionFromTimeZone("Asia/Dubai")).toBe("me");
    expect(bookingRegion(undefined, "Europe/London")).toEqual({ region: "gb", basis: "timeZone" });
    expect(bookingRegion(undefined, null)).toEqual({ region: "in", basis: "default" });
  });
});

describe("the travel planner's apps by region", () => {
  it("keeps India's apps for India", () => {
    expect(trainLinks("Hyderabad", "Delhi", "in").map((l) => l.label)).toEqual(["IRCTC", "ConfirmTkt"]);
    expect(busLinks("Hyderabad", "Bangalore", "in").map((l) => l.label)).toEqual(["redBus", "AbhiBus"]);
    expect(movieLinks("Hyderabad", "in").map((l) => l.label)).toEqual(["BookMyShow", "District"]);
  });

  it("never offers India's apps anywhere else", () => {
    for (const region of ["gb", "eu", "us", "ca", "sea", "me", "world"] as const) {
      const labels = [...trainLinks("A", "B", region), ...busLinks("A", "B", region), ...movieLinks("A", region)].map((l) => l.label);
      for (const app of INDIA_ONLY) expect(labels, `${app} in ${region}`).not.toContain(app);
      expect(labels.length, region).toBeGreaterThanOrEqual(6);
    }
  });

  it("prefills the route pages whose address scheme was checked", () => {
    expect(trainLinks("London", "Manchester", "gb")[0].url).toBe("https://www.thetrainline.com/train-times/london-to-manchester");
    expect(trainLinks("Paris", "Amsterdam", "eu")[0].url).toBe("https://www.thetrainline.com/en/train-times/paris-to-amsterdam");
    expect(trainLinks("Bangkok", "Chiang Mai", "sea")[0].url).toBe("https://12go.asia/en/travel/bangkok/chiang-mai");
    expect(trainLinks("Tokyo", "Kyoto", "world")[0].url).toBe("https://www.rome2rio.com/s/Tokyo/Kyoto");
    expect(busLinks("New York", "Boston", "ca")[0].url).toBe("https://www.rome2rio.com/s/New-York/Boston");
    expect(trainLinks("Zürich", "Genève", "eu")[0].url).toBe("https://www.thetrainline.com/en/train-times/zurich-to-geneve");
  });

  it("says which links open unprefilled, so nothing pretends to have searched", () => {
    const amtrak = trainLinks("New York", "Boston", "us").find((l) => l.label === "Amtrak")!;
    expect(amtrak.url).toBe("https://www.amtrak.com/");
    expect(amtrak.note).toMatch(/search your route there/);
  });

  it("finds films with Google outside India, and Fandango in the United States", () => {
    expect(movieLinks("London", "gb").map((l) => l.label)).toEqual(["Google showtimes", "Cinemas on Google Maps"]);
    expect(movieLinks("London", "gb")[0].url).toBe("https://www.google.com/search?q=showtimes%20in%20London");
    expect(movieLinks("Chicago", "us").map((l) => l.label)).toEqual(["Fandango", "Google showtimes"]);
  });
});

describe("the ride apps by region", () => {
  const from: RoutePoint = { lat: 48.8566, lon: 2.3522, displayName: "Paris", name: "Paris" };
  const to: RoutePoint = { lat: 48.8584, lon: 2.2945, displayName: "Eiffel Tower", name: "Eiffel Tower" };
  const labels = (region: Parameters<typeof bookingLinks>[3]) => bookingLinks(from, to, "car", region).map((l) => l.label);

  it("offers Rapido and Ola only in India", () => {
    expect(labels("in")).toEqual(["Uber", "Rapido", "Ola", "Google Maps", "Apple Maps"]);
    expect(labels("eu")).toEqual(["Uber", "Bolt", "Google Maps", "Apple Maps"]);
    expect(labels("us")).toEqual(["Uber", "Lyft", "Google Maps", "Apple Maps"]);
    expect(labels("me")).toEqual(["Uber", "Careem", "Google Maps", "Apple Maps"]);
    expect(labels("world")).toEqual(["Uber", "Google Maps", "Apple Maps"]);
  });

  it("offers Grab, not Uber, in Southeast Asia", () => {
    expect(labels("sea")).toEqual(["Grab", "Google Maps", "Apple Maps"]);
  });
});
