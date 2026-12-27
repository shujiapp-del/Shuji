// Movimiento de los mensajes, compartido por el chat individual y los grupos.

import { h, icon } from './dom.js';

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
  let last = 0;
  let away = 0; // mensajes que han llegado mientras leías más arriba
  const gap = () => list.scrollHeight - list.scrollTop - list.clientHeight;
  const badge = h('span', { class: 'jump-n', hidden: true });
  const btn = h('button', { class: 'jump-down', type: 'button', hidden: true, onClick: () => {
    list.scrollTo({ top: list.scrollHeight, behavior: calm() || gap() > list.clientHeight * 4 ? 'instant' : 'smooth' });
  } }, icon('down', 22), badge);
  const paint = () => {
    if (stuck) away = 0;
    btn.hidden = !away && (stuck || gap() < 320 || !list.querySelector('.msg, .gm'));
    badge.hidden = !away;
    badge.textContent = away > 99 ? '99+' : String(away);
    btn.setAttribute('aria-label', away ? `Bajar al final: ${away === 1 ? '1 mensaje nuevo' : `${away} mensajes nuevos`}` : 'Bajar al final');
  };
  // Mientras un mensaje entra con su animación la lista mide de más: solo cuenta como «subir» que la persona suba.
  list.addEventListener('scroll', () => {
    if (gap() < 120) stuck = true;
    else if (list.scrollTop < last - 2) stuck = false;
    last = list.scrollTop;
    paint();
  }, { passive: true });
  list.addEventListener('grew', () => { if (stuck) list.scrollTop = list.scrollHeight; });
  // Al abrir el teclado (o crecer el cuadro de escribir) la lista encoge por abajo: lo que se leía ahí sigue a la vista.
  let tall = 0;
  new ResizeObserver(() => {
    const now = list.clientHeight;
    if (tall && now && now !== tall) list.scrollTop = stuck ? list.scrollHeight : list.scrollTop + tall - now;
    tall = now;
  }).observe(list);
  return {
    el: h('div', { class: 'jump-wrap' }, btn),
    near: () => stuck,
    /** Al terminar de pintar. `end`: se acaba de bajar al final (medirlo no vale: la animación de entrada alarga la lista). */
    sync: (end = false) => { stuck = end || gap() < 120; last = list.scrollTop; paint(); },
    /** Ha llegado un mensaje de otra persona (se llama antes de pintar). */
    arrived: () => { if (!stuck) away++; },
    reset: () => { stuck = true; away = 0; },
  };
}
/** Lo que avisa la tarjeta cuando ya tiene su contenido. */
export const grew = (el) => el.dispatchEvent(new CustomEvent('grew', { bubbles: true }));

/** Los mensajes anteriores se cargan solos al acercarse arriba. `job` trae una página y repinta; nunca corren dos a la vez.
 *  `row()` da el botón que va el primero de la lista: es lo que se vigila, y sirve para reintentar si falla la red. */
export function olderLoader(list, job) {
  let running = null;
  const load = () => (running ??= job().finally(() => { running = null; }));
  const io = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting) && list.scrollHeight > list.clientHeight) load(); }, { root: list, rootMargin: '800px 0px 0px 0px' });
  return {
    load,
    row: () => {
      const btn = h('button', { class: 'older', type: 'button', onClick: load }, 'Cargar mensajes anteriores');
      io.disconnect();
      io.observe(btn);
      return btn;
    },
  };
}
