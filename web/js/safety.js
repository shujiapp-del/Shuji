// Bloquear y denunciar: panel para elegir el motivo y enviar.
import { api } from './core.js';
import { h, toast } from './dom.js';
import { openSheet } from './sheet.js';

export const REASONS = [
  ['spam', 'Spam o publicidad'],
  ['acoso', 'Acoso o insultos'],
  ['contenido', 'Contenido que no debería estar'],
  ['derechos_autor', 'Es mío y lo publicaron sin permiso'],
  ['suplantacion', 'Se hace pasar por otra persona'],
  ['menor', 'Parece una persona menor de edad'],
  ['otro', 'Otro motivo'],
];

const PATHS = {
  post: (c) => `/api/posts/${c.id}/report`,
  comment: (c) => `/api/comments/${c.id}/report`,
  story: (c) => `/api/stories/${c.id}/report`,
  group: (c) => `/api/groups/${c.id}/report`,
  'group-message': (c) => `/api/groups/${c.groupId}/messages/${c.id}/report`,
};

/** Hoja para denunciar: el motivo se elige de una lista y el detalle es opcional. Sin `content` se denuncia a la
 *  persona (o su mensaje `message` del chat); con él, algo suyo: { kind: 'post' | 'comment' | 'story' | 'group', id }
 *  o { kind: 'group-message', groupId, id }. Devuelve una función que la cierra. */
export function openReport(root, user, message = null, onDone = () => {}, content = null) {
  let reason = null;
  const error = h('p', { class: 'error', role: 'alert' });
  const detail = h('textarea', { class: 'input', rows: '3', maxlength: '300', placeholder: 'Cuéntanos qué pasó (opcional)', 'aria-label': 'Detalles' });
  const send = h('button', { class: 'btn primary block', type: 'button', disabled: true, onClick: async () => {
    send.disabled = true;
    error.textContent = '';
    try {
      if (content) await api('POST', PATHS[content.kind](content), { reason, detail: detail.value });
      else await api('POST', '/api/reports', { username: user.username, reason, detail: detail.value, messageId: message?.id });
      toast('Gracias. Revisaremos tu denuncia.');
      close();
      onDone();
    } catch (err) {
      error.textContent = err.message;
      send.disabled = false;
    }
  } }, 'Enviar denuncia');

  // Una lista para elegir, como al denunciar en otras apps; el detalle aparece al elegir el motivo.
  const more = h('div', { hidden: true }, detail, error, h('p', { class: 'hint', style: { margin: '8px 0 16px' } }, content?.kind === 'group' ? 'El grupo no sabrá quién la envió.' : 'La otra persona no sabrá que la has denunciado. Si quieres, también puedes bloquearla.'), send);
  const rows = REASONS.map(([id, label]) => h('button', { class: 'opt', type: 'button', role: 'radio', 'aria-checked': 'false', onClick: () => {
    reason = id;
    send.disabled = false;
    rows.forEach((r, i) => r.setAttribute('aria-checked', String(REASONS[i][0] === id)));
    more.hidden = false;
    more.scrollIntoView({ block: 'end', behavior: 'smooth' });
  } }, h('span', { class: 'tx' }, label), h('span', { class: 'radio', 'aria-hidden': 'true' })));

  const close = openSheet(root, `Denunciar ${content?.kind === 'group' ? '' : 'a '}${user.name}`, h('div', null,
    message && h('p', { class: 'quote' }, message.body),
    h('div', { class: 'opts', role: 'radiogroup', 'aria-label': 'Motivo de la denuncia', style: { margin: '4px 0 16px' } }, ...rows),
    more));
  return close;
}

/** Bloquea o desbloquea. Devuelve el nuevo estado. */
export async function setBlocked(user, blocked) {
  await api(blocked ? 'POST' : 'DELETE', `/api/users/${encodeURIComponent(user.username)}/block`);
  return blocked;
}
