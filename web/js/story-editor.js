// Editor de historias: foto, vídeo o fondo de paisaje, filtros gratis (solo fotos), texto con estilos, stickers (emojis y
// propios), @menciones, tarjeta de canción y audio original. Con foto o color todo se compone en un solo lienzo (lo que
// ves es lo que se publica). Con vídeo, el vídeo se sube tal cual y lo que pongas encima (texto, stickers, dibujo,
// menciones, hora, canción) se publica como una capa transparente aparte que el visor pone encima del vídeo.
import { openTrim } from './video-trim.js';
import { videoBackdrop } from './video-backdrop.js';
import { api, putWithProgress, upload } from './core.js';
import { FILTERS, filtered } from './story-filters.js';
import { getMyStickers, openStickerMaker } from './mystickers.js';
import { h, icon, toast } from './dom.js';
import { pushLayer } from './layers.js';
import { makeJpeg } from './resize.js';
import { EMOJIS, uid, rrect, sizeOf as sizeOfBase, drawItem as drawItemBase, clip, drawControls, drawStrokes } from './overlay-editor.js';
import { optGroup, optRow, optSwitch } from './options.js';
import { canTag, openTagPeople } from './people-pick.js';
import { confirmSheet, openSheet } from './sheet.js';
import { AUD_LABELS, AUDIENCES, lastAudience, rememberAudience } from './story-audience.js';
import { openTextTool } from './text-tool.js';

const LW = 360;
const LH = 640;
const PS = 2; // escala de la vista previa
const ES = 3; // escala al publicar (1080×1920)
/** Fondos de paisaje de las historias: imágenes de 1080×1920 en web/img/historias, con miniaturas. */
const BG_SCENES = [
  { id: 'amanecer', name: 'Amanecer' }, { id: 'noche', name: 'Noche' }, { id: 'bosque', name: 'Bosque' },
  { id: 'costa', name: 'Costa' }, { id: 'dunas', name: 'Dunas' }, { id: 'nieve', name: 'Nieve' },
];
const BG_READY = new Map(); // id -> imagen ya cargada (se guardan pocas, para no llenar la memoria)
const BG_LOADING = new Map(); // id -> promesa de la carga en curso
function bgImage(id) {
  if (BG_READY.has(id)) return Promise.resolve(BG_READY.get(id));
  if (!BG_LOADING.has(id)) {
    BG_LOADING.set(id, new Promise((resolve) => {
      const im = new Image();
      im.onload = () => {
        BG_LOADING.delete(id);
        if (BG_READY.size >= 3) BG_READY.delete(BG_READY.keys().next().value);
        BG_READY.set(id, im);
        resolve(im);
      };
      im.onerror = () => { BG_LOADING.delete(id); resolve(null); };
      im.src = `/img/historias/${id}.jpg`;
    }));
  }
  return BG_LOADING.get(id);
}
const SANS = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
const mount = () => document.getElementById('app') ?? document.body;

// ---------- elementos propios de historias: mención, hora, canción, encuesta, pregunta, cuenta atrás -----------
// (texto, emoji e img son genéricos y viven en overlay-editor.js, compartidos con el editor de publicaciones)
function sizeOf(ctx, it) {
  switch (it.type) {
    case 'mention': { ctx.font = `800 24px ${SANS}`; return [ctx.measureText(`@${it.username}`).width + 44, 46]; }
    case 'time': return [118, 46];
    case 'song': return [260, 68];
    case 'poll': return [250, 120];
    case 'question': return [250, 104];
    case 'yours': return [250, 116];
    case 'countdown': return [230, 92];
    default: return sizeOfBase(ctx, it);
  }
}
function drawItem(ctx, it, S) {
  if (it.type === 'text' || it.type === 'emoji' || it.type === 'img') { drawItemBase(ctx, it, S); return; }
  ctx.save();
  ctx.translate(it.x * S, it.y * S);
  ctx.rotate(it.rot);
  ctx.scale(it.scale * S, it.scale * S);
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  if (it.type === 'mention') {
    const [w, hh] = sizeOf(ctx, it);
    ctx.shadowColor = 'rgba(0,0,0,.25)'; ctx.shadowBlur = 10; ctx.shadowOffsetY = 3;
    ctx.fillStyle = '#fff'; rrect(ctx, -w / 2, -hh / 2, w, hh, hh / 2); ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.fillStyle = '#0A6FE0'; ctx.font = `800 24px ${SANS}`; ctx.fillText(`@${it.username}`, 0, 1);
  } else if (it.type === 'time') {
    ctx.shadowColor = 'rgba(0,0,0,.25)'; ctx.shadowBlur = 10; ctx.shadowOffsetY = 3;
    ctx.fillStyle = '#fff'; rrect(ctx, -59, -23, 118, 46, 23); ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.fillStyle = '#111'; ctx.font = `800 26px ${SANS}`; ctx.fillText(it.text, 0, 1);
  } else if (it.type === 'song') {
    ctx.shadowColor = 'rgba(0,0,0,.28)'; ctx.shadowBlur = 12; ctx.shadowOffsetY = 3;
    ctx.fillStyle = 'rgba(255,255,255,.96)'; rrect(ctx, -130, -34, 260, 68, 20); ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.save();
    rrect(ctx, -120, -24, 48, 48, 12); ctx.clip();
    if (it.bmp) ctx.drawImage(it.bmp, -120, -24, 48, 48);
    else { const g = ctx.createLinearGradient(-120, -24, -72, 24); g.addColorStop(0, '#4A4A4F'); g.addColorStop(1, '#1C1C1E'); ctx.fillStyle = g; ctx.fillRect(-120, -24, 48, 48); ctx.fillStyle = '#fff'; ctx.font = `700 26px ${SANS}`; ctx.fillText('♪', -96, 2); }
    ctx.restore();
    ctx.textAlign = 'left';
    ctx.fillStyle = '#111'; ctx.font = `800 16px ${SANS}`; ctx.fillText(clip(ctx, it.title, 160), -62, -10);
    ctx.fillStyle = '#6B6B76'; ctx.font = `600 13px ${SANS}`; ctx.fillText(clip(ctx, it.artist || 'Artista', 160), -62, 12);
    ctx.fillStyle = '#111';
    [0, 1, 2, 3].forEach((k) => { const bh = [10, 18, 13, 8][k]; rrect(ctx, 100 + k * 6, 8 - bh / 2 - 4 + 8, 3.5, bh, 2); ctx.fill(); });
  } else if (it.type === 'poll') {
    ctx.shadowColor = 'rgba(0,0,0,.3)'; ctx.shadowBlur = 14; ctx.shadowOffsetY = 4;
    ctx.fillStyle = '#fff'; rrect(ctx, -125, -60, 250, 120, 24); ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.fillStyle = '#111'; ctx.font = `800 16px ${SANS}`; ctx.fillText(clip(ctx, it.q, 216), 0, -34);
    ctx.fillStyle = '#EFEFF1'; rrect(ctx, -113, -8, 108, 46, 18); ctx.fill(); rrect(ctx, 5, -8, 108, 46, 18); ctx.fill();
    ctx.fillStyle = '#111'; ctx.font = `700 15px ${SANS}`; ctx.fillText(clip(ctx, it.a, 94), -59, 15); ctx.fillText(clip(ctx, it.b, 94), 59, 15);
  } else if (it.type === 'question' || it.type === 'yours') {
    const [w, hh] = sizeOf(ctx, it);
    ctx.shadowColor = 'rgba(0,0,0,.3)'; ctx.shadowBlur = 14; ctx.shadowOffsetY = 4;
    ctx.fillStyle = '#fff'; rrect(ctx, -w / 2, -hh / 2, w, hh, 24); ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.fillStyle = '#111'; ctx.font = `800 17px ${SANS}`; ctx.fillText(clip(ctx, it.q, w - 32), 0, -hh / 2 + 30);
    const yours = it.type === 'yours';
    ctx.fillStyle = yours ? '#111' : '#EFEFF1'; rrect(ctx, -w / 2 + 14, hh / 2 - 58, w - 28, 44, 22); ctx.fill();
    ctx.fillStyle = yours ? '#fff' : '#77777F'; ctx.font = `${yours ? 700 : 500} 15px ${SANS}`; ctx.fillText(yours ? 'Añade la tuya' : 'Escribe algo…', 0, hh / 2 - 35);
  } else if (it.type === 'countdown') {
    ctx.shadowColor = 'rgba(0,0,0,.35)'; ctx.shadowBlur = 14; ctx.shadowOffsetY = 4;
    ctx.fillStyle = 'rgba(20,20,32,.94)'; rrect(ctx, -115, -46, 230, 92, 24); ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.fillStyle = '#fff'; ctx.font = `800 15px ${SANS}`; ctx.fillText(clip(ctx, it.label, 200), 0, -26);
    const left = Math.max(0, it.end - Date.now());
    const parts = [[Math.floor(left / 86_400_000), 'días'], [Math.floor((left % 86_400_000) / 3_600_000), 'horas'], [Math.floor((left % 3_600_000) / 60_000), 'min']];
    parts.forEach(([n, u], k) => {
      const x = (k - 1) * 68;
      ctx.fillStyle = 'rgba(255,255,255,.14)'; rrect(ctx, x - 29, -12, 58, 36, 12); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.font = `800 20px ${SANS}`; ctx.fillText(String(n).padStart(2, '0'), x, 7);
      ctx.fillStyle = 'rgba(255,255,255,.7)'; ctx.font = `600 10px ${SANS}`; ctx.fillText(u, x, 36);
    });
  }
  ctx.restore();
}
const WIDGETS = ['poll', 'question', 'countdown', 'yours'];
const isWidget = (it) => WIDGETS.includes(it.type);
/** Pinta el paisaje cubriendo el marco (como object-fit: cover). Sin imagen, un fondo oscuro neutro. */
function paintBg(ctx, im, w, hh) {
  ctx.fillStyle = '#0A0A0F'; ctx.fillRect(0, 0, w, hh);
  if (!im) return;
  const s = Math.max(w / im.naturalWidth, hh / im.naturalHeight);
  const dw = im.naturalWidth * s; const dh = im.naturalHeight * s;
  ctx.drawImage(im, (w - dw) / 2, (hh - dh) / 2, dw, dh);
}
/** Lienzo del fondo para la vista previa. Si la imagen aún no ha llegado, se ve el fondo oscuro y `onReady` lo repinta al llegar. */
function bgCanvas(name, w, hh, onReady) {
  const cv = document.createElement('canvas'); cv.width = w; cv.height = hh;
  paintBg(cv.getContext('2d'), BG_READY.get(name) ?? null, w, hh);
  if (!BG_READY.has(name)) bgImage(name).then((im) => { if (im) onReady?.(); });
  return cv;
}
/** Fondo a tamaño de publicación (1080×1920): espera la imagen si hace falta. */
async function bgFull(name, w, hh) {
  const im = await bgImage(name);
  const cv = document.createElement('canvas'); cv.width = w; cv.height = hh;
  paintBg(cv.getContext('2d'), im, w, hh);
  return cv;
}

// ---------- el editor ----------
/** Cómo de grande va la foto para verse entera y para llenar la pantalla. */
const fitOf = (img) => Math.min(LW / img.width, LH / img.height);
const fillOf = (img) => Math.max(LW / img.width, LH / img.height);
/** Lee la foto elegida (como mucho 2400 px, bien girada) y prepara el fondo con sus propios colores, muy difuminados. */
async function readPhoto(file) {
  let img;
  try { img = await createImageBitmap(file); } catch { throw new Error('Esa foto no se puede abrir en este aparato. Prueba con una JPG, PNG o WebP.'); }
  const big = Math.max(img.width, img.height) / 2400;
  if (big > 1) {
    const small = await createImageBitmap(img, { resizeWidth: Math.round(img.width / big), resizeHeight: Math.round(img.height / big), resizeQuality: 'high' });
    img.close();
    img = small;
  }
  // Encogerla a unos pocos píxeles y volver a ampliarla por pasos la deja como un desenfoque muy grande, y es barato.
  const step = (src, w, hh, k = null) => {
    const c = document.createElement('canvas');
    c.width = w; c.height = hh;
    const x = c.getContext('2d');
    x.imageSmoothingQuality = 'high';
    if (k) x.drawImage(src, (w - src.width * k) / 2, (hh - src.height * k) / 2, src.width * k, src.height * k); else x.drawImage(src, 0, 0, w, hh);
    return c;
  };
  const soft = step(step(step(img, 9, 16, Math.max(9 / img.width, 16 / img.height)), 36, 64), 180, 320);
  const x = soft.getContext('2d');
  x.fillStyle = 'rgba(0, 0, 0, .25)';
  x.fillRect(0, 0, soft.width, soft.height);
  // Casi del tamaño de la pantalla: la llena. Si no, entera sobre ese fondo.
  const nearly = fillOf(img) / fitOf(img) < 1.16;
  return { img, soft, x: LW / 2, y: LH / 2, k: nearly ? fillOf(img) : fitOf(img) };
}
/** La foto en su sitio, al tamaño pedido. */
function placed(photo, w, hh) {
  const c = document.createElement('canvas');
  c.width = w; c.height = hh;
  const x = c.getContext('2d');
  const z = w / LW;
  x.imageSmoothingQuality = 'high';
  const { img, soft, k } = photo;
  const [pw, ph] = [img.width * k * z, img.height * k * z];
  const [px, py] = [photo.x * z - pw / 2, photo.y * z - ph / 2];
  if (px > 0 || py > 0 || px + pw < w || py + ph < hh) x.drawImage(soft, 0, 0, w, hh);
  x.drawImage(img, px, py, pw, ph);
  return c;
}

export async function openStoryEditor(onDone, { openCloseFriends, file: first = null, join = null } = {}) {
  let opts = { imageMaxKb: 700, videoMaxMb: 100, videoMaxSecs: 60, maxActive: 20 };
  try { opts = await api('GET', '/api/stories/options'); } catch { /* valores por defecto */ }
  const previous = document.activeElement;
  let bgName = 'amanecer';
  let photo = null; // { img, soft, x, y, k }: la foto, su fondo difuminado y cómo está colocada (en unidades del lienzo)
  let video = null; // { file, url, secs } — vídeo de fondo (sin filtros: se publica tal cual)
  let filterId = 'none';
  let audience = lastAudience();
  let allowReplies = true; // "quién puede responder": por defecto sí, se puede apagar para esta historia
  let audio = null; // { blob, url, secs }
  let link = null; // { url, label } de Spotify, YouTube…
  const strokes = [];
  let drawColor = '#FFFFFF';
  let drawSize = 7;
  let curStroke = null;
  let sel = null;
  const items = [];
  let bgPrev = bgCanvas(bgName, LW * PS, LH * PS, () => rebuildBg());

  const canvas = h('canvas', { class: 'ecanvas', width: String(LW * PS), height: String(LH * PS), tabindex: '0', role: 'img', 'aria-label': 'Tu historia. Arrastra los elementos para moverlos; con el teclado, flechas para mover, + y − para el tamaño y Suprimir para quitar.' });
  const ctx = canvas.getContext('2d');
  // Antes de elegir nada, los cuatro caminos a la vista: cámara, vídeo, galería o solo texto sobre un paisaje.
  const start = (ic, label, onClick) => h('button', { class: 'estart-btn', type: 'button', onClick }, icon(ic, 24), h('small', null, label));
  const startChoice = h('div', { class: 'estart' },
    h('div', { class: 'estart-row' },
      start('camera', 'Foto', () => camInput.click()),
      start('video', 'Vídeo', () => vidCamInput.click()),
      start('image', 'Galería', () => fileInput.click()),
      start('text', 'Texto', () => openText(null))));
  const trash = h('div', { class: 'etrash', 'aria-hidden': 'true' }, icon('trash', 22));
  // el vídeo de fondo va debajo del lienzo, que con vídeo queda transparente y solo pinta lo de encima
  const bgVideo = h('video', { class: 'evideo', loop: true, playsinline: true, preload: 'auto', hidden: true, 'aria-hidden': 'true' });
  bgVideo.muted = true;
  const stage = h('div', { class: 'estage' }, videoBackdrop(bgVideo), bgVideo, canvas, startChoice, trash);

  function redraw() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!video) ctx.drawImage(bgPrev, 0, 0, canvas.width, canvas.height);
    for (const it of items) drawItem(ctx, it, PS);
    drawStrokes(ctx, strokes, PS);
    if (sel) {
      const [w, hh] = sizeOf(ctx, sel);
      ctx.save();
      ctx.translate(sel.x * PS, sel.y * PS); ctx.rotate(sel.rot); ctx.scale(sel.scale * PS, sel.scale * PS);
      ctx.setLineDash([6, 5]); ctx.lineWidth = 1.6 / sel.scale; ctx.strokeStyle = 'rgba(255,255,255,.95)'; ctx.shadowColor = 'rgba(0,0,0,.5)'; ctx.shadowBlur = 3;
      rrect(ctx, -w / 2 - 6, -hh / 2 - 6, w + 12, hh + 12, 14); ctx.stroke();
      ctx.restore();
    }
    startChoice.hidden = !!(items.some((i) => !i.from) || photo || video || strokes.length);
  }
  function dropPhoto() { photo?.img.close(); photo = null; }
  /** Mover o ampliar la foto: se repinta como mucho una vez por fotograma. */
  let painting = 0;
  function movePhoto(x, y, k) {
    const [fit, fill] = [fitOf(photo.img), fillOf(photo.img)];
    photo.k = Math.min(fill * 4, Math.max(fit * 0.5, k));
    photo.x = Math.min(LW, Math.max(0, x));
    photo.y = Math.min(LH, Math.max(0, y));
    painting ||= requestAnimationFrame(() => { painting = 0; if (photo) rebuildBg(); });
  }
  function rebuildBg() {
    const w = LW * PS; const hh = LH * PS;
    if (video) { redraw(); return; } // con vídeo, el lienzo no lleva fondo
    bgPrev = photo ? filtered(placed(photo, w, hh), w, hh, filterId) : bgCanvas(bgName, w, hh, () => rebuildBg());
    redraw();
  }

  // ----- interacción en el lienzo -----
  const pts = new Map();
  let drag = null; let pinch = null; let moved = 0; let downAt = 0;
  const toL = (e) => { const r = canvas.getBoundingClientRect(); return [((e.clientX - r.left) / r.width) * LW, ((e.clientY - r.top) / r.height) * LH]; };
  const hit = (x, y) => {
    for (let i = items.length - 1; i >= 0; i--) {
      const it = items[i];
      const [w, hh] = sizeOf(ctx, it);
      const dx = x - it.x; const dy = y - it.y;
      const c = Math.cos(-it.rot); const s = Math.sin(-it.rot);
      const lx = (dx * c - dy * s) / it.scale; const ly = (dx * s + dy * c) / it.scale;
      if (Math.abs(lx) <= w / 2 + 8 && Math.abs(ly) <= hh / 2 + 8) return it;
    }
    return null;
  };
  const overTrash = (e) => { const r = trash.getBoundingClientRect(); return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom; };
  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    if (mode === 'draw') { curStroke = { c: drawColor, w: drawSize, pts: [toL(e)] }; strokes.push(curStroke); redraw(); return; }
    pts.set(e.pointerId, [e.clientX, e.clientY]);
    const [x, y] = toL(e);
    if (pts.size === 1) {
      const it = hit(x, y);
      downAt = Date.now(); moved = 0;
      if (it) { sel = it; items.splice(items.indexOf(it), 1); items.push(it); drag = { it, ox: x - it.x, oy: y - it.y }; trash.classList.add('on'); } else { sel = null; drag = null; }
      paintContext(); redraw();
      if (!it && photo) drag = { photo: true, ox: x - photo.x, oy: y - photo.y };
    } else if (pts.size === 2 && !sel && photo) {
      const [a, b] = [...pts.values()];
      const r = canvas.getBoundingClientRect();
      const mid = [(((a[0] + b[0]) / 2 - r.left) / r.width) * LW, (((a[1] + b[1]) / 2 - r.top) / r.height) * LH];
      pinch = { photo: true, d: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, k: photo.k, ox: (photo.x - mid[0]) / photo.k, oy: (photo.y - mid[1]) / photo.k };
      drag = null;
    } else if (pts.size === 2 && sel) {
      const [a, b] = [...pts.values()];
      pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, ang: Math.atan2(b[1] - a[1], b[0] - a[0]), scale: sel.scale, rot: sel.rot };
      drag = null;
    }
  });
  canvas.addEventListener('pointermove', (e) => {
    if (curStroke) { curStroke.pts.push(toL(e)); redraw(); return; }
    if (!pts.has(e.pointerId)) return;
    const prev = pts.get(e.pointerId);
    moved += Math.hypot(e.clientX - prev[0], e.clientY - prev[1]);
    pts.set(e.pointerId, [e.clientX, e.clientY]);
    if (pinch?.photo && pts.size >= 2 && photo) {
      const [a, b] = [...pts.values()];
      const r = canvas.getBoundingClientRect();
      const k = pinch.k * (Math.hypot(a[0] - b[0], a[1] - b[1]) / pinch.d);
      movePhoto((((a[0] + b[0]) / 2 - r.left) / r.width) * LW + pinch.ox * k, (((a[1] + b[1]) / 2 - r.top) / r.height) * LH + pinch.oy * k, k);
    } else if (drag?.photo) {
      const [x, y] = toL(e);
      if (moved > 6 && photo) movePhoto(x - drag.ox, y - drag.oy, photo.k);
    } else if (pinch && pts.size >= 2 && sel) {
      const [a, b] = [...pts.values()];
      sel.scale = Math.min(4, Math.max(0.3, pinch.scale * (Math.hypot(a[0] - b[0], a[1] - b[1]) / pinch.d)));
      sel.rot = pinch.rot + (Math.atan2(b[1] - a[1], b[0] - a[0]) - pinch.ang);
      redraw();
    } else if (drag) {
      const [x, y] = toL(e);
      drag.it.x = Math.min(LW + 20, Math.max(-20, x - drag.ox));
      drag.it.y = Math.min(LH + 20, Math.max(-20, y - drag.oy));
      trash.classList.toggle('hot', overTrash(e));
      redraw();
    }
  });
  const up = (e) => {
    if (curStroke) { curStroke = null; return; }
    const wasTap = moved < 6 && Date.now() - downAt < 350;
    if (drag?.photo) { /* la foto se queda donde se soltó */ } else if (drag && overTrash(e) && !wasTap) { removeItem(drag.it); }
    else if (drag && wasTap && drag.it.type === 'text') openText(drag.it);
    pts.delete(e.pointerId);
    if (pts.size < 2) pinch = null;
    if (!pts.size) { drag = null; trash.classList.remove('on', 'hot'); paintContext(); }
  };
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('wheel', (e) => { if (!sel && photo) { e.preventDefault(); movePhoto(photo.x, photo.y, photo.k * (e.deltaY < 0 ? 1.06 : 0.94)); return; } if (!sel) return; e.preventDefault(); sel.scale = Math.min(4, Math.max(0.3, sel.scale * (e.deltaY < 0 ? 1.06 : 0.94))); redraw(); paintContext(); }, { passive: false });
  canvas.addEventListener('keydown', (e) => {
    if (!sel) return;
    const st = 8;
    const k = { ArrowLeft: [-st, 0], ArrowRight: [st, 0], ArrowUp: [0, -st], ArrowDown: [0, st] }[e.key];
    if (k) { e.preventDefault(); sel.x += k[0]; sel.y += k[1]; redraw(); }
    else if (e.key === '+' || e.key === '=') { sel.scale = Math.min(4, sel.scale * 1.08); redraw(); paintContext(); }
    else if (e.key === '-') { sel.scale = Math.max(0.3, sel.scale / 1.08); redraw(); paintContext(); }
    else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); removeItem(sel); }
    else if (e.key === 'Enter' && sel.type === 'text') openText(sel);
  });

  function addItem(it) {
    const wn = items.filter(isWidget).length;
    const y = isWidget(it) ? [220, 340, 460][wn % 3] : LH / 2 + (items.length % 5) * 18 - 36;
    const o = { id: uid(), x: LW / 2, y, rot: 0, scale: 1, ...it };
    items.push(o); sel = o; paintContext(); redraw();
    return o;
  }
  function removeItem(it) {
    const i = items.indexOf(it);
    if (i >= 0) items.splice(i, 1);
    if (sel === it) sel = null;
    paintContext(); redraw();
  }

  // ----- paneles -----
  const ctl = h('div', { class: 'ectl' });
  // la galería admite foto o vídeo (como al crear una publicación); la cámara tiene un botón para cada cosa
  const fileInput = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,video/mp4,video/quicktime,video/webm', hidden: true, 'aria-label': 'Elegir foto o vídeo' });
  const camInput = h('input', { type: 'file', accept: 'image/*', capture: 'environment', hidden: true, 'aria-label': 'Hacer una foto' });
  const vidCamInput = h('input', { type: 'file', accept: 'video/*', capture: 'environment', hidden: true, 'aria-label': 'Grabar un vídeo' });
  const onMediaInput = (input) => {
    const file = input.files?.[0];
    input.value = '';
    if (file) onMediaFile(file);
  };
  const onMediaFile = async (file) => {
    try {
      if (/^video\//.test(file.type)) { await pickVideo(file); return; }
      // Sin paso de recorte: la foto entra entera y se coloca con los dedos, como en Instagram.
      const next = await readPhoto(file);
      dropVideo();
      dropPhoto();
      photo = next;
      filterId = 'none';
      thumbs = null;
      rebuildBg(); paintContext();
    } catch (e) { toast(e.message, true); }
  };
  fileInput.addEventListener('change', () => onMediaInput(fileInput));
  camInput.addEventListener('change', () => onMediaInput(camInput));
  vidCamInput.addEventListener('change', () => onMediaInput(vidCamInput));

  /** Lee la duración de un vídeo sin mostrarlo (null si el navegador no lo puede abrir). */
  const videoMeta = (url) => new Promise((ok) => {
    const v = document.createElement('video');
    v.preload = 'metadata'; v.muted = true;
    const done = (r) => { v.removeAttribute('src'); v.load(); ok(r); };
    v.onloadedmetadata = () => done({ secs: v.duration, w: v.videoWidth, h: v.videoHeight });
    v.onerror = () => done(null);
    v.src = url;
  });
  async function pickVideo(file) {
    if (file.size > opts.videoMaxMb * 1048576) throw new Error(`El vídeo pesa demasiado (máximo ${opts.videoMaxMb} MB)`);
    const url = URL.createObjectURL(file);
    const meta = await videoMeta(url);
    if (!meta || !meta.w) { URL.revokeObjectURL(url); throw new Error('No pudimos abrir ese vídeo. Prueba con un MP4, MOV o WebM.'); }
    // si el navegador no sabe la duración (algunos WebM grabados), lo deja pasar: el visor igualmente corta al máximo
    if (Number.isFinite(meta.secs) && meta.secs > opts.videoMaxSecs + 0.5) toast('Una historia dura un minuto: elige cuál con «Recortar»');
    dropVideo();
    dropPhoto(); filterId = 'none'; thumbs = null;
    // el vídeo ya trae su sonido: el audio grabado aparte no se mezcla con él
    if (audio) { audio = null; toast('Quitamos el audio grabado: el vídeo ya tiene su propio sonido'); }
    video = { file, url, secs: Number.isFinite(meta.secs) ? meta.secs : null };
    bgVideo.src = url; bgVideo.hidden = false;
    bgVideo.play().catch(() => {});
    rebuildBg(); paintContext();
    if (video.secs > opts.videoMaxSecs + 0.5) trimVideo();
  }
  /** Qué trozo del vídeo se publica: como mucho, un minuto. */
  async function trimVideo() {
    const mine = video;
    bgVideo.pause();
    const r = await openTrim(mine.url, { clip: mine.clip, maxMs: opts.videoMaxSecs * 1000, cover: false });
    if (video !== mine) return;
    if (r) mine.clip = r.clip;
    if (mine.clip) bgVideo.currentTime = mine.clip.from / 1000;
    bgVideo.play().catch(() => {});
  }
  bgVideo.addEventListener('timeupdate', () => { const c = video?.clip; if (c && (bgVideo.currentTime * 1000 >= c.to || bgVideo.currentTime * 1000 < c.from - 200)) bgVideo.currentTime = c.from / 1000; });
  function dropVideo() {
    if (!video) return;
    bgVideo.pause(); bgVideo.removeAttribute('src'); bgVideo.load(); bgVideo.hidden = true;
    URL.revokeObjectURL(video.url);
    video = null;
  }
  function openPhotoChoice() {
    const { close } = sheetOf('Añadir foto o vídeo',
      h('div', { class: 'stack', style: { paddingTop: '8px' } },
        h('button', { class: 'btn primary block', type: 'button', onClick: () => { close(); fileInput.click(); } }, 'Elegir de la galería'),
        h('button', { class: 'btn line block', type: 'button', onClick: () => { close(); camInput.click(); } }, 'Hacer una foto'),
        h('button', { class: 'btn line block', type: 'button', onClick: () => { close(); vidCamInput.click(); } }, 'Grabar un vídeo'),
        h('p', { class: 'hint' }, `Hasta un minuto (si dura más, se corta) y ${opts.videoMaxMb} MB (MP4, MOV o WebM).`),
        (photo || video) && h('button', { class: 'btn line block', type: 'button', onClick: () => { close(); dropVideo(); dropPhoto(); filterId = 'none'; thumbs = null; rebuildBg(); paintContext(); } }, video ? 'Quitar el vídeo' : 'Quitar la foto')));
  }

  let thumbs = null;
  function filterThumbs() {
    if (thumbs) return thumbs;
    const sq = document.createElement('canvas'); sq.width = 64; sq.height = 64;
    const sctx = sq.getContext('2d');
    const { img } = photo;
    const k = Math.max(64 / img.width, 64 / img.height);
    sctx.drawImage(img, 32 - (img.width * k) / 2, 32 - (img.height * k) / 2, img.width * k, img.height * k);
    thumbs = FILTERS.map((f) => ({ f, cv: filtered(sq, 64, 64, f.id) }));
    return thumbs;
  }

  let mode = 'main';
  // El botón "Editar" (ver openEditMenu) reúne las herramientas, los filtros/fondo, la audiencia
  // y las respuestas en un solo menú: así la cámara/foto queda completamente amplia en vez de
  // compartir la pantalla con una bandeja siempre a la vista con cosas que "no llaman la
  // atención". Mientras se edita texto o se dibuja, openText/openDraw toman por completo esta
  // franja de abajo con sus propios controles.
  function paintContext() {
    if (mode === 'text' || mode === 'draw') return;
    const fabRow = h('div', { class: 'efab-row' },
      h('button', { class: 'efab', type: 'button', onClick: openEditMenu }, icon('edit', 20), h('span', null, 'Editar')),
      publish);
    if (sel) {
      const selRow = h('div', { class: 'esel' },
        h('label', { class: 'esize' }, h('span', null, 'Tamaño'), h('input', { type: 'range', min: '0.3', max: '4', step: '0.05', value: String(sel.scale), 'aria-label': 'Tamaño del elemento', onInput: (e) => { sel.scale = Number(e.target.value); redraw(); } })),
        sel.type === 'text' && h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Editar el texto', onClick: () => openText(sel) }, icon('edit', 22)),
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Girar', onClick: () => { sel.rot += Math.PI / 12; redraw(); } }, icon('rotate', 22)),
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Quitar elemento', onClick: () => removeItem(sel) }, icon('trash', 22)));
      ctl.replaceChildren(selRow, fabRow);
    } else {
      ctl.replaceChildren(fabRow);
    }
  }
  const thumbCanvas = (cv) => { const c = document.createElement('canvas'); c.width = cv.width; c.height = cv.height; c.getContext('2d').drawImage(cv, 0, 0); return c; };
  const tool = (label, ico, fn, on) => h('button', { class: `etool${on ? ' on' : ''}`, type: 'button', onClick: fn }, h('span', { class: 'ti', 'aria-hidden': 'true' }, ico), h('small', null, label));

  // el menú "Editar": las herramientas creativas (foto/vídeo, texto, stickers, mención, música,
  // dibujar, audio) más filtros/fondo, juntas en una sola hoja — la persona pidió "un botón
  // Editar que abre un menú con todo" en vez de tenerlo todo siempre a la vista tapando la foto.
  // Quién la ve y las respuestas van aparte, en su propia píldora siempre visible (ver
  // audiencePill/openAudienceMenu): es una decisión de privacidad, no una herramienta creativa, y
  // conviene que se note sin tener que abrir un menú para comprobarlo.
  function openEditMenu() {
    const body = h('div', { class: 'stack' });
    const repaint = () => {
      const toolsGrid = h('div', { class: 'etools-grid', role: 'toolbar', 'aria-label': 'Herramientas' },
        tool(video ? 'Vídeo' : 'Foto', icon(video ? 'video' : 'plus', 20), () => { close(); openPhotoChoice(); }, !!video),
        video && tool('Recortar', icon('frame', 20), () => { close(); trimVideo(); }, !!video.clip),
        photo && tool(photo.k >= fillOf(photo.img) * 0.99 ? 'Ver entera' : 'Llenar', icon('frame', 20), () => { const full = photo.k >= fillOf(photo.img) * 0.99; movePhoto(LW / 2, LH / 2, full ? fitOf(photo.img) : fillOf(photo.img)); close(); }),
        tool('Texto', h('b', null, 'Aa'), () => { close(); openText(null); }),
        tool('Stickers', icon('smile', 20), () => { close(); openStickers(); }),
        tool('Mención', h('b', null, '@'), () => { close(); openMention(); }),
        tool('Música', icon('music', 20), () => { close(); openSong(); }, !!link),
        tool('Dibujar', icon('edit', 20), () => { close(); openDraw(); }, !!strokes.length),
        !video && tool('Audio', icon('mic', 20), () => { close(); openAudio(); }, !!audio));
      let fondoRow;
      if (video) {
        fondoRow = h('p', { class: 'enote' }, `Vídeo${video.secs ? ` de ${Math.round(video.secs)} s` : ''}. Los filtros son solo para fotos; puedes poner texto, stickers, dibujos y menciones encima.`);
      } else if (photo) {
        fondoRow = h('div', { class: 'efilters', role: 'group', 'aria-label': 'Filtros' }, ...filterThumbs().map(({ f, cv }) => h('button', { class: 'efilter', type: 'button', 'aria-pressed': String(filterId === f.id), onClick: () => { filterId = f.id; rebuildBg(); paintContext(); repaint(); } }, h('span', { class: 'fcv' }, cv.cloneNode ? thumbCanvas(cv) : cv), h('small', null, f.name))));
      } else {
        fondoRow = h('div', { class: 'efilters bgs', role: 'group', 'aria-label': 'Fondo' }, ...BG_SCENES.map(({ id, name }) => h('button', { class: 'efilter', type: 'button', 'aria-pressed': String(bgName === id), onClick: () => { bgName = id; rebuildBg(); paintContext(); repaint(); } }, h('span', { class: `fcv sbg-${id}` }), h('small', null, name))));
      }
      body.replaceChildren(
        toolsGrid,
        h('p', { class: 'pack' }, video ? 'Vídeo' : (photo ? 'Filtros' : 'Fondo')),
        fondoRow);
    };
    repaint();
    const { close } = sheetOf('Editar', body);
  }

  // píldora de audiencia: siempre visible junto al botón de cerrar, para que quién puede ver la
  // historia no quede escondido detrás de "Editar" — al tocarla se abre una hoja pequeña y
  // rápida, solo con eso, sin mezclarla con las herramientas creativas.
  const audiencePill = h('button', { class: 'epill', type: 'button' }, icon('eye', 14), h('small', null, AUD_LABELS[audience]), icon('down', 12));
  function paintAudiencePill() { audiencePill.querySelector('small').textContent = AUD_LABELS[audience] ?? 'Contactos'; }
  function openAudienceMenu() {
    const body = h('div', { class: 'opts-menu' });
    const repaint = () => body.replaceChildren(
      optGroup(...AUDIENCES.map(([id, label, sub]) => h('button', { class: 'opt', type: 'button', role: 'radio', 'aria-checked': String(audience === id), onClick: () => { audience = id; rememberAudience(id); paintAudiencePill(); repaint(); } },
        h('span', { class: 'tx' }, label, h('small', null, sub)), audience === id && h('span', { class: 'ck' }, icon('check', 24))))),
      ...(audience === 'close' && openCloseFriends ? [optGroup(optRow({ ic: 'star', label: 'Editar mi lista', onClick: () => openCloseFriends(layer) }))] : []),
      optGroup(optSwitch({ label: 'Permitir respuestas', get: () => allowReplies, set: (on) => { allowReplies = on; } })));
    repaint();
    sheetOf('Quién puede verla', body);
  }
  audiencePill.addEventListener('click', openAudienceMenu);

  // dibujar a mano
  function openDraw() {
    mode = 'draw'; sel = null; redraw();
    ctl.replaceChildren(...drawControls({ get: () => ({ color: drawColor, size: drawSize }), set: (v) => { drawColor = v.color ?? drawColor; drawSize = v.size ?? drawSize; }, undo: () => { strokes.pop(); redraw(); }, done: () => { mode = 'main'; paintContext(); redraw(); } }));
  }

  // pegatinas interactivas: encuesta, pregunta y cuenta atrás (la gente interactúa al ver la historia)
  function openWidget(kind) {
    if (items.filter(isWidget).length >= 3) { toast('Puedes poner hasta 3 pegatinas interactivas', true); return; }
    const pad = (n) => String(n).padStart(2, '0');
    const field = (label, attrs) => {
      const input = h('input', { autocomplete: 'off', ...attrs, onInput: () => check() });
      return { input, el: h('label', { class: 'opt field' }, label && h('span', { class: 'lb' }, label), input), get value() { return input.value.trim(); } };
    };
    const add = h('button', { class: 'btn primary block', type: 'button', onClick: () => { addItem(make()); close(); } }, 'Añadir');
    const check = () => { add.disabled = !make(); };
    let fields; let make;
    if (kind === 'poll') {
      const q = field('Pregunta', { maxlength: '80', placeholder: '¿Playa o monte?' });
      const a = field('Opción 1', { maxlength: '28', placeholder: 'Playa' });
      const b = field('Opción 2', { maxlength: '28', placeholder: 'Monte' });
      fields = [q, a, b];
      make = () => (q.value && a.value && b.value ? { type: 'poll', q: q.value, a: a.value, b: b.value } : null);
    } else if (kind === 'question') {
      const q = field('', { maxlength: '80', value: 'Pregúntame lo que quieras', 'aria-label': 'Pregunta' });
      fields = [q];
      make = () => (q.value ? { type: 'question', q: q.value } : null);
    } else if (kind === 'yours') {
      if (items.some((i) => i.type === 'yours')) { toast('Solo cabe uno por historia', true); return; }
      const q = field('', { maxlength: '60', placeholder: 'Tu desayuno de hoy', 'aria-label': 'Qué hay que añadir' });
      fields = [q];
      make = () => (q.value ? { type: 'yours', q: q.value } : null);
    } else {
      const d = new Date(Date.now() + 86_400_000 * 3);
      const today = new Date();
      const iso = (x) => `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`;
      const label = field('Nombre', { maxlength: '40', placeholder: 'Mi cumpleaños' });
      const day = field('Día', { type: 'date', min: iso(today), value: iso(d) });
      const time = field('Hora', { type: 'time', value: `${pad(d.getHours())}:00` });
      fields = [label, day, time];
      make = () => { const end = new Date(`${day.value}T${time.value}`).getTime(); return label.value && end > Date.now() ? { type: 'countdown', label: label.value, end } : null; };
    }
    const titles = { poll: 'Encuesta', question: 'Pregunta', yours: 'Añade la tuya', countdown: 'Cuenta atrás' };
    const { close } = sheetOf(titles[kind], h('div', { class: 'opts-menu' }, optGroup(...fields.map((x) => x.el)), add));
    check();
    fields[0].input.focus();
  }

  // texto
  function openText(it) {
    mode = 'text';
    if (it) it.hidden = true;
    sel = null;
    redraw();
    openTextTool(layer, it ?? { text: '', style: 'classic', color: '#FFFFFF' }, (r) => {
      mode = 'main';
      if (it) delete it.hidden;
      sel = it ?? null;
      if (r && !r.text.trim()) { if (it) removeItem(it); }
      else if (r && it) Object.assign(it, r);
      else if (r) sel = addItem({ type: 'text', ...r });
      paintContext();
      redraw();
    });
  }

  const sheetOf = (title, ...content) => {
    const close = openSheet(layer, title, h('div', null, ...content));
    const sheet = layer.lastElementChild;
    sheet.classList.add('sv-sheet');
    return { sheet, close };
  };

  // stickers
  async function openStickers() {
    const grid = h('div', { class: 'egrid' }, ...EMOJIS.map((ch) => h('button', { class: 'emo', type: 'button', 'aria-label': `Emoji ${ch}`, onClick: () => { addItem({ type: 'emoji', char: ch }); close(); } }, ch)));
    const mine = h('div', { class: 'egrid imgs' });
    const addImg = async (token) => {
      try {
        const res = await fetch(`/api/sticker-img/${token}`);
        if (!res.ok) throw new Error('No se pudo cargar el sticker');
        const bmp = await createImageBitmap(await res.blob());
        const k = 150 / Math.max(bmp.width, bmp.height);
        addItem({ type: 'img', bmp, w: bmp.width * k, h: bmp.height * k, alt: 'sticker' });
        close();
      } catch (e) { toast(e.message, true); }
    };
    const paintMine = (d) => mine.replaceChildren(
      h('button', { class: 'cstk-tile add', type: 'button', 'aria-label': 'Crear un sticker', onClick: async () => { const t = await openStickerMaker(); if (t) paintMine(await getMyStickers()); } }, icon('plus', 24)),
      ...[...d.mine, ...d.saved].map((s) => h('button', { class: 'cstk-tile', type: 'button', 'aria-label': 'Sticker', onClick: () => addImg(s.token) }, h('img', { class: 'cstk', src: s.url, alt: '', draggable: 'false' }))));
    paintMine({ mine: [], saved: [] });
    getMyStickers(true).then(paintMine).catch(() => {});
    const now = new Date();
    const hm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    // Como en la bandeja de Instagram: primero lo que responde la gente, luego tus stickers y al final los emojis.
    const tile = (ic, label, onClick) => h('button', { class: 'pet-tile', type: 'button', onClick: () => { close(); onClick(); } }, icon(ic, 28), h('span', null, label));
    const { close } = sheetOf('Stickers', h('div', { class: 'opts-menu' },
      h('div', { class: 'pet-grid stk-kinds' },
        tile('poll', 'Encuesta', () => openWidget('poll')), tile('chat', 'Pregunta', () => openWidget('question')), tile('layers', 'Añade la tuya', () => openWidget('yours')), tile('hourglass', 'Cuenta atrás', () => openWidget('countdown')),
        tile('at', 'Mención', openMention), tile('clock', `Hora ${hm}`, () => addItem({ type: 'time', text: hm }))),
      h('h2', { class: 'opts-title' }, 'Tus stickers'), mine,
      h('h2', { class: 'opts-title' }, 'Emojis'), grid));
  }

  // mención
  function openMention() {
    openTagPeople(layer, [], async (u) => { if (await canTag(u)) addItem({ type: 'mention', username: u.username, name: u.name }); }, 'Mencionar a alguien');
    layer.lastElementChild.classList.add('sv-sheet');
  }

  // canción: tarjeta con enlace (se escucha en Spotify, YouTube, etc.)
  const bitmapFrom = (src) => new Promise((ok, no) => { const im = new Image(); im.onload = () => createImageBitmap(im).then(ok, no); im.onerror = no; im.src = src; });
  function setSongItem(data) {
    for (const old of items.filter((i) => i.type === 'song')) removeItem(old);
    addItem({ type: 'song', ...data });
  }
  /** Música: se pega el enlace y la canción sale sola, lista para añadir. */
  function openSong() {
    const out = h('div', { class: 'opts-menu' });
    const add = h('button', { class: 'btn primary block', type: 'button', disabled: true }, 'Añadir');
    const url = h('input', { type: 'url', inputmode: 'url', placeholder: 'Pega el enlace de la canción', 'aria-label': 'Enlace de la canción', autocomplete: 'off', autocapitalize: 'none' });
    let seq = 0; let timer = 0;
    const find = async () => {
      const my = ++seq;
      const v = url.value.trim();
      add.disabled = true;
      if (!/^https?:\/\/\S+\.\S+/.test(v)) { out.replaceChildren(); return; }
      out.replaceChildren(h('p', { class: 'opts-note' }, 'Buscando…'));
      try {
        const { song } = await api('GET', `/api/song-link?url=${encodeURIComponent(v)}`);
        if (my === seq) show(song);
      } catch (e) { if (my === seq) out.replaceChildren(h('p', { class: 'error', role: 'alert' }, e.message)); }
    };
    url.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(find, 350); });
    function show(song) {
      const check = () => { add.disabled = !title.value.trim(); };
      const field = (label, value, max, placeholder) => { const input = h('input', { maxlength: String(max), placeholder, value, onInput: check }); return { input, el: h('label', { class: 'opt field' }, h('span', { class: 'lb' }, label), input) }; };
      const t = field('Título', song.title, 60, 'Nombre de la canción'); const a = field('Artista', song.artist, 40, 'Opcional');
      const title = t.input; const artist = a.input;
      out.replaceChildren(
        h('div', { class: 'song-pick' }, h('span', { class: 'tcover big' }, song.thumb ? h('img', { src: song.thumb, alt: '' }) : icon('music', 28)), optGroup(t.el, a.el)),
        h('p', { class: 'opts-note' }, `Al tocarla se abre en ${song.label}.`));
      add.onclick = async () => {
        add.disabled = true;
        let bmp = null;
        if (song.thumb) { try { bmp = await bitmapFrom(song.thumb); } catch { /* sin portada */ } }
        const name = title.value.trim(); const by = artist.value.trim();
        link = { url: song.url, label: `${name}${by ? ` — ${by}` : ''}`.slice(0, 100) };
        setSongItem({ title: name, artist: by || song.label, bmp });
        paintContext();
        close();
      };
      check();
      if (!song.title) title.focus();
    }
    const drop = () => { link = null; for (const i of items.filter((x) => x.type === 'song')) removeItem(i); paintContext(); close(); };
    const { close } = sheetOf('Música', h('div', { class: 'opts-menu' },
      optGroup(h('label', { class: 'opt field' }, url)), out,
      h('p', { class: 'opts-note' }, 'Sirven los enlaces de Spotify, YouTube, SoundCloud, Deezer y Apple Music.'),
      link && optGroup(h('button', { class: 'opt danger', type: 'button', onClick: drop }, icon('trash', 24), h('span', { class: 'lb' }, 'Quitar la canción'))), add));
    url.focus();
  }

  // audio original
  function openAudio() {
    let rec = null; let chunks = []; let t0 = 0; let tick = null; let stream = null;
    const label = h('div', { class: 'rec-time', 'aria-live': 'polite' }, audio ? `0:${String(audio.secs).padStart(2, '0')}` : '0:00');
    const player = h('audio', { controls: true, preload: 'metadata' });
    const recBtn = h('button', { class: 'rec-btn', type: 'button', 'aria-label': 'Grabar audio' }, h('i'));
    const del = optGroup(h('button', { class: 'opt danger', type: 'button', onClick: () => { audio = null; player.hidden = true; label.textContent = '0:00'; paintContext(); paintBtns(); } }, icon('trash', 24), h('span', { class: 'lb' }, 'Quitar el audio')));
    const stop = () => { clearInterval(tick); if (rec && rec.state !== 'inactive') rec.stop(); stream?.getTracks().forEach((t) => t.stop()); };
    function paintBtns() { del.hidden = !audio; recBtn.classList.toggle('on', !!rec && rec.state === 'recording'); player.hidden = !audio; if (audio) player.src = audio.url; }
    recBtn.addEventListener('click', async () => {
      if (rec && rec.state === 'recording') { stop(); return; }
      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) { toast('El micrófono solo funciona con conexión segura (https). Cuando la app esté publicada funcionará; en pruebas por la red local no.', true); return; }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      } catch { toast('No pudimos usar el micrófono. Revisa el permiso del navegador.', true); return; }
      const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'].find((m) => globalThis.MediaRecorder?.isTypeSupported?.(m));
      if (!globalThis.MediaRecorder) { toast('Tu navegador no puede grabar audio', true); return; }
      rec = new MediaRecorder(stream, { ...(mime ? { mimeType: mime } : {}), audioBitsPerSecond: 32000 });
      chunks = [];
      rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      rec.onstop = () => {
        const blob = new Blob(chunks, { type: rec.mimeType || 'audio/webm' });
        const secs = Math.max(1, Math.round((Date.now() - t0) / 1000));
        if (blob.size > 390 * 1024) { toast('El audio es demasiado largo, graba uno más corto', true); } else { audio = { blob, url: URL.createObjectURL(blob), secs }; label.textContent = `0:${String(secs).padStart(2, '0')}`; }
        rec = null; paintBtns(); paintContext();
      };
      t0 = Date.now();
      rec.start();
      tick = setInterval(() => { const s = Math.round((Date.now() - t0) / 1000); label.textContent = `0:${String(s).padStart(2, '0')}`; if (s >= 15) stop(); }, 250);
      paintBtns();
    });
    const { sheet, close } = sheetOf('Audio original', h('div', { class: 'opts-menu' },
      h('div', { class: 'rec-box' }, label, recBtn, h('span', { class: 'rec-hint' }, 'Hasta 15 segundos')), player, del,
      h('p', { class: 'opts-note' }, 'Se oirá al ver tu historia. Graba solo sonidos tuyos, no canciones de otras personas.'),
      h('button', { class: 'btn primary block', type: 'button', onClick: () => { stop(); close(); } }, 'Listo')));
    sheet.addEventListener('remove', stop);
    paintBtns();
  }

  // ----- publicar -----
  const publish = h('button', { class: 'btn primary block', type: 'button' }, 'Publicar');
  publish.addEventListener('click', async () => {
    if (!items.length && !photo && !video && !strokes.length) { toast('Añade una foto, un vídeo, texto o un sticker', true); return; }
    publish.disabled = true;
    try {
      sel = null; redraw();
      if (video) { await publishVideo(); return; }
      const w = LW * ES; const hh = LH * ES;
      const out = document.createElement('canvas'); out.width = w; out.height = hh;
      const octx = out.getContext('2d');
      octx.drawImage(photo ? filtered(placed(photo, w, hh), w, hh, filterId) : await bgFull(bgName, w, hh), 0, 0);
      for (const it of items) if (!isWidget(it)) drawItem(octx, it, ES);
      drawStrokes(octx, strokes, ES);
      let blob = null;
      for (const q of [0.88, 0.78, 0.68, 0.58, 0.48]) {
        const b = await new Promise((r) => out.toBlob(r, 'image/jpeg', q));
        if (b && b.size <= opts.imageMaxKb * 1024) { blob = b; break; }
      }
      if (!blob) throw new Error('La imagen es demasiado pesada, prueba con otra foto');
      const { story } = await upload('PUT', `/api/stories?${storyQuery()}`, blob);
      // miniatura para archivo, destacadas y notificaciones; si falla, la historia sigue viendo la foto completa
      const thumb = await makeJpeg(blob, 480, 0.82);
      if (thumb) await upload('PUT', `/api/stories/${story.id}/thumb`, thumb).catch(() => {});
      if (audio) { try { await upload('PUT', `/api/stories/${story.id}/audio`, audio.blob); } catch (e) { toast(`Historia publicada, pero el audio no se pudo subir: ${e.message}`, true); } }
      toast('Historia publicada · dura 24 horas');
      close();
      onDone?.();
    } catch (e) { toast(e.message, true); }
    finally { publish.disabled = false; }
  });

  /** Datos de la historia que van en la URL (igual para foto y vídeo). */
  function storyQuery() {
    const alt = [...items.filter((i) => i.type === 'text').map((i) => i.text), ...items.filter((i) => i.type === 'song').map((i) => `♪ ${i.title}${i.artist ? ` — ${i.artist}` : ''}`), ...items.filter((i) => i.type === 'mention').map((i) => `@${i.username}`), ...items.filter((i) => i.type === 'poll').map((i) => `Encuesta: ${i.q}`), ...items.filter((i) => i.type === 'question').map((i) => `Pregunta: ${i.q}`), ...items.filter((i) => i.type === 'countdown').map((i) => `Cuenta atrás: ${i.label}`)].join(' · ').slice(0, 240);
    const widgets = items.filter(isWidget).map((i) => ({ t: i.type, q: i.q, a: i.a, b: i.b, label: i.label, end: i.end, from: i.from, x: Number((i.x / LW).toFixed(3)), y: Number((i.y / LH).toFixed(3)), s: Number(i.scale.toFixed(2)) }));
    const mentions = [...new Set(items.filter((i) => i.type === 'mention').map((i) => i.username))].join(',');
    const ctx = document.createElement('canvas').getContext('2d');
    const at = (n, of) => Number((n / of).toFixed(3));
    const spots = items.filter((i) => i.type === 'mention').map((i) => { const [w, h2] = sizeOf(ctx, i); return { u: i.username, x: at(i.x, LW), y: at(i.y, LH), w: at(w * i.scale, LW), h: at(h2 * i.scale, LH) }; });
    return `audience=${audience}${spots.length ? `&spots=${encodeURIComponent(JSON.stringify(spots))}` : ''}&alt=${encodeURIComponent(alt)}&mentions=${encodeURIComponent(mentions)}${allowReplies ? '' : '&allowReplies=0'}${video?.clip ? `&from=${video.clip.from}&to=${video.clip.to}` : ''}${widgets.length ? `&widgets=${encodeURIComponent(JSON.stringify(widgets))}` : ''}${link ? `&link=${encodeURIComponent(link.url)}&linklabel=${encodeURIComponent(link.label)}` : ''}`;
  }

  /** Historia en vídeo: el archivo original más una capa PNG transparente con lo de encima (si hay algo). Las
   *  pegatinas interactivas no van en la capa: viajan como datos y el visor las pinta vivas, igual que con foto. */
  async function publishVideo() {
    const drawn = items.filter((i) => !isWidget(i));
    let overlay = null;
    if (drawn.length || strokes.length) {
      // a 1080×1920; si pesa demasiado (muchos dibujos), se baja la resolución: el visor la estira al mismo marco
      for (const k of [ES, 2, 1.5]) {
        const out = document.createElement('canvas'); out.width = LW * k; out.height = LH * k;
        const octx = out.getContext('2d');
        for (const it of drawn) drawItem(octx, it, k);
        drawStrokes(octx, strokes, k);
        const b = await new Promise((r) => out.toBlob(r, 'image/png'));
        if (b && b.size <= opts.imageMaxKb * 1024) { overlay = b; break; }
      }
      if (!overlay) throw new Error('Lo que pusiste encima del vídeo pesa demasiado. Quita algún dibujo o sticker.');
    }
    const fd = new FormData();
    fd.append('video', video.file, video.file.name || 'historia.mp4');
    if (overlay) fd.append('overlay', overlay, 'encima.png');
    try {
      await putWithProgress(`/api/stories/video?${storyQuery()}`, fd, (p) => { publish.textContent = `${Math.round(p * 100)} %`; });
    } finally { publish.textContent = 'Publicar'; }
    toast('Historia publicada · dura 24 horas');
    close();
    onDone?.();
  }

  const close = () => { free(); dropVideo(); layer.remove(); dropPhoto(); previous?.focus?.(); };
  // Con algo ya hecho, la X (o el botón de volver) pregunta antes de tirarlo.
  const started = () => !!(photo || video || items.some((i) => !i.from) || strokes.length);
  function askClose() {
    if (!started()) return close();
    confirmSheet(layer, { title: '¿Descartar la historia?', text: 'Se perderá lo que has preparado.', action: 'Descartar', onYes: close });
    layer.lastElementChild.classList.add('sv-sheet');
  }
  const layer = h('div', { class: 'sview editor story', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Nueva historia' },
    h('div', { class: 'ctop' }, h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Cerrar', onClick: askClose }, icon('close')), h('h2', null, 'Nueva historia'), audiencePill),
    stage, ctl, fileInput, camInput, vidCamInput);
  mount().append(layer);
  if (join) { addItem({ type: 'yours', q: join.q, from: join.from, y: LH * 0.72 }); sel = null; }
  if (first) onMediaFile(first); // llegada desde otra app con «Compartir»
  // Si la pantalla de debajo cambia (deslizar para volver en el iPhone), la historia a medias se queda abierta.
  const free = pushLayer(layer, () => { if (mode === 'main') askClose(); else { mode = 'main'; paintContext(); redraw(); } }, () => { if (!started()) close(); });
  paintContext(); redraw();
  return { close };
}
