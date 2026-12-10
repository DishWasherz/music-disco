import { supabase } from "../supabase";
import * as player from "../player";
import type { Pick, Track, Release } from "../types";

interface DeckItem {
  pick: Pick;
  track: Track;
  release: Release;
}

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

export async function renderOnDeck(container: HTMLElement) {
  container.innerHTML = `
    <header class="screen-header ondeck-header">
      <h1>On Deck</h1>
    </header>
    <div id="now-playing"></div>
    <button class="play-all-btn" id="play-all">Play all</button>
    <ul id="deck-list" class="deck-list"></ul>
  `;

  const { data } = await supabase
    .from("picks")
    .select("*, track:tracks(*, release:releases(*))")
    .eq("status", "on_deck")
    .eq("retired", false);

  const items: DeckItem[] = (data || [])
    .filter((p: any) => p.track?.release)
    .map((p: any) => ({
      pick: p as Pick,
      track: p.track as Track,
      release: p.track.release as Release,
    }));

  if (!items.length) {
    container.querySelector("#deck-list")!.innerHTML =
      '<li class="empty">No tracks on deck yet. Browse the crate to add some.</li>';
    container.querySelector<HTMLButtonElement>("#play-all")!.style.display = "none";
    return;
  }

  // Prefetch preview URLs for queue
  const previewItems: Array<{ trackId: string; previewUrl: string }> = [];
  for (const item of items) {
    if (!item.track.deezer_track_id) continue;
    const url = await getPreviewUrl(item.track.deezer_track_id);
    if (url) previewItems.push({ trackId: item.track.id, previewUrl: url });
  }
  player.setQueue(previewItems);

  // Play all button
  container.querySelector("#play-all")!.addEventListener("click", () => {
    player.playQueue(0);
  });

  renderList(container, items);
  renderNowPlaying(container, items);

  player.onChange(() => {
    renderNowPlaying(container, items);
    updatePlayStates(container);
  });
}

function renderList(container: HTMLElement, items: DeckItem[]) {
  const list = container.querySelector("#deck-list")!;
  list.innerHTML = "";

  for (const item of items) {
    const li = document.createElement("li");
    li.className = "deck-item";
    li.dataset.trackId = item.track.id;

    li.innerHTML = `
      <div class="deck-item-cover">
        ${item.release.cover_url ? `<img src="${item.release.cover_url}" alt="" loading="lazy" />` : '<div class="no-cover small"></div>'}
      </div>
      <div class="deck-item-info">
        <p class="deck-track">${item.track.title}</p>
        <p class="deck-artist">${item.release.artist}</p>
      </div>
      <button class="deck-play" data-track-id="${item.track.id}" data-deezer-id="${item.track.deezer_track_id || ""}">▶</button>
      <div class="deck-actions">
        <button class="deck-btn let-go" data-pick-id="${item.pick.id}" data-action="let_go">Let go</button>
        <button class="deck-btn keep" data-pick-id="${item.pick.id}" data-action="kept">Keep</button>
      </div>
    `;

    // Play button
    li.querySelector<HTMLButtonElement>(".deck-play")!.addEventListener("click", async () => {
      if (!item.track.deezer_track_id) return;
      const btn = li.querySelector<HTMLButtonElement>(".deck-play")!;
      btn.textContent = "…";
      const url = await getPreviewUrl(item.track.deezer_track_id);
      if (!url) { btn.textContent = "✕"; return; }
      player.play(item.track.id, url);
    });

    // Keep / Let go buttons
    li.querySelectorAll<HTMLButtonElement>(".deck-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const action = btn.dataset.action as "kept" | "let_go";
        await supabase
          .from("picks")
          .update({
            status: action,
            ...(action === "kept" ? { kept_at: new Date().toISOString() } : {}),
          })
          .eq("id", btn.dataset.pickId);
        li.remove();

        if (player.getCurrentTrackId() === item.track.id) {
          player.stop();
        }
      });
    });

    list.appendChild(li);
  }
}

function renderNowPlaying(container: HTMLElement, items: DeckItem[]) {
  const np = container.querySelector("#now-playing")!;
  const currentId = player.getCurrentTrackId();
  const current = items.find((i) => i.track.id === currentId);

  if (!current || !player.isPlaying()) {
    np.innerHTML = "";
    return;
  }

  np.innerHTML = `
    <div class="now-playing">
      <div class="np-cover">
        ${current.release.cover_url ? `<img src="${current.release.cover_url}" alt="" />` : ""}
      </div>
      <div class="np-info">
        <p class="np-track">${current.track.title}</p>
        <p class="np-artist">${current.release.artist}</p>
        <div class="np-progress">
          <div class="np-bar" style="width: ${(player.getCurrentTime() / player.getDuration()) * 100}%"></div>
        </div>
      </div>
    </div>
  `;
}

function updatePlayStates(container: HTMLElement) {
  container.querySelectorAll<HTMLButtonElement>(".deck-play").forEach((btn) => {
    const isThis = btn.dataset.trackId === player.getCurrentTrackId();
    btn.textContent = isThis && player.isPlaying() ? "⏸" : "▶";
  });
}
