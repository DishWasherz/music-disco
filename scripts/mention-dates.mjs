const MONTHS = [
  "janvier", "février", "mars", "avril", "mai", "juin",
  "juillet", "août", "septembre", "octobre", "novembre", "décembre",
];

export function asDate(value) {
  if (!value) return null;
  const iso = String(value).trim().match(/^(\d{4}-\d{2}-\d{2})(?:T|\s|$)/);
  if (iso) {
    const date = new Date(iso[1]);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === iso[1]
      ? iso[1] : null;
  }
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString().slice(0, 10) : null;
}

export function publicationDate(doc, url = "") {
  const values = doc ? [
    ...doc.querySelectorAll('meta[property="article:published_time"], meta[name="datePublished"], meta[itemprop="datePublished"]')
      .map((node) => node.getAttribute("content")),
    ...doc.querySelectorAll('script[type="application/ld+json"]')
      .flatMap((node) => [...node.text.matchAll(/"datePublished"\s*:\s*"([^"]+)"/g)].map((match) => match[1])),
    ...doc.querySelectorAll("article time, main time, time[itemprop='datePublished']")
      .map((node) => node.getAttribute("datetime") || node.text.trim()),
  ] : [];
  for (const value of values) {
    const french = value?.toLowerCase().match(/(?:^|\s)(\d{1,2})(?:er)?\s+([\p{L}]+)\s+(\d{4})/u);
    const month = french ? MONTHS.indexOf(french[2]) + 1 : 0;
    const date = month
      ? asDate(french[3] + "-" + String(month).padStart(2, "0") + "-" + french[1].padStart(2, "0"))
      : asDate(value);
    if (date) return date;
  }
  const path = url.match(/\/(\d{4})\/(\d{2})\/(\d{2})(?:\/|$)/);
  return path ? asDate(path.slice(1).join("-")) : null;
}
