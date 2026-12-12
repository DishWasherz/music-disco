import { supabase } from "../supabase";
import { navigate } from "../router";
import { isMonthlyRoundupMention } from "../crate-rules.mjs";
import type { Entry, Mention, Release } from "../types";

type RoundupAlbum = Pick<Release, "id" | "artist" | "title" | "cover_url" | "genre" | "created_at"> & {
  entries?: Pick<Entry, "status">[];
  mentions?: Pick<Mention, "source" | "kind" | "dossier_id">[];
};

type RoundupMention = Pick<Mention, "context" | "summary"> & { release: RoundupAlbum | null };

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

export function roundupAlbums(roundup: Roundup) {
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
  card.append(covers, node("span", "sticker qobuz", "Qobuz"),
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
    .select("id, title, url, published_on, mentions(context, summary, release:releases(id, artist, title, cover_url, genre, created_at, entries(status), mentions(source, kind, dossier_id)))")
    .eq("id", id).eq("type", "roundup").eq("mentions.source", "qobuz").single()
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
  const albums = roundupAlbums(roundup);
  header.append(back, node("h1", "roundup-heading", roundup.title),
    node("p", "roundup-count", `${albums.length} ${albums.length === 1 ? "album" : "albums"}`));
  if (roundup.url?.startsWith("https://www.qobuz.com/")) {
    const link = node("a", "mention-link", "Read the Qobuz roundup");
    link.href = roundup.url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    header.append(link);
  }

  const list = node("ul", "roundup-albums");
  for (const { release, summary } of albums) {
    const row = node("li", "roundup-album");
    const info = node("div", "roundup-album-info");
    info.append(node("strong", "roundup-album-title", release.title), node("p", "card-artist", release.artist));
    if (release.genre) info.append(node("span", "roundup-genre", release.genre));
    if (summary) info.append(node("p", "roundup-summary", summary));

    const button = node("button", "roundup-pull", "Pull into the Crate");
    button.type = "button";
    const status = node("p", "roundup-status");
    status.setAttribute("role", "status");
    const decided = release.entries?.find(({ status }) => status !== "new" && status !== "later");
    const inCrate = release.entries?.length && release.mentions?.some((mention) => !isMonthlyRoundupMention(mention));
    if (decided || inCrate) {
      button.disabled = true;
      button.textContent = decided?.status === "on_deck" ? "On Deck"
        : decided?.status === "kept" ? "Kept" : decided ? "Already reviewed" : "In the Crate";
    }
    button.addEventListener("click", async () => {
      button.disabled = true;
      status.textContent = "";
      try {
        const { data: result, error: pullError } = await supabase.rpc("pull_roundup_album", {
          target_dossier: roundup.id,
          target_release: release.id,
        });
        if (pullError) throw pullError;
        button.textContent = result === "already_decided" ? "Already reviewed" : "In the Crate";
        if (result !== "already_decided") status.textContent = "Added to the Crate.";
      } catch {
        button.disabled = false;
        status.textContent = "Couldn’t add this album. Try again.";
      }
    });
    info.append(button, status);
    row.append(cover(release.cover_url), info);
    list.append(row);
  }
  container.replaceChildren(header, list);
}
