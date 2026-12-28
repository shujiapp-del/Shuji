// Barra «Respondiendo a…» de un chat de grupo, encima del campo de escribir.
// Sale de views-groups.js; la lógica es la misma. Quien envía usa take() para llevarse la respuesta.
import { quoteBody } from './bubble.js';
import { h, icon } from './dom.js';

// focusInput(): devuelve el foco al campo de escribir al empezar o cancelar una respuesta.
export function createReplyBar({ focusInput }) {
  let replyingTo = null;
  const el = h('div', { class: 'reply-bar', hidden: true });

  function paint() {
    el.hidden = !replyingTo;
    if (!replyingTo) { el.replaceChildren(); return; }
    el.replaceChildren(
      icon('reply', 20),
      h('div', { class: 'rb-t' }, ...quoteBody(replyingTo.mine ? 'Respondiéndote a ti' : `Respondiendo a ${replyingTo.sender.name}`, replyingTo.body)),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Cancelar respuesta', onClick: () => { replyingTo = null; paint(); focusInput(); } }, icon('close', 18)),
    );
  }

  // Solo se puede responder a un mensaje ya enviado y confirmado.
  function start(m) {
    if (typeof m.id !== 'number' || m.pending || m.failed) return;
    replyingTo = m;
    paint();
    focusInput();
  }

  // Devuelve la respuesta en curso (o null) y la limpia: quien envía el mensaje la adjunta.
  function take() {
    const r = replyingTo ? { id: replyingTo.id, mine: replyingTo.mine, senderName: replyingTo.mine ? 'Tú' : replyingTo.sender.name, body: replyingTo.body } : null;
    replyingTo = null;
    paint();
    return r;
  }

  // Quita la respuesta sin devolverla (al empezar a editar un mensaje).
  function clear() {
    replyingTo = null;
    paint();
  }

  return { el, start, take, clear, paint };
}
