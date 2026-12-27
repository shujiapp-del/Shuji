// Paneles inferiores y confirmaciones compartidos por toda la app (antes vivían dentro de
// views-groups.js, que pesa mucho y no tiene por qué cargarse al arrancar).
import { api } from './core.js';
import { h, icon, toast } from './dom.js';
import { pushLayer } from './layers.js';

/** Panel inferior con título y contenido. Devuelve la función que lo cierra. */
export function openSheet(root, title, content, { onClose } = {}) {
  const previous = document.activeElement;
  const close = () => {
    free();
    sheet.remove();
    previous?.focus?.();
    onClose?.();
  };
  // Al abrirla con una pulsación larga, levantar el dedo suena como un toque en el fondo: solo cuenta si empezó en él.
  let onBack = false;
  const sheet = h(
    'div',
    { class: 'sheet-wrap', onPointerdown: (e) => { onBack = e.target.classList.contains('sheet-back'); } },
    h('div', { class: 'sheet-back', onClick: (e) => { if (!e.isTrusted || onBack) close(); } }),
    h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': title }, h('div', { class: 'sheet-head' }, h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Cerrar', onClick: close }, icon('back')), h('h2', null, title)), content),
  );
  root.append(sheet);
  // El propio fondo cierra la hoja a su manera (hay quien lo cambia para avisar antes); si se cambia de pantalla, sin más.
  const free = pushLayer(sheet, () => sheet.querySelector('.sheet-back').click(), close);
  return close;
}

// Toda hoja se cierra arrastrándola hacia abajo, desde la cabecera o desde el contenido si está arriba del todo.
// Al soltarla se pulsa su propio fondo, así cada una se cierra a su manera (avisar, guardar, volver…).
let drag = null;
document.addEventListener('touchstart', (e) => {
  drag = null;
  const sheet = e.target.closest?.('.sheet');
  if (!sheet || e.touches.length > 1 || sheet.closest('.full') || e.target.closest('input[type=range], canvas, textarea')) return;
  const back = sheet.parentElement.querySelector('.sheet-back');
  if (!back) return;
  for (let el = e.target; el && el !== sheet; el = el.parentElement) if (el.scrollTop > 0) return; // hay una lista a medio bajar dentro
  drag = { sheet, back, x: e.touches[0].clientX, y: e.touches[0].clientY, at: performance.now(), on: false, dy: 0 };
}, { passive: true });
document.addEventListener('touchmove', (e) => {
  if (!drag) return;
  const dy = e.touches[0].clientY - drag.y;
  if (!drag.on) {
    if (Math.abs(dy) < 8 && Math.abs(e.touches[0].clientX - drag.x) < 8) return;
    if (dy <= Math.abs(e.touches[0].clientX - drag.x) || drag.sheet.scrollTop > 0) { drag = null; return; }
    drag.on = true;
    drag.sheet.style.animation = 'none';
    drag.sheet.style.transition = 'none';
  }
  if (e.cancelable) e.preventDefault();
  drag.dy = Math.max(0, dy);
  drag.sheet.style.transform = `translateY(${drag.dy}px)`;
  drag.back.style.opacity = String(Math.max(0, 1 - drag.dy / drag.sheet.offsetHeight));
}, { passive: false });
for (const ev of ['touchend', 'touchcancel']) {
  document.addEventListener(ev, () => {
    const d = drag;
    drag = null;
    if (!d?.on) return;
    const quick = d.dy / (performance.now() - d.at) > 0.5;
    const gone = d.dy > 120 || (quick && d.dy > 40);
    d.sheet.style.transition = 'transform .2s ease-out';
    d.sheet.style.transform = gone ? 'translateY(100%)' : '';
    if (gone) setTimeout(() => d.back.click(), 160); else d.back.style.opacity = '';
  });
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
export async function sendToGroupChannel(root, group, bodies) {
  const post = async (channel) => { for (const body of [bodies].flat()) await api('POST', `/api/groups/${group.id}/messages`, { body, ...(channel ? { channel } : {}) }); };
  let channels;
  try { ({ channels } = await api('GET', `/api/groups/${group.id}`)); } catch { channels = null; }
  // Los canales de foro se quedan fuera (ahí se escribe creando una publicación nueva, no mandando
  // un mensaje normal) pero los de voz SÍ entran: se puede compartir algo de la app al canal de una
  // llamada de grupo — el servidor ya lo admitía, solo faltaba ofrecerlo aquí (11-dic).
  const targets = (channels ?? []).filter((c) => c.kind === 'text' || c.kind === 'voice');
  if (targets.length <= 1) {
    await post(targets[0]?.id);
    return true;
  }
  return new Promise((resolve) => {
    let sent = false; // onClose se dispara también al cerrar tras un envío correcto (ver más abajo);
    // solo cuenta como "canceló" si se cierra ANTES de que algún canal haya recibido el mensaje.
    const close = openSheet(root, `Enviar a ${group.name}`, h('div', { class: 'stack' },
      h('p', { class: 'hint', style: { margin: '0 0 12px', 'text-align': 'center' } }, 'Elige el canal'),
      h('div', { class: 'opts' }, ...targets.map((c) => {
        const btn = h('button', { class: 'opt', type: 'button', onClick: async () => {
          btn.disabled = true;
          try {
            await post(c.id);
            sent = true; resolve(true); close();
          } catch (e) { toast(e.message, true); btn.disabled = false; }
        } }, icon(c.kind === 'voice' ? 'volume' : 'hashtag', 24), h('span', { class: 'lb' }, c.name));
        return btn;
      }))), { onClose: () => { if (!sent) resolve(false); } });
  });
}
