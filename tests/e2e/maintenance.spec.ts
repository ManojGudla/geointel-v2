import { expect, test } from "@playwright/test";
import { skipNotices, stubApi } from "./fixtures";

/**
 * MOCK end-to-end check: the real built site in a real browser, with the
 * maintenance setting answered by this file. Reported 7 December 2026: the
 * owner's line gaps and bold words did not show on the maintenance page.
 */

test("the maintenance page shows the owner's line breaks, gaps and bold words", async ({ page }) => {
  await skipNotices(page);
  await stubApi(page);
  // Registered after stubApi, so it answers first.
  await page.route("**/api/admin/maintenance", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        ok: true,
        maintenance: {
          enabled: true,
          type: "scheduled",
          title: "Scheduled Maintenance",
          message: "We are making **some improvements**.\nBack soon.\n\nకొంచెం సమయం ఇవ్వండి.",
          estimatedEnd: "About 30 minutes",
          supportInfo: "support@manowj.com",
          showStatus: true,
          showCountdown: false,
          startedAt: "2026-12-07T14:07:00.000Z",
          updatedAt: "2026-12-07T14:07:00.000Z",
        },
      }),
    })
  );

  await page.goto("/");
  const message = page.locator(".maintenance-page__message");
  await expect(message).toBeVisible();
  await expect(message.locator("strong")).toHaveText("some improvements");
  await expect(message.locator(":scope > p")).toHaveCount(2);
  await expect(message.locator("br")).toHaveCount(1);
  await expect(message.locator(":scope > p").nth(1)).toHaveText("కొంచెం సమయం ఇవ్వండి.");
  await expect(message).not.toContainText("**");
});
