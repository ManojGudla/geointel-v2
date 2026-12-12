/**
 * Analytics, and the consent it depends on.
 *
 * Google Tag Manager loads Google Analytics, which sets cookies and reports
 * visits to Google. That is a real change to what this site does with a
 * visitor, and the Privacy page has to stop saying otherwise - it previously
 * stated, as a checkable fact, that there were no analytics and no
 * third-party tags at all.
 *
 * Two decisions keep this honest rather than merely legal-looking:
 *
 *   NOTHING LOADS BEFORE A CHOICE. Tag Manager is not on the page until the
 *   visitor accepts. A banner that loads the tracker first and asks second is
 *   the pattern everyone complains about, and it would make the Privacy page
 *   false for every visitor who declines.
 *
 *   DECLINING STICKS. The choice is remembered, so a visitor who says no is
 *   not asked again on every page load until they give in.
 *
 * One thing does run before a choice, and the banner says so in its first
 * words: the anonymous visit count (visitCount.ts). It sets no cookies,
 * stores nothing on the device and keeps no address, and it exists because
 * counting only the visitors who tap Allow left the real number unknown.
 *
 * If VITE_GTM_ID is not set, none of this runs and no banner appears - the
 * site behaves exactly as it did before. That is what makes it safe to deploy
 * this code before the container even exists.
 */

/*
  Two keys, because the question changed on 6 December 2026.

  v1 answered "Can we count this visit?": a "denied" there refused being
  counted at all, so it still means exactly that - no Google Analytics, no
  error reports, and no anonymous visit count either (refusedToBeCounted).

  v2 answers the banner as it reads now: visits are counted anonymously for
  everyone, and the question is only about Google Analytics and error
  reports. A "denied" there turns those off; the anonymous count, which the
  banner states up front, carries on.
*/
const STORAGE_KEY = "manowj.consent.v1";
const STORAGE_KEY_V2 = "manowj.consent.v2";

export type ConsentChoice = "granted" | "denied";

function readKey(key: string): ConsentChoice | null {
  const raw = localStorage.getItem(key);
  return raw === "granted" || raw === "denied" ? raw : null;
}

/** The container id, from the environment. Not a secret - it ships in the page. */
export function gtmId(): string | null {
  const raw = import.meta.env.VITE_GTM_ID as string | undefined;
  const id = raw?.trim();
  // A blank or placeholder value must behave exactly like "not configured",
  // or a half-finished env var silently ships a broken tag.
  if (!id || !/^GTM-[A-Z0-9]+$/i.test(id)) return null;
  return id;
}

/**
 * The Sentry DSN, from the environment. Not a secret: it ships in the page.
 *
 * Shape-checked for the same reason gtmId() is. A DSN is a URL of the form
 * https://<key>@<host>/<project-id>, and anything else cannot possibly
 * initialise. Without this check a half-finished env var (a "TODO", a
 * copied placeholder, a DSN pasted with the trailing project id missing)
 * counted as "analytics is configured", which put a consent banner in front
 * of every visitor asking permission for a thing that was then going to
 * fail. Asking for consent you cannot honour is worse than not asking.
 */
export function sentryDsn(): string | null {
  const raw = import.meta.env.VITE_SENTRY_DSN as string | undefined;
  const dsn = raw?.trim();
  if (!dsn) return null;
  if (!/^https:\/\/[^@/\s]+@[^/\s]+\/\d+$/.test(dsn)) return null;
  return dsn;
}

export function analyticsAvailable(): boolean {
  return gtmId() !== null || sentryDsn() !== null;
}

/** The visitor's answer about Google Analytics and error reports, under either wording. */
export function readConsent(): ConsentChoice | null {
  try {
    return readKey(STORAGE_KEY_V2) ?? readKey(STORAGE_KEY);
  } catch {
    // Storage blocked. Treat it as "not asked yet" rather than as consent -
    // the safe direction when we cannot know.
    return null;
  }
}

export function writeConsent(choice: ConsentChoice): void {
  try {
    localStorage.setItem(STORAGE_KEY_V2, choice);
  } catch {
    // The choice applies to this page load even if it cannot be remembered.
  }
}

/**
 * Whether this browser said no to "Can we count this visit?", the banner's
 * question until 6 December 2026. Such a visitor is never counted, not even
 * anonymously, and is not asked again. Blocked storage reads as "no answer";
 * the visit count then runs, as the banner on screen says it does.
 */
export function refusedToBeCounted(): boolean {
  try {
    return readKey(STORAGE_KEY_V2) === null && readKey(STORAGE_KEY) === "denied";
  } catch {
    return false;
  }
}

/** Whether the banner should be shown: only when there is something to consent to. */
export function shouldAskConsent(choice: ConsentChoice | null): boolean {
  return analyticsAvailable() && choice === null;
}

let loaded = false;
let sentryEnabled = false;

/**
 * Loads Tag Manager, once, from Google's own domain.
 *
 * Deliberately NOT the copy-paste snippet Google gives you. That snippet is an
 * inline <script>, and this site's Content-Security-Policy is `script-src
 * 'self'` with no 'unsafe-inline' - the browser would silently refuse to run
 * it, exactly as it once refused the blank-page recovery guard. Building the
 * same thing with DOM calls from an already-trusted module means the policy
 * only has to allow Google's domain, not inline script everywhere.
 */
export function loadTagManager(id: string, doc: Document = document): boolean {
  if (loaded) return false;
  loaded = true;

  const w = doc.defaultView as (Window & { dataLayer?: unknown[] }) | null;
  if (!w) return false;

  w.dataLayer = w.dataLayer ?? [];
  w.dataLayer.push({ "gtm.start": Date.now(), event: "gtm.js" });

  const script = doc.createElement("script");
  script.async = true;
  script.src = `https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(id)}`;
  doc.head.appendChild(script);
  return true;
}

/**
 * Initialize Sentry error tracking once user consents.
 * This mirrors the privacy-first approach of Tag Manager:
 * Nothing loads until the user opts in.
 */
export async function enableSentry(): Promise<boolean> {
  if (sentryEnabled) return false;
  sentryEnabled = true;

  /*
    No address to report to, nothing to load. This used to download the
    whole of Sentry (about 160 KB compressed) and then find there was no
    DSN, on every visit that accepted cookies: on a phone, bandwidth taken
    from the map tiles for nothing (reported slow, 28 November 2026). And
    only `init` is taken from it, so the build keeps only what init needs.
  */
  const dsn = sentryDsn();
  if (!dsn) return true;
  try {
    const { init } = await import("@sentry/react");
    init({
      dsn,
      environment: import.meta.env.MODE,
      tracesSampleRate: 0.1,
    });
  } catch (error) {
    // Sentry not configured or import failed, continue silently
    console.error("[sentry] initialization failed", error);
  }
  return true;
}

/** Test seam: lets a test start from a clean slate. */
export function resetLoadedForTests(): void {
  loaded = false;
  sentryEnabled = false;
}
