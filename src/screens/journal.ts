import { escapeMarkup } from "../escape-markup";
import { supabase } from "../supabase";
import { navigate } from "../router";
import { appendReviewClippings } from "../review-clippings";
import type { Pick, Track, Release, Note, Entry, Mention } from "../types";

type View = "entries" | "wall";

let currentView: View = "entries";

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
      <button class="view-btn active" data-view="entries">Entries</button>
      <button class="view-btn" data-view="wall">Wall</button>
    </div>
    <div id="journal-stuck-summary"></div>
    <div id="journal-content"></div>
  `;

  container.querySelector("#go-sources")!.addEventListener("click", () => navigate("/sources"));

  container.querySelectorAll<HTMLButtonElement>(".view-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      container.querySelectorAll(".view-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      currentView = btn.dataset.view as View;
      loadJournal(container);
    });
  });

  await loadJournal(container);
}

async function loadJournal(container: HTMLElement) {
  const content = container.querySelector("#journal-content")!;
  const summary = container.querySelector("#journal-stuck-summary")!;
  content.innerHTML = '<p class="loading">Loading...</p>';

  // Kept tracks (via picks)
  const { data: picks } = await supabase
    .from("picks")
    .select("*, track:tracks(*, release:releases(*, mentions(*)))")
    .eq("status", "kept")
    .order("kept_at", { ascending: false });

  const pickItems: JournalItem[] = (picks || [])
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

  // Let-go albums (entries with let_go, no picks)
  const { data: letGoEntries } = await supabase
    .from("entries")
    .select("*, release:releases(*)")
    .eq("status", "let_go")
    .order("decided_at", { ascending: false });

  const letGoItems: JournalItem[] = (letGoEntries || [])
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

  if (currentView === "wall") {
    renderWall(content, items);
  } else {
    renderEntries(content, items, notesByRelease);
  }
}

function renderEntries(
  content: Element,
  items: JournalItem[],
  notesByRelease: Map<string, Note[]>,
) {
  content.innerHTML = "";

  for (const item of items) {
    const notes = notesByRelease.get(item.release.id) || [];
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
        ${notes.length ? `<p class="je-note note-body">${escapeMarkup(notes[0].body)}</p>` : ""}
      </div>
    `;

    appendReviewClippings(card.querySelector(".je-info")!, item.mentions);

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
