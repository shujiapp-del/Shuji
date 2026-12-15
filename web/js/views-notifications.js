// Actividad: lo que de verdad importa (te siguieron, comentaron tu publicación o te mencionaron) —
// no "le gustó" ni "reaccionó", que son ruido, no señal (ver aprendizajes-y-errores). Antes de esto,
// un aviso solo existía como un toast al momento (si estabas dentro de la app en ese segundo exacto)
// y se perdía para siempre si no lo veías — esta pantalla es la memoria durable de eso.
import { api, bus } from './core.js';
import { avatar, h, icon, nameWithMarks, toast } from './dom.js';

const enc = encodeURIComponent;
const ago = (ts) => {
  const s = (Date.now() - ts) / 1000;
  if (s < 60) return 'ahora';
  if (s < 3600) return `${Math.floor(s / 60)} min`;
  if (s < 86400) return `${Math.floor(s / 3600)} h`;
  if (s < 604800) return `${Math.floor(s / 86400)} d`;
  return `${Math.floor(s / 604800)} sem`;
};

/** Texto de la fila según el tipo — siempre nombrando a la persona primero, como el resto de la app. */
function lineFor(n) {
  if (n.type === 'follow') return 'empezó a seguirte';
  if (n.type === 'comment') return n.commentBody ? `comentó: «${n.commentBody}»` : 'comentó tu publicación';
  if (n.post) return 'te mencionó en una publicación';
  return n.noteText ? `te mencionó en su nota: «${n.noteText}»` : 'te mencionó';
}

function row(n) {
  const href = n.type === 'follow' ? `#/u/${enc(n.actor.username)}` : n.post ? `#/post/${n.post.id}` : `#/u/${enc(n.actor.username)}`;
  const thumb = n.post && n.post.media
    ? h('img', { class: 'notif-thumb', src: n.post.kind === 'video' ? `${n.post.media}#t=0.1` : n.post.media, alt: '', loading: 'lazy' })
    : null;
  return h('a', { class: `row notif-row${n.read ? '' : ' unread'}`, href },
    avatar(n.actor, { size: 44 }),
    h('div', { class: 'body' },
      h('div', { class: 'notif-text' }, h('b', { class: 'with-marks' }, ...nameWithMarks(n.actor.name, n.actor)), ' ', lineFor(n)),
      h('div', { class: 'sub' }, ago(n.at))),
    thumb);
}

export async function notificationsView(root) {
  root.append(h('header', { class: 'top has-back' }, h('a', { class: 'icon-btn', href: '#/inicio', 'aria-label': 'Volver a Inicio' }, icon('back')), h('h1', null, 'Actividad')));
  const list = h('div', { class: 'stack notif-list' });
  const sentinel = h('div', { class: 'fsentinel', 'aria-hidden': 'true' });
  root.append(list, sentinel);

  let items = [];
  let next = null;
  let loading = false;

  function paint() {
    list.replaceChildren(...(items.length
      ? items.map(row)
      : [h('div', { class: 'empty' }, h('h2', null, 'Nada por aquí todavía'), h('p', null, 'Cuando alguien te siga, comente tu publicación o te mencione, lo verás en esta lista.'))]));
  }

  async function loadMore() {
    if (loading || (items.length && next == null)) return;
    loading = true;
    try {
      const d = await api('GET', `/api/notifications${next ? `?offset=${next}` : ''}`);
      items.push(...d.items);
      next = d.next;
      paint();
    } catch (e) {
      if (!items.length) list.replaceChildren(h('div', { class: 'empty' }, h('h2', null, 'No se pudo cargar'), h('p', null, e.message)));
    } finally { loading = false; }
  }

  const io = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) loadMore(); }, { rootMargin: '400px' });
  io.observe(sentinel);
  await loadMore();
  // se marca como leído DESPUÉS de pintar la primera tanda: así la visita en la que por fin las ves
  // todavía las resalta como nuevas, y recién la siguiente vez que entres aparecen normales.
  api('POST', '/api/notifications/read-all').catch(() => {});
  bus.emit('notifications-read');

  return () => io.disconnect();
}

/** Insignia de "sin leer" para el botón de campana — se actualiza sola al reconectar, al llegar algo
 *  nuevo (seguidor/comentario en vivo) o al volver de ver la actividad. Devuelve el elemento y una
 *  función para dejar de escuchar cuando la pantalla que la montó se cierra. */
export function bellBadge() {
  const dot = h('span', { class: 'bell-count', hidden: true });
  const refresh = () => {
    api('GET', '/api/notifications/unread-count').then((d) => {
      dot.hidden = !d.count;
      dot.textContent = d.count > 9 ? '9+' : String(d.count);
    }).catch(() => {});
  };
  refresh();
  const offs = [bus.on('reconnected', refresh), bus.on('notifications-read', () => { dot.hidden = true; }),
    bus.on('follow', refresh), bus.on('postcomment', refresh), bus.on('mention', refresh)];
  return { el: dot, stop: () => offs.forEach((off) => off()) };
}
