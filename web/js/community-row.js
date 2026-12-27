// Una comunidad en una lista, con su botón para entrar. La usan Buscar y Grupos cuando está vacío.
import { api, refreshGroups } from './core.js';
import { groupIcon, h, sponsoredPill, toast, verifiedMark } from './dom.js';

export function communityRow(g) {
  const joinBtn = h('button', { class: 'btn small follow', type: 'button', disabled: g.full ? true : null }, g.full ? 'Lleno' : 'Unirme');
  joinBtn.addEventListener('click', async () => {
    joinBtn.disabled = true;
    try {
      const res = await api('POST', `/api/groups/discover/${g.id}/join`);
      await refreshGroups().catch(() => {});
      location.hash = `#/grupo/${res.group.id}`;
      toast(`Te uniste a ${g.name}`);
    } catch (err) {
      toast(err.message, true);
      joinBtn.disabled = Boolean(g.full);
    }
  });
  return h('div', { class: 'row gres' }, groupIcon(g, 52),
    h('div', { class: 'body' }, h('div', { class: 'name' }, h('span', { class: 'gname' }, g.name), verifiedMark(g)), h('div', { class: 'sub' }, sponsoredPill(g), ` ${g.members} personas${g.description ? ` · ${g.description}` : ''}`)),
    joinBtn);
}

/** Las primeras comunidades abiertas, con su título; no pinta nada si no hay. */
export function communityPeek(max = 4) {
  const box = h('section', { class: 'cpeek', hidden: true });
  api('GET', '/api/groups/discover').then(({ groups }) => {
    if (!groups.length) return;
    box.append(h('div', { class: 'list-title-row' }, h('h2', { class: 'list-title' }, 'Comunidades'), groups.length > max && h('a', { class: 'text-btn', href: '#/comunidades' }, 'Ver todas')), ...groups.slice(0, max).map(communityRow));
    box.hidden = false;
  }).catch(() => {});
  return box;
}
