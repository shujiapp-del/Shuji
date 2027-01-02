// Inicio: publicaciones de foto y vídeo a pantalla completa, me gusta, comentarios, seguir, compartir y crear.
// Es nuestro propio estilo: dos pestañas (Para ti / Siguiendo), audiencias con «mejores amigos» y el número de me gusta es opcional.
import { skelGrid, skelPosts } from './skeleton.js';
import { pinchPeek } from './zoom.js';
import { api, bus, getDecor, putWithProgress, store, wantsNotice, gone } from './core.js';
import { avatar, emptyArt, foldText, h, icon, nameWithMarks, officialMark, shortTime, toast } from './dom.js';
import { confirmSheet, openSheet } from './sheet.js';
import { openCropper } from './cropper.js';
import { openOverlayEditor } from './overlay-editor.js';
import { richText, stickerButton, stickerEl, stickerOf } from './decor.js';
import { customStickerEl, customToken, openStickerMaker, stickerBody, stickerImg } from './mystickers.js';
import { openReport } from './safety.js';
import { grew } from './msg-motion.js';
import { lastAudience } from './story-audience.js';
import { takeSharedForPost } from './share-in.js';
import { openSendTo, personRow } from './send-to.js';
import { optGroup, optRow, optSwitch, pageHead, pageSheet, pickOne } from './options.js';
import { openExternal } from './external-link.js';
import { tagRows } from './people-pick.js';
import { pollEditor, postPollEl, quotedEl } from './post-extras.js';
import { clearLeaveGuard, leaveGuard } from './leave-guard.js';
import { dropPostDraft, openPostDrafts, postDrafts, savePostDraft } from './post-drafts.js';
import { homeRail, openPop } from './desktop.js';
import { onlyClip } from './video-clip.js';
import { coverOf, openTrim } from './video-trim.js';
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

/** 2-ene: respuesta al toque, como Instagram: el icono da un pequeño salto solo cuando lo pulsas tú (no al pintar
 *  una publicación ya guardada o con tu reacción). El CSS (.just) respeta «reducir movimiento». */
const pop = (btn) => { btn.classList.remove('just'); void btn.offsetWidth; btn.classList.add('just'); setTimeout(() => btn.classList.remove('just'), 450); };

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
function openShare(root, post) {
  const link = `${location.origin}/#/post/${post.id}`;
  const round = (ic, label, run) => h('button', { class: 'share-act', type: 'button', onClick: run }, h('i', null, icon(ic, 24)), label);
  const copyLink = async () => {
    try { await navigator.clipboard.writeText(link); toast('Enlace copiado'); close(); } catch { toast('No se pudo copiar. Mantén pulsado para copiar: ' + link, true); }
  };
  const toStory = async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      await api('POST', '/api/stories/share-post', { postId: post.id, audience: lastAudience() });
      toast('Compartido en tu historia');
      bus.emit('storiesreload');
      close();
    } catch (err) { toast(err.message, true); btn.disabled = false; }
  };
  const close = openSendTo(root, 'Enviar', `:post:${post.id}:`, {
    empty: 'Aún no tienes chats ni grupos. Puedes copiar el enlace y enviarlo donde quieras.',
    extra: () => h('div', { class: 'share-acts' },
      round('plus', 'Tu historia', toStory),
      round('link', 'Copiar enlace', copyLink),
      navigator.share && round('send', 'Otras apps', () => navigator.share({ url: link }).catch(() => {}))),
  });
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
  // 2-ene: como la lista de «Me gusta» de Instagram, se puede seguir desde aquí; el sticker va a la derecha del todo.
  const followChip = (u) => {
    if (u.iFollow == null) return null;
    const btn = h('button', { class: 'follow-chip', type: 'button' });
    const paint = () => { btn.textContent = u.iFollow ? 'Siguiendo' : 'Seguir'; btn.classList.toggle('on', !!u.iFollow); };
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      try { u.iFollow = (await api('POST', `/api/follow/${enc(u.username)}`, { on: !u.iFollow })).following; updateFollow(u.username, u.iFollow); paint(); }
      catch (e) { toast(e.message, true); } finally { btn.disabled = false; }
    });
    paint();
    return btn;
  };
  const rows = list.map((r) => personRow(avatar(r.user, { size: 40 }), r.user.name, `@${r.user.username}`, h('span', { class: 'react-trail' }, followChip(r.user), reactionIcon(r.sticker, catalog))));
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
    // 2-ene: doble toque en un comentario le da «me gusta», como en las publicaciones e Instagram (quitarlo, con el corazón).
    const onDouble = (e) => { if (pending || c.liked || e.target.closest('a, button')) return; like.click(); };
    return h('div', { class: `cmt${reply ? ' reply' : ''}${pending ? ' pending' : ''}`, 'data-id': String(c.id), onDblclick: onDouble },
      h('a', { href: `#/u/${enc(c.user?.username ?? '')}`, 'aria-label': `Perfil de ${c.user?.name ?? ''}`, onClick: () => close() }, avatar(c.user ?? { username: 'x', name: '?' }, { size: reply ? 28 : 34 })),
      h('div', { class: 'cbody' },
        h('div', { class: 'chead' }, h('b', null, c.user?.name ?? 'Cuenta eliminada'), c.byAuthor && h('span', { class: 'cauthor' }, 'Autor/a'), h('span', { class: 'ctime' }, pending ? 'Enviando…' : ago(c.at))),
        h('div', { class: `ctext${isSticker(c.body) ? ' stk' : ''}` }, isSticker(c.body) ? bodyEl(c.body) : richText(c.body, c.mentions)),
        !pending && h('div', { class: 'cacts' }, h('button', { type: 'button', onClick: () => startReply(c) }, 'Responder'), more)),
      like);
  }

  function paint() {
    sorter.hidden = items.length < 2;
const label = { top: 'Destacados', new: 'Recientes' };
    const pick = (id, text) => ({ ic: sort === id ? 'check' : id === 'top' ? 'heart' : 'clock', label: text, run: () => { sort = id; load(); } });
    sorter.replaceChildren(h('button', { class: 'cmt-order', type: 'button', 'aria-label': `Orden: ${label[sort]}. Cambiar`, onClick: () => actionSheet(root, 'Ordenar comentarios', [pick('top', 'Destacados primero'), pick('new', 'Los más recientes primero')]) }, label[sort], icon('down', 16)));
    if (!items.length) { list.replaceChildren(h('div', { class: 'cmt-empty' }, h('b', null, 'Aún no hay comentarios'), h('span', null, 'Escribe el primero.')), ...(hiddenCount ? [hiddenRow()] : [])); return; }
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
    if (hiddenCount) out.push(hiddenRow());
    list.replaceChildren(...out);
  }

  // Palabras ocultas (Ajustes → Privacidad): quien publica puede ver aparte lo que se ocultó y mostrarlo o borrarlo.
  let hiddenCount = 0;
  const hiddenRow = () => h('button', { class: 'cmt-hidden', type: 'button', onClick: openHidden }, icon('eyeoff', 20), h('span', null, hiddenCount === 1 ? '1 comentario oculto' : `${hiddenCount} comentarios ocultos`), 'Ver');
  async function openHidden() {
    let rows = [];
    try { rows = (await api('GET', `/api/posts/${post.id}/comments?hidden=1`)).comments; } catch (e) { return void toast(e.message, true); }
    const box = h('div', { class: 'cmt-hids' });
    const done = async (c, run, text) => {
      try { await run(); } catch (e) { return void toast(e.message, true); }
      toast(text);
      rows = rows.filter((x) => x !== c);
      fill();
      load();
      if (!rows.length) shut();
    };
    const fill = () => box.replaceChildren(...rows.map((c) => h('div', { class: 'cmt-hid' }, avatar(c.user, { size: 40 }),
      h('div', { class: 'body' }, h('b', null, c.user.name), h('p', null, c.body),
        h('div', { class: 'acts' }, h('button', { class: 'btn small soft', type: 'button', onClick: () => done(c, () => api('POST', `/api/comments/${c.id}/show`), 'Comentario a la vista') }, 'Mostrar'),
          h('button', { class: 'btn small soft danger-text', type: 'button', onClick: () => done(c, () => api('DELETE', `/api/comments/${c.id}`), 'Comentario eliminado') }, 'Eliminar'))))));
    fill();
    const shut = openSheet(root, 'Comentarios ocultos', h('div', null, h('p', { class: 'opts-note' }, 'Llevan alguna de tus palabras ocultas. Solo los ves tú.'), box));
  }

  async function load() {
    try {
      const d = await api('GET', `/api/posts/${post.id}/comments?sort=${sort}`);
      items = d.comments;
      hiddenCount = d.hidden ?? 0;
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
  // 2-ene: fila de emojis rápidos encima del campo, como en Instagram: un toque añade el emoji donde está el
  // cursor (no lo envía solo, para poder acompañarlo de texto). Con el teclado del móvil no hace falta buscarlos.
  const addEmoji = (e) => {
    const at = input.selectionStart ?? input.value.length;
    const end = input.selectionEnd ?? at;
    if (input.value.length - (end - at) + e.length > 300) return;
    input.value = input.value.slice(0, at) + e + input.value.slice(end);
    input.setSelectionRange(at + e.length, at + e.length);
    input.focus();
    sendBtn.disabled = false;
  };
  composer.append(h('div', { class: 'cmt-quick', role: 'group', 'aria-label': 'Emojis rápidos' },
    ...['❤️', '🙌', '🔥', '👏', '😢', '😍', '😮', '😂'].map((e) => h('button', { type: 'button', 'aria-label': `Añadir ${e}`, onPointerdown: (ev) => ev.preventDefault(), onClick: () => addEmoji(e) }, e))));
  composer.append(h('div', { class: 'cmt-row' }, avatar(store.me, { size: 34 }), h('div', { class: 'cmt-field' }, input, stickerButton(composer, (st) => send(st.custom ? `:cs:${st.token}:` : `:stk:${st.id}:`))), sendBtn));

  let close = () => {};
  if (page) {
    page.append(sorter, list);
    page.after(h('div', { class: 'pcbar' }, composer));
  } else close = openSheet(root, 'Comentarios', h('div', { class: 'cmts tall' }, sorter, list, composer));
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
export function postCard(post, { root = mount(), onGone = () => {}, onSeen = () => {}, onComments = null, onVideo = null } = {}) {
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
    media = h('video', { class: 'fmain', src: post.media, poster: post.cover, loop: true, playsinline: true, preload: post.cover ? 'none' : 'metadata', 'aria-label': post.caption || 'Vídeo' });
    media.muted = true;
    onlyClip(media, post.clip);
    // Recién publicado puede venir en un formato que este aparato no entiende: el servidor lo está convirtiendo. Se
    // vuelve a mirar unas cuantas veces hasta que esté listo.
    let tries = 0;
    media.addEventListener('error', () => {
      if (++tries > 6) return;
      setTimeout(async () => {
        if (!media.isConnected) return;
        const fresh = await api('GET', `/api/posts/${post.id}`).then((r) => r.post.media, () => null);
        if (fresh && fresh !== post.media) { post.media = fresh; media.src = fresh; } else if (fresh) media.load();
      }, 5000);
    });
  } else if (!isText && post.imageCount > 1) {
    // carrusel: varias fotos en la misma publicación, deslizable, con puntos como Instagram
    const slides = Array.from({ length: post.imageCount }, (_, i) =>
      h('img', { class: 'fslide', src: i === 0 ? post.media : `${post.media}?i=${i}`, alt: i === 0 ? (post.caption || `Foto de ${post.user.name}`) : `Foto ${i + 1} de ${post.imageCount}`, decoding: 'async', draggable: 'false', loading: i === 0 ? 'eager' : 'lazy' }));
    const track = h('div', { class: 'ftrack', tabindex: '0', role: 'group', 'aria-label': `${post.imageCount} fotos` }, ...slides);
    const dots = h('div', { class: 'fdots', 'aria-hidden': 'true' }, ...slides.map((_, i) => h('i', { class: i === 0 ? 'on' : '' })));
    const counter = h('span', { class: 'fcounter', 'aria-hidden': 'true' }, `1/${slides.length}`);
    // con ratón no se puede deslizar: dos flechas, que solo salen donde hay más fotos
    const step = (d) => track.scrollBy({ left: d * track.clientWidth, behavior: 'smooth' });
    const arrow = (d, label) => h('button', { class: `farrow ${d < 0 ? 'l' : 'r'}`, type: 'button', 'aria-label': label, hidden: d < 0, onClick: (e) => { e.stopPropagation(); step(d); } }, icon('back', 20));
    const [prevBtn, nextBtn] = [arrow(-1, 'Foto anterior'), arrow(1, 'Foto siguiente')];
    track.addEventListener('scroll', () => {
      const i = Math.round(track.scrollLeft / Math.max(1, track.clientWidth));
      prevBtn.hidden = i === 0;
      nextBtn.hidden = i === slides.length - 1;
      counter.textContent = `${i + 1}/${slides.length}`;
      dots.querySelectorAll('i').forEach((d, n) => d.classList.toggle('on', n === i));
    }, { passive: true });
    media = h('div', { class: 'fmain fcarousel' }, track, prevBtn, nextBtn, dots, counter);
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
  if (isVideo) media.addEventListener('timeupdate', () => { if (media.duration) bar.style.width = post.clip ? `${((media.currentTime * 1000 - post.clip.from) / (post.clip.to - post.clip.from)) * 100}%` : `${(media.currentTime / media.duration) * 100}%`; });

  // Un toque es «me gusta» (corazón rojo); mantener pulsado enseña más reacciones y los stickers.
  const reactSummary = h('button', { class: 'freact', type: 'button', hidden: true });
  // 2-ene: «Reaccionaron Noa Prieto y 4 más», como el «Le gusta a…» de Instagram: alguien que sigues, con su foto.
  const friendLine = h('button', { class: 'ffriend', type: 'button', hidden: true, onClick: () => openReactions(root, post, reactions, () => setReaction(null)) });
  const paintFriend = () => {
    const f = reactions.friend;
    friendLine.hidden = !f || !reactions.total;
    if (friendLine.hidden) return;
    const rest = reactions.total - 1;
    friendLine.replaceChildren(avatar(f, { size: 20 }), h('span', null, rest > 0 ? 'Reaccionaron ' : 'Reaccionó ', h('b', null, f.name), rest > 0 ? ' y ' : '', rest > 0 ? h('b', null, `${num(rest)} más`) : ''));
  };
  const paintReact = () => {
    paintFriend();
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
  // La misma publicación puede estar a la vez en otra pantalla conservada (Inicio y su página): se avisan los cambios.
  const self = {};
  const tell = (what) => bus.emit('postsync', { id: post.id, from: self, ...what });
  const offSync = bus.on('postsync', (ev) => {
    if (ev.id !== post.id || ev.from === self) return;
    if (ev.reactions) { reactions = ev.reactions; paintReact(); }
    if (ev.comments != null) showCount(ev.comments, false);
    if (ev.saved != null) { saved = ev.saved; paintSave(); }
    if (ev.reposted != null) { reposted = ev.reposted; nrep = ev.reposts; paintRepost(); }
  });
  async function setReaction(code) {
    const prev = reactions;
    reactions = { ...reactions, mine: code }; // apunte optimista; el total/top real llega del servidor
    paintReact();
    if (code != null) pop(reactBtn);
    try { reactions = (await api('POST', `/api/posts/${post.id}/react`, { sticker: code })).reactions; tell({ reactions }); }
    catch (e) { reactions = prev; toast(e.message, true); }
    paintReact();
  }

  // comentarios
  const comBtn = h('button', { class: `fbtn${post.commentsOn ? '' : ' off'}`, type: 'button', 'aria-label': post.commentsOn ? 'Ver comentarios' : 'Comentarios desactivados' }, icon('chat', 25), h('span', null, post.commentsOn && ncom > 0 ? num(ncom) : ''));
  const openCommentsNow = (focusId) => {
    if (!post.commentsOn) return toast('Los comentarios están desactivados en esta publicación');
    openComments(root, post, showCount, focusId);
  };
  const showCount = (n, own = true) => {
    if (typeof n !== 'number') return;
    if (own && n !== ncom) tell({ comments: n });
    ncom = n;
    comBtn.lastChild.textContent = n > 0 ? num(n) : '';
    if (post.commentsOn) comBtn.setAttribute('aria-label', n > 0 ? `Ver comentarios, ${n}` : 'Ver comentarios');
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
    if (on) pop(saveBtn);
    try { await api('POST', `/api/posts/${post.id}/save`, { on }); tell({ saved: on }); toast(on ? 'Guardado' : 'Quitado de guardados', false, on ? { label: 'Guardar en…', run: () => import('./saved-dirs.js').then((m) => m.openSaveTo(root, post)) } : null); } catch (e) { saved = !on; paintSave(); toast(e.message, true); }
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
    repostBtn.setAttribute('aria-label', reposted ? 'Dejar de compartirla' : 'Compartir con tus seguidores');
    repostBtn.replaceChildren(icon('repost', 22), nrep > 0 ? h('span', null, num(nrep)) : null);
  };
  const toggleRepost = async () => {
    const on = !reposted;
    reposted = on; nrep += on ? 1 : -1; paintRepost();
    try { const r = await api('POST', `/api/posts/${post.id}/repost`, { on }); reposted = r.post.reposted; nrep = r.post.reposts; tell({ reposted, reposts: nrep }); toast(on ? 'Compartida con tus seguidores' : 'Ya no la compartes'); }
    catch (e) { reposted = !on; nrep += on ? -1 : 1; toast(e.message, true); }
    paintRepost();
  };
  // Dos maneras de compartirla: tal cual, o con algo tuyo encima.
  repostBtn.addEventListener('click', () => {
    const ways = [{ ic: 'repost', label: reposted ? 'Dejar de compartirla' : 'Compartir con tus seguidores', run: toggleRepost }, { ic: 'edit', label: 'Citar', run: () => { location.hash = `#/crear/cita/${post.id}`; } }];
    if (matchMedia('(hover: hover) and (min-width: 768px)').matches) openPop(repostBtn, ways, { place: 'up' }); else actionSheet(root, 'Compartir', ways);
  });

  // ---- menú «más opciones» ----
  const patchPost = (fields) => api('PATCH', `/api/posts/${post.id}`, fields);
  /** Editar: texto, ubicación, personas y quién la ve, en una pantalla. El servidor decide si algo cambió de verdad. */
  const editPost = () => {
    const ta = h('textarea', { class: 'fnew-body', rows: '1', maxlength: isText ? '280' : '300', placeholder: isText ? 'Escribe algo' : 'Escribe un pie de foto', 'aria-label': 'Texto' });
    ta.value = post.caption ?? '';
    const grow = () => { ta.style.height = 'auto'; ta.style.height = `${ta.scrollHeight}px`; };
    ta.addEventListener('input', () => { grow(); check(); });
    const loc = h('input', { maxlength: '80', placeholder: 'Añadir', value: post.location ?? '', autocomplete: 'off' });
    const people = tagRows(root, post.taggedUsers);
    let audience = post.audience;
    const aud = optRow({ label: 'Quién la ve', value: () => AUD[audience], onClick: () => pickOne(root, 'Quién la ve', Object.entries(AUD).map(([id, label]) => ({ id, label })), audience, (id) => { audience = id; aud.paint(); }) });
    const error = h('p', { class: 'error', role: 'alert' });
    const save = h('button', { class: 'txt-btn go', type: 'button', onClick: async () => {
      error.textContent = '';
      save.disabled = true;
      try {
        const r = await patchPost({ caption: ta.value, location: loc.value, taggedUsernames: people.names(), audience });
        Object.assign(post, r.post);
        cap.replaceChildren(...[richText(post.caption, post.mentions)].flat());
        cap.hidden = !post.caption;
        paintEdited();
        toast('Publicación actualizada');
        close();
        onGone('refresh'); // la ubicación y quién la ve se pintan al construir la tarjeta
      } catch (err) { error.textContent = err.message; check(); }
    } }, 'Listo');
    const check = () => { save.disabled = isText && !ta.value.trim(); };
    const close = pageSheet(root, 'Editar publicación', save, h('div', { class: 'fnew fedit' }, post.kind === 'image' && h('img', { class: 'fedit-img', src: post.media, alt: '' }), ta,
      optGroup(h('label', { class: 'opt field' }, h('span', { class: 'lb' }, 'Ubicación'), loc), aud), optGroup(people.el), error));
    check();
    requestAnimationFrame(grow);
  };
  const openStats = async () => {
    try {
      const { stats } = await api('GET', `/api/posts/${post.id}/stats`);
      const row = (ic, label, n) => h('div', { class: 'opt' }, icon(ic, 24), h('span', { class: 'lb' }, label), h('span', { class: 'vl' }, num(n)));
      openSheet(root, 'Estadísticas', h('div', { class: 'opts-menu' }, optGroup(row('eye', 'Visitas', stats.views), row('heart', 'Me gusta', stats.reactions), row('chat', 'Comentarios', stats.comments), row('repost', 'Compartida', stats.reposts), row('bookmark', 'Guardada', stats.saves))));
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
  // 2-ene: «Copiar enlace» en el menú, como en Instagram; antes solo estaba dentro de «Enviar».
  const copyLink = { ic: 'link', label: 'Copiar enlace', run: async () => {
    const link = `${location.origin}/#/post/${post.id}`;
    try { await navigator.clipboard.writeText(link); toast('Enlace copiado'); } catch { toast('No se pudo copiar. Mantén pulsado para copiar: ' + link, true); }
  } };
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
    copyLink,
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
    post.coauthors?.some((u) => u.username === store.me.username) && { ic: 'group', label: 'Dejar de publicarla juntos', run: () => answer(false) },
    { ic: 'user', label: `Ver perfil de ${post.user.name}`, run: () => { location.hash = `#/u/${enc(post.user.username)}`; } },
    { ic: 'eyeoff', label: 'No me interesa', run: async () => {
      await api('POST', `/api/posts/${post.id}/not-interested`);
      toast('No verás más esta publicación');
      onGone(post);
    } },
    copyLink,
    // Dejar de seguir sin tener que ir al perfil (solo si se le sigue y la publicación es solo suya).
    following === true && !post.coauthors?.length && { ic: 'user-minus', label: `Dejar de seguir a ${post.user.name}`, run: async () => {
      await api('POST', `/api/follow/${enc(post.user.username)}`, { on: false });
      updateFollow(post.user.username, false);
      toast(`Ya no sigues a ${post.user.name}`);
    } },
    { ic: 'bell-off', label: `Silenciar a ${post.user.name}`, run: () => import('./quiet.js').then((m) => m.openQuiet(root, post.user, (n) => bus.emit('quiet', { username: post.user.username, posts: n.posts }))) },
    // 21-dic: igual que en comentarios, ahora pasa por el panel completo (motivo + detalle) en vez
    // de un solo clic sin contexto; si la publicación es de foto, el servidor guarda una copia de la
    // imagen como prueba en el momento de denunciar.
    { ic: 'flag', label: 'Denunciar publicación', danger: true, run: () => openReport(root, post.user, null, () => onGone(post), { kind: 'post', id: post.id }) },
  ];
  const moreBtn = h('button', { class: 'fmore', type: 'button', 'aria-label': 'Más opciones', onClick: () => actionSheet(root, 'Publicación', (post.mine ? ownerActions() : viewerActions()).filter(Boolean)) }, icon('more', 22));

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
  const paintFollow = () => { followChip.hidden = following !== false || !!post.coauthors?.length; }; // con dos nombres arriba no cabe, y no diría a quién

  // Con foto o vídeo, el pie va debajo de las acciones y empieza por el nombre de usuario en negrita.
  const capText = richText(post.caption ?? '', post.mentions);
  const cap = isText
    ? h('p', { class: 'ftext' }, capText)
    : (post.caption
        ? h('p', { class: 'fcap' }, h('b', { class: 'fcap-user' }, post.user.username), ' ', capText)
        : h('p', { class: 'fcap' }, capText));
  cap.hidden = !post.caption;
  cap.addEventListener('click', () => cap.classList.toggle('open'));
  // 2-ene: con el pie cortado a tres líneas no se sabía que había más. Como Instagram, «… más» al final en gris
  // (solo si de verdad se corta; se recalcula si cambia el ancho).
  if (!isText && post.caption) {
    const more = h('span', { class: 'fcap-more', 'aria-hidden': 'true', hidden: true }, '… más');
    cap.append(more);
    new ResizeObserver(() => { more.hidden = cap.classList.contains('open') || cap.scrollHeight <= cap.clientHeight + 1; }).observe(cap);
  }
  const editedTag = h('span', { class: 'fedited' }, 'Editado');
  editedTag.hidden = !post.edited;
  const paintEdited = () => { editedTag.hidden = !post.edited; };
  const info = h('div', { class: 'finfo' },
    post.mine && post.pinned ? h('div', { class: 'faud' }, icon('pin', 13), 'Fijada en tu perfil') : null,
    post.mine && post.audience !== 'everyone' ? h('div', { class: 'faud' }, icon('lock', 13), AUD[post.audience]) : null,
    post.invited?.length ? h('div', { class: 'faud' }, icon('group', 13), `Esperando a que acepte ${post.invited.map((x) => `@${x}`).join(', ')}`) : null,
    post.mine && post.hidden ? h('div', { class: 'faud warn' }, 'Oculta por denuncias: solo la ves tú') : null,
    post.mine && post.archived ? h('div', { class: 'faud' }, icon('archive', 13), 'Archivada: solo tú la ves') : null);

  // toque: pausa el vídeo; doble toque: reacciona con el sticker principal (corazón), como el "me gusta" de siempre
  const DEFAULT_REACT = ':stk:heart:';
  const burstLayer = h('div', { class: 'fburstbox', 'aria-hidden': 'true' });
  let lastTap = 0;
  let tapTimer = null;
  // En un carrusel se escucha en la propia tira: una capa encima no dejaría deslizarla con el dedo.
  const carousel = !!media?.matches('.fcarousel');
  const tap = carousel ? media : h('div', { class: 'ftap' });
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
      if (onVideo) return onVideo(post);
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

  // Personas etiquetadas: en la foto, un botón en la esquina; en un texto, una línea.
  const openTagged = () => {
    const row = (u) => h('div', { class: 'ct-row' },
      h('a', { class: 'ct-item', href: `#/u/${enc(u.username)}`, onClick: () => close() }, avatar(u, { size: 48 }), h('span', { class: 'ct-t' }, h('b', { class: 'with-marks' }, ...nameWithMarks(u.name, u)), h('span', { class: 'ct-body' }, `@${u.username}`))),
      u.username === store.me.username && h('button', { class: 'btn soft small', type: 'button', onClick: async () => {
        try {
          await api('DELETE', `/api/posts/${post.id}/tag`);
          post.taggedUsers = post.taggedUsers.filter((x) => x.username !== u.username);
          close();
          if (post.taggedUsers.length) el.querySelector('.fwith span')?.replaceChildren(withText()); else el.querySelector('.ftagged, .fwith')?.remove();
          toast('Ya no apareces en esta publicación');
        } catch (err) { toast(err.message, true); }
      } }, 'Quitarme'));
    const close = openSheet(root, 'En esta publicación', h('div', { class: 'ct-list' }, ...post.taggedUsers.map(row)));
  };
  // Publicada entre varias personas: los dos nombres arriba; al tocar, quiénes son.
  const crew = [post.user, ...(post.coauthors ?? [])];
  const openCrew = () => {
    const close = openSheet(root, 'Publicado por', h('div', { class: 'ct-list' }, ...crew.map((u) => h('div', { class: 'ct-row' }, h('a', { class: 'ct-item', href: `#/u/${enc(u.username)}`, onClick: () => close() }, avatar(u, { size: 48 }), h('span', { class: 'ct-t' }, h('b', { class: 'with-marks' }, ...nameWithMarks(u.name, u)), h('span', { class: 'ct-body' }, `@${u.username}`)))))));
  };
  const who = crew.length > 1
    ? h('button', { class: 'fuser crew', type: 'button', onClick: openCrew }, h('span', { class: 'fcrew', 'aria-hidden': 'true' }, avatar(crew[0], { size: 30 }), avatar(crew[1], { size: 30 })), h('span', null, h('b', null, crew.length > 2 ? `${crew[0].name} y ${crew.length - 1} más` : `${crew[0].name} y ${crew[1].name}`), h('span', { class: 'fline' }, h('time', { class: 'ftime', datetime: new Date(post.at).toISOString() }, ago(post.at)))))
    : null;
  const answer = async (accept) => {
    try {
      const r = await api('POST', `/api/posts/${post.id}/collab`, { accept });
      toast(accept ? 'Ahora también es tuya: sale en tu perfil' : 'Ya no sale con tu nombre');
      if (r.post && el.isConnected) el.replaceWith(postCard(r.post, { onGone }).el); else onGone(post);
    } catch (err) { toast(err.message, true); }
  };
  const invite = post.invitedMe ? h('div', { class: 'finvite' }, h('p', null, h('b', null, post.user.name), ' te invita a publicarla juntos. Saldrá también en tu perfil.'), h('button', { class: 'btn soft small', type: 'button', onClick: () => answer(false) }, 'No'), h('button', { class: 'btn primary small', type: 'button', onClick: () => answer(true) }, 'Aceptar')) : null;
  const n = post.taggedUsers?.length ?? 0;
  const withText = () => `con ${post.taggedUsers[0].name}${post.taggedUsers.length > 1 ? ` y ${post.taggedUsers.length - 1} más` : ''}`;
  const taggedBtn = n > 0 && (isText
    ? h('button', { class: 'fwith', type: 'button', onClick: openTagged }, icon('user', 16), h('span', null, withText()))
    : h('button', { class: 'ftagged', type: 'button', 'aria-label': `Ver ${n === 1 ? 'a la persona etiquetada' : `a las ${n} personas etiquetadas`}`, onClick: (e) => { e.stopPropagation(); openTagged(); } }, icon('user', 18)));

  const el = h('article', { class: 'fpost', 'data-id': String(post.id), 'aria-label': `Publicación de ${post.user.name}` },
    repostBanner, invite,
    h('header', { class: 'fhead' }, ...(who ? [who] : [
      // el nombre tiene la primera línea entera para él; debajo, el @usuario y la hora como dos
      // piezas separadas por aire (sin la cadena "@usuario · hora")
      post.story && storyRing(avatar(post.user, { size: 40 }), post.user, post.story),
      h('a', { class: 'fuser', href: `#/u/${enc(post.user.username)}` }, !post.story && avatar(post.user, { size: 40 }), h('span', null, h('b', { class: 'with-marks' }, ...nameWithMarks(post.user.name, post.user)), h('span', { class: 'fline' }, h('small', null, `@${post.user.username}`), h('time', { class: 'ftime', datetime: new Date(post.at).toISOString() }, ago(post.at))), post.location ? h('span', { class: 'floc' }, icon('map-pin', 14), h('span', null, post.location)) : null))]),
      followChip, moreBtn),
    isText ? [cap, post.poll && postPollEl(post), post.quote && quotedEl(post.quote), taggedBtn, editedTag] : null,
    isText ? null : h('div', { class: 'fmediabox', style: { 'aspect-ratio': String(ratio) } }, media, !carousel && tap, burstLayer, paused, soundBtn, taggedBtn, isVideo ? h('div', { class: 'fbar', 'aria-hidden': 'true' }, bar) : null),
    factsRow,
    friendLine,
    isText ? null : [cap, post.poll && postPollEl(post), post.quote && quotedEl(post.quote), editedTag],
    allComments,
    info);
  // el panel de stickers se abre hacia arriba desde la fila de acciones: mientras esté abierto, la
  // tarjeta deja de recortar su contenido para que no se corte contra la esquina redondeada.
  new MutationObserver(() => el.classList.toggle('sticker-open', allStickers.getAttribute('aria-expanded') === 'true')).observe(allStickers, { attributes: true, attributeFilter: ['aria-expanded'] }
  );
  // Pellizcar una foto la acerca, como en Instagram; en un carrusel, la que se está viendo.
  const box = !isText && !isVideo && el.querySelector('.fmediabox');
  if (box) pinchPeek(box, () => { const b = box.getBoundingClientRect(); const cx = b.left + b.width / 2; return [...box.querySelectorAll('img:not(.fback)')].find((im) => { const r = im.getBoundingClientRect(); return r.left <= cx && r.right >= cx; }); });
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
    destroy() { offSync(); this.pause(); cards.delete(ctl); clearTimeout(tapTimer); },
  };
  cards.add(ctl);
  paintSave(); paintFollow(); paintSound(); paintReact(); paintRepost();
  return ctl;
}

// ---------- parte informativa: avisos de la cuenta oficial, aparte del muro ----------
export async function informationView(root) {
  const list = h('div');
  root.append(pageHead('Información', '#/inicio'), list);
  try {
    const { notices } = await api('GET', '/api/notices');
    if (!notices.length) return void list.replaceChildren(h('div', { class: 'empty' }, emptyArt('bell'), h('h2', null, 'Todavía no hay avisos'), h('p', null, 'Las novedades de Shuji aparecerán aquí.')));
    const shuji = { username: 'shuji', name: 'Shuji', official: true };
    list.replaceChildren(...notices.map((n) => h('article', { class: 'notice' },
      h('a', { href: '#/u/shuji', 'aria-label': 'Ver el perfil de Shuji' }, avatar(shuji, { size: 40 })),
      h('div', { class: 'body' },
        n.pinned && h('div', { class: 'pin' }, icon('pin', 14), 'Fijado'),
        h('div', { class: 'by' }, h('b', null, 'Shuji'), officialMark(shuji), h('time', null, shortTime(n.at))),
        h('h2', null, n.title),
        h('p', null, n.body),
        n.link && h('button', { class: 'link', type: 'button', onClick: () => openExternal(root, { url: n.link }) }, 'Abrir el enlace', icon('external', 16))))));
  } catch (err) {
    list.replaceChildren(h('div', { class: 'empty' }, emptyArt('info'), h('h2', null, 'No se pudo cargar'), h('p', null, err.message)));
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
  root.classList.add('feedv', 'home');
  const tabs = [['foryou', 'Para ti'], ['people', 'Siguiendo']];
  let tab = 'foryou';
  try { tab = sessionStorage.getItem('feedTab') === 'people' ? 'people' : 'foryou'; } catch {}
  let st = { items: [], next: null, loading: false, token: 0 };
  let current = null;
  const ctls = new Map();
  let seenTimer = null;

  const tabsEl = h('div', { class: 'feed-tabs', role: 'tablist', 'aria-label': 'Qué ver' });
  // Al volver a Inicio después de un rato, un aviso si alguien ha publicado; lo que se estaba viendo no se toca.
  const newer = h('button', { class: 'feed-new', type: 'button', hidden: true, onClick: () => { root.scrollTo({ top: 0, behavior: 'instant' }); reload(true); } }, icon('up', 18), 'Publicaciones nuevas');
  const pull = h('div', { class: 'pull', 'aria-hidden': 'true' }, h('i', { class: 'spin-ring' }));
  const feed = h('div', { class: 'feed' });
  const sentinel = h('div', { class: 'fsentinel', 'aria-hidden': 'true' });
  const bellLink = h('a', { class: 'icon-btn has-badge', href: '#/actividad', 'aria-label': 'Actividad' });
  const bell = bellBadge({ onCount: (shown, n) => bellLink.setAttribute('aria-label', n ? `Actividad, ${shown} sin leer` : 'Actividad') });
  bellLink.append(icon('bell'), bell.el);
  const memSlot = h('div');
  const stories = storiesRow();
  root.append(
    // Inicio lleva la marca, como el logo de Instagram arriba: es la portada de la app, no una pantalla más.
    h('header', { class: 'top' }, h('h1', { class: 'home-brand' }, h('img', { src: '/logo.svg', alt: '', width: '24', height: '24' }), h('span', null, 'Shuji')), h('div', { class: 'top-actions' },
      bellLink,
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Crear', onClick: () => openCreateMenu(root) }, icon('plus')))),
    stories.el,
    h('div', { class: 'feed-tabbar' }, tabsEl),
    memSlot,
    pull, h('div', { class: 'feed-new-at' }, newer), feed, sentinel);
  if (matchMedia('(min-width: 1160px)').matches) root.append(homeRail(root));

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

  // Tocar un vídeo lo abre a pantalla completa, y desde ahí se sigue con los demás.
  const watch = async (post) => {
    current?.pause();
    const { openVideos } = await import('./video-viewer.js');
    openVideos(st.items.filter((p) => p.kind === 'video'), post, tab);
  };
  // al silenciar a alguien desde aquí, lo suyo desaparece del inicio al momento
  const offQuiet = bus.on('quiet', ({ username, posts }) => { if (posts) for (const c of [...ctls.values()]) if (c.post.user.username === username || c.post.repostedBy?.username === username) remove(c.post.id); });
  const offVideos = bus.on('videosclosed', () => root.isConnected && current?.play());
  // 2-ene: al llegar al final, como Instagram, «Estás al día» en vez de un hueco sin más. En Siguiendo lleva a Para ti.
  function markEnd() {
    feed.querySelector(':scope > .feed-end')?.remove();
    if (st.next != null || !st.items.length) return;
    const people = tab === 'people';
    feed.append(h('div', { class: 'feed-end' },
      h('span', { class: 'feed-end-ic', 'aria-hidden': 'true' }, icon('check', 26)),
      h('b', null, 'Estás al día'),
      h('span', null, people ? 'Has visto todo lo nuevo de la gente que sigues.' : 'Has visto todo lo de ahora. Desliza hacia abajo desde arriba para buscar más.'),
      people && h('button', { class: 'text-btn', type: 'button', onClick: () => selectTab('foryou') }, 'Ver «Para ti»')));
  }
  function addCards(posts) {
    for (const p of posts) {
      const c = postCard(p, { root, onVideo: watch, onGone: (what) => { if (what === 'refresh') return reload(); remove(p.id); } });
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

  let looked = 0;
  async function lookForNewer() {
    if (document.hidden || !root.isConnected || !st.at || !newer.hidden || Date.now() - Math.max(looked, st.at) < 60_000) return;
    looked = Date.now();
    const { at, token } = st;
    const d = await api('GET', `/api/feed?tab=${tab}&seed=${Math.random().toString(36).slice(2)}`).catch(() => null);
    if (d && token === st.token) newer.hidden = !d.posts.some((p) => !p.mine && p.at > at && !st.items.some((x) => x.id === p.id));
  }

  /** `keep`: al refrescar, lo que se ve se queda hasta que llega lo nuevo. */
  async function reload(keep = false) {
    const token = ++st.token;
    const soft = keep === true && st.items.length > 0;
    if (!soft) clear();
    // una semilla nueva por cada recarga real (al entrar, cambiar de pestaña o deslizar para
    // refrescar): "Para ti" no repite siempre el mismo orden exacto entre publicaciones parecidas,
    // pero sí se mantiene estable mientras se sigue bajando con la misma semilla (ver seededJitter
    // en el servidor) — nada se repite ni se salta al paginar.
    const seed = Math.random().toString(36).slice(2);
    const before = st;
    if (soft) st.loading = true; else { st = { items: [], next: null, loading: true, token, seed }; feed.append(skelPosts()); }
    try {
      const d = await api('GET', `/api/feed?tab=${tab}&seed=${seed}`);
      if (token !== st.token) return;
      if (soft) { clear(); st = { items: [], next: null, token, seed }; }
      feed.replaceChildren();
      newer.hidden = true;
      st.items = d.posts; st.next = d.next; st.loading = false; st.at = Date.now();
      if (!d.posts.length) return showEmpty();
      addCards(d.posts);
      markEnd();
      // 2-ene: después de la segunda publicación de «Para ti», las sugerencias de gente a quien seguir (como Instagram).
      if (tab === 'foryou' && feed.children.length >= 2) import('./feed-suggest.js').then((m) => { if (token === st.token) feed.children[1]?.after(m.feedSuggestions({ onFollow: updateFollow })); }).catch(() => {});
    } catch (e) {
      if (token !== st.token) return;
      st.loading = false;
      if (soft) return void (st === before && toast(e.message, true));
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
      feed.querySelector(':scope > .feed-end')?.remove();
      addCards(fresh);
      markEnd();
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
      bus.emit('storiesreload');
      Promise.all([reload(true), new Promise((ok) => { setTimeout(ok, 500); })]).finally(() => { pull.classList.remove('spin', 'ready'); resetPull(); });
    } else resetPull();
    pulling = 0;
  };
  root.addEventListener('touchstart', onPullStart, { passive: true });
  root.addEventListener('touchmove', onPullMove, { passive: false });
  root.addEventListener('touchend', onPullEnd);

  const vis = () => { if (document.hidden) current?.pause(); else if (root.isConnected) { current?.play(); lookForNewer(); } };
  const offShown = bus.on('shown', ({ view }) => { if (view.contains(feed)) lookForNewer(); });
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
    offVideos();
    offQuiet();
    offShown();
    for (const c of ctls.values()) c.destroy();
    ctls.clear();
  };
}

/** Una sola publicación (al abrirla desde el perfil, un chat o un enlace). */
export async function postView(root, id, { focusCommentId = null } = {}) {
  root.classList.add('feedv');
  root.append(h('header', { class: 'top has-back' }, h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Volver', onClick: goBack }, icon('back')), h('h1', null, 'Publicación')));
  let post;
  const wait = skelPosts(1);
  root.append(wait);
  try {
    ({ post } = await api('GET', `/api/posts/${enc(id)}`));
    wait.remove();
  } catch (e) {
    wait.remove();
    if (!gone(e)) throw e;
    root.append(h('div', { class: 'empty feed-empty' }, h('h2', null, 'No está disponible'), h('p', null, e.status === 404 ? 'Esta publicación se eliminó o no puedes verla.' : e.message), h('a', { class: 'btn primary', href: '#/inicio' }, 'Ir al inicio')));
    return;
  }
  // Los comentarios se leen aquí mismo, debajo de la publicación; el icono lleva al campo de escribir.
  let focusField = () => {};
  const comments = h('section', { class: 'post-cmts', 'aria-label': 'Comentarios' });
  const c = postCard(post, { root, onGone: (what) => { if (what === 'refresh') return location.reload(); goBack(); }, onComments: () => focusField() });
  root.append(h('div', { class: 'feed single' }, c.el, comments));
  // En pantallas anchas el hueco alrededor de la foto lo rellena la propia foto, desenfocada.
  if (post.cover || post.media) c.el.querySelector('.fmediabox')?.prepend(h('img', { class: 'fback', src: post.cover || post.media, alt: '', 'aria-hidden': 'true', loading: 'lazy' }));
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
  // 2-ene: cabecera como la de Instagram: la foto de la publicación más reciente en un círculo, la etiqueta, cuántas
  // publicaciones hay y un botón para publicar con ella (abre Crear con «#etiqueta » ya escrito).
  const head = h('div', { class: 'tag-head', hidden: true });
  root.append(head);
  const paintHead = (label, total, posts) => {
    const pic = posts.find((p) => (p.kind === 'image' && p.media) || p.cover);
    head.replaceChildren(
      h('span', { class: 'tag-pic', 'aria-hidden': 'true' }, pic ? h('img', { src: pic.kind === 'image' ? `${pic.media}?thumb=1&v=${pic.thumbV ?? 0}` : pic.cover, alt: '' }) : '#'),
      h('div', { class: 'tag-info' }, h('b', null, `#${label}`), h('span', null, `${num(total)} ${plural(total, 'publicación', 'publicaciones')}`),
        h('a', { class: 'btn soft small tag-post', href: `#/crear/etiqueta/${enc(label)}` }, icon('plus', 16), 'Publicar')));
    head.hidden = false;
  };
  const list = h('div', { class: 'feed' });
  const more = h('button', { class: 'btn soft block', type: 'button', hidden: true }, 'Cargar más');
  root.append(h('div', { class: 'feed-list' }, list), more);
  const cards = [];
  let next = 0;
  const loadPage = async () => {
    const { posts, label, total, next: n } = await api('GET', `/api/hashtags/${enc(tag)}?offset=${next}`);
    if (next === 0) { title.textContent = `#${label}`; if (posts.length) paintHead(label, total ?? posts.length, posts); }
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

const VIDEO_MAX_BYTES = 100 * 1024 * 1024;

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

export function createPostView(root, quoteId = null, startText = '') {
  let media = null; // { kind: 'image'|'video', blob, url, w, h } — foto o vídeo, opcional (portada del carrusel si hay varias fotos)
  let extra = []; // { blob, url } — fotos extra del carrusel (solo tiene sentido si media.kind === 'image')
  let audience = 'everyone';
  let commentsOn = true;
  let hideReacts = false;
  let busy = false;
  let draftId = null; // el borrador que se está terminando, si se abrió uno
  let before = null; // cómo estaba al abrirlo: sin cambios no se pregunta nada al salir
  const TXT_MAX = 280;
  const CAP_MAX = 300;

  const publish = h('button', { class: 'txt-btn go', type: 'button', disabled: true }, 'Publicar');
  const error = h('p', { class: 'error', role: 'alert' });
  const text = h('textarea', { class: 'cr-text', rows: '2', placeholder: '¿Qué quieres contar?', 'aria-label': 'Texto de la publicación' });
  const count = h('span', { class: 'cr-count' });
  const file = h('input', { type: 'file', accept: 'image/*,video/mp4,video/quicktime,video/webm', multiple: true, hidden: true, 'aria-label': 'Elegir fotos o vídeo' });
  const camInput = h('input', { type: 'file', accept: 'video/*', capture: 'environment', hidden: true, 'aria-label': 'Grabar vídeo' });
  const extraInput = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true, 'aria-label': 'Añadir más fotos' });
  const people = tagRows(root);
  const together = tagRows(root, [], { ic: 'group', label: 'Publicar con alguien', max: 3 }); // al aceptar, también será suya
  const place = h('input', { maxlength: '80', placeholder: 'Añadir', autocomplete: 'off', 'aria-label': 'Ubicación' });
  const poll = pollEditor(() => { pollBtn.hidden = poll.on(); paintState(); });
  const pollBtn = h('button', { type: 'button', onClick: () => poll.open() }, icon('poll', 28), 'Encuesta');
  const quoteBox = h('div', { class: 'cr-quote', hidden: true });
  const pick = h('div', { class: 'cr-pick' },
    h('button', { type: 'button', onClick: () => file.click() }, icon('image', 28), 'Foto o vídeo'),
    h('button', { type: 'button', onClick: () => camInput.click() }, icon('video', 28), 'Grabar'), pollBtn);
  const preview = h('div', { class: 'cr-preview', hidden: true });
  const extraStrip = h('div', { class: 'cr-extra', hidden: true });

  const maxLen = () => (media ? CAP_MAX : TXT_MAX);
  const paintState = () => {
    const len = text.value.trim().length;
    // El contador solo aparece cuando queda poco: antes es ruido.
    count.textContent = text.value.length > maxLen() - 60 ? `${text.value.length}/${maxLen()}` : '';
    count.classList.toggle('over', text.value.length > maxLen());
    publish.disabled = busy || (!media && !len) || !poll.ok() || text.value.length > maxLen();
    // 2-ene: con foto o vídeo, el texto es un pie de foto (como Instagram); sin nada, la pregunta de siempre.
    if (!quoteId) text.placeholder = media ? 'Escribe un pie de foto…' : '¿Qué quieres contar?';
  };
  text.addEventListener('input', () => { error.textContent = ''; paintState(); autoGrow(); });
  function autoGrow() { text.style.height = 'auto'; text.style.height = Math.min(text.scrollHeight, 320) + 'px'; }

  // Las fotos: `media` es la primera (la portada) y `extra` las demás. `sel` es la que se ve en grande y se edita.
  let sel = 0;
  const shots = () => (media?.kind === 'image' ? [media, ...extra] : []);
  const setShots = (list) => {
    media = list[0] ? { ...list[0], kind: 'image' } : null;
    extra = list.slice(1);
    sel = Math.min(sel, Math.max(0, list.length - 1));
    paintPreview();
  };
  // Tira con todas las fotos: se toca una para verla y editarla, y al final un «+» para añadir más.
  const paintExtra = () => {
    const all = shots();
    const canAddMore = all.length > 0 && all.length < POST_IMAGES_MAX;
    extraStrip.hidden = !canAddMore && all.length < 2;
    extraStrip.replaceChildren(...[
      ...(all.length > 1 ? all.map((x, i) => h('button', { class: 'cr-thumb', type: 'button', 'aria-label': `Ver la foto ${i + 1} de ${all.length}`, 'aria-pressed': String(i === sel), onClick: () => { sel = i; paintPreview(); } }, h('img', { src: x.url, alt: '' }))) : []),
      canAddMore && h('button', { class: 'cr-thumb cr-thumb-add', type: 'button', 'aria-label': 'Añadir más fotos', onClick: () => extraInput.click() }, icon('plus', 24))].filter(Boolean));
  };

  const paintPreview = () => {
    preview.hidden = !media;
    pick.hidden = !!media;
    const all = shots();
    const shown = all[sel] ?? media;
    const remove = () => {
      if (media.kind === 'video') { URL.revokeObjectURL(media.url); media = null; extra = []; paintPreview(); } else setShots(all.filter((_, i) => i !== sel));
    };
    const first = () => { const x = all[sel]; const rest = all.filter((y) => y !== x); sel = 0; setShots([x, ...rest]); };
    if (media) preview.replaceChildren(...[
      media.kind === 'video' ? onlyClip(h('video', { src: media.url, muted: true, loop: true, playsinline: true, autoplay: true, 'aria-label': 'Vista previa de tu vídeo' }), media.clip) : h('img', { src: shown.url, alt: `Vista previa de la foto ${sel + 1}` }),
      h('div', { class: 'cr-over' }, h('button', { type: 'button', 'aria-label': media.kind === 'video' ? 'Quitar el vídeo' : 'Quitar la foto', onClick: remove }, icon('close', 18))),
      media.kind === 'video' && h('div', { class: 'cr-under' },
        h('button', { type: 'button', onClick: () => trimVideo('trim') }, icon('frame', 18), 'Recortar'),
        h('button', { type: 'button', onClick: () => trimVideo('cover') }, icon('image', 18), 'Portada')),
      media.kind === 'image' && h('div', { class: 'cr-under' },
        h('button', { type: 'button', onClick: cropPhoto }, icon('frame', 18), 'Recortar'),
        h('button', { type: 'button', onClick: editPhoto }, icon('edit', 18), 'Editar'),
        sel > 0 && h('button', { type: 'button', onClick: first }, 'Poner la primera')),
      all.length > 1 && h('span', { class: 'cr-num' }, `${sel + 1}/${all.length}`)].filter(Boolean));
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

  async function trimVideo(tab) {
    const mine = media;
    const r = await openTrim(mine.url, { clip: mine.clip, coverAt: mine.coverAt, tab });
    if (!r || media !== mine) return;
    Object.assign(mine, r);
    paintPreview();
  }

  /** Una foto elegida, lista para publicar: entera (o recortada por el centro si es muy alargada) y con un peso razonable. */
  async function readShot(f) {
    let bmp;
    try { bmp = await createImageBitmap(f); } catch { throw new Error('Una de las fotos no se puede abrir en este aparato. Prueba con JPG, PNG o WebP.'); }
    const ratio = Math.min(1.91, Math.max(0.8, bmp.width / bmp.height));
    const [cw, ch] = bmp.width / bmp.height > ratio ? [bmp.height * ratio, bmp.height] : [bmp.width, bmp.width / ratio];
    const c = document.createElement('canvas');
    c.width = Math.round(Math.min(1440, cw));
    c.height = Math.round(c.width / ratio);
    const x = c.getContext('2d');
    x.imageSmoothingQuality = 'high';
    x.fillStyle = '#fff'; // un PNG transparente no debe quedar negro
    x.fillRect(0, 0, c.width, c.height);
    x.drawImage(bmp, (bmp.width - cw) / 2, (bmp.height - ch) / 2, cw, ch, 0, 0, c.width, c.height);
    bmp.close();
    for (const q of [0.9, 0.82, 0.72, 0.6]) {
      const blob = await new Promise((ok) => { c.toBlob(ok, 'image/jpeg', q); });
      if (blob && blob.size <= 1_400_000) return { blob, url: URL.createObjectURL(blob), w: c.width, h: c.height, src: f };
    }
    throw new Error('Una de las fotos pesa demasiado');
  }
  /** Cambia la foto que se está viendo por otra versión suya (recortada o editada). */
  async function swapShot(blob, src) {
    const { width: w, height: h2 } = await createImageBitmap(blob);
    setShots(shots().map((x, i) => (i === sel ? { blob, url: URL.createObjectURL(blob), w, h: h2, src } : x)));
  }
  async function cropPhoto() {
    const x = shots()[sel];
    try {
      const blob = await openCropper(x.src ?? x.blob, { aspect: 'auto', title: 'Recortar', maxBytes: 1_400_000 });
      if (blob) await swapShot(blob, x.src);
    } catch (e) { toast(e.message, true); }
  }
  // el mismo editor de las historias: texto, stickers, dibujo y filtros
  async function editPhoto() {
    try {
      openOverlayEditor(await createImageBitmap(shots()[sel].blob), { title: 'Editar tu foto', doneLabel: 'Listo', imageMaxKb: 1400, onDone: (blob) => swapShot(blob) });
    } catch (e) { toast(e.message, true); }
  }

  /** Lo elegido en la galería: varias fotos de una vez, o un vídeo. */
  async function onPick(files) {
    error.textContent = '';
    try {
      const clip = files.find((f) => /^video\//.test(f.type));
      if (clip && !media) {
        if (files.length > 1) toast('Un vídeo va solo en su publicación');
        return void await pickVideo(clip);
      }
      const pics = files.filter((f) => /^image\//.test(f.type));
      if (!pics.length) throw new Error('Usa una foto (PNG, JPG o WebP) o un vídeo (MP4, MOV o WebM).');
      const room = POST_IMAGES_MAX - shots().length;
      if (pics.length > room) toast(`Caben hasta ${POST_IMAGES_MAX} fotos`);
      const had = shots().length;
      for (const f of pics.slice(0, room)) {
        const shot = await readShot(f);
        if (!root.isConnected) return;
        if (had) sel = had; // al añadir más, se enseña la primera de las nuevas
        setShots([...shots(), shot]);
      }
    } catch (e) { error.textContent = e.message; }
  }
  for (const input of [file, camInput, extraInput]) input.addEventListener('change', () => { const files = [...input.files]; input.value = ''; if (files.length) onPick(files); });

  let made = null; // la publicación ya creada, si se quedó a medias subiendo las fotos
  let extraDone = 0;
  publish.addEventListener('click', async () => {
    if (busy) return;
    busy = true; publish.disabled = true; error.textContent = '';
    if (media?.kind === 'image' && !media.w) { const b = await createImageBitmap(media.blob); media.w = b.width; media.h = b.height; b.close(); } // las de un borrador vienen sin medida
    const q = new URLSearchParams({ kind: media ? media.kind : 'text', caption: text.value.trim(), audience, location: place.value.trim(), tags: people.names().join(','), with: together.names().join(',') });
    const asked = poll.value();
    if (asked) { q.set('poll', JSON.stringify(asked.options)); q.set('polldays', String(asked.days)); }
    if (quoteId) q.set('quote', String(quoteId));
    if (media) { q.set('w', String(media.w)); q.set('h', String(media.h)); }
    if (media?.clip) { q.set('from', String(media.clip.from)); q.set('to', String(media.clip.to)); }
    if (!commentsOn) q.set('comments', 'off');
    if (hideReacts) q.set('hidereacts', '1');
    // Con varias fotos, una sola cuenta para todas. Si falla a medias, al reintentar sigue por la que faltaba.
    const total = extra.length + 1;
    const showUp = (i) => (p) => { publish.textContent = p === 1 && media?.kind === 'video' ? 'Preparando…' : `${Math.round(((i + p) / total) * 100)} %`; };
    try {
      if (!made) made = media ? await putWithProgress(`/api/posts?${q}`, media.blob, showUp(0)) : await api('PUT', `/api/posts?${q}`);
      const result = made;
      // fotos extra del carrusel: se suben una a una después, a la publicación ya creada
      for (; extraDone < extra.length; extraDone++) await putWithProgress(`/api/posts/${result.post.id}/images`, extra[extraDone].blob, showUp(extraDone + 1), 'POST');
      // miniatura de la cuadrícula: si falla, la publicación ya está hecha y la cuadrícula usa la foto
      if (media && media.kind === 'image') await uploadThumb(result.post.id, await makeThumb(media.blob)).catch(() => {});
      else if (media) await uploadThumb(result.post.id, await coverOf(media.url, media.coverAt ?? (media.clip?.from ?? 0) + 100)).catch(() => {});
      if (draftId) await dropPostDraft(draftId).catch(() => {});
      clearLeaveGuard();
      toast('Publicado');
      // Al perfil, donde queda la primera. Se reemplaza la pantalla: «atrás» no vuelve a un formulario ya enviado.
      location.replace('#/perfil');
    } catch (e) {
      error.textContent = made ? `${e.message} La publicación ya está hecha, pero ${total - 1 - extraDone === 1 ? 'falta una foto' : `faltan ${total - 1 - extraDone} fotos`}.` : e.message;
      busy = false; publish.textContent = made ? 'Reintentar' : 'Publicar'; paintState();
    }
  });

  // ---------- borradores: al salir con algo a medias se ofrece guardarlo ----------
  const snapshot = () => ({ text: text.value, place: place.value, people: people.list(), together: together.list(), poll: poll.value(), audience, commentsOn, hideReacts, media: media && { kind: media.kind, blob: media.blob, w: media.w, h: media.h, clip: media.clip, coverAt: media.coverAt }, extra: extra.map((x) => x.blob) });
  const same = (a, z) => a.text === z.text && a.place === z.place && a.media?.blob === z.media?.blob && a.audience === z.audience && JSON.stringify(a.poll ?? null) === JSON.stringify(z.poll ?? null) && a.extra.length === z.extra.length && a.extra.every((x, k) => x === z.extra[k]) && [a, z].map((x) => [...x.people, '', ...(x.together ?? [])].map((u) => u.username ?? '').join()).every((x, _, all) => x === all[0]);
  const restore = (d) => {
    draftId = d.id;
    text.value = d.text;
    place.value = d.place;
    people.set(d.people);
    together.set(d.together ?? []);
    poll.set(d.poll);
    ({ audience, commentsOn, hideReacts } = d);
    media = d.media && { ...d.media, url: URL.createObjectURL(d.media.blob) };
    extra = d.extra.map((blob) => ({ blob, url: URL.createObjectURL(blob) }));
    sel = 0;
    before = snapshot();
    audRow.paint();
    moreRow.paint();
    paintPreview();
    autoGrow();
  };
  const drafts = h('button', { class: 'cr-drafts', type: 'button', hidden: true, onClick: () => openPostDrafts(root, restore, paintDrafts) });
  const paintDrafts = (n) => { drafts.hidden = !n; drafts.textContent = `Borradores (${n})`; };
  postDrafts().then((list) => paintDrafts(list.length));
  leaveGuard.hash = location.hash;
  leaveGuard.dirty = () => !busy && (text.value.trim() || media || poll.value()?.options.length) && !(before && same(before, snapshot()));
  leaveGuard.ask = (leave) => {
    const line = (ic, label, run, danger) => h('button', { class: `opt${danger ? ' danger' : ''}`, type: 'button', onClick: run }, icon(ic, 24), h('span', { class: 'lb' }, label));
    const close = openSheet(root, '¿Guardar para luego?', h('div', { class: 'opts-menu' },
      optGroup(line('archive', draftId ? 'Guardar los cambios' : 'Guardar borrador', async () => {
        try { await savePostDraft({ id: draftId, ...snapshot() }); toast('Borrador guardado'); close(); leave(); } catch (err) { toast(err.message || 'No se pudo guardar en este aparato', true); }
      }), line('trash', draftId ? 'Descartar los cambios' : 'Descartar', () => { close(); leave(); }, true)),
      optGroup(line('edit', 'Seguir editando', () => close()))));
  };

  root.append(
    h('header', { class: 'edit-top' }, h('button', { class: 'txt-btn', type: 'button', onClick: () => (history.length > 1 ? history.back() : (location.hash = '#/inicio')) }, 'Cancelar'), h('h1', null, 'Nueva publicación'), publish),
    h('div', { class: 'cr-body' },
      file, camInput, extraInput,
      drafts,
      h('div', { class: 'cr-row' }, avatar(store.me, { size: 44 }), h('div', { class: 'cr-main' }, h('b', null, store.me.name), text, count)),
      quoteBox, preview, extraStrip, poll.el, pick, error,
      optGroup(people.el, together.el),
      optGroup(h('label', { class: 'opt field cr-place' }, icon('map-pin', 24), h('span', { class: 'lb' }, 'Ubicación'), place), audRow, moreRow)));
  paintPreview();
  paintState();
  if (quoteId) {
    text.placeholder = 'Añade algo';
    api('GET', `/api/posts/${quoteId}`).then(({ post }) => { quoteBox.replaceChildren(quotedEl(post, { link: false })); quoteBox.hidden = false; }).catch(() => { quoteId = null; toast('Esa publicación ya no está', true); });
  }
  const shared = takeSharedForPost();
  if (shared) {
    text.value = shared.text.slice(0, CAP_MAX);
    autoGrow();
    paintState();
    if (shared.files.length) onPick(shared.files);
  } else {
    // 2-ene: desde la página de una etiqueta, «Publicar» abre esto con «#etiqueta » ya escrito; sin cambios, salir no pregunta.
    if (startText) { text.value = startText.slice(0, TXT_MAX); autoGrow(); paintState(); before = snapshot(); }
    setTimeout(() => { text.focus(); text.setSelectionRange(text.value.length, text.value.length); }, 60);
  }
}

// ---------- perfil: números, seguir y cuadrícula ----------
// Las cifras de cada perfil ya visto: al volver salen al momento, en vez de un cero (o un «Seguir») que luego cambia.
const seenSocial = new Map();
bus.on('logout', () => seenSocial.clear());
export function profileSocial(user, self, onLoad = () => {}) {
  let s = seenSocial.get(user.username) ?? { unknown: true, followers: 0, following: 0, posts: 0, iFollow: null, followsMe: null, newFollowers7d: null, reachNext: null };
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
  const item = (n, label, href) => h(href ? 'a' : 'div', { class: 'soc', ...(href ? { href } : {}) }, h('b', null, s.unknown ? '–' : num(n)), h('span', null, label));
  const paint = () => {
    stats.replaceChildren(item(s.posts, plural(s.posts, 'publicación', 'publicaciones')), item(s.followers, plural(s.followers, 'seguidor', 'seguidores'),`#/u/${enc(user.username)}/seguidores`), item(s.following, 'siguiendo', `#/u/${enc(user.username)}/siguiendo`));
    newFollowersHint.hidden = !s.newFollowers7d;
    // 2-ene: como el «Tu panel» de Instagram (referencia que pasó la persona): una tarjeta fina con el resumen.
    if (s.newFollowers7d) newFollowersHint.replaceChildren(h('b', null, 'Tu panel'), h('span', null, h('i', { 'aria-hidden': 'true' }, '↗'), `${s.newFollowers7d} ${plural(s.newFollowers7d, 'seguidor nuevo', 'seguidores nuevos')} esta semana`));
    reachHint.hidden = !s.reachNext;
    if (s.reachNext) reachHint.textContent = `${plural(s.reachNext.missing, 'Te falta 1 seguidor', `Te faltan ${s.reachNext.missing} seguidores`)} para ${s.reachNext.tier ? 'tu próxima' : 'la'} insignia de alcance`;
    if (!self) {
      btn.className = `btn ${s.iFollow ? 'soft' : 'primary'}`;
      btn.textContent = s.iFollow ? 'Siguiendo' : s.followsMe ? 'Seguir también' : 'Seguir';
      btn.setAttribute('aria-pressed', String(!!s.iFollow));
      btn.style.visibility = s.unknown ? 'hidden' : '';
    }
  };
  btn.addEventListener('click', async () => {
    const on = !s.iFollow;
    btn.disabled = true;
    try {
      const r = await api('POST', `/api/follow/${enc(user.username)}`, { on });
      s = { ...s, iFollow: r.following, followers: r.followers };
      seenSocial.set(user.username, s);
      toast(on ? `Ahora sigues a ${user.name}` : `Dejaste de seguir a ${user.name}`);
      paint();
    } catch (e) { toast(e.message, true); } finally { btn.disabled = false; }
  });
  paint();
  api('GET', `/api/users/${enc(user.username)}/social`).then((d) => { s = d; seenSocial.set(user.username, d); paint(); onLoad(d); }).catch(() => { s = { ...s, unknown: !!s.unknown }; if (!self) btn.style.visibility = ''; });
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
  // Los vídeos, de dos en dos: hay que abrirlos para sacar el fotograma.
  for (const p of list.filter((x) => x.mine && x.kind === 'video' && !x.cover && !thumbBackfill.has(x.id)).slice(0, 2)) {
    thumbBackfill.add(p.id);
    coverOf(p.media, (p.clip?.from ?? 0) + 100).then((b) => uploadThumb(p.id, b)).catch(() => {});
  }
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

/** Miniatura de una publicación para una cuadrícula (perfil, Buscar). */
export function thumb(p) {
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
  const media = isVideo && p.cover ? h('img', { src: p.cover, alt: p.caption || 'Vídeo', loading: 'lazy', decoding: 'async' }) : isVideo
    ? h('video', { src: `${p.media}#t=0.1`, preload: 'metadata', muted: true, playsinline: true, tabindex: '-1', 'aria-hidden': 'true' })
    : h('img', { src: p.kind === 'image' ? `${p.media}?thumb=1&v=${p.thumbV ?? 0}` : p.media, alt: p.caption || 'Publicación', loading: 'lazy', decoding: 'async' });
  if (isVideo) media.muted = true;
  return h('a', { class: 'gitem', href: `#/post/${p.id}`, 'aria-label': p.caption ? `Publicación: ${p.caption}` : 'Publicación' }, media, badge);
}


/** `awards`: bloque de logros. Va en su propia pestaña, para que lo primero sean las publicaciones. */
export function postsSection(user, self, awards) {
  let tab = self && location.hash === '#/perfil/guardado' ? 'saved' : self && location.hash === '#/perfil/logros' ? 'awards' : 'posts';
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
  // 2-ene: colecciones de Guardados (solo en el perfil propio): «Todo», «Sin carpeta» y cada carpeta.
  let savedDir = 'all';
  const dirsSlot = h('div', { class: 'savedirs-wrap', hidden: true });
  let dirsCtl = null;
  const showDirs = async () => {
    dirsSlot.hidden = tab !== 'saved';
    if (tab !== 'saved' || dirsCtl) return;
    const { savedDirs } = await import('./saved-dirs.js');
    dirsCtl = savedDirs(document.querySelector('.view') ?? document.body, (id) => { savedDir = id; load(false); });
    dirsSlot.append(dirsCtl.el);
    dirsCtl.el.hidden = false;
    dirsCtl.refresh();
  };
  box.append(tabsEl, dirsSlot, grid, textRow, awards, empty, moreBtn);

  // 24-dic, pedido directo tras seguir viendo fotos y texto en la misma pantalla: "para no ligar
  // cosas se pueden hacer pestañas especiales para cada cosa" / "que queden bien con todo lo que
  // haiga en esa pestaña". Antes "Publicaciones" ya mezclaba cuadrícula + lista de texto, una
  // debajo de otra, en la misma pestaña — ahora cada pestaña pinta solo un tipo de contenido,
  // nunca dos a la vez: "Publicaciones" (fotos/vídeos), "Textos" (solo texto) y, solo en el propio
  // perfil, "Guardados" (lo guardado, que sigue siendo una bolsa mixta — es otro ORIGEN de
  // contenido, no un tipo, así que no aplica el mismo filtro). Las dos primeras pestañas existen
  // para cualquier perfil, no solo el propio, para que se pueda ver el texto de otra persona sin
  // que sus fotos lo tapen.
  let has = {}; // qué pestañas opcionales tienen algo: { video, tagged }
  // Solo las pestañas que tienen algo: siete iconos en fila no los distingue nadie. Guardados siempre, porque es donde se buscan.
  const won = () => !!awards.querySelector('.ach-g, .showcase-it, .gaward, .grole, .aw-item, .aw-streak');
  const tabDefs = () => [['posts', 'Fotos y vídeos', 'grid', true], ['videos', 'Vídeos', 'video', has.video], ['texts', 'Textos', 'text', has.text], ['reposts', 'Compartidos', 'repost', has.reposts],
    ['tagged', 'Donde aparece', 'user', has.tagged], ['saved', 'Guardados', 'bookmark', self], ['awards', 'Logros', 'award', won()]].filter(([id, , , show]) => show || id === tab);
  const paintTabs = () => tabsEl.replaceChildren(...tabDefs().map(([id, label, ic]) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(tab === id), 'aria-label': label, onClick: () => { tab = id; paintTabs(); load(false); } }, icon(ic, 24))));
  new MutationObserver(() => { if (won() !== !!tabsEl.querySelector('[aria-label="Logros"]')) paintTabs(); }).observe(awards, { childList: true, subtree: true });
  async function load(more) {
    awards.hidden = tab !== 'awards';
    if (self) showDirs();
    if (tab === 'awards') {
      for (const el of [grid, textRow, empty, moreBtn]) el.hidden = true;
      // Al entrar directamente aquí todavía no se sabe qué otras pestañas hay.
      if (!loaded) api('GET', `/api/users/${enc(user.username)}/posts?kind=media`).then((d) => { if (d.has) { has = d.has; paintTabs(); } }).catch(() => {});
      return;
    }
    const asked = tab;
    // Si tarda, la forma de lo que va a salir; si falla, por qué y un botón para volver a intentarlo.
    let sk = null;
    const wait = more ? 0 : setTimeout(() => { for (const el of [grid, textRow, empty, moreBtn]) el.hidden = true; sk = tab === 'texts' || tab === 'reposts' ? skelPosts() : skelGrid(); tabsEl.after(sk); }, 140);
    const stop = () => { clearTimeout(wait); sk?.remove(); };
    try {
      // `kind=media`/`kind=text` filtra en el servidor ANTES de paginar (nuevo, `server/posts.ts`)
      // para que "Ver más" en Textos no gaste páginas enteras trayendo solo fotos descartadas.
      if (!more && !Object.keys(has).length && tab === 'saved') api('GET', `/api/users/${enc(user.username)}/posts?kind=media`).then((x) => { if (x.has) { has = x.has; paintTabs(); } }).catch(() => {}); // al entrar aquí directamente no se sabe qué otras pestañas hay
      const kindParam = { reposts: 'kind=reposts', texts: 'kind=text', posts: 'kind=media', videos: 'kind=video', tagged: 'kind=tagged' }[tab] ?? '';
      const path = tab === 'saved'
        ? `/api/saved${savedDir === 'none' ? '' : `?collection=${savedDir}`}`
        : `/api/users/${enc(user.username)}/posts?${[kindParam, more && next != null ? `offset=${next}` : ''].filter(Boolean).join('&')}`;
      const d = await api('GET', path);
      stop();
      if (tab !== asked) return; // se cambió de pestaña mientras cargaba
      if (d.has && JSON.stringify(d.has) !== JSON.stringify(has)) { has = d.has; paintTabs(); }
      const first = !loaded;
      if (first && tab === 'posts' && !d.posts.length) {
        // Quien solo publica textos abre directamente en ellos, en vez de en una cuadrícula vacía.
        const t = await api('GET', `/api/users/${enc(user.username)}/posts?kind=text`).catch(() => null);
        if (tab === 'posts' && t?.posts?.length) { loaded = true; tab = 'texts'; paintTabs(); return load(false); }
      }
      items = more ? [...items, ...d.posts] : d.posts;
      next = d.next ?? null;
      loaded = true;
    } catch (e) {
      stop();
      if (tab !== asked) return;
      if (more) return void toast(e.message, true);
      for (const el of [grid, textRow, moreBtn]) el.hidden = true;
      empty.hidden = false;
      empty.replaceChildren(h('b', null, 'No se pudo cargar'), h('span', null, e.message), h('button', { class: 'pempty-cta', type: 'button', onClick: () => load(false) }, 'Reintentar'));
      return;
    }
    // "Guardados" sigue siendo una bolsa mixta (lo que la persona guardó, foto o texto) — ahí sí se
    // muestran ambos bloques, cada uno en el suyo, nunca entrelazados. En "Publicaciones"/"Textos"
    // el servidor ya filtró, así que solo queda pintar lo que corresponde y ocultar el otro bloque.
    // Compartidos se lee como en Inicio (de quién es cada cosa importa); Guardados separa fotos y textos.
    const media = tab === 'texts' || tab === 'reposts' ? [] : items.filter((p) => p.kind !== 'text');
    const texts = tab === 'posts' || tab === 'videos' ? [] : tab === 'reposts' ? items : items.filter((p) => p.kind === 'text');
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
        videos: ['video', 'Sin vídeos', ''],
        tagged: ['user', 'Nada por aquí', 'Aquí salen las publicaciones donde te etiquetan.'],
        saved: savedDir === 'all' ? ['bookmark', 'Aún no has guardado nada', 'Toca el marcador de una publicación para tenerla aquí. Solo lo ves tú.']
          : savedDir === 'none' ? ['bookmark', 'Todo está en carpetas', 'Aquí sale lo que guardas sin elegir colección.']
            : ['folder', 'Esta colección está vacía', 'Al guardar algo, toca «Guardar en…» y elígela.'],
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
  const tabsEl = h('div', { class: 'txt-tabs', role: 'tablist' }, ...[['seguidores', 'Seguidores'], ['siguiendo', 'Siguiendo']].map(([id, label]) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(id === kind), onClick: () => location.replace(`#/u/${enc(username)}/${id}`) }, label)));
  root.append(h('header', { class: 'top has-back' }, h('a', { class: 'icon-btn', href: `#/u/${enc(username)}`, 'aria-label': 'Volver al perfil' }, icon('back')), h('h1', null, username)),
    tabsEl);
  // 2-ene: como Instagram, las pestañas llevan la cifra («5 seguidores», «4 siguiendo»): al momento si ya se vio el perfil.
  const paintTabs = (d) => tabsEl.querySelectorAll('button').forEach((b, i) => { b.textContent = d && !d.unknown ? (i ? `${num(d.following)} siguiendo` : `${num(d.followers)} ${plural(d.followers, 'seguidor', 'seguidores')}`) : (i ? 'Siguiendo' : 'Seguidores'); });
  paintTabs(seenSocial.get(username));
  api('GET', `/api/users/${enc(username)}/social`).then((d) => { seenSocial.set(username, d); paintTabs(d); }).catch(() => {});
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
/** Una publicación compartida. `big`: como se ve en la conversación (quién, la foto y el texto); si no, una línea para listas. */
export function sharedPostEl(body, { big = false } = {}) {
  const m = SHARE_RE.exec(body ?? '');
  if (!m) return null;
  const id = m[1];
  const line = (title, text) => h('span', { class: 'sc-body' }, h('b', null, title), h('small', null, text));
  const el = h('a', { class: `sharecard${big ? ' big' : ''}`, href: `#/post/${id}`, 'aria-label': 'Publicación compartida' }, line('Publicación', 'Cargando…'));
  if (!shareCache.has(id)) shareCache.set(id, api('GET', `/api/posts/${id}`).then((d) => d.post).catch(() => null));
  shareCache.get(id).then((p) => {
    if (!p) { el.classList.add('gone'); el.classList.remove('big'); el.removeAttribute('href'); el.replaceChildren(line('Publicación', 'Ya no está disponible')); return; }
    const text = p.kind === 'text';
    const pic = text ? null : p.kind === 'video' ? (p.cover ? h('img', { src: p.cover, alt: '', loading: 'lazy' }) : h('video', { src: `${p.media}#t=0.1`, preload: 'metadata', muted: true, playsinline: true, tabindex: '-1' })) : h('img', { src: `${p.media}?thumb=1&v=${p.thumbV ?? 0}`, alt: '', loading: 'lazy', decoding: 'async' });
    if (p.kind === 'video') pic.muted = true;
    const badge = p.kind === 'video' ? h('span', { class: 'gbadge2' }, icon('play', 14)) : p.imageCount > 1 ? h('span', { class: 'gbadge2' }, icon('copy', 14)) : null;
    if (!big) { el.replaceChildren(h('span', { class: `sc-thumb${text ? ' txt' : ''}` }, pic ?? icon('chat', 20), badge), line(p.user.name, p.caption || (p.kind === 'video' ? 'Vídeo' : 'Foto'))); return; }
    el.setAttribute('aria-label', `Publicación de ${p.user.name}`);
    el.replaceChildren(...[
      h('span', { class: 'sc-who' }, avatar(p.user, { size: 28 }), h('b', null, p.user.username)),
      pic && h('span', { class: 'sc-pic', style: { 'aspect-ratio': String(p.w && p.h ? Math.min(1.6, Math.max(0.8, p.w / p.h)) : 1) } }, pic, badge),
      p.caption && h('span', { class: `sc-cap${text ? ' only' : ''}` }, p.caption),
    ].filter(Boolean));
    grew(el);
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
/** Aviso en pantalla de algo que ha pasado, si la persona no ha apagado esa clase. */
const onNotice = (ev, kind, say) => bus.on(ev, (e) => { if (wantsNotice(kind)) say(e); });
onNotice('follow', 'follows', (ev) => toast(`${ev.from.name} empezó a seguirte`));
// 24-dic: "visitas al perfil" ya guardaba la visita (server/app.ts, profile_visits), pero nunca
// generaba ningún aviso — pedido otra vez por la persona ("más cosas... como visitas, seguidores").
// Solo llega este evento la primera vez que cada quien visita tu perfil (ver notify() en el
// servidor), así que no hay riesgo de empalagar con un aviso por cada visita repetida.
onNotice('visit', 'visits', (ev) => toast(`${ev.from.name} visitó tu perfil`));
onNotice('postcomment', 'comments', (ev) => toast(ev.reply ? `${ev.from.name} respondió a tu comentario` : `${ev.from.name} comentó tu publicación`));
onNotice('postlike', 'reacts', throttledToast((ev) => `A ${ev.from.name} le gustó tu publicación`));
onNotice('postreact', 'reacts', throttledToast((ev) => `${ev.from.name} reaccionó a tu publicación con un sticker`));
// 24-dic: ya existía el `push`, pero el cliente nunca lo reconocía (ver core.js) — sin aviso al
// momento, y tampoco quedaba guardado en Actividad (ver notify() en server/app.ts).
onNotice('postrepost', 'shares', throttledToast((ev) => `${ev.from.name} compartió tu publicación`));
// 24-dic, mismo hueco encontrado al arreglar lo de arriba: estos tres `push` tampoco los reconocía
// el cliente — @mención en el pie de foto, @mención dentro de un comentario, y ser etiquetado en
// una publicación (esta última ni siquiera tenía un aviso durable en Actividad hasta hoy).
onNotice('postmention', 'mentions', (ev) => toast(`${ev.from.name} te mencionó en su publicación`));
onNotice('commentmention', 'mentions', (ev) => toast(`${ev.from.name} te mencionó en un comentario`));
onNotice('posttag', 'mentions', throttledToast((ev) => (ev.collab ? `${ev.from.name} te invita a publicar juntos. Míralo en Actividad` : `${ev.from.name} te etiquetó en una publicación`)));
