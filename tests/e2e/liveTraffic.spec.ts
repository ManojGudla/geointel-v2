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

/** Two live incidents near HITEC City, in the shape /api/traffic?kind=incident-list answers. */
const INCIDENTS = [
  {
    id: "closed-1",
    kind: "closed",
    title: "Road closed",
    detail: "Closed, from Cyber Towers to Hitech City MMTS",
    lengthMeters: 260,
    lat: 17.444,
    lon: 78.38075,
    line: [
      [78.3795, 17.444],
      [78.382, 17.444],
    ],
    startTime: "2026-12-19T03:00:00Z",
  },
  { id: "q-1", kind: "jam", title: "Queue", delaySeconds: 300, lat: 17.45, lon: 78.371, line: [[78.37, 17.45], [78.372, 17.45]] },
];

test("Live incidents show as icons you can tap, and are listed by name (MOCK incidents)", async ({ page }, testInfo) => {
  await stubApi(page);
  await skipNotices(page);
  // No planes crossing the middle of the map, where the icon is tapped below.
  await page.addInitScript(() => {
    try {
      localStorage.setItem("manowj.mapLife.v1", "off");
    } catch {
      // Without storage the planes may fly; the tap below can still find the icon.
    }
  });
  const askedCells: string[] = [];
  const png = bandPng();
  await page.route("**/api/traffic**", (route) => {
    const url = new URL(route.request().url());
    const kind = url.searchParams.get("kind");
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    if (kind === "status") return json({ ok: true, available: true, source: "TomTom Traffic" });
    if (kind === "incident-list") {
      askedCells.push(url.search);
      return json({ ok: true, cell: { z: 10, x: Number(url.searchParams.get("x")), y: Number(url.searchParams.get("y")) }, incidents: INCIDENTS, total: 2, checkedAt: "2026-12-19T13:10:00.000Z", source: "TomTom Traffic (live)" });
    }
    return route.fulfill({ status: 200, contentType: "image/png", body: png });
  });
  await page.goto(`/?lat=${HITEC.lat}&lon=${HITEC.lon}&z=12`);

  const layers = page.getByRole("button", { name: "Layers", exact: true });
  await expect(layers).toBeVisible();
  if ((await layers.getAttribute("aria-pressed")) !== "true") await layers.click();
  const toggle = page.getByLabel(/Live traffic/);
  await toggle.scrollIntoViewIfNeeded();
  await toggle.check();

  // The panel: how many of each, the closure by name, and what the icons mean.
  await expect(page.getByText(/^In view now: 1 road closure and 1 queue\./)).toBeVisible();
  expect(askedCells.some((q) => /kind=incident-list&z=10&x=\d+&y=\d+&t=\d+/.test(q))).toBe(true);
  await expect(page.getByRole("list", { name: "What the incident icons mean" }).locator("li")).toHaveCount(7);
  const closure = page.getByRole("button", { name: /Road closed.*Cyber Towers/ });
  await expect(closure).toBeVisible();

  // The map itself on the computer-sized window only (see the test above for why).
  if (testInfo.project.name !== "desktop") return;
  await closure.click();
  const card = page.locator(".incident-card");
  await expect(card).toBeVisible();
  await expect(card).toContainText("Road closed");
  await expect(card).toContainText("Closed, from Cyber Towers to Hitech City MMTS");
  await expect(card).toContainText("260 m of road");
  await expect(card).toContainText("Live from TomTom Traffic");

  // Closed again, then the icon itself tapped: the map has gone to the closure, so it is in the middle.
  await page.locator(".incident-popup .maplibregl-popup-close-button").click();
  await expect(card).toHaveCount(0);
  await page.waitForTimeout(1200);
  const map = await page.locator("canvas.maplibregl-canvas").boundingBox();
  expect(map).not.toBeNull();
  await page.mouse.click(map!.x + map!.width / 2, map!.y + map!.height / 2);
  await expect(page.locator(".incident-card")).toContainText("Road closed");
});
