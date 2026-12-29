import { PLAY_URL } from "./share";

/**
 * Addresses that open maNOWj PLAY on arrival (28 December 2026): /play opens
 * the games and /play/cricket opens Cricket Arena.
 *
 * The games stay an overlay on the map (src/stores/gamesStore.ts says why),
 * opened on arrival the way /privacy opens its panel. These addresses give
 * them a link to share and a page that search engines can read
 * (src/seo/playPages.ts writes it, from the titles and descriptions here).
 *
 * The value is the game to open, or null for the games' own menu.
 */
export const PLAY_LINKS: ReadonlyMap<string, string | null> = new Map([
  ["/play", null],
  ["/play/cricket", "cricket"],
]);

// The site's address, written down once for maNOWj PLAY (tests/unit/shareUrl.test.ts).
const ORIGIN = PLAY_URL;

/**
 * Cricket Arena's own address (29 December 2026). A shared cricket result
 * and a challenge link (games/cricket/challenge.ts) both point here, so
 * whoever taps one lands in the game, not on the map.
 */
export const CRICKET_URL = `${ORIGIN}/play/cricket`;

/**
 * Each address's title, description and link-preview picture: in the static
 * HTML at build time, and set again by the app (usePageMeta), so the page
 * describes itself whichever copy of the HTML was served. A test checks the
 * number of games against maNOWj PLAY's list.
 */
export const PLAY_META: ReadonlyMap<string, { title: string; description: string; url: string; image?: string }> = new Map([
  [
    "/play",
    {
      title: "maNOWj PLAY: 10 free games in your browser | maNOWj GeoIntel",
      description:
        "Ten free games in your browser, from Cricket Arena, a full 3D match, to World Quiz, Ultimate Tic-Tac-Toe and Four in a Row. No sign-up, nothing to install.",
      url: `${ORIGIN}/play`,
    },
  ],
  [
    "/play/cricket",
    {
      title: "Cricket Arena: free 3D cricket game | maNOWj GeoIntel",
      description:
        "Play a full cricket match in 3D in your browser, free with no sign-up: bat, bowl or both over 2 to 20 overs, with DRS, replays and three stadiums.",
      url: CRICKET_URL,
      image: `${ORIGIN}/og-cricket.jpg`,
    },
  ],
]);
