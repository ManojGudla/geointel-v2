import type { MapIncident } from "@/services/live";
import { INCIDENT_ICON } from "./incidentIcons";

/**
 * What a live incident says when its icon is tapped (19 December 2026: "real
 * time incidents also not working"): what it is, where, how much time it
 * adds and how much road, since when and until when, and whose data it is.
 * Built from text nodes only: TomTom's words are put on the page as words,
 * never as markup.
 */

/** "under a minute", "4 min", "1 h 5 min". */
export function formatDelay(seconds: number): string {
  if (seconds < 60) return "under a minute";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}

/** "300 m", "2.1 km". */
export function formatRoadLength(metres: number): string {
  if (metres < 1000) return `${Math.max(10, Math.round(metres / 10) * 10)} m`;
  return `${(metres / 1000).toFixed(1)} km`;
}

/** "16 Dec, 19:50", in the visitor's own time zone unless one is given. */
export function formatWhen(iso: string, timeZone?: string): string | null {
  const time = Date.parse(iso);
  if (Number.isNaN(time)) return null;
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false, ...(timeZone ? { timeZone } : {}) }).format(time);
}

/** The facts under the title, each a short line. */
export function incidentFacts(incident: MapIncident, timeZone?: string): string[] {
  const facts: string[] = [];
  if (incident.delaySeconds) facts.push(`Adds about ${formatDelay(incident.delaySeconds)}`);
  if (incident.lengthMeters) facts.push(`${formatRoadLength(incident.lengthMeters)} of road`);
  const since = incident.startTime ? formatWhen(incident.startTime, timeZone) : null;
  if (since) facts.push(`Since ${since}`);
  const until = incident.endTime ? formatWhen(incident.endTime, timeZone) : null;
  if (until) facts.push(`Expected to end ${until}`);
  return facts;
}

/** The card, as page elements. */
export function incidentCardElement(incident: MapIncident, checkedAt?: string, doc: Document = document, timeZone?: string): HTMLElement {
  const card = doc.createElement("div");
  card.className = "incident-card";
  const title = doc.createElement("strong");
  title.className = "incident-card__title";
  title.textContent = `${INCIDENT_ICON[incident.kind].sign} ${incident.title}`;
  card.appendChild(title);
  if (incident.detail) {
    const detail = doc.createElement("p");
    detail.className = "incident-card__detail";
    detail.textContent = incident.detail;
    card.appendChild(detail);
  }
  const facts = incidentFacts(incident, timeZone);
  if (facts.length) {
    const list = doc.createElement("ul");
    list.className = "incident-card__facts";
    for (const fact of facts) {
      const item = doc.createElement("li");
      item.textContent = fact;
      list.appendChild(item);
    }
    card.appendChild(list);
  }
  const source = doc.createElement("p");
  source.className = "incident-card__source";
  const checked = checkedAt ? formatWhen(checkedAt, timeZone) : null;
  source.textContent = `Live from TomTom Traffic${checked ? `, checked ${checked}` : ""}`;
  card.appendChild(source);
  return card;
}
