// Pantallas: perfil (propio y de otras personas) y editar perfil.
import { postsSection, profileSocial } from './views-feed.js';
import { ApiError, api, bus, disconnect, getDecor, invalidateDecor, store, upload } from './core.js';
import { openCropper } from './cropper.js';
import { openOverlayEditor } from './overlay-editor.js';
import { openReport, setBlocked } from './safety.js';
import { coverThumb } from './covers-ambient.js';
import { avatar, businessMark, awardChip, cover, darken, dayLabel, h, hexBadge, hour, icon, lastSeenText, levelBar, levelPill, nameWithMarks, navRow, notableMark, officialMark, personVerifiedMark, premiumStar, toast, verifiedMark } from './dom.js';
import { LIMIT_OPTIONS, getTimeLimit, setTimeLimit, usageToday } from './time-limit.js';
import { effectLayer, equalizer, noteBubble, stickerEl, stickerRow } from './decor.js';
import { disablePush, enablePush, pushStatus } from './push.js';
import { confirmSheet, openSheet } from './sheet.js';
import { leaveGuard, clearLeaveGuard } from './leave-guard.js';
import { makeJpeg } from './resize.js';
import { anonOpenFor, anonRow, openAnonSend } from './views-anon.js';
import { ACCENTS, THEMES, getAccent, getTheme, setAccent, setTheme } from './theme.js';
import { clearDrafts } from './drafts.js';
import { optGroup, optRow, optSwitch, pickOne } from './options.js';
import { qrEl } from './qr.js';
import { highlightsRow } from './views-stories.js';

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
  const p = h('p', { class: 'bio clamp' }, text);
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
  const status = self || user.presenceHidden || user.limited ? null : h('span', { class: `status${user.online ? ' on' : ''}` }, lastSeenText(user));
  return h('div', { class: 'ph-user' },
    extras.note && h('div', { class: 'note-above' }, noteBubble(extras.note, { big: false })),
    h('div', { class: 'ph-top' },
      h('div', { class: 'avatar-wrap' }, avatar(user, { size: 88, framed: true }),
        self && h('button', { class: 'ph-plus', type: 'button', 'aria-label': 'Añadir a tu historia', onClick: () => import('./views-stories.js').then((m) => m.openCreator()) }, icon('plus', 18))),
      statsEl),
    h('div', { class: 'ph-info' },
      h('div', { class: 'ph-name' },
        h('h2', { class: `name with-marks${user.nameStyle && user.nameStyle !== 'none' ? ` ns-${user.nameStyle}` : ''}`, style: { '--tint': user.nameColor || user.cover?.color || '#8F7BF6' } }, ...nameWithMarks(user.name, user)),
        user.pronouns && h('small', null, user.pronouns)),
      extras.category && h('span', { class: 'ph-cat' }, extras.category),
      user.bio ? bioBlock(user.bio) : self && h('a', { class: 'bio-add', href: '#/perfil/editar' }, 'Añadir biografía'),
      profileLinks(root, user.links ?? []),
      status, extras.newFollowersHint, extras.stickerRow,
      user.limited && h('p', { class: 'hint' }, 'Esta persona solo muestra su perfil completo a quien ya habla con ella.')));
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

export async function profileView(root, username) {
  const self = !username || username === store.me.username;
  if (self) backfillAvatar();
  let user = store.me;
  if (!self) {
    try {
      ({ user } = await api('GET', `/api/users/${encodeURIComponent(username)}`));
    } catch (err) {
      root.append(h('header', { class: 'top has-back' }, h('a', { class: 'icon-btn', href: '#/buscar', 'aria-label': 'Volver' }, icon('back')), h('h1', null, 'Perfil')), h('div', { class: 'empty' }, h('h2', null, 'No encontramos esa cuenta'), h('p', null, err.message)));
      return;
    }
  }

  const head = h('div');
  const purposeBox = h('div');
  const social = profileSocial(user, self);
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
    h('h1', null, user.username), menuBtn);
  const paint = () => {
    head.replaceChildren(plate(styledCover(user), bar(), true), headCard(root, user, self, { note, category: purposes.find((x) => x.id === user.purpose && !x.custom)?.label ?? (user.accountType === 'business' ? 'Negocio' : null), stickerRow: stickerRow(user.stickers ?? [], catalog), newFollowersHint: social.newFollowersHint }, social.stats));
    purposeBox.replaceChildren(purposeCard(root, user, purposes) ?? '');
  };
  paint();
  // nota, stickers, propósito y logros llegan un instante después (no frenan la pantalla)
  const achBox = h('div');
  getDecor().then((d) => { catalog = d.stickers; purposes = d.purposes ?? []; paint(); }).catch(() => {});
  api('GET', `/api/users/${encodeURIComponent(user.username)}/note`).then((d) => { note = d.note; paint(); }).catch(() => {});
  loadAchievements();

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
    const header = h('h3', null, h('span', null, self ? 'Tus logros' : 'Logros en grupos que compartís'), toggle);
    if (!data.groups.length) {
      // Sin logros todavía: tú ves una línea que explica de dónde salen (sin caja ni promoción);
      // a otras personas no se les muestra nada, como antes.
      achBox.replaceChildren(self ? h('div', { class: 'ach' }, h('h3', null, h('span', null, 'Tus logros')), h('p', { class: 'hint' }, 'Los logros salen dentro de los grupos: la administración de cada grupo puede darte insignias y un rol.')) : '');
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
      const item = (ic, label, run, danger = false) => h('button', { class: `menu-item${danger ? ' danger' : ''}`, type: 'button', onClick: () => { close(); run(); } }, icon(ic, 20), label);
      close = openSheet(root, user.name, h('div', { class: 'prof-more' },
        !user.blocked && anonOpen && item('lock', 'Mensaje anónimo', () => openAnonSend(root, user)),
        !user.blocked && item('gift', 'Regalar Premium', () => import('./views-premium.js').then((m) => m.openGiftSheet(root, user))),
        !user.blocked && item('eyeoff', storyHidden ? 'Dejar de ocultar tu historia' : 'Ocultar tu historia a esta persona', toggleStoryHide),
        item('flag', 'Denunciar', () => openReport(root, user), true),
        item('block', user.blocked ? 'Desbloquear' : 'Bloquear', toggleBlock, !user.blocked),
      ));
    };
    const paint = () => {
      box.replaceChildren(
        h('div', { class: 'actions prof-actions' },
          user.blocked ? h('button', { class: 'btn primary', type: 'button', onClick: toggleBlock }, icon('block', 18), 'Desbloquear') : social.followBtn,
          h('a', { class: 'btn soft', href: `#/chat/${encodeURIComponent(user.username)}` }, icon('chat', 18), user.blocked ? 'Ver chat' : 'Mensaje'),
          h('button', { class: 'btn soft icon-only', type: 'button', 'aria-label': 'Más opciones', title: 'Más opciones', onClick: openMore }, icon('more', 20)),
        ),
      );
    };
    paint();
    anonOpenFor(user.username).then((o) => { if (o) { anonOpen = true; paint(); } });
    api('GET', `/api/stories/hidden/${encodeURIComponent(user.username)}`).then((r) => { storyHidden = !!r.hidden; }).catch(() => {});
    return box;
  }

  // Compartir perfil: tarjeta con un QR que se lee con la cámara, y debajo copiar o enviar el enlace.
  const shareProfile = () => {
    const link = `${location.origin}/#/u/${encodeURIComponent(user.username)}`;
    openSheet(root, 'Compartir perfil', h('div', { class: 'qr-sheet' },
      h('div', { class: 'qr-card' }, avatar(user, { size: 64 }), qrEl(link), h('b', null, `@${user.username}`)),
      h('p', { class: 'hint' }, 'Quien lo escanee con la cámara abre este perfil.'),
      h('div', { class: 'prof-actions' },
        h('button', { class: 'btn soft', type: 'button', onClick: async () => {
          try { await navigator.clipboard.writeText(link); toast('Enlace copiado'); } catch { toast(`No se pudo copiar. El enlace es ${link}`, true); }
        } }, 'Copiar enlace'),
        navigator.share && h('button', { class: 'btn soft', type: 'button', onClick: () => navigator.share({ title: user.name, url: link }).catch(() => {}) }, 'Enviar'))));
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

  const logoutRow = self
    ? navRow('logout', 'Salir', 'Cerrar sesión en este aparato', { onClick: async () => {
        await api('POST', '/api/logout').catch(() => {});
        clearDrafts();
        disconnect();
        store.me = null;
        store.chats = [];
        store.groups = [];
        bus.emit('logout');
      } }, h('span', { 'aria-hidden': 'true' }))
    : null;

  // Cifras y enlaces ahora viven arriba, junto al avatar y la bio (ver headCard); aquí solo queda
  // lo que de verdad es "más abajo": el propósito de cuenta (si lo hay) y los botones de acción,
  // en un bloque con fondo propio para no dejar negro vacío entre la cabecera y las publicaciones.
  const card = h('div', { class: 'profile-card' }, purposeBox, actions);
  // Ajustes: antes era una lista larga pegada al final del perfil, obligando a bajar un montón
  // para llegar a las publicaciones. Ahora vive en un menú (☰, como TikTok/Instagram) que se abre
  // aparte — el perfil en sí queda corto, y lo que de verdad importa (logros, publicaciones) se ve
  // enseguida. Mismo componente de fila (navRow) de siempre, solo que dentro de una hoja.
  // Ajustes agrupados (26-dic): lo tuyo primero (nota, archivo, visitas, anónimos); después cuenta
  // (Premium y promoción), preferencias, administración y, al final, salir. Cada grupo es una tarjeta
  // con su título; un grupo sin filas (Administración, si no eres admin) no se pinta.
  const settingsGroup = (title, rows) => {
    const items = rows.filter(Boolean);
    return items.length ? h('section', { class: 'gsettings-group' }, title ? h('h3', { class: 'gsettings-title' }, title) : null, h('div', { class: 'gsettings' }, ...items)) : null;
  };
  const settingsList = [
    settingsGroup('Tu perfil', [
      // 'sparkle' (muchos trazos finos en forma de estrella de 8 puntas) se veía como una mancha
      // borrosa dentro del círculo pequeño del icono — todos los demás iconos de esta lista son
      // formas sólidas y simples a propósito. Cambiados a iconos con el mismo trazo limpio.
      self && navRow('clock', 'Mi nota', 'Texto corto, música o GIF que dura 24 horas', '#/perfil/nota'),
      self && navRow('archive', 'Archivo y destacadas', 'Tus historias pasadas y las que quieres conservar', '#/perfil/archivo'),
      self && navRow('user', 'Visitas a tu perfil', 'Quién ha entrado a verlo', '#/perfil/visitas'),
      self && anonRow(),
    ]),
    settingsGroup('Cuenta', [
      // Premium vuelve a Ajustes (19-dic, tarde): se probó como tarjeta suelta nada más entrar al
      // perfil y la persona pidió quitarlo de ahí — lo primero que se ve al entrar al perfil propio
      // no debe ser una invitación a pagar. Va en su propio grupo, debajo de lo personal.
      self && navRow('crown', 'Premium', store.me.premium ? 'Activo · insignia, marco Aura y portada Nebulosa' : 'Opcional, solo de estilo. Pruébalo gratis', '#/perfil/premium'),
      self && navRow('boost', 'Promoción', store.me.sponsored ? 'Activa · apareces como "Patrocinado"' : 'Aparece antes en búsqueda y sugerencias', '#/perfil/promocion'),
    ]),
    settingsGroup('Preferencias', [
      // Conexiones: otras apps y sitios en tu perfil. Se quitó sin querer en el rediseño del 17-dic
      // (y dejaba el selector de "Propósito" sin enlaces que elegir); vuelve a Ajustes.
      self && navRow('theme', 'Tema', 'Oscuro, claro y color de acento', '#/perfil/tema'),
      self && navRow('lock', 'Privacidad', 'En línea, última vez, lectura y quién ve tu perfil', '#/perfil/privacidad'),
    ]),
    settingsGroup(null, [self && store.me.isAdmin && navRow('shield', 'Administración', 'Ver y resolver denuncias', '#/perfil/admin')]),
    settingsGroup(null, [self && logoutRow]),
  ].filter(Boolean);
  if (self) {
    // Botón de publicar (+) junto al de Ajustes, arriba del todo: antes solo existía un punto de
    // entrada para crear publicación en Perfil cuando no había ninguna todavía (el botón grande
    // "Publicar" del estado vacío) — en cuanto había al menos una publicación, no quedaba ningún
    // "+" visible en esta pantalla. Mismo sitio que en Inicio (arriba, junto a los demás iconos).
    const createBtn = h('a', { class: 'icon-btn ph-create', href: '#/crear', 'aria-label': 'Publicar' }, icon('plus', 26));
    menuBtn = h('button', { class: 'icon-btn ph-menu', type: 'button', 'aria-label': 'Ajustes', onClick: () => openSheet(root, 'Ajustes', h('div', { class: 'gsettings-groups' }, ...settingsList)) }, icon('list', 26));
    menuBtn = h('div', { class: 'ph-top-actions' }, createBtn, menuBtn);
    paint(); // repinta la cabecera ahora que el botón ya existe
  }
  const awards = h('div', { class: 'pawards' }, social.reachHint, vitrinaSection(user, self), achBox);
  root.append(head, card, highlightsRow(user, self), postsSection(user, self, awards));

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
  };
  // 25-dic: antes, tocar la flecha de volver con cambios sin guardar los perdía en silencio.
  // Ahora se compara el borrador con cómo estaba al abrir y, si cambió, se pide confirmar antes de salir.
  const savedSnapshot = JSON.stringify(draft);
  const isDirty = () => JSON.stringify(draft) !== savedSnapshot;
  // La guardia la aplica main.js en cada cambio de ruta (incluye la flecha, los enlaces y el botón atrás).
  leaveGuard.dirty = isDirty;
  leaveGuard.hash = location.hash;
  leaveGuard.ask = (onYes) => confirmSheet(root, {
    title: '¿Salir sin guardar?',
    text: 'Los cambios que no has guardado se perderán.',
    action: 'Salir sin guardar',
    danger: false,
    onYes,
  });
  let catalog = { effects: [], stickers: [], frames: [], covers: [], nameStyles: [], nameColorTier: 2, tierNames: [], maxStickers: 5, themes: [], themeCovers: {}, themeEffects: {}, purposes: [] };
  const myTier = store.me.tier ?? 0;
  const lockedMsg = (tier) => toast('Esto es de Premium. Lo ves en Perfil → Premium', true);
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
        const row = { frame: frames, effect: effects, nameStyle: nameStyles, cover: covers }[kind];
        row?.querySelector('[aria-pressed="true"]')?.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
      } catch (e) {
        err.textContent = e.message;
        buyBtn.disabled = false;
      }
    } }, `Comprar por ${price}`);
    const close = openSheet(root, it.label, h('div', { class: 'stack' },
      h('p', { class: 'hint' }, `Se queda contigo para siempre, sin suscripción — no hace falta llevar Premium activo. Si prefieres tenerlo todo de una vez, mira los paquetes completos en Perfil → Premium.`),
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

  const myLevel = store.me.level?.level ?? 1;
  const group = (items, current, onPick, labels, unlock = {}, premium = []) =>
    h(
      'div',
      { class: 'chips', role: 'group' },
      items.map((id) =>
        h('button', { class: 'chip', type: 'button', disabled: ((unlock[id] ?? 0) > myLevel || (premium.includes(id) && !store.me.premium)) && current() !== id ? true : null, 'aria-pressed': String(current() === id), onClick: (e) => {
          onPick(id);
          for (const b of e.currentTarget.parentElement.children) b.setAttribute('aria-pressed', String(b === e.currentTarget));
          paintPreview();
        } }, (unlock[id] ?? 0) > myLevel ? `${labels[id]} · Nv ${unlock[id]}` : premium.includes(id) && !store.me.premium ? `${labels[id]} · Premium` : labels[id]),
      ),
    );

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
      userMsg.textContent = res.ok ? 'Está libre. Quien tenga tu enlace antiguo ya no te encontrará con él' : res.reason;
      paintSave();
    }, 350);
  } });

  // La foto se sube al elegirla (no espera a "Guardar cambios").
  const fileInput = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', class: 'sr-only', id: 'e-photo', tabindex: '-1' });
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
      const { user } = await upload('PUT', '/api/me/avatar', blob);
      store.me = user;
      toast('Foto actualizada');
      await sendSmallAvatar(blob);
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
  const covers = h('div', { class: 'chips row thumbs', role: 'group', 'aria-label': 'Portada' });
  // Portada (15-dic, a pedido explícito): la lista larga de fondos con nombre ("Aurora", "Ondas",
  // "Atardecer"...) se sentía como relleno que nadie iba a usar — lo que de verdad importa es tu
  // foto, tu vídeo o tu color. El resto no se quita del catálogo (rompería Temática y a quien ya
  // tenga uno puesto), pero queda oculto por defecto detrás de "Más fondos".
  const moreCoversBtn = h('button', { class: 'chip', type: 'button', hidden: true });
  let showMoreCovers = false;
  const frames = h('div', { class: 'chips row thumbs', role: 'group', 'aria-label': 'Marco de la foto' });
  const effects = h('div', { class: 'chips row', role: 'group', 'aria-label': 'Efecto del perfil' });
  const nameStyles = h('div', { class: 'chips row', role: 'group', 'aria-label': 'Estilo del nombre' });
  const nameColorRow = h('div', { class: 'chips', role: 'group', 'aria-label': 'Color exacto del nombre' });
  const themes = h('div', { class: 'chips row', role: 'group', 'aria-label': 'Tu temática' });
  const coverFile = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', hidden: true });
  const coverBtn = h('button', { class: 'chip', type: 'button', onClick: () => coverFile.click() }, icon('plus', 16), 'Subir imagen de la galería');
  const coverDel = h('button', { class: 'chip', type: 'button', hidden: true, onClick: async () => {
    try {
      const { user } = await api('DELETE', '/api/me/cover');
      store.me = user;
      if (draft.cover.style === 'photo') draft.cover.style = 'aurora';
      draft.cover.image = null;
      paintDecor(); paintPreview();
      toast('Imagen quitada');
    } catch (err) { toast(err.message, true); }
  } }, 'Quitar imagen');
  const uploadCoverBlob = async (blob) => {
    try {
      const { user } = await upload('PUT', '/api/me/cover', blob);
      store.me = user;
      draft.cover.style = 'photo';
      draft.cover.image = user.cover.image;
      paintDecor(); paintPreview();
      toast('Imagen de portada puesta');
    } catch (err) { toast(err.message, true); }
    finally { coverBtn.disabled = false; }
  };
  coverFile.addEventListener('change', async () => {
    const file = coverFile.files?.[0];
    coverFile.value = '';
    if (!file) return;
    coverBtn.disabled = true;
    try {
      const blob = await openCropper(file, { aspect: 1200 / 500, outW: 1200, outH: 500, title: 'Ajusta tu portada' });
      if (!blob) { coverBtn.disabled = false; return; }
      const bmp = await createImageBitmap(blob);
      coverBtn.disabled = false;
      openOverlayEditor(bmp, {
        title: 'Edita tu portada', doneLabel: 'Usar portada', imageMaxKb: 680,
        onDone: (outBlob) => { coverBtn.disabled = true; uploadCoverBlob(outBlob); },
        onCancel: () => { coverBtn.disabled = true; uploadCoverBlob(blob); },
      });
    } catch (err) { toast(err.message, true); coverBtn.disabled = false; }
  });
  // vídeo propio de portada (14-dic): un clip corto que se reproduce solo, sin sonido y en bucle.
  const myVideo = () => draft.cover.video || store.me.cover?.video || null;
  const coverVideoFile = h('input', { type: 'file', accept: 'video/mp4,video/webm,video/quicktime', hidden: true });
  const coverVideoBtn = h('button', { class: 'chip', type: 'button', onClick: () => coverVideoFile.click() }, icon('image', 16), 'Subir un vídeo');
  const coverVideoDel = h('button', { class: 'chip', type: 'button', hidden: true, onClick: async () => {
    try {
      const { user } = await api('DELETE', '/api/me/cover/video');
      store.me = user;
      if (draft.cover.style === 'video') draft.cover.style = 'aurora';
      draft.cover.video = null;
      paintDecor(); paintPreview();
      toast('Vídeo quitado');
    } catch (err) { toast(err.message, true); }
  } }, 'Quitar vídeo');
  coverVideoFile.addEventListener('change', async () => {
    const file = coverVideoFile.files?.[0];
    coverVideoFile.value = '';
    if (!file) return;
    if (file.size > 20 * 1024 * 1024) { toast('El vídeo pesa demasiado (máximo 20 MB)', true); return; }
    coverVideoBtn.disabled = true;
    try {
      const { user } = await upload('PUT', '/api/me/cover/video', file);
      store.me = user;
      draft.cover.style = 'video';
      draft.cover.video = user.cover.video;
      paintDecor(); paintPreview();
      toast('Vídeo de portada puesto');
    } catch (err) { toast(err.message, true); }
    finally { coverVideoBtn.disabled = false; }
  });
  const frameFile = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', hidden: true });
  const frameBtn = h('button', { class: 'chip', type: 'button', onClick: () => frameFile.click() }, icon('plus', 16), 'Subir tu propio marco');
  const frameDel = h('button', { class: 'chip', type: 'button', hidden: true, onClick: async () => {
    try {
      const { user } = await api('DELETE', '/api/me/frame-image');
      store.me = user;
      if (draft.frame === 'photo') draft.frame = 'ring';
      draft.frameImage = null;
      paintDecor(); paintPreview();
      toast('Marco quitado');
    } catch (err) { toast(err.message, true); }
  } }, 'Quitar marco propio');
  frameFile.addEventListener('change', async () => {
    const file = frameFile.files?.[0];
    frameFile.value = '';
    if (!file) return;
    frameBtn.disabled = true;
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
    finally { frameBtn.disabled = false; }
  });
  const picker = h('div', { class: 'stickers pick', role: 'group', 'aria-label': 'Stickers' });
  const stickCount = h('p', { class: 'hint', style: { 'margin-top': '8px' } });
  const tag = () => null; // los de pago se ven con candado, sin etiquetas
  /** Piezas sueltas (marco/efecto/estilo de nombre) ya compradas aparte, aunque la suscripción no las cubra. */
  const isOwned = (kind, id) => (catalog.owned ?? []).some((o) => o.kind === kind && o.id === id);
  /** Al tocar una pieza bloqueada: comprarla suelta (si existe ese tipo) o, si no, el aviso de siempre. */
  const onLocked = (kind, it) => (kind ? openBuyItemSheet(kind, it) : lockedMsg(it.tier));
  /** Una opción del catálogo: bloqueada si es de otro plan y no se compró suelta (sigue visible para que se vea lo que hay). */
  const chip = (it, current, onPick, extra, kind) => {
    const locked = (it.tier ?? 0) > myTier && current !== it.id && !isOwned(kind, it.id);
    return h('button', { class: `chip fxchip${locked ? ' locked' : ''}`, type: 'button', 'aria-pressed': String(current === it.id), onClick: () => (locked ? onLocked(kind, it) : onPick(it.id)) },
      extra ?? it.label, locked && h('span', { class: 'lock', 'aria-label': 'Con Premium' }, '🔒'));
  };
  /** Portada como miniatura redonda con su nombre debajo (se entiende de un vistazo). */
  const myImage = () => draft.cover.image || store.me.cover?.image || null;
  const myFrameImage = () => draft.frameImage || store.me.frameImage || null;
  const thumb = (it, current, onPick) => {
    const locked = (it.tier ?? 0) > myTier && current !== it.id && !isOwned('cover', it.id);
    const own = it.id === 'photo';
    const ownVideo = it.id === 'video';
    const bgImg = own && myImage() ? `center / cover url("${myImage()}")` : null;
    const hasVideo = ownVideo && myVideo();
    const empty = (own && !bgImg) || (ownVideo && !hasVideo);
    const act = () => (own ? coverFile.click() : coverVideoFile.click());
    return h('button', { class: `thumb${locked ? ' locked' : ''}`, type: 'button', 'aria-pressed': String(current === it.id), 'aria-label': it.label, onClick: () => (locked ? openBuyItemSheet('cover', it) : empty ? act() : onPick(it.id)) },
      h('span', { class: `disc${empty ? ' add' : ''}`, style: { background: bgImg ?? ((own || ownVideo) ? '' : coverThumb(it.id)) } },
        hasVideo && h('video', { class: 'disc-video', src: myVideo(), muted: true, autoplay: true, loop: true, playsinline: true }),
        empty && icon('plus', 22), locked && h('span', { class: 'lock', 'aria-label': 'Con Premium' }, icon('lock', 12))),
      h('small', null, it.label));
  };
  /** Marco como miniatura con la foto real de la persona puesta — se ve el resultado de verdad,
   *  no solo un nombre de texto (igual que ya hace la portada arriba). */
  const frameThumb = (f, current, onPick) => {
    const locked = (f.tier ?? 0) > myTier && current !== f.id && !isOwned('frame', f.id);
    const own = f.id === 'photo';
    const previewUser = { username: store.me.username, name: store.me.name, photo: store.me.photo, frame: f.id, frameImage: myFrameImage(), cover: { color: draft.cover.color } };
    return h('button', { class: `thumb frame-thumb${locked ? ' locked' : ''}`, type: 'button', 'aria-pressed': String(current === f.id), 'aria-label': f.label, onClick: () => {
        if (locked) return openBuyItemSheet('frame', f);
        if (own && !myFrameImage()) return frameFile.click();
        onPick(f.id);
      } },
      h('span', { class: 'disc frame-disc' }, avatar(previewUser, { size: 52, framed: f.id !== 'none' }),
        own && !myFrameImage() && h('span', { class: 'frame-add' }, icon('plus', 16)),
        locked && h('span', { class: 'lock', 'aria-label': 'Con Premium' }, icon('lock', 12))),
      h('small', null, f.label));
  };
  const paintDecor = () => {
    coverDel.hidden = !myImage();
    coverVideoDel.hidden = !myVideo();
    frameDel.hidden = !myFrameImage();
    // Portada (15-dic): solo quedan Tu foto y Tu vídeo a la vista — ni "Tu color" ni los fondos con
    // nombre ("Aurora" incluida, aunque sea el valor de fábrica de toda cuenta nueva) se muestran por
    // defecto; el resto del catálogo sigue existiendo por debajo y aparece con "Más fondos".
    const basicIds = ['photo', 'video'];
    const basics = catalog.covers.filter((c) => basicIds.includes(c.id));
    const rest = catalog.covers.filter((c) => !basicIds.includes(c.id));
    // "aurora" es el valor de fábrica, no algo que alguien eligió — nunca se fija como "lo que ya tenías
    // puesto". Cualquier otro fondo que sí se haya elegido a propósito (tocando "Más fondos", o puesto
    // por una Temática) se sigue viendo igual aunque el panel esté colapsado — nunca desaparece sin avisar.
    const current = draft.cover.style !== 'aurora' ? rest.find((c) => c.id === draft.cover.style) : null;
    const pickCover = (id) => { draft.cover.style = id; paintDecor(); paintPreview(); };
    moreCoversBtn.hidden = !rest.length;
    moreCoversBtn.textContent = showMoreCovers ? 'Ocultar más fondos' : 'Más fondos';
    moreCoversBtn.onclick = () => { showMoreCovers = !showMoreCovers; paintDecor(); };
    covers.replaceChildren(
      ...basics.map((c) => thumb(c, draft.cover.style, pickCover)),
      ...(!showMoreCovers && current ? [thumb(current, draft.cover.style, pickCover)] : []),
      ...(showMoreCovers ? rest.map((c) => thumb(c, draft.cover.style, pickCover)) : []),
    );
    frames.replaceChildren(...catalog.frames.map((f) => frameThumb(f, draft.frame, (id) => {
      draft.frame = id; paintDecor(); paintPreview();
    })));
    effects.replaceChildren(...catalog.effects.map((e) => chip(e, draft.effect, (id) => { draft.effect = id; paintDecor(); paintCover(); }, h('span', { class: 'fx-label' }, h('span', { class: 'fx-emoji', 'aria-hidden': 'true' }, EFFECT_EMOJI[e.id] ?? '✦'), ' ', e.label), 'effect')));
    nameStyles.replaceChildren(...catalog.nameStyles.map((n) => chip(n, draft.nameStyle, (id) => { draft.nameStyle = id; paintDecor(); paintHead(); }, h('span', { class: `ns-pick${n.id !== 'none' ? ` ns-${n.id}` : ''}`, style: { '--tint': draft.nameColor || draft.cover.color || '#8F7BF6' } }, n.label), 'nameStyle')));
    // Color exacto del nombre, independiente del color de la portada — "nombre brillante, tú eliges el color"
    // de Premium Plus (como Discord Nitro). Con un estilo "Normal" no se nota, así que se oculta entonces.
    const nameColorLocked = myTier < catalog.nameColorTier;
    nameColorRow.replaceChildren(
      h('button', { class: 'chip', type: 'button', 'aria-pressed': String(!draft.nameColor), onClick: () => { draft.nameColor = null; paintDecor(); paintHead(); } }, 'Igual que tu portada'),
      h('label', { class: `swatch custom${nameColorLocked ? ' locked' : ''}`, 'aria-pressed': String(!!draft.nameColor) },
        h('span', { class: 'sr-only' }, 'Elegir el color exacto del nombre'),
        nameColorLocked
          ? null
          : h('input', { type: 'color', value: (draft.nameColor || draft.cover.color).toLowerCase(), onInput: (e) => { draft.nameColor = e.target.value.toUpperCase(); paintDecor(); paintHead(); } }),
        nameColorLocked && h('span', { class: 'lock', 'aria-label': 'Con Premium Plus' }, '🔒')),
      nameColorLocked && h('button', { class: 'chip', type: 'button', onClick: () => lockedMsg(catalog.nameColorTier) }, `Elegir color exacto · ${catalog.tierNames?.[catalog.nameColorTier] ?? 'Premium Plus'}`),
    );
    themes.replaceChildren(
      h('button', { class: 'chip', type: 'button', 'aria-pressed': String(!draft.theme), onClick: () => { draft.theme = ''; paintDecor(); } }, 'Sin temática'),
      ...(catalog.themes ?? []).map((t) => h('button', { class: 'chip', type: 'button', 'aria-pressed': String(draft.theme === t.id), onClick: () => {
        draft.theme = t.id;
        // al elegir un tema se nota de una vez: se aplican ya la portada y el efecto que más combinan (se pueden cambiar debajo)
        const topCover = catalog.themeCovers?.[t.id]?.find((id) => catalog.covers.some((c) => c.id === id));
        const topEffect = catalog.themeEffects?.[t.id]?.find((id) => catalog.effects.some((e) => e.id === id));
        if (topCover) draft.cover.style = topCover;
        if (topEffect) draft.effect = topEffect;
        paintDecor(); paintPreview();
        toast(`Portada y efecto puestos a juego con ${t.label}. Puedes cambiarlos abajo.`);
      } }, `${t.emoji} ${t.label}`)),
    );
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
  const purposeFields = h('div', { class: 'stack', style: { 'margin-top': '12px' } });
  function paintPurpose() {
    paintRows();
    const p = (catalog.purposes ?? []).find((x) => x.id === draft.purpose);
    if (!p) { purposeFields.replaceChildren(); return; }
    if (p.custom) {
      // Propósito "Otro": sin campos fijos, la persona escribe sus propias etiquetas y valores (hasta 4).
      const items = Array.isArray(draft.purposeData.items) ? draft.purposeData.items.map((it) => ({ key: it.key ?? '', value: it.value ?? '' })) : [];
      draft.purposeData = { ...draft.purposeData, items };
      purposeFields.replaceChildren(
        ...items.map((it, i) => h('div', { class: 'row', style: { gap: '8px', 'align-items': 'center' } },
          h('input', { class: 'input', style: { flex: '1' }, maxlength: '30', placeholder: 'Etiqueta (ej. Horario)', value: it.key, onInput: (e) => { items[i].key = e.target.value; } }),
          h('input', { class: 'input', style: { flex: '2' }, maxlength: '80', placeholder: 'Valor (ej. Lun-Vie 9 a 18)', value: it.value, onInput: (e) => { items[i].value = e.target.value; } }),
          h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Quitar este dato', onClick: () => { items.splice(i, 1); paintPurpose(); } }, icon('close', 16)),
        )),
        items.length < 4 ? h('button', { class: 'chip', type: 'button', onClick: () => { items.push({ key: '', value: '' }); paintPurpose(); } }, '+ Añadir dato') : null,
        h('p', { class: 'hint', style: { 'margin-top': '6px' } }, 'Escribe tus propias etiquetas (ej. "Horario", "Idiomas") y sus valores — hasta 4 datos.'),
      );
      return;
    }
    purposeFields.replaceChildren(
      ...p.fields.map((f) => h('label', { class: 'field' }, h('span', null, f.label),
        h('input', { class: 'input', maxlength: String(f.max), placeholder: f.placeholder, value: draft.purposeData[f.key] ?? '', onInput: (e) => { draft.purposeData = { ...draft.purposeData, [f.key]: e.target.value }; } }))),
    );
  }
  paintPurpose();

  paintPhoto();
  paintSwatches();

  const sec = (iconName, text) => h('div', { class: 'section-label with-icon' }, icon(iconName, 14), text);
  // Se recuerda cómo reabrir la última hoja de selector (marco/efecto/estilo...), para que la hoja
  // de comprar una pieza suelta pueda cerrarla primero y volver a ella después, en vez de apilarse
  // encima (dos hojas a la vez se veían mal: la de abajo se cortaba contra el borde de la de arriba).
  const sheet = (title, ...content) => {
    activeSheetClose?.(); // por si quedó otra abierta, nunca dos a la vez
    activeSheetClose = openSheet(root, title, h('div', { class: 'stack' }, ...content), { onClose: () => { activeSheetClose = null; paintRows(); } });
    activeSheetReopen = () => sheet(title, ...content);
    return activeSheetClose;
  };

  const openPhotoSheet = () => {
    const close = sheet('Foto de perfil',
      h('div', null,
        h('button', { class: 'opt', type: 'button', onClick: () => { close(); fileInput.click(); } }, icon('image', 24), h('span', { class: 'tx' }, 'Elegir de la galería')),
        h('button', { class: 'opt', type: 'button', onClick: () => { close(); openFrameSheet(); } }, icon('frame', 24), h('span', { class: 'tx' }, 'Ponerle un marco')),
        store.me.photo && h('button', { class: 'opt', type: 'button', style: { color: 'var(--danger-text)' }, onClick: () => { close(); removeBtn.click(); } }, icon('trash', 24), h('span', { class: 'tx' }, 'Quitar la foto'))));
  };
  const openPronouns = () => {
    const own = h('input', { class: 'input', maxlength: '20', placeholder: 'Escribe los tuyos', value: ['ella', 'él', 'elle'].includes(draft.pronouns) ? '' : draft.pronouns, onInput: (e) => { draft.pronouns = e.target.value.trim(); paintSave(); } });
    const close = sheet('Pronombres', h('div', null, ...[['', 'No mostrar'], ['ella', 'ella'], ['él', 'él'], ['elle', 'elle']].map(([id, label]) => h('button', { class: 'opt', type: 'button', onClick: () => { draft.pronouns = id; close(); } }, h('span', { class: 'tx' }, label), draft.pronouns === id && h('span', { class: 'ck' }, icon('check', 24))))), own);
  };
  const openLinks = () => {
    const box = h('div');
    const paint = () => box.replaceChildren(
      ...draft.links.map((l, i) => h('div', { class: 'link-edit' },
        h('div', null, h('input', { class: 'input', type: 'url', inputmode: 'url', placeholder: 'miweb.es', 'aria-label': 'Dirección', value: l.url, onInput: (e) => { l.url = e.target.value; paintSave(); } }),
          i > 0 && h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Subir este enlace', onClick: () => { draft.links.splice(i - 1, 0, ...draft.links.splice(i, 1)); paint(); } }, icon('up', 20)),
          h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Quitar este enlace', onClick: () => { draft.links.splice(i, 1); paint(); paintSave(); } }, icon('trash', 20))),
        h('input', { class: 'input', maxlength: '40', placeholder: 'Título (opcional)', 'aria-label': 'Título', value: l.title, onInput: (e) => { l.title = e.target.value; paintSave(); } }))),
      draft.links.length < 5 && h('button', { class: 'opt', type: 'button', onClick: () => { draft.links.push({ title: '', url: '' }); paint(); box.querySelectorAll('input[type=url]')[draft.links.length - 1]?.focus(); } }, icon('plus', 24), h('span', { class: 'tx' }, 'Añadir enlace')));
    paint();
    sheet('Enlaces', h('p', { class: 'hint' }, 'Hasta cinco. El primero es el que más se ve.'), box);
  };
  const openAccountTypeSheet = () => pickOne(root, 'Tipo de cuenta', [
    { id: 'personal', label: 'Personal' },
    { id: 'business', label: 'Negocio', sub: 'Añade la etiqueta «Negocio» junto a tu nombre' },
  ], draft.accountType, (id) => { draft.accountType = id; paintRows(); });
  const openPurposeData = () => sheet('Datos de tu categoría', h('p', { class: 'hint' }, 'Salen en tu perfil, con un botón para verlos. Lo que dejes vacío no se muestra.'), purposeFields);
  const openPurposeSheet = () => pickOne(root, 'Categoría', [{ id: '', label: 'Ninguna' }, ...(catalog.purposes ?? []).map((x) => ({ id: x.id, label: x.label }))], draft.purpose ?? '', (id) => {
    if (id === (draft.purpose ?? '')) return;
    draft.purpose = id;
    draft.purposeData = {};
    paintPurpose();
    if (id) openPurposeData();
  });
  const openThemeSheet = () => sheet('Temática',
    preview, themes,
    h('p', { class: 'hint' }, 'Según lo que elijas, verás antes portadas y efectos que combinan con eso.'));
  const openCoverSheet = () => sheet('Portada',
    preview, covers,
    h('div', { class: 'chips', style: { 'margin-top': '10px' } }, coverBtn, coverVideoBtn, coverDel, coverVideoDel, coverFile, coverVideoFile, moreCoversBtn),
    h('p', { class: 'hint', style: { 'margin-top': '6px' } }, 'Puedes usar una foto tuya o un vídeo corto propio: se recorta y se reduce solo.'),
    sec('gem', 'Color'),
    swatches);
  const openFrameSheet = () => sheet('Marco de la foto',
    preview, frames,
    h('div', { class: 'chips', style: { 'margin-top': '10px' } }, frameBtn, frameDel, frameFile),
    h('p', { class: 'hint' }, 'También puedes usar tu propio diseño (PNG, JPG o WebP) como marco: se recorta en cuadrado y se pinta como anillo alrededor de tu foto.'));
  const openEffectSheet = () => sheet('Efecto del perfil', preview, effects);
  const openNameStyleSheet = () => sheet('Estilo del nombre',
    preview, nameStyles,
    h('p', { class: 'hint', style: { 'margin-top': '10px' } }, 'Por defecto, un estilo con color usa el mismo color que tu portada. Con Premium Plus puedes elegir un color distinto solo para tu nombre.'),
    nameColorRow);
  const openStickersSheet = () => sheet('Stickers', picker, stickCount);

  const labelOf = (list, id, none) => list?.find((x) => x.id === id)?.label ?? none;
  const field = (id, label, input, extra) => h('label', { class: 'opt field', for: id }, h('span', { class: 'lb' }, label), input, extra);
  const row = (ic, label, value, onClick) => optRow({ ic, label, value, onClick });
  const about = [
    row(null, 'Pronombres', () => draft.pronouns || 'No se muestran', openPronouns),
    row(null, 'Enlaces', () => (draft.links.length ? (draft.links.length === 1 ? '1 enlace' : `${draft.links.length} enlaces`) : 'Añadir'), openLinks),
    row(null, 'Categoría', () => labelOf(catalog.purposes, draft.purpose, 'Ninguna'), openPurposeSheet),
    row(null, 'Datos de tu categoría', () => { const n = Array.isArray(draft.purposeData.items) ? draft.purposeData.items.filter((x) => x.value).length : Object.values(draft.purposeData).filter(Boolean).length; return n ? `${n} ${n === 1 ? 'dato' : 'datos'}` : 'Añadir'; }, openPurposeData),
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
  paintRows = () => { for (const x of [...about, ...look]) x.paint(); about[3].hidden = !draft.purpose; paintSave(); };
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
    h('div', { class: 'msg mine' }, '¡Hecho! A las nueve'));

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

  root.append(
    h('header', { class: 'top has-back' }, h('a', { class: 'icon-btn', href: '#/perfil', 'aria-label': 'Volver al perfil' }, icon('back')), h('h1', null, 'Tema')),
    h('div', { class: 'pad theme-page' }, preview, modes,
      h('div', { class: 'theme-row' }, h('b', null, 'Color'), accentName), accentRow,
      h('p', { class: 'hint' }, 'Solo cambia cómo ves la app en este aparato.')),
  );
}

export function privacyView(root) {
  const p = () => store.me.privacy;
  const list = h('div', { class: 'settings' });

  async function save(change, undo) {
    try {
      const { user } = await api('PATCH', '/api/me', { privacy: change });
      store.me = user;
      toast('Guardado');
    } catch (err) {
      undo();
      toast(err.message, true);
    }
  }

  const toggle = (id, title, text, key) => {
    const btn = h('button', { class: 'switch', type: 'button', role: 'switch', id, 'aria-checked': String(p()[key]), 'aria-labelledby': `${id}-t`, onClick: () => {
      const next = !(btn.getAttribute('aria-checked') === 'true');
      btn.setAttribute('aria-checked', String(next));
      save({ [key]: next }, () => btn.setAttribute('aria-checked', String(!next)));
    } }, h('i'));
    return h('div', { class: 'setting' }, h('div', { class: 'body' }, h('div', { class: 'name', id: `${id}-t` }, title), h('div', { class: 'sub wrap' }, text)), btn);
  };

  // Notificaciones push: a diferencia del resto de esta pantalla, no es un ajuste de la cuenta
  // (no vive en store.me.privacy) — es por aparato/navegador, igual que WhatsApp Web: este mismo
  // interruptor, abierto en el móvil, puede estar apagado y encendido a la vez que en el portátil.
  const pushSwitch = h('button', { class: 'switch', type: 'button', role: 'switch', id: 'p-push', 'aria-checked': 'false', 'aria-labelledby': 'p-push-t' }, h('i'));
  const pushSub = h('div', { class: 'sub wrap' }, 'Recibe un aviso de mensajes nuevos aunque tengas la app cerrada, en este aparato.');
  const paintPush = (st) => {
    pushSwitch.setAttribute('aria-checked', String(st.subscribed));
    pushSwitch.disabled = !st.supported || st.permission === 'denied';
    pushSub.textContent = !st.supported
      ? 'Este navegador no admite avisos push.'
      : st.permission === 'denied'
        ? 'Bloqueaste los avisos para esta app — actívalos en los ajustes del sitio, en tu navegador.'
        : 'Recibe un aviso de mensajes nuevos aunque tengas la app cerrada, en este aparato.';
  };
  pushSwitch.onclick = async () => {
    const wantOn = pushSwitch.getAttribute('aria-checked') !== 'true';
    pushSwitch.disabled = true;
    try {
      if (wantOn) await enablePush(); else await disablePush();
      pushSwitch.setAttribute('aria-checked', String(wantOn));
      toast(wantOn ? 'Notificaciones activadas en este aparato' : 'Notificaciones desactivadas en este aparato');
    } catch (err) { toast(err.message, true); }
    pushSwitch.disabled = false;
  };
  pushStatus().then(paintPush);
  const pushRow = h('div', { class: 'setting' }, h('div', { class: 'body' }, h('div', { class: 'name', id: 'p-push-t' }, 'Notificaciones en este aparato'), pushSub), pushSwitch);

  const who = h('div', { class: 'chips', role: 'group', 'aria-label': 'Quién ve tu perfil completo' });
  const paintWho = () =>
    who.replaceChildren(
      ...[['everyone', 'Todo el mundo'], ['contacts', 'Solo con quien hablo']].map(([id, label]) =>
        h('button', { class: 'chip', type: 'button', 'aria-pressed': String(p().profile === id), onClick: () => {
          const before = p().profile;
          store.me.privacy.profile = id;
          paintWho();
          save({ profile: id }, () => { store.me.privacy.profile = before; paintWho(); });
        } }, label),
      ),
    );
  paintWho();

  // Quién puede escribirte (24-dic, pedido directo): mismo patrón de chips que "Quién ve tu perfil
  // completo", ya probado arriba — 3 opciones en vez de 2, porque aquí hay un término medio real
  // (solicitud de mensaje) entre "todos" y "nadie que no siga".
  const msgPolicy = h('div', { class: 'chips', role: 'group', 'aria-label': 'Quién puede escribirte' });
  const paintMsgPolicy = () =>
    msgPolicy.replaceChildren(
      ...[['everyone', 'Todos'], ['requests', 'Solicitud si no te sigue'], ['follows_only', 'Solo quien sigues']].map(([id, label]) =>
        h('button', { class: 'chip', type: 'button', 'aria-pressed': String(p().messagePolicy === id), onClick: () => {
          const before = p().messagePolicy;
          store.me.privacy.messagePolicy = id;
          paintMsgPolicy();
          save({ messagePolicy: id }, () => { store.me.privacy.messagePolicy = before; paintMsgPolicy(); });
        } }, label),
      ),
    );
  paintMsgPolicy();

  root.append(
    h('header', { class: 'top has-back' }, h('a', { class: 'icon-btn', href: '#/perfil', 'aria-label': 'Volver al perfil' }, icon('back')), h('h1', null, 'Privacidad')),
    h(
      'div',
      { class: 'pad' },
      h('p', { class: 'hint', style: { 'margin-bottom': '8px' } }, 'Tú decides qué se ve. Si ocultas algo, tampoco ves lo mismo de las demás personas.'),
      toggle('p-online', 'Mostrar cuando estoy en línea', 'Incluye la última vez que te conectaste.', 'showOnline'),
      toggle('p-read', 'Confirmación de lectura', 'Muestra "Visto" cuando lees un mensaje.', 'readReceipts'),
      toggle('p-ach', 'Mostrar mis logros', 'Las insignias y niveles de tus grupos se ven en tu perfil y en la lista de miembros. Si lo ocultas, solo tú los ves.', 'achievements'),
      toggle('p-ghost', 'Modo fantasma', 'Mira perfiles sin dejar rastro. A cambio, tú tampoco ves quién visita el tuyo.', 'ghost'),
      pushRow,
      h('div', { class: 'gsettings', style: { margin: '16px 0' } },
        navRow('block', 'Personas bloqueadas', 'Ver y desbloquear', '#/perfil/bloqueados'),
        navRow('eyeoff', 'Personas a las que ocultas tu historia', 'Dejan de ver todas tus historias', '#/perfil/historia-oculta')),
      h('div', { class: 'section-label', style: { padding: '24px 0 8px' } }, 'Quién ve tu perfil completo'),
      who,
      h('p', { class: 'hint', style: { 'margin-top': '10px' } }, 'Las demás personas siempre verán tu nombre y usuario para poder encontrarte.'),
      h('div', { class: 'section-label', style: { padding: '24px 0 8px' } }, 'Quién puede escribirte'),
      msgPolicy,
      h('p', { class: 'hint', style: { 'margin-top': '10px' } }, 'Si eliges "Solicitud si no te sigue", quien no sigues puede escribirte igual, pero la conversación no se abre como un chat normal hasta que la aceptas. Seguir a alguien (o que te siga) siempre te deja escribirle directo, sin importar este ajuste.'),
      h('div', { class: 'section-label', style: { padding: '24px 0 8px' } }, 'Tiempo en la app'),
      timeLimitControl(),
      h('p', { class: 'hint', style: { 'margin-top': '10px' } }, 'Opcional y solo en este dispositivo. Si llegas al límite del día, te avisamos una vez; no se bloquea nada.'),
      h('div', { class: 'section-label', style: { padding: '24px 0 8px' } }, 'Tus datos'),
      h('div', { class: 'gsettings', style: { margin: '0 0 16px' } },
        navRow('info', 'Descargar mis datos', 'Un archivo con tu perfil, tus publicaciones, destacadas y conexiones', { href: '/api/me/export', rel: 'noopener' })),
      h('div', { class: 'section-label', style: { padding: '24px 0 8px' } }, 'Documentos legales'),
      h('div', { class: 'gsettings', style: { margin: '0 0 16px' } },
        navRow('info', 'Términos de uso', 'Lo que puedes y no puedes hacer en la app', { href: '/terminos.html', target: '_blank', rel: 'noopener' }),
        navRow('info', 'Política de privacidad', 'Qué datos guardamos y para qué', { href: '/privacidad.html', target: '_blank', rel: 'noopener' })),
      h('button', { class: 'btn danger block', type: 'button', style: { 'margin-top': '8px' }, onClick: () => openDeleteSheet(root) }, 'Borrar mi cuenta'),
    ),
  );
}

/** Borrar la cuenta: pide la contraseña y explica qué se pierde. */
function openDeleteSheet(root) {
  const error = h('p', { class: 'error', role: 'alert' });
  const pass = h('input', { class: 'input', id: 'del-pass', type: 'password', autocomplete: 'current-password', placeholder: 'Tu contraseña' });
  const go = h('button', { class: 'btn danger-solid block', type: 'button', onClick: async () => {
    go.disabled = true;
    error.textContent = '';
    try {
      await api('DELETE', '/api/me', { password: pass.value });
      close();
      disconnect();
      store.me = null;
      store.chats = [];
      store.groups = [];
      bus.emit('logout');
    } catch (err) {
      error.textContent = err.message;
      go.disabled = false;
    }
  } }, 'Borrar para siempre');
  const close = openSheet(root, 'Borrar mi cuenta', h('div', null, h('p', { class: 'hint', style: { margin: '4px 0 14px', 'line-height': '1.5' } }, 'Se borran tu perfil, tu foto, tus mensajes, tus insignias y tu lugar en los grupos. Los grupos que diriges pasan a otra persona. No se puede deshacer.'), h('label', { class: 'field', for: 'del-pass' }, h('span', null, 'Escribe tu contraseña para confirmar'), pass), error, h('div', { style: { 'margin-top': '16px' } }, go), h('button', { class: 'btn line block', type: 'button', style: { 'margin-top': '10px' }, onClick: () => close() }, 'Cancelar')));
  pass.focus();
}

// ---------- visitas ----------
export async function visitsView(root) {
  root.append(h('header', { class: 'top has-back' }, h('a', { class: 'icon-btn', href: '#/perfil', 'aria-label': 'Volver al perfil' }, icon('back')), h('h1', null, 'Visitas')));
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
    list.append(h('div', { class: 'empty' }, h('h2', null, 'Modo fantasma activado'), h('p', null, 'Mientras esté activado, nadie ve tus visitas y tú tampoco ves las de tu perfil.'), h('a', { class: 'btn primary', href: '#/perfil/privacidad' }, 'Ir a Privacidad')));
    return;
  }
  if (data.visits.length === 0) {
    list.append(h('div', { class: 'empty' }, h('h2', null, 'Todavía no hay visitas'), h('p', null, 'Cuando alguien entre a tu perfil, aparecerá aquí.')));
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
}

// ---------- personas bloqueadas ----------
export async function blockedView(root) {
  root.append(h('header', { class: 'top has-back' }, h('a', { class: 'icon-btn', href: '#/perfil/privacidad', 'aria-label': 'Volver a Privacidad' }, icon('back')), h('h1', null, 'Bloqueados')));
  const list = h('div', { class: 'list' });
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
      list.append(h('div', { class: 'empty' }, h('h2', null, 'No has bloqueado a nadie'), h('p', null, 'Las personas que bloquees aparecerán aquí y podrás desbloquearlas cuando quieras.')));
      return;
    }
    for (const u of data.blocks) {
      list.append(
        h(
          'div',
          { class: 'row' },
          avatar(u, { size: 48 }),
          h('div', { class: 'body' }, h('div', { class: 'name' }, u.name), h('div', { class: 'sub' }, `@${u.username}`)),
          h('button', { class: 'chip', type: 'button', onClick: async () => {
            try {
              await setBlocked(u, false);
              data.blocks = data.blocks.filter((x) => x.username !== u.username);
              toast(`Has desbloqueado a ${u.name}`);
              paint();
            } catch (err) {
              toast(err.message, true);
            }
          } }, 'Desbloquear'),
        ),
      );
    }
  };
  paint();
}

// ---------- personas a las que ocultas tu historia ----------
export async function hiddenStoriesView(root) {
  root.append(h('header', { class: 'top has-back' }, h('a', { class: 'icon-btn', href: '#/perfil/privacidad', 'aria-label': 'Volver a Privacidad' }, icon('back')), h('h1', null, 'Historia oculta')));
  const list = h('div', { class: 'list' });
  root.append(h('p', { class: 'hint pad', style: { 'padding-bottom': '0' } }, 'Estas personas no ven ninguna de tus historias, ni las que ya publicaste ni las nuevas, aunque las menciones en ellas.'), list);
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
      list.append(h('div', { class: 'empty' }, h('h2', null, 'No le ocultas tu historia a nadie'), h('p', null, 'Desde el perfil de cualquier persona puedes ocultarle tu historia, y aparecerá aquí.')));
      return;
    }
    for (const u of data.people) {
      list.append(
        h(
          'div',
          { class: 'row' },
          avatar(u, { size: 48 }),
          h('div', { class: 'body' }, h('div', { class: 'name' }, u.name), h('div', { class: 'sub' }, `@${u.username}`)),
          h('button', { class: 'chip', type: 'button', onClick: async () => {
            try {
              await api('DELETE', `/api/stories/hidden/${encodeURIComponent(u.username)}`);
              data.people = data.people.filter((x) => x.username !== u.username);
              toast(`${u.name} ya puede ver tu historia`);
              paint();
            } catch (err) {
              toast(err.message, true);
            }
          } }, 'Dejar de ocultar'),
        ),
      );
    }
  };
  paint();
}

// ---------- mi nota (como las notas de Instagram: dura 24 horas) ----------
export async function noteView(root) {
  let note = null;
  try {
    ({ mine: note } = await api('GET', '/api/notes'));
  } catch (err) {
    root.append(h('header', { class: 'top has-back' }, h('a', { class: 'icon-btn', href: '#/perfil', 'aria-label': 'Volver al perfil' }, icon('back')), h('h1', null, 'Mi nota')), h('div', { class: 'empty' }, h('h2', null, 'No se pudo abrir tu nota'), h('p', null, err.message)));
    return;
  }
  const d = await getDecor().catch(() => ({ note: { max: 60, gifMaxKb: 700, colors: [] } }));
  const draft = { text: note?.text ?? '', color: note?.color ?? null };
  let gif = note?.gif ?? null;
  const preview = h('div', { class: 'note-prev' });
  const error = h('p', { class: 'error', role: 'alert' });

  // La "música" (título escrito a mano, sin audio real) se quitó del todo (19-dic): no sonaba nada
  // de verdad, solo mostraba un texto con un ecualizador decorativo — ni útil ni claro, justo lo que
  // la persona pidió no tener. La nota ahora es texto, color de fondo y, si se quiere, un GIF — lo
  // que de verdad le importa a quien la escribe, sin contadores ni límites técnicos a la vista.
  const draftNote = () => ({ text: draft.text.trim(), mentions: [...draft.text.matchAll(/@([a-z0-9._]{3,20})/gi)].map((m) => m[1].toLowerCase()), music: null, color: draft.color, gif });
  const paint = () => {
    const n = draftNote();
    preview.replaceChildren(n.text || n.gif ? noteBubble(n, { big: true }) : h('p', { class: 'hint' }, 'Así se verá tu nota'));
    share.disabled = !(n.text || n.gif);
  };
  const colors = h('div', { class: 'chips', role: 'group', 'aria-label': 'Color de la nota' });
  const paintColors = () => colors.replaceChildren(
    h('button', { class: 'swatch note-swatch', type: 'button', title: 'Normal', 'aria-label': 'Normal', 'aria-pressed': String(!draft.color), style: { '--c': 'var(--surface-2)' }, onClick: () => { draft.color = null; paintColors(); paint(); } }),
    ...(d.note.colors ?? []).map((c) => h('button', { class: 'swatch note-swatch', type: 'button', style: { '--c': c }, 'aria-label': `Color ${c}`, 'aria-pressed': String(draft.color === c), onClick: () => { draft.color = c; paintColors(); paint(); } })),
  );

  const text = h('input', { class: 'input', id: 'n-text', maxlength: String(d.note.max), placeholder: '¿Qué te pasa por la cabeza? Usa @ para mencionar', autocomplete: 'off', value: draft.text, onInput: (e) => { draft.text = e.target.value; paint(); } });

  const file = h('input', { type: 'file', accept: 'image/gif', class: 'sr-only', id: 'n-gif', tabindex: '-1' });
  const gifBtn = h('button', { class: 'btn line', type: 'button', onClick: () => file.click() });
  const gifDel = h('button', { class: 'btn danger', type: 'button', onClick: async () => {
    try {
      await api('DELETE', '/api/me/note/gif');
      gif = null;
      paintGif();
      paint();
    } catch (err) {
      toast(err.message, true);
    }
  } }, 'Quitar GIF');
  const paintGif = () => {
    gifBtn.textContent = gif ? 'Cambiar GIF' : 'Subir un GIF';
    gifDel.hidden = !gif;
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
      const res = await upload('PUT', '/api/me/note/gif', f);
      gif = res.note?.gif ?? null;
      paintGif();
      paint();
    } catch (err) {
      error.textContent = err.message;
    } finally {
      gifBtn.disabled = false;
    }
  });

  const share = h('button', { class: 'btn primary block', type: 'button', onClick: async () => {
    share.disabled = true;
    error.textContent = '';
    try {
      await api('PUT', '/api/me/note', { text: draft.text, music: null, color: draft.color });
      toast('Nota compartida. Dura 24 horas.');
      location.hash = '#/';
    } catch (err) {
      error.textContent = err.message;
      share.disabled = false;
    }
  } }, 'Compartir nota');
  const del = h('button', { class: 'btn danger block', type: 'button', onClick: async () => {
    try {
      await api('DELETE', '/api/me/note');
      toast('Nota borrada');
      location.hash = '#/perfil';
    } catch (err) {
      toast(err.message, true);
    }
  } }, 'Borrar mi nota');

  paintGif();
  paintColors();
  paint();
  root.append(
    h('header', { class: 'top has-back' }, h('a', { class: 'icon-btn', href: '#/perfil', 'aria-label': 'Volver al perfil' }, icon('back')), h('h1', null, 'Mi nota')),
    h(
      'div',
      { class: 'pad', style: { 'padding-bottom': '32px' } },
      h('div', { class: 'note-stage' }, avatar(store.me, { size: 84, framed: true }), preview),
      h('label', { class: 'field', for: 'n-text' }, h('span', null, 'Texto'), text),
      h('div', { class: 'section-label', style: { padding: '18px 0 8px' } }, 'Color'),
      colors,
      h('div', { class: 'section-label', style: { padding: '18px 0 8px' } }, 'GIF'),
      h('div', { class: 'photo-row' }, gifBtn, gifDel, file),
      error,
      h('div', { style: { 'margin-top': '18px', display: 'grid', gap: '8px' } }, share, note && del),
      h('p', { class: 'hint', style: { 'margin-top': '14px' } }, 'La nota la ve la gente con quien hablas y quien menciones, y desaparece sola a las 24 horas.'),
    ),
  );
}

/** Selector de recordatorio de tiempo de uso (Ajustes). Apagado por defecto. */
function timeLimitControl() {
  const box = h('div', { class: 'seg', role: 'group', 'aria-label': 'Recordatorio de tiempo de uso' });
  const label = (m) => (m === 0 ? 'Apagado' : m >= 60 ? `${m / 60} h` : `${m} min`);
  const paint = () => {
    const current = getTimeLimit();
    box.replaceChildren(...LIMIT_OPTIONS.map((m) => h('button', {
      type: 'button', 'aria-pressed': String(current === m),
      onClick: () => { setTimeLimit(m); paint(); toast(m === 0 ? 'Recordatorio apagado' : `Te avisaremos al llegar a ${label(m)} al día`); },
    }, label(m))));
  };
  paint();
  return h('div', { style: { margin: '0 0 8px' } },
    h('div', { style: { display: 'flex', 'justify-content': 'space-between', 'align-items': 'baseline', 'margin-bottom': '10px' } },
      h('span', { class: 'hint' }, 'Hoy llevas'), h('b', null, `${usageToday()} min`)),
    box);
}
