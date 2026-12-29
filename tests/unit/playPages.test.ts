import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { renderRoute } from "../../plugins/vite-plugin-prerender";
import { prerenderRoutes, SITE_ORIGIN } from "@/seo/routeMeta";
import { CRICKET_FACTS, CRICKET_PAGE, PLAY_HUB_PAGE, PLAY_PAGES } from "@/seo/playPages";
import { PLAY_GAMES } from "@/seo/productFeatures";
import { PLAY_LINKS, PLAY_META } from "@/features/play/playLinks";
import { LEAGUE_NAME, LEAGUE_TEAMS, NATIONAL_TEAMS } from "@/features/play/games/cricket/teams";
import { GROUNDS, GROUND_LABEL, PITCHES, WEATHERS } from "@/features/play/games/cricket/prefs";
import { MAX_OVERS, MIN_OVERS } from "@/features/play/games/cricket/arena";

/**
 * maNOWj PLAY's own addresses (28 December 2026): /play opens the games and
 * /play/cricket opens Cricket Arena, each with a page of its own for search
 * engines, link previews and AI assistants.
 */

const root = path.resolve(__dirname, "../..");
const indexHtml = fs.readFileSync(path.join(root, "index.html"), "utf8");
const sitemap = fs.readFileSync(path.join(root, "public/sitemap.xml"), "utf8");
const routes = prerenderRoutes();
const byPath = new Map(routes.map((r) => [r.path, r]));

/** Width and height from a JPEG's start-of-frame marker. */
function jpegSize(file: string): { width: number; height: number } | null {
  const b = fs.readFileSync(file);
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  let i = 2;
  while (i < b.length) {
    if (b[i] !== 0xff) return null;
    const marker = b[i + 1]!;
    const length = b.readUInt16BE(i + 2);
    if (marker >= 0xc0 && marker <= 0xc3) return { height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) };
    i += 2 + length;
  }
  return null;
}

describe("maNOWj PLAY's addresses", () => {
  it("are the two pages written here, and each is a real file at build time", () => {
    expect([...PLAY_LINKS.keys()]).toEqual(PLAY_PAGES.map((p) => p.path));
    for (const p of PLAY_PAGES) expect(byPath.has(p.path), p.path).toBe(true);
    // Other games have no address of their own: it would be a 404, not the map.
    expect(byPath.has("/play/tic-tac-toe")).toBe(false);
  });

  it("open the games' menu or Cricket Arena, both games that exist", () => {
    expect(PLAY_LINKS.get("/play")).toBeNull();
    expect(PLAY_LINKS.get("/play/cricket")).toBe("cricket");
    const registry = fs.readFileSync(path.join(root, "src/features/play/registry.tsx"), "utf8");
    expect(registry).toContain('id: "cricket"');
  });

  it.each(PLAY_PAGES.map((p) => [p.path, p] as const))("%s has its own title, description, canonical, heading and structured data", (pagePath, page) => {
    const html = renderRoute(indexHtml, byPath.get(pagePath)!);
    const url = `${SITE_ORIGIN}${pagePath}`;
    expect(html).toContain(`<title>${page.title}</title>`);
    expect(page.title.length).toBeLessThanOrEqual(60);
    expect(page.description.length).toBeGreaterThanOrEqual(120);
    expect(page.description.length).toBeLessThanOrEqual(160);
    expect(html).toContain(`<link rel="canonical" href="${url}"`);
    expect(html).toContain(`<meta property="og:url" content="${url}"`);
    expect(html.match(/<h1>([^<]*)<\/h1>/)?.[1]).toBe(page.h1);
    const ld = html.match(new RegExp(`<script type="application/ld\\+json" data-schema-id="${page.schemaId}">([\\s\\S]*?)</script>`))?.[1];
    expect(ld, "its own JSON-LD block").toBeTruthy();
    const data = JSON.parse(ld!) as { "@graph": Array<Record<string, unknown>> };
    expect(data["@graph"][0]!.url).toBe(url);
    // No ratings or reviews: the site has none to show.
    expect(ld).not.toMatch(/aggregateRating|"review"/);
    // In the sitemap, so search engines are told about it.
    expect(sitemap).toContain(`<loc>${url}</loc>`);
  });

  it("titles and descriptions differ from every other page's", () => {
    for (const page of PLAY_PAGES) {
      for (const r of routes) {
        if (r.path === page.path) continue;
        expect(r.meta.title, r.path).not.toBe(page.title);
        expect(r.meta.description, r.path).not.toBe(page.description);
      }
    }
  });

  it("gives the app the same title, description and picture as the static HTML", () => {
    for (const page of PLAY_PAGES) {
      const meta = PLAY_META.get(page.path)!;
      expect(meta.title).toBe(page.title);
      expect(meta.description).toBe(page.description);
      expect(meta.url).toBe(`${SITE_ORIGIN}${page.path}`);
      expect(meta.image).toBe(page.image ? `${SITE_ORIGIN}${page.image.path}` : undefined);
    }
    // The number of games and the overs, written out in the text, are the real ones.
    expect(PLAY_META.get("/play")!.title).toContain(`${PLAY_GAMES.length} free games`);
    expect(PLAY_META.get("/play/cricket")!.description).toContain(`over ${MIN_OVERS} to ${MAX_OVERS} overs`);
  });

  it("lists every game on /play, and links Cricket Arena's own page", () => {
    for (const g of PLAY_GAMES) expect(PLAY_HUB_PAGE.body).toContain(`<b>${g.title}</b>`);
    expect(PLAY_HUB_PAGE.body).toContain('href="/play/cricket"');
    expect(PLAY_HUB_PAGE.h1).toBe(`maNOWj PLAY: ${PLAY_GAMES.length} free games`);
  });
});

describe("Cricket Arena's page", () => {
  it("states what the game really has", () => {
    expect(CRICKET_FACTS.overs).toEqual({ min: MIN_OVERS, max: MAX_OVERS });
    expect(CRICKET_FACTS.leagueName).toBe(LEAGUE_NAME);
    expect(CRICKET_FACTS.leagueTeams).toBe(LEAGUE_TEAMS.length);
    expect(CRICKET_FACTS.nationalTeams).toBe(NATIONAL_TEAMS.length);
    expect(CRICKET_FACTS.firstLeagueTeam).toBe(LEAGUE_TEAMS[0]!.name);
    expect(CRICKET_FACTS.lastLeagueTeam).toBe(LEAGUE_TEAMS[LEAGUE_TEAMS.length - 1]!.name);
    expect(CRICKET_FACTS.stadiums).toEqual(GROUNDS.map((g) => GROUND_LABEL[g]));
    expect([...CRICKET_FACTS.pitches].sort()).toEqual([...PITCHES].sort());
    expect([...CRICKET_FACTS.skies].sort()).toEqual([...WEATHERS].sort());
    const cricketPro = fs.readFileSync(path.join(root, "src/features/play/games/cricket/CricketPro.tsx"), "utf8");
    expect(cricketPro).toContain('const DIFFICULTY_LABEL: Record<Difficulty, string> = { easy: "Easy", normal: "Normal", hard: "Hard" };');
    expect(CRICKET_FACTS.levels).toEqual(["Easy", "Normal", "Hard"]);
  });

  it("says so in its text", () => {
    const text = CRICKET_PAGE.body;
    expect(text).toContain("over 2 to 20 overs");
    expect(text).toContain("Three levels: Easy, Normal and Hard.");
    expect(text).toContain("Pearl Bowl, Harbour Oval and Fort Ground");
    expect(text).toContain("eight city sides, from the Hyderabad Pearls to the Jaipur Jewels");
    expect(text).toContain("ten national teams");
    expect(text).toContain("Green, flat or dusty pitches, and clear, cloudy or hazy skies");
  });

  it("has a link preview picture of its own, 1200 by 630, with a description", () => {
    const html = renderRoute(indexHtml, byPath.get("/play/cricket")!);
    const image = `${SITE_ORIGIN}/og-cricket.jpg`;
    expect(html).toContain(`<meta property="og:image" content="${image}"`);
    expect(html).toContain(`<meta name="twitter:image" content="${image}"`);
    expect(html).toContain(`<meta property="og:image:alt" content="${CRICKET_PAGE.image!.alt}"`);
    expect(jpegSize(path.join(root, "public/og-cricket.jpg"))).toEqual({ width: 1200, height: 630 });
    // Every other page keeps the site's card.
    expect(renderRoute(indexHtml, byPath.get("/play")!)).toContain('<meta property="og:image" content="https://www.manowj.com/og-image-v4.jpg"');
  });
});
