export const YEAR_END_TITLE = "Year-end 2026";
export const YEAR_END_DOSSIER_URL = "https://www.qobuz.com/fr-fr/magazine/story/2026/12/10/les-meilleurs-albums-de-lannee-2026/";

export function isYearEndListMention(mention) {
  return mention.source === "year_end" && Boolean(mention.dossier_id);
}

export function yearEndListRank(context) {
  const match = context?.match(/^year-end-rank:([1-9]\d*)$/);
  return match ? Number(match[1]) : Number.POSITIVE_INFINITY;
}
