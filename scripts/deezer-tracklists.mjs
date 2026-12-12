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
