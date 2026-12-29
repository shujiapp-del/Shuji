// Llamadas de voz y vídeo entre dos personas. El audio y el vídeo van directos de un aparato al otro (WebRTC); el servidor
// solo avisa y pasa la señalización (server/calls.ts). Vive en toda la app: la llamada sigue al cambiar de pantalla.
// Desde el principio se negocian tres vías (micrófono, cámara y pantalla), aunque empiece solo con voz: así la cámara se
// enciende o la pantalla se comparte en cualquier momento, sin volver a negociar.
import { api, bus } from './core.js';
import { avatar, h, icon, toast } from './dom.js';
import { hasRelay, loadRtcConfig, rtcConfig } from './rtc-config.js';

const RING_TIMEOUT_MS = 45_000;

// { id, username, name, photo, video, role: 'caller'|'callee', status: 'out'|'in'|'active', since } — since: cuándo se oyeron
let call = null;
let pc = null;
const mine = { mic: null, cam: null, screen: null }; // mis pistas
let theirs = { cam: false, screen: false }; // lo que el otro lado dice que está enviando
let facing = 'user'; // cámara del móvil: 'user' (la de delante) o 'environment'
let waiting = []; // candidatos que llegan antes de tener la descripción del otro lado
let ringTimer = null;
let clock = null;
let link = ''; // «Conectando…», «Reconectando…» o nada
let micMuted = false;
let small = false;
let overlay = null;
const remote = { cam: null, screen: null, audio: null };
let localVideo = null;

// ---------- tono: dos notas suaves, hechas aquí mismo ----------
let tone = null;
function startTone(incoming) {
  stopTone();
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const beep = () => {
      for (const [at, hz] of incoming ? [[0, 659], [.18, 784], [.36, 988]] : [[0, 440]]) {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        const t = ctx.currentTime + at;
        o.frequency.value = hz;
        g.gain.setValueAtTime(0, t);
        g.gain.linearRampToValueAtTime(incoming ? .16 : .05, t + .02);
        g.gain.exponentialRampToValueAtTime(.0001, t + (incoming ? .5 : 1));
        o.connect(g).connect(ctx.destination);
        o.start(t);
        o.stop(t + 1.1);
      }
      if (incoming) navigator.vibrate?.([300, 150, 300]);
    };
    beep();
    tone = { ctx, iv: setInterval(beep, incoming ? 2200 : 3500) };
  } catch { /* sin sonido hasta que la persona toque algo: el navegador no deja */ }
}
function stopTone() {
  if (!tone) return;
  clearInterval(tone.iv);
  tone.ctx.close().catch(() => {});
  navigator.vibrate?.(0);
  tone = null;
}

function closeCall() {
  clearTimeout(ringTimer);
  clearInterval(clock);
  stopTone();
  pc?.close();
  for (const k of Object.keys(mine)) { mine[k]?.stop(); mine[k] = null; }
  for (const el of [remote.cam, remote.screen, remote.audio, localVideo]) if (el) el.srcObject = null;
  overlay?.remove();
  document.body.classList.remove('call-docked');
  pc = overlay = call = localVideo = remote.cam = remote.screen = remote.audio = clock = null;
  waiting = [];
  theirs = { cam: false, screen: false };
  facing = 'user';
  link = '';
  micMuted = small = false;
}

const base = () => `/api/chats/${encodeURIComponent(call.username)}/call/${call.id}`;
const signal = (data) => { if (call?.id) api('POST', `${base()}/signal`, { data }).catch(() => {}); };

const camera = () => navigator.mediaDevices.getUserMedia({ video: { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 720 } } }).then((st) => st.getVideoTracks()[0]);
const why = (err, it) => new Error(err.name === 'NotFoundError' ? `No encontramos ${it} en este aparato` : `Shuji necesita permiso para usar ${it}`);
async function openMedia(video) {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('Las llamadas necesitan una conexión segura (https)');
  try { mine.mic ??= (await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })).getAudioTracks()[0]; } catch (err) { throw why(err, 'el micrófono'); }
  if (video && !mine.cam) mine.cam = await camera().catch((err) => { toast(why(err, 'la cámara').message, true); return null; }); // sin cámara se habla igual
}

const WAYS = ['mic', 'cam', 'screen'];
/** Pone mis pistas en sus vías, y las tres vías en los dos sentidos. */
async function fill() {
  const ways = pc.getTransceivers();
  for (const [i, k] of WAYS.entries()) if (ways[i]) { ways[i].direction = 'sendrecv'; await ways[i].sender.replaceTrack(mine[k]); }
}
const tell = () => signal({ type: 'state', cam: !!mine.cam, screen: !!mine.screen });

function makePeer() {
  if (pc) return;
  pc = new RTCPeerConnection(rtcConfig());
  pc.onicecandidate = (e) => { if (e.candidate) signal({ type: 'candidate', candidate: e.candidate.toJSON() }); };
  pc.ontrack = (e) => {
    const kind = WAYS[pc.getTransceivers().indexOf(e.transceiver)];
    const el = kind === 'mic' ? (remote.audio ??= new Audio()) : (remote[kind] ??= h('video', { class: `call-remote${kind === 'screen' ? ' screen' : ''}`, playsinline: true }));
    el.autoplay = true;
    if (kind !== 'mic') el.muted = true; // el sonido va aparte
    el.srcObject = new MediaStream([e.track]);
    el.play?.().catch(() => {});
    paint();
  };
  let retries = 0;
  pc.onconnectionstatechange = () => {
    if (!pc) return;
    const st = pc.connectionState;
    if (st === 'connected') { call.since ??= Date.now(); link = ''; retries = 0; tell(); } else if (st === 'disconnected') link = 'Reconectando…';
    else if (st === 'failed') {
      // Cambiar de wifi a datos corta la conexión: quien llamó la rehace antes de darla por perdida.
      if (retries++ > 2) { toast(hasRelay() ? 'Se perdió la conexión de la llamada' : 'No se pudo conectar la llamada: la red de una de las dos personas bloquea la conexión directa', true); return void hangup(); }
      link = 'Reconectando…';
      if (call.role === 'caller') offer(true).catch(() => {});
    }
    paintClock();
  };
}
async function offer(again = false) {
  if (!pc.getTransceivers().length) for (const k of ['audio', 'video', 'video']) pc.addTransceiver(k, { direction: 'sendrecv' });
  await fill();
  const d = await pc.createOffer({ iceRestart: again });
  await pc.setLocalDescription(d);
  signal({ type: 'offer', sdp: d.sdp });
}
/** La descripción del otro lado, y después los candidatos que habían llegado antes que ella. */
async function describe(d) {
  await pc.setRemoteDescription(d);
  for (const x of waiting.splice(0)) await pc.addIceCandidate(x).catch(() => {});
}
async function onSignal(ev) {
  if (!call || ev.callId !== call.id) return;
  const d = ev.data;
  try {
    if (d.type === 'offer') {
      await loadRtcConfig();
      makePeer();
      await describe({ type: 'offer', sdp: d.sdp });
      await fill();
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      signal({ type: 'answer', sdp: answer.sdp });
    } else if (d.type === 'answer') await describe({ type: 'answer', sdp: d.sdp });
    else if (d.type === 'state') { theirs = { cam: !!d.cam, screen: !!d.screen }; paint(); } else if (d.type === 'candidate') { if (pc?.remoteDescription) await pc.addIceCandidate(d.candidate); else waiting.push(d.candidate); }
  } catch { /* señalización fuera de orden: se puede colgar y volver a llamar */ }
}

// ---------- acciones ----------
export async function startCall(other, video) {
  if (call) return void toast('Ya tienes una llamada en curso', true);
  bus.emit('leaveroom'); // una sola llamada a la vez: se sale de la del grupo
  call = { id: null, username: other.username, name: other.name, photo: other.photo, video, role: 'caller', status: 'out' };
  const now = call;
  paint();
  try {
    await openMedia(video); // primero el permiso: no se hace sonar a nadie si no se le va a oír
    if (call !== now) return;
    paint();
    const { callId } = await api('POST', `/api/chats/${encodeURIComponent(other.username)}/call`, { video });
    if (call !== now) return void api('POST', `/api/chats/${encodeURIComponent(other.username)}/call/${callId}/decline`).catch(() => {}); // canceló antes de que sonara
    call.id = callId;
    startTone(false);
    ringTimer = setTimeout(() => { toast(`${other.name} no contestó`); endRing(); }, RING_TIMEOUT_MS);
  } catch (err) {
    if (call === now) closeCall();
    toast(err.message, true);
  }
}
function onRing(ev) {
  if (call) return; // el servidor no deja sonar una segunda; o es la misma, al reconectar
  call = { id: ev.callId, username: ev.from, name: ev.name, photo: ev.photo, video: ev.video, role: 'callee', status: 'in' };
  startTone(true);
  ringTimer = setTimeout(() => endRing({ timeout: true }), RING_TIMEOUT_MS);
  paint();
}
async function accept() {
  clearTimeout(ringTimer);
  stopTone();
  bus.emit('leaveroom');
  const now = call;
  call.status = 'active';
  link = 'Conectando…';
  paint();
  try {
    await openMedia(call.video);
    if (call !== now) return;
    paint();
    await api('POST', `${base()}/accept`);
    startClock();
  } catch (err) {
    if (call !== now) return;
    toast(err.message, true);
    endRing();
  }
}
/** Deja de sonar: rechazar, cancelar o que se agote el tiempo. */
function endRing(why) {
  if (!call) return;
  const url = call.id && `${base()}/decline`;
  closeCall();
  if (url) api('POST', url, why).catch(() => {});
}
function hangup() {
  if (!call) return;
  const url = `${base()}/hangup`;
  closeCall();
  api('POST', url).catch(() => {});
}
async function accepted() {
  clearTimeout(ringTimer);
  stopTone();
  call.status = 'active';
  link = 'Conectando…';
  await loadRtcConfig();
  makePeer();
  startClock();
  await offer();
}
const put = (kind) => pc?.getTransceivers()[WAYS.indexOf(kind)]?.sender.replaceTrack(mine[kind]).catch(() => {});
function toggleMic() { micMuted = !micMuted; if (mine.mic) mine.mic.enabled = !micMuted; paint(); }
async function toggleCam() {
  const now = call;
  if (mine.cam) { mine.cam.stop(); mine.cam = null; } else {
    try { const t = await camera(); if (call !== now) return void t.stop(); mine.cam = t; } catch (err) { return void toast(why(err, 'la cámara').message, true); }
  }
  await put('cam');
  tell();
  paint();
}
/** En el móvil, de la cámara de delante a la de detrás. */
async function flip() {
  const now = call;
  facing = facing === 'user' ? 'environment' : 'user';
  mine.cam?.stop(); // muchos móviles no dejan abrir las dos a la vez
  mine.cam = await camera().catch(() => null);
  if (call !== now) return void mine.cam?.stop();
  await put('cam');
  tell();
  paint();
}
async function toggleScreen() {
  const now = call;
  if (mine.screen) { mine.screen.stop(); mine.screen = null; } else {
    let t;
    try { t = (await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 15 } }, audio: false })).getVideoTracks()[0]; } catch { return; } // cerró el selector sin elegir
    if (call !== now) return void t.stop();
    t.contentHint = 'detail';
    t.onended = () => { if (mine.screen === t) toggleScreen(); };
    mine.screen = t;
  }
  await put('screen');
  tell();
  paint();
}
const touch = matchMedia('(pointer: coarse)');
const canShare = () => !!navigator.mediaDevices?.getDisplayMedia && !touch.matches;
const toChat = () => { small = true; const to = `#/chat/${encodeURIComponent(call.username)}`; if (location.hash !== to) location.hash = to; paint(); };

// ---------- pintar ----------
const two = (n) => String(n).padStart(2, '0');
export const callTime = (secs) => (secs >= 3600 ? `${Math.floor(secs / 3600)}:${two(Math.floor(secs / 60) % 60)}:${two(secs % 60)}` : `${Math.floor(secs / 60)}:${two(secs % 60)}`);
const statusText = () => (call.status === 'in' ? (call.video ? 'Videollamada de Shuji' : 'Llamada de voz de Shuji') : call.status === 'out' ? 'Llamando…' : link || (call.since ? callTime(Math.floor((Date.now() - call.since) / 1000)) : 'Conectando…'));
const paintClock = () => { const el = overlay?.querySelector('.call-status'); if (el && call) el.textContent = statusText(); };
function startClock() { clearInterval(clock); clock = setInterval(paintClock, 500); paint(); }

const round = (ic, label, run, cls = '', pressed = null) => h('button', { class: `call-btn ${cls}`, type: 'button', 'aria-pressed': pressed, onClick: run }, h('i', null, icon(ic, 26)), h('span', null, label));

function paint() {
  if (!call) return;
  if (!overlay) { overlay = h('div', { role: 'dialog', 'aria-label': 'Llamada' }); (document.getElementById('app') ?? document.body).append(overlay); }
  const who = { username: call.username, name: call.name, photo: call.photo };
  const active = call.status === 'active';
  const seen = active && ((theirs.screen && remote.screen) || (theirs.cam && remote.cam)) || null; // lo que llena la pantalla
  if (mine.cam) {
    localVideo ??= h('video', { autoplay: true, playsinline: true });
    localVideo.muted = true;
    if (localVideo.srcObject?.getVideoTracks()[0] !== mine.cam) localVideo.srcObject = new MediaStream([mine.cam]);
    localVideo.className = `call-self${seen || (active && !call.video) ? '' : ' full'}${facing === 'user' ? '' : ' back'}`;
  }
  document.body.classList.toggle('call-docked', small && !seen);
  overlay.className = `call ${call.status}${seen || (call.video ? !active || mine.cam : false) ? ' video' : ''}${seen ? ' seen' : ''}${small ? ' small' : ''}`;
  if (small) {
    overlay.replaceChildren(...[seen,
      h('button', { class: 'call-back', type: 'button', 'aria-label': 'Volver a la llamada', onClick: () => { small = false; paint(); } }, !seen && avatar(who, { size: 36 }), h('span', null, h('b', null, call.name), h('small', { class: 'call-status' }, statusText()))),
      h('button', { class: 'call-mini', type: 'button', 'aria-label': micMuted ? 'Activar micrófono' : 'Silenciar micrófono', 'aria-pressed': String(micMuted), onClick: toggleMic }, icon(micMuted ? 'micoff' : 'mic', 20)),
      h('button', { class: 'call-mini end', type: 'button', 'aria-label': 'Colgar', onClick: () => (active ? hangup() : endRing()) }, icon('phone', 20))].filter(Boolean));
  } else {
    overlay.replaceChildren(...[
      call.photo ? h('img', { class: 'call-bg', src: call.photo, alt: '' }) : h('span', { class: 'call-bg' }, avatar(who, { size: 400 })),
      seen, mine.cam && localVideo,
      h('header', { class: 'call-top' }, call.status !== 'in' && h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Minimizar la llamada', onClick: () => { small = true; paint(); } }, icon('down', 26)), mine.cam && touch.matches && h('button', { class: 'icon-btn flip', type: 'button', 'aria-label': 'Cambiar de cámara', onClick: flip }, icon('camera-flip', 26)), mine.screen && h('span', { class: 'call-sharing' }, 'Compartes tu pantalla')),
      h('div', { class: 'call-who' }, h('span', { class: `call-face${active ? '' : ' ringing'}` }, avatar(who, { size: 128 })), h('h2', null, call.name), h('p', { class: 'call-status', 'aria-live': active ? 'off' : 'polite' }, statusText())),
      call.status === 'in'
        ? h('div', { class: 'call-actions two' }, round('phone', 'Rechazar', () => endRing(), 'end'), round('chat', 'Escribir', () => { const to = `#/chat/${encodeURIComponent(call.username)}`; endRing(); location.hash = to; }), round(call.video ? 'video' : 'phone', 'Aceptar', accept, 'go'))
        : h('div', { class: 'call-actions' }, (active || call.video) && round('video', 'Cámara', toggleCam, '', String(!!mine.cam)), active && canShare() && round('screen', 'Pantalla', toggleScreen, '', String(!!mine.screen)), round(micMuted ? 'micoff' : 'mic', micMuted ? 'En silencio' : 'Micrófono', toggleMic, '', String(micMuted)), round('chat', 'Chat', toChat), round('phone', active ? 'Colgar' : 'Cancelar', () => (active ? hangup() : endRing()), 'end')),
    ].filter(Boolean));
  }
  for (const v of [remote.cam, remote.screen, localVideo]) if (v?.isConnected) v.play().catch(() => {}); // al moverse de sitio, el vídeo se para
}

// ---------- tiempo real: se registra una sola vez, al arrancar la app ----------
export function startCallAlerts() {
  bus.on('call', (ev) => {
    if (ev.event === 'ring') onRing(ev);
    else if (!call || ev.callId !== call.id) return;
    else if (ev.event === 'accept') { if (call.role === 'caller') accepted().catch(() => hangup()); } else if (ev.event === 'end') {
      const { name, role, status } = call;
      closeCall();
      if (ev.reason === 'declined') toast(`${name} rechazó la llamada`);
      else if (status === 'active') toast('Llamada terminada');
      else if (role === 'caller') toast(`${name} no contestó`);
      bus.emit('callsreload');
    }
  });
  bus.on('callsignal', onSignal);
  bus.on('logout', closeCall);
}

export const inCall = () => !!call;
