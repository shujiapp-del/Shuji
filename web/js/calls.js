// Llamadas de voz/video 1 a 1: igual patrón que los canales de voz de grupo (malla WebRTC directa,
// señalización relayada por el servidor, solo STUN), pero entre dos personas y con un "teléfono que
// suena" de verdad (sonando → aceptada/activa → colgada), vivo en toda la app (no solo dentro del chat),
// como una llamada de teléfono real.
import { api, bus } from './core.js';
import { avatar, h, icon, toast } from './dom.js';

const RTC_CONFIG = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] }; // solo STUN, sin TURN: puede fallar detrás de algunos NATs simétricos
const RING_TIMEOUT_MS = 45_000;

let call = null; // { id, username, name, photo, video, role: 'caller'|'callee', status: 'out'|'in'|'active' }
let pc = null;
let localStream = null;
let ringTimer = null;
let micMuted = false;
let camOff = false;
let overlay = null;
let localVideoEl = null;
let remoteVideoEl = null;
let remoteAudioEl = null;

function mount() {
  return document.getElementById('app') ?? document.body;
}

function clearRing() {
  clearTimeout(ringTimer);
  ringTimer = null;
}

function teardownMedia() {
  pc?.close();
  pc = null;
  if (localStream) { for (const t of localStream.getTracks()) t.stop(); localStream = null; }
  if (remoteAudioEl) { remoteAudioEl.srcObject = null; remoteAudioEl = null; }
  if (remoteVideoEl) remoteVideoEl.srcObject = null;
  if (localVideoEl) localVideoEl.srcObject = null;
}

function closeOverlay() {
  clearRing();
  teardownMedia();
  overlay?.remove();
  overlay = null;
  call = null;
  micMuted = false;
  camOff = false;
}

function sendSignal(data) {
  if (!call) return;
  api('POST', `/api/chats/${encodeURIComponent(call.username)}/call/${call.id}/signal`, { data }).catch(() => {});
}

async function ensureMedia(video) {
  if (localStream) return localStream;
  localStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: video ? { facingMode: 'user' } : false });
  return localStream;
}

function makePeer() {
  pc = new RTCPeerConnection(RTC_CONFIG);
  if (localStream) for (const t of localStream.getTracks()) pc.addTrack(t, localStream);
  pc.onicecandidate = (e) => { if (e.candidate) sendSignal({ type: 'candidate', candidate: e.candidate.toJSON() }); };
  pc.ontrack = (e) => {
    const stream = e.streams[0];
    if (call?.video) {
      if (remoteVideoEl) remoteVideoEl.srcObject = stream;
    } else {
      if (!remoteAudioEl) { remoteAudioEl = new Audio(); remoteAudioEl.autoplay = true; }
      remoteAudioEl.srcObject = stream;
    }
  };
  return pc;
}

async function startOfferFlow() {
  try {
    await ensureMedia(call.video);
  } catch {
    toast('No se pudo acceder al micrófono o la cámara: revisa los permisos del navegador', true);
    hangup();
    return;
  }
  makePeer();
  paintActive();
  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  sendSignal({ type: 'offer', sdp: offer.sdp });
}

async function handleSignal(ev) {
  if (!call || ev.callId !== call.id) return;
  const d = ev.data;
  try {
    if (d.type === 'offer') {
      // quien recibe la llamada espera la oferta de quien llamó, y solo entonces pide sus propios permisos
      try {
        await ensureMedia(call.video);
      } catch {
        toast('No se pudo acceder al micrófono o la cámara: revisa los permisos del navegador', true);
        hangup();
        return;
      }
      makePeer();
      paintActive();
      await pc.setRemoteDescription({ type: 'offer', sdp: d.sdp });
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      sendSignal({ type: 'answer', sdp: answer.sdp });
    } else if (d.type === 'answer') {
      await pc.setRemoteDescription({ type: 'answer', sdp: d.sdp });
    } else if (d.type === 'candidate') {
      await pc.addIceCandidate(d.candidate);
    }
  } catch {
    /* señalización perdida o fuera de orden: la persona puede colgar y volver a llamar */
  }
}

// ---------- acciones ----------
export async function startCall(other, video) {
  if (call) { toast('Ya tienes una llamada en curso', true); return; }
  try {
    const r = await api('POST', `/api/chats/${encodeURIComponent(other.username)}/call`, { video });
    call = { id: r.callId, username: other.username, name: other.name, photo: other.photo, video, role: 'caller', status: 'out' };
    paintRingingOut();
    ringTimer = setTimeout(() => { toast(`${other.name} no contestó`); cancelOutgoing(); }, RING_TIMEOUT_MS);
  } catch (err) {
    toast(err.message, true);
  }
}

function onRing(ev) {
  if (call) return; // ya hay una llamada: el servidor no deja sonar una segunda, pero por si acaso
  call = { id: ev.callId, username: ev.from, name: ev.name, photo: ev.photo, video: ev.video, role: 'callee', status: 'in' };
  paintRingingIn();
  ringTimer = setTimeout(() => { declineCall(); }, RING_TIMEOUT_MS);
}

async function acceptCall() {
  if (!call) return;
  clearRing();
  try {
    await api('POST', `/api/chats/${encodeURIComponent(call.username)}/call/${call.id}/accept`);
    call.status = 'active';
    paintActive(); // mientras llega la oferta de quien llamó, se ve ya la pantalla de llamada activa
  } catch (err) {
    toast(err.message, true);
    closeOverlay();
  }
}

async function declineCall() {
  if (!call) return;
  const username = call.username;
  const id = call.id;
  closeOverlay();
  try { await api('POST', `/api/chats/${encodeURIComponent(username)}/call/${id}/decline`); } catch {}
}

async function cancelOutgoing() {
  if (!call) return;
  const username = call.username;
  const id = call.id;
  closeOverlay();
  try { await api('POST', `/api/chats/${encodeURIComponent(username)}/call/${id}/decline`); } catch {}
}

async function hangup() {
  if (!call) return;
  const username = call.username;
  const id = call.id;
  closeOverlay();
  try { await api('POST', `/api/chats/${encodeURIComponent(username)}/call/${id}/hangup`); } catch {}
}

function toggleMic() {
  if (!localStream) return;
  micMuted = !micMuted;
  for (const t of localStream.getAudioTracks()) t.enabled = !micMuted;
  paintActive();
}
function toggleCam() {
  if (!localStream || !call?.video) return;
  camOff = !camOff;
  for (const t of localStream.getVideoTracks()) t.enabled = !camOff;
  paintActive();
}

// ---------- pintar ----------
function ensureOverlay() {
  if (overlay) return overlay;
  overlay = h('div', { class: 'call-overlay', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Llamada' });
  mount().append(overlay);
  return overlay;
}

function paintRingingOut() {
  const ov = ensureOverlay();
  ov.className = 'call-overlay';
  ov.replaceChildren(
    h('div', { class: 'call-card' },
      avatar({ username: call.username, name: call.name, photo: call.photo }, { size: 110 }),
      h('h2', null, call.name),
      h('p', { class: 'call-status' }, call.video ? 'Videollamada…' : 'Llamando…'),
      h('div', { class: 'call-actions' },
        h('button', { class: 'call-btn hangup', type: 'button', 'aria-label': 'Cancelar llamada', onClick: cancelOutgoing }, icon('phoneoff', 26))),
    ),
  );
}

function paintRingingIn() {
  const ov = ensureOverlay();
  ov.className = 'call-overlay incoming';
  ov.replaceChildren(
    h('div', { class: 'call-card' },
      avatar({ username: call.username, name: call.name, photo: call.photo }, { size: 110 }),
      h('h2', null, call.name),
      h('p', { class: 'call-status' }, call.video ? 'Videollamada entrante…' : 'Llamada entrante…'),
      h('div', { class: 'call-actions' },
        h('button', { class: 'call-btn decline', type: 'button', 'aria-label': 'Rechazar', onClick: declineCall }, icon('phoneoff', 26)),
        h('button', { class: 'call-btn accept', type: 'button', 'aria-label': 'Aceptar', onClick: acceptCall }, icon('phone', 26))),
    ),
  );
}

function paintActive() {
  const ov = ensureOverlay();
  ov.className = 'call-overlay active';
  if (call.video) {
    if (!remoteVideoEl) { remoteVideoEl = h('video', { class: 'call-remote-video', autoplay: true, playsinline: true }); }
    if (!localVideoEl) { localVideoEl = h('video', { class: 'call-local-video', autoplay: true, muted: true, playsinline: true }); }
    if (localStream) localVideoEl.srcObject = localStream;
    ov.replaceChildren(
      h('div', { class: 'call-video-stage' }, remoteVideoEl, localVideoEl),
      h('p', { class: 'call-status over-video' }, call.name),
      h('div', { class: 'call-actions' },
        h('button', { class: `call-btn soft${micMuted ? ' off' : ''}`, type: 'button', 'aria-label': micMuted ? 'Activar micrófono' : 'Silenciar micrófono', onClick: toggleMic }, icon(micMuted ? 'micoff' : 'mic', 22)),
        h('button', { class: `call-btn soft${camOff ? ' off' : ''}`, type: 'button', 'aria-label': camOff ? 'Activar cámara' : 'Apagar cámara', onClick: toggleCam }, icon('video', 22)),
        h('button', { class: 'call-btn hangup', type: 'button', 'aria-label': 'Colgar', onClick: hangup }, icon('phoneoff', 26))),
    );
  } else {
    ov.replaceChildren(
      h('div', { class: 'call-card' },
        avatar({ username: call.username, name: call.name, photo: call.photo }, { size: 110 }),
        h('h2', null, call.name),
        h('p', { class: 'call-status' }, 'En llamada…'),
        h('div', { class: 'call-actions' },
          h('button', { class: `call-btn soft${micMuted ? ' off' : ''}`, type: 'button', 'aria-label': micMuted ? 'Activar micrófono' : 'Silenciar micrófono', onClick: toggleMic }, icon(micMuted ? 'micoff' : 'mic', 22)),
          h('button', { class: 'call-btn hangup', type: 'button', 'aria-label': 'Colgar', onClick: hangup }, icon('phoneoff', 26))),
      ),
    );
  }
}

// ---------- tiempo real: esto se registra una sola vez, al arrancar la app (igual que startGroupAlerts) ----------
export function startCallAlerts() {
  bus.on('call', (ev) => {
    if (ev.event === 'ring') onRing(ev);
    else if (!call || ev.callId !== call.id) return;
    else if (ev.event === 'accept') {
      clearRing();
      if (call.role === 'caller') startOfferFlow();
    } else if (ev.event === 'end') {
      const wasActive = call.status === 'active';
      const reason = ev.reason === 'declined' ? `${call.name} rechazó la llamada` : ev.reason === 'canceled' ? 'Se canceló la llamada' : wasActive ? `Llamada con ${call.name} terminada` : null;
      closeOverlay();
      if (reason) toast(reason);
    }
  });
  bus.on('callsignal', handleSignal);
  bus.on('logout', () => closeOverlay());
}

export const inCall = () => !!call;
