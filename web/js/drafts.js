// Borradores: lo que dejas a medio escribir en un chat o grupo te espera ahí, en este aparato.
import { bus, store } from './core.js';

const key = () => `shuji-borradores:${store.me?.username ?? ''}`;
const all = () => { try { return JSON.parse(localStorage.getItem(key())) ?? {}; } catch { return {}; } };

export const draftOf = (id) => all()[id] ?? '';

let timer = null;
export function saveDraft(id, text) {
  const d = all();
  const value = text.trim() ? text : '';
  if ((d[id] ?? '') === value) return;
  if (value) d[id] = value; else delete d[id];
  try { localStorage.setItem(key(), JSON.stringify(d)); } catch { /* sin espacio: se queda sin borrador */ }
  clearTimeout(timer); // la lista de chats se repinta al parar de escribir, no en cada tecla
  timer = setTimeout(() => bus.emit('draft', id), 400);
}

/** Al cerrar sesión no queda nada escrito en el aparato. */
export const clearDrafts = () => { try { localStorage.removeItem(key()); } catch {} };
