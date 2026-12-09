import type { OverpassElement } from "./overpass.js";
import { extractSite } from "./propertySite.js";
import { nominatimPlaceAt, type NominatimPlace } from "./nominatim.js";
import type { PropertySite } from "../../src/types/gis.js";

/*
  The backup for /api/property (9 December 2026). Since 7 December every
  public Overpass server had been refusing or timing out on this app's
  server, so "What's here" and the Property Intelligence agent failed for
  every point. Nominatim, which runs on the same OpenStreetMap data and was
  answering, can still say which mapped object is at a point, with its tags
  and outline.

  That answer goes through the same extractSite as an Overpass answer, so the
  same rules decide whether the point is inside the building, next to it, or
  only near something. It is marked as a backup and as incomplete: Nominatim
  returns one object, so it cannot say what is mapped inside the building or
  on the land around it, and an absence in it is not evidence of anything.
*/

type Position = [number, number];

const asGeometry = (ring: Position[]) => ring.map(([lon, lat]) => ({ lat, lon }));

/** Nominatim's object as the Overpass elements extractSite reads, or [] when it has no usable OpenStreetMap identity or shape. */
export function elementsFromNominatim(place: NominatimPlace): OverpassElement[] {
  const type = place.osm_type;
  const id = Number(place.osm_id);
  if (!type || !Number.isFinite(id)) return [];

  const tags: Record<string, string> = { ...(place.extratags ?? {}) };
  // extratags leaves out the object's main tag and its name.
  if (place.category && place.type) tags[place.category] = place.type;
  if (place.name) tags.name = place.name;

  if (type === "node") {
    const lat = Number(place.lat);
    const lon = Number(place.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return [];
    return [{ type: "node", id, lat, lon, tags }];
  }

  const shape = place.geojson;
  if (shape?.type === "LineString") return [{ type, id, tags, geometry: asGeometry(shape.coordinates as Position[]) }];
  const polygons =
    shape?.type === "Polygon" ? [shape.coordinates as Position[][]] : shape?.type === "MultiPolygon" ? (shape.coordinates as Position[][][]) : [];
  // A way or relation with no outline: whether the point is inside it cannot be told, so it is left out.
  if (!polygons.length) return [];
  if (type === "way" && polygons.length === 1 && polygons[0]!.length === 1) {
    return [{ type: "way", id, tags, geometry: asGeometry(polygons[0]![0]!) }];
  }
  return [
    {
      type: "relation",
      id,
      tags,
      members: polygons.flatMap((rings) =>
        rings.map((ring, i) => ({ type: "way", ref: 0, role: i === 0 ? "outer" : "inner", geometry: asGeometry(ring) }))
      ),
    },
  ];
}

export const NOMINATIM_SITE_SOURCE = "OpenStreetMap / Nominatim (backup while Overpass is down)";

/** What one Nominatim answer says is at the point, or null when it says nothing the classifier can use. */
export function siteFromNominatimPlace(place: NominatimPlace | null, point: { lat: number; lon: number }, fetchedAt: string): PropertySite | null {
  if (!place) return null;
  const elements = elementsFromNominatim(place);
  if (!elements.length) return null;
  const site = extractSite(elements, point, { dataAsOf: null, fetchedAt });
  if (!site.building && !site.areas.length && !site.nearby?.length && !site.road) return null;
  const backup: PropertySite = { ...site, incomplete: true, fallback: "nominatim", source: NOMINATIM_SITE_SOURCE };
  // One object says nothing about how many buildings stand around the point.
  delete backup.buildingsNearby;
  return backup;
}

export async function siteFromNominatim(lat: number, lon: number, fetchedAt = new Date().toISOString()): Promise<PropertySite | null> {
  return siteFromNominatimPlace(await nominatimPlaceAt(lat, lon), { lat, lon }, fetchedAt);
}
