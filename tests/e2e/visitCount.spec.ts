import { expect, test, type Page } from "@playwright/test";
import { HITEC, stubApi } from "./fixtures";

/**
 * MOCK end-to-end checks of the anonymous visit count, on the real built
 * site. Vercel's counting script only exists on Vercel, so it is answered
 * here by a stand-in that records that it ran; what Vercel then does with a
 * page view is Vercel's, and is not tested here.
 */

const SCRIPT = "**/_vercel/insights/script.js";

/** First-visit notices other than the consent banner, so the map is in view. */
async function skipOtherNotices(page: Page): Promise<void> {
  await page.addInitScript(() => {
    try {
      localStorage.setItem("geointel.freeNoticeSeen.v1", "1");
      localStorage.setItem("geointel.onboardingDone.v1", "1");
      localStorage.setItem("manowj.starter.dismissed.v1", "1");
    } catch {
      /* storage blocked */
    }
  });
}

async function watchCountScript(page: Page): Promise<string[]> {
  const asked: string[] = [];
  await page.route(SCRIPT, (route) => {
    asked.push(route.request().url());
    return route.fulfill({ status: 200, contentType: "text/javascript", body: "window.__countScriptRan = true;" });
  });
  return asked;
}

test("a first-time visitor is counted, and a shared link's coordinates are not sent", async ({ page }) => {
  await skipOtherNotices(page);
  await stubApi(page);
  const asked = await watchCountScript(page);

  await page.goto(`/?lat=${HITEC.lat}&lon=${HITEC.lon}&s=ai`);
  await page.waitForFunction(() => (window as { __countScriptRan?: boolean }).__countScriptRan === true);
  expect(asked).toHaveLength(1);

  // The page view filter queued for Vercel's script: run it on the address
  // the visitor arrived at, coordinates and all.
  const sent = await page.evaluate(
    ({ lat, lon }) => {
      const queue = (window as { vaq?: [string, unknown][] }).vaq ?? [];
      const entry = queue.find((item) => item[0] === "beforeSend");
      const filter = entry?.[1] as ((event: { type: string; url: string }) => { url: string } | null) | undefined;
      return filter ? filter({ type: "pageview", url: `${location.origin}/?lat=${lat}&lon=${lon}&s=ai` }) : "no filter queued";
    },
    { lat: HITEC.lat, lon: HITEC.lon }
  );
  expect(sent).toEqual({ type: "pageview", url: `${new URL(page.url()).origin}/` });
});

test("someone who said no to 'Can we count this visit?' is never counted", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("manowj.consent.v1", "denied"));
  await skipOtherNotices(page);
  await stubApi(page);
  const asked = await watchCountScript(page);

  await page.goto("/");
  await page.waitForLoadState("load");
  await expect(page.getByPlaceholder(/Type an address or a question/)).toBeVisible();
  await page.waitForTimeout(1000);
  expect(asked).toEqual([]);
});

test("a browser sending Global Privacy Control is never counted", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(Navigator.prototype, "globalPrivacyControl", { get: () => true }));
  await skipOtherNotices(page);
  await stubApi(page);
  const asked = await watchCountScript(page);

  await page.goto("/");
  await page.waitForLoadState("load");
  await expect(page.getByPlaceholder(/Type an address or a question/)).toBeVisible();
  await page.waitForTimeout(1000);
  expect(asked).toEqual([]);
});
