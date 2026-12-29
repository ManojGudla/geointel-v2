/**
 * The pages for maNOWj PLAY's own addresses (28 December 2026): /play, the
 * games, and /play/cricket, Cricket Arena.
 *
 * Both open the map with the games on top (src/features/play/playLinks.ts).
 * What is here is what a crawler, a link preview or an AI assistant reads in
 * the static HTML before any script runs. The sitemap's rule applies: a page
 * of its own only where there is something of its own to say. The other
 * games are small enough that /play describes them in a line each; Cricket
 * Arena is a whole match, so it has its own page.
 *
 * Every fact about Cricket Arena below is checked against the game's own data
 * by tests/unit/playPages.test.ts, so the page cannot drift from the game.
 */

import { PLAY_GAMES } from "./productFeatures";
import { PLAY_META } from "../features/play/playLinks";

const SITE_ORIGIN = "https://www.manowj.com";
const APP_REF = { "@type": "SoftwareApplication", "@id": `${SITE_ORIGIN}/#app`, name: "maNOWj GeoIntel", url: `${SITE_ORIGIN}/` };
const AUTHOR = { "@type": "Person", name: "Manoj Kumar Gudla" };
const SITE = { "@type": "WebSite", name: "maNOWj GeoIntel", url: `${SITE_ORIGIN}/` };

export interface PlayPage {
  path: string;
  title: string;
  description: string;
  h1: string;
  /** The link preview's picture: 1200 by 630, JPEG, in public/. */
  image?: { path: string; alt: string };
  body: string;
  schemaId: string;
  schema: Record<string, unknown>;
}

function esc(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** The facts the cricket page states, in one place, for the page and its test. */
export const CRICKET_FACTS = {
  overs: { min: 2, max: 20 },
  levels: ["Easy", "Normal", "Hard"],
  leagueName: "maNOWj T20 League",
  leagueTeams: 8,
  nationalTeams: 10,
  firstLeagueTeam: "Hyderabad Pearls",
  lastLeagueTeam: "Jaipur Jewels",
  stadiums: ["Pearl Bowl", "Harbour Oval", "Fort Ground"],
  pitches: ["green", "flat", "dusty"],
  skies: ["clear", "cloudy", "hazy"],
} as const;

const F = CRICKET_FACTS;
const list = (items: readonly string[]) => `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
const listOr = (items: readonly string[]) => `${items.slice(0, -1).join(", ")} or ${items[items.length - 1]}`;

const CRICKET_META = PLAY_META.get("/play/cricket")!;
const CRICKET_DESCRIPTION = CRICKET_META.description;

export const CRICKET_PAGE: PlayPage = {
  path: "/play/cricket",
  title: CRICKET_META.title,
  description: CRICKET_DESCRIPTION,
  h1: "Cricket Arena: a free 3D cricket game",
  image: {
    path: "/og-cricket.jpg",
    alt: "Cricket Arena in 3D: a slow-motion replay of a batter's shot, side-on, with the wicketkeeper crouched behind the stumps and the crowd in the stands.",
  },
  body: [
    "<h1>Cricket Arena: a free 3D cricket game</h1>",
    "<p>Cricket Arena is a full cricket match you play in your browser, on a phone or a computer. It is free, with no sign-up and nothing to install. " +
      "It is part of maNOWj PLAY, the games inside maNOWj GeoIntel, made by Manoj Kumar Gudla.</p>",
    "<h2>How a match works</h2>",
    "<ul>",
    `<li>Bat, bowl or both: chase a target or set one, over ${F.overs.min} to ${F.overs.max} overs, as the toss decides.</li>`,
    "<li>As the batter, time each shot and choose where to hit it. As the bowler, choose pace, medium pace or spin, the line and the length.</li>",
    `<li>Three levels: ${list(F.levels)}.</li>`,
    "<li>Leave in the middle of a match and carry on later where you left off.</li>",
    "<li>Challenge a friend: after your innings, send a link that sets your score as their target, in the same overs and on the same level.</li>",
    "</ul>",
    "<h2>Like a TV broadcast</h2>",
    "<ul>",
    "<li>A live scorecard with the run rates, the powerplay and who bats or bowls next.</li>",
    "<li>The Decision Review System (DRS) with ball tracking, replays of wickets and big shots, commentary and a fan cam.</li>",
    "<li>Celebrations for fifties and hundreds, and a trophy when you win.</li>",
    "</ul>",
    "<h2>Conditions that change the game</h2>",
    "<ul>",
    `<li>${listOr(F.pitches).replace(/^./, (c) => c.toUpperCase())} pitches, and ${listOr(F.skies)} skies, change how the ball bounces, seams, turns and swings.</li>`,
    `<li>Three stadiums of our own design: ${list(F.stadiums)}, in 3D or a lighter 2D view.</li>`,
    "</ul>",
    "<h2>Teams</h2>",
    `<p>The ${F.leagueName} has ${F.leagueTeams === 8 ? "eight" : F.leagueTeams} city sides, from the ${F.firstLeagueTeam} to the ${F.lastLeagueTeam}, ` +
      `and there are ${F.nationalTeams === 10 ? "ten" : F.nationalTeams} national teams. Every crest is our own design, and no real league's logos or players are used.</p>`,
    '<p><a href="/play/cricket">Play Cricket Arena</a> · <a href="/play">All the games in maNOWj PLAY</a> · <a href="/">Open the map</a></p>',
  ].join("\n"),
  schemaId: "play-cricket",
  schema: {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebPage",
        "@id": `${SITE_ORIGIN}/play/cricket#webpage`,
        name: "Cricket Arena: a free 3D cricket game",
        description: CRICKET_DESCRIPTION,
        url: `${SITE_ORIGIN}/play/cricket`,
        inLanguage: "en-IN",
        isPartOf: SITE,
        about: { "@id": `${SITE_ORIGIN}/play/cricket#game` },
        author: AUTHOR,
        breadcrumb: {
          "@type": "BreadcrumbList",
          itemListElement: [
            { "@type": "ListItem", position: 1, name: "maNOWj GeoIntel", item: `${SITE_ORIGIN}/` },
            { "@type": "ListItem", position: 2, name: "maNOWj PLAY", item: `${SITE_ORIGIN}/play` },
            { "@type": "ListItem", position: 3, name: "Cricket Arena", item: `${SITE_ORIGIN}/play/cricket` },
          ],
        },
      },
      {
        "@type": "VideoGame",
        "@id": `${SITE_ORIGIN}/play/cricket#game`,
        name: "Cricket Arena",
        description: CRICKET_DESCRIPTION,
        url: `${SITE_ORIGIN}/play/cricket`,
        image: `${SITE_ORIGIN}/og-cricket.jpg`,
        genre: ["Sports", "Cricket"],
        gamePlatform: "Web browser",
        applicationCategory: "GameApplication",
        operatingSystem: "Any",
        playMode: "SinglePlayer",
        inLanguage: "en",
        isAccessibleForFree: true,
        offers: { "@type": "Offer", price: "0", priceCurrency: "INR" },
        author: AUTHOR,
        isPartOf: APP_REF,
      },
    ],
  },
};

const PLAY_HUB_META = PLAY_META.get("/play")!;
const PLAY_DESCRIPTION = PLAY_HUB_META.description;

export const PLAY_HUB_PAGE: PlayPage = {
  path: "/play",
  title: PLAY_HUB_META.title,
  description: PLAY_DESCRIPTION,
  h1: `maNOWj PLAY: ${PLAY_GAMES.length} free games`,
  body: [
    `<h1>maNOWj PLAY: ${PLAY_GAMES.length} free games</h1>`,
    "<p>maNOWj PLAY is the games corner of maNOWj GeoIntel: free games that run in your browser, on a phone or a computer, " +
      "with no sign-up and nothing to install. Your scores stay on your device.</p>",
    "<ul>",
    ...PLAY_GAMES.map((g) =>
      g.title === "Cricket Arena"
        ? `<li><a href="/play/cricket"><b>${esc(g.title)}</b></a>: ${esc(g.tagline)}</li>`
        : `<li><b>${esc(g.title)}</b>: ${esc(g.tagline)}</li>`
    ),
    "</ul>",
    '<p><a href="/play">Open maNOWj PLAY</a> · <a href="/play/cricket">Play Cricket Arena</a> · <a href="/">Open the map</a></p>',
  ].join("\n"),
  schemaId: "play",
  schema: {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "CollectionPage",
        "@id": `${SITE_ORIGIN}/play#webpage`,
        name: `maNOWj PLAY: ${PLAY_GAMES.length} free games`,
        description: PLAY_DESCRIPTION,
        url: `${SITE_ORIGIN}/play`,
        inLanguage: "en-IN",
        isPartOf: SITE,
        about: APP_REF,
        author: AUTHOR,
        mainEntity: {
          "@type": "ItemList",
          numberOfItems: PLAY_GAMES.length,
          itemListElement: PLAY_GAMES.map((g, i) => ({
            "@type": "ListItem",
            position: i + 1,
            name: g.title,
            ...(g.title === "Cricket Arena" ? { url: `${SITE_ORIGIN}/play/cricket` } : {}),
          })),
        },
      },
    ],
  },
};

export const PLAY_PAGES: readonly PlayPage[] = [PLAY_HUB_PAGE, CRICKET_PAGE];
