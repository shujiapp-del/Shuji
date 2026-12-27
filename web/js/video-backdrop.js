// Fondo de un vídeo que no llena la pantalla: el propio vídeo, muy pequeño y desenfocado, en vez de barras negras.
import { h } from './dom.js';

/** Un lienzo diminuto que sigue al vídeo (dos veces por segundo basta: va desenfocado). Se pone justo detrás de él. */
export function videoBackdrop(video) {
  const c = h('canvas', { class: 'vback', width: '36', height: '64', 'aria-hidden': 'true' });
  let last = 0;
  const draw = () => {
    const { videoWidth: w, videoHeight: hh } = video;
    if (!w || (video.currentTime && Math.abs(video.currentTime - last) < 0.5)) return;
    last = video.currentTime;
    const k = Math.max(c.width / w, c.height / hh);
    try { c.getContext('2d').drawImage(video, (c.width - w * k) / 2, (c.height - hh * k) / 2, w * k, hh * k); } catch { /* sin fondo se ve negro, como antes */ }
  };
  for (const ev of ['loadeddata', 'timeupdate', 'seeked']) video.addEventListener(ev, draw);
  return c;
}
