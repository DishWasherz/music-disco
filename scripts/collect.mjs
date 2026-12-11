/**
 * Weekly collector — fetches albums from multiple sources,
 * matches on Deezer, summarizes with OpenAI, and inserts into Supabase.
 * Only runs sources that are enabled in the `sources` table.
 *
 * Run: node scripts/collect.mjs
 * Env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, OPENAI_API_KEY (optional)
 */

import { parse } from "node-html-parser";
import { createClient } from "@supabase/supabase-js";
import { asDate, publicationDate } from "./mention-dates.mjs";
import { findMatchingRelease, readRows, releaseKey } from "../src/release-matching.mjs";
import { classifyGenres, isGenreExempt, qobuzGenres } from "./genres.mjs";
import { auditCollectorData } from "./audit-collector-data.mjs";

let playwrightBrowser = null;

async function getPlaywrightPage() {
  if (!playwrightBrowser) {
    try {
      const { chromium } = await import("playwright");
      playwrightBrowser = await chromium.launch({
        headless: true,
        executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined,
      });
    } catch {
      return null;
    }
  }
  return playwrightBrowser.newPage();
}

async function closePlaywright() {
  if (playwrightBrowser) {
    await playwrightBrowser.close();
    playwrightBrowser = null;
  }
}

async function fetchHTMLWithPlaywright(url) {
  const page = await getPlaywrightPage();
  if (!page) return null;
  try {
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30000 });
    await page.waitForTimeout(2000);
    const html = await page.content();
    await page.close();
    return parse(html);
  } catch (e) {
    console.warn(`  Playwright failed for ${url}: ${e.message}`);
    try { await page.close(); } catch {}
    return null;
  }
}

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!SUPABASE_URL || !SUPABASE_KEY) {
  console.error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
  process.exit(1);
}
const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

const OPENAI_API_KEY = process.env.OPENAI_API_KEY;
if (!OPENAI_API_KEY) {
  console.warn("OPENAI_API_KEY not set — summaries will be skipped");
}

// Updated genre lists: now include rap and electro
const TELERAMA_GENRES = [
  "folk", "jazz", "monde", "pop", "r-n-b", "rock", "soul", "blues", "country",
  "rap", "electro",
];
const TELERAMA_GRADES = ["4t", "3t"];

// --------------- helpers ---------------

async function fetchHTML(url) {
  const res = await fetch(url, {
    signal: AbortSignal.timeout(12000),
    headers: { "User-Agent": "music-disco-collector/1.0" },
  });
  if (!res.ok) throw new Error(`${res.status} fetching ${url}`);
  return parse(await res.text());
}

async function fetchText(url) {
  const res = await fetch(url, {
    signal: AbortSignal.timeout(12000),
    headers: { "User-Agent": "music-disco-collector/1.0" },
  });
  if (!res.ok) throw new Error(`${res.status} fetching ${url}`);
  return res.text();
}

async function fetchJSON(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(12000) });
  if (!res.ok) throw new Error(`${res.status} fetching ${url}`);
  return res.json();
}

function normalize(s) {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9 ]/g, "")
    .trim();
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function slugToWords(slug) {
  return slug.replace(/-/g, " ").replace(/\s+/g, " ").trim();
}

const TELERAMA_GENRE_MAP = {
  folk: "Folk", jazz: "Jazz", monde: "World", pop: "Pop",
  "r-n-b": "Soul & R&B", rock: "Rock & Indie", soul: "Soul & R&B",
  blues: "Blues", country: "Country",
  rap: "Hip-hop", electro: "Electronic",
};

function mapTeleramaGenre(slug) {
  return TELERAMA_GENRE_MAP[slug] || null;
}

// --------------- source checking ---------------

let enabledSources = new Set();

async function loadEnabledSources() {
  const { data, error } = await supabase.from("sources").select("id, enabled");
  if (error) {
    console.error("Failed to load sources:", error.message);
    return;
  }
  for (const row of data || []) {
    if (row.enabled) enabledSources.add(row.id);
  }
  console.log(`Enabled sources: ${[...enabledSources].join(", ") || "(none)"}\n`);
}

function isEnabled(...sourceIds) {
  return sourceIds.some((id) => enabledSources.has(id));
}

async function markSourceChecked(sourceId, error = null) {
  await supabase.from("sources").update({
    last_checked_at: new Date().toISOString(),
    last_error: error,
  }).eq("id", sourceId);
}

// --------------- OpenAI summaries ---------------

async function summarizeWithOpenAI(articleText, artist, albumTitle) {
  if (!OPENAI_API_KEY || !articleText) return null;

  const prompt = `You are summarizing a music review for a personal journal app. The review is about "${albumTitle}" by ${artist}.

Here is the public text from the review (may be in French):

${articleText.slice(0, 2000)}

Reply with ONLY a JSON object, no markdown:
{"summary": "A 2-sentence English paraphrase of what the review says about this album. Never copy sentences verbatim.", "tracks": ["track name 1", "track name 2"]}

The "tracks" array should list any specific track names mentioned in the review (empty array if none). Keep the summary concise and in English even if the source is French. If only a few lines are public, summarize those and start with "From the intro:".`;

  try {
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${OPENAI_API_KEY}`,
      },
      body: JSON.stringify({
        model: "gpt-4o-mini",
        messages: [{ role: "user", content: prompt }],
        temperature: 0.3,
        max_tokens: 300,
      }),
    });

    if (!res.ok) {
      console.warn(`  OpenAI ${res.status}: ${await res.text()}`);
      return null;
    }

    const data = await res.json();
    const content = data.choices?.[0]?.message?.content?.trim();
    if (!content) return null;

    const parsed = JSON.parse(content);
    return {
      summary: parsed.summary || null,
      tracks: Array.isArray(parsed.tracks) ? parsed.tracks : [],
    };
  } catch (e) {
    console.warn(`  OpenAI summary failed: ${e.message}`);
    return null;
  }
}

async function scrapeTeleramaReview(articleUrl) {
  if (!articleUrl) return null;
  await sleep(500);

  try {
    const doc = await fetchHTML(articleUrl);
    const title = doc.querySelector("h1")?.text?.trim() || "";
    const intro = doc.querySelector(".article__intro, .hat, [class*='intro']")?.text?.trim() || "";
    const paragraphs = doc.querySelectorAll(".article__body p, .article__content p, article p");
    const bodyText = paragraphs.map((p) => p.text?.trim()).filter(Boolean).slice(0, 5).join(" ");

    const fullText = [title, intro, bodyText].filter(Boolean).join("\n\n");
    return { text: fullText.length > 50 ? fullText : null, date: publicationDate(doc, articleUrl) };
  } catch (e) {
    console.warn(`  Could not scrape Télérama article: ${e.message}`);
    return null;
  }
}

// --------------- Qobuz ---------------

const QOBUZ_URL_TYPES = [
  { pattern: /album-de-la-semaine/, kind: "Album de la semaine" },
  { pattern: /qobuzissime/, kind: "Qobuzissime" },
  { pattern: /chronique/, kind: "Chronique" },
  { pattern: /les-meilleurs-albums-de/, kind: "Roundup" },
];

async function scrapeQobuzEditorPicks() {
  console.log("Fetching Qobuz editor picks...");
  const url = "https://www.qobuz.com/fr-fr/magazine/section/news/editor-picks";
  const doc = await fetchHTMLWithPlaywright(url) || await fetchHTML(url);
  const links = doc.querySelectorAll("a[href*='/magazine/story/']");
  const seen = new Set();
  const articles = [];

  for (const link of links) {
    const href = link.getAttribute("href");
    if (!href || seen.has(href)) continue;
    seen.add(href);

    const match = QOBUZ_URL_TYPES.find((t) => t.pattern.test(href));
    if (!match) continue;

    const fullUrl = href.startsWith("http")
      ? href
      : `https://www.qobuz.com${href}`;

    const dateMatch = href.match(/\/(\d{4})\/(\d{2})\/(\d{2})\//);
    const dateStr = dateMatch
      ? `${dateMatch[1]}-${dateMatch[2]}-${dateMatch[3]}`
      : null;

    articles.push({ url: fullUrl, kind: match.kind, date: dateStr, slug: href });
  }

  console.log(`  Found ${articles.length} relevant articles`);
  return articles;
}

async function scrapeQobuzArticleAlbums(article) {
  console.log(`  Scraping: ${article.slug.split("/").pop()}`);
  await sleep(500);
  let doc;
  try {
    doc = await fetchHTMLWithPlaywright(article.url) || await fetchHTML(article.url);
  } catch (e) {
    console.warn(`  Skipped article: ${e.message}`);
    return [];
  }

  const albumLinks = doc.querySelectorAll("a[href*='/fr-fr/album/']");
  const albums = [];
  const seen = new Set();
  const date = publicationDate(doc, article.url) || article.date;

  for (const link of albumLinks) {
    const href = link.getAttribute("href");
    if (!href) continue;

    const albumMatch = href.match(/\/fr-fr\/album\/([^/]+)\/([^/]+)/);
    if (!albumMatch) continue;

    const albumSlug = albumMatch[1];
    const albumQobuzId = albumMatch[2];
    if (seen.has(albumQobuzId)) continue;
    seen.add(albumQobuzId);

    const albumUrl = href.startsWith("http")
      ? href
      : `https://www.qobuz.com${href}`;

    // Try to extract artist and title from the rendered card
    const parent = link.closest("[class*='card'], [class*='album'], [class*='item']") || link.parentNode;
    const artistEl = parent?.querySelector("[class*='artist'], [class*='subtitle']");
    const titleEl = parent?.querySelector("[class*='title']:not([class*='artist'])");

    let albumTitle = "";
    let albumArtist = "";

    if (titleEl?.text?.trim()) {
      albumTitle = titleEl.text.trim();
    }
    if (artistEl?.text?.trim()) {
      albumArtist = artistEl.text.trim();
    }

    // Fallback: use link text or slug
    const linkText = link.text?.trim() || "";
    if (!albumTitle) albumTitle = linkText || slugToWords(albumSlug);

    albums.push({
      albumTitle,
      albumArtist,
      qobuzUrl: albumUrl,
      slug: albumSlug,
      source: "qobuz",
      kind: article.kind,
      articleUrl: article.url,
      date,
    });
  }

  return albums;
}

async function scrapeQobuzGrandsAngles() {
  console.log("Fetching Qobuz Grands Angles...");
  const url = "https://www.qobuz.com/fr-fr/magazine/section/panoramas";
  const doc = await fetchHTMLWithPlaywright(url) || await fetchHTML(url);
  const links = doc.querySelectorAll("a[href*='/magazine/story/']");
  const seen = new Set();
  const dossiers = [];

  const SKIP_SLUG_PATTERNS = [
    /pologne|bresil|japon|coree|cuba|island|nigeria|colombi|portugal|suede|norvege|canad|mexiq|afriq|chine|inde/i,
    /label/i,
    /festival/i,
  ];

  for (const link of links) {
    const href = link.getAttribute("href");
    if (!href || seen.has(href)) continue;
    seen.add(href);

    const slug = href.split("/").pop() || "";
    if (SKIP_SLUG_PATTERNS.some((p) => p.test(slug))) continue;

    const fullUrl = href.startsWith("http")
      ? href
      : `https://www.qobuz.com${href}`;

    const isGenre = /en-\d+-(albums|artistes|groupes)/.test(slug);
    const title = slugToWords(slug);

    dossiers.push({
      title,
      type: isGenre ? "genre" : "artist",
      url: fullUrl,
    });
  }

  console.log(`  Found ${dossiers.length} dossiers`);
  return dossiers;
}

// --------------- Qobuz Interviews ---------------

async function scrapeQobuzInterviews() {
  console.log("Fetching Qobuz Interviews...");
  const url = "https://www.qobuz.com/fr-fr/magazine/section/interviews";
  const doc = await fetchHTMLWithPlaywright(url) || await fetchHTML(url);
  const links = doc.querySelectorAll("a[href*='/magazine/story/']");
  const seen = new Set();
  const interviews = [];

  for (const link of links) {
    const href = link.getAttribute("href");
    if (!href || seen.has(href)) continue;
    seen.add(href);

    const fullUrl = href.startsWith("http")
      ? href
      : `https://www.qobuz.com${href}`;

    const linkText = link.text?.trim() || "";
    const dateMatch = href.match(/\/(\d{4})\/(\d{2})\/(\d{2})\//);
    const dateStr = dateMatch
      ? `${dateMatch[1]}-${dateMatch[2]}-${dateMatch[3]}`
      : null;

    interviews.push({ url: fullUrl, title: linkText, date: dateStr });
  }

  console.log(`  Found ${interviews.length} interviews`);

  const albums = [];
  for (const interview of interviews.slice(0, 10)) {
    await sleep(500);
    try {
      const doc = await fetchHTML(interview.url);
      const albumLinks = doc.querySelectorAll("a[href*='/fr-fr/album/']");
      for (const aLink of albumLinks) {
        const aHref = aLink.getAttribute("href");
        if (!aHref) continue;
        const aMatch = aHref.match(/\/fr-fr\/album\/([^/]+)\/([^/]+)/);
        if (!aMatch) continue;

        const albumSlug = aMatch[1];
        const albumUrl = aHref.startsWith("http") ? aHref : `https://www.qobuz.com${aHref}`;
        const albumTitle = aLink.text?.trim() || slugToWords(albumSlug);

        albums.push({
          albumTitle,
          qobuzUrl: albumUrl,
          slug: albumSlug,
          source: "qobuz_interview",
          kind: "Interview",
          articleUrl: interview.url,
          date: publicationDate(doc, interview.url) || interview.date,
        });
        break; // first album link = the artist's latest
      }
    } catch (e) {
      console.warn(`  Skipped interview: ${e.message}`);
    }
  }

  console.log(`  Found ${albums.length} albums from interviews`);
  return albums;
}

// --------------- Télérama ---------------

async function scrapeTeleramaGenreGrade(genre, grade) {
  const url = `https://www.telerama.fr/liste/albums/${grade}/${genre}/`;
  await sleep(300);

  let doc;
  try {
    doc = await fetchHTML(url);
  } catch (e) {
    // 404 means this genre page doesn't exist (e.g. rap, electro) — silently skip
    if (e.message.startsWith("404")) return [];
    console.warn(`  Skipped ${url}: ${e.message}`);
    return [];
  }

  const cards = doc.querySelectorAll(".search__card-content");
  const albums = [];

  for (const card of cards) {
    const titleEl = card.querySelector(
      ".search__card-content-title-link, .search__card-subtitle a, h2 a"
    );
    const artistEl = card.querySelector(".search__card-author");

    const title = titleEl?.text?.trim();
    const artist = artistEl?.text?.trim();
    if (!title || !artist) continue;

    const articleHref = titleEl?.getAttribute("href") || "";
    const articleUrl = articleHref.startsWith("http")
      ? articleHref
      : articleHref
        ? `https://www.telerama.fr${articleHref}`
        : "";

    albums.push({
      artist,
      title,
      source: "telerama",
      kind: grade === "4t" ? "Bravo" : "Très bien",
      grade: grade === "4t" ? "4T" : "3T",
      articleUrl,
      genre,
    });
  }

  return albums;
}

async function scrapeTelerama() {
  console.log("Fetching Télérama...");
  const all = [];
  for (const grade of TELERAMA_GRADES) {
    for (const genre of TELERAMA_GENRES) {
      const albums = await scrapeTeleramaGenreGrade(genre, grade);
      all.push(...albums);
    }
  }

  const seen = new Map();
  for (const a of all) {
    const key = normalize(a.artist) + "|" + normalize(a.title);
    if (!seen.has(key)) {
      seen.set(key, a);
    }
  }

  const deduped = [...seen.values()];
  console.log(`  Found ${deduped.length} unique Télérama albums`);
  return deduped;
}

// --------------- Bandcamp Daily ---------------

const BANDCAMP_COLUMNS = [
  { slug: "best-jazz", sourceId: "bandcamp_jazz", label: "Best Jazz" },
  { slug: "best-soul", sourceId: "bandcamp_soul", label: "Best Soul" },
  { slug: "best-folk", sourceId: "bandcamp_folk", label: "Best Folk" },
  { slug: "best-reissues", sourceId: "bandcamp_reissues", label: "Best Reissues" },
  { slug: "best-beat-tapes", sourceId: "bandcamp_beats", label: "Best Beat Tapes" },
  { slug: "best-hip-hop", sourceId: "bandcamp_hiphop", label: "Best Hip-Hop" },
];

async function scrapeBandcampColumn(slug, label) {
  const url = `https://daily.bandcamp.com/${slug}`;
  console.log(`  Fetching ${url}`);
  await sleep(500);

  let doc;
  try {
    doc = await fetchHTML(url);
  } catch (e) {
    console.warn(`  Skipped Bandcamp ${slug}: ${e.message}`);
    return [];
  }

  const articles = doc.querySelectorAll("article.list-article, .article-info, .bcweekly-info");
  const albums = [];

  // Try multiple selectors — Bandcamp Daily layout varies
  const listItems = doc.querySelectorAll(".list-article");
  for (const item of listItems) {
    const titleEl = item.querySelector(".title a, h2 a, .list-article-title a");
    const artistEl = item.querySelector(".artist-override, .artist span");
    const albumEl = item.querySelector(".album-override, .album span");

    const articleHref = titleEl?.getAttribute("href") || "";
    const articleUrl = articleHref.startsWith("http")
      ? articleHref
      : articleHref
        ? `https://daily.bandcamp.com${articleHref}`
        : "";

    // The list items often have artist - album in the title or separate elements
    let artist = artistEl?.text?.trim() || "";
    let title = albumEl?.text?.trim() || titleEl?.text?.trim() || "";

    if (!artist && title.includes(" - ")) {
      const parts = title.split(" - ");
      artist = parts[0].trim();
      title = parts.slice(1).join(" - ").trim();
    }

    if (!artist || !title) continue;

    albums.push({
      artist,
      title,
      source: "bandcamp",
      kind: label,
      articleUrl,
    });
  }

  // Fallback: try to extract from article links if list-article didn't work
  if (!albums.length) {
    const allLinks = doc.querySelectorAll("a[href*='/album/']");
    const seen = new Set();
    for (const link of allLinks) {
      const href = link.getAttribute("href") || "";
      if (seen.has(href) || !href.includes("bandcamp.com")) continue;
      seen.add(href);

      const text = link.text?.trim();
      if (!text || text.length < 3) continue;

      albums.push({
        artist: "",
        title: text,
        source: "bandcamp",
        kind: label,
        articleUrl: url,
      });
    }
  }

  console.log(`  Found ${albums.length} albums in ${label}`);
  return albums;
}

// --------------- Rough Trade ---------------

async function scrapeRoughTrade() {
  console.log("Fetching Rough Trade Album of the Month...");
  const url = "https://blog.roughtrade.com/tag/album-of-the-month";
  await sleep(500);

  let doc;
  try {
    doc = await fetchHTML(url);
  } catch (e) {
    console.warn(`  Skipped Rough Trade: ${e.message}`);
    return [];
  }

  const albums = [];
  const posts = doc.querySelectorAll("article, .post, .blog-post");

  for (const post of posts.slice(0, 5)) {
    const titleEl = post.querySelector("h2 a, h3 a, .post-title a, .entry-title a");
    const text = titleEl?.text?.trim() || "";
    const href = titleEl?.getAttribute("href") || "";

    const articleUrl = href.startsWith("http") ? href : href ? `https://blog.roughtrade.com${href}` : "";

    // Rough Trade titles are often "Artist - Album" or "Artist: Album"
    let artist = "";
    let title = text;
    if (text.includes(" - ")) {
      const parts = text.split(" - ");
      artist = parts[0].trim();
      title = parts.slice(1).join(" - ").trim();
    } else if (text.includes(": ")) {
      const parts = text.split(": ");
      artist = parts[0].trim();
      title = parts.slice(1).join(": ").trim();
    }

    if (!title) continue;

    albums.push({
      artist,
      title,
      source: "rough_trade",
      kind: "Album of the Month",
      articleUrl,
    });
  }

  console.log(`  Found ${albums.length} Rough Trade albums`);
  return albums;
}

// --------------- Aquarium Drunkard ---------------

async function scrapeAquariumDrunkard() {
  console.log("Fetching Aquarium Drunkard...");
  const url = "https://aquariumdrunkard.com";
  await sleep(500);

  let doc;
  try {
    doc = await fetchHTML(url);
  } catch (e) {
    console.warn(`  Skipped Aquarium Drunkard: ${e.message}`);
    return [];
  }

  const albums = [];
  const posts = doc.querySelectorAll("article, .post");

  for (const post of posts.slice(0, 20)) {
    // Skip membership-walled posts
    const classes = post.getAttribute("class") || "";
    if (classes.includes("members-only") || classes.includes("premium")) continue;

    const titleEl = post.querySelector("h2 a, h3 a, .entry-title a");
    const text = titleEl?.text?.trim() || "";
    const href = titleEl?.getAttribute("href") || "";

    if (!text) continue;

    // Skip non-review posts (interviews, playlists, etc.)
    const lowerText = text.toLowerCase();
    if (lowerText.includes("playlist") || lowerText.includes("interview") || lowerText.includes("podcast")) continue;

    const articleUrl = href.startsWith("http") ? href : href ? `https://aquariumdrunkard.com${href}` : "";

    // Try to extract artist - album from title
    let artist = "";
    let title = text;
    // Common patterns: "Artist :: Album", "Artist - Album", "Artist: Album"
    for (const sep of [" :: ", " — ", " – ", " - ", ": "]) {
      if (text.includes(sep)) {
        const parts = text.split(sep);
        artist = parts[0].trim();
        title = parts.slice(1).join(sep).trim();
        break;
      }
    }

    albums.push({
      artist,
      title,
      source: "aquarium_drunkard",
      kind: "Review",
      articleUrl,
    });
  }

  console.log(`  Found ${albums.length} Aquarium Drunkard posts`);
  return albums;
}

// --------------- Hearing Things ---------------

async function scrapeHearingThings() {
  console.log("Fetching Hearing Things - Five Albums...");
  const url = "https://hearingthings.co/tag/five-albums";
  await sleep(500);

  let doc;
  try {
    doc = await fetchHTML(url);
  } catch (e) {
    console.warn(`  Skipped Hearing Things: ${e.message}`);
    return [];
  }

  const albums = [];
  const posts = doc.querySelectorAll("article, .post, .post-card");

  for (const post of posts.slice(0, 5)) {
    const titleEl = post.querySelector("h2 a, h3 a, .post-title a, .entry-title a, .post-card-title a");
    const text = titleEl?.text?.trim() || "";
    const href = titleEl?.getAttribute("href") || "";

    if (!text) continue;

    const articleUrl = href.startsWith("http") ? href : href ? `https://hearingthings.co${href}` : "";

    // These are "five albums" columns — the post title usually names the theme
    albums.push({
      artist: "",
      title: text,
      source: "hearing_things",
      kind: "Five Albums",
      articleUrl,
    });
  }

  console.log(`  Found ${albums.length} Hearing Things posts`);
  return albums;
}

// --------------- Tiny Desk ---------------

async function scrapeTinyDesk() {
  console.log("Fetching Tiny Desk concerts...");
  const feedUrl = "https://feeds.npr.org/510306/podcast.xml";
  await sleep(500);

  let xml;
  try {
    xml = await fetchText(feedUrl);
  } catch (e) {
    console.warn(`  Skipped Tiny Desk: ${e.message}`);
    return [];
  }

  const doc = parse(xml);
  const items = doc.querySelectorAll("item");
  const concerts = [];

  for (const item of items.slice(0, 10)) {
    const titleText = item.querySelector("title")?.text?.trim() || "";
    const link = item.querySelector("link")?.text?.trim() || "";
    const pubDate = item.querySelector("pubDate")?.text?.trim() || "";

    // Title format: "Artist: Tiny Desk Concert" or "Artist: Tiny Desk (Home) Concert"
    let artist = titleText;
    for (const suffix of [": Tiny Desk Concert", ": Tiny Desk (Home) Concert", ": Tiny Desk"]) {
      if (artist.includes(suffix)) {
        artist = artist.split(suffix)[0].trim();
        break;
      }
    }

    if (!artist || artist === titleText) {
      // Couldn't parse artist, use full title
      artist = titleText.replace(/:\s*Tiny Desk.*$/i, "").trim();
    }

    if (!artist) continue;

    concerts.push({
      artist,
      title: `${artist} (Tiny Desk)`,
      source: "tiny_desk",
      kind: "Tiny Desk Concert",
      articleUrl: link,
      date: asDate(pubDate),
    });
  }

  console.log(`  Found ${concerts.length} Tiny Desk concerts`);
  return concerts;
}

// --------------- TSF Jazz ---------------

async function scrapeTSFJazz() {
  console.log("Fetching TSF Jazz album souvenir...");
  const url = "https://www.tsfjazz.com";
  await sleep(500);

  let doc;
  try {
    doc = await fetchHTML(url);
  } catch (e) {
    console.warn(`  Skipped TSF Jazz: ${e.message}`);
    return [];
  }

  // Look for links mentioning "album souvenir" or "jazzlive"
  const albums = [];
  const allLinks = doc.querySelectorAll("a");

  for (const link of allLinks) {
    const href = link.getAttribute("href") || "";
    const text = link.text?.trim() || "";
    const lowerText = text.toLowerCase();
    const lowerHref = href.toLowerCase();

    if (!lowerText.includes("album souvenir") && !lowerHref.includes("album-souvenir") &&
        !lowerText.includes("jazzlive") && !lowerHref.includes("jazzlive")) continue;

    const fullUrl = href.startsWith("http") ? href : `https://www.tsfjazz.com${href}`;

    // Try to scrape the linked page for the album
    await sleep(500);
    try {
      const page = await fetchHTML(fullUrl);
      const pageTitle = page.querySelector("h1, h2")?.text?.trim() || text;

      let artist = "";
      let title = pageTitle;
      for (const sep of [" - ", " – ", " — ", ": "]) {
        if (pageTitle.includes(sep)) {
          const parts = pageTitle.split(sep);
          artist = parts[0].trim();
          title = parts.slice(1).join(sep).trim();
          break;
        }
      }

      if (title) {
        albums.push({
          artist,
          title,
          source: "tsfjazz",
          kind: "Deep cut",
          articleUrl: fullUrl,
        });
      }
    } catch {
      // If page scrape fails, use the link text
      albums.push({
        artist: "",
        title: text,
        source: "tsfjazz",
        kind: "Deep cut",
        articleUrl: fullUrl,
      });
    }
    break; // Usually one per week
  }

  console.log(`  Found ${albums.length} TSF Jazz albums`);
  return albums;
}

// --------------- Stubs for future sources ---------------

async function scrapeGillesPeterson() {
  console.log("  TODO: Gilles Peterson collector not yet implemented");
  return [];
}

async function scrapePAM() {
  console.log("  TODO: Pan African Music collector not yet implemented");
  return [];
}

async function scrapeNovaTunes() {
  console.log("Checking for new Nova Tunes volumes...");
  const NOVA_ARTIST_ID = 6194228;

  const res = await fetch(`https://api.deezer.com/artist/${NOVA_ARTIST_ID}/albums?limit=100`);
  const data = await res.json();
  const volumes = (data.data || [])
    .filter((a) => /^Nova Tunes \d+\.\d+$/i.test(a.title));

  // Check which ones we already have
  const deezerIds = volumes.map((v) => v.id);
  const { data: existing } = await supabase
    .from("releases")
    .select("deezer_album_id")
    .in("deezer_album_id", deezerIds);
  const existingIds = new Set((existing || []).map((r) => r.deezer_album_id));

  const newVolumes = volumes.filter((v) => !existingIds.has(v.id));
  console.log(`  ${newVolumes.length} new volumes (of ${volumes.length} total)`);

  // For each new volume, fetch full details and ALL tracks
  const results = [];
  for (const vol of newVolumes) {
    await sleep(300);
    const albumRes = await fetch(`https://api.deezer.com/album/${vol.id}`);
    const albumData = await albumRes.json();

    await sleep(200);
    const tracksRes = await fetch(`https://api.deezer.com/album/${vol.id}/tracks?limit=100`);
    const tracksData = await tracksRes.json();
    const tracks = tracksData.data || [];

    results.push({
      artist: "Nova Tunes",
      title: vol.title,
      coverUrl: albumData.cover_xl || albumData.cover_big,
      deezerAlbumId: vol.id,
      date: asDate(albumData.release_date),
      allTracks: tracks,
    });
  }

  return results;
}

// --------------- Deezer ---------------

async function searchDeezer(artist, title) {
  await sleep(200);
  const q = artist
    ? `artist:"${artist}" album:"${title}"`
    : `album:"${title}"`;
  const url = `https://api.deezer.com/search/album?q=${encodeURIComponent(q)}&limit=5`;

  let data;
  try {
    data = await fetchJSON(url);
  } catch {
    return null;
  }

  if (!data.data?.length) return null;

  if (!artist) return data.data[0];

  const key = releaseKey(artist, title);
  return data.data.find((album) => key && releaseKey(album.artist?.name || "", album.title) === key) || null;
}

async function searchDeezerArtistTopAlbum(artist) {
  await sleep(200);
  const url = `https://api.deezer.com/search/artist?q=${encodeURIComponent(artist)}&limit=3`;
  let data;
  try {
    data = await fetchJSON(url);
  } catch {
    return null;
  }
  if (!data.data?.length) return null;

  const normArtist = normalize(artist);
  const match = data.data.find((a) => normalize(a.name || "") === normArtist) || data.data[0];
  if (!match) return null;

  await sleep(200);
  try {
    const albumsData = await fetchJSON(`https://api.deezer.com/artist/${match.id}/albums?limit=5`);
    return albumsData.data?.[0] || null;
  } catch {
    return null;
  }
}

const deezerAlbums = new Map();

async function deezerAlbumDetails(id) {
  if (!id) return null;
  if (!deezerAlbums.has(id)) {
    deezerAlbums.set(id, fetchJSON(`https://api.deezer.com/album/${id}`).catch(() => null));
  }
  return deezerAlbums.get(id);
}

async function resolveGenre(source, qobuzUrl, deezerId, knownGenre) {
  if (isGenreExempt(source)) return { genre: knownGenre || null, droppedGenre: null };
  if (knownGenre) return { genre: knownGenre, droppedGenre: null };

  if (qobuzUrl) {
    try {
      const doc = await fetchHTML(qobuzUrl);
      const result = classifyGenres(qobuzGenres(doc));
      if (result.genre || result.droppedGenre) return result;
    } catch { /* Use Deezer when Qobuz metadata is unavailable. */ }
  }

  const album = await deezerAlbumDetails(deezerId);
  return classifyGenres(album?.genres?.data?.map((genre) => genre.name) || []);
}

async function getDeezerTracks(albumId) {
  await sleep(200);
  const data = await fetchJSON(
    `https://api.deezer.com/album/${albumId}/tracks?limit=50`
  );
  return data.data || [];
}

// --------------- insert helpers ---------------

async function insertRelease({ artist, title, coverUrl, genre, deezerAlbumId, qobuzUrl }) {
  const { data, error } = await supabase
    .from("releases")
    .insert({
      artist,
      title,
      cover_url: coverUrl || null,
      genre: genre || null,
      deezer_album_id: deezerAlbumId || null,
      qobuz_url: qobuzUrl || null,
    })
    .select("id")
    .single();

  if (error) {
    console.error(`  Insert error for "${artist} - ${title}": ${error.message}`);
    return null;
  }
  return data;
}

async function findMention(releaseId, source, url) {
  const query = supabase.from("mentions").select("id")
    .eq("release_id", releaseId).eq("source", source);
  const { data, error } = await (url ? query.eq("url", url) : query.is("url", null))
    .limit(1).maybeSingle();
  if (error) throw error;
  return data;
}

const publicationDates = new Map();

async function resolvePublicationDate(source, url, date) {
  if (date || !url) return date || null;
  if (!publicationDates.has(url)) {
    publicationDates.set(url, (async () => {
      const fromUrl = publicationDate(null, url);
      const html = await fetchHTML(url).catch(() => null);
      const fromPage = publicationDate(html);
      if (fromPage || fromUrl || !source.startsWith("qobuz")) return fromPage || fromUrl;
      const rendered = await fetchHTMLWithPlaywright(url).catch(() => null);
      return publicationDate(rendered);
    })());
  }
  return publicationDates.get(url);
}

async function insertMention(releaseId, { source, kind, grade, url, summary, dossier_id, date }) {
  if (await findMention(releaseId, source, url)) return;

  const { error } = await supabase.from("mentions").insert({
    release_id: releaseId,
    dossier_id: dossier_id || null,
    source,
    kind: kind || null,
    grade: grade || null,
    url: url || null,
    summary: summary || null,
    published_on: await resolvePublicationDate(source, url, date),
  });
  if (error && error.code !== "23505") throw error;
}

async function insertTracksFromDeezer(releaseId, deezerAlbumId, citedTrackNames = []) {
  const tracks = await getDeezerTracks(deezerAlbumId);
  const normalizedCited = citedTrackNames.map((n) => normalize(n));

  const selected = new Map();
  if (tracks[0]) selected.set(tracks[0].id, { ...tracks[0], is_first: true });
  for (const t of tracks) {
    if (selected.size >= 3) break;
    if (normalizedCited.some((c) => normalize(t.title).includes(c) || c.includes(normalize(t.title)))) {
      if (!selected.has(t.id)) selected.set(t.id, { ...t, is_first: false });
    }
  }
  if (selected.size < 3) {
    for (const t of tracks.slice(0, 3)) {
      if (selected.size >= 3) break;
      if (!selected.has(t.id)) selected.set(t.id, { ...t, is_first: false });
    }
  }

  const toInsert = [...selected.values()].map((t) => ({
    release_id: releaseId,
    title: t.title,
    position: t.track_position,
    deezer_track_id: t.id,
    preview_url: t.preview || null,
    is_first: t.is_first || false,
    cited_in_review: normalizedCited.some((c) => normalize(t.title).includes(c) || c.includes(normalize(t.title))),
  }));

  if (toInsert.length) {
    await supabase.from("tracks").insert(toInsert);
  }
}

async function markCitedTracks(releaseId, citedTrackNames) {
  if (!citedTrackNames?.length) return;
  const { data: tracks } = await supabase
    .from("tracks")
    .select("id, title")
    .eq("release_id", releaseId);

  if (!tracks?.length) return;
  const normalizedCited = citedTrackNames.map((n) => normalize(n));

  for (const t of tracks) {
    const isCited = normalizedCited.some((c) =>
      normalize(t.title).includes(c) || c.includes(normalize(t.title))
    );
    if (isCited && !t.cited_in_review) {
      await supabase.from("tracks").update({ cited_in_review: true }).eq("id", t.id);
    }
  }
}

// --------------- generic album processor ---------------

async function processAlbum({ artist, title, source, kind, grade, articleUrl, qobuzUrl, genre, dossier_id, searchHint, date }) {
  if (!artist && !title) return { status: "skip" };

  // Use searchHint for Deezer search when artist is empty (e.g. from slug)
  let deezer = artist ? await searchDeezer(artist, title) : null;
  if (!deezer && searchHint) {
    const parts = searchHint.split(" ");
    deezer = await searchDeezer(parts.slice(-2).join(" "), parts.slice(0, -2).join(" "));
    if (!deezer) deezer = await searchDeezer("", searchHint);
  }

  const resolvedArtist = artist || deezer?.artist?.name || "";
  const resolvedTitle = title || deezer?.title || "";

  if (!resolvedArtist) return { status: "skip" };

  const genreResult = await resolveGenre(source, qobuzUrl, deezer?.id, genre);
  if (genreResult.droppedGenre) return { status: "skip" };

  const existing = await findMatchingRelease(supabase, deezer?.id, resolvedArtist, resolvedTitle);
  if (existing) {
    await insertMention(existing.id, { source, kind, grade, url: articleUrl, dossier_id, date });
    return { status: "existing" };
  }

  const release = await insertRelease({
    artist: resolvedArtist,
    title: resolvedTitle,
    coverUrl: deezer?.cover_xl || deezer?.cover_big,
    genre: genreResult.genre,
    deezerAlbumId: deezer?.id,
    qobuzUrl: qobuzUrl || null,
  });
  if (!release) return { status: "error" };

  await insertMention(release.id, { source, kind, grade, url: articleUrl, dossier_id, date });

  if (deezer) await insertTracksFromDeezer(release.id, deezer.id);

  await supabase.from("entries").insert({
    release_id: release.id,
    status: "new",
  });

  console.log(`    Inserted: ${resolvedArtist} - ${resolvedTitle}`);
  return { status: "inserted" };
}

// For sources like Tiny Desk where we need the artist's latest album
async function processArtistLatestAlbum({ artist, source, kind, articleUrl, date }) {
  if (!artist) return { status: "skip" };

  const deezerAlbum = await searchDeezerArtistTopAlbum(artist);
  if (!deezerAlbum) {
    // Create a stub release with just the artist name
    return processAlbum({ artist, title: `${artist} (latest)`, source, kind, articleUrl, date });
  }

  return processAlbum({
    artist: deezerAlbum.artist?.name || artist,
    title: deezerAlbum.title,
    source,
    kind,
    articleUrl,
    date,
  });
}

// --------------- main ---------------

async function main() {
  console.log("=== Weekly collector ===\n");

  await loadEnabledSources();

  let totalInserted = 0;
  let totalSkipped = 0;

  // ---- Télérama ----
  if (isEnabled("telerama")) {
    console.log("\n--- Télérama ---");
    try {
      const teleramaAlbums = await scrapeTelerama();

      for (const album of teleramaAlbums) {
        const deezer = await searchDeezer(album.artist, album.title);
        const existing = await findMatchingRelease(supabase, deezer?.id, album.artist, album.title);

        if (existing && await findMention(existing.id, "telerama", album.articleUrl)) {
          totalSkipped++;
          continue;
        }

        const review = await scrapeTeleramaReview(album.articleUrl);
        const summaryResult = await summarizeWithOpenAI(review?.text, album.artist, album.title);
        if (existing) {
          await insertMention(existing.id, {
            source: "telerama",
            kind: album.kind,
            grade: album.grade,
            url: album.articleUrl,
            summary: summaryResult?.summary,
            date: review?.date,
          });
          if (summaryResult?.tracks?.length) {
            await markCitedTracks(existing.id, summaryResult.tracks);
          }
          totalSkipped++;
          continue;
        }

        const release = await insertRelease({
          artist: album.artist,
          title: album.title,
          coverUrl: deezer?.cover_xl || deezer?.cover_big,
          genre: mapTeleramaGenre(album.genre),
          deezerAlbumId: deezer?.id,
        });
        if (!release) continue;

        await insertMention(release.id, {
          source: "telerama",
          kind: album.kind,
          grade: album.grade,
          url: album.articleUrl,
          summary: summaryResult?.summary,
          date: review?.date,
        });

        if (deezer) {
          await insertTracksFromDeezer(release.id, deezer.id, summaryResult?.tracks);
        }

        await supabase.from("entries").insert({
          release_id: release.id,
          status: "new",
        });

        totalInserted++;
        console.log(`  Inserted: ${album.artist} - ${album.title}`);
      }

      await markSourceChecked("telerama");
    } catch (e) {
      console.error(`  Télérama error: ${e.message}`);
      await markSourceChecked("telerama", e.message);
    }
  }

  // ---- Qobuz editor picks ----
  if (isEnabled("qobuz_semaine", "qobuz_qobuzissime", "qobuz_chronique", "qobuz_roundup")) {
    console.log("\n--- Qobuz Editor Picks ---");
    try {
      const qobuzArticles = await scrapeQobuzEditorPicks();

      for (const article of qobuzArticles.slice(0, 15)) {
        const albumRefs = await scrapeQobuzArticleAlbums(article);

        for (const ref of albumRefs) {
          try {
            // Prefer artist/title from rendered page, fall back to slug
            let deezer = null;
            if (ref.albumArtist) {
              deezer = await searchDeezer(ref.albumArtist, ref.albumTitle);
            }
            if (!deezer) {
              const searchTerms = slugToWords(ref.slug);
              deezer = await searchDeezer(
                searchTerms.split(" ").slice(-2).join(" "),
                searchTerms.split(" ").slice(0, -2).join(" ")
              );
            }

            const deezerAlt =
              !deezer && ref.albumTitle
                ? await searchDeezer("", ref.albumTitle)
                : null;

            const d = deezer || deezerAlt;
            const artist = d?.artist?.name || ref.albumArtist || "";
            const title = d?.title || ref.albumTitle;

            if (!artist && !title) continue;

            const genreResult = await resolveGenre("qobuz", ref.qobuzUrl, d?.id);
            if (genreResult.droppedGenre) continue;
            const existing = await findMatchingRelease(supabase, d?.id, artist, title);
            if (existing) {
              await insertMention(existing.id, {
                source: "qobuz",
                kind: ref.kind,
                url: ref.articleUrl,
                date: ref.date,
              });
              totalSkipped++;
              continue;
            }

            if (!artist) continue;

            const release = await insertRelease({
              artist,
              title,
              coverUrl: d?.cover_xl || d?.cover_big,
              genre: genreResult.genre,
              deezerAlbumId: d?.id,
              qobuzUrl: ref.qobuzUrl,
            });
            if (!release) continue;

            await insertMention(release.id, {
              source: "qobuz",
              kind: ref.kind,
              url: ref.articleUrl,
              date: ref.date,
            });

            if (d) await insertTracksFromDeezer(release.id, d.id);

            await supabase.from("entries").insert({
              release_id: release.id,
              status: "new",
            });

            totalInserted++;
            console.log(`  Inserted: ${artist} - ${title}`);
          } catch (e) {
            console.warn(`  Skipped album: ${e.message}`);
          }
        }
      }

      for (const sid of ["qobuz_semaine", "qobuz_qobuzissime", "qobuz_chronique", "qobuz_roundup"]) {
        if (enabledSources.has(sid)) await markSourceChecked(sid);
      }
    } catch (e) {
      console.error(`  Qobuz editor picks error: ${e.message}`);
      for (const sid of ["qobuz_semaine", "qobuz_qobuzissime", "qobuz_chronique", "qobuz_roundup"]) {
        if (enabledSources.has(sid)) await markSourceChecked(sid, e.message);
      }
    }
  }

  // ---- Qobuz Grands Angles ----
  if (isEnabled("qobuz_grands_angles")) {
    console.log("\n--- Qobuz Grands Angles ---");
    try {
      const dossiers = await scrapeQobuzGrandsAngles();
      let dossierInserted = 0;

      for (const d of dossiers) {
        const { data: existing } = await supabase
          .from("dossiers")
          .select("id")
          .eq("url", d.url)
          .maybeSingle();
        if (existing) continue;

        const { data: newDossier, error } = await supabase.from("dossiers").insert({
          title: d.title,
          type: d.type,
          url: d.url,
        }).select("id").single();
        if (error) { console.error(`  Dossier insert error: ${error.message}`); continue; }
        dossierInserted++;

        // Extract albums from this new dossier
        try {
          await sleep(600);
          const dossierDoc = await fetchHTML(d.url);
          const albumLinks = dossierDoc.querySelectorAll("a[href*='/fr-fr/album/']");
          const seenAlbums = new Set();

          for (const link of albumLinks) {
            const href = link.getAttribute("href");
            if (!href) continue;
            const albumMatch = href.match(/\/fr-fr\/album\/([^/]+)\/([^/]+)/);
            if (!albumMatch || seenAlbums.has(albumMatch[2])) continue;
            seenAlbums.add(albumMatch[2]);

            const albumSlug = albumMatch[1];
            const linkText = link.text?.trim() || "";
            const qobuzUrl = href.startsWith("http") ? href : `https://www.qobuz.com${href}`;

            await processAlbum({
              artist: "",
              title: linkText || slugToWords(albumSlug),
              source: "qobuz",
              kind: "Grands Angles",
              articleUrl: d.url,
              date: publicationDate(dossierDoc, d.url),
              qobuzUrl,
              dossier_id: newDossier.id,
              searchHint: slugToWords(albumSlug),
            });
          }
          console.log(`  Extracted ${seenAlbums.size} albums from "${d.title}"`);
        } catch (e) {
          console.warn(`  Album extraction failed for "${d.title}": ${e.message}`);
        }
      }

      console.log(`  ${dossierInserted} new dossiers`);
      await markSourceChecked("qobuz_grands_angles");
    } catch (e) {
      console.error(`  Grands Angles error: ${e.message}`);
      await markSourceChecked("qobuz_grands_angles", e.message);
    }
  }

  // ---- Qobuz Interviews ----
  if (isEnabled("qobuz_interview")) {
    console.log("\n--- Qobuz Interviews ---");
    try {
      const albums = await scrapeQobuzInterviews();
      for (const ref of albums) {
        const result = await processAlbum({
          artist: "",
          title: ref.albumTitle,
          source: "qobuz_interview",
          kind: ref.kind,
          articleUrl: ref.articleUrl,
          date: ref.date,
          qobuzUrl: ref.qobuzUrl,
        });
        if (result.status === "inserted") totalInserted++;
        else if (result.status === "existing") totalSkipped++;
      }
      await markSourceChecked("qobuz_interview");
    } catch (e) {
      console.error(`  Qobuz Interviews error: ${e.message}`);
      await markSourceChecked("qobuz_interview", e.message);
    }
  }

  // ---- Bandcamp Daily columns ----
  for (const col of BANDCAMP_COLUMNS) {
    if (!isEnabled(col.sourceId)) continue;
    console.log(`\n--- Bandcamp ${col.label} ---`);
    try {
      const albums = await scrapeBandcampColumn(col.slug, col.label);
      for (const album of albums) {
        const result = await processAlbum({
          artist: album.artist,
          title: album.title,
          source: "bandcamp",
          kind: album.kind,
          articleUrl: album.articleUrl,
        });
        if (result.status === "inserted") totalInserted++;
        else if (result.status === "existing") totalSkipped++;
      }
      await markSourceChecked(col.sourceId);
    } catch (e) {
      console.error(`  Bandcamp ${col.label} error: ${e.message}`);
      await markSourceChecked(col.sourceId, e.message);
    }
  }

  // ---- Rough Trade ----
  if (isEnabled("rough_trade")) {
    console.log("\n--- Rough Trade ---");
    try {
      const albums = await scrapeRoughTrade();
      for (const album of albums) {
        const result = await processAlbum({
          artist: album.artist,
          title: album.title,
          source: "rough_trade",
          kind: album.kind,
          articleUrl: album.articleUrl,
        });
        if (result.status === "inserted") totalInserted++;
        else if (result.status === "existing") totalSkipped++;
      }
      await markSourceChecked("rough_trade");
    } catch (e) {
      console.error(`  Rough Trade error: ${e.message}`);
      await markSourceChecked("rough_trade", e.message);
    }
  }

  // ---- Aquarium Drunkard ----
  if (isEnabled("aquarium_drunkard")) {
    console.log("\n--- Aquarium Drunkard ---");
    try {
      const albums = await scrapeAquariumDrunkard();
      for (const album of albums) {
        const result = await processAlbum({
          artist: album.artist,
          title: album.title,
          source: "aquarium_drunkard",
          kind: album.kind,
          articleUrl: album.articleUrl,
        });
        if (result.status === "inserted") totalInserted++;
        else if (result.status === "existing") totalSkipped++;
      }
      await markSourceChecked("aquarium_drunkard");
    } catch (e) {
      console.error(`  Aquarium Drunkard error: ${e.message}`);
      await markSourceChecked("aquarium_drunkard", e.message);
    }
  }

  // ---- Hearing Things ----
  if (isEnabled("hearing_things")) {
    console.log("\n--- Hearing Things ---");
    try {
      const posts = await scrapeHearingThings();
      for (const post of posts) {
        const result = await processAlbum({
          artist: post.artist,
          title: post.title,
          source: "hearing_things",
          kind: post.kind,
          articleUrl: post.articleUrl,
        });
        if (result.status === "inserted") totalInserted++;
        else if (result.status === "existing") totalSkipped++;
      }
      await markSourceChecked("hearing_things");
    } catch (e) {
      console.error(`  Hearing Things error: ${e.message}`);
      await markSourceChecked("hearing_things", e.message);
    }
  }

  // ---- Tiny Desk ----
  if (isEnabled("tiny_desk")) {
    console.log("\n--- Tiny Desk ---");
    try {
      const concerts = await scrapeTinyDesk();
      for (const concert of concerts) {
        const result = await processArtistLatestAlbum({
          artist: concert.artist,
          source: "tiny_desk",
          kind: concert.kind,
          articleUrl: concert.articleUrl,
          date: concert.date,
        });
        if (result.status === "inserted") totalInserted++;
        else if (result.status === "existing") totalSkipped++;
      }
      await markSourceChecked("tiny_desk");
    } catch (e) {
      console.error(`  Tiny Desk error: ${e.message}`);
      await markSourceChecked("tiny_desk", e.message);
    }
  }

  // ---- TSF Jazz ----
  if (isEnabled("tsfjazz")) {
    console.log("\n--- TSF Jazz ---");
    try {
      const albums = await scrapeTSFJazz();
      for (const album of albums) {
        const result = await processAlbum({
          artist: album.artist,
          title: album.title,
          source: "tsfjazz",
          kind: album.kind,
          articleUrl: album.articleUrl,
        });
        if (result.status === "inserted") totalInserted++;
        else if (result.status === "existing") totalSkipped++;
      }
      await markSourceChecked("tsfjazz");
    } catch (e) {
      console.error(`  TSF Jazz error: ${e.message}`);
      await markSourceChecked("tsfjazz", e.message);
    }
  }

  // ---- Stubs: Gilles Peterson, PAM, Nova ----
  if (isEnabled("gilles_peterson")) {
    console.log("\n--- Gilles Peterson ---");
    await scrapeGillesPeterson();
    await markSourceChecked("gilles_peterson", "Not yet implemented");
  }

  if (isEnabled("pam")) {
    console.log("\n--- Pan African Music ---");
    await scrapePAM();
    await markSourceChecked("pam", "Not yet implemented");
  }

  if (isEnabled("nova")) {
    console.log("\n--- Nova Tunes ---");
    try {
      const novaVolumes = await scrapeNovaTunes();

      for (const vol of novaVolumes) {
        const { data: release, error } = await supabase.from("releases").insert({
          artist: vol.artist,
          title: vol.title,
          cover_url: vol.coverUrl,
          deezer_album_id: vol.deezerAlbumId,
        }).select("id").single();

        if (error) { console.error(`  Insert error: ${error.message}`); continue; }

        await insertMention(release.id, {
          source: "nova",
          kind: "Compilation",
          date: vol.date,
        });

        // Insert ALL tracks (every track is a track to try)
        const toInsert = vol.allTracks.map((t, j) => ({
          release_id: release.id,
          title: `${t.artist?.name || "?"} – ${t.title}`,
          position: t.track_position,
          deezer_track_id: t.id,
          preview_url: t.preview || null,
          is_first: j === 0,
          cited_in_review: false,
        }));
        if (toInsert.length) await supabase.from("tracks").insert(toInsert);

        await supabase.from("entries").insert({
          release_id: release.id,
          status: "new",
        });

        totalInserted++;
        console.log(`  ✓ ${vol.title} (${vol.allTracks.length} tracks)`);
      }

      await markSourceChecked("nova");
    } catch (e) {
      console.error(`  Nova error: ${e.message}`);
      await markSourceChecked("nova", e.message);
    }
  }

  await closePlaywright();

  console.log(`\n=== Done ===`);
  console.log(`  Inserted: ${totalInserted}`);
  console.log(`  Existing/skipped: ${totalSkipped}`);
}

async function run() {
  const backfill = process.argv.includes("--backfill-mention-dates");
  if (backfill || process.argv.includes("--audit")) {
    try {
      await auditCollectorData({
        supabase, readRows, resolvePublicationDate, deezerAlbumDetails, resolveGenre,
        tinyDeskDates: async () => new Map((await scrapeTinyDesk()).map((item) => [item.articleUrl, item.date])),
        backfill,
      });
    } finally {
      await closePlaywright();
    }
    return;
  }
  await main();
}

run().catch(async (err) => {
  await closePlaywright();
  console.error(err);
  process.exit(1);
});
