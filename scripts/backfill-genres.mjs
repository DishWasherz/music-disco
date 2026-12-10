/**
 * Backfill genres for existing releases using Deezer album genre data.
 * Run: node scripts/backfill-genres.mjs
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

const GENRE_MAP = {
  "rap/hip hop": "Hip-hop",
  "hip-hop": "Hip-hop",
  "rap": "Hip-hop",
  "hip hop": "Hip-hop",
  "jazz": "Jazz",
  "soul & funk": "Soul & R&B",
  "r&b": "Soul & R&B",
  "soul": "Soul & R&B",
  "funk": "Soul & R&B",
  "rnb": "Soul & R&B",
  "pop": "Pop",
  "rock": "Rock & Indie",
  "alternative": "Rock & Indie",
  "indie": "Rock & Indie",
  "indie rock": "Rock & Indie",
  "punk": "Rock & Indie",
  "folk": "Folk",
  "singer-songwriter": "Folk",
  "country": "Country",
  "blues": "Blues",
  "electro": "Electronic",
  "electronic": "Electronic",
  "dance": "Electronic",
  "house": "Electronic",
  "techno": "Electronic",
  "trip-hop": "Electronic",
  "downtempo": "Electronic",
  "ambient": "Electronic",
  "world": "World",
  "african music": "World",
  "afro": "World",
  "latin music": "World",
  "reggae": "World",
  "brazilian music": "World",
  "musiques du monde": "World",
};

function mapGenre(deezerGenreName) {
  if (!deezerGenreName) return null;
  const lower = deezerGenreName.toLowerCase().trim();
  return GENRE_MAP[lower] || null;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function main() {
  const { data: releases, error } = await supabase
    .from("releases")
    .select("id, deezer_album_id, genre")
    .not("deezer_album_id", "is", null);

  if (error) {
    console.error("Failed to fetch releases:", error.message);
    process.exit(1);
  }

  const needGenre = releases.filter((r) => !r.genre);
  console.log(`Found ${needGenre.length} releases without genre (of ${releases.length} total with Deezer ID)`);

  let updated = 0;
  let noMatch = 0;

  for (const release of needGenre) {
    await sleep(200);

    try {
      const res = await fetch(`https://api.deezer.com/album/${release.deezer_album_id}`);
      const data = await res.json();

      const deezerGenre = data.genres?.data?.[0]?.name;
      const mapped = mapGenre(deezerGenre);

      if (mapped) {
        await supabase
          .from("releases")
          .update({ genre: mapped })
          .eq("id", release.id);
        updated++;
        console.log(`  ${data.artist?.name} - ${data.title}: ${deezerGenre} -> ${mapped}`);
      } else {
        noMatch++;
        if (deezerGenre) {
          console.log(`  No mapping for "${deezerGenre}" (${data.artist?.name} - ${data.title})`);
        }
      }
    } catch (e) {
      console.warn(`  Skipped ${release.deezer_album_id}: ${e.message}`);
    }
  }

  console.log(`\nDone: ${updated} updated, ${noMatch} no genre mapping`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
