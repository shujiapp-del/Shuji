// Aparte de video-trim.js porque las historias lo necesitan desde el arranque y el recortador no.
/** Reproduce solo un trozo, en bucle: para un vídeo que el servidor todavía no ha cortado. */
export function onlyClip(video, clip, loop = true) {
  if (!clip) return video;
  const from = clip.from / 1000;
  const to = clip.to / 1000;
  video.loop = false;
  const start = () => { if (video.currentTime < from - 0.2 || video.currentTime > to) video.currentTime = from; };
  video.addEventListener('loadedmetadata', start);
  video.addEventListener('play', start);
  video.addEventListener('timeupdate', () => {
    if (video.currentTime < to) return;
    if (loop) { video.currentTime = from; return; }
    video.pause();
    video.dispatchEvent(new Event('ended'));
  });
  if (loop) video.addEventListener('ended', () => { video.currentTime = from; video.play().catch(() => {}); });
  return video;
}
