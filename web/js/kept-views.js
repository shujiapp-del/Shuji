// Pantallas que se dejan vivas al salir de ellas, para volver justo donde se estaba (posición, lo ya cargado y el mismo
// orden), como en Instagram y WhatsApp. `main.js` guarda aquí la que se deja y la recupera al volver.
import { bus } from './core.js';

/** Las raíces de cada pestaña y las pantallas de las que se entra y se sale mucho. */
const KEEP = /^#\/(?:$|(?:inicio|grupos|buscar|perfil|comunidades|actividad)$|u\/[^/]+(?:\/(?:seguidores|siguiendo))?$|tag\/[^/]+$|post\/\d+$)/;
const MAX = 8;
const MINUTES = 20;
const kept = new Map(); // dirección -> { view, cleanup, spots, at }

const drop = (hash) => { const k = kept.get(hash); if (k) { kept.delete(hash); k.cleanup?.(); } };
export function forgetViews(test = () => true) { for (const hash of [...kept.keys()]) if (test(hash)) drop(hash); }

/** Guarda la pantalla si es de las que se conservan. Si no, devuelve false y quien llama la desmonta. */
export function keepView(hash, view, cleanup) {
  if (!KEEP.test(hash)) return false;
  // Al sacarla del documento el navegador olvida cuánto se había bajado en cada lista: se apunta antes.
  const spots = [view, ...view.querySelectorAll('*')].filter((el) => el.scrollTop || el.scrollLeft).map((el) => [el, el.scrollTop, el.scrollLeft]);
  for (const m of view.querySelectorAll('video, audio')) m.pause();
  drop(hash);
  kept.set(hash, { view, cleanup, spots, at: Date.now() });
  if (kept.size > MAX) drop(kept.keys().next().value);
  return true;
}

/** La pantalla guardada de esa dirección, o null. Quien la pide la mete en el documento y llama a `place()`. */
export function takeView(hash) {
  const k = kept.get(hash);
  if (!k) return null;
  if (Date.now() - k.at > MINUTES * 60_000) { drop(hash); return null; }
  kept.delete(hash);
  return { ...k, place: () => { for (const [el, top, left] of k.spots) { el.scrollTop = top; el.scrollLeft = left; } } };
}

// Lo que se cambia en otra pantalla no puede verse viejo al volver: esas pantallas se vuelven a hacer.
const mine = (hash) => hash === '#/perfil' || hash === '#/actividad';
const STALE = [
  [/^\/api\/(me|decor|premium|highlights|note|notes|stories|accounts|promotion|vitrina|boards)\b/, mine],
  [/^\/api\/(follow|followers)\b/, (hash) => mine(hash) || hash === '#/buscar' || /^#\/u\//.test(hash)],
  [/^\/api\/(block|blocks|mutes?)\b/, () => true],
  [/^\/api\/groups/, (hash) => hash === '#/grupos' || hash === '#/comunidades'],
];
bus.on('changed', ({ method, path }) => {
  for (const [re, test] of STALE) if (re.test(path)) forgetViews(test);
  // Publicar, editar o borrar cambia el perfil, Inicio y donde salga; reaccionar o comentar se pone al día solo (postsync).
  if (/^\/api\/posts/.test(path) && (method !== 'POST' || /\/(pin|archive|repost|not-interested|report)$/.test(path))) forgetViews((hash) => hash !== '#/' && hash !== '#/grupos');
  if (/^\/api\/users\/[^/]+\/(block|mute)/.test(path)) forgetViews();
});
for (const ev of ['logout', 'login', 'unauthorized']) bus.on(ev, () => forgetViews());
