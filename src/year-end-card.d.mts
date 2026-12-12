import type { Mention } from "./types";

export const YEAR_END_TITLE: string;
export const YEAR_END_DOSSIER_URL: string;
export function isYearEndListMention(mention: Pick<Mention, "source" | "dossier_id">): boolean;
export function yearEndListRank(context: string | null): number;
