import { useMemo } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import {
  INCIDENT_REFRESH_MS,
  byIncidentImportance,
  fetchIncidentCell,
  fetchTrafficStatus,
  incidentCellsFor,
  incidentRefreshCount,
  incidentSummary,
  type MapIncident,
} from "@/services/live";
import { INCIDENT_ICON } from "@/features/live/incidentIcons";
import { incidentFacts } from "@/features/live/incidentCard";
import { useIncidentFocusStore } from "@/features/live/incidentFocusStore";
import { useLiveLayerStore } from "@/stores/liveLayerStore";

/**
 * Roads blocked near a place, live (2 January 2027: "realtime traffic
 * blockage, construction status and construction plans need to show").
 *
 * The Site & plans tab already had the plans (the official portals) and the
 * construction status (what is being built, and the satellite photo). What
 * is blocked on the roads around the place right now was only on the map,
 * behind the Live traffic switch. This lists it here too: every closure,
 * road works, queue, accident or flood TomTom reports within 1.5 km, nearest
 * first, with what TomTom says about it and since when.
 *
 * It asks for the same zoom-10 cells the map's traffic layer asks for, under
 * the same names, so the two share their answers and cost TomTom nothing more
 * (the site caches each cell for five minutes for everyone).
 */

/** How far from the place the live road reports are listed. */
export const LIVE_ROADS_RADIUS_METERS = 1_500;
/** Listed before "and N more". */
const SHOWN = 8;

const toRad = (d: number) => (d * Math.PI) / 180;

function metres(a: { lat: number; lon: number }, lon: number, lat: number): number {
  const x = toRad(lon - a.lon) * Math.cos(toRad((lat + a.lat) / 2));
  const y = toRad(lat - a.lat);
  return Math.sqrt(x * x + y * y) * 6_371_000;
}

/** How far a report is from the place: to the nearest point of its stretch of road, or its icon when it is a point. */
export function distanceTo(incident: MapIncident, at: { lat: number; lon: number }): number {
  let best = metres(at, incident.lon, incident.lat);
  for (const [lon, lat] of incident.line ?? []) best = Math.min(best, metres(at, lon, lat));
  return best;
}

/** The reports within `radius` of the place, nearest first (the more serious first when two are as near). */
export function nearestIncidents(incidents: MapIncident[], at: { lat: number; lon: number }, radius = LIVE_ROADS_RADIUS_METERS): Array<MapIncident & { distanceMeters: number }> {
  const seen = new Set<string>();
  const near: Array<MapIncident & { distanceMeters: number }> = [];
  for (const incident of incidents) {
    if (seen.has(incident.id)) continue;
    seen.add(incident.id);
    const distanceMeters = distanceTo(incident, at);
    if (distanceMeters <= radius) near.push({ ...incident, distanceMeters });
  }
  return near.sort((a, b) => Math.round(a.distanceMeters / 50) - Math.round(b.distanceMeters / 50) || byIncidentImportance(a, b));
}

/** "here", "120 m away", "1.2 km away". */
export function howFar(metresAway: number): string {
  if (metresAway < 30) return "here";
  if (metresAway < 1_000) return `${Math.round(metresAway / 10) * 10} m away`;
  return `${(metresAway / 1_000).toFixed(1)} km away`;
}

/** The box around the place that the reports are looked for in. */
function boxAround(at: { lat: number; lon: number }, radius: number) {
  const dLat = radius / 111_320;
  const dLon = radius / (111_320 * Math.max(0.01, Math.cos(toRad(at.lat))));
  return { south: at.lat - dLat, north: at.lat + dLat, west: at.lon - dLon, east: at.lon + dLon };
}

function clock(iso: string | undefined): string | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : new Date(t).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

export function LiveRoadsNearby({ at }: { at: { lat: number; lon: number } }) {
  const status = useQuery({ queryKey: ["live-traffic-status"], queryFn: ({ signal }) => fetchTrafficStatus(signal), staleTime: 5 * 60 * 1000 });
  const available = status.data?.available === true;
  // Zoom 14: close enough for the icons, so the plan is the cells that cover the circle.
  const plan = useMemo(() => incidentCellsFor(boxAround(at, LIVE_ROADS_RADIUS_METERS), 14), [at]);
  const cells = available && "cells" in plan ? plan.cells : [];
  const results = useQueries({
    queries: cells.map((cell) => ({
      // The map's own name for the cell: the traffic layer and this list share one answer.
      queryKey: ["live-traffic-incidents", cell.x, cell.y],
      queryFn: ({ signal }: { signal: AbortSignal }) => fetchIncidentCell(cell, incidentRefreshCount(Date.now()), signal),
      staleTime: INCIDENT_REFRESH_MS,
      refetchInterval: INCIDENT_REFRESH_MS,
      retry: 1,
    })),
  });
  const trafficOn = useLiveLayerStore((s) => s.enabled.traffic);
  const toggle = useLiveLayerStore((s) => s.toggle);
  const focus = useIncidentFocusStore((s) => s.focusIncident);

  const answered = results.filter((r) => r.data);
  const failed = results.filter((r) => r.isError && !r.data);
  const loading = status.isPending || (available && results.some((r) => r.isPending));
  const near = nearestIncidents(answered.flatMap((r) => r.data!.incidents), at);
  const checkedAt = answered.map((r) => r.data!.checkedAt).sort()[0];
  const cutShort = answered.some((r) => r.data!.total > r.data!.incidents.length);

  const show = (incident: MapIncident) => {
    // The icons are drawn by the map's Live traffic layer: it is switched on to show them around this one.
    if (!trafficOn) toggle("traffic");
    focus(incident);
  };

  return (
    <section className="site__block site__live-roads" aria-live="polite">
      <h3 className="site__title">Roads blocked near here now</h3>
      {status.isError ? (
        <p className="site__notice" role="status">
          The live road reports could not be checked just now.
        </p>
      ) : !status.isPending && !available ? (
        <p className="site__notice" role="status">
          Live road reports are not available on this site right now.
        </p>
      ) : loading && !answered.length ? (
        <p className="site__blurb" role="status">
          Checking closures, road works and queues around this place…
        </p>
      ) : answered.length === 0 && failed.length > 0 ? (
        <p className="site__notice" role="status">
          The live road reports did not load.{" "}
          <button type="button" className="site__more" onClick={() => results.forEach((r) => void r.refetch())}>
            Try again
          </button>
        </p>
      ) : (
        <>
          <p className="site__blurb">
            {near.length
              ? `${incidentSummary(near)} within ${LIVE_ROADS_RADIUS_METERS / 1000} km, nearest first.`
              : `No closures, road works or queues reported within ${LIVE_ROADS_RADIUS_METERS / 1000} km right now.`}
          </p>
          {near.length > 0 && (
            <ul className="site__live-list">
              {near.slice(0, SHOWN).map((incident) => (
                <li key={incident.id} className="site__live-item">
                  <span className="site__live-sign" aria-hidden="true">
                    {INCIDENT_ICON[incident.kind].sign}
                  </span>
                  <span className="site__live-text">
                    <span>
                      <strong>{incident.title}</strong>
                      <span className="site__live-far"> · {howFar(incident.distanceMeters)}</span>
                    </span>
                    {incident.detail && <span className="site__live-detail">{incident.detail}</span>}
                    {incidentFacts(incident).length > 0 && <span className="site__live-facts">{incidentFacts(incident).join(" · ")}</span>}
                  </span>
                  <button type="button" className="site__more site__live-show" onClick={() => show(incident)}>
                    Show on map
                  </button>
                </li>
              ))}
            </ul>
          )}
          {near.length > SHOWN && <p className="site__blurb">And {near.length - SHOWN} more: switch on Live traffic on the map to see them all.</p>}
          {(failed.length > 0 || cutShort) && (
            <p className="site__notice" role="status">
              {failed.length > 0 ? "Part of the area did not load, so some reports may be missing." : "The area is busy, so only the most serious reports are listed."}
            </p>
          )}
          <p className="site__source">
            Live from TomTom Traffic{clock(checkedAt) ? `, checked at ${clock(checkedAt)}` : ""}, and checked again every five
            minutes. These are what TomTom reports on the roads now, not official notices: a closure for works may be listed
            before or after the work itself.
          </p>
        </>
      )}
    </section>
  );
}
