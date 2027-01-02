// Pantalla: conversación 1 a 1 en tiempo real.
import { formatBar, rich } from './rich.js';
import { chatInfo } from './chat-info.js';
import { NetError, api, bus, getDecor, refreshChats, sendEvent, store, upload, gone } from './core.js';
import { insertAtCursor, reactionThumb, stickerButton, stickerEl, stickerOf, stickerPanel } from './decor.js';
import { voiceNoteEl, voiceNoteOf } from './voice-note.js';
import { voiceButton } from './voice-record.js';
import { customStickerEl, stickerBody } from './mystickers.js';
import { sharedPostEl } from './views-feed.js';
import { openSendTo } from './send-to.js';
import { messageSelect } from './msg-select.js';
import { openFind, openGallery, openMessages, openReminder, openSchedule, openScheduled } from './chat-tools.js';
import { pickPersonToSend, sharedUserEl } from './person-card.js';
import { openPlaceSend, placeEl } from './place-card.js';
import { sharedStoryEl, storyReplyEl } from './views-stories.js';
// Reenviar un mensaje (23-dic): mismas dos piezas ya probadas para compartir una publicación
// (hoja "Enviar a…" con chats y grupos) — ver openForward más abajo.
import { confirmSheet, openSheet } from './sheet.js';
import { openPetPanel, petSvg, playAction, streakChip, tierAt, TIERS } from './pet.js';
import { levelUpFx } from './fx.js';
import { openReport, setBlocked } from './safety.js';
import { pickOne } from './options.js';
import { toggleMute } from './mute.js';
import { openReactionSheet } from './reaction-list.js';
import { backgroundLayer, openBackgroundPicker } from './views-bg.js';
import { inCall, startCall } from './calls.js';
import { callEl } from './call-log.js';
import { draftOf, saveDraft } from './drafts.js';
import { onceEl, onceOf } from './once.js';
import { linkCardEl } from './link-card.js';
import { newCid, queueMessage, waitingFor } from './outbox.js';
import { takeShared } from './share-in.js';
import { deletedNote, metaLine, quoteBody, quoteEl, reactsEl } from './bubble.js';
import { messageSlide, olderLoader, stickToBottom } from './msg-motion.js';
import { avatar, dayLabel, h, icon, lastSeenText, nameWithMarks, sortConversation, toast, deletedLabel, timerOf, timerOptions, timerText, onlyEmoji } from './dom.js';
import { fileEl, fileHeaders, showProgress } from './file-msg.js';
import { canForwardBody, fileOf, isCard, isPlain, previewEl } from './msg-kinds.js';
import { messageHover, openErase, openMessageMenu, wireMessage } from './msg-menu.js';
import { attachButton, clipHeaders, openPhotoViewer, groupAlbums, photoBody, photoEl, photoHeaders, photoOf, wirePasteAndDrop } from './chat-photo.js';

// ---------- "reto rápido": «:ttt:id:» dentro del cuerpo apunta a una partida de 3 en raya (23-dic) ----------
export const TTT_RE = /^:ttt:(\d{1,9}):$/;


export async function chatView(root, username, { focusMessageId = null } = {}) {
  let other;
  let messages = []; // {id, mine, body, at, seen, pending?, failed?}
  const gameStates = new Map(); // id del reto -> último estado de la partida ({board, yourTurn, status, winner, yourMark})
  let more = false;
  let unreadSep = null; // { count, firstId } al abrir el chat: los mensajes de la otra persona que aún no había leído (26-dic)
  let link = null;
  let pet = null;
  let greeted = false;
  let blocked = false;
  let timer = 0; // mensajes temporales: segundos que duran los nuevos (0 = no vencen)
  let muted = false; // avisos de esta conversación silenciados (26-dic)
  let starred = new Set(); // ids de mis mensajes destacados aquí (26-dic)
  let closePanel = null;
  let typingTimer = null;
  let lastTypingSent = 0;
  let tempId = 0;
  let replyingTo = null; // mensaje al que se está respondiendo (barra encima del cuadro de escribir)
  let poppedReact = null; // id del mensaje cuya reacción acaba de cambiar (anima la pastilla una vez)
  let editingMessage = null; // mensaje propio que se está editando (24-dic): mismo cuadro de escribir,
  // el botón de enviar guarda el cambio en vez de mandar uno nuevo — nunca a la vez que "Responder".

  // 2-ene: cada conversación tiene su color, el del vínculo (data-bond, ver look.css): lo que os escribís va en su
  // degradado y cambia al crecer el vínculo. Recién llegados empieza ya con el suyo.
  const paintBondColor = () => {
    if (link && TIERS[link.tier]) { root.dataset.bond = String(link.tier); root.style.setProperty('--bond', TIERS[link.tier].color); }
    else { delete root.dataset.bond; root.style.removeProperty('--bond'); }
  };
  let data;
  try {
    data = await api('GET', `/api/chats/${encodeURIComponent(username)}/messages`);
  } catch (err) {
    if (!gone(err)) throw err;
    root.append(h('header', { class: 'top has-back' }, h('a', { class: 'icon-btn', href: '#/', 'aria-label': 'Volver' }, icon('back')), h('h1', null, 'Chat')), h('div', { class: 'empty' }, h('h2', null, 'No se pudo abrir el chat'), h('p', null, err.message)));
    return;
  }
  other = data.user;
  messages = data.messages;
  more = data.more;
  unreadSep = data.unread?.count > 0 ? data.unread : null;
  link = data.link;
  paintBondColor(); // lo tuyo sale ya con su color
  blocked = !!data.blocked;
  muted = !!data.muted;
  timer = data.timer ?? 0;
  starred = new Set(data.starred ?? []);
  // Solicitud de mensaje (24-dic, pedido directo): si `other` tiene activado "requests" o
  // "follows_only" en su Privacidad y no la seguía/seguías cuando escribió (o le escribiste), la
  // conversación queda pendiente de aceptar antes de tratarse como un chat normal.
  let request = data.request; // { pendingFromThem, pendingFromMe } | null
  store.openChat = other.username;

  // ---------- estructura ----------
  // Cabecera (rediseño 29-nov): antes nivel, racha y mascota iban en fila junto a los botones y, en un
  // móvil normal, se comían el nombre ("V.") y tapaban el estado. Ahora nivel y racha van en la línea
  // pequeña bajo el nombre ("En línea · Nv 3 · 🔥4") y a la derecha solo queda la mascota.
  const statusEl = h('span', { class: 'st' });
  const headWho = h('button', { class: 'who', type: 'button', 'aria-label': `Información de ${other.name}`, onClick: () => info.toggle() });
  const paintHead = () => {
    statusEl.className = `st${other.online ? ' on' : ''}${typingTimer ? ' typing-now' : ''}`;
    // Sin «En línea» ni última vez que contar, el usuario debajo del nombre, como en Instagram: la cabecera
    // siempre dice con quién hablas y no cambia de alto.
    statusEl.textContent = typingTimer ? 'Escribiendo…' : lastSeenText(other) || `@${other.username}`;
    headWho.replaceChildren(avatar(other, { size: 40, presence: true }), h('div', { class: 't' }, h('b', { class: 'with-marks', role: 'heading', 'aria-level': '1' }, ...nameWithMarks(other.name, other), streakChip(link), timer > 0 && h('span', { class: 'timer-mark', title: `Mensajes temporales: ${timerText(timer)}`, role: 'img', 'aria-label': `Mensajes temporales: ${timerText(timer)}` }, icon('clock', 16))), statusEl));
  };

  // Mensajes fijados (23-dic): mismo mecanismo ya probado en los grupos (ver views-groups.js), aquí sin
  // roles — cualquiera de las dos personas puede fijar o quitar.
  // 24-dic, auditoría propia: el botón vivía en la cabecera como un icono propio, pero con el botón
  // de la mascota (vínculo) ya ahí, la cabecera del chat 1 a 1 tenía 5 elementos de ancho fijo (igual
  // que el bug ya encontrado y arreglado en la cabecera del chat de grupo el mismo día) y el nombre
  // quedaba cortado a ~50px de ancho real — menos de 6 letras — en cualquier conversación, con
  // cualquier nombre, a 320px. Medido con getBoundingClientRect, no solo a ojo: `.who` (avatar+nombre)
  // medía 100px de ancho total contra 320px de cabecera, con 200px ya repartidos entre 5 botones
  // fijos de 40px. Arreglado con el mismo patrón ya aplicado al grupo: este botón pasa al menú "Más
  // opciones" (nunca tuvo entrada propia ahí hasta ahora), liberando un hueco entero de 40px+gap.
  const pinCount = () => messages.filter((m) => m.pinned).length;
  const openBond = () => { closePanel?.(); closePanel = openPetPanel(root, other.username, pet, (next) => { pet = next; paintLink(); }, (action) => playAction(list.querySelector('.chat-bond .pet'), action)); };
  /** Principio de la conversación: con quién hablas y, si ya habéis hablado, la mascota y la racha que compartís. */
  const introEl = () => h('div', { class: 'chat-intro' },
    avatar(other, { size: 96, framed: true }),
    h('h2', { class: 'with-marks' }, ...nameWithMarks(other.name, other)),
    h('p', null, `@${other.username}`),
    h('a', { class: 'btn', href: `#/u/${encodeURIComponent(other.username)}` }, 'Ver perfil'),
    // Antes del primer mensaje todavía no hay mascota: una línea dice que este chat tendrá su color.
    !messages.length && !blocked && h('p', { class: 'bond-first', 'data-bond': '0' }, h('i', { 'aria-hidden': 'true' }), 'Cuando os escribáis, este chat tendrá su color'),
    pet && link && h('button', { class: 'chat-bond', type: 'button', onClick: openBond },
      petSvg(pet, link.tier, 64),
      // 2-ene: explica el color de los mensajes (ver look.css), que si no parece un tema elegido al azar. El punto es
      // el mismo color que llevan vuestros mensajes.
      h('span', null, h('b', null, `${pet.name}, vuestra mascota`), h('small', { class: 'bond-line' },
        h('i', { class: 'bond-dot', style: { background: 'var(--bub-c)' }, 'aria-hidden': 'true' }),
        link.tier > 0 ? `${TIERS[link.tier].name} hablando. Vuestro color es ${TIERS[link.tier].hue}` : 'Vuestro color es brasa. A la semana, mar')),
      h('span', { class: 'chev', 'aria-hidden': 'true' }, icon('back', 18))));
  const paintLink = () => {
    paintHead(); // 2-ene: la racha también va en la cabecera, junto al nombre, como en la lista de chats
    // el color del vínculo tiñe lo que envías (ver look.css); mientras es nuevo (grado 0), sin color
    paintBondColor();
    const old = list.querySelector('.chat-intro');
    if (!old) return;
    const before = list.scrollHeight;
    old.replaceWith(introEl());
    list.scrollTop += list.scrollHeight - before; // la mascota llega después: que no empuje hacia abajo lo que se está leyendo
  };

  async function loadPet() {
    try {
      ({ pet } = await api('GET', `/api/chats/${encodeURIComponent(other.username)}/pet`));
    } catch {
      pet = null; // todavía no hay conversación
    }
    paintLink();
    if (pet && !greeted) {
      greeted = true;
      setTimeout(() => playAction(list.querySelector('.chat-bond .pet'), 'wave'), 600);
    }
  }

  let bg = null;
  const bgSlot = h('div');
  const paintBg = () => { const layer = backgroundLayer(bg); bgSlot.replaceChildren(...(layer ? [layer] : [])); };
  async function loadBg() {
    try {
      const r = await api('GET', `/api/chats/${encodeURIComponent(other.username)}/background`);
      bg = r.background;
      paintBg();
    } catch {}
  }

  const list = h('div', { class: 'messages', role: 'log', 'aria-label': `Conversación con ${other.name}` });
  const bottom = stickToBottom(list); // sigue el final y da el botón de bajar, con los mensajes nuevos
  const input = h('textarea', { id: 'msg', rows: '1', maxlength: '2000', placeholder: 'Mensaje', 'aria-label': 'Escribe un mensaje', enterkeyhint: 'send' });
  const sendBtn = h('button', { class: 'send', type: 'button', 'aria-label': 'Enviar', disabled: true }, icon('send', 22));

  let stickers = [];
  getDecor().then((d) => { stickers = d.stickers; paint(); }).catch(() => {});
  const composerEl = h('div', { class: 'composer dm' });
  const replyBar = h('div', { class: 'reply-bar', hidden: true });
  // 24-dic: editar un mensaje ya enviado — mismo cuadro de escribir que responder/escribir normal,
  // la barra de arriba avisa de que se está editando en vez de escribiendo uno nuevo (igual de
  // visible que "Respondiendo a…", nunca un modal aparte).
  const editBar = h('div', { class: 'reply-bar', hidden: true });
  // Barra de fijado (23-dic, pedido directo tras construir "fijar mensaje": "que la gente pueda ver
  // que escribieron" sin tener que abrir la lista) — el más reciente fijado, siempre visible debajo
  // de la cabecera, como en Telegram/WhatsApp. Tocarla va al mensaje; un aparte quita el fijado.
  let pins = [];
  const pinBanner = h('div', { class: 'pin-banner', hidden: true });
  function paintPinBanner() {
    const top = pins[0];
    pinBanner.hidden = !top;
    if (!top) { pinBanner.replaceChildren(); return; }
    pinBanner.replaceChildren(
      h('button', { class: 'pin-banner-body', type: 'button', onClick: () => jumpTo(top.id) },
        icon('pin', 16),
        h('div', { class: 't' }, h('b', null, top.mine ? 'Tú' : other.name), h('span', null, ...previewEl(top.body))),
        pins.length > 1 && h('span', { class: 'n' }, `+${pins.length - 1}`),
      ),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Quitar de fijados', onClick: async () => {
        try {
          await api('DELETE', `/api/chats/${encodeURIComponent(other.username)}/messages/${top.id}/pin`);
          const own = messages.find((x) => x.id === top.id);
          if (own) own.pinned = false;
          pins = pins.filter((p) => p.id !== top.id);
          paintPinBanner();
          paint();
        } catch (err) {
          toast(err.message, true);
        }
      } }, icon('close', 16)),
    );
  }
  async function loadPins() {
    try {
      const d = await api('GET', `/api/chats/${encodeURIComponent(other.username)}/pins`);
      pins = d.pins;
    } catch {
      pins = [];
    }
    paintPinBanner();
  }
  const micBtn = voiceButton(() => composerEl, sendVoiceBlob);
  const format = formatBar(input);
  function paintComposer() {
    composerEl.classList.toggle('blocked', blocked);
    composerEl.replaceChildren(
      ...(blocked
        ? [h('p', { class: 'blocked-note' }, `Has bloqueado a ${other.name}.`), h('button', { class: 'btn line', type: 'button', onClick: toggleBlock }, 'Desbloquear')]
        : [format, attachButton(root, { extra: [['map-pin', 'Ubicación', () => openPlaceSend(root, sendCard)], ['user', 'Perfil', () => pickPersonToSend(root, sendCard)], ['grid', '3 en raya', challengeToGame]], onSend: sendPhotos, onFile: sendFile }), h('div', { class: 'cfield' }, input, stickerButton(composerEl, (st) => sendSticker(st), { onEmoji: (e) => insertAtCursor(input, e) })), micBtn, sendBtn]),
    );
  }
  paintComposer();
  // Desde la cámara de una fila de Chats (como en TikTok): se abre la cámara al entrar. Si el
  // navegador ya no cuenta el toque (algunos lo piden para abrir la cámara), se abre la bandeja de «+».
  try {
    const want = JSON.parse(sessionStorage.getItem('openCamera') || 'null');
    sessionStorage.removeItem('openCamera');
    const plus = !blocked && want?.u === other.username && Date.now() - want.at < 15_000 && composerEl.querySelector('.plus-btn');
    if (plus) { if (navigator.userActivation && !navigator.userActivation.isActive) plus.click(); else plus.openCamera?.(); }
  } catch {}
  wirePasteAndDrop(input, root, (shots, caption, once) => sendPhotos(shots, caption, once), () => !blocked, sendFile);

  // Barra de solicitud de mensaje: se ve ARRIBA del cuadro de escribir, no en lugar de él — responder
  // directo también acepta la solicitud (como en Instagram), sin obligar a tocar "Aceptar" primero.
  const requestBar = h('div', { class: 'request-bar', hidden: true });
  async function respondRequest(accept) {
    try {
      await api('POST', `/api/chats/${encodeURIComponent(other.username)}/requests/${accept ? 'accept' : 'decline'}`);
      request = accept ? null : { pendingFromThem: false, pendingFromMe: false };
      paintRequestBar();
      refreshChats().catch(() => {});
      if (!accept) { location.hash = '#/'; }
    } catch (err) {
      toast(err.message, true);
    }
  }
  function paintRequestBar() {
    requestBar.hidden = !request || (!request.pendingFromThem && !request.pendingFromMe);
    if (requestBar.hidden) { requestBar.replaceChildren(); return; }
    if (request.pendingFromThem) {
      requestBar.replaceChildren(
        h('div', { class: 't' }, h('b', null, `${other.name} quiere escribirte`), h('span', null, 'Esto es una solicitud de mensaje — todavía no se sigue con quien la manda.')),
        h('div', { class: 'actions' },
          h('button', { class: 'btn line', type: 'button', onClick: () => respondRequest(false) }, 'Rechazar'),
          h('button', { class: 'btn primary', type: 'button', onClick: () => respondRequest(true) }, 'Aceptar')),
      );
    } else {
      requestBar.replaceChildren(h('div', { class: 't' }, h('b', null, 'Solicitud de mensaje enviada'), h('span', null, `Verás esta conversación como un chat normal en cuanto ${other.name} la acepte.`)));
    }
  }
  paintRequestBar();

  // 2-ene, tarde: la primera vez que abres el chat después de que el vínculo suba de grado, un aviso breve con el color
  // nuevo. Solo una vez por grado y solo en este aparato; no hay aviso por lo contrario, porque el color no baja nunca.
  const newsEl = (() => {
    if (!link || !TIERS[link.tier]) return null;
    const key = `bond-seen:${other.username}`;
    let seen = null;
    try { seen = localStorage.getItem(key); localStorage.setItem(key, String(link.tier)); } catch {}
    if (seen == null || !(link.tier > Number(seen))) return null;
    const el = h('button', { class: 'bond-news', type: 'button', role: 'status', 'data-bond': link.tier, onClick: () => { el.remove(); if (pet) openBond(); } },
      h('i', { 'aria-hidden': 'true' }), h('span', null, h('b', null, `${TIERS[link.tier].name} hablando:`), ` vuestro color, ${TIERS[link.tier].hue}`));
    setTimeout(() => el.classList.add('out'), 5200);
    setTimeout(() => el.remove(), 5600);
    return el;
  })();

  root.classList.add('fixed');
  root.append(
    bgSlot,
    h('header', { class: 'chat-head dm' }, h('a', { class: 'icon-btn', href: '#/', 'aria-label': 'Volver a los chats' }, icon('back')), headWho, !blocked && h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Videollamada', onClick: () => callOther(true) }, icon('video', 24)), !blocked && h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Llamada de voz', onClick: () => callOther(false) }, icon('phone', 22)), h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Información del chat', onClick: () => info.toggle() }, icon('info', 24))),
    pinBanner,
    newsEl,
    list,
    bottom.el,
    requestBar,
    replyBar,
    editBar,
    composerEl,
  );

  // ---------- información del chat ----------
  const info = chatInfo(root, other,
    () => ({ muted, blocked, pins: pinCount(), timer: timer ? timerText(timer) : '', pet, streak: link?.streak ?? 0, tier: link?.tier ?? 0 }),
    {
      find: () => openSearch(),
      mute: () => changeMute(),
      background: () => openBackgroundPicker(root, { title: 'Fondo del chat', base: `/api/chats/${encodeURIComponent(other.username)}`, canSet: !blocked, onChanged: (next) => { bg = next; paintBg(); } }),
      gallery: () => openGallery(root, { path: `/api/chats/${encodeURIComponent(other.username)}/images`, who: whoOf, go: goTo }),
      pins: () => openPins(),
      starred: () => openStarred(),
      scheduled: () => openScheduledList(),
      timer: () => openTimer(),
      pet: () => openBond(),
      clear: () => clearChat(),
      report: () => openReport(root, other),
      block: () => toggleBlock(),
    });
  root.append(info.el);

  function callOther(video) {
    if (inCall()) { toast('Ya tienes una llamada en curso', true); return; }
    startCall(other, video);
  }

  async function toggleBlock() {
    try {
      blocked = await setBlocked(other, !blocked);
      toast(blocked ? `Has bloqueado a ${other.name}` : `Has desbloqueado a ${other.name}`);
      paintComposer();
      info.refresh();
    } catch (err) {
      toast(err.message, true);
    }
  }

  // ---------- responder y reaccionar (como WhatsApp/Instagram, a nuestro modo) ----------
  // Mantener pulsado (móvil) o clic derecho / botones al pasar el ratón (ordenador) abre el menú del
  // mensaje: reacciones rápidas arriba y, debajo, Responder · Copiar · Denunciar. En móvil, además,
  // deslizar la burbuja hacia la derecha responde, y doble toque pone ❤️.
  const canForward = (m) => canForwardBody(m.body);
  const isPlainText = (m) => isPlain(m.body);
  const canAct = (m) => typeof m.id === 'number' && !m.pending && !m.failed;

  // Reenviar un mensaje (23-dic, "conectar lo que existe"): mismo alcance ya fijado para "Copiar"
  // (solo texto de verdad — nunca el token crudo de un sticker/encuesta/nota de voz/reto/publicación
  // u historia compartida, cuyo acceso depende de quién era el destinatario original) — reutiliza la
  // misma hoja "Enviar a…" y el mismo patrón fila+botón ya probados para compartir una publicación.
  const openForward = (m) => openSendTo(root, 'Reenviar a…', m.body);

  function startReply(m) {
    if (blocked || !canAct(m)) return;
    cancelEdit();
    replyingTo = m;
    paintReplyBar();
    input.focus();
  }

  // Como en WhatsApp: mientras se edita, el botón de enviar cambia a una marca de verificación —
  // así queda claro de un vistazo que ese toque guarda el cambio, no manda un mensaje nuevo.
  function paintSendIcon() {
    sendBtn.replaceChildren(icon(editingMessage ? 'check' : 'send', 22));
    sendBtn.setAttribute('aria-label', editingMessage ? 'Guardar edición' : 'Enviar');
  }
  function startEdit(m) {
    if (blocked || !m.mine || !isPlainText(m)) return;
    replyingTo = null;
    paintReplyBar();
    editingMessage = m;
    input.value = m.body;
    autoGrow();
    paintEditBar();
    paintSendIcon();
    input.focus();
  }
  // Borrar un mensaje (26-dic): "para mí" lo oculta solo de mi lado; "para todos" solo si lo escribí yo.
  /** Eliminar uno o varios. Para todos, solo si son todos tuyos. */
  function openDelete(which, onDone = () => {}) {
    const ms = [which].flat();
    const mine = ms.every((m) => m.mine);
    openErase(root, { count: ms.length, all: mine,
      note: mine ? 'Para todos: en su lugar se verá «Mensaje eliminado».' : `Solo desaparece de tu lado: ${other.name} lo seguirá viendo.`,
      erase: async (scope) => {
        let ok = true;
        try {
          for (const m of ms) {
            await api('DELETE', `/api/chats/${encodeURIComponent(other.username)}/messages/${m.id}?scope=${scope}`);
            const i = messages.findIndex((x) => x.id === m.id);
            if (i >= 0 && scope === 'me') messages.splice(i, 1);
            else if (i >= 0) messages[i] = { ...messages[i], body: '', deleted: true, reactions: [], pinned: false, edited: false, replyTo: null };
          }
          if (ms.some((m) => m.pinned)) loadPins();
          onDone();
        } catch (err) { ok = false; toast(err.message, true); }
        paint();
        return ok;
      } });
  }
  function cancelEdit() {
    if (!editingMessage) return;
    editingMessage = null;
    input.value = draftOf(draftId);
    autoGrow();
    paintEditBar();
    paintSendIcon();
  }
  function paintEditBar() {
    editBar.hidden = !editingMessage;
    if (!editingMessage) { editBar.replaceChildren(); return; }
    editBar.replaceChildren(
      icon('edit', 20),
      h('div', { class: 'rb-t' }, h('b', null, 'Editando mensaje')),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Cancelar edición', onClick: () => { cancelEdit(); input.focus(); } }, icon('close', 18)),
    );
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
      const { message } = await api('PATCH', `/api/chats/${encodeURIComponent(other.username)}/messages/${m.id}`, { body: newBody });
      const i = messages.findIndex((x) => x.id === m.id);
      if (i >= 0) messages[i] = { ...messages[i], ...message };
      paint();
    } catch (err) {
      toast(err.message, true);
    }
  }
  function takeReply() {
    const r = replyingTo ? { id: replyingTo.id, mine: replyingTo.mine, body: replyingTo.body } : null;
    replyingTo = null;
    paintReplyBar();
    return r;
  }
  function paintReplyBar() {
    replyBar.hidden = !replyingTo;
    if (!replyingTo) { replyBar.replaceChildren(); return; }
    replyBar.replaceChildren(
      icon('reply', 20),
      h('div', { class: 'rb-t' }, ...quoteBody(replyingTo.mine ? 'Respondiéndote a ti' : `Respondiendo a ${other.name}`, replyingTo.body)),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Cancelar respuesta', onClick: () => { replyingTo = null; paintReplyBar(); input.focus(); } }, icon('close', 18)),
    );
  }

  // ---------- mensajes programados: mantener pulsado "enviar" abre la hoja (como en apps grandes) ----------
  function openScheduleSheet() {
    const body = input.value.trim();
    if (!body) return toast('Escribe algo primero', true);
    openSchedule(root, async (sendAt) => {
      await api('POST', `/api/chats/${encodeURIComponent(other.username)}/schedule`, { body, sendAt });
      input.value = '';
      autoGrow();
    });
  }

  const openScheduledList = () => openScheduled(root, {
    load: async () => (await api('GET', `/api/chats/${encodeURIComponent(other.username)}/schedule`)).scheduled,
    drop: (sid) => api('DELETE', `/api/chats/${encodeURIComponent(other.username)}/schedule/${sid}`),
  });

  const whoOf = (m) => ({ user: m.mine ? store.me : other, name: m.mine ? 'Tú' : other.name });
  const goTo = (m) => { info.hidePage(); jumpTo(m.id); };
  const openPins = () => openMessages(root, {
    title: 'Mensajes fijados', art: 'pin', none: ['Nada fijado', 'Mantén pulsado un mensaje y elige Fijar para tenerlo siempre a mano.'], who: whoOf, go: goTo,
    load: async () => { await loadPins(); return pins; },
    removeLabel: 'Quitar de fijados',
    remove: async (m) => {
      await api('DELETE', `/api/chats/${encodeURIComponent(other.username)}/messages/${m.id}/pin`);
      const own = messages.find((x) => x.id === m.id);
      if (own) { own.pinned = false; paint(); }
      await loadPins();
    },
  });

  async function jumpTo(id) {
    // Si es más antiguo que lo cargado, se piden páginas anteriores (como mucho 20).
    for (let i = 0; i < 20 && !list.querySelector(`.msg[data-id="${id}"]`) && more; i += 1) await older.load();
    const el = list.querySelector(`.msg[data-id="${id}"]`);
    if (!el) { toast('Ese mensaje ya no está disponible', true); return; }
    el.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    el.classList.remove('flash');
    void el.offsetWidth;
    el.classList.add('flash');
    setTimeout(() => el.classList.remove('flash'), 1400);
  }

  /** Cambia (o quita) mi reacción a un mensaje: se ve al momento y se confirma con el servidor. */
  async function react(m, emoji) {
    if (blocked || !canAct(m)) return;
    const before = m.reactions ?? [];
    const myPrev = before.find((r) => r.mine)?.emoji ?? null;
    const next = before.map((r) => (r.mine ? { ...r, count: r.count - 1, mine: false } : { ...r })).filter((r) => r.count > 0);
    const target = emoji === myPrev ? null : emoji;
    if (target) {
      const e = next.find((r) => r.emoji === target);
      if (e) { e.count++; e.mine = true; } else next.push({ emoji: target, count: 1, mine: true });
    }
    m.reactions = next;
    poppedReact = m.id;
    paint();
    try {
      const r = await api('POST', `/api/chats/${encodeURIComponent(other.username)}/messages/${m.id}/react`, { emoji: target });
      m.reactions = r.reactions;
    } catch (err) {
      m.reactions = before;
      toast(err.message, true);
    }
    poppedReact = null;
    paint();
  }

  /** El «+» del menú de reacciones: cualquier sticker del catálogo o propio. */
  async function openStickerReactPicker(m) {
    try {
      const { stickers: catalog } = await getDecor();
      const close = openSheet(root, 'Reaccionar', stickerPanel(catalog, store.me?.tier ?? 0, (st) => { close(); react(m, st.custom ? `:cs:${st.token}:` : `:stk:${st.id}:`); }));
    } catch (err) { toast(err.message, true); }
  }

  function openMsgMenu(m, el) {
    if (!canAct(m)) return;
    const togglePin = async () => {
      try {
        await api(m.pinned ? 'DELETE' : 'POST', `/api/chats/${encodeURIComponent(other.username)}/messages/${m.id}/pin`);
        m.pinned = !m.pinned;
        paint();
        loadPins();
        toast(m.pinned ? 'Mensaje fijado' : 'Mensaje desfijado');
      } catch (err) {
        toast(err.message, true);
      }
    };
    openMessageMenu(root, el, {
      mine: m.mine,
      react: blocked ? null : { current: (m.reactions ?? []).find((r) => r.mine)?.emoji, pick: (e) => react(m, e), more: () => openStickerReactPicker(m) },
      actions: [
        !blocked && { ic: 'reply', label: 'Responder', top: true, run: () => startReply(m) },
        isPlainText(m) && navigator.clipboard && { ic: 'copy', label: 'Copiar', top: true, run: () => navigator.clipboard.writeText(m.body).then(() => toast('Mensaje copiado'), () => toast('No se pudo copiar', true)) },
        canForward(m) && { ic: 'share', label: 'Reenviar', top: true, run: () => openForward(m) },
        canForward(m) && { ic: 'star', label: starred.has(m.id) ? 'Quitar de destacados' : 'Destacar', run: () => toggleStar(m) },
        { ic: 'clock', label: 'Recordármelo', run: () => openReminder(root, 'chat', m) },
        !blocked && { ic: 'pin', label: m.pinned ? 'Quitar de fijados' : 'Fijar', run: togglePin },
        m.mine && isPlainText(m) && !blocked && { ic: 'edit', label: 'Editar', run: () => startEdit(m) },
        { ic: 'check-circle', label: 'Seleccionar', run: () => select(m) },
        !m.mine && { ic: 'flag', label: 'Denunciar', run: () => openReport(root, other, m), danger: true },
        { ic: 'trash', label: 'Eliminar', run: () => openDelete(m), danger: true },
      ],
    });
  }

  const wireMsg = (el, m) => wireMessage(el, { menu: () => openMsgMenu(m, el), canReply: () => !blocked, reply: () => startReply(m), love: () => { if (!(m.reactions ?? []).some((r) => r.mine && r.emoji === '❤️')) react(m, '❤️'); } });

  // ---------- pintar mensajes ----------
  // ---------- "reto rápido" (3 en raya), jugable dentro de la propia burbuja del chat ----------
  async function loadGame(id) {
    try {
      const d = await api('GET', `/api/chats/${encodeURIComponent(other.username)}/games/${id}`);
      gameStates.set(id, d.game);
    } catch {
      gameStates.set(id, null); // "ya no existe" (ej. bloqueo entre medias)
    }
    paint();
  }
  async function moveGame(id, cell) {
    const prev = gameStates.get(id);
    if (!prev || !prev.yourTurn || prev.status !== 'playing' || prev.board[cell] !== '-') return;
    try {
      const d = await api('POST', `/api/chats/${encodeURIComponent(other.username)}/games/${id}/move`, { cell });
      gameStates.set(id, d.game);
      paint();
    } catch (err) {
      toast(err.message, true);
    }
  }
  function tttStatusText(g) {
    if (g.status === 'won') return g.winner === 'you' ? 'Ganaste' : 'Perdiste';
    if (g.status === 'draw') return 'Empate';
    return g.yourTurn ? 'Tu turno' : `Turno de ${other.name}`;
  }
  function tttCardEl(body) {
    const mm = TTT_RE.exec(body ?? '');
    if (!mm) return null;
    const id = Number(mm[1]);
    const g = gameStates.get(id);
    if (g === undefined) { loadGame(id); return h('div', { class: 'ttt-card loading', 'aria-label': '3 en raya' }, icon('grid', 18), 'Cargando el reto…'); }
    if (!g) return h('div', { class: 'ttt-card gone', 'aria-label': '3 en raya' }, icon('grid', 18), 'Esta partida ya no está disponible');
    const done = g.status !== 'playing';
    return h(
      'div',
      { class: `ttt-card${done ? ' done' : ''}`, 'aria-label': `3 en raya — ${tttStatusText(g)}` },
      h('div', { class: 'ttt-head' }, icon('grid', 16), h('b', null, '3 en raya'), h('span', { class: `ttt-status${g.status === 'won' ? (g.winner === 'you' ? ' win' : ' lose') : ''}` }, tttStatusText(g))),
      h(
        'div',
        { class: 'ttt-board', role: g.status === 'playing' ? 'group' : undefined, 'aria-label': g.status === 'playing' ? 'Tablero' : undefined },
        ...g.board.map((v, i) => h(
          'button',
          { class: `ttt-cell${v === 'X' ? ' x' : v === 'O' ? ' o' : ''}`, type: 'button', disabled: !g.yourTurn || v !== '-' || done, 'aria-label': v === '-' ? `Casilla ${i + 1}, vacía` : `Casilla ${i + 1}: ${v}`, onClick: (e) => { e.stopPropagation(); moveGame(id, i); } },
          v !== '-' ? v : '',
        )),
      ),
    );
  }

  const openSearch = () => openFind(root, { path: `/api/chats/${encodeURIComponent(other.username)}/search`, who: whoOf, go: goTo });
  // Quién reaccionó a un mensaje y con qué emoji (26-dic): hoja compartida con los grupos.
  const openReactionList = (m) => openReactionSheet(root, () => api('GET', `/api/chats/${encodeURIComponent(other.username)}/messages/${m.id}/reactions`), stickers);

  // Destacar o quitar de destacados un mensaje de texto (26-dic). Solo lo ve quien lo destaca.
  async function toggleStar(m) {
    const on = !starred.has(m.id);
    try {
      await api('PUT', `/api/chats/${encodeURIComponent(other.username)}/messages/${m.id}/star`, { on });
      if (on) starred.add(m.id);
      else starred.delete(m.id);
      toast(on ? 'Mensaje destacado' : 'Quitado de destacados');
    } catch (err) {
      toast(err.message, true);
    }
  }
  const openStarred = () => openMessages(root, {
    title: 'Mensajes destacados', art: 'star', none: ['Nada destacado', 'Mantén pulsado un mensaje y elige Destacar. Solo lo ves tú.'], who: whoOf, go: goTo,
    load: async () => (await api('GET', `/api/chats/${encodeURIComponent(other.username)}/starred`)).messages,
    removeLabel: 'Quitar de destacados',
    remove: async (m) => { await api('PUT', `/api/chats/${encodeURIComponent(other.username)}/messages/${m.id}/star`, { on: false }); starred.delete(m.id); },
  });
  const openTimer = () => pickOne(root, 'Mensajes temporales', timerOptions(), timer, async (seconds) => {
    try { await api('PUT', `/api/chats/${encodeURIComponent(other.username)}/timer`, { seconds }); } catch (err) { toast(err.message, true); }
  }, 'Los mensajes que enviéis a partir de ahora desaparecerán para los dos cuando pase ese tiempo.');
  const select = messageSelect({ root, list, find: (id) => messages.find((m) => m.id === id), actions: [
    { ic: 'share', label: 'Reenviar', can: (ms) => ms.every(canForward), run: (ms, stop) => openSendTo(root, 'Reenviar a…', ms.map((m) => m.body), { onSent: stop }) },
    { ic: 'copy', label: 'Copiar', can: (ms) => ms.some(isPlainText), run: (ms, stop) => navigator.clipboard.writeText(ms.filter(isPlainText).map((m) => m.body).join('\n')).then(() => { toast('Copiado'); stop(); }, () => toast('No se pudo copiar', true)) },
    { ic: 'trash', label: 'Eliminar', danger: true, run: (ms, stop) => openDelete(ms, stop) },
  ] });
  const changeMute = () => toggleMute(root, muted, async (on, hours) => { muted = (await api('PUT', `/api/chats/${encodeURIComponent(other.username)}/mute`, { on, hours })).muted; info.refresh(); });
  // Vaciar el chat solo de mi lado (26-dic): los mensajes se ocultan para mí; la otra persona conserva los suyos.
  function clearChat() {
    confirmSheet(root, {
      title: '¿Vaciar el chat?',
      text: 'Los mensajes desaparecen solo de tu lado. La otra persona conserva los suyos.',
      action: 'Vaciar chat',
      onYes: async () => {
        await api('POST', `/api/chats/${encodeURIComponent(other.username)}/clear`);
        messages = [];
        paint();
        refreshChats().catch(() => {});
        toast('Chat vaciado');
      },
    });
  }
  async function challengeToGame() {
    try {
      await api('POST', `/api/chats/${encodeURIComponent(other.username)}/games`);
    } catch (err) {
      toast(err.message, true);
    }
  }

  // Lo citado de un mensaje tuyo, en la burbuja de la otra persona, lleva la raya en vuestro color: se ve a la primera
  // que te está contestando a ti (2-ene, tarde).
  const mineQuote = (q, m) => { if (m.replyTo.mine && !m.mine) q.classList.add('of-mine'); return q; };
  function msgEl(m, cls) {
    const timed = timerOf(m.body);
    if (timed != null) return h('div', { class: 'sys', role: 'status', 'data-id': m.id }, h('b', null, m.mine ? 'Tú' : other.name), timed ? ` ${m.mine ? 'activaste' : 'activó'} los mensajes temporales: ${timerText(timed)}` : ` ${m.mine ? 'desactivaste' : 'desactivó'} los mensajes temporales`);
    // Borrado para todos (26-dic): aviso neutro, sin menú, reacciones ni contenido.
    if (m.deleted) {
      return h('div', { class: `msg ${m.mine ? 'mine' : 'them'} deleted${cls}`, 'data-id': typeof m.id === 'number' ? m.id : null }, deletedNote(deletedLabel(m.mine ? 'me' : 'sender')), metaLine(m));
    }
    const voice = m.voicePreview ?? voiceNoteOf(m.body);
    const photo = m.photoPreview ?? photoOf(m.body);
    const once = m.oncePreview ?? onceOf(m.body);
    const file = m.filePreview ?? fileOf(m.body);
    const voiceSrc = m.voicePreview ? m.voicePreview.url : voice ? `/api/voice-note/${voice.token}` : null;
    const reacts = m.reactions ?? [];
    const total = reacts.reduce((n, r) => n + r.count, 0);
    const myReact = reacts.find((r) => r.mine);
    const inside = [
      m.replyTo && mineQuote(quoteEl(m.replyTo, m.replyTo.mine ? 'Tú' : other.name, m.replyTo.body, jumpTo), m),
      !m.pending && linkCardEl(m.body),
      once ? onceEl(m, once, (state) => { m.once = state; paint(); }) : photo ? photoEl(photo, { onOpen: () => openPhotos(m) }) : file ? fileEl(file) : voice ? voiceNoteEl(voiceSrc, voice.ms, !!m.voicePreview && m.pending) : stickerOf(m.body, stickers) ? stickerEl(stickerOf(m.body, stickers), { big: true }) : callEl(m.body, m.mine, other) ?? customStickerEl(m.body) ?? sharedPostEl(m.body, { big: true }) ?? sharedStoryEl(m.body, { big: true }) ?? sharedUserEl(m.body, { big: true }) ?? placeEl(m.body, { big: true }) ?? tttCardEl(m.body) ?? rich(m.body),
      metaLine(m, { status: true, time: !cls.includes(' more') }),
    ];
    // 2-ene, tarde: cada mensaje tuyo lleva el color que tenía el vínculo el día que lo enviaste; al subir, el historial
    // enseña cómo fue cambiando, como los anillos de un árbol.
    const el = h(
      'div',
      { 'data-bond': m.mine && link ? tierAt(m.at, link) : null, class: `msg ${m.mine ? 'mine' : 'them'}${cls}${m.failed ? ' failed' : ''}${m.pending ? ' pending' : ''}${total ? ' has-reacts' : ''}${m.story ? ' to-story' : ''}${once ? ' once-msg' : voice ? ' voice-msg' : photo ? ' photo' : file ? ' file' : isCard(m.body) ? ' sticker' : onlyEmoji(m.body) && !m.replyTo && !m.story ? ' sticker jumbo' : ''}`, 'data-id': typeof m.id === 'number' ? m.id : null, 'data-temp': typeof m.id === 'number' ? null : m.id, ...(m.failed ? { role: 'button', tabindex: '0', 'aria-label': 'No se envió. Toca para reintentar', onClick: () => retry(m), onKeydown: (e) => e.key === 'Enter' && retry(m) } : {}) },
      m.story && storyReplyEl(m.story, m.mine),
      ...(m.story ? [h('div', { class: 'sr-bub' }, ...inside)] : inside),
      reactsEl(reacts.map((x) => ({ thumb: reactionThumb(x.emoji, stickers) ?? x.emoji, label: stickerOf(x.emoji, stickers)?.label ?? x.emoji, count: x.count, mine: x.mine })), { pop: poppedReact === m.id, onClick: () => (myReact ? react(m, myReact.emoji) : openReactionList(m)) }),
      canAct(m) && messageHover({ menu: () => openMsgMenu(m, el), reply: !blocked && (() => startReply(m)) }),
    );
    if (canAct(m)) wireMsg(el, m);
    return el;
  }

  let typingEl = null;
  const slide = messageSlide(list);
  let firstPaint = true;
  let seenLen = null; // solo se anima la entrada de los mensajes nuevos, no se repite al repintar
  // modo: 'older' mantiene la posición al cargar anteriores, 'bottom' baja siempre
  function paint(mode) {
    sortConversation(messages); // el orden de la lista es el del servidor (id), también con avisos tardíos
    const lastTimer = messages.findLast((m) => timerOf(m.body) != null);
    if (lastTimer && timerOf(lastTimer.body) !== timer) { timer = timerOf(lastTimer.body); paintHead(); info.refresh(); }
    const nearBottom = firstPaint || bottom.near();
    const prevHeight = list.scrollHeight;
    const prevTop = list.scrollTop;
    list.replaceChildren();
    list.append(more ? older.row() : introEl());
    const animFrom = seenLen === null || mode === 'older' ? messages.length : seenLen;
    seenLen = messages.length;
    let lastDay = '';
    let prev = null;
    let sepEl = null;
    // el separador va antes del primer no leído que se ve; si ese ya quedó fuera de la página, arriba del todo
    const sepFirst = unreadSep && (messages.some((x) => x.id === unreadSep.firstId) ? unreadSep.firstId : messages[0]?.id);
    for (const [i, m] of messages.entries()) {
      const next = messages[i + 1];
      const near = (a, b) => a && b && timerOf(a.body) == null && timerOf(b.body) == null && a.mine === b.mine && Math.abs(b.at - a.at) < 5 * 60 * 1000 && dayLabel(a.at) === dayLabel(b.at);
      const sepHere = !!unreadSep && m.id === sepFirst;
      const sepNext = !!unreadSep && next?.id === sepFirst;
      const cls = `${near(prev, m) && !sepHere ? ' cont' : ''}${near(m, next) && !sepNext ? ' more' : ''}`;
      prev = m;
      const label = dayLabel(m.at);
      if (label !== lastDay) {
        list.append(h('div', { class: 'day' }, label));
        lastDay = label;
      }
      // El día en que el vínculo cambia de grado queda marcado donde pasó, con el color nuevo.
      const grew = link && i > 0 ? tierAt(m.at, link) : null;
      if (grew != null && grew > tierAt(messages[i - 1].at, link) && TIERS[grew]) {
        list.append(h('div', { class: 'bond-mark', role: 'note', 'data-bond': grew }, h('i', { 'aria-hidden': 'true' }), `${TIERS[grew].name} hablando: vuestro color pasa a ${TIERS[grew].hue}`));
      }
      if (sepHere) {
        sepEl = h('div', { class: 'unread-sep', role: 'separator' }, unreadSep.count === 1 ? '1 mensaje sin leer' : `${unreadSep.count} mensajes sin leer`);
        list.append(sepEl);
      }
      list.append(msgEl(m, cls));
    }
    groupAlbums(list);
    if (messages.at(-1)?.failed) list.append(h('p', { class: 'mfail', role: 'alert' }, 'No se envió. Toca el mensaje para reintentar'));
    typingEl = h('div', { class: 'typing', 'aria-hidden': 'true' }, h('i'), h('i'), h('i'));
    typingEl.hidden = !typingTimer;
    list.append(typingEl);
    let wentDown = false;
    if (mode === 'older') list.scrollTop = prevTop + list.scrollHeight - prevHeight; // lo que se leía no se mueve
    else if (firstPaint && sepEl) list.scrollTop += sepEl.getBoundingClientRect().top - list.getBoundingClientRect().top - 12; // al abrir, se ve el primer no leído (como WhatsApp)
    else if (mode === 'bottom' || nearBottom) { wentDown = true; list.scrollTop = list.scrollHeight; slide(messages.length - animFrom, prevTop); }
    firstPaint = false;
    bottom.sync(wentDown);
  }

  const older = olderLoader(list, loadOlder);
  async function loadOlder() {
    const firstId = messages.find((m) => !m.pending)?.id;
    const d = await api('GET', `/api/chats/${encodeURIComponent(other.username)}/messages?before=${firstId}`).catch((e) => toast(e.message, true));
    if (!d) return;
    messages = [...d.messages, ...messages];
    more = d.more;
    paint('older');
  }

  // ---------- leer ----------
  const markRead = () => {
    if (document.visibilityState !== 'visible') return;
    api('POST', `/api/chats/${encodeURIComponent(other.username)}/read`).then(() => refreshChats()).catch(() => {});
  };

  // ---------- enviar ----------
  // Los textos salen por la bandeja de salida (outbox.js): sin conexión esperan con su reloj y salen solos.
  const outKey = `u:${other.username}`;
  function deliver(temp) {
    // Responder a una solicitud de mensaje también la acepta, como en Instagram.
    if (request?.pendingFromThem) {
      api('POST', `/api/chats/${encodeURIComponent(other.username)}/requests/accept`).then(() => { request = null; paintRequestBar(); }).catch(() => {});
    }
    temp.cid ??= newCid();
    queueMessage({ cid: temp.cid, key: outKey, path: `/api/chats/${encodeURIComponent(other.username)}/messages`, data: { body: temp.body, replyTo: temp.replyTo?.id ?? null }, at: temp.at, replyTo: temp.replyTo ?? null });
  }
  /** Lo que quedó sin salir de otra visita a este chat. */
  const waitingHere = () => waitingFor(outKey).filter((x) => !messages.some((m) => m.cid === x.cid)).map((x) => ({ id: `t${++tempId}`, cid: x.cid, mine: true, body: x.data.body, at: x.at, seen: false, pending: true, replyTo: x.replyTo, reactions: [] }));
  function onOutbox({ cid, key, res, err }) {
    if (key !== outKey) return;
    const i = messages.findIndex((m) => m.cid === cid);
    if (err) {
      if (i >= 0) Object.assign(messages[i], { pending: false, failed: true });
      toast(err.message, true);
      return paint();
    }
    const { message, link: l, level, levelUp } = res;
    link = l;
    paintLink();
    loadPet();
    if (store.me && level) store.me.level = level;
    if (levelUp?.link) levelUpFx({ title: 'Vuestro vínculo sube de nivel', subtitle: `Con ${other.name}`, level: levelUp.link });
    else if (levelUp?.self) levelUpFx({ title: `¡Subiste al nivel ${levelUp.self}!`, subtitle: 'Hablar más desbloquea estilos', level: levelUp.self });
    // Si el eco por tiempo real llegó antes, solo sobra el provisional.
    if (messages.some((m) => m.id === message.id)) { if (i >= 0) messages.splice(i, 1); } else if (i >= 0) messages[i] = message; else messages.push(message);
    paint();
    refreshChats().catch(() => {});
  }

  function send() {
    if (editingMessage) { saveEdit(); return; }
    const body = input.value.trim();
    if (!body) return;
    input.value = '';
    autoGrow();
    const temp = { id: `t${++tempId}`, mine: true, body, at: Date.now(), seen: false, pending: true, replyTo: takeReply(), reactions: [] };
    messages.push(temp);
    paint('bottom');
    deliver(temp);
  }
  const sendSticker = (st) => sendCard(stickerBody(st));
  /** Algo que no se escribe: un sticker o la ficha de alguien. */
  function sendCard(body) {
    const temp = { id: `t${++tempId}`, mine: true, body, at: Date.now(), seen: false, pending: true, replyTo: takeReply(), reactions: [] };
    messages.push(temp);
    paint('bottom');
    deliver(temp);
  }
  function sendVoiceBlob(blob, ms) {
    const url = URL.createObjectURL(blob);
    const temp = { id: `t${++tempId}`, mine: true, body: '', voicePreview: { url, ms }, voiceBlob: blob, at: Date.now(), seen: false, pending: true, replyTo: takeReply(), reactions: [] };
    messages.push(temp);
    paint('bottom');
    deliverVoice(temp, blob, ms);
  }

  // ---------- fotos ----------
  function sendPhotos(shots, caption, once = false) {
    const replyTo = replyingTo ? { id: replyingTo.id, mine: replyingTo.mine, body: replyingTo.body } : null;
    replyingTo = null;
    paintReplyBar();
    const temps = shots.map((s, i) => ({ id: `t${++tempId}`, mine: true, body: '', ...(once ? { oncePreview: { token: '', secs: s.secs ?? 0 } } : { photoPreview: { token: '', src: s.url, w: s.w, h: s.h, caption: i === 0 ? caption : '', video: s.videoUrl, secs: s.secs } }), localUrl: s.url, photoBlob: photoBody(s), clip: clipHeaders(s), replyTo: i === 0 ? replyTo : null, at: Date.now(), seen: false, pending: true }));
    messages.push(...temps);
    paint('bottom');
    // De una en una: así llegan en el orden en que se eligieron.
    temps.reduce((before, t) => before.then(() => deliverPhoto(t)), Promise.resolve());
  }
  function sendFile(f) {
    const temp = { id: `t${++tempId}`, mine: true, body: '', filePreview: { name: f.name, size: f.size }, fileBlob: f, replyTo: takeReply(), at: Date.now(), seen: false, pending: true };
    messages.push(temp);
    paint('bottom');
    deliverDoc(temp);
  }
  const deliverDoc = (temp) => deliverFile(temp, 'file', temp.fileBlob, fileHeaders(temp.fileBlob, temp.replyTo?.id));
  const deliverPhoto = (temp) => deliverFile(temp, 'image', temp.photoBlob, { ...photoHeaders(temp.photoPreview?.caption, temp.replyTo?.id, !!temp.oncePreview), ...temp.clip }, temp.localUrl);
  const deliverVoice = (temp, blob, ms) => deliverFile(temp, 'voice', blob, { 'X-Voice-Duration-Ms': String(ms), ...(temp.replyTo ? { 'X-Reply-To': String(temp.replyTo.id) } : {}) }, temp.voicePreview.url);
  /** Abre la foto tocada y deja pasar por las demás de la conversación. */
  function openPhotos(m) {
    const all = messages.filter((x) => !x.deleted && (x.photoPreview || photoOf(x.body)));
    openPhotoViewer(all.map((x) => ({ photo: x.photoPreview ?? photoOf(x.body), who: x.mine ? 'Tú' : other.name, at: x.at })), all.indexOf(m));
  }
  async function deliverFile(temp, kind, blob, headers, localUrl) {
    try {
      const { message, link: l, level, levelUp } = await upload('PUT', `/api/chats/${encodeURIComponent(other.username)}/${kind}`, blob, headers, (k) => showProgress(list.querySelector(`[data-temp="${temp.id}"]`), k));
      link = l;
      paintLink();
      loadPet();
      if (store.me && level) store.me.level = level;
      if (levelUp?.link) levelUpFx({ title: 'Vuestro vínculo sube de nivel', subtitle: `Con ${other.name}`, level: levelUp.link });
      else if (levelUp?.self) levelUpFx({ title: `¡Subiste al nivel ${levelUp.self}!`, subtitle: 'Hablar más desbloquea estilos', level: levelUp.self });
      if (localUrl) setTimeout(() => URL.revokeObjectURL(localUrl), 15_000); // la burbuja aún la está enseñando
      const i = messages.indexOf(temp);
      if (messages.some((m) => m.id === message.id)) {
        if (i >= 0) messages.splice(i, 1);
      } else if (i >= 0) {
        messages[i] = message;
      }
    } catch (err) {
      temp.pending = false;
      temp.failed = true;
      temp.offline = err instanceof NetError;
      if (!temp.offline) toast(err.message, true);
    }
    paint();
    refreshChats().catch(() => {});
  }
  function retry(m) {
    m.failed = false;
    m.pending = true;
    paint();
    if (m.voiceBlob) deliverVoice(m, m.voiceBlob, m.voicePreview.ms);
    else if (m.photoBlob) deliverPhoto(m);
    else if (m.fileBlob) deliverDoc(m);
    else deliver(m);
  }

  const draftId = `u:${other.username}`;
  input.value = draftOf(draftId);
  requestAnimationFrame(autoGrow);
  if (!blocked) setTimeout(() => takeShared({ input, onSend: sendPhotos, onFile: sendFile }));
  function autoGrow() {
    input.style.height = 'auto';
    input.style.height = `${Math.min(input.scrollHeight, 120)}px`;
    sendBtn.disabled = input.value.trim() === '';
    // como en WhatsApp: con el cuadro vacío se ve el micrófono; al escribir, el botón de enviar
    composerEl.classList.toggle('has-text', !sendBtn.disabled);
    if (!editingMessage) saveDraft(draftId, input.value);
  }
  input.addEventListener('input', () => {
    autoGrow();
    const now = Date.now();
    if (input.value && now - lastTypingSent > 2000) {
      lastTypingSent = now;
      sendEvent({ t: 'typing', to: other.username });
    }
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      send();
    } else if (e.key === 'ArrowUp' && !input.value && !editingMessage) {
      // Como en Discord: con el cuadro vacío, la flecha de arriba corrige lo último que has escrito.
      const last = messages.findLast((m) => m.mine && canAct(m) && isPlainText(m) && !m.deleted);
      if (last) { e.preventDefault(); startEdit(last); }
    } else if (e.key === 'Escape' && editingMessage) {
      cancelEdit();
    } else if (e.key === 'Escape' && replyingTo) {
      replyingTo = null;
      paintReplyBar();
    }
  });
  // Mantener pulsado "enviar" (como el botón de enviar de apps grandes) abre "Programar mensaje"
  // en vez de mandarlo al momento; soltar antes de los 450ms envía normal, como siempre.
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

  // ---------- tiempo real ----------
  const offs = [
    bus.on('message', (ev) => {
      if (ev.from !== other.username) return;
      const m = ev.message;
      if (messages.some((x) => x.id === m.id)) return;
      if (m.mine) {
        // mensaje mío escrito desde otra pestaña o dispositivo
        const pending = messages.find((x) => x.pending && x.body === m.body);
        if (pending) messages[messages.indexOf(pending)] = m;
        else messages.push(m);
      } else {
        messages.push(m);
        if (photoOf(m.body)) info.stale();
        bottom.arrived();
        clearTimeout(typingTimer);
        typingTimer = null;
        markRead();
      }
      paint();
      paintHead();
    }),
    // 24-dic: editar un mensaje ya enviado, en vivo (p.ej. editado desde otra pestaña/aparato, o
    // por la otra persona si alguna vez se permite — hoy solo quien lo escribió puede, pero el
    // cliente refleja el evento tal cual, sin asumir de quién vino).
    bus.on('msgedit', (ev) => {
      if (ev.from !== other.username) return;
      const i = messages.findIndex((x) => x.id === ev.message.id);
      if (i >= 0) { messages[i] = { ...messages[i], ...ev.message }; paint(); }
    }),
    // borrado para todos (26-dic): el mensaje pasa a "Mensaje eliminado" también en mis otras pestañas
    bus.on('msgdel', (ev) => {
      if (ev.from !== other.username) return;
      const i = messages.findIndex((x) => x.id === ev.id);
      if (i >= 0) { messages[i] = { ...messages[i], body: '', deleted: true, reactions: [], pinned: false, edited: false, replyTo: null }; paint(); loadPins(); }
    }),
    // borrado solo para mí (26-dic): desaparece también de mis otras pestañas
    bus.on('msghide', (ev) => {
      if (ev.from !== other.username) return;
      const i = messages.findIndex((x) => x.id === ev.id);
      if (i >= 0) { messages.splice(i, 1); paint(); }
    }),
    // 24-dic: la otra persona acepta una solicitud de mensaje que yo le mandé — mientras tengo esta
    // conversación abierta, la barra "Solicitud enviada" desaparece sola, sin recargar.
    bus.on('chatrequest', (ev) => {
      if (ev.from !== other.username || ev.event !== 'accepted') return;
      request = null;
      paintRequestBar();
      toast(`${other.name} aceptó tu solicitud de mensaje`);
    }),
    bus.on('link', (ev) => {
      if (ev.from !== other.username) return;
      link = ev.link;
      paintLink();
      loadPet();
      if (ev.levelUp) levelUpFx({ title: 'Vuestro vínculo sube de nivel', subtitle: `Con ${other.name}`, level: ev.levelUp });
    }),
    bus.on('petact', (ev) => {
      if (ev.from !== other.username) return;
      playAction(list.querySelector('.chat-bond .pet'), ev.action);
      document.querySelector('.pet-big .pet') && playAction(document.querySelector('.pet-big .pet'), ev.action);
    }),
    bus.on('pet', (ev) => {
      if (ev.from === other.username) loadPet();
    }),
    bus.on('read', (ev) => {
      if (ev.by !== other.username) return;
      for (const m of messages) if (m.mine) m.seen = true;
      paint();
    }),
    bus.on('msgreact', (ev) => {
      if (ev.from !== other.username) return;
      const m = messages.find((x) => x.id === ev.id);
      if (!m) return;
      const theirsBefore = (m.reactions ?? []).filter((r) => !r.mine).map((r) => r.emoji).join();
      m.reactions = ev.reactions;
      if (ev.reactions.filter((r) => !r.mine).map((r) => r.emoji).join() !== theirsBefore) poppedReact = m.id;
      paint();
      poppedReact = null;
    }),
    bus.on('delivered', (ev) => {
      if (ev.by !== other.username) return;
      for (const m of messages) if (m.mine) m.delivered = true;
      paint();
    }),
    bus.on('typing', (ev) => {
      if (ev.from !== other.username) return;
      clearTimeout(typingTimer);
      typingTimer = setTimeout(() => {
        typingTimer = null;
        paintHead();
        if (typingEl) typingEl.hidden = true;
      }, 3500);
      paintHead();
      if (typingEl) typingEl.hidden = false;
      if (bottom.near()) list.scrollTop = list.scrollHeight;
    }),
    bus.on('presence', (ev) => {
      if (ev.user !== other.username) return;
      other = { ...other, online: ev.online, lastSeen: ev.lastSeen, presenceHidden: !!ev.hidden };
      paintHead();
    }),
    bus.on('bg', (ev) => {
      if (ev.scope === 'dm' && ev.with === other.username) loadBg();
    }),
    bus.on('game', (ev) => {
      if (gameStates.has(ev.id)) loadGame(ev.id); // solo si ya se pintó aquí (evita llamadas de sobra)
    }),
    bus.on('once', (ev) => { const m = messages.find((x) => onceOf(x.body)?.token === ev.token); if (m) { m.once = { opened: true }; paint(); } }),
    bus.on('outbox', onOutbox),
    bus.on('msgpin', (ev) => {
      if (ev.by !== other.username) return;
      const m = messages.find((x) => x.id === ev.id);
      if (m) { m.pinned = ev.pinned; paint(); }
      loadPins();
    }),
    bus.on('reconnected', async () => {
      const d = await api('GET', `/api/chats/${encodeURIComponent(other.username)}/messages`).catch(() => null);
      if (d) {
        other = d.user;
        messages = [...d.messages, ...messages.filter((m) => m.pending || m.failed)];
        for (const t of messages) if (t.offline && t.failed) retry(t); // fotos, voz y documentos que no salieron
        more = d.more;
        paint();
        paintHead();
        markRead();
      }
    }),
  ];
  const onVisible = () => document.visibilityState === 'visible' && markRead();
  document.addEventListener('visibilitychange', onVisible);

  paintHead();
  paintLink();
  loadPet();
  loadBg();
  loadPins();
  messages.push(...waitingHere());
  paint();
  markRead();
  if (focusMessageId) requestAnimationFrame(() => jumpTo(focusMessageId));
  if (matchMedia('(pointer: fine)').matches) input.focus();

  return () => {
    store.openChat = null;
    closePanel?.();
    info.leave();
    clearTimeout(typingTimer);
    document.removeEventListener('visibilitychange', onVisible);
    for (const off of offs) off();
  };
}
