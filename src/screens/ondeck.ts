import { supabase } from "../supabase";
import * as player from "../player";
import type { Pick, Track, Release } from "../types";

interface DeckItem {
  pick: Pick;
  track: Track;
  release: Release;
}

const REVISIT_DAYS = [3, 10, 30, 90, 180];
const MAX_REVISITS_PER_DAY = 3;

export async function renderOnDeck(container: HTMLElement) {
  container.innerHTML = `
    <header class="screen-header ondeck-header">
      <h1>On Deck</h1>
    </header>
    <div id="now-playing"></div>
    <button class="play-all-btn" id="play-all">Play all</button>
    <ul id="deck-list" class="deck-list"></ul>
    <div id="revisits"></div>
  `;

  // Active on-deck picks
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
  } else {
    const queueTracks = items
      .filter((i) => i.track.deezer_track_id)
      .map((i) => ({ trackId: i.track.id, deezerTrackId: i.track.deezer_track_id! }));
    player.setQueue(queueTracks);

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

  // Spaced repetition revisits
  await renderRevisits(container);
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
      <button class="deck-play" data-track-id="${item.track.id}">▶</button>
      <div class="deck-actions">
        <button class="deck-btn let-go" data-pick-id="${item.pick.id}" data-action="let_go">Let go</button>
        <button class="deck-btn keep" data-pick-id="${item.pick.id}" data-action="kept">Keep</button>
      </div>
    `;

    li.querySelector<HTMLButtonElement>(".deck-play")!.addEventListener("click", () => {
      if (!item.track.deezer_track_id) return;
      player.play(item.track.id, item.track.deezer_track_id);
    });

    li.querySelectorAll<HTMLButtonElement>(".deck-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const action = btn.dataset.action as "kept" | "let_go";
        const now = new Date().toISOString();
        const updates: Record<string, any> = { status: action };

        if (action === "kept") {
          updates.kept_at = now;
          updates.revisit_step = 0;
          updates.next_revisit_at = new Date(
            Date.now() + REVISIT_DAYS[0] * 86_400_000
          ).toISOString();
        }

        await supabase.from("picks").update(updates).eq("id", btn.dataset.pickId);
        li.remove();

        if (player.getCurrentTrackId() === item.track.id) {
          player.stop();
        }
      });
    });

    list.appendChild(li);
  }
}

async function renderRevisits(container: HTMLElement) {
  const revisitsDiv = container.querySelector("#revisits")!;

  const now = new Date();
  const nowIso = now.toISOString();
  const sevenDaysAgo = new Date(now.getTime() - 7 * 86_400_000).toISOString();

  // Auto-skip revisits that are more than 7 days overdue
  const { data: overdue } = await supabase
    .from("picks")
    .select("id, skipped_revisits, revisit_step, next_revisit_at")
    .eq("status", "kept")
    .eq("retired", false)
    .not("next_revisit_at", "is", null)
    .lte("next_revisit_at", sevenDaysAgo);

  for (const p of overdue || []) {
    const newSkipped = (p.skipped_revisits || 0) + 1;
    if (newSkipped >= 2) {
      await supabase.from("picks").update({
        skipped_revisits: newSkipped,
        retired: true,
        next_revisit_at: null,
      }).eq("id", p.id);
    } else {
      const nextStep = p.revisit_step + 1;
      const nextDays = REVISIT_DAYS[nextStep];
      await supabase.from("picks").update({
        skipped_revisits: newSkipped,
        revisit_step: nextStep,
        next_revisit_at: nextDays
          ? new Date(Date.now() + nextDays * 86_400_000).toISOString()
          : null,
        retired: !nextDays,
      }).eq("id", p.id);
    }
  }

  const { data: revisitPicks } = await supabase
    .from("picks")
    .select("*, track:tracks(*, release:releases(*))")
    .eq("status", "kept")
    .eq("retired", false)
    .not("next_revisit_at", "is", null)
    .lte("next_revisit_at", nowIso)
    .limit(MAX_REVISITS_PER_DAY);

  const revisits: DeckItem[] = (revisitPicks || [])
    .filter((p: any) => p.track?.release)
    .map((p: any) => ({
      pick: p as Pick,
      track: p.track as Track,
      release: p.track.release as Release,
    }));

  if (!revisits.length) return;

  revisitsDiv.innerHTML = `
    <section class="revisit-section">
      <h3>Back from your journal</h3>
      <ul class="deck-list" id="revisit-list"></ul>
    </section>
  `;

  const list = revisitsDiv.querySelector("#revisit-list")!;

  for (const item of revisits) {
    const step = item.pick.revisit_step;
    const daysAgo = item.pick.kept_at
      ? Math.floor((Date.now() - new Date(item.pick.kept_at).getTime()) / 86_400_000)
      : 0;

    const li = document.createElement("li");
    li.className = "deck-item revisit";
    li.innerHTML = `
      <div class="deck-item-cover">
        ${item.release.cover_url ? `<img src="${item.release.cover_url}" alt="" loading="lazy" />` : '<div class="no-cover small"></div>'}
      </div>
      <div class="deck-item-info">
        <p class="deck-track">${item.track.title}</p>
        <p class="deck-artist">${item.release.artist} · kept ${daysAgo}d ago</p>
      </div>
      <button class="deck-play" data-track-id="${item.track.id}">▶</button>
      <div class="deck-actions">
        <button class="deck-btn let-go revisit-done" data-pick-id="${item.pick.id}">Done with it</button>
        <button class="deck-btn keep revisit-love" data-pick-id="${item.pick.id}" data-step="${step}">Still love it</button>
      </div>
    `;

    li.querySelector<HTMLButtonElement>(".deck-play")!.addEventListener("click", () => {
      if (!item.track.deezer_track_id) return;
      player.play(item.track.id, item.track.deezer_track_id);
    });

    li.querySelector<HTMLButtonElement>(".revisit-done")!.addEventListener("click", async () => {
      await supabase.from("picks").update({
        retired: true,
        next_revisit_at: null,
      }).eq("id", item.pick.id);
      li.remove();
    });

    li.querySelector<HTMLButtonElement>(".revisit-love")!.addEventListener("click", async () => {
      const now = new Date().toISOString();
      const nextStep = step + 1;
      const nextDays = REVISIT_DAYS[nextStep];
      const updates: Record<string, any> = {
        revisit_step: nextStep,
        last_revisited_at: now,
        skipped_revisits: 0,
      };

      // 10-day revisit is step 1; "Still love it" at step >= 1 means Stuck
      if (step >= 1 && !item.pick.loved_at) {
        updates.loved_at = now;
      }

      if (nextDays !== undefined) {
        updates.next_revisit_at = new Date(Date.now() + nextDays * 86_400_000).toISOString();
      } else {
        updates.next_revisit_at = null;
        updates.retired = true;
      }

      await supabase.from("picks").update(updates).eq("id", item.pick.id);
      li.remove();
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
