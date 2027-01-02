// La ficha de una conversación: con quién es, lo que os habéis mandado, los grupos en común y sus ajustes.
// En el teléfono ocupa la pantalla; en un ordenador ancho se queda abierta a la derecha.
import { openPhotoViewer, photoOf } from './chat-photo.js';
import { api } from './core.js';
import { avatar, groupIcon, h, icon, lastSeenText, nameWithMarks } from './dom.js';
import { pushLayer } from './layers.js';
import { optGroup } from './options.js';
import { petSvg, TIERS } from './pet.js';

const WIDE = matchMedia('(min-width: 1280px)');
const KEY = 'chat-info';
const wasOpen = () => { try { return localStorage.getItem(KEY) === '1'; } catch { return false; } };
const remember = (on) => { try { localStorage.setItem(KEY, on ? '1' : '0'); } catch { /* se abrirá cerrada */ } };

/** `state()` da lo que cambia (silenciada, bloqueada, fijados…); `act`, lo que hace cada fila. */
export function chatInfo(root, other, state, act) {
  const el = h('aside', { class: 'ci', 'aria-label': 'Información del chat', tabindex: '-1', hidden: true });
  const path = encodeURIComponent(other.username);
  const shared = h('section', { class: 'ci-shared', hidden: true });
  const groups = h('section', { class: 'ci-groups', hidden: true });
  const top = h('div');
  const rows = h('div', { class: 'opts-menu' });
  let free = null;
  let asked = false;

  const row = (label, ic, fn, { value, danger } = {}) => h('button', { class: `opt${danger ? ' danger' : ''}`, type: 'button', onClick: fn }, icon(ic, 22), h('span', { class: 'lb' }, label), value && h('span', { class: 'vl' }, value));
  const tile = (label, ic, attrs) => h(attrs.href ? 'a' : 'button', { class: 'ci-act', type: attrs.href ? null : 'button', ...attrs }, icon(ic, 22), h('span', null, label));

  function paint() {
    const s = state();
    top.replaceChildren(
      h('div', { class: 'ci-who' }, avatar(other, { size: 104, framed: true }), h('h2', { class: 'with-marks' }, ...nameWithMarks(other.name, other)), h('p', null, `@${other.username}`), !s.blocked && lastSeenText(other) && h('p', null, lastSeenText(other))),
      h('div', { class: 'ci-acts' },
        tile('Perfil', 'user', { href: `#/u/${path}` }),
        tile('Buscar', 'search', { onClick: act.find }),
        tile(s.muted ? 'Silenciado' : 'Silenciar', s.muted ? 'bell-off' : 'bell', { onClick: act.mute, 'aria-pressed': String(s.muted) }),
        !s.blocked && tile('Fondo', 'palette', { onClick: act.background })));
    rows.replaceChildren(
      optGroup(
        row('Mensajes fijados', 'pin', act.pins, { value: s.pins ? String(s.pins) : '' }),
        row('Mensajes destacados', 'star', act.starred),
        !s.blocked && row('Mensajes programados', 'calendar', act.scheduled),
        !s.blocked && row('Mensajes temporales', 'clock', act.timer, { value: s.timer })),
      // La mascota con su cara, en el color del vínculo (no un corazón cualquiera): es lo propio de este chat.
      s.pet && optGroup(h('button', { class: 'opt ci-pet', type: 'button', onClick: act.pet }, h('span', { class: 'ci-pet-face', 'aria-hidden': 'true' }, petSvg(s.pet, s.tier, 32)), h('span', { class: 'lb' }, `${s.pet.name}, vuestra mascota`), s.streak > 0 && h('span', { class: 'vl' }, `${s.streak} ${s.streak === 1 ? 'día' : 'días'}`)),
        // 2-ene, tarde: el color de vuestros mensajes, con el punto de ese color y en qué grado va.
        TIERS[s.tier] && h('button', { class: 'opt ci-color', type: 'button', 'data-bond': s.tier, onClick: act.pet }, h('span', { class: 'ci-swatch', 'aria-hidden': 'true' }), h('span', { class: 'lb' }, 'Vuestro color'), h('span', { class: 'vl' }, `${TIERS[s.tier].hue[0].toUpperCase()}${TIERS[s.tier].hue.slice(1)}`))),
      optGroup(
        row('Vaciar chat', 'trash', act.clear, { danger: true }),
        row('Denunciar', 'flag', act.report, { danger: true }),
        row(s.blocked ? `Desbloquear a ${other.name}` : `Bloquear a ${other.name}`, 'block', act.block, { danger: !s.blocked })));
  }

  /** Las últimas fotos y los grupos en común: se piden al abrirla, no al entrar en el chat. */
  async function load() {
    if (asked) return;
    asked = true;
    const [pics, common] = await Promise.all([api('GET', `/api/chats/${path}/images`).catch(() => { asked = false; return null; }), api('GET', `/api/users/${path}/groups`).catch(() => null)]);
    if (pics) {
      const list = pics.images.slice(0, 6).map((x) => ({ id: x.id, photo: photoOf(x.body), who: x.mine ? 'Tú' : other.name, at: x.at }));
      shared.replaceChildren(h('button', { class: 'ci-head', type: 'button', onClick: act.gallery }, h('h3', null, 'Fotos, documentos y enlaces'), icon('back', 18)),
        list.length ? h('div', { class: 'ci-pics' }, ...list.map((x, i) => h('button', { type: 'button', 'aria-label': `${x.photo.video ? 'Vídeo' : 'Foto'} de ${x.who}`, onClick: () => openPhotoViewer(list, i) }, h('img', { src: x.photo.src, alt: '', loading: 'lazy' }), x.photo.secs && h('i', { 'aria-hidden': 'true' }, icon('play', 20))))) : null);
      shared.hidden = false;
    }
    if (common?.groups.length) {
      groups.replaceChildren(h('div', { class: 'ci-head' }, h('h3', null, common.groups.length === 1 ? '1 grupo en común' : `${common.groups.length} grupos en común`)),
        ...common.groups.map((g) => h('a', { class: 'row', href: `#/grupo/${g.id}` }, groupIcon(g, 44), h('div', { class: 'body' }, h('div', { class: 'name' }, g.name), h('div', { class: 'sub' }, `${g.members} ${g.members === 1 ? 'persona' : 'personas'}`)))));
      groups.hidden = false;
    }
  }

  const close = (keep) => {
    free?.();
    free = null;
    el.hidden = true;
    root.classList.remove('with-info');
    if (!keep) remember(false);
  };
  const open = () => {
    el.hidden = false;
    root.classList.add('with-info');
    paint();
    load();
    if (WIDE.matches) remember(true);
    else { free = pushLayer(el, () => close(true)); el.scrollTop = 0; el.focus({ preventScroll: true }); }
  };
  // Al estrechar la ventana, la columna se convertiría en una pantalla que nadie ha pedido.
  const onWidth = () => { if (!el.hidden) close(true); if (WIDE.matches && wasOpen()) open(); };
  WIDE.addEventListener('change', onWidth);

  el.append(h('header', { class: 'ci-top' }, h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Cerrar la información', onClick: () => close(!WIDE.matches) }, icon('back', 24), icon('close', 22)), h('h1', null, 'Información')),
    h('div', { class: 'ci-body' }, top, shared, rows, groups));
  if (WIDE.matches && wasOpen()) open();
  return { el, hidePage: () => { if (!WIDE.matches && !el.hidden) close(true); }, toggle: () => (el.hidden ? open() : close(!WIDE.matches)), refresh: () => { if (!el.hidden) paint(); }, stale: () => { asked = false; if (!el.hidden) load(); }, leave: () => { free?.(); WIDE.removeEventListener('change', onWidth); } };
}
