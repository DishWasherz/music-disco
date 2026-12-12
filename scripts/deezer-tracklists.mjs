import { releaseKey } from "../src/release-matching.mjs";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const normalizedTitle = (title) => title.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();

async function deezerJson(path) {
  const url = new URL(path, "https://api.deezer.com");
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(12000) });
      if ([401, 403].includes(response.status)) throw Object.assign(new Error(`Deezer HTTP ${response.status}`), { blocked: true });
      if (!response.ok) throw new Error(`Deezer HTTP ${response.status}`);
      const page = await response.json();
      if (page.error?.code === 4) throw new Error("Deezer rate limit");
      return page;
    } catch (error) {
      if (error.blocked || attempt === 2) throw error;
      await sleep(600 * (attempt + 1));
    }
  }
}

export async function fetchDeezerTracklist(albumId) {
  const tracks = [];
  const pageSize = 100;
  for (let offset = 0; ; offset += pageSize) {
    const page = await deezerJson(`/album/${albumId}/tracks?index=${offset}&limit=${pageSize}`);
    if (page.error?.code === 800 && offset === 0) return null;
    if (page.error || !Array.isArray(page.data)) throw new Error("Deezer did not return an album tracklist");
    if (page.data.some((track) => !Number.isSafeInteger(track.id) || !track.title?.trim())) {
      throw new Error("Deezer returned incomplete track metadata");
    }
    tracks.push(...page.data);
    if (!page.next && !(page.total > tracks.length)) return tracks.length ? tracks : null;
    if (page.data.length < pageSize || tracks.length > 32767) throw new Error("Invalid Deezer tracklist pagination");
  }
}

export async function findDeezerAlbum(artist, title) {
  const query = encodeURIComponent(`artist:"${artist}" album:"${title}"`);
  const page = await deezerJson(`/search/album?q=${query}&limit=10`);
  if (page.error || !Array.isArray(page.data)) throw new Error("Deezer album search unavailable");
  const key = releaseKey(artist, title);
  const matches = page.data.filter((album) =>
    key && key === releaseKey(album.artist?.name || "", album.title));
  if (matches.length === 1) return matches[0].id;
  const exact = matches.filter((album) =>
    normalizedTitle(album.title) === normalizedTitle(title) &&
    normalizedTitle(album.artist.name) === normalizedTitle(artist));
  return exact.length === 1 ? exact[0].id : null;
}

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
