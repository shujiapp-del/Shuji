// Instalar Shuji en el teléfono o el ordenador. En Android y en Chrome lo pide el propio navegador; en el iPhone hay que
// hacerlo a mano desde Safari, así que se explican los pasos.
import { h, icon } from './dom.js';
import { openSheet } from './sheet.js';

let ask = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); ask = e; });
window.addEventListener('appinstalled', () => { ask = null; });

export const installed = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
/** iPhone o iPad (el iPad dice ser un Mac, pero tiene pantalla táctil). */
export const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
/** ¿Tiene sentido ofrecerlo aquí? */
export const canInstall = () => !installed() && (!!ask || isIOS());

export async function openInstall(root) {
  if (ask) { const e = ask; ask = null; e.prompt(); return; } // cada aviso del navegador vale para una vez
  const step = (n, ic, ...text) => h('li', null, h('span', { class: 'in-n', 'aria-hidden': 'true' }, String(n)), h('span', null, ...text), icon(ic, 24));
  openSheet(root, 'Instalar Shuji', h('div', null,
    h('ol', { class: 'in-steps' },
      step(1, 'share-up', 'Abre esta página en Safari y toca ', h('b', null, 'Compartir')),
      step(2, 'plus', 'Elige ', h('b', null, 'Añadir a pantalla de inicio')),
      step(3, 'check', 'Toca ', h('b', null, 'Añadir'))),
    h('p', { class: 'opts-note' }, 'Se abre como una app más y pueden llegarte avisos de mensajes.')));
}
