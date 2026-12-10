import { supabase } from "../supabase";
import { navigate } from "../router";
import * as player from "../player";
import type { Release, Track, Mention, Entry } from "../types";

const DEFAULT_TAGS = ["Intrigued", "Love at first listen", "For the evening", "Not now"];

// Cache preview URLs fetched from Deezer
const previewCache = new Map<number, string>();

async function getPreviewUrl(deezerTrackId: number): Promise<string | null> {
  if (previewCache.has(deezerTrackId)) return previewCache.get(deezerTrackId)!;
  try {
    const res = await fetch(`https://api.deezer.com/track/${deezerTrackId}`);
    const data = await res.json();
    const url = data.preview || null;
    if (url) previewCache.set(deezerTrackId, url);
    return url;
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
  container.innerHTML = '<p class="loading">Loading…</p>';

  const [
    { data: release },
    { data: tracks },
    { data: mentions },
    { data: entry },
  ] = await Promise.all([
    supabase.from("releases").select("*").eq("id", releaseId).single(),
    supabase.from("tracks").select("*").eq("release_id", releaseId).order("position"),
    supabase.from("mentions").select("*").eq("release_id", releaseId),
    supabase.from("entries").select("*").eq("release_id", releaseId).maybeSingle(),
  ]);

  if (!release) {
    container.innerHTML = '<p class="error">Album not found.</p>';
    return;
  }

  const r = release as Release;
  const trackList = (tracks || []) as Track[];
  const mentionList = dedupeMentions((mentions || []) as Mention[]);
  const e = entry as Entry | null;

  const selectedTags = new Set<string>(e?.impressions || []);
  const selectedTracks = new Set<string>();

  const mentionsHTML = mentionList.length
    ? `<section class="record-section">
        <h3>What the press says</h3>
        ${mentionList.map((m) => {
          const label = m.source === "telerama"
            ? `Télérama ${m.grade || ""}`
            : m.source === "qobuz"
              ? m.kind || "Qobuz"
              : m.recommended_by || "Reco";
          const summary = m.summary || (m.source === "telerama" ? `Rated ${m.grade || "recommended"} by Télérama.` : "");
          return `
            <div class="mention">
              <span class="sticker ${m.source}">${label}</span>
              ${summary ? `<p class="mention-summary">${summary}</p>` : ""}
              ${m.url ? `<a href="${m.url}" target="_blank" rel="noopener" class="mention-link">Read article →</a>` : ""}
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
              <button class="track-play" data-track-id="${t.id}" data-deezer-id="${t.deezer_track_id || ""}" aria-label="Play ${t.title}">▶</button>
              <span class="track-title">${t.title}</span>
              <label class="track-select">
                <input type="checkbox" name="pick-track" value="${t.id}" />
                Deck
              </label>
            </li>
          `).join("")}
        </ul>
      </section>`
    : "";

  container.innerHTML = `
    <button class="back-btn" id="back-btn">← Back</button>
    <div class="record-cover">
      ${r.cover_url ? `<img src="${r.cover_url}" alt="${r.artist} – ${r.title}" />` : '<div class="no-cover large"></div>'}
    </div>
    <h2 class="record-artist">${r.artist}</h2>
    <h1 class="record-title">${r.title}</h1>
    ${r.qobuz_url ? `<a href="${r.qobuz_url}" target="_blank" rel="noopener" class="open-link">Open in Qobuz →</a>` : ""}
    ${mentionsHTML}
    ${tracksHTML}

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
      <textarea id="note-input" class="note-input" placeholder="A few words…" rows="3"></textarea>
    </section>

    <div class="record-actions">
      <button class="action-btn not-for-me" id="btn-nope">Not for me</button>
      <button class="action-btn on-deck" id="btn-deck">Put on deck</button>
    </div>
  `;

  // Back button
  container.querySelector("#back-btn")!.addEventListener("click", () => navigate("/crate"));

  // Tag toggling
  container.querySelectorAll<HTMLButtonElement>(".tag").forEach((btn) => {
    btn.addEventListener("click", () => {
      const tag = btn.dataset.tag!;
      if (selectedTags.has(tag)) { selectedTags.delete(tag); btn.classList.remove("active"); }
      else { selectedTags.add(tag); btn.classList.add("active"); }
    });
  });

  // Track selection
  container.querySelectorAll<HTMLInputElement>('input[name="pick-track"]').forEach((cb) => {
    cb.addEventListener("change", () => {
      if (cb.checked) selectedTracks.add(cb.value);
      else selectedTracks.delete(cb.value);
      updateDeckButton();
    });
  });

  // Track play — fetch real preview URL from Deezer
  container.querySelectorAll<HTMLButtonElement>(".track-play").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const trackId = btn.dataset.trackId!;
      const deezerIdStr = btn.dataset.deezerId;
      if (!deezerIdStr) return;
      const deezerId = parseInt(deezerIdStr, 10);
      if (!deezerId) return;

      btn.textContent = "…";
      const previewUrl = await getPreviewUrl(deezerId);
      if (!previewUrl) {
        btn.textContent = "✕";
        return;
      }
      player.play(trackId, previewUrl);
    });
  });

  // Update play button states
  player.onChange(() => {
    container.querySelectorAll<HTMLButtonElement>(".track-play").forEach((btn) => {
      const isThis = btn.dataset.trackId === player.getCurrentTrackId();
      btn.textContent = isThis && player.isPlaying() ? "⏸" : "▶";
    });
  });

  function updateDeckButton() {
    const btn = container.querySelector<HTMLButtonElement>("#btn-deck")!;
    const n = selectedTracks.size;
    btn.textContent = n ? `Put ${n} track${n > 1 ? "s" : ""} on deck` : "Put on deck";
  }

  // Not for me
  container.querySelector("#btn-nope")!.addEventListener("click", async () => {
    await saveDecision("not_for_me");
    navigate("/crate");
  });

  // Put on deck
  container.querySelector("#btn-deck")!.addEventListener("click", async () => {
    await saveDecision("on_deck");
    navigate("/on-deck");
  });

  async function saveDecision(status: Entry["status"]) {
    const impressions = [...selectedTags];
    const noteText = (container.querySelector<HTMLTextAreaElement>("#note-input")!).value.trim();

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

    if (noteText) {
      await supabase.from("notes").insert({ body: noteText, release_id: releaseId });
    }

    if (status === "on_deck") {
      const tracksToAdd = selectedTracks.size
        ? [...selectedTracks]
        : trackList.filter((t) => t.is_first).map((t) => t.id);

      for (const trackId of tracksToAdd) {
        const { data: existing } = await supabase
          .from("picks")
          .select("id")
          .eq("track_id", trackId)
          .maybeSingle();
        if (!existing) {
          await supabase.from("picks").insert({ track_id: trackId, status: "on_deck" });
        }
      }
    }
  }
}
