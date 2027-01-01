// Pasar de una pestaña a la de al lado deslizando el dedo por la pantalla.

/** ¿El gesto empieza sobre algo que ya se desliza de lado (historias, carrusel, filtros…)? */
function ownsSwipe(el, stop) {
  for (let n = el; n && n !== stop; n = n.parentElement) {
    if (n.matches?.('input, textarea, video, .sheet-wrap, .sview, .chat-row, .chat-item, .stories-row, .hl-row, [data-noswipe]')) return true;
    if (n.scrollWidth > n.clientWidth + 4 && /auto|scroll/.test(getComputedStyle(n).overflowX)) return true;
  }
  return false;
}

/** `hrefs()` da las pestañas en orden y `current()` la posición actual (o -1 si no es una pantalla principal). */
export function swipeTabs(root, hrefs, current) {
  let sx = 0, sy = 0, at = 0, on = false;
  root.addEventListener('touchstart', (e) => {
    const t = e.touches[0];
    // Los bordes son del gesto «atrás» del propio teléfono.
    on = e.touches.length === 1 && current() >= 0 && t.clientX > 24 && t.clientX < innerWidth - 24 && !ownsSwipe(e.target, root);
    sx = t.clientX; sy = t.clientY; at = Date.now();
  }, { passive: true });
  root.addEventListener('touchend', (e) => {
    if (!on) return;
    on = false;
    const t = e.changedTouches[0];
    const dx = t.clientX - sx, dy = t.clientY - sy;
    if (Math.abs(dx) < 70 || Math.abs(dx) < Math.abs(dy) * 2 || Date.now() - at > 600) return;
    const next = hrefs()[current() + (dx < 0 ? 1 : -1)];
    if (!next) return;
    root.dataset.from = dx < 0 ? 'right' : 'left';
    location.hash = next;
  }, { passive: true });
  root.addEventListener('touchcancel', () => { on = false; });
}
