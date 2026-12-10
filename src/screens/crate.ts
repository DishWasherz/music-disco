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

  let query = supabase
    .from("entries")
    .select("*, release:releases(*), mentions:mentions(*)")
    .in("status", currentFilter === "new" ? ["new"] : ["new", "later"])
    .order("created_at", { referencedTable: "releases", ascending: false })
    .limit(60);

  if (currentFilter === "friends") {
    query = supabase
      .from("entries")
      .select("*, release:releases!inner(*), mentions:mentions!inner(*)")
      .in("status", ["new", "later"])
      .eq("mentions.source", "manual")
      .limit(60);
  }

  const { data, error } = await query;

  if (error) {
    grid.innerHTML = `<p class="error">${error.message}</p>`;
    return;
  }

  if (!data?.length) {
    grid.innerHTML = '<p class="empty">No records in the crate yet.</p>';
    return;
  }

  grid.innerHTML = "";
  for (const entry of data as Array<Entry & { release: Release; mentions: Mention[] }>) {
    const r = entry.release;
    if (!r) continue;
    const mentions = entry.mentions || [];

    const card = document.createElement("button");
    card.className = "crate-card";
    card.addEventListener("click", () => navigate(`/record/${r.id}`));

    const stickers = mentions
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
