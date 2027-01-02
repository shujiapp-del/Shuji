// Pantallas: perfil (propio y de otras personas) y editar perfil.
import { postsSection, profileSocial } from './views-feed.js';
import { api, bus, getDecor, invalidateDecor, store, upload, gone } from './core.js';
import { openCropper } from './cropper.js';
import { openOverlayEditor } from './overlay-editor.js';
import { openReport, setBlocked } from './safety.js';
import { coverThumb } from './covers-ambient.js';
import { openAccounts } from './accounts.js';
import { emptyArt, avatar, awardChip, cover, darken, dayLabel, h, hexBadge, hour, icon, lastSeenText, nameWithMarks, toast, verifiedMark } from './dom.js';
import './time-limit.js';
import { sendProfile } from './person-card.js';
import { effectLayer, noteBubble, richText, stickerEl, stickerRow } from './decor.js';
import './push.js';
import { confirmSheet, openSheet } from './sheet.js';
import { leaveGuard, clearLeaveGuard } from './leave-guard.js';
import { makeJpeg } from './resize.js';
import { anonOpenFor, openAnonSend } from './views-anon.js';
import { ACCENTS, THEMES, getAccent, getTheme, setAccent, setTheme, TEXT_SIZES, getTextSize, setTextSize } from './theme.js';
import './drafts.js';
import { awardStrip, awardsBoard, loadAwards } from './awards.js';
import { optGroup, optRow, optSwitch, pickOne } from './options.js';
import { qrEl } from './qr.js';
import { highlightsRow, storyRing } from './views-stories.js';

// Dúos de portada: antes había seis colores planos y muy saturados ("horribles", como dijo la
// persona), y luego un dúo vivo (violeta) de entrada que seguía sin convencer ("los colores la
// cagan mucho"). Ahora el que se ve al entrar es "Grafito": un gris que casi se funde con el fondo
// — normal, discreto, no un cartel — y los colores con más carácter quedan como opción, para quien
// sí quiera destacar, no como algo que se le impone a todo el mundo. `c` es el principal (también
// tiñe el nombre, el aro del avatar, etc.) y `c2` el secundario, solo de la portada.
const COVER_DUOS = [
  { name: 'Grafito', c: '#9AA3C4', c2: '#17151F' },
  { name: 'Medianoche', c: '#5B6EF0', c2: '#161A3D' },
  { name: 'Violeta', c: '#8F7BF6', c2: '#2B2250' },
  { name: 'Atardecer', c: '#FF8A5C', c2: '#4A1E3A' },
  { name: 'Coral', c: '#FF6F91', c2: '#3A1530' },
  { name: 'Esmeralda', c: '#2FD9A8', c2: '#0E2E2A' },
  { name: 'Cian', c: '#4FD1FF', c2: '#132B3D' },
  { name: 'Dorado', c: '#FFC83D', c2: '#3A2A10' },
];

/** Portada con el efecto animado del perfil encima. */
function styledCover(user) {
  const el = cover(user.cover);
  const fx = effectLayer(user.effect);
  if (fx) el.append(fx);
  return el;
}

/** La placa: la portada enmarcada (con el corte grande del shuriken arriba a la derecha).
 * `bare`: en el perfil real (no en la vista previa del editor), una portada sin foto ni vídeo
 * propios —el degradado genérico de color— no se pinta: se pidió varias veces que "los colores"
 * dejaran de ser lo primero que se ve, y la referencia que se pasó (perfil real de Instagram) no
 * tiene portada de color en absoluto, solo la foto y las estadísticas desde arriba. La portada
 * sigue existiendo como función (se ve y se elige en Editar perfil, y una foto o vídeo SUBIDO por
 * la persona sí se sigue mostrando ahí) — solo el relleno de color por defecto, que nadie pidió
 * ver, deja de pintarse en la pantalla real. */
const plate = (coverEl, extra, bare) => h('div', { class: `pplate${bare ? ' bare' : ''}` }, coverEl, extra);

// Emoji por efecto, para que el selector (y esta hoja) se lean de un vistazo en vez de solo texto.
const EFFECT_EMOJI = { none: '✦', sparkles: '✨', hearts: '💗', snow: '❄️', confetti: '🎉', bubbles: '🫧', rain: '🌧️', leaves: '🍂', stars: '⭐', music: '🎵', fireflies: '✨', embers: '🔥', galaxy: '🌌', sakura: '🌸', aurora: '🌈', butterflies: '🦋', clovers: '🍀', paws: '🐾', ghosts: '👻', bats: '🦇', fireworks: '🎆', lightning: '⛈️', matrix: '💻', diamonds: '💎', shuriken: '🗡️', fire: '🔥', rockets: '🚀', planets: '🪐' };

/** Bio limpia a máximo 3 líneas, con "Ver más/Ver menos" si no entra — nunca un muro de texto
 *  debajo del nombre. Se mide después de montar, porque el recorte depende del ancho real. */
function bioBlock(text) {
  const p = h('p', { class: 'bio clamp' }, richText(text, [...text.matchAll(/@([a-z0-9._]{3,20})/gi)].map((m) => m[1])));
  const more = h('button', { class: 'bio-more', type: 'button', hidden: true }, 'Ver más');
  more.addEventListener('click', () => {
    const open = p.classList.toggle('open');
    more.textContent = open ? 'Ver menos' : 'Ver más';
  });
  requestAnimationFrame(() => { if (p.scrollHeight > p.clientHeight + 1) more.hidden = false; });
  return h('div', { class: 'bio-wrap' }, p, more);
}

/** Cabecera del perfil: foto y tres cifras centradas; debajo, nombre, biografía y enlace.
 *  El nombre de usuario va en la barra de arriba (ver `bar` en profileView). */
function headCard(root, user, self, extras = {}, statsEl) {
  const status = self || user.limited || !lastSeenText(user) ? null : h('span', { class: `status${user.online ? ' on' : ''}` }, lastSeenText(user));
  return h('div', { class: 'ph-user' },
    // 2-ene: la nota va centrada encima de la foto, tocándola, como en Instagram; antes ocupaba su propia fila a la
    // izquierda y dejaba la foto y las cifras descolgadas.
    h('div', { class: `ph-top${extras.note ? ' has-note' : ''}` },
      h('div', { class: 'avatar-wrap' }, extras.note && h('div', { class: 'note-above' }, noteBubble(extras.note, { big: false })), storyRing(avatar(user, { size: 88, framed: true }), user, extras.story),
        self && h('button', { class: 'ph-plus', type: 'button', 'aria-label': 'Añadir a tu historia', onClick: () => import('./views-stories.js').then((m) => m.openCreator()) }, icon('plus', 18))),
      statsEl),
    h('div', { class: 'ph-info' },
      h('div', { class: 'ph-name' },
        h('h2', { class: `name with-marks${user.nameStyle && user.nameStyle !== 'none' ? ` ns-${user.nameStyle}` : ''}`, style: { '--tint': user.nameColor || user.cover?.color || '#8F7BF6' } }, ...nameWithMarks(user.name, user)),
        extras.awards, user.pronouns && h('small', null, user.pronouns)),
      extras.category && h('span', { class: 'ph-cat' }, extras.category),
      user.bio ? bioBlock(user.bio) : self && h('a', { class: 'bio-add', href: '#/perfil/editar' }, 'Añadir biografía'),
      profileLinks(root, user.links ?? []),
      songPill(user.song),
      status, followedByLine(user), extras.newFollowersHint, extras.stickerRow,
      user.limited && h('p', { class: 'hint' }, 'Esta persona solo muestra su perfil completo a quien ya habla con ella.')));
}

/** «Le siguen Ana, Beto y 3 más» (2-ene), como el «Seguido por» de Instagram: quién de la gente que sigues
 *  sigue también a esta cuenta. Da confianza antes de seguir a alguien y lleva a su lista de seguidores. */
function followedByLine(user) {
  const f = user.followedBy;
  if (!f?.count || !f.sample?.length) return null;
  const names = f.sample.slice(0, 2).map((u) => u.name);
  const rest = f.count - names.length;
  const parts = [];
  names.forEach((n, i) => { if (i) parts.push(rest > 0 || i < names.length - 1 ? ', ' : ' y '); parts.push(h('b', null, n)); });
  if (rest > 0) parts.push(` y ${rest} más`);
  return h('a', { class: 'ph-mutual', href: `#/u/${encodeURIComponent(user.username)}/seguidores` },
    h('span', { class: 'ph-mutual-av', 'aria-hidden': 'true' }, ...f.sample.slice(0, 3).map((u) => avatar(u, { size: 20 }))),
    h('span', { class: 'ph-mutual-t' }, f.count === 1 ? 'Le sigue ' : 'Le siguen ', ...parts));
}

/** La canción del perfil: una píldora con la nota y el título que abre la canción en su plataforma. */
function songPill(song) {
  if (!song?.url) return null;
  return h('a', { class: 'ph-song', href: song.url, target: '_blank', rel: 'noopener noreferrer nofollow', 'aria-label': `Escuchar ${song.label} en ${song.service}` },
    h('span', { class: 'ph-song-ic', 'aria-hidden': 'true' }, icon('music', 14)), h('span', { class: 'ph-song-t' }, song.label), h('small', null, song.service));
}

/** Enlaces del perfil: uno se abre directamente; si hay más, «ejemplo.es y 2 más» abre la lista. */
function profileLinks(root, links) {
  if (!links.length) return null;
  const a = (l, cls) => h('a', { class: cls, href: l.url, target: '_blank', rel: 'noopener noreferrer nofollow' }, icon('link', 18), h('span', null, l.title));
  if (links.length === 1) return a(links[0], 'ph-link');
  return h('button', { class: 'ph-link', type: 'button', onClick: () => openSheet(root, 'Enlaces', h('div', null, ...links.map((l) => h('a', { class: 'opt', href: l.url, target: '_blank', rel: 'noopener noreferrer nofollow' }, icon('link', 22), h('span', { class: 'tx' }, l.title, h('small', null, new URL(l.url).hostname.replace(/^www\./, ''))))))) },
    icon('link', 18), h('span', null, `${links[0].title} y ${links.length - 1} más`));
}

/** Datos de la categoría (horario, ubicación, género…): una línea que abre el detalle. Sin datos no ocupa nada. */
function purposeCard(root, user, purposes) {
  const p = (purposes ?? []).find((x) => x.id === user.purpose);
  if (!p) return null;
  const data = user.purposeData ?? {};
  // Propósito "Otro": sin campos fijos — los pares etiqueta/valor los escribió la propia persona.
  const filled = p.custom
    ? (Array.isArray(data.items) ? data.items : []).map((it) => ({ key: it.key, label: it.key, value: it.value }))
    : p.fields.filter((f) => data[f.key]).map((f) => ({ key: f.key, label: f.label, value: data[f.key] }));
  if (!filled.length) return null;
  const openInfo = () => openSheet(root, p.label, h('div', null, ...filled.map((f) => h('div', { class: 'opt' }, h('span', { class: 'tx' }, h('small', null, f.label), f.value)))));
  return h('button', { class: 'ph-data', type: 'button', onClick: openInfo }, h('span', null, filled.map((f) => f.value).join(', ')), icon('back', 16));
}

const BADGE_LABELS = { pioneer: 'Pionero', voice: 'Voz del grupo', veteran: 'Veterano' };

/** Vitrina de logros: junta insignias y roles de todos los grupos en un solo sitio del perfil, con hasta 6 destacados. */
function vitrinaSection(user, self) {
  const box = h('div', { class: 'ach vitrina' });
  let data = null;
  let busy = false;

  const chip = (item) =>
    item.isBadge
      ? h('span', { class: 'gaward', style: { '--c': item.color }, title: `${item.name} · ${item.groupName}` }, h('i', null, item.emoji), item.name)
      : h('span', { class: 'grole', style: { '--c': item.color }, title: item.groupName }, item.name);

  // Lo destacado se presume, no se repasa de corrido: ícono con el molde hexagonal (igual que
  // Conexiones) en vez del chip de texto plano que usan las listas densas de grupos/chat.
  const showcaseItem = (item) =>
    h('div', { class: 'showcase-it', title: `${item.name} · ${item.groupName}` },
      hexBadge(item.color, item.isBadge ? item.emoji : item.name[0]?.toUpperCase(), 48),
      h('span', { class: 'showcase-label' }, item.name));

  async function togglePin(item) {
    if (busy || !data) return;
    const pinned = data.pins.includes(item.key);
    if (!pinned && data.pins.length >= 6) {
      toast('Como mucho 6 destacados. Quita uno para fijar otro.', true);
      return;
    }
    busy = true;
    try {
      const pins = pinned ? data.pins.filter((k) => k !== item.key) : [...data.pins, item.key];
      const r = await api('PUT', '/api/me/vitrina-pins', { pins });
      data.pins = r.pins;
      paint();
    } catch (err) {
      toast(err.message, true);
    } finally {
      busy = false;
    }
  }

  function paint() {
    if (!data) return;
    if (data.hidden) {
      box.replaceChildren(self ? null : h('div', { class: 'ach hidden' }, icon('lock', 22), `${user.name} prefiere no mostrar su vitrina`));
      return;
    }
    const items = [...data.badges.map((b) => ({ ...b, isBadge: true })), ...data.roles.map((r) => ({ ...r, isBadge: false }))];
    const pinnedItems = data.pins.map((k) => items.find((i) => i.key === k)).filter(Boolean);
    // sin nada que enseñar no se pinta una caja vacía: a otras personas solo les sale si hay destacados,
    // y a ti solo si ya tienes algo que destacar (si no, "Tus logros" de más abajo explica cómo conseguirlo)
    if (!pinnedItems.length && (!self || !items.length)) {
      box.replaceChildren();
      return;
    }
    box.replaceChildren(
      h('h3', null, h('span', null, 'Vitrina de logros'), self && h('span', { class: 'hint' }, `${data.pins.length}/6 destacados`)),
      pinnedItems.length
        ? h('div', { class: 'vitrina-pinned showcase' }, ...pinnedItems.map(showcaseItem))
        : h('p', { class: 'hint' }, self ? (items.length ? 'Toca una insignia o rol de abajo para destacarlo aquí (hasta 6).' : 'Consigue insignias o roles en tus grupos para destacarlos aquí.') : 'Sin destacados todavía.'),
      self && items.length
        ? h(
            'div',
            { class: 'vitrina-all' },
            ...items.map((item) => {
              const pinned = data.pins.includes(item.key);
              return h('button', { class: `vitrina-pick${pinned ? ' on' : ''}`, type: 'button', 'aria-pressed': String(pinned), title: pinned ? 'Quitar de destacados' : 'Fijar como destacado', onClick: () => togglePin(item) }, chip(item), icon('star', 13));
            }),
          )
        : null,
    );
  }

  api('GET', `/api/users/${encodeURIComponent(user.username)}/vitrina`).then((d) => { data = d; paint(); }).catch(() => {});
  return box;
}

// Versión pequeña (256 px) de tu foto: es la que se pinta en listas, chats y notificaciones.
// Si falla, no pasa nada: la foto original sigue funcionando.
async function sendSmallAvatar(blob) {
  try {
    const small = await makeJpeg(blob, 256, 0.85);
    if (!small) return;
    const { user } = await upload('PUT', '/api/me/avatar/small', small);
    store.me = user;
  } catch {}
}

/** Guarda una foto de perfil ya recortada, con su versión pequeña. */
export async function saveAvatar(blob) {
  const { user } = await upload('PUT', '/api/me/avatar', blob);
  store.me = user;
  await sendSmallAvatar(blob);
}

// Fotos subidas antes de existir la versión pequeña: se genera una vez por sesión al abrir tu perfil.
const avatarBackfilled = new Set();
async function backfillAvatar() {
  const me = store.me;
  if (!me.photo || me.photo.includes('&s=1') || avatarBackfilled.has(me.username)) return;
  avatarBackfilled.add(me.username);
  try {
    const blob = await fetch(me.photo, { credentials: 'include' }).then((r) => (r.ok ? r.blob() : null));
    if (blob) await sendSmallAvatar(blob);
  } catch {}
}

/** «Completa tu perfil»: lo que falta en una cuenta recién hecha, con un paso por tarjeta. Desaparece al terminar o al quitarla. */
function firstSteps(user) {
  const key = `shuji-pasos-${user.username}`;
  const box = h('section', { class: 'steps', hidden: true, 'aria-label': 'Completa tu perfil' });
  try { if (localStorage.getItem(key)) return { el: box, paint: () => {} }; } catch { /* sin almacenamiento: se enseña */ }
  const paint = ({ following, posts }) => {
    const all = [
      { done: !!user.photo, ic: 'camera', title: 'Pon una foto', sub: 'Para que tus amigos te reconozcan.', act: 'Añadir foto', href: '#/perfil/editar' },
      { done: !!user.bio, ic: 'edit', title: 'Escribe tu biografía', sub: 'Cuenta algo sobre ti.', act: 'Escribir', href: '#/perfil/editar' },
      { done: following > 0, ic: 'user-plus', title: 'Sigue a gente', sub: 'Verás lo que publican en Inicio.', act: 'Buscar gente', href: '#/buscar' },
      { done: posts > 0, ic: 'image', title: 'Publica algo', sub: 'Una foto, un vídeo o una idea.', act: 'Publicar', href: '#/crear' },
    ];
    const left = all.filter((x) => !x.done);
    box.hidden = !left.length;
    if (!left.length) { try { localStorage.setItem(key, '1'); } catch { /* da igual */ } return; }
    const drop = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Quitar esta sección', onClick: () => { box.hidden = true; try { localStorage.setItem(key, '1'); } catch { /* volverá la próxima vez */ } } }, icon('close', 20));
    // Con un solo paso pendiente basta una línea: una tarjeta grande empujaría las publicaciones fuera de la pantalla.
    if (left.length === 1) {
      const [x] = left;
      box.classList.add('one');
      return void box.replaceChildren(h('span', { class: 'step-ic', 'aria-hidden': 'true' }, icon(x.ic, 22)), h('b', null, x.title), h('a', { class: 'btn soft small', href: x.href }, x.act), drop);
    }
    box.classList.remove('one');
    box.replaceChildren(
      h('div', { class: 'steps-head' }, h('div', null, h('h2', null, 'Completa tu perfil'), h('p', null, `${all.length - left.length} de ${all.length} hechos`)),
        drop),
      h('div', { class: 'steps-row' }, ...left.map((x) => h('div', { class: 'step' }, h('span', { class: 'step-ic', 'aria-hidden': 'true' }, icon(x.ic, 26)), h('b', null, x.title), h('p', null, x.sub), h('a', { class: 'btn soft small', href: x.href }, x.act)))));
  };
  return { el: box, paint };
}

export async function profileView(root, username) {
  const self = !username || username === store.me.username;
  if (self) backfillAvatar();
  let user = store.me;
  if (!self) {
    try {
      ({ user } = await api('GET', `/api/users/${encodeURIComponent(username)}`));
    } catch (err) {
      if (!gone(err)) throw err;
      root.append(h('header', { class: 'top has-back' }, h('a', { class: 'icon-btn', href: '#/buscar', 'aria-label': 'Volver' }, icon('back')), h('h1', null, 'Perfil')), h('div', { class: 'empty' }, h('h2', null, 'No encontramos esa cuenta'), h('p', null, err.message)));
      return;
    }
  }

  const head = h('div', { class: 'phead' });
  const purposeBox = h('div');
  let story = null;
  const steps = self ? firstSteps(user) : null;
  const social = profileSocial(user, self, (d) => { steps?.paint(d); if (d.story) { story = d.story; paint(); } });
  social.stats.classList.add('inline');
  let note = null;
  let catalog = [];
  let purposes = [];
  // El botón de ajustes (☰) se arma más abajo, junto con la lista que abre — pero vive aquí arriba,
  // sobre la portada, como en TikTok/Instagram. `paint` lo pinta cada vez que repinta la cabecera;
  // antes de que exista todavía (primer pintado) simplemente no se muestra nada en su lugar.
  // Barra: volver (en perfiles ajenos), nombre de usuario y acciones.
  const goBack = () => (history.length > 1 ? history.back() : (location.hash = '#/buscar'));
  let menuBtn = null;
  const bar = () => h('div', { class: 'ph-bar' },
    !self && h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Volver', onClick: goBack }, icon('back')),
    self ? h('h1', null, h('button', { class: 'acc-name', type: 'button', 'aria-label': `${user.username}, cambiar de cuenta`, onClick: () => openAccounts(root) }, h('span', null, user.username), icon('down', 20))) : h('h1', null, user.username), menuBtn);
  let awardData = null; // logros: la pestaña y, junto al nombre, los que se han elegido
  const paint = () => {
    head.replaceChildren(plate(styledCover(user), bar(), true), headCard(root, user, self, { awards: awardData && awardStrip(root, awardData, user, self, paintAwards), note, story, category: purposes.find((x) => x.id === user.purpose && !x.custom)?.label ?? (user.accountType === 'business' ? 'Negocio' : null), stickerRow: stickerRow(user.stickers ?? [], catalog), newFollowersHint: social.newFollowersHint }, social.stats));
    purposeBox.replaceChildren(purposeCard(root, user, purposes) ?? '');
    requestAnimationFrame(aura);
  };
  // 2-ene: el efecto (destellos, nieve…) sin portada propia ya no cae sobre las cifras, el nombre y la bio: se queda
  // como un halo alrededor de la foto. El CSS dibuja una máscara redonda centrada en la foto con estas medidas.
  const aura = () => {
    const box = head.querySelector('.pplate.bare > .cover.cover-aurora');
    const av = head.querySelector('.avatar-wrap');
    if (!box || !av || !box.querySelector('.fxp')) return;
    const a = av.getBoundingClientRect(), b = box.getBoundingClientRect();
    box.style.setProperty('--fx-x', `${Math.round(a.left - b.left + a.width / 2)}px`);
    box.style.setProperty('--fx-y', `${Math.round(a.top - b.top + a.height / 2)}px`);
    box.style.setProperty('--fx-r', `${Math.round(a.width / 2)}px`);
  };
  new ResizeObserver(() => aura()).observe(head);
  paint();
  // nota, stickers, propósito y logros llegan un instante después (no frenan la pantalla)
  const achBox = h('div');
  getDecor().then((d) => { catalog = d.stickers; purposes = d.purposes ?? []; paint(); }).catch(() => {});
  api('GET', `/api/users/${encodeURIComponent(user.username)}/note`).then((d) => { note = d.note; paint(); }).catch(() => {});
  loadAchievements();
  const boardBox = h('div');
  const paintAwards = () => { boardBox.replaceChildren(awardsBoard(root, awardData, user, self, paintAwards) ?? ''); paint(); };
  if (!user.limited) loadAwards(user).then((d) => { awardData = d; paintAwards(); }).catch(() => {});

  async function loadAchievements() {
    try {
      const data = await api('GET', `/api/users/${encodeURIComponent(user.username)}/achievements`);
      paintAchievements(data);
    } catch {}
  }

  function paintAchievements(data) {
    if (data.hidden) {
      achBox.replaceChildren(self ? null : h('div', { class: 'ach hidden' }, icon('lock', 22), `${user.name} prefiere no mostrar sus logros`));
      return;
    }
    const visible = store.me.privacy?.achievements !== false;
    const toggle = self && h('button', { class: 'chip ach-toggle', type: 'button', 'aria-pressed': String(visible), onClick: async () => {
      try {
        const { user: me } = await api('PATCH', '/api/me', { privacy: { achievements: !visible } });
        store.me = me;
        toast(me.privacy.achievements ? 'Tus logros se ven' : 'Tus logros están ocultos');
        loadAchievements();
      } catch (err) {
        toast(err.message, true);
      }
    } }, icon(visible ? 'eye' : 'eyeoff', 16), visible ? 'Visibles' : 'Ocultos');
    const header = h('h3', null, h('span', null, self ? 'De tus grupos' : 'En grupos que compartís'), toggle);
    if (!data.groups.length) {
      // Sin logros todavía: tú ves una línea que explica de dónde salen (sin caja ni promoción);
      // a otras personas no se les muestra nada, como antes.
      achBox.replaceChildren(self ? h('div', { class: 'ach' }, h('h3', null, h('span', null, 'De tus grupos'), toggle), h('p', { class: 'hint' }, 'Quien administra un grupo puede darte insignias y roles. Saldrán aquí.')) : '');
      return;
    }
    const rows =data.groups.map((g) => h('div', { class: 'ach-g' }, h('span', { class: 'gicon', style: { '--s': '40px', '--g': g.group.color } }, h('span', null, g.group.icon)), h('div', { class: 'body' }, h('div', { class: 'gname' }, g.group.name, verifiedMark(g.group)), (g.awards.length || g.badges.length || g.role !== 'member') ? h('div', { class: 'tags' }, g.role === 'owner' && h('span', { class: 'gbadge' }, 'Creó el grupo'), g.role === 'admin' && h('span', { class: 'gbadge' }, 'Administrador'), ...g.awards.map((a) => awardChip(a)), ...g.badges.filter((b) => b !== 'founder').map((b) => h('span', { class: 'gbadge' }, BADGE_LABELS[b] ?? b))) : null)));
    achBox.replaceChildren(h('div', { class: 'ach' }, header, self && rows.length ? h('p', { class: 'hint' }, 'Insignias y roles que te dan los grupos donde participas.') : null, rows.length ? rows : h('p', { class: 'hint' }, self ? 'Aún no tienes logros. Participa en grupos y la administración puede darte insignias.' : 'No hay logros en grupos que compartáis.'), self && !visible && h('p', { class: 'hint' }, 'Nadie más ve tus logros mientras estén ocultos.')));
  }

  let anonOpen = false;
  let storyHidden = false;
  // Una sola fila con jerarquía, como en Instagram/X: seguir (principal) y mensaje (secundario) a lo
  // ancho, regalar como botón propio, y lo que se usa poco o es delicado (anónimo, denunciar,
  // bloquear, ocultar historia) dentro de "⋯" — antes eran cuatro botones iguales más dos enlaces sueltos.
  function otherActions() {
    const box = h('div');
    const toggleBlock = async () => {
      try {
        user = { ...user, blocked: await setBlocked(user, !user.blocked) };
        toast(user.blocked ? `Has bloqueado a ${user.name}` : `Has desbloqueado a ${user.name}`);
        paint();
      } catch (err) {
        toast(err.message, true);
      }
    };
    const toggleStoryHide = async () => {
      try {
        const want = !storyHidden;
        await api(want ? 'POST' : 'DELETE', `/api/stories/hidden/${encodeURIComponent(user.username)}`);
        storyHidden = want;
        toast(want ? `${user.name} ya no verá tus historias` : `${user.name} vuelve a ver tus historias`);
      } catch (err) {
        toast(err.message, true);
      }
    };
    const openMore = () => {
      let close = () => {};
      const item = (ic, label, run, danger = false) => h('button', { class: `opt${danger ? ' danger' : ''}`, type: 'button', onClick: () => { close(); run(); } }, icon(ic, 24), h('span', { class: 'lb' }, label));
      close = openSheet(root, user.name, h('div', { class: 'opts-menu' },
        ...(user.blocked ? [] : [optGroup(...[
          anonOpen && item('mail', 'Mensaje anónimo', () => openAnonSend(root, user)),
          item('share', 'Enviar su perfil', () => sendProfile(root, user)),
          item('gift', 'Regalar Premium', () => import('./views-premium.js').then((m) => m.openGiftSheet(root, user))),
          item('bell-off', 'Silenciar', () => import('./quiet.js').then((m) => m.openQuiet(root, user))),
          item(storyHidden ? 'eye' : 'eyeoff', storyHidden ? 'Volver a enseñarle tu historia' : 'Ocultarle tu historia', toggleStoryHide)].filter(Boolean))]),
        optGroup(item('flag', 'Denunciar', () => openReport(root, user), true), item('block', user.blocked ? 'Desbloquear' : 'Bloquear', toggleBlock, !user.blocked))));
    };
    let bondTier = null;
    const paint = () => {
      box.replaceChildren(
        h('div', { class: 'actions prof-actions' },
          user.blocked ? h('button', { class: 'btn primary', type: 'button', onClick: toggleBlock }, icon('block', 18), 'Desbloquear') : social.followBtn,
          // 2-ene, tarde: si ya habéis hablado, el icono del botón va en el color de vuestro chat (look.css, [data-bond]).
          h('a', { class: `btn soft${bondTier != null ? ' has-bond' : ''}`, href: `#/chat/${encodeURIComponent(user.username)}`, 'data-bond': bondTier }, icon('chat', 18), user.blocked ? 'Ver chat' : 'Mensaje'),
          h('button', { class: 'btn soft icon-only', type: 'button', 'aria-label': 'Más opciones', title: 'Más opciones', onClick: openMore }, icon('more', 20)),
        ),
      );
    };
    paint();
    anonOpenFor(user.username).then((o) => { if (o) { anonOpen = true; paint(); } });
    api('GET', `/api/chats/${encodeURIComponent(user.username)}/pet`).then((r) => { if (r.pet?.link?.xp > 0) { bondTier = r.pet.link.tier; paint(); } }).catch(() => {});
    api('GET', `/api/stories/hidden/${encodeURIComponent(user.username)}`).then((r) => { storyHidden = !!r.hidden; }).catch(() => {});
    return box;
  }

  // Compartir perfil: tarjeta con un QR que se lee con la cámara, y debajo copiar o enviar el enlace.
  const shareProfile = () => {
    const link = `${location.origin}/#/u/${encodeURIComponent(user.username)}`;
    const closeShare = openSheet(root, 'Compartir perfil', h('div', { class: 'qr-sheet' },
      h('div', { class: 'qr-card' }, avatar(user, { size: 64 }), qrEl(link), h('b', null, `@${user.username}`)),
      h('p', { class: 'hint' }, 'Quien lo escanee con la cámara abre este perfil.'),
      h('div', { class: 'prof-actions' },
        h('button', { class: 'btn soft', type: 'button', onClick: async () => {
          try { await navigator.clipboard.writeText(link); toast('Enlace copiado'); } catch { toast(`No se pudo copiar. El enlace es ${link}`, true); }
        } }, 'Copiar enlace'),
        h('button', { class: 'btn primary', type: 'button', onClick: () => { closeShare(); sendProfile(root, user); } }, 'Enviar en un chat'),
        navigator.share && h('button', { class: 'btn soft', type: 'button', onClick: () => navigator.share({ title: user.name, url: link }).catch(() => {}) }, 'Otras apps'))));
  };

  const actions = self
    ? h(
        'div',
        // Dos botones iguales y suaves, uno al lado del otro, como en Instagram.
        { class: 'actions prof-actions symmetric' },
        h('a', { class: 'btn soft', href: '#/perfil/editar' }, 'Editar perfil'),
        h('button', { class: 'btn soft', type: 'button', onClick: shareProfile }, 'Compartir perfil'),
      )
    : otherActions();

  // Cifras y enlaces ahora viven arriba, junto al avatar y la bio (ver headCard); aquí solo queda
  // lo que de verdad es "más abajo": el propósito de cuenta (si lo hay) y los botones de acción,
  // en un bloque con fondo propio para no dejar negro vacío entre la cabecera y las publicaciones.
  const card = h('div', { class: 'profile-card' }, purposeBox, actions);
  if (self) {
    const createBtn = h('a', { class: 'icon-btn ph-create', href: '#/crear', 'aria-label': 'Publicar' }, icon('plus', 26));
    menuBtn = h('a', { class: 'icon-btn ph-menu', href: '#/perfil/ajustes', 'aria-label': 'Ajustes' }, icon('list', 26));
    menuBtn = h('div', { class: 'ph-top-actions' }, createBtn, menuBtn);
    paint(); // repinta la cabecera ahora que el botón ya existe
  }
  const awards = h('div', { class: 'pawards' }, boardBox, social.reachHint, vitrinaSection(user, self), achBox);
  root.append(...[head, card, steps?.el, highlightsRow(user, self, root)].filter(Boolean), postsSection(user, self, awards));

  // la presencia de otras personas se actualiza en vivo
  if (!self) {
    return bus.on('presence', (ev) => {
      if (ev.user === user.username) {
        user = { ...user, online: ev.online, lastSeen: ev.lastSeen, presenceHidden: !!ev.hidden };
        paint();
      }
    });
  }
}

export function editView(root) {
  const draft = {
    name: store.me.name,
    bio: store.me.bio,
    frame: store.me.frame,
    frameImage: store.me.frameImage ?? null,
    cover: { ...store.me.cover },
    effect: store.me.effect ?? 'none',
    stickers: [...(store.me.stickers ?? [])],
    nameStyle: store.me.nameStyle ?? 'none',
    nameColor: store.me.nameColor ?? null,
    theme: store.me.theme ?? '',
    accountType: store.me.accountType ?? 'personal',
    purpose: store.me.purpose ?? '',
    purposeData: { ...(store.me.purposeData ?? {}) },
    username: store.me.username,
    pronouns: store.me.pronouns ?? '',
    links: (store.me.links ?? []).map((l) => ({ ...l })),
    song: store.me.song ? { url: store.me.song.url, label: store.me.song.label } : null,
  };
  // 25-dic: antes, tocar la flecha de volver con cambios sin guardar los perdía en silencio.
  // Ahora se compara el borrador con cómo estaba al abrir y, si cambió, se pide confirmar antes de salir.
  const savedSnapshot = JSON.stringify(draft);
  // Un enlace a medio añadir, todavía vacío, no cuenta como cambio.
  const isDirty = () => JSON.stringify({ ...draft, links: draft.links.filter((l) => l.url.trim() || l.title.trim()) }) !== savedSnapshot;
  // La guardia la aplica main.js en cada cambio de ruta (incluye la flecha, los enlaces y el botón atrás).
  leaveGuard.dirty = isDirty;
  leaveGuard.hash = location.hash;
  leaveGuard.ask = (onYes) => confirmSheet(root, {
    title: '¿Salir sin guardar?',
    text: 'Los cambios que no has guardado se perderán.',
    action: 'Salir sin guardar',
    onYes,
  });
  let catalog = { effects: [], stickers: [], frames: [], covers: [], nameStyles: [], nameColorTier: 2, tierNames: [], maxStickers: 5, themes: [], themeCovers: {}, themeEffects: {}, purposes: [] };
  const myTier = store.me.tier ?? 0;
  const lockedMsg = (tier) => toast('Esto es de Premium. Lo ves en Ajustes → Premium', true);
  // Qué hoja de selector (marco/efecto/estilo...) está abierta ahora mismo y cómo volver a abrirla
  // — lo usa openBuyItemSheet para no dejar dos hojas apiladas a la vez (se asignan en sheet(), más
  // abajo, la primera vez que se abre alguna).
  let activeSheetClose = null;
  let activeSheetReopen = null;
  /** Comprar una pieza suelta (marco, efecto, estilo de nombre, portada o un sticker concreto),
   *  sin el paquete entero de Premium — pedido explícito: "separar premium en varias cosas... así
   *  es más rentable", extendido el 20-dic a portada y stickers (antes solo marco/efecto/nombre).
   *  Cierra la hoja del selector antes de abrirse, y la reabre al cerrarse (comprado o cancelado),
   *  en vez de apilarse encima — dos hojas a la vez se cortaban una contra la otra. */
  const openBuyItemSheet = (kind, it) => {
    const reopen = activeSheetReopen;
    activeSheetClose?.();
    const price = catalog.itemPrices?.[it.tier] ?? '—';
    const err = h('p', { class: 'error', role: 'alert' });
    const buyBtn = h('button', { class: 'btn primary block', type: 'button', onClick: async () => {
      err.textContent = '';
      buyBtn.disabled = true;
      try {
        const { premium } = await api('POST', '/api/premium/buy-item', { kind, id: it.id });
        catalog.owned = premium.owned;
        let addedToSlots = true;
        if (kind === 'frame') { draft.frame = it.id; } else if (kind === 'effect') { draft.effect = it.id; } else if (kind === 'nameStyle') { draft.nameStyle = it.id; } else if (kind === 'cover') { draft.cover.style = it.id; } else if (kind === 'sticker') {
          // Un sticker no sustituye a otro como pasa con marco/efecto/nombre — se añade a la
          // lista, si queda hueco; si ya tiene los 5 puestos, queda comprado y desbloqueado, pero
          // la persona elige ella misma a cuál de los que ya tiene le hace sitio.
          addedToSlots = draft.stickers.length < catalog.maxStickers;
          if (addedToSlots) draft.stickers = [...draft.stickers, it.id];
        }
        paintDecor(); paintPreview();
        toast(addedToSlots ? `${it.label} comprado` : `${it.label} comprado y desbloqueado — ya puedes añadirlo cuando quites otro`);
        close();
        // Al volver al selector, la fila se desplaza sola hasta lo recién comprado (ya seleccionado)
        // — si no, parece que no pasó nada, porque suele quedar fuera de la pantalla a la derecha.
        ({ frame: frames, effect: effects, nameStyle: nameStyles, cover: covers })[kind]?.querySelector('[aria-pressed="true"]')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      } catch (e) {
        err.textContent = e.message;
        buyBtn.disabled = false;
      }
    } }, `Comprar por ${price}`);
    const close = openSheet(root, it.label, h('div', { class: 'stack' },
      h('p', { class: 'hint' }, `Se queda contigo para siempre, sin suscripción — no hace falta llevar Premium activo. Si prefieres tenerlo todo de una vez, mira los paquetes completos en Ajustes → Premium.`),
      err, buyBtn,
    ), { onClose: () => reopen?.() });
  };
  let paintRows = () => {}; // se asigna más abajo, en cuanto existe la lista de filas

  // Vista previa del aspecto: se enseña dentro de cada hoja que lo cambia (portada, marco, nombre…).
  const preview = h('div', { class: 'edit-look' });
  const coverBox = h('div', { style: { width: '100%' } });
  const headBox = h('div', { class: 'edit-look' });
  preview.append(coverBox, headBox);
  const photoBox = h('div', { class: 'edit-photo' });
  const paintCover = () => coverBox.replaceChildren(plate(styledCover({ cover: draft.cover, effect: draft.effect })));
  const nameClass = () => `name${draft.nameStyle !== 'none' ? ` ns-${draft.nameStyle}` : ''}`;
  const me = () => ({ ...store.me, ...draft, name: draft.name || store.me.username });
  const paintHead = () => {
    headBox.replaceChildren(avatar(me(), { size: 96, framed: true }), h('h2', { class: nameClass(), style: { '--tint': draft.nameColor || draft.cover.color || '#8F7BF6' } }, draft.name || ' '));
    photoBox.replaceChildren(
      h('button', { type: 'button', disabled: photoBtn.disabled || null, 'aria-label': 'Cambiar foto de perfil', onClick: () => openPhotoSheet() }, avatar(me(), { size: 96, framed: true })),
      h('button', { class: 'txt-btn go', type: 'button', style: { 'justify-self': 'center' }, onClick: () => openPhotoSheet() }, store.me.photo ? 'Cambiar foto' : 'Añadir foto'));
    paintSave();
  };
  const paintPreview = () => {
    paintCover();
    coverBox.hidden = draft.cover.style === 'aurora'; // sin portada elegida no se enseña ninguna
    paintHead();
  };


  const nameInput = h('input', { id: 'e-name', maxlength: '40', value: draft.name, placeholder: 'Tu nombre', autocomplete: 'name', onInput: (e) => { draft.name = e.target.value; paintHead(); } });
  const counter = h('span', { class: 'cnt' }, `${draft.bio.length}/160`);
  const growBio = () => { bio.style.height = 'auto'; bio.style.height = `${bio.scrollHeight}px`; };
  const bio = h('textarea', { id: 'e-bio', maxlength: '160', rows: '1', placeholder: 'Cuenta algo sobre ti', onInput: (e) => { draft.bio = e.target.value; counter.textContent = `${e.target.value.length}/160`; growBio(); paintSave(); } });
  bio.value = draft.bio;
  // Usuario: se comprueba mientras se escribe, con una pausa corta.
  const userMsg = h('p', { class: 'opt-msg', role: 'status', hidden: true });
  let userTimer = null;
  let userOk = true;
  const userInput = h('input', { id: 'e-user', maxlength: '20', value: draft.username, autocapitalize: 'none', autocomplete: 'off', spellcheck: 'false', onInput: (e) => {
    const name = e.target.value.trim().toLowerCase().replace(/^@/, '');
    draft.username = name;
    clearTimeout(userTimer);
    userOk = name === store.me.username;
    userMsg.hidden = userOk;
    userMsg.className = 'opt-msg';
    userMsg.textContent = 'Comprobando…';
    paintSave();
    if (!userOk) userTimer = setTimeout(async () => {
      const res = await api('GET', `/api/me/username?name=${encodeURIComponent(name)}`).catch((err) => ({ ok: false, reason: err.message }));
      if (draft.username !== name) return;
      userOk = res.ok;
      userMsg.className = `opt-msg ${res.ok ? 'ok' : 'bad'}`;
      userMsg.textContent = res.ok ? 'Está libre. Quien tenga tu enlace antiguo ya no te encontrará con él.' : res.reason;
      paintSave();
    }, 350);
  } });

  // La foto se sube al elegirla (no espera a "Guardar cambios").
  const fileInput = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', class: 'sr-only', id: 'e-photo', tabindex: '-1', 'aria-label': 'Elegir foto de perfil' });
  const photoBtn = h('button', { class: 'btn line', type: 'button', onClick: () => fileInput.click() }, 'Elegir foto');
  const removeBtn = h('button', { class: 'btn danger', type: 'button', onClick: async () => {
    try {
      const { user } = await api('DELETE', '/api/me/avatar');
      store.me = user;
      paintPhoto();
      toast('Foto quitada');
    } catch (err) {
      toast(err.message, true);
    }
  } }, 'Quitar foto');
  const paintPhoto = () => {
    removeBtn.hidden = !store.me.photo;
    photoBtn.textContent = store.me.photo ? 'Cambiar foto' : 'Elegir foto';
    paintPreview();
  };
  const uploadAvatarBlob = async (blob) => {
    try {
      await saveAvatar(blob);
      toast('Foto actualizada');
    } catch (err) {
      toast(err.message, true);
    } finally {
      photoBtn.disabled = false;
      paintPhoto();
    }
  };
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file) return;
    photoBtn.disabled = true;
    try {
      const blob = await openCropper(file, { aspect: 1, outW: 512, outH: 512, round: true, title: 'Ajusta tu foto', maxBytes: 500 * 1024 });
      if (!blob) { photoBtn.disabled = false; return; }
      const bmp = await createImageBitmap(blob);
      photoBtn.disabled = false;
      openOverlayEditor(bmp, {
        title: 'Edita tu foto de perfil', doneLabel: 'Usar foto', imageMaxKb: 480, round: true,
        onDone: (outBlob) => { photoBtn.disabled = true; uploadAvatarBlob(outBlob); },
        onCancel: () => { photoBtn.disabled = true; uploadAvatarBlob(blob); },
      });
    } catch (err) {
      toast(err.message, true);
      photoBtn.disabled = false;
    }
  });

  const swatches = h('div', { class: 'chips duo-swatches', role: 'group', 'aria-label': 'Colores de la portada' });
  const isDuo = (d) => draft.cover.color.toUpperCase() === d.c && (draft.cover.color2 || '').toUpperCase() === d.c2;
  const paintSwatches = () => {
    swatches.replaceChildren(
      ...COVER_DUOS.map((d) => h('button', { class: 'swatch duo', type: 'button', style: { '--c': d.c, '--c2': d.c2 }, 'aria-label': d.name, 'aria-pressed': String(isDuo(d)), onClick: () => { draft.cover.color = d.c; draft.cover.color2 = d.c2; paintSwatches(); paintPreview(); } })),
      h('label', { class: 'swatch custom', 'aria-pressed': String(!COVER_DUOS.some(isDuo)) },
        h('span', { class: 'sr-only' }, 'Elegir otro color'),
        h('input', { type: 'color', value: draft.cover.color.toLowerCase(), onInput: (e) => { draft.cover.color = e.target.value.toUpperCase(); draft.cover.color2 = darken(draft.cover.color); paintPreview(); }, onChange: paintSwatches })),
    );
  };

  const error = h('p', { class: 'error', role: 'alert' });
  let saving = false;
  function paintSave() { save.disabled = saving || !isDirty() || !draft.name.trim() || !userOk; }
  const save = h('button', { class: 'txt-btn go', type: 'button', disabled: true, onClick: async () => {
    error.textContent = '';
    saving = true;
    paintSave();
    try {
      const { effect, stickers, nameStyle, nameColor, username, ...profile } = draft;
      profile.links = profile.links.filter((l) => l.url.trim());
      if (username !== store.me.username) ({ user: store.me } = await api('PUT', '/api/me/username', { username }));
      if (!profile.purpose) delete profile.purposeData; // sin propósito elegido, no hay datos que mandar
      let { user } = await api('PATCH', '/api/me', profile);
      if (effect !== (store.me.effect ?? 'none') || nameStyle !== (store.me.nameStyle ?? 'none') || nameColor !== (store.me.nameColor ?? null) || JSON.stringify(stickers) !== JSON.stringify(store.me.stickers ?? [])) ({ user } = await api('PATCH', '/api/me/decor', { effect, stickers, nameStyle, nameColor }));
      if (profile.theme !== (store.me.theme ?? '')) invalidateDecor();
      store.me = user;
      toast('Perfil guardado');
      clearLeaveGuard(); // guardado: salir ya no pide confirmar
      location.hash = '#/perfil';
    } catch (err) {
      error.textContent = err.message;
      saving = false;
      paintSave();
    }
  } }, 'Listo');

  // marcos, efectos, nombres y stickers: el catálogo llega del servidor (así se pueden añadir más sin tocar la app)
  // Cada cosa del aspecto se elige en casillas donde ya se ve puesta. La portada enseña lo que de verdad se usa (tu foto,
  // tu vídeo o tu color); el resto de fondos espera detrás de «Más fondos».
  const grid = (label, cls = '') => h('div', { class: `pet-grid look-grid${cls}`, role: 'group', 'aria-label': label });
  const covers = grid('Portada', ' wide');
  const frames = grid('Marco de la foto');
  const effects = grid('Efecto del perfil');
  const nameStyles = grid('Estilo del nombre');
  const themes = grid('Temática');
  const nameColorRow = optGroup();
  const coverRows = optGroup();
  const frameRows = optGroup();
  let showMoreCovers = false;
  const line = (ic, label, onClick, danger = false) => h('button', { class: `opt${danger ? ' danger' : ''}`, type: 'button', onClick }, icon(ic, 24), h('span', { class: 'lb' }, label));
  const coverFile = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', hidden: true });
  const removeCover = async () => {
    try {
      const { user } = await api('DELETE', '/api/me/cover');
      store.me = user;
      if (draft.cover.style === 'photo') draft.cover.style = 'aurora';
      draft.cover.image = null;
      paintDecor(); paintPreview();
      toast('Foto de portada quitada');
    } catch (err) { toast(err.message, true); }
  };
  const uploadCoverBlob = async (blob) => {
    try {
      const { user } = await upload('PUT', '/api/me/cover', blob);
      store.me = user;
      draft.cover.style = 'photo';
      draft.cover.image = user.cover.image;
      paintDecor(); paintPreview();
      toast('Imagen de portada puesta');
    } catch (err) { toast(err.message, true); }
  };
  coverFile.addEventListener('change', async () => {
    const file = coverFile.files?.[0];
    coverFile.value = '';
    if (!file) return;
   
    try {
      const blob = await openCropper(file, { aspect: 1200 / 500, outW: 1200, outH: 500, title: 'Ajusta tu portada' });
      if (!blob) return;
      const bmp = await createImageBitmap(blob);
     
      openOverlayEditor(bmp, {
        title: 'Edita tu portada', doneLabel: 'Usar portada', imageMaxKb: 680,
        onDone: (outBlob) => { uploadCoverBlob(outBlob); },
        onCancel: () => { uploadCoverBlob(blob); },
      });
    } catch (err) { toast(err.message, true); }
  });
  // vídeo propio de portada (14-dic): un clip corto que se reproduce solo, sin sonido y en bucle.
  const myVideo = () => draft.cover.video || store.me.cover?.video || null;
  const coverVideoFile = h('input', { type: 'file', accept: 'video/mp4,video/webm,video/quicktime', hidden: true });
  const removeCoverVideo = async () => {
    try {
      const { user } = await api('DELETE', '/api/me/cover/video');
      store.me = user;
      if (draft.cover.style === 'video') draft.cover.style = 'aurora';
      draft.cover.video = null;
      paintDecor(); paintPreview();
      toast('Vídeo de portada quitado');
    } catch (err) { toast(err.message, true); }
  };
  coverVideoFile.addEventListener('change', async () => {
    const file = coverVideoFile.files?.[0];
    coverVideoFile.value = '';
    if (!file) return;
    if (file.size > 20 * 1024 * 1024) { toast('El vídeo pesa demasiado (máximo 20 MB)', true); return; }
   
    try {
      const { user } = await upload('PUT', '/api/me/cover/video', file);
      store.me = user;
      draft.cover.style = 'video';
      draft.cover.video = user.cover.video;
      paintDecor(); paintPreview();
      toast('Vídeo de portada puesto');
    } catch (err) { toast(err.message, true); }
  });
  const frameFile = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', hidden: true });
  const removeFrame = async () => {
    try {
      const { user } = await api('DELETE', '/api/me/frame-image');
      store.me = user;
      if (draft.frame === 'photo') draft.frame = 'ring';
      draft.frameImage = null;
      paintDecor(); paintPreview();
      toast('Marco quitado');
    } catch (err) { toast(err.message, true); }
  };
  frameFile.addEventListener('change', async () => {
    const file = frameFile.files?.[0];
    frameFile.value = '';
    if (!file) return;
   
    try {
      const blob = await openCropper(file, { aspect: 1, outW: 240, outH: 240, round: false, title: 'Ajusta tu marco' });
      if (!blob) return;
      const { user } = await upload('PUT', '/api/me/frame-image', blob);
      store.me = user;
      draft.frame = 'photo';
      draft.frameImage = user.frameImage;
      paintDecor(); paintPreview();
      toast('Marco puesto');
    } catch (err) { toast(err.message, true); }
  });
  const picker = h('div', { class: 'stickers pick', role: 'group', 'aria-label': 'Stickers' });
  const stickCount = h('p', { class: 'hint', style: { 'margin-top': '8px' } });
  /** Piezas sueltas (marco/efecto/estilo de nombre) ya compradas aparte, aunque la suscripción no las cubra. */
  const isOwned = (kind, id) => (catalog.owned ?? []).some((o) => o.kind === kind && o.id === id);
  const myImage = () => draft.cover.image || store.me.cover?.image || null;
  const myFrameImage = () => draft.frameImage || store.me.frameImage || null;
  /** Una opción del catálogo. Lo que no entra en tu plan se ve igual, con su candado: al tocarlo se puede comprar suelto. */
  const tile = (kind, it, current, art, onPick) => {
    const locked = (it.tier ?? 0) > myTier && current !== it.id && !isOwned(kind, it.id);
    return h('button', { class: `pet-tile${locked ? ' locked' : ''}`, type: 'button', 'aria-pressed': String(current === it.id), 'aria-label': `${it.label}${locked ? ', con Premium' : ''}`, onClick: () => (locked ? openBuyItemSheet(kind, it) : onPick(it.id)) },
      art, h('span', null, it.label), locked && h('i', { class: 'look-lock', 'aria-hidden': 'true' }, icon('lock', 14)));
  };
  const coverArt = (id) => (id === 'video' ? h('span', { class: 'look-cover' }, h('video', { src: myVideo(), muted: true, autoplay: true, loop: true, playsinline: true }))
    : h('span', { class: 'look-cover', style: { background: id === 'photo' ? `center / cover url("${myImage()}")` : id === 'aurora' ? 'var(--surface-2)' : coverThumb(id) } }));
  const paintDecor = () => {
    const pickCover = (id) => { draft.cover.style = id; paintDecor(); paintPreview(); };
    const now = draft.cover.style;
    const own = [...(myImage() ? [{ id: 'photo', label: 'Tu foto' }] : []), ...(myVideo() ? [{ id: 'video', label: 'Tu vídeo' }] : [])];
    const rest = catalog.covers.filter((c) => !['photo', 'video', 'aurora'].includes(c.id));
    const shown = showMoreCovers ? rest : rest.filter((c) => c.id === now); // el que ya tenías puesto no desaparece
    covers.replaceChildren(...[{ id: 'aurora', label: 'Sin portada' }, ...own, ...shown].map((c) => tile('cover', c, now, coverArt(c.id), pickCover)));
    coverRows.replaceChildren(...[
      line('image', myImage() ? 'Cambiar tu foto' : 'Elegir una foto', () => coverFile.click()),
      line('video', myVideo() ? 'Cambiar tu vídeo' : 'Elegir un vídeo', () => coverVideoFile.click()),
      !showMoreCovers && rest.length > 0 && line('grid', 'Más fondos', () => { showMoreCovers = true; paintDecor(); }),
      myImage() && line('trash', 'Quitar tu foto', removeCover, true),
      myVideo() && line('trash', 'Quitar tu vídeo', removeCoverVideo, true),
    ].filter(Boolean));
    const framed = (id) => avatar({ username: store.me.username, name: store.me.name, photo: store.me.photo, frame: id, frameImage: myFrameImage(), cover: { color: draft.cover.color } }, { size: 60, framed: id !== 'none' });
    frames.replaceChildren(...catalog.frames.filter((f) => f.id !== 'photo' || myFrameImage()).map((f) => tile('frame', f, draft.frame, h('span', { class: 'look-face' }, framed(f.id)), (id) => { draft.frame = id; paintDecor(); paintPreview(); })));
    frameRows.replaceChildren(...[line('image', myFrameImage() ? 'Cambiar tu diseño' : 'Usar tu propio diseño', () => frameFile.click()), myFrameImage() && line('trash', 'Quitar tu diseño', removeFrame, true)].filter(Boolean));
    effects.replaceChildren(...catalog.effects.map((e) => tile('effect', e, draft.effect, h('span', { class: 'look-emoji', 'aria-hidden': 'true' }, e.id === 'none' ? icon('block', 32) : EFFECT_EMOJI[e.id] ?? '✦'), (id) => { draft.effect = id; paintDecor(); paintCover(); })));
    const tint = { '--tint': draft.nameColor || draft.cover.color || '#8F7BF6' };
    nameStyles.replaceChildren(...catalog.nameStyles.map((n) => tile('nameStyle', n, draft.nameStyle, h('span', { class: `look-name ns-pick${n.id !== 'none' ? ` ns-${n.id}` : ''}`, style: tint, 'aria-hidden': 'true' }, 'Aa'), (id) => { draft.nameStyle = id; paintDecor(); paintHead(); })));
    // El color propio del nombre es de Premium Plus; sin él se ve la opción, con su candado.
    const canColor = myTier >= catalog.nameColorTier;
    const ck = (on) => on && h('span', { class: 'ck' }, icon('check', 24));
    nameColorRow.replaceChildren(
      h('button', { class: 'opt', type: 'button', role: 'radio', 'aria-checked': String(!draft.nameColor), onClick: () => { draft.nameColor = null; paintDecor(); paintHead(); } }, h('span', { class: 'tx' }, 'El de tu portada'), ck(!draft.nameColor)),
      canColor
        ? h('label', { class: 'opt' }, h('span', { class: 'tx' }, 'Otro color'), ck(!!draft.nameColor), h('input', { class: 'look-color', type: 'color', 'aria-label': 'Color del nombre', value: (draft.nameColor || draft.cover.color).toLowerCase(), onInput: (e) => { draft.nameColor = e.target.value.toUpperCase(); paintHead(); }, onChange: () => paintDecor() }))
        : h('button', { class: 'opt gm-locked', type: 'button', onClick: () => lockedMsg(catalog.nameColorTier) }, h('span', { class: 'tx' }, 'Otro color', h('small', null, `Con ${catalog.tierNames?.[catalog.nameColorTier] ?? 'Premium Plus'}`)), icon('lock', 20)));
    themes.replaceChildren(...[{ id: '', label: 'Sin temática', emoji: null }, ...(catalog.themes ?? [])].map((t) => tile('theme', t, draft.theme ?? '', h('span', { class: 'look-emoji', 'aria-hidden': 'true' }, t.emoji ?? icon('block', 32)), (id) => {
      draft.theme = id;
      // Se nota de una vez: se ponen ya la portada y el efecto que más combinan (se pueden cambiar después).
      const topCover = catalog.themeCovers?.[id]?.find((x) => catalog.covers.some((c) => c.id === x));
      const topEffect = catalog.themeEffects?.[id]?.find((x) => catalog.effects.some((e) => e.id === x));
      if (topCover) draft.cover.style = topCover;
      if (topEffect) draft.effect = topEffect;
      paintDecor(); paintPreview();
      if (id) toast(`Portada y efecto a juego con ${t.label}`);
    })));
    const full = draft.stickers.length >= catalog.maxStickers;
    const packs = [...new Set(catalog.stickers.map((x) => x.pack))];
    picker.replaceChildren(...packs.flatMap((pk) => [h('p', { class: 'pack' }, pk), ...catalog.stickers.filter((x) => x.pack === pk).map((st) => {
      const on = draft.stickers.includes(st.id);
      const locked = st.tier > myTier && !on && !isOwned('sticker', st.id);
      return stickerEl(st, { pressed: on, locked, disabled: full && !on && !locked, onClick: () => { if (locked) return openBuyItemSheet('sticker', st); draft.stickers = on ? draft.stickers.filter((x) => x !== st.id) : [...draft.stickers, st.id]; paintDecor(); paintHead(); } });
    })]));
    stickCount.textContent = `${draft.stickers.length} de ${catalog.maxStickers}. Se ven en tu perfil, con movimiento. Los de 🔒 son de Premium.`;
    paintRows();
  };
  getDecor().then((d) => { catalog = d; paintDecor(); paintPreview(); paintPurpose(); }).catch(() => {});

  // ---- categoría: da datos propios al perfil y un botón que lleva a ellos ----
  const purposeFields = h('div', { class: 'opts-menu' });
  function paintPurpose() {
    paintRows();
    const p = (catalog.purposes ?? []).find((x) => x.id === draft.purpose);
    if (!p) { purposeFields.replaceChildren(); return; }
    if (p.custom) {
      // Propósito "Otro": sin campos fijos, la persona escribe sus propias etiquetas y valores (hasta 4).
      const items = Array.isArray(draft.purposeData.items) ? draft.purposeData.items.map((it) => ({ key: it.key ?? '', value: it.value ?? '' })) : [];
      draft.purposeData = { ...draft.purposeData, items };
      purposeFields.replaceChildren(
        ...items.map((it, i) => optGroup(
          h('label', { class: 'opt field' }, h('span', { class: 'lb' }, 'Dato'), h('input', { maxlength: '30', placeholder: 'Horario', value: it.key, onInput: (e) => { items[i].key = e.target.value; } }), h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Quitar este dato', onClick: () => { items.splice(i, 1); paintPurpose(); } }, icon('trash', 20))),
          h('label', { class: 'opt field' }, h('span', { class: 'lb' }, 'Valor'), h('input', { maxlength: '80', placeholder: 'De lunes a viernes, de 9 a 18', value: it.value, onInput: (e) => { items[i].value = e.target.value; } })))),
        ...(items.length < 4 ? [optGroup(line('plus', 'Añadir un dato', () => { items.push({ key: '', value: '' }); paintPurpose(); }))] : []));
      return;
    }
    purposeFields.replaceChildren(optGroup(...p.fields.map((f) => h('label', { class: 'opt field' }, h('span', { class: 'lb' }, f.label),
      h('input', { maxlength: String(f.max), placeholder: f.placeholder, value: draft.purposeData[f.key] ?? '', onInput: (e) => { draft.purposeData = { ...draft.purposeData, [f.key]: e.target.value }; } })))));
  }
  paintPurpose();

  paintPhoto();
  paintSwatches();

  const sec = (text) => h('h2', { class: 'opts-title' }, text);
  // Se recuerda cómo reabrir la última hoja de selector (marco/efecto/estilo...), para que la hoja
  // de comprar una pieza suelta pueda cerrarla primero y volver a ella después, en vez de apilarse
  // encima (dos hojas a la vez se veían mal: la de abajo se cortaba contra el borde de la de arriba).
  const sheet = (title, ...content) => {
    activeSheetClose?.(); // por si quedó otra abierta, nunca dos a la vez
    activeSheetClose = openSheet(root, title, h('div', { class: 'opts-menu look-sheet' }, ...content), { onClose: () => { activeSheetClose = null; paintRows(); } });
    activeSheetReopen = () => sheet(title, ...content);
    return activeSheetClose;
  };

  const openPhotoSheet = () => {
    const close = sheet('Foto de perfil', optGroup(...[
      line('image', 'Elegir de la galería', () => { close(); fileInput.click(); }),
      line('frame', 'Ponerle un marco', () => { close(); openFrameSheet(); }),
      store.me.photo && line('trash', 'Quitar la foto', () => { close(); removeBtn.click(); }, true)].filter(Boolean)));
  };
  const openPronouns = () => {
    const usual = [['', 'No mostrar'], ['ella', 'ella'], ['él', 'él'], ['elle', 'elle']];
    const own = h('input', { maxlength: '20', placeholder: 'Escribe los tuyos', autocomplete: 'off', value: usual.some(([id]) => id === draft.pronouns) ? '' : draft.pronouns, onInput: (e) => { draft.pronouns = e.target.value.trim(); paintSave(); } });
    const close = sheet('Pronombres', optGroup(
      ...usual.map(([id, label]) => h('button', { class: 'opt', type: 'button', role: 'radio', 'aria-checked': String(draft.pronouns === id), onClick: () => { draft.pronouns = id; close(); } }, h('span', { class: 'tx' }, label), draft.pronouns === id && h('span', { class: 'ck' }, icon('check', 24)))),
      h('label', { class: 'opt field' }, h('span', { class: 'lb' }, 'Otros'), own)));
  };
  const openLinks = () => {
    const box = h('div', { class: 'opts-menu' });
    const paint = () => box.replaceChildren(
      ...draft.links.map((l, i) => optGroup(
        h('label', { class: 'opt field' }, h('span', { class: 'lb' }, 'Enlace'), h('input', { type: 'url', inputmode: 'url', placeholder: 'miweb.es', autocapitalize: 'none', value: l.url, onInput: (e) => { l.url = e.target.value; paintSave(); } }),
          i > 0 && h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Subir este enlace', onClick: () => { draft.links.splice(i - 1, 0, ...draft.links.splice(i, 1)); paint(); paintSave(); } }, icon('up', 20)),
          h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Quitar este enlace', onClick: () => { draft.links.splice(i, 1); paint(); paintSave(); } }, icon('trash', 20))),
        h('label', { class: 'opt field' }, h('span', { class: 'lb' }, 'Título'), h('input', { maxlength: '40', placeholder: 'Opcional', value: l.title, onInput: (e) => { l.title = e.target.value; paintSave(); } })))),
      ...(draft.links.length < 5 ? [optGroup(line('plus', 'Añadir un enlace', () => { draft.links.push({ title: '', url: '' }); paint(); box.querySelectorAll('input[type=url]')[draft.links.length - 1]?.focus(); }))] : []));
    paint();
    sheet('Enlaces', box, h('p', { class: 'opts-note' }, 'Hasta cinco. El primero es el que más se ve.'));
  };
  // Canción del perfil (especificación del perfil, 2-ene): se pega el enlace, se comprueba que es de una
  // plataforma de música y se pone el título. Se escucha allí: la app no guarda ni reproduce ningún audio.
  const openSongSheet = () => {
    let okUrl = draft.song?.url ?? '';
    let seq = 0; let timer = 0;
    const HINT = 'Spotify, YouTube, SoundCloud, Deezer o Apple Music. Quien visite tu perfil la escucha allí.';
    const note = h('p', { class: 'opts-note' }, HINT);
    let okService = draft.song ? (store.me.song?.service ?? '') : '';
    const sync = () => {
      const l = title.value.trim();
      draft.song = okUrl && l ? { url: okUrl, label: l } : null;
      if (okUrl && !note.classList.contains('error')) note.textContent = `Se escucha en ${okService}.${l ? '' : ' Escribe el título.'}`;
      paintSave();
    };
    const check = async () => {
      const my = ++seq; const v = url.value.trim();
      note.classList.remove('error');
      if (!v) { okUrl = ''; note.textContent = HINT; sync(); return; }
      try {
        const { song } = await api('GET', `/api/song-link?url=${encodeURIComponent(v)}`);
        if (my !== seq) return;
        okUrl = song.url; okService = song.label;
        if (!title.value.trim()) title.value = [song.title, song.artist].filter(Boolean).join(' · ');
      } catch (err) {
        if (my !== seq) return;
        okUrl = ''; note.textContent = err.message; note.classList.add('error');
      }
      sync();
    };
    const url = h('input', { type: 'url', inputmode: 'url', placeholder: 'Pega el enlace', autocapitalize: 'none', autocomplete: 'off', value: draft.song?.url ?? '', onInput: () => { clearTimeout(timer); timer = setTimeout(check, 350); } });
    const title = h('input', { maxlength: '100', placeholder: 'Canción · Artista', autocomplete: 'off', value: draft.song?.label ?? '', onInput: sync });
    const close = sheet('Música del perfil',
      optGroup(h('label', { class: 'opt field' }, h('span', { class: 'lb' }, 'Enlace'), url), h('label', { class: 'opt field' }, h('span', { class: 'lb' }, 'Título'), title)),
      note,
      draft.song && optGroup(line('trash', 'Quitar la canción', () => { url.value = ''; title.value = ''; okUrl = ''; sync(); close(); }, true)));
  };
  const openAccountTypeSheet = () => pickOne(root, 'Tipo de cuenta', [
    { id: 'personal', label: 'Personal' },
    { id: 'business', label: 'Negocio', sub: 'Añade la etiqueta «Negocio» junto a tu nombre' },
  ], draft.accountType, (id) => { draft.accountType = id; paintRows(); });
  const openPurposeData = () => sheet('Datos de tu categoría', purposeFields, h('p', { class: 'opts-note' }, 'Salen en tu perfil, con un botón para verlos. Lo que dejes vacío no se muestra.'));
  const openPurposeSheet = () => pickOne(root, 'Categoría', [{ id: '', label: 'Ninguna' }, ...(catalog.purposes ?? []).map((x) => ({ id: x.id, label: x.label }))], draft.purpose ?? '', (id) => {
    if (id === (draft.purpose ?? '')) return;
    draft.purpose = id;
    draft.purposeData = {};
    paintPurpose();
    if (id) openPurposeData();
  });
  const openThemeSheet = () => sheet('Temática', preview, themes);
  const openCoverSheet = () => { showMoreCovers = false; paintDecor(); sheet('Portada', preview, covers, coverRows, sec('Color'), swatches, coverFile, coverVideoFile); };
  const openFrameSheet = () => sheet('Marco de la foto', preview, frames, frameRows, h('p', { class: 'opts-note' }, 'Tu diseño se recorta en cuadrado y se pinta como un anillo alrededor de la foto.'), frameFile);
  const openEffectSheet = () => sheet('Efecto del perfil', preview, effects);
  const openNameStyleSheet = () => sheet('Estilo del nombre', preview, nameStyles, sec('Color'), nameColorRow);
  const openStickersSheet = () => sheet('Stickers', picker, stickCount);

  const labelOf = (list, id, none) => list?.find((x) => x.id === id)?.label ?? none;
  const field = (id, label, input, extra) => h('label', { class: 'opt field', for: id }, h('span', { class: 'lb' }, label), input, extra);
  const row = (ic, label, value, onClick) => optRow({ ic, label, value, onClick });
  let purposeDataRow = null;
  const about = [
    row(null, 'Pronombres', () => draft.pronouns || 'No se muestran', openPronouns),
    row(null, 'Enlaces', () => (draft.links.length ? (draft.links.length === 1 ? '1 enlace' : `${draft.links.length} enlaces`) : 'Añadir'), openLinks),
    row(null, 'Música', () => draft.song?.label || 'Añadir', openSongSheet),
    row(null, 'Categoría', () => labelOf(catalog.purposes, draft.purpose, 'Ninguna'), openPurposeSheet),
    purposeDataRow = row(null, 'Datos de tu categoría', () => { const n = Array.isArray(draft.purposeData.items) ? draft.purposeData.items.filter((x) => x.value).length : Object.values(draft.purposeData).filter(Boolean).length; return n ? `${n} ${n === 1 ? 'dato' : 'datos'}` : 'Añadir'; }, openPurposeData),
    row(null, 'Tipo de cuenta', () => (draft.accountType === 'business' ? 'Negocio' : 'Personal'), openAccountTypeSheet),
  ];
  const look = [
    row('cover', 'Portada', () => labelOf(catalog.covers, draft.cover.style === 'aurora' ? '' : draft.cover.style, 'Sin portada'), openCoverSheet),
    row('frame', 'Marco de la foto', () => labelOf(catalog.frames, draft.frame, 'Sin marco'), openFrameSheet),
    row('font', 'Estilo del nombre', () => labelOf(catalog.nameStyles, draft.nameStyle, 'Normal'), openNameStyleSheet),
    row('sparkle', 'Efecto', () => labelOf(catalog.effects, draft.effect, 'Sin efecto'), openEffectSheet),
    row('theme', 'Temática', () => labelOf(catalog.themes, draft.theme, 'Sin temática'), openThemeSheet),
    row('sticker', 'Stickers en tu perfil', () => `${draft.stickers.length} de ${catalog.maxStickers}`, openStickersSheet),
  ];
  // por nombre, no por posición: al añadir la fila de Música, about[3] pasó a ser Categoría y se ocultaba la que no era
  paintRows = () => { for (const x of [...about, ...look]) x.paint(); purposeDataRow.hidden = !draft.purpose; paintSave(); };
  // Los interruptores se guardan al tocarlos, como en los ajustes del teléfono.
  const privacy = async (change) => {
    try { ({ user: store.me } = await api('PATCH', '/api/me', { privacy: change })); } catch (err) { toast(err.message, true); }
  };
  root.append(
    h('header', { class: 'edit-top' }, h('a', { class: 'txt-btn', href: '#/perfil' }, 'Cancelar'), h('h1', null, 'Editar perfil'), save),
    h('div', { class: 'edit-body' },
      fileInput, photoBox, error,
      optGroup(field('e-name', 'Nombre', nameInput), field('e-user', 'Usuario', userInput), userMsg, field('e-bio', 'Biografía', bio, counter)),
      h('div', { style: { height: '20px' } }), optGroup(...about),
      h('h2', { class: 'opts-title' }, 'Aspecto'), optGroup(...look),
      h('h2', { class: 'opts-title' }, 'Privacidad'),
      optGroup(
        optSwitch({ label: 'Perfil privado', sub: 'Solo quien ya habla contigo ve tus publicaciones, foto y biografía.', get: () => store.me.privacy.profile !== 'everyone', set: (on) => privacy({ profile: on ? 'contacts' : 'everyone' }) }),
        optSwitch({ label: 'Mostrar cuándo estoy en línea', get: () => store.me.privacy.showOnline !== false, set: (on) => privacy({ showOnline: on }) }))));
  paintRows();
  requestAnimationFrame(growBio);
}

// ---------- privacidad ----------
// ---------- tema ----------
/** Tema: arriba, un trozo de chat que cambia al momento; debajo, modo y color. */
export function themeView(root) {
  const preview = h('div', { class: 'theme-preview', 'aria-hidden': 'true' },
    h('div', { class: 'msg them more' }, '¿Quedamos hoy?'),
    h('div', { class: 'msg them cont' }, 'He visto un sitio que te va a gustar'),
    h('div', { class: 'msg mine', 'data-bond': '1' }, '¡Hecho! A las nueve'));

  const modes = h('div', { class: 'theme-modes', role: 'group', 'aria-label': 'Modo' });
  const paintMode = () => modes.replaceChildren(
    ...THEMES.map((t) => h('button', { class: 'theme-mode', type: 'button', 'aria-pressed': String(getTheme() === t.id), onClick: () => { setTheme(t.id); paintMode(); } },
      h('span', { class: `theme-mini ${t.id}`, 'aria-hidden': 'true' }, h('i'), h('i'), h('i')), t.label)),
  );
  paintMode();

  const accentRow = h('div', { class: 'theme-accents', role: 'group', 'aria-label': 'Color' });
  const accentName = h('span', { class: 'hint' });
  const paintAccent = () => {
    const now = getAccent();
    accentName.textContent = ACCENTS.find((a) => a.id === now)?.label ?? '';
    accentRow.replaceChildren(...ACCENTS.map((a) => h('button', { class: 'swatch', type: 'button', style: { '--c': a.color }, 'aria-label': a.label, 'aria-pressed': String(now === a.id), onClick: () => { setAccent(a.id); paintAccent(); } })));
  };
  paintAccent();

  // Como en el iPhone: una A pequeña, el deslizador y una A grande. El trozo de chat de arriba enseña cómo queda.
  const sizeName = h('span', { class: 'hint' });
  const slider = h('input', { type: 'range', min: '0', max: String(TEXT_SIZES.length - 1), step: '1', 'aria-label': 'Tamaño del texto', onInput: () => { setTextSize(TEXT_SIZES[slider.value].id); paintSize(); } });
  const paintSize = () => { const { label } = TEXT_SIZES[slider.value]; sizeName.textContent = label; slider.setAttribute('aria-valuetext', label); slider.style.setProperty('--at', `${(slider.value / (TEXT_SIZES.length - 1)) * 100}%`); };
  slider.value = String(TEXT_SIZES.findIndex((t) => t.id === getTextSize()));
  paintSize();

  root.append(
    h('header', { class: 'top has-back' }, h('a', { class: 'icon-btn', href: '#/perfil/ajustes', 'aria-label': 'Volver' }, icon('back')), h('h1', null, 'Aspecto')),
    h('div', { class: 'pad theme-page' }, preview, modes,
      h('div', { class: 'theme-row' }, h('b', null, 'Color'), accentName), accentRow,
      h('p', { class: 'hint theme-note' }, 'Con «Cada chat con su color», lo que envías lleva el color de vuestro vínculo y cambia con el tiempo. Con otro color, todos tus mensajes van en ese.'),
      h('div', { class: 'theme-row' }, h('b', null, 'Tamaño del texto'), sizeName),
      h('div', { class: 'text-size' }, h('span', { 'aria-hidden': 'true' }, 'A'), slider, h('span', { 'aria-hidden': 'true' }, 'A')),
      h('p', { class: 'hint' }, 'El tamaño vale para mensajes, publicaciones y comentarios. Todo esto solo cambia en este aparato.')),
  );
}

// ---------- visitas ----------
export async function visitsView(root) {
  root.append(h('header', { class: 'top has-back' }, h('a', { class: 'icon-btn', href: '#/perfil/ajustes', 'aria-label': 'Volver' }, icon('back')), h('h1', null, 'Visitas')));
  const list = h('div', { class: 'list' });
  root.append(list);
  let data;
  try {
    data = await api('GET', '/api/visits');
  } catch (err) {
    list.append(h('p', { class: 'error pad' }, err.message));
    return;
  }
  if (data.ghost) {
    list.append(h('div', { class: 'empty' }, emptyArt('eyeoff'), h('h2', null, 'Modo fantasma activado'), h('p', null, 'Mientras esté activado, nadie ve tus visitas y tú tampoco ves las de tu perfil.'), h('a', { class: 'btn primary', href: '#/perfil/privacidad' }, 'Ir a Privacidad')));
    return;
  }
  if (data.visits.length === 0) {
    list.append(h('div', { class: 'empty' }, emptyArt('eye'), h('h2', null, 'Todavía no hay visitas'), h('p', null, 'Cuando alguien entre a tu perfil, aparecerá aquí.')));
    return;
  }
  for (const v of data.visits) {
    list.append(
      h(
        'a',
        { class: 'row', href: `#/u/${encodeURIComponent(v.user.username)}` },
        avatar(v.user, { size: 52 }),
        h('div', { class: 'body' }, h('div', { class: 'name' }, v.user.name), h('div', { class: 'sub' }, `${dayLabel(v.at)} a las ${hour(v.at)}${v.count > 1 ? ` · ${v.count} veces` : ''}`)),
      ),
    );
  }
  // 2-ene: qué cuenta como visita y cómo no dejar la tuya, para que la lista no parezca un espía sin reglas.
  list.append(h('p', { class: 'hint pad visits-note' }, 'Se muestran las últimas 50 personas que entraron a tu perfil. Quien visita en modo fantasma no aparece; puedes activarlo en ', h('a', { href: '#/perfil/privacidad' }, 'Privacidad'), '.'));
}

// ---------- personas bloqueadas ----------
export async function blockedView(root) {
  root.append(h('header', { class: 'top has-back' }, h('a', { class: 'icon-btn', href: '#/perfil/privacidad', 'aria-label': 'Volver a Privacidad' }, icon('back')), h('h1', null, 'Personas bloqueadas')));
  const list = h('div', { class: 'ct-list people' });
  root.append(list);
  let data;
  try {
    data = await api('GET', '/api/blocks');
  } catch (err) {
    list.append(h('p', { class: 'error pad' }, err.message));
    return;
  }
  const paint = () => {
    list.replaceChildren();
    if (data.blocks.length === 0) {
      list.append(h('div', { class: 'empty' }, emptyArt('lock'), h('h2', null, 'No has bloqueado a nadie'), h('p', null, 'Las personas que bloquees aparecerán aquí y podrás desbloquearlas cuando quieras.')));
      return;
    }
    list.append(...data.blocks.map((u) => h('div', { class: 'ct-row' },
      h('a', { class: 'ct-item', href: `#/u/${encodeURIComponent(u.username)}` }, avatar(u, { size: 48 }), h('span', { class: 'ct-t' }, h('b', { class: 'with-marks' }, ...nameWithMarks(u.name, u)), h('span', { class: 'ct-body' }, `@${u.username}`))),
      h('button', { class: 'btn soft small', type: 'button', onClick: async () => {
        try {
          await setBlocked(u, false);
          data.blocks = data.blocks.filter((x) => x.username !== u.username);
          toast(`Has desbloqueado a ${u.name}`);
          paint();
        } catch (err) {
          toast(err.message, true);
        }
      } }, 'Desbloquear'))));
  };
  paint();
}

// ---------- personas a las que ocultas tu historia ----------
export async function hiddenStoriesView(root) {
  root.append(h('header', { class: 'top has-back' }, h('a', { class: 'icon-btn', href: '#/perfil/privacidad', 'aria-label': 'Volver a Privacidad' }, icon('back')), h('h1', null, 'Sin acceso a tus historias')));
  const list = h('div', { class: 'ct-list people' });
  root.append(list);
  let data;
  try {
    data = await api('GET', '/api/stories/hidden');
  } catch (err) {
    list.append(h('p', { class: 'error pad' }, err.message));
    return;
  }
  const paint = () => {
    list.replaceChildren();
    if (data.people.length === 0) {
      list.append(h('div', { class: 'empty' }, emptyArt('eyeoff'), h('h2', null, 'No le ocultas tu historia a nadie'), h('p', null, 'Desde el perfil de cualquier persona puedes ocultarle tu historia, y aparecerá aquí.')));
      return;
    }
    list.append(h('p', { class: 'opts-note' }, 'No ven ninguna de tus historias, ni las que ya publicaste ni las nuevas, aunque las menciones.'), ...data.people.map((u) => h('div', { class: 'ct-row' },
      h('a', { class: 'ct-item', href: `#/u/${encodeURIComponent(u.username)}` }, avatar(u, { size: 48 }), h('span', { class: 'ct-t' }, h('b', { class: 'with-marks' }, ...nameWithMarks(u.name, u)), h('span', { class: 'ct-body' }, `@${u.username}`))),
      h('button', { class: 'btn soft small', type: 'button', onClick: async () => {
        try {
          await api('DELETE', `/api/stories/hidden/${encodeURIComponent(u.username)}`);
          data.people = data.people.filter((x) => x.username !== u.username);
          toast(`${u.name} ya puede ver tu historia`);
          paint();
        } catch (err) {
          toast(err.message, true);
        }
      } }, 'Dejar de ocultar'))));
  };
  paint();
}

// ---------- mi nota (como las notas de Instagram: dura 24 horas) ----------
/** Tu nota: se escribe dentro de su propio globo, encima de tu foto, igual que la verán los demás. */
export async function noteView(root) {
  const leave = () => (history.length > 1 ? history.back() : (location.hash = '#/'));
  const share = h('button', { class: 'txt-btn go', type: 'button', disabled: true }, 'Compartir');
  root.append(h('header', { class: 'edit-top' }, h('button', { class: 'txt-btn', type: 'button', onClick: leave }, 'Cancelar'), h('h1', null, 'Mi nota'), share));
  let note = null;
  try {
    ({ mine: note } = await api('GET', '/api/notes'));
  } catch (err) {
    return void root.append(h('div', { class: 'empty' }, emptyArt('info'), h('h2', null, 'No se pudo abrir'), h('p', null, err.message)));
  }
  const d = await getDecor().catch(() => ({ note: { max: 60, gifMaxKb: 700, colors: [] } }));
  const draft = { text: note?.text ?? '', color: note?.color ?? null, gif: note?.gif ?? null };
  const error = h('p', { class: 'error', role: 'alert' });
  const check = () => { share.disabled = !(draft.text.trim() || draft.gif); };

  const text = h('textarea', { rows: '1', maxlength: String(d.note.max), placeholder: '¿Qué te pasa por la cabeza?', 'aria-label': 'Texto de la nota', enterkeyhint: 'send' });
  text.value = draft.text;
  const grow = () => { text.style.height = 'auto'; text.style.height = `${text.scrollHeight}px`; };
  text.addEventListener('input', () => {
    if (text.value.includes('\n')) text.value = text.value.replace(/\s*\n\s*/g, ' ');
    draft.text = text.value;
    grow();
    check();
  });
  text.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); share.click(); } });

  const gifBox = h('div', { class: 'nedit-gif' });
  const bubble = h('div', { class: 'note big nedit' }, gifBox, text);
  const file = h('input', { type: 'file', accept: 'image/gif', hidden: true });
  const gifBtn = h('button', { class: 'btn small', type: 'button', onClick: () => file.click() });
  const paintGif = () => {
    gifBtn.textContent = draft.gif ? 'Cambiar GIF' : 'Añadir un GIF';
    gifBox.replaceChildren(...(draft.gif ? [h('img', { class: 'gif', src: draft.gif, alt: 'GIF de la nota' }), h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Quitar el GIF', onClick: async () => {
      try { await api('DELETE', '/api/me/note/gif'); draft.gif = null; paintGif(); check(); } catch (err) { toast(err.message, true); }
    } }, icon('close', 18))] : []));
  };
  file.addEventListener('change', async () => {
    const f = file.files?.[0];
    file.value = '';
    if (!f) return;
    gifBtn.disabled = true;
    error.textContent = '';
    try {
      if (f.type !== 'image/gif') throw new Error('Usa un archivo GIF');
      if (f.size > d.note.gifMaxKb * 1024) throw new Error(`El GIF pesa demasiado (máximo ${d.note.gifMaxKb} KB)`);
      draft.gif = (await upload('PUT', '/api/me/note/gif', f)).note?.gif ?? null;
      paintGif();
      check();
    } catch (err) { error.textContent = err.message; }
    gifBtn.disabled = false;
  });

  const colors = h('div', { class: 'nedit-colors', role: 'group', 'aria-label': 'Color de la nota' });
  const paintColors = () => {
    bubble.classList.toggle('tinted', !!draft.color);
    if (draft.color) bubble.style.setProperty('--note-bg', draft.color);
    colors.replaceChildren(...[null, ...(d.note.colors ?? [])].map((c, i) => h('button', { class: 'swatch note-swatch', type: 'button', style: { '--c': c ?? 'var(--surface-2)' }, 'aria-label': c ? `Color ${i}` : 'Sin color', 'aria-pressed': String(draft.color === c), onClick: () => { draft.color = c; paintColors(); } })));
  };

  share.addEventListener('click', async () => {
    if (share.disabled) return;
    share.disabled = true;
    error.textContent = '';
    try {
      await api('PUT', '/api/me/note', { text: draft.text, music: null, color: draft.color });
      toast('Nota compartida');
      leave();
    } catch (err) {
      error.textContent = err.message;
      check();
    }
  });
  const del = note && h('button', { class: 'txt-btn nedit-del', type: 'button', onClick: async () => {
    try {
      await api('DELETE', '/api/me/note');
      toast('Nota borrada');
      leave();
    } catch (err) { toast(err.message, true); }
  } }, 'Borrar la nota');

  paintGif();
  paintColors();
  check();
  root.append(h('div', { class: 'nedit-page' },
    h('div', { class: 'nedit-stage' }, bubble, avatar(store.me, { size: 120, framed: true })),
    colors, gifBtn, file, error,
    h('p', { class: 'hint' }, 'La ve la gente con quien hablas y a quien mencionas. Desaparece a las 24 horas.'), del));
  requestAnimationFrame(() => { grow(); text.focus(); });
}
