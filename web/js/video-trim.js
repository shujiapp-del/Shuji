// Recortar un vídeo y elegir su portada antes de publicarlo. El corte de verdad lo hace el servidor (server/posts.ts);
// aquí se elige el trozo y se ve repetido tal como quedará.
import { h, toast } from './dom.js';
import { pushLayer } from './layers.js';

const FRAMES = 9;
const MIN = 1000;
const two = (n) => String(n).padStart(2, '0');
export const clock = (ms) => `${Math.floor(ms / 60_000)}:${two(Math.floor(ms / 1000) % 60)}`;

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

/** Un vídeo cargado del que se pueden sacar fotogramas, de uno en uno. */
async function frames(url) {
  const v = h('video', { src: url, preload: 'auto', playsinline: true });
  v.muted = true;
  await new Promise((ok, no) => { v.onloadeddata = ok; v.onerror = () => no(new Error('No se pudo leer el vídeo')); });
  // Algunos vídeos grabados en el navegador no dicen cuánto duran hasta que se busca el final.
  if (!Number.isFinite(v.duration)) { v.currentTime = 1e7; await new Promise((ok) => { v.onseeked = ok; }); }
  const at = async (ms) => {
    const t = Math.min(Math.max(0.05, ms / 1000), Math.max(0.05, v.duration - 0.05));
    if (Math.abs(v.currentTime - t) > 0.01) { v.currentTime = t; await new Promise((ok) => { v.onseeked = ok; setTimeout(ok, 3000); }); }
    return v;
  };
  return { ms: v.duration * 1000, w: v.videoWidth, h: v.videoHeight, at, free: () => { v.removeAttribute('src'); v.load(); } };
}
async function jpeg(v, max) {
  const k = Math.min(1, max / Math.max(v.videoWidth, v.videoHeight));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(v.videoWidth * k));
  c.height = Math.max(1, Math.round(v.videoHeight * k));
  c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
  return new Promise((ok) => { c.toBlob((b) => ok(b && b.size <= 256 * 1024 ? b : null), 'image/jpeg', 0.82); });
}
/** El fotograma de un momento del vídeo como foto pequeña, o null si este aparato no puede sacarlo. */
export async function coverOf(url, ms) {
  try { const f = await frames(url); const out = await jpeg(await f.at(ms), 640); f.free(); return out; } catch { return null; }
}

/** Abre el recorte. `maxMs`: lo más que puede durar. Devuelve { clip, coverAt } (clip null: entero), o null si se cancela. */
export async function openTrim(url, { clip = null, coverAt = null, maxMs = 0, cover = true, tab = 'trim' } = {}) {
  let f;
  try { f = await frames(url); } catch (err) { toast(err.message, true); return null; }
  const total = f.ms;
  const longest = maxMs ? Math.min(maxMs, total) : total;
  let from = clip?.from ?? 0;
  let to = clip?.to ?? Math.min(total, longest);
  let mark = coverAt ?? from;
  return new Promise((resolve) => {
    const previous = document.activeElement;
    const video = h('video', { src: url, playsinline: true, autoplay: true, class: 'vt-video' });
    video.muted = true;
    const strip = h('canvas', { class: 'vt-frames', width: '900', height: '112', 'aria-hidden': 'true' });
    const head = h('i', { class: 'vt-head' });
    const len = h('span', { class: 'vt-len' });
    const pct = (ms) => `${(ms / total) * 100}%`;
    const grip = (which, label) => h('button', { class: `vt-grip ${which}`, type: 'button', role: 'slider', 'aria-label': label, 'aria-valuemin': '0', 'aria-valuemax': String(Math.round(total / 1000)), onKeydown: (e) => {
      const d = { ArrowLeft: -1, ArrowRight: 1, ArrowDown: -1, ArrowUp: 1 }[e.key];
      if (!d) return;
      e.preventDefault();
      move(which, (which === 'a' ? from : to) + d * 250);
    } }, h('i'));
    const win = h('div', { class: 'vt-win' }, grip('a', 'Principio'), grip('b', 'Final'));
    const pin = h('button', { class: 'vt-pin', type: 'button', role: 'slider', 'aria-label': 'Momento de la portada', 'aria-valuemin': '0', 'aria-valuemax': String(Math.round(total / 1000)), onKeydown: (e) => {
      const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
      if (d) { e.preventDefault(); place(mark + d * 200); }
    } });
    const track = h('div', { class: 'vt-track' }, strip, h('span', { class: 'vt-out a' }), h('span', { class: 'vt-out b' }), win, head, pin);

    function paint() {
      const trim = tab === 'trim';
      win.hidden = !trim; head.hidden = !trim; pin.hidden = trim;
      win.style.left = pct(from); win.style.width = pct(to - from);
      track.querySelector('.vt-out.a').style.width = pct(from);
      track.querySelector('.vt-out.b').style.width = pct(total - to);
      win.children[0].setAttribute('aria-valuenow', String(Math.round(from / 1000)));
      win.children[1].setAttribute('aria-valuenow', String(Math.round(to / 1000)));
      pin.style.left = pct(mark);
      pin.setAttribute('aria-valuenow', String(Math.round(mark / 1000)));
      len.textContent = trim ? `${((to - from) / 1000).toLocaleString('es-ES', { maximumFractionDigits: 1 })} s${maxMs && total > maxMs ? `, máximo ${Math.round(maxMs / 1000)} s` : ''}` : 'Desliza para elegir la portada';
      tabs.forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === tab)));
    }
    /** Mueve un extremo sin que el trozo pase del máximo ni baje de un segundo. */
    function move(which, ms) {
      if (which === 'a') { from = Math.max(0, Math.min(ms, to - Math.min(MIN, total))); if (to - from > longest) to = from + longest; } else { to = Math.min(total, Math.max(ms, from + Math.min(MIN, total))); if (to - from > longest) from = to - longest; }
      mark = Math.min(Math.max(mark, from), to);
      video.pause();
      video.currentTime = (which === 'a' ? from : Math.max(from, to - 50)) / 1000;
      paint();
    }
    function place(ms) { mark = Math.min(Math.max(ms, from), to - 50); video.pause(); video.currentTime = mark / 1000; paint(); }
    const play = () => { if (tab === 'trim') { if (video.currentTime * 1000 < from || video.currentTime * 1000 >= to) video.currentTime = from / 1000; video.play().catch(() => {}); } };
    const setTab = (id) => { tab = id; if (id === 'cover') place(mark); else play(); paint(); };

    let drag = null;
    track.addEventListener('pointerdown', (e) => {
      const box = track.getBoundingClientRect();
      const ms = ((e.clientX - box.left) / box.width) * total;
      e.preventDefault();
      track.setPointerCapture(e.pointerId);
      if (tab === 'cover') { drag = { kind: 'pin', box }; return place(ms); }
      const g = e.target.closest('.vt-grip');
      // sin acertar en un extremo se mueve el más cercano; desde dentro, el trozo entero
      const kind = g ? (g.classList.contains('a') ? 'a' : 'b') : ms > from && ms < to && to - from < total - 50 ? 'win' : Math.abs(ms - from) < Math.abs(ms - to) ? 'a' : 'b';
      drag = { kind, box, at: ms, from, to };
      if (!g && kind !== 'win') move(kind, ms);
    });
    track.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const ms = ((e.clientX - drag.box.left) / drag.box.width) * total;
      if (drag.kind === 'pin') place(ms);
      else if (drag.kind === 'win') { const size = drag.to - drag.from; from = Math.max(0, Math.min(total - size, drag.from + ms - drag.at)); to = from + size; mark = Math.min(Math.max(mark, from), to); video.pause(); video.currentTime = from / 1000; paint(); } else move(drag.kind, ms);
    });
    for (const ev of ['pointerup', 'pointercancel']) track.addEventListener(ev, () => { if (drag) { drag = null; play(); } });
    video.addEventListener('timeupdate', () => { if (tab === 'trim' && !drag && video.currentTime * 1000 >= to) { video.currentTime = from / 1000; video.play().catch(() => {}); } });
    let raf = 0;
    const tick = () => { head.style.left = pct(Math.min(to, Math.max(from, video.currentTime * 1000))); raf = requestAnimationFrame(tick); };

    const finish = (out) => { free(); cancelAnimationFrame(raf); video.removeAttribute('src'); video.load(); layer.remove(); stop = true; f.free(); previous?.focus?.(); resolve(out); };
    const tabs = [['trim', 'Recortar'], ['cover', 'Portada']].map(([id, label]) => h('button', { type: 'button', role: 'tab', 'data-tab': id, onClick: () => setTab(id) }, label));
    const layer = h('div', { class: 'vt', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Recortar el vídeo' },
      h('div', { class: 'vt-box' },
        h('header', { class: 'edit-top' }, h('button', { class: 'txt-btn', type: 'button', onClick: () => finish(null) }, 'Cancelar'), h('h1', null, cover ? 'Tu vídeo' : 'Recortar'), h('button', { class: 'txt-btn go', type: 'button', onClick: () => finish({ clip: from > 80 || to < total - 80 ? { from: Math.round(from), to: Math.round(to) } : null, coverAt: Math.round(mark) }) }, 'Listo')),
        h('div', { class: 'vt-stage', onClick: () => { if (tab === 'trim') { if (video.paused) play(); else video.pause(); } } }, video),
        h('div', { class: 'vt-foot' }, len, track, cover && h('div', { class: 'vt-tabs', role: 'tablist' }, ...tabs))));
    const free = pushLayer(layer, () => finish(null));
    document.body.append(layer);
    video.addEventListener('loadedmetadata', () => { video.currentTime = (tab === 'cover' ? mark : from) / 1000; if (tab === 'cover') video.pause(); }, { once: true });
    paint();
    tick();
    // La tira de fotogramas se va llenando sin hacer esperar.
    let stop = false;
    (async () => {
      const x = strip.getContext('2d');
      const w = strip.width / FRAMES;
      for (let i = 0; i < FRAMES && !stop; i += 1) {
        const v = await f.at(((i + 0.5) / FRAMES) * total);
        const k = Math.max(w / v.videoWidth, strip.height / v.videoHeight);
        x.save();
        x.beginPath(); x.rect(i * w, 0, w + 1, strip.height); x.clip();
        x.drawImage(v, i * w + (w - v.videoWidth * k) / 2, (strip.height - v.videoHeight * k) / 2, v.videoWidth * k, v.videoHeight * k);
        x.restore();
      }
    })().catch(() => {});
  });
}
