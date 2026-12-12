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
  return `https://www.qobuz.com/fr-fr/search?q=${encodeURIComponent(`${release.artist} ${release.title}`)}`;
}
