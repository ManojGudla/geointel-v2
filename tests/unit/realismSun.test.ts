import { describe, expect, it } from "vitest";
import { nightFactor, sunDirection, sunForTime, sunPosition } from "@/features/map/realism/sun";

/*
  The sun's position against what is known about it, not against the same
  formula: the noon height follows from the latitude and the sun's
  declination (about -22.9 degrees on 2 January), the equinox sun stands over
  the equator at noon, and the June solstice sun over the Tropic of Cancer.
*/

const HYDERABAD = { lat: 17.385, lon: 78.4867 };

describe("the sun's position", () => {
  it("stands due south of Hyderabad at solar noon on 2 January 2027, 49.7 degrees up", () => {
    // Solar noon there: 12:00 minus 78.4867 / 15 hours, plus 4 minutes for the equation of time: 06:50 UTC.
    const sun = sunPosition(new Date("2027-01-02T06:50:00Z"), HYDERABAD.lat, HYDERABAD.lon);
    expect(sun.elevation).toBeGreaterThan(49.4);
    expect(sun.elevation).toBeLessThan(50.0);
    expect(Math.abs(sun.azimuth - 180)).toBeLessThan(1.5);
  });

  it("is overhead at the equator at noon on the March 2026 equinox", () => {
    // The equinox was at 14:46 UTC on 20 March 2026; noon at 39.5 W is then.
    const sun = sunPosition(new Date("2026-03-20T14:46:00Z"), 0, -39.5);
    expect(sun.elevation).toBeGreaterThan(89.3);
  });

  it("is overhead on the Tropic of Cancer at noon on the June solstice", () => {
    // Noon at 1.5 W that day: 12:06 for the longitude, plus 1.7 minutes for the equation of time.
    const sun = sunPosition(new Date("2026-06-21T12:08:00Z"), 23.44, -1.5);
    expect(sun.elevation).toBeGreaterThan(89.3);
  });

  it("rises in the east and sets in the west, and is down at midnight", () => {
    const morning = sunPosition(new Date("2027-01-02T01:30:00Z"), HYDERABAD.lat, HYDERABAD.lon);
    const evening = sunPosition(new Date("2027-01-02T12:30:00Z"), HYDERABAD.lat, HYDERABAD.lon);
    const midnight = sunPosition(new Date("2027-01-02T18:40:00Z"), HYDERABAD.lat, HYDERABAD.lon);
    expect(morning.azimuth).toBeGreaterThan(90);
    expect(morning.azimuth).toBeLessThan(135);
    expect(evening.azimuth).toBeGreaterThan(225);
    expect(evening.azimuth).toBeLessThan(270);
    expect(midnight.elevation).toBeLessThan(-40);
  });

  it("points the light's direction up and to the south at noon", () => {
    const [x, y, z] = sunDirection({ azimuth: 180, elevation: 50 });
    expect(y).toBeCloseTo(Math.sin((50 * Math.PI) / 180), 6);
    // South is +z in the local frame.
    expect(z).toBeGreaterThan(0.6);
    expect(Math.abs(x)).toBeLessThan(1e-9);
  });
});

describe("the time-of-day looks", () => {
  const now = new Date("2027-01-02T07:35:00Z");
  it("finds the real sunrise and sunset heights over the place", () => {
    const rise = sunForTime("sunrise", now, HYDERABAD.lat, HYDERABAD.lon);
    const set = sunForTime("sunset", now, HYDERABAD.lat, HYDERABAD.lon);
    expect(rise.sun.elevation).toBeCloseTo(2, 0);
    expect(rise.sun.azimuth).toBeLessThan(180);
    expect(set.sun.elevation).toBeCloseTo(1.5, 0);
    expect(set.sun.azimuth).toBeGreaterThan(180);
    // Sunrise in Hyderabad in early January is a little before 07:00 IST (01:30 UTC).
    expect(rise.at.getUTCHours()).toBe(1);
  });

  it("keeps the real sun for 'now'", () => {
    expect(sunForTime("now", now, HYDERABAD.lat, HYDERABAD.lon).sun).toEqual(sunPosition(now, HYDERABAD.lat, HYDERABAD.lon));
  });

  it("turns the night lights on through twilight", () => {
    expect(nightFactor(20)).toBe(0);
    expect(nightFactor(-10)).toBe(1);
    expect(nightFactor(-1)).toBeCloseTo(0.5, 6);
  });
});
