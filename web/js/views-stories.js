// Historias de 24 horas: fila arriba de los chats, visor a pantalla completa y creador (texto con fondos, foto o vídeo).
import { api, bus, store } from './core.js';
import { openReport } from './safety.js';
import { avatar, groupIcon, h, icon, shortTime, toast } from './dom.js';
// La publicación compartida vive en views-feed.js, que pesa mucho: se carga solo cuando hace falta (26-dic).
function lazySharedPost(body) {
  const slot = h('div', { class: 'spost-slot' });
  import('./views-feed.js').then((m) => slot.replaceChildren(m.sharedPostEl(body) ?? ''));
  return slot;
}
import { openSheet, sendToGroupChannel } from './sheet.js';
import { openExternal } from './external-link.js';

const SECONDS = { text: 6, image: 7, post: 8, video: 7 }; // el vídeo dura lo que dure (esto es solo si no carga)
/** Una historia en vídeo nunca se reproduce más de esto, aunque el archivo sea más largo (lo comprueba la app al subirlo). */
const VIDEO_MAX_SECS = 60;
/** Miniatura fija de un vídeo (su primer fotograma), para tarjetas, archivo y destacadas. */
export const videoThumb = (src) => { const v = h('video', { src: `${src}#t=0.1`, preload: 'metadata', playsinline: true, tabindex: '-1', 'aria-hidden': 'true' }); v.muted = true; return v; };
const mountPoint = () => document.getElementById('app') ?? document.body;
const enc = encodeURIComponent;

// ---------- historia compartida dentro de un chat: «:story:<id>:» en el cuerpo del mensaje ----------
export const STORY_SHARE_RE = /^:story:(\d{1,9}):$/;
const storyShareCache = new Map();
export function sharedStoryEl(body) {
  const m = STORY_SHARE_RE.exec(body ?? '');
  if (!m) return null;
  const id = m[1];
  const el = h('a', { class: 'sharecard', href: '#', 'aria-label': 'Historia compartida', onClick: (ev) => { ev.preventDefault(); } }, h('span', { class: 'sc-thumb' }), h('span', { class: 'sc-body' }, h('b', null, 'Historia'), h('small', null, 'Cargando…')));
  if (!storyShareCache.has(id)) storyShareCache.set(id, api('GET', `/api/stories/${id}`).then((d) => d.story).catch(() => null));
  storyShareCache.get(id).then((s) => {
    if (!s || s.expired) { el.classList.add('gone'); el.replaceChildren(h('span', { class: 'sc-body' }, h('b', null, 'Historia'), h('small', null, 'Ya no está disponible'))); return; }
    el.setAttribute('aria-label', `Historia de ${s.user.name}`);
    el.onclick = () => openViewer([{ user: s.user, stories: [s] }], 0);
    if (s.kind === 'image') el.replaceChildren(h('span', { class: 'sc-thumb' }, h('img', { src: `${s.image}?thumb=1`, alt: '', loading: 'lazy' })), h('span', { class: 'sc-body' }, h('b', null, s.user.name), h('small', null, s.caption || 'Foto')));
    else if (s.kind === 'video') el.replaceChildren(h('span', { class: 'sc-thumb' }, videoThumb(s.video)), h('span', { class: 'sc-body' }, h('b', null, s.user.name), h('small', null, s.caption || 'Vídeo')));
    else if (s.kind === 'post') el.replaceChildren(h('span', { class: 'sc-thumb txt' }, icon('repost', 20)), h('span', { class: 'sc-body' }, h('b', null, s.user.name), h('small', null, 'Publicación compartida')));
    else el.replaceChildren(h('span', { class: 'sc-thumb txt' }, icon('font', 20)), h('span', { class: 'sc-body' }, h('b', null, s.user.name), h('small', null, s.text || 'Historia')));
  });
  return el;
}

/** Hoja «Enviar a…» para compartir la historia que se está viendo en un chat, igual que con publicaciones. */
function openShareStory(root, storyId) {
  const rows = store.chats.slice(0, 30).map((c) => {
    const btn = h('button', { class: 'chip', type: 'button' }, 'Enviar');
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      try {
        await api('POST', `/api/chats/${enc(c.user.username)}/messages`, { body: `:story:${storyId}:` });
        btn.textContent = 'Enviado';
      } catch (e) { toast(e.message, true); btn.disabled = false; }
    });
    return h('div', { class: 'row', style: { cursor: 'default' } }, avatar(c.user, { size: 44 }), h('div', { class: 'body' }, h('div', { class: 'name' }, c.user.name), h('div', { class: 'sub' }, `@${c.user.username}`)), btn);
  });
  // Grupos (9-dic, nueva función): mismo motivo que en publicaciones (ver views-feed.js) — la
  // ruta de servidor ya validaba «:story:id:» en un mensaje de grupo (checkSticker compartido),
  // solo faltaba la puerta de entrada aquí y que el chat de grupo supiera *mostrar* la tarjeta
  // (ya agregado en views-groups.js, vía sharedStoryEl). Desde el 11-dic, sendToGroupChannel
  // pregunta a qué canal si el grupo tiene más de uno de texto.
  const groupRows = store.groups.slice(0, 30).map((g) => {
    const btn = h('button', { class: 'chip', type: 'button' }, 'Enviar');
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      try {
        const sent = await sendToGroupChannel(root, g, `:story:${storyId}:`);
        if (sent) btn.textContent = 'Enviado'; else btn.disabled = false;
      } catch (e) { toast(e.message, true); btn.disabled = false; }
    });
    return h('div', { class: 'row', style: { cursor: 'default' } }, groupIcon(g, 44), h('div', { class: 'body' }, h('div', { class: 'name' }, g.name), h('div', { class: 'sub' }, `${g.members} ${g.members === 1 ? 'miembro' : 'miembros'}`)), btn);
  });
  const allRows = [...rows, ...groupRows];
  openSheet(root, 'Enviar a…', allRows.length ? h('div', { class: 'list share-list' }, ...allRows) : h('p', { class: 'hint' }, 'Aún no tienes chats ni grupos con quién compartirla.'));
}

// ---------------- fila de historias ----------------
// «ownNote»: la nota propia (la pinta views-basic.js) va justo después de la historia propia, para que lo tuyo
// vaya primero y no quede detrás de las historias de los demás.
export function storiesRow({ ownNote = null } = {}) {
  const el = h('div', { class: 'stories-row', 'aria-label': 'Historias' });
  let data = { mine: [], people: [] };

  const paint = () => {
    const mine = data.mine;
    // Lo tuyo es una sola pieza: la foto abre tu historia (o crea la primera) y el «+» añade otra.
    const me = h('div', { class: `sitem me${mine.length ? ' has' : ''}` },
      h('button', { class: 'sopen', type: 'button', 'aria-label': mine.length ? 'Ver tu historia' : 'Crear una historia', onClick: () => (mine.length ? openViewer([{ user: store.me, stories: mine }], 0, reload) : openCreator(reload)) },
        h('span', { class: 'ring' }, avatar(store.me, { size: 60 })),
        h('small', null, 'Tu historia')),
      h('button', { class: 'plus', type: 'button', 'aria-label': 'Añadir a tu historia', onClick: () => openCreator(reload) }, icon('plus', 14)));
    const others = data.people.map((p, i) => h('button', { class: `sitem${p.unseen ? ' unseen' : ''}${p.stories.some((x) => x.audience === 'close') ? ' close' : ''}`, type: 'button', 'aria-label': `Historia de ${p.user.name}`, onClick: () => openViewer(data.people, i, reload) },
      h('span', { class: 'ring' }, avatar(p.user, { size: 60 })),
      h('small', null, p.user.name)));
    el.replaceChildren(...[me, ownNote, ...others].filter(Boolean));
  };
  const reload = () => api('GET', '/api/stories').then((d) => { data = d; paint(); }).catch(() => {});
  paint();
  reload();
  const offs = [bus.on('reconnected', reload), bus.on('storiesreload', reload), bus.on('storyreact', (ev) => toast(`${ev.from.name} reaccionó ${ev.emoji} a tu historia`)), bus.on('storymention', (ev) => { toast(`${ev.from.name} te mencionó en su historia`); reload(); }), bus.on('storyrepost', (ev) => toast(`${ev.from.name} compartió tu historia`)), bus.on('storyvote', (ev) => toast(`${ev.from.name} votó en tu encuesta`))];
  return { el, reload, destroy: () => offs.forEach((f) => f()) };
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
  const layer = h('div', { class: 'sview', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Historia' });
  const bars = h('div', { class: 'sbars' });
  const head = h('div', { class: 'shead' });
  const stage = h('div', { class: 'sstage' });
  const foot = h('div', { class: 'sfoot' });
  layer.append(stage, bars, head, foot);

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
      h('div', { class: 'who' }, h('b', null, isMine() ? 'Tu historia' : u.name), h('small', null, shortTime(s.at), s.repostOf && h('span', { class: 'repostbadge' }, `↻ de @${s.repostOf}`), s.audience === 'close' && h('span', { class: 'closebadge' }, '★ Mejores amigos'))),
      (s.audio || s.music || s.kind === 'video') && h('button', { class: 'icon-btn snd', type: 'button', 'aria-label': muted ? 'Activar el sonido' : 'Silenciar', onClick: () => setMuted(!muted) }, icon(muted ? 'mute' : 'volume', 20)),
      !s.expired && h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Enviar en un chat', onClick: () => { paused = true; openShareStory(layer, s.id); const iv = setInterval(() => { if (!layer.querySelector('.sheet-wrap')) { paused = false; clearInterval(iv); } }, 300); } }, icon('share', 20)),
      // 25-dic: antes se pasaba `content: null`, cayendo en la denuncia genérica de cuenta —
      // sin guardar qué historia era ni, si tenía foto, una copia de esa foto como prueba. Ahora
      // va a `/api/stories/:id/report` igual que una publicación, con copia de la foto incluida.
      !isMine() && h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Denunciar historia', onClick: () => { paused = true; openReport(layer, owner(), null, () => {}, { kind: 'story', id: s.id }); const iv = setInterval(() => { if (!layer.querySelector('.sheet-wrap')) { paused = false; clearInterval(iv); } }, 300); } }, icon('flag', 20)),
      isMine() && (s.kind === 'image' || s.kind === 'video') && h('a', { class: 'icon-btn', href: s.kind === 'video' ? s.video : s.image, download: s.kind === 'video' ? 'historia.mp4' : 'historia.jpg', 'aria-label': 'Guardar en tu dispositivo' }, icon('download', 20)),
      isMine() && h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Borrar historia', onClick: async () => {
        paused = true;
        try {
          await api('DELETE', `/api/stories/${s.id}`);
          groups[g].stories.splice(i, 1);
          toast('Historia borrada');
          if (!groups[g].stories.length) return close();
          i = Math.min(i, groups[g].stories.length - 1);
          paused = false;
          show();
        } catch (e) { paused = false; toast(e.message, true); }
      } }, icon('trash', 20)),
      h('button', { class: 'icon-btn x', type: 'button', 'aria-label': 'Cerrar', onClick: close }, icon('close', 22)),
    );
    stage.className = `sstage ${s.kind === 'text' ? `sbg-${s.bg}` : s.kind === 'post' ? `sbg-${s.bg} spost` : 'photo'} enter`;
    stage.replaceChildren(
      s.kind === 'text' ? h('p', { class: 'stext' }, s.text)
        : s.kind === 'post' ? h('div', { class: 'spost-wrap' }, h('p', { class: 'spost-label' }, icon('repost', 15), 'Publicación compartida'), lazySharedPost(`:post:${s.sharedPostId}:`))
        : s.kind === 'video' ? framedVideo(s)
        : s.widgets?.length ? framedWithWidgets(s)
        // antes esta foto (la más común: sin pegatinas) iba suelta dentro de .sstage con
        // object-fit:contain — cualquier foto que no fuera ya 9:16 (la mayoría de fotos reales,
        // que vienen cuadradas o en 4:3) quedaba con barras negras arriba y abajo, mostrando la
        // imagen a la mitad de alto. El mismo .sframe que ya se usa para pegatinas (recorta para
        // llenar los 9:16 enteros, como una historia real) soluciona esto igual aquí.
        : h('div', { class: 'sframe' }, h('img', { src: s.image, alt: s.alt || s.caption || 'Foto de la historia', decoding: 'async', draggable: 'false' })),
      (s.kind === 'image' || s.kind === 'video') && s.caption && h('p', { class: 'scap' }, s.caption),
      s.music ? h('div', { class: 'smusic' }, h('span', null, `♪ ${s.music.title} — ${s.music.artist}`), s.music.licenseName && !/propia|dominio/i.test(s.music.licenseName) && h('small', null, s.music.credit)) : null,
      s.link ? h('button', { class: 'smusic link', type: 'button', onClick: () => { paused = true; openExternal(layer, { url: s.link.url, label: s.link.label || 'la canción' }); } }, h('span', null, `♪ ${s.link.label || 'Escuchar canción'}`), h('small', null, `Abrir en ${s.link.service || 'la plataforma'} ↗`)) : null,
      s.mentions?.length ? h('div', { class: 'smentions' }, ...s.mentions.map((u) => h('a', { class: 'smention', href: `#/u/${u}`, onClick: close }, `@${u}`))) : null,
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
    (s.widgets ?? []).forEach((w, idx) => box.append(widgetEl(s, w, idx)));
    return frame;
  }

  /** Vídeo 9:16 con la capa del editor (texto, stickers, dibujo, menciones) y las pegatinas interactivas encima. */
  function framedVideo(s) {
    const v = h('video', { class: 'svideo', src: s.video, playsinline: true, preload: 'auto', 'aria-label': s.alt || s.caption || 'Vídeo de la historia' });
    v.muted = muted;
    vid = v;
    const overlay = s.overlay ? h('img', { class: 'soverlay', src: s.overlay, alt: '', decoding: 'async', draggable: 'false' }) : null;
    const frame = framedWithWidgets(s, v, overlay);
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
      foot.replaceChildren(h('button', { class: 'chip views', type: 'button', onClick: async () => {
        paused = true;
        await openViewers(s, () => { paused = false; });
      } }, icon('eye', 18), label));
      api('GET', `/api/stories/${s.id}/viewers`).then(({ viewers }) => { s.views = viewers.length; label.textContent = `${viewers.length} ${viewers.length === 1 ? 'vista' : 'vistas'}`; }).catch(() => {});
      return;
    }
    const emojis = ['❤️', '🔥', '😂', '😮', '👏', '😢'];
    // "Quién puede responder": si quien la publicó la apagó para esta historia, no se ofrece el campo
    let row = null;
    if (s.allowReplies !== false) {
      const input = h('input', { class: 'sreply', type: 'text', maxlength: '300', placeholder: `Responder a ${owner().name}…`, 'aria-label': 'Responder a la historia', onFocus: () => { paused = true; }, onBlur: () => { paused = false; } });
      const sendBtn = h('button', { class: 'react send', type: 'button', 'aria-label': 'Enviar respuesta', onClick: async () => {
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
      row = h('div', { class: 'sreply-row' }, input, sendBtn);
    }
    // 25-dic: `paintFoot` se vuelve a llamar entera al reaccionar con un emoji (más abajo) — antes,
    // tras usar "Añadir a tu historia", solo se quitaba ESE botón del DOM con `btn.remove()`, así que
    // al reaccionar después el pie se reconstruía desde cero y el botón "ya usado" volvía a aparecer,
    // como si nunca se hubiera pulsado. Se guarda `s.reposted` en la propia historia (sobrevive a los
    // repintados de este visor) para que, una vez añadida, el botón no vuelva a mostrarse.
    const repost = s.mentionedMe && !s.reposted ? h('button', { class: 'chip repost', type: 'button', onClick: async (ev) => {
      const btn = ev.currentTarget; btn.disabled = true;
      try { await api('POST', `/api/stories/${s.id}/repost`, { audience: 'contacts' }); s.reposted = true; toast('Añadida a tu historia'); btn.remove(); } catch (err) { toast(err.message, true); btn.disabled = false; }
    } }, '↻ Añadir a tu historia') : null;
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

  const onKey = (e) => {
    if (e.key === 'Escape') close();
    else if (e.key === 'ArrowRight') next();
    else if (e.key === 'ArrowLeft') prev();
  };
  document.addEventListener('keydown', onKey);
  mountPoint().append(layer);
  i = isMine() ? 0 : firstUnseen(g);
  show();
  layer.querySelector('.x')?.focus();
}

async function openViewers(story, done) {
  let list = [];
  try { list = (await api('GET', `/api/stories/${story.id}/viewers`)).viewers; } catch (e) { toast(e.message, true); done(); return; }
  const close = () => { sheet.remove(); done(); };
  const body = list.length
    ? h('div', { class: 'list' }, ...list.map((v) => h('div', { class: 'row' }, avatar(v.user, { size: 44 }), h('div', { class: 'body' }, h('div', { class: 'name' }, v.user.name), h('div', { class: 'sub' }, shortTime(v.at))), v.reaction && h('span', { class: 'vreact', 'aria-label': `Reaccionó ${v.reaction}` }, v.reaction))))
    : h('p', { class: 'hint', style: { padding: '16px 0' } }, 'Aún no la ha visto nadie.');
  const sheet = h('div', { class: 'sheet-wrap sv-sheet' }, h('div', { class: 'sheet-back', onClick: close }), h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Quién la vio' }, h('div', { class: 'sheet-head' }, h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Cerrar', onClick: close }, icon('back')), h('h2', null, 'Quién la vio')), body));
  document.querySelector('.sview')?.append(sheet);
}

// ---------------- creador ----------------
// El editor de historias (y sus filtros y pegatinas) se descarga al abrirlo, no al arrancar la app (26-dic).
export async function openCreator(onDone) {
  const { openStoryEditor } = await import('./story-editor.js');
  return openStoryEditor(onDone, { openCloseFriends });
}

/** Lista privada de mejores amigos: se elige entre la gente con quien ya hablas. */
export async function openCloseFriends(host) {
  let friends = [];
  try { friends = (await api('GET', '/api/close-friends')).friends; } catch (e) { toast(e.message, true); return; }
  const chosen = new Set(friends.map((f) => f.username));
  const list = h('div', { class: 'list' });
  const close = () => sheet.remove();
  const paint = () => list.replaceChildren(...(store.chats.length ? store.chats.map((c) => {
    const on = chosen.has(c.user.username);
    return h('button', { class: 'row cf', type: 'button', 'aria-pressed': String(on), onClick: async () => {
      try {
        await (on ? api('DELETE', `/api/close-friends/${encodeURIComponent(c.user.username)}`) : api('PUT', `/api/close-friends/${encodeURIComponent(c.user.username)}`));
        if (on) chosen.delete(c.user.username); else chosen.add(c.user.username);
        paint();
      } catch (e) { toast(e.message, true); }
    } }, avatar(c.user, { size: 44 }), h('div', { class: 'body' }, h('div', { class: 'name' }, c.user.name), h('div', { class: 'sub' }, `@${c.user.username}`)), h('span', { class: `tick${on ? ' on' : ''}`, 'aria-hidden': 'true' }, on ? icon('check', 16) : null));
  }) : [h('p', { class: 'hint', style: { padding: '16px 0' } }, 'Aquí aparecerá la gente con quien hables.')]));
  const sheet = h('div', { class: 'sheet-wrap sv-sheet' }, h('div', { class: 'sheet-back', onClick: close }), h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Mejores amigos' }, h('div', { class: 'sheet-head' }, h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Cerrar', onClick: close }, icon('back')), h('h2', null, 'Mejores amigos')), h('p', { class: 'hint', style: { margin: '4px 0 8px' } }, 'Solo ellos verán tus historias de mejores amigos. Nadie recibe aviso de que está en tu lista.'), list));
  paint();
  host.append(sheet);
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
export function highlightsRow(user, self) {
  const el = h('div', { class: 'hl-row', hidden: true, 'aria-label': 'Historias destacadas' });
  const thumb = (c) => c?.image ? h('img', { src: `${c.image}?thumb=1`, alt: '', decoding: 'async', loading: 'lazy' }) : c?.video ? videoThumb(c.video) : h('span', { class: `hl-bg sbg-${c?.bg ?? 'indigo'}` });
  const load = () => api('GET', `/api/users/${encodeURIComponent(user.username)}/highlights`).then(({ highlights }) => {
    el.replaceChildren(
      // «Nueva» va primero, como en Instagram: así siempre queda a la vista, aunque haya muchas destacadas.
      ...(self ? [h('a', { class: 'hl add', href: '#/perfil/archivo', 'aria-label': 'Nueva destacada' }, h('span', { class: 'hl-ring plain' }, icon('plus', 22)), h('small', null, 'Nueva'))] : []),
      ...highlights.map((x) => h('button', { class: 'hl', type: 'button', 'aria-label': `Destacada ${x.title}`, onClick: () => openHighlight(x.id, load) }, h('span', { class: 'hl-ring' }, thumb(x.cover)), h('small', null, x.title))));
    el.hidden = !highlights.length && !self;
  }).catch(() => {});
  load();
  return el;
}
