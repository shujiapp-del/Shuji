// Elegir a una persona: primero la gente con quien hablas y, al escribir, cualquiera.
import { api, store } from './core.js';
import { avatar, emptyArt, h, icon, nameWithMarks, toast } from './dom.js';
import { optRow } from './options.js';
import { openSheet } from './sheet.js';

/** Avisa si esa persona no deja que la etiqueten; si no se puede saber, se sigue adelante y decide el servidor. */
export const canTag = async (u) => {
  const r = await api('GET', `/api/users/${encodeURIComponent(u.username)}/taggable`).catch(() => ({ ok: true }));
  if (!r.ok) toast(`${u.name} no deja que le etiqueten`, true);
  return r.ok;
};

/** `skip`: usuarios que no deben salir. `onPick(user)` se llama al tocar a alguien. */
export function openTagPeople(root, skip, onPick, title = 'Etiquetar a alguien', withMe = false) {
  const out = new Set([...(withMe ? [] : [store.me.username]), ...skip]);
  const list = h('div', { class: 'ct-list' });
  const q = h('input', { type: 'search', placeholder: 'Buscar por nombre o usuario', 'aria-label': 'Buscar persona', autocomplete: 'off', autocapitalize: 'none' });
  const row = (u) => h('div', { class: 'ct-row' }, h('button', { type: 'button', onClick: () => { close(); onPick(u); } }, avatar(u, { size: 44 }), h('span', { class: 'ct-t' }, h('b', { class: 'with-marks' }, ...nameWithMarks(u.name, u)), h('span', { class: 'ct-body' }, `@${u.username}`))));
  const note = (art, title2, text) => h('div', { class: 'empty ct-empty' }, emptyArt(art), h('h2', null, title2), text && h('p', null, text));
  let seq = 0;
  let timer = 0;
  const paint = async () => {
    const t = q.value.trim().toLowerCase().replace(/^@/, '');
    const mine = store.chats.map((c) => c.user).filter((u) => !out.has(u.username) && (!t || u.username.includes(t) || u.name.toLowerCase().includes(t)));
    const my = ++seq;
    if (t.length < 2) return void list.replaceChildren(...(mine.length ? mine.map(row) : [note('search', 'Busca a alguien', 'Escribe su nombre o su usuario.')]));
    if (mine.length) list.replaceChildren(...mine.map(row));
    try {
      const { users } = await api('GET', `/api/users?q=${encodeURIComponent(t)}`);
      if (my !== seq) return;
      const seen = new Set(mine.map((u) => u.username));
      const all = [...mine, ...users.filter((u) => !seen.has(u.username) && !out.has(u.username))];
      list.replaceChildren(...(all.length ? all.map(row) : [note('search', `Nadie con «${q.value.trim()}»`)]));
    } catch { /* se queda lo que ya había */ }
  };
  q.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(paint, 200); });
  const close = openSheet(root, title, h('div', { class: 'ct-tall' }, h('div', { class: 'search-field' }, icon('search', 18), q), list));
  paint();
  setTimeout(() => q.focus(), 60);
}

/** Filas con las personas elegidas y la opción de añadir a otra. `names()` da sus usuarios. */
export function tagRows(root, initial = [], { ic = 'user-plus', label = 'Etiquetar a alguien', max = 20 } = {}) {
  let people = [...initial];
  const el = h('div', { class: 'tag-rows' });
  const paint = () => el.replaceChildren(
    ...(people.length < max ? [optRow({ ic, label, onClick: () => openTagPeople(root, people.map((u) => u.username), async (u) => { if (await canTag(u)) { people = [...people, u]; paint(); } }, label) })] : []),
    ...people.map((u) => h('div', { class: 'opt' }, avatar(u, { size: 32 }), h('span', { class: 'tx' }, u.name), h('button', { class: 'icon-btn', type: 'button', 'aria-label': `Quitar a ${u.name}`, onClick: () => { people = people.filter((x) => x !== u); paint(); } }, icon('close', 20)))));
  paint();
  return { el, list: () => people, names: () => people.map((u) => u.username), set: (list) => { people = [...list]; paint(); } };
}
