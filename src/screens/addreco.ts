import { supabase } from "../supabase";
import { navigate } from "../router";
import * as deezer from "../deezer";
import { entryPriority, findMatchingRelease } from "../release-matching.mjs";

type Tab = "reco" | "paste" | "screenshot";
let activeTab: Tab = "reco";

const TABS: { key: Tab; label: string }[] = [
  { key: "reco", label: "Manual" },
  { key: "paste", label: "Paste" },
  { key: "screenshot", label: "Screenshot" },
];

export async function renderAddReco(container: HTMLElement) {
  container.innerHTML = `
    <header class="screen-header reco-header">
      <h1>Add a reco</h1>
    </header>
    <div class="reco-tabs">
      ${TABS.map((t) => `<button class="reco-tab ${activeTab === t.key ? "active" : ""}" data-tab="${t.key}">${t.label}</button>`).join("")}
    </div>
    <div id="tab-reco" ${activeTab !== "reco" ? "hidden" : ""}></div>
    <div id="tab-paste" ${activeTab !== "paste" ? "hidden" : ""}></div>
    <div id="tab-screenshot" ${activeTab !== "screenshot" ? "hidden" : ""}></div>
  `;

  container.querySelectorAll<HTMLButtonElement>(".reco-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      container.querySelectorAll(".reco-tab").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      activeTab = btn.dataset.tab as Tab;
      for (const t of TABS) {
        container.querySelector(`#tab-${t.key}`)!.toggleAttribute("hidden", activeTab !== t.key);
      }
    });
  });

  renderManualTab(container.querySelector("#tab-reco")!);
  renderPasteTab(container.querySelector("#tab-paste")!);
  renderScreenshotTab(container.querySelector("#tab-screenshot")!);
}

function renderManualTab(tab: HTMLElement) {
  tab.innerHTML = `
    <form id="reco-form" class="reco-form">
      <section class="reco-section">
        <label>Who told you?</label>
        <div class="reco-chips" id="who-chips">
          <button type="button" class="chip" data-who="Owen Cutts (Old Music Friday)">Owen Cutts</button>
          <button type="button" class="chip" data-who="sam_plier (Instagram)">sam_plier</button>
          <button type="button" class="chip" data-who="Radiooooo">Radiooooo</button>
          <button type="button" class="chip" data-who="Tiny Desk">Tiny Desk</button>
          <button type="button" class="chip" data-who="A podcast">Podcast</button>
          <button type="button" class="chip" data-who="An article">Article</button>
          <button type="button" class="chip" data-who="self">I found it</button>
        </div>
        <input type="text" id="who-other" placeholder="Someone else's name..." class="reco-input" />
      </section>

      <section class="reco-section">
        <label>What?</label>
        <input type="text" id="reco-artist" placeholder="Artist" required class="reco-input" />
        <input type="text" id="reco-title" placeholder="Album or track" required class="reco-input" />
      </section>

      <section class="reco-section">
        <label>Context</label>
        <textarea id="reco-context" placeholder="Why this was recommended..." rows="2" class="reco-input"></textarea>
      </section>

      <section class="reco-section">
        <label>Where does it go?</label>
        <div class="reco-chips" id="dest-chips">
          <button type="button" class="chip active" data-dest="on_deck">On deck</button>
          <button type="button" class="chip" data-dest="new">The crate</button>
        </div>
      </section>

      <button type="submit" class="action-btn on-deck">Add to your collection</button>
      <p id="reco-msg" class="msg"></p>
    </form>
  `;

  let whoValue = "";
  let destValue = "on_deck";

  tab.querySelectorAll<HTMLButtonElement>("#who-chips .chip").forEach((btn) => {
    btn.addEventListener("click", () => {
      tab.querySelectorAll("#who-chips .chip").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      whoValue = btn.dataset.who!;
      (tab.querySelector("#who-other") as HTMLInputElement).value = "";
    });
  });

  tab.querySelector<HTMLInputElement>("#who-other")!.addEventListener("input", (e) => {
    tab.querySelectorAll("#who-chips .chip").forEach((b) => b.classList.remove("active"));
    whoValue = (e.target as HTMLInputElement).value;
  });

  tab.querySelectorAll<HTMLButtonElement>("#dest-chips .chip").forEach((btn) => {
    btn.addEventListener("click", () => {
      tab.querySelectorAll("#dest-chips .chip").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      destValue = btn.dataset.dest!;
    });
  });

  tab.querySelector<HTMLFormElement>("#reco-form")!.addEventListener("submit", async (e) => {
    e.preventDefault();
    const msg = tab.querySelector<HTMLParagraphElement>("#reco-msg")!;
    msg.textContent = "Saving...";

    const artist = (tab.querySelector("#reco-artist") as HTMLInputElement).value.trim();
    const title = (tab.querySelector("#reco-title") as HTMLInputElement).value.trim();
    const context = (tab.querySelector("#reco-context") as HTMLTextAreaElement).value.trim();

    if (!artist || !title) {
      msg.textContent = "Artist and title are required.";
      return;
    }

    try {
      const match = await deezer.searchAlbum(artist, title);
      const release = await findOrCreateRelease(artist, title, match);
      const recommendedBy = whoValue === "self" ? null : whoValue || null;
      await saveManualMention(release.id, recommendedBy, context || null);
      await saveManualEntry(release, destValue === "on_deck" ? "on_deck" : "new");
    } catch (error) {
      msg.textContent = error instanceof Error ? error.message : String((error as { message?: string })?.message || error);
      return;
    }

    msg.textContent = "";
    navigate(destValue === "on_deck" ? "/on-deck" : "/crate");
  });
}

function renderPasteTab(tab: HTMLElement) {
  tab.innerHTML = `
    <div class="paste-form">
      <section class="reco-section">
        <label>Source chip</label>
        <input type="text" id="paste-source" value="My Qobuz playlist" class="reco-input" placeholder="e.g. Julien's Wrapped" />
      </section>

      <section class="reco-section">
        <label class="paste-toggle-label">
          <input type="checkbox" id="paste-entry-points" />
          <span>These are already my entry points</span>
        </label>
        <p class="paste-hint">If on, lines go straight to the Journal as kept tracks (not the crate).</p>
      </section>

      <section class="reco-section">
        <label>Paste your list</label>
        <textarea id="paste-input" class="reco-input paste-textarea" rows="8" placeholder="One line per track:&#10;Artist – Track&#10;Artist – Track – Album&#10;&#10;End a line with ♥ for favorites"></textarea>
      </section>

      <button class="action-btn on-deck" id="paste-preview">Preview</button>
      <div id="paste-preview-list"></div>
      <p id="paste-msg" class="msg"></p>
    </div>
  `;

  tab.querySelector<HTMLButtonElement>("#paste-preview")!.addEventListener("click", () => {
    const text = (tab.querySelector("#paste-input") as HTMLTextAreaElement).value;
    const lines = text.split("\n").filter((l) => l.trim());
    const previewList = tab.querySelector("#paste-preview-list")!;

    if (!lines.length) {
      previewList.innerHTML = '<p class="empty">No lines to import.</p>';
      return;
    }

    const parsed = lines.map((line) => {
      const trimmed = line.trim();
      const favorite = trimmed.endsWith("♥");
      const clean = favorite ? trimmed.slice(0, -1).trim() : trimmed;
      const parts = clean.split(/\s*[–—]\s*|\s+-\s+/);
      const artist = parts[0]?.trim() || "";
      const track = parts[1]?.trim() || "";
      const album = parts[2]?.trim() || null;
      return { artist, track, album, favorite, enabled: true };
    }).filter((p) => p.artist && p.track);

    previewList.innerHTML = `
      <div class="paste-review">
        <p class="paste-count">${parsed.length} tracks found</p>
        ${parsed.map((p, i) => `
          <label class="paste-line">
            <input type="checkbox" data-idx="${i}" checked />
            <span>${p.artist} – ${p.track}${p.album ? ` – ${p.album}` : ""}${p.favorite ? " <span class='fav-mark'>♥</span>" : ""}</span>
          </label>
        `).join("")}
        <button class="action-btn on-deck" id="paste-import">Import ${parsed.length} tracks</button>
      </div>
    `;

    // Track which lines are enabled
    previewList.querySelectorAll<HTMLInputElement>("input[type=checkbox]").forEach((cb) => {
      cb.addEventListener("change", () => {
        const idx = Number(cb.dataset.idx);
        parsed[idx].enabled = cb.checked;
        const count = parsed.filter((p) => p.enabled).length;
        const btn = previewList.querySelector<HTMLButtonElement>("#paste-import");
        if (btn) btn.textContent = `Import ${count} tracks`;
      });
    });

    previewList.querySelector<HTMLButtonElement>("#paste-import")!.addEventListener("click", async () => {
      const sourceChip = (tab.querySelector("#paste-source") as HTMLInputElement).value.trim() || "Pasted list";
      const isEntryPoints = (tab.querySelector("#paste-entry-points") as HTMLInputElement).checked;
      const toImport = parsed.filter((p) => p.enabled);
      const msg = tab.querySelector<HTMLParagraphElement>("#paste-msg")!;
      const btn = previewList.querySelector<HTMLButtonElement>("#paste-import")!;
      btn.disabled = true;
      msg.textContent = `Importing 0/${toImport.length}...`;

      let done = 0;
      for (const item of toImport) {
        try {
          await importOneLine(item.artist, item.track, item.album, sourceChip, isEntryPoints, item.favorite);
        } catch (err: any) {
          console.warn(`Import failed for ${item.artist}: ${err.message}`);
        }
        done++;
        msg.textContent = `Importing ${done}/${toImport.length}...`;
      }

      msg.textContent = `Done! Imported ${done} tracks.`;
      btn.textContent = "Done";
    });
  });
}

type ManualStatus = "new" | "on_deck" | "kept";
type MatchedRelease = { id: string; entries: { id: string; status: string }[] };

async function findOrCreateRelease(
  artist: string, title: string, album: Awaited<ReturnType<typeof deezer.searchAlbum>>,
): Promise<MatchedRelease> {
  const existing = await findMatchingRelease(supabase, album?.id, artist, title);
  if (existing) return existing;

  const { data, error } = await supabase.from("releases").insert({
    artist,
    title,
    cover_url: album?.cover_xl || album?.cover_big || null,
    deezer_album_id: album?.id ?? null,
  }).select("id").single();
  if (error) throw error;
  return { id: data.id, entries: [] };
}

async function saveManualMention(releaseId: string, recommendedBy: string | null, context: string | null = null) {
  const { error } = await supabase.from("mentions").insert({
    release_id: releaseId,
    source: "manual",
    recommended_by: recommendedBy,
    context,
    published_on: new Date().toISOString().slice(0, 10),
  });
  if (error) throw error;
}

async function saveManualEntry(release: MatchedRelease, status: ManualStatus) {
  const entry = release.entries.toSorted((a, b) => entryPriority(b.status) - entryPriority(a.status))[0];
  const values = { status, decided_at: new Date().toISOString() };
  if (entry && entryPriority(entry.status) >= entryPriority(status)) return;

  const { error } = entry
    ? await supabase.from("entries").update(values).eq("id", entry.id).eq("status", entry.status)
    : await supabase.from("entries").insert({ release_id: release.id, ...values });
  if (error) throw error;
}

async function importOneLine(
  artist: string, trackTitle: string, albumTitle: string | null,
  sourceChip: string, isEntryPoints: boolean, favorite: boolean,
) {
  const [albumMatch, trackMatch] = await Promise.all([
    deezer.searchAlbum(artist, albumTitle || trackTitle),
    deezer.searchTrack(artist, trackTitle),
  ]);
  const release = await findOrCreateRelease(artist, albumTitle || albumMatch?.title || trackTitle, albumMatch);
  const { data: tracks, error: trackReadError } = await supabase.from("tracks")
    .select("id, title, deezer_track_id").eq("release_id", release.id).order("id");
  if (trackReadError) throw trackReadError;

  let trackId = (trackMatch && tracks.find((track) => track.deezer_track_id === trackMatch.id))?.id ||
    tracks.find((track) => track.title.trim().toLowerCase() === trackTitle.trim().toLowerCase())?.id;
  if (!trackId) {
    const { data: track, error } = await supabase.from("tracks").insert({
      release_id: release.id, title: trackTitle, position: tracks.length ? null : 1,
      deezer_track_id: trackMatch?.id ?? null, is_first: !tracks.length, cited_in_review: false,
    }).select("id").single();
    if (error) throw error;
    trackId = track.id;
  }

  await saveManualMention(release.id, sourceChip);
  await saveManualEntry(release, isEntryPoints ? "kept" : "new");
  if (!isEntryPoints) return;

  const { data: picks, error: pickReadError } = await supabase.from("picks")
    .select("id").eq("track_id", trackId).eq("status", "kept").limit(1);
  if (pickReadError) throw pickReadError;
  if (picks.length) return;

  const randomDays = Math.floor(Math.random() * 90) + 1;
  const { error } = await supabase.from("picks").insert({
    track_id: trackId, status: "kept", kept_at: new Date().toISOString(),
    revisit_step: 2,
    next_revisit_at: new Date(Date.now() + randomDays * 86_400_000).toISOString(),
    favorite,
  });
  if (error) throw error;
}

function renderScreenshotTab(tab: HTMLElement) {
  tab.innerHTML = `
    <div class="screenshot-form">
      <section class="reco-section">
        <label>Pick screenshots from your phone</label>
        <p class="paste-hint">Instagram posts, Spotify Wrapped, friend's stories — the AI reads them and extracts albums and tracks.</p>
        <input type="file" id="screenshot-input" accept="image/*" multiple class="screenshot-file-input" />
        <label for="screenshot-input" class="screenshot-pick-btn">Choose images</label>
        <div id="screenshot-previews" class="screenshot-previews"></div>
      </section>

      <section class="reco-section">
        <label>Source chip</label>
        <input type="text" id="screenshot-source" class="reco-input" placeholder="e.g. sam_plier (Instagram)" />
      </section>

      <button class="action-btn on-deck" id="screenshot-extract" disabled>Extract recommendations</button>
      <div id="screenshot-results"></div>
      <p id="screenshot-msg" class="msg"></p>
    </div>
  `;

  const sourceInput = tab.querySelector<HTMLInputElement>("#screenshot-source")!;
  sourceInput.addEventListener("focus", () => {
    setTimeout(() => sourceInput.scrollIntoView({ behavior: "smooth", block: "center" }), 300);
  });

  const fileInput = tab.querySelector<HTMLInputElement>("#screenshot-input")!;
  const previews = tab.querySelector<HTMLDivElement>("#screenshot-previews")!;
  const extractBtn = tab.querySelector<HTMLButtonElement>("#screenshot-extract")!;
  let base64Images: string[] = [];

  fileInput.addEventListener("change", () => {
    const files = fileInput.files;
    if (!files?.length) return;

    base64Images = [];
    previews.innerHTML = "";

    const toProcess = Math.min(files.length, 5);
    for (let i = 0; i < toProcess; i++) {
      const file = files[i];
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = reader.result as string;
        base64Images.push(dataUrl);
        const img = document.createElement("img");
        img.src = dataUrl;
        img.className = "screenshot-thumb";
        previews.appendChild(img);
        extractBtn.disabled = false;
      };
      reader.readAsDataURL(file);
    }
  });

  extractBtn.addEventListener("click", async () => {
    if (!base64Images.length) return;
    const msg = tab.querySelector<HTMLParagraphElement>("#screenshot-msg")!;
    const results = tab.querySelector<HTMLDivElement>("#screenshot-results")!;
    extractBtn.disabled = true;
    msg.textContent = "Sending to AI... this may take a moment.";
    results.innerHTML = "";

    try {
      const { data, error } = await supabase.functions.invoke("extract-recos", {
        body: { images: base64Images },
      });

      if (error) throw error;

      const recos = data?.recos || [];
      if (!recos.length) {
        msg.textContent = "No music found in these screenshots.";
        extractBtn.disabled = false;
        return;
      }

      msg.textContent = `Found ${recos.length} recommendations. Fix names if needed, then import:`;

      const editableRecos = recos.map((r: any) => ({
        artist: r.artist || "",
        title: r.title || "",
        kind: r.kind || "album",
        recommended_by: r.recommended_by || "",
        context: r.context || "",
        enabled: true,
      }));

      results.innerHTML = `
        <div class="paste-review">
          ${editableRecos.map((_r: any, i: number) => `
            <div class="screenshot-review-line" data-idx="${i}">
              <input type="checkbox" class="sr-check" data-idx="${i}" checked />
              <div class="sr-fields">
                <input type="text" class="sr-input sr-artist" data-idx="${i}" data-field="artist" value="${editableRecos[i].artist}" placeholder="Artist" />
                <input type="text" class="sr-input sr-title" data-idx="${i}" data-field="title" value="${editableRecos[i].title}" placeholder="Title" />
                <input type="text" class="sr-input sr-source" data-idx="${i}" data-field="recommended_by" value="${editableRecos[i].recommended_by}" placeholder="Source" />
                ${editableRecos[i].context ? `<span class="screenshot-context">${editableRecos[i].context}</span>` : ""}
              </div>
            </div>
          `).join("")}
          <button class="action-btn on-deck" id="screenshot-import">Import ${recos.length} items</button>
        </div>
      `;

      results.querySelectorAll<HTMLInputElement>(".sr-check").forEach((cb) => {
        cb.addEventListener("change", () => {
          editableRecos[Number(cb.dataset.idx)].enabled = cb.checked;
          const count = editableRecos.filter((r: any) => r.enabled).length;
          const btn = results.querySelector<HTMLButtonElement>("#screenshot-import");
          if (btn) btn.textContent = `Import ${count} items`;
        });
      });

      results.querySelectorAll<HTMLInputElement>(".sr-input").forEach((input) => {
        input.addEventListener("input", () => {
          const idx = Number(input.dataset.idx);
          const field = input.dataset.field!;
          (editableRecos[idx] as any)[field] = input.value;
        });
      });

      results.querySelector<HTMLButtonElement>("#screenshot-import")!.addEventListener("click", async () => {
        const fallbackSource = (tab.querySelector("#screenshot-source") as HTMLInputElement).value.trim() || "Screenshot import";
        const importBtn = results.querySelector<HTMLButtonElement>("#screenshot-import")!;
        importBtn.disabled = true;
        let done = 0;

        for (const r of editableRecos) {
          if (!r.enabled || !r.artist.trim()) continue;
          try {
            await importOneLine(
              r.artist.trim(), r.title.trim(), null,
              r.recommended_by.trim() || fallbackSource, false, false,
            );
          } catch (err: any) {
            console.warn(`Import failed for ${r.artist}: ${err.message}`);
          }
          done++;
          msg.textContent = `Importing ${done}...`;
        }

        msg.textContent = `Done! Imported ${done} items to the crate.`;
        importBtn.textContent = "Done";
      });
    } catch (err: any) {
      msg.textContent = `Error: ${err.message}`;
      extractBtn.disabled = false;
    }
  });
}
