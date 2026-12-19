import type { Release } from "./types";

export function addAlbumSearchCopy(container: HTMLElement, release: Pick<Release, "artist" | "title">) {
  const search = [release.artist.trim(), release.title.trim()].filter(Boolean).join(" ");
  const button = document.createElement("button");
  button.type = "button";
  button.className = "album-copy-button";
  button.textContent = "Copy artist and album";

  const status = document.createElement("span");
  status.className = "album-copy-status";
  status.setAttribute("role", "status");

  const text = document.createElement("input");
  text.className = "album-copy-value";
  text.setAttribute("aria-label", "Artist and album search text");
  text.readOnly = true;
  text.hidden = true;
  text.value = search;

  let clearStatus: number | undefined;
  button.addEventListener("click", async () => {
    window.clearTimeout(clearStatus);
    try {
      await navigator.clipboard.writeText(search);
      text.hidden = true;
      status.textContent = "Copied";
      clearStatus = window.setTimeout(() => { status.textContent = ""; }, 2500);
    } catch {
      text.hidden = false;
      status.textContent = "Copy the selected text.";
      text.focus();
      text.select();
    }
  });

  container.prepend(button);
  container.append(status, text);
}
