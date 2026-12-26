// Silenciar un chat o un grupo por un rato: la misma pregunta en todas partes.
import { h, toast } from './dom.js';
import { openSheet } from './sheet.js';
import { optGroup } from './options.js';

/** `save(on, hours)` guarda el cambio. Si ya estaba silenciado, se activa sin preguntar. */
export function toggleMute(root, muted, save) {
  const run = async (on, hours, text) => {
    try { await save(on, hours); toast(text); } catch (err) { toast(err.message, true); }
  };
  if (muted) return run(false, undefined, 'Avisos activados');
  const row = (label, hours, text) => h('button', { class: 'opt', type: 'button', onClick: () => { close(); run(true, hours, text); } }, h('span', { class: 'lb' }, label));
  const close = openSheet(root, 'Silenciar avisos', h('div', { class: 'opts-menu' },
    optGroup(row('8 horas', 8, 'Silenciado 8 horas'), row('1 semana', 168, 'Silenciado 1 semana'), row('Siempre', undefined, 'Silenciado')),
    h('p', { class: 'hint' }, 'Los mensajes siguen llegando. Nadie más sabrá que lo has silenciado.')));
}
