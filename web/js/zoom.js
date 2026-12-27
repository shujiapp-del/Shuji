// Fotos con los dedos. En el visor: pellizcar o tocar dos veces para acercar, arrastrar para recorrerla, deslizar de lado
// para pasar y hacia abajo para cerrar. En Inicio: pellizcar levanta la foto y al soltar vuelve a su sitio.
import { h } from './dom.js';

const MAX = 5;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/** Gestos del visor sobre `stage`. `media()` da la foto o el vídeo que se ve ahora; `go(±1)` pasa (devuelve false si no hay más). */
export function viewerGestures(stage, { media, go, close, backdrop }) {
  const pts = new Map();
  let k = 1; let x = 0; let y = 0;
  let start = null; // cómo estaba todo al empezar el gesto
  let mode = null; // 'pan' | 'pinch' | 'side' | 'down'
  let lastTap = null;

  const put = (smooth) => {
    const el = media();
    if (!el) return;
    el.style.transition = smooth ? 'transform .22s ease' : 'none';
    el.style.transform = k === 1 && !x && !y ? '' : `translate(${x}px, ${y}px) scale(${k})`;
  };
  const dim = (v) => { backdrop.style.setProperty('--dim', String(v)); };
  /** Que no se pueda arrastrar más allá del borde de la foto. */
  const fence = () => {
    const el = media();
    const mx = Math.max(0, (el.offsetWidth * k - stage.clientWidth) / 2);
    const my = Math.max(0, (el.offsetHeight * k - stage.clientHeight) / 2);
    x = clamp(x, -mx, mx);
    y = clamp(y, -my, my);
  };
  /** Acerca a `next` dejando quieto el punto (px, py) de la pantalla. */
  const zoomTo = (next, px, py, from = { k, x, y }) => {
    const r = stage.getBoundingClientRect();
    const cx = px - r.left - r.width / 2;
    const cy = py - r.top - r.height / 2;
    k = clamp(next, 1, MAX);
    x = cx - ((cx - from.x) / from.k) * k;
    y = cy - ((cy - from.y) / from.k) * k;
  };
  const mid = () => { const [a, b] = [...pts.values()]; return { cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) || 1 }; };
  const isPhoto = () => media()?.tagName === 'IMG';
  const begin = () => {
    const [p] = pts.values();
    start = { k, x, y, px: p.x, py: p.y, t: performance.now(), ...(pts.size > 1 ? mid() : {}) };
  };

  stage.addEventListener('pointerdown', (e) => {
    if (e.target.tagName === 'VIDEO' && e.offsetY > e.target.clientHeight - 70) return; // la barra del vídeo
    if (pts.size > 1 || (e.pointerType === 'mouse' && e.button)) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (e.target.tagName !== 'VIDEO') stage.setPointerCapture(e.pointerId);
    mode = pts.size > 1 ? (isPhoto() ? 'pinch' : null) : k > 1 ? 'pan' : null;
    begin();
  });
  stage.addEventListener('pointermove', (e) => {
    if (!pts.has(e.pointerId) || !start) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (mode === 'pinch' && pts.size > 1) {
      const m = mid();
      zoomTo(start.k * (m.d / start.d), start.cx, start.cy, start);
      x += m.cx - start.cx;
      y += m.cy - start.cy;
      if (k > 1) fence();
      return put();
    }
    if (pts.size > 1) return;
    const dx = e.clientX - start.px;
    const dy = e.clientY - start.py;
    if (!mode && Math.hypot(dx, dy) > 8) mode = Math.abs(dx) > Math.abs(dy) ? 'side' : 'down';
    if (mode === 'pan') { x = start.x + dx; y = start.y + dy; fence(); put(); }
    else if (mode === 'side') { x = dx; put(); }
    else if (mode === 'down') { y = dy; dim(clamp(1 - Math.abs(dy) / 500, 0.35, 1)); put(); }
  });
  const end = (e) => {
    if (!pts.delete(e.pointerId) || !start) return;
    const dx = e.clientX - start.px;
    const dy = e.clientY - start.py;
    if (mode === 'pinch') {
      if (pts.size) { mode = k > 1 ? 'pan' : null; begin(); return; } // queda un dedo: sigue moviéndola
    }
    const fast = performance.now() - start.t < 250;
    if (e.type === 'pointercancel') reset(true);
    else if (mode === 'side') {
      const far = Math.abs(dx) > stage.clientWidth / 4 || (fast && Math.abs(dx) > 40);
      if (!far || go(dx < 0 ? 1 : -1) === false) reset(true);
    } else if (mode === 'down') { if (Math.abs(dy) > 110 || (fast && Math.abs(dy) > 60)) close(); else reset(true); }
    else if (!mode || (mode === 'pan' && Math.hypot(dx, dy) < 8)) {
      // dos toques seguidos en el mismo sitio: acercar o volver
      const now = performance.now();
      if (isPhoto() && lastTap && now - lastTap.t < 300 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 40) {
        lastTap = null;
        if (k > 1) reset(true); else { zoomTo(2.5, e.clientX, e.clientY); fence(); put(true); }
      } else lastTap = { t: now, x: e.clientX, y: e.clientY };
    }
    if (k <= 1.02 && mode === 'pinch') reset(true);
    if (!pts.size) { mode = null; start = null; }
  };
  stage.addEventListener('pointerup', end);
  stage.addEventListener('pointercancel', end);
  stage.addEventListener('wheel', (e) => {
    if (!isPhoto()) return;
    e.preventDefault();
    zoomTo(k * Math.exp(-e.deltaY / 300), e.clientX, e.clientY);
    if (k === 1) { x = 0; y = 0; } else fence();
    put();
  }, { passive: false });

  /** Foto en su sitio y a su tamaño. */
  function reset(smooth = false) { k = 1; x = 0; y = 0; dim(1); put(smooth); }
  return { reset };
}

/** Pellizcar una foto de Inicio: se levanta por encima de todo y al soltar vuelve. `pick(e)` dice qué imagen es. */
export function pinchPeek(el, pick) {
  const gap = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY) || 1;
  const center = (t) => [(t[0].clientX + t[1].clientX) / 2, (t[0].clientY + t[1].clientY) / 2];
  let up = null;
  const drop = () => {
    if (!up) return;
    const { copy, shade, img } = up;
    up = null;
    copy.style.transition = 'transform .24s ease';
    copy.style.transform = '';
    shade.style.opacity = '0';
    setTimeout(() => { shade.remove(); copy.remove(); img.style.visibility = ''; }, 240);
  };
  el.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 2 || up) return;
    const img = pick(e);
    if (!img?.complete || !img.naturalWidth) return;
    if (e.cancelable) e.preventDefault();
    const r = img.getBoundingClientRect();
    const [cx, cy] = center(e.touches);
    const copy = h('img', { class: 'peek-img', src: img.currentSrc || img.src, alt: '', style: { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`, 'object-fit': getComputedStyle(img).objectFit, 'transform-origin': `${cx - r.left}px ${cy - r.top}px` } });
    const shade = h('div', { class: 'peek-shade', 'aria-hidden': 'true' });
    document.body.append(shade, copy);
    img.style.visibility = 'hidden';
    up = { copy, shade, img, d: gap(e.touches), cx, cy };
  }, { passive: false });
  el.addEventListener('touchmove', (e) => {
    if (!up || e.touches.length < 2) return;
    if (e.cancelable) e.preventDefault();
    const k = clamp(gap(e.touches) / up.d, 1, MAX);
    const [cx, cy] = center(e.touches);
    up.copy.style.transform = `translate(${cx - up.cx}px, ${cy - up.cy}px) scale(${k})`;
    up.shade.style.opacity = String(clamp((k - 1) / 1.5, 0, 0.7));
  }, { passive: false });
  for (const ev of ['touchend', 'touchcancel']) el.addEventListener(ev, (e) => { if (e.touches.length < 2) drop(); });
}
