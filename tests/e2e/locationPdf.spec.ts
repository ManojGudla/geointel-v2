import { expect, test } from "@playwright/test";
import { HITEC, skipNotices, stubApi } from "./fixtures";

/*
  The location PDF (17 December 2026: "location pdf"). The area report used
  to crash when it was closed and opened again (a hook after an early
  return), and only printed through the browser. It now downloads a real
  PDF file. MOCK answers from the fixtures; the map's tiles are blocked.
*/
test("the PDF report opens, downloads a PDF, closes and opens again", async ({ page }) => {
  await stubApi(page);
  await skipNotices(page);
  await page.goto(`/?lat=${HITEC.lat}&lon=${HITEC.lon}&s=place`);

  const open = page.getByRole("button", { name: "PDF report", exact: true });
  await open.click();
  const report = page.getByRole("dialog", { name: "Area report" });
  await expect(report).toBeVisible();

  const [download] = await Promise.all([page.waitForEvent("download"), report.getByRole("button", { name: "⬇ Download PDF" }).click()]);
  expect(download.suggestedFilename()).toMatch(/^maNOWj-[A-Za-z0-9-]+-\d{4}-\d{2}-\d{2}\.pdf$/);
  const path = await download.path();
  const { readFileSync } = await import("node:fs");
  const bytes = readFileSync(path!);
  expect(bytes.subarray(0, 5).toString("latin1")).toBe("%PDF-");

  await report.getByRole("button", { name: "Close" }).click();
  await expect(report).toBeHidden();
  await open.click();
  await expect(page.getByRole("dialog", { name: "Area report" })).toBeVisible();
  await expect(page.getByText(/couldn.t load|Something went wrong/i)).toHaveCount(0);
});
