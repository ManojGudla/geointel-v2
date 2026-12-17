/**
 * Pure URL builders for the Travel Planner, by booking region (see
 * src/lib/bookingRegion.ts: India's apps only in India). These are honest external
 * handoffs, not a booking integration - GeoIntel has no partnership or paid
 * API access to real flight/train/bus/movie/hotel availability, so it never
 * fabricates prices, seats, or showtimes. Each category opens two real
 * providers' own search pages, prefilled where that provider's URL scheme
 * actually supports free-text prefill; where it doesn't, the link opens the
 * provider's real search page unprefilled rather than guessing at a URL
 * that might silently 404 or mislead. Same pattern as bookingLinks() in
 * DirectionsPanel.tsx.
 */

import type { BookingRegion } from "@/lib/bookingRegion";

export interface ProviderLink {
  label: string;
  url: string;
  /** Shown when this provider's link can't be prefilled - sets honest expectations. */
  note?: string;
}

function titleSlug(input: string): string {
  return input
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join("-");
}

function lowerSlug(input: string): string {
  return input
    .trim()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/\s+/g, "-");
}

/** Google Flights and Skyscanner work worldwide, so flights are the same in every region. */
export function flightLinks(origin: string, destination: string): ProviderLink[] {
  const o = origin.trim();
  const d = destination.trim();
  return [
    {
      label: "Google Flights",
      url:
        o && d
          ? `https://www.google.com/travel/flights?q=${encodeURIComponent(`Flights from ${o} to ${d}`)}`
          : "https://www.google.com/travel/flights",
    },
    {
      label: "Skyscanner",
      url: "https://www.skyscanner.net/",
      note: "Skyscanner needs airport codes to prefill (search your route there)",
    },
  ];
}

/** Rome2rio's route page works anywhere, by any mode: rome2rio.com/s/London/Paris (checked 17 December 2026). */
function rome2rio(o: string, d: string): ProviderLink {
  return {
    label: "Rome2rio",
    url: o && d ? `https://www.rome2rio.com/s/${encodeURIComponent(titleSlug(o))}/${encodeURIComponent(titleSlug(d))}` : "https://www.rome2rio.com/",
  };
}

/** Google Maps public transport directions, by the documented Maps URLs scheme; works anywhere Google has the timetables. */
function googleTransit(o: string, d: string): ProviderLink {
  return {
    label: "Google Maps (public transport)",
    url:
      o && d
        ? `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(o)}&destination=${encodeURIComponent(d)}&travelmode=transit`
        : "https://www.google.com/maps",
  };
}

/** 12Go's route page for Southeast Asia: 12go.asia/en/travel/bangkok/chiang-mai (checked 17 December 2026). */
function twelveGo(o: string, d: string): ProviderLink {
  return {
    label: "12Go",
    url: o && d ? `https://12go.asia/en/travel/${lowerSlug(o)}/${lowerSlug(d)}` : "https://12go.asia/en",
  };
}

const plain = (label: string, url: string, where = "search your route there"): ProviderLink => ({ label, url, note: `opens ${label} (${where})` });

export function trainLinks(origin: string, destination: string, region: BookingRegion = "in"): ProviderLink[] {
  const o = origin.trim();
  const d = destination.trim();
  switch (region) {
    case "gb":
      return [
        // thetrainline.com/train-times/london-to-manchester (checked 17 December 2026).
        { label: "Trainline", url: o && d ? `https://www.thetrainline.com/train-times/${lowerSlug(o)}-to-${lowerSlug(d)}` : "https://www.thetrainline.com/" },
        plain("National Rail", "https://www.nationalrail.co.uk/"),
      ];
    case "eu":
      return [
        // thetrainline.com/en/train-times/paris-to-amsterdam (checked 17 December 2026).
        { label: "Trainline", url: o && d ? `https://www.thetrainline.com/en/train-times/${lowerSlug(o)}-to-${lowerSlug(d)}` : "https://www.thetrainline.com/en" },
        plain("Omio", "https://www.omio.com/"),
      ];
    case "us":
      return [plain("Amtrak", "https://www.amtrak.com/"), rome2rio(o, d)];
    case "ca":
      return [plain("VIA Rail", "https://www.viarail.ca/en"), rome2rio(o, d)];
    case "sea":
      return [twelveGo(o, d), rome2rio(o, d)];
    case "me":
    case "world":
      return [rome2rio(o, d), googleTransit(o, d)];
    default:
      return [
        {
          label: "IRCTC",
          url: "https://www.irctc.co.in/nget/train-search",
          note: "opens IRCTC's train search (sign-in required to book)",
        },
        {
          label: "ConfirmTkt",
          url: o && d ? `https://www.confirmtkt.com/train-search/${titleSlug(o)}-to-${titleSlug(d)}` : "https://www.confirmtkt.com/",
        },
      ];
  }
}

export function busLinks(origin: string, destination: string, region: BookingRegion = "in"): ProviderLink[] {
  const o = origin.trim();
  const d = destination.trim();
  switch (region) {
    case "gb":
      return [plain("National Express", "https://www.nationalexpress.com/"), plain("FlixBus", "https://global.flixbus.com/")];
    case "eu":
      return [plain("FlixBus", "https://global.flixbus.com/"), plain("Omio", "https://www.omio.com/")];
    case "us":
      return [plain("Greyhound", "https://www.greyhound.com/"), plain("FlixBus", "https://global.flixbus.com/")];
    case "ca":
      return [rome2rio(o, d), plain("FlixBus", "https://global.flixbus.com/")];
    case "sea":
      return [twelveGo(o, d), rome2rio(o, d)];
    case "me":
    case "world":
      return [rome2rio(o, d), googleTransit(o, d)];
    default:
      return [
        {
          label: "redBus",
          url:
            o && d
              ? `https://www.redbus.in/search?fromCityName=${encodeURIComponent(o)}&toCityName=${encodeURIComponent(d)}`
              : "https://www.redbus.in/",
        },
        {
          label: "AbhiBus",
          url: o && d ? `https://www.abhibus.com/bus_tickets/${lowerSlug(o)}-to-${lowerSlug(d)}-bus` : "https://www.abhibus.com/",
        },
      ];
  }
}

/** Google's own showtimes panel, which answers "showtimes in <city>" in most countries. */
function googleShowtimes(c: string): ProviderLink {
  return {
    label: "Google showtimes",
    url: `https://www.google.com/search?q=${encodeURIComponent(c ? `showtimes in ${c}` : "showtimes near me")}`,
  };
}

/** Cinemas on Google Maps, by the documented Maps URLs search scheme. */
function cinemasOnMap(c: string): ProviderLink {
  return {
    label: "Cinemas on Google Maps",
    url: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(c ? `cinemas in ${c}` : "cinemas near me")}`,
  };
}

export function movieLinks(city: string, region: BookingRegion = "in"): ProviderLink[] {
  const c = city.trim();
  if (region === "us") return [plain("Fandango", "https://www.fandango.com/", "enter your city or ZIP code there"), googleShowtimes(c)];
  if (region !== "in") return [googleShowtimes(c), cinemasOnMap(c)];
  return [
    {
      label: "BookMyShow",
      url: c ? `https://in.bookmyshow.com/explore/movies-${lowerSlug(c)}` : "https://in.bookmyshow.com/",
    },
    {
      label: "District",
      url: "https://www.district.in/",
      note: "opens District (search your city there)",
    },
  ];
}

/** Booking.com and Google Hotels work worldwide, so hotels are the same in every region. */
export function hotelLinks(city: string): ProviderLink[] {
  const c = city.trim();
  return [
    {
      label: "Booking.com",
      url: c ? `https://www.booking.com/searchresults.html?ss=${encodeURIComponent(c)}` : "https://www.booking.com/",
    },
    {
      label: "Google Hotels",
      url: c
        ? `https://www.google.com/travel/hotels?q=${encodeURIComponent(`hotels in ${c}`)}`
        : "https://www.google.com/travel/hotels",
    },
  ];
}
