import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { TravelPlanner } from "../../src/features/travel/TravelPlanner";
import { useLocationStore } from "../../src/stores/locationStore";

/*
  Reported 17 December 2026: "in plan outside india for travel, movies like
  district, redbus these apps wont be available fix that".
*/
const place = (name: string, country: string, countryCode: string) => ({
  lat: 0,
  lon: 0,
  name,
  displayName: `${name}, ${country}`,
  address: { city: name, country, countryCode },
  source: "OpenStreetMap / Nominatim",
});

afterEach(() => {
  cleanup();
  useLocationStore.setState({ selectedLocation: null });
});

const links = () => screen.getAllByRole("link").map((a) => a.textContent?.replace(" ↗", ""));

describe("the travel planner abroad", () => {
  it("offers London's apps for a place in London, and says why", () => {
    useLocationStore.setState({ selectedLocation: place("London", "United Kingdom", "GB") as never });
    render(<TravelPlanner />);
    expect(links()).toEqual(expect.arrayContaining(["Trainline", "National Rail", "National Express", "Google showtimes"]));
    for (const app of ["IRCTC", "redBus", "AbhiBus", "BookMyShow", "District"]) expect(links()).not.toContain(app);
    expect(screen.getByLabelText("Booking apps for")).toHaveProperty("value", "gb");
    expect(screen.getByText(/United Kingdom, from United Kingdom\./)).toBeTruthy();
  });

  it("keeps India's apps for a place in India", () => {
    useLocationStore.setState({ selectedLocation: place("Hyderabad", "India", "IN") as never });
    render(<TravelPlanner />);
    expect(links()).toEqual(expect.arrayContaining(["IRCTC", "ConfirmTkt", "redBus", "AbhiBus", "BookMyShow", "District"]));
  });

  it("lets the visitor switch the region by hand", () => {
    useLocationStore.setState({ selectedLocation: place("Hyderabad", "India", "IN") as never });
    render(<TravelPlanner />);
    fireEvent.change(screen.getByLabelText("Booking apps for"), { target: { value: "sea" } });
    expect(links()).toContain("12Go");
    expect(links()).not.toContain("redBus");
    expect(screen.getByText(/Southeast Asia, chosen by you\./)).toBeTruthy();
  });
});
