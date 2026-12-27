// Llamadas de voz y vídeo entre dos personas. El audio y el vídeo van directos de un aparato al otro (WebRTC); el servidor
// solo avisa y pasa la señalización (server/calls.ts). Vive en toda la app: la llamada sigue al cambiar de pantalla.
import { api, bus } from './core.js';
import { avatar, h, icon, toast } from './dom.js';

const RTC_CONFIG = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] }; // sin TURN: entre algunas redes no podrá conectar
const RING_TIMEOUT_MS = 45_000;

// { id, username, name, photo, video, role: 'caller'|'callee', status: 'out'|'in'|'active', since } — since: cuándo se oyeron
let call = null;
let pc = null;
let localStream = null;
let waiting = []; // candidatos que llegan antes de tener la descripción del otro lado
let ringTimer = null;
let clock = null;
let link = ''; // «Conectando…», «Reconectando…» o nada
let micMuted = false;
let camOff = false;
let small = false;
let overlay = null;
const remote = { video: null, audio: null };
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
  for (const t of localStream?.getTracks() ?? []) t.stop();
  for (const el of [remote.video, remote.audio, localVideo]) if (el) el.srcObject = null;
  overlay?.remove();
  document.body.classList.remove('call-docked');
  pc = localStream = overlay = call = localVideo = remote.video = remote.audio = clock = null;
  waiting = [];
  link = '';
  micMuted = camOff = small = false;
}

const base = () => `/api/chats/${encodeURIComponent(call.username)}/call/${call.id}`;
const signal = (data) => { if (call?.id) api('POST', `${base()}/signal`, { data }).catch(() => {}); };

async function openMedia(video) {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('Las llamadas necesitan una conexión segura (https)');
  try {
    localStream ??= await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: video ? { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } } : false });
  } catch (err) {
    throw new Error(err.name === 'NotFoundError' ? `No encontramos ${video ? 'cámara o micrófono' : 'ningún micrófono'} en este aparato` : `Shuji necesita permiso para usar ${video ? 'la cámara y el micrófono' : 'el micrófono'}`);
  }
}

function makePeer() {
  if (pc) return;
  pc = new RTCPeerConnection(RTC_CONFIG);
  for (const t of localStream.getTracks()) pc.addTrack(t, localStream);
  pc.onicecandidate = (e) => { if (e.candidate) signal({ type: 'candidate', candidate: e.candidate.toJSON() }); };
  pc.ontrack = (e) => {
    const el = call.video ? (remote.video ??= h('video', { class: 'call-remote', autoplay: true, playsinline: true })) : (remote.audio ??= new Audio());
    el.autoplay = true;
    el.srcObject = e.streams[0];
    el.play?.().catch(() => {});
    paint();
  };
  pc.onconnectionstatechange = () => {
    if (!pc) return;
    const st = pc.connectionState;
    if (st === 'connected') { call.since ??= Date.now(); link = ''; } else if (st === 'disconnected') link = 'Reconectando…';
    else if (st === 'failed') { toast('Se perdió la conexión de la llamada', true); return void hangup(); }
    paintClock();
  };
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
      makePeer();
      await describe({ type: 'offer', sdp: d.sdp });
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      signal({ type: 'answer', sdp: answer.sdp });
    } else if (d.type === 'answer') await describe({ type: 'answer', sdp: d.sdp });
    else if (d.type === 'candidate') { if (pc?.remoteDescription) await pc.addIceCandidate(d.candidate); else waiting.push(d.candidate); }
  } catch { /* señalización fuera de orden: se puede colgar y volver a llamar */ }
}

// ---------- acciones ----------
export async function startCall(other, video) {
  if (call) return void toast('Ya tienes una llamada en curso', true);
  bus.emit('leaveroom'); // una sola llamada a la vez: se sale de la del grupo
  call = { id: null, username: other.username, name: other.name, photo: other.photo, video, role: 'caller', status: 'out' };
  const mine = call;
  paint();
  try {
    await openMedia(video); // primero el permiso: no se hace sonar a nadie si no se le va a oír
    if (call !== mine) return;
    paint();
    const { callId } = await api('POST', `/api/chats/${encodeURIComponent(other.username)}/call`, { video });
    if (call !== mine) return void api('POST', `/api/chats/${encodeURIComponent(other.username)}/call/${callId}/decline`).catch(() => {}); // canceló antes de que sonara
    call.id = callId;
    startTone(false);
    ringTimer = setTimeout(() => { toast(`${other.name} no contestó`); endRing(); }, RING_TIMEOUT_MS);
  } catch (err) {
    if (call === mine) closeCall();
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
  const mine = call;
  call.status = 'active';
  link = 'Conectando…';
  paint();
  try {
    await openMedia(call.video);
    if (call !== mine) return;
    paint();
    await api('POST', `${base()}/accept`);
    startClock();
  } catch (err) {
    if (call !== mine) return;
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
  makePeer();
  startClock();
  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  signal({ type: 'offer', sdp: offer.sdp });
}
const toggle = (kind) => {
  if (kind === 'audio') micMuted = !micMuted; else camOff = !camOff;
  for (const t of kind === 'audio' ? localStream?.getAudioTracks() ?? [] : localStream?.getVideoTracks() ?? []) t.enabled = !(kind === 'audio' ? micMuted : camOff);
  paint();
};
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
  const seen = active && call.video && remote.video;
  if (call.video && localStream) {
    localVideo ??= h('video', { autoplay: true, playsinline: true });
    localVideo.muted = true;
    if (localVideo.srcObject !== localStream) localVideo.srcObject = localStream;
    localVideo.className = seen ? 'call-self' : 'call-self full';
  }
  document.body.classList.toggle('call-docked', small && !seen);
  overlay.className = `call ${call.status}${call.video ? ' video' : ''}${seen ? ' seen' : ''}${camOff ? ' cam-off' : ''}${small ? ' small' : ''}`;
  if (small) {
    overlay.replaceChildren(...[seen && remote.video,
      h('button', { class: 'call-back', type: 'button', 'aria-label': 'Volver a la llamada', onClick: () => { small = false; paint(); } }, !seen && avatar(who, { size: 36 }), h('span', null, h('b', null, call.name), h('small', { class: 'call-status' }, statusText()))),
      h('button', { class: 'call-mini', type: 'button', 'aria-label': micMuted ? 'Activar micrófono' : 'Silenciar micrófono', 'aria-pressed': String(micMuted), onClick: () => toggle('audio') }, icon(micMuted ? 'micoff' : 'mic', 20)),
      h('button', { class: 'call-mini end', type: 'button', 'aria-label': 'Colgar', onClick: () => (active ? hangup() : endRing()) }, icon('phone', 20))].filter(Boolean));
  } else {
    overlay.replaceChildren(...[
      call.photo ? h('img', { class: 'call-bg', src: call.photo, alt: '' }) : h('span', { class: 'call-bg' }, avatar(who, { size: 400 })),
      seen && remote.video, call.video && localStream && !camOff && localVideo,
      h('header', { class: 'call-top' }, call.status !== 'in' && h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Minimizar la llamada', onClick: () => { small = true; paint(); } }, icon('down', 26))),
      h('div', { class: 'call-who' }, h('span', { class: `call-face${active ? '' : ' ringing'}` }, avatar(who, { size: 128 })), h('h2', null, call.name), h('p', { class: 'call-status', 'aria-live': active ? 'off' : 'polite' }, statusText())),
      call.status === 'in'
        ? h('div', { class: 'call-actions two' }, round('phone', 'Rechazar', () => endRing(), 'end'), round('chat', 'Escribir', () => { const to = `#/chat/${encodeURIComponent(call.username)}`; endRing(); location.hash = to; }), round(call.video ? 'video' : 'phone', 'Aceptar', accept, 'go'))
        : h('div', { class: 'call-actions' }, call.video && round('video', camOff ? 'Sin cámara' : 'Cámara', () => toggle('video'), '', String(camOff)), round(micMuted ? 'micoff' : 'mic', micMuted ? 'En silencio' : 'Micrófono', () => toggle('audio'), '', String(micMuted)), round('chat', 'Chat', toChat), round('phone', active ? 'Colgar' : 'Cancelar', () => (active ? hangup() : endRing()), 'end')),
    ].filter(Boolean));
  }
  for (const v of [remote.video, localVideo]) if (v?.isConnected) v.play().catch(() => {}); // al moverse de sitio, el vídeo se para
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
