/**
 * Year-end 2026 import. Runs read-only by default. Pass --apply to import.
 */
import { pathToFileURL } from "node:url";
import { parse } from "node-html-parser";
import { createClient } from "@supabase/supabase-js";
import { findMatchingRelease, readRows, releaseKey } from "../src/release-matching.mjs";
import { YEAR_END_DOSSIER_URL as QOBUZ_LIST, YEAR_END_TITLE } from "../src/year-end-card.mjs";
import { saveDeezerTracklist } from "../src/deezer-track-storage.mjs";
import { findDeezerAlbum, fetchDeezerTracklist } from "./deezer-tracklists.mjs";
import { classifyGenres, qobuzGenres } from "./genres.mjs";
import { publicationDate } from "./mention-dates.mjs";
import { bandcampAlbumLinks, publicUrl, qobuzAlbumCards, qobuzAlbumPage } from "./source-parsers.mjs";

const TODAY = new Date().toISOString().slice(0, 10);
const PAGE_HEADERS = { "User-Agent": "music-disco-collector/1.0" };
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const sourceId = "year_end_2026";

const list = (source, name, urls, albums = articlePicks) => ({ source, name, urls, albums });
const lists = [
  list("Bandcamp", "Bandcamp Best Albums", [
    "https://daily.bandcamp.com/best-of-2026/the-best-albums-of-2026",
  ], bandcampPicks),
  list("Bandcamp", "Bandcamp Other Notable Albums", [
    "https://daily.bandcamp.com/best-of-2026/other-notable-albums-of-2026",
  ], bandcampPicks),
  list("Rough Trade", "Rough Trade Albums of the Year", [
    "https://blog.roughtrade.com/albums-of-the-year-2026/",
    "https://www.roughtrade.com/gb/albums-of-the-year-2026",
  ]),
  list("The Line of Best Fit", "The Line of Best Fit ranking", [
    "https://www.thelineofbestfit.com/features/listomania/the-best-albums-of-2026",
    "https://www.thelineofbestfit.com/features/listomania/best-albums-of-2026",
    "https://www.thelineofbestfit.com/features/listomania/best-albums-2026",
  ]),
  list("The Line of Best Fit", "The Line of Best Fit staff picks", [
    "https://www.thelineofbestfit.com/features/listomania/underappreciated-albums-2026",
  ]),
  {
    ...list("Aquarium Drunkard", "Aquarium Drunkard year-end", []),
    discover: discoverAquariumList,
  },
  ...Array.from({ length: 4 }, (_, index) => {
    const part = index + 1;
    return list("New Bands for Old Heads", `New Bands for Old Heads part ${part}`, [
      `https://newbandsforoldheads.com/best-albums-for-old-heads-of-2026-part-${part}/`,
      `https://newbandsforoldheads.com/2026/12/best-albums-old-heads-2026-part-${part}/`,
    ]);
  }),
  list("Qobuz", "Qobuz Best of 2026", [QOBUZ_LIST], qobuzPicks),
];

function canonicalUrl(url) {
  const clean = new URL(url);
  clean.hash = "";
  clean.search = "";
  return clean.href.replace(/\/$/, "");
}

async function fetchPage(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(15000), headers: PAGE_HEADERS });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const original = new URL(url);
  const target = publicUrl(res.url || url, url, (host) => host === original.hostname);
  if (!target) throw new Error("Unrecognized page redirect");
  return { url: target.href, doc: parse(await res.text()) };
}

function articlePicks(doc) {
  const root = doc.querySelector(".s-entry-content, .article__body, .entry-content, .article-body, article, main");
  if (!root) return [];
  const picks = [];
  for (const card of root.querySelectorAll(".list-article, .bcweekly-article, .product-card, .album-item, .list-item")) {
    if (card.closest("[data-paywall], .members-only, .paywall")) continue;
    const artist = card.querySelector(".artist-name, .artists, .bcweekly-artist, .product-artist, .artist")?.text.trim();
    const title = card.querySelector(".album-title, .bcweekly-title, .product-title, .title")?.text.trim();
    if (artist && title) picks.push({ artist, title });
  }
  for (const heading of root.querySelectorAll("h2, h3, h4, li, p > strong")) {
    if (heading.closest("[data-paywall], .members-only, .paywall, nav, aside")) continue;
    const text = heading.text.trim().replace(/^\d+[.)]\s+/, "");
    const parts = text.length <= 180 && text.match(/^(.+?)\s+[–—-]\s+(.+)$/);
    if (parts) picks.push({ artist: parts[1].trim(), title: parts[2].trim() });
  }
  return picks;
}

function bandcampPicks(doc, url) {
  return bandcampAlbumLinks(doc, url).map(({ url: bandcampUrl, ...album }) => ({ ...album, bandcampUrl }));
}

async function qobuzPicks(doc, url, loadPage) {
  const albums = [];
  for (const card of qobuzAlbumCards(doc, url)) {
    if (card.artist && card.title) {
      albums.push(card);
      continue;
    }
    try {
      const { doc } = await loadPage(card.qobuzUrl);
      const album = qobuzAlbumPage(doc);
      if (album) albums.push({ ...album, qobuzUrl: card.qobuzUrl });
    } catch (error) {
      console.warn(`Qobuz album metadata unavailable for ${card.qobuzUrl}: ${error.message}`);
    }
  }
  return albums;
}

async function discoverAquariumList(loadPage) {
  const search = "https://aquariumdrunkard.com/?s=2026+year+in+review";
  const { doc } = await loadPage(search);
  return [...new Set(doc.querySelectorAll("a[href]").flatMap((anchor) => {
    const url = publicUrl(anchor.getAttribute("href"), search, (host) => host === "aquariumdrunkard.com");
    return url && /^\/(?:2026\/12|2027\/01)\/\d{2}\/[^/]*(?:2026[^/]*year-in-review|year-in-review[^/]*2026)\/?$/.test(url.pathname)
      ? [url.href] : [];
  }))];
}

async function readList(definition, loadPage, savedQobuz) {
  const failures = [];
  let urls = definition.urls;
  if (definition.discover) {
    try {
      urls = [...urls, ...await definition.discover(loadPage)];
      if (!urls.length) failures.push("No published year-end article found");
    } catch (error) {
      failures.push(error.message);
    }
  }
  for (const candidate of urls) {
    try {
      const { doc, url } = await loadPage(candidate);
      const pageTitle = doc.querySelector("h1")?.text || doc.querySelector("title")?.text || "";
      if (!/2026/.test(new URL(url).pathname) && !/2026/.test(pageTitle)) {
        throw new Error("Redirected away from the 2026 list");
      }
      const date = publicationDate(doc, url);
      if (date && date > TODAY) throw new Error("Publication date is in the future");
      const albums = await definition.albums(doc, url, loadPage);
      if (albums.length) return { url, date, albums, status: date ? "Published" : "Publication date unavailable" };
      failures.push("No album picks recognized");
    } catch (error) {
      failures.push(error.message);
    }
  }
  if (definition.source === "Qobuz" && savedQobuz.length) {
    return {
      url: QOBUZ_LIST, date: publicationDate(null, QOBUZ_LIST),
      albums: savedQobuz, status: `Saved clippings used (${failures.join(", ")})`,
    };
  }
  return { albums: [], status: failures.join(", ") };
}

async function albumMetadata(album, loadPage) {
  let qobuz = null;
  let genres = [];
  const qobuzUrl = publicUrl(album.qobuzUrl || "", QOBUZ_LIST, (host) => host === "www.qobuz.com")?.href;
  if (qobuzUrl && !album.fromSavedClipping) {
    try {
      const { doc } = await loadPage(qobuzUrl);
      qobuz = qobuzAlbumPage(doc);
      genres = qobuzGenres(doc);
    } catch { /* Deezer can provide album metadata when Qobuz is unavailable. */ }
  }
  if (classifyGenres(genres).droppedGenre) return classifyGenres(genres);
  if (album.fromSavedClipping) {
    return {
      ...classifyGenres([album.genre]), genreAvailable: Boolean(album.genre),
      deezerAlbumId: album.deezerAlbumId, cover: album.coverUrl, qobuzUrl,
    };
  }
  let bandcampTags = [];
  if (!genres.length && album.bandcampUrl) {
    try {
      const { doc } = await loadPage(album.bandcampUrl);
      bandcampTags = doc.querySelectorAll("a.tag[href*='/discover/']").map((tag) => tag.text.trim()).filter(Boolean);
      const classification = classifyGenres(bandcampTags);
      if (classification.droppedGenre) return classification;
    } catch { /* Deezer can still provide the genre. */ }
  }

  let deezerAlbumId = album.deezerAlbumId;
  let deezer = null;
  try {
    await pause(225);
    deezerAlbumId ||= await findDeezerAlbum(album.artist, album.title);
    if (deezerAlbumId) {
      const url = `https://api.deezer.com/album/${deezerAlbumId}`;
      const res = await fetch(url, { signal: AbortSignal.timeout(12000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      deezer = await res.json();
      if (deezer.error) throw new Error("No album metadata");
    }
  } catch (error) {
    console.warn(`Deezer metadata unavailable for ${album.artist} – ${album.title}: ${error.message}`);
  }
  if (!genres.length) genres = deezer?.genres?.data?.map((genre) => genre.name) || [];
  if (!genres.length) genres = bandcampTags;
  const classified = classifyGenres(genres);
  return {
    ...classified,
    genre: classified.genre || album.genre || null,
    genreAvailable: genres.length > 0,
    deezerAlbumId,
    cover: deezer?.cover_xl || deezer?.cover_big || qobuz?.cover || album.cover || null,
    qobuzUrl,
  };
}

async function readSavedQobuz(client) {
  const rows = await readRows(client, "mentions",
    "id, url, release:releases(id, artist, title, genre, cover_url, qobuz_url, deezer_album_id)",
    (query) => query.in("source", ["qobuz", "year_end"]).in("url", [QOBUZ_LIST, canonicalUrl(QOBUZ_LIST)]));
  return rows.flatMap(({ release }) => release ? [{
    artist: release.artist, title: release.title, genre: release.genre, coverUrl: release.cover_url,
    qobuzUrl: release.qobuz_url, deezerAlbumId: release.deezer_album_id, fromSavedClipping: true,
  }] : []);
}

export async function planYearEnd(client, definitions = lists, loadPage = fetchPage) {
  const savedQobuz = definitions.some((entry) => entry.source === "Qobuz") ? await readSavedQobuz(client) : [];
  const cachedPages = new Map();
  const load = (url) => {
    if (!cachedPages.has(url)) cachedPages.set(url, loadPage(url));
    return cachedPages.get(url);
  };
  const fetched = await Promise.all(definitions.map((definition) => readList(definition, load, savedQobuz)));
  const byAlbum = new Map();
  const report = [];
  for (const [index, definition] of definitions.entries()) {
    const result = fetched[index];
    const row = { source: definition.source, list: definition.name, found: 0, excluded: 0, eligible: 0, genreUnverified: 0, newClippings: 0,
      existingClippings: 0, reusedClippings: 0, status: result.status };
    report.push(row);
    const seen = new Set();
    for (const [position, album] of result.albums.entries()) {
      const key = releaseKey(album.artist, album.title);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      row.found++;
      if (!byAlbum.has(key)) byAlbum.set(key, { ...album, lists: [] });
      const item = byAlbum.get(key);
      if (!item.qobuzUrl && album.qobuzUrl) item.qobuzUrl = album.qobuzUrl;
      if (!item.bandcampUrl && album.bandcampUrl) item.bandcampUrl = album.bandcampUrl;
      item.lists.push({
        url: result.url, date: result.date, row,
        rank: album.fromSavedClipping ? null : position + 1,
      });
    }
  }

  const releases = await readRows(client, "releases", "id, artist, title, created_at, genre, deezer_album_id, entries(id, status)");
  const planned = [];
  const candidates = [...byAlbum.values()];
  for (let index = 0; index < candidates.length; index += 4) {
    const batch = await Promise.all(candidates.slice(index, index + 4).map(async (item) => ({
      item, metadata: await albumMetadata(item, load),
    })));
    for (const { item, metadata } of batch) {
      if (metadata.droppedGenre) {
        item.lists.forEach((entry) => entry.row.excluded++);
        continue;
      }
      const existing = await findMatchingRelease(client, metadata.deezerAlbumId, item.artist, item.title, releases);
      const mentions = existing ? await readRows(client, "mentions", "id, source, kind, url, dossier_id, context, published_on",
        (query) => query.eq("release_id", existing.id).in("source", ["year_end", "qobuz"])) : [];
      const annual = new Map(mentions.filter((row) => row.source === "year_end" && row.url)
        .map((row) => [canonicalUrl(row.url), row]));
      const legacy = new Map(mentions.filter((row) => row.source === "qobuz" && row.url &&
        canonicalUrl(row.url) === canonicalUrl(QOBUZ_LIST)).map((row) => [canonicalUrl(row.url), row]));
      const plannedUrls = new Set();
      const clippings = [];
      for (const entry of item.lists) {
        entry.row.eligible++;
        if (!metadata.genreAvailable && !existing?.genre) entry.row.genreUnverified++;
        const url = canonicalUrl(entry.url);
        const current = annual.get(url);
        if (current || plannedUrls.has(url)) entry.row.existingClippings++;
        else if (legacy.has(url)) entry.row.reusedClippings++;
        else entry.row.newClippings++;
        if (plannedUrls.has(url)) continue;
        plannedUrls.add(url);
        clippings.push({
          url: current?.url || entry.url, date: entry.date, name: entry.row.list, rank: entry.rank,
          current,
        });
      }
      planned.push({ ...item, ...metadata, existing, clippings });
    }
  }
  return { report, planned };
}

async function yearEndDossier(client) {
  const lookup = () => client.from("dossiers").select("id")
    .eq("type", "roundup").eq("url", QOBUZ_LIST).maybeSingle();
  const { data: existing, error: readError } = await lookup();
  if (readError) throw readError;
  if (existing) return existing.id;

  const { data, error } = await client.from("dossiers").insert({
    type: "roundup", title: YEAR_END_TITLE, url: QOBUZ_LIST, published_on: TODAY,
  }).select("id").single();
  if (error?.code === "23505") {
    const { data: found, error: lookupError } = await lookup();
    if (lookupError) throw lookupError;
    if (found) return found.id;
  }
  if (error) throw error;
  return data.id;
}

export async function applyYearEnd(client, planned) {
  if (!planned.length) return;
  const dossierId = await yearEndDossier(client);
  for (const item of planned) {
    let releaseId = item.existing?.id;
    if (!releaseId) {
      const { data, error } = await client.from("releases").insert({
        artist: item.artist, title: item.title, cover_url: item.cover, genre: item.genre,
        deezer_album_id: item.deezerAlbumId || null, qobuz_url: item.qobuzUrl || null,
      }).select("id").single();
      if (error) throw error;
      releaseId = data.id;
    }

    if (item.deezerAlbumId && !item.existing?.entries?.length) {
      try {
        const tracks = await fetchDeezerTracklist(item.deezerAlbumId);
        if (tracks) await saveDeezerTracklist(client, releaseId, tracks);
      } catch (error) {
        console.warn(`Tracks unavailable for ${item.artist} – ${item.title}: ${error.message}`);
      }
    }

    for (const clipping of item.clippings) {
      const current = clipping.current;
      const context = clipping.rank ? `year-end-rank:${clipping.rank}` : current?.context;
      const publishedOn = clipping.date || current?.published_on || null;
      if (current?.dossier_id === dossierId && current.kind === clipping.name && (current.context ?? null) === (context ?? null) &&
        current.published_on === publishedOn) continue;

      const { error } = await client.from("mentions").upsert({
        release_id: releaseId, dossier_id: dossierId, source: "year_end", kind: clipping.name,
        url: clipping.url, published_on: publishedOn, ...(context ? { context } : {}),
      }, { onConflict: "release_id,source,url" });
      if (error) throw error;
    }
  }
  if (planned.length) {
    const { error } = await client.from("sources").update({
      last_checked_at: new Date().toISOString(), last_error: null,
    }).eq("id", sourceId);
    if (error) throw error;
  }
}

function printReport({ report, planned }, apply) {
  const fields = ["found", "excluded", "eligible", "genreUnverified", "newClippings", "existingClippings", "reusedClippings"];
  const rollup = new Map();
  for (const row of report) {
    if (!rollup.has(row.source)) {
      rollup.set(row.source, { source: row.source, ...Object.fromEntries(fields.map((field) => [field, 0])) });
    }
    const totals = rollup.get(row.source);
    for (const field of fields) totals[field] += row[field];
  }
  console.log(apply ? "Year-end 2026 import plan" : "Year-end 2026 dry run (read-only)");
  console.log("Counts by source (list appearances)");
  console.table([...rollup.values()]);
  console.log("Counts by list");
  console.table(report);
  console.log(JSON.stringify({
    albumsOnYearEndCard: planned.length,
    alreadyInApp: planned.filter((item) => item.existing).length,
    newToApp: planned.filter((item) => !item.existing).length,
  }));
}

async function main() {
  const args = process.argv.slice(2);
  if (args.some((arg) => !["--dry-run", "--apply"].includes(arg)) || args.length > 1) {
    throw new Error("Use --dry-run or --apply.");
  }
  const apply = args[0] === "--apply";
  const client = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
  const { data: source, error } = await client.from("sources").select("enabled").eq("id", sourceId).single();
  if (error) throw error;
  const result = await planYearEnd(client);
  printReport(result, apply);
  if (apply && source.enabled) {
    await applyYearEnd(client, result.planned);
    console.log("Year-end import finished.");
  } else if (apply) {
    console.log("Year-end 2026 is switched off in Sources. No changes were made.");
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message || error);
    process.exitCode = 1;
  });
}
