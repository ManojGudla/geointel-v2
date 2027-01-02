import { useEffect, useMemo } from "react";
import { useNavigationStore } from "./navStore";
import { useNavigation } from "./useNavigation";
import { useRouteStore } from "@/stores/routeStore";
import { useRoute } from "../useRoute";
import { announceDistance, routeLengthMeters, type Coord } from "./navMath";
import { ROAD_ISSUE_ICON, nextIssueAhead, useRouteIssues } from "../useRouteIssues";
import { useRoadIssuesStore } from "../roadIssuesStore";
import { arrivalTime, formatDuration, turnIcon } from "../turnIcon";
import { formatDistance } from "@/features/map/geo";
import { useUiStore } from "@/stores/uiStore";
import "./NavigationHud.css";

/**
 * The navigation display: a big instruction banner at the top and a trip
 * strip at the bottom, the arrangement Apple and Google Maps both use because
 * it works - the thing you need at a glance is large and at the top, and the
 * trip totals stay out of the way at the bottom.
 *
 * It is honest about two limits rather than hiding them:
 *  - Live traffic only when TomTom answered (v3.7.49). Otherwise the
 *    remaining time is a free-flow estimate, and the strip says which.
 *  - GPS accuracy is shown when it's poor, so a wandering marker reads as
 *    "your phone isn't sure where you are" rather than "this app is broken".
 */
export function NavigationHud() {
  useNavigation();

  const state = useNavigationStore((s) => s.state);
  const stop = useNavigationStore((s) => s.stop);
  const currentStep = useNavigationStore((s) => s.currentStep);
  const metresToNextTurn = useNavigationStore((s) => s.metresToNextTurn);
  const metresRemaining = useNavigationStore((s) => s.metresRemaining);
  const secondsRemaining = useNavigationStore((s) => s.secondsRemaining);
  const accuracyMeters = useNavigationStore((s) => s.accuracyMeters);
  const following = useNavigationStore((s) => s.following);
  const setFollowing = useNavigationStore((s) => s.setFollowing);
  const error = useNavigationStore((s) => s.error);
  const rerouteCount = useNavigationStore((s) => s.rerouteCount);

  const selectedOption = useRouteStore((s) => s.selectedOption);
  const routeQuery = useRoute();
  const units = useUiStore((s) => s.units);

  const option = routeQuery.data?.options?.[selectedOption] ?? routeQuery.data?.options?.[0];
  const liveTraffic = !!routeQuery.data?.liveTraffic;
  const steps = option?.steps ?? [];
  const step = steps[currentStep];
  const nextStep = steps[currentStep + 1];

  /*
    Road problems on the route during the trip (2 January 2027: "realtime
    traffic blockage ... need to show"). The Directions panel listed them
    and drew them on the map, but it closes when navigation starts, and its
    list and the map's red and amber stretches went with it. The banner now
    asks for them itself (the same answer the panel had, asked again every
    two minutes), keeps them on the map, and says the next one ahead.
  */
  const onTrip = state === "navigating" || state === "rerouting" || state === "locating";
  const geometry = option?.geometry as Coord[] | undefined;
  const { query: issuesQuery } = useRouteIssues(geometry, { enabled: onTrip, refetchMs: 2 * 60 * 1000 });
  const setIssues = useRoadIssuesStore((s) => s.setIssues);
  useEffect(() => {
    if (onTrip && issuesQuery.data) setIssues(issuesQuery.data.issues);
  }, [onTrip, issuesQuery.data, setIssues]);
  // When the trip ends with the Directions panel closed, nothing else shows
  // them, so they come off the map, as they do when the panel is closed. An
  // open panel shows and draws them itself.
  useEffect(() => {
    if (!onTrip) return;
    return () => {
      if (!useRouteStore.getState().isPanelOpen) setIssues([]);
    };
  }, [onTrip, setIssues]);
  const routeLength = useMemo(() => (geometry && geometry.length > 1 ? routeLengthMeters(geometry) : 0), [geometry]);
  const ahead = onTrip && geometry && issuesQuery.data ? nextIssueAhead(issuesQuery.data.issues, Math.max(0, routeLength - metresRemaining), geometry) : null;

  if (state === "idle") return null;

  // A weak-signal note while the trip carries on (useNavigation.ts), not the "can't navigate" card.
  const weakSignal = error && state !== "denied" && state !== "unavailable" ? error : null;

  if (state === "denied" || state === "unavailable") {
    return (
      <div className="nav-hud nav-hud--problem" role="alert">
        <div className="nav-hud__problem-body">
          <strong>Can&apos;t navigate</strong>
          <p>{error ?? "Your location isn't available."}</p>
        </div>
        <button type="button" className="nav-hud__end" onClick={stop}>
          Close
        </button>
      </div>
    );
  }

  if (state === "arrived") {
    return (
      <div className="nav-hud nav-hud--arrived" role="status">
        <div className="nav-hud__problem-body">
          <strong>You&apos;ve arrived 🏁</strong>
          <p>{rerouteCount > 0 ? `Re-routed ${rerouteCount} time${rerouteCount === 1 ? "" : "s"} on the way.` : "Trip complete."}</p>
        </div>
        <button type="button" className="nav-hud__end" onClick={stop}>
          Done
        </button>
      </div>
    );
  }

  const poorAccuracy = accuracyMeters !== null && accuracyMeters > 40;

  return (
    <>
      {/* The instruction. Large, high contrast, one thing at a time. */}
      <div className="nav-hud nav-hud--banner" role="status" aria-live="polite">
        <div className="nav-hud__turn">
          <span className="nav-hud__turn-icon" aria-hidden="true">
            {step ? turnIcon(step.type, step.modifier) : "⬆️"}
          </span>
          <div className="nav-hud__turn-text">
            <span className="nav-hud__turn-distance">
              {state === "locating" ? "Finding your position…" : state === "rerouting" ? "Re-routing…" : announceDistance(metresToNextTurn)}
            </span>
            <strong className="nav-hud__turn-instruction">{step?.instruction ?? "Follow the route"}</strong>
            {nextStep && state === "navigating" && (
              <span className="nav-hud__turn-then">
                then <span aria-hidden="true">{turnIcon(nextStep.type, nextStep.modifier)}</span> {nextStep.instruction}
              </span>
            )}
          </div>
        </div>

        <button type="button" className="nav-hud__end" onClick={stop}>
          End
        </button>
      </div>

      {/* Trip strip: what's left, when you'll get there, and the caveats. */}
      <div className="nav-hud nav-hud--strip">
        <div className="nav-hud__trip">
          <strong>{formatDuration(secondsRemaining)}</strong>
          <span>{formatDistance(metresRemaining, units)}</span>
          <span className="nav-hud__eta">{arrivalTime(secondsRemaining)}</span>
        </div>

        <div className="nav-hud__strip-actions">
          {!following && (
            <button type="button" className="nav-hud__recenter" onClick={() => setFollowing(true)}>
              ⌖ Re-centre
            </button>
          )}
          {/* Stated, not buried. An ETA that looks traffic-aware but isn't
              would be the single most misleading number in the product. With
              TomTom's live traffic (2 January 2027) the time has it in it, as
              it was when the route was planned; each new route updates it. */}
          {liveTraffic ? (
            <span className="nav-hud__caveat nav-hud__caveat--live" title="The time left includes the traffic on the roads when this route was planned.">
              Live traffic · TomTom
            </span>
          ) : (
            <span className="nav-hud__caveat" title="The routers used for this trip do not know the traffic on the roads.">
              Free-flow estimate · no live traffic
            </span>
          )}
        </div>

        {ahead && state === "navigating" && (
          <p className={`nav-hud__issue${ahead.live ? " nav-hud__issue--live" : ""}`} role="status">
            <span aria-hidden="true">{ROAD_ISSUE_ICON[ahead.kind]}</span> {ahead.title}{" "}
            {ahead.aheadMeters < 25 ? "here" : `in ${formatDistance(Math.round(ahead.aheadMeters / 10) * 10, units)}`}
            {ahead.delaySeconds ? `, adds about ${Math.max(1, Math.round(ahead.delaySeconds / 60))} min` : ""}
            {ahead.live ? "" : " (mapped as being built, not live)"}
          </p>
        )}
        {poorAccuracy && (
          <p className="nav-hud__accuracy">
            Your position is only accurate to about {Math.round(accuracyMeters!)} m right now. The marker may wander.
          </p>
        )}
        {weakSignal && (
          <p className="nav-hud__accuracy" role="status">
            {weakSignal}
          </p>
        )}
        {rerouteCount > 0 && state === "navigating" && (
          <p className="nav-hud__accuracy">Re-routed {rerouteCount} time{rerouteCount === 1 ? "" : "s"} so far.</p>
        )}
      </div>
    </>
  );
}
