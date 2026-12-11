import type { SupabaseClient } from "@supabase/supabase-js";

export function releaseKey(artist: string, title: string): string | null;

export function entryPriority(status: string): number;

export function findMatchingRelease(
  client: SupabaseClient,
  deezerAlbumId: number | null | undefined,
  artist: string,
  title: string,
): Promise<{ id: string; entries: { id: string; status: string }[] } | null>;
