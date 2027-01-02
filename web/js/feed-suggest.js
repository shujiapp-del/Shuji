// «Sugerencias para ti» dentro de Inicio (2-ene), como el carrusel de Instagram entre publicaciones: tarjetas
// con la foto, el nombre, por qué se sugiere, «Seguir» y una X. En escritorio ya hay una columna con lo mismo,
// así que ahí no se pinta (ver .fsugg en design.css). Lo que se quita con la X no vuelve a salir en este aparato.
import { api } from './core.js';
import { avatar, h, icon, nameWithMarks, toast } from './dom.js';
import { suggestionReason } from './suggestions.js';

const KEY = 'shuji-sugg-hidden';
const hiddenSet = () => { try { return new Set(JSON.parse(localStorage.getItem(KEY) || '[]')); } catch { return new Set(); } };
const hide = (username) => {
  try { const s = hiddenSet(); s.add(username); localStorage.setItem(KEY, JSON.stringify([...s].slice(-200))); } catch { /* sin almacenamiento: solo se quita de la vista */ }
};

/** `onFollow(username, on)`: para que las publicaciones de esa persona en Inicio quiten su «Seguir». */
export function feedSuggestions({ onFollow = () => {} } = {}) {
  const box = h('section', { class: 'fsugg', hidden: true, 'aria-label': 'Sugerencias para ti' });
  const track = h('div', { class: 'fsugg-track' });
  const card = (s) => {
    const u = s.user;
    let on = false;
    const follow = h('button', { class: 'btn small primary fsugg-follow', type: 'button' }, 'Seguir');
    follow.addEventListener('click', async (e) => {
      e.preventDefault();
      follow.disabled = true;
      try {
        on = (await api('POST', `/api/follow/${encodeURIComponent(u.username)}`, { on: !on })).following;
        follow.textContent = on ? 'Siguiendo' : 'Seguir';
        follow.className = `btn small ${on ? 'soft' : 'primary'} fsugg-follow`;
        onFollow(u.username, on);
      } catch (err) { toast(err.message, true); } finally { follow.disabled = false; }
    });
    const el = h('a', { class: 'fsugg-card', href: `#/u/${encodeURIComponent(u.username)}` },
      h('button', { class: 'fsugg-x', type: 'button', 'aria-label': `Quitar la sugerencia de ${u.name}`, onClick: (e) => {
        e.preventDefault();
        hide(u.username);
        el.remove();
        if (!track.children.length) box.remove();
      } }, icon('close', 16)),
      avatar(u, { size: 72 }),
      h('b', { class: 'with-marks' }, ...nameWithMarks(u.name, u)),
      h('small', null, suggestionReason(s) || `@${u.username}`),
      follow);
    return el;
  };
  (async () => {
    const { suggestions = [] } = await api('GET', '/api/users/suggestions').catch(() => ({}));
    const skip = hiddenSet();
    const list = suggestions.filter((s) => !skip.has(s.user.username)).slice(0, 10);
    if (list.length < 2) return box.remove(); // una sola tarjeta no es un carrusel: mejor nada
    track.append(...list.map(card));
    box.replaceChildren(h('div', { class: 'fsugg-head' }, h('b', null, 'Sugerencias para ti'), h('a', { href: '#/buscar' }, 'Ver todas')), track);
    box.hidden = false;
  })();
  return box;
}
