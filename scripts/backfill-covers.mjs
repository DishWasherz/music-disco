/**
 * Backfill cover_url for releases that have a deezer_album_id but no cover.
 * Also tries to find deezer_album_id for releases without one.
 * Run: node scripts/backfill-covers.mjs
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

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function normalize(s) {
  return s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9 ]/g, "").trim();
}

async function main() {
  const { data: releases, error } = await supabase
    .from("releases")
    .select("id, artist, title, deezer_album_id, cover_url")
    .is("cover_url", null);

  if (error) {
    console.error("Failed to fetch releases:", error.message);
    process.exit(1);
  }

  const total = releases.length;
  console.log(`Found ${total} releases without cover\n`);
  let updated = 0;
  let notFound = 0;

  for (let i = 0; i < total; i++) {
    const r = releases[i];
    const progress = `[${i + 1}/${total}]`;
    await sleep(250);

    // If we have a deezer album ID, fetch directly
    if (r.deezer_album_id) {
      try {
        const res = await fetch(`https://api.deezer.com/album/${r.deezer_album_id}`);
        const data = await res.json();
        const cover = data.cover_xl || data.cover_big;
        if (cover) {
          await supabase.from("releases").update({ cover_url: cover }).eq("id", r.id);
          updated++;
          console.log(`${progress} ✓ ${r.artist} – ${r.title}`);
          continue;
        }
      } catch { /* try search fallback */ }
    }

    // Search by artist + title
    try {
      const q = `artist:"${r.artist}" album:"${r.title}"`;
      const res = await fetch(`https://api.deezer.com/search/album?q=${encodeURIComponent(q)}&limit=5`);
      const data = await res.json();

      if (data.data?.length) {
        const normArtist = normalize(r.artist);
        const best = data.data.find((d) => normalize(d.artist?.name || "") === normArtist) || data.data[0];
        const cover = best.cover_xl || best.cover_big;

        if (cover) {
          const updates = { cover_url: cover };
          if (!r.deezer_album_id) updates.deezer_album_id = best.id;
          await supabase.from("releases").update(updates).eq("id", r.id);
          updated++;
          console.log(`${progress} ✓ ${r.artist} – ${r.title} (search)`);
          continue;
        }
      }
    } catch { /* skip */ }

    notFound++;
    console.log(`${progress} ✗ ${r.artist} – ${r.title}`);
  }

  console.log(`\n=== Done ===`);
  console.log(`  Updated: ${updated}/${total}`);
  console.log(`  Not found: ${notFound}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
