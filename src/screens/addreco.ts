import { supabase } from "../supabase";
import { navigate } from "../router";

type Tab = "reco" | "paste";
let activeTab: Tab = "reco";

export async function renderAddReco(container: HTMLElement) {
  container.innerHTML = `
    <header class="screen-header reco-header">
      <h1>Add a reco</h1>
    </header>
    <div class="reco-tabs">
      <button class="reco-tab ${activeTab === "reco" ? "active" : ""}" data-tab="reco">Manual</button>
      <button class="reco-tab ${activeTab === "paste" ? "active" : ""}" data-tab="paste">Paste a list</button>
    </div>
    <div id="tab-reco" ${activeTab !== "reco" ? "hidden" : ""}></div>
    <div id="tab-paste" ${activeTab !== "paste" ? "hidden" : ""}></div>
  `;

  container.querySelectorAll<HTMLButtonElement>(".reco-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      container.querySelectorAll(".reco-tab").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      activeTab = btn.dataset.tab as Tab;
      container.querySelector("#tab-reco")!.toggleAttribute("hidden", activeTab !== "reco");
      container.querySelector("#tab-paste")!.toggleAttribute("hidden", activeTab !== "paste");
    });
  });

  renderManualTab(container.querySelector("#tab-reco")!);
  renderPasteTab(container.querySelector("#tab-paste")!);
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

    let coverUrl: string | null = null;
    let deezerAlbumId: number | null = null;
    try {
      const q = `artist:"${artist}" album:"${title}"`;
      const res = await fetch(`https://api.deezer.com/search/album?q=${encodeURIComponent(q)}&limit=1`);
      const data = await res.json();
      if (data.data?.[0]) {
        coverUrl = data.data[0].cover_xl || data.data[0].cover_big || null;
        deezerAlbumId = data.data[0].id;
      }
    } catch { /* skip */ }

    const { data: release, error } = await supabase
      .from("releases")
      .insert({ artist, title, cover_url: coverUrl, deezer_album_id: deezerAlbumId })
      .select("id")
      .single();

    if (error) { msg.textContent = error.message; return; }

    const recommendedBy = whoValue === "self" ? null : whoValue || null;
    await supabase.from("mentions").insert({
      release_id: release.id, source: "manual", recommended_by: recommendedBy, context: context || null,
    });

    await supabase.from("entries").insert({
      release_id: release.id, status: destValue === "on_deck" ? "on_deck" : "new", decided_at: new Date().toISOString(),
    });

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
      const parts = clean.split(/\s*[–\-]\s*/);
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

async function importOneLine(
  artist: string, trackTitle: string, albumTitle: string | null,
  sourceChip: string, isEntryPoints: boolean, favorite: boolean,
) {
  // Search Deezer for the album
  let coverUrl: string | null = null;
  let deezerAlbumId: number | null = null;
  let deezerTrackId: number | null = null;

  try {
    const q = albumTitle
      ? `artist:"${artist}" album:"${albumTitle}"`
      : `artist:"${artist}" track:"${trackTitle}"`;
    const res = await fetch(`https://api.deezer.com/search/album?q=${encodeURIComponent(q)}&limit=1`);
    const data = await res.json();
    if (data.data?.[0]) {
      coverUrl = data.data[0].cover_xl || data.data[0].cover_big || null;
      deezerAlbumId = data.data[0].id;
    }
  } catch { /* skip */ }

  // Search for the track
  try {
    const q = `artist:"${artist}" track:"${trackTitle}"`;
    const res = await fetch(`https://api.deezer.com/search?q=${encodeURIComponent(q)}&limit=1`);
    const data = await res.json();
    if (data.data?.[0]) {
      deezerTrackId = data.data[0].id;
    }
  } catch { /* skip */ }

  // Create release
  const { data: release, error } = await supabase
    .from("releases")
    .insert({
      artist,
      title: albumTitle || trackTitle,
      cover_url: coverUrl,
      deezer_album_id: deezerAlbumId,
    })
    .select("id")
    .single();

  if (error) throw error;

  // Mention
  await supabase.from("mentions").insert({
    release_id: release.id, source: "manual", recommended_by: sourceChip,
  });

  // Track
  const { data: track } = await supabase.from("tracks").insert({
    release_id: release.id, title: trackTitle, position: 1,
    deezer_track_id: deezerTrackId, is_first: true, cited_in_review: false,
  }).select("id").single();

  if (!track) return;

  if (isEntryPoints) {
    // Straight to journal as kept
    await supabase.from("entries").insert({
      release_id: release.id, status: "kept", decided_at: new Date().toISOString(),
    });

    const randomDays = Math.floor(Math.random() * 90) + 1;
    await supabase.from("picks").insert({
      track_id: track.id, status: "kept", kept_at: new Date().toISOString(),
      revisit_step: 2, // 30-day step
      next_revisit_at: new Date(Date.now() + randomDays * 86_400_000).toISOString(),
      favorite,
    });
  } else {
    // To the crate
    await supabase.from("entries").insert({
      release_id: release.id, status: "new", decided_at: new Date().toISOString(),
    });
  }
}
