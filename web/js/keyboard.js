// El teclado del teléfono. En Android la página se encoge sola; en el iPhone no: Safari la empuja hacia arriba y la cabecera
// del chat se va de la pantalla. Aquí se ajusta la app a lo que queda a la vista. Mientras está abierto, `html.kb`: la barra
// de abajo se esconde (si no, quedaría flotando encima del teclado).
const v = window.visualViewport;
const root = document.documentElement;
const tallest = new Map(); // por ancho, para no confundir girar el móvil con abrir el teclado
const writing = () => { const el = document.activeElement; return !!el && (el.isContentEditable || el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && !/^(?:button|checkbox|color|file|radio|range|submit)$/.test(el.type))); };

function fit() {
  if (v.scale > 1.01) return; // está ampliando con los dedos
  const w = Math.round(v.width);
  tallest.set(w, Math.max(tallest.get(w) ?? 0, v.height, window.innerHeight));
  const open = writing() && tallest.get(w) - v.height > 140;
  root.classList.toggle('kb', open);
  const hidden = Math.round(window.innerHeight - v.height); // solo en iOS: lo que tapa el teclado
  if (open && hidden > 60) {
    root.style.setProperty('--app-h', `${Math.round(v.height)}px`);
    root.style.setProperty('--kb', `${hidden}px`);
    if (window.scrollY || v.offsetTop) window.scrollTo(0, 0);
  } else {
    root.style.removeProperty('--app-h');
    root.style.removeProperty('--kb');
  }
}

export function watchKeyboard() {
  if (!v || !matchMedia('(pointer: coarse)').matches) return;
  v.addEventListener('resize', fit);
  v.addEventListener('scroll', fit);
  document.addEventListener('focusout', () => setTimeout(fit, 120));
  document.addEventListener('focusin', () => setTimeout(fit, 320));
  fit();
}
