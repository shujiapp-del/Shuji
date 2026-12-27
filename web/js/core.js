// Estado compartido, llamadas al servidor y tiempo real.
import { forgetAll, forgetPath, recall, remember } from './offline-data.js';

export const store = {
  me: null,
  chats: [],
  groups: [],
  chatRequests: [], // solicitudes de mensaje pendientes dirigidas a mí (24-dic)
  openChat: null, // usuario cuya conversación está abierta
};

// ---------- eventos internos ----------
const listeners = new Map();
export const bus = {
  on(type, fn) {
    if (!listeners.has(type)) listeners.set(type, new Set());
    listeners.get(type).add(fn);
    return () => listeners.get(type)?.delete(fn);
  },
  emit(type, data) {
    for (const fn of listeners.get(type) ?? []) fn(data);
  },
};

// ---------- servidor ----------
/** Error que devuelve el servidor (se muestra a la persona tal cual, no es un fallo de la app). */
export class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}
/** ¿Es algo que no existe o no se puede ver (y no un fallo de la red o del servidor, que se puede reintentar)? */
export const gone = (err) => err instanceof ApiError && err.status < 500;
/** No se pudo llegar al servidor. */
export class NetError extends Error {}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const timeoutSignal = () => (typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(20000) : undefined);
const netMessage = (e) => (e?.name === 'TimeoutError' ? 'La conexión está muy lenta. Inténtalo otra vez.' : 'Sin conexión. Revisa tu internet e inténtalo otra vez.');

let cutOff = false; // lo último se ha tenido que leer de la copia del aparato
export async function api(method, path, data) {
  const attempts = method === 'GET' ? 2 : 1; // las lecturas se reintentan una vez; las escrituras nunca (podrían duplicarse)
  let res;
  for (let i = 0; i < attempts; i++) {
    try {
      res = await fetch(path, {
        method,
        headers: data === undefined ? {} : { 'Content-Type': 'application/json' },
        body: data === undefined ? undefined : JSON.stringify(data),
        signal: timeoutSignal(),
      });
      break;
    } catch (e) {
      // sin red se enseña lo último que se vio, si se guardó; la barra de arriba ya dice que no hay conexión
      const saved = method === 'GET' && (i === attempts - 1 || navigator.onLine === false) ? await recall(path, store.me?.username) : null;
      if (saved) { cutOff = true; bus.emit('net', { online: false }); return saved; }
      if (i === attempts - 1) throw new NetError(netMessage(e));
      await sleep(600);
    }
  }
  if (cutOff) { cutOff = false; bus.emit('net', { online: true }); } // ya se llega otra vez
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && !path.startsWith('/api/login') && !path.startsWith('/api/register')) bus.emit('unauthorized');
    // 21-dic: cuenta suspendida desde el panel de administración — el servidor corta cualquier
    // acción autenticada con este mismo mensaje exacto; se avisa una vez a toda la app para mostrar
    // la pantalla de "cuenta suspendida" en vez de un aviso suelto en cada acción que falle.
    if (res.status === 403 && body.error === 'Tu cuenta ha sido suspendida por incumplir las normas de Shuji.') bus.emit('suspended');
    const fallback = res.status >= 500 ? 'El servidor tuvo un problema. Inténtalo en un momento.' : res.status === 413 ? 'Eso pesa demasiado.' : 'Algo salió mal';
    throw new ApiError(body.error || fallback, res.status);
  }
  if (method !== 'GET') bus.emit('changed', { method, path });
  else remember(path, body, store.me?.username, !(/^\/api\/groups\/(\d+)\/messages/.test(path) && store.groups.find((g) => g.id === Number(path.split('/')[3]))?.timer));
  if (method === 'DELETE') forgetPath(path, store.me?.username);
  return body;
}
for (const ev of ['logout', 'unauthorized', 'suspended']) bus.on(ev, forgetAll);

// ---------- registro de errores de la app ----------
const reported = new Set();
/** Anota en el servidor un fallo de la propia app (sin datos personales). Máximo 10 distintos por visita. */
export function reportError(err, kind = 'error') {
  const message = String(err?.message || err || 'Error desconocido').slice(0, 300);
  if (reported.has(message) || reported.size >= 10) return;
  reported.add(message);
  const detail = `${kind} · ${String(err?.stack || '').split('\n').slice(0, 3).join(' | ')}`.slice(0, 500);
  try {
    fetch('/api/errors', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message, detail, route: location.hash.slice(1) }), keepalive: true }).catch(() => {});
  } catch {}
  console.error(err);
}

let sending = 0;
/** ¿Se está subiendo algo ahora mismo? Mientras tanto no se recarga la app para actualizarla. */
export const uploading = () => sending > 0;
const counted = (job) => { sending++; return job.finally(() => { sending--; }); };

/** Con `onProgress` avisa de cuánto se ha subido (0 a 1). */
export function upload(method, path, blob, extraHeaders = {}, onProgress = null) {
  return onProgress ? putWithProgress(path, blob, onProgress, method, extraHeaders) : counted(sendBlob(method, path, blob, extraHeaders));
}
async function sendBlob(method, path, blob, extraHeaders) {
  let res;
  try {
    res = await fetch(path, { method, headers: { 'Content-Type': blob.type || 'application/octet-stream', ...extraHeaders }, body: blob });
  } catch {
    throw new NetError('Sin conexión. Revisa tu internet e inténtalo otra vez.');
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(body.error || 'No se pudo subir la foto', res.status);
  bus.emit('changed', { method, path });
  return body;
}

/** PUT de un archivo grande (vídeo) mostrando el progreso de subida: `body` es un Blob (se manda tal cual) o un
 *  FormData (varias partes, el navegador pone el tipo multipart). `fetch` no informa del progreso de subida, por
 *  eso aquí se usa XMLHttpRequest. Lo usan las publicaciones y las historias en vídeo. */
export function putWithProgress(path, body, onProgress, method = 'PUT', headers = {}) {
  return counted(new Promise((ok, no) => {
    const x = new XMLHttpRequest();
    x.open(method, path);
    if (!(body instanceof FormData)) x.setRequestHeader('Content-Type', body.type || 'application/octet-stream');
    for (const [k, v] of Object.entries(headers)) x.setRequestHeader(k, v);
    x.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(e.loaded / e.total); };
    x.onerror = x.ontimeout = () => no(new NetError('Sin conexión. Revisa tu internet e inténtalo otra vez.'));
    x.onload = () => {
      let b = {};
      try { b = JSON.parse(x.responseText); } catch {}
      if (x.status >= 200 && x.status < 300) { bus.emit('changed', { method, path }); ok(b); } else no(new ApiError(b.error || 'No se pudo publicar', x.status));
    };
    x.send(body);
  }));
}

/** Recorta la imagen elegida a un cuadrado de 512 px y la comprime (JPEG) antes de subirla. */
/** Si ya se está pidiendo, no se pide en paralelo: se repite una vez al terminar, con lo último. */
function oneAtATime(job) {
  let running = null;
  let again = false;
  return () => {
    if (running) { again = true; return running; }
    running = (async () => { do { again = false; await job(); } while (again); })().finally(() => { running = null; });
    return running;
  };
}
export const refreshChats = oneAtATime(async () => {
  const [{ chats }] = await Promise.all([api('GET', '/api/chats'), refreshChatRequests()]);
  store.chats = chats;
  bus.emit('chats');
});
export const unreadTotal = () => store.chats.reduce((n, c) => n + c.unread, 0);
// Solicitudes de mensaje pendientes dirigidas a mí (24-dic): se refrescan siempre junto a los chats
// (mismo evento en vivo que los avisa — un mensaje nuevo puede ser justo una solicitud nueva), para
// que la fila "Solicitudes de mensaje" de la lista de chats nunca se quede con un número viejo.
export async function refreshChatRequests() {
  const { requests } = await api('GET', '/api/chats/requests');
  store.chatRequests = requests;
  bus.emit('chatRequests');
}
export const refreshGroups = oneAtATime(async () => {
  const { groups } = await api('GET', '/api/groups');
  store.groups = groups;
  bus.emit('groups');
});
export const unreadGroups = () => store.groups.reduce((n, g) => n + g.unread, 0);

// ---------- tiempo real ----------
let socket = null;
let retry = 0;
let wanted = false;
let timer = null;

export function connect() {
  wanted = true;
  if (socket && socket.readyState <= 1) return;
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  socket = new WebSocket(`${proto}//${location.host}/ws`);
  socket.onopen = () => {
    const wasRetry = retry > 0;
    retry = 0;
    bus.emit('net', { online: true });
    if (wasRetry) bus.emit('reconnected');
  };
  socket.onmessage = (e) => {
    let ev;
    try {
      ev = JSON.parse(e.data);
    } catch {
      return;
    }
    handle(ev);
  };
  socket.onclose = () => {
    socket = null;
    if (!wanted) return;
    bus.emit('net', { online: false });
    retry += 1;
    clearTimeout(timer);
    timer = setTimeout(connect, Math.min(1000 * 2 ** (retry - 1), 15000));
  };
}

/** Conecta otra vez ya, sin esperar turno: al volver la red o la app el canal anterior suele estar muerto sin avisar. */
function reconnectNow() {
  if (!wanted) return;
  clearTimeout(timer);
  if (socket) { socket.onclose = null; socket.onmessage = null; socket.close(); socket = null; }
  retry = Math.max(1, retry);
  connect();
}
window.addEventListener('online', reconnectNow);
let hiddenAt = 0;
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') hiddenAt = Date.now();
  else if (hiddenAt && Date.now() - hiddenAt > 30_000) reconnectNow();
});

export function disconnect() {
  wanted = false;
  clearTimeout(timer);
  socket?.close();
  socket = null;
}

export function sendEvent(obj) {
  if (socket?.readyState === 1) socket.send(JSON.stringify(obj));
}

function handle(ev) {
  if (ev.t === 'presence') {
    const chat = store.chats.find((c) => c.user.username === ev.user);
    if (chat) {
      chat.user.online = ev.online;
      chat.user.lastSeen = ev.lastSeen;
      chat.user.presenceHidden = !!ev.hidden;
      bus.emit('chats');
    }
    bus.emit('presence', ev);
  } else if (ev.t === 'petact') {
    bus.emit('petact', ev);
  } else if (ev.t === 'pet') {
    bus.emit('pet', ev);
  } else if (ev.t === 'link') {
    bus.emit('link', ev);
  } else if (ev.t === 'message') {
    if (!ev.message.mine) typing(`u:${ev.from}`, null);
    bus.emit('message', ev);
    refreshChats().catch(() => {});
  } else if (ev.t === 'msgedit') {
    bus.emit('msgedit', ev);
    // igual que un mensaje nuevo: si el editado era el último de la conversación, la vista previa
    // de la lista de chats debe reflejar el texto nuevo, no el viejo.
    refreshChats().catch(() => {});
  } else if (ev.t === 'msgdel' || ev.t === 'msghide') {
    // borrar un mensaje (para todos o solo para mí): la lista de chats recalcula la vista previa
    bus.emit(ev.t, ev);
    refreshChats().catch(() => {});
  } else if (ev.t === 'chatrequest') {
    // Me aceptaron una solicitud de mensaje que yo había mandado (24-dic): la conversación pasa a
    // verse como un chat normal, tanto si estoy mirándola (views-chat.js la escucha) como en la
    // propia lista de chats (ya no lleva "Solicitud enviada").
    bus.emit('chatrequest', ev);
    refreshChats().catch(() => {});
  } else if (ev.t === 'storyreact' || ev.t === 'storymention' || ev.t === 'storyrepost' || ev.t === 'storyvote' || ev.t === 'storychain' || ev.t === 'anon' || ev.t === 'follow' || ev.t === 'visit' || ev.t === 'postlike' || ev.t === 'postreact' || ev.t === 'postrepost' || ev.t === 'postcomment' || ev.t === 'postmention' || ev.t === 'commentmention' || ev.t === 'posttag' || ev.t === 'grouprole' || ev.t === 'eventsoon' || ev.t === 'reminder' || ev.t === 'pollend' || ev.t === 'award' || ev.t === 'msgreact') {
    bus.emit(ev.t, ev);
  } else if (ev.t === 'gift') {
    bus.emit('gift', ev);
  } else if (ev.t === 'mention') {
    bus.emit('mention', ev);
  } else if (ev.t === 'gmsg') {
    typing(`g:${ev.group}`, null);
    bus.emit('gmsg', ev);
    refreshGroups().catch(() => {});
  } else if (ev.t === 'groupmention') {
    bus.emit('groupmention', ev);
  } else if (ev.t === 'gthreadmsg') {
    bus.emit('gthreadmsg', ev);
  } else if (ev.t === 'group') {
    bus.emit('group', ev);
    // «está escribiendo» llega cada pocos segundos: no hay nada nuevo que pedir al servidor
    if (ev.event === 'typing') typing(`g:${ev.group}`, ev.name); else refreshGroups().catch(() => {});
  } else if (ev.t === 'read') {
    bus.emit('read', ev);
  } else if (ev.t === 'once') {
    bus.emit('once', ev);
  } else if (ev.t === 'delivered') {
    bus.emit('delivered', ev);
  } else if (ev.t === 'typing') {
    typing(`u:${ev.from}`, ev.from);
    bus.emit('typing', ev);
  } else if (ev.t === 'bg') {
    bus.emit('bg', ev);
  } else if (ev.t === 'voicesignal') {
    bus.emit('voicesignal', ev);
  } else if (ev.t === 'voicepeerleft') {
    bus.emit('voicepeerleft', ev);
  } else if (ev.t === 'call') {
    bus.emit('call', ev);
  } else if (ev.t === 'callsignal') {
    bus.emit('callsignal', ev);
  } else if (ev.t === 'game') {
    // 23-dic: encontrado al construir "fijar mensaje" — este evento ya se mandaba desde el servidor
    // (una jugada de 3 en raya) pero nunca tenía su propio caso aquí, así que la jugada de la otra
    // persona nunca llegaba en vivo a la pantalla (solo se veía al recargar o reabrir el chat).
    bus.emit('game', ev);
  } else if (ev.t === 'msgpin') {
    bus.emit('msgpin', ev);
  }
}

// ---------- quién está escribiendo, para las listas de chats y grupos ----------
const typers = new Map(); // «u:ana» o «g:5» -> { name, timer }
/** El nombre de quien escribe ahora mismo en esa conversación, o null. */
export const typingIn = (key) => typers.get(key)?.name ?? null;
/** `name` null: ha dejado de escribir (llegó su mensaje). Si no llega nada más, se borra solo. */
function typing(key, name) {
  const was = typers.get(key);
  clearTimeout(was?.timer);
  if (name) typers.set(key, { name, timer: setTimeout(() => typing(key, null), 3500) }); else typers.delete(key);
  if ((was?.name ?? null) !== (name ?? null)) bus.emit('typers');
}

// ---------- catálogo de estilo del perfil (efectos, stickers, notas) ----------
let decorCache = null;
export async function getDecor() {
  // se guarda la petición, no la respuesta: así ocho sitios que lo piden a la vez hacen una sola
  const asked = (decorCache ??= api('GET', '/api/decor'));
  try { return await asked; } catch (err) { if (decorCache === asked) decorCache = null; throw err; }
}
/** Olvida el catálogo guardado: hace falta tras cambiar el tema, porque el orden de portadas/efectos depende de él. */
export function invalidateDecor() {
  decorCache = null;
}

/** ¿Quiere la persona avisos de esta clase? (Ajustes → Avisos; clases en server/notices.ts) */
export const wantsNotice = (kind) => !(store.me?.noticesOff ?? []).includes(kind);
