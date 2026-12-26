// Archivo de historias (solo lo ves tú) y destacadas: crearlas, cambiarlas y borrarlas, como en Instagram.
import { api, store, upload } from './core.js';
import { emptyArt, h, icon, shortTime, toast } from './dom.js';
import { optGroup, optRow, optSwitch, pageHead, pageSheet } from './options.js';
import { confirmSheet, openSheet } from './sheet.js';
import { makeJpeg } from './resize.js';
import { openHighlight, openViewer, videoThumb } from './views-stories.js';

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

const MAX_ITEMS = 30;
const MAX_TITLE = 20;
const picture = (s) => (s.image ? h('img', { src: `${s.image}?thumb=1`, alt: '', loading: 'lazy', decoding: 'async' }) : s.video ? videoThumb(s.video) : h('span', { class: `arc-bg sbg-${s.bg}` }, h('small', null, s.text)));

/** Crear una destacada o cambiar `hl` ({ id, title }): su nombre y qué historias lleva. La primera que se elige es la portada. */
export async function openHighlightForm(root, hl, onDone) {
  let stories;
  let chosen = [];
  try {
    ({ stories } = await api('GET', '/api/stories/archive'));
    stories = stories.filter((s) => s.audience !== 'close'); // las de mejores amigos no se pueden destacar
    if (hl) {
      const d = await api('GET', `/api/highlights/${hl.id}`);
      chosen = d.stories.map((s) => s.id);
      stories = [...d.stories, ...stories.filter((s) => !chosen.includes(s.id))];
    }
  } catch (err) { return void toast(err.message, true); }
  if (!stories.length) return void openSheet(root, 'Nueva destacada', h('div', { class: 'empty ct-empty' }, emptyArt('archive'), h('h2', null, 'Aún no hay historias'), h('p', null, 'Las destacadas se hacen con historias que ya has publicado.')));
  const name = h('input', { maxlength: String(MAX_TITLE), placeholder: 'Por ejemplo, Verano', autocomplete: 'off', value: hl?.title ?? '' });
  const error = h('p', { class: 'error', role: 'alert' });
  const grid = h('div', { class: 'arc-grid', role: 'group', 'aria-label': 'Historias' });
  const save = h('button', { class: 'txt-btn go', type: 'button', onClick: async () => {
    save.disabled = true;
    error.textContent = '';
    try {
      const body = { title: name.value.trim(), stories: chosen };
      await (hl ? api('PUT', `/api/highlights/${hl.id}`, body) : api('POST', '/api/highlights', body));
      toast(hl ? 'Destacada actualizada' : 'Destacada creada');
      close();
      onDone();
    } catch (err) { error.textContent = err.message; check(); }
  } }, hl ? 'Listo' : 'Crear');
  const check = () => { save.disabled = !name.value.trim() || !chosen.length; };
  const paint = () => {
    for (const el of grid.children) {
      const at = chosen.indexOf(Number(el.dataset.id));
      el.classList.toggle('picked', at >= 0);
      el.setAttribute('aria-pressed', String(at >= 0));
      el.querySelector('.arc-check').textContent = at >= 0 ? String(at + 1) : '';
    }
    check();
  };
  grid.append(...stories.map((s) => h('button', { class: 'arc-tile', type: 'button', 'data-id': String(s.id), 'aria-label': `Historia del ${shortTime(s.at)}`, onClick: () => {
    if (chosen.includes(s.id)) chosen = chosen.filter((x) => x !== s.id);
    else if (chosen.length < MAX_ITEMS) chosen = [...chosen, s.id];
    else return toast(`Caben ${MAX_ITEMS} historias`, true);
    paint();
  } }, picture(s), h('span', { class: 'arc-date' }, shortTime(s.at)), h('span', { class: 'arc-check', 'aria-hidden': 'true' }))));
  name.addEventListener('input', check);
  const close = pageSheet(root, hl ? 'Editar destacada' : 'Nueva destacada', save, h('div', { class: 'gm-form' }, optGroup(h('label', { class: 'opt field' }, h('span', { class: 'lb' }, 'Nombre'), name)), h('p', { class: 'opts-note' }, 'La primera que elijas será la portada.'), error, grid));
  paint();
}

/** Lo que se puede hacer con una destacada propia. */
export function openHighlightMenu(root, hl, onDone) {
  const line = (ic, label, run, danger) => h('button', { class: `opt${danger ? ' danger' : ''}`, type: 'button', onClick: () => { close(); run(); } }, icon(ic, 24), h('span', { class: 'lb' }, label));
  const close = openSheet(root, hl.title, h('div', { class: 'opts-menu' },
    optGroup(line('play', 'Ver', () => openHighlight(hl.id, onDone)), line('edit', 'Editar', () => openHighlightForm(root, hl, onDone))),
    optGroup(line('trash', 'Borrar', () => confirmSheet(root, { title: `¿Borrar «${hl.title}»?`, text: 'Las historias siguen en tu archivo.', action: 'Borrar', onYes: async () => { await api('DELETE', `/api/highlights/${hl.id}`); toast('Destacada borrada'); onDone(); } }), true))));
}

export async function archiveView(root) {
  const body = h('div', { class: 'opts-page' });
  root.append(pageHead('Archivo y destacadas', '#/perfil/ajustes'), body);
  let data;
  try { data = await api('GET', '/api/stories/archive'); } catch (err) {
    return void body.append(h('div', { class: 'empty' }, emptyArt('info'), h('h2', null, 'No se pudo cargar'), h('p', null, err.message)));
  }
  const highlights = optGroup();
  const loadHighlights = async () => {
    const list = await api('GET', `/api/users/${encodeURIComponent(store.me.username)}/highlights`).then((d) => d.highlights).catch(() => []);
    highlights.replaceChildren(...list.map((x) => optRow({ ic: 'star', label: x.title, value: `${x.count} ${x.count === 1 ? 'historia' : 'historias'}`, onClick: () => openHighlightMenu(root, x, loadHighlights) })),
      optRow({ ic: 'plus', label: 'Nueva destacada', onClick: () => openHighlightForm(root, null, loadHighlights) }));
  };
  const grid = h('div', { class: 'arc-grid' });
  const paint = () => {
    grid.replaceChildren(...(data.stories.length ? data.stories.map((s) => h('button', { class: 'arc-tile', type: 'button', 'aria-label': `Historia del ${shortTime(s.at)}`, onClick: () => openViewer([{ user: store.me, stories: [s] }], 0, () => {}) },
      picture(s), h('span', { class: 'arc-date' }, shortTime(s.at)), s.audience === 'close' && h('span', { class: 'arc-close', 'aria-label': 'Mejores amigos' }, icon('star', 16))))
      : [h('div', { class: 'empty' }, emptyArt('archive'), h('h2', null, 'Tu archivo está vacío'), h('p', null, data.on ? 'Cuando pase un día, tus historias se guardarán aquí.' : 'Actívalo arriba para guardar aquí tus historias.'))]));
    backfillStoryThumbs(data.stories);
  };
  const title = (text) => h('h2', { class: 'opts-title' }, text);
  body.append(title('Destacadas'), highlights, title('Archivo'),
    optGroup(optSwitch({ label: 'Guardar mis historias', sub: `Solo tú las ves. Se borran a los ${data.days} días, salvo las que estén en una destacada.`, get: () => data.on, set: async (on) => {
      try {
        await api('PUT', '/api/stories/archive/settings', { on });
        if (on) data.on = true; else data = await api('GET', '/api/stories/archive');
        paint();
      } catch (err) { toast(err.message, true); }
    } })), grid);
  paint();
  loadHighlights();
}
