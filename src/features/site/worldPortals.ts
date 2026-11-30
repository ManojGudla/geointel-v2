import type { Portal } from "./portalTypes";

/**
 * Official land, planning and building-approval portals outside India.
 *
 * Added 30 November 2026, when the owner asked for the site plans panel to
 * "work at every location overall world", ahead of testing by map-data teams
 * at real places. India keeps its own, deeper table in portals.ts (by state).
 *
 * The rule is the one portals.ts follows: EVERY URL HERE WAS OPENED, on
 * 30 November 2026, and only a page that loaded and named the authority made
 * it in. A country missing from this table gets a plain sentence saying no
 * portal has been checked for it yet. It never gets a guessed address, because
 * a government link that 404s is worse than no link.
 *
 * None of these portals accepts a coordinate in its address, so every one
 * opens at its front door and the visitor searches by address, postcode,
 * parcel or title number. The notes say what to search by.
 *
 * Added later the same day, after the owner tested the centre of Mexico, and
 * each page opened before it went in: Mexico's Registro Agrario Nacional
 * (gob.mx), Brazil's INCRA geoportal and SIGEF (SIGEF's public searches now
 * need a gov.br login, which its note says), British Columbia's LTSA (whose
 * ParcelMap BC has a free guest search), and the titles of Flanders' Geopunt
 * and Austria's BEV cadastre. Mexico City's SIG (sig.cdmx.gob.mx) was left
 * out: it did not load, even from a browser in India.
 *
 * Checked, and deliberately left out for now:
 *  - INSPIRE Geoportal (EU): its address now redirects to data.europa.eu.
 *  - Portugal SNIT, Turkey TKGM, Dubai Municipality GeoDubai, Saudi Balady:
 *    the pages could not be fetched to confirm them.
 */

export interface RegionEntry {
  /** Matched case-insensitively against the reverse-geocoded state or region. */
  aliases: string[];
  name: string;
  portals: Portal[];
}

export interface CountryEntry {
  /** English name, used in headings when the geocoder gives none. */
  name: string;
  /** Portals that apply to the whole country. */
  portals: Portal[];
  /** Portals for one region (a UK nation, an Australian state, a UAE emirate). */
  regions?: RegionEntry[];
}

const UK_PLANNING_REGISTER: Portal = {
  kind: "approvals",
  label: "Council planning register (GOV.UK)",
  url: "https://www.gov.uk/search-register-planning-decisions",
  note: "Enter a postcode to reach the local council's planning register: every application, decision and submitted drawing for an address. England and Wales.",
};

const HM_LAND_REGISTRY: Portal = {
  kind: "records",
  label: "HM Land Registry property search",
  url: "https://search-property-information.service.gov.uk/",
  note: "Title registers and title plans for registered land and property in England and Wales. Documents carry a small fee.",
};

export const WORLD_PORTALS: Record<string, CountryEntry> = {
  gb: {
    name: "United Kingdom",
    portals: [],
    regions: [
      {
        aliases: ["england"],
        name: "England",
        portals: [
          UK_PLANNING_REGISTER,
          {
            kind: "plans",
            label: "Planning data for England",
            url: "https://www.planning.data.gov.uk/map/",
            note: "The government's map of conservation areas, listed buildings, green belt, flood risk zones, Article 4 areas and brownfield land. Search by postcode.",
          },
          HM_LAND_REGISTRY,
        ],
      },
      { aliases: ["wales", "cymru"], name: "Wales", portals: [UK_PLANNING_REGISTER, HM_LAND_REGISTRY] },
      {
        aliases: ["scotland", "alba"],
        name: "Scotland",
        portals: [
          {
            kind: "records",
            label: "ScotLIS (Registers of Scotland)",
            url: "https://scotlis.ros.gov.uk/",
            note: "Scotland's land and property register, with a search by map.",
          },
        ],
      },
    ],
  },
  ie: {
    name: "Ireland",
    portals: [
      {
        kind: "approvals",
        label: "National planning application map",
        url: "https://www.myplan.ie/national-planning-application-map-viewer/",
        note: "Planning applications from Ireland's local authorities on one map, run by the Department of Housing.",
      },
      {
        kind: "plans",
        label: "MyPlan.ie development plans",
        url: "https://www.myplan.ie/",
        note: "Zoning and development plans from Ireland's local authorities.",
      },
      {
        kind: "records",
        label: "landdirect.ie (Tailte Éireann)",
        url: "https://www.landdirect.ie/",
        note: "The official Land Registry map and folio search.",
      },
    ],
  },
  fr: {
    name: "France",
    portals: [
      {
        kind: "plans",
        label: "Géoportail de l'urbanisme",
        url: "https://www.geoportail-urbanisme.gouv.fr/map/",
        note: "The official map of local plans (PLU and PLUi): the zone, the rules and the easements on a parcel. Search by address or parcel.",
      },
      {
        kind: "records",
        label: "Cadastre",
        url: "https://www.cadastre.gouv.fr/",
        note: "The official cadastral plan from the finance ministry: parcel numbers and boundaries.",
      },
    ],
  },
  nl: {
    name: "Netherlands",
    portals: [
      {
        kind: "plans",
        label: "Omgevingsloket: rules on the map",
        url: "https://omgevingswet.overheid.nl/regels-op-de-kaart",
        note: "The government's official map of the rules that apply at a location under the Environment and Planning Act.",
      },
      {
        kind: "records",
        label: "BAG viewer (Kadaster)",
        url: "https://bagviewer.kadaster.nl/",
        note: "The national register of addresses and buildings, including each building's construction year.",
      },
    ],
  },
  es: {
    name: "Spain",
    portals: [
      {
        kind: "records",
        label: "Sede Electrónica del Catastro",
        url: "https://www.sedecatastro.gob.es/",
        note: "Spain's official cadastre: parcel maps, cadastral references and building data.",
      },
    ],
  },
  it: {
    name: "Italy",
    portals: [
      {
        kind: "records",
        label: "Geoportale Cartografico Catastale",
        url: "https://geoportale.cartografia.agenziaentrate.gov.it/",
        note: "The Agenzia delle Entrate's cadastral map: parcel boundaries and numbers.",
      },
    ],
  },
  ch: {
    name: "Switzerland",
    portals: [
      {
        kind: "records",
        label: "map.geo.admin.ch",
        url: "https://map.geo.admin.ch/",
        note: "The Swiss Confederation's official map viewer. Search an address to start.",
      },
    ],
  },
  de: {
    name: "Germany",
    portals: [
      {
        kind: "plans",
        label: "Geoportal.de",
        url: "https://www.geoportal.de/",
        note: "Germany's federal geoportal. Development plans themselves are published by each municipality and state.",
      },
    ],
  },
  pl: {
    name: "Poland",
    portals: [
      {
        kind: "approvals",
        label: "Building permit register (GUNB RWDZ)",
        url: "https://wyszukiwarka.gunb.gov.pl/",
        note: "Building permit applications and decisions, searchable by voivodeship, town, street and plot number, or on a map.",
      },
      {
        kind: "records",
        label: "Geoportal (GUGiK)",
        url: "https://mapy.geoportal.gov.pl/",
        note: "Poland's national geoportal map, from the Head Office of Geodesy and Cartography.",
      },
    ],
  },
  cz: {
    name: "Czechia",
    portals: [
      {
        kind: "records",
        label: "Nahlížení do katastru nemovitostí",
        url: "https://nahlizenidokn.cuzk.gov.cz/",
        note: "The Land Survey Office's free cadastre lookup: parcels and buildings, with a map.",
      },
    ],
  },
  se: {
    name: "Sweden",
    portals: [
      {
        kind: "records",
        label: "Min karta (Lantmäteriet)",
        url: "https://minkarta.lantmateriet.se/",
        note: "Lantmäteriet's map, including property boundaries and designations.",
      },
    ],
  },
  no: {
    name: "Norway",
    portals: [
      {
        kind: "records",
        label: "Eiendomsregisteret (Kartverket)",
        url: "https://eiendomsregisteret.kartverket.no/",
        note: "Kartverket's property lookup, which replaced Se eiendom.",
      },
    ],
  },
  mx: {
    name: "Mexico",
    portals: [
      {
        kind: "records",
        label: "Registro Agrario Nacional",
        url: "https://www.gob.mx/ran",
        note: "The national register of ejido and communal land, the social property that covers much of rural Mexico. Private property is registered by each state.",
      },
    ],
  },
  br: {
    name: "Brazil",
    portals: [
      {
        kind: "records",
        label: "SIGEF (INCRA)",
        url: "https://sigef.incra.gov.br/",
        note: "INCRA's land management system, which holds the georeferenced boundaries of Brazil's rural properties. Urban property is registered by each municipality.",
        caveat: "Its public searches need a gov.br account (silver or gold level).",
      },
      {
        kind: "records",
        label: "INCRA Geoportal",
        url: "https://geoportal.incra.gov.br/",
        note: "INCRA's open platform for sharing its geospatial data on rural land.",
      },
    ],
  },
  ca: {
    name: "Canada",
    portals: [],
    regions: [
      {
        aliases: ["british columbia"],
        name: "British Columbia",
        portals: [
          {
            kind: "records",
            label: "ParcelMap BC (LTSA)",
            url: "https://ltsa.ca/",
            note: "The Land Title and Survey Authority of British Columbia. Its ParcelMap BC map covers every titled parcel in the province, with a free guest search of basic land information.",
          },
        ],
      },
    ],
  },
  be: {
    name: "Belgium",
    portals: [],
    regions: [
      {
        // Nominatim names the region or, often, only the province.
        aliases: ["vlaanderen", "flanders", "flemish region", "vlaams gewest", "antwerpen", "limburg", "vlaams brabant", "oost vlaanderen", "west vlaanderen"],
        name: "Flanders",
        portals: [{ kind: "plans", label: "Geopunt (Digitaal Vlaanderen)", url: "https://www.geopunt.be/", note: "The Flemish government's official map portal." }],
      },
    ],
  },
  at: {
    name: "Austria",
    portals: [
      {
        kind: "records",
        label: "Österreichischer Kataster (BEV)",
        url: "https://kataster.bev.gv.at/",
        note: "The cadastre of Austria's Federal Office of Metrology and Surveying (BEV): parcels on the map.",
      },
    ],
  },
  sg: {
    name: "Singapore",
    portals: [
      {
        kind: "plans",
        label: "URA SPACE",
        url: "https://eservice.ura.gov.sg/maps/",
        note: "The Urban Redevelopment Authority's map, including Master Plan 2025 zoning for every plot.",
      },
    ],
  },
  id: {
    name: "Indonesia",
    portals: [
      {
        kind: "records",
        label: "BHUMI (ATR/BPN)",
        url: "https://bhumi.atrbpn.go.id/peta",
        note: "The land ministry's map of registered land parcels and land value zones. Search by district and village.",
      },
    ],
  },
  th: {
    name: "Thailand",
    portals: [
      {
        kind: "records",
        label: "LandsMaps (Department of Lands)",
        url: "https://landsmaps.dol.go.th/",
        note: "The official map of land parcels, searched by title deed number.",
        caveat: "Asks you to confirm you are human before the map opens.",
      },
    ],
  },
  jp: {
    name: "Japan",
    portals: [
      {
        kind: "plans",
        label: "Real Estate Information Library (MLIT)",
        url: "https://www.reinfolib.mlit.go.jp/",
        note: "The land ministry's map of land prices and urban planning information.",
      },
      {
        kind: "records",
        label: "GSI Maps",
        url: "https://maps.gsi.go.jp/",
        note: "Official maps and aerial photos from the Geospatial Information Authority of Japan.",
      },
    ],
  },
  us: {
    name: "United States",
    portals: [
      {
        kind: "plans",
        label: "Find the city or county government (USA.gov)",
        url: "https://www.usa.gov/local-governments",
        note: "Zoning, building permits and property records in the US are kept by each city or county, not nationally. This official directory leads to the right one.",
      },
    ],
  },
  au: {
    name: "Australia",
    portals: [],
    regions: [
      {
        aliases: ["new south wales", "nsw"],
        name: "New South Wales",
        portals: [
          {
            kind: "plans",
            label: "NSW Planning Portal Spatial Viewer",
            url: "https://www.planningportal.nsw.gov.au/spatialviewer/",
            note: "Zoning and planning controls for any property in New South Wales.",
          },
        ],
      },
      {
        aliases: ["victoria", "vic"],
        name: "Victoria",
        portals: [
          {
            kind: "plans",
            label: "VicPlan",
            url: "https://mapshare.vic.gov.au/vicplan/",
            note: "The Victorian Government's map of planning zones and overlays.",
          },
        ],
      },
    ],
  },
  ae: {
    name: "United Arab Emirates",
    portals: [],
    regions: [
      {
        aliases: ["dubai"],
        name: "Dubai",
        portals: [
          {
            kind: "records",
            label: "Dubai Land Department",
            url: "https://dubailand.gov.ae/en/",
            note: "Dubai's land and property registry: property status by land number or Makani number, property maps and project tracking, through its website and the Dubai REST app.",
          },
        ],
      },
    ],
  },
};

/** Case and punctuation insensitive, because geocoders are not consistent. */
function normalise(s: string): string {
  return s
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function countryEntry(countryCode: string | undefined): CountryEntry | undefined {
  if (!countryCode) return undefined;
  return WORLD_PORTALS[countryCode.trim().toLowerCase()];
}

/** The region entry for a reverse-geocoded state, matched on whole words. */
export function regionEntry(entry: CountryEntry | undefined, region: string | undefined): RegionEntry | undefined {
  if (!entry?.regions || !region) return undefined;
  const want = ` ${normalise(region)} `;
  return entry.regions.find((r) => r.aliases.some((a) => want.includes(` ${a} `)));
}

/** Everything known for a place outside India: its region's portals first, then the country's. */
export function worldPortals(countryCode: string | undefined, region: string | undefined): Portal[] {
  const entry = countryEntry(countryCode);
  if (!entry) return [];
  const local = regionEntry(entry, region);
  const seen = new Set<string>();
  return [...(local?.portals ?? []), ...entry.portals].filter((p) => (seen.has(p.url) ? false : (seen.add(p.url), true)));
}
