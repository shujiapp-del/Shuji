// Movimiento de los mensajes, compartido por el chat individual y los grupos.

const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const EASE = 'cubic-bezier(.25, .9, .3, 1)';
const SLIDE_MS = 240;

/** Al llegar un mensaje, la conversación entera sube empujada por él. La lista se repinta también cuando
 *  el servidor confirma el envío: el movimiento sigue entonces donde iba, sin saltar ni empezar de nuevo. */
export function messageSlide(list) {
  let slide = null; // { by, at, only }
  return (fresh, scrollBefore) => {
    if (calm()) return;
    const now = performance.now();
    if (fresh) {
      const by = Math.min(list.scrollTop - scrollBefore, 320);
      // Si la conversación aún no llena la pantalla no hay nada que empujar: solo entra el mensaje nuevo.
      slide = by > 0 ? { by, at: now, only: 0 } : { by: 28, at: now, only: fresh };
    }
    if (!slide || now - slide.at >= SLIDE_MS) { slide = null; return; }
    const rows = [...list.children];
    const moving = slide.only ? [...list.querySelectorAll('.msg, .gm')].slice(-slide.only) : rows.slice(-30);
    for (const el of moving) {
      const from = { transform: `translateY(${slide.by}px)` };
      if (slide.only) from.opacity = 0;
      el.animate([from, { transform: 'none', ...(slide.only ? { opacity: 1 } : {}) }], { duration: SLIDE_MS, easing: EASE }).currentTime = now - slide.at;
    }
  };
}

const SWIPE_AT = 56;

/** Deslizar a la derecha para responder. Devuelve una función que anula el gesto en curso. */
export function swipeToReply(el, replyIcon, allowed, onReply) {
  let sx = 0, sy = 0, dx = 0, mode = null, ic = null; // mode: null | 'swipe' | 'scroll'
  el.addEventListener('touchstart', (e) => { const t = e.touches[0]; sx = t.clientX; sy = t.clientY; dx = 0; mode = null; }, { passive: true });
  el.addEventListener('touchmove', (e) => {
    const t = e.touches[0];
    const mx = t.clientX - sx, my = t.clientY - sy;
    if (mode === null && Math.hypot(mx, my) > 10) mode = mx > 0 && mx > Math.abs(my) * 1.4 && allowed() ? 'swipe' : 'scroll';
    if (mode !== 'swipe') return;
    dx = Math.min(Math.max(mx, 0), 90);
    el.style.transform = `translateX(${dx < 60 ? dx : 60 + (dx - 60) * 0.3}px)`; // resistencia al final
    if (!ic) { ic = replyIcon(); el.append(ic); el.classList.add('swiping'); }
    const armed = dx >= SWIPE_AT;
    if (armed !== el.classList.contains('swipe-armed')) { el.classList.toggle('swipe-armed', armed); if (armed) navigator.vibrate?.(6); }
  }, { passive: true });
  const end = () => {
    if (mode === 'swipe') {
      el.classList.remove('swiping', 'swipe-armed');
      el.classList.add('swipe-back');
      el.style.transform = '';
      setTimeout(() => { el.classList.remove('swipe-back'); ic?.remove(); ic = null; }, 230);
      if (dx >= SWIPE_AT) onReply();
    }
    mode = null;
  };
  el.addEventListener('touchend', end);
  el.addEventListener('touchcancel', end);
  return () => { mode = 'scroll'; };
}

/** Una tarjeta que se carga después (publicación o historia compartida) crece al llegar su contenido. Si la
 *  conversación estaba abajo del todo, sigue abajo. `check()` se llama al terminar de pintar. */
export function stickToBottom(list) {
  let stuck = true;
  const check = () => { stuck = list.scrollHeight - list.scrollTop - list.clientHeight < 120; };
  list.addEventListener('scroll', check, { passive: true });
  list.addEventListener('grew', () => { if (stuck) list.scrollTop = list.scrollHeight; });
  return check;
}
/** Lo que avisa la tarjeta cuando ya tiene su contenido. */
export const grew = (el) => el.dispatchEvent(new CustomEvent('grew', { bubbles: true }));
