import { createHash } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { readRows, releaseKey } from "../src/release-matching.mjs";

const client = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
const missing = await readRows(client, "releases",
  "id, artist, title, deezer_album_id, mentions!inner(source, url)",
  (query) => query.eq("mentions.source", "telerama").or("cover_url.is.null,cover_url.eq."));
const order = (id) => createHash("md5").update(id).digest("hex");
missing.sort((a, b) => order(a.id).localeCompare(order(b.id)));
const sample = [
  ...missing.filter((album) => album.deezer_album_id).slice(0, 4),
  ...missing.filter((album) => !album.deezer_album_id).slice(0, 6),
];

async function probe(path) {
  try {
    const response = await fetch(new URL(path, "https://api.deezer.com"), { signal: AbortSignal.timeout(10000) });
    if (!response.ok) return { error: `HTTP ${response.status}` };
    const data = await response.json();
    if (data.error) return { error: `Deezer ${data.error.code}: ${data.error.message}` };
    return data;
  } catch (error) {
    return { error: error.message };
  }
}

function describe(album) {
  if (!album || album.error) return album;
  return { id: album.id, artist: album.artist?.name, title: album.title,
    cover: Boolean(album.cover_xl || album.cover_big || album.cover) };
}

function summarize(result, key) {
  if (result.error) return result;
  const rows = result.data || [];
  const matches = rows.filter((item) => key && releaseKey(item.artist?.name || "", item.title || "") === key);
  return { count: rows.length, matches: matches.map(describe), first: rows.slice(0, 4).map(describe) };
}

console.log(JSON.stringify({ missingTelerama: missing.length, sampleSize: sample.length }));
for (const album of sample) {
  const { artist, title } = album;
  const key = releaseKey(artist, title);
  const strict = await probe(`/search/album?q=${encodeURIComponent(`artist:"${artist}" album:"${title}"`)}&limit=10`);
  const broad = await probe(`/search/album?q=${encodeURIComponent(`${artist} ${title}`)}&limit=20`);
  const linked = album.deezer_album_id ? await probe(`/album/${album.deezer_album_id}`) : null;
  console.log(JSON.stringify({ artist, title, article: album.mentions.find((mention) => mention.url)?.url,
    linked: describe(linked), strict: summarize(strict, key), broad: summarize(broad, key) }));
}
