/**
 * Import albums from Qobuz Grands Angles dossiers.
 * Reads the dossiers table, scrapes each dossier page for album links,
 * and creates releases + mentions + entries for each album found.
 *
 * Run: node scripts/import-grands-angles.mjs
 * Env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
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

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

function normalize(s) {
  return s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9 ]/g, "").trim();
}

function slugToWords(slug) {
  return slug.replace(/-/g, " ").replace(/\s+/g, " ").trim();
}

async function fetchHTML(url) {
  const res = await fetch(url, {
    headers: { "User-Agent": "music-disco-collector/1.0" },
  });
  if (!res.ok) throw new Error(`${res.status} fetching ${url}`);
  return parse(await res.text());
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

async function getDeezerTracks(albumId) {
  await sleep(200);
  const data = await (await fetch(`https://api.deezer.com/album/${albumId}/tracks?limit=50`)).json();
  return data.data || [];
}

async function main() {
  console.log("=== Grands Angles backlog import ===\n");

  const { data: dossiers, error } = await supabase
    .from("dossiers")
    .select("*")
    .order("published_on", { ascending: false });

  if (error) {
    console.error("Failed to fetch dossiers:", error.message);
    process.exit(1);
  }

  console.log(`Found ${dossiers.length} dossiers\n`);

  let totalInserted = 0;
  let totalSkipped = 0;

  for (let d = 0; d < dossiers.length; d++) {
    const dossier = dossiers[d];
    const progress = `[${d + 1}/${dossiers.length}]`;
    console.log(`${progress} ${dossier.title}`);

    if (!dossier.url) {
      console.log("  No URL, skipping");
      continue;
    }

    await sleep(600);

    let doc;
    try {
      doc = await fetchHTML(dossier.url);
    } catch (e) {
      console.warn(`  Failed to fetch: ${e.message}`);
      continue;
    }

    // Find album links on the dossier page
    const albumLinks = doc.querySelectorAll("a[href*='/fr-fr/album/']");
    const seen = new Set();
    const albums = [];

    for (const link of albumLinks) {
      const href = link.getAttribute("href");
      if (!href) continue;
      const match = href.match(/\/fr-fr\/album\/([^/]+)\/([^/]+)/);
      if (!match || seen.has(match[2])) continue;
      seen.add(match[2]);

      const slug = match[1];
      const linkText = link.text?.trim() || "";
      const fullUrl = href.startsWith("http") ? href : `https://www.qobuz.com${href}`;

      albums.push({
        title: linkText || slugToWords(slug),
        slug,
        qobuzUrl: fullUrl,
      });
    }

    console.log(`  Found ${albums.length} albums`);

    for (const album of albums) {
      // Try Deezer search with the slug words
      const searchTerms = slugToWords(album.slug);
      const deezer = await searchDeezer(
        searchTerms.split(" ").slice(-2).join(" "),
        searchTerms.split(" ").slice(0, -2).join(" ")
      );

      const deezerAlt = !deezer && album.title !== searchTerms
        ? await searchDeezer("", album.title)
        : null;

      const dz = deezer || deezerAlt;
      const artist = dz?.artist?.name || "";
      const title = dz?.title || album.title;

      if (!artist) continue;

      // Check existing
      let releaseId = null;
      if (dz) {
        const { data: existing } = await supabase
          .from("releases")
          .select("id")
          .eq("deezer_album_id", dz.id)
          .maybeSingle();
        if (existing) releaseId = existing.id;
      }
      if (!releaseId) {
        const { data: existing } = await supabase
          .from("releases")
          .select("id")
          .ilike("artist", artist)
          .ilike("title", title)
          .maybeSingle();
        if (existing) releaseId = existing.id;
      }

      if (releaseId) {
        // Add mention linking to this dossier
        await supabase.from("mentions").insert({
          release_id: releaseId,
          dossier_id: dossier.id,
          source: "qobuz",
          kind: "Grands Angles",
          url: dossier.url,
          published_on: dossier.published_on,
        });
        totalSkipped++;
        continue;
      }

      // Create release
      const { data: rel, error: relErr } = await supabase.from("releases").insert({
        artist,
        title,
        cover_url: dz?.cover_xl || dz?.cover_big || null,
        deezer_album_id: dz?.id || null,
        qobuz_url: album.qobuzUrl,
      }).select("id").single();

      if (relErr) {
        console.warn(`  Insert error: ${relErr.message}`);
        continue;
      }

      // Mention
      await supabase.from("mentions").insert({
        release_id: rel.id,
        dossier_id: dossier.id,
        source: "qobuz",
        kind: "Grands Angles",
        url: dossier.url,
        published_on: dossier.published_on,
      });

      // Tracks
      if (dz) {
        const tracks = await getDeezerTracks(dz.id);
        const toInsert = tracks.slice(0, 3).map((t, i) => ({
          release_id: rel.id,
          title: t.title,
          position: t.track_position,
          deezer_track_id: t.id,
          preview_url: t.preview || null,
          is_first: i === 0,
          cited_in_review: false,
        }));
        if (toInsert.length) await supabase.from("tracks").insert(toInsert);
      }

      // Entry — goes to backlog (status new, old created_at so it falls outside the 4-week window)
      await supabase.from("entries").insert({
        release_id: rel.id,
        status: "new",
      });

      totalInserted++;
      console.log(`  + ${artist} – ${title}`);
    }
  }

  console.log(`\n=== Done ===`);
  console.log(`  Inserted: ${totalInserted}`);
  console.log(`  Already existed: ${totalSkipped}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
