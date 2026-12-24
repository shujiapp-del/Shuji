// Estado compartido, llamadas al servidor y tiempo real.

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
/** No se pudo llegar al servidor. */
export class NetError extends Error {}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const timeoutSignal = () => (typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(20000) : undefined);
const netMessage = (e) => (e?.name === 'TimeoutError' ? 'La conexión está muy lenta. Inténtalo otra vez.' : 'Sin conexión. Revisa tu internet e inténtalo otra vez.');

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
      if (i === attempts - 1) throw new NetError(netMessage(e));
      await sleep(600);
    }
  }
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
  return body;
}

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

export async function upload(method, path, blob, extraHeaders = {}) {
  let res;
  try {
    res = await fetch(path, { method, headers: { 'Content-Type': blob.type || 'application/octet-stream', ...extraHeaders }, body: blob });
  } catch {
    throw new NetError('Sin conexión. Revisa tu internet e inténtalo otra vez.');
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(body.error || 'No se pudo subir la foto', res.status);
  return body;
}

/** PUT de un archivo grande (vídeo) mostrando el progreso de subida: `body` es un Blob (se manda tal cual) o un
 *  FormData (varias partes, el navegador pone el tipo multipart). `fetch` no informa del progreso de subida, por
 *  eso aquí se usa XMLHttpRequest. Lo usan las publicaciones y las historias en vídeo. */
export function putWithProgress(path, body, onProgress, method = 'PUT') {
  return new Promise((ok, no) => {
    const x = new XMLHttpRequest();
    x.open(method, path);
    if (!(body instanceof FormData)) x.setRequestHeader('Content-Type', body.type || 'application/octet-stream');
    x.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(e.loaded / e.total); };
    x.onerror = x.ontimeout = () => no(new NetError('Sin conexión. Revisa tu internet e inténtalo otra vez.'));
    x.onload = () => {
      let b = {};
      try { b = JSON.parse(x.responseText); } catch {}
      if (x.status >= 200 && x.status < 300) ok(b); else no(new ApiError(b.error || 'No se pudo publicar', x.status));
    };
    x.send(body);
  });
}

/** Recorta la imagen elegida a un cuadrado de 512 px y la comprime (JPEG) antes de subirla. */
export async function prepareAvatar(file) {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) throw new Error('Usa una imagen PNG, JPG o WebP');
  let bmp;
  try {
    bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new Error('No se pudo leer esa imagen');
  }
  const side = Math.min(bmp.width, bmp.height);
  const out = Math.min(512, side);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = out;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#16161D';
  ctx.fillRect(0, 0, out, out);
  ctx.drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, out, out);
  bmp.close?.();
  const blob = await new Promise((ok) => canvas.toBlob(ok, 'image/jpeg', 0.86));
  if (!blob) throw new Error('No se pudo preparar la foto');
  return blob;
}

/** Recorta la imagen de la galería a formato panorámico (1200×500), la comprime y comprueba que quepa en el límite del servidor. */
export async function prepareCover(file, maxBytes = 650 * 1024) {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) throw new Error('Usa una imagen PNG, JPG o WebP');
  let bmp;
  try {
    bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new Error('No se pudo leer esa imagen');
  }
  const W = 1200, H = 500;
  const k = Math.max(W / bmp.width, H / bmp.height);
  const sw = W / k, sh = H / k;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  canvas.getContext('2d').drawImage(bmp, (bmp.width - sw) / 2, (bmp.height - sh) / 2, sw, sh, 0, 0, W, H);
  bmp.close?.();
  for (const q of [0.86, 0.75, 0.64, 0.52]) {
    const blob = await new Promise((ok) => canvas.toBlob(ok, 'image/jpeg', q));
    if (blob && blob.size <= maxBytes) return blob;
  }
  throw new Error('La imagen es demasiado pesada, prueba con otra');
}

export async function refreshChats() {
  const [{ chats }] = await Promise.all([api('GET', '/api/chats'), refreshChatRequests()]);
  store.chats = chats;
  bus.emit('chats');
}
export const unreadTotal = () => store.chats.reduce((n, c) => n + c.unread, 0);
// Solicitudes de mensaje pendientes dirigidas a mí (24-dic): se refrescan siempre junto a los chats
// (mismo evento en vivo que los avisa — un mensaje nuevo puede ser justo una solicitud nueva), para
// que la fila "Solicitudes de mensaje" de la lista de chats nunca se quede con un número viejo.
export async function refreshChatRequests() {
  const { requests } = await api('GET', '/api/chats/requests');
  store.chatRequests = requests;
  bus.emit('chatRequests');
}
export async function refreshGroups() {
  const { groups } = await api('GET', '/api/groups');
  store.groups = groups;
  bus.emit('groups');
}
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
    bus.emit('message', ev);
    refreshChats().catch(() => {});
  } else if (ev.t === 'msgedit') {
    bus.emit('msgedit', ev);
    // igual que un mensaje nuevo: si el editado era el último de la conversación, la vista previa
    // de la lista de chats debe reflejar el texto nuevo, no el viejo.
    refreshChats().catch(() => {});
  } else if (ev.t === 'chatrequest') {
    // Me aceptaron una solicitud de mensaje que yo había mandado (24-dic): la conversación pasa a
    // verse como un chat normal, tanto si estoy mirándola (views-chat.js la escucha) como en la
    // propia lista de chats (ya no lleva "Solicitud enviada").
    bus.emit('chatrequest', ev);
    refreshChats().catch(() => {});
  } else if (ev.t === 'storyreact' || ev.t === 'storymention' || ev.t === 'storyrepost' || ev.t === 'storyvote' || ev.t === 'anon' || ev.t === 'follow' || ev.t === 'visit' || ev.t === 'postlike' || ev.t === 'postreact' || ev.t === 'postrepost' || ev.t === 'postcomment' || ev.t === 'postmention' || ev.t === 'commentmention' || ev.t === 'posttag' || ev.t === 'grouprole' || ev.t === 'msgreact') {
    bus.emit(ev.t, ev);
  } else if (ev.t === 'gift') {
    bus.emit('gift', ev);
  } else if (ev.t === 'mention') {
    bus.emit('mention', ev);
  } else if (ev.t === 'gmsg') {
    bus.emit('gmsg', ev);
    refreshGroups().catch(() => {});
  } else if (ev.t === 'groupmention') {
    bus.emit('groupmention', ev);
  } else if (ev.t === 'gthreadmsg') {
    bus.emit('gthreadmsg', ev);
  } else if (ev.t === 'group') {
    bus.emit('group', ev);
    refreshGroups().catch(() => {});
  } else if (ev.t === 'read') {
    bus.emit('read', ev);
  } else if (ev.t === 'delivered') {
    bus.emit('delivered', ev);
  } else if (ev.t === 'typing') {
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

// ---------- catálogo de estilo del perfil (efectos, stickers, notas) ----------
let decorCache = null;
export async function getDecor() {
  decorCache ??= await api('GET', '/api/decor');
  return decorCache;
}
/** Olvida el catálogo guardado: hace falta tras cambiar el tema, porque el orden de portadas/efectos depende de él. */
export function invalidateDecor() {
  decorCache = null;
}
