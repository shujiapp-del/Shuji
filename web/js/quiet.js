// Silenciar a alguien: la hoja con sus dos interruptores y la lista de Privacidad.
import { api, bus } from './core.js';
import { avatar, emptyArt, h, nameWithMarks, toast } from './dom.js';
import { optGroup, optSwitch, pageHead } from './options.js';
import { openSheet } from './sheet.js';

const note = (t) => h('p', { class: 'opts-note' }, t);
const path = (user) => `/api/users/${encodeURIComponent(user.username)}/quiet`;

/** `onChange({ posts, stories })` se llama con cada cambio ya guardado. */
export async function openQuiet(root, user, onChange = () => {}) {
  let now;
  try { now = await api('GET', path(user)); } catch (err) { toast(err.message, true); return; }
  const set = (key) => async (on) => {
    try { now = await api('PUT', path(user), { [key]: on }); } catch (err) { toast(err.message, true); return; }
    if (key === 'stories') bus.emit('storiesreload');
    onChange(now);
  };
  openSheet(root, `Silenciar a ${user.name}`, h('div', null,
    optGroup(
      optSwitch({ label: 'Publicaciones', get: () => now.posts, set: set('posts') }),
      optSwitch({ label: 'Historias', get: () => now.stories, set: set('stories') })),
    note('Dejará de salirte en Inicio. En su perfil lo verás todo, y no se enterará.')));
}

/** Privacidad › Personas silenciadas. */
export async function quietView(root) {
  const list = h('div', { class: 'ct-list people' });
  root.append(pageHead('Personas silenciadas', '#/perfil/privacidad'), list);
  let people;
  try { ({ people } = await api('GET', '/api/me/quiet')); } catch (err) { list.append(h('p', { class: 'error pad' }, err.message)); return; }
  const what = (p) => (p.posts && p.stories ? 'Publicaciones e historias' : p.posts ? 'Publicaciones' : 'Historias');
  const paint = () => {
    if (!people.length) { list.replaceChildren(h('div', { class: 'empty' }, emptyArt('bell-off'), h('h2', null, 'No has silenciado a nadie'), h('p', null, 'Desde el perfil de una persona puedes dejar de ver sus publicaciones o sus historias en Inicio.'))); return; }
    list.replaceChildren(...people.map((p) => h('div', { class: 'ct-row' },
      h('a', { class: 'ct-item', href: `#/u/${encodeURIComponent(p.user.username)}` }, avatar(p.user, { size: 48 }), h('span', { class: 'ct-t' }, h('b', { class: 'with-marks' }, ...nameWithMarks(p.user.name, p.user)), h('span', { class: 'ct-body' }, what(p)))),
      h('button', { class: 'btn soft small', type: 'button', onClick: () => openQuiet(root, p.user, (n) => { Object.assign(p, n); people = people.filter((x) => x.posts || x.stories); paint(); }) }, 'Cambiar'))));
  };
  paint();
}
