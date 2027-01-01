// Fotos y vídeos en los mensajes: elegirlas, la pantalla previa con pie de foto, cómo se ven en la burbuja y el visor.
import { viewerGestures } from './zoom.js';
import { dayLabel, h, hour, icon, toast } from './dom.js';
import { pushLayer } from './layers.js';
import { sendable } from './file-msg.js';
import { openSheet } from './sheet.js';

const IMG_RE = /^:(?:img|vid\d{1,4}):([a-z0-9]{16}):(\d{1,5}):(\d{1,5}):(?: ([\s\S]+))?$/;
export const photoOf = (body) => {
  const m = IMG_RE.exec(body ?? '');
  return m ? { token: m[1], w: Number(m[2]), h: Number(m[3]), caption: m[4] ?? '', src: `/api/chat-image/${m[1]}`, ...clipOf(body, m[1]) } : null;
};
/** Si es un vídeo: dónde está y cuánto dura (la foto es entonces su portada). */
const clipOf = (body, token) => { const v = /^:vid(\d+):/.exec(body); return v ? { video: `/api/chat-video/${token}`, secs: Number(v[1]) } : {}; };
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;
const MAX_AT_ONCE = 10;
const MAX_SIDE = 1600;
const MAX_VIDEO = 100 * 1024 * 1024;

/** La foto lista para enviar: como mucho 1600 px, en JPEG y sin los datos ocultos de la cámara (lugar, aparato). */
async function shrink(source) {
  const bmp = source instanceof ImageBitmap ? source : await createImageBitmap(source);
  const k = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(bmp.width * k));
  c.height = Math.max(1, Math.round(bmp.height * k));
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff'; // un PNG transparente no debe quedar negro
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(bmp, 0, 0, c.width, c.height);
  for (const q of [0.84, 0.72, 0.6]) {
    const blob = await new Promise((ok) => c.toBlob(ok, 'image/jpeg', q));
    if (blob && blob.size < 1.9 * 1024 * 1024) return { blob, w: c.width, h: c.height, url: URL.createObjectURL(blob) };
  }
  throw new Error('Esa foto pesa demasiado');
}

/** El vídeo listo para enviar: su primera imagen como portada, sus medidas y su duración. */
async function readVideo(file) {
  if (file.size > MAX_VIDEO) throw new Error('El vídeo pesa más de 100 MB. Prueba con uno más corto.');
  const url = URL.createObjectURL(file);
  const v = h('video', { src: url, playsinline: true, preload: 'auto' });
  v.muted = true;
  const wait = (ev) => new Promise((ok, no) => { v.addEventListener(ev, ok, { once: true }); v.addEventListener('error', no, { once: true }); setTimeout(no, 12_000); });
  try {
    const ready = wait('loadeddata');
    v.load();
    await ready;
    const seeked = wait('seeked');
    v.currentTime = Math.min(0.2, (v.duration || 1) / 2);
    await seeked;
    const poster = await shrink(await createImageBitmap(v));
    return { ...poster, video: file, videoUrl: url, secs: Math.max(1, Math.round(Number.isFinite(v.duration) ? v.duration : 1)) };
  } catch {
    URL.revokeObjectURL(url);
    throw new Error('Ese vídeo no se puede leer en este aparato');
  }
}
const isMedia = (f) => /^(image|video)\//.test(f.type);

/** Botón «+» de la barra de escribir. `extra` son más filas: [icono, texto, acción]. `onSend(fotos, pie)`. */
export function attachButton(root, { extra = [], onSend, onFile }) {
  const input = (attrs) => {
    const el = h('input', { type: 'file', accept: 'image/*', hidden: true, onChange: () => { const files = [...el.files]; el.value = ''; if (files.length) openPhotoSend(files, onSend); }, ...attrs });
    return el;
  };
  const gallery = input({ multiple: true, accept: 'image/*,video/*', 'aria-label': 'Elegir fotos o vídeos' });
  const camera = input({ capture: 'environment', 'aria-label': 'Hacer una foto' });
  const docs = h('input', { type: 'file', multiple: true, hidden: true, 'aria-label': 'Elegir documentos', onChange: () => { const files = sendable(docs.files); docs.value = ''; files.forEach(onFile); } });
  const btn = h('button', { class: 'icon-btn plus-btn', type: 'button', 'aria-label': 'Adjuntar', onClick: () => {
    // Una bandeja de botones redondos, como la de WhatsApp: se ve de un vistazo todo lo que se puede mandar.
    const tile = ([ic, label, run]) => h('button', { type: 'button', onClick: () => { close(); run(); } }, h('i', { 'aria-hidden': 'true' }, icon(ic, 26)), h('span', null, label));
    const close = openSheet(root, 'Enviar', h('div', { class: 'att-tray' }, ...[['image', 'Galería', () => gallery.click()], ['camera', 'Cámara', () => camera.click()], ['file', 'Documento', () => docs.click()], ...extra].map(tile)));
  } }, icon('plus', 26), gallery, camera, docs);
  btn.openCamera = () => camera.click(); // la cámara de una fila de Chats abre esto al entrar
  return btn;
}

/** Pegar una imagen en el cuadro de texto o soltarla sobre la conversación también la envía; lo que no es foto ni vídeo, como documento. */
export function wirePasteAndDrop(input, area, onSend, allowed = () => true, onFile = () => {}) {
  const images = (list) => [...(list ?? [])].filter(isMedia);
  input.addEventListener('paste', (e) => { const f = images(e.clipboardData?.files); if (f.length && allowed()) { e.preventDefault(); openPhotoSend(f, onSend); } });
  // Al arrastrar archivos encima se ve dónde caen. `depth` cuenta entradas y salidas: pasar por encima de un hijo también las lanza.
  const veil = h('div', { class: 'drop-veil', hidden: true }, icon('image', 32), h('b', null, 'Suelta para enviar'));
  let depth = 0;
  const show = (on) => { if (!on) depth = 0; veil.hidden = !on; if (on && !veil.isConnected) area.append(veil); };
  const files = (e) => e.dataTransfer?.types.includes('Files') && allowed();
  area.addEventListener('dragenter', (e) => { if (files(e)) { depth++; show(true); } });
  area.addEventListener('dragleave', (e) => { if (files(e) && --depth <= 0) show(false); });
  area.addEventListener('dragover', (e) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); });
  area.addEventListener('drop', (e) => {
    show(false);
    const all = [...(e.dataTransfer?.files ?? [])];
    if (!all.length || !allowed()) return;
    e.preventDefault();
    const media = all.filter(isMedia);
    if (media.length) openPhotoSend(media, onSend);
    sendable(all.filter((f) => !isMedia(f))).forEach(onFile);
  });
}

/** Pantalla previa: se ve cada foto, se puede decorar o quitar, y se escribe un pie antes de enviar. */
export async function openPhotoSend(files, onSend, text = '') {
  if (files.length > MAX_AT_ONCE) toast(`Se envían como mucho ${MAX_AT_ONCE} a la vez`);
  const shots = [];
  for (const f of files.slice(0, MAX_AT_ONCE)) {
    try { shots.push(f.type.startsWith('video/') ? await readVideo(f) : await shrink(f)); } catch (err) { toast(f.type.startsWith('video/') ? err.message : 'Una de las fotos no se pudo leer', true); }
  }
  if (!shots.length) return;
  let at = 0;
  let sent = false;
  const stage = h('div', { class: 'ps-stage' });
  const strip = h('div', { class: 'ps-strip', role: 'group', 'aria-label': 'Fotos elegidas' });
  const caption = h('textarea', { rows: '1', maxlength: '1000', placeholder: 'Añade un texto', 'aria-label': 'Texto de la foto', enterkeyhint: 'send' });
  caption.value = text.slice(0, 1000);
  const close = () => {
    free();
    layer.remove();
    if (!sent) for (const s of shots) forget(s);
  };
  const forget = (s) => { URL.revokeObjectURL(s.url); if (s.videoUrl) URL.revokeObjectURL(s.videoUrl); };
  // «1»: quien la recibe la abre una sola vez. Entonces no lleva texto.
  let once = false;
  const onceBtn = h('button', { class: 'ps-once', type: 'button', 'aria-label': 'Ver una sola vez', onClick: () => {
    once = !once;
    onceBtn.setAttribute('aria-pressed', String(once));
    caption.disabled = once;
    caption.placeholder = once ? 'Se verá una sola vez' : 'Añade un texto';
    if (once) toast('Desaparece al cerrarla. Ten en cuenta que se le puede hacer una captura.');
  } }, icon('once', 26));
  onceBtn.setAttribute('aria-pressed', 'false');
  const send = () => { sent = true; close(); onSend(shots, once ? '' : caption.value.trim(), once); };
  const edit = async () => {
    (await import('./overlay-editor.js')).openOverlayEditor(await createImageBitmap(shots[at].blob), { title: 'Editar foto', doneLabel: 'Listo', onDone: async (blob) => { const next = await shrink(blob); URL.revokeObjectURL(shots[at].url); shots[at] = next; paint(); } });
  };
  const drop = () => {
    forget(shots[at]);
    shots.splice(at, 1);
    if (!shots.length) return close();
    at = Math.min(at, shots.length - 1);
    paint();
  };
  const paint = () => {
    const shot = shots[at];
    stage.replaceChildren(shot.video ? h('video', { src: shot.videoUrl, poster: shot.url, controls: true, playsinline: true, 'aria-label': 'Vídeo elegido' }) : h('img', { src: shot.url, alt: `Foto ${at + 1} de ${shots.length}` }));
    editBtn.hidden = !!shot.video;
    strip.hidden = shots.length < 2;
    strip.replaceChildren(...shots.map((s, i) => h('button', { type: 'button', 'aria-label': `Ver ${i + 1} de ${shots.length}`, 'aria-pressed': String(i === at), onClick: () => { at = i; paint(); } }, h('img', { src: s.url, alt: '' }))));
    sendBtn.setAttribute('aria-label', shots.length > 1 ? `Enviar ${shots.length}` : 'Enviar');
  };
  const editBtn = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Decorar la foto', onClick: edit }, icon('edit', 24));
  const sendBtn = h('button', { class: 'ps-send', type: 'button', 'aria-label': 'Enviar foto', onClick: send }, icon('send', 24));
  caption.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && matchMedia('(pointer: fine)').matches) { e.preventDefault(); send(); } });
  caption.addEventListener('input', () => { caption.style.height = 'auto'; caption.style.height = `${Math.min(caption.scrollHeight, 120)}px`; });
  const layer = h('div', { class: 'ps', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Enviar fotos o vídeos' },
    h('div', { class: 'ps-top' }, h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Cancelar', onClick: close }, icon('close', 26)),
      h('div', null, h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Quitar', onClick: drop }, icon('trash', 24)), editBtn)),
    stage, strip, h('div', { class: 'ps-bar' }, h('div', { class: 'ps-field' }, caption, onceBtn), sendBtn));
  (document.getElementById('app') ?? document.body).append(layer);
  const free = pushLayer(layer, close);
  paint();
  if (matchMedia('(pointer: fine)').matches) caption.focus();
}

/** La foto dentro de la burbuja, con su hueco ya reservado (sin saltos al cargar). */
export function photoEl(photo, { onOpen } = {}) {
  const ratio = Math.min(1.9, Math.max(0.72, photo.w / photo.h));
  const img = h('img', { src: photo.src, alt: photo.caption || 'Foto', loading: 'lazy', decoding: 'async', draggable: 'false' });
  const btn = h('button', { class: 'mphoto', type: 'button', 'aria-label': `${photo.secs ? 'Ver el vídeo' : 'Abrir la foto'}${photo.caption ? `: ${photo.caption}` : ''}`, style: { 'aspect-ratio': String(ratio), width: `${Math.round(ratio >= 1 ? 280 : Math.max(210, 330 * ratio))}px` }, onClick: (e) => { e.stopPropagation(); onOpen?.(); } }, img, photo.secs && h('span', { class: 'mplay', 'aria-hidden': 'true' }, icon('play', 26)), photo.secs && h('span', { class: 'mdur' }, icon('video', 16), clock(photo.secs)));
  img.addEventListener('error', () => btn.replaceChildren(h('span', { class: 'mphoto-gone' }, icon('image', 24), 'Esta foto ya no está')));
  return h('div', { class: 'mphoto-wrap' }, btn, h('span', { class: 'up-bar', 'aria-hidden': 'true' }), photo.caption && h('div', { class: 'mcap' }, photo.caption));
}

/** Visor a pantalla completa. `list`: [{ photo, who, at }]; se pasa de una a otra deslizando o con las flechas. */
export function openPhotoViewer(list, start) {
  let at = start;
  const stage = h('div', { class: 'pv-stage' });
  const who = h('b');
  const when = h('small');
  const cap = h('p', { class: 'pv-cap' });
  const save = h('a', { class: 'icon-btn', 'aria-label': 'Guardar' }, icon('download', 24));
  const nav = (d, label, cls) => h('button', { class: `pv-nav ${cls}`, type: 'button', 'aria-label': label, onClick: () => go(d) }, icon('back', 24));
  const prev = nav(-1, 'Foto anterior', 'l');
  const next = nav(1, 'Foto siguiente', 'r');
  const paint = () => {
    const { photo, who: name, at: ts } = list[at];
    stage.replaceChildren(photo.video ? h('video', { src: photo.video, poster: photo.src, controls: true, autoplay: true, playsinline: true, 'aria-label': photo.caption || 'Vídeo' }) : h('img', { src: photo.src, alt: photo.caption || 'Foto', draggable: 'false' }));
    who.textContent = name;
    when.textContent = `${dayLabel(ts)}, ${hour(ts)}`;
    cap.textContent = photo.caption;
    cap.hidden = !photo.caption;
    save.href = photo.video ?? photo.src;
    save.download = photo.video ? `video-${photo.token}.mp4` : `foto-${photo.token}.jpg`;
    prev.hidden = at === 0;
    next.hidden = at === list.length - 1;
  };
  const go = (d) => { const n = at + d; if (n < 0 || n >= list.length) return false; at = n; paint(); hands.reset(); return true; };
  const close = () => { free(); layer.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); go(e.key === 'ArrowLeft' ? -1 : 1); } };
  const layer = h('div', { class: 'pv', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Foto' },
    h('div', { class: 'pv-top' }, h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Cerrar', onClick: close }, icon('back', 26)), h('div', { class: 'pv-who' }, who, when), save),
    stage, prev, next, cap);
  const hands = viewerGestures(stage, { media: () => stage.firstElementChild, go, close, backdrop: layer });
  document.addEventListener('keydown', onKey);
  (document.getElementById('app') ?? document.body).append(layer);
  const free = pushLayer(layer, close);
  paint();
  layer.querySelector('button').focus();
}

/** Lo que se sube de cada elegido: la foto, o la portada seguida del vídeo. */
export const photoBody = (shot) => (shot.video ? new Blob([shot.blob, shot.video], { type: 'application/octet-stream' }) : shot.blob);
export const clipHeaders = (shot) => (shot.video ? { 'X-Poster-Bytes': String(shot.blob.size), 'X-Video-Secs': String(shot.secs) } : {});

/** Cabeceras de la petición: el pie va codificado porque una cabecera no admite tildes ni emojis. */
export const photoHeaders = (caption, replyTo, once) => ({ ...(once ? { 'X-Once': '1' } : {}), ...(caption ? { 'X-Caption': encodeURIComponent(caption) } : {}), ...(replyTo ? { 'X-Reply-To': String(replyTo) } : {}) });

/** Tres fotos seguidas o más de la misma persona, sin cita, se ven juntas en una rejilla. Se mueven
 *  los propios mensajes, así que cada foto conserva su menú, sus reacciones y su sitio al saltar a ella. */
export function groupAlbums(list) {
  const bubble = (el) => (el.classList.contains('msg') ? el : el.classList.contains('gm') ? el.querySelector('.msg') : null);
  // El texto de un envío va en su primera foto: puede empezar una rejilla, y entonces se lee debajo de ella.
  const plain = (el, start) => { const b = bubble(el); return b?.classList.contains('photo') && !b.querySelector(start ? '.mquote' : '.mcap, .mquote') && !el.querySelector('.thread-preview'); };
  const close = (run) => {
    if (run.length < 3) return;
    const [first] = run;
    const mine = bubble(first).classList.contains('mine');
    const album = h('div', { class: `album ${mine ? 'mine' : 'them'}${bubble(run.at(-1)).classList.contains('more') ? ' more' : ''}` });
    const row = first.classList.contains('gm') ? h('div', { class: `gm album-row${mine ? ' mine' : ''}` }, first.querySelector(':scope > .gm-av-btn, :scope > .gm-gap'), album) : album;
    first.before(row);
    album.append(...[bubble(first).querySelector('.gm-name-btn'), ...run, bubble(first).querySelector('.mcap')].filter(Boolean));
    for (const el of run) el.querySelector(':scope > .gm-gap')?.remove();
  };
  let run = [];
  for (const el of [...list.children]) {
    const follows = run.length && bubble(run.at(-1)).classList.contains('more');
    if (follows && plain(el, false)) { run.push(el); continue; }
    close(run);
    run = plain(el, true) ? [el] : [];
  }
  close(run);
}
