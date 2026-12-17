import { expect, test } from "@playwright/test";
import { stubApi } from "./fixtures";

/**
 * The base maps, in a real browser (17 December 2026). The tile servers are
 * stand-ins answered here, so nothing reaches the internet.
 */

// A 1×1 PNG, so MapLibre has a real picture to draw.
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

test("the landing page's map loads its satellite photos", async ({ page }) => {
  // It never did: its style used deepest:// addresses without registering their loader.
  const errors: string[] = [];
  page.on("console", (message) => {
    if (/URL scheme ".*" is not supported/.test(message.text())) errors.push(message.text());
  });
  const asked: string[] = [];
  await page.route("https://server.arcgisonline.com/**", (route) => {
    asked.push(route.request().url());
    return route.fulfill({ status: 200, contentType: "image/png", body: PNG });
  });
  await page.goto("/ai-map-search");
  await expect.poll(() => asked.filter((u) => u.includes("World_Imagery")).length, { timeout: 15_000 }).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});
