import { supabase } from "../supabase";
import { getActiveTab, navigate } from "../router";
import { SOURCES, SOURCES_BY_ID, MANUAL_SOURCES } from "../sources";

interface SourceRow {
  id: string;
  enabled: boolean;
  enabled_at: string | null;
  last_checked_at: string | null;
  last_error: string | null;
}

interface SourceCounts {
  pending: number;
  reviewed: number;
  entryPoints: number;
}

export async function renderSources(container: HTMLElement) {
  container.innerHTML = '<p class="loading">Loading sources...</p>';

  const { data: sourceRows } = await supabase
    .from("sources")
    .select("*");

  const sourceMap = new Map<string, SourceRow>();
  for (const r of (sourceRows || []) as SourceRow[]) {
    sourceMap.set(r.id, r);
  }

  // Compute counts per source from mentions
  // We need: mentions grouped by source, joined with entries status
  const { data: mentions } = await supabase
    .from("mentions")
    .select("source, release_id");

  const { data: entries } = await supabase
    .from("entries")
    .select("release_id, status");

  const { data: picks } = await supabase
    .from("picks")
    .select("track_id, status, track:tracks(release_id)")
    .eq("status", "kept");

  const entryByRelease = new Map<string, string>();
  for (const e of (entries || []) as any[]) {
    entryByRelease.set(e.release_id, e.status);
  }

  // Count entry points per release
  const epByRelease = new Map<string, number>();
  for (const p of (picks || []) as any[]) {
    const rid = p.track?.release_id;
    if (rid) epByRelease.set(rid, (epByRelease.get(rid) || 0) + 1);
  }

  // Map mentions.source -> our source IDs
  // mentions.source values like 'qobuz' map to multiple source IDs
  // For now, count at the mentions.source level
  const mentionSourceToIds: Record<string, string[]> = {
    qobuz: ["qobuz_semaine", "qobuz_qobuzissime", "qobuz_chronique", "qobuz_roundup", "qobuz_grands_angles", "qobuz_interview"],
    telerama: ["telerama"],
    bandcamp: ["bandcamp_jazz", "bandcamp_soul", "bandcamp_folk", "bandcamp_reissues", "bandcamp_beats", "bandcamp_hiphop"],
    rough_trade: ["rough_trade"],
    aquarium_drunkard: ["aquarium_drunkard"],
    hearing_things: ["hearing_things"],
    nova: ["nova"],
    tiny_desk: ["tiny_desk"],
    gilles_peterson: ["gilles_peterson"],
    pam: ["pam"],
    tsfjazz: ["tsfjazz"],
    year_end: ["year_end_2026"],
  };

  // Compute counts per mention source
  const countsByMentionSource = new Map<string, SourceCounts>();
  for (const m of (mentions || []) as any[]) {
    const src = m.source as string;
    if (!countsByMentionSource.has(src)) {
      countsByMentionSource.set(src, { pending: 0, reviewed: 0, entryPoints: 0 });
    }
    const c = countsByMentionSource.get(src)!;
    const status = entryByRelease.get(m.release_id);
    if (status === "new" || status === "later") c.pending++;
    else if (status === "kept" || status === "let_go" || status === "not_for_me" || status === "on_deck") c.reviewed++;
    c.entryPoints += epByRelease.get(m.release_id) || 0;
  }

  // Aggregate counts for our source IDs from their mention sources
  function getCountsForSource(sourceId: string): SourceCounts {
    const totals: SourceCounts = { pending: 0, reviewed: 0, entryPoints: 0 };
    for (const [mentionSrc, ids] of Object.entries(mentionSourceToIds)) {
      if (ids.includes(sourceId)) {
        const c = countsByMentionSource.get(mentionSrc);
        if (c) {
          totals.pending += c.pending;
          totals.reviewed += c.reviewed;
          totals.entryPoints += c.entryPoints;
        }
      }
    }
    return totals;
  }

  // Sort: enabled first, then by entry points per reviewed (lowest first)
  const sorted = SOURCES.slice().sort((a, b) => {
    const aOn = sourceMap.get(a.id)?.enabled ? 1 : 0;
    const bOn = sourceMap.get(b.id)?.enabled ? 1 : 0;
    if (aOn !== bOn) return bOn - aOn;

    const aCounts = getCountsForSource(a.id);
    const bCounts = getCountsForSource(b.id);
    const aRatio = aCounts.reviewed ? aCounts.entryPoints / aCounts.reviewed : 0;
    const bRatio = bCounts.reviewed ? bCounts.entryPoints / bCounts.reviewed : 0;
    return aRatio - bRatio;
  });

  // Manual source counts
  const manualCounts = countsByMentionSource.get("manual") || { pending: 0, reviewed: 0, entryPoints: 0 };

  container.innerHTML = `
    <header class="screen-header sources-header">
      <button class="back-btn" id="sources-back">&larr; Back</button>
      <h1>Sources</h1>
    </header>
    <div id="sources-list"></div>
    <section class="sources-manual">
      <h3>Always on</h3>
      <div class="manual-sources">
        ${MANUAL_SOURCES.map((s) => `
          <div class="source-card manual-card">
            <div class="sc-info">
              <p class="sc-label">${s.label}</p>
              <p class="sc-desc">${s.description}</p>
            </div>
            <div class="sc-counts">
              <span>${manualCounts.pending} pending</span>
              <span>${manualCounts.reviewed} reviewed</span>
              <span>${manualCounts.entryPoints} entry pts</span>
            </div>
          </div>
        `).join("")}
      </div>
    </section>
  `;

  container.querySelector("#sources-back")!.addEventListener("click", () => {
    navigate(getActiveTab());
  });

  const list = container.querySelector("#sources-list")!;

  for (const src of sorted) {
    const def = SOURCES_BY_ID.get(src.id)!;
    const row = sourceMap.get(src.id);
    const enabled = row?.enabled ?? false;
    const counts = getCountsForSource(src.id);

    const lastChecked = row?.last_checked_at
      ? new Date(row.last_checked_at).toLocaleDateString("en-GB", { day: "numeric", month: "short" })
      : "Never";

    const isBroken = row?.last_error || (
      row?.last_checked_at && isOverdue(row.last_checked_at, def.cadence)
    );

    const card = document.createElement("div");
    card.className = `source-card${enabled ? " sc-on" : ""}${isBroken ? " sc-broken" : ""}`;
    card.innerHTML = `
      <div class="sc-top">
        <div class="sc-color" style="background:${def.color}"></div>
        <div class="sc-info">
          <p class="sc-label">${def.label}${def.trial ? ' <span class="sc-trial">trial</span>' : ""}</p>
          <p class="sc-desc">${def.description}</p>
          <p class="sc-meta">${def.cadence} · Last: ${lastChecked}${isBroken ? ' · <span class="sc-warn">Looks broken</span>' : ""}</p>
        </div>
        <label class="sc-switch">
          <input type="checkbox" ${enabled ? "checked" : ""} data-source-id="${src.id}" />
          <span class="sc-slider"></span>
        </label>
      </div>
      <div class="sc-counts">
        <button class="sc-count" data-filter-source="${src.id}">${counts.pending} pending</button>
        <span class="sc-count">${counts.reviewed} reviewed</span>
        <span class="sc-count">${counts.entryPoints} entry pts</span>
      </div>
      ${def.url ? `<a href="${def.url}" target="_blank" rel="noopener" class="sc-link">Visit source</a>` : ""}
    `;

    // Toggle switch
    card.querySelector<HTMLInputElement>("input[type=checkbox]")!.addEventListener("change", async (e) => {
      const cb = e.target as HTMLInputElement;
      const newEnabled = cb.checked;
      await supabase.from("sources").update({
        enabled: newEnabled,
        enabled_at: newEnabled ? new Date().toISOString() : null,
      }).eq("id", src.id);
      card.classList.toggle("sc-on", newEnabled);
    });

    const pendingBtn = card.querySelector<HTMLButtonElement>("[data-filter-source]");
    if (pendingBtn) {
      pendingBtn.addEventListener("click", () => {
        const idToMention: Record<string, string> = {
          qobuz_semaine: "qobuz", qobuz_qobuzissime: "qobuz", qobuz_chronique: "qobuz",
          qobuz_roundup: "qobuz", qobuz_grands_angles: "qobuz", qobuz_interview: "qobuz_interview",
          telerama: "telerama", tiny_desk: "tiny_desk", tsfjazz: "tsfjazz",
          year_end_2026: "year_end", gilles_peterson: "gilles_peterson", pam: "pam",
          nova: "nova", rough_trade: "rough_trade", aquarium_drunkard: "aquarium_drunkard",
          hearing_things: "hearing_things",
          bandcamp_jazz: "bandcamp", bandcamp_soul: "bandcamp", bandcamp_folk: "bandcamp",
          bandcamp_reissues: "bandcamp", bandcamp_beats: "bandcamp", bandcamp_hiphop: "bandcamp",
        };
        const mentionSource = idToMention[src.id] || null;
        try {
          const saved = JSON.parse(localStorage.getItem("disco-crate-filters") || "{}");
          saved.source = mentionSource;
          localStorage.setItem("disco-crate-filters", JSON.stringify(saved));
        } catch { /* ignore */ }
        navigate("/crate");
      });
    }

    list.appendChild(card);
  }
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
