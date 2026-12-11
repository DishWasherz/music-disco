import { readFile } from "node:fs/promises";
import { asDate } from "./mention-dates.mjs";
import { isGenreExempt } from "./genres.mjs";
import { preferredRelease, releaseKey } from "../src/release-matching.mjs";

async function visitInParallel(rows, visit) {
  let index = 0;
  const workers = Array.from({ length: Math.min(8, rows.length) }, async () => {
    while (index < rows.length) {
      const row = rows[index++];
      await visit(row);
    }
  });
  await Promise.all(workers);
}

function groupBy(rows, keyOf) {
  const groups = new Map();
  for (const row of rows) {
    const key = keyOf(row);
    if (key == null) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  return groups;
}

function duplicateReleases(releases) {
  const byId = groupBy(releases, (release) => release.deezer_album_id);
  const byName = groupBy(releases, (release) => releaseKey(release.artist, release.title));
  const seen = new Set();
  const suggestions = [];

  for (const release of releases) {
    if (seen.has(release.id)) continue;
    const related = [release];
    seen.add(release.id);
    for (const item of related) {
      const byDeezer = byId.get(item.deezer_album_id) || [];
      const byTitle = byName.get(releaseKey(item.artist, item.title)) || [];
      for (const candidate of [...byDeezer, ...byTitle]) {
        if (seen.has(candidate.id)) continue;
        seen.add(candidate.id);
        related.push(candidate);
      }
    }
    if (related.length < 2) continue;
    const keep = preferredRelease(related);
    suggestions.push({
      album: `${keep.artist} – ${keep.title}`,
      keep: keep.id,
      rows: related.map(({ id, artist, title, deezer_album_id, entries }) => ({
        id, artist, title, deezer_album_id, entries,
      })),
    });
  }
  return suggestions;
}

async function entryPointReport(picks) {
  const file = await readFile(new URL("../entry-points-paste.txt", import.meta.url), "utf8");
  const lines = file.split(/\r?\n/).flatMap((raw, index) => {
    const text = raw.trim().replace(/\s*♥$/, "");
    const [artist, track, album] = text.split(/\s+[–—-]\s+/);
    return artist && track ? [{ line: index + 1, text, key: releaseKey(artist, track), album }] : [];
  });
  const groupedPicks = groupBy(picks, (pick) => pick.track?.release
    ? releaseKey(pick.track.release.artist, pick.track.title) : null);
  const matchedIds = new Set();
  const multiple = [];
  const unmatchedLines = [];

  for (const { line, text, key, album } of lines) {
    const matches = (groupedPicks.get(key) || []).filter((pick) =>
      !album || releaseKey(pick.track.release.artist, album) === releaseKey(pick.track.release.artist, pick.track.release.title));
    for (const pick of matches) matchedIds.add(pick.id);
    if (matches.length > 1) multiple.push({ line, text, pickIds: matches.map((pick) => pick.id) });
    if (!matches.length) unmatchedLines.push({ line, text });
  }
  return {
    pasteLines: lines.length,
    keptPicks: picks.length,
    unmatchedLines,
    linesWithMultiplePicks: multiple,
    picksWithoutMatchingLine: picks.filter((pick) => !matchedIds.has(pick.id)).map(({ id, track }) => ({
      id, artist: track?.release?.artist, album: track?.release?.title, track: track?.title,
    })),
  };
}

function pendingCounts(releases, mentionsByRelease, enabledSources, proposedDates) {
  const now = new Date();
  const cutoffTimestamp = now.getTime() - 28 * 86_400_000;
  const today = asDate(now.toISOString());
  const cutoff = asDate(new Date(cutoffTimestamp).toISOString());
  const parentSource = (id) => {
    if (id.startsWith("qobuz_") && id !== "qobuz_interview") return "qobuz";
    if (id.startsWith("bandcamp_")) return "bandcamp";
    return id === "year_end_2026" ? "year_end" : id;
  };
  const enabled = new Set(["manual", ...enabledSources.filter((source) => source.enabled).map((source) => parentSource(source.id))]);
  let before = 0;
  let after = 0;
  for (const release of releases) {
    const pending = release.entries.filter((entry) => ["new", "later"].includes(entry.status)).length;
    if (!pending) continue;
    const mentions = mentionsByRelease.get(release.id) || [];
    if (!mentions.some((mention) => enabled.has(mention.source))) continue;
    if (mentions.some((mention) => mention.published_on >= cutoff) ||
      Date.parse(release.created_at) >= cutoffTimestamp) before += pending;
    const latest = mentions.reduce((date, mention) => {
      const published = mention.published_on || proposedDates.get(mention.id) || "";
      return published > date ? published : date;
    }, "");
    if (latest >= cutoff && latest <= today) after += pending;
  }
  return { before, after };
}

export async function auditCollectorData({
  supabase, readRows, resolvePublicationDate, deezerAlbumDetails, resolveGenre, tinyDeskDates, backfill,
}) {
  const [releases, mentions, sources, picks] = await Promise.all([
    readRows(supabase, "releases", "id, artist, title, created_at, genre, qobuz_url, deezer_album_id, entries(id, status)"),
    readRows(supabase, "mentions", "id, release_id, source, url, kind, dossier:dossiers(url, published_on), published_on"),
    readRows(supabase, "sources", "id, enabled"),
    readRows(supabase, "picks", "id, track:tracks(title, release:releases(artist, title))", (query) => query.eq("status", "kept").eq("retired", false)),
  ]);
  const releaseById = new Map(releases.map((release) => [release.id, release]));
  const mentionsByRelease = groupBy(mentions, (mention) => mention.release_id);
  const duplicateMentions = [...groupBy(mentions, (mention) =>
    mention.url ? JSON.stringify([mention.release_id, mention.source, mention.url]) : null).values()]
    .filter((rows) => rows.length > 1);

  console.log(JSON.stringify({
    redundantReviewMentions: duplicateMentions.reduce((sum, rows) => sum + rows.length - 1, 0),
    duplicateMentionGroups: duplicateMentions.map((rows) => ({
      release: rows[0].release_id, source: rows[0].source, url: rows[0].url, ids: rows.map((row) => row.id),
    })),
    suggestedAlbumMerges: duplicateReleases(releases),
    entryPoints: await entryPointReport(picks),
  }, null, 2));

  const missingDates = mentions.filter((mention) => !mention.published_on);
  const feedDates = missingDates.some((mention) => mention.source === "tiny_desk") ? await tinyDeskDates() : new Map();
  const proposedDates = new Map();
  const unknownDatesBySource = {};

  await visitInParallel(missingDates, async (mention) => {
    const release = releaseById.get(mention.release_id);
    let date;
    if (mention.source === "manual") {
      // The original schema has no mention creation timestamp. Creation of a
      // manual-only release with one mention is the evidence for its save day.
      const related = mentionsByRelease.get(mention.release_id);
      date = related.length === 1 ? asDate(release?.created_at) : null;
    } else if (mention.source === "nova") {
      const album = await deezerAlbumDetails(release?.deezer_album_id);
      date = asDate(album?.release_date);
    } else {
      const url = mention.url || mention.dossier?.url;
      date = await resolvePublicationDate(mention.source, url, feedDates.get(url) || mention.dossier?.published_on);
    }
    if (!date) {
      unknownDatesBySource[mention.source] = (unknownDatesBySource[mention.source] || 0) + 1;
      return;
    }
    proposedDates.set(mention.id, date);
    if (backfill) {
      const { error } = await supabase.from("mentions").update({ published_on: date })
        .eq("id", mention.id).is("published_on", null);
      if (error) throw error;
    }
  });

  console.log(JSON.stringify({
    mode: backfill ? "applied missing dates" : "read-only",
    thisMonth: pendingCounts(releases, mentionsByRelease, sources, proposedDates),
    datesResolved: proposedDates.size,
    unknownDatesBySource,
  }, null, 2));

  if (backfill) return;

  const droppedGenres = [];
  await visitInParallel(releases, async (release) => {
    const mentions = mentionsByRelease.get(release.id) || [];
    const source = mentions.find((mention) => !isGenreExempt(mention.source))?.source;
    if (!source) return;
    const { droppedGenre } = await resolveGenre(source, release.qobuz_url, release.deezer_album_id);
    if (droppedGenre) {
      droppedGenres.push({
        id: release.id, artist: release.artist, title: release.title, genre: droppedGenre,
        sources: [...new Set(mentions.map((mention) => mention.source))],
      });
    }
  });
  console.log(JSON.stringify({ recordsInDroppedGenres: droppedGenres.sort((a, b) => a.artist.localeCompare(b.artist)) }, null, 2));
}
