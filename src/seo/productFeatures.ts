/**
 * Everything maNOWj GeoIntel does, in one list.
 *
 * Asked for on 7 December 2026: "if I ask about maNOWj GeoIntel, it needs to
 * say everything, with the games and the ripples as well, anywhere, like
 * Google, ChatGPT and others." Those answers are written from what the site
 * says about itself, and before this it said different things in different
 * places: the home page's structured data listed 11 features and none of the
 * AI agents, games or ripples, and three places still advertised maNOWj
 * Daily, a game removed on request.
 *
 * So this is the one list. It feeds the /features page directly
 * (infoPages.ts), and tests/unit/productFeatures.test.ts keeps the others in
 * step with it: the structured data and the built-in text of the home page
 * (index.html), llms.txt and the README.
 *
 * Names are the ones a visitor sees (tests/unit/featureNaming.test.ts):
 * "Ask maNOWj" is the chat assistant, "Find things on the map" the plain
 * English map search; "Copilot" is a code name only.
 *
 * Rules: only what a visitor can use today, nothing planned; and the map
 * games removed on request (Daily, Where Am I and the others named in
 * features/play/registry.tsx) are never named here.
 *
 * Only relative imports: the build step loads this from vite.config.ts.
 */

export interface ProductFeature {
  name: string;
  /** One sentence. Also an entry of the home page's structured-data featureList, as "name: summary". */
  summary: string;
}

export interface FeatureGroup {
  heading: string;
  features: ProductFeature[];
}

/**
 * maNOWj PLAY, in the menu: every game in features/play/registry.tsx, in its
 * order, with its own tagline. A test checks the titles against the registry.
 */
export const PLAY_GAMES: ReadonlyArray<{ title: string; tagline: string }> = [
  { title: "Fly maNOWj", tagline: "Tap to keep Manoj in the air. Thread the towers, grab the map pins." },
  { title: "Ultimate Tic-Tac-Toe", tagline: "Nine boards. Your move decides where your opponent plays next." },
  { title: "World Quiz", tagline: "Capitals, countries and regions. Ten questions." },
  { title: "The Impostor", tagline: "Five statements. Four are true. Find the one that is lying." },
  { title: "Crack the Code", tagline: "Every symbol hides a number. Work out what they are worth." },
  { title: "Pattern Breaker", tagline: "Find the rule and carry it forward. Fifteen seconds a puzzle." },
  { title: "Cricket Arena", tagline: "A whole match: the toss, then bat and bowl against the computer over 1 to 20 overs, with scorecards, DRS and Super Overs." },
  { title: "Find It", tagline: "Spot the one that matches before the clock does. Three mistakes and the run is over." },
  { title: "Geo Memory", tagline: "Flip two flags; matching pairs stay up." },
  { title: "Four in a Row", tagline: "Drop your colour and line up four, against the computer at three strengths or a friend beside you." },
];

const GAME_LIST = `${PLAY_GAMES.slice(0, -1).map((g) => g.title).join(", ")} and ${PLAY_GAMES[PLAY_GAMES.length - 1]!.title}`;

export const WATER_RIPPLES: ProductFeature = {
  name: "Water ripples",
  summary:
    "On a computer, move the mouse over any sea, lake or river and the water ripples: rings spread and cross, a wake follows the cursor and the waves fade at the shore.",
};

export const FEATURE_GROUPS: FeatureGroup[] = [
  {
    heading: "Search and ask",
    features: [
      { name: "Search anywhere", summary: "Search any place, address, landmark or coordinates in the world, with suggestions as you type, or start from your current location." },
      { name: "Find things on the map", summary: "Type what you want in plain English, such as \"hospitals within 2 km\", and the answer is drawn on the map." },
    ],
  },
  {
    heading: "Understand any place",
    features: [
      { name: "What's here", summary: "Tap any point for its address and what the building is used for (residential, commercial, mixed use, institutional, industrial, open space or transport), with a confidence level and the evidence behind it." },
      { name: "Area evidence", summary: "Land use and mapped features around a point, in a radius you choose from 100 m to 5 km, with building heights where mapped." },
      { name: "Population and officials", summary: "Population with its census year, and the current elected officials for the area, from Wikidata." },
      { name: "Weather, air quality and news", summary: "The forecast and air quality from Open-Meteo, and recent local news for the place." },
      { name: "Site plans and records", summary: "Official land-record, planning and permit portals for India and 24 other countries, with construction records and a live news search for approvals near the place." },
    ],
  },
  {
    heading: "AI that shows its evidence",
    features: [
      { name: "Six AI agents", summary: "Search Intelligence, GIS Intelligence, Property Intelligence, Navigation, Travel Intelligence and Make My Trip (plans of 1 to 3 days from real nearby places); every answer shows its evidence, sources, confidence and the model that wrote it." },
      { name: "Ask the agents together", summary: "One question answered by the agents suited to it, in a single combined answer." },
      { name: "Ask maNOWj", summary: "A chat assistant for the app and the place you chose, whose answers cite a knowledge base." },
    ],
  },
  {
    heading: "Map and imagery",
    features: [
      { name: "Map styles and 3D", summary: "Standard, satellite, dark and terrain maps, in 2D or 3D with real 3D buildings." },
      { name: "Live layers", summary: "Rain radar, earthquakes and air quality drawn over the map as they update." },
      { name: "Satellite photos, new and old", summary: "The date and cloud cover of the latest Sentinel-2 photo of a spot, and a timeline of past imagery: NASA daily views back to 2012 and sharp Esri versions since 2014." },
      WATER_RIPPLES,
    ],
  },
  {
    heading: "Get there",
    features: [
      { name: "Directions", summary: "Routes by car, on foot or by bike, with alternatives, times and a list of turns." },
      { name: "Live navigation", summary: "Turn-by-turn navigation with GPS, automatic rerouting and the screen kept on." },
      { name: "Nearby", summary: "Fuel, ATMs, hospitals, food, metro and bus stops, pharmacies and cafés near any point." },
    ],
  },
  {
    heading: "Measure, compare and share",
    features: [
      { name: "Radius search", summary: "Count hospitals, schools, shops, ATMs and more within 100 m to 5 km of a point, and download the list as CSV or GeoJSON." },
      { name: "Measure", summary: "Measure a distance, or draw a shape to measure an area." },
      { name: "Area report", summary: "A printable neighbourhood report for any address, with its sources." },
      { name: "City pages and comparisons", summary: "Pages for 12 Indian cities, and side-by-side comparisons of any two of them." },
      { name: "Share, import and export", summary: "Links that reopen the same place on any device; import GeoJSON, KML or CSV; export GeoJSON or CSV." },
    ],
  },
  {
    heading: "Play",
    features: [{ name: "maNOWj PLAY", summary: `${PLAY_GAMES.length} free games in the menu: ${GAME_LIST}.` }],
  },
  {
    heading: "Made for everyone",
    features: [
      { name: "Free, no account", summary: "Free to use, with no sign-up." },
      { name: "Install as an app", summary: "Add it to a phone's home screen, and it reopens instantly." },
      { name: "Your settings", summary: "Light, dark or system theme, metric or imperial units, and less motion if you prefer." },
      { name: "Command palette", summary: "Press Ctrl or Cmd + K to reach any tool." },
      { name: "Guide and tour", summary: "A one-line guide to every tool, and a guided tour on a first visit." },
    ],
  },
];

/** Every feature, in order. */
export const ALL_FEATURES: ProductFeature[] = FEATURE_GROUPS.flatMap((g) => g.features);

/** The home page's structured-data featureList, exactly: index.html must match it (a test checks). */
export const FEATURE_LIST: string[] = ALL_FEATURES.map((f) => `${f.name}: ${f.summary}`);

/** One paragraph for anything that needs the whole product in a few lines. */
export const PRODUCT_SUMMARY =
  `maNOWj GeoIntel is a free AI map by Manoj Kumar Gudla. Pick any place to see what is there and how sure the app is, ` +
  `ask AI agents that show their evidence, measure and compare areas, look back through satellite history, get there with ` +
  `live turn-by-turn navigation, play ${PLAY_GAMES.length} free games in maNOWj PLAY, and, on a computer, watch the water ripple ` +
  `under the mouse. Every figure shows its source and date.`;
