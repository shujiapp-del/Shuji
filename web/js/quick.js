// Ir a cualquier sitio sin ratón: Ctrl+K (⌘K en Mac) abre un buscador de chats, grupos, personas y pantallas, y
// Alt+flechas pasa al chat o grupo de al lado, como en Discord o Slack.
import { api, store } from './core.js';
import { avatar, foldText, groupIcon, h, icon } from './dom.js';
import { pushLayer } from './layers.js';

const PLACES = [
  ['Inicio', 'home', '#/inicio'], ['Chats', 'chat', '#/'], ['Grupos', 'group', '#/grupos'], ['Buscar', 'search', '#/buscar'], ['Actividad', 'bell', '#/actividad'],
  ['Nueva publicación', 'plus', '#/crear'], ['Mi perfil', 'user', '#/perfil'], ['Guardado', 'bookmark', '#/perfil/guardado'], ['Logros', 'award', '#/perfil/logros'], ['Comunidades', 'compass', '#/comunidades'],
  ['Ajustes', 'gear', '#/perfil/ajustes'], ['Aspecto', 'theme', '#/perfil/tema'], ['Avisos', 'bell', '#/perfil/avisos'], ['Privacidad', 'lock', '#/perfil/privacidad'], ['Contraseña y seguridad', 'key', '#/perfil/seguridad'],
];
const chatHref = (u) => `#/chat/${encodeURIComponent(u.username)}`;
const person = (u, unread) => ({ name: u.name, sub: `@${u.username}`, art: avatar(u, { size: 36 }), href: chatHref(u), unread });

let open = null;
function openQuick(root) {
  if (open) return void open();
  const input = h('input', { type: 'text', placeholder: 'Ir a un chat, un grupo o una pantalla', 'aria-label': 'Ir a', autocomplete: 'off', spellcheck: 'false', role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'qk-list' });
  const list = h('div', { class: 'qk-list', id: 'qk-list', role: 'listbox' });
  const wrap = h('div', { class: 'qk', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Ir a' }, h('div', { class: 'qk-back', onClick: () => close() }), h('div', { class: 'qk-box' }, h('div', { class: 'qk-in' }, icon('search', 20), input, h('kbd', null, 'Esc')), list));
  const back = document.activeElement;
  const free = pushLayer(wrap, () => close());
  let at = 0;
  let turn = 0;
  const close = () => { free(); wrap.remove(); open = null; back?.focus?.({ preventScroll: true }); };
  open = close;

  const go = (href) => { close(); location.hash = href; };
  const mark = (i) => {
    const rows = [...list.querySelectorAll('.qk-row')];
    if (!rows.length) return;
    at = (i + rows.length) % rows.length;
    rows.forEach((r, k) => r.setAttribute('aria-selected', String(k === at)));
    rows[at].scrollIntoView({ block: 'nearest' });
  };
  const paint = (parts) => {
    const rows = parts.filter(([, items]) => items.length).flatMap(([title, items]) => [h('h3', null, title), ...items.map((x) => h('button', { class: 'qk-row', type: 'button', role: 'option', onClick: () => go(x.href) }, x.art, h('span', null, x.name, x.sub && h('small', null, x.sub)), x.unread > 0 && h('i', null, x.unread > 99 ? '99+' : String(x.unread))))]);
    list.replaceChildren(...(rows.length ? rows : [h('p', { class: 'qk-none' }, 'Nada con ese nombre')]));
    mark(0);
  };
  const run = async () => {
    const q = foldText(input.value.trim().replace(/^[@#]/, ''));
    const mine = ++turn;
    const has = (...t) => !q || t.some((x) => foldText(x ?? '').includes(q));
    const chats = store.chats.filter((c) => has(c.user.name, c.user.username)).slice(0, q ? 6 : 5).map((c) => person(c.user, c.unread));
    const groups = store.groups.filter((g) => has(g.name)).slice(0, q ? 6 : 4).map((g) => ({ name: g.name, sub: `${g.members} ${g.members === 1 ? 'persona' : 'personas'}`, art: groupIcon(g, 36), href: `#/grupo/${g.id}`, unread: g.unread }));
    const places = PLACES.filter(([n]) => has(n)).slice(0, q ? 6 : 5).map(([name, ic, href]) => ({ name, art: h('span', { class: 'qk-ic' }, icon(ic, 20)), href }));
    const parts = [['Chats', chats], ['Grupos', groups], ['Pantallas', places]];
    paint(parts);
    if (q.length < 2) return;
    const { users = [] } = await api('GET', `/api/users?q=${encodeURIComponent(q)}`).catch(() => ({}));
    if (mine !== turn || open !== close) return;
    const known = new Set(store.chats.map((c) => c.user.username));
    const rest = users.filter((u) => !known.has(u.username)).slice(0, 5).map((u) => person(u));
    if (!rest.length) return;
    const keep = at;
    paint([...parts, ['Personas', rest]]);
    mark(keep);
  };
  input.addEventListener('input', run);
  input.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); mark(at + (e.key === 'ArrowDown' ? 1 : -1)); }
    if (e.key === 'Enter') { e.preventDefault(); list.querySelectorAll('.qk-row')[at]?.click(); }
  });
  root.append(wrap);
  run();
  input.focus();
}

/** Pasa a la conversación de arriba o de abajo en la lista en la que se está. */
function step(dir) {
  const group = location.hash.startsWith('#/grupo');
  const all = group ? store.groups.map((g) => `#/grupo/${g.id}`) : store.chats.filter((c) => !c.prefs?.archived).map((c) => chatHref(c.user));
  if (!all.length) return;
  const i = all.indexOf(location.hash);
  location.hash = all[i < 0 ? 0 : (i + dir + all.length) % all.length];
}

export function watchKeys(root) {
  document.addEventListener('keydown', (e) => {
    if (!store.me || e.isComposing) return;
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') { e.preventDefault(); openQuick(root); return; }
    if (e.altKey && !e.ctrlKey && !e.metaKey && (e.key === 'ArrowDown' || e.key === 'ArrowUp') && !open && !document.querySelector('.sheet-wrap')) { e.preventDefault(); step(e.key === 'ArrowDown' ? 1 : -1); }
  });
}
export { openQuick };
