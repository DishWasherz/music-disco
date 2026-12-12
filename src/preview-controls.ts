import { getCurrentTrackId, isPlaying, play } from "./player";

export function bindPreviewButton(button: HTMLButtonElement, title: string, continueInQueue = false) {
  button.dataset.previewTitle = title;
  button.addEventListener("click", () => {
    const { trackId, deezerId } = button.dataset;
    if (trackId && deezerId) void play(trackId, Number(deezerId), continueInQueue);
  });
}

export function updatePreviewButtons(container: HTMLElement) {
  const activeTrackId = isPlaying() ? getCurrentTrackId() : null;
  for (const button of container.querySelectorAll<HTMLButtonElement>(".preview-toggle")) {
    const playing = button.dataset.trackId === activeTrackId;
    button.classList.toggle("is-playing", playing);
    const label = `${playing ? "Pause" : "Play"} ${button.dataset.previewTitle}`;
    if (button.getAttribute("aria-label") !== label) button.setAttribute("aria-label", label);
  }
}
