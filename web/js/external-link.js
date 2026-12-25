// Aviso claro antes de abrir un enlace que sale de la app (lo usan historias, notas, grupos y propósitos).
import { confirmSheet } from './views-groups.js';

/** Aviso claro antes de abrir un enlace que sale de la app. */
export function openExternal(root, link) {
  let host = '';
  try { host = new URL(link.url).hostname.replace(/^www\./, ''); } catch {}
  confirmSheet(root, {
    title: 'Vas a salir de la app',
    text: `Este enlace lleva a ${host}. Ábrelo solo si confías en el sitio.`,
    action: `Abrir ${host}`,
    danger: false,
    onYes: () => { window.open(link.url, '_blank', 'noopener'); },
  });
}
