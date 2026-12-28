// La llamada de un grupo (un canal de voz): vive en toda la app, así que sigue al cambiar de pantalla. Cada persona se conecta
// directamente con las demás (WebRTC); el servidor solo dice quién está y pasa la señalización (server/groups.ts).
// Con cada una se negocian desde el principio tres vías: micrófono, cámara y pantalla. Encender la cámara o compartir la
// pantalla es poner algo en su vía, sin volver a negociar nada, y por eso se puede en cualquier momento.
import { callTime, inCall } from './calls.js';
import { api, bus, store } from './core.js';
import { avatar, groupIcon, h, icon, toast } from './dom.js';

const RTC_CONFIG = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] }; // sin TURN: entre algunas redes no podrá conectar
const MIC = 0; const CAM = 1; const SCREEN = 2;

// { gid, cid, channel, group, roster, since, muted, deaf, small, big }
let room = null;
const peers = new Map(); // id -> { pc, audio, cam, screen, waiting }
const mine = { mic: null, cam: null, screen: null }; // pistas propias
let overlay = null;
let clock = null;
let awake = null;

export const inRoom = (gid, cid) => !!room && room.gid === Number(gid) && (cid == null || room.cid === cid);
const base = () => `/api/groups/${room.gid}/voice/${room.cid}`;
const changed = () => { paint(); bus.emit('voiceroom'); };
const tellState = () => api('POST', `${base()}/state`, { muted: room.muted, cam: !!mine.cam, screen: !!mine.screen }).catch(() => {});

/** Dos notas al entrar alguien, y al revés al salir. */
function blip(up) {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    (up ? [523, 784] : [784, 523]).forEach((hz, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      const t = ctx.currentTime + i * .1;
      o.frequency.value = hz;
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(.06, t + .015);
      g.gain.exponentialRampToValueAtTime(.0001, t + .22);
      o.connect(g).connect(ctx.destination);
      o.start(t);
      o.stop(t + .25);
    });
    setTimeout(() => ctx.close().catch(() => {}), 600);
  } catch { /* sin sonido */ }
}

// ---------- quién habla ----------
const meters = new Map(); // id -> { ctx, analyser, data, until }
let watching = 0;
function listen(id, stream) {
  meters.get(id)?.ctx.close().catch(() => {});
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    ctx.resume().catch(() => {});
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    ctx.createMediaStreamSource(stream).connect(analyser);
    meters.set(id, { ctx, analyser, data: new Uint8Array(analyser.frequencyBinCount), until: 0 });
  } catch { /* sin aro de voz; la llamada sigue igual */ }
}
function watchVoices() {
  clearInterval(watching);
  watching = setInterval(() => {
    if (document.visibilityState !== 'visible') return; // en segundo plano no hay aro que pintar
    const now = Date.now();
    for (const [id, m] of meters) {
      m.analyser.getByteTimeDomainData(m.data);
      let sum = 0;
      for (const x of m.data) sum += ((x - 128) / 128) ** 2;
      if (Math.sqrt(sum / m.data.length) > .015 && !(id === store.me?.id && room?.muted)) m.until = now + 400;
      const speaking = m.until > now;
      if (speaking === !!m.speaking) continue; // solo tocamos el DOM cuando cambia si habla
      m.speaking = speaking;
      for (const el of document.querySelectorAll(`[data-voice-peer="${id}"]`)) el.classList.toggle('speaking', speaking);
    }
  }, 120);
}

// ---------- conexión con cada persona ----------
const signal = (to, data) => { if (room) api('POST', `${base()}/signal`, { to, data }).catch(() => {}); };
const videoEl = (cls) => { const v = h('video', { class: cls, autoplay: true, playsinline: true }); v.muted = true; return v; }; // el sonido va aparte, en <audio>

function peer(id) {
  const old = peers.get(id);
  if (old) return old;
  const pc = new RTCPeerConnection(RTC_CONFIG);
  const p = { pc, audio: new Audio(), cam: videoEl('vr-v'), screen: videoEl('vr-v screen'), waiting: [], calls: false };
  p.audio.autoplay = true;
  peers.set(id, p);
  pc.onicecandidate = (e) => { if (e.candidate) signal(id, { type: 'candidate', candidate: e.candidate.toJSON() }); };
  pc.ontrack = (e) => {
    const way = pc.getTransceivers().indexOf(e.transceiver);
    const stream = new MediaStream([e.track]);
    if (way === MIC) { p.audio.srcObject = stream; p.audio.muted = room?.deaf ?? false; p.audio.play().catch(() => {}); listen(id, stream); } else (way === CAM ? p.cam : p.screen).srcObject = stream;
    e.track.onunmute = paint;
  };
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'failed' && p.calls) offer(id, true); // vuelve a intentarlo quien llamó
    paint();
  };
  return p;
}
/** Pone las pistas propias en sus vías, y las tres vías en los dos sentidos. */
async function fill(p) {
  const ways = p.pc.getTransceivers();
  for (const [i, t] of [mine.mic, mine.cam, mine.screen].entries()) {
    if (!ways[i]) continue;
    ways[i].direction = 'sendrecv';
    await ways[i].sender.replaceTrack(t);
  }
}
async function offer(id, again = false) {
  const p = peer(id);
  p.calls = true;
  if (!p.pc.getTransceivers().length) for (const kind of ['audio', 'video', 'video']) p.pc.addTransceiver(kind, { direction: 'sendrecv' });
  await fill(p);
  const d = await p.pc.createOffer({ iceRestart: again });
  await p.pc.setLocalDescription(d);
  signal(id, { type: 'offer', sdp: d.sdp });
}
async function onSignal(ev) {
  if (!room || ev.group !== room.gid || ev.channel !== room.cid) return;
  const d = ev.data;
  try {
    if (d.type === 'offer' && peers.has(ev.from) && !peers.get(ev.from).calls && peers.get(ev.from).pc.connectionState === 'closed') drop(ev.from);
    const p = peer(ev.from);
    const describe = async (x) => { await p.pc.setRemoteDescription(x); for (const cand of p.waiting.splice(0)) await p.pc.addIceCandidate(cand).catch(() => {}); };
    if (d.type === 'offer') {
      await describe({ type: 'offer', sdp: d.sdp });
      await fill(p);
      const a = await p.pc.createAnswer();
      await p.pc.setLocalDescription(a);
      signal(ev.from, { type: 'answer', sdp: a.sdp });
    } else if (d.type === 'answer') await describe({ type: 'answer', sdp: d.sdp });
    else if (d.type === 'candidate') { if (p.pc.remoteDescription) await p.pc.addIceCandidate(d.candidate); else p.waiting.push(d.candidate); }
  } catch { /* señal fuera de orden: si la conexión no se hace, quien llamó lo reintenta */ }
}
function drop(id) {
  const p = peers.get(id);
  if (!p) return;
  p.pc.close();
  for (const el of [p.audio, p.cam, p.screen]) el.srcObject = null;
  peers.delete(id);
  meters.get(id)?.ctx.close().catch(() => {});
  meters.delete(id);
  if (room && String(room.big).startsWith(`${id}:`)) room.big = null;
}

// ---------- entrar y salir ----------
async function media(what) {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('Las llamadas necesitan una conexión segura (https)');
  try { return await navigator.mediaDevices.getUserMedia(what); } catch (err) {
    const it = what.video ? 'la cámara' : 'el micrófono';
    throw new Error(err.name === 'NotFoundError' ? `No encontramos ${it} en este aparato` : `Shuji necesita permiso para usar ${it}`);
  }
}
const camTrack = async () => (await media({ video: { facingMode: 'user', width: { ideal: 960 }, height: { ideal: 540 } } })).getVideoTracks()[0];

export async function joinRoom(group, channel, withCam = false) {
  if (inRoom(group.id, channel.id)) { room.small = false; return void paint(); }
  if (inCall()) return void toast('Ya tienes una llamada en curso', true);
  if (room) await leaveRoom();
  try {
    mine.mic = (await media({ audio: { echoCancellation: true, noiseSuppression: true } })).getAudioTracks()[0];
    if (withCam) mine.cam = await camTrack().catch((err) => { toast(err.message, true); return null; });
    const r = await api('POST', `/api/groups/${group.id}/voice/${channel.id}/join`, {});
    room = { gid: Number(group.id), cid: channel.id, channel: channel.name, group, roster: r.voice, since: Date.now(), muted: false, deaf: false, small: false, big: null };
    listen(store.me.id, new MediaStream([mine.mic]));
    watchVoices();
    clock = setInterval(paintClock, 500);
    awake = navigator.wakeLock?.request('screen').catch(() => null);
    if (mine.cam) tellState();
    blip(true);
    changed();
    for (const id of r.peers) offer(id).catch(() => {});
  } catch (err) {
    stopTracks();
    toast(err.message, true);
  }
}
function stopTracks() { for (const k of Object.keys(mine)) { mine[k]?.stop(); mine[k] = null; } }
function end() {
  clearInterval(clock);
  clearInterval(watching);
  for (const id of [...peers.keys()]) drop(id);
  for (const m of meters.values()) m.ctx.close().catch(() => {});
  meters.clear();
  stopTracks();
  awake?.then((l) => l?.release()).catch(() => {});
  overlay?.remove();
  document.body.classList.remove('call-docked');
  overlay = room = awake = null;
  bus.emit('voiceroom');
}
export async function leaveRoom() {
  if (!room) return;
  const url = `${base()}/leave`;
  blip(false);
  end();
  await api('POST', url, {}).catch(() => {});
}
/** El botón de llamar del grupo: entra en la llamada que haya o empieza una. */
export async function callGroup(group, withCam) {
  if (inRoom(group.id)) { room.small = false; return void paint(); }
  try { await joinRoom(group, (await api('POST', `/api/groups/${group.id}/call`)).channel, withCam); } catch (err) { toast(err.message, true); }
}

// ---------- controles ----------
/** Cambia lo que va por una vía, para todo el mundo a la vez. */
const put = (way, track) => Promise.all([...peers.values()].map((p) => p.pc.getTransceivers()[way]?.sender.replaceTrack(track).catch(() => {})));
function toggleMic() {
  room.muted = !room.muted;
  mine.mic.enabled = !room.muted;
  tellState();
  changed();
}
function toggleDeaf() {
  room.deaf = !room.deaf;
  for (const p of peers.values()) p.audio.muted = room.deaf;
  changed();
}
async function toggleCam() {
  if (mine.cam) { mine.cam.stop(); mine.cam = null; } else {
    try { const t = await camTrack(); if (!room) return void t.stop(); mine.cam = t; } catch (err) { return void toast(err.message, true); }
  }
  await put(CAM, mine.cam);
  tellState();
  changed();
}
async function toggleScreen() {
  if (mine.screen) { mine.screen.stop(); mine.screen = null; } else {
    let t;
    try { t = (await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 15 } }, audio: false })).getVideoTracks()[0]; } catch { return; } // cerró el selector sin elegir
    if (!room) return void t.stop();
    t.contentHint = 'detail';
    t.onended = () => { if (room && mine.screen === t) toggleScreen(); }; // «Dejar de compartir» del propio navegador
    mine.screen = t;
  }
  await put(SCREEN, mine.screen);
  tellState();
  changed();
}
const canShare = () => !!navigator.mediaDevices?.getDisplayMedia && !matchMedia('(pointer: coarse)').matches;

// ---------- pintar ----------
const people = (n) => `${n} ${n === 1 ? 'persona' : 'personas'}`;
const status = () => `${people(room.roster.length)}, ${callTime(Math.floor((Date.now() - room.since) / 1000))}`;
const paintClock = () => { const el = overlay?.querySelector('.call-status'); if (el && room) el.textContent = status(); };
const own = { cam: null, screen: null };
function ownVideo(kind) {
  const v = own[kind] ??= videoEl(`vr-v${kind === 'cam' ? ' mirror' : ' screen'}`);
  if (v.srcObject?.getVideoTracks()[0] !== mine[kind]) v.srcObject = mine[kind] ? new MediaStream([mine[kind]]) : null;
  return v;
}
/** Todo lo que se ve: una casilla por persona y otra por cada pantalla compartida. */
function tiles() {
  const out = [];
  for (const u of room.roster) {
    const me = u.id === store.me.id;
    const p = peers.get(u.id);
    const cam = me ? !!mine.cam : u.cam;
    const shares = me ? !!mine.screen : u.screen;
    const link = me || p?.pc.connectionState === 'connected' ? '' : p?.pc.connectionState === 'failed' ? 'Sin conexión' : 'Conectando…';
    if (shares) out.push({ key: `${u.id}:screen`, name: me ? 'Tu pantalla' : `Pantalla de ${u.name}`, user: u, video: me ? ownVideo('screen') : p?.screen, screen: true });
    out.push({ key: `${u.id}:cam`, id: u.id, name: me ? 'Tú' : u.name, user: u, muted: me ? room.muted : u.muted, video: cam ? (me ? ownVideo('cam') : p?.cam) : null, link });
  }
  return out;
}
const tile = (t) => h('button', { class: `vr-tile${t.screen ? ' screen' : ''}${t.video ? ' seen' : ''}`, type: 'button', 'data-voice-peer': t.id ?? null, 'aria-label': `${t.name}. Ver en grande`, onClick: () => { room.big = room.big === t.key ? 'none' : t.key; paint(); } },
  ...(t.video ? [t.video] : [h('span', { class: 'vr-bg', 'aria-hidden': 'true' }, avatar(t.user, { size: 96 })), h('span', { class: 'vr-face' }, avatar(t.user, { size: 96 }))]),
  t.link && h('span', { class: 'vr-link' }, t.link),
  h('span', { class: 'vr-name' }, t.muted && icon('micoff', 16), h('span', null, t.name)));
const round = (ic, label, run, cls = '', pressed = null) => h('button', { class: `call-btn ${cls}`, type: 'button', 'aria-pressed': pressed, onClick: run }, h('i', null, icon(ic, 24)), h('span', null, label));
const toChat = () => { room.small = true; const to = `#/grupo/${room.gid}`; if (!location.hash.startsWith(to)) location.hash = to; paint(); bus.emit('voicechat', room.cid); };

function paint() {
  if (!room) return;
  if (!overlay) { overlay = h('div', { role: 'dialog' }); (document.getElementById('app') ?? document.body).append(overlay); }
  overlay.setAttribute('aria-label', `Llamada de ${room.group.name}`);
  if (room.group.color) overlay.style.setProperty('--g', room.group.color); // el borde de quien habla
  document.body.classList.toggle('call-docked', room.small);
  overlay.className = `call vr active${room.small ? ' small' : ''}`;
  if (room.small) {
    overlay.replaceChildren(
      h('button', { class: 'call-back', type: 'button', 'aria-label': 'Volver a la llamada', onClick: () => { room.small = false; paint(); } }, groupIcon(room.group, 36), h('span', null, h('b', null, room.group.name), h('small', { class: 'call-status' }, status()))),
      h('button', { class: 'call-mini', type: 'button', 'aria-label': room.muted ? 'Activar micrófono' : 'Silenciar micrófono', 'aria-pressed': String(room.muted), onClick: toggleMic }, icon(room.muted ? 'micoff' : 'mic', 20)),
      h('button', { class: 'call-mini end', type: 'button', 'aria-label': 'Salir de la llamada', onClick: leaveRoom }, icon('phone', 20)));
    return;
  }
  const all = tiles();
  // Una pantalla compartida se pone grande sola; tocar una casilla la agranda, y tocarla otra vez la devuelve.
  const big = room.big === 'none' ? null : all.find((t) => t.key === room.big) ?? all.find((t) => t.screen && !t.key.startsWith(`${store.me.id}:`));
  const rest = all.filter((t) => t !== big);
  overlay.replaceChildren(
    h('header', { class: 'call-top' }, h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Minimizar la llamada', onClick: () => { room.small = true; paint(); } }, icon('down', 26)),
      h('div', { class: 'vr-title' }, h('b', null, room.group.name), h('small', { class: 'call-status' }, status()))),
    h('div', { class: `vr-stage${big ? ' has-big' : ''}`, style: { '--n': String(rest.length) }, 'data-n': String(Math.min(rest.length, 10)) }, big && h('div', { class: 'vr-big' }, tile(big)), h('div', { class: 'vr-grid' }, ...rest.map(tile)),
      all.length === 1 && h('p', { class: 'vr-alone' }, 'Esperando a que entre alguien')),
    h('div', { class: 'call-actions' },
      round(room.muted ? 'micoff' : 'mic', room.muted ? 'En silencio' : 'Micrófono', toggleMic, '', String(room.muted)),
      round('video', 'Cámara', toggleCam, '', String(!!mine.cam)),
      canShare() && round('screen', 'Pantalla', toggleScreen, '', String(!!mine.screen)),
      round(room.deaf ? 'mute' : 'volume', room.deaf ? 'Sin sonido' : 'Sonido', toggleDeaf, '', String(room.deaf)),
      round('chat', 'Chat', toChat),
      round('phone', 'Salir', leaveRoom, 'end')));
  for (const v of overlay.querySelectorAll('video')) v.play().catch(() => {}); // al moverse de sitio, el vídeo se para
}

// ---------- tiempo real: una sola vez, al arrancar la app ----------
export function startRoomAlerts() {
  bus.on('voicesignal', onSignal);
  bus.on('voicepeerleft', (ev) => { if (room && ev.group === room.gid && ev.channel === room.cid) { drop(ev.from); paint(); } });
  bus.on('group', (ev) => {
    if (ev.event === 'callstart') return void (!room && !inCall() && toast(`${ev.by.name} ha empezado una llamada en ${ev.name}`, false, { label: 'Entrar', run: () => callGroup(store.groups.find((g) => g.id === ev.group) ?? { id: ev.group, name: ev.name }) }));
    if (!room || ev.group !== room.gid) return;
    if (ev.event === 'voiceupdate' && ev.channel === room.cid) {
      const before = room.roster.length;
      room.roster = ev.voice;
      if (!ev.voice.some((u) => u.id === store.me.id)) return; // al reconectar, un instante sin estar: lo arregla «reconnected»
      if (ev.voice.length !== before) blip(ev.voice.length > before);
      paint();
    } else if (ev.event === 'kicked' || ev.event === 'deleted') end();
  });
  // Al perder la red el servidor nos saca de la llamada: al volver se entra otra vez, con las conexiones nuevas.
  bus.on('reconnected', async () => {
    if (!room) return;
    try {
      const r = await api('POST', `${base()}/join`, {});
      if (!room) return;
      room.roster = r.voice;
      tellState();
      for (const id of r.peers) { drop(id); offer(id).catch(() => {}); }
      paint();
    } catch { toast('Se perdió la llamada del grupo', true); end(); }
  });
  bus.on('leaveroom', leaveRoom);
  bus.on('logout', () => { if (room) end(); });
}
