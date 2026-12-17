import { track } from "@/services/analytics";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocationStore } from "@/stores/locationStore";
import { useReportStore } from "@/stores/reportStore";
import { useAnalysisStore } from "@/stores/analysisStore";
import { useGisEvidence } from "@/features/gis/useGisEvidence";
import { analyzeProperty } from "@/features/property/propertyAnalyzer";
import { usePropertySite } from "@/features/property/usePropertySite";
import { useSurface } from "@/features/property/useSurface";
import { fetchNearbyResult, fetchWeather } from "@/services/intel";
import { aqiBand, useAirQuality } from "@/features/live/useLiveLayers";
import { formatCoordinateLabel, formatDms } from "@/features/search/coordinateSearch";
import { useDialog } from "@/hooks/useDialog";
import { reading } from "@/lib/reading";
import { takeMapSnapshot } from "@/features/map/mapSnapshot";
import { heightWords, nearbyLines, placeLinks, reportSections } from "./reportSections";
import "./AreaReport.css";

/** The nearby search the report lists the closest places from: every kind within 1 km. */
const NEARBY_RADIUS_M = 1000;

/**
 * A printable geospatial analysis report for the selected location.
 *
 * Deliberately built from what the app has already fetched and shown rather
 * than from a fresh round of queries - a report that quietly disagrees with
 * the screen it was generated from is worse than no report. Every section
 * names its source, and any section whose data didn't load says so instead
 * of being silently omitted, so a gap in the report is visible as a gap.
 *
 * Output is via the browser's own print dialogue ("Save as PDF") rather than
 * a PDF library. That's a deliberate trade: a client-side PDF generator adds
 * several hundred kilobytes to a bundle that is already large, and produces
 * worse typography than the browser's own print pipeline. The print
 * stylesheet at the bottom of AreaReport.css is what makes the printed page
 * a real document - no interface chrome, no dark theme, real page breaks.
 */
export function AreaReport() {
  const isOpen = useReportStore((s) => s.isOpen);
  const close = useReportStore((s) => s.close);
  const location = useLocationStore((s) => s.selectedLocation);
  const radiusMeters = useLocationStore((s) => s.radiusMeters);
  const evidence = useGisEvidence();
  const air = useAirQuality();
  const analysis = useAnalysisStore((s) => s.result);

  /*
    This declares aria-modal="true", which is a promise to assistive
    technology that focus has moved in, Tab stays inside, and Escape closes.
    None of the three was happening: a screen-reader user opening the report
    was still focused on the button behind it and could tab straight out into
    a map the report was covering. Seven other dialogs in this app already
    use this hook; this one was missed. See hooks/useDialog.ts.
  */
  const dialogRef = useDialog({ open: isOpen, onClose: close });

  const weather = useQuery({
    queryKey: ["weather", location?.lat, location?.lon],
    queryFn: ({ signal }) => fetchWeather(location!.lat, location!.lon, signal),
    enabled: !!location && isOpen,
    staleTime: 10 * 60 * 1000,
  });
  const site = usePropertySite();
  // The closest place of each kind, for the report and its PDF (17 December 2026).
  const nearby = useQuery({
    queryKey: ["nearby", location?.lat, location?.lon, NEARBY_RADIUS_M, "all"],
    queryFn: ({ signal }) => fetchNearbyResult(location!.lat, location!.lon, NEARBY_RADIUS_M, undefined, signal),
    enabled: !!location && isOpen,
    staleTime: 5 * 60 * 1000,
  });
  const [pdf, setPdf] = useState<{ status: "idle" | "working" | "error"; message?: string }>({ status: "idle" });
  /*
    Called before the early return below, like every hook. It used to come
    after it, so closing the report, or picking a place with it open,
    changed the number of hooks and React threw: the report crashed into its
    error message (found 17 December 2026).
  */
  const surface = useSurface();

  if (!isOpen || !location) return null;

  // The same answer as the Property panel: the building at the exact point first.
  const property = site.data || evidence.data ? analyzeProperty(evidence.data ?? null, site.data ?? null, surface.data) : null;
  const building = property?.building;
  const counts = evidence.data?.counts;
  const band = aqiBand(air.data?.europeanAqi ?? null);
  const generatedAt = new Date();
  const closest = nearbyLines(nearby.data ?? null);

  /** The location PDF: a real file, built from what this report shows, that downloads where printing is not offered. */
  const downloadPdf = async () => {
    if (pdf.status === "working") return;
    setPdf({ status: "working" });
    try {
      const { buildLocationPdf, pdfFileName, savePdf } = await import("./locationPdf");
      const map = await takeMapSnapshot({ lat: location.lat, lon: location.lon });
      const at = new Date();
      const bytes = await buildLocationPdf({
        placeName: location.name,
        address: location.displayName,
        generatedAt: at,
        map,
        sections: reportSections({
          location,
          radiusMeters,
          counts: counts ?? null,
          evidenceSource: evidence.data?.source ?? null,
          property,
          analysis,
          weather: weather.data ?? null,
          air: air.data ? { europeanAqi: air.data.europeanAqi ?? null, pm25: air.data.pm25 ?? null, source: air.data.source, band: band.label } : null,
          nearby: nearby.data ?? null,
        }),
        links: placeLinks(location),
      });
      savePdf(bytes, pdfFileName(location.name, at));
      track("report_pdf_downloaded");
      setPdf({ status: "idle" });
    } catch (error) {
      setPdf({ status: "error", message: error instanceof Error && error.message ? error.message : "Something went wrong." });
    }
  };

  return (
    <div ref={dialogRef} className="report-overlay" role="dialog" aria-modal="true" aria-label="Area report">
      <div className="report-sheet">
        <div className="report-toolbar">
          <button type="button" onClick={() => void downloadPdf()} className="report-toolbar__print" disabled={pdf.status === "working"}>
            {pdf.status === "working" ? "Making the PDF…" : "⬇ Download PDF"}
          </button>
          <button
            type="button"
            onClick={() => {
              track("report_printed");
              window.print();
            }}
            className="report-toolbar__secondary"
          >
            🖨️ Print
          </button>
          <button type="button" onClick={close} className="report-toolbar__close">
            Close
          </button>
          {pdf.status === "error" && (
            <p className="report-toolbar__error" role="alert">
              The PDF couldn&apos;t be made: {pdf.message} Print still works: choose Save as PDF.
            </p>
          )}
        </div>

        <article className="report">
          <header className="report__head">
            <div>
              <h1>Geospatial analysis</h1>
              <p className="report__place">{location.displayName}</p>
            </div>
            <div className="report__brand">
              <strong>maNOWj GeoIntel</strong>
              <span>{generatedAt.toLocaleString()}</span>
            </div>
          </header>

          <section className="report__section">
            <h2>Location</h2>
            <dl className="report__grid">
              <div>
                <dt>Coordinates</dt>
                <dd>{formatCoordinateLabel({ lat: location.lat, lon: location.lon })}</dd>
              </div>
              <div>
                <dt>DMS</dt>
                <dd>{formatDms({ lat: location.lat, lon: location.lon })}</dd>
              </div>
              <div>
                <dt>City</dt>
                <dd>{location.address?.city ?? "Not available"}</dd>
              </div>
              <div>
                <dt>State</dt>
                <dd>{location.address?.state ?? "Not available"}</dd>
              </div>
              <div>
                <dt>Country</dt>
                <dd>{location.address?.country ?? "Not available"}</dd>
              </div>
              <div>
                <dt>Analysis radius</dt>
                <dd>{radiusMeters} m</dd>
              </div>
            </dl>
            <p className="report__source">Source: {location.source}</p>
          </section>

          <section className="report__section">
            <h2>Mapped evidence within {radiusMeters} m</h2>
            {evidence.isLoading && <p className="report__pending">Evidence was still loading when this report was generated.</p>}
            {evidence.isError && <p className="report__pending">Evidence could not be loaded. This section is incomplete.</p>}
            {counts && (
              <>
                <dl className="report__grid report__grid--tight">
                  <div>
                    <dt>Buildings</dt>
                    <dd>{counts.buildings.toLocaleString()}</dd>
                  </div>
                  <div>
                    <dt>Shops</dt>
                    <dd>{counts.shops.toLocaleString()}</dd>
                  </div>
                  <div>
                    <dt>Offices</dt>
                    <dd>{counts.offices.toLocaleString()}</dd>
                  </div>
                  <div>
                    <dt>Residential</dt>
                    <dd>{counts.residential.toLocaleString()}</dd>
                  </div>
                  <div>
                    <dt>Amenities</dt>
                    <dd>{counts.amenities.toLocaleString()}</dd>
                  </div>
                  <div>
                    <dt>Institutional</dt>
                    <dd>{counts.institutional.toLocaleString()}</dd>
                  </div>
                  <div>
                    <dt>Industrial</dt>
                    <dd>{counts.industrial.toLocaleString()}</dd>
                  </div>
                  <div>
                    <dt>Transport</dt>
                    <dd>{counts.transport.toLocaleString()}</dd>
                  </div>
                  <div>
                    <dt>Tourism</dt>
                    <dd>{counts.tourism.toLocaleString()}</dd>
                  </div>
                </dl>
                <p className="report__source">Source: {evidence.data?.source}. Counts are features mapped in OpenStreetMap, not a survey or a census.</p>
              </>
            )}
          </section>

          {property && (
            <section className="report__section">
              <h2>Property classification</h2>
              <p className="report__headline">
                {property.basis === "water"
                  ? "None: this point is on water"
                  : `${property.classification}${property.trust === "unavailable" ? " · confidence unavailable" : ` · confidence ${property.confidence}%`}`}
              </p>
              <p>{property.reasoning}</p>
              <ul>
                {property.evidence.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
              {building && (
                <dl className="report__grid report__grid--tight">
                  <div>
                    <dt>Building</dt>
                    <dd>{`${building.name ? `${building.name}, ` : ""}${building.kind}`}</dd>
                  </div>
                  <div>
                    <dt>Height</dt>
                    <dd>{heightWords(building)}</dd>
                  </div>
                </dl>
              )}
              {building && (
                <p className="report__source">
                  Building on OpenStreetMap: {building.osmUrl}
                  {building.footprintM2 > 0 ? `. Footprint ${building.footprintM2.toLocaleString()} m²` : ""}.
                </p>
              )}
              <p className="report__source">Limitations: {property.limitations.join(" ")}</p>
              <p className="report__source">
                Derived by this application from the OpenStreetMap tags of the building at this point and the land
                around it, not by a third party. Sources: {property.sources.join(", ")}, retrieved{" "}
                {new Date(property.retrievedAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}.
              </p>
            </section>
          )}

          <section className="report__section">
            <h2>Closest places</h2>
            {nearby.isLoading && <p className="report__pending">The nearby search was still loading when this report was generated.</p>}
            {nearby.isError && <p className="report__pending">The nearby search could not be loaded. This section is incomplete.</p>}
            {nearby.data && (closest.length ? (
              <ul>
                {closest.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            ) : (
              <p>Nothing in the tracked kinds is mapped within 1 km.</p>
            ))}
            <p className="report__source">Straight-line distances, from OpenStreetMap. A place not mapped yet is not listed.</p>
          </section>

          {analysis && (
            <section className="report__section">
              <h2>Spatial analysis: {analysis.title}</h2>
              {analysis.suitability && (
                <p className="report__headline">
                  Suitability score {analysis.suitability.score} / 100 · {analysis.suitability.band}
                </p>
              )}
              <dl className="report__grid report__grid--tight">
                {analysis.stats.map((stat) => (
                  <div key={stat.label}>
                    <dt>{stat.label}</dt>
                    <dd>{stat.value}</dd>
                  </div>
                ))}
              </dl>
              {analysis.suitability && (
                <table className="report__table">
                  <thead>
                    <tr>
                      <th>Factor</th>
                      <th>Weight</th>
                      <th>Score</th>
                      <th>Basis</th>
                    </tr>
                  </thead>
                  <tbody>
                    {analysis.suitability.factors.map((factor) => (
                      <tr key={factor.id}>
                        <td>{factor.label}</td>
                        <td>{factor.weight}%</td>
                        <td>{factor.score}</td>
                        <td>{factor.basis}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              <p className="report__source">{analysis.note}</p>
            </section>
          )}

          <section className="report__section">
            <h2>Conditions</h2>
            <dl className="report__grid report__grid--tight">
              <div>
                <dt>Temperature</dt>
                {/* reading() turns a missing value into null instead of 0, so
                    the printed report never says "0 °C" for "not reported". */}
                <dd>{reading(weather.data?.temperatureC) !== null ? `${reading(weather.data?.temperatureC)} °C` : "Not available"}</dd>
              </div>
              <div>
                <dt>Condition</dt>
                <dd>{weather.data?.condition ?? "Not available"}</dd>
              </div>
              <div>
                <dt>Humidity</dt>
                <dd>{reading(weather.data?.humidityPct) !== null ? `${reading(weather.data?.humidityPct)}%` : "Not available"}</dd>
              </div>
              <div>
                <dt>Wind</dt>
                <dd>{reading(weather.data?.windKph) !== null ? `${reading(weather.data?.windKph)} km/h` : "Not available"}</dd>
              </div>
              <div>
                <dt>Air quality (EAQI)</dt>
                <dd>{air.data?.europeanAqi != null ? `${Math.round(air.data.europeanAqi)} · ${band.label}` : "Not available"}</dd>
              </div>
              <div>
                <dt>PM2.5</dt>
                <dd>{air.data?.pm25 != null ? `${air.data.pm25.toFixed(1)} µg/m³` : "Not available"}</dd>
              </div>
            </dl>
            <p className="report__source">
              Sources: {weather.data?.source ?? "Open-Meteo"} for weather; {air.data?.source ?? "Open-Meteo Air Quality"} for air quality.
            </p>
          </section>

          <footer className="report__footer">
            <p>
              Generated by maNOWj GeoIntel on {generatedAt.toLocaleString()}. All figures are derived from open data sources named
              beside each section. Nothing in this report is estimated or inferred beyond what is stated.
            </p>
          </footer>
        </article>
      </div>
    </div>
  );
}
