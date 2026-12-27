// Lo que se abre encima de una pantalla (hojas, visores, editores). El botón o gesto de volver del teléfono y la
// tecla Escape cierran solo lo de arriba, y cambiar de pantalla lo cierra todo.
import { leaveGuard } from './leave-guard.js';

const stack = [];

let handling = false;
function listen(item) {
  if (!('CloseWatcher' in window)) return; // Android; en los demás se usa Escape, aquí abajo
  item.watcher = new CloseWatcher();
  item.watcher.onclose = () => { item.watcher = null; backOnce(); };
}
/** Un gesto de volver cierra una sola cosa, la de arriba, aunque el navegador avise a varias a la vez. */
function backOnce() {
  if (handling) return;
  handling = true;
  while (stack.length && !stack.at(-1).el.isConnected) stack.pop().watcher?.destroy(); // se fue con su pantalla
  stack.at(-1)?.back(); // puede preguntar en vez de cerrarse
  setTimeout(() => {
    handling = false;
    for (const item of stack) if (!item.watcher) listen(item);
  });
}

/** `el`: lo que se ha abierto. `back()`: cerrarlo con el botón de volver (puede preguntar). `leave()`: cerrarlo sin
 *  preguntar porque se cambia de pantalla. Devuelve lo que hay que llamar al cerrarlo por cualquier otro camino. */
export function pushLayer(el, closeWith, leave = closeWith) {
  const item = { el, back: closeWith, leave, watcher: null };
  stack.push(item);
  listen(item);
  return () => {
    const i = stack.indexOf(item);
    if (i >= 0) stack.splice(i, 1);
    item.watcher?.destroy();
    item.watcher = null;
  };
}

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !e.defaultPrevented && !('CloseWatcher' in window)) backOnce();
});
// Se registra antes que el de main.js: lo abierto se cierra antes de pintar la pantalla nueva.
window.addEventListener('hashchange', () => {
  if (leaveGuard.restoring) return; // la pantalla ha vuelto a su sitio para preguntar: esa pregunta tiene que quedarse
  for (const item of [...stack].reverse()) if (stack.includes(item)) item.leave();
});

/** ¿Hay una hoja, un menú o un editor abierto? */
export const layersOpen = () => stack.some((item) => item.el.isConnected);
