/**
 * One-time script to backfill preview_url for existing tracks.
 * Run: node scripts/backfill-previews.mjs
 * Env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
 */

import { createClient } from "@supabase/supabase-js";

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

async function main() {
  let offset = 0;
  let updated = 0;
  const batchSize = 50;

  while (true) {
    const { data: tracks } = await supabase
      .from("tracks")
      .select("id, deezer_track_id")
      .is("preview_url", null)
      .not("deezer_track_id", "is", null)
      .range(offset, offset + batchSize - 1);

    if (!tracks?.length) break;

    for (const track of tracks) {
      await sleep(150);
      try {
        const res = await fetch(`https://api.deezer.com/track/${track.deezer_track_id}`);
        const data = await res.json();
        if (data.preview) {
          await supabase
            .from("tracks")
            .update({ preview_url: data.preview })
            .eq("id", track.id);
          updated++;
          if (updated % 50 === 0) console.log(`  Updated ${updated} tracks...`);
        }
      } catch { /* skip */ }
    }

    offset += batchSize;
  }

  console.log(`Done: ${updated} tracks updated with preview URLs.`);
}

main().catch(console.error);
