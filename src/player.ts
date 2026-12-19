const audio = new Audio();
let currentTrackId: string | null = null;
let wasPlaying = false;
let requestId = 0;
let pendingTrackId: string | null = null;
let onChangeCallback: (() => void) | null = null;
type Preview = { trackId: string; deezerTrackId: number };
let queue: Preview[] = [];
let queueIndex = -1;

const previewCache = new Map<number, { url: string; fetchedAt: number }>();
const CACHE_TTL = 30 * 60 * 1000; // 30 minutes

function fetchPreviewJsonp(deezerTrackId: number): Promise<string | null> {
  return new Promise((resolve) => {
    const cbName = `_dz_${deezerTrackId}_${Date.now()}_${Math.random().toString(36).slice(2)}`;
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

async function playAudio(request: number) {
  try {
    await audio.play();
  } catch {
    if (request !== requestId) return;
    wasPlaying = false;
  }
  if (request === requestId) notify();
}

async function startTrack(trackId: string, deezerTrackId: number) {
  const request = ++requestId;
  pendingTrackId = trackId;
  currentTrackId = null;
  wasPlaying = false;
  audio.pause();
  notify();

  const url = await getPreviewUrl(deezerTrackId);
  if (request !== requestId) return "cancelled";
  pendingTrackId = null;
  if (!url) return "unavailable";

  audio.src = url;
  currentTrackId = trackId;
  wasPlaying = true;
  await playAudio(request);
  return "attempted";
}

export async function play(trackId: string, deezerTrackId: number, continueInQueue = false) {
  if (pendingTrackId === trackId) return;
  if (currentTrackId !== trackId) {
    const index = continueInQueue ? queue.findIndex((track) => track.deezerTrackId === deezerTrackId) : -1;
    if (index >= 0) {
      await playQueue(index, { trackId, deezerTrackId });
    } else {
      queueIndex = -1;
      await startTrack(trackId, deezerTrackId);
    }
    return;
  }

  if (audio.paused) {
    wasPlaying = true;
    await playAudio(++requestId);
  } else {
    ++requestId;
    wasPlaying = false;
    audio.pause();
    notify();
  }
}

export function setQueue(tracks: Preview[], { preserveCurrent = false } = {}) {
  const activeTrackId = preserveCurrent && queueIndex >= 0 ? pendingTrackId ?? currentTrackId : null;
  const seen = new Set<number>();
  queue = tracks.filter(({ deezerTrackId }) => {
    if (seen.has(deezerTrackId)) return false;
    seen.add(deezerTrackId);
    return true;
  });
  queueIndex = activeTrackId ? queue.findIndex(({ trackId }) => trackId === activeTrackId) : -1;
}

export async function playQueue(startIndex = 0, selected?: Preview) {
  const currentQueue = queue;
  for (let index = startIndex; index < currentQueue.length && currentQueue === queue; index++) {
    const track = index === startIndex && selected ? selected : currentQueue[index];
    queueIndex = index;
    const result = await startTrack(track.trackId, track.deezerTrackId);
    if (result !== "unavailable") return;
  }
  if (currentQueue === queue) queueIndex = -1;
}

export function stop() {
  ++requestId;
  pendingTrackId = null;
  currentTrackId = null;
  wasPlaying = false;
  queueIndex = -1;
  audio.pause();
  audio.removeAttribute("src");
  audio.load();
  notify();
}

audio.addEventListener("ended", () => {
  if (!currentTrackId || !audio.ended) return;
  if (wasPlaying && queueIndex >= 0 && queueIndex < queue.length - 1) {
    void playQueue(queueIndex + 1);
  } else {
    wasPlaying = false;
    currentTrackId = null;
    notify();
  }
});

audio.addEventListener("play", notify);
audio.addEventListener("pause", notify);
audio.addEventListener("error", notify);
audio.addEventListener("timeupdate", notify);
