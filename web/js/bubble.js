// Las piezas de un mensaje que comparten el chat individual, los grupos y los hilos (ver css/messages.css).
import { photoOf } from './chat-photo.js';
import { h, hour, icon } from './dom.js';
import { previewEl } from './msg-kinds.js';

/** El estado de lo que envié a una persona: ✓ enviado, ✓✓ entregado, ✓✓ azul leído. */
export function statusMark(m, { status = true } = {}) {
  const state = m.pending ? ['clock', 'Enviando', '']
    : !status ? null
      : m.seen ? ['checks', 'Leído', ' read'] : m.delivered ? ['checks', 'Entregado', ''] : ['check', 'Enviado', ''];
  if (!state) return null;
  const mark = icon(state[0], 18);
  mark.setAttribute('class', `icon mtick${state[2]}`);
  return h('span', { class: 'mstate', title: state[1], role: 'img', 'aria-label': state[1] }, mark);
}

/** Fijado, editado, hora y, en lo que envías tú a una persona, el estado: ✓ enviado, ✓✓ entregado, ✓✓ azul leído. */
// 2-ene, tarde: `time: false` en los mensajes de una racha que no son el último: la hora y el visto van solo en el
// último del bloque, como en Instagram, y no en cada burbuja. Lo que está saliendo conserva su reloj.
export function metaLine(m, { status = false, time = true } = {}) {
  const show = time || m.pending;
  if (!show && !m.pinned && !m.edited) return null;
  return h('span', { class: 'mmeta' },
    m.pinned && h('span', { class: 'mpin', title: 'Mensaje fijado' }, icon('pin', 13)),
    m.edited && 'Editado',
    show && h('time', { datetime: new Date(m.at).toISOString() }, hour(m.at)),
    show && m.mine && !m.deleted && !m.failed && statusMark(m, { status }));
}

/** Lo citado: quién, qué decía y, si era una foto o un vídeo, su miniatura. */
export const quoteBody = (who, body) => [h('b', null, who), h('span', null, ...previewEl(body)), photoOf(body) && h('img', { class: 'mq-pic', src: photoOf(body).src, alt: '' })];

/** Cita del mensaje al que se responde. `who` es el nombre que se enseña; `body`, lo que decía. */
export function quoteEl(quote, who, body, onJump) {
  const lost = quote.gone ? 'Este mensaje ya no está disponible' : quote.deleted ? 'Mensaje eliminado' : null;
  return h('button', { class: `mquote${!lost && photoOf(body) ? ' with-pic' : ''}`, type: 'button', 'aria-label': 'Ir al mensaje citado', onClick: (e) => { e.stopPropagation(); onJump(quote.id); } },
    ...(lost ? [h('b', null, quote.gone ? 'Mensaje' : who), h('span', null, lost)] : quoteBody(who, body)));
}

/** Aviso de mensaje eliminado, dentro de su burbuja. */
export const deletedNote = (label) => h('span', { class: 'mdeleted' }, icon('block', 16), label);

/** Pastilla de reacciones. `list` son [{ key, thumb, label, count, mine }]. */
export function reactsEl(list, { pop = false, onClick }) {
  const total = list.reduce((n, r) => n + r.count, 0);
  if (!total) return null;
  const mine = list.some((r) => r.mine);
  return h('button', { class: `mreacts${pop ? ' pop' : ''}`, type: 'button', 'aria-label': `Reacciones: ${list.map((r) => `${r.label} ${r.count}`).join(', ')}${mine ? '. Toca para quitar la tuya' : ''}`, onClick: (e) => { e.stopPropagation(); onClick(); } },
    ...list.map((r) => h('span', { class: 'e' }, r.thumb)),
    total > 1 && h('span', { class: 'n' }, String(total)));
}
