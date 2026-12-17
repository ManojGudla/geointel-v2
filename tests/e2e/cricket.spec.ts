import { expect, test } from "@playwright/test";
import { skipNotices, stubApi } from "./fixtures";

/*
  Reported 17 December 2026: "cricket game people unable to play". On a
  phone the shot buttons were below the screen, a finger on the pitch could
  not scroll down to them (it plays the game), and starting needed a tap
  "on the ground" with no button to press.
*/
test.describe("cricket: Super Chase", () => {
  test("fits a screen, starts from a button, and plays in your team's colours", async ({ page }) => {
    await stubApi(page);
    await skipNotices(page);
    await page.goto("/");
    await page.getByRole("button", { name: "More options" }).click();
    await page.getByRole("menuitem", { name: /maNOWj PLAY/i }).click();
    const card = page.locator(".play-hub__card, article, li").filter({ has: page.getByRole("heading", { name: "Cricket: Super Chase" }) }).first();
    await card.getByRole("button", { name: "Play", exact: true }).click();

    const viewport = page.viewportSize()!;
    const start = page.getByRole("button", { name: "▶ Start batting" });
    await expect(start).toBeVisible();
    // Every control is on the screen without scrolling.
    for (const name of ["▶ Start batting", "DEFEND", "STROKE", "LOFT"]) {
      const box = (await page.getByRole("button", { name }).first().boundingBox())!;
      expect(box.y, name).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height, name).toBeLessThanOrEqual(viewport.height);
    }

    // On a phone the header is one line; the game's description is one tap away.
    if (viewport.width <= 640) {
      const about = page.locator(".play__title p");
      await expect(about).toBeHidden();
      await page.getByRole("button", { name: "About this game" }).click();
      await expect(about).toBeVisible();
      await page.getByRole("button", { name: "About this game" }).click();
    }

    // A first match starts on Easy.
    await expect(page.getByRole("button", { name: "Easy" })).toHaveAttribute("aria-pressed", "true");
    await page.getByLabel("Your team").selectOption("AUS");
    await expect(page.locator(".cp-tv__team")).toHaveText("AUS");
    await expect(page.locator(".cp-prompt__vs")).toContainText("Australia v");

    await start.click();
    await expect(start).toBeHidden();
    // The ball is on its way: the bowler's type and speed show.
    await expect(page.locator(".cp-bowler")).toBeVisible({ timeout: 4000 });
  });
});
