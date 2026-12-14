import { asDate, publicationDate } from "./mention-dates.mjs";
import { releaseKey } from "../src/release-matching.mjs";

const QOBUZ_HOST = "www.qobuz.com";

export function publicUrl(href, base, allowHost) {
  try {
    const url = new URL(href || "", base);
    if (!href || url.protocol !== "https:" || url.username || url.password || !allowHost(url.hostname)) return null;
    url.hash = "";
    return url;
  } catch {
    return null;
  }
}

export function postUrls(doc, base, host, pathPattern) {
  return [...new Set(doc.querySelectorAll("a[href]").flatMap((anchor) => {
    const url = publicUrl(anchor.getAttribute("href"), base, (value) => value === host);
    return url && pathPattern.test(url.pathname) ? [url.origin + url.pathname] : [];
  }))];
}

export function teleramaCover(doc, reviewUrl, release) {
  const identity = releaseKey(release.artist, release.title);
  if (!identity) return null;
  const headline = doc.querySelector("h1.article__page-title")?.text.trim();
  const quotedAlbum = headline?.match(/^(?:“([^”]+)”|«([^»]+)»|"([^"]+)")/)?.slice(1).find(Boolean);
  for (const sheet of doc.querySelectorAll(".sheet__info-content")) {
    const details = new Map(sheet.querySelectorAll(".sheet__info-item").map((item) => [
      item.querySelector(".sheet__info-item-label")?.text.trim(),
      item.querySelector(".sheet__info-item-value")?.text.trim(),
    ]));
    const artist = details.get("Auteur");
    const title = details.get("Titre");
    if (!artist || !title || ![title, quotedAlbum].some((name) =>
      name && releaseKey(artist, name) === identity)) continue;
    const image = sheet.querySelector("img.sheet__info-img--disc");
    const url = publicUrl(image?.getAttribute("src"), reviewUrl, (host) => host === "focus.telerama.fr");
    if (url && !/placeholder|default|no[-_]?image/i.test(url.pathname)) return url.href;
  }
  return null;
}

export function qobuzAlbumPage(doc) {
  if (!doc) return null;
  for (const script of doc.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      const value = JSON.parse(script.text);
      for (const entry of (Array.isArray(value) ? value : value["@graph"] || [value])) {
        if (![entry["@type"]].flat().includes("MusicAlbum")) continue;
        const artist = [entry.byArtist].flat().map((item) => item?.name || (typeof item === "string" ? item : "")).filter(Boolean).join(", ");
        if (artist && entry.name) return { artist, title: entry.name, cover: [entry.image].flat()[0]?.url || [entry.image].flat()[0] || null };
      }
    } catch { /* Try visible album metadata. */ }
  }

  const title = doc.querySelector("h1.album__title, h1.album-title, [itemprop='name'] h1, main h1")?.text.trim();
  const artist = doc.querySelector(".album__artist, .album-artist, [class*='album__artist'], [itemprop='byArtist']")?.text.trim();
  const cover = doc.querySelector('meta[property="og:image"]')?.getAttribute("content") || null;
  return artist && title ? { artist, title, cover } : null;
}

export function qobuzAlbumCards(doc, articleUrl) {
  const albums = new Map();
  for (const link of doc.querySelectorAll("a[href*='/album/']")) {
    const url = publicUrl(link.getAttribute("href"), articleUrl, (host) => host === QOBUZ_HOST);
    const id = url?.pathname.match(/^\/[a-z]{2}-[a-z]{2}\/album\/[^/]+\/([^/]+)\/?$/i)?.[1];
    if (!id) continue;

    const card = link.closest("[class*='card'], [class*='album'], [class*='item']") || link.parentNode;
    const artist = card?.querySelector("[class*='artist'], [class*='subtitle']")?.text.trim();
    const title = card?.querySelector("[class*='title']:not([class*='artist']):not([class*='subtitle'])")?.text.trim();
    const album = { qobuzUrl: url.origin + url.pathname, artist: artist || "", title: title || "" };
    if (!albums.has(id) || (artist && title)) albums.set(id, album);
  }
  return [...albums.values()];
}

const bandcampHost = (host) => host === "bandcamp.com" || host.endsWith(".bandcamp.com");

export function bandcampAlbumLinks(doc, articleUrl) {
  const linked = new Map();
  const article = doc.querySelector(".article-body, .article-content, main article, article") || doc;
  for (const heading of article.querySelectorAll("h2, h3, h4")) {
    for (const anchor of heading.querySelectorAll("a[href*='/album/']")) {
      const url = publicUrl(anchor.getAttribute("href"), articleUrl, bandcampHost);
      if (!url || !url.pathname.startsWith("/album/")) continue;
      const title = anchor.text.trim();
      const artist = heading.text.trim().replace(title, "").replace(/^[\s:–—-]+|[\s:–—-]+$/g, "");
      linked.set(url.origin + url.pathname, { url: url.origin + url.pathname, artist, title });
    }
  }

  for (const anchor of article.querySelectorAll("iframe a[href*='/album/'], a[data-album-id][href*='/album/'], p > em > a[href*='/album/']")) {
    const url = publicUrl(anchor.getAttribute("href"), articleUrl, bandcampHost);
    if (url && !linked.has(url.origin + url.pathname)) linked.set(url.origin + url.pathname, { url: url.origin + url.pathname });
  }
  if (!linked.size) {
    for (const anchor of article.querySelectorAll("a[href*='/album/']")) {
      const url = publicUrl(anchor.getAttribute("href"), articleUrl, bandcampHost);
      if (url) linked.set(url.origin + url.pathname, { url: url.origin + url.pathname });
    }
  }
  return [...linked.values()];
}

export function bandcampAlbumPage(doc, embed) {
  const label = doc.querySelector('meta[property="og:title"]')?.getAttribute("content") || doc.querySelector("title")?.text || "";
  const parts = label.trim().split(/\s+\|\s+/);
  const title = doc.querySelector("h2.trackTitle")?.text.trim() || parts[0];
  const artist = doc.querySelector("#name-section h3 a")?.text.trim() || parts[1];
  return { artist: artist || embed.artist || "", title: title || embed.title || "" };
}

export function roughTradePicks(doc, articleUrl) {
  const results = [];
  for (const heading of doc.querySelectorAll(".s-entry-content h2, .s-entry-content h3, article h2, article h3")) {
    const artist = heading.querySelector("a[href*='/artist/']")?.text.trim();
    const title = heading.querySelector("a[href*='/product/']")?.text.trim();
    if (artist && title) results.push({ artist, title, source: "rough_trade", kind: "Album of the Month", articleUrl, date: publicationDate(doc, articleUrl) });
  }
  return results;
}

export function tinyDeskConcerts(doc, seriesUrl) {
  return doc.querySelectorAll("h2.title a[href], h3.title a[href]").flatMap((anchor) => {
    const url = publicUrl(anchor.getAttribute("href"), seriesUrl, (host) => host === "www.npr.org");
    if (!url || !/tiny-desk(?:-(?:concert|home|from-home))?\/?$/i.test(url.pathname)) return [];
    const artist = anchor.text.trim().replace(/\s*:\s*Tiny Desk.*$/i, "").trim();
    const articleUrl = url.origin + url.pathname;
    const date = publicationDate(null, articleUrl);
    return artist && date ? [{ artist, source: "tiny_desk", kind: "Tiny Desk Concert", articleUrl, date }] : [];
  });
}

export function latestStudioRelease(albums, today = new Date().toISOString().slice(0, 10)) {
  return albums.filter((entry) => ["album", "ep"].includes(entry.record_type?.toLowerCase()) &&
    entry.title && entry.id && asDate(entry.release_date) && asDate(entry.release_date) <= today)
    .sort((a, b) => Number(a.record_type.toLowerCase() !== "album") - Number(b.record_type.toLowerCase() !== "album") ||
      asDate(b.release_date).localeCompare(asDate(a.release_date)))[0] || null;
}

export function reviewText(doc, artist, title) {
  const article = doc.querySelector(".s-entry-content, .article-body, .article__body, .entry-content, article, main");
  if (!article || article.querySelector("[data-paywall], .members-only, .paywall")) return null;
  const paragraphs = article.querySelectorAll("p").map((p) => p.text.trim()).filter((text) => text.length > 35);
  const key = releaseKey(artist, title);
  const heading = article.querySelectorAll("h2,h3,h4").find((node) => {
    const album = node.querySelector("a[href*='/album/']")?.text.trim();
    return album && releaseKey(artist, album) === key;
  });
  const excerpt = [];
  for (let next = heading?.nextElementSibling; next && !/^h[1-6]$/i.test(next.rawTagName || ""); next = next.nextElementSibling) {
    if (next.rawTagName === "p") excerpt.push(next.text.trim());
  }
  const normalizedTitle = title.toLowerCase();
  const matching = new Set(paragraphs.flatMap((p, index) => p.toLowerCase().includes(normalizedTitle)
    ? [paragraphs[index - 1], p, paragraphs[index + 1]].filter(Boolean) : []));
  return (excerpt.length ? excerpt : matching.size ? [...matching] : paragraphs).join("\n\n").slice(0, 2600) || null;
}

export function tsfEpisodes(doc, programmeUrl) {
  return doc.querySelectorAll(".last-episodes article.is-episode").flatMap((card) => {
    const url = publicUrl(card.querySelector("a[href]")?.getAttribute("href"), programmeUrl, (host) => host === "www.tsfjazz.com");
    const date = asDate(card.querySelector("time")?.getAttribute("datetime")?.split("/")[0]);
    return url && date ? [{ articleUrl: url.href, date }] : [];
  });
}

export function tsfAlbumCandidates(doc) {
  const episode = doc.querySelector("article.is-episode.as-full");
  if (!episode) return [];
  const heading = episode.querySelector("h1")?.text.trim() || "";
  const split = heading.match(/^(.+?)\s+(at\s+.+?)(?:\s*[-–—]\s*\d{4}|\s+\d{2}['’])?$/i);
  const candidates = split
    ? [{ artist: split[1], title: split[2].replace(/^at\s+/i, "At ") }]
    : [];
  for (const paragraph of episode.querySelectorAll(".is-field-text p")) {
    const caption = paragraph.querySelector("em > strong");
    if (!caption || !paragraph.structuredText.trim().startsWith(caption.text.trim())) continue;
    const match = caption.text.trim().match(/^(.+?),\s+(Live\b.+?)\s*(?:\([^()]*\))?$/i);
    if (match) candidates.push({ artist: match[1], title: match[2] });
  }
  return candidates;
}
