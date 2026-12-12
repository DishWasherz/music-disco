import type { Mention } from "./types";

export function monthlyRoundupTitle(url: string): string | null;
export function isMonthlyRoundupMention(mention: Pick<Mention, "source" | "kind" | "dossier_id">): boolean;
export function crateBucket(mentions: Mention[], cutoff: string, today: string): "recent" | "backlog" | null;
