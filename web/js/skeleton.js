// Lo que se ve mientras llega el contenido: la forma de la pantalla, en gris, como en Instagram. Con buena conexión no llega
// a salir (hay un pequeño margen); con mala, se sabe adónde se ha entrado y se puede volver atrás.
import { store } from './core.js';
import { avatar, groupIcon, h, icon } from './dom.js';

const bar = (w, t = 14) => h('i', { class: 'sk', style: { width: w, height: `${t}px` } });
const disc = (s) => h('i', { class: 'sk sk-disc', style: { width: `${s}px`, height: `${s}px` } });
const wrap = (cls, ...kids) => h('div', { class: `skeleton ${cls}`, role: 'status', 'aria-label': 'Cargando' }, ...kids);
const W = ['46%', '62%', '38%', '54%', '44%', '58%', '40%', '50%'];

/** Filas de una lista: foto, nombre y una línea. */
export const skelRows = (n = 7, size = 48) => wrap('sk-rows', ...Array.from({ length: n }, (_, i) => h('div', { class: 'sk-row' }, disc(size), h('div', null, bar(W[i % 8]), bar(W[(i + 3) % 8], 12)))));
/** Publicaciones de Inicio. */
export const skelPosts = (n = 2) => wrap('sk-posts', ...Array.from({ length: n }, () => h('div', null, h('div', { class: 'sk-row' }, disc(40), h('div', null, bar('38%'), bar('26%', 12))), h('i', { class: 'sk sk-photo' }), h('div', { class: 'sk-lines' }, bar('70%'), bar('44%')))));
/** Cuadrícula de un perfil. */
export const skelGrid = (n = 9) => wrap('sk-grid', ...Array.from({ length: n }, () => h('i', { class: 'sk' })));

const back = (href) => h('a', { class: 'icon-btn', href, 'aria-label': 'Volver' }, icon('back'));

/** Pantalla entera para las que no pintan nada hasta tener los datos. Lo que ya se sabe (nombre y foto) se enseña de verdad. */
export function skelScreen(hash) {
  const [, a, b, c] = hash.split('/').map((x) => { try { return decodeURIComponent(x); } catch { return x; } });
  if ((a === 'chat' && b) || (a === 'grupo' && b && !c)) {
    const u = a === 'chat' && store.chats.find((x) => x.user.username === b)?.user;
    const g = a === 'grupo' && store.groups.find((x) => String(x.id) === b);
    const name = u?.name ?? g?.name;
    const sides = [['them', 46], ['them', 62], ['mine', 38], ['them', 54], ['mine', 66], ['mine', 30]];
    return wrap('sk-chat', h('header', { class: 'chat-head' }, back(a === 'chat' ? '#/' : '#/grupos'), u ? avatar(u, { size: 40 }) : g ? groupIcon(g, 40) : disc(40), name ? h('b', { class: 'sk-name' }, name) : bar('34%')),
      h('div', { class: 'sk-msgs' }, ...sides.map(([side, w]) => h('i', { class: `sk ${side}`, style: { width: `${w}%` } }))));
  }
  if (a === 'u' && b && !c) {
    return wrap('sk-profile', h('header', { class: 'top has-back' }, back('#/buscar'), h('h1', null, b)),
      h('div', { class: 'sk-head' }, disc(88), ...[0, 1, 2].map(() => h('div', null, bar('28px', 16), bar('56px', 12)))),
      h('div', { class: 'sk-lines' }, bar('40%', 16), bar('70%')), h('div', { class: 'sk-btns' }, bar('100%', 44), bar('100%', 44)), skelGrid());
  }
  return null;
}
