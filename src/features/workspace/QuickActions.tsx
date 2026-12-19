import { useEffect, useRef, useState } from "react";
import { useLocationStore } from "@/stores/locationStore";
import { useRouteStore } from "@/stores/routeStore";
import { useIntelTabStore } from "@/stores/intelTabStore";
import { useMeasureStore } from "@/stores/measureStore";
import { useShellStore } from "@/stores/shellStore";
import { useReportStore } from "@/stores/reportStore";
import { useShow3D } from "@/features/map/useShow3D";
import { useMapStore } from "@/stores/mapStore";
import { useGisEvidence } from "@/features/gis/useGisEvidence";
import { totalEvidenceCount } from "@/features/gis/evidenceTotal";
import { useNavigationStore } from "@/features/routing/navigation/navStore";
import { selectMapPoint } from "@/features/location/selectPoint";
import { nextStep } from "./nextStep";
import { NEAR_ME_CHIPS, useNearMeSearch } from "@/features/location/NearMeChips";
import { useHelpStore } from "@/stores/helpStore";
import { AppIcon } from "@/components/AppIcon";
import "./QuickActions.css";

/**
 * One-tap shortcuts under the search box, for the handful of things people
 * do straight after finding a place.
 *
 * Two bugs are fixed here, both of which made these read as broken:
 *
 * 1. They used to only set an internal tab. If the panel holding that tab
 *    was closed - which it was, most of the time - pressing "Nearby"
 *    changed nothing visible. Every one of them now opens the surface it
 *    names as well as selecting within it.
 *
 * 2. Directions, What's here and Nearby need a chosen place, and before one was
 *    chosen they were rendered `disabled` at half opacity with no
 *    explanation. That is the worst of both worlds: they look broken, and
 *    pressing them does nothing to tell you otherwise. They are now live
 *    buttons in a "needs a place" state - pressing one puts the cursor in
 *    the search box, which is the actual next step, and the row says so in
 *    one line underneath.
 *
 * The middle button used to read "Analyse", which collided with the rail's
 * own "Analyse" section - same word, two destinations. This one opens the
 * evidence for the selected place; the rail's opens the measurement and
 * spatial-analysis tools. Naming this one for what it shows removes the
 * collision without moving either feature.
 */
/*
  One row, 6 December 2026: "here it is occupying more space, and people are
  repeatedly asking how to use it". Under the search box there were two rows
  of chips (these six actions, then seven near-me categories), about 100 px
  of map on a computer and more on a phone, and so many equal buttons that
  people could not find the one they wanted. Now there is one row. Nearby
  opens the near-you choices (Fuel, ATM, Hospital, Food, Metro & bus,
  Pharmacy, Café, and everything near the place) just under it, only when
  asked for, and a Guide button says in one line what each tool does.
  Nothing was removed: every tool is still one or two taps from the map.
*/
type Drawer = "nearby" | "guide" | null;

const GUIDE: Array<[string, string]> = [
  ["🔎 Search", "a place, an address or coordinates, or just tap the map"],
  ["🧭 Directions", "a route from where you are, then live turn-by-turn"],
  ["📊 What's here", "everything mapped around the place, with its sources"],
  ["🏗️ Site plans", "construction nearby, the news, and the official plan portals"],
  ["📍 Nearby", "fuel, ATMs, hospitals and more near you, or near the place"],
  ["📏 Measure", "distances and areas on the map"],
  ["📄 PDF report", "everything about the place, with a map, as a PDF to download"],
  ["✨ Ask maNOWj", "any question about the place, in plain words"],
];

export function QuickActions() {
  const [drawer, setDrawer] = useState<Drawer>(null);
  const nearMe = useNearMeSearch();
  const openHelp = useHelpStore((s) => s.open);
  const toggle = (which: Exclude<Drawer, null>) => setDrawer((d) => (d === which ? null : which));
  useEffect(() => {
    if (!drawer) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDrawer(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drawer]);

  const location = useLocationStore((s) => s.selectedLocation);
  const openDirections = useRouteStore((s) => s.openPanel);
  const setRouteFrom = useRouteStore((s) => s.setFrom);
  const setRouteTo = useRouteStore((s) => s.setTo);
  const setIntelTab = useIntelTabStore((s) => s.setTab);
  const setMeasureMode = useMeasureStore((s) => s.setMode);
  const openSection = useShellStore((s) => s.openSection);
  const openReport = useReportStore((s) => s.open);

  // Whether the row is wider than its column and therefore scrolls. The edge
  // fade is drawn only then, so a row that fits is not shown half-faded.
  const rowRef = useRef<HTMLDivElement>(null);
  const [overflowing, setOverflowing] = useState(false);
  useEffect(() => {
    const row = rowRef.current;
    if (!row) return;
    const measure = () => setOverflowing(row.scrollWidth > row.clientWidth + 1);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    return () => observer.disconnect();
  }, []);
  const { is3D, toggle: toggle3DWithBuildings } = useShow3D();
  const radiusMeters = useLocationStore((s) => s.radiusMeters);
  const setRadiusMeters = useLocationStore((s) => s.setRadiusMeters);
  const zoom = useMapStore((s) => s.zoom);
  const basemap = useMapStore((s) => s.basemap);

  // Measurement state
  const measureMode = useMeasureStore((s) => s.mode);
  const measurePoints = useMeasureStore((s) => s.points);

  // Navigation state
  const navState = useNavigationStore((s) => s.state);

  /**
   * Free: the same query the Explore panel already runs, with the same key,
   * so React Query serves it from cache rather than fetching a second time.
   * No extra request is made to show the suggestion below.
   */
  const evidence = useGisEvidence();
  const step = nextStep({
    hasLocation: !!location,
    evidenceCount: evidence.data ? totalEvidenceCount(evidence.data.counts) : null,
    buildingCount: evidence.data ? evidence.data.counts.buildings : null,
    heightCount: evidence.data ? evidence.data.features.filter((f) => f.tags?.building && (f.tags.height || f.tags["building:levels"])).length : null,
    radiusMeters,
    is3D,
    zoom,
    basemap,
    measureMode,
    measurePoints,
    navState,
  });

  const runStep = () => {
    if (!step) return;
    switch (step.action) {
      case "show3D":
        toggle3DWithBuildings();
        break;
      case "analyse":
        openSection("tools");
        break;
      case "widenRadius":
        setRadiusMeters(1000);
        break;
      case "imagery":
        openSection("layers");
        break;
      case "ask":
        openSection("ai");
        break;
      case "measure":
        // The running total lives in the Measure group of the tools panel.
        openSection("tools");
        break;
      case "navigate":
        // Directions, where turn-by-turn lives. This used to open the Travel
        // section, which is the flights-and-hotels planner.
        openDirections();
        break;
    }
  };

  const showPlaceTab = (tab: "evidence" | "nearby" | "site") => {
    setIntelTab(tab);
    openSection("place");
  };

  /**
   * Sends the user to the one thing that unlocks these actions.
   *
   * The focus call alone was not enough, and that is worth spelling out
   * because it looked finished. Pressing Directions with no place selected
   * DID move the caret into the search box - but a focus ring on a box the
   * user was not looking at is invisible in practice. Watching someone use
   * it, the button reads as broken: they press, nothing appears to happen,
   * and they conclude the site does not work.
   *
   * So the box is now briefly outlined as well. Same behaviour, made
   * visible - the point is to connect the press to the thing it wants you to
   * do next, not to explain it in text nobody reads.
   */
  const promptForPlace = () => {
    const input = document.querySelector<HTMLInputElement>(".search-bar__input");
    if (!input) return;
    input.focus();
    input.scrollIntoView({ block: "nearest" });
    // Restarted rather than merely added, so a second press re-plays the cue
    // instead of doing nothing because the class is already there.
    input.classList.remove("search-bar__input--nudge");
    void input.offsetWidth;
    input.classList.add("search-bar__input--nudge");
    window.setTimeout(() => input.classList.remove("search-bar__input--nudge"), 1400);
  };

  const needsPlace = !location;

  /**
   * Answers the question the button asks, about the place you are looking at.
   *
   * "What's here" and "Nearby" used to do nothing at all until a place had
   * been selected: the press was swallowed and the search box was outlined
   * for 1.4 seconds. Reported by more than a hundred users as the app not
   * working, and reasonably so - you land on a map showing your city, press
   * the most obvious button on the screen, and nothing happens.
   *
   * There was never a good reason for it. Both questions are about a point,
   * and there has been a perfectly good point on screen the whole time: the
   * centre of the current view, which is the thing the visitor is literally
   * looking at. So pressing the button now selects that centre and answers
   * for it, exactly as clicking the map would, down the same selectMapPoint
   * path so the marker, the Explore panel and every downstream query behave
   * identically however the place was chosen.
   *
   * The location is labelled "Map centre" rather than "Map click", because
   * the app's whole promise is that it says where its answers come from.
   */
  const runHere = (action: () => void) => () => {
    if (needsPlace) {
      const [lon, lat] = useMapStore.getState().center;
      // Not awaited: selectMapPoint writes a coordinate-only location
      // synchronously and upgrades it when the reverse geocode lands, so the
      // panel opens in this frame rather than after a network round trip.
      void selectMapPoint(lat, lon, undefined, "Map centre");
    }
    action();
  };

  /**
   * Directions is the one that still needs you to choose, and keeps the
   * prompt. Routing to the middle of whatever you happen to be looking at is
   * not a destination anybody meant to ask for, so guessing there would
   * replace a dead button with a confusing answer.
   */
  /*
    "My Location" (the device's own position, as the ATM and Fuel chips set
    it) is where a route starts, not where it ends. Routing TO it left the
    start empty and the panel saying "Now add a starting point", with the
    reader already standing at the only place they had chosen. Reported
    (25 November 2026) as "directions not coming".
  */
  const isMe = location?.name === "My Location";
  const directionsFromHere = () => {
    if (location && isMe) {
      setRouteFrom(location);
      const current = useRouteStore.getState().to;
      if (current && Math.abs(current.lat - location.lat) < 1e-6 && Math.abs(current.lon - location.lon) < 1e-6) setRouteTo(null);
      openDirections();
      return;
    }
    openDirections(location ?? undefined);
  };

  const run = (action: () => void) => () => {
    if (needsPlace) {
      promptForPlace();
      return;
    }
    action();
  };

  return (
    <div className="quick-actions">
      <div ref={rowRef} className={`quick-actions__row${overflowing ? " quick-actions__row--overflowing" : ""}`}>
        <button
          type="button"
          className={needsPlace ? "quick-actions__needs-place" : undefined}
          onClick={run(() => directionsFromHere())}
          title={needsPlace ? "Pick a place first. This will take you to the search box" : isMe ? "Get directions from where you are" : "Get directions to this place"}
        >
          <AppIcon name="directions" size={15} /> Directions
        </button>
        {/* No longer wearing the needs-place styling: these two answer for
            the centre of the view when nothing is chosen, so there is no
            such state to signal. */}
        <button
          type="button"
          onClick={runHere(() => showPlaceTab("evidence"))}
          title={needsPlace ? "See what is mapped at the centre of this view, with its sources" : "See what is mapped around this place, with its sources"}
        >
          <AppIcon name="whatsHere" size={15} /> What&apos;s here
        </button>
        {/* The reason many people open this app at all: what is being built
            around a place, and where its approved plans are held. It was a
            tab inside Explore that most never found. */}
        <button
          type="button"
          onClick={runHere(() => showPlaceTab("site"))}
          title={needsPlace ? "Construction and site plans around the centre of this view" : "Construction nearby and where this place's site plans are held"}
        >
          <AppIcon name="sitePlans" size={15} /> Site plans
        </button>
        <button
          type="button"
          onClick={() => toggle("nearby")}
          aria-expanded={drawer === "nearby"}
          aria-controls="quick-actions-nearby"
          className={drawer === "nearby" ? "quick-actions__open" : undefined}
          title="Fuel, ATMs, hospitals and more near you, or everything near this place"
        >
          <AppIcon name="nearby" size={15} /> Nearby <span aria-hidden="true">▾</span>
        </button>
        {/* Measure needs no place - you can measure anywhere on the map - so
            it is never in the "needs a place" state. */}
        <button
          type="button"
          onClick={() => {
            setMeasureMode("distance");
            openSection("tools");
          }}
          title="Measure a distance on the map"
        >
          <AppIcon name="measure" size={15} /> Measure
        </button>
        {/* The printable report was three taps away, inside the Ask section,
            and most people never found it. It is the thing people actually
            take away from a visit, so it sits here with the other things you
            do straight after finding a place. With nothing selected it
            reports on the centre of the view, like the two buttons before it. */}
        <button
          type="button"
          onClick={runHere(openReport)}
          title={needsPlace ? "A PDF report for the centre of this view" : "A PDF report for this place: download or print it"}
        >
          <AppIcon name="report" size={15} /> PDF report
        </button>
        {/* There was a 3D button here too. It did exactly what "Show 3D
            buildings" in Layers does, so the row had two switches for one
            thing; the Layers one stays, and the suggestion line below still
            offers 3D when it would help. */}
        <button
          type="button"
          onClick={() => toggle("guide")}
          aria-expanded={drawer === "guide"}
          aria-controls="quick-actions-guide"
          className={drawer === "guide" ? "quick-actions__open" : undefined}
          title="What each of these does, in one line each"
        >
          <AppIcon name="guide" size={15} /> Guide
        </button>
      </div>

      {drawer === "nearby" && (
        <div id="quick-actions-nearby" className="quick-actions__drawer" role="group" aria-label="Find nearby">
          <button
            type="button"
            className="quick-actions__drawer-chip"
            onClick={() => {
              setDrawer(null);
              runHere(() => showPlaceTab("nearby"))();
            }}
            title={needsPlace ? "Everything mapped around the centre of this view" : "Everything mapped around this place"}
          >
            🗺️ Everything nearby
          </button>
          {NEAR_ME_CHIPS.map((chip) => (
            <button
              key={chip.id}
              type="button"
              className="quick-actions__drawer-chip"
              disabled={nearMe.busy !== null}
              aria-busy={nearMe.busy === chip.id}
              title={`${chip.label} near you (or near the place on the map if your location is off)`}
              onClick={() => {
                void nearMe.search(chip).finally(() => setDrawer(null));
              }}
            >
              <span aria-hidden="true">{chip.icon}</span> {nearMe.busy === chip.id ? "Finding…" : chip.label}
            </button>
          ))}
        </div>
      )}

      {drawer === "guide" && (
        <div id="quick-actions-guide" className="quick-actions__drawer quick-actions__guide" role="note" aria-label="Quick guide">
          <ul>
            {GUIDE.map(([name, what]) => (
              <li key={name}>
                <strong>{name}</strong> {what}
              </li>
            ))}
          </ul>
          <div className="quick-actions__guide-foot">
            <button
              type="button"
              className="quick-actions__drawer-chip"
              onClick={() => {
                setDrawer(null);
                openHelp();
              }}
            >
              Full guide
            </button>
            <button type="button" className="quick-actions__drawer-chip" onClick={() => setDrawer(null)}>
              Close
            </button>
          </div>
        </div>
      )}

      {/* Was "to use the first three", which is no longer true and was never
          a useful sentence: it told you what you could not do rather than
          what you could. Only Directions needs a destination now, and the
          line says the thing worth knowing - that the other buttons will
          answer for whatever you have centred. */}
      {/* The "answers for the centre of the map" tip was removed: it sat over
          the map on every visit, and the Analyse panel already says which
          point each answer is measured from. */}

      {/* One suggestion, tied to this place, with the button that does it.
          See nextStep.ts for why it is one sentence and not a list. */}
      {!needsPlace && step && (
        <p className="quick-actions__next">
          <span className="quick-actions__next-text">{step.text}</span>
          <button type="button" className="quick-actions__next-go" onClick={runStep}>
            {step.label}
          </button>
        </p>
      )}
    </div>
  );
}
