import { useEffect, useMemo, useState } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import {
  byIncidentImportance,
  fetchAirQuality,
  fetchEarthquakes,
  fetchIncidentCell,
  fetchRadarFrame,
  fetchTrafficStatus,
  incidentCellsFor,
  incidentRefreshCount,
  INCIDENT_REFRESH_MS,
  TRAFFIC_REFRESH_MS,
  trafficRefreshCount,
  type MapIncident,
} from "@/services/live";
import { useLiveLayerStore } from "@/stores/liveLayerStore";
import { useLocationStore } from "@/stores/locationStore";
import { useMapStore } from "@/stores/mapStore";

/**
 * Each live layer only fetches while it is switched on (`enabled`), so an
 * unused layer costs nothing - no request, no polling, no load on a public
 * service. Refetch intervals match how fast the underlying data actually
 * moves, not how fast a dashboard could theoretically poll.
 */

export function useEarthquakes() {
  const on = useLiveLayerStore((s) => s.enabled.earthquakes);
  const window = useLiveLayerStore((s) => s.quakeWindow);

  return useQuery({
    queryKey: ["live-earthquakes", window],
    queryFn: ({ signal }) => fetchEarthquakes(window, signal),
    enabled: on,
    staleTime: 5 * 60 * 1000,
    refetchInterval: on ? 5 * 60 * 1000 : false,
  });
}

export function useRadarFrame() {
  const on = useLiveLayerStore((s) => s.enabled.radar);

  return useQuery({
    queryKey: ["live-radar"],
    queryFn: ({ signal }) => fetchRadarFrame(signal),
    enabled: on,
    staleTime: 4 * 60 * 1000,
    refetchInterval: on ? 4 * 60 * 1000 : false,
  });
}

/** Whether the site can draw live traffic (it has a TomTom key). Asked only while the switch is on. */
export function useTrafficStatus() {
  const on = useLiveLayerStore((s) => s.enabled.traffic);
  return useQuery({
    queryKey: ["live-traffic-status"],
    queryFn: ({ signal }) => fetchTrafficStatus(signal),
    enabled: on,
    staleTime: 5 * 60 * 1000,
  });
}

/**
 * The current two-minute window while live traffic is on, ticking over on
 * the minute boundary everyone shares, so the map asks for fresh tiles and
 * every visitor asks for the same ones. Null while it is off.
 */
export function useTrafficRefresh(): number | null {
  const on = useLiveLayerStore((s) => s.enabled.traffic);
  const [count, setCount] = useState(() => trafficRefreshCount(Date.now()));
  useEffect(() => {
    if (!on) return;
    setCount(trafficRefreshCount(Date.now()));
    let timer = 0;
    const schedule = () => {
      const wait = TRAFFIC_REFRESH_MS - (Date.now() % TRAFFIC_REFRESH_MS) + 500;
      timer = window.setTimeout(() => {
        setCount(trafficRefreshCount(Date.now()));
        schedule();
      }, wait);
    };
    schedule();
    return () => window.clearTimeout(timer);
  }, [on]);
  return on ? count : null;
}

/** What the map knows about live incidents in view (see useTrafficIncidents). */
export interface TrafficIncidents {
  /**
   * off: Live traffic is off, or the site can't draw it. zoom: zoomed out past
   * the icons. wide: the view is too wide to ask about at once. loading,
   * ready, error: as they say.
   */
  status: "off" | "zoom" | "wide" | "loading" | "ready" | "error";
  /** Every incident in view's cells, each once, the most important first. */
  incidents: MapIncident[];
  /** Some of the view's cells answered and some did not. */
  partial: boolean;
  /** A cell was too busy to answer with every queue in it. */
  truncated: boolean;
  /** Why it failed, in the site's words, when it did. */
  error?: string;
  /** When TomTom was asked, for the oldest cell answering. */
  checkedAt?: string;
}

/**
 * The live incidents in view, while Live traffic is on and the site has a
 * TomTom key: one request for each zoom-10 cell the view covers, kept and
 * asked for again every five minutes. Both the map's icons and the Layers
 * panel's count read this, and share the same requests.
 */
export function useTrafficIncidents(): TrafficIncidents {
  const on = useLiveLayerStore((s) => s.enabled.traffic);
  const status = useTrafficStatus();
  const available = on && status.data?.available === true;
  const bbox = useMapStore((s) => s.viewportBbox);
  const zoom = useMapStore((s) => s.zoom);
  const plan = useMemo(() => incidentCellsFor(bbox, zoom), [bbox, zoom]);
  const cells = available && "cells" in plan ? plan.cells : [];
  const results = useQueries({
    queries: cells.map((cell) => ({
      queryKey: ["live-traffic-incidents", cell.x, cell.y],
      // The five-minute window is read when asking, so every visitor in the
      // same window asks for the same address and the edge answers them.
      queryFn: ({ signal }: { signal: AbortSignal }) => fetchIncidentCell(cell, incidentRefreshCount(Date.now()), signal),
      staleTime: INCIDENT_REFRESH_MS,
      refetchInterval: INCIDENT_REFRESH_MS,
      retry: 1,
    })),
  });
  // A new array of results comes every render; what it says only changes when a cell's answer does.
  const signature = results.map((r) => `${r.status}:${r.dataUpdatedAt}:${r.errorUpdatedAt}`).join("|");
  return useMemo<TrafficIncidents>(() => {
    if (!available) return { status: "off", incidents: [], partial: false, truncated: false };
    if ("reason" in plan) return { status: plan.reason === "too-many" ? "wide" : plan.reason === "zoom" ? "zoom" : "loading", incidents: [], partial: false, truncated: false };
    const answered = results.filter((r) => r.data);
    const failed = results.filter((r) => r.isError && !r.data);
    const byId = new Map<string, MapIncident>();
    for (const r of answered) for (const incident of r.data!.incidents) byId.set(incident.id, incident);
    const incidents = [...byId.values()].sort(byIncidentImportance);
    const truncated = answered.some((r) => r.data!.total > r.data!.incidents.length);
    const checkedAt = answered.map((r) => r.data!.checkedAt).sort()[0];
    if (answered.length === 0 && failed.length > 0) {
      const reason = failed[0]!.error;
      return { status: "error", incidents: [], partial: false, truncated: false, error: reason instanceof Error ? reason.message : "Live incidents didn't load." };
    }
    if (answered.length < results.length && failed.length === 0) return { status: "loading", incidents, partial: answered.length > 0, truncated, checkedAt };
    return { status: "ready", incidents, partial: failed.length > 0, truncated, checkedAt };
    // `results` is read through `signature`, which changes whenever any of them does.
  }, [available, plan, signature]);
}

/**
 * Air quality is a reading for the selected point rather than a map layer -
 * CAMS publishes it on a grid far coarser than anything worth drawing as
 * tiles, so presenting it as a shaded overlay would imply a precision the
 * data does not have. It's shown as a number, where a number is honest.
 */
export function useAirQuality() {
  const location = useLocationStore((s) => s.selectedLocation);

  return useQuery({
    queryKey: ["live-air-quality", location?.lat, location?.lon],
    queryFn: ({ signal }) => fetchAirQuality(location!.lat, location!.lon, signal),
    enabled: !!location,
    staleTime: 15 * 60 * 1000,
  });
}

/**
 * European AQI bands, as published by the European Environment Agency.
 * Returned as a label plus a colour so the UI never invents its own
 * thresholds for what counts as "bad air".
 */
/**
 * Readable ink for a given band colour.
 *
 * The badge painted every band white, and two of the six are light: "Fair"
 * (#6fbf4b) and "Moderate" (#e0a825) put white text at roughly 2.2:1, well
 * under the 4.5:1 floor, so the label was near-invisible in both themes on
 * exactly the readings a person is most likely to be checking.
 *
 * The band colours themselves are published by the EEA and are not ours to
 * adjust, so the text moves instead. Relative luminance per WCAG, with the
 * threshold at the point where dark ink overtakes white.
 */
export function readableInkOn(hex: string): string {
  const channel = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const n = parseInt(hex.replace("#", ""), 16);
  const luminance =
    0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);

  /*
    Both candidates measured properly, against their own luminance.

    The first version compared white against a hypothetical PURE black while
    actually painting #101828, which overstated the dark option: the "Good"
    band picked dark ink and landed at 4.09:1, under the floor, having been
    scored as 4.85. Black rather than the app's ink token for the same
    reason: on the darkest band it is the only one of the two that clears
    4.5, and these pills sit on their own colour rather than on a themed
    surface, so there is nothing for a token to stay in step with.
  */
  const againstWhite = 1.05 / (luminance + 0.05);
  const againstBlack = (luminance + 0.05) / 0.05;
  return againstWhite >= againstBlack ? "#ffffff" : "#000000";
}

export function aqiBand(aqi: number | null): { label: string; color: string; textColor: string } {
  const band = (label: string, color: string) => ({ label, color, textColor: readableInkOn(color) });
  if (aqi === null) return band("Unknown", "#8b93a7");
  if (aqi <= 20) return band("Good", "#1a8a5f");
  if (aqi <= 40) return band("Fair", "#6fbf4b");
  if (aqi <= 60) return band("Moderate", "#e0a825");
  if (aqi <= 80) return band("Poor", "#e07325");
  if (aqi <= 100) return band("Very poor", "#c82828");
  return band("Extremely poor", "#8b1a4a");
}
