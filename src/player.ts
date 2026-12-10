const audio = new Audio();
let currentTrackId: string | null = null;
let wasPlaying = false;
let onChangeCallback: (() => void) | null = null;
let queue: Array<{ trackId: string; deezerTrackId: number }> = [];
let queueIndex = -1;

const previewCache = new Map<number, { url: string; fetchedAt: number }>();
const CACHE_TTL = 30 * 60 * 1000; // 30 minutes

function fetchPreviewJsonp(deezerTrackId: number): Promise<string | null> {
  return new Promise((resolve) => {
    const cbName = `_dz_${deezerTrackId}_${Date.now()}`;
    const script = document.createElement("script");
    const timeout = setTimeout(() => {
      cleanup();
      resolve(null);
    }, 5000);

    function cleanup() {
      clearTimeout(timeout);
      delete (window as any)[cbName];
      script.remove();
    }

    (window as any)[cbName] = (data: any) => {
      cleanup();
      resolve(data?.preview || null);
    };

    script.src = `https://api.deezer.com/track/${deezerTrackId}?output=jsonp&callback=${cbName}`;
    script.onerror = () => { cleanup(); resolve(null); };
    document.head.appendChild(script);
  });
}

async function getPreviewUrl(deezerTrackId: number): Promise<string | null> {
  const cached = previewCache.get(deezerTrackId);
  if (cached && Date.now() - cached.fetchedAt < CACHE_TTL) {
    return cached.url;
  }

  const url = await fetchPreviewJsonp(deezerTrackId);
  if (url) {
    previewCache.set(deezerTrackId, { url, fetchedAt: Date.now() });
  }
  return url;
}

export function onChange(cb: () => void) {
  onChangeCallback = cb;
}

function notify() {
  onChangeCallback?.();
}

export function getCurrentTrackId() {
  return currentTrackId;
}

export function isPlaying() {
  return !audio.paused;
}

export function getCurrentTime() {
  return Math.floor(audio.currentTime);
}

export function getDuration() {
  return Math.floor(audio.duration || 30);
}

export async function play(trackId: string, deezerTrackId: number) {
  if (currentTrackId === trackId && !audio.paused) {
    audio.pause();
    notify();
    return;
  }

  if (currentTrackId === trackId && audio.paused) {
    audio.play();
    wasPlaying = true;
    notify();
    return;
  }

  currentTrackId = trackId;
  notify();

  const url = await getPreviewUrl(deezerTrackId);
  if (!url) {
    currentTrackId = null;
    notify();
    return;
  }

  audio.src = url;
  audio.play();
  wasPlaying = true;
  notify();
}

export function setQueue(tracks: Array<{ trackId: string; deezerTrackId: number }>) {
  queue = tracks;
  queueIndex = -1;
}

export async function playQueue(startIndex = 0) {
  if (!queue.length) return;
  queueIndex = startIndex;
  const t = queue[queueIndex];
  await play(t.trackId, t.deezerTrackId);
}

export function stop() {
  audio.pause();
  audio.src = "";
  currentTrackId = null;
  wasPlaying = false;
  notify();
}

async function playNext() {
  queueIndex++;
  const t = queue[queueIndex];
  currentTrackId = t.trackId;
  notify();

  const url = await getPreviewUrl(t.deezerTrackId);
  if (!url) {
    currentTrackId = null;
    notify();
    return;
  }

  audio.src = url;
  audio.play();
  notify();
}

audio.addEventListener("ended", () => {
  if (wasPlaying && queueIndex >= 0 && queueIndex < queue.length - 1) {
    playNext();
  } else {
    wasPlaying = false;
    currentTrackId = null;
    notify();
  }
});

audio.addEventListener("timeupdate", notify);
