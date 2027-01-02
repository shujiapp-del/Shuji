// Un grupo en una lista: el icono, el último mensaje y lo que falta por leer. La usan Grupos y las listas de Chats.
import { typingIn } from './core.js';
import { draftOf } from './drafts.js';
import { deletedLabel, groupIcon, h, icon, shortTime, verifiedMark } from './dom.js';
import { previewEl } from './msg-kinds.js';

export function groupRow(g) {
  const draft = draftOf(`g:${g.id}`);
  const who = typingIn(`g:${g.id}`);
  const last = who ? h('span', { class: 'typing-sub' }, `${who} está escribiendo…`) : draft ? [h('span', { class: 'draft' }, 'Borrador: '), draft] : g.last ? (g.last.deleted ? deletedLabel(g.last.deletedBy) : [`${g.last.mine ? 'Tú' : g.last.who}: `, ...previewEl(g.last.body)]) : 'Aún no hay mensajes';
  const mark = (ic, label) => h('span', { class: 'pin-mark', title: label, 'aria-label': label }, icon(ic, 14));
  // Igual que las personas en Chats (29-dic): la hora cierra la segunda línea y la derecha queda para
  // lo que pide atención: la llamada en curso y el contador rojo.
  const when = !who && !draft && g.last && h('span', { class: 'sub-time' }, ` · ${shortTime(g.last.at)}`);
  return h('a', { class: `row chat-row inline-time${g.unread > 0 ? ' unread' : ''}`, href: `#/grupo/${g.id}`, style: { '--g': g.color }, 'data-group': '1' }, // el contador, en el color del grupo (look.css)
    groupIcon(g, 56), // la misma medida que las personas en Chats
    h('div', { class: 'body' },
      h('div', { class: 'name with-marks' }, h('span', { class: 'nm-text' }, g.name), verifiedMark(g), g.muted && mark('bell-off', 'Silenciado')),
      h('div', { class: `sub${g.unread ? ' strong' : ''}` }, h('span', { class: 'sub-text' }, last), when)),
    (g.inCall > 0 || g.unread > 0) && h('div', { class: 'meta' },
      g.inCall > 0 && h('span', { class: 'time-line' }, h('span', { class: 'in-call', role: 'img', 'aria-label': `Llamada en curso, ${g.inCall} dentro` }, icon('phone', 15), String(g.inCall))),
      g.unread > 0 && h('span', { class: 'badge', 'aria-label': `${g.unread} sin leer` }, g.unread > 99 ? '99+' : g.unread)));
}
