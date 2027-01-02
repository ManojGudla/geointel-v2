import { useEffect, useRef } from "react";
import { useNavigationStore } from "./navStore";
import { useRouteStore } from "@/stores/routeStore";
import { useRoute } from "../useRoute";
import { isOffRoute, navProgress, snapToRoute, type Coord } from "./navMath";

/**
 * Live navigation: watches the real GPS, keeps the trip's progress up to
 * date, and asks for a new route when you leave the old one.
 *
 * Deliberate choices:
 *
 *  - `watchPosition` with `enableHighAccuracy`, not a polling loop. The
 *    browser wakes us when the device has a genuinely new fix; polling would
 *    burn battery and return the same cached fix over and over.
 *  - Progress can only move FORWARD along the line (searchFromIndex). A route
 *    that doubles back has two points equally near you, and without this the
 *    instruction jumps between them.
 *  - Off-route needs to be sustained before it triggers a reroute. One bad
 *    fix between two tall buildings is not a wrong turn, and re-routing on
 *    every stray reading would make the trip unusable in exactly the places
 *    GPS is worst.
 */

/** Faster than this (about 5 km/h), a fix's heading is the way you are going. */
const MOVING_MPS = 1.5;
/** Consecutive off-route fixes before a reroute is triggered. */
const OFF_ROUTE_STRIKES = 3;
/** Never reroute more often than this, whatever the GPS is doing. */
const REROUTE_COOLDOWN_MS = 15_000;

/*
  Fixed on 6 December 2026, after "real time navigation not working properly":

  1. A gap in the GPS ended the trip. Fifteen seconds without a fix (a tunnel,
     a flyover, a tall street, the first fix after starting) called the error
     handler, which set "unavailable", which stopped watching for good. Now
     only a refused permission ends the trip; anything else is shown as a weak
     signal and the watch carries on, so the trip resumes with the next fix.
  2. A reroute claimed to be finished before it had started: the store went
     straight back to "navigating" while the new route was still being
     fetched, the old line vanished from the map, and if the new route failed
     the trip went on with no route at all. Now the old route stays on screen
     and in use until the new one arrives (useRoute keeps it), the trip says
     "Re-routing" meanwhile, and a failed reroute goes back to the old route
     and tries again after the cool-down.
  3. Phones turned the screen off mid-trip, which stops the page and the GPS.
     A screen wake lock is held while navigating, where the browser has one.
*/
/** A weak-signal note, shown while the trip carries on. */
export const WEAK_SIGNAL = "Weak GPS signal: waiting for your position. Navigation carries on as soon as it is back.";

export function useNavigation() {
  const state = useNavigationStore((s) => s.state);
  const update = useNavigationStore((s) => s.update);
  const setState = useNavigationStore((s) => s.setState);
  const setError = useNavigationStore((s) => s.setError);
  const noteReroute = useNavigationStore((s) => s.noteReroute);

  const selectedOption = useRouteStore((s) => s.selectedOption);
  const setFrom = useRouteStore((s) => s.setFrom);
  const routeQuery = useRoute();

  const option = routeQuery.data?.options?.[selectedOption] ?? routeQuery.data?.options?.[0];

  // Where the trip started before the last reroute, to go back to if the new route cannot be had.
  const beforeRerouteRef = useRef<ReturnType<typeof useRouteStore.getState>["from"]>(null);

  // A reroute is finished when its own route arrives (not the old one kept on screen meanwhile) or fails.
  useEffect(() => {
    if (state !== "rerouting") return;
    if (routeQuery.isError) {
      const previous = beforeRerouteRef.current;
      if (previous) setFrom(previous);
      setState("navigating");
      return;
    }
    if (routeQuery.data && !routeQuery.isPlaceholderData && !routeQuery.isFetching) {
      update({ searchFromIndex: 0 });
      setState("navigating");
    }
  }, [state, routeQuery.data, routeQuery.isPlaceholderData, routeQuery.isFetching, routeQuery.isError, setFrom, setState, update]);

  // Keep the screen on while navigating: a phone that goes to sleep stops the page and the GPS with it.
  useEffect(() => {
    const active = state === "navigating" || state === "locating" || state === "rerouting";
    const wakeLock = (navigator as Navigator & { wakeLock?: { request: (type: "screen") => Promise<{ release: () => Promise<void> }> } }).wakeLock;
    if (!active || !wakeLock) return;
    let lock: { release: () => Promise<void> } | null = null;
    let cancelled = false;
    const acquire = () => {
      if (document.visibilityState !== "visible") return;
      wakeLock
        .request("screen")
        .then((l) => {
          if (cancelled) void l.release().catch(() => undefined);
          else lock = l;
        })
        .catch(() => undefined);
    };
    acquire();
    // The browser drops the lock whenever the page is hidden; take it again on return.
    document.addEventListener("visibilitychange", acquire);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", acquire);
      if (lock) void lock.release().catch(() => undefined);
    };
  }, [state]);

  // Live values the watch callback needs, held in refs so changing them never
  // tears down and restarts the GPS watch (which would drop the first fix and
  // make navigation stutter every time a number updated).
  const optionRef = useRef(option);
  optionRef.current = option;
  const strikesRef = useRef(0);
  const lastRerouteRef = useRef(0);
  const watchIdRef = useRef<number | null>(null);

  /*
    The GPS watch depends on whether a trip is on, not on which stage it is
    at. It used to depend on the stage, so every change (finding you, then
    navigating, then each reroute) tore the watch down and started a new one,
    and a phone can take seconds to give a fresh high-accuracy fix: the trip
    stalled at exactly the moments it mattered (6 December 2026).
  */
  const watching = state === "navigating" || state === "locating" || state === "rerouting";

  useEffect(() => {
    if (!watching) {
      // Not navigating: make sure no watch is left running. A forgotten
      // geolocation watch keeps the GPS radio awake and drains the battery
      // long after the user thought they'd stopped.
      if (watchIdRef.current !== null) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
      return;
    }

    if (watchIdRef.current !== null) return; // already watching

    if (!("geolocation" in navigator)) {
      setState("unavailable");
      setError("This browser can't provide your location.");
      return;
    }

    watchIdRef.current = navigator.geolocation.watchPosition(
      (fix) => {
        const current = optionRef.current;
        const position: Coord = [fix.coords.longitude, fix.coords.latitude];

        // A fix has arrived: any weak-signal note is out of date.
        if (useNavigationStore.getState().error === WEAK_SIGNAL) setError(null);

        const base = {
          position,
          accuracyMeters: fix.coords.accuracy ?? null,
          // Heading and speed are only present on a device that actually
          // moves; a desktop reports null and the map simply doesn't rotate.
          heading: Number.isFinite(fix.coords.heading) ? fix.coords.heading : null,
          speed: Number.isFinite(fix.coords.speed) ? fix.coords.speed : null,
        };

        if (!current || current.geometry.length < 2) {
          update({ ...base, snapped: position });
          // Still waiting for a route (the first one, or a reroute): say so rather than claim to be navigating.
          if (useNavigationStore.getState().state === "locating") setState("navigating");
          return;
        }

        const geometry = current.geometry as Coord[];
        const searchFrom = useNavigationStore.getState().searchFromIndex;
        // Which way you are going, while moving: tells the two carriageways of a divided road apart.
        const moving = base.heading !== null && (base.speed === null || base.speed >= MOVING_MPS);
        const snapped = snapToRoute(position, geometry, searchFrom, moving ? base.heading : null);

        if (!snapped) {
          update({ ...base, snapped: position });
          return;
        }

        const progress = navProgress(snapped, geometry, current.steps as never, current.durationSeconds);

        update({
          ...base,
          snapped: snapped.point,
          offRouteMeters: snapped.offRouteMeters,
          searchFromIndex: snapped.index,
          currentStep: progress.currentStep,
          metresToNextTurn: progress.metresToNextTurn,
          metresRemaining: progress.metresRemaining,
          secondsRemaining: progress.secondsRemaining,
        });

        if (progress.arrived) {
          setState("arrived");
          return;
        }

        // Off-route → reroute, but only once it's clearly not GPS noise and
        // not more often than the cooldown allows.
        if (isOffRoute(snapped.offRouteMeters, base.accuracyMeters)) {
          strikesRef.current += 1;
          const cooledDown = Date.now() - lastRerouteRef.current > REROUTE_COOLDOWN_MS;
          if (strikesRef.current >= OFF_ROUTE_STRIKES && cooledDown && useNavigationStore.getState().state !== "rerouting") {
            strikesRef.current = 0;
            lastRerouteRef.current = Date.now();
            beforeRerouteRef.current = useRouteStore.getState().from;
            setState("rerouting");
            // Moving the trip's start to where you actually are re-runs the
            // route query through its existing key - a real new route from
            // the provider, not a guess at how to patch the old one.
            setFrom({
              lat: position[1],
              lon: position[0],
              displayName: "Current location",
              name: "Current location",
              // Which way you are going, so the new route does not start on the other side of a
              // divided road with "make a U-turn". Only while moving: a standing phone's heading is noise.
              ...(base.heading !== null && (base.speed === null || base.speed >= MOVING_MPS) ? { heading: base.heading } : {}),
            });
            noteReroute();
          }
        } else {
          strikesRef.current = 0;
          // Back on the line. A reroute in flight finishes by itself when its route arrives (see above).
          const now = useNavigationStore.getState().state;
          if (now !== "navigating" && now !== "rerouting") setState("navigating");
        }
      },
      (error) => {
        // Each case gets its own sentence, because "location error" tells the
        // user nothing about what to do next.
        if (error.code === error.PERMISSION_DENIED) {
          setState("denied");
          setError("Location permission was denied. Allow it in your browser's site settings to navigate.");
        } else {
          // A gap, not the end: the watch keeps running and the next fix resumes the trip.
          setError(WEAK_SIGNAL);
        }
      },
      { enableHighAccuracy: true, maximumAge: 2_000, timeout: 15_000 }
    );

    return () => {
      if (watchIdRef.current !== null) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
    };
  }, [watching, update, setState, setError, noteReroute, setFrom]);

  // Belt and braces: clear the watch if this hook unmounts for any reason.
  useEffect(
    () => () => {
      if (watchIdRef.current !== null) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
    },
    []
  );
}
