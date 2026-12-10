/**
 * Year-end 2026 crate — imports best-of lists from multiple sources.
 * Run once in late December 2026 when the lists are published.
 *
 * Run: node scripts/year-end-2026.mjs
 * Env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
 *
 * Sources:
 *   - Bandcamp Daily Best of 2026
 *   - Rough Trade Albums of the Year 2026
 *   - The Line of Best Fit 2026 ranking + staff picks
 *   - Aquarium Drunkard year-end (free part only)
 *   - New Bands for Old Heads "Best Albums for Old Heads of 2026" (4 parts)
 *   - Qobuz best of 2026
 *   (Télérama top 50 is paywalled — skipped)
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

const ALLOWED_GENRES = new Set([
  "Jazz", "Soul & R&B", "Hip-hop", "Electronic", "Folk",
  "Rock & Indie", "World", "Pop", "Blues", "Country",
]);

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

function normalize(s) {
  return s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9 ]/g, "").trim();
}

async function fetchHTML(url) {
  const res = await fetch(url, {
    headers: { "User-Agent": "music-disco-collector/1.0" },
  });
  if (!res.ok) throw new Error(`${res.status} fetching ${url}`);
  return parse(await res.text());
}

// --------------- Deezer helpers ---------------

async function searchDeezer(artist, title) {
  await sleep(250);
  const q = `artist:"${artist}" album:"${title}"`;
  const url = `https://api.deezer.com/search/album?q=${encodeURIComponent(q)}&limit=5`;
  try {
    const res = await fetch(url);
    const data = await res.json();
    if (!data.data?.length) return null;
    const normArtist = normalize(artist);
    return data.data.find((d) => normalize(d.artist?.name || "") === normArtist) || data.data[0];
  } catch { return null; }
}

async function getDeezerTracks(albumId) {
  await sleep(200);
  const data = await (await fetch(`https://api.deezer.com/album/${albumId}/tracks?limit=50`)).json();
  return data.data || [];
}

const DEEZER_GENRE_MAP = {
  "rap/hip hop": "Hip-hop", "hip-hop": "Hip-hop", "rap": "Hip-hop",
  "jazz": "Jazz", "soul & funk": "Soul & R&B", "r&b": "Soul & R&B",
  "soul": "Soul & R&B", "pop": "Pop", "rock": "Rock & Indie",
  "alternative": "Rock & Indie", "indie rock": "Rock & Indie",
  "folk": "Folk", "country": "Country", "blues": "Blues",
  "electro": "Electronic", "electronic": "Electronic", "dance": "Electronic",
  "world": "World", "african music": "World", "latin music": "World",
  "reggae": "World",
};

function mapDeezerGenre(deezerGenreName) {
  if (!deezerGenreName) return null;
  return DEEZER_GENRE_MAP[deezerGenreName.toLowerCase().trim()] || null;
}

// --------------- source scrapers ---------------

async function scrapeBandcampBestOf2026() {
  console.log("Scraping Bandcamp Daily Best of 2026...");
  // URL pattern: daily.bandcamp.com/best-of-2026
  // Bandcamp typically publishes at daily.bandcamp.com/best-of-{year}
  const urls = [
    "https://daily.bandcamp.com/best-of-2026",
    "https://daily.bandcamp.com/best-albums-of-2026",
  ];

  for (const url of urls) {
    try {
      const doc = await fetchHTML(url);
      const articles = doc.querySelectorAll("article.list-article, .album-picks article, .bcweekly-article");
      const albums = [];

      for (const article of articles) {
        const artistEl = article.querySelector(".artist-name, .artists, .bcweekly-artist");
        const titleEl = article.querySelector(".album-title, .title, .bcweekly-title");
        if (!artistEl || !titleEl) continue;
        albums.push({
          artist: artistEl.text.trim(),
          title: titleEl.text.trim(),
          source: "bandcamp",
          url,
        });
      }

      if (albums.length) {
        console.log(`  Found ${albums.length} albums`);
        return albums;
      }
    } catch (e) {
      console.warn(`  ${url}: ${e.message}`);
    }
  }

  console.warn("  Bandcamp Best of 2026 not found yet — may not be published");
  return [];
}

async function scrapeRoughTradeYearEnd() {
  console.log("Scraping Rough Trade Albums of the Year 2026...");
  const urls = [
    "https://www.roughtrade.com/gb/albums-of-the-year-2026",
    "https://blog.roughtrade.com/albums-of-the-year-2026",
  ];

  for (const url of urls) {
    try {
      const doc = await fetchHTML(url);
      const items = doc.querySelectorAll(".product-card, .album-item, article");
      const albums = [];

      for (const item of items) {
        const artistEl = item.querySelector(".artist, .product-artist, h3");
        const titleEl = item.querySelector(".title, .product-title, h2");
        if (!artistEl || !titleEl) continue;
        albums.push({
          artist: artistEl.text.trim(),
          title: titleEl.text.trim(),
          source: "rough_trade",
          url,
        });
      }

      if (albums.length) {
        console.log(`  Found ${albums.length} albums`);
        return albums;
      }
    } catch (e) {
      console.warn(`  ${url}: ${e.message}`);
    }
  }

  console.warn("  Rough Trade year-end not found yet");
  return [];
}

async function scrapeLineOfBestFit() {
  console.log("Scraping The Line of Best Fit 2026...");
  const urls = [
    "https://www.thelineofbestfit.com/features/listomania/best-albums-of-2026",
    "https://www.thelineofbestfit.com/features/listomania/best-albums-2026",
  ];

  const albums = [];
  for (const url of urls) {
    try {
      const doc = await fetchHTML(url);
      const items = doc.querySelectorAll(".list-item, .article-card, article");

      for (const item of items) {
        const titleText = item.querySelector("h2, h3, .title")?.text?.trim() || "";
        const match = titleText.match(/^(.+?)\s*[-–—]\s*(.+)$/);
        if (!match) continue;
        albums.push({
          artist: match[1].trim(),
          title: match[2].trim(),
          source: "line_of_best_fit",
          url,
        });
      }

      if (albums.length) {
        console.log(`  Found ${albums.length} albums from ranking`);
        break;
      }
    } catch (e) {
      console.warn(`  ${url}: ${e.message}`);
    }
  }

  // Staff picks / underappreciated
  try {
    const staffUrl = "https://www.thelineofbestfit.com/features/listomania/underappreciated-albums-2026";
    const doc = await fetchHTML(staffUrl);
    const items = doc.querySelectorAll(".list-item, .article-card, article");
    let staffCount = 0;
    for (const item of items) {
      const titleText = item.querySelector("h2, h3, .title")?.text?.trim() || "";
      const match = titleText.match(/^(.+?)\s*[-–—]\s*(.+)$/);
      if (!match) continue;
      albums.push({
        artist: match[1].trim(),
        title: match[2].trim(),
        source: "line_of_best_fit",
        url: staffUrl,
      });
      staffCount++;
    }
    if (staffCount) console.log(`  Found ${staffCount} staff picks`);
  } catch { /* skip */ }

  if (!albums.length) console.warn("  Line of Best Fit year-end not found yet");
  return albums;
}

async function scrapeAquariumDrunkardYearEnd() {
  console.log("Scraping Aquarium Drunkard year-end 2026...");
  const urls = [
    "https://aquariumdrunkard.com/2026/12/best-of-2026",
    "https://aquariumdrunkard.com/tag/best-of-2026",
  ];

  const albums = [];
  for (const url of urls) {
    try {
      const doc = await fetchHTML(url);
      const items = doc.querySelectorAll("article .entry-content li, article p");

      for (const item of items) {
        const text = item.text.trim();
        const match = text.match(/^(.+?)\s*[-–—:]\s*(.+)/);
        if (!match) continue;
        // Skip membership-walled
        if (item.closest(".members-only, .paywall")) continue;
        albums.push({
          artist: match[1].trim(),
          title: match[2].replace(/\s*\(.*$/, "").trim(),
          source: "aquarium_drunkard",
          url,
        });
      }

      if (albums.length) {
        console.log(`  Found ${albums.length} albums`);
        break;
      }
    } catch (e) {
      console.warn(`  ${url}: ${e.message}`);
    }
  }

  if (!albums.length) console.warn("  Aquarium Drunkard year-end not found yet");
  return albums;
}

async function scrapeNBFOH() {
  console.log("Scraping New Bands for Old Heads Best Albums 2026...");
  const albums = [];

  for (let part = 1; part <= 4; part++) {
    const urls = [
      `https://newbandsforoldheads.com/best-albums-for-old-heads-of-2026-part-${part}`,
      `https://newbandsforoldheads.com/2026/12/best-albums-old-heads-2026-part-${part}`,
    ];

    for (const url of urls) {
      try {
        const doc = await fetchHTML(url);
        const items = doc.querySelectorAll("article .entry-content li, article .entry-content h3, article .entry-content h2");

        for (const item of items) {
          const text = item.text.trim();
          const match = text.match(/^(.+?)\s*[-–—:]\s*(.+)/);
          if (!match) continue;
          albums.push({
            artist: match[1].trim(),
            title: match[2].replace(/\s*\(.*$/, "").trim(),
            source: "nbfoh",
            url,
          });
        }

        if (albums.length > (part - 1) * 5) break;
      } catch { /* try next URL */ }
    }

    await sleep(500);
  }

  console.log(`  Found ${albums.length} albums across parts`);
  return albums;
}

async function scrapeQobuzBestOf2026() {
  console.log("Scraping Qobuz Best of 2026...");
  const urls = [
    "https://www.qobuz.com/fr-fr/magazine/story/best-of-2026",
    "https://www.qobuz.com/fr-fr/magazine/section/news/editor-picks",
  ];

  const albums = [];
  for (const url of urls) {
    try {
      const doc = await fetchHTML(url);
      const albumLinks = doc.querySelectorAll("a[href*='/fr-fr/album/']");
      const seen = new Set();

      for (const link of albumLinks) {
        const href = link.getAttribute("href");
        if (!href) continue;
        const albumMatch = href.match(/\/fr-fr\/album\/([^/]+)\/([^/]+)/);
        if (!albumMatch || seen.has(albumMatch[2])) continue;
        seen.add(albumMatch[2]);

        const linkText = link.text?.trim() || "";
        const fullUrl = href.startsWith("http") ? href : `https://www.qobuz.com${href}`;

        albums.push({
          artist: "",
          title: linkText || albumMatch[1].replace(/-/g, " "),
          qobuzUrl: fullUrl,
          source: "year_end",
          url,
        });
      }

      if (albums.length) {
        console.log(`  Found ${albums.length} albums`);
        break;
      }
    } catch (e) {
      console.warn(`  ${url}: ${e.message}`);
    }
  }

  if (!albums.length) console.warn("  Qobuz best of 2026 not found yet");
  return albums;
}

// --------------- main ---------------

async function main() {
  console.log("=== Year-end 2026 crate ===\n");

  // Collect from all sources
  const allRaw = [];

  const sources = [
    { fn: scrapeBandcampBestOf2026, label: "Bandcamp" },
    { fn: scrapeRoughTradeYearEnd, label: "Rough Trade" },
    { fn: scrapeLineOfBestFit, label: "Line of Best Fit" },
    { fn: scrapeAquariumDrunkardYearEnd, label: "Aquarium Drunkard" },
    { fn: scrapeNBFOH, label: "New Bands for Old Heads" },
    { fn: scrapeQobuzBestOf2026, label: "Qobuz" },
  ];

  for (const { fn, label } of sources) {
    try {
      const albums = await fn();
      for (const a of albums) {
        allRaw.push({ ...a, listName: label });
      }
    } catch (e) {
      console.error(`  ${label} failed: ${e.message}`);
    }
    await sleep(1000);
  }

  console.log(`\nTotal raw entries: ${allRaw.length}`);

  // Dedupe by normalized artist+title, counting list appearances
  const albumMap = new Map();

  for (const a of allRaw) {
    const deezer = a.artist ? await searchDeezer(a.artist, a.title) : null;
    const artist = deezer?.artist?.name || a.artist;
    const title = deezer?.title || a.title;
    if (!artist) continue;

    const key = normalize(artist) + "|" + normalize(title);

    if (!albumMap.has(key)) {
      // Get genre from Deezer
      let genre = null;
      if (deezer?.id) {
        try {
          await sleep(200);
          const albumData = await (await fetch(`https://api.deezer.com/album/${deezer.id}`)).json();
          genre = mapDeezerGenre(albumData.genres?.data?.[0]?.name);
        } catch { /* skip */ }
      }

      albumMap.set(key, {
        artist,
        title,
        coverUrl: deezer?.cover_xl || deezer?.cover_big || null,
        deezerAlbumId: deezer?.id || null,
        qobuzUrl: a.qobuzUrl || null,
        genre,
        lists: new Set(),
        sources: [],
      });
    }

    const entry = albumMap.get(key);
    entry.lists.add(a.listName);
    entry.sources.push({ source: a.source, url: a.url, listName: a.listName });
  }

  // Apply genre filter
  const filtered = [...albumMap.values()].filter((a) => {
    if (!a.genre) return true; // keep ungenred albums
    return ALLOWED_GENRES.has(a.genre);
  });

  // Sort: most lists first, then alphabetical
  filtered.sort((a, b) => {
    if (b.lists.size !== a.lists.size) return b.lists.size - a.lists.size;
    return a.artist.localeCompare(b.artist);
  });

  console.log(`\nAfter dedupe and genre filter: ${filtered.length} albums`);
  console.log(`Dropped by genre filter: ${albumMap.size - filtered.length}\n`);

  // Insert into database
  let inserted = 0;
  let skipped = 0;

  for (let i = 0; i < filtered.length; i++) {
    const a = filtered[i];
    const progress = `[${i + 1}/${filtered.length}]`;
    const listCount = a.lists.size;
    const listLabel = listCount > 1 ? `on ${listCount} lists` : `${[...a.lists][0]} only`;

    // Check if exists
    let releaseId = null;
    if (a.deezerAlbumId) {
      const { data: existing } = await supabase
        .from("releases")
        .select("id")
        .eq("deezer_album_id", a.deezerAlbumId)
        .maybeSingle();
      if (existing) releaseId = existing.id;
    }
    if (!releaseId) {
      const { data: existing } = await supabase
        .from("releases")
        .select("id")
        .ilike("artist", a.artist)
        .ilike("title", a.title)
        .maybeSingle();
      if (existing) releaseId = existing.id;
    }

    if (!releaseId) {
      const { data: rel, error } = await supabase.from("releases").insert({
        artist: a.artist,
        title: a.title,
        cover_url: a.coverUrl,
        genre: a.genre,
        deezer_album_id: a.deezerAlbumId,
        qobuz_url: a.qobuzUrl,
      }).select("id").single();

      if (error) {
        console.error(`${progress} ✗ ${a.artist} – ${a.title}: ${error.message}`);
        continue;
      }
      releaseId = rel.id;

      // Add tracks
      if (a.deezerAlbumId) {
        const tracks = await getDeezerTracks(a.deezerAlbumId);
        const toInsert = tracks.slice(0, 3).map((t, j) => ({
          release_id: releaseId,
          title: t.title,
          position: t.track_position,
          deezer_track_id: t.id,
          preview_url: t.preview || null,
          is_first: j === 0,
          cited_in_review: false,
        }));
        if (toInsert.length) await supabase.from("tracks").insert(toInsert);
      }

      // Add entry
      await supabase.from("entries").insert({
        release_id: releaseId,
        status: "new",
      });

      inserted++;
    } else {
      skipped++;
    }

    // Add a year_end mention for each list that named it
    for (const src of a.sources) {
      await supabase.from("mentions").insert({
        release_id: releaseId,
        source: "year_end",
        kind: src.listName,
        url: src.url,
        summary: listCount > 1 ? `On ${listCount} year-end lists (${[...a.lists].join(", ")})` : null,
      });
    }

    console.log(`${progress} ${listCount > 1 ? "★" : "·"} ${a.artist} – ${a.title} (${listLabel})`);
  }

  // Update source last_checked_at
  await supabase.from("sources").update({
    last_checked_at: new Date().toISOString(),
    last_error: null,
  }).eq("id", "year_end_2026");

  console.log(`\n=== Done ===`);
  console.log(`  Inserted: ${inserted}`);
  console.log(`  Already existed: ${skipped}`);
  console.log(`  Total in year-end crate: ${filtered.length}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
