// El menú de un mensaje y sus gestos, iguales en los chats y en los grupos: reacciones encima de la burbuja y
// acciones debajo, con el mensaje a la vista entre las dos, como en WhatsApp.
import { h, icon, onHold } from './dom.js';
import { pushLayer } from './layers.js';
import { swipeToReply } from './msg-motion.js';
import { optGroup } from './options.js';
import { openSheet } from './sheet.js';

/** Las seis de un toque: las mismas que acepta el servidor (MSG_REACTIONS en server/app.ts). */
export const MSG_REACTIONS = ['❤️', '😂', '😮', '😢', '🔥', '👍'];
const PAD = 12;
const GAP = 8;

/** `el`: la burbuja. `react`: { current, pick(emoji), more() } o null. `actions`: [{ ic, label, run, danger }], lo vacío se salta. */
export function openMessageMenu(root, el, { mine, react, actions }) {
  const previous = document.activeElement;
  const close = () => { free(); wrap.remove(); previous?.focus?.({ preventScroll: true }); };
  const run = (fn) => () => { close(); fn(); };
  const bar = react && h('div', { class: 'mmenu-bar', role: 'group', 'aria-label': 'Reaccionar' },
    ...MSG_REACTIONS.map((e) => h('button', { type: 'button', class: e === react.current ? 'on' : null, 'aria-label': e === react.current ? `Quitar ${e}` : `Reaccionar ${e}`, 'aria-pressed': String(e === react.current), onClick: run(() => react.pick(e)) }, e)),
    h('button', { type: 'button', class: 'mmenu-more', 'aria-label': 'Reaccionar con un sticker', onClick: run(react.more) }, icon('plus', 22)));
  // Lo de todos los días, de un toque y en fila; el resto, debajo y agrupado.
  const all = actions.filter(Boolean);
  const top = all.filter((a) => a.top);
  const list = h('div', { class: 'mmenu-list' }, top.length > 0 && h('div', { class: 'mmenu-top' }, ...top.map((a) => h('button', { type: 'button', onClick: run(a.run) }, icon(a.ic, 22), h('span', null, a.label)))), ...all.filter((a) => !a.top).map((a) => h('button', { class: a.danger ? 'danger' : null, type: 'button', onClick: run(a.run) }, h('span', null, a.label), icon(a.ic, 22))));

  // El mensaje elegido se queda nítido entre las dos: una copia que se mueve lo justo para que quepa todo.
  const copy = el.cloneNode(true);
  copy.classList.remove('new', 'flash', 'swiping', 'swipe-armed', 'swipe-back');
  copy.querySelector('.mhover')?.remove();
  copy.removeAttribute('data-id');
  const focus = h('div', { class: `mmenu-focus${el.closest('.gm') ? ' gm' : ''}${el.closest('.album') ? ' cell' : ''}`, 'aria-hidden': 'true', inert: true }, copy);
  const wrap = h('div', { class: `mmenu-wrap ${mine ? 'mine' : 'them'}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Opciones del mensaje' }, h('div', { class: 'mmenu-back', onClick: close }), focus, bar, list);
  root.append(wrap);
  const free = pushLayer(wrap, close);

  const desk = matchMedia('(min-width: 900px) and (hover: hover)').matches; // con ratón, el mensaje se queda donde está y el menú se pone al lado
  if (desk) { wrap.classList.add('desk'); focus.remove(); }
  const box = root.getBoundingClientRect();
  const r = el.getBoundingClientRect();
  const barH = bar ? bar.offsetHeight + GAP : 0;
  const listH = Math.min(list.offsetHeight, box.height - PAD * 2 - barH - GAP - 72);
  const msgH = Math.min(r.height, box.height - PAD * 2 - barH - listH - GAP);
  const from = r.top - box.top;
  const tail = el.querySelector(':scope > .mreacts') ? 20 : 0; // las reacciones cuelgan por debajo de la burbuja
  const y = Math.max(PAD + barH, Math.min(from, box.height - PAD - listH - GAP - tail - msgH));
  const side = (node) => { node.style.left = `${Math.max(PAD, Math.min(mine ? r.right - box.left - node.offsetWidth : r.left - box.left, box.width - node.offsetWidth - PAD))}px`; };
  Object.assign(focus.style, { top: `${y}px`, left: `${r.left - box.left}px`, width: `${r.width}px` });
  focus.style.setProperty('--ar', r.width / r.height);
  if (msgH < r.height) { focus.style.height = `${msgH}px`; focus.classList.add('cut'); }
  if (!desk && Math.abs(from - y) > 1 && !matchMedia('(prefers-reduced-motion: reduce)').matches) focus.animate([{ transform: `translateY(${from - y}px)` }, { transform: 'none' }], { duration: 220, easing: 'cubic-bezier(.2, .9, .3, 1)' });
  const listTop = desk ? Math.min(Math.max(PAD + barH, from + r.height + GAP), box.height - PAD - listH) : y + msgH + GAP + tail;
  list.style.top = `${listTop}px`;
  list.style.maxHeight = `${listH}px`;
  side(list);
  // sin sitio debajo, al costado del mensaje en vez de encima de él
  const left = mine ? r.left - box.left - list.offsetWidth - GAP : r.right - box.left + GAP;
  const beside = desk && listTop < from + r.height && left >= PAD && left + list.offsetWidth + PAD <= box.width;
  if (beside) list.style.left = `${left}px`;
  if (bar) { bar.style.top = `${desk ? Math.max(PAD, (beside ? from : Math.min(from, listTop)) - barH) : y - barH}px`; side(bar); }
  wrap.querySelector('button')?.focus({ preventScroll: true });
}

/** Gestos de una burbuja: mantener pulsado (o botón derecho) abre el menú, deslizar responde, dos toques dan ❤️. */
export function wireMessage(el, { menu, canReply = () => true, reply, love }) {
  const cancelSwipe = swipeToReply(el, () => h('span', { class: 'swipe-ic', 'aria-hidden': 'true' }, icon('reply', 15)), canReply, reply);
  onHold(el, () => { cancelSwipe(); menu(); });
  el.addEventListener('dblclick', (e) => {
    if (e.target.closest('button, a, .voice-note')) return;
    window.getSelection?.()?.removeAllRanges();
    love();
  });
}

/** Con ratón: reaccionar, responder y el resto, al lado de la burbuja. */
export const messageHover = ({ menu, reply }) => {
  const b = (ic, label, fn) => fn && h('button', { type: 'button', 'aria-label': label, title: label, onClick: (e) => { e.stopPropagation(); fn(); } }, icon(ic, 18));
  return h('div', { class: 'mhover' }, b('smile', 'Reaccionar', reply && menu), b('reply', 'Responder', reply), b('more', 'Más opciones', menu));
};

/** Eliminar uno o varios mensajes: para todos solo si se puede. `erase('me' | 'all')` lo hace; la hoja se cierra si sale bien. */
export function openErase(root, { count, all, erase, note }) {
  const row = (scope, label) => h('button', { class: 'opt danger', type: 'button', onClick: async (e) => {
    e.currentTarget.disabled = true;
    if (await erase(scope)) close(); else e.target.closest('button').disabled = false;
  } }, h('span', { class: 'lb' }, label));
  const close = openSheet(root, count === 1 ? '¿Eliminar el mensaje?' : `¿Eliminar ${count} mensajes?`, h('div', { class: 'opts-menu' },
    optGroup(...[all && row('all', 'Eliminar para todos'), row('me', 'Eliminar para mí')].filter(Boolean)),
    h('p', { class: 'opts-note' }, note)));
}
