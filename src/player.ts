const audio = new Audio();
let currentTrackId: string | null = null;
let wasPlaying = false;
let onChangeCallback: (() => void) | null = null;
let queue: Array<{ trackId: string; previewUrl: string }> = [];
let queueIndex = -1;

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

export function play(trackId: string, previewUrl: string) {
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
  audio.src = previewUrl;
  audio.play();
  wasPlaying = true;
  notify();
}

export function setQueue(tracks: Array<{ trackId: string; previewUrl: string }>) {
  queue = tracks;
  queueIndex = -1;
}

export function playQueue(startIndex = 0) {
  if (!queue.length) return;
  queueIndex = startIndex;
  const t = queue[queueIndex];
  play(t.trackId, t.previewUrl);
}

export function stop() {
  audio.pause();
  audio.src = "";
  currentTrackId = null;
  wasPlaying = false;
  notify();
}

// Autoplay rule: when a track ends, play next only if something was already playing
audio.addEventListener("ended", () => {
  if (wasPlaying && queueIndex >= 0 && queueIndex < queue.length - 1) {
    queueIndex++;
    const t = queue[queueIndex];
    currentTrackId = t.trackId;
    audio.src = t.previewUrl;
    audio.play();
    notify();
  } else {
    wasPlaying = false;
    currentTrackId = null;
    notify();
  }
});

audio.addEventListener("timeupdate", notify);
