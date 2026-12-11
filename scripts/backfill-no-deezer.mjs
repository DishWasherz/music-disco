/**
 * Retry Deezer matching for releases with no deezer_album_id.
 * Tries multiple search strategies: title only, artist+title, full text.
 *
 * Run: node scripts/backfill-no-deezer.mjs [--limit N]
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

const limitIdx = process.argv.indexOf("--limit");
const LIMIT = limitIdx >= 0 ? Number(process.argv[limitIdx + 1]) || 50 : 50;

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

function normalize(s) {
  return s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9 ]/g, "").trim();
}

async function searchDeezerAlbum(query) {
  await sleep(250);
  const url = `https://api.deezer.com/search/album?q=${encodeURIComponent(query)}&limit=5`;
  try {
    const res = await fetch(url);
    const data = await res.json();
    return data.data || [];
  } catch { return []; }
}

async function main() {
  const { data: releases } = await supabase
    .from("releases")
    .select("id, artist, title")
    .is("deezer_album_id", null)
    .limit(LIMIT);

  if (!releases?.length) {
    console.log("No releases without Deezer ID.");
    return;
  }

  console.log(`=== Re-matching ${releases.length} releases on Deezer ===\n`);

  let matched = 0;
  let noMatch = 0;

  for (let i = 0; i < releases.length; i++) {
    const r = releases[i];
    const progress = `[${i + 1}/${releases.length}]`;

    // Strategy 1: artist + title (exact)
    let results = await searchDeezerAlbum(`artist:"${r.artist}" album:"${r.title}"`);
    let best = results.find((d) => normalize(d.artist?.name || "") === normalize(r.artist));

    // Strategy 2: just the title
    if (!best) {
      results = await searchDeezerAlbum(`"${r.title}"`);
      best = results.find((d) => normalize(d.artist?.name || "") === normalize(r.artist)) || null;
    }

    // Strategy 3: artist name + title as free text
    if (!best) {
      results = await searchDeezerAlbum(`${r.artist} ${r.title}`);
      best = results.find((d) => normalize(d.artist?.name || "") === normalize(r.artist));
      // Accept a looser match if title matches
      if (!best) {
        best = results.find((d) => normalize(d.title || "").includes(normalize(r.title))) || null;
      }
    }

    // Strategy 4: just the artist (get their top album)
    if (!best) {
      results = await searchDeezerAlbum(`artist:"${r.artist}"`);
      best = results.find((d) =>
        normalize(d.artist?.name || "") === normalize(r.artist) &&
        normalize(d.title || "").includes(normalize(r.title))
      ) || null;
    }

    if (best) {
      const cover = best.cover_xl || best.cover_big;
      await supabase.from("releases").update({
        deezer_album_id: best.id,
        ...(cover ? { cover_url: cover } : {}),
        ...(best.artist?.name ? { artist: best.artist.name } : {}),
        ...(best.title ? { title: best.title } : {}),
      }).eq("id", r.id);
      matched++;
      console.log(`${progress} ✓ ${r.artist} – ${r.title} → ${best.artist?.name} – ${best.title}`);
    } else {
      noMatch++;
      console.log(`${progress} ✗ ${r.artist} – ${r.title}`);
    }
  }

  console.log(`\n=== Done ===`);
  console.log(`  Matched: ${matched}/${releases.length}`);
  console.log(`  Still unmatched: ${noMatch}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
