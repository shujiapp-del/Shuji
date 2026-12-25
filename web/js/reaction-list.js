// Lista de quién reaccionó a un mensaje (26-dic), compartida por el chat 1 a 1 y los grupos.
// Arriba, un filtro por emoji (o sticker); abajo, las personas, con su avatar y un "Tú" en las propias.
import { avatar, h, toast } from './dom.js';
import { reactionThumb } from './decor.js';
import { openSheet } from './sheet.js';

/**
 * @param {HTMLElement} root  contenedor donde se abre la hoja
 * @param {() => Promise<{reactions: {emoji: string, users: {username, name, photo, mine}[]}[]}>} load
 *        pide las reacciones del mensaje al servidor
 * @param {object[]} stickers  catálogo de stickers, para pintar las reacciones que son stickers
 */
export async function openReactionSheet(root, load, stickers = []) {
  const filters = h('div', { class: 'react-filters', role: 'tablist', 'aria-label': 'Filtrar por emoji' });
  const list = h('div', { class: 'react-list' }, h('p', { class: 'hint' }, 'Cargando…'));
  const closeSheet = openSheet(root, 'Reacciones', h('div', { class: 'stack' }, filters, list));
  let groups;
  try {
    ({ reactions: groups } = await load());
  } catch (err) {
    closeSheet();
    toast(err.message, true);
    return;
  }
  const everyone = groups.flatMap((g) => g.users.map((u) => ({ ...u, emoji: g.emoji })));
  const show = (key) => {
    const rows = key === 'all' ? everyone : everyone.filter((u) => u.emoji === key);
    [...filters.children].forEach((b) => b.setAttribute('aria-selected', String(b.dataset.key === key)));
    list.replaceChildren(...rows.map((u) => h('div', { class: 'react-row' },
      avatar(u, { size: 40 }),
      h('div', { class: 'react-who' }, h('b', null, u.mine ? 'Tú' : u.name), h('span', null, `@${u.username}`)),
      h('span', { class: 'react-emoji' }, reactionThumb(u.emoji, stickers) ?? u.emoji))));
  };
  const pill = (key, label, count) => h('button', { class: 'react-filter', type: 'button', role: 'tab', 'data-key': key, onClick: () => show(key) },
    label, h('b', null, String(count)));
  filters.replaceChildren(pill('all', 'Todas', everyone.length), ...groups.map((g) => pill(g.emoji, reactionThumb(g.emoji, stickers) ?? g.emoji, g.users.length)));
  show('all');
}
