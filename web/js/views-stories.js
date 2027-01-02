// Historias de 24 horas: fila arriba de los chats, visor a pantalla completa y creador (texto con fondos, foto o vídeo).
import { onlyClip } from './video-clip.js';
import { api, bus, store, wantsNotice } from './core.js';
import { openReport } from './safety.js';
import { agoShort, avatar, emptyArt, foldText, h, icon, nameWithMarks, onHold, shortTime, toast } from './dom.js';
import { noteBubble } from './decor.js';
import { pushLayer } from './layers.js';
import { lastAudience } from './story-audience.js';
// La publicación compartida vive en views-feed.js, que pesa mucho: se carga solo cuando hace falta (26-dic).
function lazySharedPost(body) {
  const slot = h('div', { class: 'spost-slot' });
  import('./views-feed.js').then((m) => slot.replaceChildren(m.sharedPostEl(body, { big: true }) ?? ''));
  return slot;
}
import { grew } from './msg-motion.js';
import { openSendTo } from './send-to.js';
import { optGroup } from './options.js';
import { confirmSheet, openSheet } from './sheet.js';
import { videoBackdrop } from './video-backdrop.js';
import { openExternal } from './external-link.js';

// 2-ene: como en Instagram y como las publicaciones, «5 h» y no «Ayer» o «14:32»: una historia dura 24 h y lo que
// importa es cuánto hace. Lo más antiguo (destacadas, archivo) sigue con la fecha corta.
const storyAge = (ts) => (Date.now() - ts < 86_400_000 ? agoShort(ts) : shortTime(ts));

const SECONDS = { text: 6, image: 7, post: 8, video: 7 }; // el vídeo dura lo que dure (esto es solo si no carga)
/** Una historia en vídeo nunca se reproduce más de esto, aunque el archivo sea más largo (lo comprueba la app al subirlo). */
const VIDEO_MAX_SECS = 60;
/** Miniatura fija de un vídeo (su primer fotograma), para tarjetas, archivo y destacadas. */
export const videoThumb = (src) => { const v = h('video', { src: `${src}#t=0.1`, preload: 'metadata', playsinline: true, tabindex: '-1', 'aria-hidden': 'true' }); v.muted = true; return v; };
const mountPoint = () => document.getElementById('app') ?? document.body;

// ---------- historia compartida dentro de un chat: «:story:<id>:» en el cuerpo del mensaje ----------
export const STORY_SHARE_RE = /^:story:(\d{1,9}):$/;
const storyShareCache = new Map();
/** Una historia compartida: en la conversación, su imagen en vertical con quién la publicó; en listas, una línea. */
export function sharedStoryEl(body, { big = false } = {}) {
  const m = STORY_SHARE_RE.exec(body ?? '');
  if (!m) return null;
  const id = m[1];
  const line = (title, text) => h('span', { class: 'sc-body' }, h('b', null, title), h('small', null, text));
  const el = h('button', { class: `sharecard${big ? ' story' : ''}`, type: 'button', 'aria-label': 'Historia compartida' }, line('Historia', 'Cargando…'));
  if (!storyShareCache.has(id)) storyShareCache.set(id, api('GET', `/api/stories/${id}`).then(async ({ story }) => {
    // Una historia que comparte una publicación no tiene foto propia: enseña la de la publicación.
    if (story?.kind === 'post') story.post = await api('GET', `/api/posts/${story.sharedPostId}`).then((d) => d.post).catch(() => null);
    return story;
  }).catch(() => null));
  storyShareCache.get(id).then((s) => {
    if (!s || s.expired) { el.classList.add('gone'); el.classList.remove('story'); el.disabled = true; el.replaceChildren(line('Historia', 'Ya no está disponible')); return; }
    el.setAttribute('aria-label', `Ver la historia de ${s.user.name}`);
    el.onclick = () => openViewer([{ user: s.user, stories: [s] }], 0);
    const pic = s.kind === 'image' ? h('img', { src: `${s.image}?thumb=1`, alt: '', loading: 'lazy' }) : s.kind === 'video' ? videoThumb(s.video)
      : s.post?.kind === 'image' ? h('img', { src: `${s.post.media}?thumb=1&v=${s.post.thumbV ?? 0}`, alt: '', loading: 'lazy' }) : s.post?.kind === 'video' ? videoThumb(s.post.media) : null;
    if (big) {
      el.replaceChildren(...[
        pic ?? h('span', { class: `sc-bg sbg-${s.bg}` }, s.kind === 'post' && !s.post?.caption ? icon('repost', 28) : h('span', null, s.post?.caption ?? s.text)),
        (s.kind === 'video' || s.post?.kind === 'video') && h('span', { class: 'mplay', 'aria-hidden': 'true' }, icon('play', 22)),
        h('span', { class: 'sc-who' }, avatar(s.user, { size: 28 }), h('b', null, s.user.username)),
      ].filter(Boolean));
      grew(el);
      return;
    }
    el.replaceChildren(h('span', { class: `sc-thumb${pic ? '' : ' txt'}` }, pic ?? icon(s.kind === 'post' ? 'repost' : 'font', 20)), line(s.user.name, s.caption || s.text || { image: 'Foto', video: 'Vídeo', post: 'Publicación compartida' }[s.kind] || 'Historia'));
  });
  return el;
}

/** Encima de un mensaje que responde a una historia: de quién era y la historia, si aún se puede ver. */
export function storyReplyEl(ref, mine) {
  const label = h('span', { class: 'sr-label' }, mine ? 'Respondiste a su historia' : 'Respondió a tu historia');
  const card = ref.id ? sharedStoryEl(`:story:${ref.id}:`, { big: true }) : null;
  return h('div', { class: 'story-reply' }, label, card);
}

const openShareStory = (root, storyId) => openSendTo(root, 'Enviar', `:story:${storyId}:`, { empty: 'Aún no tienes chats ni grupos con quién compartirla.' });

// ---------------- fila de historias ----------------
// `withNotes` (solo en Chats): lleva también las notas, con setNotes().
export function storiesRow({ withNotes = false } = {}) {
  const el = h('div', { class: 'stories-row', role: 'group', 'aria-label': withNotes ? 'Historias y notas' : 'Historias' });
  let data = { mine: [], people: [] };
  let notes = { mine: null, notes: [] };

  // Cada persona sale una sola vez: su foto abre la historia y, si ha dejado una nota, va apoyada encima.
  const noteLink = (href, label, bubble) => h('a', { class: 'nlink', href, 'aria-label': label }, bubble);
  const chatOf = (u) => `#/chat/${encodeURIComponent(u.username)}`;
  const paint = () => {
    const mine = data.mine;
    // Lo tuyo es una sola pieza: la foto abre tu historia (o crea la primera), el «+» añade otra y el globo es tu nota.
    const me = h('div', { class: `sitem me${mine.length ? ' has' : ''}` },
      // Sin nota no hay globo vacío: crear una nota se hace desde Ajustes → Mi nota.
      withNotes && notes.mine && noteLink('#/perfil/nota', notes.mine.text ? `Tu nota: ${notes.mine.text}` : 'Tu nota', noteBubble(notes.mine, { compact: true })),
      h('button', { class: 'sopen', type: 'button', 'aria-label': mine.length ? 'Ver tu historia' : 'Crear una historia', onClick: () => (mine.length ? openViewer([{ user: store.me, stories: mine }], 0, reload) : openCreator(reload)) },
        h('span', { class: 'ring' }, avatar(store.me, { size: 60 })),
        h('small', null, 'Tu historia')),
      h('button', { class: 'plus', type: 'button', 'aria-label': 'Añadir a tu historia', onClick: () => openCreator(reload) }, icon('plus', 14)));
    const loud = data.people.filter((p) => !p.quiet);
    const said = new Map(notes.notes.map((n) => [n.user.username, n]));
    const bubbleOf = (n) => noteBubble(n.note, { compact: true, mention: n.mentionsMe });
    const others = data.people.map((p) => {
      const n = said.get(p.user.username);
      said.delete(p.user.username);
      return onHold(h('div', { class: `sitem${p.quiet ? ' quiet' : p.unseen ? ' unseen' : ''}${p.stories.some((x) => x.audience === 'close') ? ' close' : ''}` },
        withNotes && n && noteLink(chatOf(p.user), n.note?.text ? `Nota de ${p.user.name}: ${n.note.text}` : `Nota de ${p.user.name}`, bubbleOf(n)),
        h('button', { class: 'sopen', type: 'button', 'aria-label': `Historia de ${p.user.name}`, onClick: () => (p.quiet ? openViewer([p], 0, reload) : openViewer(loud, loud.indexOf(p), reload)) },
          h('span', { class: 'ring' }, avatar(p.user, { size: 60 })),
          h('small', null, p.user.name))), () => import('./quiet.js').then((m) => m.openQuiet(el.closest('.view') ?? document.body, p.user)));
    });
    // quien solo tiene nota, al final
    const only = [...said.values()].map((n) => h('a', { class: 'nitem', href: chatOf(n.user) }, bubbleOf(n), h('span', { class: 'av' }, avatar(n.user, { size: 60 })), h('small', null, n.mentionsMe ? 'Te mencionó' : n.user.name)));
    el.replaceChildren(me, ...others, ...only);
  };
  const reload = () => api('GET', '/api/stories').then((d) => { data = d; paint(); }).catch(() => {});
  paint();
  reload();
  const offs = [bus.on('shown', ({ view }) => { if (view.contains(el)) reload(); }), bus.on('reconnected', reload), bus.on('storiesreload', reload), bus.on('storyreact', (ev) => wantsNotice('reacts') && toast(`${ev.from.name} reaccionó ${ev.emoji} a tu historia`)), bus.on('storymention', (ev) => { if (wantsNotice('mentions')) toast(`${ev.from.name} te mencionó en su historia`); reload(); }), bus.on('storyrepost', (ev) => wantsNotice('shares') && toast(`${ev.from.name} compartió tu historia`)), bus.on('storyvote', (ev) => wantsNotice('reacts') && toast(`${ev.from.name} votó en tu encuesta`))];
  return { el, reload, setNotes: (d) => { notes = { mine: d?.mine ?? null, notes: d?.notes ?? [] }; paint(); }, destroy: () => offs.forEach((f) => f()) };
}

/** Foto de alguien con el aro de sus historias, como en la bandeja: al tocarla se abren.
 *  `state`: «new» (alguna sin ver), «seen» (vistas) o null (sin historias: devuelve la foto tal cual). */
export function storyRing(pic, user, state) {
  if (!state) return pic;
  const btn = h('button', { class: `story-ring ${state}`, type: 'button', 'aria-label': `Ver la historia de ${user.name}`, onClick: async (e) => {
    e.stopPropagation();
    btn.disabled = true;
    try {
      const { stories } = await api('GET', `/api/users/${encodeURIComponent(user.username)}/stories`);
      if (!stories.length) { toast('Esa historia ya no está disponible'); btn.replaceWith(pic); return; }
      openViewer([{ user, stories }], 0, () => {
        if (user.username === store.me.username || stories.some((s) => !s.seen)) return;
        for (const el of document.querySelectorAll(`.story-ring[data-u="${CSS.escape(user.username)}"]`)) el.classList.replace('new', 'seen');
        bus.emit('storiesreload');
      });
    } catch (err) { toast(err.message, true); } finally { btn.disabled = false; }
  } }, pic);
  btn.dataset.u = user.username;
  return btn;
}

// ---------------- visor ----------------
export function openViewer(groups, startGroup, onClose) {
  let g = startGroup;
  let i = 0;
  let timer = null;
  let elapsed = 0;
  let paused = false;
  const previous = document.activeElement;
  const layer = h('div', { class: 'sview', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Historia', tabindex: '-1' });
  const bars = h('div', { class: 'sbars' });
  const head = h('div', { class: 'shead' });
  const stage = h('div', { class: 'sstage' });
  const foot = h('div', { class: 'sfoot' });
  // En pantallas anchas, dos flechas a los lados (en el móvil se toca o se desliza).
  const side = (cls, label, run) => h('button', { class: `snav ${cls}`, type: 'button', 'aria-label': label, onClick: () => run() }, icon('back', 24));
  layer.append(stage, bars, head, foot, side('l', 'Historia anterior', () => prev()), side('r', 'Historia siguiente', () => next()));

  let player = null;
  let muted = false;
  const stopAudio = () => { player?.pause(); player = null; };
  // historia en vídeo: el elemento que se está reproduciendo; la barra de progreso sigue al vídeo real
  let vid = null;
  let vidFailed = false;
  let vidHeld = false; // si el vídeo está parado por mantener pulsado, una hoja abierta o escribir una respuesta
  const stopVideo = () => {
    if (!vid) return;
    vid.pause(); vid.removeAttribute('src'); vid.load(); // un <video> quitado de la página seguiría sonando
    vid = null;
  };
  const close = () => {
    free();
    stopAudio();
    stopVideo();
    clearInterval(timer);
    document.removeEventListener('keydown', onKey);
    layer.remove();
    previous?.focus?.();
    onClose?.();
  };
  const current = () => groups[g].stories[i];
  const owner = () => groups[g].user;
  const isMine = () => owner().username === store.me.username;

  function next() {
    if (i < groups[g].stories.length - 1) { i++; show(); }
    else if (g < groups.length - 1) { g++; i = firstUnseen(g); show(); }
    else close();
  }
  function prev() {
    if (elapsed > 1500 || (i === 0 && g === 0)) { elapsed = 0; show(); return; }
    if (i > 0) i--;
    else { g--; i = groups[g].stories.length - 1; }
    show();
  }
  const firstUnseen = (gi) => Math.max(0, groups[gi].stories.findIndex((s) => !s.seen));

  function tick() {
    if (vid && !vidFailed && current().kind === 'video') { tickVideo(); return; }
    if (paused) return;
    elapsed += 80;
    const s = current();
    const total = ((s.music || s.audio) ? 12 : SECONDS[s.kind] ?? 6) * 1000;
    const fill = bars.children[i]?.firstChild;
    if (fill) fill.style.width = `${Math.min(100, (elapsed / total) * 100)}%`;
    if (elapsed >= total) next();
  }

  /** Con vídeo, el avance lo marca el propio vídeo (no un tiempo fijo): misma pausa al mantener pulsado. */
  function tickVideo() {
    if (paused !== vidHeld) { vidHeld = paused; if (paused) vid.pause(); else vid.play().catch(() => {}); }
    elapsed = vid.currentTime * 1000;
    const total = Math.min(Number.isFinite(vid.duration) && vid.duration > 0 ? vid.duration : VIDEO_MAX_SECS, VIDEO_MAX_SECS);
    const fill = bars.children[i]?.firstChild;
    if (fill) fill.style.width = `${Math.min(100, (vid.currentTime / total) * 100)}%`;
    if (vid.currentTime >= VIDEO_MAX_SECS) next();
  }

  /** Parada mientras haya una hoja abierta encima. */
  const hold = () => {
    paused = true;
    layer.lastElementChild?.classList.add('sv-sheet');
    const iv = setInterval(() => { if (!layer.querySelector('.sheet-wrap')) { paused = false; clearInterval(iv); } }, 250);
  };
  const shareBtn = (s) => h('button', { class: 'react share', type: 'button', 'aria-label': 'Enviar en un chat', onClick: () => { openShareStory(layer, s.id); hold(); } }, icon('share', 20));
  function openMenu(s) {
    const u = owner();
    const row = (ic, label, run, danger = false) => h('button', { class: `opt${danger ? ' danger' : ''}`, type: 'button', onClick: () => { shut(); run(); } }, icon(ic, 24), h('span', { class: 'lb' }, label));
    const remove = () => confirmSheet(layer, { title: '¿Eliminar esta historia?', text: 'Se borra para siempre, también de tu archivo.', action: 'Eliminar', onYes: async () => {
      await api('DELETE', `/api/stories/${s.id}`);
      groups[g].stories.splice(i, 1);
      toast('Historia eliminada');
      if (!groups[g].stories.length) return close();
      i = Math.min(i, groups[g].stories.length - 1);
      paused = false;
      show();
    } });
    const file = s.kind === 'video' ? s.video : s.kind === 'image' ? s.image : null;
    const shut = openSheet(layer, isMine() ? 'Tu historia' : u.name, h('div', { class: 'opts-menu' }, ...(isMine()
      ? [file && optGroup(row('download', 'Guardar en el dispositivo', () => { h('a', { href: file, download: s.kind === 'video' ? 'historia.mp4' : 'historia.jpg' }).click(); })),
        optGroup(row('trash', 'Eliminar historia', () => { remove(); hold(); }, true))]
      : [optGroup(h('a', { class: 'opt', href: `#/u/${encodeURIComponent(u.username)}`, onClick: () => { shut(); close(); } }, icon('user', 24), h('span', { class: 'lb' }, 'Ver perfil')),
        row('bell-off', 'Silenciar', () => import('./quiet.js').then((m) => m.openQuiet(layer, u)).then(hold))),
      optGroup(row('flag', 'Denunciar historia', () => { openReport(layer, u, null, () => {}, { kind: 'story', id: s.id }); hold(); }, true))]).filter(Boolean)));
    hold();
  }

  function show() {
    clearInterval(timer);
    stopAudio();
    stopVideo();
    vidFailed = false;
    vidHeld = false;
    elapsed = 0;
    const s = current();
    const u = owner();
    bars.replaceChildren(...groups[g].stories.map((_, k) => h('i', { class: 'sbar' }, h('b', { style: { width: k < i ? '100%' : '0%' } }))));
    head.replaceChildren(
      avatar(u, { size: 38 }),
      h('div', { class: 'who' }, h('b', null, isMine() ? 'Tu historia' : u.name), h('small', null, storyAge(s.at), s.repostOf && h('span', { class: 'repostbadge' }, icon('repost', 14), `de @${s.repostOf}`), s.audience === 'close' && h('span', { class: 'closebadge' }, icon('star', 14), 'Mejores amigos'))),
      (s.audio || s.music || s.kind === 'video') && h('button', { class: 'icon-btn snd', type: 'button', 'aria-label': muted ? 'Activar el sonido' : 'Silenciar', onClick: () => setMuted(!muted) }, icon(muted ? 'mute' : 'volume', 20)),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Más opciones', onClick: () => openMenu(s) }, icon('more', 20)),
      h('button', { class: 'icon-btn x', type: 'button', 'aria-label': 'Cerrar', onClick: close }, icon('close', 22)),
    );
    const loose = (s.mentions ?? []).filter((u) => !s.spots?.some((p) => p.u === u)); // menciones que no están puestas en la imagen
    stage.className = `sstage ${s.kind === 'text' ? `sbg-${s.bg}` : s.kind === 'post' ? `sbg-${s.bg} spost` : 'photo'} enter`;
    stage.replaceChildren(
      s.kind === 'text' ? h('p', { class: 'stext' }, s.text)
        : s.kind === 'post' ? h('div', { class: 'spost-wrap' }, h('p', { class: 'spost-label' }, icon('repost', 15), 'Publicación compartida'), lazySharedPost(`:post:${s.sharedPostId}:`))
        : s.kind === 'video' ? framedVideo(s)
        : s.widgets?.length || s.spots?.length ? framedWithWidgets(s)
        // antes esta foto (la más común: sin pegatinas) iba suelta dentro de .sstage con
        // object-fit:contain — cualquier foto que no fuera ya 9:16 (la mayoría de fotos reales,
        // que vienen cuadradas o en 4:3) quedaba con barras negras arriba y abajo, mostrando la
        // imagen a la mitad de alto. El mismo .sframe que ya se usa para pegatinas (recorta para
        // llenar los 9:16 enteros, como una historia real) soluciona esto igual aquí.
        : h('div', { class: 'sframe' }, h('img', { src: s.image, alt: s.alt || s.caption || 'Foto de la historia', decoding: 'async', draggable: 'false' })),
      (s.kind === 'image' || s.kind === 'video') && s.caption && h('p', { class: 'scap' }, s.caption),
      s.music ? h('div', { class: 'smusic' }, h('span', null, icon('music', 16), `${s.music.title} · ${s.music.artist}`), s.music.licenseName && !/propia|dominio/i.test(s.music.licenseName) && h('small', null, s.music.credit)) : null,
      s.link ? h('button', { class: 'smusic link', type: 'button', onClick: () => { paused = true; openExternal(layer, { url: s.link.url, label: s.link.label || 'la canción' }); } }, h('span', null, icon('music', 16), s.link.label || 'Escuchar canción'), h('small', null, `Abrir en ${s.link.service || 'la plataforma'}`)) : null,
      loose.length ? h('div', { class: 'smentions' }, ...loose.map((u) => h('a', { class: 'smention', href: `#/u/${u}`, onClick: close }, `@${u}`))) : null,
      h('button', { class: 'tap l', type: 'button', 'aria-label': 'Anterior', onClick: prev }),
      h('button', { class: 'tap r', type: 'button', 'aria-label': 'Siguiente', onClick: next }),
    );
    setTimeout(() => stage.classList.remove('enter'), 400);
    paintFoot(s);
    const src = s.music?.url ?? s.audio;
    if (src) {
      player = new Audio(src); player.muted = muted;
      if (s.music?.start) player.currentTime = s.music.start;
      player.play().catch(() => {});
      if (s.music) { const p = player; setTimeout(() => { if (player === p) stopAudio(); }, 15000); }
    }
    if (!isMine() && !s.seen) { s.seen = true; api('POST', `/api/stories/${s.id}/view`).catch(() => {}); }
    else if (isMine()) api('POST', `/api/stories/${s.id}/view`).catch(() => {});
    timer = setInterval(tick, 80);
  }

  // Foto 9:16 con las pegatinas interactivas encima (encuesta, pregunta, cuenta atrás).
  function framedWithWidgets(s, media = h('img', { src: s.image, alt: s.alt || s.caption || 'Foto de la historia', decoding: 'async', draggable: 'false' }), ...extra) {
    const box = h('div', { class: 'sbox' });
    const frame = h('div', { class: 'sframe' }, media, ...extra, box);
    const fit = () => { box.style.setProperty('--k', String(frame.clientWidth / 360)); };
    if (typeof ResizeObserver === 'function') new ResizeObserver(fit).observe(frame); else setTimeout(fit, 0);
    // La mención ya va dibujada en la foto: encima, solo una zona que se puede tocar.
    for (const p of s.spots ?? []) box.append(h('a', { class: 'sspot', href: `#/u/${encodeURIComponent(p.u)}`, 'aria-label': `Ver el perfil de @${p.u}`, style: { left: `${p.x * 360}px`, top: `${p.y * 640}px`, width: `${p.w * 360}px`, height: `${p.h * 640}px` }, onClick: (e) => { e.stopPropagation(); close(); } }));
    (s.widgets ?? []).forEach((w, idx) => box.append(widgetEl(s, w, idx)));
    return frame;
  }

  /** Vídeo 9:16 con la capa del editor (texto, stickers, dibujo, menciones) y las pegatinas interactivas encima. */
  function framedVideo(s) {
    const v = h('video', { class: 'svideo', src: s.video, playsinline: true, preload: 'auto', 'aria-label': s.alt || s.caption || 'Vídeo de la historia' });
    v.muted = muted;
    onlyClip(v, s.clip, false);
    vid = v;
    const overlay = s.overlay ? h('img', { class: 'soverlay', src: s.overlay, alt: '', decoding: 'async', draggable: 'false' }) : null;
    const frame = framedWithWidgets(s, v, overlay);
    frame.prepend(videoBackdrop(v));
    v.addEventListener('ended', () => { if (vid === v) next(); });
    v.addEventListener('error', () => {
      if (vid !== v) return;
      vidFailed = true; elapsed = 0; // sigue con el tiempo fijo, como una foto
      frame.append(h('p', { class: 'svidmsg' }, 'No se pudo cargar el vídeo'));
    });
    // si el navegador no deja empezar con sonido, empieza en silencio y el botón de sonido lo activa
    v.play().catch(() => { if (vid !== v || vidFailed) return; setMuted(true); v.play().catch(() => {}); });
    return frame;
  }

  function setMuted(on) {
    muted = on;
    if (player) player.muted = muted;
    if (vid) vid.muted = muted;
    const btn = head.querySelector('.snd');
    if (btn) { btn.replaceChildren(icon(muted ? 'mute' : 'volume', 20)); btn.setAttribute('aria-label', muted ? 'Activar el sonido' : 'Silenciar'); }
  }

  function widgetEl(s, w, idx) {
    const wrap = h('div', { class: `swidget ${w.t}`, style: { left: `${w.x * 360}px`, top: `${w.y * 640}px`, '--s': String(w.s || 1) } });
    const stop = (e) => e.stopPropagation();
    for (const ev of ['pointerdown', 'click']) wrap.addEventListener(ev, stop);
    if (w.t === 'poll') {
      const paint = () => {
        const v = w.votes; const total = v ? v.a + v.b : 0;
        const opt = (k, label) => {
          const pct = total ? Math.round((v[k] / total) * 100) : 0;
          return h('button', { class: `popt${w.mine === k ? ' mine' : ''}`, type: 'button', disabled: !!w.mine || isMine(), 'aria-label': `${label}${v ? `, ${pct}%` : ''}`, onClick: async () => {
            try { const r = await api('POST', `/api/stories/${s.id}/vote`, { widget: idx, choice: k }); Object.assign(w, r.widgets[idx]); paint(); } catch (err) { toast(err.message, true); }
          } }, v && h('i', { style: { width: `${pct}%` } }), h('span', null, label), v && h('b', null, `${pct}%`));
        };
        wrap.replaceChildren(h('p', null, w.q), h('div', { class: 'popts' }, opt('a', w.a), opt('b', w.b)), v && h('small', null, `${total} ${total === 1 ? 'voto' : 'votos'}`));
      };
      paint();
      if (isMine()) api('GET', '/api/stories').then((d) => { const fresh = d.mine.find((x) => x.id === s.id)?.widgets?.[idx]; if (fresh) { Object.assign(w, fresh); paint(); } }).catch(() => {});
    } else if (w.t === 'question') {
      if (isMine()) {
        wrap.append(h('p', null, w.q), h('small', null, 'Las respuestas te llegan por mensaje'));
      } else {
        const input = h('input', { type: 'text', maxlength: '200', placeholder: 'Escribe tu respuesta', 'aria-label': 'Tu respuesta' });
        input.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); send.click(); } });
        const send = h('button', { type: 'button', class: 'qsend', 'aria-label': 'Enviar respuesta', onClick: async () => {
          const t = input.value.trim();
          if (!t) return;
          send.disabled = true;
          try {
            await api('POST', `/api/chats/${encodeURIComponent(owner().username)}/messages`, { body: `💬 ${w.q}\n${t}` });
            wrap.replaceChildren(h('p', null, w.q), h('small', null, '✓ Respuesta enviada'));
          } catch (err) { toast(err.message, true); send.disabled = false; }
        } }, icon('send', 18));
        input.addEventListener('focus', () => { paused = true; });
        input.addEventListener('blur', () => { paused = false; });
        wrap.append(h('p', null, w.q), h('div', { class: 'qrow' }, input, send));
      }
    } else if (w.t === 'yours') {
      const others = w.total - (w.joined ? 1 : 0);
      const see = async () => {
        paused = true;
        try {
          const { people } = await api('GET', `/api/stories/${s.id}/chain`);
          openViewer(people, 0, () => { paused = false; });
        } catch (err) { paused = false; toast(err.message, true); }
      };
      wrap.append(h('p', null, w.q),
        w.total > 1 && h('button', { class: 'ychain', type: 'button', onClick: see }, h('span', { class: 'yfaces' }, ...w.people.map((u) => avatar(u, { size: 26 }))), h('span', null, `${w.total} personas`)),
        w.joined ? h('small', null, others ? 'Ya añadiste la tuya' : 'Cuando alguien añada la suya, la verás aquí')
          : h('button', { class: 'yadd', type: 'button', onClick: () => { close(); openCreator(() => bus.emit('storiesreload'), null, { q: w.q, from: s.id }); } }, icon('camera', 20), 'Añade la tuya'));
    } else if (w.t === 'countdown') {
      const nums = h('div', { class: 'cnums' });
      const paint = () => {
        const left = Math.max(0, w.end - Date.now());
        const parts = [[Math.floor(left / 86_400_000), 'días'], [Math.floor((left % 86_400_000) / 3_600_000), 'horas'], [Math.floor((left % 3_600_000) / 60_000), 'min'], [Math.floor((left % 60_000) / 1000), 'seg']];
        nums.replaceChildren(...parts.map(([n, u]) => h('div', null, h('b', null, String(n).padStart(2, '0')), h('small', null, u))));
      };
      paint();
      const t = setInterval(() => { if (!wrap.isConnected) clearInterval(t); else paint(); }, 1000);
      wrap.append(h('p', null, w.label), nums);
    }
    return wrap;
  }

  function paintFoot(s) {
    if (s.expired && isMine()) {
      foot.replaceChildren(h('span', { class: 'chip views' }, 'Ya venció · está en tu archivo'));
      return;
    }
    if (isMine()) {
      const label = h('span', null, `${s.views ?? 0} ${s.views === 1 ? 'vista' : 'vistas'}`);
      const faces = h('span', { class: 'sv-faces', hidden: true, 'aria-hidden': 'true' });
      foot.replaceChildren(h('div', { class: 'sreply-row own' }, h('button', { class: 'chip views', type: 'button', onClick: async () => {
        paused = true;
        await openViewers(s, () => { paused = false; });
      } }, faces, icon('eye', 18), label), shareBtn(s)));
      // 2-ene: como la «Actividad» de Instagram, las caras de quien la vio primero, solapadas, antes del número.
      api('GET', `/api/stories/${s.id}/viewers`).then(({ viewers }) => {
        s.views = viewers.length;
        label.textContent = `${viewers.length} ${viewers.length === 1 ? 'vista' : 'vistas'}`;
        faces.replaceChildren(...viewers.slice(0, 3).map((v) => avatar(v.user, { size: 20 })));
        faces.hidden = !viewers.length;
        faces.nextElementSibling?.toggleAttribute('hidden', viewers.length > 0); // con caras, el ojo sobra (un SVG no tiene .hidden)
      }).catch(() => {});
      return;
    }
    const emojis = ['❤️', '🔥', '😂', '😮', '👏', '😢'];
    // "Quién puede responder": si quien la publicó la apagó para esta historia, no se ofrece el campo
    let row = null;
    if (s.allowReplies !== false) {
      const input = h('input', { class: 'sreply', type: 'text', maxlength: '300', placeholder: `Responder a ${owner().name}…`, 'aria-label': 'Responder a la historia', onFocus: () => { paused = true; }, onBlur: () => { paused = false; } });
      const sendBtn = h('button', { class: 'react send', type: 'button', hidden: true, 'aria-label': 'Enviar respuesta', onClick: async () => {
        const t = input.value.trim();
        if (!t) return;
        sendBtn.disabled = true;
        try {
          await api('POST', `/api/stories/${s.id}/reply`, { text: t });
          input.value = '';
          toast('Respuesta enviada');
        } catch (err) { toast(err.message, true); }
        finally { sendBtn.disabled = false; }
      } }, icon('send', 20));
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); sendBtn.click(); } e.stopPropagation(); });
      // vacío, el botón es «enviar a alguien»; al escribir, «enviar la respuesta»
      const share = shareBtn(s);
      const swap = () => { sendBtn.hidden = !input.value.trim(); share.hidden = !sendBtn.hidden; };
      input.addEventListener('input', swap);
      sendBtn.addEventListener('click', () => setTimeout(swap, 400));
      row = h('div', { class: 'sreply-row' }, input, sendBtn, share);
    } else row = h('div', { class: 'sreply-row own' }, h('span'), shareBtn(s));
    // 25-dic: `paintFoot` se vuelve a llamar entera al reaccionar con un emoji (más abajo) — antes,
    // tras usar "Añadir a tu historia", solo se quitaba ESE botón del DOM con `btn.remove()`, así que
    // al reaccionar después el pie se reconstruía desde cero y el botón "ya usado" volvía a aparecer,
    // como si nunca se hubiera pulsado. Se guarda `s.reposted` en la propia historia (sobrevive a los
    // repintados de este visor) para que, una vez añadida, el botón no vuelva a mostrarse.
    const repost = s.mentionedMe && !s.reposted ? h('button', { class: 'chip repost', type: 'button', onClick: async (ev) => {
      const btn = ev.currentTarget; btn.disabled = true;
      try { await api('POST', `/api/stories/${s.id}/repost`, { audience: lastAudience() }); s.reposted = true; toast('Añadida a tu historia'); btn.remove(); } catch (err) { toast(err.message, true); btn.disabled = false; }
    } }, icon('repost', 18), 'Añadir a tu historia') : null;
    if (s.expired) { foot.replaceChildren(row); return; }
    foot.replaceChildren(repost, row, h('div', { class: 'sreacts' }, ...emojis.map((e) => h('button', { class: 'react', type: 'button', 'aria-label': `Reaccionar ${e}`, 'aria-pressed': String(s.reaction === e), onClick: async (ev) => {
      const btn = ev.currentTarget; // después de esperar al servidor ya no estaría disponible
      try {
        await api('POST', `/api/stories/${s.id}/react`, { emoji: e });
        s.reaction = e;
        burst(btn, e);
        paintFoot(s);
      } catch (err) { toast(err.message, true); }
    } }, e))));
  }

  function burst(from, e) {
    const r = from.getBoundingClientRect();
    const host = layer.getBoundingClientRect();
    for (let k = 0; k < 7; k++) {
      const p = h('span', { class: 'sburst', style: { left: `${r.left - host.left + r.width / 2}px`, top: `${r.top - host.top}px`, '--dx': `${(Math.random() - .5) * 120}px`, '--d': `${(Math.random() * .25).toFixed(2)}s` } }, e);
      layer.append(p);
      setTimeout(() => p.remove(), 1400);
    }
  }

  // pausar al mantener pulsado
  stage.addEventListener('pointerdown', () => { paused = true; });
  for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) stage.addEventListener(ev, () => { paused = false; });

  // Deslizar: de lado pasa a la persona de al lado; hacia abajo cierra; hacia arriba, responder (o ver quién la ha visto).
  let sw = null;
  stage.addEventListener('touchstart', (e) => { sw = e.touches.length === 1 && !e.target.closest('.swidget') ? { x: e.touches[0].clientX, y: e.touches[0].clientY, at: performance.now(), way: null, d: 0 } : null; }, { passive: true });
  stage.addEventListener('touchmove', (e) => {
    if (!sw) return;
    const mx = e.touches[0].clientX - sw.x;
    const my = e.touches[0].clientY - sw.y;
    if (!sw.way) { if (Math.hypot(mx, my) < 10) return; sw.way = Math.abs(mx) > Math.abs(my) ? 'x' : 'y'; }
    if (e.cancelable) e.preventDefault();
    sw.d = sw.way === 'x' ? mx : my;
    if (sw.way === 'x') { const edge = (mx > 0 && g === 0) || (mx < 0 && g === groups.length - 1); layer.style.translate = `${edge ? mx * 0.25 : mx}px`; }
    else if (my > 0) { layer.style.translate = `0 ${my}px`; layer.style.scale = String(Math.max(0.82, 1 - my / 2400)); layer.style.borderRadius = '24px'; }
  }, { passive: false });
  const settle = (from) => { layer.style.translate = ''; layer.style.scale = ''; layer.style.borderRadius = ''; if (from) layer.animate([{ translate: from }, { translate: '0px' }], { duration: 220, easing: 'ease-out' }); };
  stage.addEventListener('touchend', (e) => {
    const s = sw;
    sw = null;
    paused = false;
    if (!s?.way) return;
    if (e.cancelable) e.preventDefault(); // un arrastre no es un toque en «siguiente»
    const quick = performance.now() - s.at < 260;
    const from = layer.style.translate;
    if (s.way === 'x') {
      const dir = s.d < 0 ? 1 : -1;
      if ((Math.abs(s.d) > innerWidth / 4 || (quick && Math.abs(s.d) > 40)) && groups[g + dir]) {
        g += dir;
        i = Math.max(0, groups[g].stories.findIndex((x) => !x.seen));
        show();
        settle(`${dir * innerWidth * 0.6}px`);
      } else settle(from);
    } else if (s.d > 120 || (quick && s.d > 60)) close();
    else {
      settle(from);
      if (s.d < -60) (foot.querySelector('.sreply') ?? foot.querySelector('.chip.views'))?.[isMine() ? 'click' : 'focus']();
    }
  });
  stage.addEventListener('touchcancel', () => { if (sw?.way) settle(layer.style.translate); sw = null; });

  const onKey = (e) => {
    if (layer.querySelector('.sheet-wrap') || e.target.closest?.('input, textarea')) return;
    if (e.key === 'ArrowRight') next();
    else if (e.key === 'ArrowLeft') prev();
  };
  document.addEventListener('keydown', onKey);
  mountPoint().append(layer);
  const free = pushLayer(layer, close);
  i = isMine() ? 0 : firstUnseen(g);
  show();
  // El foco va a la propia historia (como en cualquier ventana): con el teclado se llega a Cerrar con Tab,
  // y al abrirla con el dedo ya no sale un aro alrededor de la X.
  layer.focus({ preventScroll: true });
}

async function openViewers(story, done) {
  let list = [];
  try { list = (await api('GET', `/api/stories/${story.id}/viewers`)).viewers; } catch (e) { toast(e.message, true); done(); return; }
  const host = document.querySelector('.sview');
  if (!host) return void done();
  // Quien reaccionó va primero.
  const rows = [...list].sort((a, b) => Number(!!b.reaction) - Number(!!a.reaction)).map((v) => h('div', { class: 'ct-row' }, h('div', { class: 'ct-item' },
    avatar(v.user, { size: 44 }), h('span', { class: 'ct-t' }, h('b', { class: 'with-marks' }, ...nameWithMarks(v.user.name, v.user)), h('span', { class: 'ct-body' }, shortTime(v.at))),
    v.reaction && h('span', { class: 'vreact', role: 'img', 'aria-label': `Reaccionó ${v.reaction}` }, v.reaction))));
  openSheet(host, list.length ? `Visto por ${list.length}` : 'Visto por', list.length ? h('div', { class: 'ct-list' }, ...rows)
    : h('div', { class: 'empty ct-empty' }, emptyArt('group'), h('h2', null, 'Todavía nadie'), h('p', null, 'Cuando alguien vea tu historia, aparecerá aquí.')), { onClose: done });
  host.lastElementChild.classList.add('sv-sheet');
}

// ---------------- creador ----------------
// El editor de historias (y sus filtros y pegatinas) se descarga al abrirlo, no al arrancar la app (26-dic).
/** `join`: { q, from } para sumarse a un «Añade la tuya». `file`: empezar ya con esa foto o vídeo (llegado desde otra app). */
export async function openCreator(onDone, file = null, join = null) {
  const { openStoryEditor } = await import('./story-editor.js');
  return openStoryEditor(onDone, { openCloseFriends, file, join });
}

/** Lista privada de mejores amigos: se elige entre la gente con quien ya hablas. */
export async function openCloseFriends(host) {
  let friends = [];
  try { friends = (await api('GET', '/api/close-friends')).friends; } catch (e) { toast(e.message, true); return; }
  const chosen = new Set(friends.map((f) => f.username));
  const list = h('div', { class: 'ct-list' });
  const q = h('input', { type: 'search', placeholder: 'Buscar', 'aria-label': 'Buscar persona', autocomplete: 'off', onInput: () => paint() });
  // Los que ya estaban en la lista, arriba; el orden no cambia mientras se va marcando.
  const people = store.chats.map((c) => c.user).sort((a, b) => Number(chosen.has(b.username)) - Number(chosen.has(a.username)));
  const toggle = async (u) => {
    const on = chosen.has(u.username);
    try {
      await api(on ? 'DELETE' : 'PUT', `/api/close-friends/${encodeURIComponent(u.username)}`);
      if (on) chosen.delete(u.username); else chosen.add(u.username);
      paint();
    } catch (e) { toast(e.message, true); }
  };
  const row = (u) => {
    const on = chosen.has(u.username);
    return h('div', { class: 'ct-row' }, h('button', { type: 'button', role: 'checkbox', 'aria-checked': String(on), 'aria-label': u.name, onClick: () => toggle(u) },
      avatar(u, { size: 44 }), h('span', { class: 'ct-t' }, h('b', { class: 'with-marks' }, ...nameWithMarks(u.name, u)), h('span', { class: 'ct-body' }, `@${u.username}`)),
      h('span', { class: `tick${on ? ' on' : ''}`, 'aria-hidden': 'true' }, on ? icon('check', 16) : null)));
  };
  function paint() {
    const t = foldText(q.value.trim());
    const found = people.filter((u) => !t || foldText(`${u.name} ${u.username}`).includes(t));
    list.replaceChildren(...(found.length ? found.map(row) : [h('div', { class: 'empty ct-empty' }, emptyArt('group'), h('h2', null, people.length ? 'Nadie con ese nombre' : 'Aún no hay nadie'), !people.length && h('p', null, 'Aquí saldrá la gente con quien hables.'))]));
  }
  paint();
  openSheet(host, 'Mejores amigos', h('div', { class: 'ct-tall' }, people.length > 6 && h('div', { class: 'search-field' }, icon('search', 18), q), h('p', { class: 'opts-note' }, 'Solo ellos verán lo que publiques para mejores amigos. Nadie se entera de si está en tu lista.'), list));
  if (host.matches('.editor, .sview')) host.lastElementChild.classList.add('sv-sheet');
}

// ---------------- destacadas (perfil) ----------------
/** Abre una destacada en el visor. */
export async function openHighlight(id, onClose) {
  try {
    const d = await api('GET', `/api/highlights/${id}`);
    if (!d.stories.length) { toast('Esta destacada está vacía'); return; }
    openViewer([{ user: d.user, stories: d.stories }], 0, onClose);
  } catch (err) { toast(err.message, true); }
}

/** Fila de círculos con las destacadas de una persona (en su perfil). */
export function highlightsRow(user, self, root) {
  const el = h('div', { class: 'hl-row', hidden: true, 'aria-label': 'Historias destacadas' });
  const thumb = (c) => c?.image ? h('img', { src: `${c.image}?thumb=1`, alt: '', decoding: 'async', loading: 'lazy' }) : c?.video ? videoThumb(c.video) : h('span', { class: `hl-bg sbg-${c?.bg ?? 'indigo'}` });
  const archive = () => import('./views-archive.js');
  // La propia, al mantenerla pulsada, se edita o se borra.
  const editable = (x, btn) => (self ? onHold(btn, () => archive().then((m) => m.openHighlightMenu(root, x, load))) : btn);
  const load = () => api('GET', `/api/users/${encodeURIComponent(user.username)}/highlights`).then(({ highlights }) => {
    el.replaceChildren(
      // «Nueva» va primero, como en Instagram: así siempre queda a la vista, aunque haya muchas destacadas.
      ...(self ? [h('button', { class: 'hl add', type: 'button', 'aria-label': 'Nueva destacada', onClick: () => archive().then((m) => m.openHighlightForm(root, null, load)) }, h('span', { class: 'hl-ring plain' }, icon('plus', 22)), h('small', null, 'Nueva'))] : []),
      ...highlights.map((x) => editable(x, h('button', { class: 'hl', type: 'button', 'aria-label': `Destacada ${x.title}`, onClick: () => openHighlight(x.id, load) }, h('span', { class: 'hl-ring' }, thumb(x.cover)), h('small', null, x.title)))));
    el.hidden = !highlights.length && !self;
  }).catch(() => {});
  load();
  return el;
}
