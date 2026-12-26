// Fotos en los mensajes: elegirlas, la pantalla previa con pie de foto, cómo se ven en la burbuja y el visor.
import { dayLabel, h, hour, icon, toast } from './dom.js';
import { optRow } from './options.js';
import { openOverlayEditor } from './overlay-editor.js';
import { openSheet } from './sheet.js';

const IMG_RE = /^:img:([a-z0-9]{16}):(\d{1,5}):(\d{1,5}):(?: ([\s\S]+))?$/;
export const photoOf = (body) => {
  const m = IMG_RE.exec(body ?? '');
  return m ? { token: m[1], w: Number(m[2]), h: Number(m[3]), caption: m[4] ?? '', src: `/api/chat-image/${m[1]}` } : null;
};
const MAX_AT_ONCE = 10;
const MAX_SIDE = 1600;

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

/** Botón «+» de la barra de escribir. `extra` son más filas: [icono, texto, acción]. `onSend(fotos, pie)`. */
export function attachButton(root, { extra = [], onSend }) {
  const input = (attrs) => {
    const el = h('input', { type: 'file', accept: 'image/*', hidden: true, onChange: () => { const files = [...el.files]; el.value = ''; if (files.length) openPhotoSend(files, onSend); }, ...attrs });
    return el;
  };
  const gallery = input({ multiple: true, 'aria-label': 'Elegir fotos' });
  const camera = input({ capture: 'environment', 'aria-label': 'Hacer una foto' });
  const btn = h('button', { class: 'icon-btn plus-btn', type: 'button', 'aria-label': 'Adjuntar', onClick: () => {
    const row = (ic, label, run) => optRow({ ic, label, onClick: () => { close(); run(); } });
    const close = openSheet(root, 'Enviar', h('div', null, row('image', 'Fotos de la galería', () => gallery.click()), row('camera', 'Hacer una foto', () => camera.click()), ...extra.map((x) => row(...x))));
  } }, icon('plus', 26), gallery, camera);
  return btn;
}

/** Pegar una imagen en el cuadro de texto o soltarla sobre la conversación también la envía. */
export function wirePasteAndDrop(input, area, onSend, allowed = () => true) {
  const images = (list) => [...(list ?? [])].filter((f) => f.type.startsWith('image/'));
  input.addEventListener('paste', (e) => { const f = images(e.clipboardData?.files); if (f.length && allowed()) { e.preventDefault(); openPhotoSend(f, onSend); } });
  area.addEventListener('dragover', (e) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); });
  area.addEventListener('drop', (e) => { const f = images(e.dataTransfer?.files); if (f.length && allowed()) { e.preventDefault(); openPhotoSend(f, onSend); } });
}

/** Pantalla previa: se ve cada foto, se puede decorar o quitar, y se escribe un pie antes de enviar. */
export async function openPhotoSend(files, onSend) {
  if (files.length > MAX_AT_ONCE) toast(`Se envían como mucho ${MAX_AT_ONCE} fotos a la vez`);
  const shots = [];
  for (const f of files.slice(0, MAX_AT_ONCE)) {
    try { shots.push(await shrink(f)); } catch { toast('Una de las fotos no se pudo leer', true); }
  }
  if (!shots.length) return;
  let at = 0;
  let sent = false;
  const stage = h('div', { class: 'ps-stage' });
  const strip = h('div', { class: 'ps-strip', role: 'group', 'aria-label': 'Fotos elegidas' });
  const caption = h('textarea', { rows: '1', maxlength: '1000', placeholder: 'Añade un texto', 'aria-label': 'Texto de la foto', enterkeyhint: 'send' });
  const close = () => {
    layer.remove();
    document.removeEventListener('keydown', onKey);
    window.removeEventListener('hashchange', close);
    if (!sent) for (const s of shots) URL.revokeObjectURL(s.url);
  };
  const send = () => { sent = true; close(); onSend(shots, caption.value.trim()); };
  const edit = async () => {
    openOverlayEditor(await createImageBitmap(shots[at].blob), { title: 'Editar foto', doneLabel: 'Listo', onDone: async (blob) => { const next = await shrink(blob); URL.revokeObjectURL(shots[at].url); shots[at] = next; paint(); } });
  };
  const drop = () => {
    URL.revokeObjectURL(shots[at].url);
    shots.splice(at, 1);
    if (!shots.length) return close();
    at = Math.min(at, shots.length - 1);
    paint();
  };
  const paint = () => {
    stage.replaceChildren(h('img', { src: shots[at].url, alt: `Foto ${at + 1} de ${shots.length}` }));
    strip.hidden = shots.length < 2;
    strip.replaceChildren(...shots.map((s, i) => h('button', { type: 'button', 'aria-label': `Ver la foto ${i + 1}`, 'aria-pressed': String(i === at), onClick: () => { at = i; paint(); } }, h('img', { src: s.url, alt: '' }))));
    sendBtn.setAttribute('aria-label', shots.length > 1 ? `Enviar ${shots.length} fotos` : 'Enviar la foto');
  };
  const sendBtn = h('button', { class: 'ps-send', type: 'button', onClick: send }, icon('send', 24));
  const onKey = (e) => { if (e.key === 'Escape' && !document.querySelector('.photo-ed')) close(); };
  caption.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && matchMedia('(pointer: fine)').matches) { e.preventDefault(); send(); } });
  caption.addEventListener('input', () => { caption.style.height = 'auto'; caption.style.height = `${Math.min(caption.scrollHeight, 120)}px`; });
  const layer = h('div', { class: 'ps', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Enviar foto' },
    h('div', { class: 'ps-top' }, h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Cancelar', onClick: close }, icon('close', 26)),
      h('div', null, h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Quitar esta foto', onClick: drop }, icon('trash', 24)), h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Decorar la foto', onClick: edit }, icon('edit', 24)))),
    stage, strip, h('div', { class: 'ps-bar' }, caption, sendBtn));
  document.addEventListener('keydown', onKey);
  window.addEventListener('hashchange', close);
  (document.getElementById('app') ?? document.body).append(layer);
  paint();
  if (matchMedia('(pointer: fine)').matches) caption.focus();
}

/** La foto dentro de la burbuja, con su hueco ya reservado (sin saltos al cargar). */
export function photoEl(photo, { onOpen } = {}) {
  const ratio = Math.min(1.9, Math.max(0.72, photo.w / photo.h));
  const img = h('img', { src: photo.src, alt: photo.caption || 'Foto', loading: 'lazy', decoding: 'async', draggable: 'false' });
  const btn = h('button', { class: 'mphoto', type: 'button', 'aria-label': photo.caption ? `Abrir la foto: ${photo.caption}` : 'Abrir la foto', style: { 'aspect-ratio': String(ratio), width: `${Math.round(ratio >= 1 ? 280 : Math.max(210, 330 * ratio))}px` }, onClick: (e) => { e.stopPropagation(); onOpen?.(); } }, img);
  img.addEventListener('error', () => btn.replaceChildren(h('span', { class: 'mphoto-gone' }, icon('image', 24), 'Esta foto ya no está')));
  return h('div', { class: 'mphoto-wrap' }, btn, photo.caption && h('div', { class: 'mcap' }, photo.caption));
}

/** Visor a pantalla completa. `list`: [{ photo, who, at }]; se pasa de una a otra deslizando o con las flechas. */
export function openPhotoViewer(list, start) {
  let at = start;
  const stage = h('div', { class: 'pv-stage' });
  const who = h('b');
  const when = h('small');
  const cap = h('p', { class: 'pv-cap' });
  const save = h('a', { class: 'icon-btn', 'aria-label': 'Guardar la foto' }, icon('download', 24));
  const nav = (d, label, cls) => h('button', { class: `pv-nav ${cls}`, type: 'button', 'aria-label': label, onClick: () => go(d) }, icon('back', 24));
  const prev = nav(-1, 'Foto anterior', 'l');
  const next = nav(1, 'Foto siguiente', 'r');
  const paint = () => {
    const { photo, who: name, at: ts } = list[at];
    stage.replaceChildren(h('img', { src: photo.src, alt: photo.caption || 'Foto', draggable: 'false' }));
    who.textContent = name;
    when.textContent = `${dayLabel(ts)}, ${hour(ts)}`;
    cap.textContent = photo.caption;
    cap.hidden = !photo.caption;
    save.href = photo.src;
    save.download = `foto-${photo.token}.jpg`;
    prev.hidden = at === 0;
    next.hidden = at === list.length - 1;
  };
  const go = (d) => { const n = at + d; if (n < 0 || n >= list.length) return; at = n; paint(); };
  const close = () => { layer.remove(); document.removeEventListener('keydown', onKey); window.removeEventListener('hashchange', close); };
  const onKey = (e) => { if (e.key === 'Escape') close(); if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); go(e.key === 'ArrowLeft' ? -1 : 1); } };
  // Deslizar de lado cambia de foto; hacia abajo, cierra.
  let from = null;
  stage.addEventListener('pointerdown', (e) => { from = e.isPrimary ? [e.clientX, e.clientY] : null; });
  stage.addEventListener('pointerup', (e) => {
    if (!from) return;
    const dx = e.clientX - from[0];
    const dy = e.clientY - from[1];
    from = null;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) go(dx < 0 ? 1 : -1);
    else if (dy > 90) close();
  });
  const layer = h('div', { class: 'pv', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Foto' },
    h('div', { class: 'pv-top' }, h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Cerrar', onClick: close }, icon('back', 26)), h('div', { class: 'pv-who' }, who, when), save),
    stage, prev, next, cap);
  document.addEventListener('keydown', onKey);
  window.addEventListener('hashchange', close);
  (document.getElementById('app') ?? document.body).append(layer);
  paint();
  layer.querySelector('button').focus();
}

/** Cabeceras de la petición: el pie va codificado porque una cabecera no admite tildes ni emojis. */
export const photoHeaders = (caption, replyTo) => ({ ...(caption ? { 'X-Caption': encodeURIComponent(caption) } : {}), ...(replyTo ? { 'X-Reply-To': String(replyTo) } : {}) });

/** Tres fotos seguidas o más de la misma persona, sin texto ni cita, se ven juntas en una rejilla. Se mueven
 *  los propios mensajes, así que cada foto conserva su menú, sus reacciones y su sitio al saltar a ella. */
export function groupAlbums(list) {
  const bubble = (el) => (el.classList.contains('msg') ? el : el.classList.contains('gm') ? el.querySelector('.msg') : null);
  const plain = (el) => { const b = bubble(el); return b?.classList.contains('photo') && !b.querySelector('.mcap, .mquote') && !el.querySelector('.thread-preview'); };
  const close = (run) => {
    if (run.length < 3) return;
    const [first] = run;
    const mine = bubble(first).classList.contains('mine');
    const album = h('div', { class: `album ${mine ? 'mine' : 'them'}${bubble(run.at(-1)).classList.contains('more') ? ' more' : ''}` });
    const row = first.classList.contains('gm') ? h('div', { class: `gm album-row${mine ? ' mine' : ''}` }, first.querySelector(':scope > .gm-av-btn, :scope > .gm-gap'), album) : album;
    first.before(row);
    album.append(...[bubble(first).querySelector('.gm-name-btn'), ...run].filter(Boolean));
    for (const el of run) el.querySelector(':scope > .gm-gap')?.remove();
  };
  let run = [];
  for (const el of [...list.children]) {
    const follows = run.length && bubble(run.at(-1)).classList.contains('more');
    if (plain(el) && (!run.length || follows)) { run.push(el); continue; }
    close(run);
    run = plain(el) ? [el] : [];
  }
  close(run);
}
