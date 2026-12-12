import { escapeMarkup } from "./escape-markup";
import type { Track } from "./types";

export function renderFullTracklist(tracks: Track[]) {
  if (!tracks.length) return "";
  return `<details class="full-tracklist">
    <summary>Full tracklist <span class="tracklist-count">${tracks.length} ${tracks.length === 1 ? "track" : "tracks"}</span></summary>
    <ol class="track-list">
      ${tracks.map((track) => `<li class="track-item">
        <button class="track-play preview-toggle" data-track-id="${track.id}" data-deezer-id="${track.deezer_track_id || ""}" ${track.deezer_track_id ? "" : "disabled"}>
          <span class="preview-icon" aria-hidden="true"></span>
        </button>
        <span class="full-track-position">${track.position ?? "–"}</span>
        <span class="track-title">${escapeMarkup(track.title)}</span>
      </li>`).join("")}
    </ol>
  </details>`;
}
