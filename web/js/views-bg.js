// Fondo de chat (estilo Discord): fondo animado del catálogo, o imagen/vídeo propio.
// Un solo componente para chats 1 a 1 y de grupo; cada pantalla solo pasa su propia ruta de la API.
import { api, upload } from './core.js';
import { cover, h, icon, toast } from './dom.js';
import { optGroup } from './options.js';
import { REASONS } from './safety.js';
import { openSheet } from './sheet.js';

let presetsCache = null;
async function getPresets() {
  presetsCache ??= await api('GET', '/api/bg/presets');
  return presetsCache;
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
    } finally {
      busy = false;
      paint(); // sin esto se quedaba todo apagado después de elegir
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
    } finally {
      busy = false;
      paint();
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
    } finally {
      busy = false;
      paint();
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

  const tile = (label, on, art, run) => h('button', { class: 'bg-tile', type: 'button', 'aria-pressed': String(on), 'aria-label': label, disabled: busy || null, onClick: run }, h('span', { class: 'bg-art' }, art, on && h('i', { 'aria-hidden': 'true' }, icon('check', 18))), h('small', null, label));
  const upl = (ic, label, input) => h('button', { class: 'opt', type: 'button', disabled: busy, onClick: () => input.click() }, icon(ic, 24), h('span', { class: 'lb' }, label));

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
      const plain = !current || current.kind === 'default';
      children.push(
        optGroup(upl('image', 'Elegir una foto', fileImg), upl('video', 'Elegir un vídeo', fileVid)),
        h('div', { class: 'bg-grid' },
          tile('Sin fondo', plain, null, () => !plain && doClear()),
          ...presets.map((p) => tile(p.label ?? p.id, current?.kind === 'preset' && current.preset === p.id, cover({ style: p.id }), () => doPreset(p.id)))),
        h('p', { class: 'hint' }, 'Lo veis todos en la conversación. Nada de violencia, desnudos ni odio.'),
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

  return openSheet(root, title, body);
}
