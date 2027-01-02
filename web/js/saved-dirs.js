// Colecciones de «Guardados» (2-ene), como en Instagram: el servidor ya las tenía (carpetas con nombre) pero no había
// forma de usarlas. Al guardar, el aviso ofrece «Guardar en…»; en Guardados, una fila de carpetas encima de la
// cuadrícula: «Todo» (lo guardado en cualquier sitio), «Sin carpeta» y cada colección, con «+» para crear otra.
import { api } from './core.js';
import { h, icon, toast } from './dom.js';
import { optGroup } from './options.js';
import { confirmSheet, openSheet } from './sheet.js';

const loadDirs = () => api('GET', '/api/collections').then((d) => d.collections ?? []).catch(() => []);

/** Pide un nombre (crear o renombrar). `done(name)` recibe el nombre limpio. */
function askName(root, title, value, action, done) {
  const input = h('input', { class: 'input', maxlength: '40', value: value ?? '', placeholder: 'Por ejemplo: Recetas', 'aria-label': 'Nombre de la colección', autocomplete: 'off', enterkeyhint: 'done' });
  const go = h('button', { class: 'btn primary block', type: 'button', disabled: !value }, action);
  input.addEventListener('input', () => { go.disabled = !input.value.trim(); });
  const run = async () => {
    const name = input.value.trim();
    if (!name) return;
    go.disabled = true;
    try { await done(name); close(); } catch (e) { toast(e.message, true); go.disabled = false; }
  };
  go.addEventListener('click', run);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); run(); } });
  const close = openSheet(root, title, h('div', { class: 'stack' }, input, go));
  setTimeout(() => input.focus(), 60);
}

/** Hoja «Guardar en…»: sin carpeta o una colección (la actual con ✓), y crear una nueva ahí mismo. */
export async function openSaveTo(root, post, onSaved = () => {}) {
  const dirs = await loadDirs();
  const save = async (collectionId, name) => {
    await api('POST', `/api/posts/${post.id}/save`, { on: true, collectionId });
    post.savedCollectionId = collectionId;
    onSaved();
    toast(name ? `Guardado en ${name}` : 'Guardado sin carpeta');
  };
  const row = (ic, label, run, on) => h('button', { class: 'opt', type: 'button', onClick: async () => { close(); try { await run(); } catch (e) { toast(e.message, true); } } },
    icon(on ? 'check' : ic, 24), h('span', { class: 'lb' }, label));
  const close = openSheet(root, 'Guardar en…', h('div', { class: 'opts-menu' },
    optGroup(
      row('bookmark', 'Sin carpeta', () => save(null, ''), post.savedCollectionId == null),
      ...dirs.map((d) => row('folder', d.name, () => save(d.id, d.name), post.savedCollectionId === d.id))),
    optGroup(row('plus', 'Nueva colección', () => askName(root, 'Nueva colección', '', 'Crear y guardar', async (name) => {
      const { collection } = await api('POST', '/api/collections', { name });
      await save(collection.id, collection.name);
    })))));
}

/** Fila de carpetas encima de la cuadrícula de Guardados. `onPick(id)` con 'all', 'none' o el id de la colección. */
export function savedDirs(root, onPick) {
  let sel = 'all';
  const el = h('div', { class: 'chat-segments savedirs', role: 'group', 'aria-label': 'Colecciones', hidden: true });
  // Tocar la colección ya elegida abre su menú (cambiar nombre, borrar), como las listas de Mensajes.
  const chip = (id, label, name = label) => h('button', { type: 'button', 'aria-pressed': String(sel === id), onClick: () => {
    if (sel === id && typeof id === 'number') return manage(id, name);
    sel = id; paint(); onPick(id);
  } }, label);
  let dirs = [];
  const manage = (id, name) => {
    const rename = () => askName(root, 'Cambiar nombre', name, 'Guardar', async (n) => {
      await api('PATCH', `/api/collections/${id}`, { name: n });
      await refresh();
    });
    const remove = () => confirmSheet(root, {
      title: `¿Borrar «${name}»?`,
      text: 'Lo que tenga no se pierde: vuelve a Guardados, sin carpeta.',
      action: 'Borrar',
      onYes: async () => { await api('DELETE', `/api/collections/${id}`); sel = 'all'; await refresh(); onPick('all'); },
    });
    const opt = (ic, label, run, danger = false) => h('button', { class: `opt${danger ? ' danger' : ''}`, type: 'button', onClick: () => { close(); run(); } }, icon(ic, 24), h('span', { class: 'lb' }, label));
    const close = openSheet(root, name, h('div', { class: 'opts-menu' }, optGroup(opt('edit', 'Cambiar nombre', rename)), optGroup(opt('trash', 'Borrar colección', remove, true))));
  };
  const paint = () => el.replaceChildren(
    chip('all', 'Todo'),
    ...(dirs.length ? [chip('none', 'Sin carpeta')] : []),
    ...dirs.map((d) => chip(d.id, d.count ? `${d.name} · ${d.count}` : d.name, d.name)),
    h('button', { class: 'seg-add', type: 'button', 'aria-label': 'Nueva colección', onClick: () => askName(root, 'Nueva colección', '', 'Crear', async (name) => {
      const { collection } = await api('POST', '/api/collections', { name });
      sel = collection.id; await refresh(); onPick(sel);
    }) }, icon('plus', 18)));
  async function refresh() { dirs = await loadDirs(); paint(); }
  return { el, refresh, selected: () => sel };
}
