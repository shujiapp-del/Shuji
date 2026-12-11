// Fondo de chat (estilo Discord): fondo animado del catálogo, o imagen/vídeo propio.
// Un solo componente para chats 1 a 1 y de grupo; cada pantalla solo pasa su propia ruta de la API.
import { api, upload } from './core.js';
import { cover, h, icon, toast } from './dom.js';
import { REASONS } from './safety.js';

let presetsCache = null;
async function getPresets() {
  presetsCache ??= await api('GET', '/api/bg/presets');
  return presetsCache;
}

/** Hoja pequeña genérica (igual que openSheet, pero local para no crear un ciclo de módulos). */
function openLocalSheet(root, title, content) {
  const previous = document.activeElement;
  const close = () => {
    sheet.remove();
    document.removeEventListener('keydown', onKey);
    previous?.focus?.();
  };
  const onKey = (e) => e.key === 'Escape' && close();
  const sheet = h(
    'div',
    { class: 'sheet-wrap' },
    h('div', { class: 'sheet-back', onClick: close }),
    h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': title }, h('div', { class: 'sheet-head' }, h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Cerrar', onClick: close }, icon('back')), h('h2', null, title)), content),
  );
  root.append(sheet);
  document.addEventListener('keydown', onKey);
  return close;
}

/** Capa visual detrás de los mensajes: fondo animado, imagen o vídeo. Devuelve null si es el fondo por defecto. */
export function backgroundLayer(bgView) {
  if (!bgView || bgView.kind === 'default') return null;
  if (bgView.kind === 'preset') {
    const el = h('div', { class: 'chat-bg' });
    el.append(cover({ style: bgView.preset }));
    return el;
  }
  if (bgView.kind === 'image') return h('div', { class: 'chat-bg media', style: { background: `center / cover no-repeat url("${bgView.url}")` } });
  if (bgView.kind === 'video') {
    const el = h('div', { class: 'chat-bg media' });
    const v = h('video', { src: bgView.url, autoplay: true, loop: true, muted: true, playsinline: true, 'aria-hidden': 'true' });
    v.muted = true; // el atributo no siempre basta para que el autoplay funcione
    el.append(v);
    return el;
  }
  return null;
}

/**
 * Hoja para elegir, subir, quitar o denunciar el fondo de un chat.
 * `base` es la ruta de la API sin "/background" (p. ej. `/api/chats/ana` o `/api/groups/12`).
 */
export function openBackgroundPicker(root, { title, base, canSet, onChanged }) {
  const body = h('div', { class: 'stack bgpick' });
  const error = h('p', { class: 'error', role: 'alert' });
  let current = null;
  let presets = [];
  let busy = false;
  let reportOpen = false;
  let reason = null;

  const fileImg = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/gif', class: 'sr-only', tabindex: '-1' });
  const fileVid = h('input', { type: 'file', accept: 'video/mp4,video/webm,video/quicktime', class: 'sr-only', tabindex: '-1' });

  function apply(nextBg) {
    current = nextBg;
    onChanged(current);
    paint();
  }

  async function doPreset(id) {
    if (busy) return;
    busy = true;
    error.textContent = '';
    try {
      const r = await api('PUT', `${base}/background`, { preset: id });
      apply(r.background);
      toast('Fondo cambiado');
    } catch (err) {
      error.textContent = err.message;
      paint();
    } finally {
      busy = false;
    }
  }

  async function doUpload(file, kind) {
    if (busy || !file) return;
    busy = true;
    error.textContent = '';
    paint();
    try {
      const r = await upload('POST', `${base}/background/upload?kind=${kind}`, file);
      apply(r.background);
      toast('Fondo subido');
    } catch (err) {
      error.textContent = err.message;
      paint();
    } finally {
      busy = false;
    }
  }

  async function doClear() {
    if (busy) return;
    busy = true;
    try {
      await api('DELETE', `${base}/background`);
      apply({ kind: 'default' });
      toast('Fondo quitado');
    } catch (err) {
      error.textContent = err.message;
      paint();
    } finally {
      busy = false;
    }
  }

  async function doReport(detail) {
    try {
      await api('POST', `${base}/background/report`, { reason, detail });
      toast('Gracias. Revisaremos tu denuncia.');
      reportOpen = false;
      paint();
    } catch (err) {
      error.textContent = err.message;
    }
  }

  fileImg.addEventListener('change', () => { const f = fileImg.files[0]; fileImg.value = ''; if (f) doUpload(f, 'image'); });
  fileVid.addEventListener('change', () => { const f = fileVid.files[0]; fileVid.value = ''; if (f) doUpload(f, 'video'); });

  function thumb(p) {
    const on = current?.kind === 'preset' && current.preset === p.id;
    return h('button', { class: 'thumb', type: 'button', 'aria-pressed': String(on), 'aria-label': p.label ?? p.id, disabled: busy || null, onClick: () => doPreset(p.id) },
      h('span', { class: 'disc' }, cover({ style: p.id })),
      h('small', null, p.label ?? p.id));
  }

  function reportBox() {
    const detail = h('textarea', { class: 'input', rows: '3', maxlength: '300', placeholder: 'Cuéntanos qué pasó (opcional)', 'aria-label': 'Detalles' });
    const send = h('button', { class: 'btn primary block', type: 'button', disabled: true, onClick: () => doReport(detail.value) }, 'Enviar denuncia');
    const chips = h('div', { class: 'chips', role: 'group', 'aria-label': 'Motivo' },
      ...REASONS.map(([id, label]) => h('button', { class: 'chip', type: 'button', 'aria-pressed': String(reason === id), onClick: (e) => {
        reason = id;
        send.disabled = false;
        for (const b of chips.children) b.setAttribute('aria-pressed', String(b === e.currentTarget));
      } }, label)));
    return h('div', { class: 'stack' }, h('div', { class: 'section-label tight' }, 'Motivo'), chips, detail, send);
  }

  function paint() {
    const children = [];
    if (!canSet) {
      children.push(h('p', { class: 'hint' }, 'Solo quien tiene permiso puede cambiar este fondo.'));
      if (current && current.kind !== 'default') {
        children.push(
          reportOpen
            ? reportBox()
            : h('button', { class: 'btn line block', type: 'button', onClick: () => { reportOpen = true; paint(); } }, icon('flag', 18), 'Denunciar este fondo'),
        );
      }
    } else {
      children.push(
        h('div', { class: 'section-label tight' }, 'Fondos animados'),
        h('div', { class: 'thumbs' }, ...presets.map(thumb)),
        h('div', { class: 'section-label tight' }, 'Tu propia imagen o vídeo'),
        h('p', { class: 'hint' }, 'Que se vea bien y respete las normas: nada de violencia, desnudos ni odio. Se puede denunciar un fondo como cualquier otro contenido.'),
        h('div', { class: 'actions two' },
          h('button', { class: 'btn line', type: 'button', disabled: busy, onClick: () => fileImg.click() }, icon('image', 18), 'Imagen'),
          h('button', { class: 'btn line', type: 'button', disabled: busy, onClick: () => fileVid.click() }, icon('play', 18), 'Vídeo')),
        current && current.kind !== 'default' && h('button', { class: 'btn danger block', type: 'button', disabled: busy, onClick: doClear }, icon('trash', 18), 'Quitar fondo'),
        error,
        fileImg, fileVid,
      );
    }
    body.replaceChildren(...children);
  }

  paint();
  (async () => {
    try {
      const [p, g] = await Promise.all([getPresets(), api('GET', `${base}/background`)]);
      presets = p.presets;
      current = g.background;
      paint();
    } catch (err) {
      toast(err.message, true);
    }
  })();

  return openLocalSheet(root, title, body);
}
