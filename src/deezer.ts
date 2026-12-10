function jsonp<T>(url: string): Promise<T | null> {
  return new Promise((resolve) => {
    const cbName = `_dz_${Date.now()}_${Math.random().toString(36).slice(2)}`;
    const script = document.createElement("script");
    const timeout = setTimeout(() => { cleanup(); resolve(null); }, 8000);

    function cleanup() {
      clearTimeout(timeout);
      delete (window as any)[cbName];
      script.remove();
    }

    (window as any)[cbName] = (data: any) => { cleanup(); resolve(data); };
    script.src = `${url}${url.includes("?") ? "&" : "?"}output=jsonp&callback=${cbName}`;
    script.onerror = () => { cleanup(); resolve(null); };
    document.head.appendChild(script);
  });
}

export interface DeezerAlbumResult {
  id: number;
  title: string;
  cover_xl: string | null;
  cover_big: string | null;
  artist: { id: number; name: string } | null;
}

export interface DeezerTrackResult {
  id: number;
  title: string;
  preview: string | null;
  artist: { id: number; name: string } | null;
}

export async function searchAlbum(artist: string, title: string): Promise<DeezerAlbumResult | null> {
  const q = `artist:"${artist}" album:"${title}"`;
  const data = await jsonp<{ data: DeezerAlbumResult[] }>(
    `https://api.deezer.com/search/album?q=${encodeURIComponent(q)}&limit=3`
  );
  if (!data?.data?.length) return null;

  const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9 ]/g, "").trim();
  const normArtist = norm(artist);
  return data.data.find((d) => norm(d.artist?.name || "") === normArtist) || data.data[0];
}

export async function searchTrack(artist: string, track: string): Promise<DeezerTrackResult | null> {
  const q = `artist:"${artist}" track:"${track}"`;
  const data = await jsonp<{ data: DeezerTrackResult[] }>(
    `https://api.deezer.com/search?q=${encodeURIComponent(q)}&limit=3`
  );
  if (!data?.data?.length) return null;

  const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9 ]/g, "").trim();
  const normArtist = norm(artist);
  return data.data.find((d) => norm(d.artist?.name || "") === normArtist) || data.data[0];
}
