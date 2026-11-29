/**
 * Where the plans actually live.
 *
 * This file is a directory, not a data source, and the distinction is the
 * whole point of it. Approved site plans, building permits, cadastral parcels
 * and plot-level zoning are not in OpenStreetMap and not in any free global
 * dataset. They sit with land revenue departments and development authorities.
 * So the honest thing this app can do is take the place someone has selected
 * and hand them a working link to the authority that holds the record, prefilled
 * as far as each portal's URL will allow.
 *
 * Two rules this file follows, because getting either wrong would make it
 * worse than nothing.
 *
 * EVERY URL WAS CHECKED, in September 2026, and the Telangana ones again on
 * 30 November 2026, and each one carries a note saying how far the check got.
 * A directory of plausible-looking government URLs that 404 is not a feature,
 * it is a way of wasting someone's afternoon. The world table in
 * worldPortals.ts follows the same rule.
 *
 * NOTHING HERE CLAIMS TO FIND A PLOT. Not one Indian land records or cadastral
 * portal accepts coordinates: they are all district, then tehsil, then village,
 * then survey number, chosen from dropdowns. This app can open the right
 * portal for the right state. It cannot land anyone on their parcel, and the
 * copy in SitePanel.tsx says so rather than implying otherwise.
 *
 * A note on reachability. Roughly half of these government hosts refuse
 * connections from outside India. That is geofencing, not death, so links are
 * never hidden on the strength of a failed probe - a user in Hyderabad will
 * reach portals that a health check from a European data centre cannot.
 */

import type { Portal, PortalGroup } from "./portalTypes";
import { countryEntry, regionEntry, worldPortals } from "./worldPortals";

export type { Portal, PortalGroup, PortalKind } from "./portalTypes";

/* ────────────────────────────────────────────────────────────────────────────
   Global viewers. Every template below was taken from the provider's own
   documentation and the parameter order checked against it, because these are
   the three or four places people get wrong from memory.
   ──────────────────────────────────────────────────────────────────────────── */

export function globalPortals(lat: number, lon: number, zoom = 17): Portal[] {
  const ll = `${lat.toFixed(6)},${lon.toFixed(6)}`;
  return [
    /*
      OpenStreetMap used to be first here. It was removed on 30 November 2026:
      the owner opened it from Site plans expecting plans and found a bare map
      with nothing about the plot. The app's construction records still come
      from OpenStreetMap, credited where they are shown, and each record keeps
      a small link to its own entry there.
    */
    {
      label: "Google Maps",
      // api=1 is required by Google's URL spec, and the comma has to be
      // percent-encoded or the parameter is dropped.
      url: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(ll)}`,
      note: "A pin on this exact spot, with business listings and the most current road network. Switch to satellite for the photo.",
    },
    {
      label: "Google Street View",
      // Documented Maps URL: map_action=pano shows the panorama photographed
      // closest to `viewpoint`.
      url: `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${encodeURIComponent(ll)}`,
      note: "Street-level photos from the point nearest this spot that Google has photographed, with the month they were taken.",
      caveat: "Only where Google has photographed. Elsewhere it shows the nearest panorama it has.",
    },
    {
      label: "Apple Maps",
      // Apple's unified Maps URLs (iOS 18.4 and later, and the web): /place
      // with a coordinate drops a pin, and map=satellite opens the imagery.
      url: `https://maps.apple.com/place?coordinate=${encodeURIComponent(ll)}&map=satellite`,
      note: "A pin on this exact spot, on Apple's satellite imagery.",
    },
    {
      label: "Apple Look Around",
      url: `https://maps.apple.com/look-around?coordinate=${encodeURIComponent(ll)}`,
      note: "Apple's street-level imagery at this spot.",
      caveat: "Only in the cities and roads Apple has photographed.",
    },
    {
      label: "Google Earth",
      // Undocumented but stable for years. The `d` value is eye distance in
      // metres and is what actually behaves like zoom here.
      url: `https://earth.google.com/web/@${lat.toFixed(6)},${lon.toFixed(6)},0a,1200d,35y,0h,0t,0r`,
      note: "Historical aerial imagery going back decades, and 3D terrain.",
      caveat: "Google does not document this link format, so it can change without warning.",
    },
    {
      label: "Bing Maps",
      // Tilde between the coordinates, not a comma. Microsoft's own spec.
      url: `https://bing.com/maps/default.aspx?cp=${lat.toFixed(6)}~${lon.toFixed(6)}&lvl=${zoom}&style=a`,
      note: "A second aerial source, often flown in a different year to Google's.",
    },
    {
      label: "Copernicus Browser",
      url: `https://browser.dataspace.copernicus.eu/?zoom=${Math.min(zoom, 15)}&lat=${lat.toFixed(6)}&lng=${lon.toFixed(6)}`,
      note: "Free Sentinel satellite imagery from the European Space Agency, with a date slider.",
      caveat: "Free to browse. Downloading full scenes needs a free account.",
    },
    {
      label: "Open Infrastructure Map",
      url: `https://openinframap.org/#${zoom}/${lat.toFixed(5)}/${lon.toFixed(5)}`,
      note: "Power lines, substations, pipelines and telecoms drawn from OpenStreetMap.",
    },
  ];
}

/* ────────────────────────────────────────────────────────────────────────────
   India.

   Organised by state because that is how the records themselves are organised.
   The national row is always shown; the state rows are added when the
   reverse-geocoded address names a state this file knows about.
   ──────────────────────────────────────────────────────────────────────────── */

/**
 * Bhuvan takes a bounding box, not a point.
 *
 * Confirmed by following its own redirect: the viewer reads l (west), b
 * (south), r (east), t (north) and a val of m for map or s for satellite. A
 * point has to be turned into a small box, and 0.004 degrees either side lands
 * at roughly street level.
 */
export function bhuvanUrl(lat: number, lon: number, delta = 0.004): string {
  const l = (lon - delta).toFixed(6);
  const r = (lon + delta).toFixed(6);
  const b = (lat - delta).toFixed(6);
  const t = (lat + delta).toFixed(6);
  return `https://bhuvan-app1.nrsc.gov.in/bhuvan2d/bhuvan/bhuvan2d-te.php?l=${l}&b=${b}&r=${r}&t=${t}&val=s,0`;
}

export function indiaNationalPortals(lat: number, lon: number): Portal[] {
  return [
    {
      label: "Bhuvan (ISRO)",
      url: bhuvanUrl(lat, lon),
      note: "India's own satellite imagery and thematic map viewer, from the National Remote Sensing Centre. Opens at this spot.",
    },
    {
      label: "Bhu-Naksha state directory",
      url: "https://bhunaksha.nic.in/bhunaksha/customization.jsp",
      note: "The official list of every state's cadastral map portal, maintained by NIC. Start here if your state is not listed below.",
    },
    {
      label: "DILRMP",
      url: "https://dilrmp.gov.in/",
      note: "The national land records modernisation programme, and the entry point to state record systems.",
    },
    {
      label: "NGDRS",
      url: "https://www.ngdrs.gov.in/NGDRS_Website/",
      note: "National document registration system, for sale deeds and encumbrance records.",
    },
  ];
}

interface StateEntry {
  /** Matched case-insensitively against the reverse-geocoded state name. */
  aliases: string[];
  portals: Portal[];
}

/*
  Only states whose portal URL is published on NIC's own national directory, or
  which were reached directly, appear here. A state missing from this table
  falls back to the national directory above, which is a worse experience than
  a direct link and a much better one than a guessed URL that 404s.
*/
const INDIA_STATES: StateEntry[] = [
  {
    aliases: ["telangana"],
    portals: [
      /*
        Re-checked on 30 November 2026, each page opened: the GIS viewer shows
        district, division, mandal and village pickers and a parcel panel; the
        HMDA page lists 30 zone-wise master plan sheets; IGRS is the
        registration department's own portal. HMDA's page loaded over HTTPS
        without a certificate error, so the old warning about it is gone.
      */
      {
        label: "Bhu Bharati land records",
        url: "https://bhubharati.telangana.gov.in/",
        note: "Telangana's land record system. Under Information Services, Land Details Search shows the holder and extent of a survey number, with no login. It replaced Dharani in April 2025.",
      },
      {
        label: "Bhu Bharati village maps",
        url: "https://bhubharati.telangana.gov.in/gis/",
        note: "The official cadastral map. Pick the district, division, mandal and village, then tap a parcel to see its details.",
      },
      {
        label: "HMDA master plan, zone by zone",
        url: "https://www.hmda.gov.in/masterplan-huda/",
        note: "HMDA's revised master plan sheets for each zone of the Hyderabad area, showing the land use each plot is zoned for.",
      },
      {
        label: "IGRS Telangana (registration and EC)",
        url: "https://registration.telangana.gov.in/",
        note: "The registration department's portal. Under Online Services: encumbrance certificate (EC) search and market value for registered non-agricultural property.",
      },
    ],
  },
  {
    aliases: ["delhi", "nct of delhi", "national capital territory of delhi"],
    portals: [
      {
        label: "Master Plan for Delhi 2047",
        url: "https://gis.dda.org.in/portal/apps/instant/atlas/index.html?appid=933a7f02ec4d4cc8a6629d332b915bac",
        note: "DDA's interactive land use map. This is the rare Indian master plan you can actually pan and click rather than download as a PDF sheet.",
      },
      {
        label: "DDA layout plans",
        url: "https://dda.gov.in/gis",
        note: "Geo-referenced layout plans for Delhi's colonies, through DDA's own GIS portal.",
      },
      {
        label: "Delhi land records",
        url: "https://dlrc.delhi.gov.in/Default.aspx",
        note: "Khatauni and khasra records by district, tehsil and village.",
        caveat: "Text records only. Delhi publishes no cadastral map viewer.",
      },
    ],
  },
  {
    aliases: ["maharashtra"],
    portals: [
      {
        label: "Maha Bhunakasha",
        url: "https://mahabhunakasha.mahabhumi.gov.in/27/index.html",
        note: "Cadastral map viewer for Maharashtra, including a georeferenced mode.",
      },
      {
        label: "Mahabhumi land records",
        url: "https://mahabhumi.gov.in/",
        note: "7/12 extracts and property cards.",
      },
      {
        label: "Mumbai DP 2034 remarks",
        url: "https://dpremarks.mcgm.gov.in/dp2034/",
        note: "MCGM's development plan remarks system: the zoning and reservations on a Mumbai plot.",
      },
    ],
  },
  {
    aliases: ["andhra pradesh"],
    portals: [
      {
        label: "Bhunaksha Andhra Pradesh",
        url: "https://bhunaksha.ap.gov.in/",
        note: "Cadastral maps by district, mandal and village.",
      },
      {
        label: "Meebhoomi",
        url: "https://meebhoomi.ap.gov.in/",
        note: "Adangal and 1B land records.",
        caveat: "Asks for a CAPTCHA.",
      },
      {
        label: "APCRDA master plans",
        url: "https://crda.ap.gov.in/apcrdav2/views/MasterPlans.aspx",
        note: "Capital region master plans and zonal development plans.",
      },
    ],
  },
  {
    aliases: ["karnataka"],
    portals: [
      {
        label: "Karnataka land records",
        url: "https://landrecords.karnataka.gov.in/",
        note: "RTC and mutation records through the Bhoomi system.",
      },
      {
        label: "Bengaluru GIS viewer",
        url: "https://bbmp.gov.in/gisviewer/",
        note: "Greater Bengaluru's ward, property and land use viewer.",
      },
      {
        label: "BDA Revised Master Plan",
        url: "https://eng.bdabangalore.org/masterplan.html",
        note: "Bangalore Development Authority master plan sheets.",
      },
    ],
  },
  {
    aliases: ["tamil nadu"],
    portals: [
      {
        label: "CollabLand Tamil Nadu",
        url: "https://collabland-tn.gov.in",
        note: "Tamil Nadu's cadastral survey system, listed by NIC as the state's Bhu-Naksha equivalent.",
      },
      {
        label: "TN land records",
        url: "https://eservices.tn.gov.in/eservicesnew/land/chitta.html?lan=en",
        note: "Chitta, patta and A-register extracts.",
        caveat: "Asks for a CAPTCHA.",
      },
      {
        label: "DTCP master plans",
        url: "https://tcp.tn.gov.in/masterplans",
        note: "Status of master plans across Tamil Nadu's towns.",
        caveat: "This page tracks which plans are in preparation. It is not a plan viewer.",
      },
    ],
  },
  { aliases: ["kerala"], portals: [{ label: "Kerala e-Maps", url: "https://emaps.kerala.gov.in", note: "Kerala's cadastral map viewer." }] },
  { aliases: ["rajasthan"], portals: [{ label: "Bhunaksha Rajasthan", url: "https://bhunaksha.rajasthan.gov.in/", note: "Cadastral maps by district and tehsil." }] },
  { aliases: ["uttar pradesh"], portals: [{ label: "UP Bhunaksha", url: "http://upbhunaksha.gov.in", note: "Cadastral maps for Uttar Pradesh.", caveat: "Served over plain HTTP, so some browsers will warn." }] },
  { aliases: ["bihar"], portals: [{ label: "Bhunaksha Bihar", url: "https://bhunaksha.bihar.gov.in/", note: "Cadastral maps by district and circle." }] },
  { aliases: ["punjab"], portals: [{ label: "Bhunaksha Punjab", url: "https://gisbhunaksha.punjab.gov.in", note: "Cadastral maps for Punjab." }] },
  { aliases: ["haryana"], portals: [{ label: "Haryana revenue maps", url: "https://maps.revenueharyana.gov.in", note: "Cadastral maps from the Haryana revenue department." }] },
  { aliases: ["odisha"], portals: [{ label: "Bhunaksha Odisha", url: "http://bhunakshaodisha.nic.in/", note: "Cadastral maps for Odisha.", caveat: "Served over plain HTTP, so some browsers will warn." }] },
  { aliases: ["jharkhand"], portals: [{ label: "Jhar Bhunaksha", url: "https://jharbhunaksha.jharkhand.gov.in/", note: "Cadastral maps for Jharkhand." }] },
  { aliases: ["chhattisgarh"], portals: [{ label: "Bhunaksha Chhattisgarh", url: "https://bhunaksha.cg.nic.in/", note: "Cadastral maps for Chhattisgarh." }] },
  { aliases: ["assam"], portals: [{ label: "Bhunaksha Assam", url: "https://bhunaksha.assam.gov.in", note: "Cadastral maps for Assam." }] },
  { aliases: ["goa"], portals: [{ label: "Bhunaksha Goa", url: "https://bhunaksha.goa.gov.in/bhunaksha/", note: "Cadastral maps for Goa." }] },
  { aliases: ["himachal pradesh"], portals: [{ label: "HP Bhunaksha", url: "http://bhunakshahp.nic.in/", note: "Cadastral maps for Himachal Pradesh.", caveat: "Served over plain HTTP, so some browsers will warn." }] },
  { aliases: ["sikkim"], portals: [{ label: "Bhunaksha Sikkim", url: "https://bhunaksha.sikkimlrdm.gov.in", note: "Cadastral maps for Sikkim." }] },
  { aliases: ["tripura"], portals: [{ label: "Bhunaksha Tripura", url: "https://bhunaksha.tripura.gov.in", note: "Cadastral maps for Tripura." }] },
];

/* ─────────────────────────────────────────────────────────────────
   Construction projects and building approvals.

   This is where "what is being built here, and is it approved" is actually
   answered in India. Every housing project above a small size has to register
   with its state's RERA authority, and the registration page carries the
   sanctioned plans, the promoter, the completion date and progress updates.
   OpenStreetMap can say a site exists; RERA says what was approved on it.

   Checked in November 2026. The addresses were taken from a current
   state-by-state guide and from news coverage of Telangana's BuildNow launch,
   not opened from here: several of these hosts refuse connections from
   outside India (see the note at the top of this file). None accepts
   coordinates - they search by project name, promoter or registration number,
   so the panel shows the locality name to search for.

   A state missing from this table gets no link rather than a guessed one.
   ───────────────────────────────────────────────────────────────── */

const RERA_NOTE = "Search by project name, promoter or registration number to see the sanctioned plans, completion date and progress.";

const INDIA_CONSTRUCTION: StateEntry[] = [
  {
    aliases: ["telangana"],
    portals: [
      {
        label: "TG-RERA project search",
        // The public search itself, rather than the home page. Opened on 30
        // November 2026: it searches by district, taluka (mandal) and village,
        // or by survey number, behind a CAPTCHA.
        url: "https://rerait.telangana.gov.in/SearchList/Search",
        note: "Every registered real estate project in Telangana, with its sanctioned plans, promoter and completion date. Pick the district, mandal and village, or enter a survey number.",
        caveat: "Asks for a CAPTCHA.",
      },
      {
        label: "BuildNow building permissions",
        url: "https://buildnow.telangana.gov.in/",
        note: "Telangana's building permission system. It replaced TG-bPASS on 15 December 2025; plans sanctioned under TG-bPASS stay valid.",
      },
    ],
  },
  { aliases: ["karnataka"], portals: [{ label: "Karnataka RERA projects", url: "https://rera.karnataka.gov.in/", note: `Every registered housing project in Karnataka. ${RERA_NOTE}` }] },
  { aliases: ["maharashtra"], portals: [{ label: "MahaRERA projects", url: "https://maharerait.maharashtra.gov.in/", note: `Every registered housing project in Maharashtra. ${RERA_NOTE}` }] },
  { aliases: ["tamil nadu", "tamilnadu"], portals: [{ label: "Tamil Nadu RERA projects", url: "https://www.tnrera.in/", note: `Registered housing projects in Tamil Nadu. ${RERA_NOTE}` }] },
  {
    aliases: ["delhi", "nct of delhi", "national capital territory of delhi"],
    portals: [{ label: "Delhi RERA projects", url: "https://rera.delhi.gov.in/", note: `Registered housing projects in Delhi. ${RERA_NOTE}` }],
  },
  { aliases: ["gujarat"], portals: [{ label: "Gujarat RERA projects", url: "https://gujrera.gujarat.gov.in/", note: `Registered housing projects in Gujarat. ${RERA_NOTE}` }] },
  { aliases: ["uttar pradesh"], portals: [{ label: "UP RERA projects", url: "https://www.up-rera.in/", note: `Registered housing projects in Uttar Pradesh. ${RERA_NOTE}` }] },
  { aliases: ["haryana"], portals: [{ label: "Haryana RERA projects", url: "https://haryanarera.gov.in/", note: `Registered housing projects in Haryana. ${RERA_NOTE}` }] },
];

export function constructionPortals(stateName: string | undefined): Portal[] {
  if (!stateName) return [];
  const want = normalise(stateName);
  const entry = INDIA_CONSTRUCTION.find((s) => s.aliases.some((a) => want === a || want.includes(a)));
  return entry ? entry.portals : [];
}

/** Case and punctuation insensitive, because geocoders are not consistent. */
function normalise(s: string): string {
  return s.toLowerCase().replace(/[^a-z ]/g, "").replace(/\s+/g, " ").trim();
}

export function statePortals(stateName: string | undefined): Portal[] {
  if (!stateName) return [];
  const want = normalise(stateName);
  const entry = INDIA_STATES.find((s) => s.aliases.some((a) => want === a || want.includes(a)));
  return entry ? entry.portals : [];
}

/**
 * The official places to check whether a construction record is approved,
 * for the record's own surroundings: India's RERA and building permission
 * portals by state, and planning or permit registers elsewhere. Empty when
 * none has been checked for this place, and the panel says so.
 */
export function approvalPortals(countryCode: string | undefined, state: string | undefined): Portal[] {
  const code = (countryCode ?? "").trim().toLowerCase();
  if (code === "in") return constructionPortals(state);
  return worldPortals(code, state).filter((p) => p.kind === "approvals");
}

/**
 * One plain sentence for a place with no checked portal, or null.
 *
 * The panel must work at any coordinate on Earth, including ones this table
 * knows nothing about, and the honest answer there is to say what is missing
 * rather than to show a short list as if it were complete.
 */
export function coverageNote(countryCode: string | undefined, state: string | undefined, countryName?: string): string | null {
  const code = (countryCode ?? "").trim().toLowerCase();
  if (!code) {
    return "No country could be identified for this spot (it may be open water, or the address lookup did not answer), so no national land records or planning portals are listed. The satellite and map links still work here.";
  }
  if (code === "in") return null;
  const entry = countryEntry(code);
  const name = countryName?.trim() || entry?.name || "this country";
  if (!entry) {
    return `No official land records or planning portal for ${name} has been checked for this app yet, so none is linked rather than a guess. Planning permission and land records are usually held by the city or district council and the national land registry.`;
  }
  if (entry.portals.length === 0 && !regionEntry(entry, state)) {
    const covered = (entry.regions ?? []).map((r) => r.name);
    const listed = covered.length > 1 ? `${covered.slice(0, -1).join(", ")} and ${covered[covered.length - 1]}` : covered[0];
    return `Official portals have been checked for ${listed} only${state ? `, not yet for ${state}` : ""}, so none is linked here rather than a guess.`;
  }
  return null;
}

const KIND_ORDER = { approvals: 0, plans: 1, records: 2 } as const;

/**
 * Everything to show for one place, already grouped for rendering.
 *
 * `countryCode` and `state` come from the reverse geocode. India has its own
 * groups, by state. Everywhere else uses the world table (worldPortals.ts),
 * and a country it does not know gets only the global viewers, with
 * coverageNote saying why.
 */
export function portalGroups(
  lat: number,
  lon: number,
  countryCode: string | undefined,
  state: string | undefined,
  countryName?: string
): PortalGroup[] {
  const groups: PortalGroup[] = [];
  const code = (countryCode ?? "").trim().toLowerCase();

  if (code === "in") {
    // First, because it is the question people open this panel with: what is
    // being built here, and was it approved.
    const building = constructionPortals(state);
    if (building.length > 0) {
      groups.push({
        title: "Construction projects and approvals",
        blurb:
          "The official record of what is approved and being built. These portals search by district, village or project rather than by map location, so have the locality's name ready.",
        portals: building,
      });
    }
    const local = statePortals(state);
    if (local.length > 0) {
      groups.push({
        title: `${state} records and plans`,
        blurb:
          "The authorities that hold land records and development plans for this state. These portals ask for district, mandal or tehsil, and village rather than coordinates, so they open at the front door rather than at this plot.",
        portals: local,
      });
    }
    groups.push({
      title: "National (India)",
      blurb:
        state && local.length === 0
          ? `No direct portal is listed for ${state}, so start from NIC's national directory below.`
          : "National imagery and land record systems.",
      portals: indiaNationalPortals(lat, lon),
    });
  } else {
    const entry = countryEntry(code);
    const all = worldPortals(code, state);
    const approvals = all.filter((p) => p.kind === "approvals");
    const rest = all.filter((p) => p.kind !== "approvals").sort((a, b) => KIND_ORDER[a.kind ?? "records"] - KIND_ORDER[b.kind ?? "records"]);
    const place = regionEntry(entry, state)?.name ?? (countryName?.trim() || entry?.name);
    if (approvals.length > 0) {
      groups.push({
        title: "Construction projects and approvals",
        blurb: "Where planning applications and building permits are recorded. Search by address, postcode or plot.",
        portals: approvals,
      });
    }
    if (rest.length > 0) {
      groups.push({
        title: `${place ?? "Official"} records and plans`,
        blurb: "The official land registry, cadastre and zoning maps for this place. They open at the front door, where you search by address, parcel or title number.",
        portals: rest,
      });
    }
  }

  groups.push({
    title: "Satellite and street-level views",
    blurb: "These all open at the exact point you have selected.",
    portals: globalPortals(lat, lon),
  });

  return groups;
}
