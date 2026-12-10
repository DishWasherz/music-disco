/**
 * Weekly collector — fetches albums from Qobuz and Télérama,
 * matches on Deezer, summarizes with OpenAI, and inserts into Supabase.
 *
 * Run: node scripts/collect.mjs
 * Env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, OPENAI_API_KEY (optional)
 */

import { parse } from "node-html-parser";
import { createClient } from "@supabase/supabase-js";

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

const TELERAMA_GENRES = ["folk", "jazz", "monde", "pop", "r-n-b", "rock", "soul", "blues", "country"];
const TELERAMA_GRADES = ["4t", "3t"];

// --------------- helpers ---------------

async function fetchHTML(url) {
  const res = await fetch(url, {
    headers: { "User-Agent": "music-disco-collector/1.0" },
  });
  if (!res.ok) throw new Error(`${res.status} fetching ${url}`);
  return parse(await res.text());
}

async function fetchJSON(url) {
  const res = await fetch(url);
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
};

function mapTeleramaGenre(slug) {
  return TELERAMA_GENRE_MAP[slug] || null;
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

async function scrapeTeleramaArticleText(articleUrl) {
  if (!articleUrl) return null;
  await sleep(500);

  try {
    const doc = await fetchHTML(articleUrl);
    const title = doc.querySelector("h1")?.text?.trim() || "";
    const intro = doc.querySelector(".article__intro, .hat, [class*='intro']")?.text?.trim() || "";
    const paragraphs = doc.querySelectorAll(".article__body p, .article__content p, article p");
    const bodyText = paragraphs.map((p) => p.text?.trim()).filter(Boolean).slice(0, 5).join(" ");

    const fullText = [title, intro, bodyText].filter(Boolean).join("\n\n");
    return fullText.length > 50 ? fullText : null;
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
  const doc = await fetchHTML(
    "https://www.qobuz.com/fr-fr/magazine/section/news/editor-picks"
  );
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

    // Extract date from URL: /magazine/story/YYYY/MM/DD/slug/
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
    doc = await fetchHTML(article.url);
  } catch (e) {
    console.warn(`  Skipped article: ${e.message}`);
    return [];
  }

  const albumLinks = doc.querySelectorAll("a[href*='/fr-fr/album/']");
  const albums = [];
  const seen = new Set();

  for (const link of albumLinks) {
    const href = link.getAttribute("href");
    if (!href) continue;

    // Extract the unique album part: /fr-fr/album/{slug}/{id}
    const albumMatch = href.match(/\/fr-fr\/album\/([^/]+)\/([^/]+)/);
    if (!albumMatch) continue;

    const albumSlug = albumMatch[1];
    const albumQobuzId = albumMatch[2];
    if (seen.has(albumQobuzId)) continue;
    seen.add(albumQobuzId);

    const linkText = link.text?.trim() || "";
    const albumUrl = href.startsWith("http")
      ? href
      : `https://www.qobuz.com${href}`;

    albums.push({
      albumTitle: linkText || slugToWords(albumSlug),
      qobuzUrl: albumUrl,
      slug: albumSlug,
      source: "qobuz",
      kind: article.kind,
      articleUrl: article.url,
      date: article.date,
    });
  }

  return albums;
}

async function scrapeQobuzGrandsAngles() {
  console.log("Fetching Qobuz Grands Angles...");
  const doc = await fetchHTML(
    "https://www.qobuz.com/fr-fr/magazine/section/panoramas"
  );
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

// --------------- Télérama ---------------

async function scrapeTeleramaGenreGrade(genre, grade) {
  const url = `https://www.telerama.fr/liste/albums/${grade}/${genre}/`;
  console.log(`  Fetching ${url}`);
  await sleep(300);

  let doc;
  try {
    doc = await fetchHTML(url);
  } catch (e) {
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

// --------------- Deezer ---------------

async function searchDeezer(artist, title) {
  await sleep(200);
  const q = `artist:"${artist}" album:"${title}"`;
  const url = `https://api.deezer.com/search/album?q=${encodeURIComponent(q)}&limit=5`;

  let data;
  try {
    data = await fetchJSON(url);
  } catch {
    return null;
  }

  if (!data.data?.length) return null;

  const normArtist = normalize(artist);
  const best =
    data.data.find((d) => normalize(d.artist?.name || "") === normArtist) ||
    data.data[0];

  if (normalize(best.artist?.name || "") !== normArtist) {
    console.log(`    Deezer mismatch: "${best.artist?.name}" vs "${artist}"`);
    return null;
  }

  return best;
}

async function getDeezerTracks(albumId) {
  await sleep(200);
  const data = await fetchJSON(
    `https://api.deezer.com/album/${albumId}/tracks?limit=50`
  );
  return data.data || [];
}

// --------------- insert helpers ---------------

async function findExistingRelease(deezer, artist, title) {
  if (deezer) {
    const { data } = await supabase
      .from("releases")
      .select("id")
      .eq("deezer_album_id", deezer.id)
      .maybeSingle();
    if (data) return data;
  }

  if (artist && title) {
    const { data } = await supabase
      .from("releases")
      .select("id")
      .ilike("artist", artist)
      .ilike("title", title)
      .maybeSingle();
    if (data) return data;
  }

  return null;
}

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

async function insertMention(releaseId, { source, kind, grade, url, summary }) {
  await supabase.from("mentions").insert({
    release_id: releaseId,
    source,
    kind: kind || null,
    grade: grade || null,
    url: url || null,
    summary: summary || null,
  });
}

async function insertTracksFromDeezer(releaseId, deezerAlbumId, citedTrackNames = []) {
  const tracks = await getDeezerTracks(deezerAlbumId);
  const normalizedCited = citedTrackNames.map((n) => normalize(n));

  // Pick: first track + any cited tracks, up to 3 total
  const selected = new Map();
  if (tracks[0]) selected.set(tracks[0].id, { ...tracks[0], is_first: true });
  for (const t of tracks) {
    if (selected.size >= 3) break;
    if (normalizedCited.some((c) => normalize(t.title).includes(c) || c.includes(normalize(t.title)))) {
      if (!selected.has(t.id)) selected.set(t.id, { ...t, is_first: false });
    }
  }
  // Fill up to 3 if fewer cited tracks found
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

// --------------- main ---------------

async function main() {
  console.log("=== Weekly collector ===\n");
  let inserted = 0;
  let skipped = 0;

  // ---- Télérama (reliable artist+title) ----
  const teleramaAlbums = await scrapeTelerama();

  for (const album of teleramaAlbums) {
    const deezer = await searchDeezer(album.artist, album.title);
    const existing = await findExistingRelease(deezer, album.artist, album.title);

    // Get summary for both new and existing albums
    let summaryResult = null;
    if (OPENAI_API_KEY && album.articleUrl) {
      const articleText = await scrapeTeleramaArticleText(album.articleUrl);
      if (articleText) {
        summaryResult = await summarizeWithOpenAI(articleText, album.artist, album.title);
      }
    }

    if (existing) {
      await insertMention(existing.id, {
        source: "telerama",
        kind: album.kind,
        grade: album.grade,
        url: album.articleUrl,
        summary: summaryResult?.summary,
      });
      if (summaryResult?.tracks?.length) {
        await markCitedTracks(existing.id, summaryResult.tracks);
      }
      skipped++;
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
    });

    if (deezer) {
      await insertTracksFromDeezer(release.id, deezer.id, summaryResult?.tracks);
    }

    await supabase.from("entries").insert({
      release_id: release.id,
      status: "new",
    });

    inserted++;
    console.log(`  Inserted: ${album.artist} - ${album.title}`);
  }

  console.log(`\nTélérama done: ${inserted} inserted, ${skipped} skipped\n`);

  // ---- Qobuz editor picks ----
  const qobuzArticles = await scrapeQobuzEditorPicks();

  for (const article of qobuzArticles.slice(0, 15)) {
    const albumRefs = await scrapeQobuzArticleAlbums(article);

    for (const ref of albumRefs) {
      try {
        const searchTerms = slugToWords(ref.slug);
        const deezer = await searchDeezer(
          searchTerms.split(" ").slice(-2).join(" "),
          searchTerms.split(" ").slice(0, -2).join(" ")
        );

        const deezerAlt =
          !deezer && ref.albumTitle && ref.albumTitle !== searchTerms
            ? await searchDeezer("", ref.albumTitle)
            : null;

        const d = deezer || deezerAlt;
        const artist = d?.artist?.name || "";
        const title = d?.title || ref.albumTitle;

        if (!artist && !title) continue;

        const existing = await findExistingRelease(d, artist, title);
        if (existing) {
          await insertMention(existing.id, {
            source: "qobuz",
            kind: ref.kind,
            url: ref.articleUrl,
          });
          skipped++;
          continue;
        }

        if (!artist) continue;

        const release = await insertRelease({
          artist,
          title,
          coverUrl: d?.cover_xl || d?.cover_big,
          deezerAlbumId: d?.id,
          qobuzUrl: ref.qobuzUrl,
        });
        if (!release) continue;

        await insertMention(release.id, {
          source: "qobuz",
          kind: ref.kind,
          url: ref.articleUrl,
        });

        if (d) await insertTracksFromDeezer(release.id, d.id);

        await supabase.from("entries").insert({
          release_id: release.id,
          status: "new",
        });

        inserted++;
        console.log(`  Inserted: ${artist} - ${title}`);
      } catch (e) {
        console.warn(`  Skipped album: ${e.message}`);
      }
    }
  }

  // ---- Qobuz Grands Angles (dossiers only, no album inserts) ----
  const dossiers = await scrapeQobuzGrandsAngles();
  let dossierInserted = 0;

  for (const d of dossiers) {
    const { data: existing } = await supabase
      .from("dossiers")
      .select("id")
      .eq("url", d.url)
      .maybeSingle();
    if (existing) continue;

    const { error } = await supabase.from("dossiers").insert({
      title: d.title,
      type: d.type,
      url: d.url,
    });
    if (error) console.error(`  Dossier insert error: ${error.message}`);
    else dossierInserted++;
  }

  console.log(`\n=== Done ===`);
  console.log(`  Releases: ${inserted} inserted, ${skipped} existing`);
  console.log(`  Dossiers: ${dossierInserted} new`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
