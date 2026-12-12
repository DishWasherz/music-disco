import { supabase } from "../supabase";
import { navigate } from "../router";
import { isMonthlyRoundupMention } from "../crate-rules.mjs";
import { YEAR_END_DOSSIER_URL, isYearEndListMention, yearEndListRank } from "../year-end-card.mjs";
import type { Entry, Mention, Release } from "../types";

type RoundupAlbum = Pick<Release, "id" | "artist" | "title" | "cover_url" | "genre" | "created_at"> & {
  entries?: Pick<Entry, "status">[];
  mentions?: Pick<Mention, "source" | "kind" | "dossier_id">[];
};

type RoundupMention = Pick<Mention, "context" | "summary" | "source" | "kind" | "url"> & {
  release: RoundupAlbum | null;
};
type AlbumRow = { release: RoundupAlbum; summary?: string | null; clippings?: RoundupMention[] };

export interface Roundup {
  id: string;
  title: string;
  published_on: string | null;
  url: string | null;
  mentions: RoundupMention[];
}

function node<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string) {
  const element = document.createElement(tag);
  element.className = className;
  if (text) element.textContent = text;
  return element;
}

function cover(url: string | null) {
  if (!url) return node("span", "roundup-cover no-cover");
  const image = node("img", "roundup-cover");
  image.alt = "";
  image.loading = "lazy";
  image.src = url;
  return image;
}

export function isYearEndRoundup(roundup: Roundup) {
  return roundup.url === YEAR_END_DOSSIER_URL;
}

function yearEndAlbums(roundup: Roundup): AlbumRow[] {
  const groups = new Map<string, { release: RoundupAlbum; clippings: RoundupMention[] }>();
  for (const mention of roundup.mentions) {
    if (!mention.release || mention.source !== "year_end") continue;
    const { release } = mention;
    const group = groups.get(release.id) ?? { release, clippings: [] };
    group.clippings.push(mention);
    groups.set(release.id, group);
  }

  const best = (clippings: RoundupMention[]) => Math.min(...clippings.map(({ context }) => yearEndListRank(context)));
  return [...groups.values()].sort((a, b) => b.clippings.length - a.clippings.length ||
    best(a.clippings) - best(b.clippings) ||
    a.release.artist.localeCompare(b.release.artist) || a.release.title.localeCompare(b.release.title) ||
    a.release.id.localeCompare(b.release.id));
}

export function roundupAlbums(roundup: Roundup): AlbumRow[] {
  if (isYearEndRoundup(roundup)) return yearEndAlbums(roundup);
  const rank = ({ context }: RoundupMention) =>
    Number(context?.match(/^roundup-position:(\d+)$/)?.[1]) || Number.POSITIVE_INFINITY;
  return roundup.mentions
    .filter((mention): mention is RoundupMention & { release: RoundupAlbum } => mention.release !== null)
    .toSorted((a, b) => rank(a) - rank(b)
      || a.release.created_at.localeCompare(b.release.created_at)
      || a.release.title.localeCompare(b.release.title));
}

export function renderRoundupCard(roundup: Roundup) {
  const albums = roundupAlbums(roundup);
  const card = node("button", "crate-card roundup-card");
  card.type = "button";
  const covers = node("span", "roundup-covers");
  for (const { release } of albums.slice(0, 4)) covers.append(cover(release.cover_url));
  for (let count = albums.length; count < 4; count++) covers.append(cover(null));
  const yearEnd = isYearEndRoundup(roundup);
  card.append(covers, node("span", `sticker ${yearEnd ? "year_end" : "qobuz"}`, yearEnd ? "Year-end" : "Qobuz"),
    node("span", "card-title", roundup.title),
    node("span", "roundup-count", `${albums.length} ${albums.length === 1 ? "album" : "albums"}`));
  card.addEventListener("click", () => navigate(`/roundup/${roundup.id}`));
  return card;
}

export async function renderRoundup(container: HTMLElement, id: string) {
  const loading = node("p", "loading", "Loading roundup…");
  container.replaceChildren(loading);
  window.scrollTo(0, 0);
  const { data, error } = await supabase.from("dossiers")
    .select("id, title, url, published_on, mentions(context, summary, source, kind, url, release:releases(id, artist, title, cover_url, genre, created_at, entries(status), mentions(source, kind, dossier_id)))")
    .eq("id", id).eq("type", "roundup").in("mentions.source", ["qobuz", "year_end"]).single()
    .overrideTypes<Roundup, { merge: false }>();
  if (!loading.isConnected) return;

  const back = node("button", "back-btn", "← Back to Crate");
  back.type = "button";
  back.addEventListener("click", () => navigate("/crate"));
  if (error || !data) {
    container.replaceChildren(back, node("p", "error", "Couldn’t load this roundup."));
    return;
  }

  const roundup = data;
  const header = node("header", "screen-header crate-header");
  const yearEnd = isYearEndRoundup(roundup);
  const albums = roundupAlbums(roundup);
  header.append(back, node("h1", "roundup-heading", roundup.title),
    node("p", "roundup-count", `${albums.length} ${albums.length === 1 ? "album" : "albums"}`));
  if (!yearEnd && roundup.url?.startsWith("https://www.qobuz.com/")) {
    const link = node("a", "mention-link", "Read the Qobuz roundup");
    link.href = roundup.url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    header.append(link);
  }

  const list = node("ul", "roundup-albums");
  for (const { release, summary, clippings } of albums) {
    const row = node("li", "roundup-album");
    const info = node("div", "roundup-album-info");
    info.append(node("strong", "roundup-album-title", release.title), node("p", "card-artist", release.artist));
    if (release.genre || yearEnd) {
      info.append(node("span", "roundup-genre", release.genre || "Genre unavailable"));
    }
    if (summary) info.append(node("p", "roundup-summary", summary));
    if (clippings?.length) {
      const badges = node("div", "roundup-list-stickers");
      for (const clipping of clippings) {
        const name = clipping.kind || "Year-end list";
        badges.append(node("span", "sticker roundup-list-sticker", name));
      }
      info.append(badges);
    }

    const button = node("button", "roundup-pull", "Pull into the Crate");
    button.type = "button";
    const status = node("p", "roundup-status");
    status.setAttribute("role", "status");
    const states = release.entries?.map(({ status }) => status) || [];
    const decision = (["kept", "on_deck", "let_go", "not_for_me"] as const).find((state) => states.includes(state));
    const inCrate = states.length && (!release.mentions?.length || release.mentions.some((mention) =>
      !isMonthlyRoundupMention(mention) && !isYearEndListMention(mention)));
    const decisionLabel = (label: string) => {
      if (label === "kept") return "Kept";
      if (label === "on_deck") return yearEnd ? "On deck" : "On Deck";
      return "Already reviewed";
    };
    const initialLabel = decision ? decisionLabel(decision) : inCrate ? "In the Crate" : "";
    const tag = (text: string) => node("span", "roundup-album-tag", text);
    if (initialLabel && yearEnd) {
      info.append(tag(initialLabel));
    } else {
      if (initialLabel) {
        button.disabled = true;
        button.textContent = initialLabel;
      }
      button.addEventListener("click", async () => {
        button.disabled = true;
        status.textContent = "";
        try {
          const { data: result, error: pullError } = await supabase.rpc(
            yearEnd ? "pull_year_end_album" : "pull_roundup_album",
            { target_dossier: roundup.id, target_release: release.id },
          );
          if (pullError) throw pullError;
          const inCrate = result === "pulled" || result === "already_in_crate";
          const label = inCrate ? "In the Crate" : decisionLabel(result);
          if (yearEnd) button.replaceWith(tag(label));
          else button.textContent = label;
          if (result === "pulled") status.textContent = "Added to the Crate.";
        } catch {
          button.disabled = false;
          status.textContent = "Couldn’t add this album. Try again.";
        }
      });
      info.append(button);
    }
    info.append(status);
    row.append(cover(release.cover_url), info);
    list.append(row);
  }
  container.replaceChildren(header, list);
}
