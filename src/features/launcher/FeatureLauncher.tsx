import { AnimatePresence, motion } from "framer-motion";
import { useLauncherStore } from "@/stores/launcherStore";
import { useLocationStore } from "@/stores/locationStore";
import { useMapStore } from "@/stores/mapStore";
import { useShellStore } from "@/stores/shellStore";
import { useIntelTabStore } from "@/stores/intelTabStore";
import { useRouteStore } from "@/stores/routeStore";
import { useAiStore } from "@/stores/aiStore";
import { useReportStore } from "@/stores/reportStore";
import { useMeasureStore } from "@/stores/measureStore";
import { useGamesStore } from "@/stores/gamesStore";
import { useLiveLayerStore } from "@/stores/liveLayerStore";
import { useMapLifeStore } from "@/features/map/life/lifeStore";
import { useCommandPaletteStore } from "@/stores/commandPaletteStore";
import { useTourStore } from "@/features/tour/tourStore";
import { selectMapPoint } from "@/features/location/selectPoint";
import { FEATURED_PAIR_PATHS } from "@/features/compare/comparePairs";
import { useDialog } from "@/hooks/useDialog";
import { useMotionPreference } from "@/hooks/useMotionPreference";
import { overlayFade, panelRise } from "@/lib/motionVariants";
import { AppIcon, type IconName } from "@/components/AppIcon";
import type { IntelTab } from "@/stores/intelTabStore";
import "./FeatureLauncher.css";

/**
 * Everything you can do, on one screen (17 December 2026: "people unable to
 * understand where the remaining features [are] and how to use, make it easy
 * and simple and interactive").
 *
 * The features were all there, spread over a rail of five sections, seven
 * chips, a chat button, a tools palette and an overflow menu, so a visitor
 * found the two they stumbled on and never the rest. This is a picture menu:
 * every main feature as a big tile that says what it is for in one line and
 * does it when tapped. A tile that needs a place uses the one picked, or the
 * middle of the map when none is, the same as the quick actions.
 */
export interface LauncherTile {
  id: string;
  icon: IconName;
  title: string;
  body: string;
  /** Picks the middle of the map first when no place is chosen. */
  needsPlace?: boolean;
  run: () => void;
}

export function FeatureLauncher() {
  const isOpen = useLauncherStore((s) => s.isOpen);
  const close = useLauncherStore((s) => s.close);
  const hasPlace = useLocationStore((s) => !!s.selectedLocation);
  const openSection = useShellStore((s) => s.openSection);
  const setIntelTab = useIntelTabStore((s) => s.setTab);
  const openDirections = useRouteStore((s) => s.openPanel);
  const openCopilot = useAiStore((s) => s.openCopilot);
  const openReport = useReportStore((s) => s.open);
  const setMeasureMode = useMeasureStore((s) => s.setMode);
  const playGame = useGamesStore((s) => s.play);
  const openGames = useGamesStore((s) => s.open);
  const openPalette = useCommandPaletteStore((s) => s.open);
  const startTour = useTourStore((s) => s.start);
  const motionEnabled = useMotionPreference();
  const dialogRef = useDialog({ open: isOpen, onClose: close });

  const placeTab = (tab: IntelTab) => () => {
    setIntelTab(tab);
    openSection("place");
  };

  const groups: Array<{ title: string; tiles: LauncherTile[] }> = [
    {
      title: "Find a place",
      tiles: [
        {
          id: "search",
          icon: "search",
          title: "Search",
          body: 'An address, a landmark, a pin code or coordinates. Or ask: "biryani near Charminar".',
          run: () => window.setTimeout(() => document.querySelector<HTMLInputElement>(".search-bar__input")?.focus(), 50),
        },
        { id: "nearby", icon: "nearby", title: "Nearby places", body: "Hospitals, food, ATMs, fuel and more, closest first.", needsPlace: true, run: placeTab("nearby") },
        { id: "whats-here", icon: "whatsHere", title: "What's here", body: "A score for the place and what's mapped around it.", needsPlace: true, run: placeTab("overview") },
      ],
    },
    {
      title: "Ask the AI",
      tiles: [
        { id: "ask", icon: "ask", title: "Ask maNOWj", body: 'Ask anything: "how far is Golconda Fort?", "is it safe at night?"', run: () => openCopilot() },
        { id: "agents", icon: "agents", title: "AI agents", body: "Six agents explain the area, the property, getting there and more.", needsPlace: true, run: () => openSection("ai") },
        {
          id: "trip",
          icon: "trip",
          title: "Make My Trip",
          body: "A day plan of sights, food and parks, with directions to every stop.",
          needsPlace: true,
          run: () => {
            openSection("ai");
            window.setTimeout(() => document.querySelector(".trip-builder")?.scrollIntoView({ behavior: "smooth", block: "start" }), 350);
          },
        },
      ],
    },
    {
      title: "Check a property",
      tiles: [
        { id: "property", icon: "property", title: "Property & building", body: "What the building is, how tall, and the land it stands on.", needsPlace: true, run: placeTab("overview") },
        { id: "site", icon: "sitePlans", title: "Site plans", body: "Roads, construction and what's being built around it.", needsPlace: true, run: placeTab("site") },
        { id: "report", icon: "report", title: "PDF report", body: "Everything about the place, with a map, as a PDF to download.", needsPlace: true, run: () => openReport() },
      ],
    },
    {
      title: "Get around",
      tiles: [
        {
          id: "directions",
          icon: "directions",
          title: "Directions",
          body: "By car, on foot or by bike, with road problems on the way.",
          run: () => openDirections(useLocationStore.getState().selectedLocation ?? undefined),
        },
        {
          id: "traffic",
          icon: "traffic",
          title: "Live traffic",
          body: "Every road coloured by how fast it's moving now, with jams and closures.",
          run: () => {
            if (!useLiveLayerStore.getState().enabled.traffic) useLiveLayerStore.getState().toggle("traffic");
            openSection("layers");
          },
        },
        { id: "plan", icon: "plan", title: "Plan travel", body: "Flights, trains, buses, hotels and films, in India and abroad.", run: () => openSection("travel") },
        {
          id: "measure",
          icon: "measure",
          title: "Measure",
          body: "Distance or area: tap points on the map.",
          run: () => {
            setMeasureMode("distance");
            openSection("tools");
          },
        },
      ],
    },
    {
      title: "Explore the map",
      tiles: [
        { id: "layers", icon: "layers", title: "Satellite & layers", body: "Satellite photos, 3D buildings, live traffic, rain radar and old imagery.", run: () => openSection("layers") },
        {
          id: "compare",
          icon: "compare",
          title: "Compare cities",
          body: "Two cities side by side.",
          run: () => {
            window.location.href = FEATURED_PAIR_PATHS[0] ?? "/";
          },
        },
        { id: "tour", icon: "guide", title: "Take the tour", body: "A one-minute walk round the screen.", run: () => startTour() },
      ],
    },
    {
      title: "Play",
      tiles: [
        { id: "cricket", icon: "cricket", title: "Cricket Arena", body: "Toss, bat and bowl: a whole match against the computer.", run: () => playGame("cricket") },
        { id: "games", icon: "play", title: "All games", body: "maNOWj PLAY: quick games for a break.", run: () => openGames() },
        {
          id: "life",
          icon: "ships",
          title: "Ships & planes",
          body: "Boats sail the water and planes fly over, just for fun.",
          run: () => useMapLifeStore.getState().setEnabled(true),
        },
      ],
    },
  ];

  const run = (tile: LauncherTile) => {
    if (tile.needsPlace && !useLocationStore.getState().selectedLocation) {
      const [lon, lat] = useMapStore.getState().center;
      // As the quick actions do: the middle of the map, upgraded to its address when the lookup lands.
      void selectMapPoint(lat, lon, undefined, "Map centre");
    }
    close();
    tile.run();
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          className="launcher-overlay"
          variants={overlayFade}
          initial={motionEnabled ? "hidden" : false}
          animate="visible"
          exit="exit"
          onClick={close}
        >
          <motion.div
            ref={dialogRef}
            className="launcher"
            role="dialog"
            aria-modal="true"
            aria-labelledby="launcher-title"
            variants={panelRise}
            onClick={(e) => e.stopPropagation()}
          >
            <header className="launcher__head">
              <div>
                <h2 id="launcher-title">Everything you can do</h2>
                <p>
                  Tap one to start. {hasPlace ? "It works on the place you picked." : "Ones for a place use the middle of the map until you pick one."}
                </p>
              </div>
              <button type="button" className="launcher__close" onClick={close} aria-label="Close">
                ✕
              </button>
            </header>
            <div className="launcher__body">
              {groups.map((group) => (
                <section key={group.title} className="launcher__group" aria-label={group.title}>
                  <h3>{group.title}</h3>
                  <div className="launcher__tiles">
                    {group.tiles.map((tile) => (
                      <button key={tile.id} type="button" className="launcher__tile" onClick={() => run(tile)}>
                        <span className="launcher__icon">
                          <AppIcon name={tile.icon} size={22} />
                        </span>
                        <span className="launcher__text">
                          <strong>{tile.title}</strong>
                          <span>{tile.body}</span>
                        </span>
                      </button>
                    ))}
                  </div>
                </section>
              ))}
            </div>
            <footer className="launcher__foot">
              <button
                type="button"
                onClick={() => {
                  close();
                  openPalette();
                }}
              >
                <AppIcon name="search" size={16} /> Search every tool by name <kbd>Ctrl K</kbd>
              </button>
            </footer>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
