export interface Release {
  id: string;
  artist: string;
  title: string;
  year: number | null;
  cover_url: string | null;
  genre: string | null;
  deezer_album_id: number | null;
  spotify_album_id: string | null;
  qobuz_url: string | null;
  created_at: string;
}

export interface Track {
  id: string;
  release_id: string;
  title: string;
  position: number | null;
  deezer_track_id: number | null;
  spotify_track_id: string | null;
  preview_url: string | null;
  is_first: boolean;
  cited_in_review: boolean;
}

export interface Mention {
  id: string;
  release_id: string;
  dossier_id: string | null;
  source: string;
  kind: string | null;
  grade: string | null;
  url: string | null;
  author: string | null;
  published_on: string | null;
  summary: string | null;
  recommended_by: string | null;
  context: string | null;
}

export interface Entry {
  id: string;
  release_id: string;
  status: "new" | "later" | "on_deck" | "not_for_me" | "kept" | "let_go";
  impressions: string[] | null;
  decided_at: string | null;
  deck_position: number | null;
}

export interface Pick {
  id: string;
  track_id: string;
  status: "on_deck" | "kept" | "let_go";
  kept_at: string | null;
  spotify_synced_at: string | null;
  revisit_step: number;
  next_revisit_at: string | null;
  last_revisited_at: string | null;
  retired: boolean;
  loved_at: string | null;
  skipped_revisits: number;
}

export interface Note {
  id: string;
  body: string;
  release_id: string | null;
  track_id: string | null;
  at_seconds: number | null;
  created_at: string;
}

export interface Listen {
  id: string;
  artist: string;
  track: string;
  album: string | null;
  played_at: string;
  lastfm_url: string | null;
  track_id: string | null;
}
