// Paneles inferiores y confirmaciones compartidos por toda la app (antes vivían dentro de
// views-groups.js, que pesa mucho y no tiene por qué cargarse al arrancar).
import { api } from './core.js';
import { h, icon, toast } from './dom.js';

/** Panel inferior con título y contenido. Devuelve la función que lo cierra. */
export function openSheet(root, title, content, { onClose } = {}) {
  const previous = document.activeElement;
  const close = () => {
    sheet.remove();
    document.removeEventListener('keydown', onKey);
    previous?.focus?.();
    onClose?.();
  };
  // Con dos hojas abiertas, Escape cierra solo la de encima.
  const onKey = (e) => e.key === 'Escape' && sheet === [...document.querySelectorAll('.sheet-wrap')].at(-1) && close();
  const sheet = h(
    'div',
    { class: 'sheet-wrap' },
    h('div', { class: 'sheet-back', onClick: close }),
    h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': title }, h('div', { class: 'sheet-head' }, h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Cerrar', onClick: close }, icon('back')), h('h2', null, title)), content),
  );
  root.append(sheet);
  document.addEventListener('keydown', onKey);
  return close;
}

/** Pide confirmar una acción delicada. */
export function confirmSheet(root, { title, text, action, danger = true, onYes }) {
  const error = h('p', { class: 'error', role: 'alert' });
  const yes = h('button', { class: `btn ${danger ? 'danger-solid' : 'primary'} block`, type: 'button', onClick: async () => {
    yes.disabled = true;
    try {
      await onYes();
      close();
    } catch (err) {
      error.textContent = err.message;
      yes.disabled = false;
    }
  } }, action);
  const close = openSheet(root, title, h('div', null, h('p', { class: 'hint', style: { margin: '4px 0 16px' } }, text), error, yes, h('button', { class: 'btn line block', type: 'button', style: { 'margin-top': '10px' }, onClick: () => close() }, 'Cancelar')));
}

/** Envía un mensaje (texto normal o una tarjeta compartida como ":post:id:"/":story:id:") al canal de
 *  texto por defecto de un grupo — salvo que el grupo tenga más de un canal de texto, caso en el que
 *  primero se pregunta a cuál, en vez de mandarlo siempre al principal sin que quien comparte pueda
 *  elegir. Antes, compartir algo en un grupo con varios canales iba siempre al canal por defecto
 *  aunque esa conversación en concreto perteneciera a otro canal — alcance que había quedado anotado
 *  dos veces como pendiente en el backlog del proyecto. Un grupo recién creado solo tiene un canal, así
 *  que para la mayoría de grupos esto se manda directo, sin ninguna pregunta de más.
 *  Devuelve una promesa que resuelve en `true` si se envió, o `false` si quien comparte canceló. */
export async function sendToGroupChannel(root, group, body) {
  let channels;
  try { ({ channels } = await api('GET', `/api/groups/${group.id}`)); } catch { channels = null; }
  // Los canales de foro se quedan fuera (ahí se escribe creando una publicación nueva, no mandando
  // un mensaje normal) pero los de voz SÍ entran: se puede compartir algo de la app al canal de una
  // llamada de grupo — el servidor ya lo admitía, solo faltaba ofrecerlo aquí (11-dic).
  const targets = (channels ?? []).filter((c) => c.kind === 'text' || c.kind === 'voice');
  if (targets.length <= 1) {
    await api('POST', `/api/groups/${group.id}/messages`, { body, ...(targets[0] ? { channel: targets[0].id } : {}) });
    return true;
  }
  return new Promise((resolve) => {
    let sent = false; // onClose se dispara también al cerrar tras un envío correcto (ver más abajo);
    // solo cuenta como "canceló" si se cierra ANTES de que algún canal haya recibido el mensaje.
    const close = openSheet(root, `Enviar a ${group.name}`, h('div', { class: 'stack' },
      h('p', { class: 'hint', style: { margin: '2px 0 8px' } }, 'Este grupo tiene varios canales. ¿A cuál lo envías?'),
      h('div', { class: 'list' }, ...targets.map((c) => {
        const btn = h('button', { class: 'row', type: 'button', onClick: async () => {
          btn.disabled = true;
          try {
            await api('POST', `/api/groups/${group.id}/messages`, { body, channel: c.id });
            sent = true; resolve(true); close();
          } catch (e) { toast(e.message, true); btn.disabled = false; }
        } }, icon(c.kind === 'voice' ? 'volume' : 'thread', 18), h('div', { class: 'body' }, h('div', { class: 'name' }, c.kind === 'voice' ? c.name : `#${c.name}`)));
        return btn;
      }))), { onClose: () => { if (!sent) resolve(false); } });
  });
}
