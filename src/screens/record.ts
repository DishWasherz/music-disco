import { renderGenreTag } from "../genre-tag";
import { deckListTrack, catalogSearchUrl } from "../deck-list-import";
import { addAlbumSearchCopy } from "../album-search-copy";
import { escapeMarkup } from "../escape-markup";
import { renderFullTracklist } from "../full-tracklist";
import { previewQueue, tracksToTry, uniqueAlbumTracks } from "../album-tracks";
import { supabase } from "../supabase";
import { getActiveTab, getCurrentPath, navigate } from "../router";
import { returnToCrate } from "../crate-navigation";
import { saveAlbumDecision, showDecisionUndo } from "../album-decisions";
import { renderCrate } from "./crate";
import { renderOnDeck } from "./ondeck";
import * as player from "../player";
import { bindPreviewButton, updatePreviewButtons } from "../preview-controls";
import { renderDigDeeper } from "../digdeeper";
import { SOURCES_BY_ID } from "../sources";
import type { Release, Track, Mention, Entry, Note } from "../types";

const DEFAULT_TAGS = ["Intrigued", "Love at first listen", "For the evening", "Not now"];

function safeHttpUrl(value: string | null) {
  try {
    const url = new URL(value ?? "");
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
}

function dedupeMentions(mentions: Mention[]): Mention[] {
  const seen = new Set<string>();
  return mentions.filter((m) => {
    const key = `${m.source}:${m.url || m.recommended_by || ""}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export async function renderRecord(container: HTMLElement, releaseId: string) {
  container.innerHTML = '<p class="loading">Loading...</p>';

  const [
    { data: release },
    { data: tracks },
    { data: mentions },
    { data: entry },
    { data: notes },
  ] = await Promise.all([
    supabase.from("releases").select("*").eq("id", releaseId).single(),
    supabase.from("tracks").select("*").eq("release_id", releaseId).order("position"),
    supabase.from("mentions").select("*").eq("release_id", releaseId),
    supabase.from("entries").select("*").eq("release_id", releaseId).maybeSingle(),
    supabase.from("notes").select("*").eq("release_id", releaseId).order("created_at", { ascending: false }),
  ]);

  if (!release) {
    container.innerHTML = '<p class="error">Album not found.</p>';
    return;
  }

  const r = release as Release;
  const rawMentions = (mentions || []) as Mention[];
  const listedTrack = deckListTrack(rawMentions);
  const trackList = uniqueAlbumTracks((tracks || []) as Track[], listedTrack?.id);
  const suggestions = tracksToTry(trackList, listedTrack?.id, rawMentions.some((mention) => mention.source === "nova"));
  const queue = previewQueue(trackList);
  const mentionList = dedupeMentions(rawMentions);
  const e = entry as Entry | null;

  const noteList = (notes || []) as Note[];

  const selectedTags = new Set<string>(e?.impressions || []);

  const savedNotesHTML = noteList.map((n) => {
    const date = new Date(n.created_at).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
    return `<div class="saved-note"><p class="saved-note-body note-body">${escapeMarkup(n.body)}</p><span class="saved-note-date">${date}</span></div>`;
  }).join("");

  const mentionsHTML = mentionList.length
    ? `<section class="record-section">
        <h3>What the press says</h3>
        ${mentionList.map((m) => {
          const label = m.source === "telerama"
            ? `Telerama ${m.grade || ""}`
            : m.source === "qobuz"
              ? m.kind || "Qobuz"
              : m.source === "manual" ? m.recommended_by || "Reco"
                : m.source === "bandcamp" ? "Bandcamp Daily" : SOURCES_BY_ID.get(m.source)?.label || m.kind || "Review";
          const summary = m.summary || (m.source === "telerama" ? `Rated ${m.grade || "recommended"} by Telerama.` : "");
          const link = safeHttpUrl(m.url);
          const isConcert = m.source === "tiny_desk" && link && new URL(link).hostname === "www.npr.org";
          return `
            <div class="mention">
              <span class="sticker ${escapeMarkup(m.source)}">${escapeMarkup(label)}</span>
              ${summary ? `<p class="mention-summary">${escapeMarkup(summary)}</p>` : ""}
              ${link ? `<a href="${escapeMarkup(link)}" target="_blank" rel="noopener noreferrer" class="mention-link${isConcert ? " concert-link" : ""}">${isConcert ? "Watch on NPR" : "Read article"}</a>` : ""}
            </div>`;
        }).join("")}
      </section>`
    : "";

  const tracksHTML = trackList.length
    ? `<section class="record-section">
        <h3>Tracks to try</h3>
        ${queue.length ? '<button class="play-all-btn" id="record-play-all">Play all previews</button>' : ""}
        <ul class="track-list" id="track-list">
          ${suggestions.map((t) => `
            <li class="track-item" data-track-id="${t.id}">
              <button class="track-play preview-toggle" data-track-id="${t.id}" data-deezer-id="${t.deezer_track_id || ""}" ${!t.deezer_track_id ? "disabled" : ""}><span class="preview-icon" aria-hidden="true"></span></button>
              <span class="track-title">${escapeMarkup(t.title)}</span>
              ${t.id === listedTrack?.id ? '<span class="cited-badge">from your list</span>' : t.cited_in_review ? '<span class="cited-badge">cited</span>' : ""}
            </li>
          `).join("")}
        </ul>
        ${renderFullTracklist(trackList)}
      </section>`
    : "";

  container.innerHTML = `
    <button class="back-btn" id="back-btn">&larr; Back</button>
    <div class="record-cover">
      ${r.cover_url ? `<img src="${r.cover_url}" alt="${escapeMarkup(r.artist)} - ${escapeMarkup(r.title)}" />` : '<div class="no-cover large"></div>'}
    </div>
    <h2 class="record-artist">${escapeMarkup(r.artist)}</h2>
    <h1 class="record-title">${escapeMarkup(r.title)}</h1>
    ${renderGenreTag(r.genre)}
    <div class="album-listening">
      ${r.qobuz_url ? `<a href="${r.qobuz_url}" target="_blank" rel="noopener" class="open-link">Open in Qobuz</a>` : ""}
    </div>
    ${listedTrack?.notFound && !r.deezer_album_id ? `<p class="deck-catalog-status">Album not found · <a href="${catalogSearchUrl(r)}" target="_blank" rel="noopener">Search Qobuz</a></p>` : ""}
    ${tracksHTML}
    ${mentionsHTML}

    <section class="record-section">
      <h3>First impressions</h3>
      <div class="tags" id="tags">
        ${DEFAULT_TAGS.map((tag) => `
          <button class="tag ${selectedTags.has(tag) ? "active" : ""}" data-tag="${tag}">${tag}</button>
        `).join("")}
      </div>
    </section>

    ${savedNotesHTML ? `<section class="record-section"><h3>Notes</h3><div id="notes-list">${savedNotesHTML}</div></section>` : '<div id="notes-list"></div>'}

    <div id="dig-deeper-mount"></div>

    <p id="decision-error" class="error" role="status" hidden></p>
    <div class="record-actions">
      <button class="action-btn not-for-me" id="btn-nope">Not for me</button>
      <button class="action-btn on-deck" id="btn-deck">Put on deck</button>
    </div>
  `;

  addAlbumSearchCopy(container.querySelector<HTMLElement>(".album-listening")!, r);
  const firstTrack = trackList.find((t) => t.is_first) || trackList[0];
  const isTinyDesk = mentionList.some((m) => m.source === "tiny_desk");
  const digMount = container.querySelector<HTMLDivElement>("#dig-deeper-mount")!;
  renderDigDeeper(digMount, releaseId, firstTrack?.title || r.title, r.artist, r.title, isTinyDesk);

  container.querySelector("#back-btn")!.addEventListener("click", () => {
    player.stop();
    const tab = getActiveTab();
    if (tab === "/crate") returnToCrate();
    else navigate(tab);
  });

  container.querySelectorAll<HTMLButtonElement>(".tag").forEach((btn) => {
    btn.addEventListener("click", () => {
      const tag = btn.dataset.tag!;
      if (selectedTags.has(tag)) { selectedTags.delete(tag); btn.classList.remove("active"); }
      else { selectedTags.add(tag); btn.classList.add("active"); }
    });
  });

  player.setQueue(queue);
  container.querySelector("#record-play-all")?.addEventListener("click", () => void player.playQueue());
  container.querySelectorAll<HTMLButtonElement>(".track-play").forEach((button) => {
    const title = button.closest(".track-item")?.querySelector(".track-title")?.textContent ?? "preview";
    bindPreviewButton(button, title, true);
  });
  const updatePlayback = () => updatePreviewButtons(container);
  player.onChange(updatePlayback);
  updatePlayback();

  const notForMe = container.querySelector<HTMLButtonElement>("#btn-nope")!;
  const putOnDeck = container.querySelector<HTMLButtonElement>("#btn-deck")!;
  const decisionError = container.querySelector<HTMLElement>("#decision-error")!;
  notForMe.addEventListener("click", () => void saveDecision("not_for_me"));
  putOnDeck.addEventListener("click", () => void saveDecision("on_deck"));

  async function saveDecision(status: "not_for_me" | "on_deck") {
    const fromCrate = getActiveTab() === "/crate";
    const values = {
      status,
      impressions: [...selectedTags],
      decided_at: new Date().toISOString(),
    };
    notForMe.disabled = putOnDeck.disabled = true;
    decisionError.hidden = true;
    player.stop();

    try {
      if (status === "not_for_me") {
        const receipt = await saveAlbumDecision(releaseId, e?.id ?? null, status, values.impressions);
        showDecisionUndo("Marked Not for me", receipt, () => {
          if (getCurrentPath() === "/crate") void renderCrate(container);
          if (getCurrentPath() === "/on-deck") void renderOnDeck(container);
          if (getCurrentPath() === `/record/${releaseId}`) void renderRecord(container, releaseId);
        });
      } else {
        const change = e
          ? supabase.from("entries").update(values).eq("id", e.id)
          : supabase.from("entries").insert({ release_id: releaseId, ...values });
        const { error } = await change.select("id").single();
        if (error) throw error;
      }
      if (!putOnDeck.isConnected) return;

      if (fromCrate) returnToCrate();
      else navigate(status === "on_deck" ? "/on-deck" : "/crate");
    } catch {
      decisionError.textContent = "Couldn’t save your decision. Try again.";
      decisionError.hidden = false;
      notForMe.disabled = putOnDeck.disabled = false;
    }
  }
}
