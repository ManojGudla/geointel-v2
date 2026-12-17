import type { EvidenceTrust } from "./location";

export interface GISFeature {
  id: number;
  osmType: "node" | "way" | "relation";
  lat: number;
  lon: number;
  tags: Record<string, string>;
}

export type GISLayerId =
  | "buildings"
  | "roads"
  | "shops"
  | "offices"
  | "amenities"
  | "residential"
  | "industrial"
  | "institutional"
  | "landuse"
  | "transport"
  | "hospitals"
  | "schools"
  | "restaurants"
  | "hotels"
  | "parks"
  | "water"
  | "railways"
  | "adminBoundaries";

export interface GISLayerMeta {
  id: GISLayerId;
  label: string;
  source: string;
  defaultVisible: boolean;
}

export interface GISEvidence {
  trust: EvidenceTrust;
  radiusMeters: number;
  counts: {
    buildings: number;
    shops: number;
    offices: number;
    residential: number;
    industrial: number;
    institutional: number;
    amenities: number;
    /** tourism=* nodes/ways (attractions, monuments, museums, viewpoints, hotels, ...). */
    tourism: number;
    /** railway features, public_transport=*, and highway=bus_stop. */
    transport: number;
  };
  scores: {
    commercial: number;
    residential: number;
    institutional: number;
    industrial: number;
    landmark: number;
    transport: number;
  };
  /**
   * The mapped feature at the point itself, when there is one within 35m.
   *
   * This is the property. Everything in `counts` and `scores` is the area
   * around it, which is why a commercial tower used to be classified
   * Residential: the 40 houses within 250m outvoted it. When this is
   * present the classification comes from it and can be checked by name.
   */
  subject?: {
    name?: string;
    kind: string;
    category: "commercial" | "residential" | "industrial" | "institutional" | "landmark" | "transport";
    distanceMeters: number;
  } | null;
  features: GISFeature[];
  source: string;
  fetchedAt: string;
  /**
   * Overpass flagged this answer as cut short (a timeout or memory limit
   * mid-query), so every count above may be low. Optional because older
   * cached responses predate it.
   */
  incomplete?: boolean;
  /**
   * Read from OpenFreeMap's map tiles because Overpass did not answer
   * (14 December 2026). The tiles keep no building types and not every kind
   * of shop, so `incomplete` is set too.
   */
  fallback?: "openfreemap";
  /** When the map tiles were built from OpenStreetMap; set with `fallback`. */
  dataAsOf?: string | null;
}

/**
 * Only labels the analyzer actually produces. "Retail" and "Hospitality" were
 * declared and never emitted. "Vacant / Unknown" became "Unknown": the app
 * cannot see vacancy, only a lack of mapped detail, and a headline reading
 * VACANT over a street of houses that nobody had tagged was a claim about
 * occupancy the data never made.
 */
export type PropertyClassification =
  | "Commercial"
  | "Residential"
  | "Industrial"
  | "Institutional"
  | "Mixed Use"
  | "Transport"
  | "Landmark"
  /** Farmland, orchards, farmyards: land mapped for growing or keeping animals. */
  | "Agricultural"
  /** Parks, gardens, playgrounds, sports grounds, woods and grassland: land kept open. */
  | "Open Space"
  | "Unknown";

/** An OpenStreetMap object an answer rests on, with the link to check it. */
export interface OsmRef {
  osmType: "node" | "way" | "relation";
  id: number;
  /** https://www.openstreetmap.org/<type>/<id> */
  url: string;
}

/** The building at the point, as OpenStreetMap maps it (from /api/property). */
export interface SiteBuilding extends OsmRef {
  /** The tags that matter here: use, name, height, floors, address. */
  tags: Record<string, string>;
  /** True when the point is inside the footprint; false when the outline is just next to it. */
  containsPoint: boolean;
  /** 0 when inside; otherwise metres from the point to the outline. */
  distanceMeters: number;
  /** Footprint in square metres, courtyards included. */
  footprintM2: number;
}

/** A business or facility mapped inside the building's footprint, or an area containing the point. */
export interface SiteFeature extends OsmRef {
  tags: Record<string, string>;
  /** For land read from its outline: how big it is, in square metres. Absent when only the area index knew of it. */
  areaM2?: number;
}

/**
 * What is mapped at one exact point: the building whose footprint contains
 * it, the businesses mapped inside that building, and the areas (land use,
 * a campus, a site) the point lies in. Read by analyzeProperty.
 */
export interface PropertySite {
  lat: number;
  lon: number;
  building: SiteBuilding | null;
  inside: SiteFeature[];
  /** Areas containing the point, most specific first. Empty when the data server had none or could not say. */
  areas: SiteFeature[];
  /** The nearest mapped places outside the building (up to three), as context only. */
  nearby?: Array<SiteFeature & { distanceMeters: number }>;
  /**
   * Businesses mapped just outside the building (within 8 m of its wall, and
   * nearer to it than to any other building): a ground-floor shop drawn on
   * the road side of the outline. Read as the building's own.
   */
  attached?: Array<SiteFeature & { distanceMeters: number }>;
  /** The road or railway the point is on: within its width of its centre line. */
  road?: SiteRoad;
  /** How many building outlines are mapped within 100 m of the point. */
  buildingsNearby?: number;
  /** The last good reading of this point, served because every map-data server was down (see fetchedAt). */
  stale?: boolean;
  /**
   * The map server flagged its answer as cut short (an Overpass "remark"),
   * so something mapped here may be missing from it. An absence is then not
   * evidence of anything.
   */
  incomplete?: boolean;
  /**
   * Read from a backup because every Overpass server failed (9 December
   * 2026), so `incomplete` is set too.
   * - "nominatim": the one mapped object at the point, with its tags; what is
   *   inside the building and around it was not checked.
   * - "openfreemap": map tiles, which show that a building is drawn here and
   *   the land use and places around it, but not the building's type, its
   *   OpenStreetMap id or what is inside it.
   */
  fallback?: "nominatim" | "openfreemap";
  source: string;
  /** How current the OpenStreetMap data was (the mirror's replica time), when known. */
  dataAsOf: string | null;
  fetchedAt: string;
}

/** A road or railway line at the point, from its centre line and its usual or mapped width. */
export interface SiteRoad {
  osmType: "way";
  id: number;
  url: string;
  tags: Record<string, string>;
  /** Metres from the point to the centre line. */
  distanceMeters: number;
  /** Half the road's width, mapped or usual for its class. */
  halfWidthMeters: number;
}

/** The building a classification describes, for the panel and the report. */
export interface BuildingFacts {
  name?: string;
  /** "office building", "apartment building", "building (use not mapped)" */
  kind: string;
  osmUrl: string;
  containsPoint: boolean;
  distanceMeters: number;
  /** Always a figure since 28 November 2026; `heightSource` says how it is known. Null only in answers from older pages. */
  heightMeters: number | null;
  /**
   * "mapped" = the height tag itself; "floors" = worked out from the number
   * of floors; "type" = the usual height for its mapped type; "assumed" =
   * nothing mapped, so one floor (3.2 m), the owner's rule.
   */
  heightSource: "mapped" | "floors" | "tiles" | "type" | "assumed" | null;
  levels: number | null;
  footprintM2: number;
  /** "12, Main Road" from the building's own address tags, when mapped. */
  address?: string;
}

/** What a classification rests on, strongest first. */
/**
 * What a reading rests on. "attached" is businesses at the building's wall;
 * "default" is the owner's rule for a building nothing describes: shown as
 * residential, since most buildings are homes, and labelled as a default.
 * "area" is only for the old fallback when the building could not be
 * checked at all.
 */
export type PropertyBasis = "building" | "inside" | "attached" | "point" | "road" | "land" | "open" | "name" | "area" | "default" | "water" | "none";

/**
 * What the map draws at the point (src/lib/water.ts): water, built-up land,
 * or open land with nothing built drawn for about 100 m; null or absent when
 * not known.
 */
export type PropertySurface = "water" | "land" | "open" | null | undefined;

export interface PropertyAnalysis {
  classification: PropertyClassification;
  /**
   * 0-100. Meaningless, and not shown, when trust is "unavailable": there is
   * no classification to be confident in.
   */
  confidence: number;
  trust: EvidenceTrust;
  evidence: string[];
  reasoning: string;
  scores: GISEvidence["scores"];
  sources: string[];
  /** When the underlying OpenStreetMap data was retrieved (ISO 8601). */
  retrievedAt: string;
  /** What this result cannot tell you. Always shown with the classification. */
  limitations: string[];
  /** What the classification rests on. Absent on results made before the building check existed. */
  basis?: PropertyBasis;
  /** The building the classification describes, when one is mapped at the point. */
  building?: BuildingFacts;
  /** The OpenStreetMap objects behind the answer, to check it. */
  links?: Array<{ label: string; url: string }>;
  /** One line about the wider area, kept apart so it is never mistaken for the property itself. */
  surroundings?: string;
}
