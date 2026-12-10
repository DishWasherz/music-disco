import { supabase } from "../supabase";
import { navigate } from "../router";
import * as player from "../player";
import { renderDigDeeper } from "../digdeeper";
import type { Release, Track, Mention, Entry, Note } from "../types";

const DEFAULT_TAGS = ["Intrigued", "Love at first listen", "For the evening", "Not now"];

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
  const trackList = (tracks || []) as Track[];
  const mentionList = dedupeMentions((mentions || []) as Mention[]);
  const e = entry as Entry | null;

  const noteList = (notes || []) as Note[];

  const selectedTags = new Set<string>(e?.impressions || []);

  const savedNotesHTML = noteList.map((n) => {
    const date = new Date(n.created_at).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
    return `<div class="saved-note"><p class="saved-note-body handwritten">${n.body}</p><span class="saved-note-date">${date}</span></div>`;
  }).join("");

  const mentionsHTML = mentionList.length
    ? `<section class="record-section">
        <h3>What the press says</h3>
        ${mentionList.map((m) => {
          const label = m.source === "telerama"
            ? `Telerama ${m.grade || ""}`
            : m.source === "qobuz"
              ? m.kind || "Qobuz"
              : m.recommended_by || "Reco";
          const summary = m.summary || (m.source === "telerama" ? `Rated ${m.grade || "recommended"} by Telerama.` : "");
          return `
            <div class="mention">
              <span class="sticker ${m.source}">${label}</span>
              ${summary ? `<p class="mention-summary">${summary}</p>` : ""}
              ${m.url ? `<a href="${m.url}" target="_blank" rel="noopener" class="mention-link">Read article</a>` : ""}
            </div>`;
        }).join("")}
      </section>`
    : "";

  const tracksHTML = trackList.length
    ? `<section class="record-section">
        <h3>Tracks to try</h3>
        <ul class="track-list" id="track-list">
          ${trackList.map((t) => `
            <li class="track-item" data-track-id="${t.id}">
              <button class="track-play" data-track-id="${t.id}" data-deezer-id="${t.deezer_track_id || ""}" aria-label="Play ${t.title}" ${!t.deezer_track_id ? "disabled" : ""}>&#9654;</button>
              <span class="track-title">${t.title}</span>
              ${t.cited_in_review ? '<span class="cited-badge">cited</span>' : ""}
            </li>
          `).join("")}
        </ul>
      </section>`
    : "";

  container.innerHTML = `
    <button class="back-btn" id="back-btn">&larr; Back</button>
    <div class="record-cover">
      ${r.cover_url ? `<img src="${r.cover_url}" alt="${r.artist} - ${r.title}" />` : '<div class="no-cover large"></div>'}
    </div>
    <h2 class="record-artist">${r.artist}</h2>
    <h1 class="record-title">${r.title}</h1>
    ${r.qobuz_url ? `<a href="${r.qobuz_url}" target="_blank" rel="noopener" class="open-link">Open in Qobuz</a>` : ""}
    ${mentionsHTML}
    ${tracksHTML}

    <div id="dig-deeper-mount"></div>

    <section class="record-section">
      <h3>First impressions</h3>
      <div class="tags" id="tags">
        ${DEFAULT_TAGS.map((tag) => `
          <button class="tag ${selectedTags.has(tag) ? "active" : ""}" data-tag="${tag}">${tag}</button>
        `).join("")}
      </div>
    </section>

    <section class="record-section">
      <h3>Notes</h3>
      <div id="notes-list">${savedNotesHTML}</div>
      <textarea id="note-input" class="note-input" placeholder="Add a note..." rows="2"></textarea>
      <button class="note-save-btn" id="note-save" disabled>Save note</button>
    </section>

    <div class="record-actions">
      <button class="action-btn not-for-me" id="btn-nope">Not for me</button>
      <button class="action-btn on-deck" id="btn-deck">Put on deck</button>
    </div>
  `;

  // Dig deeper
  const firstTrack = trackList.find((t) => t.is_first) || trackList[0];
  const digMount = container.querySelector<HTMLDivElement>("#dig-deeper-mount")!;
  renderDigDeeper(digMount, releaseId, firstTrack?.title || r.title, r.artist, r.title);

  container.querySelector("#back-btn")!.addEventListener("click", () => {
    player.stop();
    navigate("/crate");
  });

  container.querySelectorAll<HTMLButtonElement>(".tag").forEach((btn) => {
    btn.addEventListener("click", () => {
      const tag = btn.dataset.tag!;
      if (selectedTags.has(tag)) { selectedTags.delete(tag); btn.classList.remove("active"); }
      else { selectedTags.add(tag); btn.classList.add("active"); }
    });
  });

  // Inline note save
  const noteInput = container.querySelector<HTMLTextAreaElement>("#note-input")!;
  const noteSaveBtn = container.querySelector<HTMLButtonElement>("#note-save")!;
  const notesList = container.querySelector<HTMLDivElement>("#notes-list")!;

  noteInput.addEventListener("input", () => {
    noteSaveBtn.disabled = !noteInput.value.trim();
  });

  noteSaveBtn.addEventListener("click", async () => {
    const text = noteInput.value.trim();
    if (!text) return;
    noteSaveBtn.disabled = true;
    noteSaveBtn.textContent = "Saving...";
    await supabase.from("notes").insert({ body: text, release_id: releaseId });
    const date = new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short" });
    const noteEl = document.createElement("div");
    noteEl.className = "saved-note";
    noteEl.innerHTML = `<p class="saved-note-body handwritten">${text}</p><span class="saved-note-date">${date}</span>`;
    notesList.prepend(noteEl);
    noteInput.value = "";
    noteSaveBtn.textContent = "Save note";
  });

  container.querySelectorAll<HTMLButtonElement>(".track-play").forEach((btn) => {
    btn.addEventListener("click", () => {
      const trackId = btn.dataset.trackId!;
      const deezerId = btn.dataset.deezerId;
      if (!deezerId) return;
      player.play(trackId, Number(deezerId));
    });
  });

  player.onChange(() => {
    container.querySelectorAll<HTMLButtonElement>(".track-play").forEach((btn) => {
      const isThis = btn.dataset.trackId === player.getCurrentTrackId();
      btn.textContent = isThis && player.isPlaying() ? "⏸" : "▶";
    });
  });

  container.querySelector("#btn-nope")!.addEventListener("click", async () => {
    player.stop();
    await saveDecision("not_for_me");
    navigate("/crate");
  });

  container.querySelector("#btn-deck")!.addEventListener("click", async () => {
    player.stop();
    await saveDecision("on_deck");
    navigate("/on-deck");
  });

  async function saveDecision(status: Entry["status"]) {
    const impressions = [...selectedTags];
    const unsavedNote = noteInput.value.trim();

    if (e) {
      await supabase
        .from("entries")
        .update({ status, impressions, decided_at: new Date().toISOString() })
        .eq("id", e.id);
    } else {
      await supabase.from("entries").insert({
        release_id: releaseId,
        status,
        impressions,
        decided_at: new Date().toISOString(),
      });
    }

    if (unsavedNote) {
      await supabase.from("notes").insert({ body: unsavedNote, release_id: releaseId });
    }
  }
}
