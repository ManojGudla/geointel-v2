import type { ApiHandler } from "../_lib/http.js";
import { withMaintenanceGuard } from "../_lib/maintenance.js";
import { ok, err, getQueryParam, getClientIp, withEdgeCache } from "../_lib/http.js";
import { TtlCache, RateLimiter, fetchWithTimeout } from "../_lib/cache.js";
import { parseRssItems, type ParsedRssItem } from "../_lib/rss.js";

/**
 * News for a place, from Google News RSS.
 *
 * Reworked on 26 November 2026, after the owner asked for news to work
 * properly. What was wrong with the first version:
 *
 * - Nothing was sorted. Google News RSS search results come in relevance
 *   order, so a two-year-old story could sit above this morning's.
 * - Nothing was recent. With no time limit in the query, an ordinary city
 *   name returned articles from any year.
 * - "Hyderabad real estate OR property" does not mean what it looks like:
 *   OR binds only to the words either side of it. The topics are now
 *   bracketed, and the place is quoted so "Abids" does not match "abides".
 * - Every title ended with " - Source", and the source was printed again
 *   beside it.
 * - The locality was never asked about: Gachibowli and Old City got the
 *   same Hyderabad list. When the panel passes an area inside the city, it
 *   gets its own "Nearby" set first.
 *
 * Google's `when:Nd` search operator limits each feed to the last N days.
 * When a quiet place has nothing that recent, each feed is asked again
 * without the limit, and the articles say how old they are.
 */

export interface Article {
  title: string;
  source: string;
  category: string;
  url: string;
  /** For display, e.g. "26 Nov 2026"; "Recent" when the feed gave no date. */
  publishedAt: string;
  /** ISO time, for sorting and for "3 hours ago". Absent when the feed gave no date. */
  publishedIso?: string;
}

const cache = new TtlCache<{ articles: Article[]; widened: boolean }>(10 * 60 * 1000);
const limiter = new RateLimiter(60_000, 20);

const PER_FEED = 6;
const MAX_ARTICLES = 14;

interface Feed {
  category: string;
  query: string;
  days: number;
}

/** Quotes a name for a search, dropping characters that would break the quoting. */
function quoted(name: string): string {
  return `"${name.replace(/["()]/g, " ").replace(/\s+/g, " ").trim()}"`;
}

export function newsFeeds(place: string, area?: string): Feed[] {
  const p = quoted(place);
  const feeds: Feed[] = [];
  if (area && area.toLowerCase() !== place.toLowerCase()) {
    feeds.push({ category: "Nearby", query: `${quoted(area)} ${p}`, days: 30 });
  }
  feeds.push(
    { category: "Local", query: p, days: 7 },
    { category: "Real Estate", query: `${p} (real estate OR property OR housing OR RERA)`, days: 30 },
    { category: "Infrastructure", query: `${p} (infrastructure OR metro OR flyover OR road OR development)`, days: 30 }
  );
  return feeds;
}

/*
  A live web search for the site plans panel (topic=site), asked for on 30
  November 2026: "check with site plans at real time websearch". No search
  engine indexes approved plans, but local news reports them as they happen:
  a building permission granted, a RERA registration, a layout approved, a
  flyover started, a project stalled. The words differ by language, so each
  language has its own; a country's own Google News edition is searched, in
  its own language, because local construction is written about locally.
*/
const SITE_WORDS: Record<string, { approvals: string; building: string; works: string }> = {
  // Phrases only: a bare "approved" matched every kind of news ("holidays approved").
  en: {
    approvals: '("building permission" OR "building permit" OR "site plan" OR "layout approval" OR RERA OR "planning permission" OR "planning application" OR "master plan" OR rezoning)',
    building: '(construction OR "under construction" OR "new project" OR redevelopment OR "foundation stone" OR "real estate")',
    works: '(metro OR flyover OR highway OR "road widening" OR bridge OR infrastructure)',
  },
  es: {
    approvals: '("licencia de construcción" OR "permiso de construcción" OR "uso de suelo" OR "plan parcial" OR "desarrollo urbano" OR zonificación)',
    building: '(construcción OR obra OR "nuevo proyecto" OR fraccionamiento OR "desarrollo inmobiliario" OR edificio)',
    works: '(carretera OR puente OR "obra pública" OR infraestructura OR metro)',
  },
  pt: {
    approvals: '("alvará de construção" OR "licença de obra" OR "plano diretor" OR loteamento OR zoneamento)',
    building: '(construção OR obra OR "novo empreendimento" OR empreendimento OR edifício)',
    works: '(rodovia OR viaduto OR ponte OR infraestrutura OR metrô)',
  },
  fr: {
    approvals: '("permis de construire" OR "plan local d\'urbanisme" OR PLU OR "permis d\'aménager" OR lotissement)',
    building: '(construction OR chantier OR "nouveau projet" OR immeuble OR aménagement)',
    works: '(tramway OR métro OR pont OR rocade OR infrastructure)',
  },
  de: {
    approvals: "(Baugenehmigung OR Bebauungsplan OR Bauantrag OR Flächennutzungsplan OR Baugebiet)",
    building: "(Baustelle OR Neubau OR Bauprojekt OR Wohnungsbau OR Bauarbeiten)",
    works: "(Brücke OR Autobahn OR Straßenbau OR Infrastruktur OR U-Bahn)",
  },
};

/** Google News editions: [language for the words, hl, gl, ceid]. Everything else reads the US English edition. */
const EDITIONS: Record<string, [keyof typeof SITE_WORDS, string, string, string]> = {
  in: ["en", "en-IN", "IN", "IN:en"],
  us: ["en", "en-US", "US", "US:en"],
  gb: ["en", "en-GB", "GB", "GB:en"],
  ie: ["en", "en-IE", "IE", "IE:en"],
  ca: ["en", "en-CA", "CA", "CA:en"],
  au: ["en", "en-AU", "AU", "AU:en"],
  nz: ["en", "en-NZ", "NZ", "NZ:en"],
  sg: ["en", "en-SG", "SG", "SG:en"],
  my: ["en", "en-MY", "MY", "MY:en"],
  ph: ["en", "en-PH", "PH", "PH:en"],
  pk: ["en", "en-PK", "PK", "PK:en"],
  bd: ["en", "en-BD", "BD", "BD:en"],
  ae: ["en", "en-AE", "AE", "AE:en"],
  za: ["en", "en-ZA", "ZA", "ZA:en"],
  ng: ["en", "en-NG", "NG", "NG:en"],
  ke: ["en", "en-KE", "KE", "KE:en"],
  mx: ["es", "es-419", "MX", "MX:es-419"],
  ar: ["es", "es-419", "AR", "AR:es-419"],
  co: ["es", "es-419", "CO", "CO:es-419"],
  cl: ["es", "es-419", "CL", "CL:es-419"],
  pe: ["es", "es-419", "PE", "PE:es-419"],
  es: ["es", "es", "ES", "ES:es"],
  br: ["pt", "pt-BR", "BR", "BR:pt-419"],
  pt: ["pt", "pt-PT", "PT", "PT:pt-150"],
  fr: ["fr", "fr", "FR", "FR:fr"],
  be: ["fr", "fr", "BE", "BE:fr"],
  de: ["de", "de", "DE", "DE:de"],
  at: ["de", "de", "AT", "AT:de"],
  ch: ["de", "de", "CH", "CH:de"],
};

export interface Edition {
  words: (typeof SITE_WORDS)[string];
  hl: string;
  gl: string;
  ceid: string;
}

export function editionFor(country?: string): Edition {
  const [lang, hl, gl, ceid] = EDITIONS[(country ?? "").trim().toLowerCase()] ?? EDITIONS.us!;
  return { words: SITE_WORDS[lang]!, hl, gl, ceid };
}

/** The site plans search: approvals, building, and public works, at the place and (when given) the neighbourhood. */
export function siteFeeds(place: string, area: string | undefined, edition: Edition): Feed[] {
  const p = quoted(place);
  const feeds: Feed[] = [];
  if (area && area.toLowerCase() !== place.toLowerCase()) {
    feeds.push({ category: "Nearby", query: `${quoted(area)} ${p} ${edition.words.building}`, days: 180 });
  }
  feeds.push(
    { category: "Approvals", query: `${p} ${edition.words.approvals}`, days: 120 },
    { category: "Construction", query: `${p} ${edition.words.building}`, days: 60 },
    { category: "Public works", query: `${p} ${edition.words.works}`, days: 60 }
  );
  return feeds;
}

export function feedUrl(query: string, days: number | null, edition: Pick<Edition, "hl" | "gl" | "ceid"> = { hl: "en-IN", gl: "IN", ceid: "IN:en" }): string {
  const url = new URL("https://news.google.com/rss/search");
  url.searchParams.set("q", days ? `${query} when:${days}d` : query);
  url.searchParams.set("hl", edition.hl);
  url.searchParams.set("gl", edition.gl);
  url.searchParams.set("ceid", edition.ceid);
  return url.toString();
}

/** "Metro work begins - The Hindu" with source "The Hindu" → "Metro work begins". */
export function cleanTitle(title: string, source: string): string {
  if (source) {
    const suffix = ` - ${source}`;
    if (title.endsWith(suffix)) return title.slice(0, -suffix.length).trim();
  }
  return title.trim();
}

function titleKey(title: string): string {
  return title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

export function buildArticles(raw: Array<{ items: ParsedRssItem[]; category: string }>): Article[] {
  const seenUrl = new Set<string>();
  const seenTitle = new Set<string>();
  const out: Article[] = [];
  for (const { items, category } of raw) {
    for (const item of items.slice(0, PER_FEED)) {
      const source = item.source || "Google News";
      const title = cleanTitle(item.title, item.source);
      const key = titleKey(title);
      if (!title || seenUrl.has(item.link) || seenTitle.has(key)) continue;
      seenUrl.add(item.link);
      seenTitle.add(key);
      const date = item.pubDate ? new Date(item.pubDate) : null;
      const valid = date && !Number.isNaN(date.getTime());
      out.push({
        title,
        source,
        category,
        url: item.link,
        publishedAt: valid ? date!.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }) : "Recent",
        ...(valid ? { publishedIso: date!.toISOString() } : {}),
      });
    }
  }
  // Newest first; undated last, in the order they came.
  return out
    .map((a, i) => ({ a, i }))
    .sort((x, y) => {
      const tx = x.a.publishedIso ? Date.parse(x.a.publishedIso) : -Infinity;
      const ty = y.a.publishedIso ? Date.parse(y.a.publishedIso) : -Infinity;
      return ty === tx ? x.i - y.i : ty > tx ? 1 : -1;
    })
    .map(({ a }) => a)
    .slice(0, MAX_ARTICLES);
}

async function readFeed(feed: Feed, days: number | null, edition?: Edition): Promise<{ items: ParsedRssItem[]; category: string }> {
  const response = await fetchWithTimeout(feedUrl(feed.query, days, edition), { headers: { "User-Agent": "maNOWj-GeoIntel/2.0 news reader" } }, 8000);
  if (!response.ok) throw new Error(`Google News returned HTTP ${response.status}`);
  return { items: parseRssItems(await response.text()), category: feed.category };
}

function fulfilledOnly<T>(results: PromiseSettledResult<T>[]): T[] {
  return results.filter((r): r is PromiseFulfilledResult<T> => r.status === "fulfilled").map((r) => r.value);
}

const handler: ApiHandler = async (req, res) => {
  const place = getQueryParam(req, "place")?.trim().slice(0, 80);
  if (!place) return err(res, 400, "Query parameter 'place' is required.");
  const area = getQueryParam(req, "area")?.trim().slice(0, 80) || undefined;
  // topic=site: the construction and approvals search for the site plans panel.
  const site = getQueryParam(req, "topic") === "site";
  const country = (getQueryParam(req, "country") ?? "").trim().toLowerCase();
  const edition = site ? editionFor(/^[a-z]{2}$/.test(country) ? country : undefined) : undefined;

  const ip = getClientIp(req);
  const rate = limiter.check(ip);
  if (!rate.allowed) return err(res, 429, "Too many news requests. Please slow down.", "RATE_LIMITED");

  const cacheKey = `${site ? `site:${edition!.ceid}|` : ""}${place.toLowerCase()}|${(area ?? "").toLowerCase()}`;
  const cached = cache.get(cacheKey);
  if (cached) return ok(res, { ...cached, source: "Google News RSS", place, area });

  try {
    const feeds = site ? siteFeeds(place, area, edition!) : newsFeeds(place, area);
    let raw = fulfilledOnly(await Promise.allSettled(feeds.map((f) => readFeed(f, f.days, edition))));
    let articles = buildArticles(raw);
    let widened = false;
    if (!articles.length) {
      // A quiet place: nothing in the last few weeks. Ask again with no time limit.
      raw = fulfilledOnly(await Promise.allSettled(feeds.map((f) => readFeed(f, null, edition))));
      articles = buildArticles(raw);
      widened = articles.length > 0;
    }
    if (!articles.length) {
      return err(res, 502, "No news found for this place right now.", "NO_RESULT");
    }
    cache.set(cacheKey, { articles, widened });
    ok(res, { articles, widened, source: "Google News RSS", place, area });
  } catch (error) {
    console.error("[api/news]", error);
    err(res, 502, "News is temporarily unavailable.", "PROVIDER_UNAVAILABLE");
  }
};

export default withMaintenanceGuard(withEdgeCache(600)(handler));
