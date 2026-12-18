import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { buildBasemapStyle } from "../../src/features/map/basemaps";
import { ensureMapProtocols } from "../../src/features/map/mapProtocols";
import type { Basemap } from "../../src/stores/mapStore";

/**
 * Found on 17 December 2026: the landing page's map (/ai-map-search) was
 * built from buildBasemapStyle("satellite") but never registered the
 * deepest:// loader, so the browser refused every tile ('URL scheme
 * "deepest" is not supported') and visitors saw only the sea colour. These
 * tests make that mistake impossible to repeat unnoticed.
 */

const SRC = path.resolve(__dirname, "../../src");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return /\.(ts|tsx)$/.test(name) ? [full] : [];
  });
}

describe("every map made from buildBasemapStyle", () => {
  it("registers the custom tile loaders first", () => {
    const builders = sourceFiles(SRC).filter((file) => !file.endsWith(path.join("map", "basemaps.ts")) && /buildBasemapStyle\(/.test(readFileSync(file, "utf8")));
    expect(builders.length).toBeGreaterThanOrEqual(3);
    for (const file of builders) {
      expect(readFileSync(file, "utf8"), path.relative(SRC, file)).toMatch(/ensureMapProtocols\(/);
    }
  });

  it("uses only addresses a browser loads itself, or ones ensureMapProtocols registers", () => {
    const registered = new Set<string>();
    ensureMapProtocols((name) => registered.add(name));
    expect([...registered].sort()).toEqual(["backup", "deepest"]);

    for (const basemap of ["standard", "satellite", "dark", "terrain"] as Basemap[]) {
      for (const source of Object.values(buildBasemapStyle(basemap).sources)) {
        for (const tile of (source as { tiles?: string[] }).tiles ?? []) {
          const scheme = tile.split("://")[0]!;
          expect(scheme === "https" || registered.has(scheme), `${basemap}: ${tile}`).toBe(true);
        }
      }
    }
  });
});
