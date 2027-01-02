import { TrustBadge } from "@/components/TrustBadge";
import { useGisEvidence } from "@/features/gis/useGisEvidence";
import { useLocationStore } from "@/stores/locationStore";
import { analyzeProperty } from "./propertyAnalyzer";
import { usePropertySite } from "./usePropertySite";
import { useSurface } from "./useSurface";
import type { PropertyAnalysis } from "@/types/gis";
import "./PropertyIntelligencePanel.css";

/**
 * What kind of property is at the selected point.
 *
 * Two lookups: the building at the EXACT point (/api/property), which
 * decides the answer, and the area around it (/api/gis), which is shown as
 * context. See propertyAnalyzer.ts for the order of evidence.
 */
export function PropertyIntelligencePanel() {
  const location = useLocationStore((s) => s.selectedLocation);
  const site = usePropertySite();
  const area = useGisEvidence();
  const surface = useSurface();

  if (!location) {
    return (
      <div className="property-panel">
        <h2>Property Intelligence</h2>
        <p className="property-panel__status">Select a location to see what kind of property is there.</p>
      </div>
    );
  }

  if (site.isPending) {
    return (
      <div className="property-panel">
        <h2>Property Intelligence</h2>
        <p className="property-panel__status" role="status">
          <span className="async-panel__spinner" aria-hidden="true" /> Checking the building at this exact point…
        </p>
      </div>
    );
  }

  /*
    No building mapped here: wait the moment it takes to read the map tile
    (usually already in the browser's cache) before answering, so the sea
    never flashes up as Residential and then changes its mind.
  */
  if (!site.data?.building && surface.isPending) {
    return (
      <div className="property-panel">
        <h2>Property Intelligence</h2>
        <p className="property-panel__status" role="status">
          <span className="async-panel__spinner" aria-hidden="true" /> Checking this point on the map…
        </p>
      </div>
    );
  }

  /*
    On water, with no building mapped on it: no property, so no type
    (30 November 2026, "how ocean will be residential"). Everywhere on land a
    type is still given, because buildings are not drawn in many towns.
  */
  if (surface.data === "water" && analyzeProperty(area.data ?? null, site.data ?? null, "water").basis === "water") {
    return (
      <div className="property-panel">
        <h2>Property Intelligence</h2>
        <p className="property-panel__status property-panel__water">
          This point is on water: the sea, a lake or a river. There is no property here, so there is no property type. Tap on land or on
          a building to see one.
        </p>
      </div>
    );
  }

  // The building lookup failed: read the area, said as such, with a way to try again.
  const siteFailed = site.isError;
  if (siteFailed && !area.data) {
    return (
      <div className="property-panel">
        <h2>Property Intelligence</h2>
        <p className="property-panel__status" role="alert">
          The building at this point could not be checked just now{area.isError ? ", and neither could the area around it" : ""}.
        </p>
        <button type="button" className="property-panel__retry" onClick={() => void site.refetch()}>
          Try again
        </button>
      </div>
    );
  }

  const analysis = analyzeProperty(area.data ?? null, site.data ?? null, surface.data);
  return (
    <div className="property-panel">
      <h2>Property Intelligence</h2>
      {siteFailed && (
        <p className="property-panel__notice" role="status">
          The building at this exact point could not be checked just now, so this shows the default until it is.{" "}
          <button type="button" className="property-panel__link-button" onClick={() => void site.refetch()}>
            Try again
          </button>
        </p>
      )}
      {!siteFailed && site.data?.incomplete && (
        <p className="property-panel__notice" role="status">
          {site.data.fallback === "nominatim"
            ? "OpenStreetMap's main map-data servers are down, so this comes from a backup that knows only the object mapped at this point."
            : site.data.fallback === "openfreemap"
              ? "OpenStreetMap's main map-data servers are down, so this comes from map tiles: they show that a building is drawn here, not its type."
              : "The map server's answer was cut short, so something mapped here may be missing."}{" "}
          <button type="button" className="property-panel__link-button" onClick={() => void site.refetch()}>
            Try again
          </button>
        </p>
      )}
      <PropertyResult analysis={analysis} dataAsOf={site.data?.dataAsOf ?? null} point={{ lat: location.lat, lon: location.lon }} />
    </div>
  );
}

function heightText(analysis: PropertyAnalysis): string {
  const b = analysis.building;
  if (!b || b.heightMeters === null) return "Not mapped";
  if (b.heightSource === "mapped") return `${b.heightMeters} m (as mapped)`;
  if (b.heightSource === "floors") return `About ${b.heightMeters} m (${b.levels} floors × 3.2 m)`;
  if (b.heightSource === "tiles") return `About ${b.heightMeters} m (from the map's building data)`;
  if (b.heightSource === "type") return `About ${b.heightMeters} m (usual for its type; no height mapped)`;
  // Owner's rule, 28 November 2026: nothing mapped means one floor.
  return `About ${b.heightMeters} m (one floor, assumed; no height mapped)`;
}

/** OpenStreetMap's editor, opened on this building: "https://www.openstreetmap.org/way/1" -> ".../edit?way=1". */
export function osmEditUrl(osmUrl: string): string | null {
  const m = /^https:\/\/www\.openstreetmap\.org\/(way|relation)\/(\d+)$/.exec(osmUrl);
  return m ? `https://www.openstreetmap.org/edit?${m[1]}=${m[2]}` : null;
}

/**
 * Street-level photos of the point, to check by eye what the map cannot say.
 * Mapillary, because its photos are openly licensed and may be used to add
 * what they show to OpenStreetMap, which the link below this one invites.
 */
export const mapillaryUrl = (p: { lat: number; lon: number }) =>
  `https://www.mapillary.com/app/?lat=${p.lat.toFixed(6)}&lng=${p.lon.toFixed(6)}&z=18`;

export function PropertyResult({
  analysis,
  dataAsOf,
  point,
}: {
  analysis: PropertyAnalysis;
  dataAsOf: string | null;
  /** The chosen point, for the street-photo link. */
  point?: { lat: number; lon: number } | null;
}) {
  const b = analysis.building;
  /*
    When nothing on the map says what this building is for (Unknown, or only
    inferred from the land or its name), whoever knows can say so where it
    counts: on OpenStreetMap, for everyone. Once added, the next lookup reads
    it from the building itself, as Verified.
  */
  /*
    And when its height is not mapped (2 January 2027): most buildings in
    Hyderabad have no floors or height on the map, so the 3D view and this
    panel can only use the usual height for the type, or one floor. The people
    who work in a building know how many floors it has, and adding them is
    the one thing that makes its 3D height right, for everyone.
  */
  const heightMissing = !!b && (b.heightSource === "type" || b.heightSource === "assumed");
  const useMissing = analysis.trust !== "verified";
  const editUrl = b && (useMissing || heightMissing) ? osmEditUrl(b.osmUrl) : null;
  const editAsk = useMissing && heightMissing ? "Know what this building is used for, or how many floors it has?" : useMissing ? "Know what this building is used for?" : "Know how many floors this building has?";
  // The building card says these two; the list keeps everything else.
  const lines = b ? analysis.evidence.filter((line) => !/^(Building|Height):/.test(line) && line !== analysis.surroundings) : analysis.evidence;

  return (
    <>
      <div className="property-panel__headline">
        <span className="property-panel__classification">{analysis.classification.toUpperCase()}</span>
        <TrustBadge trust={analysis.trust} />
      </div>

      {/*
        No bar and no number when nothing was classified. This used to draw
        an empty bar labelled "Confidence 0%", which reads as a measurement
        when nothing was measured.
      */}
      {analysis.trust === "unavailable" ? (
        <p className="property-panel__confidence-none">Confidence unavailable: nothing mapped here says what this property is used for.</p>
      ) : (
        <div className="property-panel__confidence">
          <div className="property-panel__confidence-bar" aria-hidden="true">
            <div className="property-panel__confidence-fill" style={{ width: `${analysis.confidence}%` }} />
          </div>
          <span>Confidence {analysis.confidence}%</span>
        </div>
      )}

      <p className="property-panel__reasoning">{analysis.reasoning}</p>

      {b && (
        <dl className="property-panel__facts" aria-label="The building at this point">
          <div>
            <dt>Building</dt>
            <dd>
              {b.name ? `${b.name}, ` : ""}
              {b.kind}
              {!b.containsPoint && ` (${b.distanceMeters} m from the point)`}
            </dd>
          </div>
          <div>
            <dt>Height</dt>
            <dd>{heightText(analysis)}</dd>
          </div>
          <div>
            <dt>Floors</dt>
            <dd>{b.levels !== null ? b.levels : "Not mapped"}</dd>
          </div>
          {b.footprintM2 > 0 && (
            <div>
              <dt>Footprint</dt>
              <dd>{b.footprintM2.toLocaleString()} m²</dd>
            </div>
          )}
          {b.address && (
            <div>
              <dt>Address on the map</dt>
              <dd>{b.address}</dd>
            </div>
          )}
        </dl>
      )}

      {lines.length > 0 && (
        <ul className="property-panel__evidence">
          {lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}

      {((analysis.links && analysis.links.length > 0) || point) && (
        <div className="property-panel__check">
          <span>Check it yourself:</span>
          <ul>
            {analysis.links?.map((link) => (
              <li key={link.url}>
                <a href={link.url} target="_blank" rel="noopener noreferrer">
                  {link.label} ↗
                </a>
              </li>
            ))}
            {point && (
              <li>
                <a href={mapillaryUrl(point)} target="_blank" rel="noopener noreferrer">
                  Street photos of this spot on Mapillary ↗
                </a>
              </li>
            )}
          </ul>
        </div>
      )}

      {editUrl && (
        <p className="property-panel__edit">
          {editAsk}{" "}
          <a href={editUrl} target="_blank" rel="noopener noreferrer">
            Add it on OpenStreetMap ↗
          </a>{" "}
          (a free account). The next lookup reads it from the building itself, usually within the hour
          {heightMissing ? ", and the 3D view draws it at its real height" : ""}.
        </p>
      )}

      {analysis.surroundings && <p className="property-panel__surroundings">{analysis.surroundings}</p>}

      <details className="property-panel__why">
        <summary>How is this worked out?</summary>
        <p>
          The answer comes only from the building at the exact point you chose (the one whose outline on OpenStreetMap
          contains the point, or whose wall is within 10 m of it) and the land it stands on. What is around it is shown
          as context and never changes the answer, because a guess from the neighbourhood is wrong for exactly the
          buildings people tap.
        </p>
        <p>
          Strongest first: the building's own type (for example an office building or an apartment building) and any
          business tagged on it, 90%; businesses mapped inside it, 80%; the land or campus it stands on, 60 to 70%, or
          50% when that land is drawn as one large zone over a whole neighbourhood; a telling word in its name, 45%.
          Businesses mapped just outside its wall (within 8 m, with no other building nearer, which is how ground-floor
          shops are usually drawn) count as its own, 65%; one or two shops below two or more floors read as homes above
          shops, Mixed Use. Homes with shops or offices mapped inside are Mixed Use too. A tap next to a wall rather than
          inside it counts 15 points less. Where there is no building, the land itself is read: a park or a sports ground
          is Open Space, farmland is Agricultural.
        </p>
        <p>
          When nothing on the map is about the building, it is shown as Residential by default, because most buildings
          are homes: 30% for a house-sized footprint, less for bigger ones, and always labelled as a default rather than a
          finding. Verified means OpenStreetMap says it about this building. Inferred means it was worked out from
          businesses at its wall, the land, the name or that default.
        </p>
      </details>

      <ul className="property-panel__limits" aria-label="Limitations">
        {analysis.limitations.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>

      <p className="property-panel__sources">
        Sources: {analysis.sources.join(", ")}.
        {dataAsOf ? ` Map data as of ${new Date(dataAsOf).toLocaleDateString([], { dateStyle: "medium" })}.` : ""} Checked{" "}
        {new Date(analysis.retrievedAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}.
      </p>
    </>
  );
}
