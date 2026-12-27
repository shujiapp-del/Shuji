// Un grupo en una lista: el icono, el último mensaje y lo que falta por leer. La usan Grupos y las listas de Chats.
import { typingIn } from './core.js';
import { draftOf } from './drafts.js';
import { deletedLabel, groupIcon, h, icon, shortTime, verifiedMark } from './dom.js';
import { previewEl } from './msg-kinds.js';

export function groupRow(g) {
  const draft = draftOf(`g:${g.id}`);
  const who = typingIn(`g:${g.id}`);
  const last = who ? h('span', { class: 'typing-sub' }, `${who} está escribiendo…`) : draft ? [h('span', { class: 'draft' }, 'Borrador: '), draft] : g.last ? (g.last.deleted ? deletedLabel(g.last.deletedBy) : [`${g.last.mine ? 'Tú' : g.last.who}: `, ...previewEl(g.last.body)]) : 'Aún no hay mensajes';
  const mark = (ic, label) => h('span', { class: 'pin-mark', title: label, 'aria-label': label }, icon(ic, 15));
  return h('a', { class: `row chat-row${g.unread > 0 ? ' unread' : ''}`, href: `#/grupo/${g.id}`, style: { '--g': g.color } },
    groupIcon(g, 52),
    h('div', { class: 'body' }, h('div', { class: 'name' }, g.name, verifiedMark(g)), h('div', { class: `sub${g.unread ? ' strong' : ''}` }, last)),
    h('div', { class: 'meta' },
      h('span', { class: 'time-line' }, g.inCall > 0 && h('span', { class: 'in-call', role: 'img', 'aria-label': `Llamada en curso, ${g.inCall} dentro` }, icon('phone', 15), String(g.inCall)), g.muted && mark('bell-off', 'Silenciado'), g.last && h('span', null, shortTime(g.last.at))),
      g.unread > 0 && h('span', { class: 'badge', 'aria-label': `${g.unread} sin leer` }, g.unread > 99 ? '99+' : g.unread)));
}
