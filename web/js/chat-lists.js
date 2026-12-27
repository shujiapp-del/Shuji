// Listas de chats: «Familia», «Trabajo»… Cada una es una pestaña más en Chats, con conversaciones y grupos juntos.
import { api, bus, store } from './core.js';
import { avatar, foldText, groupIcon, h, icon, toast } from './dom.js';
import { optGroup, pageSheet } from './options.js';
import { confirmSheet, openSheet } from './sheet.js';

let lists = null; // de la cuenta en uso
let owner = null;
export const chatLists = () => (owner === store.me?.username ? lists ?? [] : []);
export async function loadLists() {
  const who = store.me.username;
  const d = await api('GET', '/api/me/lists');
  lists = d.lists;
  owner = who;
  return lists;
}
const put = (l) => { const i = lists.findIndex((x) => x.id === l.id); if (i < 0) lists.push(l); else lists[i] = l; bus.emit('lists'); };
export const inList = (l, { user, group }) => (user ? l.people.includes(user) : l.groups.includes(group));

const IDEAS = ['Familia', 'Amigos', 'Trabajo', 'Clase'];

/** Crear una lista o cambiar la que hay. `done(lista)` se llama al guardarla; con null, si se ha borrado. */
export function openListEditor(root, list, done) {
  const people = new Set(list?.people ?? []);
  const groups = new Set(list?.groups ?? []);
  const name = h('input', { type: 'text', maxlength: '24', placeholder: 'Nombre de la lista', 'aria-label': 'Nombre de la lista', value: list?.name ?? '', autocomplete: 'off', onInput: () => paint() });
  const ideas = h('div', { class: 'cl-ideas' }, ...IDEAS.filter((x) => !chatLists().some((l) => l.name === x)).map((x) => h('button', { class: 'btn soft small', type: 'button', onClick: () => { name.value = x; paint(); } }, x)));
  const save = h('button', { class: 'txt-btn go', type: 'button', onClick: async () => {
    save.disabled = true;
    try {
      const body = { name: name.value, people: [...people], groups: [...groups] };
      const r = list ? await api('PUT', `/api/me/lists/${list.id}`, body) : await api('POST', '/api/me/lists', body);
      put(r.list);
      close();
      done?.(r.list);
    } catch (err) { toast(err.message, true); save.disabled = false; }
  } }, list ? 'Guardar' : 'Crear');
  const pick = (set, key, art, title, sub) => {
    const row = h('button', { class: 'row cl-row', type: 'button', role: 'checkbox', 'aria-checked': String(set.has(key)), onClick: () => { if (set.has(key)) set.delete(key); else set.add(key); row.setAttribute('aria-checked', String(set.has(key))); paint(); } },
      art, h('div', { class: 'body' }, h('div', { class: 'name' }, title), h('div', { class: 'sub' }, sub)), h('span', { class: 'cl-ck', 'aria-hidden': 'true' }, icon('check', 16)));
    return row;
  };
  // Lo que ya está en la lista va primero.
  const first = (has) => (a, b) => Number(has(b)) - Number(has(a));
  const rows = [
    ...[...store.chats].sort(first((c) => people.has(c.user.username))).map((c) => pick(people, c.user.username, avatar(c.user, { size: 48 }), c.user.name, `@${c.user.username}`)),
    ...[...store.groups].sort(first((g) => groups.has(g.id))).map((g) => pick(groups, g.id, groupIcon(g, 48), g.name, `Grupo, ${g.members} ${g.members === 1 ? 'persona' : 'personas'}`)),
  ];
  const q = h('input', { type: 'search', placeholder: 'Buscar chats y grupos', 'aria-label': 'Buscar chats y grupos', autocomplete: 'off', onInput: () => { const t = foldText(q.value.trim()); for (const r of rows) r.hidden = !foldText(r.textContent).includes(t); } });
  const paint = () => { save.disabled = !name.value.trim(); ideas.hidden = !!list || !!name.value.trim(); };
  const close = pageSheet(root, list ? 'Editar lista' : 'Nueva lista', save, h('div', { class: 'cl' },
    h('div', { class: 'cl-name' }, name), ideas,
    rows.length ? [rows.length > 6 && h('div', { class: 'search-field' }, icon('search', 18), q), h('div', { class: 'list cl-list' }, ...rows)] : h('p', { class: 'hint' }, 'Cuando tengas chats o grupos podrás añadirlos aquí.'),
    list && h('button', { class: 'cl-del', type: 'button', onClick: () => confirmSheet(root, { title: `¿Eliminar «${list.name}»?`, text: 'Los chats no se borran: siguen en «Todos».', action: 'Eliminar', onYes: async () => {
      try { await api('DELETE', `/api/me/lists/${list.id}`); lists = lists.filter((l) => l.id !== list.id); close(); bus.emit('lists'); done?.(null); } catch (err) { toast(err.message, true); }
    } }) }, 'Eliminar lista')));
  paint();
  if (!list) setTimeout(() => name.focus(), 60);
}

/** En qué listas está un chat o un grupo. `what`: { user } o { group }. */
export async function openInLists(root, what, title) {
  if (!chatLists().length) await loadLists().catch(() => {});
  const box = h('div', { class: 'opts-menu' });
  const paint = () => box.replaceChildren(optGroup(
    ...chatLists().map((l) => h('button', { class: 'opt', type: 'button', role: 'checkbox', 'aria-checked': String(inList(l, what)), onClick: async () => {
      const key = what.user ? 'people' : 'groups';
      const id = what.user ?? what.group;
      const next = { ...l, [key]: inList(l, what) ? l[key].filter((x) => x !== id) : [...l[key], id] };
      try { put((await api('PUT', `/api/me/lists/${l.id}`, next)).list); paint(); } catch (err) { toast(err.message, true); }
    } }, icon('list', 24), h('span', { class: 'lb' }, l.name), inList(l, what) && h('span', { class: 'ck' }, icon('check', 22)))),
    h('button', { class: 'opt', type: 'button', onClick: () => { close(); openListEditor(root, null, (l) => { if (l && !inList(l, what)) openInLists(root, what, title); }); } }, icon('plus', 24), h('span', { class: 'lb' }, 'Nueva lista'))));
  paint();
  const close = openSheet(root, title, box);
}
