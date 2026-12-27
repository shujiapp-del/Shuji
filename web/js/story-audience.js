// Quién ve una historia. La última elección vale para la siguiente, como en Instagram.
const KEY = 'shuji-historia-para';
export const AUDIENCES = [
  ['followers', 'Seguidores', 'Quien te sigue y la gente con quien hablas'],
  ['contacts', 'Contactos', 'Solo la gente con quien hablas'],
  ['close', 'Mejores amigos', 'Solo tu lista'],
  ['everyone', 'Todos', 'Cualquiera que entre en tu perfil'],
];
export const AUD_LABELS = Object.fromEntries(AUDIENCES.map(([id, label]) => [id, label]));
export function lastAudience() {
  try { const v = localStorage.getItem(KEY); return v in AUD_LABELS ? v : 'contacts'; } catch { return 'contacts'; }
}
export function rememberAudience(id) { try { localStorage.setItem(KEY, id); } catch { /* sin almacenamiento: se elige cada vez */ } }
