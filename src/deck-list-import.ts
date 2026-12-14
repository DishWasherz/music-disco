import type { Mention, Release, Track } from "./types";

export function deckListTrack(mentions: Mention[]) {
  const mention = mentions.find((item) => item.source === "manual" &&
    (item.kind === "Pasted to On Deck" || item.kind === "Pasted to On Deck (not found)"));
  const [id, favorite] = mention?.context?.split(":") ?? [];
  if (!id) return null;
  return { id, favorite: favorite === "favorite", notFound: mention?.kind === "Pasted to On Deck (not found)" };
}

export function listedTrackFirst(tracks: Track[], listedId?: string) {
  if (!listedId) return tracks;
  return tracks.toSorted((a, b) => Number(b.id === listedId) - Number(a.id === listedId));
}

export function catalogSearchUrl(release: Pick<Release, "artist" | "title">) {
  const query = `${release.artist} ${release.title}`.replace(/\//g, " ").replace(/\s+/g, " ").trim();
  return `https://www.qobuz.com/fr-fr/search?q=${encodeURIComponent(query)}`;
}

export function qobuzAlbumOpenUrl(catalogUrl: string | null) {
  const albumId = catalogUrl?.trim().match(
    /^https:\/\/(?:(?:www|open|play)\.)?qobuz\.com\/(?:[a-z]{2}-[a-z]{2}\/)?album\/(?:[^/?#]+\/)?([a-z0-9]+)\/?(?:[?#].*)?$/i
  )?.[1];
  return albumId ? `https://open.qobuz.com/album/${albumId}` : null;
}
