import { createClient } from "@supabase/supabase-js";
import { readRows } from "../src/release-matching.mjs";
import { fetchDeezerTracklist, findDeezerAlbum } from "./deezer-tracklists.mjs";
import { saveDeezerTracklist } from "../src/deezer-track-storage.mjs";

const client = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
const releases = await readRows(client, "releases", "id, artist, title, deezer_album_id, entries(status)");
const active = (release) => release.entries.some((entry) => entry.status === "on_deck");
releases.sort((a, b) => Number(active(b)) - Number(active(a)) ||
  Number(Boolean(b.deezer_album_id)) - Number(Boolean(a.deezer_album_id)));

const stats = { checked: 0, backfilled: 0, alreadyComplete: 0, noMatch: 0, unavailable: 0, failed: 0, added: 0, updated: 0 };
let consecutiveFailures = 0;
async function backfill(release) {
  stats.checked++;
  try {
    const album = release.deezer_album_id || await findDeezerAlbum(release.artist, release.title);
    if (!album) {
      stats.noMatch++;
      consecutiveFailures = 0;
      return;
    }
    const catalogue = await fetchDeezerTracklist(album);
    if (!catalogue) {
      stats.unavailable++;
      consecutiveFailures = 0;
      return;
    }
    const { added, updated } = await saveDeezerTracklist(client, release.id, catalogue, { compilation: release.artist === "Nova Tunes" });
    if (!release.deezer_album_id) {
      const { error } = await client.from("releases").update({ deezer_album_id: album })
        .eq("id", release.id).is("deezer_album_id", null);
      if (error) throw error;
    }
    stats.added += added;
    stats.updated += updated;
    if (added || updated || !release.deezer_album_id) stats.backfilled++;
    else stats.alreadyComplete++;
    consecutiveFailures = 0;
  } catch (error) {
    stats.failed++;
    consecutiveFailures++;
    console.warn(`Tracklist unavailable for ${release.id}: ${error.message}`);
    if (error.blocked || consecutiveFailures >= 12) throw error;
  }
}

try {
  for (let index = 0; index < releases.length; index += 3) {
    await Promise.all(releases.slice(index, index + 3).map(backfill));
    if ((index + 3) % 60 === 0) console.log(JSON.stringify(stats));
    await new Promise((resolve) => setTimeout(resolve, 220));
  }
} finally {
  console.log(JSON.stringify(stats));
}
if (stats.failed) process.exitCode = 1;
