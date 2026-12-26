// Documentos en los mensajes: elegirlos, cómo se ven en la burbuja y descargarlos.
import { h, icon, toast } from './dom.js';

const MAX = 20 * 1024 * 1024; // el mismo tope que server/chat-media.ts
export const sizeText = (n) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toLocaleString('es-ES', { maximumFractionDigits: 1 })} MB`);
const RUNS_RE = /\.(exe|msi|msix|bat|cmd|com|scr|pif|cpl|ps1|vbs|vbe|js|jse|wsf|wsh|hta|lnk|reg|jar|apk|xapk|ipa|app|dmg|pkg|deb|rpm|sh|command|html?|xhtml|svg)$/i; // la lista de server/chat-media.ts
const extOf = (name) => (/\.([a-z0-9]{1,5})$/i.exec(name)?.[1] ?? '').toUpperCase();

/** Cómo va la subida, sin repintar la conversación: `el` es la burbuja. */
export const showProgress = (el, k) => el?.style.setProperty('--up', `${Math.round(k * 100)}%`);

/** La fila del documento: la hoja con su tipo, el nombre y el tamaño. Tocarla lo descarga. */
export function fileEl(file) {
  const ext = extOf(file.name);
  return h(file.href ? 'a' : 'div', { class: 'mfile', href: file.href ?? null, download: file.href ? file.name : null, draggable: 'false', 'aria-label': `${file.href ? 'Descargar ' : ''}${file.name}, ${sizeText(file.size)}` },
    h('span', { class: 'mfile-ic', 'aria-hidden': 'true' }, icon('file', 28), ext && h('i', null, ext.slice(0, 4))),
    h('span', { class: 'mfile-t' }, h('b', null, file.name), h('small', null, [ext, sizeText(file.size)].filter(Boolean).join(' · '))),
    file.href && h('span', { class: 'mfile-dl', 'aria-hidden': 'true' }, icon('download', 20)),
    h('span', { class: 'up-bar', 'aria-hidden': 'true' }));
}

/** Se queda con los documentos que se pueden mandar y avisa de los demás. */
export function sendable(files) {
  return [...files].slice(0, 10).filter((f) => {
    const why = !f.size ? 'está vacío' : f.size > MAX ? 'pesa más de 20 MB' : RUNS_RE.test(f.name) ? 'no se puede mandar por seguridad' : null;
    if (why) toast(`«${f.name}» ${why}`, true);
    return !why;
  });
}

export const fileHeaders = (file, replyTo) => ({ 'X-File-Name': encodeURIComponent(file.name), ...(replyTo ? { 'X-Reply-To': String(replyTo) } : {}) });
