/**
 * Where the sun is, for a place and a moment: the NOAA solar calculator's
 * equations (the same ones as its spreadsheet), good to about a tenth of a
 * degree for this century. The realistic view lights the city from here, so
 * a shadow falls the way it really does at that hour.
 */

export interface SunPosition {
  /** Degrees clockwise from north. */
  azimuth: number;
  /** Degrees above the horizon, with the atmosphere's bending near the horizon. Negative at night. */
  elevation: number;
}

const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;

export function sunPosition(date: Date, lat: number, lon: number): SunPosition {
  const jd = date.getTime() / 86_400_000 + 2_440_587.5;
  const t = (jd - 2_451_545) / 36_525;
  const meanLong = (280.46646 + t * (36000.76983 + t * 0.0003032)) % 360;
  const meanAnom = 357.52911 + t * (35999.05029 - 0.0001537 * t);
  const ecc = 0.016708634 - t * (0.000042037 + 0.0000001267 * t);
  const centre =
    Math.sin(rad(meanAnom)) * (1.914602 - t * (0.004817 + 0.000014 * t)) +
    Math.sin(rad(2 * meanAnom)) * (0.019993 - 0.000101 * t) +
    Math.sin(rad(3 * meanAnom)) * 0.000289;
  const trueLong = meanLong + centre;
  const omega = 125.04 - 1934.136 * t;
  const appLong = trueLong - 0.00569 - 0.00478 * Math.sin(rad(omega));
  const meanObliq = 23 + (26 + (21.448 - t * (46.815 + t * (0.00059 - t * 0.001813))) / 60) / 60;
  const obliq = meanObliq + 0.00256 * Math.cos(rad(omega));
  const declination = deg(Math.asin(Math.sin(rad(obliq)) * Math.sin(rad(appLong))));
  const y = Math.tan(rad(obliq / 2)) ** 2;
  // The equation of time, in minutes.
  const eqTime =
    4 *
    deg(
      y * Math.sin(2 * rad(meanLong)) -
        2 * ecc * Math.sin(rad(meanAnom)) +
        4 * ecc * y * Math.sin(rad(meanAnom)) * Math.cos(2 * rad(meanLong)) -
        0.5 * y * y * Math.sin(4 * rad(meanLong)) -
        1.25 * ecc * ecc * Math.sin(2 * rad(meanAnom))
    );
  const minutes = date.getUTCHours() * 60 + date.getUTCMinutes() + date.getUTCSeconds() / 60 + date.getUTCMilliseconds() / 60_000;
  const trueSolar = (((minutes + eqTime + 4 * lon) % 1440) + 1440) % 1440;
  const hourAngle = trueSolar / 4 < 0 ? trueSolar / 4 + 180 : trueSolar / 4 - 180;
  const cosZenith = Math.sin(rad(lat)) * Math.sin(rad(declination)) + Math.cos(rad(lat)) * Math.cos(rad(declination)) * Math.cos(rad(hourAngle));
  const zenith = deg(Math.acos(Math.max(-1, Math.min(1, cosZenith))));
  const elevation = 90 - zenith;
  // The atmosphere lifts the sun near the horizon (NOAA's approximation).
  const te = Math.tan(rad(elevation));
  const refraction =
    elevation > 85
      ? 0
      : elevation > 5
        ? 58.1 / te - 0.07 / te ** 3 + 0.000086 / te ** 5
        : elevation > -0.575
          ? 1735 + elevation * (-518.2 + elevation * (103.4 + elevation * (-12.79 + elevation * 0.711)))
          : -20.772 / te;
  const apparent = elevation + refraction / 3600;
  const azDenom = Math.cos(rad(lat)) * Math.sin(rad(zenith));
  let azimuth: number;
  if (Math.abs(azDenom) > 0.001) {
    let a = (Math.sin(rad(lat)) * Math.cos(rad(zenith)) - Math.sin(rad(declination))) / azDenom;
    a = Math.max(-1, Math.min(1, a));
    azimuth = 180 - deg(Math.acos(a));
    if (hourAngle > 0) azimuth = -azimuth;
  } else {
    azimuth = lat > 0 ? 180 : 0;
  }
  azimuth = ((azimuth % 360) + 360) % 360;
  return { azimuth, elevation: apparent };
}

/**
 * The sun as a unit vector in the local frame (x east, y up, z south), the
 * direction light comes FROM.
 */
export function sunDirection(sun: SunPosition): [number, number, number] {
  const el = rad(sun.elevation);
  const az = rad(sun.azimuth);
  return [Math.cos(el) * Math.sin(az), Math.sin(el), -Math.cos(el) * Math.cos(az)];
}

/** The looks the time-of-day setting offers, besides the real time now. */
export type TimeOfDay = "now" | "sunrise" | "morning" | "noon" | "golden" | "sunset" | "night";

/**
 * The sun for a setting: the real one now, or a moment today at this place
 * that gives that look (a time found by searching the day, so it is the
 * sun's real path over this place, not a made-up angle).
 */
export function sunForTime(setting: TimeOfDay, now: Date, lat: number, lon: number): { sun: SunPosition; at: Date } {
  if (setting === "now") return { sun: sunPosition(now, lat, lon), at: now };
  // Local solar noon, near enough: 12:00 minus the longitude's share of the day.
  const day = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const noon = day + (12 - lon / 15) * 3_600_000;
  const at = (minutesFromNoon: number) => new Date(noon + minutesFromNoon * 60_000);
  // Searching the morning or the evening for the moment the sun reaches a height.
  const find = (target: number, morning: boolean): Date => {
    let lo = morning ? -12 * 60 : 0;
    let hi = morning ? 0 : 12 * 60;
    for (let i = 0; i < 40; i++) {
      const mid = (lo + hi) / 2;
      const el = sunPosition(at(mid), lat, lon).elevation;
      // Before the crossing: still under the height in the morning, still over it in the evening.
      if (morning ? el < target : el > target) lo = mid;
      else hi = mid;
    }
    return at((lo + hi) / 2);
  };
  const moment =
    setting === "noon"
      ? at(0)
      : setting === "sunrise"
        ? find(2, true)
        : setting === "morning"
          ? find(28, true)
          : setting === "golden"
            ? find(9, false)
            : setting === "sunset"
              ? find(1.5, false)
              : // Night: well after dusk, the sun 25 degrees under the horizon or as low as it gets.
                at(12 * 60 - 60);
  return { sun: sunPosition(moment, lat, lon), at: moment };
}

/**
 * How much the night lights count (windows, ships' and planes' lights): none
 * in daylight, all after dusk, a fade across civil twilight.
 */
export function nightFactor(elevation: number): number {
  if (elevation >= 4) return 0;
  if (elevation <= -6) return 1;
  return (4 - elevation) / 10;
}
