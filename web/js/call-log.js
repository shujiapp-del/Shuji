// Lo que queda de cada llamada: la línea en la conversación y la lista de «Llamadas». Ver server/calls.ts.
import { api, bus } from './core.js';
import { startCall } from './calls.js';
import { avatar, emptyArt, h, icon, nameWithMarks, shortTime, toast } from './dom.js';
import { skelRows } from './skeleton.js';

const CALL_RE = /^:call:(voice|video):(answered|missed|declined):(\d{1,6}):$/;
export const callOf = (body) => { const m = CALL_RE.exec(body ?? ''); return m ? { video: m[1] === 'video', result: m[2], secs: Number(m[3]) } : null; };
export function duration(secs) {
  if (secs < 60) return `${secs} s`;
  const m = Math.round(secs / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`;
}
/** Lo mismo se dice distinto según quién llamó: lo que para uno es «Sin respuesta», para el otro es «Perdida». */
const outcome = (c, mine) => (c.result === 'answered' ? duration(c.secs) : c.result === 'declined' ? 'Rechazada' : mine ? 'Sin respuesta' : 'Perdida');
export const callText = (c) => `${c.video ? 'Videollamada' : 'Llamada de voz'}${c.result === 'answered' ? `, ${duration(c.secs)}` : c.result === 'declined' ? ' rechazada' : ' sin respuesta'}`;

/** En la conversación: qué llamada fue y cómo acabó; al tocarla se vuelve a llamar. */
export function callEl(body, mine, other) {
  const c = callOf(body);
  if (!c) return null;
  const lost = c.result === 'missed' && !mine;
  return h('button', { class: `call-line${lost ? ' lost' : ''}`, type: 'button', 'aria-label': `${callText(c)}. Volver a llamar`, onClick: () => startCall(other, c.video) },
    h('span', { class: 'cl-ic' }, icon(c.video ? 'video' : 'phone', 22)), h('span', { class: 'cl-t' }, h('b', null, c.video ? 'Videollamada' : 'Llamada de voz'), h('small', null, outcome(c, mine))));
}

/** La lista de llamadas, dentro de Chats. Las seguidas con la misma persona van en una sola fila. */
export async function paintCalls(list, still) {
  list.replaceChildren(skelRows(4));
  let calls;
  try { ({ calls } = await api('GET', '/api/calls')); } catch (err) {
    if (still()) list.replaceChildren(h('div', { class: 'list-note' }, h('b', null, 'No se pudo cargar'), h('span', null, err.message)));
    return;
  }
  if (!still()) return;
  if (!calls.length) {
    list.replaceChildren(h('div', { class: 'empty' }, emptyArt('phone'), h('h2', null, 'Aún no hay llamadas'), h('p', null, 'Abre un chat y toca el teléfono o la cámara para llamar.')));
    return;
  }
  const kind = (c) => (c.mine ? 'out' : c.result === 'missed' ? 'lost' : 'in');
  const rows = [];
  for (const c of calls) {
    const last = rows.at(-1);
    if (last && last.user.username === c.user.username && kind(last) === kind(c) && new Date(last.at).toDateString() === new Date(c.at).toDateString()) last.n += 1;
    else rows.push({ ...c, n: 1 });
  }
  list.replaceChildren(...rows.map((c) => {
    const k = kind(c);
    return h('div', { class: `row call-row${k === 'lost' ? ' lost' : ''}` },
      h('a', { class: 'cr-who', href: `#/chat/${encodeURIComponent(c.user.username)}` }, avatar(c.user, { size: 52, presence: true }),
        h('div', { class: 'body' }, h('div', { class: 'name with-marks' }, ...nameWithMarks(c.user.name, c.user), c.n > 1 && h('span', { class: 'cr-n' }, `(${c.n})`)),
          h('div', { class: 'sub' }, h('span', { class: `cr-dir ${k}`, 'aria-hidden': 'true' }, icon('arrow', 16)), `${{ out: 'Saliente', in: 'Entrante', lost: 'Perdida' }[k]}${c.result === 'answered' ? `, ${duration(c.secs)}` : ''}`))),
      h('span', { class: 'cr-at' }, shortTime(c.at)),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': `${c.video ? 'Hacer una videollamada' : 'Llamar'} a ${c.user.name}`, onClick: () => startCall(c.user, c.video) }, icon(c.video ? 'video' : 'phone', 24)));
  }), h('button', { class: 'call-clear', type: 'button', onClick: async () => {
    const { confirmSheet } = await import('./sheet.js');
    confirmSheet(list.closest('.view, .side') ?? document.body, { title: '¿Borrar el historial?', text: 'Se borra solo de tu lista. La otra persona conserva la suya.', action: 'Borrar', onYes: async () => { await api('DELETE', '/api/calls'); toast('Historial borrado'); bus.emit('callsreload'); } });
  } }, 'Borrar historial'));
}
