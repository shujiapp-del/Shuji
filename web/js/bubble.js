// Las piezas de un mensaje que comparten el chat individual, los grupos y los hilos (ver css/messages.css).
import { h, hour, icon } from './dom.js';

/** Fijado, editado, hora y, en lo que envías tú a una persona, el estado: ✓ enviado, ✓✓ entregado, ✓✓ azul leído. */
export function metaLine(m, { status = false } = {}) {
  const state = !m.mine || m.deleted || m.failed ? null
    : m.pending ? ['clock', 'Enviando', '']
      : !status ? null
        : m.seen ? ['checks', 'Leído', ' read'] : m.delivered ? ['checks', 'Entregado', ''] : ['check', 'Enviado', ''];
  const mark = state && icon(state[0], 18);
  if (mark) mark.setAttribute('class', `icon mtick${state[2]}`);
  return h('span', { class: 'mmeta' },
    m.pinned && h('span', { class: 'mpin', title: 'Mensaje fijado' }, icon('pin', 13)),
    m.edited && 'Editado',
    h('time', { datetime: new Date(m.at).toISOString() }, hour(m.at)),
    mark && h('span', { title: state[1], role: 'img', 'aria-label': state[1], style: { display: 'inline-flex' } }, mark));
}

/** Cita del mensaje al que se responde. `who` es el nombre que se enseña; `text`, lo que decía. */
export function quoteEl(quote, who, text, onJump) {
  return h('button', { class: 'mquote', type: 'button', 'aria-label': 'Ir al mensaje citado', onClick: (e) => { e.stopPropagation(); onJump(quote.id); } },
    h('b', null, quote.gone ? 'Mensaje' : who),
    h('span', null, quote.gone ? 'Este mensaje ya no está disponible' : quote.deleted ? 'Mensaje eliminado' : text));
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
