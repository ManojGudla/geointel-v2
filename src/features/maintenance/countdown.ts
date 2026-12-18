/**
 * The maintenance page's countdown (17 December 2026). The admin switch
 * "Show countdown" was saved but did nothing: the page only repeated the
 * "Estimated completion" text.
 *
 * That text is typed freely ("About 30 minutes", "10:30 PM IST", "Later
 * today"), so the countdown reads a time from it where there is one:
 *
 *  - a length of time, counted from when the estimate was saved:
 *    "About 30 minutes", "1 hour", "1h 30m", "an hour", "half an hour",
 *    "1.5 hours";
 *  - a clock time: "10:30 PM", "22:30", "10 pm IST". India time unless it
 *    says UTC or GMT, since the owner sets it from India; a time already
 *    past when it was saved means the next day;
 *  - a full date and time: "2026-12-17T22:30+05:30".
 *
 * Anything else ("Later today", "Soon") has no countdown, and the page
 * shows the text alone, as before.
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const INDIA_OFFSET_MS = 5.5 * HOUR;

function lengthOfTime(text: string): number | null {
  if (/\bhalf an? hour\b/.test(text)) return 30 * MINUTE;
  let total = 0;
  let found = false;
  const hours = /(\d+(?:\.\d+)?|an?)\s*(?:h|hr|hrs|hour|hours)\b/.exec(text);
  if (hours) {
    total += (hours[1] === "a" || hours[1] === "an" ? 1 : Number(hours[1])) * HOUR;
    found = true;
  }
  const minutes = /(\d+)\s*(?:m|min|mins|minute|minutes)\b/.exec(text);
  if (minutes) {
    total += Number(minutes[1]) * MINUTE;
    found = true;
  }
  return found && total > 0 && total <= 7 * 24 * HOUR ? total : null;
}

function clockTime(text: string, setAt: Date): Date | null {
  const twelve = /\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/.exec(text);
  const twentyFour = /\b([01]?\d|2[0-3]):([0-5]\d)\b/.exec(text);
  let hour: number;
  let minute: number;
  if (twelve) {
    hour = Number(twelve[1]) % 12 + (twelve[3] === "pm" ? 12 : 0);
    minute = Number(twelve[2] ?? 0);
    if (Number(twelve[1]) > 12 || minute > 59) return null;
  } else if (twentyFour) {
    hour = Number(twentyFour[1]);
    minute = Number(twentyFour[2]);
  } else {
    return null;
  }
  const offset = /\b(?:utc|gmt)\b/.test(text) ? 0 : INDIA_OFFSET_MS;
  // That clock time on the day the estimate was saved, in its time zone.
  const local = new Date(setAt.getTime() + offset);
  let end = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), hour, minute) - offset;
  if (end < setAt.getTime() - MINUTE) end += 24 * HOUR;
  return new Date(end);
}

/** When the maintenance should end, read from the estimate, or null when it names no time. */
export function estimatedEndTime(estimate: string | null | undefined, setAt: Date): Date | null {
  const text = (estimate ?? "").trim().toLowerCase();
  if (!text) return null;
  if (/^\d{4}-\d{2}-\d{2}t\d{2}:\d{2}/.test(text)) {
    const at = Date.parse(estimate!.trim());
    return Number.isFinite(at) ? new Date(at) : null;
  }
  const clock = clockTime(text, setAt);
  if (clock) return clock;
  const length = lengthOfTime(text);
  return length === null ? null : new Date(setAt.getTime() + length);
}

/** "1 h 05 min", "23 min 10 s", "45 s"; null once the time has passed. */
export function formatCountdown(ms: number): string | null {
  if (ms <= 0) return null;
  const seconds = Math.ceil(ms / 1000);
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (h > 0) return `${h} h ${String(m).padStart(2, "0")} min`;
  if (m > 0) return `${m} min ${String(s).padStart(2, "0")} s`;
  return `${s} s`;
}
