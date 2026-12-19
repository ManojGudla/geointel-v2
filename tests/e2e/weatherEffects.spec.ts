import { expect, test } from "@playwright/test";
import { HITEC, skipNotices, stubApi } from "./fixtures";

/*
  The real weather drawn over the map (19 December 2026: "white color layer
  is coming in all layers"). MOCK: the weather answer is stubbed ("Partly
  cloudy", WMO code 2), so this proves how the effect's canvas is sized and
  stacked and that it still draws, not what the weather is.

  The canvas had no CSS size, so the size it showed at was its own pixel
  count. On a screen scaled above 100%, every resize made it bigger, which
  resized it again: on a 125% Windows screen it grew 1.25 times a step until
  the browser gave up on it and painted it solid white, a 42% white haze over
  every layer and over the map's zoom buttons. It must stay exactly the size
  of the map, whatever the screen's scale.
*/
test.use({ deviceScaleFactor: 1.25 });

test("The weather over the map stays the size of the map on a 125% screen", async ({ page }) => {
  await stubApi(page);
  await skipNotices(page);
  await page.route("**/api/weather**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ ok: true, weather: { weatherCode: 2, condition: "Partly cloudy", temperatureC: 26.7, source: "Open-Meteo", fetchedAt: "2026-12-19T13:00:00.000Z" } }),
    })
  );
  await page.addInitScript(() => {
    try {
      localStorage.setItem("manowj-weather-effects-enabled", "true");
    } catch {
      // A test without storage simply has the effect off, and fails below.
    }
    // What the effect draws, looked at every frame from the start: the effect
    // steps itself down and off when frames are slow, as they are on a test
    // machine's software graphics, so a single look later could find nothing.
    // A small copy keeps the looking itself cheap.
    const seen = { frames: 0, maxCovered: 0, maxAlpha: 0 };
    (window as unknown as { __weatherSeen: typeof seen }).__weatherSeen = seen;
    const copy = document.createElement("canvas");
    copy.width = 96;
    copy.height = 60;
    const copyContext = copy.getContext("2d", { willReadFrequently: true });
    const look = () => {
      const canvas = document.querySelector<HTMLCanvasElement>("canvas.weather-fx");
      if (canvas && canvas.width > 0 && canvas.height > 0 && copyContext) {
        copyContext.clearRect(0, 0, 96, 60);
        copyContext.drawImage(canvas, 0, 0, 96, 60);
        const pixels = copyContext.getImageData(0, 0, 96, 60).data;
        let covered = 0;
        for (let i = 3; i < pixels.length; i += 4) {
          if (pixels[i]! > 0) covered++;
          if (pixels[i]! > seen.maxAlpha) seen.maxAlpha = pixels[i]!;
        }
        seen.frames++;
        if (covered > seen.maxCovered) seen.maxCovered = covered;
      }
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  await page.goto(`/?lat=${HITEC.lat}&lon=${HITEC.lon}&z=12`);

  const canvas = page.locator("canvas.weather-fx");
  await expect(canvas).toHaveCount(1);
  const measure = () =>
    canvas.evaluate((c: HTMLCanvasElement) => {
      const stage = c.parentElement!;
      const box = c.getBoundingClientRect();
      const stageBox = stage.getBoundingClientRect();
      const context = c.getContext("2d") as (CanvasRenderingContext2D & { isContextLost?: () => boolean }) | null;
      return {
        width: box.width,
        height: box.height,
        stageWidth: stageBox.width,
        stageHeight: stageBox.height,
        pixelsWide: c.width,
        pixelsHigh: c.height,
        lost: context?.isContextLost?.() ?? false,
        spillX: stage.scrollWidth - stage.clientWidth,
        spillY: stage.scrollHeight - stage.clientHeight,
        scale: window.devicePixelRatio,
        zIndex: getComputedStyle(c).zIndex,
      };
    });

  // Long enough for a runaway resize loop to have run away many times over.
  await page.waitForTimeout(1500);
  const first = await measure();
  await page.waitForTimeout(1000);
  const second = await measure();

  expect(first.scale).toBe(1.25);
  expect(Math.abs(first.width - first.stageWidth)).toBeLessThanOrEqual(1);
  expect(Math.abs(first.height - first.stageHeight)).toBeLessThanOrEqual(1);
  // Its pixels: the map's size times the screen's scale, and no more.
  expect(first.pixelsWide).toBeLessThanOrEqual(Math.ceil(first.stageWidth * 1.25) + 1);
  expect(first.pixelsHigh).toBeLessThanOrEqual(Math.ceil(first.stageHeight * 1.25) + 1);
  expect(first.pixelsWide).toBeGreaterThan(0);
  // Not growing, and still a working canvas.
  expect(second.pixelsWide).toBe(first.pixelsWide);
  expect(second.pixelsHigh).toBe(first.pixelsHigh);
  expect(first.lost).toBe(false);
  // It doesn't stretch the map's box either (it was making the map scrollable).
  expect(first.spillX).toBeLessThanOrEqual(1);
  expect(first.spillY).toBeLessThanOrEqual(1);
  // Under the map's own buttons (zoom, compass, full screen), which sit at z-index 2.
  expect(first.zIndex).toBe("1");

  // And the effect still works: partly cloudy drew soft clouds, never a solid sheet.
  const seen = await page.evaluate(() => (window as unknown as { __weatherSeen: { frames: number; maxCovered: number; maxAlpha: number } }).__weatherSeen);
  expect(seen.frames).toBeGreaterThan(0);
  expect(seen.maxCovered).toBeGreaterThan(0);
  expect(seen.maxAlpha).toBeLessThan(200);
});
