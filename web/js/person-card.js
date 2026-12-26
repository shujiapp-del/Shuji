// La ficha de una persona dentro de una conversación: «:user:nombre:». Como «Contacto» en WhatsApp o enviar un perfil en Instagram.
import { api } from './core.js';
import { avatar, h, nameWithMarks } from './dom.js';
import { grew } from './msg-motion.js';
import { openTagPeople } from './people-pick.js';
import { openSendTo } from './send-to.js';

export const USER_RE = /^:user:([a-z0-9._]{3,20}):$/;
const cache = new Map();

/** `big`: la tarjeta de la conversación; si no, una línea para listas. */
export function sharedUserEl(body, { big = false } = {}) {
  const name = USER_RE.exec(body ?? '')?.[1];
  if (!name) return null;
  const el = h('a', { class: `sharecard person${big ? ' big' : ''}`, href: `#/u/${encodeURIComponent(name)}`, 'aria-label': `Perfil de ${name}` });
  const paint = (u, sub) => el.replaceChildren(h('span', { class: 'pc-who' }, avatar(u, { size: big ? 48 : 40 }), h('span', { class: 'sc-body' }, h('b', { class: 'with-marks' }, ...nameWithMarks(u.name, u)), h('small', null, sub))), ...(big ? [h('span', { class: 'pc-go' }, 'Ver perfil')] : []));
  paint({ username: name, name }, `@${name}`);
  if (!cache.has(name)) cache.set(name, api('GET', `/api/users/${encodeURIComponent(name)}`).then((d) => d.user).catch(() => { cache.delete(name); return null; }));
  cache.get(name).then((u) => {
    if (u) paint(u, `@${u.username}`);
    else { el.classList.add('gone'); el.removeAttribute('href'); paint({ username: name, name }, 'Ya no está disponible'); el.querySelector('.pc-go')?.remove(); }
    if (big) grew(el);
  });
  return el;
}

/** Elegir a quién enseñar en esta conversación. `send(cuerpo)` lo manda. */
export const pickPersonToSend = (root, send) => openTagPeople(root, [], (u) => send(`:user:${u.username}:`), 'Enviar un perfil', true);
/** Mandar el perfil de `user` a un chat o a un grupo. */
export const sendProfile = (root, user) => openSendTo(root, 'Enviar perfil', `:user:${user.username}:`);
