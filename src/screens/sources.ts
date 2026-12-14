import { supabase } from "../supabase";
import { getActiveTab, navigate } from "../router";
import { readRows, entryPriority } from "../release-matching.mjs";
import { SOURCES, MANUAL_SOURCES, outletForMention, type SourceDef } from "../sources";
import { openCrateForSource } from "./crate";
import type { Entry, Mention } from "../types";

interface SourceRow {
  id: string;
  enabled: boolean;
  enabled_at: string | null;
  last_checked_at: string | null;
  last_error: string | null;
}

type SourceMention = Pick<Mention, "source" | "release_id">;
type SourceEntry = Pick<Entry, "release_id" | "status">;
type KeptTrack = { track_id: string; track: { release_id: string } | null };

interface SourceCounts {
  pending: number;
  reviewed: number;
  entryPoints: number;
}

const noCounts: SourceCounts = { pending: 0, reviewed: 0, entryPoints: 0 };
const outletNames: Record<string, string> = { qobuz: "Qobuz", bandcamp: "Bandcamp" };
const number = new Intl.NumberFormat("en-GB");

function collectSourceCounts(mentions: SourceMention[], entries: SourceEntry[], picks: KeptTrack[]) {
  const entryByRelease = new Map<string, Entry["status"]>();
  for (const { release_id, status } of entries) {
    const current = entryByRelease.get(release_id);
    if (!current || entryPriority(status) > entryPriority(current)) entryByRelease.set(release_id, status);
  }

  const keptTracksByRelease = new Map<string, Set<string>>();
  for (const { track_id, track } of picks) {
    if (!track) continue;
    const tracks = keptTracksByRelease.get(track.release_id) ?? new Set<string>();
    tracks.add(track_id);
    keptTracksByRelease.set(track.release_id, tracks);
  }

  const releasesByOutlet = new Map<string, Set<string>>();
  for (const { source, release_id } of mentions) {
    const outlet = outletForMention(source);
    const releases = releasesByOutlet.get(outlet) ?? new Set<string>();
    releases.add(release_id);
    releasesByOutlet.set(outlet, releases);
  }

  const countsByOutlet = new Map<string, SourceCounts>();
  for (const [outlet, releases] of releasesByOutlet) {
    const counts = { ...noCounts };
    for (const releaseId of releases) {
      const status = entryByRelease.get(releaseId);
      const entryPoints = keptTracksByRelease.get(releaseId)?.size ?? 0;
      if (status === "new" || status === "later") counts.pending++;
      else if (status || entryPoints) counts.reviewed++;
      counts.entryPoints += entryPoints;
    }
    countsByOutlet.set(outlet, counts);
  }
  return countsByOutlet;
}

function sourceGroup(id: string) {
  if (id.startsWith("qobuz_")) return "qobuz";
  if (id.startsWith("bandcamp_")) return "bandcamp";
  return id === "year_end_2026" ? "year_end" : id;
}

function countMarkup(counts: SourceCounts, outlet: string) {
  return `<div class="sc-counts">
    <button class="sc-count" data-outlet="${outlet}">${number.format(counts.pending)} pending</button>
    <span class="sc-count">${number.format(counts.reviewed)} reviewed</span>
    <span class="sc-count">${number.format(counts.entryPoints)} entry pts</span>
  </div>`;
}

export async function renderSources(container: HTMLElement) {
  container.innerHTML = '<header class="screen-header sources-header"><button class="back-btn" id="sources-back">&larr; Back</button><h1>Sources</h1></header><div id="sources-list"><p class="loading">Loading sources...</p></div>';
  container.querySelector("#sources-back")!.addEventListener("click", () => navigate(getActiveTab()));
  const list = container.querySelector<HTMLDivElement>("#sources-list")!;

  try {
    const [sourceRows, mentions, entries, picks] = await Promise.all([
      readRows<SourceRow>(supabase, "sources", "*"),
      readRows<SourceMention>(supabase, "mentions", "source, release_id"),
      readRows<SourceEntry>(supabase, "entries", "release_id, status"),
      readRows<KeptTrack>(supabase, "picks", "track_id, track:tracks(release_id)",
        (query) => query.eq("status", "kept")),
    ]);
    if (!list.isConnected) return;

    const sourceMap = new Map(sourceRows.map((row) => [row.id, row]));
    const counts = collectSourceCounts(mentions, entries, picks);
    const groups = new Map<string, SourceDef[]>();
    for (const source of SOURCES) {
      const outlet = sourceGroup(source.id);
      const group = groups.get(outlet) ?? [];
      group.push(source);
      groups.set(outlet, group);
    }

    const enabled = (source: SourceDef) => Number(sourceMap.get(source.id)?.enabled ?? false);
    const ratio = (outlet: string) => {
      const stats = counts.get(outlet);
      return stats?.reviewed ? stats.entryPoints / stats.reviewed : 0;
    };
    const sortedGroups = [...groups].sort(([outletA, a], [outletB, b]) =>
      Number(b.some(enabled)) - Number(a.some(enabled)) || ratio(outletA) - ratio(outletB)
    );

    list.replaceChildren();
    for (const [outlet, group] of sortedGroups) {
      const stats = counts.get(outlet) ?? noCounts;
      if (group.length === 1) {
        const [source] = group;
        list.append(renderSourceCard(source, sourceMap.get(source.id), countMarkup(stats, outlet)));
        continue;
      }

      const section = document.createElement("section");
      section.className = "source-outlet";
      section.innerHTML = `<div class="source-outlet-heading">
        <h2>${outletNames[outlet]}</h2>${countMarkup(stats, outlet)}
      </div>`;
      for (const source of group.sort((a, b) => enabled(b) - enabled(a))) {
        section.append(renderSourceCard(source, sourceMap.get(source.id)));
      }
      list.append(section);
    }

    const manual = document.createElement("section");
    manual.className = "sources-manual";
    manual.innerHTML = `
      <div class="source-outlet-heading"><h2>Always on</h2>${countMarkup(counts.get("manual") ?? noCounts, "manual")}</div>
      ${MANUAL_SOURCES.map((source) => `<div class="source-card manual-card">
        <p class="sc-label">${source.label}</p>
        <p class="sc-desc">${source.description}</p>
      </div>`).join("")}
    `;
    list.append(manual);

    list.querySelectorAll<HTMLButtonElement>("[data-outlet]").forEach((button) => {
      button.addEventListener("click", () => openCrateForSource(button.dataset.outlet!));
    });
  } catch {
    list.innerHTML = '<p class="error">Couldn’t load the Sources counts. Try again.</p>';
  }
}

function renderSourceCard(source: SourceDef, row: SourceRow | undefined, counts = "") {
  const enabled = row?.enabled ?? false;
  const lastChecked = row?.last_checked_at
    ? new Date(row.last_checked_at).toLocaleDateString("en-GB", { day: "numeric", month: "short" })
    : "Never";
  const isBroken = row?.last_error || (row?.last_checked_at && isOverdue(row.last_checked_at, source.cadence));

  const card = document.createElement("div");
  card.className = `source-card${enabled ? " sc-on" : ""}${isBroken ? " sc-broken" : ""}`;
  card.innerHTML = `
    <div class="sc-top">
      <div class="sc-color" style="background:${source.color}"></div>
      <div class="sc-info">
        <p class="sc-label">${source.label}${source.trial ? ' <span class="sc-trial">trial</span>' : ""}</p>
        <p class="sc-desc">${source.description}</p>
        <p class="sc-meta">${source.cadence} · Last: ${lastChecked}${isBroken ? ' · <span class="sc-warn">Looks broken</span>' : ""}</p>
      </div>
      <label class="sc-switch">
        <input type="checkbox" aria-label="Enable ${source.label}" ${enabled ? "checked" : ""} />
        <span class="sc-slider"></span>
      </label>
    </div>
    ${counts}
    ${source.url ? `<a href="${source.url}" target="_blank" rel="noopener" class="sc-link">Visit source</a>` : ""}
    <p class="sc-warn sc-meta" role="status" hidden></p>
  `;

  const checkbox = card.querySelector<HTMLInputElement>("input")!;
  const status = card.querySelector<HTMLElement>('[role="status"]')!;
  checkbox.addEventListener("change", async () => {
    const checked = checkbox.checked;
    checkbox.disabled = true;
    status.hidden = true;
    const { error } = await supabase.from("sources").update({
      enabled: checked,
      enabled_at: checked ? new Date().toISOString() : null,
    }).eq("id", source.id);
    checkbox.disabled = false;
    if (error) {
      checkbox.checked = !checked;
      status.textContent = "Couldn’t update this source. Try again.";
      status.hidden = false;
    } else {
      card.classList.toggle("sc-on", checked);
    }
  });

  return card;
}

function isOverdue(lastChecked: string, cadence: string): boolean {
  const last = new Date(lastChecked).getTime();
  const now = Date.now();
  const day = 86_400_000;

  if (cadence.includes("Weekly") || cadence.includes("2x/week")) return now - last > 14 * day;
  if (cadence.includes("Monthly")) return now - last > 60 * day;
  if (cadence.includes("6 months")) return now - last > 365 * day;
  return false;
}
