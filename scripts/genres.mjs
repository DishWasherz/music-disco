const GENRE_MAP = {
  "rap/hip hop": "Hip-hop",
  "hip-hop/rap": "Hip-hop",
  "hip-hop": "Hip-hop",
  "rap": "Hip-hop",
  "hip hop": "Hip-hop",
  "jazz": "Jazz",
  "soul & funk": "Soul & R&B",
  "soul & r&b": "Soul & R&B",
  "r&b": "Soul & R&B",
  "soul": "Soul & R&B",
  "funk": "Soul & R&B",
  "rnb": "Soul & R&B",
  "pop": "Pop",
  "rock": "Rock & Indie",
  "pop/rock": "Rock & Indie",
  "rock & indie": "Rock & Indie",
  "alternative": "Rock & Indie",
  "indie": "Rock & Indie",
  "indie rock": "Rock & Indie",
  "punk": "Rock & Indie",
  "folk": "Folk",
  "singer-songwriter": "Folk",
  "country": "Country",
  "blues": "Blues",
  "electro": "Electronic",
  "electronic": "Electronic",
  "dance": "Electronic",
  "house": "Electronic",
  "techno": "Electronic",
  "trip-hop": "Electronic",
  "downtempo": "Electronic",
  "ambient": "Electronic",
  "world": "World",
  "african music": "World",
  "afro": "World",
  "latin music": "World",
  "brazilian music": "World",
  "musiques du monde": "World",
  "musique du monde": "World",
};

const DROP = /(?:^|[^a-z])(?:classical|classique|chanson|reggae|métal|metal)(?:$|[^a-z])/i;
const EXEMPT = new Set(["tiny_desk", "gilles_peterson", "tsfjazz", "nova", "manual"]);

export function classifyGenres(values) {
  const names = values.filter(Boolean).map((value) => value.trim());
  return {
    droppedGenre: names.find((name) => DROP.test(name)) ?? null,
    genre: names.map((name) => GENRE_MAP[name.toLowerCase()]).find(Boolean) ?? null,
  };
}

export function isGenreExempt(source) {
  return EXEMPT.has(source);
}

export function qobuzGenres(doc) {
  const genres = [];
  for (const node of doc.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      const parsed = JSON.parse(node.text);
      const entities = Array.isArray(parsed) ? parsed : parsed["@graph"] || [parsed];
      for (const entity of entities) {
        const types = [entity["@type"]].flat();
        if (types.some((type) => type === "MusicAlbum" || type === "Product")) {
          genres.push(...[entity.genre].flat().filter((genre) => typeof genre === "string"));
        }
      }
    } catch { /* Other metadata can still contain the genre. */ }
  }
  for (const node of doc.querySelectorAll('[itemprop="genre"], meta[property="music:genre"], .album-genre')) {
    genres.push(node.getAttribute("content") || node.text.trim());
  }
  return genres;
}
