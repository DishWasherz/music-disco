import { supabase } from "../supabase";
import { navigate } from "../router";
import type { Pick, Track, Release, Note } from "../types";

type View = "entries" | "wall";

let currentView: View = "entries";

const STUCK_DAYS = 30;

function daysSince(dateStr: string): number {
  return Math.floor((Date.now() - new Date(dateStr).getTime()) / 86_400_000);
}

function getStuckBadge(pick: Pick): { label: string; css: string } {
  if (pick.status === "let_go") return { label: "Faded", css: "faded" };
  if (pick.retired) return { label: "Retired", css: "retired" };
  if (pick.kept_at && daysSince(pick.kept_at) >= STUCK_DAYS) return { label: "Stuck", css: "stuck" };
  return { label: "Kept", css: "kept" };
}

export async function renderJournal(container: HTMLElement) {
  container.innerHTML = `
    <header class="screen-header journal-header">
      <h1>Journal</h1>
    </header>
    <div class="view-toggle">
      <button class="view-btn active" data-view="entries">Entries</button>
      <button class="view-btn" data-view="wall">Wall</button>
    </div>
    <div id="journal-stuck-summary"></div>
    <div id="journal-content"></div>
  `;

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
  content.innerHTML = '<p class="loading">Loading…</p>';

  const { data: picks } = await supabase
    .from("picks")
    .select("*, track:tracks(*, release:releases(*))")
    .in("status", ["kept", "let_go"])
    .order("kept_at", { ascending: false });

  const items = (picks || [])
    .filter((p: any) => p.track?.release)
    .map((p: any) => ({
      pick: p as Pick,
      track: p.track as Track,
      release: p.track.release as Release,
    }));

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
    content.innerHTML = '<p class="empty">Nothing in the journal yet. Keep or let go of tracks on deck.</p>';
    return;
  }

  // Stuck summary
  const stuckCount = items.filter((i) => getStuckBadge(i.pick).css === "stuck").length;
  const fadedCount = items.filter((i) => getStuckBadge(i.pick).css === "faded").length;
  const keptCount = items.filter((i) => i.pick.status === "kept" && !i.pick.retired).length;

  summary.innerHTML = `
    <div class="stuck-summary">
      <span class="stuck-stat"><strong>${stuckCount}</strong> stuck</span>
      <span class="stuck-stat"><strong>${fadedCount}</strong> faded</span>
      <span class="stuck-stat"><strong>${keptCount}</strong> kept</span>
    </div>
  `;

  if (currentView === "wall") {
    renderWall(content, items);
  } else {
    renderEntries(content, items, notesByRelease);
  }
}

function renderEntries(
  content: Element,
  items: Array<{ pick: Pick; track: Track; release: Release }>,
  notesByRelease: Map<string, Note[]>
) {
  content.innerHTML = "";

  for (const item of items) {
    const notes = notesByRelease.get(item.release.id) || [];
    const badge = getStuckBadge(item.pick);
    const dateStr = item.pick.kept_at
      ? new Date(item.pick.kept_at).toLocaleDateString("en-GB", { day: "numeric", month: "short" })
      : "";

    const card = document.createElement("div");
    card.className = "journal-entry";
    card.innerHTML = `
      <div class="je-cover" role="button" data-release-id="${item.release.id}">
        ${item.release.cover_url ? `<img src="${item.release.cover_url}" alt="" loading="lazy" />` : '<div class="no-cover small"></div>'}
      </div>
      <div class="je-info">
        <p class="je-date">${dateStr}</p>
        <p class="je-track">${item.track.title}</p>
        <p class="je-artist">${item.release.artist}</p>
        <span class="badge ${badge.css}">${badge.label}</span>
        ${notes.length ? `<p class="je-note handwritten">${notes[0].body}</p>` : ""}
      </div>
    `;

    card.querySelector("[data-release-id]")!.addEventListener("click", () => {
      navigate(`/record/${item.release.id}`);
    });

    content.appendChild(card);
  }
}

function renderWall(
  content: Element,
  items: Array<{ pick: Pick; track: Track; release: Release }>
) {
  const seen = new Set<string>();
  content.innerHTML = '<div class="wall-grid"></div>';
  const grid = content.querySelector(".wall-grid")!;

  for (const item of items) {
    if (seen.has(item.release.id)) continue;
    seen.add(item.release.id);

    if (!item.release.cover_url) continue;
    const img = document.createElement("img");
    img.className = "wall-cover";
    img.src = item.release.cover_url;
    img.alt = `${item.release.artist} – ${item.release.title}`;
    img.loading = "lazy";
    img.addEventListener("click", () => navigate(`/record/${item.release.id}`));
    grid.appendChild(img);
  }
}
