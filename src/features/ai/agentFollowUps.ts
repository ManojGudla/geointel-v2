import type { AgentKind } from "@/types/ai";

/**
 * What to ask next, under each agent's answer (17 December 2026: "more
 * interactive ai agents"). An agent answered once and stopped; the next
 * question had to be thought of and typed. Each of these is a question Ask
 * maNOWj answers from the map itself (nearest, near here, how far), so a
 * tap gives a real answer with Directions, not a second AI guess.
 */
export const FOLLOW_UPS: Record<AgentKind, string[]> = {
  search: ["Where can I eat near here?", "Where is the nearest hospital?", "Bus stops near here"],
  gis: ["Shops near here", "Where is the nearest school?", "Parks near here"],
  property: ["Where is the nearest bank?", "Shops near here", "Where is the nearest police station?"],
  navigation: ["Where is the nearest fuel station?", "Where is the nearest ATM?", "Bus stops near here"],
  travel: ["Hotels near here", "Where can I eat near here?", "Where is the nearest pharmacy?"],
  makeMyTrip: ["Cafés near here", "Parks near here", "Where is the nearest ATM?"],
};
