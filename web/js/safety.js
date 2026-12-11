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

/** Panel inferior para denunciar a una persona o a uno de sus mensajes. Devuelve una función que lo cierra. */
export function openReport(root, user, message = null, onDone = () => {}) {
  const previous = document.activeElement;
  let reason = null;
  const error = h('p', { class: 'error', role: 'alert' });
  const detail = h('textarea', { class: 'input', rows: '3', maxlength: '300', placeholder: 'Cuéntanos qué pasó (opcional)', 'aria-label': 'Detalles' });
  const send = h('button', { class: 'btn primary block', type: 'button', disabled: true, onClick: async () => {
    send.disabled = true;
    error.textContent = '';
    try {
      await api('POST', '/api/reports', { username: user.username, reason, detail: detail.value, messageId: message?.id });
      toast('Gracias. Revisaremos tu denuncia.');
      close();
      onDone();
    } catch (err) {
      error.textContent = err.message;
      send.disabled = false;
    }
  } }, 'Enviar denuncia');

  const chips = h('div', { class: 'chips', role: 'group', 'aria-label': 'Motivo' });
  const paintChips = () =>
    chips.replaceChildren(
      ...REASONS.map(([id, label]) => h('button', { class: 'chip', type: 'button', 'aria-pressed': String(reason === id), onClick: () => { reason = id; send.disabled = false; paintChips(); } }, label)),
    );
  paintChips();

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
      h('div', { class: 'section-label', style: { padding: '8px 0' } }, 'Motivo'),
      chips,
      h('div', { style: { 'margin-top': '16px' } }, detail),
      error,
      h('p', { class: 'hint', style: { margin: '8px 0 16px' } }, 'La otra persona no sabrá que la has denunciado. Si quieres, también puedes bloquearla.'),
      send,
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
