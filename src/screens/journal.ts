import { escapeMarkup } from "../escape-markup";
import { supabase } from "../supabase";
import { navigate } from "../router";
import { appendReviewClippings } from "../review-clippings";
import type { Pick, Track, Release, Note, Entry, Mention } from "../types";

type View = "entries" | "wall";

let currentView: View = "entries";
let journalQuery = "";

function searchText(value: string) {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

interface JournalItem {
  release: Release;
  mentions: Mention[];
  pick: Pick | null;
  track: Track | null;
  entry: Entry | null;
  badge: { label: string; css: string };
  date: string;
}

function getPickBadge(pick: Pick): { label: string; css: string } {
  if (pick.retired && pick.skipped_revisits >= 2) return { label: "Faded", css: "faded" };
  if (pick.retired) return { label: "Retired", css: "retired" };
  if (pick.loved_at) return { label: "Stuck", css: "stuck" };
  if (pick.skipped_revisits >= 2) return { label: "Faded", css: "faded" };
  return { label: "", css: "" };
}

export async function renderJournal(container: HTMLElement) {
  container.innerHTML = `
    <header class="screen-header journal-header">
      <div class="header-row">
        <h1>Journal</h1>
        <button class="sources-link" id="go-sources">Sources</button>
      </div>
    </header>
    <div class="view-toggle">
      <button class="view-btn${currentView === "entries" ? " active" : ""}" data-view="entries">Entries</button>
      <button class="view-btn${currentView === "wall" ? " active" : ""}" data-view="wall">Wall</button>
    </div>
    <input type="search" id="journal-search" class="crate-search journal-search"
      aria-label="Search Journal" placeholder="Search artist, album, track or notes">
    <p id="journal-action-status" role="status" hidden></p>
    <div id="journal-stuck-summary"></div>
    <div id="journal-content"></div>
  `;

  container.querySelector("#go-sources")!.addEventListener("click", () => navigate("/sources"));

  await loadJournal(container);
}

async function loadJournal(container: HTMLElement) {
  const content = container.querySelector("#journal-content")!;
  const summary = container.querySelector("#journal-stuck-summary")!;
  const search = container.querySelector<HTMLInputElement>("#journal-search")!;
  const actionStatus = container.querySelector<HTMLElement>("#journal-action-status")!;
  search.value = journalQuery;
  search.oninput = () => { journalQuery = search.value; };
  content.innerHTML = '<p class="loading">Loading...</p>';

  const [kept, letGo, onDeck] = await Promise.all([
    supabase.from("picks").select("*, track:tracks(*, release:releases(*, mentions(*)))")
      .eq("status", "kept").order("kept_at", { ascending: false }),
    supabase.from("entries").select("*, release:releases(*)")
      .eq("status", "let_go").order("decided_at", { ascending: false }),
    supabase.from("entries").select("release_id").eq("status", "on_deck"),
  ]);
  if (!content.isConnected) return;
  if (kept.error || letGo.error || onDeck.error) {
    content.innerHTML = '<p class="error">Couldn’t load the Journal. Try again.</p>';
    return;
  }
  const onDeckIds = new Set(onDeck.data.map(({ release_id }) => release_id));

  const pickItems: JournalItem[] = kept.data
    .filter((p: any) => p.track?.release)
    .map((p: any) => ({
      release: p.track.release as Release,
      mentions: p.track.release.mentions || [],
      pick: p as Pick,
      track: p.track as Track,
      entry: null,
      badge: getPickBadge(p as Pick),
      date: (p as Pick).kept_at || "",
    }));

  const letGoItems: JournalItem[] = letGo.data
    .filter((e: any) => e.release)
    .map((e: any) => ({
      release: e.release as Release,
      mentions: [],
      pick: null,
      track: null,
      entry: e as Entry,
      badge: { label: "Let go", css: "let-go" },
      date: (e as Entry).decided_at || "",
    }));

  // Merge and sort by date descending
  const items = [...pickItems, ...letGoItems].sort((a, b) =>
    b.date.localeCompare(a.date)
  );

  const releaseIds = [...new Set(items.map((i) => i.release.id))];
  const { data: notes } = releaseIds.length
    ? await supabase
        .from("notes")
        .select("*")
        .in("release_id", releaseIds)
        .order("created_at", { ascending: false })
    : { data: [] };
  if (!content.isConnected) return;

  const notesByRelease = new Map<string, Note[]>();
  for (const n of (notes || []) as Note[]) {
    if (!n.release_id) continue;
    if (!notesByRelease.has(n.release_id)) notesByRelease.set(n.release_id, []);
    notesByRelease.get(n.release_id)!.push(n);
  }

  if (!items.length) {
    summary.innerHTML = "";
    content.innerHTML = '<p class="empty">Nothing in the journal yet. Keep or let go of albums on deck.</p>';
    return;
  }

  const stuckCount = items.filter((i) => i.badge.css === "stuck").length;
  const fadedCount = items.filter((i) => i.badge.css === "faded").length;
  const keptCount = items.filter((i) => i.pick && !i.pick.retired).length;
  const letGoCount = letGoItems.length;

  // What stuck this month
  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
  const stuckThisMonth = items.filter((i) =>
    i.badge.css === "stuck" && i.pick?.loved_at && i.pick.loved_at >= monthStart
  );

  const stuckPanel = stuckThisMonth.length
    ? `<div class="stuck-month">
        <h3>What stuck this month</h3>
        <div class="stuck-month-list">
          ${stuckThisMonth.map((i) => `
            <div class="stuck-month-item">
              ${i.release.cover_url ? `<img src="${i.release.cover_url}" alt="" class="stuck-month-cover" />` : ""}
              <span>${i.track?.title || i.release.title} · ${i.release.artist}</span>
            </div>
          `).join("")}
        </div>
      </div>`
    : "";

  summary.innerHTML = `
    <div class="stuck-summary">
      <span class="stuck-stat"><strong>${stuckCount}</strong> stuck</span>
      <span class="stuck-stat"><strong>${fadedCount}</strong> faded</span>
      <span class="stuck-stat"><strong>${keptCount}</strong> kept</span>
      <span class="stuck-stat"><strong>${letGoCount}</strong> let go</span>
    </div>
    ${stuckPanel}
  `;

  let returning = false;
  const buttons = container.querySelectorAll<HTMLButtonElement>(".view-btn");

  function renderSelection() {
    const query = searchText(journalQuery.trim());
    const matches = items.filter((item) => !query || [
      item.release.artist, item.release.title, item.track?.title ?? "",
      ...(notesByRelease.get(item.release.id) ?? []).map(({ body }) => body),
    ].some((value) => searchText(value).includes(query)));

    if (!matches.length) {
      content.innerHTML = '<p class="empty">No Journal entries match your search.</p>';
      return;
    }
    if (currentView === "wall") renderWall(content, matches);
    else renderEntries(content, matches, notesByRelease, query, onDeckIds, returning, returnToDeck);
  }

  async function returnToDeck(releaseId: string) {
    if (returning || onDeckIds.has(releaseId)) return;
    returning = true;
    actionStatus.hidden = true;
    renderSelection();
    const { error } = await supabase.rpc("return_journal_album_to_deck", { target_release: releaseId });
    if (!content.isConnected) return;
    returning = false;
    actionStatus.textContent = error ? "Couldn’t send the album back to On Deck. Try again." : "Added to the end of On Deck.";
    actionStatus.classList.toggle("error", Boolean(error));
    actionStatus.hidden = false;
    if (error) renderSelection();
    else await loadJournal(container);
  }

  search.oninput = () => {
    journalQuery = search.value;
    renderSelection();
  };
  buttons.forEach((button) => {
    button.onclick = () => {
      currentView = button.dataset.view as View;
      buttons.forEach((item) => item.classList.toggle("active", item === button));
      renderSelection();
    };
  });
  renderSelection();
}

function renderEntries(
  content: Element,
  items: JournalItem[],
  notesByRelease: Map<string, Note[]>,
  query: string,
  onDeckIds: Set<string>,
  returning: boolean,
  returnToDeck: (releaseId: string) => void,
) {
  content.innerHTML = "";
  const shownActions = new Set<string>();

  for (const item of items) {
    const notes = notesByRelease.get(item.release.id) || [];
    const note = (query && notes.find(({ body }) => searchText(body).includes(query))) || notes[0];
    const dateStr = item.date
      ? new Date(item.date).toLocaleDateString("en-GB", { day: "numeric", month: "short" })
      : "";

    const isLetGo = item.badge.css === "let-go";

    const card = document.createElement("div");
    card.className = `journal-entry${isLetGo ? " je-let-go" : ""}`;
    card.innerHTML = `
      <div class="je-cover" role="button" data-release-id="${item.release.id}">
        ${item.release.cover_url ? `<img src="${item.release.cover_url}" alt="" loading="lazy" />` : '<div class="no-cover small"></div>'}
      </div>
      <div class="je-info">
        <p class="je-date">${dateStr}</p>
        <p class="je-track">${item.track ? item.track.title : item.release.title}</p>
        <p class="je-artist">${item.release.artist}</p>
        ${item.badge.label ? `<span class="badge ${item.badge.css}">${item.badge.label}</span>` : ""}
        ${note ? `<p class="je-note note-body">${escapeMarkup(note.body)}</p>` : ""}
      </div>
    `;

    const info = card.querySelector(".je-info")!;
    appendReviewClippings(info, item.mentions);

    const releaseId = item.release.id;
    if (!shownActions.has(releaseId)) {
      shownActions.add(releaseId);
      if (onDeckIds.has(releaseId)) {
        const badge = document.createElement("span");
        badge.className = "badge on-deck";
        badge.textContent = "On Deck";
        info.append(badge);
      } else {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "je-deck-action";
        button.textContent = "Send back to On Deck";
        button.disabled = returning;
        button.addEventListener("click", () => returnToDeck(releaseId));
        info.append(button);
      }
    }

    card.querySelector("[data-release-id]")!.addEventListener("click", () => {
      navigate(`/record/${item.release.id}`);
    });

    content.appendChild(card);
  }
}

function renderWall(content: Element, items: JournalItem[]) {
  const seen = new Set<string>();
  content.innerHTML = '<div class="wall-grid"></div>';
  const grid = content.querySelector(".wall-grid")!;

  for (const item of items) {
    if (seen.has(item.release.id)) continue;
    seen.add(item.release.id);

    if (!item.release.cover_url) continue;
    const img = document.createElement("img");
    img.className = `wall-cover${item.badge.css === "let-go" ? " wall-let-go" : ""}`;
    img.src = item.release.cover_url;
    img.alt = `${item.release.artist} - ${item.release.title}`;
    img.loading = "lazy";
    img.addEventListener("click", () => navigate(`/record/${item.release.id}`));
    grid.appendChild(img);
  }
}
