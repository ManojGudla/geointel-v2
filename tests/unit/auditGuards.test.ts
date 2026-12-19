import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeReqRes } from "./testUtils";

/*
  Audit, 20 December 2026: guards for two findings that are safe today and
  must stay safe.
*/

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

describe("MapLibre's attribution advisory (GHSA-jrc7-96c5-q579) stays out of reach", () => {
  /*
    maplibre-gl 4.7.1 is in the affected range (below 5.24.1). The flaw is in
    the sanitiser for ATTRIBUTION HTML: it can be bypassed when an attacker
    supplies the attribution string. Every attribution here is our own
    constant, and nothing renders HTML through MapLibre, so it can't be
    reached. These checks fail if that stops being true before the upgrade.
  */
  const files = sourceFiles(join(__dirname, "../../src"));

  it("found the map code at all", () => {
    expect(files.some((f) => f.endsWith("MapView.tsx"))).toBe(true);
  });

  it("never hands MapLibre HTML to render (no Popup.setHTML, no custom attribution)", () => {
    const offenders = files.filter((f) => /\.setHTML\(|customAttribution/.test(readFileSync(f, "utf8")));
    expect(offenders).toEqual([]);
  });

  it("never adds a source whose attribution comes from someone else's TileJSON", () => {
    // A source with `url: "https://…"` takes its attribution from the remote TileJSON; ours list `tiles` and an attribution we wrote.
    const offenders = files.filter((f) => /addSource\([^)]*\{[^}]*\burl:\s*["'`]https?:/s.test(readFileSync(f, "utf8")));
    expect(offenders).toEqual([]);
  });
});

describe("the admin key comparison", () => {
  afterEach(() => vi.unstubAllEnvs());

  const ask = async (key: string | undefined) => {
    vi.resetModules();
    const { isAdminRequest } = await import("../../api/_lib/adminAuth");
    const r = fakeReqRes({});
    if (key !== undefined) (r.req.headers as Record<string, string>)["x-geointel-admin-key"] = key;
    return isAdminRequest(r.req);
  };

  it("takes the right key and refuses a prefix, a longer key, a near miss and none", async () => {
    vi.stubEnv("GEOINTEL_ADMIN_KEY", "correct-horse-battery-staple");
    expect(await ask("correct-horse-battery-staple")).toBe(true);
    expect(await ask("correct-horse")).toBe(false);
    expect(await ask("correct-horse-battery-staple!")).toBe(false);
    expect(await ask("correct-horse-battery-stapLe")).toBe(false);
    expect(await ask(undefined)).toBe(false);
  });

  it("fails closed with no key configured, whatever is sent", async () => {
    vi.stubEnv("GEOINTEL_ADMIN_KEY", "");
    expect(await ask("")).toBe(false);
    expect(await ask("anything")).toBe(false);
  });
});
