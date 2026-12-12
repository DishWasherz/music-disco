import type { SupabaseClient } from "@supabase/supabase-js";

export function saveDeezerTracklist(
  client: SupabaseClient,
  releaseId: string,
  catalogue: { id: number; title: string; artist?: { name: string } | null; preview?: string | null }[],
  options?: { cited?: (title: string) => boolean; compilation?: boolean },
): Promise<{ added: number; updated: number }>;
