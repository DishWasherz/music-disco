import { escapeMarkup } from "./escape-markup";

const genreColors = [
  ["Jazz", "#1D3557"],
  ["Soul & R&B", "#E63946", true],
  ["Hip-hop", "#6A0572"],
  ["Electronic", "#00B4D8", true],
  ["Folk", "#606C38"],
  ["Rock & Indie", "#E76F51", true],
  ["World", "#D4A373", true],
  ["Pop", "#FF8FB1", true],
  ["Blues", "#264653"],
  ["Country", "#BC6C25", true],
] as const;

export function renderGenreTag(genre: string | null, onCover = false) {
  const name = genre?.trim();
  if (!name) return "";
  const [label, color, darkText] = genreColors.find(([label]) => label.toLowerCase() === name.toLowerCase())
    ?? [name, "#514A43", false];
  return `<span class="genre-tag${onCover ? " cover-genre-tag" : ""}" style="background:${color}${darkText ? ";color:var(--ink)" : ""}">${escapeMarkup(label)}</span>`;
}
