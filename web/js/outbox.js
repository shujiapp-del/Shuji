// Bandeja de salida de los mensajes escritos: salen de uno en uno y en orden. Sin conexión se quedan aquí (con su
// reloj en la burbuja) y salen solos al volver la red, aunque se haya salido del chat o cerrado la app. Cada mensaje
// lleva su `cid`: si la respuesta del servidor se perdió, al repetir el envío no se duplica.
import { ApiError, NetError, api, bus, store } from './core.js';

const slot = () => `shuji-outbox-${store.me?.username ?? ''}`;
const read = () => { try { return JSON.parse(localStorage.getItem(slot())) ?? []; } catch { return []; } };
const write = (list) => { try { if (list.length) localStorage.setItem(slot(), JSON.stringify(list)); else localStorage.removeItem(slot()); } catch { /* sin espacio o en privado: queda en memoria */ } };

let memory = null; // la lista en uso; localStorage es su copia
let owner = '';
function items() {
  if (!memory || owner !== slot()) { memory = read(); owner = slot(); }
  return memory;
}
const drop = (cid) => { memory = items().filter((x) => x.cid !== cid); write(memory); };

let n = 0;
export const newCid = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}-${++n}`;

/** Lo que aún no ha salido de esa conversación («u:ana», «g:5:12»), en orden. */
export const waitingFor = (key) => items().filter((x) => x.key === key);

/** `item`: { cid, key, path, data, at, replyTo }. El resultado llega por el evento «outbox»: { cid, key, res } o { cid, key, err }. */
export function queueMessage(item) {
  if (!items().some((x) => x.cid === item.cid)) { memory = [...items(), item]; write(memory); }
  flush();
}

let running = false;
let timer = 0;
/** Envía todo lo que haya. Si no hay conexión, para y lo vuelve a intentar más tarde. */
export async function flush() {
  if (running || !store.me) return;
  running = true;
  clearTimeout(timer);
  let wait = 0;
  while (store.me && items().length) {
    const { cid, key, path, data } = items()[0];
    try {
      const res = await api('POST', path, { ...data, cid });
      drop(cid);
      bus.emit('outbox', { cid, key, res });
    } catch (err) {
      // Sin red, con el servidor caído o por ir muy rápido: no es culpa del mensaje, espera su turno.
      if (err instanceof NetError || (err instanceof ApiError && (err.status === 429 || err.status >= 500))) { wait = err.status === 429 ? 3000 : 12_000; break; }
      drop(cid);
      bus.emit('outbox', { cid, key, err });
    }
  }
  running = false;
  if (wait) timer = setTimeout(flush, wait);
}

bus.on('net', (ev) => { if (ev.online) flush(); });
window.addEventListener('online', () => flush());
