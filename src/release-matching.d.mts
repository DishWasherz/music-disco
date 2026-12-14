import type { SupabaseClient } from "@supabase/supabase-js";

export function releaseKey(artist: string, title: string): string | null;

export function entryPriority(status: string): number;

export function findMatchingRelease(
  client: SupabaseClient,
  deezerAlbumId: number | null | undefined,
  artist: string,
  title: string,
): Promise<{ id: string; entries: { id: string; status: string }[] } | null>;


export function preferredRelease<T extends {
  id: string;
  created_at: string;
  entries?: { status: string }[];
}>(releases: T[]): T | null;

type SelectQuery = ReturnType<ReturnType<SupabaseClient["from"]>["select"]>;

export function readRows<T>(
  client: SupabaseClient, table: string, columns: string,
  filter?: (query: SelectQuery) => SelectQuery,
): Promise<T[]>;
