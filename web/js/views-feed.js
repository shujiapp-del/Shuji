// Inicio: publicaciones de foto y vídeo a pantalla completa, me gusta, comentarios, seguir, compartir y crear.
// Es nuestro propio estilo: dos pestañas (Para ti / Siguiendo), audiencias con «mejores amigos» y el número de me gusta es opcional.
import { api, bus, getDecor, putWithProgress, store } from './core.js';
import { avatar, emptyArt, foldText, groupIcon, h, icon, nameWithMarks, shortTime, toast } from './dom.js';
import { confirmSheet, openSheet, sendToGroupChannel } from './sheet.js';
import { openCropper } from './cropper.js';
import { openOverlayEditor } from './overlay-editor.js';
import { richText, stickerButton, stickerEl, stickerOf } from './decor.js';
import { customStickerEl, customToken, openStickerMaker, stickerBody, stickerImg } from './mystickers.js';
import { openReport } from './safety.js';
import { optGroup, optRow, optSwitch, pickOne } from './options.js';
import { openCreator as openStoryCreator, storiesRow, storyRing } from './views-stories.js';
import { bellBadge } from './views-notifications.js';

const enc = encodeURIComponent;
const compact = new Intl.NumberFormat('es', { notation: 'compact', maximumFractionDigits: 1 });
const num = (n) => (n >= 1000 ? compact.format(n) : String(n));
export const SHARE_RE = /^:post:(\d{1,9}):$/;
const ago = (ts) => {
  const s = (Date.now() - ts) / 1000;
  if (s < 60) return 'ahora';
  if (s < 3600) return `${Math.floor(s / 60)} min`;
  if (s < 86400) return `${Math.floor(s / 3600)} h`;
  if (s < 604800) return `${Math.floor(s / 86400)} d`;
  return shortTime(ts);
};
const AUD = { everyone: 'Público', followers: 'Seguidores', close: 'Mejores amigos', only_me: 'Solo yo' };
const mount = () => document.querySelector('.view') ?? document.getElementById('app');
const plural = (n, one, many) => (n === 1 ? one : many);
const loadStickerCatalog = () => getDecor().then((d) => d.stickers).catch(() => []);

/** Vuelve atrás en el historial o, si no hay a dónde, al inicio. */
function goBack() {
  if (history.length > 1) history.back();
  else location.hash = '#/inicio';
}

/** Fila de lista con avatar/icono, nombre, línea secundaria y un elemento a la derecha (no navegable). */
// Exportados (23-dic) para reusar la misma fila "persona/grupo + botón Enviar" al reenviar un
// mensaje de chat a otro chat/grupo — antes solo vivían aquí, pensados para compartir publicaciones.
export function personRow(lead, name, sub, trailing) {
  return h('div', { class: 'row', style: { cursor: 'default' } }, lead, h('div', { class: 'body' }, h('div', { class: 'name' }, name), h('div', { class: 'sub' }, sub)), trailing);
}

/** Hoja para "Etiquetar personas" (buscar y elegir), reusada por editar y crear una publicación.
 *  `already` son los @usuarios ya etiquetados, para no repetirlos en la lista. */
export function openTagPeople(root, already, onPick) {
  const list = h('div', { class: 'list' });
  const q = h('input', { class: 'input', type: 'search', placeholder: 'Buscar por nombre o usuario', 'aria-label': 'Buscar persona', autocomplete: 'off' });
  let seq = 0;
  const pick = (u) => { onPick(u); close(); };
  const row = (u) => h('button', { class: 'row', type: 'button', onClick: () => pick(u) }, avatar(u, { size: 44 }), h('div', { class: 'body' }, h('div', { class: 'name' }, u.name), h('div', { class: 'sub' }, `@${u.username}`)));
  const skip = new Set([store.me.username, ...already]);
  const paint = async () => {
    const t = q.value.trim().toLowerCase().replace(/^@/, '');
    const mineList = store.chats.map((c) => c.user).filter((u) => !skip.has(u.username) && (!t || u.username.includes(t) || u.name.toLowerCase().includes(t)));
    list.replaceChildren(...(mineList.length ? mineList.map(row) : [h('p', { class: 'hint', style: { padding: '12px 0' } }, t ? 'Buscando…' : 'Aquí aparecerá la gente con quien hablas. También puedes buscar a otras personas.')]));
    if (t.length >= 2) {
      const my = ++seq;
      try {
        const { users } = await api('GET', `/api/users?q=${encodeURIComponent(t)}`);
        if (my !== seq) return;
        const seen = new Set(mineList.map((u) => u.username));
        const extra = users.filter((u) => !seen.has(u.username) && !skip.has(u.username));
        list.replaceChildren(...[...mineList, ...extra].map(row), ...(mineList.length || extra.length ? [] : [h('p', { class: 'hint', style: { padding: '12px 0' } }, 'No encontramos a nadie.')]));
      } catch { /* la lista local sigue */ }
    }
  };
  q.addEventListener('input', paint);
  const close = openSheet(root, 'Etiquetar a alguien', h('div', { class: 'stack' }, q, list));
  paint();
  q.focus();
}

// ---------- estado compartido entre tarjetas ----------
let soundOn = false; // el sonido empieza apagado, como en las apps grandes; se enciende una vez y vale para todo
const cards = new Set();
const setSound = (on) => {
  soundOn = on;
  for (const c of cards) c.sound();
};
const updateFollow = (username, on) => {
  for (const c of cards) c.follow(username, on);
};

/** Hoja con una lista corta de acciones, con las mismas filas que el menú del chat; lo delicado va aparte, al final. */
function actionSheet(root, title, actions) {
  const row = (a) => h('button', { class: `opt${a.danger ? ' danger' : ''}`, type: 'button', onClick: async () => {
    close();
    try { await a.run(); } catch (e) { toast(e.message, true); }
  } }, icon(a.ic || 'more', 24), h('span', { class: 'lb' }, a.label));
  const all = actions.filter(Boolean);
  const groups = [all.filter((a) => !a.danger), all.filter((a) => a.danger)].filter((g) => g.length);
  const close = openSheet(root, title, h('div', { class: 'opts-menu' }, ...groups.map((g) => optGroup(...g.map(row)))));
}

// ---------- compartir ----------
/** Botón «Enviar» de la hoja de compartir: `send` devuelve true si se envió (false = se canceló). */
export function sendChip(send) {
  const btn = h('button', { class: 'send-chip', type: 'button' }, 'Enviar');
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    try {
      if (await send()) btn.textContent = 'Enviado'; else btn.disabled = false;
    } catch (e) { toast(e.message, true); btn.disabled = false; }
  });
  return btn;
}

function openShare(root, post) {
  const link = `${location.origin}/#/post/${post.id}`;
  const shareBody = `:post:${post.id}:`;
  const chatRows = store.chats.slice(0, 30).map((c) => personRow(
    avatar(c.user, { size: 44 }), c.user.name, `@${c.user.username}`,
    sendChip(async () => {
      await api('POST', `/api/chats/${enc(c.user.username)}/messages`, { body: shareBody });
      return true;
    })));
  // Grupos (9-dic, nueva función): antes solo se podía enviar una publicación a un chat 1 a 1; los
  // grupos ya sabían *mostrar* una publicación compartida (sharedPostEl, usado para reenvíos
  // dentro del propio grupo) pero no había puerta de entrada desde aquí. La ruta de servidor
  // (POST /api/groups/:id/messages) ya validaba «:post:id:» igual que un chat 1 a 1 (mismo
  // checkSticker compartido) — solo faltaba la fila en esta hoja. Desde el 11-dic, si el grupo
  // tiene más de un canal de texto, sendToGroupChannel pregunta a cuál en vez de mandarlo siempre
  // al principal (ver views-groups.js).
  const groupRows = store.groups.slice(0, 30).map((g) => personRow(
    groupIcon(g, 44), g.name, `${g.members} ${plural(g.members, 'miembro', 'miembros')}`,
    sendChip(() => sendToGroupChannel(root, g, shareBody))));
  const round = (ic, label, run) => h('button', { class: 'share-act', type: 'button', onClick: run }, h('i', null, icon(ic, 24)), label);
  const copyLink = async () => {
    try { await navigator.clipboard.writeText(link); toast('Enlace copiado'); close(); } catch { toast('No se pudo copiar. Mantén pulsado para copiar: ' + link, true); }
  };
  const toStory = async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      await api('POST', '/api/stories/share-post', { postId: post.id, audience: 'contacts' });
      toast('Compartido en tu historia');
      bus.emit('storiesreload');
      close();
    } catch (err) { toast(err.message, true); btn.disabled = false; }
  };
  const allRows = [...chatRows, ...groupRows];
  const none = h('p', { class: 'hint share-none', hidden: true }, 'Nadie con ese nombre.');
  const q = h('input', { type: 'search', placeholder: 'Buscar', 'aria-label': 'Buscar a quién enviarlo', autocomplete: 'off', onInput: () => {
    const text = foldText(q.value.trim());
    let some = false;
    for (const r of allRows) { r.hidden = !foldText(r.textContent).includes(text); some ||= !r.hidden; }
    none.hidden = some;
  } });
  const close = openSheet(root, 'Enviar', h('div', null,
    allRows.length > 6 && h('div', { class: 'search-field' }, q),
    allRows.length ? h('div', { class: 'list share-list' }, ...allRows, none) : h('p', { class: 'hint' }, 'Aún no tienes chats ni grupos. Puedes copiar el enlace y enviarlo donde quieras.'),
    h('div', { class: 'share-acts' },
      round('plus', 'Tu historia', toStory),
      round('link', 'Copiar enlace', copyLink),
      navigator.share && round('send', 'Otras apps', () => navigator.share({ url: link }).catch(() => {}))),
  ));
}

// ---------- reacciones con sticker ----------
/** La pastilla pequeña de un sticker (propio o de catálogo), para el resumen y el listado de quién reaccionó. */
function reactionIcon(code, catalog) {
  const def = stickerOf(code, catalog);
  if (def) return stickerEl(def, {});
  const token = customToken(code);
  return token ? stickerImg(token) : null;
}

/** Hoja con quién reaccionó y con qué sticker; si la persona ya reaccionó, puede quitar su reacción desde aquí. */
async function openReactions(root, post, reactions, onClear) {
  const catalog = await loadStickerCatalog();
  let list;
  try { list = (await api('GET', `/api/posts/${post.id}/reactions`)).reactions; } catch (e) { toast(e.message, true); return; }
  const rows = list.map((r) => personRow(avatar(r.user, { size: 40 }), r.user.name, `@${r.user.username}`, reactionIcon(r.sticker, catalog)));
  const clear = reactions.mine ? h('button', { class: 'btn line block', type: 'button', onClick: async () => { await onClear(); close(); } }, 'Quitar tu reacción') : null;
  const close = openSheet(root, 'Reacciones', h('div', { class: 'stack' }, clear, rows.length ? h('div', { class: 'list' }, ...rows) : h('p', { class: 'hint' }, 'Aún no hay reacciones.')));
}

// ---------- comentarios ----------
/** Comentarios de una publicación: en una hoja o, si se pasa `page`, dentro de su propia página. Devuelve cómo enfocar el campo. */
export async function openComments(root, post, onCount = () => {}, focusCommentId = null, page = null) {
  const catalog = await loadStickerCatalog();
  let sort = 'top';
  let items = [];
  let older = 0; // cuántos quedan por cargar
  let replyTo = null;
  const open = new Set();
  const list = h('div', { class: 'cmt-list', 'aria-live': 'polite' });
  const sorter = h('div', { class: 'cmt-sort' });
  const input = h('input', { class: 'input', maxlength: '300', placeholder: 'Añade un comentario…', 'aria-label': 'Comentario', enterkeyhint: 'send', autocomplete: 'off' });
  const sendBtn = h('button', { class: 'icon-btn cmt-send', type: 'button', 'aria-label': 'Publicar comentario', disabled: true }, icon('send', 22));
  const replyBar = h('div', { class: 'cmt-replying', hidden: true });
  const composer = h('div', { class: 'cmt-compose' }, replyBar);

  function bodyEl(body) {
    const def = stickerOf(body, catalog);
    return def ? stickerEl(def, { big: true }) : customStickerEl(body) ?? body;
  }
  const isSticker = (body) => !!(stickerOf(body, catalog) || /^:cs:[a-z0-9]{16}:$/.test(body));

  function row(c, reply) {
    // mientras se está enviando (comentario optimista, sin id real todavía) no tiene sentido dar
    // "me gusta", responder o abrir el menú — no hay nada en el servidor a lo que engancharse aún.
    const pending = c.pending === true;
    const like = h('button', { class: `cmt-like${c.liked ? ' on' : ''}`, type: 'button', disabled: pending || null, 'aria-pressed': String(c.liked), 'aria-label': c.liked ? 'Quitar me gusta' : 'Me gusta' }, icon('heart', 18), c.likes > 0 ? h('span', null, num(c.likes)) : null);
    like.addEventListener('click', async () => {
      const on = !c.liked;
      c.liked = on; c.likes += on ? 1 : -1; paint();
      try { await api('POST', `/api/comments/${c.id}/like`, { on }); } catch (e) { c.liked = !on; c.likes += on ? -1 : 1; paint(); toast(e.message, true); }
    });
    const more = h('button', { class: 'cmt-more', type: 'button', disabled: pending || null, 'aria-label': 'Más opciones del comentario', onClick: () => actionSheet(root, 'Comentario', [
      c.canDelete && { ic: 'trash', label: 'Eliminar comentario', danger: true, run: async () => { const r = await api('DELETE', `/api/comments/${c.id}`); onCount(r.total ?? null); toast('Comentario eliminado'); await load(); } },
      // 21-dic: antes era un clic ciego sin motivo ni detalle — ahora el mismo panel completo que
      // denunciar a una persona (motivo + qué pasó), con el comentario como prueba.
      !c.mine && { ic: 'flag', danger: true, label: 'Denunciar comentario', run: () => openReport(root, c.user ?? { username: '', name: 'esta cuenta' }, null, () => {}, { kind: 'comment', id: c.id }) },
    ]) }, icon('more', 18));
    return h('div', { class: `cmt${reply ? ' reply' : ''}${pending ? ' pending' : ''}`, 'data-id': String(c.id) },
      h('a', { href: `#/u/${enc(c.user?.username ?? '')}`, 'aria-label': `Perfil de ${c.user?.name ?? ''}`, onClick: () => close() }, avatar(c.user ?? { username: 'x', name: '?' }, { size: reply ? 28 : 34 })),
      h('div', { class: 'cbody' },
        h('div', { class: 'chead' }, h('b', null, c.user?.name ?? 'Cuenta eliminada'), c.byAuthor && h('span', { class: 'cauthor' }, 'Autor/a'), h('span', { class: 'ctime' }, pending ? 'Enviando…' : ago(c.at))),
        h('div', { class: `ctext${isSticker(c.body) ? ' stk' : ''}` }, isSticker(c.body) ? bodyEl(c.body) : richText(c.body, c.mentions)),
        !pending && h('div', { class: 'cacts' }, h('button', { type: 'button', onClick: () => startReply(c) }, 'Responder'))),
      h('div', { class: 'cside' }, like, more));
  }

  function paint() {
    sorter.hidden = items.length < 2;
    sorter.replaceChildren(...[['top', 'Destacados'], ['new', 'Recientes']].map(([id, label]) => h('button', { class: 'chip small', type: 'button', 'aria-pressed': String(sort === id), onClick: () => { sort = id; load(); } }, label)));
    if (!items.length) { list.replaceChildren(h('div', { class: 'cmt-empty' }, h('b', null, 'Aún no hay comentarios'), h('span', null, 'Escribe el primero.'))); return; }
    const tops = items.filter((x) => !x.parentId);
    if (sort === 'new') tops.sort((a, b) => b.id - a.id);
    const out = [];
    for (const t of tops) {
      out.push(row(t, false));
      const reps = items.filter((x) => x.parentId === t.id);
      if (reps.length) {
        const shown = open.has(t.id);
        out.push(h('button', { class: 'cmt-toggle', type: 'button', 'aria-expanded': String(shown), onClick: () => { if (shown) open.delete(t.id); else open.add(t.id); paint(); } }, shown ? 'Ocultar respuestas' : `Ver ${reps.length} ${plural(reps.length, 'respuesta', 'respuestas')}`));
        if (shown) for (const r of reps) out.push(row(r, true));
      }
    }
    if (older > 0) out.push(h('button', { class: 'cmt-toggle', type: 'button', onClick: loadOlderComments }, 'Ver comentarios anteriores'));
    list.replaceChildren(...out);
  }

  async function load() {
    try {
      const d = await api('GET', `/api/posts/${post.id}/comments?sort=${sort}`);
      items = d.comments;
      older = d.more ? d.total - items.length : 0;
      onCount(d.total ?? items.length);
    } catch (e) { items = []; toast(e.message, true); }
    paint();
  }
  async function loadOlderComments() {
    try {
      const d = await api('GET', `/api/posts/${post.id}/comments?sort=${sort}&before=${Math.min(...items.map((x) => x.id).filter(Number.isInteger))}`);
      items.push(...d.comments);
      older = d.more ? older - d.comments.length : 0;
      paint();
    } catch (e) { toast(e.message, true); }
  }

  function startReply(c) {
    replyTo = c.parentId ? items.find((x) => x.id === c.parentId) ?? c : c;
    replyBar.hidden = false;
    replyBar.replaceChildren(h('span', null, `Respondiendo a ${c.user?.name ?? 'esta persona'}`), h('button', { type: 'button', 'aria-label': 'Cancelar respuesta', onClick: stopReply }, icon('close', 16)));
    input.focus();
  }
  function stopReply() { replyTo = null; replyBar.hidden = true; replyBar.replaceChildren(); }

  // Comentar tiene que sentirse instantáneo, igual que reaccionar o guardar: el comentario aparece
  // en el acto (optimista, marcado "Enviando…" y sin acciones hasta confirmarse) y, si el servidor
  // lo rechaza, se quita solo y se devuelve el texto al campo — nunca se deja a la persona mirando
  // el cuadro de texto congelado mientras espera la red.
  let tempSeq = 0;
  async function send(body) {
    const text = (body ?? input.value).trim();
    if (!text) return;
    const replying = replyTo;
    const temp = { id: `tmp${++tempSeq}`, parentId: replying ? replying.id : null, user: store.me, body: text, at: Date.now(), liked: false, likes: 0, canDelete: false, mine: true, byAuthor: post.user.username === store.me.username, pending: true };
    if (replying) open.add(replying.id);
    if (body === undefined) input.value = '';
    stopReply();
    sendBtn.disabled = input.value.trim() === '';
    items.push(temp);
    onCount(items.length + older);
    paint();
    list.scrollTop = replying ? list.scrollTop : 0;
    try {
      const r = await api('POST', `/api/posts/${post.id}/comments`, { body: text, ...(replying ? { parentId: replying.id } : {}) });
      const i = items.findIndex((x) => x.id === temp.id);
      if (i === -1) items.push(r.comment); else items[i] = r.comment;
      onCount(r.total);
      paint();
    } catch (e) {
      items = items.filter((x) => x.id !== temp.id);
      onCount(items.length + older);
      if (body === undefined) input.value = text; // no se pierde lo escrito si falla el envío
      paint();
      toast(e.message, true);
    }
  }
  input.addEventListener('input', () => { sendBtn.disabled = input.value.trim() === ''; });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); send(); } });
  sendBtn.addEventListener('click', () => send());
  composer.append(h('div', { class: 'cmt-row' }, avatar(store.me, { size: 34 }), input, stickerButton(composer, (st) => send(st.custom ? `:cs:${st.token}:` : `:stk:${st.id}:`)), sendBtn));

  let close = () => {};
  if (page) {
    page.append(sorter, list);
    page.after(h('div', { class: 'pcbar' }, composer));
  } else close = openSheet(root, 'Comentarios', h('div', { class: 'cmts' }, sorter, list, composer));
  await load();
  // 24-dic: ir directo al comentario denunciado (desde el panel de administración) — mismo patrón
  // ya probado de "ir al mensaje citado" en el chat (jumpTo/.flash), aplicado aquí a comentarios.
  if (focusCommentId != null) {
    const target = items.find((x) => x.id === focusCommentId);
    if (target?.parentId) { open.add(target.parentId); paint(); }
    const el = list.querySelector(`.cmt[data-id="${focusCommentId}"]`);
    if (el) {
      el.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      el.classList.add('flash');
      setTimeout(() => el.classList.remove('flash'), 1400);
    } else {
      toast('Ese comentario ya no está disponible', true);
    }
  }
  return () => input.focus();
}

// ---------- tarjeta de publicación (limpia, estilo tarjeta) ----------
export function postCard(post, { root = mount(), onGone = () => {}, onSeen = () => {}, onComments = null } = {}) {
  let saved = post.saved;
  let following = post.following;
  let ncom = post.comments;
  let reactions = post.reactions ?? { top: [], total: 0, mine: null };
  let reactCatalog = [];

  const isText = post.kind === 'text';
  const isVideo = post.kind === 'video';
  // la caja del medio usa la proporción real de la foto o el vídeo (entre 4:5 y 16:9)
  const ratio = post.w && post.h ? Math.min(Math.max(post.w / post.h, 0.8), 1.78) : 0.8;
  let media = null;
  if (isVideo) {
    media = h('video', { class: 'fmain', src: post.media, loop: true, playsinline: true, preload: 'metadata', 'aria-label': post.caption || 'Vídeo' });
    media.muted = true;
  } else if (!isText && post.imageCount > 1) {
    // carrusel: varias fotos en la misma publicación, deslizable, con puntos como Instagram
    const slides = Array.from({ length: post.imageCount }, (_, i) =>
      h('img', { class: 'fslide', src: i === 0 ? post.media : `${post.media}?i=${i}`, alt: i === 0 ? (post.caption || `Foto de ${post.user.name}`) : '', decoding: 'async', draggable: 'false', loading: i === 0 ? 'eager' : 'lazy' }));
    const track = h('div', { class: 'ftrack' }, ...slides);
    const dots = h('div', { class: 'fdots', 'aria-hidden': 'true' }, ...slides.map((_, i) => h('i', { class: i === 0 ? 'on' : '' })));
    const counter = h('span', { class: 'fcounter', 'aria-hidden': 'true' }, `1/${slides.length}`);
    track.addEventListener('scroll', () => {
      const i = Math.round(track.scrollLeft / Math.max(1, track.clientWidth));
      counter.textContent = `${i + 1}/${slides.length}`;
      dots.querySelectorAll('i').forEach((d, n) => d.classList.toggle('on', n === i));
    }, { passive: true });
    media = h('div', { class: 'fmain fcarousel' }, track, dots, counter);
  } else if (!isText) {
    // carga diferida: en el feed casi todas las fotos están bajo el pliegue; sin esto, el feed
    // baja cada foto completa (hasta 1,5 MB) al abrirse
    media = h('img', { class: 'fmain', src: post.media, alt: post.caption || `Foto de ${post.user.name}`, decoding: 'async', draggable: 'false', loading: 'lazy' });
  }
  const bar = h('i');
  const paused = h('div', { class: 'fpaused', 'aria-hidden': 'true' }, icon('play', 44));
  const soundBtn = h('button', { class: 'fsound', type: 'button', onClick: (e) => { e.stopPropagation(); setSound(!soundOn); } });
  const paintSound = () => {
    soundBtn.hidden = !isVideo;
    soundBtn.replaceChildren(icon(soundOn ? 'volume' : 'mute', 18));
    soundBtn.setAttribute('aria-label', soundOn ? 'Silenciar' : 'Activar el sonido');
  };
  if (isVideo) media.addEventListener('timeupdate', () => { if (media.duration) bar.style.width = `${(media.currentTime / media.duration) * 100}%`; });

  // Un toque es «me gusta» (corazón rojo); mantener pulsado enseña más reacciones y los stickers.
  const reactSummary = h('button', { class: 'freact', type: 'button', hidden: true });
  const paintReact = () => {
    const mine = reactions.mine;
    const liked = mine === DEFAULT_REACT;
    reactSummary.hidden = !reactions.total;
    reactSummary.textContent = num(reactions.total);
    reactSummary.setAttribute('aria-label', `${reactions.total} ${plural(reactions.total, 'reacción', 'reacciones')}. Toca para ver de quién`);
    reactBtn.classList.toggle('on', mine != null);
    reactBtn.classList.toggle('liked', liked);
    reactBtn.setAttribute('aria-pressed', String(mine != null));
    reactBtn.setAttribute('aria-label', mine != null ? 'Quitar tu reacción' : 'Me gusta. Mantén pulsado para más reacciones');
    reactBtn.replaceChildren((mine != null && !liked && reactionIcon(mine, reactCatalog)) || icon('heart', 26));
  };
  reactSummary.addEventListener('click', () => openReactions(root, post, reactions, () => setReaction(null)));
  getDecor().then((d) => { reactCatalog = d.stickers ?? []; paintReact(); }).catch(() => {});
  async function setReaction(code) {
    const prev = reactions;
    reactions = { ...reactions, mine: code }; // apunte optimista; el total/top real llega del servidor
    paintReact();
    try { reactions = (await api('POST', `/api/posts/${post.id}/react`, { sticker: code })).reactions; }
    catch (e) { reactions = prev; toast(e.message, true); }
    paintReact();
  }

  // comentarios
  const comBtn = h('button', { class: `fbtn${post.commentsOn ? '' : ' off'}`, type: 'button', 'aria-label': post.commentsOn ? 'Ver comentarios' : 'Comentarios desactivados' }, icon('chat', 25), h('span', null, post.commentsOn && ncom > 0 ? num(ncom) : ''));
  const openCommentsNow = (focusId) => {
    if (!post.commentsOn) return toast('Los comentarios están desactivados en esta publicación');
    openComments(root, post, showCount, focusId);
  };
  const showCount = (n) => {
    if (typeof n !== 'number') return;
    ncom = n;
    comBtn.lastChild.textContent = n > 0 ? num(n) : '';
    allComments.hidden = !!onComments || !post.commentsOn || n < 1;
    allComments.textContent = n === 1 ? 'Ver 1 comentario' : `Ver los ${num(n)} comentarios`;
  };
  const allComments = h('button', { class: 'fcomments', type: 'button', onClick: () => openCommentsNow() });
  showCount(ncom ?? 0);
  comBtn.addEventListener('click', () => (onComments ? onComments() : openCommentsNow()));
  // 24-dic, pedido directo ("algo que te lleve y te enfoque directamente a lo que denunciaron"):
  // al llegar desde un enlace de denuncia con un comentario concreto, abrir la hoja de comentarios
  // sola, sin esperar a que la persona toque el botón.

  // guardar
  const saveBtn = h('button', { class: 'fbtn save', type: 'button' });
  const paintSave = () => {
    saveBtn.classList.toggle('on', saved);
    saveBtn.setAttribute('aria-pressed', String(saved));
    saveBtn.setAttribute('aria-label', saved ? 'Quitar de guardados' : 'Guardar');
    saveBtn.replaceChildren(icon('bookmark', 24));
  };
  saveBtn.addEventListener('click', async () => {
    const on = !saved;
    saved = on; paintSave();
    try { await api('POST', `/api/posts/${post.id}/save`, { on }); toast(on ? 'Guardado. Lo ves en tu perfil → Guardados' : 'Quitado de guardados'); } catch (e) { saved = !on; paintSave(); toast(e.message, true); }
  });

  const shareBtn = h('button', { class: 'fbtn share', type: 'button', 'aria-label': 'Enviar a alguien', onClick: () => openShare(root, post) }, icon('share', 23));

  // repost: compartir esta publicación en tu propio feed (aparece a quien te sigue a ti, con tu
  // crédito) — distinto del botón de arriba, que solo la manda por chat. No tiene sentido en tu
  // propia publicación, así que ese botón no se pinta ahí.
  let reposted = post.reposted;
  let nrep = post.reposts;
  const repostBtn = h('button', { class: 'fbtn repost', type: 'button' });
  const paintRepost = () => {
    repostBtn.classList.toggle('on', reposted);
    repostBtn.setAttribute('aria-pressed', String(reposted));
    repostBtn.setAttribute('aria-label', reposted ? 'Quitar de tu feed' : 'Compartir en tu feed');
    repostBtn.replaceChildren(icon('repost', 22), nrep > 0 ? h('span', null, num(nrep)) : null);
  };
  repostBtn.addEventListener('click', async () => {
    const on = !reposted;
    reposted = on; nrep += on ? 1 : -1; paintRepost();
    try { const r = await api('POST', `/api/posts/${post.id}/repost`, { on }); reposted = r.post.reposted; nrep = r.post.reposts; toast(on ? 'Compartido en tu feed' : 'Ya no está en tu feed'); }
    catch (e) { reposted = !on; nrep += on ? -1 : 1; toast(e.message, true); }
    paintRepost();
  });

  // ---- menú «más opciones» ----
  const patchPost = (fields) => api('PATCH', `/api/posts/${post.id}`, fields);
  /** Modal de edición completo: texto, ubicación, personas etiquetadas y privacidad, en una sola
   *  hoja (como pedía el encargo: "idéntico al post", todo junto, no repartido en varias pantallas).
   *  Guarda de una vez y dejamos que el servidor decida si de verdad cambió algo (marca "Editado"). */
  const editPost = () => {
    const max = isText ? 280 : 300;
    const ta = h('textarea', { class: 'input', rows: isText ? 6 : 3, maxlength: String(max) }, post.caption ?? '');
    const loc = h('input', { class: 'input', maxlength: '80', placeholder: 'Añadir ubicación', value: post.location ?? '' });
    let tagged = [...post.taggedUsers];
    const tagChips = h('div', { class: 'chips' });
    const paintTags = () => tagChips.replaceChildren(
      ...tagged.map((u) => h('button', { class: 'chip', type: 'button', onClick: () => { tagged = tagged.filter((x) => x.username !== u.username); paintTags(); } }, u.name, ' ', icon('close', 14))),
      h('button', { class: 'chip', type: 'button', onClick: () => openTagPeople(root, tagged.map((u) => u.username), (u) => { tagged = [...tagged, u]; paintTags(); }) }, icon('plus', 16), 'Etiquetar'));
    paintTags();
    let audience = post.audience;
    const audBox = h('div', { class: 'seg', role: 'group', 'aria-label': 'Quién puede verlo' });
    const paintAud = () => audBox.replaceChildren(...Object.entries(AUD).map(([id, label]) => h('button', { type: 'button', 'aria-pressed': String(audience === id), onClick: () => { audience = id; paintAud(); } }, label)));
    paintAud();
    const error = h('p', { class: 'hint err' });
    const save = h('button', { class: 'btn primary block', type: 'button' }, 'Guardar cambios');
    save.addEventListener('click', async () => {
      error.textContent = '';
      save.disabled = true;
      try {
        const r = await patchPost({ caption: ta.value, location: loc.value, taggedUsernames: tagged.map((u) => u.username), audience });
        Object.assign(post, r.post);
        cap.replaceChildren(...[richText(post.caption, post.mentions)].flat());
        cap.hidden = !post.caption;
        paintEdited();
        toast('Publicación actualizada');
        close();
        // la ubicación y la audiencia se pintan al construir la tarjeta (no son reactivas como el pie
        // de foto), así que se refresca para que se vean bien sin tener que parchear cada pieza a mano
        onGone('refresh');
      } catch (e) { error.textContent = e.message; } finally { save.disabled = false; }
    });
    const close = openSheet(root, isText ? 'Editar publicación' : 'Editar publicación',
      h('div', { class: 'stack' },
        ta,
        h('label', { class: 'field' }, h('span', null, 'Ubicación'), loc),
        h('label', { class: 'field' }, h('span', null, 'Personas etiquetadas'), tagChips),
        h('label', { class: 'field' }, h('span', null, 'Quién puede verlo'), audBox),
        error, save));
  };
  const openStats = async () => {
    try {
      const { stats } = await api('GET', `/api/posts/${post.id}/stats`);
      const row = (label, n) => h('div', { class: 'row', style: { cursor: 'default' } }, h('div', { class: 'body' }, h('div', { class: 'name' }, label)), h('b', null, num(n)));
      openSheet(root, 'Estadísticas de alcance', h('div', { class: 'stack' },
        row('Visitas', stats.views), row('Reacciones', stats.reactions), row('Comentarios', stats.comments), row('Veces compartida', stats.reposts), row('Veces guardada', stats.saves)));
    } catch (e) { toast(e.message, true); }
  };
  // Reeditar la foto ya publicada (texto, stickers, dibujo, filtros) con el mismo editor
  // compartido que se usa al crear la publicación — solo tiene sentido para una publicación de
  // imagen propia (no vídeo, el editor no compone sobre vídeo desde publicaciones todavía; no
  // texto, que no tiene foto). "poco a poco": por ahora solo cambia la foto en sí, no vuelve a
  // pedir recorte 4:5 (ya está recortada) ni toca el pie de foto, la audiencia ni nada más.
  const editPhotoOfPost = async () => {
    try {
      const resp = await fetch(post.media, { credentials: 'include' });
      if (!resp.ok) throw new Error('No se pudo cargar la foto');
      const bmp = await createImageBitmap(await resp.blob());
      openOverlayEditor(bmp, {
        title: 'Editar tu foto', doneLabel: 'Guardar cambios', imageMaxKb: 1400,
        onDone: async (outBlob) => {
          try {
            await putWithProgress(`/api/posts/${post.id}/media`, outBlob, () => {});
            await uploadThumb(post.id, await makeThumb(outBlob)).catch(() => {});
            // cache-bust: la URL de la foto es siempre la misma, así que sin esto el navegador
            // seguiría mostrando la versión vieja desde su caché
            media.src = `${post.media}?v=${Date.now()}`;
            toast('Foto actualizada');
          } catch (e) { toast(e.message, true); }
        },
      });
    } catch (e) { toast(e.message, true); }
  };
  // se construyen al abrir el menú, para que las etiquetas reflejen el estado actual de la publicación
  const ownerActions = () => [
    { ic: 'edit', label: 'Editar publicación', run: editPost },
    post.kind === 'image' ? { ic: 'image', label: 'Editar foto', run: editPhotoOfPost } : null,
    { ic: 'pin', label: post.pinned ? 'Quitar de fijadas' : 'Fijar en la parte superior del perfil', run: async () => {
      try {
        const r = await api('POST', `/api/posts/${post.id}/pin`, { on: !post.pinned });
        post.pinned = r.post.pinned;
        toast(post.pinned ? 'Fijada en tu perfil' : 'Ya no está fijada');
        onGone('refresh');
      } catch (e) { toast(e.message, true); }
    } },
    { ic: 'archive', label: post.archived ? 'Desarchivar' : 'Archivar', run: async () => {
      const r = await api('POST', `/api/posts/${post.id}/archive`, { on: !post.archived });
      post.archived = r.post.archived;
      post.pinned = r.post.pinned;
      toast(post.archived ? 'Archivada. Solo tú la ves, en tu perfil → Archivadas' : 'Publicación restaurada a tu perfil');
      onGone('refresh');
    } },
    { ic: 'stats', label: 'Ver estadísticas', run: openStats },
    { ic: post.hideReacts ? 'eye' : 'eyeoff', label: post.hideReacts ? 'Mostrar el número de reacciones' : 'Ocultar el número de reacciones', run: async () => {
      const r = await patchPost({ hideReacts: !post.hideReacts });
      post.hideReacts = r.post.hideReacts;
      toast(post.hideReacts ? 'Los demás ya no ven el número de reacciones' : 'Ahora se ve el número de reacciones');
    } },
    { ic: 'chat', label: post.commentsOn ? 'Desactivar comentarios' : 'Activar comentarios', run: async () => {
      const r = await patchPost({ commentsOn: !post.commentsOn });
      toast(r.post.commentsOn ? 'Comentarios activados' : 'Comentarios desactivados');
      onGone('refresh');
    } },
    { ic: 'trash', label: 'Eliminar publicación', danger: true, run: () => confirmSheet(root, { title: '¿Eliminar publicación?', text: 'Se borra para siempre, con sus comentarios. No se puede deshacer.', action: 'Eliminar', onYes: async () => {
      await api('DELETE', `/api/posts/${post.id}`);
      toast('Publicación eliminada');
      onGone(post);
    } }) },
  ];
  const viewerActions = () => [
    { ic: 'user', label: `Ver perfil de ${post.user.name}`, run: () => { location.hash = `#/u/${enc(post.user.username)}`; } },
    { ic: 'eyeoff', label: 'No me interesa', run: async () => {
      await api('POST', `/api/posts/${post.id}/not-interested`);
      toast('No verás más esta publicación');
      onGone(post);
    } },
    // 21-dic: igual que en comentarios, ahora pasa por el panel completo (motivo + detalle) en vez
    // de un solo clic sin contexto; si la publicación es de foto, el servidor guarda una copia de la
    // imagen como prueba en el momento de denunciar.
    { ic: 'flag', label: 'Denunciar publicación', danger: true, run: () => openReport(root, post.user, null, () => onGone(post), { kind: 'post', id: post.id }) },
  ];
  const moreBtn = h('button', { class: 'fmore', type: 'button', 'aria-label': 'Más opciones', onClick: () => actionSheet(root, 'Publicación', post.mine ? ownerActions() : viewerActions()) }, icon('more', 22));

  // quién publica y seguir
  const followChip = h('button', { class: 'ffollow', type: 'button' }, 'Seguir');
  followChip.addEventListener('click', async () => {
    followChip.disabled = true;
    try {
      await api('POST', `/api/follow/${enc(post.user.username)}`, { on: true });
      updateFollow(post.user.username, true);
      toast(`Ahora sigues a ${post.user.name}`);
    } catch (e) { toast(e.message, true); followChip.disabled = false; }
  });
  const paintFollow = () => { followChip.hidden = following !== false; };

  // Con foto o vídeo, el pie va debajo de las acciones y empieza por el nombre de usuario en negrita.
  const capText = richText(post.caption ?? '', post.mentions);
  const cap = isText
    ? h('p', { class: 'ftext' }, capText)
    : (post.caption
        ? h('p', { class: 'fcap' }, h('b', { class: 'fcap-user' }, post.user.username), ' ', capText)
        : h('p', { class: 'fcap' }, capText));
  cap.hidden = !post.caption;
  cap.addEventListener('click', () => cap.classList.toggle('open'));
  const editedTag = h('span', { class: 'fedited' }, 'Editado');
  editedTag.hidden = !post.edited;
  const paintEdited = () => { editedTag.hidden = !post.edited; };
  const info = h('div', { class: 'finfo' },
    post.mine && post.pinned ? h('div', { class: 'faud' }, icon('pin', 13), 'Fijada en tu perfil') : null,
    post.mine && post.audience !== 'everyone' ? h('div', { class: 'faud' }, icon('lock', 13), AUD[post.audience]) : null,
    post.mine && post.hidden ? h('div', { class: 'faud warn' }, 'Oculta por denuncias: solo la ves tú') : null,
    post.mine && post.archived ? h('div', { class: 'faud' }, icon('archive', 13), 'Archivada: solo tú la ves') : null);

  // toque: pausa el vídeo; doble toque: reacciona con el sticker principal (corazón), como el "me gusta" de siempre
  const DEFAULT_REACT = ':stk:heart:';
  const burstLayer = h('div', { class: 'fburstbox', 'aria-hidden': 'true' });
  let lastTap = 0;
  let tapTimer = null;
  const tap = h('div', { class: 'ftap' });
  tap.addEventListener('click', (e) => {
    const now = Date.now();
    if (now - lastTap < 300) {
      clearTimeout(tapTimer);
      lastTap = 0;
      const r = tap.getBoundingClientRect();
      const b = h('span', { class: 'fburst', style: { left: `${e.clientX - r.left}px`, top: `${e.clientY - r.top}px` } }, icon('heart', 96));
      burstLayer.append(b);
      setTimeout(() => b.remove(), 900);
      if (reactions.mine == null) setReaction(DEFAULT_REACT);
      return;
    }
    lastTap = now;
    tapTimer = setTimeout(() => {
      if (!isVideo) return;
      if (media.paused) { media.play().catch(() => {}); paused.classList.remove('on'); } else { media.pause(); paused.classList.add('on'); }
    }, 300);
  });

  const factsRow = h('div', { class: 'facts' });
  const reactBtn = h('button', { class: 'fbtn react', type: 'button' });
  const allStickers = stickerButton(factsRow, (st) => setReaction(stickerBody(st))); // se abre desde el «+» de la fila rápida
  allStickers.hidden = true;
  const QUICK_REACTS = [[DEFAULT_REACT, '❤️'], [':stk:fire:', '🔥'], [':stk:joy:', '😂'], [':stk:mindblown:', '🤯'], [':stk:sob:', '😭'], [':stk:clap:', '👏']];
  const quickRow = h('div', { class: 'freact-quick', role: 'menu', 'aria-label': 'Reacciones', hidden: true },
    ...QUICK_REACTS.map(([code, emoji]) => h('button', { class: 'freact-quick-btn', type: 'button', role: 'menuitem', 'aria-label': `Reaccionar con ${emoji}`, onClick: () => { closeQuick(); setReaction(code); } }, emoji)),
    h('button', { class: 'freact-quick-btn', type: 'button', role: 'menuitem', 'aria-label': 'Más stickers', onClick: () => { closeQuick(); allStickers.click(); } }, icon('plus', 22)));
  const awayQuick = (e) => { if (!quickRow.contains(e.target)) closeQuick(); };
  const closeQuick = () => { quickRow.hidden = true; document.removeEventListener('pointerdown', awayQuick, true); };
  const openQuick = () => { navigator.vibrate?.(8); quickRow.hidden = false; document.addEventListener('pointerdown', awayQuick, true); };
  let pressTimer = null;
  let held = false; // la pulsación larga ya abrió la fila: el clic que viene después no cuenta
  reactBtn.addEventListener('pointerdown', (e) => {
    if (e.button) return;
    held = false;
    pressTimer = setTimeout(() => { held = true; openQuick(); }, 350);
  });
  for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) reactBtn.addEventListener(ev, () => clearTimeout(pressTimer));
  reactBtn.addEventListener('contextmenu', (e) => { e.preventDefault(); clearTimeout(pressTimer); held = true; openQuick(); });
  reactBtn.addEventListener('click', () => {
    if (held) { held = false; return; }
    setReaction(reactions.mine != null ? null : DEFAULT_REACT);
    if (reactions.mine != null) reactBtn.firstElementChild?.animate?.([{ transform: 'scale(.6)' }, { transform: 'scale(1.25)' }, { transform: 'scale(1)' }], { duration: 320, easing: 'cubic-bezier(.3, 1.6, .5, 1)' });
  });

  // Reaccionar, comentar, compartir en tu perfil y enviar, juntos; guardar, solo a la derecha.
  factsRow.append(h('div', { class: 'freact-wrap' }, reactBtn, quickRow, reactSummary), allStickers, comBtn, post.mine ? '' : repostBtn, shareBtn, saveBtn);

  const repostBanner = post.repostedBy ? h('a', { class: 'frepost-banner', href: `#/u/${enc(post.repostedBy.username)}` }, icon('repost', 15), `${post.repostedBy.name} compartió esto`) : null;

  const el = h('article', { class: 'fpost', 'data-id': String(post.id), 'aria-label': `Publicación de ${post.user.name}` },
    repostBanner,
    h('header', { class: 'fhead' },
      // el nombre tiene la primera línea entera para él; debajo, el @usuario y la hora como dos
      // piezas separadas por aire (sin la cadena "@usuario · hora")
      post.story && storyRing(avatar(post.user, { size: 40 }), post.user, post.story),
      h('a', { class: 'fuser', href: `#/u/${enc(post.user.username)}` }, !post.story && avatar(post.user, { size: 40 }), h('span', null, h('b', { class: 'with-marks' }, ...nameWithMarks(post.user.name, post.user)), h('span', { class: 'fline' }, isText && h('small', null, `@${post.user.username}`), h('time', { class: 'ftime', datetime: new Date(post.at).toISOString() }, ago(post.at))), post.location ? h('span', { class: 'floc' }, icon('pin', 12), post.location) : null)),
      followChip, moreBtn),
    isText ? [cap, editedTag] : null,
    isText ? null : h('div', { class: 'fmediabox', style: { 'aspect-ratio': String(ratio) } }, media, tap, burstLayer, paused, soundBtn, isVideo ? h('div', { class: 'fbar', 'aria-hidden': 'true' }, bar) : null),
    factsRow,
    isText ? null : [cap, editedTag],
    allComments,
    info);
  // el panel de stickers se abre hacia arriba desde la fila de acciones: mientras esté abierto, la
  // tarjeta deja de recortar su contenido para que no se corte contra la esquina redondeada.
  new MutationObserver(() => el.classList.toggle('sticker-open', allStickers.getAttribute('aria-expanded') === 'true')).observe(allStickers, { attributes: true, attributeFilter: ['aria-expanded'] });

  const ctl = {
    el, post,
    play() {
      onSeen(post);
      if (isVideo) {
        media.muted = !soundOn;
        paused.classList.remove('on');
        media.play().catch(() => { media.muted = true; media.play().catch(() => {}); });
      }
      paintSound();
    },
    pause() {
      if (isVideo) media.pause();
    },
    sound() {
      paintSound();
      if (isVideo) media.muted = !soundOn;
    },
    follow(username, on) {
      if (username === post.user.username) { following = on; paintFollow(); }
    },
    showCount,
    destroy() { this.pause(); cards.delete(ctl); clearTimeout(tapTimer); },
  };
  cards.add(ctl);
  paintSave(); paintFollow(); paintSound(); paintReact(); paintRepost();
  return ctl;
}

// ---------- parte informativa: avisos de la cuenta oficial, aparte del muro ----------
export async function informationView(root) {
  root.append(h('header', { class: 'top has-back' }, h('a', { class: 'icon-btn', href: '#/inicio', 'aria-label': 'Volver a Inicio' }, icon('back')), h('h1', null, 'Información')));
  const list = h('div', { class: 'list notices' });
  root.append(h('p', { class: 'hint', style: { padding: '0 16px 4px' } }, 'Avisos y novedades de la cuenta oficial de Shuji.'), list);
  try {
    const { notices } = await api('GET', '/api/notices');
    if (!notices.length) {
      list.replaceChildren(h('div', { class: 'empty' }, emptyArt('bell'), h('h2', null, 'Todavía no hay avisos'), h('p', null, 'Cuando haya novedades de la app, aparecerán aquí.')));
      return;
    }
    list.replaceChildren(...notices.map((n) => h(
      'div',
      { class: `notice-card${n.pinned ? ' pinned' : ''}` },
      h('div', { class: 'notice-top' }, h('span', { class: 'vcheck notable', 'aria-hidden': 'true' }, icon('check', 12)), h('b', null, 'Shuji'), h('small', null, new Date(n.at).toLocaleDateString('es-ES', { day: '2-digit', month: 'short' }))),
      h('h3', null, n.title),
      h('p', null, n.body),
      // El aviso nativo del navegador (confirm()) desentonaba muchísimo con el resto de la app —
      // justo "lo antiguo" que la constitución de diseño prohíbe. Mismo aviso, con la hoja propia (19-dic).
      n.link && h('button', { class: 'btn line small', type: 'button', onClick: () => confirmSheet(root, { title: 'Vas a salir de Shuji', text: 'Este enlace abre un sitio fuera de la app, en una pestaña nueva.', action: 'Continuar', danger: false, onYes: async () => { window.open(n.link, '_blank', 'noopener'); } }) }, 'Ver más', icon('external', 14)),
    )));
  } catch (e) {
    list.replaceChildren(h('div', { class: 'empty' }, h('h2', null, 'No se pudo cargar'), h('p', null, e.message)));
  }
}

/** Menú del botón "+": todo lo que se puede crear, con icono y texto, a un toque — en vez de
 *  saltar directo a publicar y esconder el resto (pedido explícito, "cero símbolos raros").
 *  Solo entran aquí cosas que de verdad funcionan hoy: no hay "Transmitir en directo" todavía
 *  porque esta app no tiene retransmisión en vivo real (necesita infraestructura propia), y poner
 *  un botón que no hace nada sería justo el tipo de "cosa rara" que se pidió evitar. */
function openCreateMenu(root) {
  actionSheet(root, 'Crear', [
    { ic: 'image', label: 'Publicación', run: () => { location.hash = '#/crear'; } },
    { ic: 'clock', label: 'Historia', run: () => openStoryCreator() },
    { ic: 'video', label: 'Vídeo', run: () => { location.hash = '#/crear'; } },
    { ic: 'sticker', label: 'Crear sticker', run: () => openStickerMaker() },
  ]);
}

// ---------- Inicio ----------
export function feedView(root) {
  root.classList.add('feedv');
  const tabs = [['foryou', 'Para ti'], ['people', 'Siguiendo']];
  let tab = 'foryou';
  try { tab = sessionStorage.getItem('feedTab') === 'people' ? 'people' : 'foryou'; } catch {}
  let st = { items: [], next: null, loading: false, token: 0 };
  let current = null;
  const ctls = new Map();
  let seenTimer = null;

  const tabsEl = h('div', { class: 'feed-tabs', role: 'tablist', 'aria-label': 'Qué ver' });
  const pull = h('div', { class: 'pull', 'aria-hidden': 'true' }, icon('undo', 20));
  const feed = h('div', { class: 'feed' });
  const sentinel = h('div', { class: 'fsentinel', 'aria-hidden': 'true' });
  const bell = bellBadge();
  const memSlot = h('div');
  const stories = storiesRow();
  root.append(
    h('header', { class: 'top' }, h('h1', null, 'Inicio'), h('div', { class: 'top-actions' },
      h('a', { class: 'icon-btn has-badge', href: '#/actividad', 'aria-label': 'Actividad' }, icon('bell'), bell.el),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Crear', onClick: () => openCreateMenu(root) }, icon('plus')))),
    stories.el,
    h('div', { class: 'feed-tabbar' }, tabsEl),
    memSlot,
    pull, feed, sentinel);

  // "Recuerdos" (23-dic, objetivo 2: algo que haga volver a abrir la app sin depender de nadie más
  // activo) — publicaciones propias de un día como hoy en un año anterior. Discreto: una sola tira
  // deslizable arriba del todo, nunca un aviso a pantalla completa, y se puede cerrar por hoy.
  (async () => {
    try {
      let dismissed = false;
      try { dismissed = sessionStorage.getItem('memoriesDismissed') === new Date().toDateString(); } catch {}
      if (dismissed) return;
      const { memories } = await api('GET', '/api/memories');
      if (!memories.length) return;
      const close = () => { memSlot.replaceChildren(); try { sessionStorage.setItem('memoriesDismissed', new Date().toDateString()); } catch {} };
      memSlot.replaceChildren(
        h('div', { class: 'memories' },
          h('div', { class: 'memories-head' }, h('b', null, 'Recuerdos'), h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Cerrar recuerdos de hoy', onClick: close }, icon('close', 16))),
          h('div', { class: 'memories-row' }, ...memories.map((m) => h('a', { class: 'mem-card', href: `#/post/${m.id}` },
            m.media ? h('img', { src: m.kind === 'image' ? `${m.media}?thumb=1&v=${m.thumbV ?? 0}` : m.media, alt: '', loading: 'lazy', decoding: 'async' }) : h('div', { class: 'mem-text' }, m.caption.slice(0, 80)),
            h('span', { class: 'mem-tag' }, m.weekly ? 'Hace 1 semana' : `Hace ${m.yearsAgo} ${m.yearsAgo === 1 ? 'año' : 'años'}`)))),
        ),
      );
    } catch {}
  })();

  // tocar la pestaña ya activa sube al principio; tocar la otra la recuerda y recarga
  function selectTab(id) {
    if (tab === id) return root.scrollTo({ top: 0, behavior: 'smooth' });
    tab = id;
    try { sessionStorage.setItem('feedTab', id); } catch {}
    paintTabs();
    reload();
  }
  const paintTabs = () => tabsEl.replaceChildren(...tabs.map(([id, label]) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(tab === id), onClick: () => selectTab(id) }, label)));

  // qué tarjeta está a la vista: los vídeos se reproducen solo ahí
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      const c = ctls.get(e.target);
      if (!c) continue;
      if (e.isIntersecting && e.intersectionRatio >= 0.6) activate(c);
      else if (c === current && e.intersectionRatio < 0.25) { c.pause(); current = null; }
    }
  }, { threshold: [0, 0.25, 0.6, 0.9] });
  const moreIO = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) loadMore(); }, { rootMargin: '600px' });
  moreIO.observe(sentinel);

  function activate(c) {
    if (current === c) return;
    current?.pause();
    current = c;
    c.play();
    clearTimeout(seenTimer);
    seenTimer = setTimeout(() => { if (current === c) api('POST', `/api/posts/${c.post.id}/view`).catch(() => {}); }, 1500);
  }

  function addCards(posts) {
    for (const p of posts) {
      const c = postCard(p, { root, onGone: (what) => { if (what === 'refresh') return reload(); remove(p.id); } });
      ctls.set(c.el, c);
      feed.append(c.el);
      io.observe(c.el);
    }
  }
  function remove(id) {
    const c = [...ctls.values()].find((x) => x.post.id === id);
    if (!c) return;
    io.unobserve(c.el); ctls.delete(c.el); c.destroy(); c.el.remove();
    st.items = st.items.filter((p) => p.id !== id);
    if (current === c) current = null;
    if (!st.items.length) showEmpty();
  }
  function clear() {
    current = null;
    for (const c of ctls.values()) { io.unobserve(c.el); c.destroy(); }
    ctls.clear();
    feed.replaceChildren();
  }
  function showEmpty() {
    const [title, text, href, action] = tab === 'people'
      ? ['Aún no sigues a nadie', 'Aquí aparecerán las publicaciones de las personas que sigues.', '#/buscar', 'Buscar personas']
      : ['Todavía no hay publicaciones para ti', 'Cuando otras personas publiquen, sus fotos y vídeos aparecerán aquí. Tus propias publicaciones están en\u00A0Siguiendo.', '#/crear', 'Publicar'];
    feed.replaceChildren(h('div', { class: 'empty feed-empty' }, emptyArt(), h('h2', null, title), h('p', null, text), h('a', { class: 'btn primary', href }, action)));
  }

  async function reload() {
    const token = ++st.token;
    clear();
    // una semilla nueva por cada recarga real (al entrar, cambiar de pestaña o deslizar para
    // refrescar): "Para ti" no repite siempre el mismo orden exacto entre publicaciones parecidas,
    // pero sí se mantiene estable mientras se sigue bajando con la misma semilla (ver seededJitter
    // en el servidor) — nada se repite ni se salta al paginar.
    const seed = Math.random().toString(36).slice(2);
    st = { items: [], next: null, loading: true, token, seed };
    feed.append(h('div', { class: 'fskel', 'aria-label': 'Cargando' }, h('i'), h('i'), h('i')));
    try {
      const d = await api('GET', `/api/feed?tab=${tab}&seed=${seed}`);
      if (token !== st.token) return;
      feed.replaceChildren();
      st.items = d.posts; st.next = d.next; st.loading = false;
      if (!d.posts.length) return showEmpty();
      addCards(d.posts);
    } catch (e) {
      if (token !== st.token) return;
      st.loading = false;
      feed.replaceChildren(h('div', { class: 'empty feed-empty' }, h('h2', null, 'No se pudo cargar'), h('p', null, e.message), h('button', { class: 'btn primary', type: 'button', onClick: reload }, 'Reintentar')));
    }
  }
  async function loadMore() {
    if (st.loading || st.next == null) return;
    const token = st.token;
    st.loading = true;
    try {
      const d = await api('GET', `/api/feed?tab=${tab}&offset=${st.next}&seed=${st.seed}`);
      if (token !== st.token) return;
      const known = new Set(st.items.map((p) => p.id));
      const fresh = d.posts.filter((p) => !known.has(p.id));
      st.items.push(...fresh); st.next = d.next;
      addCards(fresh);
    } catch { /* se reintenta al seguir bajando */ } finally { if (token === st.token) st.loading = false; }
  }

  // Deslizar hacia abajo desde arriba del todo refresca el feed: el gesto que cualquiera ya conoce
  // de otras apps, y la forma más directa de decir "quiero algo nuevo ahora" sin buscar un botón.
  const PULL_TRIGGER = 64;
  let pullStartY = null;
  let pulling = 0;
  const resetPull = () => { pull.style.height = '0px'; pull.style.opacity = '0'; pull.classList.remove('ready'); };
  const onPullStart = (e) => { pullStartY = root.scrollTop <= 0 && e.touches.length === 1 ? e.touches[0].clientY : null; };
  const onPullMove = (e) => {
    if (pullStartY == null || pull.classList.contains('spin')) return;
    const dy = e.touches[0].clientY - pullStartY;
    if (dy <= 0 || root.scrollTop > 0) { pulling = 0; resetPull(); return; }
    e.preventDefault();
    pulling = Math.min(dy * 0.5, 90);
    pull.style.height = `${pulling}px`;
    pull.style.opacity = String(Math.min(pulling / PULL_TRIGGER, 1));
    pull.firstChild.style.transform = `rotate(${pulling * 3}deg)`;
    pull.classList.toggle('ready', pulling >= PULL_TRIGGER);
  };
  const onPullEnd = () => {
    if (pullStartY == null) return;
    pullStartY = null;
    if (pulling >= PULL_TRIGGER) {
      pull.firstChild.style.transform = '';
      pull.classList.add('spin');
      pull.style.height = '48px'; pull.style.opacity = '1';
      reload().finally(() => { pull.classList.remove('spin', 'ready'); resetPull(); });
    } else resetPull();
    pulling = 0;
  };
  root.addEventListener('touchstart', onPullStart, { passive: true });
  root.addEventListener('touchmove', onPullMove, { passive: false });
  root.addEventListener('touchend', onPullEnd);

  const vis = () => { if (document.hidden) current?.pause(); else current?.play(); };
  document.addEventListener('visibilitychange', vis);
  paintTabs();
  reload();
  return () => {
    document.removeEventListener('visibilitychange', vis);
    root.removeEventListener('touchstart', onPullStart);
    root.removeEventListener('touchmove', onPullMove);
    root.removeEventListener('touchend', onPullEnd);
    clearTimeout(seenTimer);
    io.disconnect();
    moreIO.disconnect();
    bell.stop();
    stories.destroy();
    for (const c of ctls.values()) c.destroy();
    ctls.clear();
  };
}

/** Una sola publicación (al abrirla desde el perfil, un chat o un enlace). */
export async function postView(root, id, { focusCommentId = null } = {}) {
  root.classList.add('feedv');
  root.append(h('header', { class: 'top has-back' }, h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Volver', onClick: goBack }, icon('back')), h('h1', null, 'Publicación')));
  let post;
  try {
    ({ post } = await api('GET', `/api/posts/${enc(id)}`));
  } catch (e) {
    root.append(h('div', { class: 'empty feed-empty' }, h('h2', null, 'No está disponible'), h('p', null, e.status === 404 ? 'Esta publicación se eliminó o no puedes verla.' : e.message), h('a', { class: 'btn primary', href: '#/inicio' }, 'Ir al inicio')));
    return;
  }
  // Los comentarios se leen aquí mismo, debajo de la publicación; el icono lleva al campo de escribir.
  let focusField = () => {};
  const comments = h('section', { class: 'post-cmts', 'aria-label': 'Comentarios' });
  const c = postCard(post, { root, onGone: (what) => { if (what === 'refresh') return location.reload(); goBack(); }, onComments: () => focusField() });
  root.append(h('div', { class: 'feed single' }, c.el, comments));
  if (post.commentsOn) openComments(root, post, c.showCount, focusCommentId, comments).then((f) => { focusField = f; });
  else comments.append(h('p', { class: 'hint' }, 'Los comentarios están desactivados.'));
  c.play();
  api('POST', `/api/posts/${post.id}/view`).catch(() => {});
  return () => c.destroy();
}

/** Publicaciones con una #etiqueta (se llega aquí al tocar cualquier #etiqueta de un pie de foto). */
export async function hashtagView(root, tag) {
  const title = h('h1', null, `#${tag}`);
  root.classList.add('feedv');
  root.append(h('header', { class: 'top has-back' }, h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Volver', onClick: goBack }, icon('back')), title));
  const list = h('div', { class: 'feed' });
  const more = h('button', { class: 'btn soft block', type: 'button', hidden: true }, 'Cargar más');
  root.append(h('div', { class: 'feed-list' }, list), more);
  const cards = [];
  let next = 0;
  const loadPage = async () => {
    const { posts, label, next: n } = await api('GET', `/api/hashtags/${enc(tag)}?offset=${next}`);
    if (next === 0) title.textContent = `#${label}`;
    for (const post of posts) { const c = postCard(post, { root }); cards.push(c); list.append(c.el); }
    next = n;
    more.hidden = next == null;
  };
  more.addEventListener('click', loadPage);
  try {
    await loadPage();
    if (!cards.length) list.append(h('div', { class: 'empty feed-empty' }, emptyArt('hashtag'), h('h2', null, 'Nada por aquí'), h('p', null, `Todavía no hay publicaciones visibles con #${tag}.`)));
  } catch (e) {
    list.append(h('div', { class: 'empty feed-empty' }, h('h2', null, 'No se pudo cargar'), h('p', null, e.message)));
  }
  return () => cards.forEach((c) => c.destroy());
}

// ---------- crear ----------

const VIDEO_MAX_BYTES = 30 * 1024 * 1024;

/** Lee ancho/alto reales de un vídeo a partir de su blob, sin tocar el DOM visible. */
function videoDims(blob) {
  return new Promise((resolve) => {
    const v = document.createElement('video');
    v.preload = 'metadata';
    v.onloadedmetadata = () => { resolve({ w: v.videoWidth || 1080, h: v.videoHeight || 1920 }); URL.revokeObjectURL(v.src); };
    v.onerror = () => { resolve({ w: 1080, h: 1920 }); URL.revokeObjectURL(v.src); };
    v.src = URL.createObjectURL(blob);
  });
}

const POST_IMAGES_MAX = 10; // como el servidor: la portada + hasta 9 fotos más en el mismo carrusel

export function createPostView(root) {
  let media = null; // { kind: 'image'|'video', blob, url, w, h } — foto o vídeo, opcional (portada del carrusel si hay varias fotos)
  let extra = []; // { blob, url } — fotos extra del carrusel (solo tiene sentido si media.kind === 'image')
  let audience = 'everyone';
  let commentsOn = true;
  let hideReacts = false;
  let busy = false;
  const TXT_MAX = 280;
  const CAP_MAX = 300;

  const publish = h('button', { class: 'txt-btn go', type: 'button', disabled: true }, 'Publicar');
  const error = h('p', { class: 'error', role: 'alert' });
  const text = h('textarea', { class: 'cr-text', rows: '4', placeholder: '¿Qué quieres contar?', 'aria-label': 'Texto de la publicación' });
  const count = h('span', { class: 'cr-count' });
  const file = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,video/mp4,video/quicktime,video/webm', hidden: true, 'aria-label': 'Elegir foto o vídeo' });
  const camInput = h('input', { type: 'file', accept: 'video/*', capture: 'environment', hidden: true, 'aria-label': 'Grabar vídeo' });
  const extraInput = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', hidden: true, 'aria-label': 'Añadir otra foto' });
  const pick = h('div', { class: 'cr-pick' },
    h('button', { type: 'button', onClick: () => file.click() }, icon('image', 28), 'Foto o vídeo'),
    h('button', { type: 'button', onClick: () => camInput.click() }, icon('video', 28), 'Grabar'));
  const preview = h('div', { class: 'cr-preview', hidden: true });
  const extraStrip = h('div', { class: 'cr-extra', hidden: true });

  const maxLen = () => (media ? CAP_MAX : TXT_MAX);
  const paintState = () => {
    const len = text.value.trim().length;
    // El contador solo aparece cuando queda poco: antes es ruido.
    count.textContent = text.value.length > maxLen() - 60 ? `${text.value.length}/${maxLen()}` : '';
    count.classList.toggle('over', text.value.length > maxLen());
    publish.disabled = busy || (!media && !len) || text.value.length > maxLen();
  };
  text.addEventListener('input', () => { error.textContent = ''; paintState(); autoGrow(); });
  function autoGrow() { text.style.height = 'auto'; text.style.height = Math.min(text.scrollHeight, 320) + 'px'; }

  // Tira de miniaturas del carrusel: la portada ya se ve arriba en grande, aquí solo las fotos
  // extra añadidas, cada una con su quitar, más una miniatura "+" al final para seguir añadiendo
  // (hasta POST_IMAGES_MAX en total, igual que el límite real del servidor).
  const paintExtra = () => {
    const canAddMore = media?.kind === 'image' && 1 + extra.length < POST_IMAGES_MAX;
    extraStrip.hidden = media?.kind !== 'image' || (!extra.length && !canAddMore);
    extraStrip.replaceChildren(
      ...extra.map((ex, i) => h('div', { class: 'cr-thumb' },
        h('img', { src: ex.url, alt: `Foto ${i + 2} del carrusel` }),
        h('button', { class: 'cr-thumb-x', type: 'button', 'aria-label': 'Quitar esta foto', onClick: () => { extra.splice(i, 1); paintExtra(); } }, icon('close', 14)))),
      canAddMore ? h('button', { class: 'cr-thumb cr-thumb-add', type: 'button', 'aria-label': 'Añadir otra foto al carrusel', onClick: () => extraInput.click() }, icon('plus', 20)) : null);
  };

  const paintPreview = () => {
    preview.hidden = !media;
    pick.hidden = !!media;
    if (media) preview.replaceChildren(
      media.kind === 'video' ? h('video', { src: media.url, muted: true, loop: true, playsinline: true, autoplay: true, 'aria-label': 'Vista previa de tu vídeo' }) : h('img', { src: media.url, alt: 'Vista previa de tu foto' }),
      h('div', { class: 'cr-over' },
        media.kind === 'image' && h('button', { type: 'button', onClick: editPhoto }, icon('edit', 18), 'Editar'),
        h('button', { type: 'button', 'aria-label': media.kind === 'video' ? 'Quitar el vídeo' : 'Quitar la foto', onClick: () => { if (media.kind === 'video') URL.revokeObjectURL(media.url); media = null; extra = []; paintPreview(); } }, icon('close', 18))));
    paintExtra();
    paintState();
  };
  const AUD_SUB = { everyone: 'Cualquiera puede verlo', followers: 'Solo quien te sigue', close: 'Las personas de tu lista de mejores amigos', only_me: 'Nadie más lo ve' };
  const audRow = optRow({ ic: 'eye', label: 'Quién puede verlo', value: () => AUD[audience], onClick: () => pickOne(root, 'Quién puede verlo', Object.entries(AUD).map(([id, label]) => ({ id, label, sub: AUD_SUB[id] })), audience, (id) => { audience = id; audRow.paint(); }) });
  const moreRow = optRow({ ic: 'gear', label: 'Comentarios y reacciones', value: () => (commentsOn && !hideReacts ? '' : 'Cambiado'), onClick: () => openSheet(root, 'Comentarios y reacciones', h('div', null,
    optSwitch({ label: 'Permitir comentarios', get: () => commentsOn, set: (v) => { commentsOn = v; moreRow.paint(); } }),
    optSwitch({ label: 'Ocultar el número de reacciones', sub: 'Tú lo seguirás viendo; los demás no.', get: () => hideReacts, set: (v) => { hideReacts = v; moreRow.paint(); } }))) });

  async function pickVideo(f) {
    if (f.size > VIDEO_MAX_BYTES) throw new Error(`El vídeo pesa demasiado (máximo ${Math.round(VIDEO_MAX_BYTES / 1048576)} MB).`);
    const { w, h } = await videoDims(f);
    media = { kind: 'video', blob: f, url: URL.createObjectURL(f), w, h };
    paintPreview();
  }

  // la vista previa va como dato en línea: la política de seguridad no admite blob: en imágenes
  function setPhotoBlob(blob) {
    const reader = new FileReader();
    reader.onload = async () => {
      const { width, height } = await createImageBitmap(blob); // el tamaño real: con él se reserva su hueco en Inicio
      media = { kind: 'image', blob, url: String(reader.result), w: width, h: height };
      paintPreview();
    };
    reader.readAsDataURL(blob);
  }

  // abre el mismo editor de texto/stickers/dibujo/filtros de las historias, sobre la foto ya encuadrada en 4:5
  async function editPhoto() {
    try {
      const bmp = await createImageBitmap(media.blob);
      openOverlayEditor(bmp, {
        title: 'Editar tu foto', doneLabel: 'Usar foto', imageMaxKb: 1400,
        onDone: (outBlob) => setPhotoBlob(outBlob),
      });
    } catch (e) { toast(e.message, true); }
  }

  async function onPick(f) {
    error.textContent = '';
    try {
      if (/^video\//.test(f.type)) { await pickVideo(f); return; }
      if (!/^image\//.test(f.type)) throw new Error('Usa una foto (PNG, JPG o WebP) o un vídeo (MP4, MOV o WebM).');
      const blob = await openCropper(f, { aspect: 'auto', title: 'Ajusta tu foto', maxBytes: 1_400_000 });
      if (!blob) return;
      const bmp = await createImageBitmap(blob);
      // tras encuadrar, se puede embellecer con el mismo editor que las historias: texto, stickers, dibujo y filtros
      openOverlayEditor(bmp, {
        title: 'Edita tu foto', doneLabel: 'Usar foto', imageMaxKb: 1400,
        onDone: (outBlob) => setPhotoBlob(outBlob),
        onCancel: () => setPhotoBlob(blob),
      });
    } catch (e) { error.textContent = e.message; }
  }

  for (const input of [file, camInput]) {
    input.addEventListener('change', () => { const f = input.files?.[0]; input.value = ''; if (f) onPick(f); });
  }
  extraInput.addEventListener('change', async () => {
    const f = extraInput.files?.[0]; extraInput.value = '';
    if (!f) return;
    error.textContent = '';
    try {
      if (!/^image\//.test(f.type)) throw new Error('Las fotos extra del carrusel solo admiten PNG, JPG o WebP.');
      const blob = await openCropper(f, { aspect: 'auto', title: 'Ajusta tu foto', maxBytes: 1_400_000 });
      if (!blob) return;
      const bmp = await createImageBitmap(blob);
      openOverlayEditor(bmp, {
        title: 'Edita tu foto', doneLabel: 'Usar foto', imageMaxKb: 1400,
        onDone: (outBlob) => { extra.push({ blob: outBlob, url: URL.createObjectURL(outBlob) }); paintExtra(); },
        onCancel: () => { extra.push({ blob, url: URL.createObjectURL(blob) }); paintExtra(); },
      });
    } catch (e) { error.textContent = e.message; }
  });

  publish.addEventListener('click', async () => {
    if (busy) return;
    busy = true; publish.disabled = true; error.textContent = '';
    const q = new URLSearchParams({ kind: media ? media.kind : 'text', caption: text.value.trim(), audience });
    if (media) { q.set('w', String(media.w)); q.set('h', String(media.h)); }
    if (!commentsOn) q.set('comments', 'off');
    if (hideReacts) q.set('hidereacts', '1');
    try {
      let result;
      if (media) result = await putWithProgress(`/api/posts?${q}`, media.blob, (p) => { publish.textContent = `Subiendo ${Math.round(p * 100)} %`; });
      else result = await api('PUT', `/api/posts?${q}`);
      // fotos extra del carrusel: se suben una a una después, a la publicación ya creada
      for (let i = 0; i < extra.length; i++) {
        publish.textContent = `Subiendo foto ${i + 2} de ${extra.length + 1}`;
        result = await putWithProgress(`/api/posts/${result.post.id}/images`, extra[i].blob, () => {}, 'POST');
      }
      // miniatura de la cuadrícula: si falla, la publicación ya está hecha y la cuadrícula usa la foto
      if (media && media.kind === 'image') await uploadThumb(result.post.id, await makeThumb(media.blob)).catch(() => {});
      toast('Publicado');
      // Al perfil, donde queda la primera. Se reemplaza la pantalla: «atrás» no vuelve a un formulario ya enviado.
      location.replace('#/perfil');
    } catch (e) {
      error.textContent = e.message; busy = false; publish.textContent = 'Publicar'; paintState();
    }
  });

  root.append(
    h('header', { class: 'edit-top' }, h('button', { class: 'txt-btn', type: 'button', onClick: () => (history.length > 1 ? history.back() : (location.hash = '#/inicio')) }, 'Cancelar'), h('h1', null, 'Nueva publicación'), publish),
    h('div', { class: 'cr-body' },
      file, camInput, extraInput,
      h('div', { class: 'cr-row' }, avatar(store.me, { size: 44 }), h('div', { class: 'cr-main' }, h('b', null, store.me.name), text, count)),
      preview, extraStrip, pick, error,
      optGroup(audRow, moreRow)));
  paintPreview();
  paintState();
  setTimeout(() => text.focus(), 60);
}

// ---------- perfil: números, seguir y cuadrícula ----------
export function profileSocial(user, self, onLoad = () => {}) {
  let s = { followers: 0, following: 0, posts: 0, iFollow: null, followsMe: null, newFollowers7d: null, reachNext: null };
  const stats = h('div', { class: 'soc-stats' });
  const btn = h('button', { class: 'btn primary', type: 'button' });
  // 24-dic: resumen de seguidores nuevos (pedido pendiente "más cosas de información... como
  // visitas, seguidores") — un elemento APARTE de `stats`, nunca metido dentro de la fila de las 3
  // cifras. Solo se pinta si es la propia
  // cuenta (en perfil ajeno no tiene sentido) y si de verdad hubo alguno en los últimos 7 días.
  const newFollowersHint = h('a', { class: 'ph-new', href: `#/u/${enc(user.username)}/seguidores`, hidden: true });
  // 24-dic, pedido directo: "un verificado distinto según la cantidad de seguidores, para dar más
  // esfuerzo en conseguir seguidores" (ver reachMark en dom.js). Sin este aviso, la insignia nueva
  // sería invisible como meta — nadie sabría cuánto le falta. Chip aparte, discreto (sin `accent`,
  // porque todavía no se ha ganado nada: es una meta, no un logro, a diferencia del de arriba),
  // solo en el propio perfil y solo mientras quede algún nivel por delante.
  const reachHint = h('p', { class: 'hint reach-hint', hidden: true });
  const item = (n, label, href) => h(href ? 'a' : 'div', { class: 'soc', ...(href ? { href } : {}) }, h('b', null, num(n)), h('span', null, label));
  const paint = () => {
    stats.replaceChildren(item(s.posts, plural(s.posts, 'publicación', 'publicaciones')), item(s.followers, plural(s.followers, 'seguidor', 'seguidores'),`#/u/${enc(user.username)}/seguidores`), item(s.following, 'siguiendo', `#/u/${enc(user.username)}/siguiendo`));
    newFollowersHint.hidden = !s.newFollowers7d;
    if (s.newFollowers7d) newFollowersHint.textContent = `+${s.newFollowers7d} ${plural(s.newFollowers7d, 'seguidor nuevo', 'seguidores nuevos')} esta semana`;
    reachHint.hidden = !s.reachNext;
    if (s.reachNext) reachHint.textContent = `${plural(s.reachNext.missing, 'Te falta 1 seguidor', `Te faltan ${s.reachNext.missing} seguidores`)} para tu ${s.reachNext.tier ? 'próxima' : 'primera'} insignia`;
    if (!self) {
      btn.className = `btn ${s.iFollow ? 'soft' : 'primary'}`;
      btn.textContent = s.iFollow ? 'Siguiendo' : s.followsMe ? 'Seguir también' : 'Seguir';
      btn.setAttribute('aria-pressed', String(!!s.iFollow));
    }
  };
  btn.addEventListener('click', async () => {
    const on = !s.iFollow;
    btn.disabled = true;
    try {
      const r = await api('POST', `/api/follow/${enc(user.username)}`, { on });
      s = { ...s, iFollow: r.following, followers: r.followers };
      toast(on ? `Ahora sigues a ${user.name}` : `Dejaste de seguir a ${user.name}`);
      paint();
    } catch (e) { toast(e.message, true); } finally { btn.disabled = false; }
  });
  paint();
  api('GET', `/api/users/${enc(user.username)}/social`).then((d) => { s = d; paint(); onLoad(d); }).catch(() => {});
  return { stats, followBtn: btn, newFollowersHint, reachHint };
}

// pin/lock son iconos de trazo (contorno), nunca rellenos — compartido entre la cuadrícula de
// fotos/vídeos (`thumb`) y la tira de publicaciones de texto (`textCard`), para que el mismo
// badge se vea igual en los dos sitios en vez de "casi igual".
function outlineIcon(name, size) {
  const el = icon(name, size);
  el.style.fill = 'none';
  return el;
}

// Miniatura para la cuadrícula (dic-2026): JPEG de 480 px como máximo, generado aquí en el navegador
// (sin librerías en el servidor). Si no sale bien, devuelve null y la cuadrícula usa la foto completa.
async function makeThumb(blob) {
  try {
    const bmp = await createImageBitmap(blob);
    const k = Math.min(1, 480 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(bmp.width * k));
    c.height = Math.max(1, Math.round(bmp.height * k));
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(bmp, 0, 0, c.width, c.height);
    bmp.close?.();
    const out = await new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.82));
    return out && out.size <= 256 * 1024 ? out : null;
  } catch { return null; }
}
async function uploadThumb(postId, blob) {
  if (!blob) return;
  await putWithProgress(`/api/posts/${postId}/thumb`, blob, () => {});
}

// Publicaciones propias antiguas (anteriores a las miniaturas): al abrir el perfil, se genera su miniatura
// en segundo plano, como mucho 6 a la vez y solo una vez por publicación en esta sesión.
const thumbBackfill = new Set();
function backfillThumbs(list) {
  const todo = list.filter((p) => p.mine && p.kind === 'image' && !p.thumbV && !thumbBackfill.has(p.id)).slice(0, 6);
  for (const p of todo) {
    thumbBackfill.add(p.id);
    fetch(p.media, { credentials: 'include' })
      .then((r) => (r.ok ? r.blob() : null))
      .then((b) => (b ? makeThumb(b) : null))
      .then((t) => uploadThumb(p.id, t))
      .catch(() => {});
  }
}

function thumb(p) {
  const isVideo = p.kind === 'video';
  // Un único badge en la esquina superior derecha, como en Instagram: solo iconos (nunca texto),
  // apilados si hace falta más de uno (fijada + privada + vídeo a la vez son poco frecuentes, pero caben).
  const outline = (name) => outlineIcon(name, 16);
  const icons = [
    p.pinned ? outline('pin') : null,
    p.mine && p.audience !== 'everyone' ? outline('lock') : null,
    isVideo ? icon('play', 16) : null,
    p.imageCount > 1 ? outline('copy') : null,
  ].filter(Boolean);
  const badge = icons.length ? h('span', { class: 'gbadge2' }, ...icons) : null;
  const media = isVideo
    ? h('video', { src: `${p.media}#t=0.1`, preload: 'metadata', muted: true, playsinline: true, tabindex: '-1', 'aria-hidden': 'true' })
    : h('img', { src: p.kind === 'image' ? `${p.media}?thumb=1&v=${p.thumbV ?? 0}` : p.media, alt: p.caption || 'Publicación', loading: 'lazy', decoding: 'async' });
  if (isVideo) media.muted = true;
  return h('a', { class: 'gitem', href: `#/post/${p.id}`, 'aria-label': p.caption ? `Publicación: ${p.caption}` : 'Publicación' }, media, badge);
}


/** `awards`: bloque de logros. Va en su propia pestaña, para que lo primero sean las publicaciones. */
export function postsSection(user, self, awards) {
  let tab = 'posts';
  let items = [];
  let next = null;
  let loaded = false;
  const box = h('div', { class: 'psec' });
  const tabsEl = h('div', { class: 'ptabs', role: 'tablist' });
  const grid = h('div', { class: 'pgrid' });
  // 24-dic: lista aparte para las publicaciones de solo texto — ver nota larga junto a `textCard`
  // sobre por qué ya no comparten la cuadrícula cuadrada con las fotos/vídeos, y por qué ya no es
  // una tira de tarjetas con caja propia (se veía como "carpetas" pegadas al perfil).
  const textRow = h('div', { class: 'feed ptext-list' });
  const moreBtn = h('button', { class: 'btn line block', type: 'button', hidden: true, onClick: () => load(true) }, 'Ver más');
  const empty = h('div', { class: 'pempty', hidden: true });
  awards.hidden = true;
  box.append(tabsEl, grid, textRow, awards, empty, moreBtn);

  // 24-dic, pedido directo tras seguir viendo fotos y texto en la misma pantalla: "para no ligar
  // cosas se pueden hacer pestañas especiales para cada cosa" / "que queden bien con todo lo que
  // haiga en esa pestaña". Antes "Publicaciones" ya mezclaba cuadrícula + lista de texto, una
  // debajo de otra, en la misma pestaña — ahora cada pestaña pinta solo un tipo de contenido,
  // nunca dos a la vez: "Publicaciones" (fotos/vídeos), "Textos" (solo texto) y, solo en el propio
  // perfil, "Guardados" (lo guardado, que sigue siendo una bolsa mixta — es otro ORIGEN de
  // contenido, no un tipo, así que no aplica el mismo filtro). Las dos primeras pestañas existen
  // para cualquier perfil, no solo el propio, para que se pueda ver el texto de otra persona sin
  // que sus fotos lo tapen.
  const tabDefs = () => [['posts', 'Fotos y vídeos', 'grid'], ['texts', 'Textos', 'text'], ['reposts', 'Compartidos', 'repost'], ...(self ? [['saved', 'Guardados', 'bookmark']] : []), ...(self || awards.textContent ? [['awards', 'Logros', 'award']] : [])];
  const paintTabs = () => tabsEl.replaceChildren(...tabDefs().map(([id, label, ic]) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(tab === id), 'aria-label': label, onClick: () => { tab = id; paintTabs(); load(false); } }, icon(ic, 24))));
  async function load(more) {
    awards.hidden = tab !== 'awards';
    if (tab === 'awards') {
      for (const el of [grid, textRow, empty, moreBtn]) el.hidden = true;
      return;
    }
    const asked = tab;
    try {
      // `kind=media`/`kind=text` filtra en el servidor ANTES de paginar (nuevo, `server/posts.ts`)
      // para que "Ver más" en Textos no gaste páginas enteras trayendo solo fotos descartadas.
      const kindParam = tab === 'reposts' ? 'kind=reposts' : tab === 'texts' ? 'kind=text' : tab === 'posts' ? 'kind=media' : '';
      const path = tab === 'saved'
        ? `/api/saved${more && next != null ? `?offset=${next}` : ''}`
        : `/api/users/${enc(user.username)}/posts?${[kindParam, more && next != null ? `offset=${next}` : ''].filter(Boolean).join('&')}`;
      const d = await api('GET', path);
      if (tab !== asked) return; // se cambió de pestaña mientras cargaba
      const first = !loaded;
      if (first && tab === 'posts' && !d.posts.length) {
        // Quien solo publica textos abre directamente en ellos, en vez de en una cuadrícula vacía.
        const t = await api('GET', `/api/users/${enc(user.username)}/posts?kind=text`).catch(() => null);
        if (tab === 'posts' && t?.posts?.length) { loaded = true; tab = 'texts'; paintTabs(); return load(false); }
      }
      items = more ? [...items, ...d.posts] : d.posts;
      next = d.next ?? null;
      loaded = true;
    } catch (e) { toast(e.message, true); return; }
    // "Guardados" sigue siendo una bolsa mixta (lo que la persona guardó, foto o texto) — ahí sí se
    // muestran ambos bloques, cada uno en el suyo, nunca entrelazados. En "Publicaciones"/"Textos"
    // el servidor ya filtró, así que solo queda pintar lo que corresponde y ocultar el otro bloque.
    // Compartidos se lee como en Inicio (de quién es cada cosa importa); Guardados separa fotos y textos.
    const media = tab === 'texts' || tab === 'reposts' ? [] : items.filter((p) => p.kind !== 'text');
    const texts = tab === 'posts' ? [] : tab === 'reposts' ? items : items.filter((p) => p.kind === 'text');
    grid.replaceChildren(...media.map(thumb));
    backfillThumbs(media);
    grid.hidden = media.length === 0;
    textRow.replaceChildren(...texts.map((p) => postCard(p, { onGone: () => load(false) }).el));
    textRow.hidden = texts.length === 0;
    moreBtn.hidden = next == null;
    empty.hidden = items.length > 0;
    if (!items.length) {
      const [ic, title, sub] = {
        posts: ['image', self ? 'Aún no has publicado' : 'Sin publicaciones', self ? 'Tus fotos y vídeos aparecerán aquí.' : 'Cuando publique algo, lo verás aquí.'],
        texts: ['text', self ? 'Aún no has escrito nada' : 'Sin textos', self ? 'Comparte una idea o algo que te haya pasado.' : 'Cuando escriba algo, lo verás aquí.'],
        reposts: ['repost', self ? 'Aún no has compartido nada' : 'Nada compartido', self ? 'Toca las dos flechas de una publicación para enseñarla aquí.' : 'Lo que comparta de otras personas saldrá aquí.'],
        saved: ['bookmark', 'Aún no has guardado nada', 'Toca el marcador de una publicación para tenerla aquí. Solo lo ves tú.'],
      }[tab];
      // Como Instagram: el icono va en un círculo de borde fino y la acción es un enlace de texto, no un botón grande.
      empty.replaceChildren(h('span', { class: 'pempty-ic', 'aria-hidden': 'true' }, icon(ic, 26)), h('b', null, title), h('span', null, sub),
        self && (tab === 'posts' || tab === 'texts') ? h('a', { class: 'pempty-cta', href: '#/crear' }, 'Publicar ahora') : null);
    }
  }
  paintTabs();
  new MutationObserver(paintTabs).observe(awards, { childList: true, subtree: true }); // los logros llegan después
  load(false);
  return box;
}

// ---------- seguidores / seguidos ----------
/** Seguidores y siguiendo de alguien: dos pestañas, buscador y, en los tuyos, «Quitar». */
export async function peopleView(root, username, kind) {
  const self = username === store.me.username;
  const followers = kind === 'seguidores';
  root.append(h('header', { class: 'top has-back' }, h('a', { class: 'icon-btn', href: `#/u/${enc(username)}`, 'aria-label': 'Volver al perfil' }, icon('back')), h('h1', null, username)),
    h('div', { class: 'txt-tabs', role: 'tablist' }, ...[['seguidores', 'Seguidores'], ['siguiendo', 'Siguiendo']].map(([id, label]) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(id === kind), onClick: () => location.replace(`#/u/${enc(username)}/${id}`) }, label))));
  const list = h('div', { class: 'list' });
  const more = h('button', { class: 'btn soft', type: 'button', hidden: true, style: { margin: '8px auto 24px', display: 'block' } }, 'Ver más');
  const none = h('div', { class: 'list-note', hidden: true }, h('b', null, 'Nadie con ese nombre'));
  const q = h('input', { type: 'search', placeholder: 'Buscar', 'aria-label': `Buscar en ${followers ? 'seguidores' : 'siguiendo'}`, autocomplete: 'off', onInput: () => filter() });
  const search = h('div', { class: 'chats-search-wrap', hidden: true }, h('div', { class: 'search-field' }, icon('search', 18), q));
  root.append(search, list, none, more);
  const filter = () => {
    const key = foldText(q.value.trim());
    let some = false;
    for (const r of list.children) { r.hidden = !foldText(r.textContent).includes(key); some ||= !r.hidden; }
    none.hidden = some;
  };
  const empty = () => list.replaceChildren(h('div', { class: 'empty' }, emptyArt('group'), h('h2', null, followers ? 'Aún no hay seguidores' : self ? 'Aún no sigues a nadie' : 'Aún no sigue a nadie'), h('p', null, 'Cuando haya personas, aparecerán aquí.')));

  const rowOf = (u) => {
    const paint = () => { btn.textContent = u.iFollow ? 'Siguiendo' : 'Seguir'; btn.classList.toggle('on', !!u.iFollow); };
    const btn = h('button', { class: 'follow-chip', type: 'button', onClick: async (e) => {
      e.preventDefault();
      btn.disabled = true;
      try {
        u.iFollow = (await api('POST', `/api/follow/${enc(u.username)}`, { on: !u.iFollow })).following;
        paint();
      } catch (err) { toast(err.message, true); } finally { btn.disabled = false; }
    } });
    paint();
    const drop = self && followers && h('button', { class: 'icon-btn', type: 'button', 'aria-label': `Quitar a ${u.name} de tus seguidores`, onClick: (e) => {
      e.preventDefault();
      confirmSheet(root, { title: '¿Quitar seguidor?', text: `${u.name} dejará de seguirte. No recibirá ningún aviso y podrá volver a seguirte.`, action: 'Quitar', onYes: async () => {
        await api('DELETE', `/api/followers/${enc(u.username)}`);
        el.remove();
        if (!list.children.length) { search.hidden = true; empty(); }
      } });
    } }, icon('close', 20));
    const el = h('a', { class: 'row', href: `#/u/${enc(u.username)}` }, avatar(u, { size: 52 }), h('div', { class: 'body' }, h('div', { class: 'name with-marks' }, ...nameWithMarks(u.name, u)), h('div', { class: 'sub' }, `@${u.username}`)), u.iFollow !== null && btn, drop);
    return el;
  };
  let next = 0;
  const load = async () => {
    more.disabled = true;
    try {
      const d = await api('GET', `/api/users/${enc(username)}/${followers ? 'followers' : 'following'}?offset=${next}`);
      next = d.next;
      list.append(...d.people.map(rowOf));
      more.hidden = next == null;
      search.hidden = list.children.length < 8;
      if (!list.children.length) empty();
      else if (q.value) filter();
    } catch (e) {
      if (!list.children.length) list.append(h('div', { class: 'empty' }, h('h2', null, 'No se pudo cargar'), h('p', null, e.message)));
      else toast(e.message, true);
    } finally { more.disabled = false; }
  };
  more.addEventListener('click', load);
  await load();
}

// ---------- publicación compartida dentro de un chat ----------
const shareCache = new Map();
export function sharedPostEl(body) {
  const m = SHARE_RE.exec(body ?? '');
  if (!m) return null;
  const id = m[1];
  const el = h('a', { class: 'sharecard', href: `#/post/${id}`, 'aria-label': 'Publicación compartida' }, h('span', { class: 'sc-thumb' }), h('span', { class: 'sc-body' }, h('b', null, 'Publicación'), h('small', null, 'Cargando…')));
  if (!shareCache.has(id)) shareCache.set(id, api('GET', `/api/posts/${id}`).then((d) => d.post).catch(() => null));
  shareCache.get(id).then((p) => {
    if (!p) { el.classList.add('gone'); el.removeAttribute('href'); el.replaceChildren(h('span', { class: 'sc-body' }, h('b', null, 'Publicación'), h('small', null, 'Ya no está disponible'))); return; }
    if (p.kind === 'text') { el.replaceChildren(h('span', { class: 'sc-thumb txt' }, icon('chat', 20)), h('span', { class: 'sc-body' }, h('b', null, p.user.name), h('small', null, p.caption))); return; }
    const thumbEl = p.kind === 'video' ? h('video', { src: `${p.media}#t=0.1`, preload: 'metadata', muted: true, playsinline: true, tabindex: '-1' }) : h('img', { src: p.kind === 'image' ? `${p.media}?thumb=1&v=${p.thumbV ?? 0}` : p.media, alt: '', loading: 'lazy', decoding: 'async' });
    if (p.kind === 'video') thumbEl.muted = true;
    el.replaceChildren(h('span', { class: 'sc-thumb' }, thumbEl, p.kind === 'video' ? h('span', { class: 'gbadge2' }, icon('play', 14)) : null), h('span', { class: 'sc-body' }, h('b', null, p.user.name), h('small', null, p.caption || (p.kind === 'video' ? 'Vídeo' : 'Foto'))));
  });
  return el;
}

// ---------- avisos ----------
/** Un aviso como mucho cada 10 s por tipo, para no inundar la pantalla si llegan muchos seguidos. */
function throttledToast(message) {
  let last = 0;
  return (ev) => {
    if (Date.now() - last <= 10000) return;
    last = Date.now();
    toast(message(ev));
  };
}
bus.on('follow', (ev) => toast(`${ev.from.name} empezó a seguirte`));
// 24-dic: "visitas al perfil" ya guardaba la visita (server/app.ts, profile_visits), pero nunca
// generaba ningún aviso — pedido otra vez por la persona ("más cosas... como visitas, seguidores").
// Solo llega este evento la primera vez que cada quien visita tu perfil (ver notify() en el
// servidor), así que no hay riesgo de empalagar con un aviso por cada visita repetida.
bus.on('visit', (ev) => toast(`${ev.from.name} visitó tu perfil`));
bus.on('postcomment', (ev) => toast(ev.reply ? `${ev.from.name} respondió a tu comentario` : `${ev.from.name} comentó tu publicación`));
bus.on('postlike', throttledToast((ev) => `A ${ev.from.name} le gustó tu publicación`));
bus.on('postreact', throttledToast((ev) => `${ev.from.name} reaccionó a tu publicación con un sticker`));
// 24-dic: ya existía el `push`, pero el cliente nunca lo reconocía (ver core.js) — sin aviso al
// momento, y tampoco quedaba guardado en Actividad (ver notify() en server/app.ts).
bus.on('postrepost', throttledToast((ev) => `${ev.from.name} compartió tu publicación`));
// 24-dic, mismo hueco encontrado al arreglar lo de arriba: estos tres `push` tampoco los reconocía
// el cliente — @mención en el pie de foto, @mención dentro de un comentario, y ser etiquetado en
// una publicación (esta última ni siquiera tenía un aviso durable en Actividad hasta hoy).
bus.on('postmention', (ev) => toast(`${ev.from.name} te mencionó en su publicación`));
bus.on('commentmention', (ev) => toast(`${ev.from.name} te mencionó en un comentario`));
bus.on('posttag', throttledToast((ev) => `${ev.from.name} te etiquetó en una publicación`));
