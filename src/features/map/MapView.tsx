import { lazy, Suspense, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import maplibregl, { Map as MapLibreMap, Marker, NavigationControl, FullscreenControl } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { buildBasemapStyle, OSM_CREDIT } from "./basemaps";
import { withTileFallback } from "./tileFallback";
import { ensureMapProtocols } from "./mapProtocols";
import { WaterRipples } from "./WaterRipples";
import { useMapLifeStore } from "./life/lifeStore";
import { ZoomLevelControl } from "./ZoomLevelControl";

/** Ships & planes (for fun): on by default, loaded once the map is up (not with its first pictures). */
const MapLife = lazy(() => import("./life/MapLife"));
import { areaView, circlePolygon, wrapLongitude } from "./geo";
import { useMapStore } from "@/stores/mapStore";
import { useLocationStore } from "@/stores/locationStore";
import { useGisEvidence } from "@/features/gis/useGisEvidence";
import { useGisUiStore } from "@/stores/gisUiStore";
import { bucketFeature, LAYER_DEFS, pickVisibleLayer } from "@/features/gis/layerBuckets";
import { useRoute } from "@/features/routing/useRoute";
import { useRouteStore } from "@/stores/routeStore";
import { useNavigationStore } from "@/features/routing/navigation/navStore";
import { smoothBearing } from "@/features/routing/navigation/navMath";
import { selectMapPoint } from "@/features/location/selectPoint";
import { useBuildings3D } from "./useBuildings3D";
import { buildingColorExpression, buildingsToGeoJSON, pointInsideFootprint } from "./buildings3d";
import { useMeasureStore } from "@/stores/measureStore";
import { buildMeasureGeoJSON } from "@/features/measure/measureGeo";
import { useAnalysisStore } from "@/stores/analysisStore";
import { analysisToGeoJSON } from "@/features/analysis/analysisGeo";
import { useLiveLayerStore } from "@/stores/liveLayerStore";
import { useEarthquakes, useRadarFrame, useTrafficIncidents, useTrafficRefresh, useTrafficStatus } from "@/features/live/useLiveLayers";
import {
  INCIDENT_ICON_MIN_ZOOM,
  QUEUE_ICON_MIN_ZOOM,
  TRAFFIC_FLOW_MIN_ZOOM,
  TRAFFIC_INCIDENT_MIN_ZOOM,
  trafficProblemFor,
  trafficTileTemplates,
  type MapIncident,
} from "@/services/live";
import { earthquakesToGeoJSON, incidentsToGeoJSON } from "@/features/live/liveGeo";
import { ensureIncidentIcons } from "@/features/live/incidentIcons";
import { incidentCardElement } from "@/features/live/incidentCard";
import { useIncidentFocusStore } from "@/features/live/incidentFocusStore";
import { useTimelineStore } from "@/stores/timelineStore";
import { buildGibsTileUrl, GIBS_LAYERS } from "@/features/timeline/gibs";
import { WAYBACK_ATTRIBUTION, WAYBACK_MAX_ZOOM, waybackTileUrl } from "@/features/timeline/wayback";
import { whenSourceReady } from "./whenSourceReady";
import { useLiveLocationStore, type LiveFix } from "@/features/location/liveLocationStore";
import { useSheetInsetStore } from "@/features/shell/sheetInsetStore";
import { MapLoadState, type MapLoadPhase } from "./MapLoadState";
import "./MapView.css";
import { useImportStore, importCollection } from "@/stores/importStore";
import { useSheetCommandStore } from "@/features/shell/sheetCommandStore";
import { useIntelTabStore } from "@/stores/intelTabStore";
import { setMapSnapshotSource, snapshotOf } from "./mapSnapshot";
import { useRoadIssuesStore } from "@/features/routing/roadIssuesStore";
import type { RoadIssue } from "@/services/roadIssues";
import { useRealismLayer } from "./realism/useRealismLayer";

// How long before we stop pretending everything is normal. Under a second is
// a normal load on a decent connection; past SLOW_AFTER_MS the user deserves
// to be told it is slow AND given a way out, and past FAIL_AFTER_MS calling
// it "loading" is no longer honest.
const SLOW_AFTER_MS = 6_000;
const FAIL_AFTER_MS = 20_000;

const MARKER_SOURCE = "geointel-radius";
const MARKER_LAYER_FILL = "geointel-radius-fill";
const MARKER_LAYER_LINE = "geointel-radius-line";
// The exact same string as the standard basemap's, so MapLibre shows it once. See OSM_CREDIT.
const OSM_DATA_ATTRIBUTION = OSM_CREDIT;

const GIS_SOURCE = "geointel-gis-features";
const GIS_LAYER_POINTS = "geointel-gis-points";
const ROUTE_SOURCE = "geointel-route";
const ROUTE_LAYER = "geointel-route-line";
/** Road problems on the route (17 December 2026): closures, works and roads being built. */
const ROAD_ISSUES_SOURCE = "geointel-road-issues";
const ROAD_ISSUES_LINE_LAYER = "geointel-road-issues-line";
const ROAD_ISSUES_POINT_LAYER = "geointel-road-issues-point";
const STEP_SOURCE = "geointel-route-step";
const STEP_LAYER = "geointel-route-step-layer";
const NAV_SOURCE = "geointel-nav-position";
const NAV_LAYER_ACCURACY = "geointel-nav-accuracy";
const NAV_LAYER_PUCK = "geointel-nav-puck";
const BUILDINGS_SOURCE = "geointel-buildings-3d";
const BUILDINGS_LAYER = "geointel-buildings-3d-layer";
/** The 3D buildings' opacity (0 while the realistic look draws them instead: useRealismLayer). */
const BUILDINGS_OPACITY = 0.94;
const MEASURE_SOURCE = "geointel-measure";
const MEASURE_LAYER_FILL = "geointel-measure-fill";
const MEASURE_LAYER_LINE = "geointel-measure-line";
const MEASURE_LAYER_LINE_CASING = "geointel-measure-line-casing";
const ANALYSIS_SOURCE = "geointel-analysis";
// Files the visitor added (features/import). One source for all of them; each
// feature carries its own layer's colour in `__color`.
const IMPORT_SOURCE = "geointel-import";
const IMPORT_LAYER_FILL = "geointel-import-fill";
const IMPORT_LAYER_LINE = "geointel-import-line";
const IMPORT_LAYER_POINT = "geointel-import-point";
const ANALYSIS_LAYER_BUFFER_FILL = "geointel-analysis-buffer-fill";
const ANALYSIS_LAYER_BUFFER_LINE = "geointel-analysis-buffer-line";
const ANALYSIS_LAYER_CONNECTOR = "geointel-analysis-connector";
const ANALYSIS_LAYER_POINTS = "geointel-analysis-points";
const QUAKE_SOURCE = "geointel-earthquakes";
const QUAKE_LAYER = "geointel-earthquakes-layer";
const ME_SOURCE = "geointel-me";
const ME_LAYER_FILL = "geointel-me-accuracy-fill";
const ME_LAYER_LINE = "geointel-me-accuracy-line";
/** The live-location blue. Fixed, not themed: "you are here" is blue in every map app people know. */
const ME_BLUE = "#1a73e8";
const RADAR_SOURCE = "geointel-radar";
const RADAR_LAYER = "geointel-radar-layer";
const TRAFFIC_FLOW_SOURCE = "geointel-traffic-flow";
const TRAFFIC_FLOW_LAYER = "geointel-traffic-flow-layer";
const TRAFFIC_INCIDENT_SOURCE = "geointel-traffic-incidents";
const TRAFFIC_INCIDENT_LAYER = "geointel-traffic-incidents-layer";
/** Live incidents as icons you can tap (useTrafficIncidents), and the road of the one tapped. */
const INCIDENT_POINTS_SOURCE = "geointel-incident-points";
const INCIDENT_ICON_LAYER = "geointel-incident-icons";
const INCIDENT_QUEUE_LAYER = "geointel-incident-queue-icons";
const INCIDENT_FOCUS_SOURCE = "geointel-incident-focus";
const INCIDENT_FOCUS_LAYER = "geointel-incident-focus-line";
const INCIDENT_LAYERS = [INCIDENT_ICON_LAYER, INCIDENT_QUEUE_LAYER];
const NO_INCIDENTS: MapIncident[] = [];

/**
 * RainViewer stops serving real radar tiles past a fairly low zoom - and
 * instead of a 404 it returns an IMAGE with "Zoom Level Not Supported"
 * printed on it, which MapLibre then paints across the map like any other
 * tile. That is what put those grey placards over the streets.
 *
 * Capping the source's maxzoom here means MapLibre stops asking for tiles
 * that don't exist and over-zooms (stretches) the deepest real tile instead.
 *
 * 7, because that is RainViewer's own limit since it cut back its free
 * service on 1 January 2026 ("Maximum zoom level is 7", Weather Maps API
 * page). This was 10, which was fine before then and afterwards asked for
 * zoom 8, 9 and 10 tiles - exactly the city-level zooms people use most -
 * that are no longer served. Nothing real is lost: a zoom 7 radar tile is
 * about 1.2 km a pixel, which is the radar composite's own grid, and a
 * blurry-but-real radar is far better than a placard claiming nothing is
 * supported.
 */
const RADAR_MAX_ZOOM = 7;
const HISTORY_SOURCE = "geointel-historical-imagery";
const HISTORY_LAYER = "geointel-historical-imagery-layer";

const LAYER_COLOR = new Map(LAYER_DEFS.map((l) => [l.id, l.color]));

function addOverlaySources(map: MapLibreMap) {
  // The live-location accuracy circle, in true metres (a polygon, not a
  // pixel-sized circle), so a vague fix visibly covers the area it might be
  // anywhere in - the same honesty Google and Apple Maps show.
  if (!map.getSource(ME_SOURCE)) {
    map.addSource(ME_SOURCE, { type: "geojson", data: { type: "FeatureCollection", features: [] } });
    map.addLayer({ id: ME_LAYER_FILL, type: "fill", source: ME_SOURCE, paint: { "fill-color": ME_BLUE, "fill-opacity": 0.12 } });
    map.addLayer({ id: ME_LAYER_LINE, type: "line", source: ME_SOURCE, paint: { "line-color": ME_BLUE, "line-width": 1, "line-opacity": 0.45 } });
  }
  if (!map.getSource(MARKER_SOURCE)) {
    map.addSource(MARKER_SOURCE, {
      type: "geojson",
      data: { type: "FeatureCollection", features: [] },
      // See the note on GIS_SOURCE: OSM credit follows the data onto whatever
      // basemap it is drawn over.
      attribution: OSM_DATA_ATTRIBUTION,
    });

    map.addLayer({
      id: MARKER_LAYER_FILL,
      type: "fill",
      source: MARKER_SOURCE,
      paint: { "fill-color": "#6d5bff", "fill-opacity": 0.08 },
    });

    map.addLayer({
      id: MARKER_LAYER_LINE,
      type: "line",
      source: MARKER_SOURCE,
      paint: { "line-color": "#6d5bff", "line-width": 2, "line-dasharray": [2, 2] },
    });
  }

  if (!map.getSource(GIS_SOURCE)) {
    map.addSource(GIS_SOURCE, {
      type: "geojson",
      data: { type: "FeatureCollection", features: [] },
      // ODbL attribution attaches to the DATA, not the backdrop. On the
      // satellite and dark basemaps the credit line names only Esri, so
      // without this an OSM-derived layer drawn over them appeared with no
      // OpenStreetMap credit anywhere on screen. MapLibre de-duplicates
      // attribution strings, so repeating it on every source is correct and
      // shows once.
      attribution: OSM_DATA_ATTRIBUTION,
    });
    map.addLayer({
      id: GIS_LAYER_POINTS,
      type: "circle",
      source: GIS_SOURCE,
      paint: {
        "circle-radius": 4,
        "circle-color": ["get", "color"],
        "circle-opacity": ["get", "opacity"],
        "circle-stroke-width": 1,
        "circle-stroke-color": "#ffffff",
      },
    });
  }

  if (!map.getSource(ROUTE_SOURCE)) {
    map.addSource(ROUTE_SOURCE, {
      type: "geojson",
      data: { type: "FeatureCollection", features: [] },
      // ODbL attribution attaches to the DATA, not the backdrop. On the
      // satellite and dark basemaps the credit line names only Esri, so
      // without this an OSM-derived layer drawn over them appeared with no
      // OpenStreetMap credit anywhere on screen. MapLibre de-duplicates
      // attribution strings, so repeating it on every source is correct and
      // shows once.
      attribution: OSM_DATA_ATTRIBUTION,
    });
    map.addLayer({
      id: ROUTE_LAYER,
      type: "line",
      source: ROUTE_SOURCE,
      layout: { "line-join": "round", "line-cap": "round" },
      paint: {
        "line-color": "#1a8a5f",
        "line-width": 5,
        "line-opacity": 0.85,
        // Valid per the MapLibre style spec (paint-property transitions),
        // but this maplibre-gl version's addLayer() typings don't include
        // it - real runtime feature, narrow type gap.
        "line-opacity-transition": { duration: 500, delay: 0 },
      } as maplibregl.LineLayerSpecification["paint"],
    });
  }

  // Road problems on the route: red for live closures and works, amber for
  // roads mapped as being built (not live). Drawn over the route line.
  if (!map.getSource(ROAD_ISSUES_SOURCE)) {
    map.addSource(ROAD_ISSUES_SOURCE, { type: "geojson", data: { type: "FeatureCollection", features: [] } });
    map.addLayer({
      id: ROAD_ISSUES_LINE_LAYER,
      type: "line",
      source: ROAD_ISSUES_SOURCE,
      filter: ["==", ["geometry-type"], "LineString"],
      layout: { "line-join": "round", "line-cap": "round" },
      paint: {
        "line-color": ["case", ["get", "live"], "#d92d20", "#f79009"],
        "line-width": 5,
        "line-dasharray": [1.2, 1],
        "line-opacity": 0.95,
      },
    });
    map.addLayer({
      id: ROAD_ISSUES_POINT_LAYER,
      type: "circle",
      source: ROAD_ISSUES_SOURCE,
      filter: ["==", ["geometry-type"], "Point"],
      paint: {
        "circle-radius": 7,
        "circle-color": ["case", ["get", "live"], "#d92d20", "#f79009"],
        "circle-stroke-width": 2,
        "circle-stroke-color": "#ffffff",
      },
    });
  }

  // The turn you're currently looking at. A pulsing ring rather than another
  // pin, so it reads as "here on the route" and never gets confused with the
  // start/end markers or a search result.
  if (!map.getSource(STEP_SOURCE)) {
    map.addSource(STEP_SOURCE, {
      type: "geojson",
      data: { type: "FeatureCollection", features: [] },
      // ODbL attribution attaches to the DATA, not the backdrop. On the
      // satellite and dark basemaps the credit line names only Esri, so
      // without this an OSM-derived layer drawn over them appeared with no
      // OpenStreetMap credit anywhere on screen. MapLibre de-duplicates
      // attribution strings, so repeating it on every source is correct and
      // shows once.
      attribution: OSM_DATA_ATTRIBUTION,
    });
    map.addLayer({
      id: STEP_LAYER,
      type: "circle",
      source: STEP_SOURCE,
      paint: {
        "circle-radius": 11,
        "circle-color": "#ffffff",
        "circle-opacity": 0.9,
        "circle-stroke-width": 4,
        "circle-stroke-color": "#1a8a5f",
      },
    });
  }

  // Live navigation: an accuracy halo and the position puck. Drawn from a
  // GeoJSON source rather than a DOM marker so it stays correctly placed
  // during the continuous easeTo of follow mode.
  if (!map.getSource(NAV_SOURCE)) {
    map.addSource(NAV_SOURCE, {
      type: "geojson",
      data: { type: "FeatureCollection", features: [] },
      // ODbL attribution attaches to the DATA, not the backdrop. On the
      // satellite and dark basemaps the credit line names only Esri, so
      // without this an OSM-derived layer drawn over them appeared with no
      // OpenStreetMap credit anywhere on screen. MapLibre de-duplicates
      // attribution strings, so repeating it on every source is correct and
      // shows once.
      attribution: OSM_DATA_ATTRIBUTION,
    });
    map.addLayer({
      id: NAV_LAYER_ACCURACY,
      type: "circle",
      source: NAV_SOURCE,
      paint: {
        // Radius scaled from the device's REPORTED accuracy, so a vague fix
        // visibly looks vague instead of pretending to metre precision.
        "circle-radius": ["interpolate", ["linear"], ["get", "accuracy"], 0, 8, 100, 60],
        "circle-color": ME_BLUE,
        "circle-opacity": 0.12,
        "circle-stroke-width": 1,
        "circle-stroke-color": ME_BLUE,
      },
    });
    map.addLayer({
      id: NAV_LAYER_PUCK,
      type: "circle",
      source: NAV_SOURCE,
      paint: {
        "circle-radius": 8,
        "circle-color": ME_BLUE,
        "circle-stroke-width": 3,
        "circle-stroke-color": "#ffffff",
      },
    });
  }

  if (!map.getSource(BUILDINGS_SOURCE)) {
    map.addSource(BUILDINGS_SOURCE, {
      type: "geojson",
      data: { type: "FeatureCollection", features: [] },
      // ODbL attribution attaches to the DATA, not the backdrop. On the
      // satellite and dark basemaps the credit line names only Esri, so
      // without this an OSM-derived layer drawn over them appeared with no
      // OpenStreetMap credit anywhere on screen. MapLibre de-duplicates
      // attribution strings, so repeating it on every source is correct and
      // shows once.
      attribution: OSM_DATA_ATTRIBUTION,
    });
    map.addLayer({
      id: BUILDINGS_LAYER,
      type: "fill-extrusion",
      source: BUILDINGS_SOURCE,
      paint: {
        /**
         * Colour by HEIGHT, not by whether the height was estimated.
         *
         * The old version painted every building one of two near-identical
         * blues, which produced a field of flat grey-blue slabs where a
         * three-storey shop and a twenty-storey tower looked the same. A
         * height ramp is what makes an extruded city legible at a glance -
         * you can see where the tall buildings are, which is the entire
         * reason to turn 3D on.
         *
         * The estimated-height distinction still matters (it's the honest
         * signal that OSM didn't state a height), so it survives as a
         * paler variant rather than as the primary colour. The ramp itself
         * lives in buildings3d.ts, shared with the legend.
         */
        "fill-extrusion-color": buildingColorExpression() as maplibregl.ExpressionSpecification,
        "fill-extrusion-height": ["get", "heightMeters"],
        // A raised part of a building (a tower's upper floors, a walkway) starts at its own bottom
        // (2 January 2027); everything else stands on the ground.
        "fill-extrusion-base": ["coalesce", ["get", "baseMeters"], 0],
        // Higher than before: at 0.85 the basemap showed through the walls
        // and every block looked like tinted glass.
        "fill-extrusion-opacity": BUILDINGS_OPACITY,
        // Shades each face top-to-bottom, which is the only depth cue a
        // fill-extrusion layer has - without it every wall is one flat fill
        // and the whole city looks like cardboard.
        "fill-extrusion-vertical-gradient": true,
      },
    });
  }

  if (!map.getSource(QUAKE_SOURCE)) {
    map.addSource(QUAKE_SOURCE, { type: "geojson", data: { type: "FeatureCollection", features: [] } });
    map.addLayer({
      id: QUAKE_LAYER,
      type: "circle",
      source: QUAKE_SOURCE,
      paint: {
        // Radius grows with magnitude AND with zoom, because a magnitude-7
        // event is a regional event: at world zoom it should read as a big
        // mark, and zooming in shouldn't shrink it into insignificance.
        "circle-radius": [
          "interpolate", ["linear"], ["zoom"],
          2, ["interpolate", ["linear"], ["get", "magnitude"], 1, 2, 8, 14],
          8, ["interpolate", ["linear"], ["get", "magnitude"], 1, 5, 8, 34],
        ],
        // USGS's own convention: yellow through red with severity.
        "circle-color": [
          "interpolate", ["linear"], ["get", "magnitude"],
          1, "#f5d76e", 3, "#e0a825", 5, "#e07325", 6.5, "#c82828", 8, "#8b1a4a",
        ],
        "circle-opacity": 0.68,
        "circle-stroke-width": 1,
        "circle-stroke-color": "#ffffff",
      },
    });
  }

  // The visitor's own files. Below analysis and measurement, so a result or a
  // measurement drawn over imported data stays on top of it.
  if (!map.getSource(IMPORT_SOURCE)) {
    map.addSource(IMPORT_SOURCE, { type: "geojson", data: { type: "FeatureCollection", features: [] } });
    const color: maplibregl.ExpressionSpecification = ["coalesce", ["get", "__color"], "#e11d48"];
    map.addLayer({
      id: IMPORT_LAYER_FILL,
      type: "fill",
      source: IMPORT_SOURCE,
      filter: ["==", ["geometry-type"], "Polygon"],
      paint: { "fill-color": color, "fill-opacity": 0.18 },
    });
    map.addLayer({
      id: IMPORT_LAYER_LINE,
      type: "line",
      source: IMPORT_SOURCE,
      filter: ["in", ["geometry-type"], ["literal", ["LineString", "Polygon"]]],
      layout: { "line-join": "round", "line-cap": "round" },
      paint: { "line-color": color, "line-width": 2.5 },
    });
    map.addLayer({
      id: IMPORT_LAYER_POINT,
      type: "circle",
      source: IMPORT_SOURCE,
      filter: ["==", ["geometry-type"], "Point"],
      // A white ring keeps a point readable on satellite imagery and on a fill of its own colour.
      paint: { "circle-color": color, "circle-radius": 5.5, "circle-stroke-color": "#ffffff", "circle-stroke-width": 1.5 },
    });
  }

  // Spatial analysis output (buffer ring, result points, nearest connector).
  // Added before the measure block so measurement always draws on top of an
  // analysis result rather than underneath it - you measure ON a result.
  if (!map.getSource(ANALYSIS_SOURCE)) {
    map.addSource(ANALYSIS_SOURCE, { type: "geojson", data: { type: "FeatureCollection", features: [] } });

    map.addLayer({
      id: ANALYSIS_LAYER_BUFFER_FILL,
      type: "fill",
      source: ANALYSIS_SOURCE,
      filter: ["==", ["get", "role"], "buffer"],
      paint: { "fill-color": "#0d9488", "fill-opacity": 0.1 },
    });

    map.addLayer({
      id: ANALYSIS_LAYER_BUFFER_LINE,
      type: "line",
      source: ANALYSIS_SOURCE,
      filter: ["==", ["get", "role"], "buffer"],
      paint: { "line-color": "#0d9488", "line-width": 2 },
    });

    map.addLayer({
      id: ANALYSIS_LAYER_CONNECTOR,
      type: "line",
      source: ANALYSIS_SOURCE,
      filter: ["==", ["get", "role"], "connector"],
      layout: { "line-join": "round", "line-cap": "round" },
      paint: { "line-color": "#0d9488", "line-width": 3, "line-dasharray": [1.5, 1.5] },
    });

    map.addLayer({
      id: ANALYSIS_LAYER_POINTS,
      type: "circle",
      source: ANALYSIS_SOURCE,
      filter: ["==", ["get", "role"], "result"],
      paint: {
        "circle-radius": 6,
        "circle-color": "#0d9488",
        "circle-stroke-width": 2,
        "circle-stroke-color": "#ffffff",
      },
    });
  }

  if (!map.getSource(MEASURE_SOURCE)) {
    map.addSource(MEASURE_SOURCE, { type: "geojson", data: { type: "FeatureCollection", features: [] } });

    // Reported bug: measuring drew the vertex dots but NO connecting line and
    // no polygon fill - the readout computed "1265 m², 4 points" correctly
    // while the map showed four unconnected dots.
    //
    // Same root cause the vertex circles already hit (see the note below):
    // these two layers were added AFTER the fill-extrusion buildings layer,
    // and a flat layer drawn after an extrusion layer is depth-tested against
    // it, so it can be occluded no matter what the paint order says. The
    // dots survived only because they'd already been moved to DOM markers.
    // Inserting the line/fill BENEATH the extrusion layer puts them back in
    // the flat pass where they can't be depth-culled - and it's the right
    // visual answer too, since a ground measurement should drape under a
    // building rather than float through it.
    const beforeBuildings = map.getLayer(BUILDINGS_LAYER) ? BUILDINGS_LAYER : undefined;

    // A white casing under the orange keeps the line legible on satellite
    // imagery and dark basemaps alike - plain orange on a bright rooftop was
    // near-invisible even when it did render.
    map.addLayer(
      {
        id: MEASURE_LAYER_FILL,
        type: "fill",
        source: MEASURE_SOURCE,
        paint: { "fill-color": "#e0a825", "fill-opacity": 0.25 },
      },
      beforeBuildings
    );

    map.addLayer(
      {
        id: MEASURE_LAYER_LINE_CASING,
        type: "line",
        source: MEASURE_SOURCE,
        layout: { "line-join": "round", "line-cap": "round" },
        paint: { "line-color": "#ffffff", "line-width": 6, "line-opacity": 0.9 },
      },
      beforeBuildings
    );

    map.addLayer(
      {
        id: MEASURE_LAYER_LINE,
        type: "line",
        source: MEASURE_SOURCE,
        layout: { "line-join": "round", "line-cap": "round" },
        paint: { "line-color": "#e0a825", "line-width": 3 },
      },
      beforeBuildings
    );

    // Measurement VERTICES are intentionally NOT a GL circle layer here.
    // Root cause of "orange points sometimes appear/disappear": a flat
    // circle layer is composited by the WebGL painter's algorithm, and once
    // fill-extrusion (3D buildings) is present MapLibre engages real
    // depth-buffer testing for that layer - a point that is geometrically
    // "under" an extruded roof from the camera's angle gets depth-occluded
    // regardless of paint/add order, and the point flickers in and out as
    // the camera/zoom/pitch changes. Points are rendered as DOM
    // maplibregl.Marker instances instead (see measureMarkersRef below) -
    // the exact same mechanism already used reliably for the selected-
    // location pin - because DOM markers live in their own layer on top of
    // the WebGL canvas and can never be depth-occluded by anything the map
    // renders. The line/polygon preview stays a GL layer since it's meant
    // to drape along the ground, not sit as a discrete always-on-top mark.
  }

  // Live incidents (19 December 2026: "real time incidents also not
  // working"). TomTom's incident tiles are thin lines that read as one more
  // traffic colour; these give each closure, accident, flooded road, lane
  // closure, works and hazard an icon from a city view in, and each queue one
  // nearer, over everything else drawn. Tapping an icon opens its card and
  // draws its stretch of road. The road goes under 3D buildings (see the
  // measurement note above); the icons go on top.
  if (!map.getSource(INCIDENT_FOCUS_SOURCE)) {
    map.addSource(INCIDENT_FOCUS_SOURCE, { type: "geojson", data: { type: "FeatureCollection", features: [] } });
    map.addLayer(
      {
        id: INCIDENT_FOCUS_LAYER,
        type: "line",
        source: INCIDENT_FOCUS_SOURCE,
        layout: { "line-join": "round", "line-cap": "round" },
        paint: { "line-color": "#d92d20", "line-width": 7, "line-opacity": 0.8 },
      },
      map.getLayer(BUILDINGS_LAYER) ? BUILDINGS_LAYER : undefined
    );
  }
  if (!map.getSource(INCIDENT_POINTS_SOURCE)) {
    ensureIncidentIcons(map);
    map.addSource(INCIDENT_POINTS_SOURCE, { type: "geojson", data: { type: "FeatureCollection", features: [] }, attribution: "Traffic © TomTom" });
    // Queues first, so they sit under the rest and give way to them: where
    // two would overlap, MapLibre places the upper layer's icon first.
    map.addLayer({
      id: INCIDENT_QUEUE_LAYER,
      type: "symbol",
      source: INCIDENT_POINTS_SOURCE,
      minzoom: QUEUE_ICON_MIN_ZOOM,
      filter: ["==", ["get", "kind"], "jam"],
      layout: { "icon-image": ["get", "icon"], "icon-size": 0.8, "icon-allow-overlap": false, "icon-padding": 2 },
    });
    // Closures and the rest always show, stacked by importance where they meet.
    map.addLayer({
      id: INCIDENT_ICON_LAYER,
      type: "symbol",
      source: INCIDENT_POINTS_SOURCE,
      minzoom: INCIDENT_ICON_MIN_ZOOM,
      filter: ["!=", ["get", "kind"], "jam"],
      layout: { "icon-image": ["get", "icon"], "icon-allow-overlap": true, "symbol-sort-key": ["get", "rank"] },
    });
  }
}

/**
 * Builds one DOM element for a measurement-vertex marker. pointer-events is
 * explicitly "none" so an existing marker can never swallow a click meant
 * for the map underneath it (adding the next point, or - once measuring is
 * off - hitting the GIS/POI click handlers). Visual style intentionally
 * matches the previous GL circle layer's paint (radius 5, white 2px
 * stroke, same orange) - only the rendering mechanism changed, not the
 * appearance.
 */
function createMeasurePointElement(): HTMLDivElement {
  const el = document.createElement("div");
  el.className = "measure-point-marker";
  // A 14px handle inside a 32px invisible hit area: easy to grab with a
  // finger, without a big dot covering the map. Styled in MapView.css.
  el.setAttribute("title", "Drag to move this point");
  const dot = document.createElement("span");
  dot.className = "measure-point-marker__dot";
  el.appendChild(dot);
  return el;
}

interface MapViewProps {
  /**
   * Element the FullscreenControl should fullscreen instead of the bare map
   * canvas - see the comment where this is passed in Workspace.tsx for why.
   * Optional so MapView still works (falling back to MapLibre's own
   * default: the map's own container) if ever used without a wrapping
   * element that owns the sibling overlay controls.
   */
  fullscreenContainerRef?: RefObject<HTMLDivElement | null>;
}

export function MapView({ fullscreenContainerRef }: MapViewProps = {}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const markerRef = useRef<Marker | null>(null);
  const lastCameraKey = useRef<string | null>(null);
  // DOM markers for measurement vertices - see createMeasurePointElement's
  // comment for why these are DOM markers instead of a GL circle layer.
  // Reconciled to measurePoints (grow/shrink + reposition) in the effect
  // below; never recreated wholesale on every render.
  const measureMarkersRef = useRef<Marker[]>([]);
  // True only between the map's "load" event and its teardown. Guards every
  // call that MapLibre rejects while a style is still loading.
  const styleReadyRef = useRef(false);
  // The map is constructed with the current basemap already applied, so the
  // basemap effect must not swap the style on its own first run.
  const isInitialBasemapRender = useRef(true);
  // Aborts the reverse-geocode from the previous map click. Clicking twice
  // quickly must not let the slower, older lookup land last and relabel the
  // newer pin.
  const pointLookupRef = useRef<AbortController | null>(null);
  const [loadPhase, setLoadPhase] = useState<MapLoadPhase>("loading");
  // Bumped by "Try again", which is the map-creation effect's only
  // dependency - so a retry tears the old instance down and builds a fresh
  // one, rather than poking at a map that already failed.
  const [retryToken, setRetryToken] = useState(0);

  const basemap = useMapStore((s) => s.basemap);
  const is3D = useMapStore((s) => s.is3D);
  const center = useMapStore((s) => s.center);
  const zoom = useMapStore((s) => s.zoom);
  const setCenter = useMapStore((s) => s.setCenter);

  const selectedLocation = useLocationStore((s) => s.selectedLocation);
  const radiusMeters = useLocationStore((s) => s.radiusMeters);

  const gisEvidence = useGisEvidence();
  const layerVisibility = useGisUiStore((s) => s.visibility);
  const layerOpacity = useGisUiStore((s) => s.opacity);
  const routeQuery = useRoute();
  const selectedRouteOption = useRouteStore((s) => s.selectedOption);
  const roadIssues = useRoadIssuesStore((s) => s.issues);
  const activeRouteStep = useRouteStore((s) => s.activeStep);
  const navState = useNavigationStore((s) => s.state);
  const navSnapped = useNavigationStore((s) => s.snapped);
  const navAccuracy = useNavigationStore((s) => s.accuracyMeters);
  const navHeading = useNavigationStore((s) => s.heading);
  const navSpeed = useNavigationStore((s) => s.speed);
  const navFollowing = useNavigationStore((s) => s.following);
  const navActive = navState === "navigating" || navState === "locating" || navState === "rerouting";

  // Live location (features/location/liveLocationStore.ts). Hidden while
  // navigating, which draws its own route-snapped puck.
  const meFix = useLiveLocationStore((s) => s.fix);
  const meStatus = useLiveLocationStore((s) => s.status);
  const meFollowing = useLiveLocationStore((s) => s.following);
  const meCompass = useLiveLocationStore((s) => s.compassHeading);
  const meVisible = !navActive && meStatus !== "off" && meStatus !== "denied";
  const meMarkerRef = useRef<Marker | null>(null);
  const meCenteredOnce = useRef(false);

  const sheetFraction = useSheetInsetStore((s) => s.fraction);
  const activeRouteOption = routeQuery.data?.options?.[selectedRouteOption] ?? routeQuery.data?.options?.[0];
  const activeRouteGeometry = activeRouteOption?.geometry ?? routeQuery.data?.geometry ?? null;
  const activeStepLocation =
    activeRouteStep !== null ? (activeRouteOption?.steps?.[activeRouteStep]?.location ?? null) : null;

  const viewportBbox = useMapStore((s) => s.viewportBbox);
  const setViewportBbox = useMapStore((s) => s.setViewportBbox);
  const cameraRequest = useMapStore((s) => s.cameraRequest);
  const buildings3D = useBuildings3D(viewportBbox, zoom, is3D);
  const buildingsCollection = useMemo(() => buildingsToGeoJSON(buildings3D.data ?? []), [buildings3D.data]);

  const measureMode = useMeasureStore((s) => s.mode);
  const measurePoints = useMeasureStore((s) => s.points);
  const measureCollection = useMemo(() => buildMeasureGeoJSON(measureMode, measurePoints), [measureMode, measurePoints]);

  const analysisResult = useAnalysisStore((s) => s.result);
  const analysisCollection = useMemo(() => analysisToGeoJSON(analysisResult), [analysisResult]);

  // Live layers. Each hook is inert until its switch is on (see
  // useLiveLayers.ts), so an unused layer costs no request.
  const quakesEnabled = useLiveLayerStore((s) => s.enabled.earthquakes);
  const radarEnabled = useLiveLayerStore((s) => s.enabled.radar);
  const quakes = useEarthquakes();
  const radar = useRadarFrame();
  const quakeCollection = useMemo(
    () => earthquakesToGeoJSON(quakesEnabled ? (quakes.data?.events ?? []) : []),
    [quakesEnabled, quakes.data]
  );
  const radarTileUrl = radarEnabled ? (radar.data?.tileUrl ?? null) : null;
  // Live traffic (api/_routes/traffic.ts): only once the site says it has a
  // TomTom key, and new addresses every two minutes so the tiles are fresh.
  const trafficEnabled = useLiveLayerStore((s) => s.enabled.traffic);
  const trafficStatus = useTrafficStatus();
  const trafficRefresh = useTrafficRefresh();
  const trafficAvailable = trafficStatus.data?.available === true;
  const trafficTiles = useMemo(
    () => (trafficEnabled && trafficAvailable && trafficRefresh !== null ? trafficTileTemplates(trafficRefresh, basemap === "dark") : null),
    [trafficEnabled, trafficAvailable, trafficRefresh, basemap]
  );
  // Live incidents as icons, only while the traffic itself is drawn.
  const trafficIncidents = useTrafficIncidents();
  const incidentList = trafficTiles ? trafficIncidents.incidents : NO_INCIDENTS;
  const incidentCollection = useMemo(() => incidentsToGeoJSON(incidentList), [incidentList]);
  // What a tapped icon's card says, read at the moment it is tapped.
  const incidentsRef = useRef<{ byId: Map<string, MapIncident>; checkedAt?: string }>({ byId: new Map() });
  incidentsRef.current = { byId: new Map(incidentList.map((i) => [i.id, i])), checkedAt: trafficIncidents.checkedAt };
  const incidentPopupRef = useRef<maplibregl.Popup | null>(null);
  const incidentFocus = useIncidentFocusStore((s) => s.focus);
  const lifeOn = useMapLifeStore((s) => s.enabled);

  // Dated satellite imagery (features/timeline). Pure URL construction - no
  // request until MapLibre asks for a tile.
  const historyEnabled = useTimelineStore((s) => s.enabled);
  const historyDate = useTimelineStore((s) => s.date);
  const historyLayerId = useTimelineStore((s) => s.layerId);
  const historyOpacity = useTimelineStore((s) => s.opacity);
  const historySource = useTimelineStore((s) => s.source);
  const historyRelease = useTimelineStore((s) => s.release);
  const historyLayer = GIBS_LAYERS.find((l) => l.id === historyLayerId) ?? GIBS_LAYERS[0]!;
  // Sharp past versions of the satellite map (Esri Wayback) or NASA's daily
  // 250 m mosaic; see timelineStore. Nothing is drawn for "sharp" until the
  // list of versions has loaded and one is chosen.
  const historySharp = historySource === "sharp";
  const historyTileUrl = !historyEnabled
    ? null
    : historySharp
      ? historyRelease !== null
        ? // Older versions lack the deepest levels in many places; the loader fills from the level above.
          withTileFallback(waybackTileUrl(historyRelease))
        : null
      : buildGibsTileUrl(historyLayer, historyDate);
  const historyMaxZoom = historySharp ? WAYBACK_MAX_ZOOM : historyLayer.maxZoom;
  const historyAttribution = historySharp ? WAYBACK_ATTRIBUTION : "NASA EOSDIS GIBS";

  // The buildings collection actually pushed to the map: cleared (not merely
  // hidden) when 3D is off or the map is zoomed out, rather than left showing
  // a stale skyline. Hoisted out of its effect because a style-swap restore
  // has to re-apply exactly this, not the raw fetched collection.
  const activeBuildingsCollection = useMemo(
    () => (is3D && zoom >= 16 ? buildingsCollection : { type: "FeatureCollection" as const, features: [] }),
    [buildingsCollection, is3D, zoom]
  );
  // The same buildings for the realistic look (realism/), which draws them itself.
  const activeBuildings = useMemo(() => (is3D && zoom >= 16 ? (buildings3D.data ?? null) : null), [buildings3D.data, is3D, zoom]);
  useRealismLayer(mapRef, loadPhase === "ready", activeBuildings, { buildingsLayerId: BUILDINGS_LAYER, buildingsOpacity: BUILDINGS_OPACITY });

  const gisFeatureCollection = useMemo(() => {
    const features = gisEvidence.data?.features ?? [];
    return {
      type: "FeatureCollection" as const,
      features: features
        .map((f) => {
          const layers = bucketFeature(f);
          const visibleLayer = pickVisibleLayer(layers, layerVisibility);
          if (!visibleLayer) return null;
          return {
            type: "Feature" as const,
            geometry: { type: "Point" as const, coordinates: [f.lon, f.lat] },
            properties: { color: LAYER_COLOR.get(visibleLayer) ?? "#2b5bd7", opacity: layerOpacity, layer: visibleLayer },
          };
        })
        .filter((f): f is NonNullable<typeof f> => f !== null),
    };
  }, [gisEvidence.data, layerVisibility, layerOpacity]);

  // Everything a style swap destroys and has to put back, kept current on
  // every render. A ref rather than effect deps on purpose: the restore is
  // triggered by MapLibre events fired from outside React's render cycle
  // (see the styledata listener below), so it needs whatever the truth is at
  // the instant it runs, not whatever was captured when a listener was
  // registered.
  const overlayStateRef = useRef<OverlaySnapshot>({
    location: null,
    radiusMeters,
    gis: gisFeatureCollection,
    buildings: activeBuildingsCollection,
    measure: measureCollection,
    analysis: analysisCollection,
    earthquakes: quakeCollection,
    radarTileUrl,
    trafficTiles,
    incidents: incidentCollection,
    historyTileUrl,
    historyOpacity,
    historyMaxZoom,
    historyAttribution,
    routeGeometry: null,
    activeStepLocation: null,
    roadIssues: [],
    me: null,
  });
  overlayStateRef.current = {
    location: selectedLocation,
    radiusMeters,
    gis: gisFeatureCollection,
    buildings: activeBuildingsCollection,
    measure: measureCollection,
    analysis: analysisCollection,
    earthquakes: quakeCollection,
    radarTileUrl,
    trafficTiles,
    incidents: incidentCollection,
    historyTileUrl,
    historyOpacity,
    historyMaxZoom,
    historyAttribution,
    routeGeometry: activeRouteGeometry,
    activeStepLocation: activeStepLocation,
    roadIssues,
    me: meVisible ? meFix : null,
  };

  // Create the map once - or again, if the user presses "Try again" after a
  // failed load. `retryToken` is the only dependency, so the map is never
  // rebuilt for any other reason.
  useEffect(() => {
    if (!containerRef.current) return;

    const container = containerRef.current;
    setLoadPhase("loading");

    // Satellite and past-imagery tiles load through deepest:// (tileFallback.ts).
    ensureMapProtocols(maplibregl.addProtocol);
    const map = new maplibregl.Map({
      container,
      style: buildBasemapStyle(basemap),
      center,
      zoom,
      pitch: is3D ? 55 : 0,
      attributionControl: { compact: true },
    });

    // A map constructed while its container is still 0×0 - which happens on
    // a first paint if fonts, the shell grid, or a phone's address-bar
    // collapse settle a frame later - renders once at zero size and then
    // never repaints, which is the classic "map didn't load" that goes away
    // on a manual resize. Watching the box and calling resize() removes that
    // whole class of intermittent blank map.
    // Development only (stripped from the site's build): the map, for local screenshot scripts.
    if (import.meta.env.DEV) (window as unknown as { __geointelMap?: maplibregl.Map }).__geointelMap = map;
    const resizeObserver = new ResizeObserver(() => map.resize());
    resizeObserver.observe(container);

    /**
     * The cases a ResizeObserver alone does not catch, all of them phone
     * cases, and all reported as "the map is a thin strip with white space
     * under it".
     *
     * Watching the container's box assumes the box is what changed. On iOS it
     * often isn't:
     *
     *   - Returning to a backgrounded tab. iOS discards WebGL contexts under
     *     memory pressure, so the canvas comes back holding a stale frame at
     *     a stale size while its container box never changed. Nothing fires.
     *   - Back/forward cache. A page restored by pageshow (persisted) is the
     *     same DOM with the same measurements and a canvas that no longer
     *     matches them.
     *   - The address bar collapsing. That changes the visual viewport, and
     *     100dvh with it, but during the animation iOS reports the container
     *     box inconsistently and the observer can settle on the wrong height.
     *
     * So the map is told to re-measure on the events that actually fire in
     * those moments. resize() is cheap and idempotent, and a redundant call
     * costs nothing next to a visitor deciding the map is broken.
     */
    let disposed = false;
    let resizeFrame = 0;
    const forceResize = () => {
      if (disposed) return;
      window.cancelAnimationFrame(resizeFrame);
      resizeFrame = window.requestAnimationFrame(() => {
        if (disposed) return;
        map.resize();
        // iOS reports the settled size a beat after the event rather than
        // during it, so the second pass is the one that usually lands.
        window.setTimeout(() => {
          if (!disposed) map.resize();
        }, 250);
      });
    };

    const onVisibility = () => {
      if (document.visibilityState === "visible") forceResize();
    };
    /** A WebGL context lost with the default action allowed is never restored. */
    const onContextLost = (event: Event) => event.preventDefault();
    const onContextRestored = () => {
      forceResize();
      map.triggerRepaint();
    };

    const canvas = map.getCanvas();
    window.addEventListener("resize", forceResize);
    window.addEventListener("orientationchange", forceResize);
    window.addEventListener("pageshow", forceResize);
    document.addEventListener("visibilitychange", onVisibility);
    window.visualViewport?.addEventListener("resize", forceResize);
    canvas.addEventListener("webglcontextlost", onContextLost);
    canvas.addEventListener("webglcontextrestored", onContextRestored);

    // Two honest timers instead of one indefinite spinner.
    const slowTimer = window.setTimeout(() => {
      setLoadPhase((p) => (p === "loading" ? "slow" : p));
    }, SLOW_AFTER_MS);
    const failTimer = window.setTimeout(() => {
      setLoadPhase((p) => (p === "ready" ? p : "failed"));
    }, FAIL_AFTER_MS);

    // MapLibre reports tile and style failures here rather than throwing.
    // Only a style-level failure means the map itself is unusable - a single
    // missing tile is normal at the edges of a source's coverage and must
    // not blank out a working map.
    map.on("error", (event) => {
      const source = (event as { sourceId?: string }).sourceId;
      const isStyleFailure = !source;
      if (isStyleFailure) setLoadPhase((p) => (p === "ready" ? p : "failed"));
      // A refused traffic tile is said in the Live panel, so the switch never just looks broken.
      if (source === TRAFFIC_FLOW_SOURCE || source === TRAFFIC_INCIDENT_SOURCE) {
        useLiveLayerStore.getState().setTrafficProblem(trafficProblemFor((event.error as { status?: number } | undefined)?.status));
      }
      if (import.meta.env.DEV) console.warn("[map]", event.error?.message ?? event);
    });

    // The live zoom level heads the button column (ZoomLevelControl.ts); controls stack in the order they are added.
    map.addControl(new ZoomLevelControl(), "top-right");
    map.addControl(new NavigationControl({ showCompass: true }), "top-right");
    // Fullscreen the whole map area (map + MapControls + MeasureToolbar +
    // DirectionsPanel + Copilot + teaser), not just the bare canvas -
    // see fullscreenContainerRef's doc comment above for why that matters.
    map.addControl(
      new FullscreenControl(fullscreenContainerRef?.current ? { container: fullscreenContainerRef.current } : undefined),
      "top-right"
    );

    const updateViewport = () => {
      const c = map.getCenter();
      setCenter([c.lng, c.lat], map.getZoom());
      const b = map.getBounds();
      setViewportBbox({ south: b.getSouth(), west: b.getWest(), north: b.getNorth(), east: b.getEast() });
    };

    // addSource/addLayer/setStyle all throw "Style is not done loading" until
    // the first style load completes. Both the styledata net below and the
    // basemap effect further down consult this before touching the style, so
    // neither can fire into that window. A ref rather than a local because
    // the basemap effect needs to read it too.
    styleReadyRef.current = false;

    map.on("load", () => {
      styleReadyRef.current = true;
      setLoadPhase("ready");
      window.clearTimeout(slowTimer);
      window.clearTimeout(failTimer);
      addOverlaySources(map);
      updateViewport();
      // One more resize after load: by now the container has definitely
      // settled, and MapLibre sized its canvas from whatever the box was at
      // construction time.
      map.resize();
    });
    map.on("moveend", updateViewport);

    // Safety net: put the overlays back whenever a style change has removed
    // them. The basemap effect below already restores them synchronously on
    // the normal path; this covers the path it can't - MapLibre falling back
    // to rebuilding the style from scratch when a diff fails (see
    // _updateDiff's catch in maplibre-gl), which replaces the whole Style
    // object asynchronously and would wipe a synchronous restore.
    //
    // Cheap and non-recursive: it early-returns the moment the sources exist,
    // which is true for all but the handful of styledata events that follow
    // an actual swap.
    map.on("styledata", () => {
      if (!styleReadyRef.current) return;
      if (map.getSource(MARKER_SOURCE)) return;
      restoreOverlays(map, overlayStateRef.current);
    });

    // Click anywhere → that place becomes the selected location.
    //
    // This used to open a separate little "Property information" card while
    // the real Explore panel kept showing whatever you had searched for
    // earlier. Two panels, two answers, and the click never actually
    // selected anything - which is why "click anywhere on the map" didn't
    // do what the onboarding promised. Now a click runs exactly the path a
    // search runs: marker moves, Explore opens, intelligence/property/
    // layers/radius/AI context all follow the point you clicked.
    //
    // Snapping: clicking a rendered GIS point uses that feature's own
    // coordinates rather than the pixel you happened to hit, so tapping a
    // hospital dot selects the hospital, not a spot three metres beside it.
    const clickAt = (lat: number, lon: number) => {
      // Cancel a still-running lookup from the previous click so a slow
      // reverse geocode can't land after a newer one.
      pointLookupRef.current?.abort();
      const controller = new AbortController();
      pointLookupRef.current = controller;
      // Wrapped: a click on a repeated copy of the world reports 286 for -74.
      void selectMapPoint(lat, wrapLongitude(lon), controller.signal);
    };

    map.on("click", GIS_LAYER_POINTS, (e) => {
      if (useMeasureStore.getState().mode !== "off") return; // handled by the generic measure listener below
      const feature = e.features?.[0];
      if (feature?.geometry.type === "Point") {
        const [lon, lat] = feature.geometry.coordinates as [number, number];
        clickAt(lat, lon);
      }
    });
    map.on("click", (e) => {
      if (useMeasureStore.getState().mode !== "off") {
        useMeasureStore.getState().addPoint([e.lngLat.lng, e.lngLat.lat]);
        return;
      }
      const tappable = [GIS_LAYER_POINTS, ...INCIDENT_LAYERS].filter((id) => map.getLayer(id));
      const hits = map.queryRenderedFeatures(e.point, { layers: tappable });
      if (hits.length > 0) return; // handled by the dedicated layer listeners above
      // A click on a 3D building selects that building, not the ground behind
      // it (see pointInsideFootprint).
      const building = map.getLayer(BUILDINGS_LAYER) ? map.queryRenderedFeatures(e.point, { layers: [BUILDINGS_LAYER] })[0] : undefined;
      if (building?.geometry.type === "Polygon") {
        const [lon, lat] = pointInsideFootprint(building.geometry.coordinates[0] as Array<[number, number]>, [e.lngLat.lng, e.lngLat.lat]);
        // A building was tapped: lead with what it is (see BuildingFocus).
        useIntelTabStore.getState().focusBuilding({ lat, lon: wrapLongitude(lon) });
        clickAt(lat, lon);
        return;
      }
      useIntelTabStore.getState().clearBuildingFocus();
      clickAt(e.lngLat.lat, e.lngLat.lng);
    });
    map.on("mouseenter", GIS_LAYER_POINTS, () => {
      if (useMeasureStore.getState().mode !== "off") return; // crosshair takes priority while measuring
      map.getCanvas().style.cursor = "pointer";
    });
    map.on("mouseleave", GIS_LAYER_POINTS, () => {
      const mode = useMeasureStore.getState().mode;
      map.getCanvas().style.cursor = mode !== "off" ? "crosshair" : "";
    });

    // A live incident's icon: its card, not a new place (the map-wide click
    // below leaves a click on one alone).
    for (const layer of INCIDENT_LAYERS) {
      map.on("click", layer, (e) => {
        if (useMeasureStore.getState().mode !== "off") return;
        const id = e.features?.[0]?.properties?.id;
        const incident = typeof id === "string" ? incidentsRef.current.byId.get(id) : undefined;
        if (incident) openIncidentCard(map, incident, incidentsRef.current.checkedAt, incidentPopupRef);
      });
      map.on("mouseenter", layer, () => {
        if (useMeasureStore.getState().mode !== "off") return;
        map.getCanvas().style.cursor = "pointer";
      });
      map.on("mouseleave", layer, () => {
        const mode = useMeasureStore.getState().mode;
        map.getCanvas().style.cursor = mode !== "off" ? "crosshair" : "";
      });
    }
    // A new basemap's style starts without the icons' pictures; MapLibre asks for any it lacks.
    map.on("styleimagemissing", (e) => {
      if (String(e.id).startsWith("geointel-incident-")) ensureIncidentIcons(map);
    });

    // Panning the map yourself means you want to look somewhere else: stop
    // pulling it back to the blue dot, exactly as Google and Apple Maps do.
    // dragstart fires for gestures only, never for the follow easeTo itself.
    map.on("dragstart", () => {
      if (useLiveLocationStore.getState().following) useLiveLocationStore.getState().setFollowing(false);
      // On a phone, panning means the map is what you want to see: the
      // bottom sheet drops to its peek height (no-op on desktop and when it
      // is already low). See shell/sheetCommandStore.ts.
      useSheetCommandStore.getState().requestLower();
    });

    mapRef.current = map;
    // The location PDF's picture of the map (see mapSnapshot.ts).
    setMapSnapshotSource(snapshotOf(map));

    /*
      On a phone the map credit opens across the bottom of the map, and since
      v3.7.22 added the backup tiles' credit it runs to two lines and covered
      the basemap button (seen 17 December 2026). MapLibre folds it to its (i)
      button on the first drag; it now also folds 5 seconds after the map
      shows, which the OSMF's attribution guidelines allow. The (i) still
      opens it, so the credit is always one tap away.
    */
    // Counted from when the credit first shows, which is when the map is made.
    const creditTimer = window.setTimeout(() => {
      map.getContainer().querySelector(".maplibregl-ctrl-attrib.maplibregl-compact")?.classList.remove("maplibregl-compact-show");
    }, 5000);

    return () => {
      window.clearTimeout(creditTimer);
      setMapSnapshotSource(null);
      // Set first: a queued frame or timeout from forceResize must not touch
      // a map that is about to be removed.
      disposed = true;
      window.cancelAnimationFrame(resizeFrame);
      resizeObserver.disconnect();
      window.removeEventListener("resize", forceResize);
      window.removeEventListener("orientationchange", forceResize);
      window.removeEventListener("pageshow", forceResize);
      document.removeEventListener("visibilitychange", onVisibility);
      window.visualViewport?.removeEventListener("resize", forceResize);
      canvas.removeEventListener("webglcontextlost", onContextLost);
      canvas.removeEventListener("webglcontextrestored", onContextRestored);
      window.clearTimeout(slowTimer);
      window.clearTimeout(failTimer);
      map.remove();
      mapRef.current = null;
      pointLookupRef.current?.abort();
      pointLookupRef.current = null;
      styleReadyRef.current = false;
      // The next map instance is constructed with the current basemap
      // already applied, exactly like the first one, so its basemap effect
      // must skip its swap too. Without this reset, a remount (React's
      // StrictMode double-invoke in development, an ErrorBoundary reset, a
      // fast refresh) immediately re-applies setStyle to a brand-new map
      // whose style has not loaded yet.
      isInitialBasemapRender.current = true;
    };
    // retryToken is the ONLY dependency: the map is created once and rebuilt
    // only when the user asks for a retry. Every other reactive update below
    // goes through the ref rather than re-creating the instance.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [retryToken]);

  // Basemap changes require a style swap, which drops custom sources/layers -
  // re-add them immediately afterwards. See the note on the restore call
  // below for why "immediately" and not "once the new style loads".
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    // The "create the map once" effect above already constructs it with
    // `style: buildBasemapStyle(basemap)` - this effect also runs on that
    // same initial mount (every effect does), which used to call
    // map.setStyle() again with the IDENTICAL style right after the map
    // had just loaded it, forcing a wasted, redundant tile refetch (and an
    // avoidable early style-swap race) on every single page load before
    // the user ever touched the basemap control. Only real basemap changes
    // should trigger a swap.
    if (isInitialBasemapRender.current) {
      isInitialBasemapRender.current = false;
      return;
    }

    // setStyle() throws "Style is not done loading" if the map's FIRST style
    // hasn't finished yet, and this effect can genuinely land in that window:
    // pick a different basemap in the first second of a slow page load, and
    // the map crashes into its error boundary. Deferring to "load" is the
    // whole fix - the swap still happens, just as soon as it legally can.
    const applyBasemap = () => {
      map.setStyle(buildBasemapStyle(basemap));
      restoreOverlays(map, overlayStateRef.current);
    };

    if (!styleReadyRef.current) {
      map.once("load", applyBasemap);
      return;
    }

    applyBasemap();
    // The restore above used to be `map.once("style.load", ...)`, and that
    // event NEVER
    // FIRED - the single cause of the long-standing "switch the basemap and
    // the overlays are gone" bug, which showed up most visibly as measurement
    // drawing its vertex dots and nothing else. (The dots are DOM markers;
    // DOM markers survive a style swap, GL layers don't - so the line and the
    // area fill vanished while the dots stayed, which is exactly the symptom
    // that was reported.) It silently broke GIS points, the route line, the
    // radius circle and 3D buildings in the same stroke.
    //
    // Why it never fired: map.setStyle(styleObject) does NOT reload the style
    // by default. It takes the diff path (Map._diffStyle -> _updateDiff ->
    // Style.setState), which computes the difference between the CURRENT
    // serialized style - custom sources and layers included, since they're
    // part of the style once added - and the new basemap, then applies the
    // resulting removeLayer/removeSource operations. It reuses the existing
    // Style object rather than constructing a new one, so "style.load", which
    // is fired only from Style._load(), is never emitted. A listener for it
    // is dead code, waiting on an event that by construction cannot arrive.
    //
    // Style.setState applies those operations SYNCHRONOUSLY and setStyle
    // returns after they have run, so the overlays are already gone by the
    // next line of applyBasemap and can simply be re-added. No event, no
    // waiting, no race.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [basemap]);

  // GIS feature points follow the layer manager's visibility/opacity state.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    whenSourceReady(map, GIS_SOURCE, () => syncGisPoints(map, gisFeatureCollection));
  }, [gisFeatureCollection]);

  // 3D building extrusions follow the viewport + zoom + 3D toggle (see
  // useBuildings3D.ts) - cleared immediately when 3D is off or zoomed out
  // rather than left showing a stale skyline.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    whenSourceReady(map, BUILDINGS_SOURCE, () => syncBuildings3D(map, activeBuildingsCollection));
  }, [activeBuildingsCollection]);

  // Measurement preview (MeasureToolbar.tsx) follows the store's points, and
  // the cursor turns into a crosshair while a measurement mode is active so
  // it's clear clicks add points instead of opening the POI inspector.
  // (The line/polygon draped along the ground is the only part still drawn
  // via this GL source - vertices are DOM markers, synced separately below.)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    whenSourceReady(map, MEASURE_SOURCE, () => syncMeasure(map, measureCollection));
    map.getCanvas().style.cursor = measureMode !== "off" ? "crosshair" : "";
  }, [measureCollection, measureMode]);

  // The visitor's own files (features/import/ImportPanel.tsx).
  const importedLayers = useImportStore((s) => s.layers);
  const importedCollection = useMemo(() => importCollection(importedLayers), [importedLayers]);
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    whenSourceReady(map, IMPORT_SOURCE, () => {
      (map.getSource(IMPORT_SOURCE) as maplibregl.GeoJSONSource | undefined)?.setData(importedCollection);
    });
  }, [importedCollection]);

  // Spatial analysis output (SpatialAnalysisPanel.tsx): the buffer ring,
  // result points and the nearest-connector line, all from one source.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    whenSourceReady(map, ANALYSIS_SOURCE, () => syncAnalysis(map, analysisCollection));
  }, [analysisCollection]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    whenSourceReady(map, QUAKE_SOURCE, () => syncEarthquakes(map, quakeCollection));
  }, [quakeCollection]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    whenSourceReady(map, INCIDENT_POINTS_SOURCE, () => syncIncidentPoints(map, incidentCollection));
    // A card left open for an incident that has since cleared would describe a road that is open again.
    const open = incidentPopupRef.current as (maplibregl.Popup & { incidentId?: string }) | null;
    if (open?.incidentId && !incidentList.some((i) => i.id === open.incidentId)) open.remove();
  }, [incidentCollection, incidentList]);

  // An incident picked in the Layers panel's list: go to it and open its card.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !incidentFocus) return;
    const { incident } = incidentFocus;
    map.easeTo({ center: [incident.lon, incident.lat], zoom: Math.max(map.getZoom(), 15), duration: 700 });
    openIncidentCard(map, incident, incidentsRef.current.checkedAt, incidentPopupRef);
  }, [incidentFocus]);

  // Radar creates and destroys its own source, so it has no source to wait
  // on - it only needs the style to be loaded enough to accept addSource.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReadyRef.current) return;
    syncRadar(map, radarTileUrl);
  }, [radarTileUrl]);

  // Each new set of traffic tiles is a fresh try: forget the last refusal.
  useEffect(() => {
    const map = mapRef.current;
    if (trafficTiles) useLiveLayerStore.getState().setTrafficProblem(null);
    if (!map || !styleReadyRef.current) return;
    syncTraffic(map, trafficTiles);
  }, [trafficTiles]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReadyRef.current) return;
    syncHistoricalImagery(map, historyTileUrl, historyOpacity, historyMaxZoom, historyAttribution);
  }, [historyTileUrl, historyOpacity, historyMaxZoom, historyAttribution]);

  // Measurement VERTICES: rebuild the DOM Marker set from scratch every
  // time the store's points change. Deliberately NOT incremental
  // (grow/shrink + reposition by index) - a point count here is always a
  // handful of vertices, so the cost of tearing down and recreating is
  // negligible, and doing it this way makes an entire class of bug
  // impossible: the marker array can never drift out of sync with the
  // store (a stale leftover from a previous measurement session, an index
  // pointed at the wrong point after an Undo, one marker double-counted
  // after a fast-refresh remount mid-session). Every run, unconditionally:
  // a marker exists on the map if and only if its point exists in the
  // store right now, full stop - no bookkeeping to get wrong on a second
  // or third use.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    /*
      Same number of points as markers: just move them. This is what makes
      dragging possible - every drag step writes the new position to the
      store, and rebuilding the markers on each step would destroy the one
      under the user's finger mid-drag. Any change in COUNT (a new point,
      Undo, Clear) still rebuilds from scratch, which keeps the guarantee
      above: a marker exists if and only if its point does.
    */
    if (measureMarkersRef.current.length === measurePoints.length && measurePoints.length > 0) {
      measureMarkersRef.current.forEach((marker, i) => marker.setLngLat(measurePoints[i]!));
      return;
    }

    measureMarkersRef.current.forEach((marker) => marker.remove());

    // setLngLat() MUST be called before addTo(): Marker.addTo() immediately
    // calls _update(), which projects the marker's current _lngLat - if
    // that's still unset, _update() throws and takes the map down with it.
    // Position first, attach second.
    measureMarkersRef.current = measurePoints.map((point, index) => {
      // Draggable: after drawing a line or an area, any point can be picked
      // up and moved to reshape it, and the distance/area readout follows
      // live. Reported: "after drawing I need to move the vertices."
      const marker = new maplibregl.Marker({ element: createMeasurePointElement(), anchor: "center", draggable: true });
      marker.setLngLat(point);
      let frame = 0;
      marker.on("drag", () => {
        if (frame) return;
        frame = window.requestAnimationFrame(() => {
          frame = 0;
          const { lng, lat } = marker.getLngLat();
          useMeasureStore.getState().movePoint(index, [lng, lat]);
        });
      });
      marker.on("dragend", () => {
        if (frame) window.cancelAnimationFrame(frame);
        frame = 0;
        const { lng, lat } = marker.getLngLat();
        useMeasureStore.getState().movePoint(index, [lng, lat]);
      });
      marker.addTo(map);
      return marker;
    });
  }, [measurePoints]);

  // Unmount safety net for the marker set above - a plain component
  // unmount, an ErrorBoundary reset elsewhere on the page, or (in dev) a
  // fast-refresh-forced remount must never leave orphaned marker DOM nodes
  // behind, tracked by a ref instance that's about to be discarded.
  useEffect(() => {
    return () => {
      measureMarkersRef.current.forEach((marker) => marker.remove());
      measureMarkersRef.current = [];
    };
  }, []);

  // Draw the SELECTED route option and fit the map to it.
  //
  // Selected, not always the first: picking an alternative in the panel has
  // to move the line on the map too, or the panel and the map are telling
  // the user two different things about the same trip.
  useEffect(() => {
    const map = mapRef.current;
    const route = routeQuery.data;
    const option = route?.options?.[selectedRouteOption] ?? route?.options?.[0];
    const geometry = option?.geometry ?? route?.geometry;
    if (!map) return;

    const apply = () => {
      const source = map.getSource(ROUTE_SOURCE) as maplibregl.GeoJSONSource | undefined;
      if (!source) return;

      if (!geometry || geometry.length === 0) {
        source.setData({ type: "FeatureCollection", features: [] });
        return;
      }

      source.setData({
        type: "FeatureCollection",
        features: [{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: geometry } }],
      });

      // Route-draw: drop opacity to 0 and back up on the next frame so the
      // line-opacity-transition (see addOverlaySources) actually has a
      // value change to animate - setData alone doesn't trigger a paint
      // transition since the opacity value itself hasn't changed.
      if (map.getLayer(ROUTE_LAYER)) {
        map.setPaintProperty(ROUTE_LAYER, "line-opacity", 0);
        requestAnimationFrame(() => {
          if (map.getLayer(ROUTE_LAYER)) map.setPaintProperty(ROUTE_LAYER, "line-opacity", 0.85);
        });
      }

      // Don't yank the camera back to the whole route while the user is
      // stepping through turns - that would fight the step-zoom below.
      if (activeRouteStep !== null) return;

      const bounds = geometry.reduce(
        (b, coord) => b.extend(coord as [number, number]),
        new maplibregl.LngLatBounds(geometry[0], geometry[0])
      );
      map.fitBounds(bounds, { padding: 80, duration: 700 });
    };

    whenSourceReady(map, ROUTE_SOURCE, apply);
    // activeRouteStep is deliberately NOT a dependency: it only guards the
    // camera inside this effect, and adding it would re-fit the route every
    // time the user tapped a turn.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeQuery.data, selectedRouteOption]);

  // Road problems on the route (17 December 2026), drawn over the line.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    whenSourceReady(map, ROAD_ISSUES_SOURCE, () => syncRoadIssues(map, roadIssues));
  }, [roadIssues]);

  // Tapping a turn in the directions list flies there and marks it.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const route = routeQuery.data;
    const option = route?.options?.[selectedRouteOption] ?? route?.options?.[0];
    const step = activeRouteStep !== null ? option?.steps?.[activeRouteStep] : undefined;

    const apply = () => {
      const source = map.getSource(STEP_SOURCE) as maplibregl.GeoJSONSource | undefined;
      if (!source) return;
      source.setData({
        type: "FeatureCollection",
        features: step
          ? [{ type: "Feature", properties: {}, geometry: { type: "Point", coordinates: step.location } }]
          : [],
      });
    };

    whenSourceReady(map, STEP_SOURCE, apply);

    if (!step) return;
    // Close enough to see the junction, which is the point of tapping a turn.
    map.easeTo({ center: step.location, zoom: Math.max(map.getZoom(), 16), duration: 650 });
  }, [activeRouteStep, selectedRouteOption, routeQuery.data]);

  // Live navigation: draw the position puck and, while following, keep the
  // camera on it.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const apply = () => {
      const source = map.getSource(NAV_SOURCE) as maplibregl.GeoJSONSource | undefined;
      if (!source) return;
      source.setData({
        type: "FeatureCollection",
        features:
          navSnapped && navActive
            ? [
                {
                  type: "Feature",
                  properties: { accuracy: navAccuracy ?? 20 },
                  geometry: { type: "Point", coordinates: navSnapped },
                },
              ]
            : [],
      });
    };

    whenSourceReady(map, NAV_SOURCE, apply);

    if (!navActive || !navSnapped || !navFollowing) return;

    // Follow mode. Pitched and rotated to the direction of travel, like every
    // driving navigator - but only when the device actually reports a
    // heading, since a desktop reports null and a map that snapped to north
    // on every fix would be worse than one that never rotated.
    // Turned to the direction of travel only when actually moving (about 7 km/h and up), and smoothly:
    // a phone's compass heading at walking pace or standing still swings by tens of degrees between
    // fixes, which spun the whole map (6 December 2026, "navigation not working properly").
    const moving = navHeading !== null && (navSpeed ?? 0) >= 2;
    const bearing = moving ? smoothBearing(map.getBearing(), navHeading) : undefined;
    map.easeTo({
      center: navSnapped,
      zoom: Math.max(map.getZoom(), 16.5),
      ...(bearing !== undefined ? { bearing, pitch: 50 } : {}),
      duration: 900,
      // Marked so the drag handler below can tell OUR camera moves from the
      // user's, and only stop following for the user's.
      essential: true,
    });
  }, [navSnapped, navAccuracy, navHeading, navSpeed, navFollowing, navActive]);

  // Dragging the map during navigation stops the camera following, so the
  // user can look ahead without the next fix yanking them back. The
  // "Re-centre" button in the HUD turns it back on.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !navActive) return;
    const onDrag = () => useNavigationStore.getState().setFollowing(false);
    map.on("dragstart", onDrag);
    return () => {
      map.off("dragstart", onDrag);
    };
  }, [navActive]);

  useEffect(() => {
    mapRef.current?.easeTo({ pitch: is3D ? 55 : 0, duration: 500 });
  }, [is3D]);

  // Camera moves requested by panels outside the map - see mapStore's
  // cameraRequest doc comment.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !cameraRequest) return;
    map.easeTo({
      center: cameraRequest.center ?? map.getCenter(),
      zoom: cameraRequest.zoom ?? map.getZoom(),
      pitch: cameraRequest.pitch ?? map.getPitch(),
      duration: 800,
    });
  }, [cameraRequest]);

  // Pad the camera for the phone bottom sheet, so centring and fitting aim
  // at the visible map above it. Eased, so the map glides up with the sheet
  // rather than jumping. See sheetInsetStore.ts.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const height = map.getContainer().clientHeight;
    // Never more than 70% of the map: at full height the sheet IS the
    // screen, and padding the camera into a sliver would just fling the view.
    const bottom = Math.round(Math.min(sheetFraction, 0.7) * height);
    if (map.getPadding().bottom === bottom) return;
    map.easeTo({ padding: { top: 0, right: 0, left: 0, bottom }, duration: 300 });
  }, [sheetFraction]);

  // The blue dot and its accuracy circle.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const fix = meVisible ? meFix : null;
    whenSourceReady(map, ME_SOURCE, () => syncMe(map, fix));

    if (!fix) {
      meMarkerRef.current?.remove();
      meMarkerRef.current = null;
      meCenteredOnce.current = false;
      return;
    }
    if (!meMarkerRef.current) {
      // rotationAlignment "map": the cone points at real-world north-relative
      // heading and stays right as the map itself is rotated.
      meMarkerRef.current = new maplibregl.Marker({ element: createMeElement(), anchor: "center", rotationAlignment: "map", pitchAlignment: "map" });
    }
    const heading = fix.heading ?? meCompass;
    const el = meMarkerRef.current.getElement();
    el.classList.toggle("me-puck--heading", heading !== null);
    el.classList.toggle("me-puck--stale", meStatus !== "tracking");
    meMarkerRef.current.setRotation(heading ?? 0);
    meMarkerRef.current.setLngLat([fix.lon, fix.lat]).addTo(map);
  }, [meFix, meVisible, meCompass, meStatus]);

  // Follow mode: keep the dot centred while it is on.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !meVisible || !meFix || !meFollowing) return;
    if (!meCenteredOnce.current) {
      // First fix after tapping locate: fly in to street level, framed so the
      // whole accuracy circle is visible.
      meCenteredOnce.current = true;
      const zoom = meFix.accuracy > 1500 ? 12 : meFix.accuracy > 300 ? 14 : 16;
      map.flyTo({ center: [meFix.lon, meFix.lat], zoom: Math.max(map.getZoom(), zoom), duration: 900 });
      return;
    }
    map.easeTo({ center: [meFix.lon, meFix.lat], duration: 500 });
  }, [meFix, meFollowing, meVisible]);

  // Tapping locate again after panning away re-centres even if the fix has not moved.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !meFollowing || !meFix || !meCenteredOnce.current) return;
    map.easeTo({ center: [meFix.lon, meFix.lat], zoom: Math.max(map.getZoom(), 15), duration: 600 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meFollowing]);

  // Marker + radius circle follow the selected location.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (!selectedLocation) {
      markerRef.current?.remove();
      markerRef.current = null;
      // Picking the same place again after clearing it should still fly there.
      lastCameraKey.current = null;
      syncOverlay(map, null, radiusMeters);
      return;
    }

    // "My Location" is already marked by the blue dot; a pin on top of it
    // hid the dot and its direction cone.
    const isMe = selectedLocation.name === "My Location";
    if (isMe) {
      markerRef.current?.remove();
      markerRef.current = null;
    } else {
      if (!markerRef.current) {
        markerRef.current = new maplibregl.Marker({ color: "#6d5bff" });
      }
      markerRef.current.setLngLat([selectedLocation.lon, selectedLocation.lat]).addTo(map);
    }

    /*
      Move the camera only when the point or the radius actually changed.

      A selection is set in two steps now: immediately from the search
      result, then again once the reverse geocode adds the street address.
      Both describe the same point, and easing again on the second one made
      the map twitch a second or two after it had settled.
    */
    const cameraKey = `${selectedLocation.lat},${selectedLocation.lon},${radiusMeters}`;
    // A shared link has already put the camera where the sender had it,
    // including a zoom below street level that the line below would override.
    const placed = useMapStore.getState().cameraPlacedFor;
    if (placed === `${selectedLocation.lat},${selectedLocation.lon}`) {
      useMapStore.getState().markCameraPlaced(null);
      lastCameraKey.current = cameraKey;
    } else if (lastCameraKey.current !== cameraKey) {
      lastCameraKey.current = cameraKey;
      // A searched country, state or city is shown whole rather than at street
      // level at its centre point (see areaView).
      const area = areaView(selectedLocation.bbox, selectedLocation);
      if (area?.kind === "fit") {
        map.fitBounds(area.bounds, { padding: 60, maxZoom: 16, duration: 700 });
      } else if (area?.kind === "wide") {
        map.easeTo({ center: area.center, zoom: area.zoom, duration: 700 });
      } else {
        map.easeTo({ center: [selectedLocation.lon, selectedLocation.lat], zoom: Math.max(map.getZoom(), 15), duration: 600 });
      }
    }

    whenSourceReady(map, MARKER_SOURCE, () => syncOverlay(map, selectedLocation, radiusMeters));
  }, [selectedLocation, radiusMeters]);

  return (
    <div className="map-view">
      <div ref={containerRef} className="map-view__canvas" role="application" aria-label="Interactive map" />
      <WaterRipples mapRef={mapRef} ready={loadPhase === "ready"} />
      {lifeOn && loadPhase === "ready" && (
        <Suspense fallback={null}>
          <MapLife mapRef={mapRef} ready />
        </Suspense>
      )}
      <MapLoadState phase={loadPhase} onRetry={() => setRetryToken((t) => t + 1)} />
    </div>
  );
}

/**
 * Everything a style swap destroys: the custom sources and layers, plus the
 * data that was in them. Re-adding the sources is not enough on its own -
 * they come back EMPTY, so a restore that skipped the syncs would leave the
 * map just as blank while looking, in the style JSON, like it had worked.
 */
interface OverlaySnapshot {
  location: { lat: number; lon: number } | null;
  radiusMeters: number;
  gis: GeoJSON.FeatureCollection;
  buildings: GeoJSON.FeatureCollection;
  measure: GeoJSON.FeatureCollection;
  analysis: GeoJSON.FeatureCollection;
  earthquakes: GeoJSON.FeatureCollection;
  radarTileUrl: string | null;
  /** Live traffic tile addresses, or null when the layer is off or unavailable. */
  trafficTiles: { flow: string; incidents: string } | null;
  /** Live incidents' icon points. */
  incidents: GeoJSON.FeatureCollection;
  historyTileUrl: string | null;
  historyOpacity: number;
  historyMaxZoom: number;
  historyAttribution: string;
  /** Geometry of the option currently drawn, so a style swap can redraw it. */
  routeGeometry: Array<[number, number]> | null;
  /** [lon, lat] of the highlighted turn, or null when the whole route shows. */
  activeStepLocation: [number, number] | null;
  /** Road problems on the route, drawn over it. */
  roadIssues: RoadIssue[];
  /** The live-location fix, or null when it is off or hidden by navigation. */
  me: LiveFix | null;
}

/**
 * Idempotent by construction: addOverlaySources() no-ops on sources that
 * already exist and every sync is a plain setData, so calling this when
 * nothing was actually lost costs a few map lookups and changes nothing.
 * That matters because it runs from an event handler that can't know for
 * certain whether a given styledata event followed a real swap.
 */
function restoreOverlays(map: MapLibreMap, snapshot: OverlaySnapshot) {
  addOverlaySources(map);
  syncOverlay(map, snapshot.location, snapshot.radiusMeters);
  // The route was missing from this list, so switching basemap in the middle
  // of a set of directions silently erased the line while the panel kept
  // showing the steps.
  syncRoute(map, snapshot.routeGeometry, snapshot.activeStepLocation);
  syncRoadIssues(map, snapshot.roadIssues);
  syncGisPoints(map, snapshot.gis);
  syncBuildings3D(map, snapshot.buildings);
  syncMeasure(map, snapshot.measure);
  syncAnalysis(map, snapshot.analysis);
  syncEarthquakes(map, snapshot.earthquakes);
  syncRadar(map, snapshot.radarTileUrl);
  syncTraffic(map, snapshot.trafficTiles);
  ensureIncidentIcons(map);
  syncIncidentPoints(map, snapshot.incidents);
  syncHistoricalImagery(map, snapshot.historyTileUrl, snapshot.historyOpacity, snapshot.historyMaxZoom, snapshot.historyAttribution);
  syncMe(map, snapshot.me);
}

function syncMe(map: MapLibreMap, fix: LiveFix | null) {
  const source = map.getSource(ME_SOURCE) as maplibregl.GeoJSONSource | undefined;
  if (!source) return;
  // Under ~8 m the circle would sit entirely under the dot; drawing it adds nothing.
  if (!fix || fix.accuracy < 8) {
    source.setData({ type: "FeatureCollection", features: [] });
    return;
  }
  source.setData({ type: "FeatureCollection", features: [circlePolygon(fix.lat, fix.lon, Math.min(fix.accuracy, 5000))] });
}

/** The blue dot with a soft pulse and a direction cone, as a DOM marker so it can animate. */
function createMeElement(): HTMLDivElement {
  const el = document.createElement("div");
  el.className = "me-puck";
  el.setAttribute("aria-hidden", "true");
  el.innerHTML = '<span class="me-puck__cone"></span><span class="me-puck__pulse"></span><span class="me-puck__dot"></span>';
  return el;
}

function syncOverlay(map: MapLibreMap, location: { lat: number; lon: number } | null, radiusMeters: number) {
  const source = map.getSource(MARKER_SOURCE) as maplibregl.GeoJSONSource | undefined;
  if (!source) return;
  if (!location) {
    source.setData({ type: "FeatureCollection", features: [] });
    return;
  }
  const circle = circlePolygon(location.lat, location.lon, radiusMeters);
  source.setData({ type: "FeatureCollection", features: [circle] });
}

function syncGisPoints(map: MapLibreMap, collection: GeoJSON.FeatureCollection) {
  const source = map.getSource(GIS_SOURCE) as maplibregl.GeoJSONSource | undefined;
  source?.setData(collection);
}

function syncBuildings3D(map: MapLibreMap, collection: GeoJSON.FeatureCollection) {
  const source = map.getSource(BUILDINGS_SOURCE) as maplibregl.GeoJSONSource | undefined;
  source?.setData(collection);
}

function syncMeasure(map: MapLibreMap, collection: GeoJSON.FeatureCollection) {
  const source = map.getSource(MEASURE_SOURCE) as maplibregl.GeoJSONSource | undefined;
  source?.setData(collection);
}

function syncAnalysis(map: MapLibreMap, collection: GeoJSON.FeatureCollection) {
  const source = map.getSource(ANALYSIS_SOURCE) as maplibregl.GeoJSONSource | undefined;
  source?.setData(collection);
}

function syncEarthquakes(map: MapLibreMap, collection: GeoJSON.FeatureCollection) {
  const source = map.getSource(QUAKE_SOURCE) as maplibregl.GeoJSONSource | undefined;
  source?.setData(collection);
}

function syncIncidentPoints(map: MapLibreMap, collection: GeoJSON.FeatureCollection) {
  const source = map.getSource(INCIDENT_POINTS_SOURCE) as maplibregl.GeoJSONSource | undefined;
  source?.setData(collection);
}

/** Opens a live incident's card over its icon (one at a time) and draws its stretch of road. */
function openIncidentCard(
  map: MapLibreMap,
  incident: MapIncident,
  checkedAt: string | undefined,
  popupRef: { current: maplibregl.Popup | null }
) {
  popupRef.current?.remove();
  const popup = new maplibregl.Popup({ closeButton: true, closeOnClick: true, maxWidth: "300px", offset: 16, className: "incident-popup" })
    .setLngLat([incident.lon, incident.lat])
    .setDOMContent(incidentCardElement(incident, checkedAt));
  (popup as maplibregl.Popup & { incidentId?: string }).incidentId = incident.id;
  popup.on("close", () => {
    if (popupRef.current === popup) popupRef.current = null;
    syncIncidentFocus(map, null);
  });
  popupRef.current = popup;
  popup.addTo(map);
  syncIncidentFocus(map, incident);
}

/** Draws the stretch of road of the incident whose card is open, or clears it. */
function syncIncidentFocus(map: MapLibreMap, incident: MapIncident | null) {
  const source = map.getSource(INCIDENT_FOCUS_SOURCE) as maplibregl.GeoJSONSource | undefined;
  if (!source) return;
  const line = incident?.line;
  source.setData({
    type: "FeatureCollection",
    features: line && line.length > 1 ? [{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: line } }] : [],
  });
}

/**
 * Radar is a RASTER source whose tile URL changes every few minutes as new
 * frames are published, and a raster source's tiles can't be swapped in
 * place - so it is torn down and rebuilt whenever the URL changes, and
 * removed entirely when the layer is switched off (rather than left loading
 * tiles behind an opacity of 0, which would keep costing requests).
 */
/**
 * Dated satellite imagery, rebuilt whenever the date or product changes for
 * the same reason radar is: a raster source's tile template is fixed at
 * creation. Opacity, though, IS a paint property, so blending against the
 * live basemap is applied in place without a rebuild - otherwise dragging
 * the blend slider would tear down and re-fetch every tile on every step.
 */
function syncHistoricalImagery(map: MapLibreMap, tileUrl: string | null, opacity: number, maxZoom: number, attribution: string) {
  const existing = map.getSource(HISTORY_SOURCE) as (maplibregl.RasterTileSource & { tiles?: string[] }) | undefined;
  const currentUrl = existing?.tiles?.[0] ?? null;

  if (currentUrl === tileUrl) {
    if (tileUrl && map.getLayer(HISTORY_LAYER)) map.setPaintProperty(HISTORY_LAYER, "raster-opacity", opacity);
    return;
  }

  if (map.getLayer(HISTORY_LAYER)) map.removeLayer(HISTORY_LAYER);
  if (existing) map.removeSource(HISTORY_SOURCE);
  if (!tileUrl) return;

  map.addSource(HISTORY_SOURCE, {
    type: "raster",
    tiles: [tileUrl],
    tileSize: 256,
    // Past this, GIBS returns 404s rather than upscaling. Capping here lets
    // MapLibre stretch the deepest real tiles instead of showing holes.
    maxzoom: maxZoom,
    attribution,
  });

  // Directly above the basemap and below everything else: it replaces what
  // the ground looks like, and must never cover the data drawn on it.
  const firstOverlay = map.getLayer(MARKER_LAYER_FILL) ? MARKER_LAYER_FILL : undefined;
  map.addLayer({ id: HISTORY_LAYER, type: "raster", source: HISTORY_SOURCE, paint: { "raster-opacity": opacity } }, firstOverlay);
}

/** Road problems on the route: each one's line, when it has one, and its point nearest the route. */
function syncRoadIssues(map: MapLibreMap, issues: RoadIssue[]) {
  const source = map.getSource(ROAD_ISSUES_SOURCE) as maplibregl.GeoJSONSource | undefined;
  if (!source) return;
  source.setData({
    type: "FeatureCollection",
    features: issues.flatMap((issue): GeoJSON.Feature[] => [
      ...(issue.line && issue.line.length > 1
        ? [{ type: "Feature" as const, properties: { live: issue.live, title: issue.title }, geometry: { type: "LineString" as const, coordinates: issue.line } }]
        : []),
      { type: "Feature" as const, properties: { live: issue.live, title: issue.title }, geometry: { type: "Point" as const, coordinates: [issue.lon, issue.lat] } },
    ]),
  });
}

/**
 * The route line and the highlighted turn. One function so the live effects
 * and the post-style-swap restore can't drift apart - the class of bug that
 * makes an overlay vanish only when you change basemap.
 */
function syncRoute(map: MapLibreMap, geometry: Array<[number, number]> | null, stepLocation: [number, number] | null) {
  const routeSource = map.getSource(ROUTE_SOURCE) as maplibregl.GeoJSONSource | undefined;
  if (routeSource) {
    routeSource.setData({
      type: "FeatureCollection",
      features:
        geometry && geometry.length > 0
          ? [{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: geometry } }]
          : [],
    });
  }

  const stepSource = map.getSource(STEP_SOURCE) as maplibregl.GeoJSONSource | undefined;
  if (stepSource) {
    stepSource.setData({
      type: "FeatureCollection",
      features: stepLocation ? [{ type: "Feature", properties: {}, geometry: { type: "Point", coordinates: stepLocation } }] : [],
    });
  }
}

/**
 * Live traffic: road colours (flow) with jams, closures and works over them
 * (incidents), above the basemap and beneath every vector overlay, like the
 * radar. The addresses change every two minutes; the sources are kept and
 * given the new ones (setTiles), so the roads keep their colour while the
 * fresh tiles arrive instead of blinking off. Each layer has a lowest zoom,
 * below which MapLibre asks for none of its tiles.
 */
function syncTraffic(map: MapLibreMap, tiles: { flow: string; incidents: string } | null) {
  const layers = [
    { source: TRAFFIC_FLOW_SOURCE, layer: TRAFFIC_FLOW_LAYER, url: tiles?.flow ?? null, minzoom: TRAFFIC_FLOW_MIN_ZOOM, opacity: 0.85 },
    { source: TRAFFIC_INCIDENT_SOURCE, layer: TRAFFIC_INCIDENT_LAYER, url: tiles?.incidents ?? null, minzoom: TRAFFIC_INCIDENT_MIN_ZOOM, opacity: 1 },
  ];
  for (const { source, layer, url, minzoom, opacity } of layers) {
    const existing = map.getSource(source) as (maplibregl.RasterTileSource & { tiles?: string[] }) | undefined;
    if (!url) {
      if (map.getLayer(layer)) map.removeLayer(layer);
      if (existing) map.removeSource(source);
      continue;
    }
    if (existing) {
      if (existing.tiles?.[0] !== url) existing.setTiles([url]);
      continue;
    }
    map.addSource(source, { type: "raster", tiles: [url], tileSize: 256, maxzoom: 22, attribution: "Traffic © TomTom" });
    const firstOverlay = map.getLayer(MARKER_LAYER_FILL) ? MARKER_LAYER_FILL : undefined;
    map.addLayer({ id: layer, type: "raster", source, minzoom, paint: { "raster-opacity": opacity, "raster-fade-duration": 0 } }, firstOverlay);
  }
}

function syncRadar(map: MapLibreMap, tileUrl: string | null) {
  const existing = map.getSource(RADAR_SOURCE) as (maplibregl.RasterTileSource & { tiles?: string[] }) | undefined;
  const currentUrl = existing?.tiles?.[0] ?? null;
  if (currentUrl === tileUrl) return;

  if (map.getLayer(RADAR_LAYER)) map.removeLayer(RADAR_LAYER);
  if (existing) map.removeSource(RADAR_SOURCE);
  if (!tileUrl) return;

  map.addSource(RADAR_SOURCE, {
    type: "raster",
    tiles: [tileUrl],
    tileSize: 256,
    maxzoom: RADAR_MAX_ZOOM,
    attribution: "RainViewer",
  });
  // Above the basemap, beneath every vector overlay: weather is background
  // context, and it must never sit on top of the data being analysed.
  const firstOverlay = map.getLayer(MARKER_LAYER_FILL) ? MARKER_LAYER_FILL : undefined;
  map.addLayer({ id: RADAR_LAYER, type: "raster", source: RADAR_SOURCE, paint: { "raster-opacity": 0.6 } }, firstOverlay);
}
