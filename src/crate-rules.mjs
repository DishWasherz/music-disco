import { isYearEndListMention } from "./year-end-card.mjs";

const months = {
  janvier: "January", fevrier: "February", mars: "March", avril: "April",
  mai: "May", juin: "June", juillet: "July", aout: "August",
  septembre: "September", octobre: "October", novembre: "November", decembre: "December",
};

export function monthlyRoundupTitle(url) {
  try {
    const path = decodeURIComponent(new URL(url).pathname).normalize("NFD")
      .replace(/\p{M}/gu, "").toLowerCase();
    const match = path.match(/\/les-meilleurs-albums-(?:de-|d-?)([a-z]+)-(\d{4})\/?$/);
    const month = match && months[match[1]];
    return month ? `Qobuz: Best of ${month} ${match[2]}` : null;
  } catch {
    return null;
  }
}

export function isMonthlyRoundupMention(mention) {
  return mention.source === "qobuz" && mention.kind?.toLowerCase() === "roundup" && Boolean(mention.dossier_id);
}

export function crateBucket(mentions, cutoff, today) {
  const crateMentions = mentions.filter((mention) => !isYearEndListMention(mention));
  if (mentions.length && crateMentions.every(isMonthlyRoundupMention)) return null;
  const countsAsTelerama3T = crateMentions.length > 0 && crateMentions.every((mention) =>
    mention.source === "telerama" && mention.grade?.trim().toUpperCase() === "3T"
  );
  if (countsAsTelerama3T) return "backlog";

  const latest = crateMentions.reduce((date, mention) =>
    mention.published_on && mention.published_on > date ? mention.published_on : date, "");
  return latest >= cutoff && latest <= today ? "recent" : "backlog";
}
