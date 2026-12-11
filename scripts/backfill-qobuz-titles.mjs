/**
 * Backfill Qobuz album titles and covers by re-scraping album pages.
 * Targets releases that have a qobuz_url but no cover or a slug-based title.
 *
 * Run: node scripts/backfill-qobuz-titles.mjs [--limit N]
 * Env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
 */
import { createClient } from "@supabase/supabase-js";

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!SUPABASE_URL || !SUPABASE_KEY) {
  console.error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
  process.exit(1);
}
const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

const limitArg = process.argv.find((a) => a === "--limit");
const limitIdx = process.argv.indexOf("--limit");
const LIMIT = limitIdx >= 0 ? Number(process.argv[limitIdx + 1]) || 50 : 50;

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

function normalize(s) {
  return s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9 ]/g, "").trim();
}

async function searchDeezer(artist, title) {
  await sleep(250);
  const q = `artist:"${artist}" album:"${title}"`;
  try {
    const res = await fetch(`https://api.deezer.com/search/album?q=${encodeURIComponent(q)}&limit=5`);
    const data = await res.json();
    if (!data.data?.length) return null;
    const normArtist = normalize(artist);
    return data.data.find((d) => normalize(d.artist?.name || "") === normArtist) || data.data[0];
  } catch { return null; }
}

async function main() {
  let browser;
  try {
    const { chromium } = await import("playwright");
    browser = await chromium.launch({ headless: true });
  } catch (e) {
    console.error("Playwright not available. Install with: npx playwright install chromium");
    process.exit(1);
  }

  // Find releases with qobuz_url that have no cover or look like slug-based titles
  const { data: releases, error } = await supabase
    .from("releases")
    .select("id, artist, title, qobuz_url, cover_url, deezer_album_id")
    .not("qobuz_url", "is", null)
    .or("cover_url.is.null,artist.eq.")
    .limit(LIMIT);

  if (error) {
    console.error("Query error:", error.message);
    // Fallback: just get ones without covers that have a qobuz_url
    const { data: fallback } = await supabase
      .from("releases")
      .select("id, artist, title, qobuz_url, cover_url, deezer_album_id")
      .not("qobuz_url", "is", null)
      .is("cover_url", null)
      .limit(LIMIT);
    if (!fallback?.length) {
      console.log("No releases to backfill.");
      await browser.close();
      return;
    }
    await processReleases(browser, fallback);
    await browser.close();
    return;
  }

  if (!releases?.length) {
    // Try releases without covers
    const { data: noCover } = await supabase
      .from("releases")
      .select("id, artist, title, qobuz_url, cover_url, deezer_album_id")
      .not("qobuz_url", "is", null)
      .is("cover_url", null)
      .limit(LIMIT);

    if (!noCover?.length) {
      console.log("No releases to backfill.");
      await browser.close();
      return;
    }
    await processReleases(browser, noCover);
  } else {
    await processReleases(browser, releases);
  }

  await browser.close();
}

async function processReleases(browser, releases) {
  console.log(`=== Backfilling ${releases.length} Qobuz releases ===\n`);

  let updated = 0;
  let failed = 0;

  for (let i = 0; i < releases.length; i++) {
    const r = releases[i];
    const progress = `[${i + 1}/${releases.length}]`;

    if (!r.qobuz_url) {
      console.log(`${progress} · ${r.artist} – ${r.title} (no Qobuz URL)`);
      continue;
    }

    console.log(`${progress} Scraping ${r.qobuz_url.split("/").slice(-2).join("/")}`);

    const page = await browser.newPage();
    try {
      await page.goto(r.qobuz_url, { waitUntil: "domcontentloaded", timeout: 20000 });
      await page.waitForTimeout(2000);

      // Extract artist and title from the album page
      const info = await page.evaluate(() => {
        const artistEl = document.querySelector(
          "[class*='album__artist'], [class*='artist-name'], .album-artist, h2 a"
        );
        const titleEl = document.querySelector(
          "[class*='album__title'], [class*='album-title'], h1"
        );
        return {
          artist: artistEl?.textContent?.trim() || "",
          title: titleEl?.textContent?.trim() || "",
        };
      });

      await page.close();

      const newArtist = info.artist || r.artist;
      const newTitle = info.title || r.title;

      if (!newArtist || newArtist === r.artist && r.cover_url) {
        console.log(`  No improvement found`);
        failed++;
        continue;
      }

      // Search Deezer with the real artist/title
      const deezer = await searchDeezer(newArtist, newTitle);
      const updates = {};

      if (newArtist && newArtist !== r.artist) updates.artist = newArtist;
      if (newTitle && newTitle !== r.title) updates.title = newTitle;
      if (deezer?.cover_xl && !r.cover_url) updates.cover_url = deezer.cover_xl;
      else if (deezer?.cover_big && !r.cover_url) updates.cover_url = deezer.cover_big;
      if (deezer?.id && !r.deezer_album_id) updates.deezer_album_id = deezer.id;

      if (Object.keys(updates).length) {
        await supabase.from("releases").update(updates).eq("id", r.id);
        updated++;
        console.log(`  ✓ ${updates.artist || r.artist} – ${updates.title || r.title}${updates.cover_url ? " +cover" : ""}`);
      } else {
        console.log(`  No updates needed`);
        failed++;
      }
    } catch (e) {
      try { await page.close(); } catch {}
      console.warn(`  ✗ ${e.message}`);
      failed++;
    }

    await sleep(500);
  }

  console.log(`\n=== Done ===`);
  console.log(`  Updated: ${updated}`);
  console.log(`  No change: ${failed}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
