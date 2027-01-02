import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { LiveRoadsNearby } from "./LiveRoadsNearby";
import { AsyncPanel } from "@/components/AsyncPanel";
import { useLocationStore } from "@/stores/locationStore";
import {
  fetchSite,
  fetchConstructionNearby,
  WIDE_SEARCH_STEPS,
  type SiteFeature,
  type SiteFeatureKind,
} from "@/services/site";
import { useMapStore } from "@/stores/mapStore";
import { useUiStore } from "@/stores/uiStore";
import { useShellStore } from "@/stores/shellStore";
import { useTimelineStore } from "@/stores/timelineStore";
import { useSheetCommandStore } from "@/features/shell/sheetCommandStore";
import { distanceMeters, formatDistance } from "@/features/map/geo";
import { fetchSatellitePasses, type SatellitePass } from "@/services/satellite";
import { fetchSiteNews } from "@/services/intel";
import { newsArea, timeAgo } from "@/features/news/NewsPanel";
import { approvalPortals, coverageNote, portalGroups, type Portal } from "./portals";
import { copernicusPhotoUrl, photoAge, photoDate } from "./satellite";
import "./SitePanel.css";
import { track } from "@/services/analytics";
import { mapBackupNote } from "@/lib/mapBackup";

/**
 * Site and development.
 *
 * Two halves, and the split between them is the honest part of this feature.
 *
 * Above the line: what is actually here, queried live from OpenStreetMap.
 * Named roads, roads being built, building sites, construction areas, and land
 * recorded as awaiting development. All real, all attributable, all as current
 * as the last person to map this street.
 *
 * Below the line: where to go for the things no free dataset holds. Approved
 * site plans, building permits, cadastral parcels, plot-level zoning. Those
 * sit with land revenue departments and development authorities, and in India
 * every one of those portals wants a district, a tehsil and a village rather
 * than a coordinate. So this half is a directory of working links, labelled as
 * a handoff, not dressed up as a lookup.
 *
 * The temptation with a feature like this is to blur the two halves and let
 * people assume the app knows more than it does. Somebody deciding whether to
 * buy a plot is exactly the wrong person to mislead, so the headings say which
 * half is which and the copy under the links says plainly that they open at
 * the portal's front door.
 */

const FEATURE_META: Record<SiteFeatureKind, { icon: string; label: string; tone: string }> = {
  "road-works": { icon: "🚧", label: "Road under construction", tone: "build" },
  "rail-works": { icon: "🚇", label: "Railway or metro under construction", tone: "build" },
  "road-proposed": { icon: "📐", label: "Road proposed", tone: "plan" },
  "building-site": { icon: "🏗️", label: "Building under construction", tone: "build" },
  "construction-area": { icon: "🧱", label: "Construction site", tone: "build" },
  brownfield: { icon: "🏚️", label: "Brownfield (previously developed)", tone: "plan" },
  greenfield: { icon: "🌱", label: "Greenfield (scheduled for development)", tone: "plan" },
};

/** OSM road classes, in the words a person would use. */
const ROAD_LABEL: Record<string, string> = {
  motorway: "Motorway",
  trunk: "Trunk road",
  primary: "Primary road",
  secondary: "Secondary road",
  tertiary: "Tertiary road",
  unclassified: "Minor road",
  // The map tiles' one class for minor roads and residential streets (used while Overpass is down).
  minor: "Minor road or street",
  residential: "Residential street",
  living_street: "Living street",
  pedestrian: "Pedestrian street",
  road: "Road",
};

const RADII = [
  { meters: 300, label: "300 m" },
  { meters: 600, label: "600 m" },
  { meters: 1200, label: "1.2 km" },
];

type Point = { lat: number; lon: number };

/** "Oct 2026" from an OpenStreetMap edit time; null if it is missing or unreadable. */
export function formatUpdated(iso: string | undefined): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString("en-IN", { month: "short", year: "numeric", timeZone: "UTC" });
}

/** Nearest first. Records with no position (rare) go last, in the order they came. */
export function nearestFirst(features: SiteFeature[], from: Point): Array<SiteFeature & { distance: number | null }> {
  return features
    .map((f) => ({ ...f, distance: f.lat !== undefined && f.lon !== undefined ? distanceMeters(from, { lat: f.lat, lon: f.lon }) : null }))
    .sort((x, y) => (x.distance ?? Infinity) - (y.distance ?? Infinity));
}

/** One official link, opened in a new tab. Shared by the record details and the directory. */
function PortalLink({ p, group }: { p: Portal; group: string }) {
  return (
    <a
      className="site__portal"
      href={p.url}
      target="_blank"
      rel="noopener noreferrer"
      onClick={() => track("portal_opened", { portal: p.label, group })}
    >
      <span className="site__portal-label">
        {p.label}
        <span className="site__portal-out" aria-hidden="true">
          ↗
        </span>
      </span>
      <span className="site__portal-note">{p.note}</span>
      {p.caveat && <span className="site__portal-caveat">{p.caveat}</span>}
    </a>
  );
}

/**
 * One construction or development record.
 *
 * Tapping it opens its details here, in the app. It used to move the map
 * behind the panel (invisible on a phone, where the panel covers the map) and
 * offer a "Source" link to the record's page on OpenStreetMap, which is a list
 * of raw tags. The owner tapped through on 30 November 2026, landed there and
 * found "nothing info". So the details now say everything the record holds in
 * plain words, offer the official places to check whether it is approved, and
 * keep the OpenStreetMap entry only as a small, labelled "says who" link.
 */
function FeatureRow({ f, distance, checks }: { f: SiteFeature; distance: number | null; checks: Portal[] }) {
  const meta = FEATURE_META[f.kind];
  const units = useUiStore((s) => s.units);
  const requestCamera = useMapStore((s) => s.requestCamera);
  const [open, setOpen] = useState(false);
  const updated = formatUpdated(f.updatedAt);
  const hasPosition = f.lat !== undefined && f.lon !== undefined;
  const title = f.name ?? meta.label;
  const detailsId = `site-record-${f.osm.replace(/[^a-z0-9]/gi, "-")}`;

  const toggle = () => {
    setOpen((v) => !v);
    if (!open) track("place_opened", { source: "site-record", kind: f.kind });
  };

  const show = () => {
    if (!hasPosition) return;
    requestCamera({ center: [f.lon!, f.lat!], zoom: 17 });
    // On a phone the panel covers the map; drop it so the site is visible.
    useSheetCommandStore.getState().requestLower();
  };

  return (
    <li className={`site__feature site__feature--${meta.tone}${open ? " is-open" : ""}`}>
      <button type="button" className="site__feature-go" onClick={toggle} aria-expanded={open} aria-controls={detailsId}>
        <span className="site__feature-icon" aria-hidden="true">
          {meta.icon}
        </span>
        <span className="site__feature-text">
          <span className="site__feature-name">{title}</span>
          <span className="site__feature-meta">
            {f.name ? meta.label : null}
            {/* `construction=motorway` is the difference between "a road is
                being built" and "a motorway is being built". Worth surfacing. */}
            {f.becoming ? `${f.name ? " · " : ""}will be a ${f.becoming.replace(/_/g, " ")}` : null}
            {f.operator ? ` · ${f.operator}` : null}
            {f.endDate ? ` · due ${f.endDate}` : null}
          </span>
          <span className="site__feature-meta">
            {distance !== null ? `${formatDistance(distance, units)} away` : "Position not recorded"}
            {f.startDate ? ` · started ${f.startDate}` : ""}
            {updated ? ` · updated on the map ${updated}` : ""}
          </span>
          {f.mayBeFinished && <span className="site__feature-stale">{f.mayBeFinished}</span>}
        </span>
        <span className="site__feature-chevron" aria-hidden="true">
          {open ? "▴" : "▾"}
        </span>
      </button>

      {open && (
        <div className="site__feature-details" id={detailsId}>
          <dl className="site__facts">
            <dt>What it is</dt>
            <dd>
              {meta.label}
              {f.becoming ? `, which will be a ${f.becoming.replace(/_/g, " ")}` : ""}
            </dd>
            {f.operator && (
              <>
                <dt>Built or run by</dt>
                <dd>{f.operator}</dd>
              </>
            )}
            {f.startDate && (
              <>
                <dt>Started</dt>
                <dd>{f.startDate}</dd>
              </>
            )}
            {f.endDate && (
              <>
                <dt>Due to finish</dt>
                <dd>{f.endDate}</dd>
              </>
            )}
            <dt>Distance</dt>
            <dd>{distance !== null ? `${formatDistance(distance, units)} from the place you chose` : "Not recorded"}</dd>
            <dt>Last updated on the map</dt>
            <dd>{updated ?? "Not recorded"}</dd>
          </dl>

          {hasPosition && (
            <button type="button" className="site__more" onClick={show}>
              Show it on the map
            </button>
          )}

          <p className="site__subtitle site__subtitle--small">Check it officially</p>
          {checks.length > 0 ? (
            <ul className="site__portals">
              {checks.map((p) => (
                <li key={p.url}>
                  <PortalLink p={p} group="record-check" />
                </li>
              ))}
            </ul>
          ) : (
            <p className="site__blurb">
              No official building-approval register has been checked for this place yet, so none is linked. The council or
              municipality that covers this address holds the permit.
            </p>
          )}

          <p className="site__record-source">
            This record was drawn by volunteers on OpenStreetMap
            {updated ? `, last edited ${updated}` : ""}. It shows what someone mapped, not an official status.{" "}
            {/* Read from the map tiles: no OpenStreetMap entry to open, so the map at the spot. */}
            <a
              href={f.url ?? `https://www.openstreetmap.org/${f.osm}`}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={f.url ? `${title} on the OpenStreetMap map` : `The volunteer map entry for ${title}, on OpenStreetMap`}
            >
              {f.url ? "See it on the map" : "See the map entry"}
            </a>
          </p>
        </div>
      )}
    </li>
  );
}

/**
 * Shown when nothing is being built inside the chosen radius.
 *
 * An empty list is the least useful answer this panel can give, and for the
 * people who use it most (checking a site's surroundings) it used to be the
 * usual one. So instead of stopping, it looks again over 5 km, for
 * construction only, and says what it is doing while it does it. Three
 * outcomes, each said plainly: nearer sites to try, nothing mapped at all, or
 * the wider search itself failed.
 */
function WiderSearch({ at, searchedMeters, checks, startStep = 0 }: { at: Point; searchedMeters: number; checks: Portal[]; startStep?: number }) {
  // 2 km first; 5 km only if that is empty too. See WIDE_SEARCH_STEPS.
  const [step, setStep] = useState(startStep);
  const radius = WIDE_SEARCH_STEPS[step]!;
  const wide = useQuery({
    queryKey: ["site-wide", at.lat, at.lon, radius],
    queryFn: ({ signal }) => fetchConstructionNearby(at.lat, at.lon, radius, signal),
    staleTime: 10 * 60 * 1000,
    retry: 1,
  });
  const isLastStep = step === WIDE_SEARCH_STEPS.length - 1;
  const foundNothing = wide.isSuccess && wide.data.features.length === 0;
  useEffect(() => {
    if (foundNothing && !isLastStep) setStep((s) => s + 1);
  }, [foundNothing, isLastStep]);
  const km = radius / 1000;

  if (wide.isPending || (foundNothing && !isLastStep)) {
    return (
      <p className="site__wider" role="status">
        <span className="site__wider-spinner" aria-hidden="true" />
        No construction or site record is mapped within {searchedMeters} m of this place. Searching a wider area ({km} km) for
        the nearest ones…
      </p>
    );
  }

  if (wide.isError) {
    return (
      <div className="site__wider" role="status">
        <p>
          No construction or site record is mapped within {searchedMeters} m. The wider search could not reach OpenStreetMap
          just now.
        </p>
        <button type="button" className="site__more" onClick={() => void wide.refetch()}>
          Try the wider search again
        </button>
      </div>
    );
  }

  const nearby = nearestFirst(wide.data.features, at).slice(0, 12);
  const fromTiles = wide.data.fallback === "openfreemap";
  if (nearby.length === 0) {
    // From the map tiles, "nothing" covers only what the tiles hold: say which.
    return fromTiles ? (
      <p className="site__wider" role="status">
        No roads being built or brownfield land are mapped within {km} km of this place. {mapBackupNote("construction", wide.data.dataAsOf)} The
        official portals below are the place to check an approved plan.
      </p>
    ) : (
      <p className="site__wider" role="status">
        No construction or development is mapped within {km} km of this place. That can mean nothing is being built, or that
        nobody has mapped it yet. The official portals below are the place to check an approved plan.
      </p>
    );
  }

  return (
    <>
      <p className="site__wider" role="status">
        Nothing is mapped within {searchedMeters} m of this place. Try these nearby sites, nearest first:
      </p>
      <ul className="site__features">
        {nearby.map((f) => (
          <FeatureRow key={f.osm} f={f} distance={f.distance} checks={checks} />
        ))}
      </ul>
      {fromTiles && (
        <p className="site__notice" role="status">
          {mapBackupNote("construction", wide.data.dataAsOf)}
        </p>
      )}
    </>
  );
}

/**
 * Nothing at all within the radius: no roads, no construction.
 *
 * That is the open sea, a desert, or land nobody has mapped. Searching 2 km
 * and then 5 km automatically took about 26 seconds of spinners there on 30
 * November 2026 (the Arabian Sea, two Overpass queries of about 13 s each)
 * and found nothing, so here the wider search waits to be asked for.
 */
function EmptyArea({ at, searchedMeters, checks }: { at: Point; searchedMeters: number; checks: Portal[] }) {
  const [asked, setAsked] = useState(false);
  if (asked) return <WiderSearch at={at} searchedMeters={searchedMeters} checks={checks} startStep={WIDE_SEARCH_STEPS.length - 1} />;
  const km = WIDE_SEARCH_STEPS[WIDE_SEARCH_STEPS.length - 1]! / 1000;
  return (
    <div className="site__wider" role="status">
      <p>
        Nothing at all is mapped within {searchedMeters} m of this point: no roads and no construction. This may be open water,
        or land nobody has mapped yet; the satellite views above show which.
      </p>
      <button type="button" className="site__more" onClick={() => setAsked(true)}>
        Search {km} km around
      </button>
    </div>
  );
}

/** One satellite photo, as a link that opens that very photo at this spot. */
function PassLink({ label, pass, at }: { label: string; pass: SatellitePass; at: Point }) {
  const age = photoAge(pass.date);
  return (
    <a
      className="site__portal"
      href={copernicusPhotoUrl(at.lat, at.lon, pass.date)}
      target="_blank"
      rel="noopener noreferrer"
      onClick={() => track("portal_opened", { portal: "Copernicus photo", group: label })}
    >
      <span className="site__portal-label">
        {label}: {photoDate(pass.date)}
        {age ? ` (${age})` : ""}
        <span className="site__portal-out" aria-hidden="true">
          ↗
        </span>
      </span>
      <span className="site__portal-note">
        {pass.satellite ?? "Sentinel-2"}
        {pass.cloudCover !== null ? `, ${Math.round(pass.cloudCover)}% cloud over the area` : ""}. Opens this photo, at this
        spot, in the European Space Agency&apos;s Copernicus Browser.
      </span>
    </a>
  );
}

/**
 * The most current picture of the plot that exists anywhere on Earth.
 *
 * Added 30 November 2026 for "I need real time" and "it need to work at every
 * location overall world". See api/_routes/satellite.ts for the source and
 * what it was checked against. The sharp archive button reuses the app's own
 * Time travel layer, so the comparison happens here rather than on another
 * site.
 */
function SatelliteBlock({ at }: { at: Point }) {
  const requestCamera = useMapStore((s) => s.requestCamera);
  const openSection = useShellStore((s) => s.openSection);
  const query = useQuery({
    queryKey: ["satellite", at.lat.toFixed(2), at.lon.toFixed(2)],
    queryFn: ({ signal }) => fetchSatellitePasses(at.lat, at.lon, signal),
    staleTime: 60 * 60 * 1000,
    retry: 1,
  });

  const compare = () => {
    requestCamera({ center: [at.lon, at.lat], zoom: 17 });
    const timeline = useTimelineStore.getState();
    timeline.setSource("sharp");
    if (!timeline.enabled) timeline.toggle();
    openSection("layers");
    track("place_opened", { source: "site-history" });
  };

  const data = query.data;
  const latest = data?.latest ?? null;
  const clear = data?.latestClear ?? null;
  const showClear = !!clear && (!latest || clear.date !== latest.date);
  const checked = fetchedLabel(data?.checkedAt);

  return (
    <section className="site__block site__satellite">
      <h3 className="site__title">Latest satellite photo of this spot</h3>

      {query.isPending ? (
        <p className="site__wider" role="status">
          <span className="site__wider-spinner" aria-hidden="true" />
          Checking when a satellite last photographed this spot…
        </p>
      ) : query.isError ? (
        <div className="site__wider" role="status">
          <p>The satellite photo catalogue could not be reached just now.</p>
          <button type="button" className="site__more" onClick={() => void query.refetch()}>
            Try again
          </button>
        </div>
      ) : !latest ? (
        <p className="site__wider" role="status">
          No Sentinel-2 photo covers this exact spot. These satellites photograph land and coastal water, so the open ocean
          and the far polar interior have none. The map views above still open here.
        </p>
      ) : (
        <ul className="site__portals">
          <li>
            <PassLink label="Latest photo" pass={latest} at={at} />
          </li>
          {showClear && clear && (
            <li>
              <PassLink label="Latest clear photo" pass={clear} at={at} />
            </li>
          )}
        </ul>
      )}

      {latest && !clear && latest.cloudCover !== null && latest.cloudCover >= (data?.clearBelowPercent ?? 20) && (
        <p className="site__blurb">No recent photo of this spot has less than {data?.clearBelowPercent ?? 20}% cloud.</p>
      )}

      <button type="button" className="site__more" onClick={compare}>
        Compare sharp photos from past years
      </button>

      <p className="site__source">
        Photos from the European Space Agency&apos;s Sentinel-2 satellites, which pass over every land area every few days,
        found in the Copernicus catalogue{checked ? ` ${checked}` : ""}. One pixel covers 10 m: enough to see land being
        cleared or a large building going up, not a single house. Cloud is measured over the whole 110 km photo, so this spot
        can be clearer or cloudier than the figure. The sharp photos are this app&apos;s Time travel layer (Esri World Imagery
        Wayback, versions since 2014).
      </p>
    </section>
  );
}

/** How many of the live search's headlines to show before "Show more". */
const WEB_SHOWN = 6;

/**
 * Live web search: what the news says about building and approvals here.
 *
 * Added 30 November 2026 for "check with site plans at real time websearch".
 * No search engine can find an approved site plan by its coordinates (the
 * plans sit in the portals above), but local news reports them as they
 * happen: a permission granted, a RERA registration, a layout approved, a
 * flyover started, a project stopped. This searches Google News now, in the
 * country's own edition and language, and links each headline to the
 * publisher. The block says plainly that a news report is not an approval.
 */
export function WebSearchBlock({ place, area, country }: { place: string; area?: string; country?: string }) {
  const [all, setAll] = useState(false);
  const query = useQuery({
    queryKey: ["site-news", place, area, country],
    queryFn: ({ signal }) => fetchSiteNews(place, area, country, signal),
    staleTime: 10 * 60 * 1000,
    retry: 1,
  });
  const articles = query.data?.articles ?? [];
  const shown = all ? articles : articles.slice(0, WEB_SHOWN);
  const where = area ? `${area}, ${place}` : place;

  return (
    <section className="site__block site__web">
      <h3 className="site__title">Live web search: building and approvals in the news</h3>
      {query.isPending ? (
        <p className="site__wider" role="status">
          <span className="site__wider-spinner" aria-hidden="true" />
          Searching the news now for building permissions, approvals and construction in {where}…
        </p>
      ) : query.isError ? (
        <div className="site__wider" role="status">
          <p>The live news search could not be reached just now.</p>
          <button type="button" className="site__more" onClick={() => void query.refetch()}>
            Try again
          </button>
        </div>
      ) : !articles.length ? (
        <p className="site__wider" role="status">
          No news about building permissions, approvals or construction in {where} was found. Quiet places often have none;
          the official portals above are where approvals are recorded.
        </p>
      ) : (
        <>
          {query.data?.widened && (
            <p className="site__notice" role="note">
              Nothing from the last few months, so these include older stories. Check the dates.
            </p>
          )}
          <ul className="site__news">
            {shown.map((a) => (
              <li key={a.url}>
                <a href={a.url} target="_blank" rel="noopener noreferrer" onClick={() => track("place_opened", { source: "site-news" })}>
                  {a.title}
                </a>
                <span className="site__news-meta">
                  {a.source} · {a.category === "Nearby" && area ? area : a.category} ·{" "}
                  <time dateTime={a.publishedIso}>{timeAgo(a.publishedIso, a.publishedAt)}</time>
                </span>
              </li>
            ))}
          </ul>
          {articles.length > WEB_SHOWN && !all && (
            <button type="button" className="site__more" onClick={() => setAll(true)}>
              Show all {articles.length} headlines
            </button>
          )}
        </>
      )}
      <p className="site__source">
        Searched live on Google News for &ldquo;{place}&rdquo;{area ? <> and &ldquo;{area}&rdquo;</> : null}, newest first, in
        this country&apos;s own edition and language. Headlines open the publisher&apos;s page. A news report is not an
        official record: confirm any approval, permit or plan on the official portals above.
      </p>
    </section>
  );
}

/** "today, 2:32 pm" or "9 Nov, 2:32 pm" in the visitor's own time. */
function fetchedLabel(iso: string | undefined): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  const time = date.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
  const sameDay = date.toDateString() === new Date().toDateString();
  return sameDay ? `today at ${time}` : `${date.toLocaleDateString("en-IN", { day: "numeric", month: "short" })} at ${time}`;
}

export function SitePanel() {
  const location = useLocationStore((s) => s.selectedLocation);
  const [radius, setRadius] = useState(600);
  const [showAllRoads, setShowAllRoads] = useState(false);

  const query = useQuery({
    queryKey: ["site", location?.lat, location?.lon, radius],
    queryFn: ({ signal }) => fetchSite(location!.lat, location!.lon, radius, signal),
    enabled: !!location,
    // A cut-short answer is not kept even here: asking again is how it gets completed.
    staleTime: (q) => (q.state.data?.incomplete ? 0 : 10 * 60 * 1000),
  });

  // The links half does not depend on the query at all, so it renders even
  // when Overpass is having a bad day. That matters: someone who came here for
  // the land records portal should not be blocked by an unrelated outage.
  const countryCode = location?.address?.countryCode;
  const region = location?.address?.state ?? location?.address?.district;
  const countryName = location?.address?.country;
  const groups = location ? portalGroups(location.lat, location.lon, countryCode, region, countryName) : [];
  // The official places to check a construction record, shown inside each record.
  const checks = location ? approvalPortals(countryCode, region) : [];
  const note = location ? coverageNote(countryCode, region, countryName) : null;
  // The place the live news search asks about: the town or city, else the place's own name.
  const webPlace = location?.address?.city || location?.name;

  return (
    <div className="site">
      {/*
        Order changed 30 November 2026. The button says "Site plans", so the
        official sources come first and appear at once (they need no network);
        then the satellite photo (one quick catalogue lookup); then the
        volunteer-mapped construction, whose map server can take 10 seconds
        or more and used to hold everything below it back.
      */}
      {groups.length > 0 && (
        <section className="site__block">
          <h3 className="site__title">Site plans, approvals and land records</h3>
          {/*
            The honesty paragraph, and it earns its place.

            Without it this section reads as "here are your site plans", and
            the first person to click through and land on a dropdown asking for
            their tehsil will conclude the app is broken. Saying what the links
            are up front costs three lines and turns a broken promise into a
            useful signpost.
          */}
          <p className="site__caution">
            Approved site plans, building permits and plot boundaries are not in any free map dataset, anywhere in the
            world. They are held by each country&apos;s land registry and planning authorities. These links open the right
            official portal for this place, but they ask you to search by address, parcel, survey number or district rather
            than accepting coordinates, so they open at the front door and not at this plot.
          </p>
          {note && (
            <p className="site__notice" role="note">
              {note}
            </p>
          )}

          {groups.map((group) => (
            <div key={group.title} className="site__group">
              <h4 className="site__subtitle">{group.title}</h4>
              <p className="site__blurb">{group.blurb}</p>
              <ul className="site__portals">
                {group.portals.map((p) => (
                  <li key={p.url}>
                    <PortalLink p={p} group={group.title} />
                  </li>
                ))}
              </ul>
            </div>
          ))}

          <p className="site__source">
            Telangana&apos;s links and the ones outside India were opened and checked on 30 November 2026; India&apos;s other
            state portals were checked in September and November 2026. Some government sites refuse connections from outside
            their own country, so a link that fails abroad may work on a local connection.
          </p>
        </section>
      )}

      {webPlace && <WebSearchBlock place={webPlace} area={newsArea(location)} country={countryCode} />}

      {/* What is blocked on the roads around here right now (2 January 2027), before what is being built. */}
      {location && <LiveRoadsNearby at={{ lat: location.lat, lon: location.lon }} />}

      {location && <SatelliteBlock at={{ lat: location.lat, lon: location.lon }} />}

      <section className="site__block">
        <div className="site__head">
          <h3 className="site__title">Construction and development nearby</h3>
          <div className="site__radius" role="group" aria-label="Search radius">
            {RADII.map((r) => (
              <button
                key={r.meters}
                type="button"
                className={radius === r.meters ? "is-active" : ""}
                onClick={() => setRadius(r.meters)}
              >
                {r.label}
              </button>
            ))}
          </div>
        </div>

        <AsyncPanel
          query={query}
          label="Site and development"
          // Never "empty": with nothing in the radius the panel searches wider
          // instead of stopping (see WiderSearch).
          isEmpty={() => false}
          idleMessage="Choose a place to see its roads and development status."
        >
          {(data) => {
            const roads = showAllRoads ? data.roads : data.roads.slice(0, 12);
            return (
              <>
                <div className="site__counts">
                  <span>
                    <strong>{data.counts.roads}</strong> named road{data.counts.roads === 1 ? "" : "s"}
                  </span>
                  {/* From the map tiles only roads being built can be counted, so the label says that, not "under construction". */}
                  <span>
                    <strong>{data.counts.underConstruction}</strong> {data.fallback === "openfreemap" ? "roads being built" : "under construction"}
                  </span>
                  {data.counts.mayBeFinished ? (
                    <span title="Records still marked as being built whose end date has passed or that nobody has updated for years">
                      <strong>{data.counts.mayBeFinished}</strong> may be finished
                    </span>
                  ) : null}
                  <span>
                    <strong>{data.counts.awaitingDevelopment}</strong> {data.fallback === "openfreemap" ? "brownfield" : "awaiting development"}
                  </span>
                </div>

                {data.fallback === "openfreemap" ? (
                  <p className="site__notice" role="status">
                    {mapBackupNote("site", data.dataAsOf)}{" "}
                    <button type="button" className="site__more" onClick={() => void query.refetch()}>
                      Try again
                    </button>
                  </p>
                ) : (
                  data.incomplete && (
                    <p className="site__notice" role="status">
                      The map server&apos;s answer was cut short, so something mapped here may be missing.{" "}
                      <button type="button" className="site__more" onClick={() => void query.refetch()}>
                        Try again
                      </button>
                    </p>
                  )
                )}

                {data.features.length > 0 ? (
                  <ul className="site__features">
                    {nearestFirst(data.features, location!).map((f) => (
                      <FeatureRow key={f.osm} f={f} distance={f.distance} checks={checks} />
                    ))}
                  </ul>
                ) : (
                  data.roads.length === 0 ? (
                    <EmptyArea at={{ lat: location!.lat, lon: location!.lon }} searchedMeters={data.radiusMeters} checks={checks} />
                  ) : (
                    <WiderSearch at={{ lat: location!.lat, lon: location!.lon }} searchedMeters={data.radiusMeters} checks={checks} />
                  )
                )}

                {data.roads.length > 0 && (
                  <details className="site__roads-box">
                    <summary>Road names here ({data.roads.length})</summary>
                    <ul className="site__roads">
                      {roads.map((r) => (
                        <li key={`${r.name}-${r.kind}`} className="site__road">
                          <span className="site__road-name">{r.name}</span>
                          <span className="site__road-meta">
                            {ROAD_LABEL[r.kind] ?? "Road"}
                            {r.ref ? ` · ${r.ref}` : ""}
                            {r.lanes ? ` · ${r.lanes} lanes` : ""}
                            {r.surface ? ` · ${r.surface.replace(/_/g, " ")}` : ""}
                          </span>
                        </li>
                      ))}
                    </ul>
                    {data.roads.length > 12 && (
                      <button type="button" className="site__more" onClick={() => setShowAllRoads((v) => !v)}>
                        {showAllRoads ? "Show fewer" : `Show all ${data.roads.length} roads`}
                      </button>
                    )}
                  </details>
                )}
                <p className="site__source">
                  From{" "}
                  <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">
                    OpenStreetMap contributors
                  </a>
                  , within {data.radiusMeters} m of this point
                  {fetchedLabel(data.fetchedAt) ? `, fetched ${fetchedLabel(data.fetchedAt)}` : ""}
                  {data.dataAsOf && fetchedLabel(data.dataAsOf) ? ` (map data as of ${fetchedLabel(data.dataAsOf)})` : ""}. Nearest
                  first. It shows what volunteers have mapped, with the date each record was last updated; a site still marked as
                  being built after its end date, or untouched for three years or more, is flagged as possibly finished rather than
                  counted. It is not an official construction status: tap a record for the official places to check it, or use the
                  portals below.
                </p>
              </>
            );
          }}
        </AsyncPanel>
      </section>
    </div>
  );
}
