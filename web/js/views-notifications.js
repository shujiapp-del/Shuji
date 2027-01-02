// Actividad: lo que ha pasado con lo tuyo (seguidores, comentarios, reacciones, menciones, grupos), agrupado y por fecha.
import { awardBadge, awardText } from './awards.js';
import { skelRows } from './skeleton.js';
import { api, bus, getDecor } from './core.js';
import { emptyArt, avatar, h, icon, nameWithMarks, toast } from './dom.js';
import { reactionThumb } from './decor.js';
import { isPlain, previewText } from './msg-kinds.js';
import { openInvite } from './invite.js';
import { videoThumb } from './views-stories.js';

const enc = encodeURIComponent;
const ago = (ts) => {
  const s = (Date.now() - ts) / 1000;
  if (s < 60) return 'ahora';
  if (s < 3600) return `${Math.floor(s / 60)} min`;
  if (s < 86400) return `${Math.floor(s / 3600)} h`;
  if (s < 604800) return `${Math.floor(s / 86400)} d`;
  return `${Math.floor(s / 604800)} sem`;
};
const startOfDay = (ts) => { const d = new Date(ts); d.setHours(0, 0, 0, 0); return d.getTime(); };
/** «Nuevo», «Hoy», «Esta semana» o «Antes», como Instagram. */
function sectionOf(n) {
  if (!n.read) return 'Nuevo';
  const days = Math.floor((startOfDay(Date.now()) - startOfDay(n.at)) / 86400000);
  return days <= 0 ? 'Hoy' : days < 7 ? 'Esta semana' : 'Antes';
}

/** Lo mismo hecho varias veces seguidas por la misma persona es una sola fila: comentarios en una publicación, etiquetas y
 *  reacciones en varias. */
function merge(items) {
  const out = [];
  for (const n of items) {
    const prev = out.at(-1);
    const same = prev && n.type === prev.type && prev.actor.username === n.actor.username
      && ((n.type === 'comment' && prev.post?.id === n.post?.id) || (['tag', 'react'].includes(n.type) && !!n.post && (n.groupCount || 1) === 1 && (prev.groupCount || 1) === 1)) && sectionOf(prev) === sectionOf(n);
    if (same) prev.times += 1; else out.push({ ...n, times: 1 });
  }
  return out;
}

/** Lo que escribió: entre comillas, o el propio sticker si solo mandó uno. */
let catalog = [];
const said = (body) => (isPlain(body) ? [`«${body}»`] : [h('span', { class: 'notif-stk' }, reactionThumb(body, catalog) ?? previewText(body))]);

/** Texto de la fila según el tipo — siempre nombrando a la persona primero, como el resto de la app.
 *  Para reacciones (en publicaciones e historias), agrupado: "y N más" si `groupCount` > 1, en vez
 *  de una fila por cada "me gusta" — eso sería ruido, no una ventana de verdad a lo que importa. */
function lineFor(n) {
  const more = (n.groupCount || 1) - 1;
  if (n.type === 'follow') return 'empezó a seguirte';
  if (n.type === 'collab') return n.pending ? 'te invita a publicar juntos' : 'te invitó a publicar juntos';
  if (n.type === 'collabok') return 'ha aceptado publicar contigo';
  if (n.type === 'joined') return 'se ha unido con tu invitación';
  if (n.type === 'visit') return 'visitó tu perfil';
  if (n.type === 'comment' && n.times > 1) return [`comentó ${n.times} veces tu publicación${n.commentBody ? ': ' : ''}`, ...(n.commentBody ? said(n.commentBody) : [])];
  if (n.type === 'comment') return n.commentBody ? ['comentó: ', ...said(n.commentBody)] : 'comentó tu publicación';
  if (n.type === 'react' && n.times > 1) return `reaccionó a ${n.times} publicaciones tuyas`;
  if (n.type === 'react') return more > 0 ? `y ${more} persona${more === 1 ? '' : 's'} más reaccionaron a tu publicación` : 'reaccionó a tu publicación';
  if (n.type === 'repost') return more > 0 ? `y ${more} persona${more === 1 ? '' : 's'} más compartieron tu publicación` : 'compartió tu publicación';
  if (n.type === 'storyreact') return more > 0 ? `y ${more} persona${more === 1 ? '' : 's'} más reaccionaron a tu historia` : 'reaccionó a tu historia';
  if (n.type === 'storyvote') return more > 0 ? `y ${more} persona${more === 1 ? '' : 's'} más votaron en tu encuesta` : 'votó en tu encuesta';
  if (n.type === 'storyrepost') return more > 0 ? `y ${more} persona${more === 1 ? '' : 's'} más republicaron tu historia` : 'republicó tu historia';
  if (n.type === 'storychain') return 'ha añadido la suya a tu historia';
  if (n.type === 'storymention') return 'te mencionó en su historia';
  if (n.type === 'award') return awardText(n.group ?? {});
  if (n.type === 'reminder') return ['Me pediste que te recordara ', n.remind.mine ? 'tu mensaje' : 'este mensaje', ` de ${n.remind.name}: `, ...said(n.remind.body)];
  if (n.type === 'pollend') return n.mine ? 'Tu encuesta ha terminado. Mira el resultado' : `La encuesta de ${n.actor.name} en la que votaste ha terminado`;
  if (n.type === 'eventsoon') return n.group ? `${n.group.title}: empieza dentro de poco, en ${n.group.name}` : 'Un evento empieza dentro de poco';
  if (n.type === 'grouprole') return n.group ? `te dio el rol "${n.group.roleName}" en ${n.group.name}` : 'te dio un rol en un grupo';
  if (n.type === 'groupmention') return n.group ? `te mencionó en #${n.group.channelName} de ${n.group.name}` : 'te mencionó en un grupo';
  if (n.type === 'mention' && n.post && n.commentBody) return ['te mencionó en un comentario: ', ...said(n.commentBody)];
  if (n.type === 'tag' && n.times > 1) return `te etiquetó en ${n.times} publicaciones`;
  if (n.type === 'tag') return 'te etiquetó en una publicación';
  if (n.type === 'reachlevel') return `te siguió y te hizo llegar al nivel ${n.noteText} de tu insignia de alcance`;
  if (n.post) return 'te mencionó en una publicación';
  return n.noteText ? `te mencionó en su nota: «${n.noteText}»` : 'te mencionó';
}

function hrefFor(n) {
  if (n.type === 'award') return '#/perfil/logros';
  if (n.type === 'reminder') return n.remind.group ? `#/grupo/${enc(n.remind.group)}/mensaje/${n.remind.message}` : `#/chat/${enc(n.remind.chat)}/mensaje/${n.remind.message}`;
  if (n.type === 'grouprole' || n.type === 'groupmention' || n.type === 'eventsoon') return n.group ? `#/grupo/${enc(n.group.id)}` : `#/u/${enc(n.actor.username)}`;
  if (n.post) return `#/post/${n.post.id}`;
  return `#/u/${enc(n.actor.username)}`;
}

// Una foto de publicación se pinta en 50 px: pide la miniatura (480 px), no la original.
/** La miniatura de la publicación o historia. Un vídeo no se puede enseñar con <img>. */
function thumbOf(n) {
  const { kind, media } = n.post || n.story;
  const pic = kind === 'video' ? videoThumb(media) : h('img', { src: kind === 'image' ? `${media}?thumb=1&v=${n.post?.thumbV ?? 0}` : media, alt: '', loading: 'lazy' });
  pic.classList.add('notif-thumb');
  pic.addEventListener('error', () => pic.remove());
  return pic;
}

/** Botón para devolver el seguimiento sin salir de aquí. */
function followBtn(n) {
  const btn = h('button', { class: 'btn small', type: 'button', onClick: async (e) => {
    e.preventDefault();
    btn.disabled = true;
    try { await api('POST', `/api/follow/${enc(n.actor.username)}`, { on: !n.following }); n.following = !n.following; } catch (err) { toast(err.message, true); }
    btn.disabled = false;
    paint();
  } });
  const paint = () => { btn.textContent = n.following ? 'Siguiendo' : 'Seguir'; btn.className = `btn small ${n.following ? 'soft' : 'primary'}`; };
  paint();
  return btn;
}

/** Aceptar la invitación a publicar juntos desde la propia fila. */
function collabBtn(n) {
  const btn = h('button', { class: 'btn small primary', type: 'button', onClick: async (e) => {
    e.preventDefault();
    btn.disabled = true;
    try { await api('POST', `/api/posts/${n.post.id}/collab`, { accept: true }); n.pending = false; btn.replaceWith(thumbOf(n)); toast('Ahora también es tuya: sale en tu perfil'); } catch (err) { btn.disabled = false; toast(err.message, true); }
  } }, 'Aceptar');
  return btn;
}

/** Lo que avisa la propia app, no una persona: lleva un icono en vez de una cara. Los logros también van dentro del
 *  mismo círculo de 48 que las caras (2-ene), para que la columna de la izquierda sea una sola fila de redondos. */
const ICON_OF = { eventsoon: 'calendar', reminder: 'clock', pollend: 'poll' };

function row(n) {
  const media = n.post || n.story;
  const side = n.type === 'follow' || n.type === 'joined' ? followBtn(n) : n.type === 'collab' && n.pending && n.post ? collabBtn(n) : media?.media ? thumbOf(n) : null;
  return h('a', { class: 'row notif-row', href: hrefFor(n) },
    n.type === 'award' && n.group ? h('span', { class: 'cs-ic' }, awardBadge(n.group.award, n.group.tier, 32)) : ICON_OF[n.type] ? h('span', { class: 'cs-ic' }, icon(ICON_OF[n.type], 24)) : avatar(n.actor, { size: 48 }),
    h('div', { class: 'body notif-text' }, ICON_OF[n.type] || n.type === 'award' ? lineFor(n) : [h('b', { class: 'with-marks' }, ...nameWithMarks(n.actor.name, n.actor)), ' ', lineFor(n)], ' ', h('span', { class: 'notif-ago' }, ago(n.at))),
    side);
}

export async function notificationsView(root) {
  const later = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Recordatorios', title: 'Recordatorios', onClick: () => import('./chat-tools.js').then((m) => m.openReminders(root)) }, icon('clock'));
  root.append(h('header', { class: 'top has-back' }, h('a', { class: 'icon-btn', href: '#/inicio', 'aria-label': 'Volver a Inicio' }, icon('back')), h('h1', null, 'Actividad'), later));
  const list = h('div', { class: 'notif-list' });
  const sentinel = h('div', { class: 'fsentinel', 'aria-hidden': 'true' });
  root.append(list, sentinel);

  const decor = getDecor().then((d) => { catalog = d.stickers; }).catch(() => {});
  let items = [];
  let next = null;
  let loading = false;

  function paint() {
    if (!items.length) {
      list.replaceChildren(h('div', { class: 'empty' }, emptyArt('bell'), h('h2', null, 'Nada por aquí todavía'), h('p', null, 'Cuando alguien te siga, reaccione, comente o te mencione, lo verás en esta lista.'), h('button', { class: 'btn primary', type: 'button', onClick: () => openInvite(root) }, 'Invitar a amigos')));
      return;
    }
    const nodes = [];
    let lastLabel = null;
    for (const n of merge(items)) {
      const label = sectionOf(n);
      if (label !== lastLabel) { nodes.push(h('h2', { class: 'notif-section' }, label)); lastLabel = label; }
      nodes.push(row(n));
    }
    list.replaceChildren(...nodes);
  }

  async function loadMore() {
    if (loading || (items.length && next == null)) return;
    loading = true;
    if (!items.length) list.replaceChildren(skelRows());
    try {
      const [d] = await Promise.all([api('GET', `/api/notifications${next ? `?offset=${next}` : ''}`), decor]);
      items.push(...d.items);
      next = d.next;
      paint();
    } catch (e) {
      if (!items.length) list.replaceChildren(h('div', { class: 'empty' }, h('h2', null, 'No se pudo cargar'), h('p', null, e.message), h('button', { class: 'btn primary', type: 'button', onClick: loadMore }, 'Reintentar')));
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
export function bellBadge({ onCount } = {}) {
  const dot = h('span', { class: 'bell-count', hidden: true });
  const paint = (n) => {
    dot.hidden = !n;
    dot.textContent = n > 9 ? '9+' : String(n);
    onCount?.(n > 9 ? '9+' : String(n), n); // el nombre accesible lleva el mismo número que se ve
  };
  const refresh = () => {
    api('GET', '/api/notifications/unread-count').then((d) => paint(d.count)).catch(() => {});
  };
  refresh();
  const offs = [bus.on('reconnected', refresh), bus.on('notifications-read', () => paint(0)),
    bus.on('follow', refresh), bus.on('visit', refresh), bus.on('postcomment', refresh), bus.on('mention', refresh), bus.on('postreact', refresh), bus.on('postrepost', refresh),
    bus.on('postmention', refresh), bus.on('commentmention', refresh), bus.on('posttag', refresh),
    bus.on('storymention', refresh), bus.on('storyreact', refresh), bus.on('storyvote', refresh), bus.on('storychain', refresh), bus.on('storyrepost', refresh),
    bus.on('grouprole', refresh), bus.on('groupmention', refresh), bus.on('eventsoon', refresh), bus.on('reminder', refresh), bus.on('pollend', refresh), bus.on('award', refresh)];
  return { el: dot, stop: () => offs.forEach((off) => off()) };
}
