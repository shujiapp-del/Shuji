// Editor de historias: foto, vídeo o fondo de paisaje, filtros gratis (solo fotos), texto con estilos, stickers (emojis y
// propios), @menciones, tarjeta de canción y audio original. Con foto o color todo se compone en un solo lienzo (lo que
// ves es lo que se publica). Con vídeo, el vídeo se sube tal cual y lo que pongas encima (texto, stickers, dibujo,
// menciones, hora, canción) se publica como una capa transparente aparte que el visor pone encima del vídeo.
import { api, putWithProgress, store, upload } from './core.js';
import { openCropper } from './cropper.js';
import { FILTERS, filtered } from './story-filters.js';
import { getMyStickers, openStickerMaker } from './mystickers.js';
import { avatar, h, icon, toast } from './dom.js';
import { makeJpeg } from './resize.js';
import {
  COLORS, TEXT_STYLES, EMOJIS, uid, lum, rrect, textLayout, drawText, sizeOf as sizeOfBase, drawItem as drawItemBase, clip, drawStrokes,
} from './overlay-editor.js';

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
    case 'question': return [240, 92];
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
    ctx.fillStyle = '#5B5BFF'; ctx.font = `800 24px ${SANS}`; ctx.fillText(`@${it.username}`, 0, 1);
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
    else { const g = ctx.createLinearGradient(-120, -24, -72, 24); g.addColorStop(0, '#7B5CFF'); g.addColorStop(1, '#FF6FA5'); ctx.fillStyle = g; ctx.fillRect(-120, -24, 48, 48); ctx.fillStyle = '#fff'; ctx.font = `700 26px ${SANS}`; ctx.fillText('♪', -96, 2); }
    ctx.restore();
    ctx.textAlign = 'left';
    ctx.fillStyle = '#111'; ctx.font = `800 16px ${SANS}`; ctx.fillText(clip(ctx, it.title, 160), -62, -10);
    ctx.fillStyle = '#6B6B76'; ctx.font = `600 13px ${SANS}`; ctx.fillText(clip(ctx, it.artist || 'Artista', 160), -62, 12);
    ctx.fillStyle = '#5B5BFF';
    [0, 1, 2, 3].forEach((k) => { const bh = [10, 18, 13, 8][k]; rrect(ctx, 100 + k * 6, 8 - bh / 2 - 4 + 8, 3.5, bh, 2); ctx.fill(); });
  } else if (it.type === 'poll') {
    ctx.shadowColor = 'rgba(0,0,0,.3)'; ctx.shadowBlur = 14; ctx.shadowOffsetY = 4;
    ctx.fillStyle = '#fff'; rrect(ctx, -125, -60, 250, 120, 24); ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.fillStyle = '#111'; ctx.font = `800 16px ${SANS}`; ctx.fillText(clip(ctx, it.q, 216), 0, -34);
    ctx.fillStyle = '#ECEEFF'; rrect(ctx, -113, -8, 108, 46, 18); ctx.fill(); rrect(ctx, 5, -8, 108, 46, 18); ctx.fill();
    ctx.fillStyle = '#2D2D8A'; ctx.font = `700 15px ${SANS}`; ctx.fillText(clip(ctx, it.a, 94), -59, 15); ctx.fillText(clip(ctx, it.b, 94), 59, 15);
  } else if (it.type === 'question') {
    ctx.shadowColor = 'rgba(0,0,0,.3)'; ctx.shadowBlur = 14; ctx.shadowOffsetY = 4;
    const g = ctx.createLinearGradient(-120, -46, 120, 46); g.addColorStop(0, '#7B5CFF'); g.addColorStop(1, '#FF6FA5');
    ctx.fillStyle = g; rrect(ctx, -120, -46, 240, 92, 24); ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.fillStyle = '#fff'; ctx.font = `800 15px ${SANS}`; ctx.fillText(clip(ctx, it.q, 210), 0, -22);
    ctx.fillStyle = 'rgba(255,255,255,.95)'; rrect(ctx, -106, -4, 212, 38, 16); ctx.fill();
    ctx.fillStyle = '#8A8A99'; ctx.font = `600 14px ${SANS}`; ctx.fillText('Escribe algo…', 0, 15);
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
const WIDGETS = ['poll', 'question', 'countdown'];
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
export async function openStoryEditor(onDone, { openCloseFriends } = {}) {
  let opts = { imageMaxKb: 700, videoMaxMb: 30, videoMaxSecs: 60, maxActive: 20 };
  try { opts = await api('GET', '/api/stories/options'); } catch { /* valores por defecto */ }
  const previous = document.activeElement;
  // pista de "esto existe", solo la primera vez que alguien crea una historia en este aparato:
  // con las herramientas escondidas detrás de "Editar" (para que la foto quede completamente
  // amplia), hace falta algo que invite a tocarlo la primera vez, igual que el editor
  // compartido ya hace con su propia pista (ver overlay-editor.js, HINT_KEY).
  const STORY_HINT_KEY = 'shuji_story_edit_hint_seen';
  let hintActive = !(() => { try { return localStorage.getItem(STORY_HINT_KEY); } catch { return true; } })();
  const dismissHint = () => {
    if (!hintActive) return;
    hintActive = false;
    try { localStorage.setItem(STORY_HINT_KEY, '1'); } catch { /* sin almacenamiento, no pasa nada */ }
  };
  let bgName = 'amanecer';
  let photo = null; // ImageBitmap 1080×1920
  let video = null; // { file, url, secs } — vídeo de fondo (sin filtros: se publica tal cual)
  let filterId = 'none';
  let audience = 'contacts';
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
  // antes de elegir foto/vídeo, no queremos solo un fondo de color con un texto encima y las
  // opciones escondidas detrás de "Editar" → "Foto/vídeo" → una hoja aparte (tres toques para
  // llegar a algo tan básico como "elegir de la galería"). Grabar un vídeo, hacer una foto y
  // elegir de la galería aparecen aquí mismo, como botones claros, desde el primer momento.
  const startChoice = h('div', { class: 'estart' },
    h('div', { class: 'estart-card' },
      h('b', null, 'Empieza tu historia'),
      h('div', { class: 'estart-row' },
        h('button', { class: 'estart-btn', type: 'button', onClick: () => vidCamInput.click() }, icon('video', 22), h('small', null, 'Grabar')),
        h('button', { class: 'estart-btn', type: 'button', onClick: () => camInput.click() }, icon('image', 22), h('small', null, 'Foto')),
        h('button', { class: 'estart-btn', type: 'button', onClick: () => fileInput.click() }, icon('grid', 22), h('small', null, 'Galería'))),
      h('p', { class: 'estart-note' }, 'O cierra esto y elige un paisaje de fondo para una historia de solo texto, desde "Editar"')));
  const trash = h('div', { class: 'etrash', 'aria-hidden': 'true' }, icon('trash', 22));
  // el vídeo de fondo va debajo del lienzo, que con vídeo queda transparente y solo pinta lo de encima
  const bgVideo = h('video', { class: 'evideo', loop: true, playsinline: true, preload: 'auto', hidden: true, 'aria-hidden': 'true' });
  bgVideo.muted = true;
  const stage = h('div', { class: 'estage' }, bgVideo, canvas, startChoice, trash);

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
    startChoice.hidden = !!(items.length || photo || video || strokes.length);
  }
  function rebuildBg() {
    const w = LW * PS; const hh = LH * PS;
    if (video) { redraw(); return; } // con vídeo, el lienzo no lleva fondo
    bgPrev = photo ? filtered(photo, w, hh, filterId) : bgCanvas(bgName, w, hh, () => rebuildBg());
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
    if (pinch && pts.size >= 2 && sel) {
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
    if (drag && overTrash(e) && !wasTap) { removeItem(drag.it); }
    else if (drag && wasTap && drag.it.type === 'text') openText(drag.it);
    pts.delete(e.pointerId);
    if (pts.size < 2) pinch = null;
    if (!pts.size) { drag = null; trash.classList.remove('on', 'hot'); paintContext(); }
  };
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('wheel', (e) => { if (!sel) return; e.preventDefault(); sel.scale = Math.min(4, Math.max(0.3, sel.scale * (e.deltaY < 0 ? 1.06 : 0.94))); redraw(); paintContext(); }, { passive: false });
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
  const onMediaFile = async (input) => {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    try {
      if (/^video\//.test(file.type)) { await pickVideo(file); return; }
      const blob = await openCropper(file, { aspect: 9 / 16, outW: 1080, outH: 1920, title: 'Ajusta tu foto', maxBytes: 1200 * 1024 });
      if (!blob) return;
      dropVideo();
      photo?.close?.();
      photo = await createImageBitmap(blob);
      filterId = 'none';
      thumbs = null;
      rebuildBg(); paintContext();
    } catch (e) { toast(e.message, true); }
  };
  fileInput.addEventListener('change', () => onMediaFile(fileInput));
  camInput.addEventListener('change', () => onMediaFile(camInput));
  vidCamInput.addEventListener('change', () => onMediaFile(vidCamInput));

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
    if (Number.isFinite(meta.secs) && meta.secs > opts.videoMaxSecs + 0.5) { URL.revokeObjectURL(url); throw new Error(`Tu vídeo dura ${Math.round(meta.secs)} s y una historia puede durar hasta ${opts.videoMaxSecs} s. Recórtalo antes en tu galería.`); }
    dropVideo();
    photo?.close?.(); photo = null; filterId = 'none'; thumbs = null;
    // el vídeo ya trae su sonido: el audio grabado aparte no se mezcla con él
    if (audio) { audio = null; toast('Quitamos el audio grabado: el vídeo ya tiene su propio sonido'); }
    video = { file, url, secs: Number.isFinite(meta.secs) ? meta.secs : null };
    bgVideo.src = url; bgVideo.hidden = false;
    bgVideo.play().catch(() => {});
    rebuildBg(); paintContext();
  }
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
        h('p', { class: 'hint' }, `Vídeos de hasta ${opts.videoMaxSecs} segundos y ${opts.videoMaxMb} MB (MP4, MOV o WebM).`),
        (photo || video) && h('button', { class: 'btn line block', type: 'button', onClick: () => { close(); dropVideo(); photo?.close?.(); photo = null; filterId = 'none'; thumbs = null; rebuildBg(); paintContext(); } }, video ? 'Quitar el vídeo' : 'Quitar la foto')));
  }

  let thumbs = null;
  function filterThumbs() {
    if (thumbs) return thumbs;
    const sq = document.createElement('canvas'); sq.width = 64; sq.height = 64;
    const sctx = sq.getContext('2d');
    const k = Math.max(64 / photo.width, 64 / photo.height);
    sctx.drawImage(photo, 32 - (photo.width * k) / 2, 32 - (photo.height * k) / 2, photo.width * k, photo.height * k);
    thumbs = FILTERS.map((f) => ({ f, cv: filtered(sq, 64, 64, f.id) }));
    return thumbs;
  }

  let mode = 'main';
  let draft = null; // texto que se está editando
  // El botón "Editar" (ver openEditMenu) reúne las herramientas, los filtros/fondo, la audiencia
  // y las respuestas en un solo menú: así la cámara/foto queda completamente amplia en vez de
  // compartir la pantalla con una bandeja siempre a la vista con cosas que "no llaman la
  // atención". Mientras se edita texto o se dibuja, openText/openDraw toman por completo esta
  // franja de abajo con sus propios controles.
  function paintContext() {
    if (mode === 'text' || mode === 'draw') return;
    const fabRow = h('div', { class: 'efab-row' },
      h('div', { class: 'efab-wrap' },
        hintActive && h('p', { class: 'ehint-bubble', role: 'status' }, 'Toca Editar para texto, stickers, filtros y más'),
        h('button', { class: `efab${hintActive ? ' hint' : ''}`, type: 'button', onClick: () => { if (hintActive) { dismissHint(); paintContext(); } openEditMenu(); } }, icon('edit', 18), h('small', null, 'Editar'))),
      publish);
    if (sel) {
      const selRow = h('div', { class: 'esel' },
        h('label', { class: 'esize' }, h('span', null, 'Tamaño'), h('input', { type: 'range', min: '0.3', max: '4', step: '0.05', value: String(sel.scale), 'aria-label': 'Tamaño del elemento', onInput: (e) => { sel.scale = Number(e.target.value); redraw(); } })),
        sel.type === 'text' && h('button', { class: 'chip', type: 'button', onClick: () => openText(sel) }, 'Editar'),
        h('button', { class: 'chip', type: 'button', onClick: () => { sel.rot += Math.PI / 12; redraw(); } }, 'Girar'),
        h('button', { class: 'chip', type: 'button', 'aria-label': 'Quitar elemento', onClick: () => removeItem(sel) }, icon('trash', 16)));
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
  const AUD_LABELS = { contacts: 'Contactos', close: '★ Mejores amigos', everyone: 'Todos' };
  const audiencePill = h('button', { class: 'epill', type: 'button' }, icon('eye', 14), h('small', null, AUD_LABELS[audience]), icon('down', 12));
  function paintAudiencePill() { audiencePill.querySelector('small').textContent = AUD_LABELS[audience] ?? 'Contactos'; }
  function openAudienceMenu() {
    const body = h('div', { class: 'stack' });
    const repaint = () => {
      const audChips = h('div', { class: 'chips eaud', role: 'group', 'aria-label': 'Quién la ve' },
        ...[['contacts', 'Contactos'], ['close', '★ Mejores amigos'], ['everyone', 'Todos']].map(([id, label]) => h('button', { class: `chip${id === 'close' ? ' closechip' : ''}`, type: 'button', 'aria-pressed': String(audience === id), onClick: () => { audience = id; paintAudiencePill(); repaint(); } }, label)),
        audience === 'close' && openCloseFriends && h('button', { class: 'chip', type: 'button', onClick: () => openCloseFriends(layer) }, 'Editar lista'));
      const replyChip = h('div', { class: 'chips ereply', role: 'group', 'aria-label': 'Respuestas' },
        h('button', { class: 'chip', type: 'button', 'aria-pressed': String(allowReplies), onClick: () => { allowReplies = !allowReplies; repaint(); } }, allowReplies ? 'Permitir respuestas' : 'Respuestas desactivadas'));
      body.replaceChildren(h('p', { class: 'pack' }, 'Quién la ve'), audChips, h('p', { class: 'pack' }, 'Respuestas'), replyChip);
    };
    repaint();
    sheetOf('Quién puede verla', body);
  }
  audiencePill.addEventListener('click', openAudienceMenu);

  // dibujar a mano
  function openDraw() {
    mode = 'draw'; sel = null; redraw();
    const colors = h('div', { class: 'chips ecolors', role: 'group', 'aria-label': 'Color del lápiz' });
    const sizes = h('div', { class: 'chips', role: 'group', 'aria-label': 'Grosor' });
    const paint = () => {
      colors.replaceChildren(...COLORS.map((c) => h('button', { class: 'swatch', type: 'button', style: { '--c': c }, 'aria-label': `Color ${c}`, 'aria-pressed': String(drawColor === c), onClick: () => { drawColor = c; paint(); } })));
      sizes.replaceChildren(...[['Fino', 3], ['Medio', 7], ['Grueso', 14]].map(([l, v]) => h('button', { class: 'chip', type: 'button', 'aria-pressed': String(drawSize === v), onClick: () => { drawSize = v; paint(); } }, l)),
        h('button', { class: 'chip', type: 'button', onClick: () => { strokes.pop(); redraw(); } }, 'Deshacer'));
    };
    paint();
    ctl.replaceChildren(h('p', { class: 'hint', style: { color: '#fff' } }, 'Dibuja con el dedo sobre la historia.'), colors, sizes, h('button', { class: 'btn primary block', type: 'button', onClick: () => { mode = 'main'; paintContext(); redraw(); } }, 'Listo'));
  }

  // pegatinas interactivas: encuesta, pregunta y cuenta atrás (la gente interactúa al ver la historia)
  function openWidget(kind) {
    if (items.filter(isWidget).length >= 3) { toast('Puedes poner hasta 3 pegatinas interactivas', true); return; }
    const f = (label, ph, max, val = '') => h('input', { class: 'input', maxlength: String(max), placeholder: ph, 'aria-label': label, value: val });
    let fields; let make;
    if (kind === 'poll') {
      const q = f('Pregunta', '¿Playa o monte?', 80); const a = f('Opción 1', 'Playa', 28); const b = f('Opción 2', 'Monte', 28);
      fields = [q, h('div', { class: 'two' }, a, b)];
      make = () => (q.value.trim() && a.value.trim() && b.value.trim() ? { type: 'poll', q: q.value.trim(), a: a.value.trim(), b: b.value.trim() } : null);
    } else if (kind === 'question') {
      const q = f('Tu pregunta', 'Pregúntame lo que quieras', 80, 'Pregúntame lo que quieras');
      fields = [q];
      make = () => (q.value.trim() ? { type: 'question', q: q.value.trim() } : null);
    } else {
      const label = f('Nombre', 'Mi cumpleaños', 40);
      const d = new Date(Date.now() + 86_400_000 * 3); d.setMinutes(0, 0, 0);
      const pad = (n) => String(n).padStart(2, '0');
      const dt = h('input', { class: 'input', type: 'datetime-local', 'aria-label': 'Fecha y hora', value: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:00` });
      fields = [label, dt];
      make = () => { const end = new Date(dt.value).getTime(); return label.value.trim() && Number.isFinite(end) && end > Date.now() ? { type: 'countdown', label: label.value.trim(), end } : null; };
    }
    const titles = { poll: 'Encuesta', question: 'Pregunta', countdown: 'Cuenta atrás' };
    const { close } = sheetOf(titles[kind], h('div', { class: 'stack', style: { paddingTop: '8px' } }, ...fields,
      h('button', { class: 'btn primary block', type: 'button', onClick: () => { const it = make(); if (!it) { toast(kind === 'countdown' ? 'Pon un nombre y una fecha futura' : 'Rellena todos los campos', true); return; } addItem(it); close(); } }, 'Añadir')));
    fields[0].focus?.();
  }

  // texto
  function openText(it) {
    mode = 'text';
    const isNew = !it;
    draft = it ?? addItem({ type: 'text', text: '', style: 'classic', color: '#FFFFFF' });
    sel = draft;
    const area = h('textarea', { class: 'etext', rows: '2', maxlength: '120', placeholder: 'Escribe algo…', 'aria-label': 'Texto' });
    area.value = draft.text;
    area.addEventListener('input', () => { draft.text = area.value; redraw(); });
    const styles = h('div', { class: 'chips estyles', role: 'group', 'aria-label': 'Estilo del texto' });
    const colors = h('div', { class: 'chips ecolors', role: 'group', 'aria-label': 'Color del texto' });
    const paint = () => {
      styles.replaceChildren(...TEXT_STYLES.map(([id, label]) => h('button', { class: `chip st-${id}`, type: 'button', 'aria-pressed': String(draft.style === id), onClick: () => { draft.style = id; paint(); redraw(); } }, label)));
      colors.replaceChildren(...COLORS.map((c) => h('button', { class: 'swatch', type: 'button', style: { '--c': c }, 'aria-label': `Color ${c}`, 'aria-pressed': String(draft.color === c), onClick: () => { draft.color = c; paint(); redraw(); } })));
    };
    const finish = () => {
      mode = 'main';
      if (!draft.text.trim()) removeItem(draft);
      draft = null;
      paintContext(); redraw();
    };
    const cancel = isNew ? () => { mode = 'main'; removeItem(draft); draft = null; paintContext(); } : finish;
    paint();
    ctl.replaceChildren(area, styles, colors, h('div', { class: 'crop-actions' }, h('button', { class: 'btn line', type: 'button', onClick: cancel }, 'Cancelar'), h('button', { class: 'btn primary', type: 'button', onClick: finish }, 'Listo')));
    redraw();
    area.focus();
  }

  const sheetOf = (title, ...content) => {
    const close = () => { sheet.remove(); };
    const sheet = h('div', { class: 'sheet-wrap sv-sheet' }, h('div', { class: 'sheet-back', onClick: close }),
      h('div', { class: 'sheet tall', role: 'dialog', 'aria-modal': 'true', 'aria-label': title }, h('div', { class: 'sheet-head' }, h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Cerrar', onClick: close }, icon('back')), h('h2', null, title)), ...content));
    layer.append(sheet);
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
    const { close } = sheetOf('Stickers',
      h('p', { class: 'pack' }, 'Mis stickers y guardados'), mine,
      h('p', { class: 'pack' }, 'Interactivos'), h('div', { class: 'chips' }, ...[['poll', '📊 Encuesta'], ['question', '💬 Pregunta'], ['countdown', '⏳ Cuenta atrás']].map(([k, l]) => h('button', { class: 'chip', type: 'button', onClick: () => { close(); openWidget(k); } }, l))),
      h('p', { class: 'pack' }, 'Más'), h('div', { class: 'chips' }, h('button', { class: 'chip', type: 'button', onClick: () => { addItem({ type: 'time', text: hm }); close(); } }, `🕒 Hora ${hm}`)),
      h('p', { class: 'pack' }, 'Emojis'), grid);
  }

  // mención
  function openMention() {
    const list = h('div', { class: 'list' });
    const q = h('input', { class: 'input', type: 'search', placeholder: 'Buscar por nombre o usuario', 'aria-label': 'Buscar persona', autocomplete: 'off' });
    let seq = 0;
    const pick = (u) => { addItem({ type: 'mention', username: u.username, name: u.name }); close(); };
    const row = (u) => h('button', { class: 'row', type: 'button', onClick: () => pick(u) }, avatar(u, { size: 44 }), h('div', { class: 'body' }, h('div', { class: 'name' }, u.name), h('div', { class: 'sub' }, `@${u.username}`)));
    const paint = async () => {
      const t = q.value.trim().toLowerCase().replace(/^@/, '');
      const mineList = store.chats.map((c) => c.user).filter((u) => !t || u.username.includes(t) || u.name.toLowerCase().includes(t));
      list.replaceChildren(...(mineList.length ? mineList.map(row) : [h('p', { class: 'hint', style: { padding: '12px 0' } }, t ? 'Buscando…' : 'Aquí aparecerá la gente con quien hablas. También puedes buscar a otras personas.')]));
      if (t.length >= 2) {
        const my = ++seq;
        try {
          const { users } = await api('GET', `/api/users?q=${encodeURIComponent(t)}`);
          if (my !== seq) return;
          const seen = new Set(mineList.map((u) => u.username));
          const extra = users.filter((u) => !seen.has(u.username) && u.username !== store.me.username);
          list.replaceChildren(...[...mineList, ...extra].map(row), ...(mineList.length || extra.length ? [] : [h('p', { class: 'hint', style: { padding: '12px 0' } }, 'No encontramos a nadie.')]));
        } catch { /* la lista local sigue */ }
      }
    };
    q.addEventListener('input', paint);
    const { close } = sheetOf('Mencionar a alguien', h('p', { class: 'hint', style: { margin: '2px 0 8px' } }, 'La persona recibirá un aviso y podrá ver tu historia y compartirla.'), q, list);
    paint();
    q.focus();
  }

  // canción: tarjeta con enlace (se escucha en Spotify, YouTube, etc.)
  const bitmapFrom = (src) => new Promise((ok, no) => { const im = new Image(); im.onload = () => createImageBitmap(im).then(ok, no); im.onerror = no; im.src = src; });
  function setSongItem(data) {
    for (const old of items.filter((i) => i.type === 'song')) removeItem(old);
    addItem({ type: 'song', ...data });
  }
  function openSong() {
    const body = h('div', { class: 'songbody' });
    const sheetRef = { close: () => {} };
    const done = () => { sheetRef.close(); };

    const url = h('input', { class: 'input', type: 'url', inputmode: 'url', placeholder: 'https://open.spotify.com/track/…', 'aria-label': 'Enlace de la canción', autocomplete: 'off' });
    const out = h('div', { class: 'linkout' });
    const find = h('button', { class: 'btn primary block', type: 'button', onClick: async () => {
      if (!url.value.trim()) return;
      find.disabled = true;
      try {
        const { song } = await api('GET', `/api/song-link?url=${encodeURIComponent(url.value.trim())}`);
        show(song);
      } catch (e) { toast(e.message, true); } finally { find.disabled = false; }
    } }, 'Buscar canción');
    function show(song) {
      const title = h('input', { class: 'input', maxlength: '60', placeholder: 'Título de la canción', 'aria-label': 'Título', value: song.title });
      const artist = h('input', { class: 'input', maxlength: '40', placeholder: 'Artista (opcional)', 'aria-label': 'Artista', value: song.artist });
      out.replaceChildren(
        h('div', { class: 'picked' }, h('span', { class: 'tcover big' }, song.thumb ? h('img', { src: song.thumb, alt: '' }) : '♪'), h('div', { class: 'stack' }, title, artist)),
        !song.title && h('p', { class: 'hint' }, `No pudimos leer el título desde ${song.label}. Escríbelo tú.`),
        h('p', { class: 'hint' }, `Quien vea tu historia podrá tocarla para escucharla en ${song.label}.`),
        h('button', { class: 'btn primary block', type: 'button', onClick: async () => {
          if (!title.value.trim()) { toast('Escribe el título de la canción', true); return; }
          let bmp = null;
          if (song.thumb) { try { bmp = await bitmapFrom(song.thumb); } catch { /* sin portada */ } }
          link = { url: song.url, label: `${title.value.trim()}${artist.value.trim() ? ` — ${artist.value.trim()}` : ''}`.slice(0, 100) };
          setSongItem({ title: title.value.trim(), artist: artist.value.trim() || song.label, bmp });
          paintContext();
          done();
        } }, 'Añadir a la historia'));
    }
    body.replaceChildren(h('p', { class: 'hint', style: { margin: '2px 0 8px' } }, 'Pega el enlace de una canción de Spotify, YouTube, SoundCloud, Deezer o Apple Music. Su audio no se sube: se escucha en su plataforma.'), url, find, out);

    const { close } = sheetOf('Música', body, link ? h('button', { class: 'btn line block', type: 'button', style: { marginTop: '12px' }, onClick: () => { link = null; for (const i of items.filter((x) => x.type === 'song')) removeItem(i); paintContext(); done(); } }, 'Quitar la canción') : null);
    sheetRef.close = close;
  }

  // audio original
  function openAudio() {
    let rec = null; let chunks = []; let t0 = 0; let tick = null; let stream = null;
    const label = h('div', { class: 'rec-time', 'aria-live': 'polite' }, audio ? `${audio.secs} s grabados` : '0:00');
    const player = h('audio', { controls: true, preload: 'metadata' });
    const recBtn = h('button', { class: 'rec-btn', type: 'button', 'aria-label': 'Grabar audio' }, h('i'));
    const del = h('button', { class: 'chip', type: 'button', onClick: () => { audio = null; player.hidden = true; label.textContent = '0:00'; paintContext(); paintBtns(); } }, 'Quitar audio');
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
        if (blob.size > 390 * 1024) { toast('El audio es demasiado largo, graba uno más corto', true); } else { audio = { blob, url: URL.createObjectURL(blob), secs }; label.textContent = `${secs} s grabados`; }
        rec = null; paintBtns(); paintContext();
      };
      t0 = Date.now();
      rec.start();
      tick = setInterval(() => { const s = Math.round((Date.now() - t0) / 1000); label.textContent = `0:${String(s).padStart(2, '0')}`; if (s >= 15) stop(); }, 250);
      paintBtns();
    });
    const { sheet, close } = sheetOf('Audio original',
      h('p', { class: 'hint', style: { margin: '2px 0 12px' } }, 'Graba hasta 15 segundos. Se oirá cuando alguien vea tu historia. Usa solo audios tuyos: tu voz, tus sonidos o música que hayas creado tú. No subas canciones de otras personas.'),
      h('div', { class: 'rec-box' }, recBtn, label), player, h('div', { class: 'chips', style: { marginTop: '12px' } }, del), h('button', { class: 'btn primary block', type: 'button', style: { marginTop: '14px' }, onClick: () => { stop(); close(); } }, 'Listo'));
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
      octx.drawImage(photo ? filtered(photo, w, hh, filterId) : await bgFull(bgName, w, hh), 0, 0);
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
    const widgets = items.filter(isWidget).map((i) => ({ t: i.type, q: i.q, a: i.a, b: i.b, label: i.label, end: i.end, x: Number((i.x / LW).toFixed(3)), y: Number((i.y / LH).toFixed(3)), s: Number(i.scale.toFixed(2)) }));
    const mentions = [...new Set(items.filter((i) => i.type === 'mention').map((i) => i.username))].join(',');
    return `audience=${audience}&alt=${encodeURIComponent(alt)}&mentions=${encodeURIComponent(mentions)}${allowReplies ? '' : '&allowReplies=0'}${widgets.length ? `&widgets=${encodeURIComponent(JSON.stringify(widgets))}` : ''}${link ? `&link=${encodeURIComponent(link.url)}&linklabel=${encodeURIComponent(link.label)}` : ''}`;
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
      await putWithProgress(`/api/stories/video?${storyQuery()}`, fd, (p) => { publish.textContent = `Subiendo ${Math.round(p * 100)} %`; });
    } finally { publish.textContent = 'Publicar'; }
    toast('Historia publicada · dura 24 horas');
    close();
    onDone?.();
  }

  const close = () => { document.removeEventListener('keydown', onKey); dropVideo(); layer.remove(); photo?.close?.(); previous?.focus?.(); };
  const onKey = (e) => { if (e.key === 'Escape' && mode === 'main' && !layer.querySelector('.sv-sheet') && !document.querySelector('.crop-layer')) close(); };
  const layer = h('div', { class: 'sview editor story', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Nueva historia' },
    h('div', { class: 'ctop' }, h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Cerrar', onClick: close }, icon('close')), h('h2', null, 'Nueva historia'), audiencePill),
    stage, ctl, fileInput, camInput, vidCamInput);
  document.addEventListener('keydown', onKey);
  mount().append(layer);
  paintContext(); redraw();
  return { close };
}
