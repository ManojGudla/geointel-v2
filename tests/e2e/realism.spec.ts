import { expect, test, type Page } from "@playwright/test";
import { skipNotices, stubApi } from "./fixtures";

/**
 * The realistic look in a real browser (2 January 2027). MOCK data: the API
 * answers a handful of made-up buildings, the weather a fair day, and the
 * map tiles are one plain picture, so nothing reaches the internet. What is
 * checked is that it starts, draws, lines up with MapLibre's own map to a
 * fraction of a pixel, and leaves the map as it was when it is turned off.
 */

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

async function fakes(page: Page) {
  await stubApi(page);
  await skipNotices(page);
  await page.route("https://tile.openstreetmap.org/**", (route) => route.fulfill({ status: 200, contentType: "image/png", headers: { "access-control-allow-origin": "*" }, body: PNG }));
  await page.route("**/api/buildings?**", (route) => {
    const u = new URL(route.request().url());
    const s = Number(u.searchParams.get("south"));
    const w = Number(u.searchParams.get("west"));
    const box = (dx: number, dy: number, h: number, id: number) => ({
      id,
      polygon: [
        [w + 0.002 + dx, s + 0.002 + dy],
        [w + 0.0024 + dx, s + 0.002 + dy],
        [w + 0.0024 + dx, s + 0.0024 + dy],
        [w + 0.002 + dx, s + 0.0024 + dy],
        [w + 0.002 + dx, s + 0.002 + dy],
      ],
      heightMeters: h,
      heightIsEstimated: false,
      kind: "apartments",
    });
    const buildings = [box(0, 0, 40, 1), box(0.001, 0.0005, 18, 2), box(0.003, 0.002, 75, 3)].map((b) => ({ ...b, id: b.id + Math.round(s * 1e4) + Math.round(w * 1e4) }));
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, buildings }) });
  });
  await page.route("**/api/weather?**", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, weather: { weatherCode: 1, condition: "Mainly clear" } }) }));
}

async function openLayers(page: Page) {
  // Layers opens by itself on a computer; on a phone it is one tap on the rail.
  const layers = page.getByRole("button", { name: "Layers", exact: true });
  await expect(layers).toBeVisible();
  if ((await layers.getAttribute("aria-pressed")) !== "true") await layers.click();
  const toggle = page.getByRole("checkbox", { name: /Realistic look/ });
  await toggle.scrollIntoViewIfNeeded();
  return toggle;
}

test("the realistic look's switch is in Layers, off, and says what it costs", async ({ page }) => {
  await fakes(page);
  await page.goto("/?lat=17.4239&lon=78.4738&z=16.5");
  const toggle = await openLayers(page);
  await expect(toggle).not.toBeChecked();
  await expect(page.getByText(/works the graphics chip hard/)).toBeVisible();
});

test("the realistic look starts, draws, lines up with the map and turns off cleanly", async ({ page }, testInfo) => {
  // The phone-sized window's software WebGL does not finish loading the map in these tests
  // (see liveTraffic.spec.ts), so nothing is drawn there to check.
  test.skip(testInfo.project.name !== "desktop", "The map itself only loads in the computer-sized window here.");
  test.setTimeout(120_000);
  const problems: string[] = [];
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error" && /THREE|shader|WebGL|realism/i.test(m.text())) problems.push(m.text());
  });
  await fakes(page);
  await page.goto("/?lat=17.4239&lon=78.4738&z=16.5");
  const toggle = await openLayers(page);
  await toggle.check();
  const status = page.locator(".realism-panel .live-layers__status");
  await expect(status).toContainText(/On ·|WebGL 2/, { timeout: 60_000 });
  const text = (await status.textContent()) ?? "";
  test.skip(/WebGL 2/.test(text), "This browser gives the map WebGL 1 only.");
  // It keeps drawing (the water moves, the ships sail).
  const frames = await page.evaluate(() => window.__realismDebug?.frames ?? 0);
  await expect.poll(() => page.evaluate(() => window.__realismDebug?.frames ?? 0), { timeout: 20_000 }).toBeGreaterThan(frames + 2);
  // Its ground and MapLibre's map are the same to well under a pixel.
  const gap = await page.evaluate(() => window.__realismDebug!.alignmentPx());
  expect(gap).toBeLessThan(0.5);
  // The buildings came through (made-up ones).
  await expect.poll(() => page.evaluate(() => window.__realismDebug?.buildings ?? 0), { timeout: 30_000 }).toBeGreaterThan(0);
  expect(problems).toEqual([]);

  await toggle.uncheck();
  await expect(status).toHaveText("Off");
  await expect.poll(() => page.evaluate(() => typeof window.__realismDebug)).toBe("undefined");
  expect(problems).toEqual([]);
});
