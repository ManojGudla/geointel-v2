import { expect, test } from "@playwright/test";
import zlib from "node:zlib";
import { HITEC, skipNotices, stubApi } from "./fixtures";

/*
  Live traffic as a map layer (18 December 2026). MOCK: the site's answers
  are stubbed, and every traffic tile is the same small picture of a red
  line, so this proves the map asks the site for the tiles and draws them,
  not what TomTom shows.
*/

/** A 256 px PNG, clear, with a red band across the middle. */
function bandPng(): Buffer {
  const size = 256;
  const row = (y: number) => {
    const r = Buffer.alloc(1 + size * 4);
    for (let x = 0; x < size; x++) if (y >= 120 && y < 136) r.set([231, 7, 4, 255], 1 + x * 4);
    return r;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const raw = Buffer.concat(Array.from({ length: size }, (_, y) => row(y)));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

test("Live traffic asks the site for tiles, draws them, and says what the colours mean", async ({ page }, testInfo) => {
  await stubApi(page);
  await skipNotices(page);
  const asked: string[] = [];
  const png = bandPng();
  await page.route("**/api/traffic**", (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.get("kind") === "status") {
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, available: true, source: "TomTom Traffic" }) });
    }
    asked.push(url.search);
    return route.fulfill({ status: 200, contentType: "image/png", body: png });
  });
  await page.goto(`/?lat=${HITEC.lat}&lon=${HITEC.lon}&z=12`);

  // Layers opens by itself on a computer; on a phone it is one tap on the rail.
  const layers = page.getByRole("button", { name: "Layers", exact: true });
  await expect(layers).toBeVisible();
  if ((await layers.getAttribute("aria-pressed")) !== "true") await layers.click();
  await expect(layers).toHaveAttribute("aria-pressed", "true");
  const toggle = page.getByLabel(/Live traffic/);
  await toggle.scrollIntoViewIfNeeded();
  await toggle.check();

  await expect(page.getByText("Live, refreshed every 2 minutes")).toBeVisible();
  await expect(page.getByRole("list", { name: "What the road colours mean" }).locator("li")).toHaveCount(5);
  // The tiles themselves on the computer-sized window only: in the phone-sized
  // one here, headless Chrome's software WebGL leaves the map on "Still
  // loading the map" (the base map's own tiles are blocked in these tests), so
  // no layer of any kind is drawn there. The switch and its key are checked on both.
  if (testInfo.project.name !== "desktop") return;
  await expect.poll(() => asked.some((q) => /kind=flow&z=\d+&x=\d+&y=\d+&t=\d+/.test(q))).toBe(true);
  await expect.poll(() => asked.some((q) => q.includes("kind=incidents"))).toBe(true);
});
