const ENTRY_PRIORITY = ["new", "later", "not_for_me", "let_go", "on_deck", "kept"];
const EDITION = /\b(?:deluxe|expanded|remaster(?:ed)?|anniversary|special edition|bonus track)\b/i;

function normalize(value) {
  const folded = value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  const normalized = folded.replace(/[^\p{L}\p{N}\s]/gu, "").replace(/\s+/g, " ").trim();
  if (!normalized && folded.trim()) return folded.replace(/\s+/g, " ").trim();
  return folded.replace(/&/g, " and ").replace(/[^\p{L}\p{N}\s]/gu, "").replace(/\s+/g, " ").trim();
}

export function releaseKey(artist, title) {
  const cleanTitle = title
    .replace(/\([^()]*\)|\[[^\[\]]*\]/g, (tag) => EDITION.test(tag) ? "" : tag)
    .replace(/\s+[-–—]\s+(?:(?:\d{4}\s+)?remaster(?:ed)?|deluxe|expanded|\d+\w* anniversary)(?:\b.*)?$/i, "");
  const artistKey = normalize(artist).replace(/^the\s+/, "");
  const titleKey = normalize(cleanTitle).replace(/^the\s+/, "");
  return artistKey && titleKey ? JSON.stringify([artistKey, titleKey]) : null;
}

export function entryPriority(status) {
  return ENTRY_PRIORITY.indexOf(status);
}

export function preferredRelease(releases) {
  return releases.toSorted((a, b) => {
    const priority = (release) => Math.max(-1, ...(release.entries || []).map((entry) => entryPriority(entry.status)));
    return priority(b) - priority(a) || a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id);
  })[0] ?? null;
}

export async function readRows(client, table, columns, filter = (query) => query) {
  const rows = [];
  const pageSize = 500;
  for (let start = 0; ; start += pageSize) {
    const { data, error } = await filter(client.from(table).select(columns))
      .order("id").range(start, start + pageSize - 1);
    if (error) throw error;
    rows.push(...data);
    if (data.length < pageSize) return rows;
  }
}

export async function findMatchingRelease(client, deezerAlbumId, artist, title, knownReleases) {
  const columns = "id, artist, title, created_at, entries(id, status)";
  const key = releaseKey(artist, title);
  if (deezerAlbumId != null) {
    const exact = knownReleases
      ? knownReleases.filter((release) => release.deezer_album_id === deezerAlbumId)
      : await readRows(client, "releases", columns, (query) => query.eq("deezer_album_id", deezerAlbumId));
    const compatible = key
      ? exact.filter((release) => releaseKey(release.artist, release.title) === key)
      : exact;
    if (compatible.length) return preferredRelease(compatible);
  }
  if (!key) return null;
  const releases = knownReleases ?? await readRows(client, "releases", columns);
  return preferredRelease(releases.filter((release) => releaseKey(release.artist, release.title) === key));
}
