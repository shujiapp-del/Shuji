// Archivo de historias (solo lo ves tú) y creación de destacadas, como en Instagram.
import { api, store, upload } from './core.js';
import { h, icon, navRow, shortTime, toast } from './dom.js';
import { openSheet } from './sheet.js';
import { openViewer, videoThumb } from './views-stories.js';
import { makeJpeg } from './resize.js';

// Historias con foto guardadas antes de que existieran las miniaturas: el archivo genera la que falta,
// como mucho 6 a la vez y una sola vez por historia en esta sesión (igual que las publicaciones del perfil).
const thumbBackfill = new Set();
function backfillStoryThumbs(list) {
  const todo = list.filter((s) => s.image && !s.hasThumb && !thumbBackfill.has(s.id)).slice(0, 6);
  for (const s of todo) {
    thumbBackfill.add(s.id);
    fetch(s.image, { credentials: 'include' })
      .then((r) => (r.ok ? r.blob() : null))
      .then((b) => (b ? makeJpeg(b, 480, 0.82) : null))
      .then((t) => (t ? upload('PUT', `/api/stories/${s.id}/thumb`, t) : null))
      .catch(() => {});
  }
}

export async function archiveView(root) {
  root.append(h('header', { class: 'top has-back' }, h('a', { class: 'icon-btn', href: '#/perfil', 'aria-label': 'Volver al perfil' }, icon('back')), h('h1', null, 'Archivo de historias')));
  const body = h('div', { class: 'pad' });
  root.append(body);
  let data;
  try { data = await api('GET', '/api/stories/archive'); } catch (err) { body.append(h('p', { class: 'error' }, err.message)); return; }

  let selecting = false;
  const chosen = new Set();
  const grid = h('div', { class: 'arc-grid' });
  const bar = h('div', { class: 'arc-bar' });

  const sw = h('button', { class: 'switch', type: 'button', role: 'switch', id: 'arc-on', 'aria-checked': String(data.on), 'aria-labelledby': 'arc-on-t', onClick: async () => {
    const next = sw.getAttribute('aria-checked') !== 'true';
    sw.setAttribute('aria-checked', String(next));
    try {
      await api('PUT', '/api/stories/archive/settings', { on: next });
      data.on = next;
      if (!next) data = await api('GET', '/api/stories/archive');
      toast(next ? 'Se guardarán tus historias vencidas' : 'Ya no se guardan las historias vencidas');
      paint();
    } catch (err) { sw.setAttribute('aria-checked', String(!next)); toast(err.message, true); }
  } }, h('i'));
  body.append(
    h('div', { class: 'setting' }, h('div', { class: 'body' }, h('div', { class: 'name', id: 'arc-on-t' }, 'Guardar mis historias en el archivo'), h('div', { class: 'sub wrap' }, `Solo tú las ves. Se borran a los ${data.days} días, salvo las que pongas en una destacada.`)), sw),
    bar, grid);

  const tile = (s) => {
    const picked = chosen.has(s.id);
    const canPick = s.audience !== 'close';
    return h('button', { class: `arc-tile${picked ? ' picked' : ''}`, type: 'button', 'aria-label': `Historia del ${shortTime(s.at)}${picked ? ', elegida' : ''}`, 'aria-pressed': selecting ? String(picked) : undefined, disabled: selecting && !canPick, onClick: () => {
      if (!selecting) { openViewer([{ user: store.me, stories: [s] }], 0, () => {}); return; }
      if (picked) chosen.delete(s.id); else if (chosen.size < 30) chosen.add(s.id); else toast('Máximo 30 historias por destacada', true);
      paint();
    } },
      s.image ? h('img', { src: `${s.image}?thumb=1`, alt: '', loading: 'lazy', decoding: 'async' }) : s.video ? videoThumb(s.video) : h('span', { class: `arc-bg sbg-${s.bg}` }, h('small', null, s.text)),
      h('span', { class: 'arc-date' }, shortTime(s.at)),
      s.audience === 'close' && h('span', { class: 'arc-close' }, '★'),
      selecting && h('span', { class: 'arc-check' }, picked ? '✓' : ''));
  };

  function paint() {
    bar.replaceChildren(selecting
      ? h('div', { class: 'arc-actions' },
          h('button', { class: 'btn line', type: 'button', onClick: () => { selecting = false; chosen.clear(); paint(); } }, 'Cancelar'),
          h('button', { class: 'btn primary', type: 'button', disabled: !chosen.size, onClick: () => nameSheet() }, `Siguiente (${chosen.size})`))
      : data.stories.length ? h('div', { class: 'arc-actions' }, h('button', { class: 'btn primary', type: 'button', onClick: () => { selecting = true; paint(); } }, 'Crear destacada')) : null);
    grid.replaceChildren(...(data.stories.length ? data.stories.map(tile) : [h('div', { class: 'empty' }, h('h2', null, 'Tu archivo está vacío'), h('p', null, data.on ? 'Cuando pase un día, tus historias aparecerán aquí.' : 'Activa el archivo para guardar tus historias cuando venzan.'))]));
    backfillStoryThumbs(data.stories);
  }

  function nameSheet() {
    const input = h('input', { class: 'input', maxlength: '20', placeholder: 'Nombre (por ejemplo, Verano)', 'aria-label': 'Nombre de la destacada' });
    const error = h('p', { class: 'error', role: 'alert' });
    const go = h('button', { class: 'btn primary block', type: 'button', onClick: async () => {
      const title = input.value.trim();
      if (!title) { error.textContent = 'Ponle un nombre'; return; }
      go.disabled = true;
      try {
        await api('POST', '/api/highlights', { title, stories: [...chosen] });
        close();
        toast('Destacada creada. Se verá en tu perfil');
        location.hash = '#/perfil';
      } catch (err) { error.textContent = err.message; go.disabled = false; }
    } }, 'Crear');
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') go.click(); });
    const close = openSheet(root, 'Nueva destacada', h('div', { class: 'stack anon-sheet' }, h('p', { class: 'hint' }, 'Las verá quien pueda ver cada historia. Las de mejores amigos no se pueden destacar.'), input, error, go));
    input.focus();
  }
  paint();
}

/** Fila del perfil propio hacia el archivo. */
export const archiveRow = () => navRow('archive', 'Archivo y destacadas', 'Tus historias pasadas y las que quieres conservar', '#/perfil/archivo');
