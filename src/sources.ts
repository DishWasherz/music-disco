export interface SourceDef {
  id: string;
  label: string;
  description: string;
  url: string;
  cadence: string;
  trial: boolean;
  color: string;
}

export const SOURCES: SourceDef[] = [
  {
    id: "qobuz_semaine",
    label: "Qobuz Album de la semaine",
    description: "Weekly album pick by Qobuz editors",
    url: "https://www.qobuz.com/fr-fr/magazine/section/news/editor-picks",
    cadence: "Weekly",
    trial: false,
    color: "#2B4BF2",
  },
  {
    id: "qobuz_qobuzissime",
    label: "Qobuz Qobuzissime",
    description: "Top-rated albums on Qobuz",
    url: "https://www.qobuz.com/fr-fr/magazine/section/news/editor-picks",
    cadence: "Weekly",
    trial: false,
    color: "#2B4BF2",
  },
  {
    id: "qobuz_chronique",
    label: "Qobuz Chronique",
    description: "Qobuz album reviews",
    url: "https://www.qobuz.com/fr-fr/magazine/section/news/editor-picks",
    cadence: "Weekly",
    trial: false,
    color: "#2B4BF2",
  },
  {
    id: "qobuz_roundup",
    label: "Qobuz Monthly Roundup",
    description: "Best albums of the month",
    url: "https://www.qobuz.com/fr-fr/magazine/section/news/editor-picks",
    cadence: "Monthly",
    trial: false,
    color: "#2B4BF2",
  },
  {
    id: "qobuz_grands_angles",
    label: "Qobuz Grands Angles",
    description: "Artist deep dives and genre panoramas",
    url: "https://www.qobuz.com/fr-fr/magazine/section/panoramas",
    cadence: "Weekly",
    trial: false,
    color: "#2B4BF2",
  },
  {
    id: "qobuz_interview",
    label: "Qobuz Interviews",
    description: "Artist interviews with their latest album",
    url: "https://www.qobuz.com/fr-fr/magazine/section/interviews",
    cadence: "Weekly",
    trial: false,
    color: "#2B4BF2",
  },
  {
    id: "telerama",
    label: "Telerama",
    description: "Bravo and Tres bien rated albums",
    url: "https://www.telerama.fr/liste/albums/4t/",
    cadence: "Weekly",
    trial: false,
    color: "#e63946",
  },
  {
    id: "tsfjazz",
    label: "TSF Jazz",
    description: "Jazzlive: album souvenir — one older album per week",
    url: "https://www.tsfjazz.com/jazzlive-album-souvenir",
    cadence: "Weekly",
    trial: false,
    color: "#1D3557",
  },
  {
    id: "bandcamp_jazz",
    label: "Bandcamp Best Jazz",
    description: "Monthly best jazz picks",
    url: "https://daily.bandcamp.com/best-jazz",
    cadence: "Monthly",
    trial: false,
    color: "#1DA0C3",
  },
  {
    id: "bandcamp_soul",
    label: "Bandcamp Best Soul",
    description: "Monthly best soul picks",
    url: "https://daily.bandcamp.com/best-soul",
    cadence: "Monthly",
    trial: false,
    color: "#1DA0C3",
  },
  {
    id: "bandcamp_folk",
    label: "Bandcamp Best Folk",
    description: "Monthly best folk picks",
    url: "https://daily.bandcamp.com/best-folk",
    cadence: "Monthly",
    trial: false,
    color: "#1DA0C3",
  },
  {
    id: "bandcamp_reissues",
    label: "Bandcamp Best Reissues",
    description: "Monthly best reissues — the deep cuts",
    url: "https://daily.bandcamp.com/best-reissues",
    cadence: "Monthly",
    trial: false,
    color: "#1DA0C3",
  },
  {
    id: "bandcamp_beats",
    label: "Bandcamp Best Beat Tapes",
    description: "Monthly best beat tapes",
    url: "https://daily.bandcamp.com/best-beat-tapes",
    cadence: "Monthly",
    trial: true,
    color: "#1DA0C3",
  },
  {
    id: "bandcamp_hiphop",
    label: "Bandcamp Best Hip-Hop",
    description: "Monthly best hip-hop picks",
    url: "https://daily.bandcamp.com/best-hip-hop",
    cadence: "Monthly",
    trial: true,
    color: "#1DA0C3",
  },
  {
    id: "rough_trade",
    label: "Rough Trade",
    description: "Album of the month",
    url: "https://blog.roughtrade.com/tag/album-of-the-month/",
    cadence: "Monthly",
    trial: false,
    color: "#000",
  },
  {
    id: "aquarium_drunkard",
    label: "Aquarium Drunkard",
    description: "Reviews, reissues, archival releases",
    url: "https://aquariumdrunkard.com",
    cadence: "Weekly",
    trial: false,
    color: "#264653",
  },
  {
    id: "nova",
    label: "Nova Tunes",
    description: "Compilation volumes — every track is a track to try",
    url: "https://www.novatunes.com",
    cadence: "Every 6 months",
    trial: false,
    color: "#FF5A36",
  },
  {
    id: "tiny_desk",
    label: "Tiny Desk",
    description: "NPR Tiny Desk concerts with the artist's latest album",
    url: "https://www.npr.org/series/tiny-desk-concerts",
    cadence: "2x/week",
    trial: false,
    color: "#E76F51",
  },
  {
    id: "year_end_2026",
    label: "Year-end 2026",
    description: "Best-of lists from multiple sources",
    url: "",
    cadence: "Once (Dec 2026)",
    trial: false,
    color: "#FFD23F",
  },
];

export const SOURCES_BY_ID = new Map(SOURCES.map((s) => [s.id, s]));

export function outletForMention(source: string) {
  return source === "qobuz_interview" ? "qobuz" : source;
}

export function qobuzStickerLabel(kind: string | null) {
  const label = kind?.trim();
  return label === "Grands Angles" ? label : label?.split(" ")[0] || "Q";
}

export const MANUAL_SOURCES = [
  { label: "Friends", description: "Manual recommendations from friends" },
  { label: "Import", description: "Screenshots and pasted lists" },
];
