import { listedTrackFirst } from "./deck-list-import";
import type { Track } from "./types";

function normalizedTitle(title: string): string {
  return title.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();
}

function sameTrack(a: Track, b: Track): boolean {
  if (a.release_id !== b.release_id) return false;
  if (a.position !== null && b.position !== null && a.position !== b.position) return false;

  if (a.deezer_track_id !== null && b.deezer_track_id !== null) {
    return a.deezer_track_id === b.deezer_track_id;
  }
  return a.position !== null && a.position === b.position &&
    normalizedTitle(a.title) === normalizedTitle(b.title);
}

export function uniqueAlbumTracks(tracks: Track[], listedId?: string): Track[] {
  const unique: Track[] = [];
  for (const track of tracks) {
    const index = unique.findIndex((other) => sameTrack(other, track));
    if (index === -1) {
      unique.push(track);
      continue;
    }

    const existing = unique[index];
    const preferred = existing.id === listedId ? existing
      : track.id === listedId || (existing.deezer_track_id === null && track.deezer_track_id !== null)
        ? track : existing;
    unique[index] = {
      ...preferred,
      position: existing.position ?? track.position,
      deezer_track_id: existing.deezer_track_id ?? track.deezer_track_id,
      is_first: existing.is_first || track.is_first,
      cited_in_review: existing.cited_in_review || track.cited_in_review,
    };
  }
  return unique.sort((a, b) => (a.position ?? Number.MAX_SAFE_INTEGER) - (b.position ?? Number.MAX_SAFE_INTEGER));
}


export function tracksToTry(tracks: Track[], listedId?: string, compilation = false) {
  const preferred = listedTrackFirst(tracks, listedId);
  if (compilation) return preferred;
  const first = preferred.find((track) => track.position === 1 || track.is_first);
  const candidates = [
    ...preferred.filter((track) => track.id === listedId),
    ...(first ? [first] : []),
    ...preferred.filter((track) => track.cited_in_review),
    ...preferred,
  ];
  return [...new Map(candidates.map((track) => [track.id, track])).values()].slice(0, 3);
}

export function previewQueue(tracks: Track[]) {
  return tracks.flatMap((track) => track.deezer_track_id
    ? [{ trackId: track.id, deezerTrackId: track.deezer_track_id }]
    : []);
}
