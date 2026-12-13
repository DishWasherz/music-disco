import { escapeMarkup } from "./escape-markup";
import { supabase } from "./supabase";

function buildPrompt(track: string, artist: string, album: string | null): string {
  const albumPart = album ? `, from the album "${album}"` : "";
  return `I just discovered "${track}" by ${artist}${albumPart}. I want to go deeper than the algorithm. Search the web and find 2 to 4 good sources about this artist and record: long-form reviews, interviews, label or liner notes, "where to start" guides (for example Qobuz Magazine, Télérama, Pitchfork, The Quietus, Bandcamp Daily, The Wire). Then give me: 1. The story of this record in a few lines: when, how, with whom, why it matters. 2. Three more tracks from this album and what to listen for in each. 3. A path through the discography: 3 albums in the order I should hear them, one line each on why. 4. Two or three artists around them (influences, collaborators, scene) with the album to start with, and no "fans also like". 5. Links to every source you used. Answer in English, short enough to read while the track plays.`;
}

function buildTinyDeskPrompt(artist: string): string {
  return `I just watched ${artist}'s Tiny Desk concert. Search the web and find 2 to 4 good sources about this artist: long-form reviews, interviews, label or liner notes, "where to start" guides. Then give me: 1. The artist's story in a few lines and where this Tiny Desk set fits in their career. 2. The albums to start with: 3 albums in the order I should hear them, one line each on why. 3. Two or three artists around them (influences, collaborators, scene) with the album to start with, and no "fans also like". 4. Links to every source you used. Answer in English, short enough to read while the track plays.`;
}

export function getChatGPTUrl(track: string, artist: string, album: string | null, isTinyDesk = false): string {
  const prompt = isTinyDesk ? buildTinyDeskPrompt(artist) : buildPrompt(track, artist, album);
  return `https://chatgpt.com/?hints=search&q=${encodeURIComponent(prompt)}`;
}

export function renderDigDeeper(
  container: HTMLElement,
  releaseId: string,
  track: string,
  artist: string,
  album: string | null,
  isTinyDesk = false,
): void {
  const url = getChatGPTUrl(track, artist, album, isTinyDesk);

  const section = document.createElement("section");
  section.className = "record-section dig-deeper-section";
  section.innerHTML = `
    <a href="${url}" target="_blank" rel="noopener" class="dig-deeper-btn">Dig deeper</a>
    <textarea class="note-input dig-paste-input" placeholder="Paste what you learned or write your own thoughts..." rows="3"></textarea>
    <button class="dig-paste-save" disabled>Save note</button>
  `;

  const textarea = section.querySelector<HTMLTextAreaElement>(".dig-paste-input")!;
  const saveBtn = section.querySelector<HTMLButtonElement>(".dig-paste-save")!;
  const notesList = container.closest("#screen")?.querySelector<HTMLDivElement>("#notes-list");

  textarea.addEventListener("focus", () => {
    setTimeout(() => textarea.scrollIntoView({ behavior: "smooth", block: "center" }), 300);
  });

  textarea.addEventListener("input", () => {
    saveBtn.disabled = !textarea.value.trim();
  });

  saveBtn.addEventListener("click", async () => {
    const text = textarea.value.trim();
    if (!text) return;
    saveBtn.disabled = true;
    saveBtn.textContent = "Saving...";
    await supabase.from("notes").insert({ body: text, release_id: releaseId });

    // Add note inline
    const date = new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short" });
    const noteEl = document.createElement("div");
    noteEl.className = "saved-note";
    noteEl.innerHTML = `<p class="saved-note-body note-body">${escapeMarkup(text)}</p><span class="saved-note-date">${date}</span>`;
    if (notesList) {
      notesList.prepend(noteEl);
    }

    textarea.value = "";
    saveBtn.textContent = "Save note";
  });

  container.appendChild(section);
}
