// Pantalla: conversación 1 a 1 en tiempo real.
import { NetError, api, bus, getDecor, refreshChats, sendEvent, store, upload } from './core.js';
import { insertAtCursor, reactionThumb, stickerButton, stickerEl, stickerOf, stickerPanel } from './decor.js';
import { createHoldRecorder, customStickerEl, customToken, stickerBody } from './mystickers.js';
import { SHARE_RE, sharedPostEl } from './views-feed.js';
import { openSendTo } from './send-to.js';
import { messageSelect } from './msg-select.js';
import { STORY_SHARE_RE, sharedStoryEl } from './views-stories.js';
// Reenviar un mensaje (23-dic): mismas dos piezas ya probadas para compartir una publicación
// (hoja "Enviar a…" con chats y grupos) — ver openForward más abajo.
import { confirmSheet, openSheet } from './sheet.js';
import { TIERS, openPetPanel, petSvg, playAction } from './pet.js';
import { levelUpFx } from './fx.js';
import { openReport, setBlocked } from './safety.js';
import { pickOne } from './options.js';
import { toggleMute } from './mute.js';
import { openReactionSheet } from './reaction-list.js';
import { backgroundLayer, openBackgroundPicker } from './views-bg.js';
import { inCall, startCall } from './calls.js';
import { draftOf, saveDraft } from './drafts.js';
import { deletedNote, metaLine, quoteEl, reactsEl } from './bubble.js';
import { messageSlide, swipeToReply } from './msg-motion.js';
import { avatar, dayLabel, h, hour, icon, lastSeenText, nameWithMarks, sortConversation, toast, deletedLabel, timerOf, timerText } from './dom.js';
import { optGroup } from './options.js';
import { attachButton, clipHeaders, openPhotoViewer, groupAlbums, photoBody, photoEl, photoHeaders, photoOf, wirePasteAndDrop } from './chat-photo.js';

// ---------- nota de voz: «:voice:token:ms:» dentro del cuerpo del mensaje ----------
// Reproductor estilo WhatsApp: forma de onda real (decodificada del audio), botón redondo
// y control de velocidad 1×/1.5×/2× — en vez de la barra de progreso plana anterior.
const VOICE_RE = /^:voice:([a-z0-9]{16}):(\d{1,6}):$/;
export const voiceNoteOf = (body) => { const m = VOICE_RE.exec(body ?? ''); return m ? { token: m[1], ms: Number(m[2]) } : null; };
const fmtVoiceDur = (ms) => { const t = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`; }; // antes daba «0:75» en notas de más de un minuto

// ---------- "reto rápido": «:ttt:id:» dentro del cuerpo apunta a una partida de 3 en raya (23-dic) ----------
export const TTT_RE = /^:ttt:(\d{1,9}):$/;

const WAVE_BARS = 32;
const waveCache = new Map(); // src -> Promise<number[] | null>

function fallbackWave(ms) {
  let seed = Math.max(1, Math.round(ms)) * 2654435761;
  const bars = [];
  for (let i = 0; i < WAVE_BARS; i++) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    bars.push(0.2 + (seed / 0x7fffffff) * 0.8);
  }
  return bars;
}

async function decodeWave(src) {
  if (waveCache.has(src)) return waveCache.get(src);
  const p = (async () => {
    try {
      const buf = await (await fetch(src)).arrayBuffer();
      const Ctx = window.AudioContext || window.webkitAudioContext;
      const ctx = new Ctx();
      const audioBuf = await ctx.decodeAudioData(buf);
      const data = audioBuf.getChannelData(0);
      ctx.close().catch(() => {});
      const step = Math.max(1, Math.floor(data.length / WAVE_BARS));
      const peaks = [];
      for (let i = 0; i < WAVE_BARS; i++) {
        let sum = 0, count = 0;
        for (let j = i * step; j < Math.min(data.length, (i + 1) * step); j++) { sum += Math.abs(data[j]); count++; }
        peaks.push(count ? sum / count : 0);
      }
      const max = Math.max(...peaks, 0.0001);
      return peaks.map((p2) => Math.min(1, Math.max(0.14, p2 / max)));
    } catch {
      return null;
    }
  })();
  waveCache.set(src, p);
  return p;
}

function waveBarsEl(cls, heights) {
  return h('div', { class: cls }, ...heights.map((v) => h('span', { style: `height:${Math.round(v * 100)}%` })));
}

export function voiceNoteEl(src, ms, pending) {
  const audioEl = new Audio(src);
  let speed = 1;
  const btn = h('button', { class: 'vn-play', type: 'button', 'aria-label': 'Reproducir nota de voz', disabled: !!pending }, icon('play', 15));
  const speedBtn = h('button', { class: 'vn-speed', type: 'button', 'aria-label': 'Velocidad de reproducción' }, '1×');
  const time = h('span', { class: 'vn-time' }, fmtVoiceDur(ms));
  const initialBars = fallbackWave(ms);
  const bg = waveBarsEl('vn-wave-bars vn-wave-bg', initialBars);
  const fgBars = waveBarsEl('vn-wave-bars vn-wave-fg', initialBars);
  const fgWrap = h('div', { class: 'vn-wave-fg-wrap' }, fgBars);
  const wave = h('div', { class: 'vn-wave' }, bg, fgWrap);
  if (!pending) {
    decodeWave(src).then((real) => {
      if (!real) return;
      bg.replaceWith(waveBarsEl('vn-wave-bars vn-wave-bg', real));
      fgBars.replaceWith(waveBarsEl('vn-wave-bars vn-wave-fg', real));
    });
  }
  audioEl.addEventListener('timeupdate', () => {
    if (!audioEl.duration) return;
    fgWrap.style.width = `${(audioEl.currentTime / audioEl.duration) * 100}%`;
    time.textContent = fmtVoiceDur((audioEl.duration - audioEl.currentTime) * 1000);
  });
  audioEl.addEventListener('play', () => { btn.replaceChildren(icon('pause', 15)); wrap.classList.add('played'); });
  const reset = () => { btn.replaceChildren(icon('play', 15)); fgWrap.style.width = '0%'; time.textContent = fmtVoiceDur(ms); };
  audioEl.addEventListener('pause', reset);
  audioEl.addEventListener('ended', reset);
  btn.addEventListener('click', () => { if (audioEl.paused) audioEl.play().catch(() => toast('No se pudo reproducir', true)); else audioEl.pause(); });
  // el botón de velocidad, como en WhatsApp, solo aparece una vez que se ha reproducido alguna vez
  // (si no, con todo visible de golpe se ve apretado y menos limpio)
  speedBtn.addEventListener('click', () => {
    speed = speed === 1 ? 1.5 : speed === 1.5 ? 2 : 1;
    audioEl.playbackRate = speed;
    speedBtn.textContent = `${speed}×`;
  });
  const wrap = h('div', { class: 'voice-note' }, btn, wave, speedBtn, time);
  return wrap;
}

/** Mismo set fijo que acepta el servidor (MSG_REACTIONS en server/app.ts). */
const MSG_REACTIONS = ['❤️', '😂', '😮', '😢', '🔥', '👍'];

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

  let data;
  try {
    data = await api('GET', `/api/chats/${encodeURIComponent(username)}/messages`);
  } catch (err) {
    root.append(h('header', { class: 'top has-back' }, h('a', { class: 'icon-btn', href: '#/', 'aria-label': 'Volver' }, icon('back')), h('h1', null, 'Chat')), h('div', { class: 'empty' }, h('h2', null, 'No se pudo abrir el chat'), h('p', null, err.message)));
    return;
  }
  other = data.user;
  messages = data.messages;
  more = data.more;
  unreadSep = data.unread?.count > 0 ? data.unread : null;
  link = data.link;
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
  const headWho = h('a', { class: 'who', href: `#/u/${encodeURIComponent(other.username)}` });
  const paintHead = () => {
    statusEl.className = `st${other.online ? ' on' : ''}${typingTimer ? ' typing-now' : ''}`;
    statusEl.textContent = typingTimer ? 'Escribiendo…' : lastSeenText(other);
    headWho.replaceChildren(avatar(other, { size: 40, presence: true }), h('div', { class: 't' }, h('b', { class: 'with-marks' }, ...nameWithMarks(other.name, other), timer > 0 && h('span', { class: 'timer-mark', title: `Mensajes temporales: ${timerText(timer)}`, role: 'img', 'aria-label': `Mensajes temporales: ${timerText(timer)}` }, icon('clock', 16))), statusEl));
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
    pet && link && h('button', { class: 'chat-bond', type: 'button', onClick: openBond },
      petSvg(pet, link.tier, 64),
      h('span', null, h('b', null, `${pet.name}, vuestra mascota`), h('small', null, link.streak > 0 ? `Racha de ${link.streak} ${link.streak === 1 ? 'día' : 'días'} hablando` : 'Crece cuando habláis cada día')),
      icon('external', 18)));
  const paintLink = () => { const old = list.querySelector('.chat-intro'); if (old) old.replaceWith(introEl()); };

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
  // Mensajes nuevos mientras estás más arriba (26-dic): un aviso para no perderlos, que lleva abajo.
  let awayCount = 0;
  const isNearBottom = () => list.scrollHeight - list.scrollTop - list.clientHeight < 120;
  const jumpNew = h('button', { class: 'jump-new', type: 'button', hidden: true, onClick: () => { list.scrollTop = list.scrollHeight; setAway(0); } });
  function setAway(n) {
    awayCount = n;
    jumpNew.hidden = n === 0;
    jumpNew.replaceChildren(icon('down', 16), n === 1 ? '1 mensaje nuevo' : `${n} mensajes nuevos`);
  }
  list.addEventListener('scroll', () => { if (awayCount && isNearBottom()) setAway(0); }, { passive: true });
  const input = h('textarea', { id: 'msg', rows: '1', maxlength: '2000', placeholder: 'Escribe un mensaje', 'aria-label': 'Escribe un mensaje', enterkeyhint: 'send' });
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
        h('div', { class: 't' }, h('b', null, top.mine ? 'Tú' : other.name), h('span', null, previewOf(top.body))),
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
  const micBtn = h('button', { class: 'icon-btn mic-hold', type: 'button', 'aria-label': 'Mantén pulsado para grabar una nota de voz' }, icon('mic', 20));
  wireHoldToRecord(micBtn);
  function paintComposer() {
    composerEl.classList.toggle('blocked', blocked);
    composerEl.replaceChildren(
      ...(blocked
        ? [h('p', { class: 'blocked-note' }, `Has bloqueado a ${other.name}.`), h('button', { class: 'btn line', type: 'button', onClick: toggleBlock }, 'Desbloquear')]
        : [attachButton(root, { extra: [['grid', 'Retar a 3 en raya', challengeToGame]], onSend: sendPhotos }), h('div', { class: 'cfield' }, input, stickerButton(composerEl, (st) => sendSticker(st), { onEmoji: (e) => insertAtCursor(input, e) })), micBtn, sendBtn]),
    );
  }
  paintComposer();
  wirePasteAndDrop(input, root, (shots, caption) => sendPhotos(shots, caption), () => !blocked);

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

  root.classList.add('fixed');
  root.append(
    bgSlot,
    h('header', { class: 'chat-head dm' }, h('a', { class: 'icon-btn', href: '#/', 'aria-label': 'Volver a los chats' }, icon('back')), headWho, !blocked && h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Videollamada', onClick: () => callOther(true) }, icon('video', 24)), !blocked && h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Llamada de voz', onClick: () => callOther(false) }, icon('phone', 22)), h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Más opciones', onClick: openMenu }, icon('more'))),
    pinBanner,
    list,
    jumpNew,
    requestBar,
    replyBar,
    editBar,
    composerEl,
  );

  // ---------- menú: denunciar y bloquear ----------
  function openMenu() {
    const item = (label, ic, fn, danger = false) => h('button', { class: `opt${danger ? ' danger' : ''}`, type: 'button', onClick: () => { close(); fn(); } }, icon(ic, 24), h('span', { class: 'lb' }, label));
    const close = openSheet(root, other.name, h('div', { class: 'opts-menu' },
        // Por grupos: la persona, lo que hay en el chat, cómo se comporta, lo vuestro y, al final, lo delicado.
        optGroup(
          item('Ver perfil', 'user', () => (location.hash = `#/u/${encodeURIComponent(other.username)}`)),
          item('Buscar en el chat', 'search', openSearch),
          item('Fotos y vídeos', 'image', openGallery)),
        optGroup(
          item(muted ? 'Activar avisos' : 'Silenciar avisos', muted ? 'bell' : 'bell-off', changeMute),
          !blocked && item('Mensajes temporales', 'clock', openTimer),
          item('Fondo del chat', 'palette', () => openBackgroundPicker(root, { title: 'Fondo del chat', base: `/api/chats/${encodeURIComponent(other.username)}`, canSet: !blocked, onChanged: (next) => { bg = next; paintBg(); } }))),
        optGroup(
          item(pinCount() > 0 ? `Mensajes fijados (${pinCount()})` : 'Mensajes fijados', 'pin', () => openPins()),
          item('Mensajes destacados', 'star', openStarred),
          !blocked && item('Mensajes programados', 'calendar', openScheduledList),
          pet && item(`${pet.name}, vuestra mascota`, 'heart', openBond)),
        optGroup(
          item('Vaciar chat', 'trash', clearChat, true),
          item('Denunciar', 'flag', () => openReport(root, other), true),
          item(blocked ? 'Desbloquear' : 'Bloquear', 'block', toggleBlock, !blocked))));
  }

  function callOther(video) {
    if (inCall()) { toast('Ya tienes una llamada en curso', true); return; }
    startCall(other, video);
  }

  async function toggleBlock() {
    try {
      blocked = await setBlocked(other, !blocked);
      toast(blocked ? `Has bloqueado a ${other.name}` : `Has desbloqueado a ${other.name}`);
      paintComposer();
    } catch (err) {
      toast(err.message, true);
    }
  }

  // ---------- responder y reaccionar (como WhatsApp/Instagram, a nuestro modo) ----------
  // Mantener pulsado (móvil) o clic derecho / botones al pasar el ratón (ordenador) abre el menú del
  // mensaje: reacciones rápidas arriba y, debajo, Responder · Copiar · Denunciar. En móvil, además,
  // deslizar la burbuja hacia la derecha responde, y doble toque pone ❤️.
  const previewOf = (body) => {
    const v = voiceNoteOf(body);
    if (v) return `Nota de voz · ${fmtVoiceDur(v.ms)}`;
    const p = photoOf(body);
    if (p) return p.caption || (p.video ? 'Vídeo' : 'Foto');
    if (stickerOf(body, stickers) || customToken(body)) return 'Sticker';
    if (SHARE_RE.test(body ?? '')) return 'Publicación compartida';
    if (STORY_SHARE_RE.test(body ?? '')) return 'Historia compartida';
    if (TTT_RE.test(body ?? '')) return 'Reto: 3 en raya';
    return body ?? '';
  };
  const canForward = (m) => isPlainText(m) || !!photoOf(m.body) || !!voiceNoteOf(m.body);
  const isPlainText = (m) => !photoOf(m.body) && !m.photoPreview && !voiceNoteOf(m.body) && !m.voicePreview && !stickerOf(m.body, stickers) && !customToken(m.body) && !SHARE_RE.test(m.body) && !STORY_SHARE_RE.test(m.body) && !TTT_RE.test(m.body);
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
    const one = ms.length === 1;
    const erase = async (scope) => {
      try {
        for (const m of ms) {
          await api('DELETE', `/api/chats/${encodeURIComponent(other.username)}/messages/${m.id}?scope=${scope}`);
          const i = messages.findIndex((x) => x.id === m.id);
          if (i >= 0) {
            if (scope === 'me') messages.splice(i, 1);
            else messages[i] = { ...messages[i], body: '', deleted: true, reactions: [], pinned: false, edited: false, replyTo: null };
          }
        }
        if (ms.some((m) => m.pinned)) loadPins();
        closeSheet();
        onDone();
      } catch (err) {
        toast(err.message, true);
      }
      paint();
    };
    const mine = ms.every((m) => m.mine);
    const closeSheet = openSheet(root, one ? 'Eliminar mensaje' : `Eliminar ${ms.length} mensajes`, h('div', { class: 'stack' },
      h('button', { class: 'btn line block', type: 'button', onClick: () => erase('me') }, 'Eliminar para mí'),
      mine && h('button', { class: 'btn danger-solid block', type: 'button', onClick: () => erase('all') }, 'Eliminar para todos'),
      h('p', { class: 'hint' }, mine
        ? 'Para todos: en su lugar se verá «Este mensaje fue eliminado» y nadie podrá recuperarlo.'
        : 'Solo desaparece de tu lado. La otra persona lo seguirá viendo.'),
    ));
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
      h('div', { class: 'rb-t' }, h('b', null, replyingTo.mine ? 'Respondiéndote a ti' : `Respondiendo a ${other.name}`), h('span', null, previewOf(replyingTo.body))),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Cancelar respuesta', onClick: () => { replyingTo = null; paintReplyBar(); input.focus(); } }, icon('close', 18)),
    );
  }

  // ---------- mensajes programados: mantener pulsado "enviar" abre la hoja (como en apps grandes) ----------
  function openScheduleSheet() {
    const body = input.value.trim();
    if (!body) { toast('Escribe algo primero', true); return; }
    const replyTo = takeReply();
    const d = new Date(Date.now() + 3_600_000);
    d.setSeconds(0, 0);
    const pad = (n) => String(n).padStart(2, '0');
    const dt = h('input', { class: 'input', type: 'datetime-local', 'aria-label': 'Fecha y hora', value: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}` });
    const close = () => { wrap.remove(); document.removeEventListener('keydown', onKey); };
    const onKey = (e) => e.key === 'Escape' && close();
    const confirm = async () => {
      const sendAt = new Date(dt.value).getTime();
      if (!Number.isFinite(sendAt) || sendAt <= Date.now()) { toast('Elige una fecha y hora futuras', true); return; }
      try {
        await api('POST', `/api/chats/${encodeURIComponent(other.username)}/schedule`, { body, replyTo: replyTo?.id ?? null, sendAt });
        input.value = '';
        autoGrow();
        toast('Mensaje programado');
        close();
      } catch (err) {
        toast(err.message, true);
      }
    };
    const wrap = h(
      'div',
      { class: 'sheet-wrap' },
      h('div', { class: 'sheet-back', onClick: close }),
      h(
        'div',
        { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Programar mensaje' },
        h('div', { class: 'sheet-head' }, h('h2', null, 'Programar mensaje')),
        h(
          'div',
          { class: 'stack', style: { padding: '0 16px 16px' } },
          h('p', { class: 'hint' }, 'Se enviará solo, a esa hora — nadie se entera hasta entonces.'),
          dt,
          h('button', { class: 'btn primary block', type: 'button', onClick: confirm }, 'Programar'),
        ),
      ),
    );
    root.append(wrap);
    document.addEventListener('keydown', onKey);
  }

  async function openScheduledList() {
    const close = () => { wrap.remove(); document.removeEventListener('keydown', onKey); };
    const onKey = (e) => e.key === 'Escape' && close();
    const listEl = h('div', { class: 'stack', style: { padding: '0 16px 16px' } }, h('p', { class: 'hint' }, 'Cargando…'));
    const wrap = h(
      'div',
      { class: 'sheet-wrap' },
      h('div', { class: 'sheet-back', onClick: close }),
      h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Mensajes programados' }, h('div', { class: 'sheet-head' }, h('h2', null, 'Mensajes programados')), listEl),
    );
    root.append(wrap);
    document.addEventListener('keydown', onKey);
    const paintList = (items) => {
      listEl.replaceChildren(
        items.length
          ? h(
              'div',
              { class: 'sched-list' },
              ...items.map((s) =>
                h(
                  'div',
                  { class: 'sched-row' },
                  h('div', { class: 'sched-t' }, h('p', null, previewOf(s.body)), h('span', null, new Date(s.sendAt).toLocaleString())),
                  h('button', {
                    class: 'icon-btn',
                    type: 'button',
                    'aria-label': 'Cancelar mensaje programado',
                    onClick: async () => {
                      try {
                        await api('DELETE', `/api/chats/${encodeURIComponent(other.username)}/schedule/${s.id}`);
                        paintList(items.filter((it) => it.id !== s.id));
                        toast('Cancelado');
                      } catch (err) {
                        toast(err.message, true);
                      }
                    },
                  }, icon('trash', 18)),
                ),
              ),
            )
          : h('p', { class: 'hint' }, 'No tienes ningún mensaje programado en este chat.'),
      );
    };
    try {
      const { scheduled } = await api('GET', `/api/chats/${encodeURIComponent(other.username)}/schedule`);
      paintList(scheduled);
    } catch (err) {
      listEl.replaceChildren(h('p', { class: 'hint' }, err.message));
    }
  }

  async function openPins() {
    const listEl = h('div', { class: 'pin-list' });
    const close = () => { wrap.remove(); document.removeEventListener('keydown', onKey); };
    const onKey = (e) => e.key === 'Escape' && close();
    const row = (m) => h('div', { class: 'pin-row' },
      avatar(m.mine ? store.me : other, { size: 32 }),
      h('button', { class: 'body', type: 'button', style: { background: 'none', border: '0', 'text-align': 'left', padding: '0', cursor: 'pointer' }, onClick: () => { close(); jumpTo(m.id); } },
        h('div', { class: 'head' }, h('b', null, m.mine ? 'Tú' : other.name), h('time', null, hour(m.at))),
        h('div', { class: 'text' }, previewOf(m.body)),
      ),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Quitar de fijados', onClick: async () => {
        try {
          await api('DELETE', `/api/chats/${encodeURIComponent(other.username)}/messages/${m.id}/pin`);
          const own = messages.find((x) => x.id === m.id);
          if (own) { own.pinned = false; paint(); }
          await loadPins();
        } catch (err) {
          toast(err.message, true);
        }
        close();
        openPins();
      } }, icon('close', 16)),
    );
    const wrap = h(
      'div',
      { class: 'sheet-wrap' },
      h('div', { class: 'sheet-back', onClick: close }),
      h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Mensajes fijados' }, h('div', { class: 'sheet-head' }, h('h2', null, 'Mensajes fijados')), listEl),
    );
    root.append(wrap);
    document.addEventListener('keydown', onKey);
    await loadPins();
    listEl.replaceChildren(...(pins.length ? pins.map(row) : [h('p', { class: 'hint' }, 'Todavía no hay mensajes fijados en este chat.')]));
  }

  async function jumpTo(id) {
    // Si es más antiguo que lo cargado, se piden páginas anteriores (como mucho 20).
    for (let i = 0; i < 20 && !list.querySelector(`.msg[data-id="${id}"]`) && more; i += 1) await loadOlder();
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

  /** El "+" del menú de reacciones: el mismo panel de stickers (catálogo + propios) que ya se usa
   *  para reaccionar a una publicación del feed, reutilizado aquí para reaccionar a un mensaje —
   *  como hoja inferior (mismo patrón ya usado en este archivo para programar mensajes), no como un
   *  panel flotante suelto, que quedaría mal posicionado fuera del compositor para el que se diseñó. */
  async function openStickerReactPicker(m) {
    const close = () => { wrap.remove(); document.removeEventListener('keydown', onKey); };
    const onKey = (e) => e.key === 'Escape' && close();
    const body = h('div', { class: 'stack', style: { padding: '0 16px 16px' } }, h('p', { class: 'hint' }, 'Cargando…'));
    const wrap = h(
      'div',
      { class: 'sheet-wrap' },
      h('div', { class: 'sheet-back', onClick: close }),
      h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Reaccionar con un sticker' }, h('div', { class: 'sheet-head' }, h('h2', null, 'Reaccionar con un sticker')), body),
    );
    root.append(wrap);
    document.addEventListener('keydown', onKey);
    try {
      const { stickers: catalog } = await getDecor();
      body.replaceChildren(stickerPanel(catalog, store.me?.tier ?? 0, (st) => { close(); react(m, st.custom ? `:cs:${st.token}:` : `:stk:${st.id}:`); }));
    } catch (err) {
      close();
      toast(err.message, true);
    }
  }

  function openMsgMenu(m, el) {
    if (!canAct(m)) return;
    const previous = document.activeElement;
    const close = () => { wrap.remove(); document.removeEventListener('keydown', onKey); previous?.focus?.(); };
    const onKey = (e) => e.key === 'Escape' && close();
    const myEmoji = (m.reactions ?? []).find((r) => r.mine)?.emoji;
    const item = (label, ic, fn, cls) => h('button', { class: cls ?? null, type: 'button', onClick: () => { close(); fn(); } }, h('span', null, label), icon(ic, 19));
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
    const panel = h(
      'div',
      { class: `mmenu ${m.mine ? 'mine' : 'them'}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Opciones del mensaje' },
      !blocked && h('div', { class: 'mmenu-bar', role: 'group', 'aria-label': 'Reaccionar' },
        ...MSG_REACTIONS.map((e) => h('button', { type: 'button', class: e === myEmoji ? 'on' : null, 'aria-label': e === myEmoji ? `Quitar ${e}` : `Reaccionar ${e}`, 'aria-pressed': String(e === myEmoji), onClick: () => { close(); react(m, e); } }, e)),
        // 23-dic, "un + donde se pueda colocar cualquier sticker": igual que al reaccionar a una
        // publicación del feed, no limitado a los 6 de toque rápido — abre el mismo panel de stickers.
        h('button', { type: 'button', class: 'mmenu-more', 'aria-label': 'Reaccionar con cualquier sticker', onClick: () => { close(); openStickerReactPicker(m); } }, icon('plus', 18)),
      ),
      h(
        'div',
        { class: 'mmenu-list' },
        !blocked && item('Responder', 'reply', () => startReply(m)),
        !blocked && item(m.pinned ? 'Quitar de fijados' : 'Fijar mensaje', m.pinned ? 'close' : 'pin', togglePin),
        isPlainText(m) && navigator.clipboard && item('Copiar', 'copy', () => navigator.clipboard.writeText(m.body).then(() => toast('Mensaje copiado'), () => toast('No se pudo copiar', true))),
        canForward(m) && item('Reenviar', 'share', () => openForward(m)),
        canForward(m) && item(starred.has(m.id) ? 'Quitar de destacados' : 'Destacar', 'star', () => toggleStar(m)),
        (m.reactions ?? []).length > 0 && item('Ver reacciones', 'heart', () => openReactionList(m)),
        m.mine && isPlainText(m) && !blocked && item('Editar', 'edit', () => startEdit(m)),
        item('Seleccionar', 'check', () => select(m)),
        !m.mine && item('Denunciar', 'flag', () => openReport(root, other, m), 'danger'),
        item('Eliminar', 'trash', () => openDelete(m), 'danger'),
      ),
    );
    // la burbuja elegida queda nítida por encima del fondo difuminado (una copia en su mismo sitio),
    // para que se vea claro a qué mensaje van la reacción o la respuesta
    const box = root.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    const focus = el.cloneNode(true);
    focus.classList.remove('new', 'flash', 'swiping', 'swipe-armed', 'swipe-back');
    focus.classList.add('mmenu-focus');
    focus.removeAttribute('data-id');
    focus.setAttribute('aria-hidden', 'true');
    Object.assign(focus.style, { top: `${r.top - box.top}px`, left: `${r.left - box.left}px`, width: `${r.width}px` });
    const wrap = h('div', { class: 'mmenu-wrap' }, h('div', { class: 'mmenu-back', onClick: close }), focus, panel);
    root.append(wrap);
    // colocarlo pegado a la burbuja: encima si cabe; si no, debajo; siempre dentro de la pantalla
    const pw = panel.offsetWidth;
    const ph = panel.offsetHeight;
    const pad = 12;
    let top = r.top - box.top - ph - 8;
    if (top < pad + 56) top = r.bottom - box.top + 8;
    top = Math.max(pad, Math.min(top, box.height - ph - pad));
    let left = m.mine ? r.right - box.left - pw : r.left - box.left;
    left = Math.max(pad, Math.min(left, box.width - pw - pad));
    panel.style.top = `${top}px`;
    panel.style.left = `${left}px`;
    document.addEventListener('keydown', onKey);
    (panel.querySelector('.mmenu-bar button') ?? panel.querySelector('.mmenu-list button'))?.focus({ preventScroll: true });
  }

  /** Gestos de una burbuja: menú (pulsación larga / clic derecho), deslizar para responder, doble toque ❤️. */
  function wireMsg(el, m) {
    let timer = null;
    let sx = 0, sy = 0;
    const cancelSwipe = swipeToReply(el, () => h('span', { class: 'swipe-ic', 'aria-hidden': 'true' }, icon('reply', 15)), () => !blocked, () => startReply(m));
    el.addEventListener('contextmenu', (e) => { e.preventDefault(); openMsgMenu(m, el); });
    el.addEventListener('touchstart', (e) => {
      const t = e.touches[0];
      sx = t.clientX; sy = t.clientY;
      timer = setTimeout(() => { timer = null; cancelSwipe(); navigator.vibrate?.(8); openMsgMenu(m, el); }, 450);
    }, { passive: true });
    const stop = () => { clearTimeout(timer); timer = null; };
    el.addEventListener('touchmove', (e) => { const t = e.touches[0]; if (timer && Math.hypot(t.clientX - sx, t.clientY - sy) > 8) stop(); }, { passive: true });
    el.addEventListener('touchend', stop);
    el.addEventListener('touchcancel', stop);
    el.addEventListener('dblclick', (e) => {
      if (e.target.closest('button, a, .voice-note')) return;
      window.getSelection?.()?.removeAllRanges();
      if (!(m.reactions ?? []).some((r) => r.mine && r.emoji === '❤️')) react(m, '❤️');
    });
  }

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

  // Buscar en el chat (26-dic): solo texto normal. Al tocar un resultado, se carga lo necesario y se va a él.
  function openSearch() {
    let timer = null;
    const input = h('input', { class: 'input', type: 'search', placeholder: 'Buscar en esta conversación', 'aria-label': 'Buscar en esta conversación', autocomplete: 'off', enterkeyhint: 'search' });
    const results = h('div', { class: 'search-results' }, h('p', { class: 'hint' }, 'Escribe al menos 2 letras.'));
    const closeSheet = openSheet(root, 'Buscar en el chat', h('div', { class: 'stack' }, h('div', { class: 'search-field' }, input), results));
    const run = async () => {
      const q = input.value.trim();
      if (q.length < 2) { results.replaceChildren(h('p', { class: 'hint' }, 'Escribe al menos 2 letras.')); return; }
      try {
        const d = await api('GET', `/api/chats/${encodeURIComponent(other.username)}/search?q=${encodeURIComponent(q)}`);
        if (input.value.trim() !== q) return; // llegó tarde: ya hay otra búsqueda en marcha
        if (!d.messages.length) { results.replaceChildren(h('p', { class: 'hint' }, 'No hay mensajes con eso.')); return; }
        results.replaceChildren(...d.messages.map((m) => h('button', { class: 'search-row', type: 'button', onClick: () => { closeSheet(); jumpTo(m.id); } },
          h('b', null, m.mine ? 'Tú' : other.name),
          h('span', null, m.body),
          h('time', { datetime: new Date(m.at).toISOString() }, `${dayLabel(m.at)} · ${hour(m.at)}`))));
      } catch (err) {
        toast(err.message, true);
      }
    };
    input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(run, 250); });
    setTimeout(() => input.focus(), 50);
  }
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
  // Lista de mis mensajes destacados aquí; al tocar uno, se va a él.
  async function openStarred() {
    const body2 = h('div', { class: 'search-results' }, h('p', { class: 'hint' }, 'Cargando…'));
    const closeSheet = openSheet(root, 'Mensajes destacados', body2);
    try {
      const d = await api('GET', `/api/chats/${encodeURIComponent(other.username)}/starred`);
      if (!d.messages.length) {
        body2.replaceChildren(h('p', { class: 'hint' }, 'Aún no hay mensajes destacados aquí. Abre el menú de un mensaje y elige Destacar.'));
        return;
      }
      body2.replaceChildren(...d.messages.map((m) => h('button', { class: 'search-row', type: 'button', onClick: () => { closeSheet(); jumpTo(m.id); } },
        h('b', null, m.mine ? 'Tú' : other.name),
        h('span', null, m.body),
        h('time', { datetime: new Date(m.at).toISOString() }, `${dayLabel(m.at)} · ${hour(m.at)}`))));
    } catch (err) {
      closeSheet();
      toast(err.message, true);
    }
  }
  const openTimer = () => pickOne(root, 'Mensajes temporales', [
    { id: 0, label: 'No' },
    ...[86400, 604800, 7776000].map((s) => ({ id: s, label: timerText(s) })),
  ], timer, async (seconds) => {
    try { await api('PUT', `/api/chats/${encodeURIComponent(other.username)}/timer`, { seconds }); } catch (err) { toast(err.message, true); }
  }, 'Los mensajes que enviéis a partir de ahora desaparecerán para los dos cuando pase ese tiempo.');
  const select = messageSelect({ root, list, find: (id) => messages.find((m) => m.id === id), actions: [
    { ic: 'share', label: 'Reenviar', can: (ms) => ms.every(canForward), run: (ms, stop) => openSendTo(root, 'Reenviar a…', ms.map((m) => m.body), { onSent: stop }) },
    { ic: 'copy', label: 'Copiar', can: (ms) => ms.some(isPlainText), run: (ms, stop) => navigator.clipboard.writeText(ms.filter(isPlainText).map((m) => m.body).join('\n')).then(() => { toast('Copiado'); stop(); }, () => toast('No se pudo copiar', true)) },
    { ic: 'trash', label: 'Eliminar', danger: true, run: (ms, stop) => openDelete(ms, stop) },
  ] });
  const changeMute = () => toggleMute(root, muted, async (on, hours) => { muted = (await api('PUT', `/api/chats/${encodeURIComponent(other.username)}/mute`, { on, hours })).muted; });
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

  function msgEl(m, cls) {
    const timed = timerOf(m.body);
    if (timed != null) return h('div', { class: 'sys', role: 'status', 'data-id': m.id }, h('b', null, m.mine ? 'Tú' : other.name), timed ? ` ${m.mine ? 'activaste' : 'activó'} los mensajes temporales: ${timerText(timed)}` : ` ${m.mine ? 'desactivaste' : 'desactivó'} los mensajes temporales`);
    // Borrado para todos (26-dic): aviso neutro, sin menú, reacciones ni contenido.
    if (m.deleted) {
      return h('div', { class: `msg ${m.mine ? 'mine' : 'them'} deleted${cls}`, 'data-id': typeof m.id === 'number' ? m.id : null }, deletedNote(deletedLabel(m.mine ? 'me' : 'sender')), metaLine(m));
    }
    const voice = m.voicePreview ?? voiceNoteOf(m.body);
    const photo = m.photoPreview ?? photoOf(m.body);
    const voiceSrc = m.voicePreview ? m.voicePreview.url : voice ? `/api/voice-note/${voice.token}` : null;
    const reacts = m.reactions ?? [];
    const total = reacts.reduce((n, r) => n + r.count, 0);
    const myReact = reacts.find((r) => r.mine);
    const el = h(
      'div',
      { class: `msg ${m.mine ? 'mine' : 'them'}${cls}${m.failed ? ' failed' : ''}${m.pending ? ' pending' : ''}${total ? ' has-reacts' : ''}${voice ? ' voice-msg' : photo ? ' photo' : stickerOf(m.body, stickers) || customToken(m.body) || SHARE_RE.test(m.body) || STORY_SHARE_RE.test(m.body) || TTT_RE.test(m.body) ? ' sticker' : ''}`, 'data-id': typeof m.id === 'number' ? m.id : null, ...(m.failed ? { role: 'button', tabindex: '0', 'aria-label': 'No se envió. Toca para reintentar', onClick: () => retry(m), onKeydown: (e) => e.key === 'Enter' && retry(m) } : {}) },
      m.replyTo && quoteEl(m.replyTo, m.replyTo.mine ? 'Tú' : other.name, previewOf(m.replyTo.body), jumpTo),
      photo ? photoEl(photo, { onOpen: () => openPhotos(m) }) : voice ? voiceNoteEl(voiceSrc, voice.ms, !!m.voicePreview && m.pending) : stickerOf(m.body, stickers) ? stickerEl(stickerOf(m.body, stickers), { big: true }) : customStickerEl(m.body) ?? sharedPostEl(m.body) ?? sharedStoryEl(m.body) ?? tttCardEl(m.body) ?? m.body,
      metaLine(m, { status: true }),
      reactsEl(reacts.map((x) => ({ thumb: reactionThumb(x.emoji, stickers) ?? x.emoji, label: stickerOf(x.emoji, stickers)?.label ?? x.emoji, count: x.count, mine: x.mine })), { pop: poppedReact === m.id, onClick: () => (myReact ? react(m, myReact.emoji) : openMsgMenu(m, el)) }),
      canAct(m) && h(
        'div',
        { class: 'mhover' },
        !blocked && h('button', { type: 'button', 'aria-label': 'Reaccionar', title: 'Reaccionar', onClick: (e) => { e.stopPropagation(); openMsgMenu(m, el); } }, icon('smile', 18)),
        !blocked && h('button', { type: 'button', 'aria-label': 'Responder', title: 'Responder', onClick: (e) => { e.stopPropagation(); startReply(m); } }, icon('reply', 18)),
        h('button', { type: 'button', 'aria-label': 'Más opciones del mensaje', title: 'Más', onClick: (e) => { e.stopPropagation(); openMsgMenu(m, el); } }, icon('more', 18)),
      ),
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
    if (lastTimer && timerOf(lastTimer.body) !== timer) { timer = timerOf(lastTimer.body); paintHead(); }
    const nearBottom = firstPaint || list.scrollHeight - list.scrollTop - list.clientHeight < 120;
    const prevHeight = list.scrollHeight;
    const prevTop = list.scrollTop;
    list.replaceChildren();
    list.append(more ? h('button', { class: 'older', type: 'button', onClick: loadOlder }, 'Cargar mensajes anteriores') : introEl());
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
    if (mode === 'older') list.scrollTop = list.scrollHeight - prevHeight;
    else if (firstPaint && sepEl) list.scrollTop += sepEl.getBoundingClientRect().top - list.getBoundingClientRect().top - 12; // al abrir, se ve el primer no leído (como WhatsApp)
    else if (mode === 'bottom' || nearBottom) { list.scrollTop = list.scrollHeight; slide(messages.length - animFrom, prevTop); }
    firstPaint = false;
  }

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
  async function deliver(temp) {
    try {
      // Responder a una solicitud de mensaje también la acepta, como en Instagram — sin obligar a
      // tocar "Aceptar" aparte si de todas formas ya se está contestando.
      if (request?.pendingFromThem) {
        api('POST', `/api/chats/${encodeURIComponent(other.username)}/requests/accept`).then(() => { request = null; paintRequestBar(); }).catch(() => {});
      }
      const { message, link: l, level, levelUp } = await api('POST', `/api/chats/${encodeURIComponent(other.username)}/messages`, { body: temp.body, replyTo: temp.replyTo?.id ?? null });
      link = l;
      paintLink();
      loadPet();
      if (store.me && level) store.me.level = level;
      if (levelUp?.link) levelUpFx({ title: 'Vuestro vínculo sube de nivel', subtitle: `con ${other.name}`, level: levelUp.link, color: TIERS[l.tier]?.color ?? '#4F5DF0', label: 'Vínculo' });
      else if (levelUp?.self) levelUpFx({ title: `¡Subiste al nivel ${levelUp.self}!`, subtitle: 'Sigue hablando para desbloquear más estilos', level: levelUp.self, color: '#4F5DF0' });
      const i = messages.indexOf(temp);
      if (messages.some((m) => m.id === message.id)) {
        // el eco por tiempo real llegó antes: solo quitamos el provisional
        if (i >= 0) messages.splice(i, 1);
      } else if (i >= 0) {
        messages[i] = message;
      }
    } catch (err) {
      temp.pending = false;
      temp.failed = true;
      temp.offline = err instanceof NetError;
      if (!temp.offline) toast(err.message, true); // sin conexión ya lo dicen la barra de arriba y el propio mensaje
    }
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
  function sendSticker(st) {
    const temp = { id: `t${++tempId}`, mine: true, body: stickerBody(st), at: Date.now(), seen: false, pending: true, replyTo: takeReply(), reactions: [] };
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

  // ---------- grabar nota de voz: mantener pulsado el micrófono + deslizar para cancelar ----------
  // Igual que WhatsApp: pointerdown empieza a grabar (sin modal), deslizar el dedo hacia la
  // izquierda arma la cancelación, soltar en ese punto cancela sin enviar; soltar en su sitio
  // para la grabación y la manda. Con mouse (ordenador) funciona igual, pulsando el botón.
  const VOICE_MAX_MS = 120_000;
  const CANCEL_PX = 80;
  function wireHoldToRecord(btn) {
    let active = null; // { recorder, infoRow, label, hint, startX, armed, pointerId }
    const fmt = (ms) => { const s = Math.floor(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
    function begin(e) {
      if (active || e.button != null && e.button !== 0) return;
      e.preventDefault();
      btn.setPointerCapture?.(e.pointerId);
      const dot = h('span', { class: 'rec-dot', 'aria-hidden': 'true' });
      const label = h('span', { class: 'rec-hold-time' }, '0:00');
      const hint = h('span', { class: 'rec-hold-hint' }, '◂ Desliza para cancelar');
      const infoRow = h('div', { class: 'rec-hold-info' }, dot, label, hint);
      composerEl.classList.add('recording');
      composerEl.insertBefore(infoRow, btn);
      btn.classList.add('recording');
      const recorder = createHoldRecorder(VOICE_MAX_MS, (elapsed) => { label.textContent = fmt(elapsed); });
      active = { recorder, infoRow, hint, startX: e.clientX, armed: false, pointerId: e.pointerId };
      recorder.start(); // si falla (sin micrófono), createHoldRecorder ya avisa con un toast
    }
    function move(e) {
      if (!active || e.pointerId !== active.pointerId) return;
      const dx = Math.min(0, e.clientX - active.startX);
      active.infoRow.style.transform = `translateX(${dx}px)`;
      const armed = dx < -CANCEL_PX;
      if (armed !== active.armed) {
        active.armed = armed;
        active.infoRow.classList.toggle('cancel-armed', armed);
        active.hint.textContent = armed ? 'Suelta para cancelar' : '◂ Desliza para cancelar';
      }
    }
    async function end(e) {
      if (!active || e.pointerId !== active.pointerId) return;
      const { recorder, infoRow, armed } = active;
      active = null;
      btn.classList.remove('recording');
      infoRow.remove();
      composerEl.classList.remove('recording');
      const clip = await recorder.stop(armed);
      if (clip) sendVoiceBlob(clip.blob, clip.ms);
    }
    btn.addEventListener('pointerdown', begin);
    btn.addEventListener('pointermove', move);
    btn.addEventListener('pointerup', end);
    btn.addEventListener('pointercancel', end);
  }
  // ---------- fotos ----------
  function sendPhotos(shots, caption) {
    const replyTo = replyingTo ? { id: replyingTo.id, mine: replyingTo.mine, body: replyingTo.body } : null;
    replyingTo = null;
    paintReplyBar();
    const temps = shots.map((s, i) => ({ id: `t${++tempId}`, mine: true, body: '', photoPreview: { token: '', src: s.url, w: s.w, h: s.h, caption: i === 0 ? caption : '', video: s.videoUrl, secs: s.secs }, photoBlob: photoBody(s), clip: clipHeaders(s), replyTo: i === 0 ? replyTo : null, at: Date.now(), seen: false, pending: true }));
    messages.push(...temps);
    paint('bottom');
    // De una en una: así llegan en el orden en que se eligieron.
    temps.reduce((before, t) => before.then(() => deliverPhoto(t)), Promise.resolve());
  }
  const deliverPhoto = (temp) => deliverFile(temp, 'image', temp.photoBlob, { ...photoHeaders(temp.photoPreview.caption, temp.replyTo?.id), ...temp.clip }, temp.photoPreview.src);
  const deliverVoice = (temp, blob, ms) => deliverFile(temp, 'voice', blob, { 'X-Voice-Duration-Ms': String(ms), ...(temp.replyTo ? { 'X-Reply-To': String(temp.replyTo.id) } : {}) }, temp.voicePreview.url);
  /** Abre la foto tocada y deja pasar por las demás de la conversación. */
  function openPhotos(m) {
    const all = messages.filter((x) => !x.deleted && (x.photoPreview || photoOf(x.body)));
    openPhotoViewer(all.map((x) => ({ photo: x.photoPreview ?? photoOf(x.body), who: x.mine ? 'Tú' : other.name, at: x.at })), all.indexOf(m));
  }
  async function openGallery() {
    const { images } = await api('GET', `/api/chats/${encodeURIComponent(other.username)}/images`).catch((err) => { toast(err.message, true); return { images: null }; });
    if (!images) return;
    const list = images.map((x) => ({ photo: photoOf(x.body), who: x.mine ? 'Tú' : other.name, at: x.at }));
    openSheet(root, 'Fotos y vídeos', list.length ? h('div', { class: 'gal' }, ...list.map((x, i) => h('button', { type: 'button', 'aria-label': `Foto de ${x.who}`, onClick: () => openPhotoViewer(list, i) }, h('img', { src: x.photo.src, alt: '', loading: 'lazy' }), x.photo.secs && h('i', { 'aria-hidden': 'true' }, icon('play', 22))))) : h('p', { class: 'hint' }, 'Las fotos y los vídeos que os mandéis aparecerán aquí.'));
  }
  async function deliverFile(temp, kind, blob, headers, localUrl) {
    try {
      const { message, link: l, level, levelUp } = await upload('PUT', `/api/chats/${encodeURIComponent(other.username)}/${kind}`, blob, headers);
      link = l;
      paintLink();
      loadPet();
      if (store.me && level) store.me.level = level;
      if (levelUp?.link) levelUpFx({ title: 'Vuestro vínculo sube de nivel', subtitle: `con ${other.name}`, level: levelUp.link, color: TIERS[l.tier]?.color ?? '#4F5DF0', label: 'Vínculo' });
      else if (levelUp?.self) levelUpFx({ title: `¡Subiste al nivel ${levelUp.self}!`, subtitle: 'Sigue hablando para desbloquear más estilos', level: levelUp.self, color: '#4F5DF0' });
      URL.revokeObjectURL(localUrl);
      const i = messages.indexOf(temp);
      if (messages.some((m) => m.id === message.id)) {
        if (i >= 0) messages.splice(i, 1);
      } else if (i >= 0) {
        messages[i] = message;
      }
    } catch (err) {
      temp.pending = false;
      temp.failed = true;
      toast(err.message, true);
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
    else deliver(m);
  }

  const draftId = `u:${other.username}`;
  input.value = draftOf(draftId);
  requestAnimationFrame(autoGrow);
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
      const wasNear = isNearBottom();
      if (m.mine) {
        // mensaje mío escrito desde otra pestaña o dispositivo
        const pending = messages.find((x) => x.pending && x.body === m.body);
        if (pending) messages[messages.indexOf(pending)] = m;
        else messages.push(m);
      } else {
        messages.push(m);
        clearTimeout(typingTimer);
        typingTimer = null;
        markRead();
      }
      paint();
      if (!m.mine) setAway(wasNear ? 0 : awayCount + 1);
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
      if (ev.levelUp) levelUpFx({ title: 'Vuestro vínculo sube de nivel', subtitle: `con ${other.name}`, level: ev.levelUp, color: TIERS[ev.link.tier]?.color ?? '#4F5DF0', label: 'Vínculo' });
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
      if (list.scrollHeight - list.scrollTop - list.clientHeight < 120) list.scrollTop = list.scrollHeight;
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
        const left = messages.filter((m) => m.pending || m.failed);
        // Lo que se quedó sin enviar por falta de conexión sale ahora solo, salvo que sí hubiera llegado.
        const arrived = (t) => d.messages.some((m) => m.mine && m.body === t.body && m.at >= t.at - 5000);
        messages = [...d.messages, ...left.filter((t) => !(t.offline && t.body && arrived(t)))];
        for (const t of messages) if (t.offline && t.failed && t.body) retry(t);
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
  paint();
  markRead();
  if (focusMessageId) requestAnimationFrame(() => jumpTo(focusMessageId));
  if (matchMedia('(pointer: fine)').matches) input.focus();

  return () => {
    store.openChat = null;
    closePanel?.();
    clearTimeout(typingTimer);
    document.removeEventListener('visibilitychange', onVisible);
    for (const off of offs) off();
  };
}
