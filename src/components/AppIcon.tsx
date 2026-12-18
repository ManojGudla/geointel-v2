import type { LucideIcon, LucideProps } from "lucide-react";
import {
  Bot,
  Building2,
  ChartColumn,
  CircleHelp,
  Clapperboard,
  Construction,
  Ellipsis,
  FileDown,
  Gamepad2,
  GitCompareArrows,
  Layers,
  LayoutGrid,
  Lightbulb,
  LocateFixed,
  MapPin,
  MapPinned,
  MessagesSquare,
  Navigation,
  Plane,
  Route,
  Ruler,
  Search,
  Ship,
  Sparkles,
  TrafficCone,
  Trophy,
  WandSparkles,
} from "lucide-react";

/**
 * One icon set for the whole app (17 December 2026: "change the layout,
 * and icons"). The navigation used emoji, which every phone draws in its
 * own style and size, so the same button looked different on Android,
 * iPhone and Windows, and never matched the text beside it. These are
 * Lucide's line icons (ISC licence): one stroke width, drawn in the text's
 * own colour, hidden from screen readers because every one sits beside its
 * words.
 */
export const ICONS = {
  explore: MapPin,
  layers: Layers,
  analyse: Ruler,
  ai: Sparkles,
  plan: Plane,
  features: LayoutGrid,
  help: CircleHelp,
  more: Ellipsis,
  directions: Navigation,
  whatsHere: ChartColumn,
  sitePlans: Construction,
  nearby: MapPinned,
  measure: Ruler,
  report: FileDown,
  guide: Lightbulb,
  play: Gamepad2,
  agents: Bot,
  search: Search,
  property: Building2,
  trip: Route,
  ask: MessagesSquare,
  compare: GitCompareArrows,
  locate: LocateFixed,
  movies: Clapperboard,
  cricket: Trophy,
  magic: WandSparkles,
  traffic: TrafficCone,
  ships: Ship,
} satisfies Record<string, LucideIcon>;

export type IconName = keyof typeof ICONS;

export function AppIcon({ name, size = 20, strokeWidth = 2, ...rest }: { name: IconName } & Omit<LucideProps, "ref">) {
  const Icon = ICONS[name];
  return <Icon size={size} strokeWidth={strokeWidth} aria-hidden="true" focusable="false" {...rest} />;
}
