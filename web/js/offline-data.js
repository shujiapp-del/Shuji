// Lo último que se vio, guardado en el aparato para poder leerlo sin conexión, como en WhatsApp: chats, grupos, mensajes,
// Inicio y perfiles. Solo se usa cuando no se llega al servidor. Se borra al cerrar sesión o si la sesión deja de valer.
const BOX = 'datos';
const MAX = 80; // direcciones guardadas
const DAYS = 14;

/** Qué se guarda, y con qué nombre (la semilla del orden de Inicio cambia en cada visita: sobra). */
function keyOf(path) {
  const [p, q = ''] = path.split('?');
  if (p === '/api/feed') return /(^|&)(offset|kind)=/.test(q) ? null : `${p}?${/tab=people/.test(q) ? 'people' : 'foryou'}`;
  if (/^\/api\/users\/[^/]+\/posts$/.test(p)) return /offset=/.test(q) ? null : path;
  if (q) return null;
  return /^\/api\/(me|chats|chats\/requests|groups|stories|notes)$/.test(p) || /^\/api\/chats\/[^/]+\/messages$/.test(p) || /^\/api\/groups\/\d+(\/messages)?$/.test(p) || /^\/api\/users\/[^/]+(\/social)?$/.test(p) || /^\/api\/posts\/\d+(\/comments)?$/.test(p) ? p : null;
}
// Cada cuenta de este aparato tiene lo suyo; lo único común es quién entró la última vez.
const url = (key, who) => `/_datos/${key === '/api/me' ? '' : encodeURIComponent(who)}${key}`;
const open = () => (typeof caches === 'undefined' ? Promise.reject(new Error('sin almacén')) : caches.open(BOX));

const queue = new Map(); // se escribe un momento después y de una vez: la lista de chats se pide muchas veces seguidas
let timer = 0;
async function write() {
  timer = 0;
  const jobs = [...queue];
  queue.clear();
  try {
    const box = await open();
    for (const [at, text] of jobs) await box.put(at, new Response(text));
    const all = await box.keys();
    if (all.length > MAX) for (const old of all.filter((r) => !/\/api\/(me|chats|groups|chats\/requests)$/.test(new URL(r.url).pathname)).slice(0, all.length - MAX)) await box.delete(old);
  } catch { /* sin sitio o en privado: simplemente no habrá copia */ }
}
/** `who`: la cuenta que lo pidió. `keep` a false (mensajes temporales): no se guarda y se quita lo que hubiera. */
export function remember(path, data, who, keep = true) {
  const key = keyOf(path);
  if (!key || (key !== '/api/me' && !who) || (key === '/api/me' && !data?.user)) return;
  if (!keep || data?.timer) return void forget(key, who);
  queue.set(url(key, who), JSON.stringify({ at: Date.now(), data })); // ya en texto: las pantallas cambian luego estos datos
  timer ||= setTimeout(write, 1200);
}
/** Lo guardado de esa dirección, o null. */
export async function recall(path, who) {
  const key = keyOf(path);
  if (!key || (key !== '/api/me' && !who)) return null;
  try {
    const text = queue.get(url(key, who)) ?? await (await (await open()).match(url(key, who)))?.text();
    if (!text) return null;
    const { at, data } = JSON.parse(text);
    return Date.now() - at < DAYS * 86_400_000 ? data : null;
  } catch { return null; }
}
/** Lo que se borra de una conversación no puede seguir en la copia. */
export function forgetPath(path, who) {
  const m = /^\/api\/(chats|groups)\/[^/?]+/.exec(path);
  if (m) forget(`${m[0]}/messages`, who);
}
const forget = (key, who) => { queue.delete(url(key, who)); open().then((b) => b.delete(url(key, who))).catch(() => {}); };
export function forgetAll() {
  queue.clear();
  clearTimeout(timer);
  timer = 0;
  try { return caches.delete(BOX).catch(() => {}); } catch { return null; }
}
