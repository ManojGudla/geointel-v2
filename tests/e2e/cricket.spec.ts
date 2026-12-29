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

/**
 * The game's picture for a test. The match tests play in the simple 2D view:
 * the same game (the same match engine, menus, scorecards, pause and
 * buttons), without depending on how fast a machine with no graphics card
 * draws the 3D stadium. In the 3D view these tests timed out on main's CI
 * three merges running, 19 to 21 December 2026 (the first ball late, the
 * pause late, an innings past two and a half minutes), while passing on the
 * same code in its pull request. The 3D stadium has its own test, last.
 */
async function openArena(page: Page, view: "2d" | "3d" = "2d") {
  await stubApi(page);
  await skipNotices(page);
  await page.addInitScript((picture) => {
    try {
      localStorage.setItem("manowj.cricket.graphics.v1", picture);
    } catch {
      /* storage blocked: the game picks its own picture */
    }
  }, view);
  await page.goto("/");
  await page.getByRole("button", { name: "More options" }).click();
  await page.getByRole("menuitem", { name: /maNOWj PLAY/i }).click();
  const card = page.locator(".play-hub__card, article, li").filter({ has: page.getByRole("heading", { name: "Cricket Arena" }) }).first();
  await card.getByRole("button", { name: "Play", exact: true }).click();
}

/** After the toss: bat if you can choose, otherwise go on with what the other side chose. */
async function throughTheToss(page: Page, choice: "🏏 Bat first" | "🎯 Bowl first") {
  await page.getByRole("radio", { name: /Both/ }).click();
  await page.getByRole("button", { name: "▶ Play: toss the coin" }).click();
  await page.getByRole("button", { name: "Heads" }).click();
  const choose = page.getByRole("button", { name: choice });
  const goOn = page.locator(".cp-arena .cp-start");
  await expect(goOn.first()).toBeVisible();
  if (await choose.isVisible()) await choose.click();
  else await goOn.click();
}

test.describe("cricket: Cricket Arena", () => {
  test("opens on its menu, fits a screen, and plays in your team's colours", async ({ page }, testInfo) => {
    // Room for a slow CI machine on the phone screen: the first ball, a pause and three seconds of it.
    test.setTimeout(testInfo.project.name === "phone" ? 240_000 : 120_000);
    await openArena(page);

    const viewport = page.viewportSize()!;
    const play = page.getByRole("button", { name: /^▶ Play/ });
    await expect(play).toBeVisible();
    await expect(page.locator(".cp-arena__title")).toHaveText(/CRICKET\s*ARENA/);
    // Three ways to play: batting, bowling, or both after the toss.
    await expect(page.getByRole("radiogroup", { name: "How to play" }).getByRole("radio")).toHaveCount(3);
    /** These buttons are on the screen without scrolling, with the game window scrolled to its top. */
    const onScreen = async (names: RegExp[]) => {
      await page.locator(".play__body").evaluate((el) => el.scrollTo(0, 0));
      for (const name of names) {
        const box = (await page.getByRole("button", { name }).first().boundingBox())!;
        expect(box.y, String(name)).toBeGreaterThanOrEqual(0);
        expect(box.y + box.height, String(name)).toBeLessThanOrEqual(viewport.height);
      }
    };
    // The setup fits: Play is on the screen, and the panel has no scrollbar of its own (20 December 2026).
    await onScreen([/^▶ Play/]);
    const setup = page.getByRole("region", { name: "Cricket Arena: match setup" });
    expect(await setup.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);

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
    // Teams: the league sides by their crests, and the countries.
    const teams = page.getByRole("group", { name: "Your team" });
    await expect(teams.getByRole("button", { name: "Hyderabad Pearls" })).toHaveAttribute("aria-pressed", "true");
    await teams.getByRole("tab", { name: "Countries" }).click();
    await teams.getByRole("button", { name: "Australia", exact: true }).click();
    const matchup = page.locator(".cp-matchup");
    await expect(matchup).toHaveAttribute("aria-label", /^Australia v /);
    // Changing the overs keeps the side you were about to play.
    const vs = await matchup.getAttribute("aria-label");
    await page.getByRole("group", { name: "Match format" }).getByRole("button", { name: "5", exact: true }).click();
    await expect(matchup).toHaveAttribute("aria-label", vs!);

    await throughTheToss(page, "🏏 Bat first");
    const start = page.getByRole("button", { name: "▶ Start batting" });
    const bowl = page.getByRole("button", { name: "BOWL" });
    await expect(start.or(bowl)).toBeVisible();
    if (await start.isVisible()) {
      // You bat: your colours on the scoreboard, and the ball is bowled at you.
      await expect(page.locator(".cp-tv__team")).toHaveText("AUS");
      // Every shot button is on the screen without scrolling (17 December 2026).
      await onScreen([/^DEFEND$/, /^STROKE$/, /^LOFT$/]);
      await start.click();
      await expect(start).toBeHidden();
    } else {
      // They bat first: your team bowls. BOWL starts the needle, RELEASE lets the ball go.
      await expect(page.locator(".cp-tv__team")).not.toHaveText("AUS");
      await onScreen([/^BOWL$/]);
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

  test("bowling to defend a total: the target, twelve balls, the result and the full scorecard", async ({ page }, testInfo) => {
    // Twelve balls in real time: about a minute. Once is enough to know the flow holds together.
    test.skip(testInfo.project.name !== "desktop", "the long game runs on the desktop screen only");
    test.setTimeout(240_000);
    await openArena(page);
    await page.getByRole("radio", { name: /Bowling/ }).click();
    await page.getByRole("group", { name: "Match format" }).getByRole("button", { name: "2", exact: true }).click();
    await page.getByRole("button", { name: "▶ Play: bowl" }).click();
    // Your side's innings, played out: the total to defend.
    const target = page.locator(".cp-arena").filter({ hasText: "Defend this" });
    await expect(target).toContainText(/made \d+\/\d+ in [0-9.]+ overs/);
    await expect(target).toContainText(/need \d+ off 12 balls/);
    await target.locator(".cp-start").click();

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
        // isEnabled waits for the button if it has just gone (the match ended between the two checks):
        // a short wait, then round again, where the result is found.
        else if ((await bowl.isVisible()) && (await bowl.isEnabled({ timeout: 1_000 }).catch(() => false))) {
          await bowl.click();
          // The needle crosses the middle a quarter of the way round (2 s a round trip).
          await page.waitForTimeout(500);
          await page.getByRole("button", { name: "RELEASE" }).click();
          bowled += 1;
          // The bowler's figures move on with the ball.
          await expect(page.locator(".cp-strip__bowl")).toBeVisible();
        } else await page.waitForTimeout(300);
      }
      throw new Error(`the innings did not finish (${bowled} balls bowled by you)`);
    };

    expect(await playInnings()).toBe("result");
    const summary = page.locator(".round-summary");
    await expect(summary).toBeVisible();
    await expect(summary.locator(".round-summary__headline")).toHaveText(/won by \d+ (runs?|wickets?)|Match tied!/);
    // Won: the trophy. Lost: none.
    const won = /Hyderabad|Pearls/.test((await summary.locator(".round-summary__headline").textContent()) ?? "");
    await expect(page.locator(".cp-win")).toHaveCount(won ? 1 : 0);
    // The full scorecard: a tab for each innings, the bowling side's figures.
    const card = page.getByRole("region", { name: "Scorecard" });
    await expect(card.getByRole("tab")).toHaveCount(2);
    await expect(card.locator(".cp-card__table--bowl tbody tr").first()).toBeVisible();
    await expect(summary.getByRole("button", { name: "Play again" })).toBeVisible();
  });

  test("the 3D stadium loads, and bowls a ball that is played out", async ({ page }, testInfo) => {
    // Drawn with no graphics card on CI, so slowly: long waits, and one ball.
    test.setTimeout(testInfo.project.name === "phone" ? 300_000 : 180_000);
    await openArena(page, "3d");
    // The stadium's loading screen goes once the 3D ground and the players are ready.
    await expect(page.locator(".cp-loader")).toBeHidden({ timeout: 150_000 });
    // A quick start: batting, no target, so no toss.
    await page.getByRole("radio", { name: /Batting/ }).click();
    await page.getByRole("button", { name: "No target" }).click();
    await page.getByRole("button", { name: "▶ Play: set a score" }).click();
    // In the match, the 3D view is on: its button offers the simple 2D view instead.
    await expect(page.getByRole("button", { name: /^3D view is on/ })).toBeVisible();
    await page.getByRole("button", { name: "▶ Start batting" }).click();
    // The ball is on its way, drawn in 3D...
    await expect(page.locator(".cp-bowler")).toBeVisible({ timeout: 60_000 });
    // ...and played out to its end: left alone or hit, its result comes up.
    await expect(page.locator(".cp-splash")).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole("button", { name: /^3D view is on/ })).toBeVisible();
  });
});

/*
  "Challenge a friend" (29 December 2026). A shared cricket result linked to
  the home page, so a friend who tapped it never reached the game. A link
  with a chase in it now opens Cricket Arena with that chase on the menu.
*/
test.describe("cricket: a challenge link", () => {
  /** Opens a challenge link in the 2D view, with consent given, so the counts can be read back. */
  async function openChallenge(page: Page, query: string) {
    await stubApi(page);
    await skipNotices(page);
    await page.addInitScript(() => {
      try {
        localStorage.setItem("manowj.cricket.graphics.v1", "2d");
        localStorage.setItem("manowj.consent.v1", "granted");
      } catch {
        /* storage blocked: the game picks its own picture */
      }
      const w = window as unknown as { dataLayer: unknown[]; __shared?: string };
      w.dataLayer = [];
      // What the share button sends, wherever it sends it: the phone's sheet or the clipboard.
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => void (w.__shared = t) } });
      Object.defineProperty(navigator, "share", { configurable: true, value: async (d: { text: string }) => void (w.__shared = d.text) });
    });
    await page.goto(`/play/cricket${query}`);
  }
  const events = (page: Page) => page.evaluate(() => (window as unknown as { dataLayer: Array<{ event?: string }> }).dataLayer.map((e) => e.event));

  test("offers the chase on the menu, and starts it with the link's overs and level", async ({ page }) => {
    await openChallenge(page, "?chase=20&overs=2&level=easy&utm_source=test");
    const offer = page.getByRole("group", { name: "A challenge" });
    await expect(offer).toContainText("Chase 20 in 2 overs on Easy");
    expect(await events(page)).toEqual(expect.arrayContaining(["game_started", "challenge_opened"]));
    await offer.getByRole("button", { name: "▶ Take the challenge" }).click();
    // Straight into the chase, and the challenge leaves the address (the campaign tag stays).
    await expect(page.locator(".cp-commentary")).toContainText("need 20 to win off 12 balls");
    await expect(page.getByRole("button", { name: "▶ Start batting" })).toBeVisible();
    expect(new URL(page.url()).search).toBe("?utm_source=test");
    expect(await events(page)).toContain("challenge_accepted");
  });

  test("a link that doesn't add up offers nothing", async ({ page }) => {
    await openChallenge(page, "?chase=9999&overs=2");
    await expect(page.getByRole("button", { name: /^▶ Play/ })).toBeVisible();
    await expect(page.getByRole("group", { name: "A challenge" })).toHaveCount(0);
  });

  test("played to the end: the result, and a link that passes the same challenge on", async ({ page }, testInfo) => {
    // Twelve balls in real time, as in the bowling test: once, on the desktop screen.
    test.skip(testInfo.project.name !== "desktop", "the long game runs on the desktop screen only");
    test.setTimeout(240_000);
    await openChallenge(page, "?chase=20&overs=2&level=easy");
    await page.getByRole("group", { name: "A challenge" }).getByRole("button", { name: "▶ Take the challenge" }).click();
    // Every ball left alone: the innings runs out of balls or wickets.
    const summary = page.locator(".round-summary");
    const until = Date.now() + 180_000;
    while (!(await summary.isVisible()) && Date.now() < until) {
      const start = page.getByRole("button", { name: "▶ Start batting" });
      const accept = page.getByRole("button", { name: "Accept" });
      if (await start.isVisible()) await start.click();
      else if (await accept.isVisible()) await accept.click();
      else await page.waitForTimeout(300);
    }
    await expect(summary).toBeVisible();
    const headline = summary.locator(".round-summary__headline");
    await expect(headline).toHaveText(/^Challenge (won by \d+ wickets?|lost by \d+ runs?|tied on \d+)/);
    if (!/^Challenge won/.test((await headline.textContent()) ?? "")) await expect(summary.getByRole("button", { name: "Try the challenge again" })).toBeVisible();
    await summary.getByRole("button", { name: "Challenge a friend" }).click();
    const sent = await page.waitForFunction(() => (window as unknown as { __shared?: string }).__shared).then((h) => h.jsonValue() as Promise<string>);
    const lines = sent.split("\n");
    expect(lines.at(-1)).toBe("https://www.manowj.com/play/cricket?chase=20&overs=2&level=easy");
    expect(lines.at(-2)).toMatch(/(chase|chased|chasing) 20 in 2 overs on Easy\. Can you( win it)?\?$/);
    expect(await events(page)).toEqual(expect.arrayContaining(["challenge_finished", "result_shared"]));
  });
});
