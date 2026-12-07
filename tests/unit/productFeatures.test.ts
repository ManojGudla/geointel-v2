import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ALL_FEATURES, FEATURE_LIST, PLAY_GAMES, WATER_RIPPLES } from "../../src/seo/productFeatures";
import { INFO_PAGES } from "../../src/seo/infoPages";
import { prerenderRoutes } from "../../src/seo/routeMeta";

/**
 * "If I ask about maNOWj GeoIntel, it needs to say everything, with the games
 * and the ripples as well, anywhere, like Google, ChatGPT and others."
 * (7 December 2026.)
 *
 * Search engines and AI assistants describe the site from what the site says
 * about itself. Before this, it said different things in different places,
 * and three of them advertised a game that had been removed. These tests keep
 * every one of those places in step with src/seo/productFeatures.ts.
 */

const read = (...path: string[]) => readFileSync(join(process.cwd(), ...path), "utf8");
const withoutComments = (html: string) => html.replace(/<!--[\s\S]*?-->/g, "");
const esc = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const indexHtml = read("index.html");
const builtInText = withoutComments(indexHtml.slice(indexHtml.indexOf('id="prerender"'), indexHtml.indexOf("</body>")));
const llms = read("public", "llms.txt");
const readme = read("README.md");
const structuredData = JSON.parse(indexHtml.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)![1]!) as {
  description: string;
  alternateName: string[];
  featureList: string[];
};
const description = indexHtml.match(/<meta\s+name="description"\s+content="([^"]*)"/i)![1]!;

describe("one description of the product, everywhere it is read", () => {
  it("lists maNOWj PLAY's games exactly as the games registry does, in its order", () => {
    const registry = read("src", "features", "play", "registry.tsx");
    const titles = [...registry.matchAll(/^\s+title: "([^"]+)",?$/gm)].map((m) => m[1]);
    expect(titles.length).toBeGreaterThan(0);
    expect(PLAY_GAMES.map((g) => g.title)).toEqual(titles);
  });

  it("gives the home page's structured data exactly this feature list, games and ripples included", () => {
    expect(structuredData.featureList).toEqual(FEATURE_LIST);
    expect(structuredData.featureList.some((f) => f.startsWith(`${WATER_RIPPLES.name}:`))).toBe(true);
    for (const game of PLAY_GAMES) expect(structuredData.featureList.join(" "), game.title).toContain(game.title);
    expect(structuredData.description).toMatch(/10 free games/);
    expect(structuredData.description).toMatch(/water ripple/);
  });

  it("answers to the name as people type it", () => {
    for (const name of ["maNOWj", "manowj", "Manowj GeoIntel", "Manowj Geo Intel"]) {
      expect(structuredData.alternateName).toContain(name);
    }
  });

  it("mentions the AI agents, the games and the water ripples in the line Google shows under the result", () => {
    for (const phrase of ["ai agents", "10 games", "water ripples"]) expect(description.toLowerCase()).toContain(phrase);
  });

  it("names every feature and every game in the home page's built-in text", () => {
    for (const feature of ALL_FEATURES) {
      if (feature.name === "maNOWj PLAY") continue; // stands as its own line, followed by each game
      expect(builtInText, feature.name).toContain(feature.name);
    }
    expect(builtInText).toContain("maNOWj PLAY");
    for (const game of PLAY_GAMES) expect(builtInText, game.title).toContain(game.title);
    expect(builtInText).toContain('href="/features"');
  });

  it("names every feature and every game in llms.txt and in the README", () => {
    for (const [file, text] of [["llms.txt", llms], ["README.md", readme]] as const) {
      for (const feature of ALL_FEATURES) expect(text, `${file}: ${feature.name}`).toContain(feature.name);
      for (const game of PLAY_GAMES) expect(text, `${file}: ${game.title}`).toContain(game.title);
    }
    expect(llms).toContain("(https://www.manowj.com/features)");
  });

  it("has an All features page built from the same list, linked from every other guide page", () => {
    const routes = new Map(prerenderRoutes().map((r) => [r.path, r]));
    const page = routes.get("/features");
    expect(page, "/features is not prerendered").toBeTruthy();
    for (const feature of ALL_FEATURES) {
      if (feature.name === "maNOWj PLAY") continue;
      expect(page!.body, feature.name).toContain(esc(feature.name));
    }
    for (const game of PLAY_GAMES) expect(page!.body, game.title).toContain(esc(game.title));
    expect(page!.body).toContain(esc(WATER_RIPPLES.summary));
    for (const other of INFO_PAGES.filter((p) => p.path !== "/features")) {
      expect(routes.get(other.path)!.body, other.path).toContain('href="/features"');
    }
  });

  it("never advertises the map games that were removed on request", () => {
    const landing = read("src", "features", "landing", "LandingPage.tsx").replace(/\/\*[\s\S]*?\*\//g, "");
    const places: Array<[string, string]> = [
      ["index.html", withoutComments(indexHtml)],
      ["README.md", readme],
      ["LandingPage.tsx", landing],
      ["/features", prerenderRoutes().find((r) => r.path === "/features")!.body],
    ];
    for (const [where, text] of places) {
      for (const phrase of ["maNOWj Daily", "Five satellite views a day", "Where Am I", "Map Race"]) {
        expect(text, `${where} advertises "${phrase}"`).not.toContain(phrase);
      }
    }
    // llms.txt may say the Daily is gone, never that it can be played.
    expect(llms).not.toMatch(/Play maNOWj Daily|Five satellite views a day/);
  });
});
