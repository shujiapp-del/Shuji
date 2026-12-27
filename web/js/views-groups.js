// Pantallas de grupos estilo Discord: lista, invitación, chat, información y administración.
import { communityPeek } from './community-row.js';
import { openInvite } from './invite.js';
import { NetError, api, bus, getDecor, refreshGroups, sendEvent, store, typingIn, upload, gone } from './core.js';
import { insertAtCursor, linkText, reactionThumb, stickerButton, stickerEl, stickerOf, stickerPanel } from './decor.js';
import { voiceButton } from './voice-record.js';
import { customStickerEl, stickerBody } from './mystickers.js';
import { voiceNoteEl, voiceNoteOf } from './voice-note.js';
import { sharedPostEl } from './views-feed.js';
import { openSendTo } from './send-to.js';
import { messageSelect } from './msg-select.js';
import { pickPersonToSend, sharedUserEl } from './person-card.js';
import { openPlaceSend, placeEl } from './place-card.js';
import { sharedStoryEl } from './views-stories.js';
import { draftOf, saveDraft } from './drafts.js';
import { onceEl, onceOf } from './once.js';
import { linkCardEl } from './link-card.js';
import { newCid, queueMessage, waitingFor } from './outbox.js';
import { takeShared } from './share-in.js';
import { deletedNote, metaLine, quoteBody, quoteEl, reactsEl } from './bubble.js';
import { messageSlide, olderLoader, stickToBottom } from './msg-motion.js';
import { emptyArt, avatar, awardChip, cover, dayLabel, foldText, groupIcon, h, icon, nameWithMarks, onHold, premiumStar, deletedLabel, setFittingPlaceholder, shortTime, sortConversation, sponsoredPill, toast, toneFor, verifiedMark, onlyEmoji, timerOptions, timerText } from './dom.js';
import { pushLayer } from './layers.js';
import { fileEl, fileHeaders, showProgress } from './file-msg.js';
import { canForwardBody, fileOf, isCard, isPlain, previewEl } from './msg-kinds.js';
import { groupJoinFx, groupLeaveFx } from './fx.js';
import { backgroundLayer, openBackgroundPicker } from './views-bg.js';
import { openExternal } from './external-link.js';
import { openCropper } from './cropper.js';
import { openReport, setBlocked } from './safety.js';
import { eventEl, openEventForm, upcomingEvents } from './events.js';
import { openSheet, confirmSheet } from './sheet.js';
import { messageHover, openErase, openMessageMenu, wireMessage } from './msg-menu.js';
import { attachButton, clipHeaders, openPhotoViewer, groupAlbums, photoBody, photoEl, photoHeaders, photoOf, wirePasteAndDrop } from './chat-photo.js';
import { optGroup, optRow, optSwitch, pageSheet, pickOne } from './options.js';
import { qrEl } from './qr.js';
import { openGroupForm } from './group-form.js';
import { openBadges, openFxForm, openMyColor, openPerson, openRoles } from './group-manage.js';
import { openFind, openGallery, openMessages, openSchedule, openScheduled } from './chat-tools.js';
import { openChannelManager } from './channel-manage.js';
import { chatSearch } from './chat-search.js';
import { toggleMute } from './mute.js';
import { swipeRow } from './row-actions.js';
import { openReactionSheet } from './reaction-list.js';

// Paleta de "color de comunidad" ya aprobada para el resto de la identidad de la app (tonos
// suaves y armoniosos, pensados para combinar entre sí — ver docs/plan del proyecto). El color
// del grupo usaba antes una paleta mucho más saturada/neón; se unifica aquí con esa paleta.
const RELOAD_EVENTS = ['join', 'leave', 'kick', 'update', 'award', 'admin', 'unadmin', 'boost', 'verified', 'roles', 'channels', 'items'];
const STUDY_FOCUS_MS = 25 * 60_000; // igual que server/groups.ts: solo para pintar la barra de progreso, el servidor manda la hora real
const STUDY_BREAK_MS = 5 * 60_000;

// ---------- piezas comunes ----------

const codeFrom = (text) => {
  const m = String(text).toUpperCase().match(/[A-Z2-9]{8}(?![A-Z2-9])/g);
  return m ? m[m.length - 1] : '';
};

// ---------- lista de grupos ----------
// ---------- grupos que quizás te interesen (gente que sigues ya está dentro) ----------
function groupSuggestionReason(s) {
  const extra = s.friendsInGroup - 1;
  return `${s.sampleFriend ?? 'Alguien que sigues'}${extra > 0 ? ` y ${extra} más` : ''} ${s.friendsInGroup === 1 ? 'está' : 'están'} en este grupo`;
}

function groupSuggestions(onJoined) {
  const wrap = h('div', { class: 'gsugg', hidden: true });
  const row = h('div', { class: 'gsugg-row' });
  wrap.append(h('div', { class: 'section-label tight', style: { padding: '2px 16px 6px' } }, 'Grupos que quizás te interesen'), row);
  const removed = new Set();
  let data = null;

  function paint() {
    const list = (data ?? []).filter((s) => !removed.has(s.group.id));
    wrap.hidden = list.length === 0;
    row.replaceChildren(...list.map((s) => {
      const g = s.group;
      const joinBtn = h('button', { class: 'btn primary small', type: 'button', disabled: g.full ? true : null }, g.full ? 'Lleno' : 'Unirme');
      const dismissBtn = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Quitar sugerencia' }, icon('close', 14));
      joinBtn.onclick = async () => {
        joinBtn.disabled = true;
        try {
          const res = await api('POST', `/api/groups/discover/${g.id}/join`);
          removed.add(g.id);
          paint();
          await onJoined();
          location.hash = `#/grupo/${res.group.id}`;
          toast(`Te uniste a ${g.name}`);
        } catch (err) {
          toast(err.message, true);
          joinBtn.disabled = false;
        }
      };
      dismissBtn.onclick = () => { removed.add(g.id); paint(); };
      return h('div', { class: 'gsugg-card', style: { '--g': g.color } }, groupIcon(g, 44), h('div', { class: 'name' }, g.name, verifiedMark(g), sponsoredPill(g)), h('div', { class: 'sub' }, g.sponsored ? 'Comunidad patrocinada' : groupSuggestionReason(s)), h('div', { class: 'actions two' }, joinBtn, dismissBtn));
    }));
  }

  (async () => {
    try { ({ suggestions: data } = await api('GET', '/api/groups/suggestions')); } catch { data = []; }
    paint();
  })();

  return wrap;
}

export async function groupsView(root) {
  const list = h('div', { class: 'list enter' });
  setTimeout(() => list.classList.remove('enter'), 900); // la entrada se anima una vez, no en cada repintado
  const sugg = groupSuggestions(refreshGroups);
  const search = chatSearch(() => [sugg, list]);
  // Un solo «+» con cada cosa escrita: tres iconos sueltos no decían qué hacía cada uno.
  const openAdd = () => {
    const row = (ic, label, run) => h('button', { class: 'opt', type: 'button', onClick: () => { close(); run(); } }, icon(ic, 24), h('span', { class: 'lb' }, label));
    const close = openSheet(root, 'Grupos', h('div', { class: 'opts-menu' }, optGroup(
      row('group', 'Crear un grupo', () => openCreateSheet(root)),
      row('link', 'Entrar con un código', () => openJoinSheet(root)),
      row('compass', 'Ver comunidades', () => { location.hash = '#/comunidades'; }))));
  };
  root.append(
    h('header', { class: 'top' }, h('h1', null, 'Grupos'), h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Crear o unirme a un grupo', onClick: openAdd }, icon('plus'))),
    search.el,
    sugg,
    list,
    search.results,
  );
  // Mantener pulsado un grupo, o deslizarlo: silenciar y marcar como leído sin entrar.
  const muteGroup = (g) => toggleMute(root, g.muted, async (on, hours) => { await api('PATCH', `/api/groups/${g.id}/mute`, { muted: on, hours }); await refreshGroups(); });
  const readGroup = (g) => api('POST', `/api/groups/${g.id}/read`).then(refreshGroups).catch((err) => toast(err.message, true));
  const rowActions = (g) => {
    const act = (ic, label, run) => h('button', { class: 'opt', type: 'button', onClick: () => { close(); run(); } }, icon(ic, 24), h('span', { class: 'lb' }, label));
    const close = openSheet(root, g.name, h('div', { class: 'opts-menu' }, optGroup(...[
      g.unread > 0 && act('check', 'Marcar como leído', () => readGroup(g)),
      act(g.muted ? 'bell' : 'bell-off', g.muted ? 'Activar avisos' : 'Silenciar avisos', () => muteGroup(g))].filter(Boolean))));
  };

  const paint = () => {
    list.replaceChildren();
    if (store.groups.length === 0) {
      list.append(h('div', { class: 'empty' }, h('div', { class: 'art art-icon', 'aria-hidden': 'true' }, icon('group', 28)), h('h2', null, 'Aún no estás en ningún grupo'), h('p', null, 'Un grupo sirve para hablar con varias personas a la vez, con canales y normas. Crea uno o entra con un código de invitación.'), h('div', { class: 'empty-actions' }, h('button', { class: 'btn primary', type: 'button', onClick: () => openCreateSheet(root) }, icon('plus', 18), 'Crear un grupo'), h('button', { class: 'btn line', type: 'button', onClick: () => openJoinSheet(root) }, 'Tengo un código'), h('button', { class: 'btn line', type: 'button', onClick: () => openInvite(root) }, 'Invitar a amigos'))), communityPeek());
      return;
    }
    for (const g of store.groups) {
      const draft = draftOf(`g:${g.id}`);
      const who = typingIn(`g:${g.id}`);
      const last = who ? h('span', { class: 'typing-sub' }, `${who} está escribiendo…`) : draft ? [h('span', { class: 'draft' }, 'Borrador: '), draft] : g.last ? (g.last.deleted ? deletedLabel(g.last.deletedBy) : [`${g.last.mine ? 'Tú' : g.last.who}: `, ...previewEl(g.last.body)]) : 'Aún no hay mensajes';
      const row = h(
          'a',
          { class: `row chat-row${g.unread > 0 ? ' unread' : ''}`, href: `#/grupo/${g.id}`, style: { '--g': g.color } },
          groupIcon(g, 52),
          h('div', { class: 'body' }, h('div', { class: 'name' }, g.name, verifiedMark(g)), h('div', { class: `sub${g.unread ? ' strong' : ''}` }, last)),
          h('div', { class: 'meta' }, h('span', { class: 'time-line' }, g.muted && h('span', { class: 'pin-mark', title: 'Silenciado', 'aria-label': 'Silenciado' }, icon('bell-off', 15)), g.last && h('span', null, shortTime(g.last.at))), g.unread > 0 && h('span', { class: 'badge', 'aria-label': `${g.unread} sin leer` }, g.unread > 99 ? '99+' : g.unread)),
        );
      onHold(row, () => rowActions(g));
      swipeRow(row, { left: { ic: g.muted ? 'bell' : 'bell-off', label: g.muted ? 'Activar' : 'Silenciar', run: () => muteGroup(g) }, right: g.unread > 0 ? { ic: 'check', label: 'Leído', run: () => readGroup(g) } : null });
      list.append(row);
    }
  };
  paint();
  const offs = [bus.on('groups', paint), bus.on('draft', paint), bus.on('typers', paint)];
  const off = () => offs.forEach((f) => f());
  refreshGroups().catch(() => {});
  return off;
}

export function openCreateSheet(root) {
  openGroupForm(root, null, { title: 'Nuevo grupo', action: 'Crear', onSave: async ({ iconBlob, coverBlob, ...data }) => {
    const { group } = await api('POST', '/api/groups', data);
    // Las imágenes se suben ahora, que el grupo ya existe.
    try {
      if (iconBlob) await upload('PUT', `/api/groups/${group.id}/icon-image`, iconBlob);
      if (coverBlob) await upload('PUT', `/api/groups/${group.id}/cover-image`, coverBlob);
    } catch { toast('El grupo se creó, pero la imagen no se pudo subir. Prueba otra vez desde Editar', true); }
    await refreshGroups().catch(() => {});
    location.hash = `#/grupo/${group.id}`;
  } });
}

function openJoinSheet(root) {
  const error = h('p', { class: 'error', role: 'alert' });
  const input = h('input', { class: 'code-input', id: 'j-code', 'aria-label': 'Código o enlace', placeholder: 'Pega el código o el enlace', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false' });
  const go = () => {
    const code = codeFrom(input.value);
    if (!code) return void (error.textContent = 'Escribe el código de 8 letras y números que te enviaron.');
    close();
    location.hash = `#/grupos/unirse/${code}`;
  };
  input.addEventListener('keydown', (e) => e.key === 'Enter' && go());
  const close = openSheet(root, 'Entrar con un código', h('div', { class: 'opts-menu' }, optGroup(h('label', { class: 'opt field' }, input)), error, h('button', { class: 'btn primary block', type: 'button', onClick: go }, 'Continuar')));
  input.focus();
}

// ---------- invitación ----------
/** «Conoces a Ana», «Conoces a Ana y Bea», «Conoces a Ana, Bea y 3 más». */
function knownText(people) {
  const names = people.slice(0, 2).map((u) => u.name);
  const rest = people.length - names.length;
  return `Conoces a ${rest ? `${names.join(', ')} y ${rest} más` : names.join(' y ')}`;
}
export async function joinView(root, code) {
  root.append(h('header', { class: 'top has-back' }, h('a', { class: 'icon-btn', href: '#/grupos', 'aria-label': 'Volver a los grupos' }, icon('back')), h('h1', null, 'Invitación')));
  let group;
  try {
    ({ group } = await api('GET', `/api/groups/preview/${encodeURIComponent(code)}`));
  } catch (err) {
    root.append(h('div', { class: 'empty' }, h('h2', null, 'Invitación no válida'), h('p', null, err.message), h('a', { class: 'btn primary', href: '#/grupos' }, 'Volver a mis grupos')));
    return;
  }
  const error = h('p', { class: 'error', role: 'alert' });
  const btn = h('button', { class: 'btn primary block', type: 'button', onClick: async () => {
    btn.disabled = true;
    error.textContent = '';
    try {
      const res = await api('POST', '/api/groups/join', { code });
      await refreshGroups().catch(() => {});
      location.hash = `#/grupo/${res.group.id}`;
      if (res.joined) toast(`Te uniste a ${group.name}`);
    } catch (err) {
      error.textContent = err.message;
      btn.disabled = false;
    }
  } }, group.joined ? 'Abrir el grupo' : 'Unirme al grupo');
  root.append(
    h(
      'div',
      { class: 'invite', style: { '--g': group.color } },
      cover(group.cover),
      h('div', { class: 'invite-body' }, h('div', { class: 'invite-icon' }, groupIcon(group, 84)), h('h2', null, group.name), group.description && h('p', { class: 'desc' }, group.description), h('p', { class: 'invite-meta' }, `${group.members} ${group.members === 1 ? 'miembro' : 'miembros'}${group.owner ? ` · Creado por ${group.owner.username === store.me.username ? 'ti' : group.owner.name}` : ''}`),
        group.known?.length > 0 && h('div', { class: 'invite-known' }, h('span', { class: 'faces', 'aria-hidden': 'true' }, ...group.known.slice(0, 3).map((u) => avatar(u, { size: 28 }))), h('span', null, knownText(group.known))),
        error, btn),
    ),
  );
}

// ---------- chat del grupo ----------
const SYSTEM_TEXT = {
  create: (m) => [h('b', null, m.sender.name), ' creó el grupo'],
  timer: (m) => [h('b', null, m.mine ? 'Tú' : m.sender.name), Number(m.body) ? ` ${m.mine ? 'activaste' : 'activó'} los mensajes temporales: ${timerText(Number(m.body))}` : ` ${m.mine ? 'desactivaste' : 'desactivó'} los mensajes temporales`],
  join: (m) => (m.mine ? ['Te has unido al grupo'] : [h('b', null, m.sender.name), ' se ha unido']),
  leave: (m) => (m.mine ? ['Has salido del grupo'] : [h('b', null, m.sender.name), ' salió del grupo']),
  kick: (m) => [h('b', null, m.sender.name), ' fue expulsado del grupo'],
  admin: (m) => [h('b', null, m.sender.name), ' ahora es administrador'],
  unadmin: (m) => [h('b', null, m.sender.name), ' ya no es administrador'],
  award: (m) => {
    const b = parseAward(m.body);
    return [h('b', null, b.by), ' dio la insignia ', awardChip({ name: b.n, emoji: b.e, color: b.c }), ' a ', h('b', null, m.mine ? 'ti' : m.sender.name)];
  },
  boost: (m) => [h('b', null, m.sender.name), Number(m.body) > 0 ? ` mejoró la comunidad: nivel ${m.body}` : ' mejoró la comunidad'],
  verified: () => ['La comunidad está verificada ✓ y puede aparecer en Comunidades'],
};
function parseAward(body) {
  try {
    const b = JSON.parse(body);
    return { n: String(b.n ?? ''), e: String(b.e ?? '⭐'), c: /^#[0-9a-f]{6}$/i.test(b.c) ? b.c : '#5B6EF5', by: String(b.by ?? '') };
  } catch {
    return { n: '', e: '⭐', c: '#5B6EF5', by: '' };
  }
}

// Color por defecto del nombre de quien creó el grupo y de la administración (igual en el chat
// y en la lista de miembros); un rol personalizado con su propio color manda sobre este.
const ROLE_COLORS = { owner: '#FFD166', admin: '#FF7A5C' };

/**
 * Etiqueta junto al nombre (chat, lista de miembros y ficha rápida) para que se note de un
 * vistazo quién es quién: una sola forma visual para dueño, administración y rol personalizado,
 * en vez de tres estilos distintos como antes. `customRole` es el rol propio ({ name, color })
 * de alguien sin cargo de dueño/admin — solo se usa cuando no hay `tier`.
 */
function gmRoleTag(tier, customRole) {
  if (tier === 'owner') return h('span', { class: 'gm-tag owner', title: 'Creó el grupo' }, icon('crown', 12), 'Creador');
  if (tier === 'admin') return h('span', { class: 'gm-tag admin', title: 'Administrador' }, icon('shield', 12), 'Admin');
  if (customRole) return h('span', { class: 'gm-tag custom', style: { '--c': customRole.color }, title: 'Rol del grupo' }, icon('star', 12), customRole.name);
  return null;
}

/** Mini-ficha estilo Discord: al tocar un nombre o avatar, en el chat del grupo o en la lista de
 *  miembros — con acceso directo a Reportar/Bloquear, sin tener que salir al perfil completo. */
async function openGroupMiniProfile(root, username, members = []) {
  let m = members.find((x) => x.user.username === username);
  if (!m) {
    try { m = { user: (await api('GET', `/api/users/${encodeURIComponent(username)}`)).user, role: 'member' }; } catch (err) { return void toast(err.message, true); }
  }
  const u = m.user;
  const mine = u.username === store.me.username;
  const tier = m.role === 'owner' ? 'owner' : m.role === 'admin' ? 'admin' : null;
  const topRole = m.roles?.[0] ?? null;
  const color = m.nameColor ?? topRole?.color ?? ROLE_COLORS[tier];
  const tags = [gmRoleTag(tier, null), ...(m.roles ?? []).map((r) => gmRoleTag(null, r)), ...(m.awards ?? []).map((a) => awardChip(a))].filter(Boolean);
  const act = (ic, label, run) => h('button', { type: 'button', onClick: () => { close(); run(); } }, icon(ic, 24), label);
  const line = (ic, label, run) => h('button', { class: 'opt danger', type: 'button', onClick: () => { close(); run(); } }, icon(ic, 24), h('span', { class: 'lb' }, label));
  const close = openSheet(root, 'Ficha', h('div', { class: 'mcard' },
    avatar(u, { size: 96, framed: true, presence: true }),
    h('h3', { class: 'with-marks' }, ...nameWithMarks(h('span', color ? { class: 'rc', style: { '--rc': color } } : null, u.name), u)),
    h('p', { class: 'at' }, `@${u.username}`),
    u.bio && h('p', null, u.bio),
    tags.length > 0 && h('div', { class: 'mcard-tags' }, ...tags),
    h('div', { class: 'gi-acts' }, !mine && act('chat', 'Mensaje', () => { location.hash = `#/chat/${encodeURIComponent(u.username)}`; }), act('user', 'Perfil', () => { location.hash = `#/u/${encodeURIComponent(u.username)}`; })),
    !mine && optGroup(
      line('flag', 'Denunciar', () => openReport(root, u)),
      line('block', 'Bloquear', () => confirmSheet(root, { title: `¿Bloquear a ${u.name}?`, text: 'No podréis escribiros ni ver lo que publicáis.', action: 'Bloquear', onYes: async () => { await setBlocked(u, true); toast(`Has bloqueado a ${u.name}`); } })))));
}

// Resalta los @usuario dentro de un mensaje de canal; el servidor ya confirmó cuáles son
// menciones reales (miembros del grupo), así que aquí solo se busca ese mismo texto exacto.
const MENTION_RE = /(^|[^\w])@([a-z0-9._]{3,20})/gi;
function mentionBody(bodyText, mentions) {
  if (!mentions?.length) return linkText(bodyText);
  const set = new Set(mentions.map((u) => u.toLowerCase()));
  const out = [];
  let last = 0;
  let m;
  MENTION_RE.lastIndex = 0;
  while ((m = MENTION_RE.exec(bodyText))) {
    const uname = m[2].toLowerCase();
    if (!set.has(uname)) continue;
    const start = m.index + m[1].length;
    out.push(bodyText.slice(last, start));
    out.push(h('a', { class: 'mention', href: `#/u/${uname}` }, `@${m[2]}`));
    last = start + 1 + m[2].length;
  }
  out.push(bodyText.slice(last));
  return out.flatMap((x) => (typeof x === 'string' ? linkText(x) : x));
}

export async function groupChatView(root, id, { focusMessageId = null } = {}) {
  let data;
  let page;
  try {
    [data, page] = await Promise.all([api('GET', `/api/groups/${id}`), api('GET', `/api/groups/${id}/messages`)]);
  } catch (err) {
    if (!gone(err)) throw err;
    root.append(h('header', { class: 'top has-back' }, h('a', { class: 'icon-btn', href: '#/grupos', 'aria-label': 'Volver' }, icon('back')), h('h1', null, 'Grupo')), h('div', { class: 'empty' }, h('h2', null, 'No se pudo abrir el grupo'), h('p', null, err.message), h('a', { class: 'btn primary', href: '#/grupos' }, 'Volver a mis grupos')));
    return;
  }
  let group = data.group;
  let messages = page.messages;
  let more = page.more;
  let tempId = 0;
  let channels = data.channels ?? [];
  let categories = data.categories ?? [];
  let myPerms = new Set(data.myPermissions ?? []);
  let members = data.members ?? [];
  let currentChannel = channels[0]?.id ?? 0;
  let openThreadId = null;
  let reloadOpenThread = null;
  // ---------- canales de voz: estado de la llamada actual (mesh WebRTC, sin servidor de media) ----------
  const voiceRosters = new Map(); // cid -> [{id, username, name, photo, muted}], se llena con los avisos 'voiceupdate' (lleguen o no estando conectada)
  let joinedVoice = null; // cid del canal de voz al que estás conectada ahora mismo, o null
  let micMuted = false;
  let deafened = false;
  let localStream = null;
  // Vídeo en la llamada de grupo (11-dic): se decide SOLO al unirse ("Unirse"/"Unirse con cámara"),
  // igual que ya funcionaba en las llamadas 1 a 1 (calls.js) — así nunca hace falta renegociar la
  // conexión ya abierta (añadir una pista de vídeo a media llamada obligaría a repetir la oferta/
  // respuesta con cada persona conectada, una por una). Para activar la cámara a mitad de la
  // llamada, de alcance honesto, hay que salir y volver a entrar eligiendo "Con cámara".
  let hasVideo = false; // si YO me uní con cámara a esta llamada
  let camOff = false; // si, habiéndome unido con cámara, la apagué sin salir de la llamada
  let localVideoEl = null; // <video> de mi propia cámara (se reutiliza el mismo nodo entre repintados, como en calls.js)
  let studyTick = null; // intervalo que refresca la cuenta atrás de la sala de estudiar juntos mientras está a la vista
  const peerConns = new Map(); // peerId -> RTCPeerConnection
  const audioEls = new Map(); // peerId -> <audio> con su stream remoto (de cualquiera, tenga o no cámara)
  const videoEls = new Map(); // peerId -> <video> con su cámara, solo para quien se unió con vídeo
  // "Orador activo" tipo Zoom/Meet (11-dic, noche): quien habla más fuerte en cada momento pasa a
  // una celda grande arriba, con el resto en una tira de miniaturas debajo — en vez de que todas
  // las celdas midan siempre lo mismo, como en la cuadrícula plana de Discord. activeSpeaker guarda
  // la clave (id de usuario, como string) de quien está destacada ahora mismo; activeSpeakerSince
  // sirve para no cambiar de foco cada vez que el nivel sube un poco (evita un parpadeo molesto si
  // dos personas hablan casi a la vez).
  let activeSpeaker = null;
  let activeSpeakerSince = 0;
  const RTC_CONFIG = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] }; // solo STUN, sin TURN: puede fallar detrás de algunos NATs simétricos
  // Aro de "quien habla" animado con el volumen real (11-dic, noche): Discord solo enciende un aro
  // verde fijo en cuanto detecta cualquier sonido; aquí se mide el nivel de audio de verdad (Web
  // Audio, un AnalyserNode por persona) y se pinta como un brillo continuo que sube y baja con la
  // voz, más vistoso — "más cosas que Discord", pedido explícito. levelMeters guarda el analizador
  // de cada persona (clave: su id de usuario, como string); voiceLevelRaf es el único bucle de
  // animación compartido que aplica esos niveles a cualquier elemento visible con ese id.
  const levelMeters = new Map(); // key -> { ctx, analyser, data, raf }
  let voiceLevelRaf = null;
  function attachLevelMeter(stream, key) {
    stopLevelMeter(key);
    try {
      const ctx = new AudioContext();
      ctx.resume().catch(() => {}); // los navegadores arrancan el AudioContext "suspended" hasta un gesto del usuario — unirse a la llamada ya cuenta como uno, pero hay que pedirlo explícitamente
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.55;
      src.connect(analyser);
      levelMeters.set(key, { ctx, analyser, data: new Uint8Array(analyser.frequencyBinCount), level: 0 });
    } catch {
      /* AudioContext no disponible (navegador viejo, permiso denegado): sin aro animado, la llamada sigue igual */
    }
  }
  function stopLevelMeter(key) {
    const m = levelMeters.get(key);
    if (!m) return;
    m.ctx.close().catch(() => {});
    levelMeters.delete(key);
  }
  // speakUntil: key -> hasta qué momento se le sigue considerando "hablando" — un pequeño margen
  // (350ms) para que el borde no parpadee a cada rato si la voz baja un instante entre palabras.
  const speakUntil = new Map();
  function startVoiceLevelLoop() {
    if (voiceLevelRaf) return;
    const frame = () => {
      const now = Date.now();
      let maxKey = null;
      let maxLevel = 0;
      for (const [key, m] of levelMeters) {
        m.analyser.getByteTimeDomainData(m.data);
        let sum = 0;
        for (let i = 0; i < m.data.length; i++) { const v = (m.data[i] - 128) / 128; sum += v * v; }
        const rms = Math.sqrt(sum / m.data.length);
        const level = Math.min(1, rms * 7); // amplificado: una voz normal no satura los ±128 de amplitud
        if (level > 0.1) speakUntil.set(key, now + 350);
        const speaking = (speakUntil.get(key) ?? 0) > now;
        // Borde sólido, sin difuminar, igual que en las apps de llamadas más usadas: un simple
        // on/off de "está hablando ahora mismo", no un halo que crece y se encoge con el volumen.
        for (const el of root.querySelectorAll(`[data-voice-peer="${CSS.escape(key)}"]`)) el.classList.toggle('speaking', speaking);
        if (level > maxLevel) { maxLevel = level; maxKey = key; }
      }
      // Cambiar de "orador activo" solo si de verdad alguien está hablando claramente más fuerte
      // (0.15) y ya pasó al menos 600ms desde el último cambio — si no, con dos personas hablando
      // a la vez el foco estaría saltando de una a otra varias veces por segundo, muy molesto.
      if (maxKey && maxLevel > 0.15 && maxKey !== activeSpeaker && now - activeSpeakerSince > 600) {
        activeSpeaker = maxKey;
        activeSpeakerSince = now;
        if (hasVideo || videoEls.size > 0) paintVoicePanel();
      }
      voiceLevelRaf = requestAnimationFrame(frame);
    };
    voiceLevelRaf = requestAnimationFrame(frame);
  }
  function stopVoiceLevelLoop() {
    if (voiceLevelRaf) { cancelAnimationFrame(voiceLevelRaf); voiceLevelRaf = null; }
    for (const key of [...levelMeters.keys()]) stopLevelMeter(key);
    speakUntil.clear();
    activeSpeaker = null;
    activeSpeakerSince = 0;
  }
  const unreadChans = new Map(); // id del canal -> mensajes sin leer
  const syncUnread = () => { unreadChans.clear(); for (const c of channels) if (c.unread && c.id !== currentChannel) unreadChans.set(c.id, c.unread); };
  syncUnread();
  const chanToggle = h('button', { class: 'icon-btn chantoggle', type: 'button', onClick: () => toggleSide() }, icon('hashtag', 22));
  let collapsed;
  try {
    collapsed = new Set(JSON.parse(localStorage.getItem(`gm-collapsed-${id}`) || '[]'));
  } catch {
    collapsed = new Set();
  }

  const headSub = h('span', { class: 'gsub' });
  const headTitle = h('b', { role: 'heading', 'aria-level': '1' });
  const headIcon = h('span', { class: 'hi' });
  const openMoreMenu = () => {
    const item = (label, ic, fn) => h('button', { class: 'opt', type: 'button', onClick: () => { close(); fn(); } }, icon(ic, 24), h('span', { class: 'lb' }, label));
    const close = openSheet(root, group.name, h('div', { class: 'opts-menu' },
      optGroup(
        item('Información del grupo', 'info', () => { location.hash = `#/grupo/${id}/info`; }),
        item('Buscar en el grupo', 'search', () => openFind(root, { path: `/api/groups/${id}/search`, who: whoOf, go: goTo })),
        item('Fotos, documentos y enlaces', 'image', () => openGallery(root, { path: `/api/groups/${id}/images`, who: whoOf, go: goTo }))),
      optGroup(
        item(group.muted ? 'Activar avisos' : 'Silenciar avisos', group.muted ? 'bell' : 'bell-off', () => toggleMute(root, group.muted, async (on, hours) => { ({ group } = await api('PATCH', `/api/groups/${id}/mute`, { muted: on, hours })); refreshGroups().catch(() => {}); })),
        item(pinCount() ? `Mensajes fijados (${pinCount()})` : 'Mensajes fijados', 'pin', openPins),
        item('Mensajes programados', 'calendar', openScheduledList))));
  };
  const whoOf = (m) => ({ user: m.user ?? m.sender, name: m.mine || (m.user ?? m.sender).username === store.me.username ? 'Tú' : (m.user ?? m.sender).name });
  // Un mensaje de otro canal se abre por su enlace, que ya sabe cambiar de canal.
  async function openSeen(m) {
    try {
      const d = await api('GET', `/api/groups/${id}/messages/${m.id}/seen`);
      const people = (list) => optGroup(...list.map((u) => h('a', { class: 'opt', href: `#/u/${encodeURIComponent(u.username)}` }, avatar(u, { size: 36 }), h('span', { class: 'tx' }, u.name))));
      const label = (text) => h('h2', { class: 'opts-title' }, text);
      openSheet(root, 'Visto por', h('div', { class: 'opts-menu' }, ...(d.off
        ? [h('div', { class: 'empty ct-empty' }, emptyArt('eye-off'), h('h2', null, 'No compartes tus lecturas'), h('p', null, 'Mientras estén apagadas en Privacidad, tampoco ves las de los demás.'))]
        : [d.seen.length > 0 && people(d.seen), !d.seen.length && h('p', { class: 'opts-note' }, 'Todavía no lo ha visto nadie.'), d.rest.length > 0 && label('Sin confirmar'), d.rest.length > 0 && people(d.rest)].filter(Boolean))));
    } catch (err) { toast(err.message, true); }
  }
  const goTo = (m) => (!m.channelId || m.channelId === currentChannel ? jumpTo(m.id) : (location.hash = `#/grupo/${id}/mensaje/${m.id}`));
  const moreBtn = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Más opciones', onClick: openMoreMenu }, icon('more'));
  // En una ventana ancha, la gente del grupo a la derecha: quién está conectado de un vistazo (desktop.css la muestra).
  const peopleSide = h('aside', { class: 'gm-people', 'aria-label': 'Eventos y miembros' });
  const nextUp = upcomingEvents(root, id);
  let peopleOpen = true;
  try { peopleOpen = localStorage.getItem('gm-people') !== '0'; } catch {}
  const peopleBtn = h('button', { class: 'icon-btn gm-people-btn', type: 'button', 'aria-label': 'Miembros', onClick: () => {
    peopleOpen = !peopleOpen;
    try { localStorage.setItem('gm-people', peopleOpen ? '1' : '0'); } catch {}
    paintPeople();
  } }, icon('group'));
  function paintPeople() {
    peopleSide.hidden = !peopleOpen;
    peopleBtn.setAttribute('aria-pressed', String(peopleOpen));
    const rank = { owner: 0, admin: 1 };
    const sorted = [...members].sort((a, b) => (rank[a.role] ?? 2) - (rank[b.role] ?? 2) || a.user.name.localeCompare(b.user.name, 'es'));
    const here = (m) => m.user.online || m.user.username === store.me.username;
    const block = (title, some) => some.length > 0 && [h('h3', null, `${title} · ${some.length}`), ...some.map((m) => {
      const tier = m.role === 'owner' ? 'owner' : m.role === 'admin' ? 'admin' : null;
      const color = m.nameColor ?? m.roles?.[0]?.color ?? ROLE_COLORS[tier];
      const sub = tier === 'owner' ? 'Creador' : tier === 'admin' ? 'Admin' : m.roles?.[0]?.name;
      return h('button', { class: `gp-row${here(m) ? '' : ' off'}`, type: 'button', onClick: () => openGroupMiniProfile(root, m.user.username, members) },
        avatar({ ...m.user, online: here(m) }, { size: 36, presence: true }), h('span', null, h('b', color ? { class: 'rc', style: { '--rc': color } } : null, m.user.name), sub && h('small', null, sub)));
    })];
    peopleSide.replaceChildren(nextUp.el, ...[block('En línea', sorted.filter(here)), block('Sin conexión', sorted.filter((m) => !here(m)))].flat().filter(Boolean));
  }
  const pinCount = () => channels.find((c) => c.id === currentChannel)?.pinCount ?? 0;
  // Barra de fijado (23-dic, pedido directo tras construir "fijar mensaje" en el chat 1 a 1 y en el
  // grupo: "que la gente pueda ver que escribieron" sin abrir la lista) — el más reciente fijado del
  // canal actual, siempre visible debajo de la cabecera. Por canal, como el propio fijado de grupo.
  let pins = [];
  const pinBanner = h('div', { class: 'pin-banner', hidden: true });
  const pinPreviewEl = (m) => stickerOf(m.body, stickers) ? stickerEl(stickerOf(m.body, stickers)) : customStickerEl(m.body) ?? sharedPostEl(m.body) ?? sharedStoryEl(m.body) ?? sharedUserEl(m.body) ?? placeEl(m.body) ?? mentionBody(m.body, m.mentions);
  function paintPinBanner() {
    const top = pins[0];
    pinBanner.hidden = !top;
    if (!top) { pinBanner.replaceChildren(); return; }
    pinBanner.replaceChildren(
      h('button', { class: 'pin-banner-body', type: 'button', onClick: () => jumpTo(top.id) },
        icon('pin', 16),
        h('div', { class: 't' }, h('b', null, top.sender.name), h('span', null, pinPreviewEl(top))),
        pins.length > 1 && h('span', { class: 'n' }, `+${pins.length - 1}`),
      ),
      myPerms.has('messages') && h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Quitar de fijados', onClick: async () => {
        try {
          await api('DELETE', `/api/groups/${id}/messages/${top.id}/pin`);
          const own = messages.find((x) => x.id === top.id);
          if (own) { own.pinned = false; paint(); }
          pins = pins.filter((p) => p.id !== top.id);
          const ch = channels.find((c) => c.id === currentChannel);
          if (ch) ch.pinCount = pins.length;
          paintPinBanner();
        } catch (err) {
          toast(err.message, true);
        }
      } }, icon('close', 16)),
    );
  }
  async function loadPins() {
    try {
      const d = await api('GET', `/api/groups/${id}/channels/${currentChannel}/pins`);
      pins = d.pins;
    } catch {
      pins = [];
    }
    paintPinBanner();
  }
  // 23-dic: indicador de "escribiendo…" para canales de grupo — el chat 1 a 1 ya lo tenía, los grupos
  // nunca lo tuvieron ("faltan cosas"). Por canal (no por todo el grupo), con varias personas a la vez.
  const typingByChannel = new Map(); // id de canal -> Map(username -> {name, timer})
  function setTyping(channelId, username, name) {
    let m = typingByChannel.get(channelId);
    if (!m) { m = new Map(); typingByChannel.set(channelId, m); }
    clearTimeout(m.get(username)?.timer);
    const timer = setTimeout(() => { m.delete(username); if (channelId === currentChannel) paintHeadSub(); }, 3500);
    m.set(username, { name, timer });
    if (channelId === currentChannel) paintHeadSub();
  }
  function typingText() {
    const names = [...(typingByChannel.get(currentChannel)?.values() ?? [])].map((x) => x.name);
    if (names.length === 0) return null;
    if (names.length === 1) return `${names[0]} está escribiendo…`;
    if (names.length === 2) return `${names[0]} y ${names[1]} están escribiendo…`;
    return 'Varias personas están escribiendo…';
  }
  // la cabecera dice en qué canal estás (antes solo lo decía el texto gris del cuadro de escribir)
  const paintHeadSub = () => {
    const typing = typingText();
    if (typing) { headSub.textContent = typing; headSub.classList.add('typing-now'); return; }
    headSub.classList.remove('typing-now');
    const ch = channels.find((c) => c.id === currentChannel);
    const where = !ch ? '' : ch.kind === 'voice' ? `Voz · ${ch.name}` : ch.kind === 'forum' ? `Foro · ${ch.name}` : `#${ch.name}`;
    headSub.textContent = `${where ? `${where} · ` : ''}${group.members} ${group.members === 1 ? 'miembro' : 'miembros'}`;
    const count = document.querySelector('.chat-intro .ci-count');
    if (count) count.textContent = `${group.members} ${group.members === 1 ? 'miembro' : 'miembros'}`;
  };
  const paintHead = () => {
    root.style.setProperty('--g', group.color);
    headIcon.replaceChildren(groupIcon(group, 40));
    headTitle.classList.toggle('with-marks', group.timer > 0);
    headTitle.replaceChildren(...[group.timer > 0 ? h('span', { class: 'nm-text' }, group.name) : group.name, verifiedMark(group), group.timer > 0 && h('span', { class: 'timer-mark', title: `Mensajes temporales: ${timerText(group.timer)}`, role: 'img', 'aria-label': `Mensajes temporales: ${timerText(group.timer)}` }, icon('clock', 16))].filter(Boolean));
    paintHeadSub();
  };

  let bg = null;
  const bgSlot = h('div');
  const paintBg = () => { const layer = backgroundLayer(bg); bgSlot.replaceChildren(...(layer ? [layer] : [])); };
  async function loadBg() {
    try {
      const r = await api('GET', `/api/groups/${id}/background`);
      bg = r.background;
      paintBg();
    } catch {}
  }

  const list = h('div', { class: 'messages gm-list', role: 'log', 'aria-label': `Mensajes de ${group.name}` });
  const bottom = stickToBottom(list); // sigue el final y da el botón de bajar, con los mensajes nuevos
  // "Responder a un mensaje" (23-dic): mismo patrón ya probado del chat 1 a 1 — nunca había llegado
  // a los grupos (solo existía el hilo, mecanismo más pesado para una sub-conversación sostenida).
  let replyingTo = null;
  const replyBar = h('div', { class: 'reply-bar', hidden: true });
  function paintReplyBar() {
    replyBar.hidden = !replyingTo;
    if (!replyingTo) { replyBar.replaceChildren(); return; }
    replyBar.replaceChildren(
      icon('reply', 20),
      h('div', { class: 'rb-t' }, ...quoteBody(replyingTo.mine ? 'Respondiéndote a ti' : `Respondiendo a ${replyingTo.sender.name}`, replyingTo.body)),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Cancelar respuesta', onClick: () => { replyingTo = null; paintReplyBar(); input.focus(); } }, icon('close', 18)),
    );
  }
  function startReply(m) {
    if (typeof m.id !== 'number' || m.pending || m.failed) return;
    replyingTo = m;
    paintReplyBar();
    input.focus();
  }
  function takeReply() {
    const r = replyingTo ? { id: replyingTo.id, mine: replyingTo.mine, senderName: replyingTo.mine ? 'Tú' : replyingTo.sender.name, body: replyingTo.body } : null;
    replyingTo = null;
    paintReplyBar();
    return r;
  }
  // 24-dic: editar un mensaje de canal ya enviado — mismo patrón ya probado en el chat 1 a 1.
  let editingMessage = null;
  const editBar = h('div', { class: 'reply-bar', hidden: true });
  function paintEditBar() {
    editBar.hidden = !editingMessage;
    if (!editingMessage) { editBar.replaceChildren(); return; }
    editBar.replaceChildren(
      icon('edit', 20),
      h('div', { class: 'rb-t' }, h('b', null, 'Editando mensaje')),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Cancelar edición', onClick: () => { cancelEdit(); input.focus(); } }, icon('close', 18)),
    );
  }
  // Como en WhatsApp: mientras se edita, el botón de enviar cambia a una marca de verificación —
  // así queda claro de un vistazo que ese toque guarda el cambio, no manda un mensaje nuevo.
  function paintSendIcon() {
    sendBtn.replaceChildren(icon(editingMessage ? 'check' : 'send', 22));
    sendBtn.setAttribute('aria-label', editingMessage ? 'Guardar edición' : 'Enviar');
  }
  function startEdit(m) {
    if (typeof m.id !== 'number' || !m.mine) return;
    replyingTo = null;
    paintReplyBar();
    editingMessage = m;
    input.value = m.body;
    autoGrow();
    paintEditBar();
    paintSendIcon();
    input.focus();
  }
  function cancelEdit() {
    if (!editingMessage) return;
    editingMessage = null;
    input.value = draftOf(draftId);
    autoGrow();
    paintEditBar();
    paintSendIcon();
  }
  async function saveEdit() {
    const m = editingMessage;
    const newBody = input.value.trim();
    if (!newBody) { toast('El mensaje no puede quedar vacío', true); return; }
    editingMessage = null;
    input.value = draftOf(draftId); // vuelve lo que estabas escribiendo antes de editar
    autoGrow();
    paintEditBar();
    paintSendIcon();
    if (newBody === m.body) return;
    try {
      const res = await api('PATCH', `/api/groups/${id}/messages/${m.id}`, { body: newBody });
      const i = messages.findIndex((x) => x.id === m.id);
      if (i >= 0) { messages[i] = { ...messages[i], ...res.message }; paint(); }
      refreshGroups().catch(() => {});
    } catch (err) {
      toast(err.message, true);
    }
  }
  async function jumpTo(mid) {
    // Si es más antiguo que lo cargado, se piden páginas anteriores (como mucho 20).
    for (let i = 0; i < 20 && !messages.some((m) => m.id === mid) && more; i += 1) await older.load();
    // En un foro no hay burbujas: se abre la publicación.
    const post = channels.find((c) => c.id === currentChannel)?.kind === 'forum' && messages.find((m) => m.id === mid && m.thread);
    if (post) return openThread(post);
    const el = list.querySelector(`.gm[data-id="${mid}"]`);
    if (!el) { toast('Ese mensaje ya no está disponible', true); return; }
    el.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    el.classList.remove('flash');
    void el.offsetWidth;
    el.classList.add('flash');
    setTimeout(() => el.classList.remove('flash'), 1400);
  }
  const input = h('textarea', { id: 'gmsg', rows: '1', maxlength: '2000', placeholder: 'Mensaje', 'aria-label': 'Escribe un mensaje', enterkeyhint: 'send' });
  const sendBtn = h('button', { class: 'send', type: 'button', 'aria-label': 'Enviar', disabled: true }, icon('send', 22));
  const micBtn = voiceButton(() => composer, sendVoiceBlob);
  const composer = h('div', { class: 'composer voice-composer' });
  // Canal de solo anuncios (26-dic): en vez del cuadro de escribir, quien no puede escribir ve este aviso.
  const lockNote = h('div', { class: 'chan-locked', hidden: true }, icon('lock', 16), h('span', null, 'Solo quienes gestionan mensajes pueden escribir en este canal'));
  const cantWrite = (ch) => !!ch?.locked && !myPerms.has('messages');
  composer.append(attachButton(root, { extra: [['map-pin', 'Ubicación', () => openPlaceSend(root, send)], ['user', 'Perfil', () => pickPersonToSend(root, send)], ['poll', 'Encuesta', () => openPollComposer()], ['calendar', 'Evento', () => openEventForm(root, id, { channel: currentChannel })]], onSend: (shots, caption, once) => sendPhotos(shots, caption, once), onFile: (f) => sendFile(f) }), h('div', { class: 'cfield' }, input, stickerButton(composer, (st) => send(stickerBody(st)), { onEmoji: (e) => insertAtCursor(input, e) })), micBtn, sendBtn);
  wirePasteAndDrop(input, root, (shots, caption, once) => sendPhotos(shots, caption, once), () => !composer.hidden && composer.isConnected, (f) => sendFile(f));
  const voicePanel = h('div', { class: 'voice-bar' });
  voicePanel.hidden = true;
  // ---------- barra lateral de canales, agrupados en categorías (como en Discord) ----------
  const chancats = h('div', { class: 'chancats', role: 'tablist', 'aria-label': 'Canales del grupo' });
  const chanside = h('aside', { class: 'chanside' });
  const backdrop = h('div', { class: 'gm-backdrop', onClick: () => closeSide() });
  let freeSide = null;
  function closeSide() {
    freeSide?.();
    freeSide = null;
    chanside.classList.remove('open');
    backdrop.classList.remove('show');
  }
  function toggleSide() {
    const open = chanside.classList.toggle('open');
    backdrop.classList.toggle('show', open);
    freeSide?.();
    freeSide = open ? pushLayer(chanside, closeSide) : null;
  }
  function toggleCollapse(catId) {
    const key = String(catId);
    if (collapsed.has(key)) collapsed.delete(key);
    else collapsed.add(key);
    try { localStorage.setItem(`gm-collapsed-${id}`, JSON.stringify([...collapsed])); } catch {}
    paintChans();
  }
  function channelRow(c) {
    const isVoice = c.kind === 'voice';
    const isForum = c.kind === 'forum';
    const roster = isVoice ? (voiceRosters.get(c.id) ?? []) : [];
    const row = h('button', { class: `chanrow${unreadChans.has(c.id) ? ' unread' : ''}${isVoice && joinedVoice === c.id ? ' voice-active' : ''}`, type: 'button', role: 'tab', 'aria-current': String(c.id === currentChannel), onClick: () => { switchChannel(c.id); closeSide(); } },
      isVoice ? icon(c.studyMode ? 'clock' : 'volume', 20) : isForum ? icon('thread', 20) : h('span', { class: 'hash', 'aria-hidden': 'true' }, '#'),
      h('span', { class: 'name' }, c.name),
      unreadChans.has(c.id) && h('span', { class: 'chan-n', 'aria-label': `${unreadChans.get(c.id)} sin leer` }, unreadChans.get(c.id) > 99 ? '99+' : unreadChans.get(c.id)),
      isVoice && roster.length > 0 && h('span', { class: 'voice-count' }, String(roster.length)));
    if (!isVoice || !roster.length) return row;
    // data-voice-peer: lo lee el bucle de animación de abajo (voiceLevelLoop) para que el aro de
    // cada persona brille según su volumen real, no solo un on/off fijo como el verde de Discord.
    return h('div', { class: 'chanrow-wrap' }, row, h('div', { class: 'voice-roster' }, ...roster.map((v) => {
      const av = avatar({ username: v.username, name: v.name, photo: v.photo }, { size: 20 });
      av.dataset.voicePeer = String(v.id);
      return h('div', { class: 'voice-roster-row' }, av, h('span', { class: 'n' }, v.name), v.muted && icon('micoff', 13));
    })));
  }
  const paintChans = () => {
    chanToggle.classList.toggle('has-new', unreadChans.size > 0);
    chanToggle.setAttribute('aria-label', unreadChans.size ? 'Canales del grupo, hay mensajes sin leer' : 'Canales del grupo');
    const uncategorized = channels.filter((c) => !c.categoryId);
    const body = uncategorized.map(channelRow);
    for (const cat of categories) {
      const isCollapsed = collapsed.has(String(cat.id));
      body.push(h('button', { class: `chancat-head${isCollapsed ? ' collapsed' : ''}`, type: 'button', onClick: () => toggleCollapse(cat.id) }, h('span', { class: 'chev' }, icon('down', 14)), h('b', null, cat.name)));
      if (!isCollapsed) body.push(...channels.filter((c) => c.categoryId === cat.id).map(channelRow));
    }
    chancats.replaceChildren(...body);
    const cur = channels.find((c) => c.id === currentChannel);
    if (cur) setFittingPlaceholder(input, `Mensaje en #${cur.name}`);
    paintHeadSub();
  };
  chanside.append(
    h('div', { class: 'chanside-head' }, h('b', null, 'Canales'), myPerms.has('channels') && h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Gestionar canales', onClick: openChannels }, icon('plus', 18)), h('button', { class: 'icon-btn chanside-close', type: 'button', 'aria-label': 'Cerrar canales', onClick: () => closeSide() }, icon('close', 18))),
    chancats,
  );
  async function switchChannel(cid) {
    if (cid === currentChannel) return;
    currentChannel = cid;
    pins = [];
    paintPinBanner();
    unreadChans.delete(cid);
    paintChans();
    const ch = channels.find((c) => c.id === cid);
    // Un canal de voz no reemplaza el chat: se ve la barra de llamada arriba y el chat de texto (con stickers) sigue debajo, igual que en Discord.
    voicePanel.hidden = ch?.kind !== 'voice';
    if (ch?.kind === 'voice') paintVoicePanel();
    else stopStudyTick();
    // Un canal de foro no tiene cuadro de escribir normal: se escribe creando una publicación nueva.
    composer.hidden = ch?.kind === 'forum' || cantWrite(ch);
    lockNote.hidden = !cantWrite(ch);
    // Un canal de anuncios vacío dice que es de anuncios (la regla CSS .gm-list[data-announce] lo pinta).
    if (ch?.locked) list.dataset.announce = ''; else delete list.dataset.announce;
    messages = [];
    more = false;
    seenLen = null;
    firstPaint = true;
    paint();
    try {
      const d = await api('GET', `/api/groups/${id}/messages?channel=${cid}`);
      if (currentChannel !== cid) return;
      messages = d.messages;
      messages.push(...waitingHere());
      more = d.more;
      seenLen = null;
      firstPaint = true;
      paint('bottom');
      loadPins();
      markRead();
    } catch (err) {
      toast(err.message, true);
    }
  }

  // ---------- canales de voz (como en Discord): unirse/salir y la malla WebRTC entre quienes están conectadas ----------
  // El canal de voz es una barra fija encima del chat de texto del propio canal (no lo reemplaza): se puede
  // hablar y, a la vez, escribir o mandar stickers en el mismo canal, como en Discord.
  /** Cuadrícula de vídeo, como la llamada de grupo de Discord/Zoom: una celda por cada persona que
   *  se unió con cámara (yo incluida), con su nombre debajo. Quien no activó cámara al unirse sigue
   *  solo en la fila de chips de abajo, como siempre — no le falta nada, solo no tiene vídeo. */
  function paintVoiceVideoGrid(roster) {
    // El fondo de cada celda (se ve mientras carga la cámara, o del todo si alguien la apaga sin
    // salir) usa el color del grupo — así la pantalla de llamada se siente parte del grupo en vez
    // de una ventana genérica encima, en vez de un negro liso (pedido explícito, 11-dic: "la
    // portada dependerá de los colores del grupo"). La imagen de la cámara en sí, cuando hay, tapa
    // ese fondo por completo (object-fit: cover), así que no compiten entre sí.
    const tint = { '--g': group.color };
    const tiles = [];
    // Foco de "orador activo" (quien habla más fuerte ahora mismo, ver startVoiceLevelLoop): su
    // celda se marca "spotlight" y el CSS la pone grande arriba, con el resto como una tira de
    // miniaturas debajo — en vez de que todas midan siempre lo mismo.
    const spot = (key) => (activeSpeaker === key ? ' spotlight' : '');
    if (hasVideo) {
      if (!localVideoEl) localVideoEl = h('video', { class: 'voice-video-tile', autoplay: true, muted: true, playsinline: true });
      if (localStream) localVideoEl.srcObject = localStream;
      const meKey = String(store.me.id);
      tiles.push(h('div', { class: `voice-video-cell${camOff ? ' camoff' : ''}${spot(meKey)}`, style: tint, 'data-voice-peer': meKey }, localVideoEl, camOff ? h('div', { class: 'voice-video-camoff-ic' }, icon('video', 22)) : null, h('span', { class: 'voice-video-name' }, 'Tú')));
    }
    for (const [peerId, v] of videoEls) {
      const name = roster.find((r) => r.id === peerId)?.name ?? 'Alguien';
      tiles.push(h('div', { class: `voice-video-cell${spot(String(peerId))}`, style: tint, 'data-voice-peer': String(peerId) }, v, h('span', { class: 'voice-video-name' }, name)));
    }
    return tiles.length ? h('div', { class: 'voice-video-grid' }, ...tiles) : null;
  }
  function paintVoicePanel() {
    const ch = channels.find((c) => c.id === currentChannel);
    if (!ch || ch.kind !== 'voice') { stopStudyTick(); return; }
    const roster = voiceRosters.get(ch.id) ?? [];
    const connected = joinedVoice === ch.id;
    // Una fila como la barra de llamada de Discord/Telegram: icono, canal y estado ("Estás en la llamada"
    // o cuánta gente hay), y a la derecha Unirse o los controles. Debajo, quién está dentro.
    const status = connected ? 'Estás en la llamada' : roster.length ? `${roster.length} en la llamada` : 'Nadie en la llamada todavía';
    voicePanel.classList.toggle('connected', connected);
    // Antes los botones (Unirse/Con cámara, o los 4 controles ya conectada) iban en la misma fila
    // que el icono y el nombre del canal, empujándolo hasta truncarlo aunque hubiera texto corto
    // de sobra para mostrarse entero (ej. "voz-general" → "voz-gen…") — encontrado en auditoría del
    // 21-dic. Ahora van en su propia fila debajo, así el nombre nunca compite por espacio con ellos.
    voicePanel.replaceChildren(
      h('div', { class: 'voice-bar-row' },
        h('span', { class: 'voice-bar-ic', 'aria-hidden': 'true' }, icon(ch.studyMode ? 'clock' : 'volume', 18)),
        h('div', { class: 'voice-bar-info' }, h('b', null, ch.name), h('span', { class: `vb-status${connected ? ' on' : ''}`, role: 'status' }, status))),
      connected
        ? h('div', { class: 'voice-controls' },
            h('button', { class: `icon-btn${micMuted ? ' off' : ''}`, type: 'button', 'aria-label': micMuted ? 'Activar micrófono' : 'Silenciar micrófono', 'aria-pressed': String(micMuted), onClick: toggleMic }, icon(micMuted ? 'micoff' : 'mic', 18)),
            h('button', { class: `icon-btn${!hasVideo ? ' off' : camOff ? ' off' : ''}`, type: 'button', 'aria-label': !hasVideo ? 'Te uniste sin cámara: sal y vuelve a entrar con cámara para activarla' : camOff ? 'Activar cámara' : 'Apagar cámara', 'aria-pressed': String(hasVideo && !camOff), onClick: toggleCam }, icon('video', 18)),
            h('button', { class: `icon-btn${deafened ? ' off' : ''}`, type: 'button', 'aria-label': deafened ? 'Activar sonido' : 'Silenciar sonido', 'aria-pressed': String(deafened), onClick: toggleDeafen }, icon(deafened ? 'mute' : 'volume', 18)),
            h('button', { class: 'icon-btn danger', type: 'button', 'aria-label': 'Salir de la llamada', onClick: voiceLeave }, icon('phoneoff', 18)))
        : h('div', { class: 'voice-join-row' },
            h('button', { class: 'btn primary voice-join-btn', type: 'button', onClick: () => voiceJoin(ch.id, false) }, 'Unirse'),
            h('button', { class: 'btn soft voice-join-btn', type: 'button', onClick: () => voiceJoin(ch.id, true) }, icon('video', 16), 'Con cámara')),
      connected ? paintVoiceVideoGrid(roster) : null,
      roster.length > 0 && h('div', { class: 'voice-bar-members' }, ...roster.map((v) => {
        const av = avatar({ username: v.username, name: v.name, photo: v.photo }, { size: 24 });
        av.dataset.voicePeer = String(v.id);
        return h('div', { class: 'voice-chip', title: v.name }, av, h('span', { class: 'n' }, v.name), v.muted && h('span', { class: 'voice-muted-tag', 'aria-label': 'Micrófono silenciado' }, icon('micoff', 12)));
      })),
      ch.studyMode ? studyTimerBar(ch, connected) : null,
    );
    if (ch.studyMode) ensureStudyTick(ch); else stopStudyTick();
  }
  // ---------- sala de "estudiar juntos": temporizador compartido encima del canal de voz (igual para todas las conectadas) ----------
  function fmtRemain(ms) {
    const s = Math.max(0, Math.round(ms / 1000));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${m}:${String(r).padStart(2, '0')}`;
  }
  function studyTimerBar(ch, connected) {
    const remain = ch.timerEndsAt ? ch.timerEndsAt - Date.now() : null;
    const running = ch.timerPhase && remain !== null && remain > 0;
    const total = ch.timerPhase === 'break' ? STUDY_BREAK_MS : STUDY_FOCUS_MS;
    const pct = running ? Math.min(100, Math.max(0, Math.round((1 - remain / total) * 100))) : 0;
    const phaseLabel = ch.timerPhase === 'focus' ? 'Modo enfoque' : ch.timerPhase === 'break' ? 'Modo descanso' : 'Sin empezar';
    return h('div', { class: `study-card${running ? ` ${ch.timerPhase}` : ''}` },
      h('div', { class: 'study-card-head' },
        h('div', { class: 'study-card-icon' }, icon('clock', 17)),
        h('div', { class: 'study-card-titles' }, h('b', null, 'Estudiar juntos'), h('span', { class: 'study-card-sub' }, phaseLabel)),
        running && h('div', { class: 'study-countdown' }, fmtRemain(remain)),
      ),
      running && h('div', { class: 'study-progress' }, h('div', { class: 'study-progress-fill', style: { width: `${pct}%` } })),
      connected
        ? h('div', { class: 'study-card-controls' },
            h('button', { class: `study-chip${ch.timerPhase === 'focus' ? ' active' : ''}`, type: 'button', onClick: () => studyAction(ch.id, 'focus') }, 'Enfoque · 25 min'),
            h('button', { class: `study-chip${ch.timerPhase === 'break' ? ' active' : ''}`, type: 'button', onClick: () => studyAction(ch.id, 'break') }, 'Descanso · 5 min'),
            running && h('button', { class: 'study-chip stop', type: 'button', onClick: () => studyAction(ch.id, 'stop') }, 'Detener'))
        : h('p', { class: 'hint study-card-hint' }, running ? 'Únete a la llamada para manejar el temporizador.' : 'Un temporizador compartido de enfoque y descanso (como el método pomodoro), igual para todas las personas del canal. Únete a la llamada para manejarlo.'),
    );
  }
  async function studyAction(cid, action) {
    try {
      await api('POST', `/api/groups/${id}/voice/${cid}/timer`, { action });
    } catch (err) {
      toast(err.message, true);
    }
  }
  function stopStudyTick() {
    if (studyTick) { clearInterval(studyTick); studyTick = null; }
  }
  function ensureStudyTick(ch) {
    stopStudyTick();
    if (!ch.timerPhase || !ch.timerEndsAt || ch.timerEndsAt <= Date.now()) return;
    studyTick = setInterval(() => {
      if (currentChannel !== ch.id) return stopStudyTick();
      const fresh = channels.find((c) => c.id === ch.id);
      if (!fresh?.timerPhase || !fresh.timerEndsAt || fresh.timerEndsAt <= Date.now()) return paintVoicePanel();
      paintVoicePanel();
    }, 1000);
  }
  async function ensureMedia(withVideo) {
    if (localStream) return localStream;
    localStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: withVideo ? { facingMode: 'user' } : false });
    return localStream;
  }
  function makePeer(peerId) {
    let pc = peerConns.get(peerId);
    if (pc) return pc;
    pc = new RTCPeerConnection(RTC_CONFIG);
    // Par estable (comparando ids de usuario) para decidir quién cede si chocan dos ofertas a la vez
    // — patrón estándar de "negociación perfecta" de WebRTC, ver handleVoiceSignal más abajo.
    pc.polite = store.me.id > peerId;
    pc.makingOffer = false;
    peerConns.set(peerId, pc);
    if (localStream) for (const t of localStream.getTracks()) pc.addTrack(t, localStream);
    pc.onicecandidate = (e) => { if (e.candidate) sendSignal(peerId, { type: 'candidate', candidate: e.candidate.toJSON() }); };
    // Esto NO es "añadir la cámara a media llamada" (eso sigue sin existir, a propósito: hay que
    // salir y volver a entrar con "Con cámara"). Es solo terminar de encajar, justo al unirse, las
    // pistas que ya tenía cada quien desde el principio: si quien llamó primero (el recién llegado)
    // solo tenía audio pero yo ya tenía cámara, mi primera respuesta solo pudo negociar audio —
    // el navegador dispara esto automáticamente para pedir una segunda ronda que añada mi vídeo.
    pc.onnegotiationneeded = async () => {
      try {
        pc.makingOffer = true;
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        sendSignal(peerId, { type: 'offer', sdp: pc.localDescription.sdp });
      } catch {
        /* si falla, queda para la siguiente vez que cambie algo en la conexión */
      } finally {
        pc.makingOffer = false;
      }
    };
    pc.ontrack = (e) => {
      if (e.track.kind === 'video') {
        // Ambas pistas (audio y vídeo) de la misma persona llegan sobre el mismo MediaStream, así
        // que el <video> queda silenciado a propósito: su sonido ya se reproduce aparte, por el
        // <audio> de abajo (que sí respeta "Silenciar sonido") — si no, se oiría dos veces.
        let v = videoEls.get(peerId);
        if (!v) { v = h('video', { class: 'voice-video-tile', autoplay: true, playsinline: true, muted: true }); videoEls.set(peerId, v); paintVoicePanel(); }
        v.srcObject = e.streams[0];
      } else {
        let a = audioEls.get(peerId);
        if (!a) { a = new Audio(); a.autoplay = true; audioEls.set(peerId, a); }
        a.srcObject = e.streams[0];
        a.muted = deafened;
        attachLevelMeter(e.streams[0], String(peerId));
      }
    };
    return pc;
  }
  function sendSignal(to, data) {
    api('POST', `/api/groups/${id}/voice/${joinedVoice}/signal`, { to, data }).catch(() => {});
  }
  async function startCallTo(peerId) {
    const pc = makePeer(peerId);
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    sendSignal(peerId, { type: 'offer', sdp: offer.sdp });
  }
  function teardownPeer(peerId) {
    peerConns.get(peerId)?.close();
    peerConns.delete(peerId);
    const a = audioEls.get(peerId);
    if (a) a.srcObject = null;
    audioEls.delete(peerId);
    const v = videoEls.get(peerId);
    if (v) v.srcObject = null;
    videoEls.delete(peerId);
    stopLevelMeter(String(peerId));
  }
  function teardownCall() {
    for (const peerId of [...peerConns.keys()]) teardownPeer(peerId);
    if (localStream) { for (const t of localStream.getTracks()) t.stop(); localStream = null; }
    if (localVideoEl) localVideoEl.srcObject = null;
    hasVideo = false;
    camOff = false;
    stopVoiceLevelLoop();
  }
  async function voiceJoin(cid, withVideo) {
    try {
      await ensureMedia(withVideo);
    } catch {
      toast(withVideo ? 'No se pudo acceder a la cámara o el micrófono: revisa los permisos del navegador' : 'No se pudo acceder al micrófono: revisa los permisos del navegador', true);
      return;
    }
    try {
      const r = await api('POST', `/api/groups/${id}/voice/${cid}/join`, {});
      joinedVoice = cid;
      micMuted = false;
      deafened = false;
      hasVideo = withVideo;
      camOff = false;
      voiceRosters.set(cid, r.voice);
      attachLevelMeter(localStream, String(store.me.id));
      startVoiceLevelLoop();
      for (const peerId of r.peers) startCallTo(peerId);
      paintVoicePanel();
      paintChans();
    } catch (err) {
      toast(err.message, true);
    }
  }
  async function voiceLeave() {
    if (!joinedVoice) return;
    const cid = joinedVoice;
    joinedVoice = null;
    teardownCall();
    paintVoicePanel();
    paintChans();
    try { await api('POST', `/api/groups/${id}/voice/${cid}/leave`, {}); } catch {}
  }
  function toggleMic() {
    if (!localStream || !joinedVoice) return;
    micMuted = !micMuted;
    for (const t of localStream.getAudioTracks()) t.enabled = !micMuted;
    api('POST', `/api/groups/${id}/voice/${joinedVoice}/state`, { muted: micMuted }).catch(() => {});
    paintVoicePanel();
  }
  function toggleCam() {
    if (!localStream || !joinedVoice || !hasVideo) return;
    camOff = !camOff;
    for (const t of localStream.getVideoTracks()) t.enabled = !camOff;
    paintVoicePanel();
  }
  function toggleDeafen() {
    deafened = !deafened;
    for (const a of audioEls.values()) a.muted = deafened;
    paintVoicePanel();
  }
  async function handleVoiceSignal(ev) {
    if (ev.group !== Number(id) || !joinedVoice || ev.channel !== joinedVoice) return;
    try {
      const pc = makePeer(ev.from);
      const d = ev.data;
      if (d.type === 'offer') {
        // Las dos personas pueden intentar renegociar a la vez (p. ej. al unirse dos con cámara casi
        // al mismo tiempo). Si choca, la "educada" (la de mayor id) descarta su propia oferta a medio
        // mandar y acepta la que llegó; la otra ignora la oferta ajena y espera a que le respondan.
        const collision = d.type === 'offer' && (pc.makingOffer || pc.signalingState !== 'stable');
        if (collision && !pc.polite) return;
        if (collision) await pc.setLocalDescription({ type: 'rollback' });
        await pc.setRemoteDescription({ type: 'offer', sdp: d.sdp });
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        sendSignal(ev.from, { type: 'answer', sdp: answer.sdp });
      } else if (d.type === 'answer') {
        await pc.setRemoteDescription({ type: 'answer', sdp: d.sdp });
      } else if (d.type === 'candidate') {
        await pc.addIceCandidate(d.candidate);
      }
    } catch {
      /* señalización WebRTC perdida o fuera de orden: la persona puede reintentar saliendo y volviendo a entrar */
    }
  }
  // crear, renombrar, ordenar y borrar canales y categorías (con el permiso de canales)
  function openChannels() {
    openChannelManager(root, id, {
      state: () => ({ channels, categories }),
      update: (r) => {
        channels = r.channels ?? channels;
        categories = r.categories ?? categories;
        if (!channels.some((x) => x.id === currentChannel)) { currentChannel = 0; switchChannel(channels[0].id); }
        paintChans();
      },
    });
  }
  // mensajes fijados del canal actual: una vitrina aparte, como en Discord/Telegram
  function openPins() {
    openMessages(root, {
      title: `Fijados en #${channels.find((c) => c.id === currentChannel)?.name ?? ''}`, art: 'pin', none: ['Nada fijado', 'Los mensajes que se fijen en este canal aparecerán aquí.'], who: whoOf, go: goTo,
      load: async () => { await loadPins(); return pins; },
      removeLabel: 'Quitar de fijados',
      remove: myPerms.has('messages') && (async (m) => {
        await api('DELETE', `/api/groups/${id}/messages/${m.id}/pin`);
        const own = messages.find((x) => x.id === m.id);
        if (own) { own.pinned = false; paint(); }
        const ch = channels.find((c) => c.id === currentChannel);
        if (ch) ch.pinCount = Math.max(0, (ch.pinCount ?? 1) - 1);
        await loadPins();
      }),
    });
  }

  // ---------- hilos dentro de un canal (como en Discord) ----------
  async function createThread(m) {
    try {
      const { thread } = await api('POST', `/api/groups/${id}/messages/${m.id}/thread`, {});
      m.thread = thread;
      paint();
      openThread(m);
    } catch (err) { toast(err.message, true); }
  }
  async function openThread(rootMsg) {
    const tid = rootMsg.thread.id;
    openThreadId = tid;
    let replies = [];
    const canCloseThread = rootMsg.sender.username === store.me.username || myPerms.has('channels');
    const listEl = h('div', { class: 'thread-list' });
    const replyIn = h('textarea', { rows: '1', maxlength: '2000', placeholder: 'Responder en el hilo', 'aria-label': 'Responder en el hilo' });
    const replySend = h('button', { class: 'send', type: 'button', 'aria-label': 'Enviar' }, icon('send', 20));
    const composerEl = h('div', { class: 'composer thread-composer' }, replyIn, replySend);
    const setComposerState = () => {
      const closed = !!rootMsg.thread.closed;
      replyIn.disabled = closed;
      replySend.disabled = closed;
      replyIn.placeholder = closed ? 'Este hilo está cerrado' : 'Responder en el hilo';
    };
    const toggleThread = async () => {
      try {
        const { thread } = await api('PATCH', `/api/groups/${id}/threads/${tid}`, { closed: !rootMsg.thread.closed });
        rootMsg.thread = { ...rootMsg.thread, closed: thread.closed };
        setComposerState();
        renderList();
      } catch (err) { toast(err.message, true); }
    };
    const renderList = () => {
      listEl.replaceChildren(
        rowEl(rootMsg, { thread: false }),
        h('div', { class: 'thread-sep' },
          h('span', null, replies.length ? `${replies.length} ${replies.length === 1 ? 'respuesta' : 'respuestas'}` : 'Sé la primera persona en responder'),
          h('div', { class: 'thread-actions' },
            rootMsg.thread.closed && h('span', { class: 'thread-closed-tag' }, icon('lock', 11), 'Cerrado'),
            canCloseThread && h('button', { class: 'thread-close-btn', type: 'button', onClick: toggleThread }, rootMsg.thread.closed ? 'Reabrir hilo' : 'Cerrar hilo'),
          ),
        ),
        ...replies.map((x, i) => rowEl(x, { thread: false, cont: replies[i - 1]?.sender.username === x.sender.username, more: replies[i + 1]?.sender.username === x.sender.username })),
      );
      listEl.scrollTop = listEl.scrollHeight;
    };
    async function load() {
      listEl.replaceChildren(h('p', { class: 'hint' }, 'Cargando…'));
      try {
        const d = await api('GET', `/api/groups/${id}/threads/${tid}`);
        replies = d.messages;
        renderList();
        setComposerState();
      } catch (err) {
        listEl.replaceChildren(h('p', { class: 'error' }, err.message));
      }
    }
    async function sendReply() {
      const text2 = replyIn.value.trim();
      if (!text2) return;
      replyIn.value = '';
      try {
        const { message } = await api('POST', `/api/groups/${id}/threads/${tid}/messages`, { body: text2 });
        if (!replies.some((x) => x.id === message.id)) { replies.push(message); renderList(); }
      } catch (err) {
        // lo escrito vuelve al campo: no se pierde por un corte
        if (!replyIn.value) replyIn.value = text2;
        toast(err.message, true);
      }
    }
    reloadOpenThread = load;
    replySend.addEventListener('click', sendReply);
    replyIn.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); sendReply(); } });
    openSheet(root, `Hilo · ${rootMsg.thread.name}`, h('div', { class: 'thread-sheet' }, listEl, composerEl), { onClose: () => { openThreadId = null; reloadOpenThread = null; } });
    setComposerState();
    load();
  }

  root.classList.add('fixed', 'group-view');
  root.append(
    bgSlot,
    h('header', { class: 'chat-head' },
      h('a', { class: 'icon-btn', href: '#/grupos', 'aria-label': 'Volver a los grupos' }, icon('back')),
      h('a', { class: 'who', href: `#/grupo/${id}/info` }, headIcon, h('div', { class: 't' }, headTitle, headSub)),
      chanToggle,
      peopleBtn,
      moreBtn),
    h('div', { class: 'gm-shell' },
      backdrop,
      chanside,
      h('div', { class: 'gm-main' }, voicePanel, pinBanner, list, bottom.el, replyBar, editBar, lockNote, composer),
      peopleSide,
    ),
  );
  paintPeople();

  let stickers = [];
  getDecor().then((d) => { stickers = d.stickers; paint(); }).catch(() => {});

  // 24-dic, pedido directo ("algo que te lleve y te enfoque directamente a lo que denunciaron"):
  // al llegar desde un enlace de denuncia con un mensaje concreto, cambiar primero al canal donde
  // vive ese mensaje (puede no ser el primero) y luego ir a él — mismo jumpTo ya usado para "ir al
  // mensaje citado". Si ya no existe (se borró o el enlace es viejo), un aviso en vez de fallar en
  // silencio.
  if (focusMessageId != null) {
    (async () => {
      try {
        const { channelId } = await api('GET', `/api/groups/${id}/messages/${focusMessageId}`);
        if (channelId !== currentChannel) await switchChannel(channelId);
        jumpTo(focusMessageId);
      } catch (err) {
        toast(err.message || 'Ese mensaje ya no está disponible', true);
      }
    })();
  }

  // ---------- encuestas dentro del canal (23-dic, "algo como las encuestas de wsp") ----------
  const POLL_RE = /^:poll:(\d{1,9}):$/;
  const pollStates = new Map(); // id de encuesta -> último estado ({question, options, counts, mine, multi, closed, total, createdBy})
  async function loadPoll(pollId) {
    try {
      const d = await api('GET', `/api/groups/${id}/polls/${pollId}`);
      pollStates.set(pollId, d.poll);
    } catch {
      pollStates.set(pollId, null); // ya no existe
    }
    paint();
  }
  async function votePoll(pollId, idx) {
    try {
      const d = await api('POST', `/api/groups/${id}/polls/${pollId}/vote`, { option: idx });
      pollStates.set(pollId, d.poll);
      paint();
    } catch (err) {
      toast(err.message, true);
    }
  }
  async function closePoll(pollId) {
    try {
      const d = await api('POST', `/api/groups/${id}/polls/${pollId}/close`);
      pollStates.set(pollId, d.poll);
      paint();
      toast('Encuesta cerrada');
    } catch (err) {
      toast(err.message, true);
    }
  }
  function pollCardEl(body) {
    const mm = POLL_RE.exec(body ?? '');
    if (!mm) return null;
    const pollId = Number(mm[1]);
    const p = pollStates.get(pollId);
    if (p === undefined) { loadPoll(pollId); return h('div', { class: 'poll-card loading', 'aria-label': 'Encuesta' }, icon('poll', 18), 'Cargando la encuesta…'); }
    if (!p) return h('div', { class: 'poll-card gone', 'aria-label': 'Encuesta' }, icon('poll', 18), 'Esta encuesta ya no está disponible');
    const canManage = p.createdBy || myPerms.has('messages');
    return h(
      'div',
      { class: `poll-card${p.closed ? ' closed' : ''}`, 'aria-label': `Encuesta: ${p.question}` },
      h('div', { class: 'poll-head' }, h('span', { class: 'poll-ic' }, icon('poll', 16)), h('b', null, p.question)),
      h('div', { class: 'poll-opts' }, ...p.options.map((opt, i) => {
        const pct = p.total ? Math.round((p.counts[i] / Math.max(1, p.counts.reduce((a, b) => a + b, 0) || 1)) * 100) : 0;
        const mine = (p.mine ?? []).includes(i);
        return h('button', { class: `poll-opt${mine ? ' mine' : ''}`, type: 'button', disabled: p.closed, style: { '--pct': `${pct}%` }, 'aria-pressed': String(mine), onClick: () => votePoll(pollId, i) },
          h('span', { class: 'poll-opt-bar' }),
          h('span', { class: 'poll-opt-label' }, mine ? icon('check', 14) : null, opt),
          h('span', { class: 'poll-opt-pct' }, `${pct}%`));
      })),
      h('div', { class: 'poll-foot' },
        h('span', null, `${p.total} ${p.total === 1 ? 'voto' : 'votos'}`, p.multi ? ' · elige todas las que quieras' : ''),
        p.closed ? h('span', { class: 'poll-closed-tag' }, 'Cerrada') : canManage && h('button', { class: 'poll-close-btn', type: 'button', onClick: () => closePoll(pollId) }, 'Terminar encuesta')),
    );
  }
  function openPollComposer() {
    const MAX = 10;
    const question = h('textarea', { class: 'fnew-title', rows: '1', maxlength: '200', placeholder: 'Haz una pregunta', 'aria-label': 'Pregunta' });
    const list = optGroup();
    const values = ['', ''];
    let multi = false;
    const error = h('p', { class: 'error', role: 'alert' });
    const grow = () => { question.style.height = 'auto'; question.style.height = `${question.scrollHeight}px`; };
    // Al escribir en la última aparece otra vacía, como en WhatsApp: no hace falta ningún botón de añadir.
    const option = (i) => h('label', { class: 'opt field' }, h('input', { maxlength: '80', placeholder: `Opción ${i + 1}`, autocomplete: 'off', 'aria-label': `Opción ${i + 1}`, value: values[i], onInput: (e) => {
      values[i] = e.target.value;
      if (i === values.length - 1 && e.target.value && values.length < MAX) { values.push(''); list.append(option(values.length - 1)); }
      check();
    } }));
    list.replaceChildren(...values.map((_, i) => option(i)));
    const options = () => values.map((x) => x.trim()).filter(Boolean);
    const send = h('button', { class: 'txt-btn go', type: 'button', onClick: async () => {
      send.disabled = true;
      error.textContent = '';
      try {
        await api('POST', `/api/groups/${id}/polls`, { channel: currentChannel, question: question.value.trim(), options: options(), multi });
        close();
      } catch (err) { error.textContent = err.message; check(); }
    } }, 'Enviar');
    const check = () => { send.disabled = !question.value.trim() || options().length < 2; };
    question.addEventListener('input', () => { grow(); check(); });
    const close = pageSheet(root, 'Encuesta', send, h('div', { class: 'fnew' }, question, list, optGroup(optSwitch({ label: 'Se pueden elegir varias', get: () => multi, set: (on) => { multi = on; } })), error));
    check();
    setTimeout(() => question.focus(), 60);
  }

  // ---------- reaccionar a un mensaje de grupo (23-dic, "un + donde se pueda colocar cualquier sticker") ----------
  async function reactGroupMsg(m, value) {
    try {
      const prevMine = (m.reactions ?? []).find((r) => r.mine)?.value;
      const d = await api('POST', `/api/groups/${id}/messages/${m.id}/react`, { value: prevMine === value ? null : value });
      m.reactions = d.reactions;
      paint();
    } catch (err) {
      toast(err.message, true);
    }
  }
  /** El «+» de las reacciones: cualquier sticker del catálogo o propio. */
  async function openGroupReactPicker(m) {
    try {
      const { stickers: cat } = await getDecor();
      const close = openSheet(root, 'Reaccionar', stickerPanel(cat, store.me?.tier ?? 0, (st) => { close(); reactGroupMsg(m, st.custom ? `:cs:${st.token}:` : `:stk:${st.id}:`); }));
    } catch (err) { toast(err.message, true); }
  }
  // Quién está conectada a cada canal de voz, de entrada (no solo lo que llegue por avisos en vivo a partir de
  // ahora) — si no, al abrir el grupo de nuevas, la barra de llamada y la barra lateral dirían "nadie conectada"
  // aunque hubiera gente hablando desde antes de que tu propio navegador se conectara.
  if (channels.some((c) => c.kind === 'voice')) {
    api('GET', `/api/groups/${id}/voice`).then((r) => {
      for (const [cid, roster] of Object.entries(r.voice)) voiceRosters.set(Number(cid), roster);
      paintChans();
      if (channels.find((c) => c.id === currentChannel)?.kind === 'voice') paintVoicePanel();
    }).catch(() => {});
  }
  let firstPaint = true;
  let seenLen = null; // solo se anima la entrada de los mensajes nuevos
  // Convierte un mensaje en línea "eliminado" en la vista (26-dic). `by` es 'me' (lo borré yo),
  // 'mod' (lo borró alguien que gestiona mensajes) o 'sender' (lo borró quien lo escribió).
  function markDeletedHere(m, by) {
    const wasPinned = !!m.pinned;
    m.deleted = true;
    m.deletedBy = by;
    m.body = '';
    m.reactions = [];
    m.pinned = false;
    m.edited = false;
    paint();
    if (wasPinned) loadPins();
  }

  /** Lo que lleva dentro un mensaje: nota de voz, sticker, encuesta, tarjeta o texto. */
  const contentOf = (m) => {
    const once = m.oncePreview ?? onceOf(m.body);
    if (once) return onceEl(m, once, (state) => { m.once = state; paint(); });
    const voice = m.voicePreview ?? voiceNoteOf(m.body);
    const photo = m.photoPreview ?? photoOf(m.body);
    if (photo) return photoEl(photo, { onOpen: () => openPhotos(m) });
    const file = m.filePreview ?? fileOf(m.body);
    if (file) return fileEl(file);
    return voice ? voiceNoteEl(m.voicePreview ? m.voicePreview.url : `/api/voice-note/${voice.token}`, voice.ms, !!m.voicePreview && m.pending)
      : stickerOf(m.body, stickers) ? stickerEl(stickerOf(m.body, stickers), { big: true })
        : pollCardEl(m.body) ?? eventEl(m.body, id, root) ?? customStickerEl(m.body) ?? sharedPostEl(m.body, { big: true }) ?? sharedStoryEl(m.body, { big: true }) ?? sharedUserEl(m.body, { big: true }) ?? placeEl(m.body, { big: true }) ?? mentionBody(m.body, m.mentions);
  };
  /** Una fila: lo tuyo a la derecha; lo de los demás a la izquierda, con su foto al lado y su nombre dentro. */
  function rowEl(m, { cont = false, more: hasNext = false, thread = true } = {}) {
    const mine = m.mine ?? m.sender.username === store.me.username;
    const flat = !m.deleted && isCard(m.body);
    const file = !m.deleted && (m.filePreview || fileOf(m.body));
    const voice = !m.deleted && (m.voicePreview || voiceNoteOf(m.body));
    const photo = !m.deleted && (m.photoPreview || photoOf(m.body));
    const reacts = m.deleted ? [] : m.reactions ?? [];
    const myReact = reacts.find((x) => x.mine);
    const role = m.sender.roleTier === 'owner' ? 'Creador' : m.sender.roleTier === 'admin' ? 'Admin' : m.sender.roleName;
    const openWho = () => openMiniProfile(m.sender.username);
    return h('div', { class: `gm${mine ? ' mine' : ''}${m.mentionsMe ? ' mentioned' : ''}`, 'data-id': typeof m.id === 'number' ? m.id : null, 'data-temp': typeof m.id === 'number' ? null : m.id },
      !mine && (cont ? h('span', { class: 'gm-gap' }) : h('button', { class: 'gm-av-btn', type: 'button', 'aria-label': `Ver ficha de ${m.sender.name}`, onClick: openWho }, avatar({ username: m.sender.username, name: m.sender.name, photo: m.sender.photo }, { size: 36 }))),
      h('div', { class: 'gm-col' },
        h('div', { class: `msg ${mine ? 'mine' : 'them'}${hasNext ? ' more' : ''}${m.deleted ? ' deleted' : ''}${m.failed ? ' failed' : ''}${m.pending ? ' pending' : ''}${reacts.length ? ' has-reacts' : ''}${!m.deleted && (m.oncePreview || onceOf(m.body)) ? ' once-msg' : voice ? ' voice-msg' : photo ? ' photo' : file ? ' file' : flat ? ' sticker' : !m.deleted && onlyEmoji(m.body) && !m.replyTo ? ' sticker jumbo' : ''}`, ...(m.failed ? { role: 'button', tabindex: '0', 'aria-label': 'No se envió. Toca para reintentar', onClick: () => m.retry(), onKeydown: (e) => e.key === 'Enter' && m.retry() } : {}) },
          !mine && !cont && h('button', { class: 'gm-name-btn', type: 'button', style: { '--rc': m.sender.roleColor || toneFor(m.sender.username) }, onClick: openWho }, h('b', null, m.sender.name), role && h('span', { class: 'gm-role' }, role)),
          m.replyTo && quoteEl(m.replyTo, m.replyTo.senderName, m.replyTo.body, jumpTo),
          !m.deleted && !m.pending && linkCardEl(m.body),
          m.deleted ? deletedNote(deletedLabel(m.deletedBy)) : contentOf(m),
          metaLine({ ...m, mine }),
          reactsEl(reacts.map((x) => ({ thumb: reactionThumb(x.value, stickers) ?? x.value, label: stickerOf(x.value, stickers)?.label ?? x.value, count: x.count, mine: x.mine })), { onClick: () => (myReact ? reactGroupMsg(m, myReact.value) : openGroupReactPicker(m)) })),
        thread && m.thread && h('button', { class: 'thread-preview', type: 'button', onClick: () => openThread(m) }, icon('thread', 18), `${m.thread.replies} ${m.thread.replies === 1 ? 'respuesta' : 'respuestas'}`, m.thread.closed && h('span', { class: 'thread-closed-tag' }, 'Cerrado'))));
  }

  const plainText = (m) => isPlain(m.body);
  const eraseMany = (ms, stop = () => {}) => {
    const forAll = ms.every((m) => m.mine) || myPerms.has('messages');
    openErase(root, { count: ms.length, all: forAll,
      note: forAll ? 'Para todos: en su lugar quedará una línea «eliminado».' : 'Solo desaparece de tu lado: el resto del grupo lo seguirá viendo.',
      erase: async (scope) => {
        let ok = true;
        try {
          for (const m of ms) {
            await api('DELETE', `/api/groups/${id}/messages/${m.id}?scope=${scope}`);
            const i = messages.findIndex((x) => x.id === m.id);
            if (i >= 0 && scope === 'me') messages.splice(i, 1);
            else if (i >= 0) markDeletedHere(messages[i], m.mine ? 'me' : 'mod');
          }
          stop();
        } catch (err) { ok = false; toast(err.message, true); }
        seenLen = messages.length;
        paint();
        return ok;
      } });
  };
  const select = messageSelect({ root, list, find: (mid) => messages.find((m) => m.id === mid), actions: [
    { ic: 'share', label: 'Reenviar', can: (ms) => ms.every((m) => canForwardBody(m.body)), run: (ms, stop) => openSendTo(root, 'Reenviar a…', ms.map((m) => m.body), { onSent: stop }) },
    { ic: 'copy', label: 'Copiar', can: (ms) => ms.some(plainText), run: (ms, stop) => navigator.clipboard.writeText(ms.filter(plainText).map((m) => m.body).join('\n')).then(() => { toast('Copiado'); stop(); }, () => toast('No se pudo copiar', true)) },
    { ic: 'trash', label: 'Eliminar', danger: true, run: eraseMany },
  ] });
  let slide = null;
  function paint(mode) {
    sortConversation(messages); // el orden de la lista es el del servidor (id), también con avisos tardíos
    const curCh = channels.find((c) => c.id === currentChannel);
    if (curCh?.kind === 'forum') return paintForum();
    const nearBottom = firstPaint || bottom.near();
    const prev = list.scrollHeight;
    const prevTop = list.scrollTop;
    list.replaceChildren();
    list.append(more ? older.row()
      : h('div', { class: 'chat-intro' }, groupIcon(group, 96), h('h2', null, group.name), h('p', { class: 'ci-count' }, `${group.members} ${group.members === 1 ? 'miembro' : 'miembros'}`),
        h('a', { class: 'btn', href: `#/grupo/${id}/info` }, group.members < 3 ? 'Invitar a gente' : 'Ver el grupo')));
    let lastDay = '';
    let before = null;
    const animFrom = seenLen === null || mode === 'older' ? messages.length : seenLen;
    seenLen = messages.length;
    for (const [idx, m] of messages.entries()) {
      const label = dayLabel(m.at);
      if (label !== lastDay) {
        list.append(h('div', { class: 'day' }, label));
        lastDay = label;
        before = null;
      }
      if (m.kind !== 'text') {
        // Varias altas seguidas se cuentan en una sola línea.
        if (m.kind === 'join' && messages[idx - 1]?.kind === 'join' && dayLabel(messages[idx - 1].at) === label) continue;
        if (m.kind === 'join' && messages[idx + 1]?.kind === 'join') {
          const who = [];
          for (let j = idx; messages[j]?.kind === 'join' && dayLabel(messages[j].at) === label; j++) who.push(messages[j].mine ? 'Tú' : messages[j].sender.name);
          const shown = who.length > 3 ? [...who.slice(0, 2), `${who.length - 2} más`] : who;
          list.append(h('div', { class: 'sys', role: 'status' }, h('b', null, shown.slice(0, -1).join(', ')), ' y ', h('b', null, shown.at(-1)), ' se han unido'));
          before = null;
          continue;
        }
        // Mensajes de sistema al estilo Discord: una sola línea sencilla, sin tarjeta ni confeti.
        list.append(h('div', { class: 'sys', role: 'status' }, ...(SYSTEM_TEXT[m.kind]?.(m) ?? [m.body]), m.kind === 'join' && group.fx?.welcome && ` · ${group.fx.welcome}`));
        before = null;
        continue;
      }
      // Racha: la misma persona, el mismo día y con menos de cinco minutos entre uno y otro.
      const near = (a, b) => a && b && a.kind === 'text' && b.kind === 'text' && a.sender.username === b.sender.username && Math.abs(b.at - a.at) < 5 * 60 * 1000 && dayLabel(a.at) === dayLabel(b.at);
      const cont = !!before && near(before, m);
      before = m;
      const gmEl = rowEl(m, { cont, more: near(m, messages[idx + 1]) });
      // acciones del mensaje: crear/ver hilo siempre; borrar y/o fijar según permisos (pulsación larga o clic derecho)
      const canPin = myPerms.has('messages');
      const isPlainText = plainText(m);
      if (typeof m.id === 'number' && !m.deleted) {
        const togglePin = async () => {
          // 25-dic: bug real encontrado auditando fijar/editar mensajes — el aviso de group
          // ("pin"/"unpin") que el servidor difunde a todo el grupo, incluida esta misma pestaña,
          // podía llegar DURANTE el `await` de abajo y ya dejaba `m.pinned` en su valor correcto;
          // al terminar el await, `m.pinned = !m.pinned` volvía a invertirlo sobre ese valor ya
          // actualizado, así que a veces fijaba el mensaje de verdad pero el aviso decía "desfijado"
          // (o al revés). Se guarda el valor de ANTES en una variable aparte y se fija el resultado
          // de forma absoluta, no relativa a `m.pinned` en el momento en que responde el servidor.
          const wasPinned = !!m.pinned;
          try {
            await api(wasPinned ? 'DELETE' : 'POST', `/api/groups/${id}/messages/${m.id}/pin`);
            m.pinned = !wasPinned;
            paint();
            loadPins();
            toast(m.pinned ? 'Mensaje fijado' : 'Mensaje desfijado');
          } catch (err) {
            toast(err.message, true);
          }
        };
        // Reenviar un mensaje (23-dic, "conectar lo que existe"): mismo alcance que "Copiar" — solo
        // texto de verdad — y la misma hoja "Enviar a…" ya probada para compartir una publicación.
        const openForward = () => openSendTo(root, 'Reenviar a…', m.body);

        const bubble = gmEl.querySelector('.msg');
        const openActions = () => openMessageMenu(root, bubble, {
          mine: m.mine,
          react: { current: (m.reactions ?? []).find((r) => r.mine)?.value, pick: (e) => reactGroupMsg(m, e), more: () => openGroupReactPicker(m) },
          // Mismo orden que en el chat de dos: lo que más se usa arriba y eliminar al final.
          actions: [
            { ic: 'reply', label: 'Responder', run: () => startReply(m) },
            { ic: 'thread', label: m.thread ? 'Ver el hilo' : 'Abrir un hilo', run: () => (m.thread ? openThread(m) : createThread(m)) },
            isPlainText && navigator.clipboard && { ic: 'copy', label: 'Copiar', run: () => navigator.clipboard.writeText(m.body).then(() => toast('Mensaje copiado'), () => toast('No se pudo copiar', true)) },
            canForwardBody(m.body) && { ic: 'share', label: 'Reenviar', run: openForward },
            canPin && { ic: 'pin', label: m.pinned ? 'Quitar de fijados' : 'Fijar', run: togglePin },
            (m.reactions ?? []).length > 0 && { ic: 'heart', label: 'Ver reacciones', run: () => openReactionSheet(root, () => api('GET', `/api/groups/${id}/messages/${m.id}/reactions`), stickers) },
            m.mine && { ic: 'eye', label: 'Visto por', run: () => openSeen(m) },
            m.mine && isPlainText && { ic: 'edit', label: 'Editar', run: () => startEdit(m) },
            { ic: 'check-circle', label: 'Seleccionar', run: () => select(m) },
            !m.mine && { ic: 'flag', label: 'Denunciar', run: () => openReport(root, m.sender, m, () => {}, { kind: 'group-message', groupId: id, id: m.id }), danger: true },
            { ic: 'trash', label: 'Eliminar', run: () => eraseMany([m]), danger: true },
          ],
        });
        bubble.append(messageHover({ menu: openActions, reply: () => startReply(m) }));
        wireMessage(gmEl, { menu: openActions, reply: () => startReply(m), love: () => { if (!(m.reactions ?? []).some((r) => r.mine && r.value === '❤️')) reactGroupMsg(m, '❤️'); } });
      }
      list.append(gmEl);
    }
    groupAlbums(list);
    if (messages.at(-1)?.failed) list.append(h('p', { class: 'mfail', role: 'alert' }, 'No se envió. Toca el mensaje para reintentar'));
    let wentDown = false;
    if (mode === 'older') list.scrollTop = prevTop + list.scrollHeight - prev; // lo que se leía no se mueve
    else if (mode === 'bottom' || nearBottom) { wentDown = true; list.scrollTop = list.scrollHeight; (slide ??= messageSlide(list))(messages.length - animFrom, prevTop); }
    firstPaint = false;
    bottom.sync(wentDown);
  }

  // ---------- canales de foro (como en Discord): cada publicación es un hilo propio, con tarjetas en vez de chat ----------
  function paintForum() {
    list.replaceChildren();
    list.append(h('button', { class: 'btn primary block forum-new-btn', type: 'button', onClick: openNewPost }, icon('plus', 16), 'Nueva publicación'));
    const posts = messages.filter((m) => m.kind === 'text' && m.thread).sort((a, b) => (b.thread.lastAt ?? b.at) - (a.thread.lastAt ?? a.at));
    if (!posts.length) list.append(h('div', { class: 'empty' }, emptyArt('thread'), h('h2', null, 'Aún no hay publicaciones'), h('p', null, 'Cada una es una conversación aparte: una pregunta, una idea, un plan.')));
    for (const m of posts) {
      list.append(h('button', { class: `forum-card${m.thread.closed ? ' closed' : ''}`, type: 'button', onClick: () => openThread(m) },
        h('div', { class: 'forum-card-head' }, h('b', null, m.thread.name), m.thread.closed && h('span', { class: 'thread-closed-tag' }, 'Cerrado')),
        m.thread.tags.length > 0 && h('div', { class: 'forum-tags' }, ...m.thread.tags.map((t) => h('span', { class: 'forum-tag' }, t))),
        h('div', { class: 'forum-card-body' }, stickerOf(m.body, stickers) ? stickerEl(stickerOf(m.body, stickers)) : customStickerEl(m.body) ?? sharedPostEl(m.body) ?? sharedStoryEl(m.body) ?? sharedUserEl(m.body) ?? placeEl(m.body) ?? mentionBody(m.body, m.mentions)),
        h('div', { class: 'forum-card-foot' },
          avatar({ username: m.sender.username, name: m.sender.name, photo: m.sender.photo }, { size: 20 }),
          h('span', { class: 'n' }, m.sender.name),
          h('span', { class: 'dot', 'aria-hidden': 'true' }, '·'),
          h('span', null, `${m.thread.replies} ${m.thread.replies === 1 ? 'respuesta' : 'respuestas'}`),
          h('span', { class: 'dot', 'aria-hidden': 'true' }, '·'),
          h('time', null, shortTime(m.thread.lastAt ?? m.at)))));
    }
    list.scrollTop = 0;
    firstPaint = false;
  }
  /** Publicación del foro: se escribe a pantalla completa, el título grande y el texto debajo, sin cajas. */
  function openNewPost() {
    const draft = { sticker: null, sending: false };
    const titleIn = h('input', { class: 'fnew-title', maxlength: '60', placeholder: 'Título', autocomplete: 'off', 'aria-label': 'Título' });
    const bodyIn = h('textarea', { class: 'fnew-body', rows: '1', maxlength: '2000', placeholder: 'Cuenta de qué va…', 'aria-label': 'Publicación' });
    const tagsIn = h('input', { maxlength: '120', placeholder: 'viajes, ideas', autocomplete: 'off', 'aria-label': 'Etiquetas, separadas por comas' });
    const error = h('p', { class: 'error', role: 'alert' });
    const stickerBox = h('div', { class: 'fnew-sticker', hidden: true });
    const setSticker = (st) => {
      draft.sticker = st;
      stickerBox.hidden = !st;
      bodyIn.hidden = !!st;
      stickerBox.replaceChildren(...(st ? [customStickerEl(stickerBody(st)) ?? stickerEl(st), h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Quitar el sticker', onClick: () => setSticker(null) }, icon('close', 20))] : []));
      check();
    };
    async function openStickers() {
      try {
        const { stickers: all } = await getDecor();
        const closePick = openSheet(root, 'Stickers', stickerPanel(all, store.me?.tier ?? 0, (st) => { closePick(); setSticker(st); }));
      } catch (err) { toast(err.message, true); }
    }
    const sendBtn = h('button', { class: 'txt-btn go', type: 'button', onClick: async () => {
      const tags = tagsIn.value.split(',').map((t) => t.trim()).filter(Boolean);
      draft.sending = true;
      check();
      error.textContent = '';
      try {
        const { message } = await api('POST', `/api/groups/${id}/channels/${currentChannel}/posts`, { title: titleIn.value.trim(), body: draft.sticker ? stickerBody(draft.sticker) : bodyIn.value.trim(), tags });
        if (!messages.some((x) => x.id === message.id)) messages.push(message);
        paint();
        close();
        toast('Publicación creada');
      } catch (err) { error.textContent = err.message; }
      draft.sending = false;
      check();
    } }, 'Publicar');
    const check = () => { sendBtn.disabled = draft.sending || !titleIn.value.trim() || !(draft.sticker || bodyIn.value.trim()); };
    const grow = () => { bodyIn.style.height = 'auto'; bodyIn.style.height = `${bodyIn.scrollHeight}px`; };
    titleIn.addEventListener('input', check);
    titleIn.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); bodyIn.focus(); } });
    bodyIn.addEventListener('input', () => { grow(); check(); });
    const close = pageSheet(root, 'Nueva publicación', sendBtn, h('div', { class: 'fnew' }, titleIn, bodyIn, stickerBox, optGroup(h('label', { class: 'opt field' }, h('span', { class: 'lb' }, 'Etiquetas'), tagsIn), optRow({ label: 'Poner un sticker', onClick: openStickers })), error));
    check();
    setTimeout(() => titleIn.focus(), 60);
  }

  const older = olderLoader(list, loadOlder);
  async function loadOlder() {
    const firstId = messages.find((m) => typeof m.id === 'number')?.id;
    const d = await api('GET', `/api/groups/${id}/messages?channel=${currentChannel}&before=${firstId}`).catch((e) => toast(e.message, true));
    if (!d) return;
    messages = [...d.messages, ...messages];
    more = d.more;
    paint('older');
  }

  const markRead = () => {
    if (document.visibilityState === 'visible') api('POST', `/api/groups/${id}/read`, { channel: currentChannel }).then(() => refreshGroups()).catch(() => {});
  };
  const reloadGroup = async () => {
    try {
      const d = await api('GET', `/api/groups/${id}`);
      group = d.group;
      channels = d.channels ?? channels;
      syncUnread();
      categories = d.categories ?? categories;
      myPerms = new Set(d.myPermissions ?? []);
      members = d.members ?? members;
      paintHead();
      paintPeople();
      // si borraron el canal de voz en el que estabas, la fila ya se fue en cascada en el servidor:
      // aquí solo se limpia el estado local (sin llamar a /leave, que ya no tendría sentido)
      if (joinedVoice && !channels.some((c) => c.id === joinedVoice)) {
        const was = joinedVoice;
        joinedVoice = null;
        teardownCall();
        if (currentChannel === was) paintVoicePanel();
      }
      if (!channels.some((c) => c.id === currentChannel) && channels.length) {
        currentChannel = 0;
        switchChannel(channels[0].id);
      } else {
        paintChans();
      }
      // reconectar pudo saltarse avisos 'voiceupdate' de quien entró/salió mientras no había conexión
      if (channels.some((c) => c.kind === 'voice')) {
        api('GET', `/api/groups/${id}/voice`).then((r) => {
          for (const [cid, roster] of Object.entries(r.voice)) voiceRosters.set(Number(cid), roster);
          paintChans();
          if (channels.find((c) => c.id === currentChannel)?.kind === 'voice') paintVoicePanel();
        }).catch(() => {});
      }
    } catch {
      /* si ya no estás, el aviso de expulsión o borrado te lleva a la lista */
    }
  };
  // Quitar o sustituir el provisional de un envío propio sin depender de su posición en la lista.
  // Si la copia real ya llegó por tiempo real, solo se quita el provisional: nunca se borra otro mensaje.
  const settleTemp = (temp, message) => {
    const i = messages.indexOf(temp);
    if (messages.some((m) => m.id === message.id)) { if (i >= 0) messages.splice(i, 1); }
    else if (i >= 0) messages[i] = message;
    else messages.push(message);
  };
  // Lo que no se pudo enviar se queda a la vista, en rojo, y se reintenta al tocarlo (como en el chat de dos).
  const failTemp = (temp, err, again) => {
    Object.assign(temp, { pending: false, failed: true, offline: err instanceof NetError, retry: () => { Object.assign(temp, { failed: false, pending: true }); paint(); again(); } });
    if (!temp.offline) toast(err.message, true); // sin conexión ya lo dicen la barra de arriba y el propio mensaje
  };

  const addMessage = (m, liveFx) => {
    if (!m || messages.some((x) => x.id === m.id)) return;
    if (m.channel && m.channel !== currentChannel) {
      if (m.kind === 'text') { unreadChans.set(m.channel, (unreadChans.get(m.channel) ?? 0) + 1); paintChans(); }
      return;
    }
    // Mi propio mensaje de texto llega por tiempo real antes que la respuesta del envío: ocupa el sitio
    // de su copia provisional (como en el chat 1 a 1) en vez de salir dos veces hasta que llegue la respuesta.
    const provisional = m.mine && m.kind === 'text' ? messages.find((x) => x.pending && x.kind === 'text' && !x.voicePreview && !x.photoPreview && x.body === m.body) : null;
    if (provisional) messages[messages.indexOf(provisional)] = m;
    else messages.push(m);
    if (!m.mine) bottom.arrived();
    paint();
    // Momento visual de bienvenida/despedida (12-dic): hasta ahora "unirse"/"salir" de un grupo solo
    // dejaba una línea de texto en el chat — el catálogo de animaciones (confeti, globos, corazones,
    // fuegos artificiales, aurora, portal… y polvo de luz, hojas, lluvia, murciélagos al salir) ya
    // existía en group.fx desde antes, pero nunca se disparaba ninguna animación de verdad. Se
    // dispara aquí, en vivo, para quien esté viendo el grupo en ese momento (incluida la propia
    // persona que se une, como su bienvenida; no para quien se va, porque ya está siendo redirigida
    // fuera del grupo en ese instante). Se usa el `fx` que trae el propio aviso en vivo (más fresco
    // que el `group` ya cargado, que tarda un instante más en refrescarse) cuando está disponible.
    // Si quien administra el grupo subió su propio vídeo corto (ver `openFxForm`), ese vídeo
    // reemplaza por completo el estilo de catálogo para ese momento — ver groupJoinFx/groupLeaveFx.
    const fx = liveFx || group.fx;
    if (m.kind === 'join') groupJoinFx({ name: m.mine ? `¡Bienvenid@, ${store.me.name}!` : m.sender.name, icon: group.icon, color: group.color, style: fx?.join, text: fx?.welcome || '', videoUrl: fx?.joinVideo });
    else if (m.kind === 'leave' && !m.mine) groupLeaveFx({ name: m.sender.name, icon: group.icon, color: group.color, style: fx?.leave, videoUrl: fx?.leaveVideo });
  };

  // ---------- mensajes programados en el canal (23-dic): mismo patrón del chat 1 a 1 ----------
  function openScheduleSheet() {
    const body = input.value.trim();
    if (!body) return toast('Escribe algo primero', true);
    openSchedule(root, async (sendAt) => {
      await api('POST', `/api/groups/${id}/channels/${currentChannel}/schedule`, { body, sendAt });
      input.value = '';
      autoGrow();
    });
  }

  function openScheduledList() {
    openScheduled(root, {
      load: async () => (await api('GET', `/api/groups/${id}/channels/${currentChannel}/schedule`)).scheduled,
      drop: (sid) => api('DELETE', `/api/groups/${id}/schedule/${sid}`),
    });
  }

  async function send(forced) {
    if (typeof forced !== 'string' && editingMessage) { saveEdit(); return; }
    const body = typeof forced === 'string' ? forced : input.value.trim();
    if (!body) return;
    const typed = typeof forced !== 'string';
    if (typed) {
      input.value = '';
      autoGrow();
      closeMention();
    }
    const replyTo = takeReply();
    const temp = { id: `t${++tempId}`, kind: 'text', mine: true, body, at: Date.now(), pending: true, replyTo, sender: { username: store.me.username, name: store.me.name, photo: store.me.photo } };
    messages.push(temp);
    paint('bottom');
    deliverText(temp, currentChannel);
  }
  // Los textos salen por la bandeja de salida (outbox.js), como en el chat de dos.
  function deliverText(temp, channel) {
    temp.cid ??= newCid();
    queueMessage({ cid: temp.cid, key: outKey(channel), path: `/api/groups/${id}/messages`, data: { body: temp.body, channel, replyTo: temp.replyTo?.id ?? null }, at: temp.at, replyTo: temp.replyTo ?? null });
  }
  function onOutbox({ cid, key, res, err }) {
    if (!key.startsWith(`g:${id}:`)) return;
    const temp = messages.find((m) => m.cid === cid);
    if (err) {
      if (temp) failTemp(temp, err, () => deliverText(temp, currentChannel)); else toast(err.message, true);
    } else {
      if (temp) settleTemp(temp, res.message);
      group = res.group;
      paintHead();
    }
    paint();
    refreshGroups().catch(() => {});
  }
  const outKey = (channel) => `g:${id}:${channel}`;
  /** Lo que quedó sin salir de otra visita a este canal. */
  const waitingHere = () => waitingFor(outKey(currentChannel)).filter((x) => !messages.some((m) => m.cid === x.cid)).map((x) => ({ id: `t${++tempId}`, cid: x.cid, kind: 'text', mine: true, body: x.data.body, at: x.at, pending: true, replyTo: x.replyTo, sender: { username: store.me.username, name: store.me.name, photo: store.me.photo } }));

  // ---------- notas de voz en el canal (23-dic): mismo gesto que en el chat 1 a 1 — mantener
  // pulsado el micrófono graba, deslizar hacia la izquierda arma la cancelación ----------
  function sendVoiceBlob(blob, ms) {
    const url = URL.createObjectURL(blob);
    const temp = { id: `t${++tempId}`, kind: 'text', mine: true, body: '', voicePreview: { url, ms }, replyTo: takeReply(), pending: true, at: Date.now(), sender: { username: store.me.username, name: store.me.name, photo: store.me.photo } };
    messages.push(temp);
    paint('bottom');
    deliverVoice(temp, blob, ms);
  }
  function sendPhotos(shots, caption, once = false) {
    const channel = currentChannel;
    const replyTo = takeReply();
    const temps = shots.map((s, i) => ({ id: `t${++tempId}`, kind: 'text', mine: true, body: '', ...(once ? { oncePreview: { token: '', secs: s.secs ?? 0 } } : { photoPreview: { token: '', src: s.url, w: s.w, h: s.h, caption: i === 0 ? caption : '', video: s.videoUrl, secs: s.secs } }), replyTo: i === 0 ? replyTo : null, pending: true, at: Date.now(), sender: { username: store.me.username, name: store.me.name, photo: store.me.photo } }));
    messages.push(...temps);
    paint('bottom');
    // De una en una: así llegan en el orden en que se eligieron.
    temps.reduce((before, t, i) => before.then(() => deliverFile(t, `/api/groups/${id}/channels/${channel}/image`, photoBody(shots[i]), { ...photoHeaders(t.photoPreview?.caption, t.replyTo?.id, once), ...clipHeaders(shots[i]) }, shots[i].url)), Promise.resolve());
  }
  function sendFile(f) {
    const temp = { id: `t${++tempId}`, kind: 'text', mine: true, body: '', filePreview: { name: f.name, size: f.size }, replyTo: takeReply(), pending: true, at: Date.now(), sender: { username: store.me.username, name: store.me.name, photo: store.me.photo } };
    messages.push(temp);
    paint('bottom');
    deliverFile(temp, `/api/groups/${id}/channels/${currentChannel}/file`, f, fileHeaders(f, temp.replyTo?.id));
  }
  /** Abre la foto tocada y deja pasar por las demás del canal. */
  function openPhotos(m) {
    const all = messages.filter((x) => !x.deleted && (x.photoPreview || photoOf(x.body)));
    const list = all.includes(m) ? all : [m]; // desde un hilo, solo esa
    openPhotoViewer(list.map((x) => ({ photo: x.photoPreview ?? photoOf(x.body), who: x.sender.username === store.me.username ? 'Tú' : x.sender.name, at: x.at })), list.indexOf(m));
  }
  const deliverVoice = (temp, blob, ms) => deliverFile(temp, `/api/groups/${id}/channels/${currentChannel}/voice`, blob, { 'X-Voice-Duration-Ms': String(ms), ...(temp.replyTo ? { 'X-Reply-To': String(temp.replyTo.id) } : {}) }, temp.voicePreview.url);
  async function deliverFile(temp, path, blob, headers, localUrl) {
    try {
      const res = await upload('PUT', path, blob, headers, (k) => showProgress(list.querySelector(`[data-temp="${temp.id}"]`), k));
      if (localUrl) setTimeout(() => URL.revokeObjectURL(localUrl), 15_000); // la burbuja aún la está enseñando
      settleTemp(temp, res.message);
      group = res.group;
      paintHead();
    } catch (err) {
      failTemp(temp, err, () => deliverFile(temp, path, blob, headers, localUrl));
    }
    paint();
    refreshGroups().catch(() => {});
  }
  const draftId = `g:${id}`;
  input.value = draftOf(draftId);
  requestAnimationFrame(autoGrow);
  setTimeout(() => !composer.hidden && takeShared({ input, onSend: sendPhotos, onFile: sendFile }));
  function autoGrow() {
    input.style.height = 'auto';
    input.style.height = `${Math.min(input.scrollHeight, 120)}px`;
    sendBtn.disabled = input.value.trim() === '';
    // como en el chat 1 a 1: con el cuadro vacío se ve el micrófono; al escribir, el botón de enviar
    composer.classList.toggle('has-text', !sendBtn.disabled);
    if (!editingMessage) saveDraft(draftId, input.value);
  }

  // ---------- autocompletado de @menciones, como en Discord/Telegram ----------
  const mentionBox = h('div', { class: 'mention-box' });
  composer.append(mentionBox);
  let mentionMatches = [];
  let mentionActive = 0;
  function mentionQuery() {
    const pos = input.selectionStart ?? input.value.length;
    const upto = input.value.slice(0, pos);
    // letras con tilde incluidas: «@pí» también abre el selector, y la búsqueda ignora tildes
    const m = /(^|\s)@([\p{L}\p{N}._]{0,20})$/iu.exec(upto);
    if (!m) return null;
    return { query: m[2], atIndex: pos - m[2].length - 1 };
  }
  function closeMention() {
    mentionMatches = [];
    mentionBox.classList.remove('show');
    mentionBox.replaceChildren();
  }
  function paintMention(ctx) {
    mentionBox.replaceChildren(...mentionMatches.map((mm, i) => h(
      'button',
      { class: `mention-opt${i === mentionActive ? ' active' : ''}`, type: 'button', onMouseDown: (e) => { e.preventDefault(); pickMention(mm, ctx); } },
      avatar({ username: mm.user.username, name: mm.user.name, photo: mm.user.photo }, { size: 22 }),
      h('span', { class: 'n' }, mm.user.name),
      h('span', { class: 'u' }, `@${mm.user.username}`),
    )));
    mentionBox.classList.add('show');
  }
  function renderMention() {
    const ctx = mentionQuery();
    if (!ctx) return closeMention();
    const q = foldText(ctx.query);
    mentionMatches = members
      .filter((mm) => mm.user.username !== store.me.username)
      .filter((mm) => !q || foldText(mm.user.username).startsWith(q) || foldText(mm.user.name).startsWith(q))
      .slice(0, 6);
    if (!mentionMatches.length) return closeMention();
    mentionActive = Math.min(mentionActive, mentionMatches.length - 1);
    paintMention(ctx);
  }
  function pickMention(mm, ctx) {
    const before = input.value.slice(0, ctx.atIndex);
    const after = input.value.slice(ctx.atIndex + 1 + ctx.query.length);
    input.value = `${before}@${mm.user.username} ${after}`;
    const caret = `${before}@${mm.user.username} `.length;
    closeMention();
    autoGrow();
    input.focus();
    input.setSelectionRange(caret, caret);
  }

  let lastTypingSent = 0;
  input.addEventListener('input', () => {
    autoGrow();
    renderMention();
    const now = Date.now();
    if (input.value && now - lastTypingSent > 2000) {
      lastTypingSent = now;
      sendEvent({ t: 'typing', group: Number(id), channel: currentChannel });
    }
  });
  input.addEventListener('blur', closeMention);
  input.addEventListener('keydown', (e) => {
    if (mentionMatches.length) {
      if (e.key === 'ArrowDown') { e.preventDefault(); mentionActive = (mentionActive + 1) % mentionMatches.length; paintMention(mentionQuery()); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); mentionActive = (mentionActive - 1 + mentionMatches.length) % mentionMatches.length; paintMention(mentionQuery()); return; }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); pickMention(mentionMatches[mentionActive], mentionQuery()); return; }
      if (e.key === 'Escape') { closeMention(); return; }
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      send();
    } else if (e.key === 'Escape' && editingMessage) {
      cancelEdit();
    }
  });
  // Mantener pulsado "enviar" abre "Programar mensaje" (mismo gesto que en el chat 1 a 1, soltar
  // antes de los 450ms envía normal, como siempre).
  let sendHoldTimer = null;
  let sendHeld = false;
  sendBtn.addEventListener('pointerdown', () => {
    if (sendBtn.disabled || editingMessage) return;
    sendHeld = false;
    sendHoldTimer = setTimeout(() => { sendHeld = true; openScheduleSheet(); }, 450);
  });
  const cancelSendHold = () => { clearTimeout(sendHoldTimer); };
  sendBtn.addEventListener('pointerup', cancelSendHold);
  sendBtn.addEventListener('pointerleave', cancelSendHold);
  sendBtn.addEventListener('click', (e) => {
    if (sendHeld) { e.preventDefault(); sendHeld = false; return; }
    send();
  });

  // Mini-ficha estilo Discord: al tocar el nombre o el avatar en el chat del grupo
  const openMiniProfile = (username) => openGroupMiniProfile(root, username, members);

  const offs = [
    bus.on('presence', (ev) => { const m = members.find((x) => x.user.username === ev.user); if (m) { m.user.online = ev.online; paintPeople(); } }),
    bus.on('gmsg', (ev) => {
      if (ev.group !== Number(id)) return;
      addMessage(ev.message);
      markRead();
    }),
    bus.on('group', (ev) => {
      if (ev.group !== Number(id)) return;
      if (ev.event === 'kicked' || ev.event === 'deleted') return void (location.hash = '#/grupos');
      if (ev.event === 'typing') { setTyping(ev.channel, ev.username, ev.name); return; }
      if (ev.event === 'msgdel') {
        if (ev.gone) { // raíz de un hilo: el hilo entero se fue, así que el mensaje desaparece
          const i = messages.findIndex((x) => x.id === ev.id);
          if (i >= 0) { messages.splice(i, 1); seenLen = messages.length; paint(); }
        } else {
          const m = messages.find((x) => x.id === ev.id);
          if (m) markDeletedHere(m, ev.deletedBy === store.me.id ? 'me' : ev.deletedBy !== ev.sender ? 'mod' : 'sender');
        }
        return;
      }
      if (ev.event === 'pin' || ev.event === 'unpin') {
        const m = messages.find((x) => x.id === ev.messageId);
        if (m) { m.pinned = ev.event === 'pin'; paint(); }
        reloadGroup(); // refresca el número de fijados por canal
        if (ev.channel === currentChannel) loadPins();
        return;
      }
      if (ev.event === 'threadcreate') {
        const m = messages.find((x) => x.id === ev.messageId);
        if (m) { m.thread = ev.thread; paint(); }
        return;
      }
      if (ev.event === 'threadupdate') {
        const m = messages.find((x) => x.id === ev.messageId || x.thread?.id === ev.threadId);
        if (m?.thread) {
          m.thread = { ...m.thread, replies: ev.replies ?? m.thread.replies, name: ev.name ?? m.thread.name, closed: ev.closed ?? m.thread.closed };
          paint();
        }
        if (openThreadId === ev.threadId) reloadOpenThread?.();
        return;
      }
      if (ev.event === 'threadgone') {
        const m = messages.find((x) => x.thread?.id === ev.threadId);
        if (m) { m.thread = null; paint(); }
        if (openThreadId === ev.threadId) toast('Este hilo ya no existe');
        return;
      }
      if (ev.event === 'react') {
        const m = messages.find((x) => x.id === ev.message?.id);
        if (m) { m.reactions = ev.message.reactions; paint(); }
        return;
      }
      // 24-dic: editar un mensaje de canal ya enviado, en vivo.
      if (ev.event === 'edit') {
        const i = messages.findIndex((x) => x.id === ev.message?.id);
        if (i >= 0) { messages[i] = { ...messages[i], ...ev.message }; paint(); }
        return;
      }
      if (ev.event === 'groupevent') nextUp.reload();
      if (ev.event === 'pollvote') {
        if (pollStates.has(ev.poll)) loadPoll(ev.poll); // solo si ya se pintó esta encuesta aquí
        return;
      }
      if (ev.event === 'voiceupdate') {
        voiceRosters.set(ev.channel, ev.voice);
        if (currentChannel === ev.channel) paintVoicePanel();
        paintChans();
        return;
      }
      if (ev.event === 'studytimer') {
        const c = channels.find((x) => x.id === ev.channel);
        if (c) { c.timerPhase = ev.phase; c.timerEndsAt = ev.endsAt; }
        if (currentChannel === ev.channel) paintVoicePanel();
        return;
      }
      if (ev.message) addMessage(ev.message, ev.fx);
      if (ev.event === 'bg') loadBg();
      if (RELOAD_EVENTS.includes(ev.event)) reloadGroup();
    }),
    bus.on('gthreadmsg', (ev) => {
      if (ev.group !== Number(id) || ev.thread !== openThreadId) return;
      reloadOpenThread?.();
    }),
    bus.on('once', (ev) => { const m = messages.find((x) => onceOf(x.body)?.token === ev.token); if (m) { m.once = { opened: true }; paint(); } }),
    bus.on('outbox', onOutbox),
    bus.on('voicesignal', handleVoiceSignal),
    bus.on('voicepeerleft', (ev) => {
      if (ev.group !== Number(id) || !joinedVoice || ev.channel !== joinedVoice) return;
      teardownPeer(ev.from);
    }),
    bus.on('reconnected', async () => {
      const d = await api('GET', `/api/groups/${id}/messages${currentChannel ? `?channel=${currentChannel}` : ''}`).catch(() => null);
      if (d) {
        messages = [...d.messages, ...messages.filter((m) => m.pending || m.failed)];
        for (const t of messages) if (t.offline && t.failed) t.retry(); // fotos, voz y documentos que no salieron
        more = d.more;
        paint();
        reloadGroup();
        markRead();
      }
    }),
  ];
  const onVisible = () => document.visibilityState === 'visible' && markRead();
  document.addEventListener('visibilitychange', onVisible);

  paintHead();
  paintChans();
  messages.push(...waitingHere());
  paint();
  // Si lo nuevo está en otro canal se abre ese: el número de la lista de grupos era por él.
  const fresh = focusMessageId == null && !channels[0]?.unread && channels.find((c) => unreadChans.has(c.id));
  if (fresh) switchChannel(fresh.id); else markRead();
  loadBg();
  loadPins();
  if (matchMedia('(pointer: fine)').matches) input.focus();
  return () => {
    document.removeEventListener('visibilitychange', onVisible);
    for (const off of offs) off();
    stopStudyTick();
    // esta app no tiene un gestor de llamadas global: salir de la vista del grupo cuelga la llamada de voz
    if (joinedVoice) {
      const cid = joinedVoice;
      teardownCall();
      api('POST', `/api/groups/${id}/voice/${cid}/leave`, {}).catch(() => {});
    }
  };
}

// ---------- información y administración ----------
async function copy(text, done) {
  try {
    await navigator.clipboard.writeText(text);
    toast(done);
  } catch {
    toast('No se pudo copiar. Selecciónalo y cópialo a mano.', true);
  }
}

export async function groupInfoView(root, id) {
  let data;
  try {
    data = await api('GET', `/api/groups/${id}`);
  } catch (err) {
    if (!gone(err)) throw err;
    root.append(h('header', { class: 'top has-back' }, h('a', { class: 'icon-btn', href: '#/grupos', 'aria-label': 'Volver' }, icon('back')), h('h1', null, 'Grupo')), h('div', { class: 'empty' }, h('h2', null, 'No se pudo abrir el grupo'), h('p', null, err.message)));
    return;
  }
  let { group, members, customBadges, roles, board, items, maxItems } = data;
  const permissions = data.permissions ?? [];
  let myPerms = new Set(data.myPermissions ?? []);
  const hasPerm = (k) => myPerms.has(k);
  const body = h('div');
  const isOwner = () => group.role === 'owner';
  const BOOST_PERKS = ['Portada Nebulosa para la comunidad', 'Marco animado alrededor del icono', 'Brillo máximo en Comunidades'];

  function boostSection(done) {
    const b = group.boost;
    const premium = store.me.premium;
    let action;
    if (b.mine) action = h('button', { class: 'btn line block', type: 'button', onClick: () => { done(); doBoost('DELETE'); } }, 'Quitar mi mejora');
    else if (!premium) action = h('a', { class: 'btn gold block', href: '#/perfil/premium' }, premiumStar({ premium: true }), 'Consigue Premium para mejorar');
    else if (group.boostsLeft <= 0) action = h('button', { class: 'btn line block', type: 'button', disabled: true }, 'Ya usas tus 2 mejoras');
    else action = h('button', { class: 'btn primary block', type: 'button', onClick: () => { done(); doBoost('POST'); } }, icon('gem', 18), 'Mejorar esta comunidad');
    const left = b.next ? b.next - b.count : 0;
    return [
      h('p', { class: 'hint' }, 'Quien tiene Premium puede mejorar hasta 2 comunidades. Cada nivel añade un estilo; nadie gana ventajas.'),
      h('div', { class: 'gboost-steps' }, ...b.tiers.flatMap((n, i) => [h('span', { class: `gstep${b.tier > i ? ' on' : ''}` }, String(i + 1), h('small', null, `${n} mejoras`)), i < b.tiers.length - 1 && h('span', { class: 'gline' }, h('i', { style: { width: b.tier > i ? '100%' : '0' } }))])),
      h('div', { class: 'gboost-perks' }, ...BOOST_PERKS.map((t, i) => h('div', { class: `gperk${b.tier > i ? ' on' : ''}` }, h('i', null, b.tier > i ? '✓' : String(i + 1)), t))),
      h('p', { class: 'hint' }, left ? `Lleva ${b.count}. ${left === 1 ? 'Falta 1' : `Faltan ${left}`} para el nivel ${b.tier + 1}.` : 'Está en el nivel máximo.'),
      action,
    ];
  }

  async function doBoost(method) {
    try {
      const res = await api(method, `/api/groups/${id}/boost`);
      group = res.group;
      paint();
      refreshGroups().catch(() => {});
      if (method === 'DELETE') toast('Quitaste tu mejora');
    } catch (err) {
      toast(err.message, true);
    }
  }

  // ---------- tablón del grupo: catálogo, lanzamientos, eventos o partidos, según la temática ----------
  const canEditBoard = () => hasPerm('catalog');
  // Tablón del grupo (si lo tiene): cabecera de bloque con la acción de añadir, y la lista debajo.
  function boardSection() {
    if (!board) return [];
    const canAdd = canEditBoard() && items.length < maxItems;
    if (!items.length && !canAdd) return [];
    return [
      infoLabel(board.board),
      optGroup(...[...items.map(boardItemRow), canAdd && optRow({ ic: 'plus', label: board.addLabel, onClick: () => openItemForm() })].filter(Boolean)),
      !items.length && h('p', { class: 'opts-note' }, board.empty),
    ].filter(Boolean);
  }

  function verifySection() {
    if (group.verified) return [];
    const pct = Math.min(100, Math.round((group.members / group.verifyAt) * 100));
    return [
      h('div', { class: 'bar g' }, h('i', { style: { width: `${pct}%` } })),
      h('p', { class: 'hint' }, `Al llegar a ${group.verifyAt} miembros, el grupo queda verificado y puede aparecer en Comunidades. Ahora sois ${group.members}.`),
    ];
  }

  const itemPic = (it, cls) => (it.image ? h('img', { class: cls, src: it.image, alt: '' }) : cls === 'bi-pic' && h('span', { class: cls }, icon('image', 24)));
  const boardItemRow = (it) => h('button', { class: 'opt bi', type: 'button', onClick: () => openItem(it.id) }, itemPic(it, 'bi-pic'),
    h('span', { class: 'tx' }, h('b', null, it.title), it.subtitle && h('small', { class: 'bi-sub' }, it.subtitle), it.detail && h('small', null, it.detail)), h('span', { class: 'chev', 'aria-hidden': 'true' }, icon('back', 18)));

  /** Lo que se ve al tocar algo del tablón: grande y con su botón; quien gestiona lo ordena, edita o borra ahí mismo. */
  function openItem(itemId) {
    const box = h('div', { class: 'opts-menu bi-sheet' });
    const line = (ic, label, run, { off = false, danger = false } = {}) => h('button', { class: `opt${danger ? ' danger' : ''}`, type: 'button', disabled: off, onClick: run }, icon(ic, 24), h('span', { class: 'lb' }, label));
    const paintItem = () => {
      const i = items.findIndex((x) => x.id === itemId);
      const it = items[i];
      if (!it) return close();
      box.replaceChildren(...[
        itemPic(it, 'bi-big'),
        h('div', { class: 'bi-text' }, h('h3', null, it.title), it.subtitle && h('p', { class: 'bi-sub' }, it.subtitle), it.detail && h('p', null, it.detail)),
        it.link && h('button', { class: 'btn primary block', type: 'button', onClick: () => openExternal(root, { url: it.link, label: it.title }) }, board.itemCta),
        canEditBoard() && optGroup(
          line('edit', 'Editar', () => { close(); openItemForm(it); }),
          items.length > 1 && line('up', 'Subir', () => moveItem(i, -1).then(paintItem), { off: i === 0 }),
          items.length > 1 && line('down', 'Bajar', () => moveItem(i, 1).then(paintItem), { off: i === items.length - 1 })),
        canEditBoard() && optGroup(line('trash', 'Borrar', () => { close(); deleteItem(it); }, { danger: true })),
      ].filter(Boolean));
    };
    const close = openSheet(root, board.board, box);
    paintItem();
  }

  async function moveItem(i, dir) {
    const j = i + dir;
    if (j < 0 || j >= items.length) return;
    const order = items.map((x) => x.id);
    [order[i], order[j]] = [order[j], order[i]];
    try {
      ({ items } = await api('POST', `/api/groups/${id}/items/reorder`, { order }));
      paint();
    } catch (err) {
      toast(err.message, true);
    }
  }

  function deleteItem(it) {
    confirmSheet(root, { title: `¿Borrar «${it.title}»?`, text: 'Se quita del tablón para todo el grupo.', action: 'Borrar', onYes: async () => { ({ items } = await api('DELETE', `/api/groups/${id}/items/${it.id}`)); paint(); } });
  }

  function openItemForm(it) {
    let photo = null; // elegida y sin subir: va después de guardar el resto
    const field = (label, el) => h('label', { class: 'opt field' }, h('span', { class: 'lb' }, label), el);
    const title = h('input', { maxlength: '60', placeholder: 'Obligatorio', value: it?.title ?? '', autocomplete: 'off' });
    const subtitle = h('input', { maxlength: '40', placeholder: board.subtitlePlaceholder, value: it?.subtitle ?? '', autocomplete: 'off' });
    const detail = h('textarea', { maxlength: '220', rows: '3', placeholder: 'Opcional' });
    detail.value = it?.detail ?? '';
    const link = h('input', { type: 'url', maxlength: '300', placeholder: 'Opcional', value: it?.link ?? '', autocomplete: 'off', autocapitalize: 'none' });
    const error = h('p', { class: 'error', role: 'alert', style: { margin: '12px 16px 0' } });
    const pic = h('button', { class: 'bform-pic', type: 'button', onClick: () => file.click() });
    const paintPic = () => {
      const src = photo ? URL.createObjectURL(photo) : it?.image;
      pic.replaceChildren(...(src ? [h('img', { src, alt: '' }), h('span', { class: 'gf-edit' }, icon('image', 18))] : [icon('image', 28), 'Añadir una foto']));
      pic.setAttribute('aria-label', src ? 'Cambiar la foto' : 'Añadir una foto');
    };
    const file = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', hidden: true, onChange: async () => {
      const f = file.files?.[0];
      file.value = '';
      if (!f) return;
      try { photo = (await openCropper(f, { aspect: 4 / 3, outW: 960, outH: 720, title: 'Ajusta la imagen' })) ?? photo; paintPic(); } catch (err) { toast(err.message, true); }
    } });
    const save = h('button', { class: 'txt-btn go', type: 'button', onClick: async () => {
      save.disabled = true;
      error.textContent = '';
      const draft = { title: title.value, subtitle: subtitle.value, detail: detail.value, link: link.value };
      try {
        ({ items } = it ? await api('PATCH', `/api/groups/${id}/items/${it.id}`, draft) : await api('POST', `/api/groups/${id}/items`, draft));
        it ??= items[items.length - 1]; // si la foto falla, al reintentar se edita la que ya existe
        if (photo) ({ items } = await upload('PUT', `/api/groups/${id}/items/${it.id}/image`, photo));
        paint();
        close();
        toast('Guardado en el tablón');
      } catch (err) { error.textContent = err.message; check(); }
    } }, it ? 'Listo' : 'Publicar');
    const check = () => { save.disabled = !title.value.trim(); };
    title.addEventListener('input', check);
    paintPic();
    check();
    const close = pageSheet(root, it ? 'Editar' : board.addLabel, save, h('div', { class: 'gm-form' }, pic, file, optGroup(field('Nombre', title), field(board.subtitleLabel, subtitle), field('Texto', detail), field('Enlace', link)), error));
  }

  // Cabecera de cada bloque de la ficha: el título a la izquierda y, si hace falta, una acción o un contador
  // a la derecha. Todos los bloques usan esta misma cabecera, sin iconos, en el mismo orden (ver paint).
  const infoLabel = (text, ...aside) => h('div', { class: 'section-label ginfo-label ginfo-label-row' }, h('span', null, text), ...aside);

  // Invitar: código, QR y enlace en una hoja (antes ocupaba el principio de la ficha para siempre).
  function openInvite() {
    const link = `${location.origin}/#/grupos/unirse/${group.code}`;
    const close = openSheet(root, 'Invitar al grupo', h('div', { class: 'qr-sheet' },
      h('div', { class: 'qr-card' }, groupIcon(group, 64), qrEl(link), h('b', { class: 'gi-code' }, group.code.replace(/^(.{4})(.{4})$/, '$1 $2'))),
      h('p', { class: 'hint' }, 'Entra quien escanee el QR, abra el enlace o escriba el código.'),
      h('div', { class: 'prof-actions' },
        h('button', { class: 'btn soft', type: 'button', onClick: () => copy(group.code, 'Código copiado') }, 'Copiar código'),
        h('button', { class: 'btn soft', type: 'button', onClick: () => copy(link, 'Enlace copiado') }, 'Copiar enlace')),
      isOwner() && h('button', { class: 'txt-btn', type: 'button', onClick: () => { close(); resetCode(); } }, 'Crear un código nuevo')));
  }

  // Personas, roles, insignias, color y bienvenida viven en group-manage.js.
  const manage = {
    root,
    base: `/api/groups/${id}`,
    data: () => ({ ...data, group, members, customBadges, roles, permissions }),
    can: (perm) => hasPerm(perm),
    isOwner: () => isOwner(),
    // Guarda lo que devuelva el servidor; `again` vuelve a pedirlo todo cuando la respuesta no trae a los miembros.
    apply: (r, again = false) => {
      group = r.group ?? group;
      members = r.members ?? members;
      roles = r.roles ?? roles;
      customBadges = r.customBadges ?? customBadges;
      paint();
      if (again) reload();
    },
    removed: (username) => { members = members.filter((m) => m.user.username !== username); group.members -= 1; paint(); },
  };

  const openTimer = () => pickOne(root, 'Mensajes temporales', timerOptions(), group.timer ?? 0, async (seconds) => {
    try { ({ group } = await api('PUT', `/api/groups/${id}/timer`, { seconds })); paint(); } catch (err) { toast(err.message, true); }
  }, 'Los mensajes nuevos desaparecerán para todo el grupo cuando pase ese tiempo. Los que tengan un hilo se quedan.');
  function settingsList() {
    const row = (ic, label, onClick, value) => optRow({ ic, label, value, onClick });
    const rows = [
      hasPerm('roles') && row('user', 'Roles', () => openRoles(manage), String(roles.length || '')),
      hasPerm('badges') && row('award', 'Insignias', () => openBadges(manage), String(customBadges.length || '')),
      hasPerm('messages') && row('clock', 'Mensajes temporales', openTimer, timerText(group.timer ?? 0)),
      hasPerm('fx') && row('image', 'Fondo del chat', () => openBackgroundPicker(root, { title: 'Fondo del grupo', base: `/api/groups/${id}`, canSet: true, onChanged: () => {} })),
      hasPerm('fx') && row('star', 'Bienvenida', () => openFxForm(manage)),
      isOwner() && row('boost', 'Promoción', openPromotionSheet, group.sponsored ? 'Activa' : ''),
      group.verified && isOwner() && optSwitch({ label: 'Aparecer en Comunidades', sub: 'Cualquiera podrá entrar sin código.', get: () => group.discoverable, set: () => toggleListed() }),
    ].filter(Boolean);
    return rows.length ? [infoLabel('Ajustes'), optGroup(...rows)] : [];
  }

  // Lo próximo que hay quedado; sin nada, no ocupa sitio.
  const nextUp = upcomingEvents(root, id, { onCount: (n) => { if (eventsLabel) eventsLabel.hidden = !n; } });
  const eventsLabel = infoLabel('Próximos eventos');
  eventsLabel.hidden = true;
  const eventsSection = () => [eventsLabel, nextUp.el];

  let allMembers = false;
  function membersList() {
    // Primero quien lo creó, después quien administra; el resto, en su orden de llegada.
    const rank = (m) => (m.role === 'owner' ? 0 : m.role === 'admin' ? 1 : 2);
    const sorted = [...members].sort((a, b) => rank(a) - rank(b));
    const shown = allMembers || sorted.length <= 10 ? sorted : sorted.slice(0, 8);
    return [
      infoLabel(`${members.length} ${members.length === 1 ? 'miembro' : 'miembros'}`),
      h('div', { class: 'opts gi-members' }, ...shown.map(memberRow),
        shown.length < sorted.length && h('button', { class: 'opt gi-all', type: 'button', onClick: () => { allMembers = true; paint(); } }, `Ver a todos (${sorted.length})`)),
    ];
  }

  function paint() {
    root.style.setProperty('--g', group.color);
    const act = (ic, label, onClick) => h('button', { type: 'button', onClick }, icon(ic, 24), label);
    body.replaceChildren(
      cover(group.cover),
      h('div', { class: 'gi-head' }, h('div', { class: 'ginfo-icon' }, groupIcon(group, 96)), h('h1', null, group.name, verifiedMark(group)),
        h('p', null, `Grupo de ${members.length} ${members.length === 1 ? 'persona' : 'personas'}`), group.description && h('p', { class: 'gi-desc' }, group.description)),
      h('div', { class: 'gi' },
        h('div', { class: 'gi-acts' },
          act('user-plus', 'Invitar', openInvite),
          act(group.muted ? 'bell-off' : 'bell', group.muted ? 'Silenciado' : 'Con avisos', toggleMuted),
          isOwner() && act('edit', 'Editar', editGroup)),
        ...eventsSection(),
        ...boardSection(),
        ...membersList(),
        ...settingsList(),
        infoLabel('Comunidad'),
        optGroup(
          !group.verified && optRow({ ic: 'check-circle', label: 'Verificación', value: `${group.members} de ${group.verifyAt}`, onClick: () => openSheet(root, 'Verificación', h('div', { class: 'gi-sheet' }, ...verifySection())) }),
          optRow({ ic: 'gem', label: 'Mejoras', value: group.boost.tier ? `Nivel ${group.boost.tier}` : '', onClick: () => { const close = openSheet(root, 'Mejoras', h('div', { class: 'gi-sheet' }, ...boostSection(() => close()))); } })),
        h('div', { class: 'opts-gap' }),
        optGroup(...[['logout', 'Salir del grupo', leave], ['flag', 'Denunciar el grupo', report], isOwner() && ['trash', 'Borrar el grupo para todos', remove]].filter(Boolean).map(([ic, label, run]) => h('button', { class: 'opt danger', type: 'button', onClick: run }, icon(ic, 24), h('span', { class: 'lb' }, label)))),
      ),
    );
  }

  async function reload() {
    try {
      const d = await api('GET', `/api/groups/${id}`);
      ({ group, members, customBadges, roles, board, items, maxItems } = d);
      myPerms = new Set(d.myPermissions ?? []);
      paint();
    } catch {}
  }

  async function toggleListed() {
    try {
      ({ group } = await api('PATCH', `/api/groups/${id}`, { discoverable: !group.discoverable }));
      paint();
      toast(group.discoverable ? 'Ahora aparece en Comunidades' : 'Ya no aparece en Comunidades');
    } catch (err) {
      toast(err.message, true);
    }
  }

  // Silenciar notificaciones de este grupo: sigues dentro, pero deja de avisar al teléfono con cada
  // mensaje nuevo (las menciones directas a ti sí avisan siempre, igual que @alguien en cualquier app).
  const toggleMuted = () => toggleMute(root, group.muted, async (on, hours) => { ({ group } = await api('PATCH', `/api/groups/${id}/mute`, { muted: on, hours })); paint(); });

  // ---------- promoción de pago (visibilidad): solo quien creó el grupo, modo prueba ----------
  async function openPromotionSheet() {
    let st;
    try {
      ({ promotion: st } = await api('GET', `/api/groups/${id}/promotion`));
    } catch (err) {
      toast(err.message, true);
      return;
    }
    const content = h('div');
    const activate = async (plan) => {
      try {
        ({ promotion: st } = await api('POST', `/api/groups/${id}/promotion/activate`, { plan }));
        paintSheet();
        group = { ...group, sponsored: st.active };
        toast('Promoción activada. El grupo ya aparece como "Patrocinado" en Comunidades.');
      } catch (err) {
        toast(err.message, true);
      }
    };
    function paintSheet() {
      content.replaceChildren(
        h('p', { class: 'hint', style: { margin: '4px 0 16px' } }, 'Aparece antes en Comunidades durante un tiempo, siempre marcado como "Patrocinado". Nunca infla los miembros reales del grupo.'),
        h('p', { class: 'prem-status' + (st.active ? '' : ' off'), style: { display: 'inline-flex' } }, st.active ? `Activa hasta el ${new Intl.DateTimeFormat('es', { day: 'numeric', month: 'long', year: 'numeric' }).format(st.until)}` : 'No activa'),
        h('div', { class: 'plan-grid', style: { 'margin-top': '14px' } }, ...st.plans.map((p) =>
          h('button', { class: 'plan-card', type: 'button', onClick: () => activate(p.id) },
            p.saveLabel && h('span', { class: 'plan-badge' }, p.saveLabel),
            h('b', null, p.label),
            h('span', { class: 'plan-price' }, p.price),
            h('small', null, st.testMode ? 'en modo prueba se activa gratis' : 'pago con Google Play')))),
      );
    }
    paintSheet();
    openSheet(root, 'Promoción del grupo', content);
  }

  function memberRow(m) {
    const u = m.user;
    const mine = u.username === store.me.username;
    const canAct = !mine && (hasPerm('kick') || hasPerm('roles') || hasPerm('badges')) && (m.role === 'member' || isOwner());
    const topRole = m.roles?.[0] ?? null;
    const tier = m.role === 'owner' ? 'owner' : m.role === 'admin' ? 'admin' : null;
    // El color automático (rol propio, o el dorado/naranja fijo de dueño/admin) es solo el valor
    // por defecto: si la persona ya eligió el suyo (m.nameColor), ese manda siempre.
    const autoColor = topRole?.color ?? (tier === 'owner' ? ROLE_COLORS.owner : tier === 'admin' ? ROLE_COLORS.admin : null);
    const nameColor = m.nameColor ?? autoColor;
    const extra = [...(m.roles ?? []).slice(tier ? 0 : 1).map((r) => h('span', { class: 'gi-dot', style: { '--c': r.color } }, r.name)), ...m.awards.map((a) => awardChip(a))];
    const tag = tier === 'owner' ? 'Creador' : tier === 'admin' ? 'Admin' : topRole?.name;
    const identity = [
      avatar(u, { size: 46, presence: true }),
      h('div', { class: 'body' },
        h('div', { class: 'name with-marks' }, ...nameWithMarks(h('span', m.nameColor || (!tier && topRole) ? { class: 'rc', style: { '--rc': nameColor } } : null, mine ? 'Tú' : u.name), u)),
        extra.length ? h('div', { class: 'gi-extra' }, ...extra) : h('div', { class: 'sub' }, `@${u.username}`)),
      tag && h('span', { class: 'gi-tag' }, tag),
    ];
    return h(
      'div',
      { class: 'row member' },
      // Para cualquiera (no solo quien administra): tocar a una persona abre su ficha, con "Reportar"
      // y "Bloquear" a mano — antes solo se podía desde dentro del chat, tocando su nombre en un mensaje.
      mine ? h('div', { class: 'member-id' }, ...identity) : h('button', { class: 'member-id', type: 'button', 'aria-label': `Ver ficha de ${u.name}`, onClick: () => openGroupMiniProfile(root, u.username, members) }, ...identity),
      mine && h('button', { class: 'mini-btn', type: 'button', 'aria-label': 'Elegir mi color', title: 'Elegir mi color', onClick: () => openMyColor(manage, autoColor) }, icon('palette', 20)),
      canAct && h('button', { class: 'mini-btn', type: 'button', 'aria-label': `Gestionar a ${u.name}`, onClick: () => openPerson(manage, u.username) }, icon('more', 20)),
    );
  }

  async function resetCode() {
    try {
      ({ group } = await api('POST', `/api/groups/${id}/code`));
      paint();
      toast('Código nuevo creado. El anterior ya no sirve.');
    } catch (err) {
      toast(err.message, true);
    }
  }

  function editGroup() {
    openGroupForm(root, group, { title: 'Editar grupo', action: 'Listo', onSave: async ({ iconBlob, coverBlob, ...patch }) => {
      ({ group } = await api('PATCH', `/api/groups/${id}`, patch));
      paint();
    } });
  }

  const report = () => openReport(root, { name: group.name }, null, () => {}, { kind: 'group', id });

  const goodbye = async (action, message) => {
    await action();
    await refreshGroups().catch(() => {});
    location.hash = '#/grupos';
    toast(message);
  };
  const leave = () => confirmSheet(root, { title: `¿Salir de ${group.name}?`, text: isOwner() && members.length > 1 ? 'Tu cargo pasará a la persona que lleva más tiempo en el grupo. Perderás las insignias que te dieron aquí.' : members.length === 1 ? 'Eres la única persona del grupo: al salir, el grupo se cierra.' : 'Podrás volver con un código de invitación. Perderás las insignias que te dieron aquí.', action: 'Salir del grupo', onYes: () => goodbye(() => api('POST', `/api/groups/${id}/leave`), `Saliste de ${group.name}`) });
  const remove = () => confirmSheet(root, { title: `¿Borrar ${group.name}?`, text: 'Se borran el grupo y todos sus mensajes para todas las personas. No se puede deshacer.', action: 'Borrar para todos', onYes: () => goodbye(() => api('DELETE', `/api/groups/${id}`), `${group.name} fue borrado`) });

  root.classList.add('group-view');
  // Sobre la portada solo está la flecha; al bajar, la barra toma fondo y el nombre, para que nada se lea por debajo.
  const bar = h('header', { class: 'top has-back float ginfo-top' }, h('a', { class: 'icon-btn ginfo-back', href: `#/grupo/${id}`, 'aria-label': 'Volver al chat del grupo' }, icon('back')), h('b', { class: 'ginfo-name', 'aria-hidden': 'true' }, group.name));
  root.addEventListener('scroll', () => bar.classList.toggle('solid', root.scrollTop > 230), { passive: true });
  root.append(bar, body);
  paint();

  const off = bus.on('group', (ev) => {
    if (ev.group !== Number(id)) return;
    if (ev.event === 'kicked' || ev.event === 'deleted') return void (location.hash = '#/grupos');
    if (RELOAD_EVENTS.includes(ev.event)) reload();
  });
  return off;
}

// ---------- comunidades destacadas ----------
export async function communitiesView(root) {
  const list = h('div', { class: 'dcards' });
  const search = h('input', { type: 'search', placeholder: 'Buscar comunidades', 'aria-label': 'Buscar comunidades', autocomplete: 'off' });
  root.append(h('header', { class: 'top has-back' }, h('a', { class: 'icon-btn', href: '#/grupos', 'aria-label': 'Volver a los grupos' }, icon('back')), h('h1', null, 'Comunidades')), h('div', { style: { padding: '12px 16px 8px' } }, h('div', { class: 'search-field' }, icon('search', 18), search)), list);
  let timer;
  async function load() {
    list.replaceChildren(h('p', { class: 'hint', style: { padding: '8px 4px' } }, 'Buscando…'));
    try {
      const { groups } = await api('GET', `/api/groups/discover${search.value.trim() ? `?q=${encodeURIComponent(search.value.trim())}` : ''}`);
      list.replaceChildren();
      if (!groups.length) {
        list.append(h('div', { class: 'empty' }, h('div', { class: 'art art-icon', 'aria-hidden': 'true' }, icon('group', 28)), h('h2', null, search.value ? 'Nada con ese nombre' : 'Aún no hay comunidades'), h('p', null, search.value ? 'Prueba con otra palabra.' : 'Cuando un grupo llegue a muchas personas y su dueño lo publique, saldrá aquí.')));
        return;
      }
      groups.forEach((g, i) => {
        const btn = h('button', { class: 'btn primary', type: 'button', disabled: g.full ? true : null, onClick: async () => {
          btn.disabled = true;
          try {
            const res = await api('POST', `/api/groups/discover/${g.id}/join`);
            await refreshGroups().catch(() => {});
            location.hash = `#/grupo/${res.group.id}`;
            toast(`Te uniste a ${g.name}`);
          } catch (err) {
            toast(err.message, true);
            btn.disabled = false;
          }
        } }, g.full ? 'Lleno' : 'Unirme');
        list.append(h('div', { class: `dcard${g.boostTier >= 2 ? ' hot' : ''}`, style: { '--g': g.color, 'animation-delay': `${i * 60}ms` } }, cover(g.cover), h('div', { class: 'dcard-body' }, groupIcon(g, 60), h('h3', null, g.name, verifiedMark(g)), g.description && h('p', null, g.description), h('div', { class: 'dcard-foot' }, h('span', { class: 'pill' }, `${g.members} personas`), sponsoredPill(g), btn))));
      });
    } catch (err) {
      list.replaceChildren(h('p', { class: 'error', role: 'alert', style: { padding: '8px 4px' } }, err.message));
    }
  }
  search.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(load, 300);
  });
  load();
  return () => clearTimeout(timer);
}

