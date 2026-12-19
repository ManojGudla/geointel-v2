import { INCIDENT_KIND_RANK, type EarthquakeEvent, type MapIncident } from "@/services/live";
import { incidentIconId } from "./incidentIcons";

/**
 * Earthquake events to GeoJSON for the map's circle layer, which sizes and
 * colours each mark from the `magnitude` property. Pure, so the conversion
 * is testable without a map.
 */
export function earthquakesToGeoJSON(events: EarthquakeEvent[]): GeoJSON.FeatureCollection {
  return {
    type: "FeatureCollection",
    features: events.map((event) => ({
      type: "Feature",
      id: event.id,
      geometry: { type: "Point", coordinates: [event.lon, event.lat] },
      properties: {
        magnitude: event.magnitude,
        place: event.place,
        depthKm: event.depthKm,
        time: event.time,
      },
    })),
  };
}

/**
 * Live incidents (useTrafficIncidents) as the points the map puts icons on:
 * each with its kind's icon and how much it matters, so where icons would
 * overlap the more important one is drawn.
 */
export function incidentsToGeoJSON(incidents: MapIncident[]): GeoJSON.FeatureCollection {
  return {
    type: "FeatureCollection",
    features: incidents.map((incident) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [incident.lon, incident.lat] },
      properties: { id: incident.id, kind: incident.kind, icon: incidentIconId(incident.kind), rank: INCIDENT_KIND_RANK[incident.kind] },
    })),
  };
}
