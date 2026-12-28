import { expect, test } from "@playwright/test";
import { HITEC, skipNotices, stubApi } from "./fixtures";

/*
  "Everything you can do" (17 December 2026: "people unable to understand
  where the remaining features [are] and how to use"). MOCK answers from the
  fixtures.
*/
test("All features shows every feature as a tile, and a tile does what it says", async ({ page }) => {
  await stubApi(page);
  await skipNotices(page);
  await page.goto(`/?lat=${HITEC.lat}&lon=${HITEC.lon}&s=place`);

  await page.getByRole("button", { name: /All features/ }).click();
  const launcher = page.getByRole("dialog", { name: "Everything you can do" });
  await expect(launcher).toBeVisible();
  await expect(launcher.locator(".launcher__tile")).toHaveCount(19);

  // The PDF report, one tap away.
  await launcher.getByRole("button", { name: /^PDF report/ }).click();
  await expect(launcher).toBeHidden();
  await expect(page.getByRole("dialog", { name: "Area report" })).toBeVisible();
  await page.getByRole("dialog", { name: "Area report" }).getByRole("button", { name: "Close" }).click();

  // The cricket game, straight in.
  await page.getByRole("button", { name: /All features/ }).click();
  await page.getByRole("dialog", { name: "Everything you can do" }).getByRole("button", { name: /^Cricket Arena/ }).click();
  // Cricket Arena opens on its menu.
  await expect(page.getByRole("button", { name: /^▶ Play/ })).toBeVisible();
});

/*
  maNOWj PLAY's own addresses (28 December 2026): a link to a game opens it.
  A first visit, as from a shared link, with no notices skipped: the
  "free for everyone" notice waits for the visitor's first visit to the map.
*/
test("a link to /play/cricket opens Cricket Arena, and /play opens the games", async ({ page }) => {
  await stubApi(page);
  await page.goto("/play/cricket");
  await expect(page).toHaveTitle("Cricket Arena: free 3D cricket game | maNOWj GeoIntel");
  const games = page.getByRole("dialog", { name: "maNOWj PLAY" });
  await expect(games).toBeVisible();
  await expect(games.getByRole("button", { name: /^▶ Play/ })).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Free for everyone to use" })).toHaveCount(0);

  await page.goto("/play");
  await expect(page).toHaveTitle("maNOWj PLAY: 10 free games in your browser | maNOWj GeoIntel");
  await expect(page.getByRole("dialog", { name: "maNOWj PLAY" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Cricket Arena" })).toBeVisible();
});
