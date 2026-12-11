/**
 * Import Nova Tunes back catalogue from Deezer.
 * Each volume is one record; every track is a track to try.
 *
 * Run: node scripts/import-nova-tunes.mjs
 * Env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
 */
import { createClient } from "@supabase/supabase-js";
import { asDate } from "./mention-dates.mjs";

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!SUPABASE_URL || !SUPABASE_KEY) {
  console.error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
  process.exit(1);
}
const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

const NOVA_TUNES_ARTIST_ID = 6194228;

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function main() {
  console.log("=== Nova Tunes back catalogue import ===\n");

  // Fetch all albums by the Nova Tunes artist
  const res = await fetch(`https://api.deezer.com/artist/${NOVA_TUNES_ARTIST_ID}/albums?limit=100`);
  const data = await res.json();
  const allAlbums = data.data || [];

  // Filter to "Nova Tunes X.Y" volumes only
  const volumes = allAlbums
    .filter((a) => /^Nova Tunes \d+\.\d+$/i.test(a.title))
    .sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true }));

  console.log(`Found ${volumes.length} Nova Tunes volumes\n`);

  let inserted = 0;
  let skipped = 0;

  for (let i = 0; i < volumes.length; i++) {
    const vol = volumes[i];
    const progress = `[${i + 1}/${volumes.length}]`;

    // Check if already exists
    const { data: existing } = await supabase
      .from("releases")
      .select("id")
      .eq("deezer_album_id", vol.id)
      .maybeSingle();

    if (existing) {
      console.log(`${progress} · ${vol.title} (already exists)`);
      skipped++;
      continue;
    }

    // Fetch full album details for cover
    await sleep(250);
    const albumRes = await fetch(`https://api.deezer.com/album/${vol.id}`);
    const albumData = await albumRes.json();

    // Create release
    const { data: release, error } = await supabase.from("releases").insert({
      artist: "Nova Tunes",
      title: vol.title,
      cover_url: albumData.cover_xl || albumData.cover_big || null,
      deezer_album_id: vol.id,
      genre: null,
    }).select("id").single();

    if (error) {
      console.error(`${progress} ✗ ${vol.title}: ${error.message}`);
      continue;
    }

    // Mention
    await supabase.from("mentions").insert({
      release_id: release.id,
      source: "nova",
      kind: "Compilation",
      published_on: asDate(albumData.release_date),
    });

    // Fetch ALL tracks (not just 3 — the brief says every track is a track to try)
    await sleep(250);
    const tracksRes = await fetch(`https://api.deezer.com/album/${vol.id}/tracks?limit=100`);
    const tracksData = await tracksRes.json();
    const tracks = tracksData.data || [];

    const toInsert = tracks.map((t, j) => ({
      release_id: release.id,
      title: `${t.artist?.name || "?"} – ${t.title}`,
      position: t.track_position,
      deezer_track_id: t.id,
      preview_url: t.preview || null,
      is_first: j === 0,
      cited_in_review: false,
    }));

    if (toInsert.length) {
      await supabase.from("tracks").insert(toInsert);
    }

    // Entry — backlog
    await supabase.from("entries").insert({
      release_id: release.id,
      status: "new",
    });

    inserted++;
    console.log(`${progress} ✓ ${vol.title} (${tracks.length} tracks)`);
  }

  console.log(`\n=== Done ===`);
  console.log(`  Inserted: ${inserted}`);
  console.log(`  Skipped: ${skipped}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
