import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiGet } from "@/services/apiClient";
import { fetchAirQuality } from "@/services/live";
import { fetchNearbyCount, fetchWeather } from "@/services/intel";
import { cityMeta, citySchema, citySchemaId, cityToolLinks } from "@/seo/routeMeta";
import { INFO_PAGE_BY_PATH } from "@/seo/infoPages";
import { usePageMeta, useJsonLd } from "@/hooks/usePageMeta";
import { buildShareUrl } from "@/features/share/viewState";
import { CITIES, type City } from "@/data/cities";
import { track } from "@/services/analytics";
import type { PopulationData } from "@/features/population/PopulationPanel";
import { CityMap } from "./CityMap";
import "./CityPage.css";

/**
 * A page for one city.
 *
 * This exists because of a specific, measurable problem: the site had two
 * indexable URLs. Somebody searching "hospitals near Hyderabad" or "Hyderabad
 * satellite map" had nothing of this application to find, and the only way in
 * was to already know the brand - which for a new product means no way in at
 * all.
 *
 * The rule these pages are built to, and the reason there are eight rather than
 * eighty: an indexable page has to be worth reading. Generated pages that
 * differ only in a name are what search engines have spent fifteen years
 * learning to discount, and they pull down the pages that would otherwise have
 * ranked. So each page carries hand-written geography specific to that city,
 * and every number on it is fetched live with its source and date attached
 * rather than baked into a data file where it silently rots.
 *
 * That last part matters more than it sounds. A hardcoded population is wrong
 * the day it ships and gets more wrong every year, inside a page whose whole
 * job is to look authoritative. This application's claim is that every answer
 * shows where it came from and when. A city page full of unsourced figures
 * would be the one place that claim was false, and it would be the page
 * strangers see first.
 */

interface Props {
  city: City;
}

/** The six counts worth leading with, and all of them come from live queries. */
const COUNT_CATEGORIES = [
  { id: "hospitals", label: "Hospitals" },
  { id: "schools", label: "Schools" },
  { id: "pharmacies", label: "Pharmacies" },
  { id: "banks", label: "Banks" },
  { id: "restaurants", label: "Restaurants" },
  { id: "parks", label: "Parks" },
] as const;

const COUNT_RADIUS = 5000;

/*
  The canonical URL and the structured data both come from src/seo/routeMeta.ts,
  which names the one preferred host (www.manowj.com). Never build either from
  window.location.origin: this app also answers on a vercel.app host, and an
  origin-derived canonical would make the two compete as duplicates.
*/
export function CityPage({ city }: Props) {
  // Shared with the build step that writes this page's HTML - see src/seo/routeMeta.ts.
  usePageMeta(cityMeta(city));

  /*
    WebPage and BreadcrumbList, not FAQPage.

    An FAQ schema needs questions and answers actually visible on the page. The
    questions below are prompts that run a live query - the answer does not
    exist until somebody clicks - so marking them up as an FAQ would be a
    structured-data claim the page cannot back, which is the kind of thing that
    earns a manual action rather than a rich result.
  */
  // Shared with the build step, which writes the same block into this page's static HTML.
  const schema = useMemo(() => citySchema(city), [city]);
  useJsonLd(schema, citySchemaId(city));

  const population = useQuery({
    queryKey: ["city-population", city.slug],
    queryFn: ({ signal }) =>
      apiGet<{ population: PopulationData | null }>("/api/population", { lat: city.lat, lon: city.lon }, signal),
    staleTime: 24 * 60 * 60 * 1000,
  });

  const air = useQuery({
    queryKey: ["city-air", city.slug],
    queryFn: ({ signal }) => fetchAirQuality(city.lat, city.lon, signal),
    staleTime: 30 * 60 * 1000,
  });

  /*
    Ground height comes with Open-Meteo's weather answer, which reports the
    height of the point from the Copernicus 90 m elevation model. The weather
    request is snapped to two decimals (about a kilometre) like every other
    weather request, so this is the height near the centre, and says so.
  */
  const weather = useQuery({
    queryKey: ["city-weather", city.slug],
    queryFn: ({ signal }) => fetchWeather(city.lat, city.lon, signal),
    staleTime: 6 * 60 * 60 * 1000,
  });
  const elevationM = weather.data?.elevationM;

  const counts = useQuery({
    queryKey: ["city-counts", city.slug],
    queryFn: async ({ signal }) => {
      /*
        Six queries, run together rather than in sequence.

        Each hits the free Overpass mirrors, so sequentially this page would
        take most of a minute to fill in and a crawler would time out long
        before it finished. allSettled rather than all: one category failing
        must not blank the other five, and a missing count is shown as unknown
        rather than as zero. "0 hospitals in Hyderabad" is a wrong answer
        someone might act on.
      */
      const results = await Promise.allSettled(
        COUNT_CATEGORIES.map((c) => fetchNearbyCount(city.lat, city.lon, COUNT_RADIUS, c.id, signal))
      );
      return COUNT_CATEGORIES.map((c, i) => {
        const r = results[i]!;
        return { ...c, count: r.status === "fulfilled" ? r.value : null };
      });
    },
    staleTime: 6 * 60 * 60 * 1000,
  });

  const openInApp = (question?: string) =>
    buildShareUrl({ lat: city.lat, lon: city.lon, zoom: city.zoom, question }, { zoom: 12 });

  const others = CITIES.filter((c) => c.slug !== city.slug);
  const tools = cityToolLinks(city);
  const pop = population.data?.population ?? null;

  return (
    <div className="city">
      <header className="city__head">
        <nav className="city__crumbs" aria-label="Breadcrumb">
          <a href="/">maNOWj GeoIntel</a>
          <span aria-hidden="true">›</span>
          <span aria-current="page">{city.name}</span>
        </nav>
        <h1 className="city__title">{city.name} map and geographic data</h1>
        <p className="city__lede">{city.summary}</p>
        <div className="city__actions">
          <a
            className="city__btn city__btn--primary"
            href={openInApp()}
            onClick={() => track("map_opened", { source: "city-page" })}
          >
            Open {city.name} on the map
          </a>
          <a className="city__btn" href="/ai-map-search">
            How this works
          </a>
        </div>

        {/*
          The product itself, above the article. A stranger arriving from a
          search result now sees the map working before they read a word
          about it. It loads after first paint and into a box that already
          holds its final height, so the text still paints as fast as it did
          when this page carried no map at all. See CityMap.tsx.
        */}
        <CityMap city={city} />
        <a className="city-map__open" href={openInApp()} onClick={() => track("map_opened", { source: "city-page-map" })}>
          Explore {city.name} on the full map
        </a>
      </header>

      <main className="city__main">
        {/* ── The live figures. Every one carries its source. ───────────── */}
        <section className="city__section" aria-labelledby="city-figures">
          <h2 id="city-figures">{city.name} in numbers</h2>

          <div className="city__figures">
            <div className="city__figure">
              <span className="city__figure-label">Population</span>
              {population.isLoading && <span className="city__figure-value city__figure-value--muted">Loading…</span>}
              {!population.isLoading && pop && (
                <>
                  <span className="city__figure-value">{pop.population.toLocaleString("en-IN")}</span>
                  {/*
                    The most important line on this page.

                    Without the year, a population figure implies "now", and it
                    never is - these come from censuses and official estimates
                    that are often years old. Stating the year is the difference
                    between a fact and a misleading number.
                  */}
                  <span className="city__figure-note">
                    {pop.year ? `As of ${pop.year}. ` : ""}Source: {pop.source}
                  </span>
                </>
              )}
              {!population.isLoading && !pop && (
                <span className="city__figure-value city__figure-value--muted">Not published</span>
              )}
            </div>

            <div className="city__figure">
              <span className="city__figure-label">Area</span>
              {pop?.areaKm2 ? (
                <>
                  <span className="city__figure-value">{pop.areaKm2.toLocaleString("en-IN")} km²</span>
                  <span className="city__figure-note">Administrative boundary. Source: {pop.source}</span>
                </>
              ) : (
                <span className="city__figure-value city__figure-value--muted">Not published</span>
              )}
            </div>

            <div className="city__figure">
              <span className="city__figure-label">Air quality</span>
              {air.isLoading && <span className="city__figure-value city__figure-value--muted">Loading…</span>}
              {!air.isLoading && air.data?.europeanAqi != null && (
                <>
                  <span className="city__figure-value">{Math.round(air.data.europeanAqi)}</span>
                  <span className="city__figure-note">
                    European AQI{air.data.observedAt ? `, observed ${new Date(air.data.observedAt).toLocaleString()}` : ""}.
                    Source: {air.data.source}
                  </span>
                </>
              )}
              {!air.isLoading && air.data?.europeanAqi == null && (
                <span className="city__figure-value city__figure-value--muted">Unavailable</span>
              )}
            </div>

            <div className="city__figure">
              <span className="city__figure-label">Ground height</span>
              {weather.isLoading && <span className="city__figure-value city__figure-value--muted">Loading…</span>}
              {!weather.isLoading && elevationM !== undefined && (
                <>
                  <span className="city__figure-value">{Math.round(elevationM).toLocaleString("en-IN")} m</span>
                  <span className="city__figure-note">
                    Above sea level, near the city centre. Source: Copernicus 90 m elevation model, via Open-Meteo
                  </span>
                </>
              )}
              {!weather.isLoading && elevationM === undefined && (
                <span className="city__figure-value city__figure-value--muted">Unavailable</span>
              )}
            </div>

            <div className="city__figure">
              <span className="city__figure-label">Coordinates</span>
              <span className="city__figure-value city__figure-value--small">
                {city.lat.toFixed(4)}, {city.lon.toFixed(4)}
              </span>
              <span className="city__figure-note">City centre, WGS 84</span>
            </div>
          </div>
        </section>

        {/* ── The tools, already pointed at this city ───────────────────── */}
        <section className="city__section" aria-labelledby="city-tools">
          <h2 id="city-tools">Tools to use in {city.name}</h2>
          <ul className="city__questions">
            {tools.map((tool) => (
              <li key={tool.href}>
                <a
                  className="city__question"
                  href={tool.href}
                  onClick={() => track("map_opened", { source: "city-page-tool" })}
                >
                  {tool.label}
                </a>
              </li>
            ))}
          </ul>
          <p className="city__prose city__prose--small">
            How each one works:{" "}
            {tools.map((tool, i) => (
              <span key={tool.guide}>
                <a href={tool.guide}>{INFO_PAGE_BY_PATH.get(tool.guide)?.nav ?? tool.guide}</a>
                {i < tools.length - 1 ? ", " : "."}
              </span>
            ))}
          </p>
        </section>

        {/* ── Geography. Hand-written, and the reason this page is not thin. */}
        <section className="city__section" aria-labelledby="city-geography">
          <h2 id="city-geography">The geography of {city.name}</h2>
          <p className="city__prose">{city.geography}</p>
          <p className="city__prose">
            Landmarks you can find on the map:{" "}
            {city.landmarks.map((l, i) => (
              <span key={l}>
                <strong>{l}</strong>
                {i < city.landmarks.length - 1 ? ", " : "."}
              </span>
            ))}
          </p>
        </section>

        {/* ── Live counts ───────────────────────────────────────────────── */}
        <section className="city__section" aria-labelledby="city-whats-here">
          <h2 id="city-whats-here">What is within 5 km of the centre</h2>
          <p className="city__prose city__prose--small">
            Counted live from OpenStreetMap when this page loaded, within {COUNT_RADIUS / 1000} km of the coordinates
            above. OpenStreetMap is edited by volunteers, so these are what has been mapped rather than a complete
            register.
          </p>
          <ul className="city__counts">
            {(counts.data ?? COUNT_CATEGORIES.map((c) => ({ ...c, count: null }))).map((c) => (
              <li key={c.id} className="city__count">
                <span className="city__count-value">
                  {counts.isLoading ? "…" : c.count === null ? "-" : c.count.toLocaleString("en-IN")}
                </span>
                <span className="city__count-label">{c.label}</span>
              </li>
            ))}
          </ul>
        </section>

        {/* ── Questions, each of which really runs ──────────────────────── */}
        <section className="city__section" aria-labelledby="city-ask">
          <h2 id="city-ask">Ask something about {city.name}</h2>
          <p className="city__prose city__prose--small">
            Each of these opens the map at {city.name} and runs the question against live data. Every answer shows the
            source it came from.
          </p>
          <ul className="city__questions">
            {city.questions.map((q) => (
              <li key={q}>
                <a
                  className="city__question"
                  href={openInApp(q)}
                  onClick={() => track("search_started", { kind: "city-page", queryLength: q.length })}
                >
                  {q}
                </a>
              </li>
            ))}
          </ul>
        </section>

        {/* ── Internal linking ──────────────────────────────────────────── */}
        <section className="city__section" aria-labelledby="city-others">
          <h2 id="city-others">Other cities</h2>
          <ul className="city__others">
            {others.map((c) => (
              <li key={c.slug}>
                <a href={`/maps/${c.slug}`}>
                  <strong>{c.name}</strong>
                  <span>{c.state}</span>
                </a>
              </li>
            ))}
          </ul>
        </section>

        <section className="city__section city__section--sources" aria-labelledby="city-sources">
          <h2 id="city-sources">Where this data comes from</h2>
          <p className="city__prose city__prose--small">
            Population and area come from Wikidata, with the year each figure applies to. Air quality comes from
            Open-Meteo's CAMS model, and ground height from the Copernicus 90 m elevation model via Open-Meteo. Counts
            of places come from{" "}
            <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">
              OpenStreetMap contributors
            </a>{" "}
            via Overpass. Nothing on this page is estimated or filled in: where a source has no figure, it says so.
          </p>
        </section>
      </main>

      <footer className="city__footer">
        <a href="/">maNOWj GeoIntel</a>
        <span aria-hidden="true">·</span>
        <a href="/ai-map-search">AI Map Search</a>
        <span aria-hidden="true">·</span>
        <a href="/status">System status</a>
      </footer>
    </div>
  );
}
