import { SOURCES_BY_ID } from "./sources";
import type { Mention } from "./types";

export function appendReviewClippings(container: Element, mentions: Mention[]) {
  const seen = new Set<string>();
  const newestFirst = mentions.toSorted((a, b) =>
    (b.published_on ?? "").localeCompare(a.published_on ?? "")
  );
  for (const mention of newestFirst) {
    if (mention.source === "manual") continue;
    const source = mention.source as string;
    const name = source === "telerama" ? "Télérama"
      : source === "qobuz" ? "Qobuz"
      : source === "bandcamp" ? "Bandcamp Daily"
      : source === "year_end" ? mention.kind || "Year-end 2026"
      : SOURCES_BY_ID.get(source)?.label;
    if (!name) continue;

    const label = mention.grade ? `${name}, ${mention.grade}` : name;
    if (seen.has(label)) continue;
    seen.add(label);

    const clipping = document.createElement("p");
    clipping.textContent = "Also reviewed by ";
    if (mention.url && /^https?:\/\//i.test(mention.url)) {
      const link = document.createElement("a");
      link.href = mention.url;
      link.textContent = label;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.addEventListener("click", (event) => event.stopPropagation());
      clipping.append(link);
    } else {
      clipping.append(label);
    }
    container.append(clipping);
  }
}
