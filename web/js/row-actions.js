// Deslizar una fila de la lista de chats: a la izquierda y a la derecha hace una cosa cada una, como en WhatsApp.
import { h, icon } from './dom.js';

const AT = 88;

/** `left` y `right`: { ic, label, run } o nada. La acción se ve asomar y solo se hace si se pasa del punto en que se marca. */
export function swipeRow(row, { left = null, right = null }) {
  let sx = 0; let sy = 0; let dx = 0; let mode = null; let act = null; let tab = null;
  const clear = () => { tab?.remove(); tab = null; act = null; row.classList.remove('row-swipe', 'armed'); row.style.transform = ''; };
  row.addEventListener('touchstart', (e) => { mode = e.touches.length > 1 ? 'off' : null; sx = e.touches[0].clientX; sy = e.touches[0].clientY; dx = 0; }, { passive: true });
  row.addEventListener('touchmove', (e) => {
    if (mode === 'off') return;
    const mx = e.touches[0].clientX - sx;
    const my = e.touches[0].clientY - sy;
    if (mode === null && Math.hypot(mx, my) > 10) {
      act = mx < 0 ? left : right;
      mode = act && Math.abs(mx) > Math.abs(my) * 1.4 && sx > 24 ? 'swipe' : 'off'; // el borde es del gesto «atrás» del teléfono
      if (mode === 'swipe') {
        tab = h('span', { class: `row-act ${mx < 0 ? 'l' : 'r'}`, 'aria-hidden': 'true' }, icon(act.ic, 24), h('small', null, act.label));
        row.classList.add('row-swipe');
        row.append(tab);
      }
    }
    if (mode !== 'swipe') return;
    if (e.cancelable) e.preventDefault(); // ni la lista se mueve ni se cambia de pestaña
    dx = act === left ? Math.min(0, mx) : Math.max(0, mx);
    const past = Math.abs(dx) - AT;
    row.style.transform = `translateX(${past > 0 ? Math.sign(dx) * (AT + past * 0.35) : dx}px)`;
    const armed = past >= 0;
    if (armed !== row.classList.contains('armed')) { row.classList.toggle('armed', armed); if (armed) navigator.vibrate?.(8); }
  }, { passive: false });
  const end = (e) => {
    if (mode !== 'swipe') return;
    mode = 'off';
    if (e.cancelable) e.preventDefault(); // que no se abra el chat
    const go = e.type === 'touchend' && Math.abs(dx) >= AT ? act : null;
    const move = row.animate([{ transform: row.style.transform || 'none' }, { transform: 'none' }], { duration: 200, easing: 'ease-out' });
    row.style.transform = '';
    move.onfinish = clear;
    move.oncancel = clear;
    go?.run();
  };
  row.addEventListener('touchend', end);
  row.addEventListener('touchcancel', end);
}
