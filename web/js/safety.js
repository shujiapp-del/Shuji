// Bloquear y denunciar: panel para elegir el motivo y enviar.
import { api } from './core.js';
import { h, icon, toast } from './dom.js';

export const REASONS = [
  ['spam', 'Spam o publicidad'],
  ['acoso', 'Acoso o insultos'],
  ['contenido', 'Contenido que no debería estar'],
  ['derechos_autor', 'Es mío y lo publicaron sin permiso'],
  ['suplantacion', 'Se hace pasar por otra persona'],
  ['menor', 'Parece una persona menor de edad'],
  ['otro', 'Otro motivo'],
];

/** Panel inferior para denunciar a una persona, a uno de sus mensajes, o a una publicación/comentario/
 *  historia concretos (21-dic: antes reportar una publicación o un comentario era un solo clic sin
 *  motivo ni detalle — pedido directo de la persona, "tienen que haber pruebas y cosas"; ahora pasa
 *  por el mismo panel completo que denunciar a alguien). `content`, si se pasa, es { kind:
 *  'post'|'comment', id } o { kind: 'group-message', groupId, id } (23-dic: un mensaje de un canal de
 *  grupo, que no vive en la tabla `messages` del chat 1 a 1) o { kind: 'story', id } (25-dic: antes
 *  "Denunciar historia" caía siempre en el genérico de cuenta, sin guardar ni rastro de qué historia
 *  era ni de su foto, así que quien administra no tenía nada que revisar una vez que la historia
 *  venciera a las 24 horas): cuando está, se manda a `/api/posts/:id/report`,
 *  `/api/comments/:id/report`, `/api/groups/:groupId/messages/:id/report` o `/api/stories/:id/report`
 *  en vez de al endpoint genérico de cuenta/mensaje. Devuelve una función que lo cierra. */
export function openReport(root, user, message = null, onDone = () => {}, content = null) {
  const previous = document.activeElement;
  let reason = null;
  const error = h('p', { class: 'error', role: 'alert' });
  const detail = h('textarea', { class: 'input', rows: '3', maxlength: '300', placeholder: 'Cuéntanos qué pasó (opcional)', 'aria-label': 'Detalles' });
  const send = h('button', { class: 'btn primary block', type: 'button', disabled: true, onClick: async () => {
    send.disabled = true;
    error.textContent = '';
    try {
      if (content?.kind === 'post') await api('POST', `/api/posts/${content.id}/report`, { reason, detail: detail.value });
      else if (content?.kind === 'comment') await api('POST', `/api/comments/${content.id}/report`, { reason, detail: detail.value });
      else if (content?.kind === 'group-message') await api('POST', `/api/groups/${content.groupId}/messages/${content.id}/report`, { reason, detail: detail.value });
      else if (content?.kind === 'story') await api('POST', `/api/stories/${content.id}/report`, { reason, detail: detail.value });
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
  const more = h('div', { hidden: true }, detail, error, h('p', { class: 'hint', style: { margin: '8px 0 16px' } }, 'La otra persona no sabrá que la has denunciado. Si quieres, también puedes bloquearla.'), send);
  const rows = REASONS.map(([id, label]) => h('button', { class: 'opt', type: 'button', role: 'radio', 'aria-checked': 'false', onClick: () => {
    reason = id;
    send.disabled = false;
    rows.forEach((r, i) => r.setAttribute('aria-checked', String(REASONS[i][0] === id)));
    more.hidden = false;
    more.scrollIntoView({ block: 'end', behavior: 'smooth' });
  } }, h('span', { class: 'tx' }, label), h('span', { class: 'radio', 'aria-hidden': 'true' })));

  const close = () => {
    sheet.remove();
    document.removeEventListener('keydown', onKey);
    previous?.focus?.();
  };
  const onKey = (e) => e.key === 'Escape' && close();
  const sheet = h(
    'div',
    { class: 'sheet-wrap' },
    h('div', { class: 'sheet-back', onClick: close }),
    h(
      'div',
      { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Denunciar' },
      h('div', { class: 'sheet-head' }, h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Cerrar', onClick: close }, icon('back')), h('h2', null, `Denunciar a ${user.name}`)),
      message && h('p', { class: 'quote' }, message.body),
      h('div', { class: 'opts', role: 'radiogroup', 'aria-label': 'Motivo de la denuncia', style: { margin: '4px 0 16px' } }, ...rows),
      more,
    ),
  );
  root.append(sheet);
  document.addEventListener('keydown', onKey);
  return close;
}

/** Bloquea o desbloquea. Devuelve el nuevo estado. */
export async function setBlocked(user, blocked) {
  await api(blocked ? 'POST' : 'DELETE', `/api/users/${encodeURIComponent(user.username)}/block`);
  return blocked;
}
