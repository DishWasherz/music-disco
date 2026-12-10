/**
 * Import entry points from entry-points-paste.txt
 * Creates releases, tracks, entries (kept), picks (kept), mentions.
 * Lines ending with ♥ get favorite = true.
 * Spaced repetition starts at 30-day step, revisits spread over 90 days.
 *
 * Run: node scripts/import-entry-points.mjs
 * Env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
 */
import { readFileSync } from "fs";
import { createClient } from "@supabase/supabase-js";

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!SUPABASE_URL || !SUPABASE_KEY) {
  console.error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
  process.exit(1);
}
const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

const REVISIT_DAYS = [3, 10, 30, 90, 180];
const START_STEP = 2; // index 2 = 30-day step

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function normalize(s) {
  return s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9 ]/g, "").trim();
}

function parseLine(line) {
  const trimmed = line.trim();
  if (!trimmed) return null;

  const favorite = trimmed.endsWith("♥");
  const clean = favorite ? trimmed.slice(0, -1).trim() : trimmed;

  // Split on " – " (en dash)
  const parts = clean.split(/\s*–\s*/);
  if (parts.length < 2) return null;

  const artist = parts[0].trim();
  const trackTitle = parts[1].trim();
  const albumTitle = parts.length >= 3 ? parts[2].trim() : null;

  return { artist, trackTitle, albumTitle, favorite };
}

async function searchDeezer(artist, album) {
  await sleep(250);
  const q = album
    ? `artist:"${artist}" album:"${album}"`
    : `artist:"${artist}"`;
  const url = `https://api.deezer.com/search/album?q=${encodeURIComponent(q)}&limit=5`;

  try {
    const res = await fetch(url);
    const data = await res.json();
    if (!data.data?.length) return null;

    const normArtist = normalize(artist);
    const best = data.data.find((d) => normalize(d.artist?.name || "") === normArtist) || data.data[0];
    return best;
  } catch {
    return null;
  }
}

async function searchDeezerTrack(artist, track) {
  await sleep(250);
  const q = `artist:"${artist}" track:"${track}"`;
  const url = `https://api.deezer.com/search?q=${encodeURIComponent(q)}&limit=5`;

  try {
    const res = await fetch(url);
    const data = await res.json();
    if (!data.data?.length) return null;

    const normArtist = normalize(artist);
    return data.data.find((d) => normalize(d.artist?.name || "") === normArtist) || data.data[0];
  } catch {
    return null;
  }
}

async function main() {
  const text = readFileSync("entry-points-paste.txt", "utf-8");
  const lines = text.split("\n").filter((l) => l.trim());
  const entries = lines.map(parseLine).filter(Boolean);

  console.log(`Parsed ${entries.length} entries (${entries.filter((e) => e.favorite).length} favorites)\n`);

  const now = Date.now();
  let imported = 0;
  let failed = 0;

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    console.log(`[${i + 1}/${entries.length}] ${entry.artist} – ${entry.trackTitle}${entry.favorite ? " ♥" : ""}`);

    // Search Deezer for the album
    const deezerAlbum = entry.albumTitle
      ? await searchDeezer(entry.artist, entry.albumTitle)
      : await searchDeezer(entry.artist, entry.trackTitle);

    // Check if release already exists
    let releaseId = null;
    if (deezerAlbum) {
      const { data: existing } = await supabase
        .from("releases")
        .select("id")
        .eq("deezer_album_id", deezerAlbum.id)
        .maybeSingle();
      if (existing) {
        releaseId = existing.id;
        console.log(`  Found existing release`);
      }
    }

    if (!releaseId && entry.albumTitle) {
      const { data: existing } = await supabase
        .from("releases")
        .select("id")
        .ilike("artist", entry.artist)
        .ilike("title", entry.albumTitle)
        .maybeSingle();
      if (existing) releaseId = existing.id;
    }

    // Create release if needed
    if (!releaseId) {
      const { data: rel, error } = await supabase.from("releases").insert({
        artist: entry.artist,
        title: entry.albumTitle || entry.trackTitle,
        cover_url: deezerAlbum?.cover_xl || deezerAlbum?.cover_big || null,
        deezer_album_id: deezerAlbum?.id || null,
        qobuz_url: null,
      }).select("id").single();

      if (error) {
        console.error(`  Release insert error: ${error.message}`);
        failed++;
        continue;
      }
      releaseId = rel.id;
      console.log(`  Created release`);
    }

    // Create mention
    await supabase.from("mentions").insert({
      release_id: releaseId,
      source: "manual",
      recommended_by: "My Qobuz playlist",
    });

    // Find or create the track
    const deezerTrack = await searchDeezerTrack(entry.artist, entry.trackTitle);

    let trackId = null;
    // Check if track already exists for this release
    const { data: existingTrack } = await supabase
      .from("tracks")
      .select("id")
      .eq("release_id", releaseId)
      .ilike("title", entry.trackTitle)
      .maybeSingle();

    if (existingTrack) {
      trackId = existingTrack.id;
    } else {
      const { data: trk, error } = await supabase.from("tracks").insert({
        release_id: releaseId,
        title: entry.trackTitle,
        position: 1,
        deezer_track_id: deezerTrack?.id || null,
        preview_url: deezerTrack?.preview || null,
        is_first: true,
        cited_in_review: false,
      }).select("id").single();

      if (error) {
        console.error(`  Track insert error: ${error.message}`);
        failed++;
        continue;
      }
      trackId = trk.id;
    }

    // Create entry (kept)
    const { data: existingEntry } = await supabase
      .from("entries")
      .select("id")
      .eq("release_id", releaseId)
      .maybeSingle();

    if (existingEntry) {
      await supabase.from("entries").update({
        status: "kept",
        decided_at: new Date().toISOString(),
      }).eq("id", existingEntry.id);
    } else {
      await supabase.from("entries").insert({
        release_id: releaseId,
        status: "kept",
        decided_at: new Date().toISOString(),
      });
    }

    // Create pick (kept) with spaced repetition starting at 30-day step
    // Spread first revisits randomly over the next 90 days
    const randomDaysOut = Math.floor(Math.random() * 90) + 1;
    const nextRevisit = new Date(now + randomDaysOut * 86_400_000).toISOString();

    const { data: existingPick } = await supabase
      .from("picks")
      .select("id")
      .eq("track_id", trackId)
      .maybeSingle();

    if (!existingPick) {
      await supabase.from("picks").insert({
        track_id: trackId,
        status: "kept",
        kept_at: new Date().toISOString(),
        revisit_step: START_STEP,
        next_revisit_at: nextRevisit,
        favorite: entry.favorite,
      });
    }

    imported++;
    console.log(`  OK${entry.favorite ? " (favorite)" : ""} — revisit in ${randomDaysOut}d`);
  }

  console.log(`\n=== Done ===`);
  console.log(`  Imported: ${imported}`);
  console.log(`  Failed: ${failed}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
