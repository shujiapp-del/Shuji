// Tarjeta de un enlace dentro del mensaje: foto, título, descripción y web, encima del texto (como en WhatsApp).
// Los datos los prepara el servidor (server/link-preview.ts); si no hay nada que enseñar, el enlace se queda solo.
import { api } from './core.js';
import { findLinks, openLink } from './decor.js';
import { h, icon } from './dom.js';
import { isPlain } from './msg-kinds.js';
import { grew } from './msg-motion.js';

const known = new Map(); // dirección -> datos ya recibidos (null: no tiene), para que al repintar salga al instante
const asked = new Map();
const ask = (href) => {
  if (!asked.has(href)) asked.set(href, api('GET', `/api/link-preview?url=${encodeURIComponent(href)}`).then((d) => { known.set(href, d.preview); }).catch(() => { asked.delete(href); }));
  return asked.get(href);
};

function fill(el, p) {
  const wide = p.image && p.image.w >= 280 && p.image.w / p.image.h >= 1.2;
  const pic = p.image && h('span', { class: 'lk-pic', style: wide ? { 'aspect-ratio': String(Math.min(2, p.image.w / p.image.h)) } : null }, h('img', { src: p.image.src, alt: '', loading: 'lazy', decoding: 'async' }));
  el.classList.toggle('wide', !!wide);
  el.setAttribute('aria-label', `Enlace: ${p.title}, ${p.site}`);
  el.replaceChildren(...[pic, h('span', { class: 'lk-body' }, h('b', null, p.title), p.text && h('span', { class: 'lk-text' }, p.text), h('small', null, icon('link', 13), p.site))].filter(Boolean));
  el.hidden = false;
}

/** La tarjeta del primer enlace a otra web que lleve el texto, o null. */
export function linkCardEl(body) {
  if (!isPlain(body)) return null;
  const link = findLinks(body).find(({ url }) => url.origin !== location.origin);
  if (!link) return null;
  const { href } = link.url;
  if (known.get(href) === null) return null;
  const el = h('button', { class: 'lkcard', type: 'button', hidden: true, onClick: (e) => { e.stopPropagation(); openLink(link.url); } });
  if (known.has(href)) fill(el, known.get(href));
  else ask(href).then(() => { if (known.get(href) && el.isConnected) { fill(el, known.get(href)); grew(el); } });
  return el;
}
