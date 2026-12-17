import type { Location } from "@/types/location";
import type { GISEvidence, PropertyAnalysis } from "@/types/gis";
import type { NearbyCategory, WeatherData } from "@/types/intel";
import type { AnalysisResult } from "@/stores/analysisStore";
import type { NearbyResult } from "@/services/intel";
import { formatCoordinateLabel, formatDms } from "@/features/search/coordinateSearch";
import { encodePlusCode } from "@/features/search/plusCode";
import { reading } from "@/lib/reading";
import type { PdfSection } from "./locationPdf";

/**
 * The location PDF's sections, from exactly what the report on screen shows
 * (17 December 2026). Kept apart from the drawing so the words can be
 * checked without making a PDF.
 */
export interface ReportFacts {
  location: Location;
  radiusMeters: number;
  counts: GISEvidence["counts"] | null;
  evidenceSource: string | null;
  property: PropertyAnalysis | null;
  analysis: AnalysisResult | null;
  weather: WeatherData | null;
  air: { europeanAqi: number | null; pm25: number | null; source?: string; band: string } | null;
  nearby: NearbyResult | null;
}

const NA = "Not available";

function metres(m: number): string {
  return m >= 1000 ? `${(m / 1000).toFixed(m >= 10_000 ? 0 : 1)} km` : `${Math.round(m)} m`;
}

/** How the panel words a building's height, by how it is known. */
export function heightWords(b: NonNullable<PropertyAnalysis["building"]>): string {
  if (b.heightMeters === null) return NA;
  switch (b.heightSource) {
    case "mapped":
      return `${b.heightMeters} m (as mapped for its outline)`;
    case "floors":
      return `About ${b.heightMeters} m (${b.levels} floors x 3.2 m)`;
    case "tiles":
      return `About ${b.heightMeters} m (from the map's building data)`;
    case "type":
      return `About ${b.heightMeters} m (usual for its type; not mapped)`;
    default:
      return `${b.heightMeters} m (assumed one floor; not mapped)`;
  }
}

/** The closest of each kind around the place, nearest first: "Restaurant: Paradise, 67 m". */
export function nearbyLines(nearby: NearbyResult | null): string[] {
  if (!nearby?.closest) return [];
  return (Object.entries(nearby.closest) as Array<[NearbyCategory, { name: string; distanceMeters: number }]>)
    .filter(([, c]) => c && Number.isFinite(c.distanceMeters))
    .sort((a, b) => a[1].distanceMeters - b[1].distanceMeters)
    .map(([category, c]) => {
      const count = nearby.counts?.[category];
      const named = c.name && c.name !== category ? `${c.name}, ` : "";
      return `${NEARBY_NAMES[category] ?? category}: ${named}${metres(c.distanceMeters)}${count ? ` (${count} within ${metres(nearby.radiusMeters)})` : ""}`;
    });
}

export function reportSections(f: ReportFacts): PdfSection[] {
  const { location, radiusMeters } = f;
  const sections: PdfSection[] = [];

  sections.push({
    title: "Location",
    facts: [
      ["Coordinates", formatCoordinateLabel({ lat: location.lat, lon: location.lon })],
      ["Degrees, minutes, seconds", formatDms({ lat: location.lat, lon: location.lon })],
      ["Plus Code", encodePlusCode(location.lat, location.lon)],
      ["Area", location.address?.suburb ?? location.address?.district ?? NA],
      ["City", location.address?.city ?? NA],
      ["State", location.address?.state ?? NA],
      ["Country", location.address?.country ?? NA],
      ["Postcode", location.address?.postcode ?? NA],
    ],
    source: `Source: ${location.source}.`,
  });

  const p = f.property;
  if (p) {
    const b = p.building;
    sections.push({
      title: "Property",
      facts: [
        ["Classification", p.basis === "water" ? "None: this point is on water" : String(p.classification)],
        ["Confidence", p.trust === "unavailable" || p.basis === "water" ? NA : `${p.confidence}%`],
        ...(b
          ? ([
              ["Building", `${b.name ? `${b.name}, ` : ""}${b.kind}`],
              ["Height", heightWords(b)],
              ...(b.levels !== null ? [["Floors", String(b.levels)] as [string, string]] : []),
              ...(b.footprintM2 > 0 ? [["Footprint", `${b.footprintM2.toLocaleString()} m²`] as [string, string]] : []),
            ] as Array<[string, string]>)
          : []),
      ],
      lines: [p.reasoning, ...p.evidence.map((e) => `- ${e}`)],
      source: `Limitations: ${p.limitations.join(" ")} Sources: ${p.sources.join(", ")}.${b ? ` Check the building: ${b.osmUrl}` : ""}`,
    });
  } else {
    sections.push({ title: "Property", lines: ["The property check had not loaded when this report was made."] });
  }

  const near = nearbyLines(f.nearby);
  sections.push({
    title: "Closest places",
    lines: near.length ? near : ["The nearby search had not loaded, or found nothing mapped, when this report was made."],
    source: f.nearby
      ? `Straight-line distances from OpenStreetMap${f.nearby.fallback === "openfreemap" ? " (read from map tiles while Overpass is down, which leave out some kinds of shop)" : ""}. A place not mapped yet is not listed.`
      : undefined,
  });

  const c = f.counts;
  sections.push({
    title: `Mapped within ${metres(radiusMeters)}`,
    facts: c
      ? [
          ["Buildings", c.buildings.toLocaleString()],
          ["Shops", c.shops.toLocaleString()],
          ["Offices", c.offices.toLocaleString()],
          ["Homes and residential areas", c.residential.toLocaleString()],
          ["Amenities", c.amenities.toLocaleString()],
          ["Schools, hospitals, government", c.institutional.toLocaleString()],
          ["Industrial", c.industrial.toLocaleString()],
          ["Transport", c.transport.toLocaleString()],
          ["Tourism", c.tourism.toLocaleString()],
        ]
      : undefined,
    lines: c ? undefined : ["The map evidence had not loaded when this report was made."],
    source: c ? `Source: ${f.evidenceSource ?? "OpenStreetMap"}. Counts are features mapped in OpenStreetMap, not a survey or a census.` : undefined,
  });

  if (f.analysis) {
    const a = f.analysis;
    sections.push({
      title: `Spatial analysis: ${a.title}`,
      facts: a.stats.map((s) => [s.label, s.value] as [string, string]),
      lines: a.suitability
        ? [`Suitability score ${a.suitability.score} / 100 (${a.suitability.band}).`, ...a.suitability.factors.map((x) => `- ${x.label} (${x.weight}%): ${x.score}. ${x.basis}`)]
        : undefined,
      source: a.note,
    });
  }

  const w = f.weather;
  const temp = reading(w?.temperatureC);
  const humidity = reading(w?.humidityPct);
  const wind = reading(w?.windKph);
  sections.push({
    title: "Conditions now",
    facts: [
      ["Temperature", temp !== null ? `${temp} °C` : NA],
      ["Sky", w?.condition ?? NA],
      ["Humidity", humidity !== null ? `${humidity}%` : NA],
      ["Wind", wind !== null ? `${wind} km/h` : NA],
      ["Air quality (European AQI)", f.air?.europeanAqi != null ? `${Math.round(f.air.europeanAqi)}, ${f.air.band}` : NA],
      ["PM2.5", f.air?.pm25 != null ? `${f.air.pm25.toFixed(1)} µg/m³` : NA],
    ],
    source: `Sources: ${w?.source ?? "Open-Meteo"} for weather; ${f.air?.source ?? "Open-Meteo Air Quality"} for air quality.`,
  });

  return sections;
}

/** Where to open the place: Google Maps, OpenStreetMap and maNOWj itself. */
export function placeLinks(location: Location): Array<{ label: string; url: string }> {
  const at = `${location.lat.toFixed(6)},${location.lon.toFixed(6)}`;
  return [
    { label: "Google Maps", url: `https://www.google.com/maps/search/?api=1&query=${at}` },
    { label: "OpenStreetMap", url: `https://www.openstreetmap.org/?mlat=${location.lat.toFixed(6)}&mlon=${location.lon.toFixed(6)}#map=18/${location.lat.toFixed(6)}/${location.lon.toFixed(6)}` },
    { label: "maNOWj", url: `https://www.manowj.com/?lat=${location.lat.toFixed(6)}&lon=${location.lon.toFixed(6)}` },
  ];
}

/** Names for the nearby kinds in the report and its PDF. */
export const NEARBY_NAMES: Record<NearbyCategory, string> = {
  hospitals: "Hospital or clinic",
  schools: "School",
  pharmacies: "Pharmacy",
  police: "Police station",
  banks: "Bank",
  atms: "ATM",
  petrol: "Fuel station",
  restaurants: "Restaurant",
  cafes: "Café",
  hotels: "Hotel",
  shopping: "Shop",
  parks: "Park",
  publicTransport: "Bus stop or station",
};
