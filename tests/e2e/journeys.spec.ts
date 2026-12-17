import { expect, test } from "@playwright/test";
import { HITEC, TEAM_FACTS_ONLY, skipNotices, stubApi } from "./fixtures";

/**
 * MOCK end-to-end journeys: the real built site in a real browser, with the
 * API answered by tests/e2e/fixtures.ts. They prove the screens and the
 * wiring work on a phone and a desktop, not that any provider is right.
 */

test.beforeEach(async ({ page }) => {
  await skipNotices(page);
  await stubApi(page);
});

test("the home page loads without errors and offers search and All features", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await expect(page.getByPlaceholder(/Type an address or a question/)).toBeVisible();
  await expect(page.getByRole("button", { name: /All features|Features/ }).first()).toBeVisible();
  expect(errors).toEqual([]);
});

test("a shared link opens the place in the AI section, and the agents answer together with evidence", async ({ page }) => {
  await page.goto(`/?lat=${HITEC.lat}&lon=${HITEC.lon}&s=ai`);
  const team = page.getByRole("region", { name: "Ask the agents together" });
  const box = team.getByLabel("What should the agents do?");
  await expect(box).toBeEnabled();
  await box.fill("Evaluate this place for a family home and plan a route to the nearest hospital");
  await team.getByRole("button", { name: "Ask", exact: true }).click();

  await expect(page.getByText("Understood:")).toBeVisible();
  await expect(page.getByRole("list", { name: "Agents involved" })).toContainText("GIS Intelligence");
  await expect(page.getByText("Writing the report (AI model, one request for all agents): done, 6.1 s")).toBeVisible();

  await page.getByRole("button", { name: "Show evidence E4" }).click();
  await expect(page.locator(".agent-evidence__item.is-highlighted")).toContainText("Route distance");
  await expect(page.getByRole("button", { name: "Show the route to Care Clinic on the map" })).toBeVisible();
});

test("when the AI cannot write, the agents still show the facts they checked, and the route, with no excuses", async ({ page }) => {
  // Registered after stubApi, so it answers /api/ai/ask instead of the fixture.
  await page.route("**/api/ai/ask", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(TEAM_FACTS_ONLY) }));
  await page.goto(`/?lat=${HITEC.lat}&lon=${HITEC.lon}&s=ai`);
  const team = page.getByRole("region", { name: "Ask the agents together" });
  await team.getByLabel("What should the agents do?").fill("Is this good for a family home? Route to the nearest hospital");
  await team.getByRole("button", { name: "Ask", exact: true }).click();

  // Since 28 November 2026 (owner's request) no visitor is told the free AI is busy: one neutral line, then the facts.
  await expect(team.getByRole("status")).toHaveText("A written report wasn't available for this one, so the facts the agents checked are listed below.");
  await expect(team).not.toContainText(/free AI|busy|try again in a minute/i);
  await expect(team.locator(".agent-evidence__item").filter({ hasText: "Route distance" })).toBeVisible();
  await expect(team.getByRole("button", { name: "Show the route to Care Clinic on the map" })).toBeVisible();
  await expect(team.getByText(/^No AI model used: the AI could not answer this time/)).toBeVisible();
});

test("a provider that is down is reported, not hidden: the trip builder says nothing could be planned", async ({ page }) => {
  await page.goto(`/?lat=${HITEC.lat}&lon=${HITEC.lon}&s=ai`);
  await page.getByText("Make My Trip: build a day-by-day plan").click();
  await page.getByRole("button", { name: "Build plan" }).click();
  // /api/ai/trip has no fixture, so it answers 503 like a provider outage.
  await expect(page.getByRole("alert")).toBeVisible();
});

test("Fly maNOWj: crashing shows the angry face on the game-over card", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "More options" }).click();
  await page.getByRole("menuitem", { name: /maNOWj PLAY/i }).click();
  await page.getByRole("button", { name: "Play", exact: true }).first().click();
  const canvas = page.locator("canvas.fly__canvas");
  await expect(canvas).toBeVisible();
  const box = await canvas.boundingBox();
  await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2);
  const face = page.locator(".fly__over-face");
  await expect(face).toBeVisible({ timeout: 20_000 });
  expect(await face.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth)).toBe(360);
});

/*
  Added 30 November 2026, after the owner tapped through Site plans to
  OpenStreetMap and found nothing about the plot. MOCK: the site and satellite
  answers below are fixtures with the shape of the real ones.
*/
test("site plans: a record opens in the app, the satellite photo links to its day, and no plan link opens the bare OpenStreetMap site", async ({ page }) => {
  await page.route("**/api/site?**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        ok: true,
        roads: [{ name: "Madhapur Main Road", kind: "secondary", segments: 4 }],
        features: [{ kind: "building-site", name: "Tower B", osm: "way/11", lat: HITEC.lat + 0.0004, lon: HITEC.lon + 0.0003, updatedAt: "2026-10-02T08:15:00Z" }],
        counts: { roads: 1, underConstruction: 1, awaitingDevelopment: 0 },
        radiusMeters: 600,
        fetchedAt: AT_NOW(),
      }),
    })
  );
  await page.route("**/api/satellite?**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        ok: true,
        latest: { date: "2026-11-28", takenAt: "2026-11-28T05:11:49.024Z", cloudCover: 18.4, satellite: "Sentinel-2B" },
        latestClear: { date: "2026-11-28", takenAt: "2026-11-28T05:11:49.024Z", cloudCover: 18.4, satellite: "Sentinel-2B" },
        clearBelowPercent: 20,
        checkedAt: AT_NOW(),
        source: "Copernicus Sentinel-2 (European Space Agency)",
      }),
    })
  );

  await page.goto(`/?lat=${HITEC.lat}&lon=${HITEC.lon}&s=place`);
  await page.getByRole("button", { name: /Site plans/ }).first().click();

  const record = page.getByRole("button", { name: /Tower B/ });
  await record.click();
  await expect(record).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("link", { name: /TG-RERA project search/ }).first()).toHaveAttribute("href", "https://rerait.telangana.gov.in/SearchList/Search");
  await expect(page.getByRole("link", { name: /volunteer map entry for Tower B/ })).toBeVisible();

  const photo = page.getByRole("link", { name: /Latest photo: 28 Nov 2026/ });
  await expect(photo).toHaveAttribute("href", /datasetId=S2_L2A_CDAS.*fromTime=2026-11-28/);

  const planLinks = await page.locator("a.site__portal").evaluateAll((links) => links.map((a) => (a as HTMLAnchorElement).href));
  expect(planLinks.length).toBeGreaterThan(5);
  expect(planLinks.filter((h) => h.includes("openstreetmap.org"))).toEqual([]);
});

function AT_NOW(): string {
  return new Date().toISOString();
}

test("the tools under the search box are one row; Nearby holds the near-you searches and Guide says what each tool does", async ({ page }) => {
  await page.goto("/");
  const row = page.locator(".quick-actions__row");
  await expect(row).toBeVisible();
  // One row of seven, no second row of category chips until asked for.
  await expect(row.getByRole("button")).toHaveCount(7);
  await expect(page.getByRole("button", { name: /Fuel/ })).toHaveCount(0);
  const box = await page.locator(".workspace__search").boundingBox();
  expect(box!.height).toBeLessThan(120);
  await row.getByRole("button", { name: /Nearby/ }).click();
  for (const label of ["Everything nearby", "Fuel", "ATM", "Hospital", "Food", "Metro & bus", "Pharmacy"]) {
    await expect(page.getByRole("button", { name: new RegExp(label) })).toBeVisible();
  }
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: /Fuel/ })).toHaveCount(0);
  await row.getByRole("button", { name: /Guide/ }).click();
  await expect(page.locator("#quick-actions-guide")).toContainText("Site plans");
  await expect(page.locator("#quick-actions-guide")).toContainText("Ask maNOWj");
  // The location button keeps its name for screen readers, though it shows only its icon.
  await expect(page.getByRole("button", { name: "Use my location" })).toBeVisible();
});

test("Ask maNOWj: a nearby question that names a place moves the map there, marks the places and counts every one", async ({ page }) => {
  // Registered after stubApi, so they answer instead of its 503.
  const searched: string[] = [];
  await page.route("**/api/geocode**", (route) => {
    searched.push(new URL(route.request().url()).searchParams.get("q") ?? "");
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ ok: true, results: [{ name: "Charminar", displayName: "Charminar, Hyderabad, Telangana, India", lat: 17.3616, lon: 78.4747, type: "attraction" }] }),
    });
  });
  const nearbyAt: string[] = [];
  await page.route("**/api/nearby**", (route) => {
    const url = new URL(route.request().url());
    nearbyAt.push(`${url.searchParams.get("lat")},${url.searchParams.get("lon")},${url.searchParams.get("radius")},${url.searchParams.get("category")}`);
    const hospital = (i: number, metres: number) => ({ id: `node/${i}`, name: `Hospital ${i}`, category: "hospitals", lat: 17.3616 + metres / 111_000, lon: 78.4747, distanceMeters: metres, tags: {} });
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ ok: true, items: [hospital(1, 240), hospital(2, 380), hospital(3, 455)], counts: { hospitals: 18 }, radiusMeters: 2000, requestedRadiusMeters: 2000, widened: false, dataAsOf: null }),
    });
  });

  // No place picked yet: the question names one.
  await page.goto("/");
  await page.getByRole("button", { name: "Open Ask maNOWj" }).first().click();
  const chat = page.getByRole("dialog", { name: "Ask maNOWj" });
  await expect(chat).toContainText('Name one in your question ("hospitals near Charminar")');
  await chat.getByLabel("Ask maNOWj a question").fill("hospitals near Charminar");
  await chat.getByRole("button", { name: "Ask", exact: true }).click();

  await expect(chat).toContainText("There are 18 hospitals and clinics within 2 km of Charminar.");
  await expect(chat).toContainText("The closest are Hospital 1 (240 m), Hospital 2 (380 m) and Hospital 3 (455 m).");
  expect(searched).toEqual(["Charminar"]);
  // Searched around Charminar (the app sends points rounded to about 100 m).
  expect(nearbyAt).toEqual(["17.362,78.475,2000,hospitals"]);

  // The chat covers much of the map on a phone: "Show on map" closes it.
  await chat.getByRole("button", { name: "🗺 Show on map" }).click();
  await expect(chat).toBeHidden();
});
