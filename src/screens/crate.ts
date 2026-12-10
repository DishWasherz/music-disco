import { supabase } from "../supabase";
import { navigate } from "../router";
import type { Release, Entry, Mention } from "../types";

type Filter = "all" | "new" | "friends" | "dossiers";

let currentFilter: Filter = "all";

export async function renderCrate(container: HTMLElement) {
  container.innerHTML = `
    <header class="screen-header crate-header">
      <h1>The Crate</h1>
    </header>
    <div class="filter-chips">
      <button class="chip active" data-filter="all">All</button>
      <button class="chip" data-filter="new">New</button>
      <button class="chip" data-filter="friends">From friends</button>
      <button class="chip" data-filter="dossiers">Deep dives</button>
    </div>
    <div id="crate-grid" class="crate-grid"></div>
  `;

  const chips = container.querySelectorAll<HTMLButtonElement>(".chip");
  chips.forEach((chip) => {
    chip.addEventListener("click", () => {
      chips.forEach((c) => c.classList.remove("active"));
      chip.classList.add("active");
      currentFilter = chip.dataset.filter as Filter;
      loadAlbums(container);
    });
  });

  await loadAlbums(container);
}

async function loadAlbums(container: HTMLElement) {
  const grid = container.querySelector<HTMLDivElement>("#crate-grid")!;
  grid.innerHTML = '<p class="loading">Loading…</p>';

  // Check auth state
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) {
    grid.innerHTML = '<p class="error">Not signed in — please refresh and sign in.</p>';
    return;
  }

  // Fetch entries with their releases
  const statuses = currentFilter === "new" ? ["new"] : ["new", "later"];
  const { data: entries, error } = await supabase
    .from("entries")
    .select("*, release:releases(*)")
    .in("status", statuses)
    .limit(100);

  if (error) {
    grid.innerHTML = `<p class="error">Query error: ${error.message} (${error.code})</p>`;
    return;
  }

  if (!entries?.length) {
    // Debug: try a simple count
    const { count, error: countErr } = await supabase
      .from("entries")
      .select("*", { count: "exact", head: true });
    grid.innerHTML = `<p class="empty">No records in the crate. (Total entries: ${count ?? "err: " + countErr?.message})</p>`;
    return;
  }

  // Fetch mentions for all those releases
  const releaseIds = entries
    .map((e: any) => e.release?.id)
    .filter(Boolean) as string[];

  const { data: mentions } = releaseIds.length
    ? await supabase
        .from("mentions")
        .select("*")
        .in("release_id", releaseIds)
    : { data: [] };

  const mentionsByRelease = new Map<string, Mention[]>();
  for (const m of (mentions || []) as Mention[]) {
    if (!mentionsByRelease.has(m.release_id)) mentionsByRelease.set(m.release_id, []);
    mentionsByRelease.get(m.release_id)!.push(m);
  }

  // Filter by source if needed
  let filtered = entries as Array<Entry & { release: Release }>;

  if (currentFilter === "friends") {
    filtered = filtered.filter((e) => {
      const ms = mentionsByRelease.get(e.release_id) || [];
      return ms.some((m) => m.source === "manual");
    });
  }

  if (!filtered.length) {
    grid.innerHTML = '<p class="empty">No records match this filter.</p>';
    return;
  }

  grid.innerHTML = "";
  for (const entry of filtered) {
    const r = entry.release;
    if (!r) continue;
    const releaseMentions = mentionsByRelease.get(r.id) || [];

    const card = document.createElement("button");
    card.className = "crate-card";
    card.addEventListener("click", () => navigate(`/record/${r.id}`));

    const stickers = releaseMentions
      .map((m) => {
        if (m.source === "telerama") {
          return `<span class="sticker telerama">${m.grade || "T"}</span>`;
        }
        if (m.source === "qobuz") {
          return `<span class="sticker qobuz">${m.kind?.split(" ")[0] || "Q"}</span>`;
        }
        if (m.source === "manual") {
          return `<span class="sticker manual">${m.recommended_by || "Reco"}</span>`;
        }
        return "";
      })
      .join("");

    card.innerHTML = `
      <div class="card-cover">
        ${r.cover_url ? `<img src="${r.cover_url}" alt="" loading="lazy" />` : '<div class="no-cover"></div>'}
        <div class="stickers">${stickers}</div>
      </div>
      <p class="card-artist">${r.artist}</p>
      <p class="card-title">${r.title}</p>
    `;

    grid.appendChild(card);
  }
}
