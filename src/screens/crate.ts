import { renderGenreTag } from "../genre-tag";
import { escapeMarkup } from "../escape-markup";
import { outletForMention, qobuzStickerLabel } from "../sources";
import { supabase } from "../supabase";
import { getCurrentPath, navigate } from "../router";
import { saveAlbumDecision, showDecisionUndo } from "../album-decisions";
import { crateBucket } from "../crate-rules.mjs";
import { readRows } from "../release-matching.mjs";
import { isYearEndListMention } from "../year-end-card.mjs";
import { isYearEndRoundup, renderRoundupCard, roundupAlbums, type Roundup } from "./roundup";
import { getCratePosition, openCrateRecord, type CratePosition } from "../crate-navigation";
import type { Release, Entry, Mention } from "../types";

interface Filters {
  when: "recent" | "backlog";
  genre: string | null;
  source: string | null;
  kind: "all" | "new" | "friends" | "dossiers";
  sort: "newest" | "oldest";
  search: string;
}

const STORAGE_KEY = "disco-crate-filters";
const FOUR_WEEKS_MS = 28 * 24 * 60 * 60 * 1000;

function loadFilters(): Filters {
  const defaults: Filters = { when: "recent", genre: null, source: null, kind: "all", sort: "newest", search: "" };
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) return { ...defaults, ...JSON.parse(saved) };
  } catch { /* ignore */ }
  return defaults;
}

function saveFilters(f: Filters) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(f));
}

let filters = loadFilters();
filters.search = "";
if (filters.source) filters.source = outletForMention(filters.source);
let albumLoadId = 0;
let albumLoadController: AbortController | undefined;

type CrateEntry = Entry & { release: (Release & { mentions: Mention[] }) | null };

export function openCrateForSource(source: string) {
  filters = { ...filters, source, genre: null, kind: "all", search: "" };
  saveFilters(filters);
  navigate("/crate");
}

export async function renderCrate(container: HTMLElement) {
  const position = getCratePosition();
  if (position) filters.search = position.search;
  container.innerHTML = `
    <header class="screen-header crate-header">
      <div class="header-row">
        <h1>The Crate</h1>
        <button class="sources-link" id="go-sources">Sources</button>
      </div>
    </header>
    <div class="crate-toolbar">
      <div class="when-toggle">
        <button class="when-btn ${filters.when === "recent" ? "active" : ""}" data-when="recent">This month</button>
        <button class="when-btn ${filters.when === "backlog" ? "active" : ""}" data-when="backlog">Backlog</button>
      </div>
      <button class="filter-toggle-btn" id="open-filters">Filters</button>
    </div>
    <div class="filter-sheet" id="filter-sheet" hidden>
      <div class="filter-group">
        <h4>Type</h4>
        <div class="filter-chips">
          ${["all", "new", "friends", "dossiers"].map((k) => {
            const labels: Record<string, string> = { all: "All", new: "New", friends: "From friends", dossiers: "Deep dives" };
            return `<button class="chip ${filters.kind === k ? "active" : ""}" data-kind="${k}">${labels[k]}</button>`;
          }).join("")}
        </div>
      </div>
      <div class="filter-group" id="genre-filters"></div>
      <div class="filter-group" id="source-filters"></div>
    </div>
    <div class="crate-search-sort">
      <input type="text" id="crate-search" class="crate-search" placeholder="Search artist or album..." />
      <button class="sort-btn" id="sort-toggle">${filters.sort === "newest" ? "Newest" : "Oldest"}</button>
    </div>
    <div class="active-filters" id="active-filters"></div>
    <div id="crate-grid" class="crate-grid"></div>
  `;

  container.querySelector("#go-sources")!.addEventListener("click", () => navigate("/sources"));

  // When toggle
  container.querySelectorAll<HTMLButtonElement>(".when-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      container.querySelectorAll(".when-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      filters.when = btn.dataset.when as Filters["when"];
      saveFilters(filters);
      loadAlbums(container);
    });
  });

  // Search
  let searchTimeout: ReturnType<typeof setTimeout>;
  const searchInput = container.querySelector<HTMLInputElement>("#crate-search")!;
  searchInput.value = filters.search;
  searchInput.addEventListener("input", () => {
    clearTimeout(searchTimeout);
    searchTimeout = setTimeout(() => {
      if (!searchInput.isConnected) return;
      filters.search = searchInput.value.trim();
      saveFilters(filters);
      loadAlbums(container);
    }, 300);
  });

  // Sort toggle
  container.querySelector("#sort-toggle")!.addEventListener("click", () => {
    filters.sort = filters.sort === "newest" ? "oldest" : "newest";
    const btn = container.querySelector<HTMLButtonElement>("#sort-toggle")!;
    btn.textContent = filters.sort === "newest" ? "Newest" : "Oldest";
    saveFilters(filters);
    loadAlbums(container);
  });

  // Filter sheet toggle
  const sheet = container.querySelector<HTMLDivElement>("#filter-sheet")!;
  container.querySelector("#open-filters")!.addEventListener("click", () => {
    sheet.hidden = !sheet.hidden;
  });

  // Kind chips
  container.querySelectorAll<HTMLButtonElement>("[data-kind]").forEach((btn) => {
    btn.addEventListener("click", () => {
      container.querySelectorAll("[data-kind]").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      filters.kind = btn.dataset.kind as Filters["kind"];
      saveFilters(filters);
      loadAlbums(container);
    });
  });

  if (!position) window.scrollTo(0, 0);
  await loadAlbums(container, position);
}

async function loadAlbums(container: HTMLElement, position?: CratePosition) {
  const loadId = ++albumLoadId;
  albumLoadController?.abort();
  const { signal } = albumLoadController = new AbortController();
  const grid = container.querySelector<HTMLDivElement>("#crate-grid")!;
  grid.innerHTML = '<p class="loading">Loading...</p>';

  // Fetch enabled sources
  const { data: sourceRows, error: sourcesError } = await supabase
    .from("sources")
    .select("id, enabled")
    .abortSignal(signal);
  if (loadId !== albumLoadId || !grid.isConnected) return;
  if (sourcesError) {
    grid.innerHTML = '<p class="error">Couldn’t load the Crate. Try again.</p>';
    return;
  }
  const enabledSourceIds = new Set((sourceRows || []).filter((source) => source.enabled).map((source) => source.id));

  // Map source table IDs to mentions.source values
  const sourceIdToMentionSource: Record<string, string> = {
    qobuz_semaine: "qobuz", qobuz_qobuzissime: "qobuz", qobuz_chronique: "qobuz",
    qobuz_roundup: "qobuz", qobuz_grands_angles: "qobuz", qobuz_interview: "qobuz_interview",
    telerama: "telerama", tiny_desk: "tiny_desk", tsfjazz: "tsfjazz",
    year_end_2026: "year_end",
    nova: "nova", rough_trade: "rough_trade", aquarium_drunkard: "aquarium_drunkard",

    bandcamp_jazz: "bandcamp", bandcamp_soul: "bandcamp", bandcamp_folk: "bandcamp",
    bandcamp_reissues: "bandcamp", bandcamp_beats: "bandcamp", bandcamp_hiphop: "bandcamp",
  };
  const enabledMentionSources = new Set<string>();
  enabledMentionSources.add("manual");
  for (const sid of enabledSourceIds) {
    const ms = sourceIdToMentionSource[sid];
    if (ms) enabledMentionSources.add(ms);
  }

  const statuses = filters.kind === "new" ? ["new"] : ["new", "later"];
  const [entryRows, roundupRows] = await Promise.allSettled([
    readRows<CrateEntry>(supabase, "entries", "*, release:releases(*, mentions(*))",
      (query) => query.in("status", statuses).abortSignal(signal)),
    enabledSourceIds.has("qobuz_roundup") || enabledSourceIds.has("year_end_2026")
      ? readRows<Roundup>(supabase, "dossiers",
        "id, title, url, published_on, mentions(context, summary, source, kind, url, release:releases(id, artist, title, cover_url, genre, created_at))",
        (query) => query.eq("type", "roundup").in("mentions.source", ["qobuz", "year_end"]).abortSignal(signal))
      : Promise.resolve([]),
  ]);
  if (loadId !== albumLoadId || !grid.isConnected) return;
  if (entryRows.status === "rejected" || roundupRows.status === "rejected") {
    grid.innerHTML = '<p class="error">Couldn’t load the Crate. Try again.</p>';
    return;
  }
  const entries = entryRows.value;

  const mentionsByRelease = new Map<string, Mention[]>(
    entries.map((entry) => [entry.release_id, entry.release?.mentions || []]),
  );

  const now = new Date();
  const cutoff = new Date(now.getTime() - FOUR_WEEKS_MS).toISOString().slice(0, 10);
  const today = now.toISOString().slice(0, 10);

  let filtered = entries.filter((entry) =>
    crateBucket(mentionsByRelease.get(entry.release_id) || [], cutoff, today) === filters.when);
  const availableRoundups = roundupRows.value.filter((roundup) =>
    enabledSourceIds.has(isYearEndRoundup(roundup) ? "year_end_2026" : "qobuz_roundup") && roundupAlbums(roundup).length,
  );
  const roundups = availableRoundups.filter((roundup) => {
    if (filters.source && filters.source !== (isYearEndRoundup(roundup) ? "year_end" : "qobuz")) return false;
    if (filters.kind !== "all" && filters.kind !== "new") return false;
    const date = roundup.published_on ?? "";
    const recent = date >= cutoff && date <= today;
    if (recent !== (filters.when === "recent")) return false;
    const albums = roundupAlbums(roundup);
    if (!albums.length) return false;
    if (filters.genre && !albums.some(({ release }) => release.genre === filters.genre)) return false;
    const search = filters.search.toLowerCase();
    return !search || roundup.title.toLowerCase().includes(search) || albums.some(({ release }) =>
      release.artist.toLowerCase().includes(search) || release.title.toLowerCase().includes(search));
  });
  roundups.sort((a, b) => {
    if (!a.published_on || !b.published_on) return Number(!a.published_on) - Number(!b.published_on);
    return filters.sort === "oldest"
      ? a.published_on.localeCompare(b.published_on)
      : b.published_on.localeCompare(a.published_on);
  });

  // Kind filter
  if (filters.kind === "friends") {
    filtered = filtered.filter((e) => {
      const ms = mentionsByRelease.get(e.release_id) || [];
      return ms.some((m) => m.source === "manual");
    });
  }

  // Genre filter
  if (filters.genre) {
    filtered = filtered.filter((e) => e.release?.genre === filters.genre);
  }

  // Source filter
  if (filters.source) {
    filtered = filtered.filter((e) => {
      const ms = mentionsByRelease.get(e.release_id) || [];
      return ms.some((m) => outletForMention(m.source) === filters.source);
    });
  }

  // Hide records from disabled sources (unless also mentioned by an enabled source)
  filtered = filtered.filter((e) => {
    const ms = mentionsByRelease.get(e.release_id) || [];
    return ms.some((m) => enabledMentionSources.has(m.source) && !isYearEndListMention(m));
  });

  // Text search
  if (filters.search) {
    const q = filters.search.toLowerCase();
    filtered = filtered.filter((e) =>
      e.release?.artist?.toLowerCase().includes(q) ||
      e.release?.title?.toLowerCase().includes(q)
    );
  }

  // Sort
  filtered.sort((a, b) => {
    const aDate = a.release?.created_at || "";
    const bDate = b.release?.created_at || "";
    return filters.sort === "newest"
      ? bDate.localeCompare(aDate)
      : aDate.localeCompare(bDate);
  });

  renderFilterOptions(container, entries, mentionsByRelease, enabledMentionSources, availableRoundups);
  renderActiveFilters(container);

  if (!filtered.length && !roundups.length) {
    grid.innerHTML = '<p class="empty">No records match these filters.</p>';
    return;
  }

  grid.replaceChildren(...roundups.map(renderRoundupCard));
  for (const entry of filtered) {
    const r = entry.release;
    if (!r) continue;
    const releaseMentions = mentionsByRelease.get(r.id) || [];

    const card = document.createElement("button");
    card.className = "crate-card";
    card.dataset.entryId = entry.id;
    function getPosition(): CratePosition {
      const cards = [...grid.querySelectorAll<HTMLButtonElement>(".crate-card[data-entry-id]")];
      const index = cards.indexOf(card);
      return {
        entryId: entry.id,
        nextEntryId: cards[index + 1]?.dataset.entryId,
        index,
        offset: card.getBoundingClientRect().top,
        scrollTop: window.scrollY,
        search: filters.search,
      };
    }
    card.addEventListener("click", () => openCrateRecord(r.id, getPosition()));

    const seenSources = new Set<string>();
    const stickers = releaseMentions
      .filter((m) => {
        const key = m.source === "year_end" ? "year_end" : m.source === "telerama" ? "telerama" : m.source === "qobuz" ? "qobuz" : `manual:${m.recommended_by}`;
        if (seenSources.has(key)) return false;
        seenSources.add(key);
        return true;
      })
      .map((m) => {
        if (m.source === "telerama") {
          return `<span class="sticker telerama">${m.grade || "T"}</span>`;
        }
        if (m.source === "qobuz") {
          return `<span class="sticker qobuz">${escapeMarkup(qobuzStickerLabel(m.kind))}</span>`;
        }
        if (m.source === "year_end") {
          return '<span class="sticker year_end">Year-end</span>';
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
        ${renderGenreTag(r.genre, true)}
        <div class="stickers">${stickers}</div>
      </div>
      <p class="card-artist">${r.artist}</p>
      <p class="card-title">${r.title}</p>
    `;

    const tile = document.createElement("div");
    tile.className = "crate-tile";
    const dismiss = document.createElement("button");
    dismiss.type = "button";
    dismiss.className = "crate-dismiss";
    dismiss.setAttribute("aria-label", `Dismiss ${r.title} from Crate`);
    dismiss.title = "Not for me";
    dismiss.innerHTML = '<span aria-hidden="true">×</span>';
    const errorMessage = document.createElement("p");
    errorMessage.className = "crate-dismiss-error";
    errorMessage.setAttribute("role", "status");
    errorMessage.hidden = true;

    dismiss.addEventListener("click", async () => {
      const currentPosition = getPosition();
      dismiss.disabled = card.disabled = true;
      errorMessage.hidden = true;
      try {
        const receipt = await saveAlbumDecision(r.id, entry.id, "not_for_me");
        if (tile.isConnected) {
          tile.remove();
          if (!grid.children.length) grid.innerHTML = '<p class="empty">No records match these filters.</p>';
          restoreCratePosition(grid, currentPosition);
        } else if (getCurrentPath() === "/crate") {
          void loadAlbums(container);
        }
        showDecisionUndo("Marked Not for me", receipt, () => {
          if (getCurrentPath() === "/crate") {
            void loadAlbums(container, currentPosition.search === filters.search ? currentPosition : undefined);
          }
        });
      } catch {
        errorMessage.textContent = "Couldn’t dismiss. Try again.";
        errorMessage.hidden = false;
        dismiss.disabled = card.disabled = false;
      }
    });

    tile.append(card, dismiss, errorMessage);
    grid.append(tile);
  }

  if (position) restoreCratePosition(grid, position);
}

function restoreCratePosition(grid: HTMLElement, position: CratePosition) {
  const cards = [...grid.querySelectorAll<HTMLButtonElement>(".crate-card[data-entry-id]")];
  const anchor = cards.find((card) => card.dataset.entryId === position.entryId)
    ?? cards.find((card) => card.dataset.entryId === position.nextEntryId)
    ?? cards[Math.min(position.index, cards.length - 1)];
  window.scrollTo(0, anchor
    ? window.scrollY + anchor.getBoundingClientRect().top - position.offset
    : position.scrollTop);
}

function renderFilterOptions(
  container: HTMLElement,
  entries: CrateEntry[],
  mentionsByRelease: Map<string, Mention[]>,
  enabledMentionSources: Set<string>,
  roundups: Roundup[],
) {
  const genres = new Set<string>();
  const sources = new Set<string>();
  for (const roundup of roundups) {
    sources.add(isYearEndRoundup(roundup) ? "year_end" : "qobuz");
    for (const { release } of roundupAlbums(roundup)) {
      if (release.genre) genres.add(release.genre);
    }
  }

  for (const e of entries) {
    if (e.release?.genre) genres.add(e.release.genre);
    const ms = mentionsByRelease.get(e.release_id) || [];
    for (const m of ms) {
      if (enabledMentionSources.has(m.source)) sources.add(outletForMention(m.source));
    }
  }

  const genreDiv = container.querySelector<HTMLDivElement>("#genre-filters")!;
  if (genres.size) {
    const sortedGenres = [...genres].sort();
    genreDiv.innerHTML = `
      <h4>Genre</h4>
      <div class="filter-chips">
        <button class="chip ${!filters.genre ? "active" : ""}" data-genre="">All</button>
        ${sortedGenres.map((g) =>
          `<button class="chip ${filters.genre === g ? "active" : ""}" data-genre="${g}">${g}</button>`
        ).join("")}
      </div>
    `;
    genreDiv.querySelectorAll<HTMLButtonElement>("[data-genre]").forEach((btn) => {
      btn.addEventListener("click", () => {
        genreDiv.querySelectorAll("[data-genre]").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        filters.genre = btn.dataset.genre || null;
        saveFilters(filters);
        loadAlbums(container);
      });
    });
  } else {
    genreDiv.innerHTML = "";
  }

  const sourceDiv = container.querySelector<HTMLDivElement>("#source-filters")!;
  if (sources.size > 1) {
    const sourceLabels: Record<string, string> = {
      qobuz: "Qobuz", telerama: "Telerama", manual: "Friends",
      bandcamp: "Bandcamp", rough_trade: "Rough Trade",
      aquarium_drunkard: "Aquarium Drunkard",
      tiny_desk: "Tiny Desk", tsfjazz: "TSFJazz", nova: "Nova Tunes",
      year_end: "Year-end 2026",
    };
    const sortedSources = [...sources].sort();
    sourceDiv.innerHTML = `
      <h4>Source</h4>
      <div class="filter-chips">
        <button class="chip ${!filters.source ? "active" : ""}" data-source="">All</button>
        ${sortedSources.map((s) =>
          `<button class="chip ${filters.source === s ? "active" : ""}" data-source="${s}">${sourceLabels[s] || s}</button>`
        ).join("")}
      </div>
    `;
    sourceDiv.querySelectorAll<HTMLButtonElement>("[data-source]").forEach((btn) => {
      btn.addEventListener("click", () => {
        sourceDiv.querySelectorAll("[data-source]").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        filters.source = btn.dataset.source || null;
        saveFilters(filters);
        loadAlbums(container);
      });
    });
  } else {
    sourceDiv.innerHTML = "";
  }
}

function renderActiveFilters(container: HTMLElement) {
  const div = container.querySelector<HTMLDivElement>("#active-filters")!;
  const tags: string[] = [];
  if (filters.genre) tags.push(filters.genre);
  if (filters.source) {
    const labels: Record<string, string> = { qobuz: "Qobuz", telerama: "Telerama", manual: "Friends" };
    tags.push(labels[filters.source] || filters.source);
  }
  if (filters.kind !== "all") {
    const labels: Record<string, string> = { new: "New", friends: "From friends", dossiers: "Deep dives" };
    tags.push(labels[filters.kind]);
  }
  if (!tags.length) {
    div.innerHTML = "";
    return;
  }
  div.innerHTML = tags.map((t) =>
    `<span class="active-filter-tag">${t}</span>`
  ).join("") + `<button class="clear-filters-btn">Clear</button>`;
  div.querySelector(".clear-filters-btn")!.addEventListener("click", () => {
    filters.genre = null;
    filters.source = null;
    filters.kind = "all";
    saveFilters(filters);
    loadAlbums(container);
  });
}
