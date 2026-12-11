// Stickers propios: se crean desde una foto y se mandan como «:cs:código:»; los demás pueden guardarlos en
// favoritos. Cada sticker puede llevar, además, un sonido corto grabado aparte (o no llevar ninguno).
import { api, upload } from './core.js';
import { openCropper } from './cropper.js';
import { h, icon, toast } from './dom.js';

export const CUSTOM_RE = /^:cs:([a-z0-9]{16}):$/;
export const stickerBody = (st) => (st.custom ? `:cs:${st.token}:` : `:stk:${st.id}:`);
export const customToken = (body) => CUSTOM_RE.exec(body ?? '')?.[1] ?? null;
const mount = () => document.getElementById('app') ?? document.body;
const MAX_SOUND_MS = 10_000;

let cache = null;
export async function getMyStickers(force = false) {
  if (!cache || force) cache = await api('GET', '/api/my-stickers');
  return cache;
}
const setCache = (d) => { cache = { ...cache, ...d }; return cache; };

// ---------- formas ----------
function shapePath(shape, x, y, s) {
  const p = new Path2D();
  const t = (u, v) => [x + u * s, y + v * s];
  if (shape === 'circle') p.arc(x + s / 2, y + s / 2, s / 2, 0, Math.PI * 2);
  else if (shape === 'round') p.roundRect(x, y, s, s, s * 0.3);
  else if (shape === 'heart') {
    p.moveTo(...t(.5, .92));
    p.bezierCurveTo(...t(.1, .62), ...t(.0, .38), ...t(.2, .17));
    p.bezierCurveTo(...t(.34, .03), ...t(.5, .13), ...t(.5, .29));
    p.bezierCurveTo(...t(.5, .13), ...t(.66, .03), ...t(.8, .17));
    p.bezierCurveTo(...t(1, .38), ...t(.9, .62), ...t(.5, .92));
    p.closePath();
  } else {
    for (let k = 0; k < 10; k++) {
      const a = -Math.PI / 2 + (k * Math.PI) / 5;
      const r = k % 2 ? 0.24 : 0.5;
      const [px, py] = t(0.5 + Math.cos(a) * r * 1.0, 0.53 + Math.sin(a) * r * 1.0);
      if (k) p.lineTo(px, py); else p.moveTo(px, py);
    }
    p.closePath();
  }
  return p;
}
const SHAPES = [['circle', 'Círculo'], ['round', 'Redondeado'], ['heart', 'Corazón'], ['star', 'Estrella']];

function drawSticker(ctx, bmp, shape, size) {
  const b = Math.round(size * 0.035); // borde blanco
  const m = b + 2;
  const box = size - m * 2;
  ctx.clearRect(0, 0, size, size);
  const path = shapePath(shape, m, m, box);
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.fillStyle = '#fff';
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = b * 2;
  ctx.fill(path);
  ctx.stroke(path);
  ctx.restore();
  ctx.save();
  const k = (box - b * 1.4) / box;
  ctx.translate(size / 2, size / 2);
  ctx.scale(k, k);
  ctx.translate(-size / 2, -size / 2);
  ctx.clip(path);
  const sc = Math.max(box / bmp.width, box / bmp.height);
  const w = bmp.width * sc;
  const hh = bmp.height * sc;
  ctx.drawImage(bmp, size / 2 - w / 2, size / 2 - hh / 2, w, hh);
  ctx.restore();
}

/** Crear un sticker: elegir foto, recortar, elegir forma. Devuelve el código del sticker nuevo (o null). */
export async function openStickerMaker() {
  const file = await new Promise((res) => {
    const input = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', hidden: true });
    input.addEventListener('change', () => res(input.files?.[0] ?? null));
    input.addEventListener('cancel', () => res(null));
    mount().append(input);
    input.click();
    setTimeout(() => input.remove(), 60_000);
  });
  if (!file) return null;
  let blob;
  try { blob = await openCropper(file, { aspect: 1, outW: 480, outH: 480, round: false, title: 'Recorta tu sticker', maxBytes: 260 * 1024 }); } catch (e) { toast(e.message, true); return null; }
  if (!blob) return null;
  const bmp = await createImageBitmap(blob);
  return new Promise((resolve) => {
    let shape = 'circle';
    const prev = document.activeElement;
    const view = h('canvas', { class: 'stk-preview', width: '480', height: '480', 'aria-label': 'Vista previa del sticker', role: 'img' });
    const vctx = view.getContext('2d');
    const chips = h('div', { class: 'chips', role: 'group', 'aria-label': 'Forma' });
    const paint = () => {
      drawSticker(vctx, bmp, shape, 480);
      chips.replaceChildren(...SHAPES.map(([id, label]) => h('button', { class: 'chip', type: 'button', 'aria-pressed': String(shape === id), onClick: () => { shape = id; paint(); } }, label)));
    };
    const done = (v) => { document.removeEventListener('keydown', onKey); layer.remove(); bmp.close?.(); prev?.focus?.(); resolve(v); };
    const onKey = (e) => e.key === 'Escape' && done(null);
    const ok = h('button', { class: 'btn primary', type: 'button', onClick: async () => {
      ok.disabled = true;
      try {
        let out = null;
        for (const size of [384, 320, 256, 192]) {
          const c = document.createElement('canvas');
          c.width = size; c.height = size;
          drawSticker(c.getContext('2d'), bmp, shape, size);
          const png = await new Promise((r) => c.toBlob(r, 'image/png'));
          if (png && png.size <= 148 * 1024) { out = png; break; }
        }
        if (!out) throw new Error('Ese sticker pesa demasiado, prueba con otra foto');
        const res = await upload('PUT', '/api/my-stickers', out);
        setCache(res);
        toast('Sticker creado');
        done(res.created);
      } catch (e) { toast(e.message, true); ok.disabled = false; }
    } }, 'Crear sticker');
    const layer = h('div', { class: 'crop-layer', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Nuevo sticker' },
      h('div', { class: 'crop-card' },
        h('div', { class: 'crop-head' }, h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Cancelar', onClick: () => done(null) }, icon('close')), h('h2', null, 'Tu sticker')),
        h('div', { class: 'stk-stage' }, view),
        chips,
        h('p', { class: 'hint' }, 'Solo imágenes sin nada ofensivo. Otras personas podrán guardarlo y denunciarlo.'),
        h('div', { class: 'crop-actions' }, h('button', { class: 'btn line', type: 'button', onClick: () => done(null) }, 'Cancelar'), ok)));
    document.addEventListener('keydown', onKey);
    mount().append(layer);
    paint();
  });
}

// ---------- grabar un sonido corto para un sticker ----------
/** Graba un sonido corto para un sticker. Se graba con la cámara encendida (para verse mientras
 *  se graba, como una nota de voz con vídeo), pero el sticker sigue siendo una imagen fija: solo
 *  se guarda el audio de la grabación, nunca el vídeo. Si no hay cámara disponible, se graba solo
 *  con el micrófono. Devuelve {blob, ms} o null si se cancela. */
export async function recordVoiceClip(maxMs = MAX_SOUND_MS) {
  let stream;
  let hasVideo = true;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: { facingMode: 'user' } }); }
  catch {
    hasVideo = false;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch { toast('No se pudo usar el micrófono', true); return null; }
  }
  return new Promise((resolve) => {
    const prev = document.activeElement;
    // se graba solo el audio del stream (aunque la cámara esté encendida para verse): el sticker
    // nunca lleva vídeo, solo sonido.
    const audioStream = new MediaStream(stream.getAudioTracks());
    const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find((t) => window.MediaRecorder?.isTypeSupported(t));
    const rec = new MediaRecorder(audioStream, mime ? { mimeType: mime } : undefined);
    const chunks = [];
    let startedAt = 0;
    let timer = null;
    const dot = h('span', { class: 'rec-dot', 'aria-hidden': 'true' });
    const label = h('span', null, `0:${String(Math.round(maxMs / 1000)).padStart(2, '0')}`);
    const stopBtn = h('button', { class: 'btn primary', type: 'button' }, 'Detener');
    const preview = hasVideo ? h('video', { class: 'rec-video', autoplay: true, muted: true, playsinline: true, 'aria-hidden': 'true' }) : null;
    if (preview) preview.srcObject = stream;
    const cleanup = () => { clearInterval(timer); for (const t of stream.getTracks()) t.stop(); document.removeEventListener('keydown', onKey); layer.remove(); prev?.focus?.(); };
    const onKey = (e) => e.key === 'Escape' && finish(null);
    const finish = (v) => { cleanup(); resolve(v); };
    rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    rec.onstop = () => {
      const ms = Math.min(maxMs, Date.now() - startedAt);
      finish(chunks.length ? { blob: new Blob(chunks, { type: rec.mimeType }), ms } : null);
    };
    stopBtn.addEventListener('click', () => rec.state === 'recording' && rec.stop());
    const layer = h('div', { class: 'crop-layer', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Grabar sonido' },
      h('div', { class: 'crop-card rec-card' },
        h('div', { class: 'crop-head' }, h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Cancelar', onClick: () => { rec.state === 'recording' && rec.stop(); finish(null); } }, icon('close')), h('h2', null, 'Grabando sonido')),
        h('div', { class: 'rec-stage' }, preview ?? icon('mic', 40), dot, label),
        h('p', { class: 'hint' }, `Hasta ${Math.round(maxMs / 1000)} segundos. Solo se guarda el sonido: el sticker sigue siendo una imagen fija. Quien lo reciba lo escucha tocándolo.`),
        h('div', { class: 'crop-actions' }, stopBtn)));
    document.addEventListener('keydown', onKey);
    mount().append(layer);
    rec.start();
    startedAt = Date.now();
    timer = setInterval(() => {
      const left = maxMs - (Date.now() - startedAt);
      label.textContent = `0:${String(Math.max(0, Math.ceil(left / 1000))).padStart(2, '0')}`;
      if (left <= 0 && rec.state === 'recording') rec.stop();
    }, 200);
  });
}

// ---------- grabar una nota de voz normal (solo audio, sin cámara, mantén pulsado) ----------
const AUDIO_MIME = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'];
export const pickAudioMime = () => AUDIO_MIME.find((t) => window.MediaRecorder?.isTypeSupported(t));

/** Controlador de grabación «mantén pulsado» para notas de voz del chat normal — solo pide el
 *  micrófono, nunca la cámara (a diferencia de `recordVoiceClip()`, pensada para el sonido de un
 *  sticker, donde sí se quiere ver a la persona). Sin modal: quien llama (la vista del chat)
 *  dibuja su propia barra de "grabando..." mientras se mantiene pulsado el botón del micrófono,
 *  igual que WhatsApp — este módulo solo sabe de audio, no de la interfaz.
 *  - start(): pide el micrófono y empieza a grabar; `onTick(elapsedMs)` se llama cada 200ms.
 *  - stop(cancel): para la grabación. Devuelve {blob, ms}, o null si se canceló, falló al pedir
 *    el micrófono, o duró menos de 300ms (toque accidental). */
export function createHoldRecorder(maxMs, onTick) {
  let stream = null;
  let rec = null;
  let chunks = [];
  let startedAt = 0;
  let timer = null;
  let released = false; // stop() se llamó antes de que start() terminara de pedir el micrófono
  const stopTracks = () => { for (const t of stream?.getTracks() ?? []) t.stop(); };
  async function start() {
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
    catch { toast('No se pudo usar el micrófono', true); return false; }
    if (released) { stopTracks(); return false; }
    const mime = pickAudioMime();
    rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    rec.start();
    startedAt = Date.now();
    timer = setInterval(() => {
      const elapsed = Date.now() - startedAt;
      onTick?.(elapsed);
      if (elapsed >= maxMs && rec.state === 'recording') rec.stop();
    }, 200);
    return true;
  }
  function stop(cancel) {
    released = true;
    clearInterval(timer);
    return new Promise((resolve) => {
      if (!rec) { stopTracks(); resolve(null); return; }
      rec.onstop = () => {
        stopTracks();
        const ms = Math.min(maxMs, Date.now() - startedAt);
        resolve(!cancel && chunks.length && ms >= 300 ? { blob: new Blob(chunks, { type: rec.mimeType }), ms } : null);
      };
      if (rec.state === 'recording') rec.stop(); else rec.onstop();
    });
  }
  return { start, stop };
}

// ---------- acciones sobre un sticker recibido ----------
export function stickerImg(token, extra = {}) {
  return h('img', { class: 'cstk', src: `/api/sticker-img/${token}`, alt: 'Sticker', draggable: 'false', loading: 'lazy', ...extra });
}

const audioKnown = new Map();
async function hasAttachedAudio(token) {
  if (audioKnown.has(token)) return audioKnown.get(token);
  let has = false;
  try { has = (await fetch(`/api/sticker-audio/${token}`, { method: 'HEAD' })).ok; } catch {}
  audioKnown.set(token, has);
  return has;
}
function forgetAudio(token) { audioKnown.delete(token); }

async function openStickerMenu(token) {
  let data;
  try { data = await getMyStickers(true); } catch (e) { toast(e.message, true); return; }
  const mine = data.mine.find((s) => s.token === token);
  const saved = data.saved.some((s) => s.token === token);
  const close = () => sheet.remove();
  const act = (label, fn, cls = '') => h('button', { class: `btn line block ${cls}`, type: 'button', onClick: async () => {
    try { await fn(); close(); } catch (e) { toast(e.message, true); }
  } }, label);
  const soundRow = mine
    ? (mine.hasAudio
      ? act('Quitar el sonido', async () => { setCache(await api('DELETE', `/api/my-stickers/${token}/audio`)); forgetAudio(token); toast('Sonido quitado'); })
      : act('Grabar un sonido para este sticker', async () => {
          const clip = await recordVoiceClip();
          if (!clip) return;
          setCache(await upload('PUT', `/api/my-stickers/${token}/audio`, clip.blob, { 'X-Sticker-Duration-Ms': String(clip.ms) }));
          forgetAudio(token);
          toast('Sonido añadido');
        }, 'primary'))
    : null;
  const sheet = h('div', { class: 'sheet-wrap' }, h('div', { class: 'sheet-back', onClick: close }),
    h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Sticker' },
      h('div', { class: 'sheet-head' }, h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Cerrar', onClick: close }, icon('back')), h('h2', null, 'Sticker')),
      h('div', { class: 'stk-big' }, stickerImg(token)),
      h('div', { class: 'stack' },
        mine ? h('p', { class: 'hint' }, mine.hasAudio ? 'Es tuyo, y tiene sonido: lo tienes en «Mis stickers».' : 'Es tuyo: lo tienes en «Mis stickers».')
          : saved ? act('Quitar de favoritos', async () => { setCache(await api('DELETE', `/api/sticker-favs/${token}`)); toast('Quitado de favoritos'); })
            : act('Guardar en favoritos', async () => { setCache(await api('PUT', `/api/sticker-favs/${token}`)); toast('Guardado en favoritos'); }, 'primary'),
        soundRow,
        !mine && act('Denunciar sticker', async () => { await api('POST', `/api/sticker-img/${token}/report`); toast('Gracias, lo revisaremos'); }))));
  mount().append(sheet);
}

/** El sticker propio dentro de un mensaje; null si el mensaje no es de este tipo.
 *  Si tiene un sonido adjunto, muestra un pequeño botón para reproducirlo. */
export function customStickerEl(body) {
  const token = customToken(body);
  if (!token) return null;
  const wrap = h('div', { class: 'cstk-wrap' });
  wrap.append(h('button', { class: 'cstk-btn', type: 'button', 'aria-label': 'Sticker. Toca para guardarlo o denunciarlo', onClick: () => openStickerMenu(token) }, stickerImg(token)));
  hasAttachedAudio(token).then((has) => {
    if (!has) return;
    const audioEl = new Audio(`/api/sticker-audio/${token}`);
    const btn = h('button', { class: 'cstk-sound', type: 'button', 'aria-label': 'Reproducir el sonido del sticker', onClick: (e) => {
      e.stopPropagation();
      if (!audioEl.paused) { audioEl.pause(); return; }
      audioEl.currentTime = 0;
      audioEl.play().catch(() => {});
    } }, icon('volume', 13));
    audioEl.addEventListener('play', () => btn.classList.add('on'));
    audioEl.addEventListener('pause', () => btn.classList.remove('on'));
    audioEl.addEventListener('ended', () => btn.classList.remove('on'));
    wrap.append(btn);
  });
  return wrap;
}

// ---------- sección «Mis stickers» del panel ----------
export function myStickersSection(onPick) {
  const wrap = h('div', { class: 'mystk' });
  const tile = (s) => h('button', { class: 'cstk-tile', type: 'button', 'aria-label': s.hasAudio ? 'Sticker con sonido' : 'Sticker', onClick: () => onPick({ custom: true, token: s.token }) },
    stickerImg(s.token), s.hasAudio ? h('span', { class: 'cstk-tile-sound', 'aria-hidden': 'true' }, icon('volume', 11)) : null);
  const paint = (d) => {
    wrap.replaceChildren(
      h('p', { class: 'pack' }, 'Mis stickers'),
      h('div', { class: 'grid2' },
        h('button', { class: 'cstk-tile add', type: 'button', 'aria-label': 'Crear un sticker', onClick: async () => { const t = await openStickerMaker(); if (t) paint(await getMyStickers()); } }, icon('plus', 24)),
        ...d.mine.map(tile)),
      d.saved.length ? h('p', { class: 'pack' }, 'Guardados') : null,
      d.saved.length ? h('div', { class: 'grid2' }, ...d.saved.map(tile)) : null,
    );
  };
  paint({ mine: [], saved: [] });
  getMyStickers(true).then(paint).catch(() => {});
  return wrap;
}
