import { supabase } from "../supabase";
import { navigate } from "../router";

export async function renderAddReco(container: HTMLElement) {
  container.innerHTML = `
    <header class="screen-header reco-header">
      <h1>Add a reco</h1>
    </header>
    <form id="reco-form" class="reco-form">
      <section class="reco-section">
        <label>Who told you?</label>
        <div class="reco-chips" id="who-chips">
          <button type="button" class="chip" data-who="podcast">Podcast</button>
          <button type="button" class="chip" data-who="article">Article</button>
          <button type="button" class="chip" data-who="self">I found it</button>
        </div>
        <input type="text" id="who-other" placeholder="Someone else's name…" class="reco-input" />
      </section>

      <section class="reco-section">
        <label>What?</label>
        <input type="text" id="reco-artist" placeholder="Artist" required class="reco-input" />
        <input type="text" id="reco-title" placeholder="Album or track" required class="reco-input" />
      </section>

      <section class="reco-section">
        <label>Context</label>
        <textarea id="reco-context" placeholder="Why this was recommended…" rows="2" class="reco-input"></textarea>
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

  // Who chips
  container.querySelectorAll<HTMLButtonElement>("#who-chips .chip").forEach((btn) => {
    btn.addEventListener("click", () => {
      container.querySelectorAll("#who-chips .chip").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      whoValue = btn.dataset.who!;
      (container.querySelector("#who-other") as HTMLInputElement).value = "";
    });
  });

  container.querySelector<HTMLInputElement>("#who-other")!.addEventListener("input", (e) => {
    container.querySelectorAll("#who-chips .chip").forEach((b) => b.classList.remove("active"));
    whoValue = (e.target as HTMLInputElement).value;
  });

  // Dest chips
  container.querySelectorAll<HTMLButtonElement>("#dest-chips .chip").forEach((btn) => {
    btn.addEventListener("click", () => {
      container.querySelectorAll("#dest-chips .chip").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      destValue = btn.dataset.dest!;
    });
  });

  // Submit
  container.querySelector<HTMLFormElement>("#reco-form")!.addEventListener("submit", async (e) => {
    e.preventDefault();
    const msg = container.querySelector<HTMLParagraphElement>("#reco-msg")!;
    msg.textContent = "Saving…";

    const artist = (container.querySelector("#reco-artist") as HTMLInputElement).value.trim();
    const title = (container.querySelector("#reco-title") as HTMLInputElement).value.trim();
    const context = (container.querySelector("#reco-context") as HTMLTextAreaElement).value.trim();

    if (!artist || !title) {
      msg.textContent = "Artist and title are required.";
      return;
    }

    // Search Deezer
    let coverUrl: string | null = null;
    let deezerAlbumId: number | null = null;
    try {
      const q = `artist:"${artist}" album:"${title}"`;
      const res = await fetch(`https://api.deezer.com/search/album?q=${encodeURIComponent(q)}&limit=1`);
      const data = await res.json();
      if (data.data?.[0]) {
        const d = data.data[0];
        coverUrl = d.cover_xl || d.cover_big || null;
        deezerAlbumId = d.id;
      }
    } catch { /* skip */ }

    // Insert release
    const { data: release, error } = await supabase
      .from("releases")
      .insert({
        artist,
        title,
        cover_url: coverUrl,
        deezer_album_id: deezerAlbumId,
      })
      .select("id")
      .single();

    if (error) {
      msg.textContent = error.message;
      return;
    }

    // Insert mention
    const recommendedBy = whoValue === "self" ? null : whoValue || null;
    await supabase.from("mentions").insert({
      release_id: release.id,
      source: "manual",
      recommended_by: recommendedBy,
      context: context || null,
    });

    // Insert entry
    await supabase.from("entries").insert({
      release_id: release.id,
      status: destValue === "on_deck" ? "on_deck" : "new",
      decided_at: new Date().toISOString(),
    });

    // If on_deck and we have a deezer album, add first track as pick
    if (destValue === "on_deck" && deezerAlbumId) {
      try {
        const tRes = await fetch(`https://api.deezer.com/album/${deezerAlbumId}/tracks?limit=3`);
        const tData = await tRes.json();
        if (tData.data?.length) {
          for (let i = 0; i < Math.min(tData.data.length, 3); i++) {
            const t = tData.data[i];
            const { data: track } = await supabase
              .from("tracks")
              .insert({
                release_id: release.id,
                title: t.title,
                position: t.track_position,
                deezer_track_id: t.id,
                is_first: i === 0,
                cited_in_review: false,
              })
              .select("id")
              .single();

            if (track) {
              await supabase.from("picks").insert({
                track_id: track.id,
                status: "on_deck",
              });
            }
          }
        }
      } catch { /* skip */ }
    }

    msg.textContent = "";
    navigate(destValue === "on_deck" ? "/on-deck" : "/crate");
  });
}
