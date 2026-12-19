import { expect, test, type Page } from "@playwright/test";
import { skipNotices, stubApi } from "./fixtures";

/*
  Reported 17 December 2026: "cricket game people unable to play". On a
  phone the shot buttons were below the screen, a finger on the pitch could
  not scroll down to them (it plays the game), and starting needed a tap
  "on the ground" with no button to press.

  19 December 2026: Cricket Arena. The game is a whole match now: a menu
  (overs, level, team), the toss, an innings each way and the result.
*/

async function openArena(page: Page) {
  await stubApi(page);
  await skipNotices(page);
  await page.goto("/");
  await page.getByRole("button", { name: "More options" }).click();
  await page.getByRole("menuitem", { name: /maNOWj PLAY/i }).click();
  const card = page.locator(".play-hub__card, article, li").filter({ has: page.getByRole("heading", { name: "Cricket Arena" }) }).first();
  await card.getByRole("button", { name: "Play", exact: true }).click();
}

/** After the toss: bat if you can choose, otherwise go on with what the other side chose. */
async function throughTheToss(page: Page, choice: "🏏 Bat first" | "🎯 Bowl first") {
  await page.getByRole("button", { name: "▶ Play match" }).click();
  await page.getByRole("button", { name: "Heads" }).click();
  const choose = page.getByRole("button", { name: choice });
  const goOn = page.locator(".cp-arena .cp-start");
  await expect(goOn.first()).toBeVisible();
  if (await choose.isVisible()) await choose.click();
  else await goOn.click();
}

test.describe("cricket: Cricket Arena", () => {
  test("opens on its menu, fits a screen, and plays in your team's colours", async ({ page }) => {
    // The 3D stadium on a software-drawn phone screen is slow to start: room for the first ball and a pause.
    test.setTimeout(120_000);
    await openArena(page);

    const viewport = page.viewportSize()!;
    const play = page.getByRole("button", { name: "▶ Play match" });
    await expect(play).toBeVisible();
    await expect(page.locator(".cp-arena__title")).toHaveText(/CRICKET\s*ARENA/);
    // Every control is on the screen without scrolling.
    for (const name of ["▶ Play match", "DEFEND", "STROKE", "LOFT"]) {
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

    // A first match is two overs a side, on Easy.
    await expect(page.getByRole("group", { name: "Match format" }).getByRole("button", { name: "2", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("button", { name: "Easy" })).toHaveAttribute("aria-pressed", "true");
    // No scoreboard until the toss has decided who bats.
    await expect(page.locator(".cp-tv")).toBeHidden();
    await page.getByLabel("Your team").selectOption("AUS");
    await expect(page.locator(".cp-arena .cp-prompt__vs")).toContainText("Australia v");
    // Changing the overs keeps the side you were about to play.
    const vs = await page.locator(".cp-arena .cp-prompt__vs").textContent();
    await page.getByRole("group", { name: "Match format" }).getByRole("button", { name: "5", exact: true }).click();
    await expect(page.locator(".cp-arena .cp-prompt__vs")).toHaveText(vs!);

    await throughTheToss(page, "🏏 Bat first");
    const start = page.getByRole("button", { name: "▶ Start batting" });
    const bowl = page.getByRole("button", { name: "BOWL" });
    await expect(start.or(bowl)).toBeVisible();
    if (await start.isVisible()) {
      // You bat: your colours on the scoreboard, and the ball is bowled at you.
      await expect(page.locator(".cp-tv__team")).toHaveText("AUS");
      await start.click();
      await expect(start).toBeHidden();
    } else {
      // They bat first: your team bowls. BOWL starts the needle, RELEASE lets the ball go.
      await expect(page.locator(".cp-tv__team")).not.toHaveText("AUS");
      await bowl.click();
      await page.getByRole("button", { name: "RELEASE" }).click();
    }
    // The ball is on its way: the bowler's type and speed show.
    await expect(page.locator(".cp-bowler")).toBeVisible({ timeout: 4000 });

    // Pause during the ball: it waits for the ball to be dead, then nothing is bowled until Resume.
    const paused = page.getByRole("dialog", { name: "Paused" });
    await page.getByRole("button", { name: "Pause the match" }).click();
    // Still in the air: it says it will pause; already dead (a slow screen): it pauses at once.
    await expect(page.getByRole("status").filter({ hasText: "Pausing after this ball" }).or(paused)).toBeVisible();
    await expect(paused).toBeVisible({ timeout: 10_000 });
    const overs = await page.locator(".cp-tv__ov").textContent();
    await page.waitForTimeout(3000);
    await expect(page.locator(".cp-tv__ov")).toHaveText(overs!);
    await paused.getByRole("button", { name: "▶ Resume" }).click();
    await expect(paused).toBeHidden();
  });

  test("a whole one-over match: the toss, an innings each way, the scorecards and the result", async ({ page }, testInfo) => {
    // Two innings in real time: about a minute. Once is enough to know the match holds together.
    test.skip(testInfo.project.name !== "desktop", "the long match runs on the desktop screen only");
    test.setTimeout(240_000);
    await openArena(page);
    await page.getByRole("group", { name: "Match format" }).getByRole("button", { name: "1", exact: true }).click();
    await throughTheToss(page, "🎯 Bowl first");

    /** Plays until the innings ends: bowls when it's your ball, accepts an umpire's decision, and lets the computer bowl to you. */
    const playInnings = async () => {
      const until = Date.now() + 150_000;
      let bowled = 0;
      while (Date.now() < until) {
        if (await page.locator(".cp-arena").filter({ hasText: "Innings break" }).isVisible()) return "break";
        if (await page.locator(".round-summary").isVisible()) return "result";
        const accept = page.getByRole("button", { name: "Accept" });
        const start = page.getByRole("button", { name: "▶ Start batting" });
        const bowl = page.getByRole("button", { name: "BOWL" });
        if (await accept.isVisible()) await accept.click();
        else if (await start.isVisible()) await start.click();
        else if ((await bowl.isVisible()) && (await bowl.isEnabled())) {
          await bowl.click();
          await page.waitForTimeout(330);
          await page.getByRole("button", { name: "RELEASE" }).click();
          bowled += 1;
          // The bowler's figures move on with the ball.
          await expect(page.locator(".cp-strip__bowl")).toBeVisible();
        } else await page.waitForTimeout(300);
      }
      throw new Error(`the innings did not finish (${bowled} balls bowled by you)`);
    };

    const first = await playInnings();
    if (first === "break") {
      const breakBox = page.locator(".cp-arena").filter({ hasText: "Innings break" });
      await expect(breakBox).toContainText(/need \d+ to win off 6 balls/);
      // The scoreboard says the first innings is over: an over bowled, or the side all out.
      await expect(page.locator(".cp-tv__ov")).toHaveText(/^(1\.0|0\.[0-5])$/);
      await breakBox.locator(".cp-start").click();
      await expect(page.locator(".cp-tv__chase")).toContainText(/Need \d+ off 6/);
      await playInnings();
    }
    const summary = page.locator(".round-summary");
    await expect(summary).toBeVisible();
    await expect(summary.locator(".round-summary__headline")).toHaveText(/won by \d+ (runs?|wickets?)|Match tied!/);
    const lines = summary.locator(".round-summary__lines li");
    await expect(lines).toHaveCount(4);
    await expect(lines.nth(0)).toContainText("batting:");
    await expect(lines.nth(1)).toContainText("Bowling:");
    await expect(summary.getByRole("button", { name: "Play again" })).toBeVisible();
  });
});
