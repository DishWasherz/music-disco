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

export function uniqueAlbumTracks(tracks: Track[]): Track[] {
  const unique: Track[] = [];
  for (const track of tracks) {
    const index = unique.findIndex((other) => sameTrack(other, track));
    if (index === -1) {
      unique.push(track);
      continue;
    }

    const existing = unique[index];
    const preferred = existing.deezer_track_id === null && track.deezer_track_id !== null
      ? track
      : existing;
    unique[index] = {
      ...preferred,
      position: existing.position ?? track.position,
      is_first: existing.is_first || track.is_first,
      cited_in_review: existing.cited_in_review || track.cited_in_review,
    };
  }
  return unique;
}
