/**
 * Which booking apps to offer, by where the trip is.
 *
 * Reported 17 December 2026: "in plan outside india for travel, movies like
 * district, redbus these apps wont be available fix that". IRCTC, redBus,
 * BookMyShow, District, Rapido and Ola work only in India, and Uber has not
 * worked in Southeast Asia since 2018 (Grab took it over there). So the
 * Travel planner and "Book a ride" now offer the apps that work where the
 * place is, and the visitor can switch the region by hand.
 *
 * The region comes from the selected place's country (ISO 3166-1 alpha-2,
 * from the geocoder). With no place, it comes from the browser's time zone,
 * and with neither it is India, where most visitors are.
 */
export type BookingRegion = "in" | "gb" | "eu" | "us" | "ca" | "sea" | "me" | "world";

export const BOOKING_REGIONS: ReadonlyArray<{ id: BookingRegion; label: string }> = [
  { id: "in", label: "India" },
  { id: "gb", label: "United Kingdom" },
  { id: "eu", label: "Europe" },
  { id: "us", label: "United States" },
  { id: "ca", label: "Canada" },
  { id: "sea", label: "Southeast Asia" },
  { id: "me", label: "Gulf countries" },
  { id: "world", label: "Anywhere else" },
];

export function regionLabel(region: BookingRegion): string {
  return BOOKING_REGIONS.find((r) => r.id === region)?.label ?? "Anywhere else";
}

/** The European Union, the rest of the Schengen area and the Western Balkans: Trainline, Omio and FlixBus cover them. */
const EUROPE = new Set([
  "AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR", "HU", "IE", "IT", "LV", "LT", "LU", "MT", "NL",
  "PL", "PT", "RO", "SK", "SI", "ES", "SE", "CH", "NO", "IS", "LI", "MC", "SM", "AD", "VA", "AL", "BA", "ME", "MK", "RS",
  "XK", "MD", "UA",
]);
const SOUTHEAST_ASIA = new Set(["TH", "VN", "MY", "SG", "ID", "PH", "KH", "LA", "MM", "BN", "TL"]);
const GULF = new Set(["AE", "SA", "QA", "OM", "BH", "KW", "JO"]);

/** The region for a country code, or null when there is no usable code. */
export function regionFromCountry(code: string | null | undefined): BookingRegion | null {
  const c = code?.trim().toUpperCase();
  if (!c || !/^[A-Z]{2}$/.test(c)) return null;
  if (c === "IN") return "in";
  if (c === "GB" || c === "IM" || c === "JE" || c === "GG") return "gb";
  if (c === "US" || c === "PR") return "us";
  if (c === "CA") return "ca";
  if (EUROPE.has(c)) return "eu";
  if (SOUTHEAST_ASIA.has(c)) return "sea";
  if (GULF.has(c)) return "me";
  return "world";
}

const UK_ZONES = new Set(["Europe/London", "Europe/Belfast", "Europe/Isle_of_Man", "Europe/Jersey", "Europe/Guernsey"]);
/** Europe/* zones outside the countries above. */
const NOT_EUROPE_ZONES = new Set([
  "Europe/Moscow", "Europe/Istanbul", "Europe/Minsk", "Europe/Kaliningrad", "Europe/Samara", "Europe/Volgograd", "Europe/Saratov",
  "Europe/Ulyanovsk", "Europe/Astrakhan", "Europe/Kirov",
]);
const CANADA_ZONES = new Set([
  "America/Toronto", "America/Vancouver", "America/Edmonton", "America/Winnipeg", "America/Halifax", "America/St_Johns",
  "America/Regina", "America/Moncton", "America/Whitehorse", "America/Yellowknife", "America/Iqaluit", "America/Glace_Bay",
  "America/Goose_Bay", "America/Swift_Current", "America/Dawson_Creek", "America/Creston", "America/Fort_Nelson",
  "America/Dawson", "America/Rankin_Inlet", "America/Resolute", "America/Cambridge_Bay", "America/Inuvik", "America/Atikokan",
  "America/Blanc-Sablon", "America/Montreal", "America/Nipigon", "America/Thunder_Bay", "America/Rainy_River",
  "America/Pangnirtung",
]);
const US_ZONES = new Set([
  "America/New_York", "America/Chicago", "America/Denver", "America/Phoenix", "America/Los_Angeles", "America/Anchorage",
  "America/Detroit", "America/Boise", "America/Juneau", "America/Sitka", "America/Nome", "America/Adak", "America/Menominee",
  "America/Yakutat", "America/Metlakatla", "America/Puerto_Rico", "Pacific/Honolulu",
]);
const SOUTHEAST_ASIA_ZONES = new Set([
  "Asia/Bangkok", "Asia/Ho_Chi_Minh", "Asia/Saigon", "Asia/Kuala_Lumpur", "Asia/Kuching", "Asia/Singapore", "Asia/Jakarta",
  "Asia/Makassar", "Asia/Jayapura", "Asia/Pontianak", "Asia/Manila", "Asia/Phnom_Penh", "Asia/Vientiane", "Asia/Yangon",
  "Asia/Rangoon", "Asia/Brunei", "Asia/Dili",
]);
const GULF_ZONES = new Set(["Asia/Dubai", "Asia/Riyadh", "Asia/Qatar", "Asia/Muscat", "Asia/Bahrain", "Asia/Kuwait", "Asia/Amman"]);

/** The region for an IANA time zone, or null when there is none. */
export function regionFromTimeZone(zone: string | null | undefined): BookingRegion | null {
  if (!zone) return null;
  if (zone === "Asia/Kolkata" || zone === "Asia/Calcutta") return "in";
  if (UK_ZONES.has(zone)) return "gb";
  if (US_ZONES.has(zone) || zone.startsWith("America/Indiana/") || zone.startsWith("America/Kentucky/") || zone.startsWith("America/North_Dakota/")) return "us";
  if (CANADA_ZONES.has(zone)) return "ca";
  if ((zone.startsWith("Europe/") && !NOT_EUROPE_ZONES.has(zone)) || ["Atlantic/Canary", "Atlantic/Madeira", "Atlantic/Azores", "Atlantic/Reykjavik"].includes(zone)) return "eu";
  if (SOUTHEAST_ASIA_ZONES.has(zone)) return "sea";
  if (GULF_ZONES.has(zone)) return "me";
  return "world";
}

/** The browser's own time zone, or null where it cannot be read. */
export function browserTimeZone(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
}

/** Where the region came from, for the line under the picker. */
export type RegionBasis = "place" | "timeZone" | "default";

/** The booking region: the place's country first, then the browser's time zone, then India. */
export function bookingRegion(
  countryCode: string | null | undefined,
  zone: string | null | undefined = browserTimeZone()
): { region: BookingRegion; basis: RegionBasis } {
  const fromPlace = regionFromCountry(countryCode);
  if (fromPlace) return { region: fromPlace, basis: "place" };
  const fromZone = regionFromTimeZone(zone);
  if (fromZone) return { region: fromZone, basis: "timeZone" };
  return { region: "in", basis: "default" };
}
