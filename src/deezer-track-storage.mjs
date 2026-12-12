const normalizedTitle = (title) => title.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();

export async function saveDeezerTracklist(client, releaseId, catalogue, { cited = () => false, compilation = false } = {}) {
  const { data: existing, error } = await client.from("tracks")
    .select("id, title, position, deezer_track_id, is_first, cited_in_review")
    .eq("release_id", releaseId).order("id");
  if (error) throw error;

  const used = new Set();
  const inserts = [];
  const updates = [];
  const catalogueTitles = catalogue.map((track) => normalizedTitle(track.title));
  for (const [index, track] of catalogue.entries()) {
    const position = index + 1;
    const sameId = existing.filter((row) => row.deezer_track_id === track.id && !used.has(row.id));
    const sameTitle = existing.filter((row) => row.deezer_track_id === null && !used.has(row.id) &&
      normalizedTitle(row.title) === catalogueTitles[index]);
    const match = sameId.find((row) => row.position === position) || sameId[0] ||
      (sameTitle.length === 1 && catalogueTitles.indexOf(catalogueTitles[index]) === catalogueTitles.lastIndexOf(catalogueTitles[index])
        ? sameTitle[0] : null);

    const flags = {
      position, deezer_track_id: track.id, is_first: position === 1,
      cited_in_review: Boolean(match?.cited_in_review || cited(track.title)),
    };
    if (!match) {
      inserts.push({
        release_id: releaseId,
        title: compilation && track.artist?.name ? `${track.artist.name} – ${track.title}` : track.title,
        preview_url: track.preview || null,
        ...flags,
      });
      continue;
    }
    used.add(match.id);
    if (Object.entries(flags).some(([field, value]) => match[field] !== value)) {
      updates.push({ match, flags });
    }
  }

  for (const { match, flags } of updates) {
    const { cited_in_review, ...metadata } = flags;
    // Leave cited and manually saved values intact unless adding a new citation.
    const { error } = await client.from("tracks")
      .update(cited_in_review && !match.cited_in_review ? flags : metadata).eq("id", match.id);
    if (error) throw error;
  }
  if (inserts.length) {
    const { error } = await client.from("tracks").insert(inserts);
    if (error) throw error;
  }
  return { added: inserts.length, updated: updates.length };
}
