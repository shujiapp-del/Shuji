// Pantalla: conversación 1 a 1 en tiempo real.
import { api, bus, getDecor, refreshChats, sendEvent, store, upload } from './core.js';
import { stickerButton, stickerEl, stickerOf } from './decor.js';
import { createHoldRecorder, customStickerEl, customToken, stickerBody } from './mystickers.js';
import { SHARE_RE, sharedPostEl } from './views-feed.js';
import { STORY_SHARE_RE, sharedStoryEl } from './views-stories.js';
import { TIERS, openPetPanel, petSvg, playAction } from './pet.js';
import { levelUpFx } from './fx.js';
import { openReport, setBlocked } from './safety.js';
import { backgroundLayer, openBackgroundPicker } from './views-bg.js';
import { inCall, startCall } from './calls.js';
import { avatar, businessMark, dayLabel, h, hour, icon, lastSeenText, levelBar, levelPill, nameWithMarks, notableMark, officialMark, personVerifiedMark, premiumStar, toast } from './dom.js';

// ---------- nota de voz: «:voice:token:ms:» dentro del cuerpo del mensaje ----------
// Reproductor estilo WhatsApp: forma de onda real (decodificada del audio), botón redondo
// y control de velocidad 1×/1.5×/2× — en vez de la barra de progreso plana anterior.
const VOICE_RE = /^:voice:([a-z0-9]{16}):(\d{1,6}):$/;
const voiceNoteOf = (body) => { const m = VOICE_RE.exec(body ?? ''); return m ? { token: m[1], ms: Number(m[2]) } : null; };
const fmtVoiceDur = (ms) => `0:${String(Math.max(0, Math.round(ms / 1000))).padStart(2, '0')}`;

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

function voiceNoteEl(src, ms, pending) {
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

export async function chatView(root, username) {
  let other;
  let messages = []; // {id, mine, body, at, seen, pending?, failed?}
  let more = false;
  let link = null;
  let pet = null;
  let greeted = false;
  let blocked = false;
  let closePanel = null;
  let typingTimer = null;
  let lastTypingSent = 0;
  let tempId = 0;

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
  link = data.link;
  blocked = !!data.blocked;
  store.openChat = other.username;

  // ---------- estructura ----------
  // Cabecera (rediseño 29-nov): antes nivel, racha y mascota iban en fila junto a los botones y, en un
  // móvil normal, se comían el nombre ("V.") y tapaban el estado. Ahora nivel y racha van en la línea
  // pequeña bajo el nombre ("En línea · Nv 3 · 🔥4") y a la derecha solo queda la mascota.
  const statusEl = h('span', { class: 'st' });
  const metaEl = h('span', { class: 'hm' });
  const headWho = h('a', { class: 'who', href: `#/u/${encodeURIComponent(other.username)}` });
  const paintHead = () => {
    statusEl.className = `st${other.online ? ' on' : ''}${typingTimer ? ' typing-now' : ''}`;
    statusEl.textContent = typingTimer ? 'Escribiendo…' : lastSeenText(other);
    headWho.replaceChildren(avatar(other, { size: 40, presence: true }), h('div', { class: 't' }, h('b', { class: 'with-marks' }, ...nameWithMarks(other.name, other)), h('div', { class: 'hsub' }, statusEl, metaEl)));
  };

  const linkEl = h('div', { class: 'link' });
  const barEl = h('div', { class: 'barwrap' });
  const paintLink = () => {
    if (!link) return;
    linkEl.replaceChildren(pet && h('button', { class: 'pet-btn', type: 'button', 'aria-label': `Mascota ${pet.name}`, onClick: () => { closePanel?.(); closePanel = openPetPanel(root, other.username, pet, (next) => { pet = next; paintLink(); }, (action) => playAction(linkEl.querySelector('.pet'), action)); } }, petSvg(pet, link.tier, 34)));
    metaEl.replaceChildren(levelPill(link), link.streak > 0 && h('span', { class: 'streak', title: `Racha de ${link.streak} ${link.streak === 1 ? 'día' : 'días'} seguidos hablando` }, `🔥${link.streak}`));
    metaEl.setAttribute('aria-label', `Nivel ${link.level}${link.streak > 0 ? `, racha de ${link.streak} días` : ''}`);
    barEl.replaceChildren(levelBar(link));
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
      setTimeout(() => playAction(linkEl.querySelector('.pet'), 'wave'), 600);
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
  const input = h('textarea', { id: 'msg', rows: '1', maxlength: '2000', placeholder: 'Escribe un mensaje', 'aria-label': 'Escribe un mensaje', enterkeyhint: 'send' });
  const sendBtn = h('button', { class: 'send', type: 'button', 'aria-label': 'Enviar', disabled: true }, icon('send', 22));

  let stickers = [];
  getDecor().then((d) => { stickers = d.stickers; paint(); }).catch(() => {});
  const composerEl = h('div', { class: 'composer dm' });
  const micBtn = h('button', { class: 'icon-btn mic-hold', type: 'button', 'aria-label': 'Mantén pulsado para grabar una nota de voz' }, icon('mic', 20));
  wireHoldToRecord(micBtn);
  function paintComposer() {
    composerEl.classList.toggle('blocked', blocked);
    composerEl.replaceChildren(
      ...(blocked
        ? [h('p', { class: 'blocked-note' }, `Has bloqueado a ${other.name}.`), h('button', { class: 'btn line', type: 'button', onClick: toggleBlock }, 'Desbloquear')]
        : [stickerButton(composerEl, (st) => sendSticker(st)), input, micBtn, sendBtn]),
    );
  }
  paintComposer();

  root.classList.add('fixed');
  root.append(
    bgSlot,
    h('header', { class: 'chat-head dm' }, h('a', { class: 'icon-btn', href: '#/', 'aria-label': 'Volver a los chats' }, icon('back')), headWho, linkEl, !blocked && h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Llamada de voz', onClick: () => callOther(false) }, icon('phone', 19)), h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Más opciones', onClick: openMenu }, icon('more')), barEl),
    list,
    composerEl,
  );

  // ---------- menú: denunciar y bloquear ----------
  function openMenu() {
    const previous = document.activeElement;
    const close = () => {
      menu.remove();
      document.removeEventListener('keydown', onKey);
      previous?.focus?.();
    };
    const onKey = (e) => e.key === 'Escape' && close();
    const item = (label, ic, fn) => h('button', { class: 'menu-item', type: 'button', onClick: () => { close(); fn(); } }, icon(ic, 20), label);
    const menu = h(
      'div',
      { class: 'sheet-wrap' },
      h('div', { class: 'sheet-back', onClick: close }),
      h(
        'div',
        { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Opciones' },
        h('div', { class: 'sheet-head' }, h('h2', { style: { 'padding-left': '12px' } }, other.name)),
        !blocked && item('Videollamada', 'video', () => callOther(true)),
        item('Ver perfil', 'user', () => (location.hash = `#/u/${encodeURIComponent(other.username)}`)),
        item('Fondo del chat', 'image', () => openBackgroundPicker(root, { title: 'Fondo del chat', base: `/api/chats/${encodeURIComponent(other.username)}`, canSet: !blocked, onChanged: (next) => { bg = next; paintBg(); } })),
        item('Denunciar', 'flag', () => openReport(root, other)),
        item(blocked ? 'Desbloquear' : 'Bloquear', 'block', toggleBlock),
      ),
    );
    root.append(menu);
    document.addEventListener('keydown', onKey);
    menu.querySelector('.menu-item')?.focus();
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

  // mantén pulsado (o clic derecho) un mensaje de la otra persona para denunciarlo
  function reportable(m) {
    let timer = null;
    const ask = () => openReport(root, other, m);
    return {
      title: 'Mantén pulsado para denunciar',
      onContextmenu: (e) => { e.preventDefault(); ask(); },
      onTouchstart: () => { timer = setTimeout(ask, 600); },
      onTouchend: () => clearTimeout(timer),
      onTouchmove: () => clearTimeout(timer),
      onTouchcancel: () => clearTimeout(timer),
    };
  }

  // ---------- pintar mensajes ----------
  let typingEl = null;
  let firstPaint = true;
  let seenLen = null; // solo se anima la entrada de los mensajes nuevos, no se repite al repintar
  // modo: 'older' mantiene la posición al cargar anteriores, 'bottom' baja siempre
  function paint(mode) {
    const nearBottom = firstPaint || list.scrollHeight - list.scrollTop - list.clientHeight < 120;
    const prevHeight = list.scrollHeight;
    list.replaceChildren();
    if (more) list.append(h('button', { class: 'older', type: 'button', onClick: loadOlder }, 'Cargar mensajes anteriores'));
    const animFrom = seenLen === null || mode === 'older' ? messages.length : seenLen;
    seenLen = messages.length;
    let lastDay = '';
    let prev = null;
    for (const [i, m] of messages.entries()) {
      const next = messages[i + 1];
      const near = (a, b) => a && b && a.mine === b.mine && Math.abs(b.at - a.at) < 5 * 60 * 1000 && dayLabel(a.at) === dayLabel(b.at);
      const cls = `${near(prev, m) ? ' cont' : ''}${near(m, next) ? ' more' : ''}${i >= animFrom ? ' new' : ''}`;
      prev = m;
      const label = dayLabel(m.at);
      if (label !== lastDay) {
        list.append(h('div', { class: 'day' }, label));
        lastDay = label;
      }
      const voice = m.voicePreview ?? voiceNoteOf(m.body);
      const voiceSrc = m.voicePreview ? m.voicePreview.url : voice ? `/api/voice-note/${voice.token}` : null;
      list.append(
        h(
          'div',
          { class: `msg ${m.mine ? 'mine' : 'them'}${cls}${m.failed ? ' failed' : ''}${voice ? ' voice-msg' : stickerOf(m.body, stickers) || customToken(m.body) || SHARE_RE.test(m.body) || STORY_SHARE_RE.test(m.body) ? ' sticker' : ''}`, ...(!m.mine && typeof m.id === 'number' ? reportable(m) : {}), ...(m.failed ? { role: 'button', tabindex: '0', 'aria-label': 'No se envió. Toca para reintentar', onClick: () => retry(m), onKeydown: (e) => e.key === 'Enter' && retry(m) } : {}) },
          voice ? voiceNoteEl(voiceSrc, voice.ms, !!m.voicePreview && m.pending) : stickerOf(m.body, stickers) ? stickerEl(stickerOf(m.body, stickers), { big: true }) : customStickerEl(m.body) ?? sharedPostEl(m.body) ?? sharedStoryEl(m.body) ?? m.body,
          h('time', { datetime: new Date(m.at).toISOString() }, hour(m.at)),
        ),
      );
    }
    const lastMine = [...messages].reverse().find((m) => m.mine);
    if (lastMine && messages[messages.length - 1] === lastMine) {
      // tres estados, como WhatsApp: Enviado (solo salió de aquí) → Entregado (llegó de verdad al
      // otro aparato, esté mirando el chat o no) → Visto (lo abrió). Cada uno incluye al anterior.
      const text = lastMine.failed ? 'No se envió. Toca el mensaje para reintentar' : lastMine.pending ? 'Enviando…' : lastMine.seen ? 'Visto' : lastMine.delivered ? 'Entregado' : 'Enviado';
      list.append(h('div', { class: 'receipt' }, text));
    }
    typingEl = h('div', { class: 'typing', 'aria-hidden': 'true' }, h('i'), h('i'), h('i'));
    typingEl.hidden = !typingTimer;
    list.append(typingEl);
    if (mode === 'older') list.scrollTop = list.scrollHeight - prevHeight;
    else if (mode === 'bottom' || nearBottom) list.scrollTop = list.scrollHeight;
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
      const { message, link: l, level, levelUp } = await api('POST', `/api/chats/${encodeURIComponent(other.username)}/messages`, { body: temp.body });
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
      toast(err.message, true);
    }
    paint();
    refreshChats().catch(() => {});
  }

  function send() {
    const body = input.value.trim();
    if (!body) return;
    input.value = '';
    autoGrow();
    const temp = { id: `t${++tempId}`, mine: true, body, at: Date.now(), seen: false, pending: true };
    messages.push(temp);
    paint('bottom');
    deliver(temp);
  }
  function sendSticker(st) {
    const temp = { id: `t${++tempId}`, mine: true, body: stickerBody(st), at: Date.now(), seen: false, pending: true };
    messages.push(temp);
    paint('bottom');
    deliver(temp);
  }
  function sendVoiceBlob(blob, ms) {
    const url = URL.createObjectURL(blob);
    const temp = { id: `t${++tempId}`, mine: true, body: '', voicePreview: { url, ms }, voiceBlob: blob, at: Date.now(), seen: false, pending: true };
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
  async function deliverVoice(temp, blob, ms) {
    try {
      const { message, link: l, level, levelUp } = await upload('PUT', `/api/chats/${encodeURIComponent(other.username)}/voice`, blob, { 'X-Voice-Duration-Ms': String(ms) });
      link = l;
      paintLink();
      loadPet();
      if (store.me && level) store.me.level = level;
      if (levelUp?.link) levelUpFx({ title: 'Vuestro vínculo sube de nivel', subtitle: `con ${other.name}`, level: levelUp.link, color: TIERS[l.tier]?.color ?? '#4F5DF0', label: 'Vínculo' });
      else if (levelUp?.self) levelUpFx({ title: `¡Subiste al nivel ${levelUp.self}!`, subtitle: 'Sigue hablando para desbloquear más estilos', level: levelUp.self, color: '#4F5DF0' });
      URL.revokeObjectURL(temp.voicePreview.url);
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
    else deliver(m);
  }

  function autoGrow() {
    input.style.height = 'auto';
    input.style.height = `${Math.min(input.scrollHeight, 120)}px`;
    sendBtn.disabled = input.value.trim() === '';
    // como en WhatsApp: con el cuadro vacío se ve el micrófono; al escribir, el botón de enviar
    composerEl.classList.toggle('has-text', !sendBtn.disabled);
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
    }
  });
  sendBtn.addEventListener('click', send);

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
        clearTimeout(typingTimer);
        typingTimer = null;
        markRead();
      }
      paint();
      paintHead();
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
      playAction(linkEl.querySelector('.pet'), ev.action);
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
    bus.on('reconnected', async () => {
      const d = await api('GET', `/api/chats/${encodeURIComponent(other.username)}/messages`).catch(() => null);
      if (d) {
        other = d.user;
        messages = [...d.messages, ...messages.filter((m) => m.pending || m.failed)];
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
  paint();
  markRead();
  if (matchMedia('(pointer: fine)').matches) input.focus();

  return () => {
    store.openChat = null;
    closePanel?.();
    clearTimeout(typingTimer);
    document.removeEventListener('visibilitychange', onVisible);
    for (const off of offs) off();
  };
}
