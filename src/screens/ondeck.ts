import { renderGenreTag } from "../genre-tag";
import { deckListTrack, catalogSearchUrl, qobuzAlbumOpenUrl } from "../deck-list-import";
import { addAlbumSearchCopy } from "../album-search-copy";
import { escapeMarkup } from "../escape-markup";
import { qobuzStickerLabel } from "../sources";
import { renderFullTracklist } from "../full-tracklist";
import { previewQueue, tracksToTry, uniqueAlbumTracks } from "../album-tracks";
import { supabase } from "../supabase";
import { getCurrentPath, navigate } from "../router";
import * as player from "../player";
import { bindPreviewButton, updatePreviewButtons } from "../preview-controls";
import { appendReviewClippings } from "../review-clippings";
import { saveAlbumDecision, showDecisionUndo, type DecisionReceipt } from "../album-decisions";
import { renderJournal } from "./journal";
import type { Pick, Track, Release, Entry, Note, Mention } from "../types";

interface DeckAlbum {
  entry: Entry;
  release: Release;
  tracks: Track[];
  mentions: Mention[];
  notes: Note[];
  listedTrack: ReturnType<typeof deckListTrack>;
}

interface RevisitItem {
  pick: Pick;
  track: Track;
  release: Release;
}

const REVISIT_DAYS = [3, 10, 30, 90, 180];
const MAX_REVISITS_PER_DAY = 3;

const deckFilters = { sort: "queue", search: "", genre: "", previewsOnly: false };
const albumNames = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });

function visibleDeckAlbums(albums: DeckAlbum[]) {
  const search = deckFilters.search.trim().toLowerCase();
  const visible = albums.filter(({ release, tracks }) =>
    (!search || `${release.artist} ${release.title}`.toLowerCase().includes(search)) &&
    (!deckFilters.genre || release.genre === deckFilters.genre) &&
    (!deckFilters.previewsOnly || tracks.some((track) => track.deezer_track_id))
  );
  switch (deckFilters.sort) {
    case "artist":
      return visible.sort((a, b) => albumNames.compare(a.release.artist, b.release.artist) ||
        albumNames.compare(a.release.title, b.release.title));
    case "title":
      return visible.sort((a, b) => albumNames.compare(a.release.title, b.release.title));
    case "newest":
    case "oldest":
      return visible.sort((a, b) => {
        const first = Date.parse(a.entry.decided_at ?? "");
        const second = Date.parse(b.entry.decided_at ?? "");
        if (Number.isNaN(first) || Number.isNaN(second)) {
          return Number(Number.isNaN(first)) - Number(Number.isNaN(second));
        }
        return deckFilters.sort === "newest" ? second - first : first - second;
      });
    default:
      return visible;
  }
}

export async function renderOnDeck(container: HTMLElement) {
  container.innerHTML = `
    <header class="screen-header ondeck-header">
      <h1>On Deck</h1>
    </header>
    <div id="now-playing"></div>
    <fieldset id="deck-controls" class="deck-controls" aria-label="Sort and filter On Deck" hidden>
      <input id="deck-search" class="crate-search" type="search" aria-label="Search On Deck"
        placeholder="Search artist or album…">
      <div class="deck-selects">
        <label>Sort by
          <select id="deck-sort">
            <option value="queue">Queue order</option>
            <option value="newest">Recently added</option>
            <option value="oldest">Oldest added</option>
            <option value="artist">Artist A–Z</option>
            <option value="title">Album A–Z</option>
          </select>
        </label>
        <label>Genre <select id="deck-genre"><option value="">All genres</option></select></label>
      </div>
      <div class="deck-filter-status">
        <label><input id="deck-previews" type="checkbox"> Has previews</label>
        <span id="deck-count" role="status"></span>
      </div>
    </fieldset>
    <button class="play-all-btn" id="play-all" hidden>Play all previews</button>
    <p id="deck-reorder-error" role="status" class="error" hidden></p>
    <ul id="deck-list" class="deck-list"></ul>
    <p id="deck-empty" class="empty" hidden></p>
    <div id="track-picker" hidden></div>
    <div id="revisits"></div>
  `;

  const list = container.querySelector<HTMLUListElement>("#deck-list")!;
  const empty = container.querySelector<HTMLElement>("#deck-empty")!;
  const { data: entries, error } = await supabase
    .from("entries")
    .select("*, release:releases(*)")
    .eq("status", "on_deck")
    .order("deck_position");

  if (!list.isConnected) return;
  if (error) {
    empty.textContent = "Couldn’t load On Deck. Try again.";
    empty.hidden = false;
    return;
  }
  const loaded = await Promise.all((entries || []).map(async (e) => {
    if (!e.release) return;
    const release = e.release as Release;

    const [
      { data: tracks },
      { data: mentions },
      { data: notes },
    ] = await Promise.all([
      supabase.from("tracks").select("*").eq("release_id", release.id).order("position"),
      supabase.from("mentions").select("*").eq("release_id", release.id),
      supabase.from("notes").select("*").eq("release_id", release.id).order("created_at", { ascending: false }).limit(1),
    ]);

    const listedTrack = deckListTrack((mentions || []) as Mention[]);
    return {
      entry: e as Entry,
      release,
      tracks: uniqueAlbumTracks((tracks || []) as Track[], listedTrack?.id),
      mentions: (mentions || []) as Mention[],
      notes: (notes || []) as Note[],
      listedTrack,
    } satisfies DeckAlbum;
  }));
  if (!list.isConnected) return;
  const albums = loaded.filter((album) => album !== undefined);
  const controls = container.querySelector<HTMLFieldSetElement>("#deck-controls")!;
  const search = controls.querySelector<HTMLInputElement>("#deck-search")!;
  const sort = controls.querySelector<HTMLSelectElement>("#deck-sort")!;
  const genre = controls.querySelector<HTMLSelectElement>("#deck-genre")!;
  const previews = controls.querySelector<HTMLInputElement>("#deck-previews")!;
  const count = controls.querySelector<HTMLElement>("#deck-count")!;
  const playAll = container.querySelector<HTMLButtonElement>("#play-all")!;
  const genres = [...new Set(albums.flatMap(({ release }) => release.genre ? [release.genre] : []))];
  for (const name of genres.sort(albumNames.compare)) genre.add(new Option(name, name));
  if (deckFilters.genre && !genres.includes(deckFilters.genre)) deckFilters.genre = "";
  search.value = deckFilters.search;
  sort.value = deckFilters.sort;
  genre.value = deckFilters.genre;
  previews.checked = deckFilters.previewsOnly;

  const updatePlayback = () => {
    renderNowPlaying(container, albums);
    updatePreviewButtons(container);
  };
  player.onChange(updatePlayback);

  function applyView(preserveCurrent = true) {
    const visible = visibleDeckAlbums(albums);
    const visibleIds = new Set(visible.map(({ entry }) => entry.id));
    for (const [id, card] of cards) card.hidden = !visibleIds.has(id);
    for (const { entry } of visible) list.append(cards.get(entry.id)!);

    controls.hidden = !albums.length;
    list.classList.toggle("can-reorder", deckFilters.sort === "queue" && !search.value.trim() &&
      !genre.value && !previews.checked);
    count.textContent = visible.length === albums.length
      ? `${albums.length} ${albums.length === 1 ? "album" : "albums"}`
      : `${visible.length} of ${albums.length} albums`;
    empty.hidden = visible.length > 0;
    empty.textContent = albums.length
      ? "No albums match these filters."
      : "No albums on deck. Browse the crate to add some.";
    const queue = visible.flatMap((album) => previewQueue(album.tracks));
    playAll.hidden = !queue.length;
    player.setQueue(queue, { preserveCurrent });
    updatePlayback();
  }

  const cards = renderAlbumList(container, albums, (album) => {
    cards.delete(album.entry.id);
    applyView();
  });
  function updateFilters() {
    Object.assign(deckFilters, { sort: sort.value, search: search.value, genre: genre.value, previewsOnly: previews.checked });
    applyView();
  }
  search.addEventListener("input", updateFilters);
  controls.addEventListener("change", updateFilters);
  playAll.addEventListener("click", () => void player.playQueue(0));
  setupDragReorder(list, albums, container.querySelector<HTMLElement>("#deck-reorder-error")!, controls, applyView);
  applyView(false);
  await renderRevisits(container, albums.map(({ release }) => release.id));
  if (list.isConnected) updatePlayback();
}

function renderAlbumList(container: HTMLElement, albums: DeckAlbum[], onRemove: (album: DeckAlbum) => void) {
  const list = container.querySelector("#deck-list")!;
  const cards = new Map<string, HTMLLIElement>();

  for (const album of albums) {
    const r = album.release;
    const note = album.notes[0]?.body || "";
    const qobuzAlbumUrl = qobuzAlbumOpenUrl(r.qobuz_url);
    const qobuzUrl = qobuzAlbumUrl || catalogSearchUrl(r);
    const qobuzLabel = qobuzAlbumUrl ? "Open album in Qobuz" : "Search Qobuz";
    const hasPreviews = album.tracks.some((track) => track.deezer_track_id);

    const seenSources = new Set<string>();
    const stickers = album.mentions
      .filter((m) => {
        const key = m.source === "telerama" ? "telerama" : m.source === "qobuz" ? "qobuz" : `manual:${m.recommended_by}`;
        if (seenSources.has(key)) return false;
        seenSources.add(key);
        return true;
      })
      .map((m) => {
        if (m.source === "telerama") return `<span class="sticker telerama">${m.grade || "T"}</span>`;
        if (m.source === "qobuz") return `<span class="sticker qobuz">${escapeMarkup(qobuzStickerLabel(m.kind))}</span>`;
        if (m.source === "manual") return `<span class="sticker manual">${escapeMarkup(m.recommended_by || "Reco")}</span>`;
        return "";
      })
      .join("");

    const tags = (album.entry.impressions || []).map((t) =>
      `<span class="deck-tag">${t}</span>`
    ).join("");

    const nova = album.mentions.some((mention) => mention.source === "nova");
    const trackButtons = tracksToTry(album.tracks, album.listedTrack?.id, nova).map((t) => `
      <button class="deck-track-play preview-toggle" data-track-id="${t.id}" data-deezer-id="${t.deezer_track_id || ""}" ${!t.deezer_track_id ? "disabled" : ""}>
        <span class="preview-icon" aria-hidden="true"></span>
        <span class="dtp-title">${escapeMarkup(t.title)}</span>
        ${t.id === album.listedTrack?.id ? '<span class="cited-badge">from your list</span>' : ""}
      </button>
    `).join("");

    const li = document.createElement("li");
    li.className = "deck-album";
    li.dataset.releaseId = r.id;
    li.dataset.entryId = album.entry.id;

    li.innerHTML = `
      <div class="da-drag-handle" aria-label="Drag to reorder">⠿</div>
      <div class="da-header" role="button" data-nav-release="${r.id}">
        <div class="da-cover">
          ${renderGenreTag(r.genre, true)}
          ${r.cover_url ? `<img src="${r.cover_url}" alt="" loading="lazy" />` : '<div class="no-cover small"></div>'}
        </div>
        <div class="da-info">
          <p class="da-artist">${escapeMarkup(r.artist)}</p>
          <p class="da-title">${escapeMarkup(r.title)}</p>
          <div class="da-stickers">${stickers}</div>
          ${tags ? `<div class="da-tags">${tags}</div>` : ""}
        </div>
      </div>
      ${note ? `<p class="da-note note-body">${escapeMarkup(note)}</p>` : ""}
      <div class="album-listening">
        <a href="${escapeMarkup(qobuzUrl)}" target="_blank" rel="noopener" class="da-open-link">${qobuzLabel}</a>
      </div>
      ${hasPreviews ? "" : '<p class="deck-catalog-status">No in-app previews</p>'}
      <button class="da-view-link" data-view-release="${r.id}">View album details</button>
      ${trackButtons ? `<h3 class="deck-tracks-heading">Tracks to try</h3>
        <div class="da-tracks">${trackButtons}</div>
        ${renderFullTracklist(album.tracks)}` : ""}
      <p class="da-decision-error error" role="status" hidden></p>
      <div class="da-actions">
        <button class="action-btn not-for-me da-let-go" data-entry-id="${album.entry.id}" data-release-id="${r.id}">Let go</button>
        <button class="action-btn on-deck da-keep" data-entry-id="${album.entry.id}" data-release-id="${r.id}">Keep it</button>
      </div>
    `;

    addAlbumSearchCopy(li.querySelector<HTMLElement>(".album-listening")!, r);
    appendReviewClippings(li.querySelector(".da-info")!, album.mentions);

    // Tap header or view link to open record page
    li.querySelector<HTMLDivElement>("[data-nav-release]")!.addEventListener("click", () => {
      navigate(`/record/${r.id}`);
    });
    li.querySelector<HTMLButtonElement>("[data-view-release]")!.addEventListener("click", () => {
      navigate(`/record/${r.id}`);
    });

    li.querySelectorAll<HTMLButtonElement>(".preview-toggle").forEach((button) => {
      const title = button.querySelector(".dtp-title")?.textContent ??
        button.closest(".track-item")?.querySelector(".track-title")?.textContent ?? "preview";
      bindPreviewButton(button, title, true);
    });

    const removeAlbum = (receipt: DecisionReceipt, message: string) => {
      if (li.isConnected) {
        albums.splice(albums.indexOf(album), 1);
        player.stop();
        li.remove();
        onRemove(album);
      }
      showDecisionUndo(message, receipt, async () => {
        if (getCurrentPath() === "/journal") {
          await renderJournal(container);
          return;
        }
        if (getCurrentPath() !== "/on-deck") return;
        await renderOnDeck(container);
        container.querySelector(`.deck-album[data-entry-id="${album.entry.id}"]`)
          ?.scrollIntoView({ block: "nearest" });
      });
    };

    const letGo = li.querySelector<HTMLButtonElement>(".da-let-go")!;
    const keep = li.querySelector<HTMLButtonElement>(".da-keep")!;
    const decisionError = li.querySelector<HTMLElement>(".da-decision-error")!;
    letGo.addEventListener("click", async () => {
      letGo.disabled = keep.disabled = true;
      decisionError.hidden = true;
      try {
        const receipt = await saveAlbumDecision(r.id, album.entry.id, "let_go");
        removeAlbum(receipt, "Let go");
      } catch {
        decisionError.textContent = "Couldn’t save your decision. Try again.";
        decisionError.hidden = false;
        letGo.disabled = keep.disabled = false;
      }
    });

    keep.addEventListener("click", () => {
      showTrackPicker(container, album, (receipt) => removeAlbum(receipt, "Kept"));
    });

    list.appendChild(li);
    cards.set(album.entry.id, li);
  }

  return cards;
}

function setupDragReorder(
  list: Element, albums: DeckAlbum[], errorMessage: HTMLElement,
  controls: HTMLFieldSetElement, onReorder: () => void,
) {
  let dragItem: HTMLElement | null = null;
  let dragOffsetY = 0;
  let placeholder: HTMLElement | null = null;
  let saving = false;

  list.querySelectorAll<HTMLElement>(".da-drag-handle").forEach((handle) => {
    handle.addEventListener("touchstart", (e) => {
      if (saving || dragItem || !list.classList.contains("can-reorder")) return;
      e.preventDefault();
      dragItem = handle.closest(".deck-album") as HTMLElement;
      if (!dragItem) return;
      controls.disabled = true;

      const touch = e.touches[0];
      const rect = dragItem.getBoundingClientRect();
      dragOffsetY = touch.clientY - rect.top;

      placeholder = document.createElement("li");
      placeholder.className = "deck-album-placeholder";
      placeholder.style.height = `${rect.height}px`;
      dragItem.parentNode!.insertBefore(placeholder, dragItem);

      dragItem.classList.add("da-dragging");
      dragItem.style.position = "fixed";
      dragItem.style.left = `${rect.left}px`;
      dragItem.style.width = `${rect.width}px`;
      dragItem.style.top = `${touch.clientY - dragOffsetY}px`;
      dragItem.style.zIndex = "300";
    }, { passive: false });
  });

  list.addEventListener("touchmove", (e) => {
    if (!dragItem || !placeholder) return;
    e.preventDefault();
    const touch = (e as TouchEvent).touches[0];
    dragItem.style.top = `${touch.clientY - dragOffsetY}px`;

    // Find which item we're over
    const items = [...list.querySelectorAll<HTMLElement>(".deck-album:not(.da-dragging), .deck-album-placeholder")];
    for (const item of items) {
      const rect = item.getBoundingClientRect();
      const midY = rect.top + rect.height / 2;
      if (touch.clientY < midY && item !== placeholder) {
        list.insertBefore(placeholder, item);
        break;
      }
      if (item === items[items.length - 1] && touch.clientY >= midY) {
        list.appendChild(placeholder);
      }
    }
  }, { passive: false });

  function finishDrag(commit: boolean) {
    if (!dragItem || !placeholder) return;
    dragItem.classList.remove("da-dragging");
    dragItem.style.position = "";
    dragItem.style.left = "";
    dragItem.style.width = "";
    dragItem.style.top = "";
    dragItem.style.zIndex = "";

    if (commit) list.insertBefore(dragItem, placeholder);
    placeholder.remove();
    dragItem = null;
    placeholder = null;
  }

  list.addEventListener("touchcancel", () => {
    if (!dragItem) return;
    finishDrag(false);
    controls.disabled = false;
  });
  list.addEventListener("touchend", async () => {
    if (!dragItem || !placeholder) return;
    const before = [...list.querySelectorAll<HTMLElement>(".deck-album")];
    finishDrag(true);

    const after = [...list.querySelectorAll<HTMLElement>(".deck-album")];
    const orderedEntries = after.map((element) => element.dataset.entryId!);
    if (before.every((card, index) => card === after[index])) {
      controls.disabled = false;
      return;
    }

    saving = true;
    errorMessage.hidden = true;
    try {
      const { error } = await supabase.rpc("reorder_deck", { ordered_entries: orderedEntries });
      if (error) throw error;
      const byEntry = new Map(albums.map((album) => [album.entry.id, album]));
      const ordered = orderedEntries.flatMap((id) => {
        const album = byEntry.get(id);
        return album ? [album] : [];
      });
      albums.splice(0, albums.length, ...ordered);
      if (list.isConnected) onReorder();
    } catch {
      before.filter((card) => card.parentNode === list).forEach((card) => list.append(card));
      errorMessage.textContent = "Couldn’t save On Deck order. Reload and try again.";
      errorMessage.hidden = false;
    } finally {
      saving = false;
      controls.disabled = false;
    }
  });
}

function showTrackPicker(container: HTMLElement, album: DeckAlbum, onKept: (receipt: DecisionReceipt) => void) {
  const picker = container.querySelector<HTMLDivElement>("#track-picker")!;
  picker.hidden = false;

  // For various-artists (check if multiple different artists in tracks — simple heuristic: mentions "various" or "VA")
  const isVA = /various|va |v\.a\./i.test(album.release.artist) || album.mentions.some((mention) => mention.source === "nova");

  const first = album.tracks.find((track) => track.position === 1) || album.tracks.find((track) => track.is_first);
  const trackListHTML = album.tracks.map((t, i) => {
    const preselected = !isVA && (first ? t.id === first.id : i === 0 && !album.listedTrack);
    return `
      <label class="picker-track">
        <input type="checkbox" name="pick" value="${t.id}" ${preselected ? "checked" : ""} />
        <span class="picker-pos">${t.position || i + 1}</span>
        <span class="picker-name">${escapeMarkup(t.title)}</span>
      </label>
    `;
  }).join("");

  picker.innerHTML = `
    <div class="picker-overlay">
      <div class="picker-sheet">
        <h3>Pick your entry points</h3>
        <p class="picker-hint">${isVA || (!first && album.listedTrack) ? "Pick the tracks you want to keep." : "Track 1 is preselected. Swap or add up to 2 more."}</p>
        <div class="picker-list">${trackListHTML}</div>
        <p id="picker-error" role="status" class="error" hidden></p>
        <div class="picker-actions">
          <button class="action-btn not-for-me" id="picker-cancel">Cancel</button>
          <button class="action-btn on-deck" id="picker-confirm">Confirm</button>
        </div>
      </div>
    </div>
  `;

  if (!isVA) {
    // Limit to 3 selections for non-VA albums
    picker.querySelectorAll<HTMLInputElement>('input[name="pick"]').forEach((cb) => {
      cb.addEventListener("change", () => {
        const checked = picker.querySelectorAll<HTMLInputElement>('input[name="pick"]:checked');
        if (checked.length > 3) {
          cb.checked = false;
        }
      });
    });
  }

  picker.querySelector("#picker-cancel")!.addEventListener("click", () => {
    picker.hidden = true;
    picker.innerHTML = "";
  });

  const confirm = picker.querySelector<HTMLButtonElement>("#picker-confirm")!;
  const cancel = picker.querySelector<HTMLButtonElement>("#picker-cancel")!;
  const pickerError = picker.querySelector<HTMLElement>("#picker-error")!;
  confirm.addEventListener("click", async () => {
    const checked = picker.querySelectorAll<HTMLInputElement>('input[name="pick"]:checked');
    const trackIds = [...checked].map((cb) => cb.value);
    if (!trackIds.length) return;

    confirm.disabled = cancel.disabled = true;
    pickerError.hidden = true;
    try {
      const favoriteTrack = album.listedTrack?.favorite ? album.listedTrack.id : null;
      const receipt = await saveAlbumDecision(
        album.release.id, album.entry.id, "kept", null, trackIds, favoriteTrack,
      );

      picker.hidden = true;
      picker.innerHTML = "";
      onKept(receipt);
    } catch {
      pickerError.textContent = "Couldn’t save all selected tracks. Try again.";
      pickerError.hidden = false;
      confirm.disabled = cancel.disabled = false;
    }
  });
}

async function renderRevisits(container: HTMLElement, onDeckIds: string[]) {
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

  let revisitQuery = supabase
    .from("picks")
    .select("*, track:tracks!inner(*, release:releases(*))")
    .eq("status", "kept")
    .eq("retired", false)
    .not("next_revisit_at", "is", null)
    .lte("next_revisit_at", nowIso);
  if (onDeckIds.length) revisitQuery = revisitQuery.not("track.release_id", "in", `(${onDeckIds.join(",")})`);
  const { data: revisitPicks } = await revisitQuery.limit(MAX_REVISITS_PER_DAY);

  const revisits: RevisitItem[] = (revisitPicks || [])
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
        <p class="deck-artist">${item.release.artist} &middot; kept ${daysAgo}d ago</p>
      </div>
      <button class="deck-play preview-toggle" data-track-id="${item.track.id}" data-deezer-id="${item.track.deezer_track_id || ""}" ${!item.track.deezer_track_id ? "disabled" : ""}>
        <span class="preview-icon" aria-hidden="true"></span>
      </button>
      <div class="deck-actions">
        <button class="deck-btn let-go revisit-done" data-pick-id="${item.pick.id}">Done with it</button>
        <button class="deck-btn keep revisit-love" data-pick-id="${item.pick.id}" data-step="${step}">Still love it</button>
      </div>
    `;

    bindPreviewButton(li.querySelector<HTMLButtonElement>(".deck-play")!, item.track.title);

    li.querySelector<HTMLButtonElement>(".revisit-done")!.addEventListener("click", async () => {
      await supabase.from("picks").update({
        retired: true,
        next_revisit_at: null,
      }).eq("id", item.pick.id);
      li.remove();
    });

    li.querySelector<HTMLButtonElement>(".revisit-love")!.addEventListener("click", async () => {
      const nowStr = new Date().toISOString();
      const nextStep = step + 1;
      const nextDays = REVISIT_DAYS[nextStep];
      const updates: Record<string, any> = {
        revisit_step: nextStep,
        last_revisited_at: nowStr,
        skipped_revisits: 0,
      };

      if (step >= 1 && !item.pick.loved_at) {
        updates.loved_at = nowStr;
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

function renderNowPlaying(container: HTMLElement, albums: DeckAlbum[]) {
  const np = container.querySelector("#now-playing");
  if (!np) return;
  const currentId = player.getCurrentTrackId();

  let currentTrack: Track | null = null;
  let currentRelease: Release | null = null;
  for (const a of albums) {
    const t = a.tracks.find((t) => t.id === currentId);
    if (t) { currentTrack = t; currentRelease = a.release; break; }
  }

  if (!currentTrack || !currentRelease || !player.isPlaying()) {
    np.innerHTML = "";
    return;
  }

  np.innerHTML = `
    <div class="now-playing">
      <div class="np-cover">
        ${currentRelease.cover_url ? `<img src="${currentRelease.cover_url}" alt="" />` : ""}
      </div>
      <div class="np-info">
        <p class="np-track">${escapeMarkup(currentTrack.title)}</p>
        <p class="np-artist">${escapeMarkup(currentRelease.artist)}</p>
        <div class="np-progress">
          <div class="np-bar" style="width: ${(player.getCurrentTime() / player.getDuration()) * 100}%"></div>
        </div>
      </div>
    </div>
  `;
}
