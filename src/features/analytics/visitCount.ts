import { inject, type BeforeSendEvent } from "@vercel/analytics";
import { refusedToBeCounted } from "./consent";

/**
 * The anonymous visit count: how many people really use the site.
 *
 * Google Analytics only ever saw the visitors who tapped Allow, so its
 * numbers were the size of the "yes" crowd, not of the audience (raised on
 * 6 December 2026: "some people are not clicking allow"). This counts every
 * visit with Vercel Web Analytics, the counting built into this site's host:
 *
 *   - no cookies, and nothing stored on the visitor's device;
 *   - visitors are told apart for one day by a code Vercel makes from the
 *     connection, which Vercel discards after 24 hours;
 *   - what is kept: the page, the site the visitor came from, country,
 *     region and city, device type, operating system and browser.
 *
 * Its script and its reports go to this site's own address
 * (/_vercel/insights), so the content security policy is unchanged.
 *
 * Who is NOT counted, on purpose:
 *   - anyone who said no to the banner while it asked "Can we count this
 *     visit?" (until 6 December 2026): they refused exactly this;
 *   - browsers sending Global Privacy Control or Do Not Track;
 *   - the admin page, so the owner's own checks are not visitors;
 *   - development and test builds.
 * People who block trackers in their browser block this too, and it is
 * deliberately not disguised to get past them.
 *
 * Nothing about a place leaves with it: the address is cut to the page
 * name (a shared link carries map coordinates in its query string), and no
 * custom events are sent, only page views.
 *
 * Two facts about Vercel's own script (read 6 December 2026), which the
 * banner's "stores nothing on your device" depends on:
 *   - it writes to localStorage ("__va_attribution") only when a site tags
 *     visitors with a user or group id; this site never does, and must not
 *     start, or that sentence on the banner and privacy page becomes false;
 *   - it does not check Do Not Track or Global Privacy Control itself, so
 *     browserAsksNotToBeTracked below is the only thing honouring them.
 */

type NavigatorWithSignals = Navigator & { globalPrivacyControl?: boolean; msDoNotTrack?: string };

/** True when the browser asks not to be tracked, by either signal. */
export function browserAsksNotToBeTracked(nav: NavigatorWithSignals | undefined, win?: { doNotTrack?: string | null }): boolean {
  if (!nav) return false;
  if (nav.globalPrivacyControl === true) return true;
  const dnt = nav.doNotTrack ?? win?.doNotTrack ?? nav.msDoNotTrack;
  return dnt === "1" || dnt === "yes";
}

/**
 * The page address as it is counted: origin and path only. A query string
 * or hash can carry coordinates (shared links do), so neither is sent. The
 * admin page is not counted at all.
 */
export function countedPage(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.pathname === "/admin" || parsed.pathname.startsWith("/admin/")) return null;
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return null;
  }
}

/** Vercel's beforeSend hook: every page view goes through countedPage. */
export function beforeSend(event: BeforeSendEvent): BeforeSendEvent | null {
  if (event.type !== "pageview") return null;
  const url = countedPage(event.url);
  return url === null ? null : { ...event, url };
}

export interface VisitCountEnv {
  production: boolean;
  nav?: NavigatorWithSignals;
  win?: { doNotTrack?: string | null };
  refused: () => boolean;
  start: typeof inject;
}

let started = false;

/**
 * Starts the count, once per page load, when it is allowed. Returns whether
 * it started. Never throws: a counter must not be able to break the page.
 */
export function startVisitCount(env?: Partial<VisitCountEnv>): boolean {
  try {
    const production = env?.production ?? import.meta.env.PROD;
    const nav = env?.nav ?? (typeof navigator === "undefined" ? undefined : navigator);
    const win = env?.win ?? (typeof window === "undefined" ? undefined : (window as { doNotTrack?: string | null }));
    const refused = env?.refused ?? refusedToBeCounted;
    const start = env?.start ?? inject;

    if (started || !production) return false;
    if (refused() || browserAsksNotToBeTracked(nav, win)) return false;
    started = true;
    start({ mode: "production", beforeSend });
    return true;
  } catch {
    return false;
  }
}

/** For tests only: forget that the count started. */
export function resetVisitCountForTests(): void {
  started = false;
}
