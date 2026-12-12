import { releaseKey } from "./release-matching.mjs";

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
  album?: DeezerAlbumResult;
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

  const key = releaseKey(artist, title);
  return data.data.find((album) => key && releaseKey(album.artist?.name || "", album.title) === key) || null;
}

export async function searchTrack(artist: string, track: string, albumTitle?: string): Promise<DeezerTrackResult | null> {
  const q = `artist:"${artist}" track:"${track}"${albumTitle ? ` album:"${albumTitle}"` : ""}`;
  const data = await jsonp<{ data: DeezerTrackResult[] }>(
    `https://api.deezer.com/search?q=${encodeURIComponent(q)}&limit=3`
  );
  if (!data?.data?.length) return null;

  const key = releaseKey(artist, track);
  return data.data.find((result) =>
    key && releaseKey(result.artist?.name || "", result.title) === key &&
    (!albumTitle || (result.album && releaseKey(artist, result.album.title) === releaseKey(artist, albumTitle))),
  ) || null;
}
export async function albumTracklist(albumId: number) {
  const tracks: DeezerTrackResult[] = [];
  const pageSize = 100;
  for (let offset = 0; ; offset += pageSize) {
    const page = await jsonp<{ data?: DeezerTrackResult[]; next?: string; total?: number }>(
      `https://api.deezer.com/album/${albumId}/tracks?index=${offset}&limit=${pageSize}`,
    );
    if (!page?.data || page.data.some((track) => !Number.isSafeInteger(track.id) || !track.title?.trim())) return null;
    tracks.push(...page.data);
    if (!page.next && !((page.total ?? 0) > tracks.length)) return tracks.length ? tracks : null;
    if (page.data.length < pageSize || tracks.length > 32767) return null;
  }
}

export async function firstAlbumTrack(albumId: number) {
  const data = await jsonp<{ data: DeezerTrackResult[] }>(
    `https://api.deezer.com/album/${albumId}/tracks?limit=1`,
  );
  return data?.data?.[0] ?? null;
}
