// Elegir varios mensajes a la vez, en chats y en grupos: tocar marca o desmarca, y abajo están las acciones.
import { h, icon } from './dom.js';

/** `actions`: [{ ic, label, danger, can(mensajes), run(mensajes) }]. `find(id)` devuelve el mensaje. Devuelve cómo empezar. */
export function messageSelect({ root, list, find, actions }) {
  let ids = null; // null = no se está eligiendo
  const count = h('b', { role: 'status' });
  const top = h('div', { class: 'sel-top' }, h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Dejar de seleccionar', onClick: () => stop() }, icon('close', 24)), count);
  const bar = h('div', { class: 'sel-bar', role: 'toolbar', 'aria-label': 'Qué hacer con los mensajes elegidos' });
  const chosen = () => [...ids].map(find).filter(Boolean).sort((a, b) => a.id - b.id);
  const paint = () => {
    for (const el of list.querySelectorAll('[data-id]')) el.classList.toggle('sel', ids.has(Number(el.dataset.id)));
    const ms = chosen();
    count.textContent = ms.length === 1 ? '1 mensaje' : `${ms.length} mensajes`;
    bar.replaceChildren(...actions.map((a) => h('button', { type: 'button', class: a.danger ? 'danger' : null, disabled: !ms.length || (a.can && !a.can(ms)), onClick: () => a.run(ms, stop) }, icon(a.ic, 24), a.label)));
  };
  // La conversación se repinta al llegar algo nuevo: las marcas se vuelven a poner.
  const watch = new MutationObserver(() => ids && paint());
  const tap = (e) => {
    if (e.target.closest('.older')) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.type !== 'click') return;
    const el = e.target.closest('.sys') ? null : e.target.closest('[data-id]');
    const m = el && find(Number(el.dataset.id));
    if (!m || m.deleted) return;
    if (ids.has(m.id)) ids.delete(m.id); else ids.add(m.id);
    paint();
  };
  const EVENTS = ['click', 'contextmenu', 'dblclick'];
  const quiet = (e) => e.stopPropagation(); // ni pulsación larga ni deslizar para responder mientras se elige
  const onKey = (e) => { if (e.key === 'Escape' && !document.querySelector('.sheet-wrap')) { e.stopPropagation(); stop(); } };
  function stop() {
    if (!ids) return;
    ids = null;
    watch.disconnect();
    root.classList.remove('selecting');
    for (const el of list.querySelectorAll('.sel')) el.classList.remove('sel');
    for (const ev of EVENTS) list.removeEventListener(ev, tap, true);
    list.removeEventListener('touchstart', quiet, true);
    document.removeEventListener('keydown', onKey, true);
    top.remove();
    bar.remove();
  }
  return function start(m) {
    stop();
    ids = new Set([m.id]);
    root.classList.add('selecting');
    root.querySelector('.chat-head').after(top);
    (root.querySelector('.composer') ?? list).after(bar);
    for (const ev of EVENTS) list.addEventListener(ev, tap, true);
    list.addEventListener('touchstart', quiet, { capture: true, passive: true });
    document.addEventListener('keydown', onKey, true);
    watch.observe(list, { childList: true });
    paint();
  };
}
