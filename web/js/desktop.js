// La app en un ordenador: barra lateral con todas las secciones y, en Inicio, una columna a la derecha.
// En el móvil nada de esto existe (main.js pinta la barra de abajo).
import { api, bus, store } from './core.js';
import { avatar, h, icon, nameWithMarks, toast } from './dom.js';
import { pushLayer } from './layers.js';
import { openQuick } from './quick.js';
import { suggestionReason } from './suggestions.js';

const ITEMS = [
  { id: 'inicio', label: 'Inicio', href: '#/inicio', ic: 'home' },
  { id: 'buscar', label: 'Buscar', href: '#/buscar', ic: 'search' },
  { id: 'chats', label: 'Chats', href: '#/', ic: 'chat' },
  { id: 'grupos', label: 'Grupos', href: '#/grupos', ic: 'group' },
  { id: 'actividad', label: 'Actividad', href: '#/actividad', ic: 'bell' },
  { id: 'crear', label: 'Crear', ic: 'plus' },
  { id: 'perfil', label: 'Perfil', href: '#/perfil', ic: 'user' },
];

// La estrella de la marca, con el color del texto para que se vea en claro y en oscuro.
const STAR = 'M0 -47 14 -14 0 -2zM0 -47-14 -14 0 -2zM47 0 14 14 2 0zM47 0 14 -14 2 0zM0 47-14 14 0 2zM0 47 14 14 0 2zM-47 0-14 -14-2 0zM-47 0-14 14-2 0z';
const logo = () => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '-50 -50 100 100');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'dk-star');
  svg.innerHTML = `<path fill="currentColor" d="${STAR}"/>`;
  return svg;
};

/** Menú pequeño junto al botón que lo abre (en un ordenador, una hoja desde abajo queda lejos del ratón). */
export function openPop(anchor, rows, { place = 'up' } = {}) {
  const pop = h('div', { class: 'pop', role: 'menu' }, ...rows.map((r) => (r === null ? h('hr') : h(r.href ? 'a' : 'button', { class: `pop-row${r.danger ? ' danger' : ''}`, role: 'menuitem', ...(r.href ? { href: r.href } : { type: 'button' }), onClick: () => { close(); r.run?.(); } }, icon(r.ic, 22), h('span', null, r.label), r.keys && h('kbd', null, r.keys)))));
  const back = h('div', { class: 'pop-back', onClick: () => close() });
  const wrap = h('div', { class: 'pop-wrap' }, back, pop);
  const free = pushLayer(wrap, () => close());
  const close = () => { free(); wrap.remove(); anchor.setAttribute('aria-expanded', 'false'); anchor.focus?.({ preventScroll: true }); };
  document.body.append(wrap);
  anchor.setAttribute('aria-expanded', 'true');
  const at = anchor.getBoundingClientRect();
  const box = pop.getBoundingClientRect();
  pop.style.left = `${Math.max(12, Math.min(at.left, innerWidth - box.width - 12))}px`;
  if (place === 'up') pop.style.bottom = `${innerHeight - at.top + 8}px`;
  else pop.style.top = `${Math.min(at.top, innerHeight - box.height - 12)}px`;
  if (place === 'side') pop.style.left = `${at.right + 8}px`;
  pop.querySelector('.pop-row')?.focus({ preventScroll: true });
  pop.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const all = [...pop.querySelectorAll('.pop-row')];
    all[(all.indexOf(document.activeElement) + (e.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length].focus();
  });
  return close;
}

let alerts = 0; // avisos de Actividad sin leer
let onAlerts = () => {};
const readAlerts = () => { if (store.me) api('GET', '/api/notifications/unread-count').then((d) => { alerts = d.count; onAlerts(); }).catch(() => {}); };
let watching = false;
function watchAlerts() {
  if (watching) return;
  watching = true;
  readAlerts();
  bus.on('notifications-read', () => { alerts = 0; onAlerts(); });
  for (const ev of ['reconnected', 'follow', 'visit', 'postcomment', 'mention', 'postreact', 'postrepost', 'postmention', 'commentmention', 'posttag', 'storymention', 'storyreact', 'storyvote', 'storychain', 'storyrepost', 'grouprole', 'groupmention', 'eventsoon', 'reminder', 'pollend', 'award']) bus.on(ev, readAlerts);
}

/** Pinta la barra lateral. `counts` son los mensajes sin leer; `repaint` se llama al cambiar los avisos. */
export function paintSideNav(nav, active, { counts, repaint, shell }) {
  onAlerts = repaint;
  watchAlerts();
  const more = (e) => {
    const btn = e.currentTarget;
    openPop(btn, [
      { ic: 'search', label: 'Ir a…', keys: /Mac/.test(navigator.platform) ? '⌘K' : 'Ctrl K', run: () => openQuick(shell) },
      null,
      { ic: 'gear', label: 'Ajustes', href: '#/perfil/ajustes' },
      { ic: 'bookmark', label: 'Guardado', href: '#/perfil/guardado' },
      { ic: 'theme', label: 'Aspecto', href: '#/perfil/tema' },
      { ic: 'info', label: 'Información', href: '#/informacion' },
      null,
      { ic: 'group', label: 'Cambiar de cuenta', run: () => import('./accounts.js').then((m) => m.openAccounts(shell)) },
    ]);
  };
  const create = (e) => {
    const btn = e.currentTarget;
    openPop(btn, [
      { ic: 'image', label: 'Publicación', href: '#/crear' },
      { ic: 'clock', label: 'Historia', run: () => import('./views-stories.js').then((m) => m.openCreator()) },
      { ic: 'sticker', label: 'Sticker', run: () => import('./mystickers.js').then((m) => m.openStickerMaker()) },
      { ic: 'group', label: 'Grupo', run: () => import('./views-groups.js').then((m) => m.openCreateSheet(shell)) },
    ], { place: 'side' });
  };
  nav.replaceChildren(
    h('a', { class: 'dk-logo', href: '#/inicio', 'aria-label': 'Shuji, ir a Inicio' }, logo(), h('b', null, 'Shuji')),
    ...ITEMS.map((t) => {
      const count = t.id === 'actividad' ? alerts : counts[t.id] ?? 0;
      const body = [
        h('span', { class: 'nicon' }, t.id === 'perfil' ? avatar(store.me, { size: 26 }) : icon(t.ic, 26),
          count > 0 && h('span', { class: 'count', 'aria-label': `${count} sin leer` }, count > 99 ? '99+' : String(count))),
        h('span', { class: 'nlabel' }, t.label)];
      return t.href
        ? h('a', { href: t.href, title: t.label, 'data-tab': t.id, 'aria-current': t.id === active ? 'page' : null }, ...body)
        : h('button', { type: 'button', title: t.label, 'aria-haspopup': 'menu', onClick: create }, ...body);
    }),
    h('button', { class: 'dk-more', type: 'button', title: 'Más', 'aria-haspopup': 'menu', onClick: more }, h('span', { class: 'nicon' }, icon('list', 26)), h('span', { class: 'nlabel' }, 'Más')),
  );
}

// ---------- columna derecha de Inicio ----------
export function homeRail(root) {
  const who = h('div');
  const people = h('section', { class: 'hr-box', hidden: true });
  const tags = h('section', { class: 'hr-box', hidden: true });
  const el = h('aside', { class: 'home-rail', 'aria-label': 'Tu cuenta y sugerencias' }, h('div', { class: 'hr-in' }, who, people, tags,
    h('p', { class: 'hr-foot' }, h('a', { href: '#/informacion' }, 'Información'), h('a', { href: '#/perfil/privacidad' }, 'Privacidad'), h('a', { href: '#/perfil/ajustes' }, 'Ajustes'))));
  const paintMe = () => who.replaceChildren(h('div', { class: 'hr-row hr-me' },
    h('a', { class: 'hr-who', href: '#/perfil' }, avatar(store.me, { size: 48 }), h('span', null, h('b', null, store.me.username), h('small', null, store.me.name))),
    h('button', { class: 'text-btn', type: 'button', onClick: () => import('./accounts.js').then((m) => m.openAccounts(root)) }, 'Cambiar')));
  paintMe();
  api('GET', '/api/users/suggestions').then(({ suggestions }) => {
    const list = suggestions.slice(0, 5);
    if (!list.length) return;
    people.hidden = false;
    people.append(h('div', { class: 'hr-head' }, h('h2', null, 'Sugerencias para ti'), h('a', { href: '#/buscar' }, 'Ver todas')), ...list.map((s) => {
      const { user } = s;
      let on = false;
      const btn = h('button', { class: 'text-btn', type: 'button', onClick: async () => {
        btn.disabled = true;
        try {
          await api('POST', `/api/follow/${encodeURIComponent(user.username)}`, { on: !on });
          on = !on;
          btn.textContent = on ? 'Siguiendo' : 'Seguir';
          btn.classList.toggle('off', on);
        } catch (err) { toast(err.message, true); }
        btn.disabled = false;
      } }, 'Seguir');
      return h('div', { class: 'hr-row' }, h('a', { class: 'hr-who', href: `#/u/${encodeURIComponent(user.username)}` }, avatar(user, { size: 40 }), h('span', null, h('b', { class: 'with-marks' }, ...nameWithMarks(user.username, user)), h('small', null, suggestionReason(s) || user.name))), btn);
    }));
  }).catch(() => {});
  api('GET', '/api/hashtags/trending').then(({ trending }) => {
    const list = trending.slice(0, 4);
    if (!list.length) return;
    tags.hidden = false;
    tags.append(h('div', { class: 'hr-head' }, h('h2', null, 'Tendencias')), ...list.map((t) => h('a', { class: 'hr-tag', href: `#/tag/${encodeURIComponent(t.tag)}` }, h('b', null, `#${t.label ?? t.tag}`), h('small', null, `${t.count} ${t.count === 1 ? 'uso' : 'usos'} esta semana`))));
  }).catch(() => {});
  return el;
}
