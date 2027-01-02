// Pantallas: acceso, lista de chats y búsqueda.
import { skelRows } from './skeleton.js';
import { paintCalls } from './call-log.js';
import { api, bus, refreshChats, store, typingIn } from './core.js';
import { emptyArt, avatar, foldText, h, icon, nameWithMarks, onHold, deletedLabel, shortTime, agoShort, sponsoredPill, toast } from './dom.js';
import { statusMark } from './bubble.js';
import { previewEl } from './msg-kinds.js';
import { draftOf } from './drafts.js';
import { storiesRow } from './views-stories.js';
import { openSheet } from './sheet.js';
import { optGroup } from './options.js';
import { chatSearch } from './chat-search.js';
import { toggleMute } from './mute.js';
import { swipeRow } from './row-actions.js';
import { communityPeek, communityRow } from './community-row.js';
import { inviteRow, openInvite } from './invite.js';
import { groupRow } from './group-row.js';
import { snippet } from './chat-tools.js';
import { chatLists, loadLists, openInLists, openListEditor } from './chat-lists.js';
import { suggestionReason } from './suggestions.js';
import { TIERS } from './pet.js';

// ---------- lista de chats ----------
export async function chatsView(root) {
  const list = h('div', { class: 'list enter' });
  setTimeout(() => list.classList.remove('enter'), 900); // la entrada se anima una vez, no en cada repintado
  const stories = storiesRow();
  // Un solo control de segmentos, arriba de la lista: Todos · No leídos · Solicitudes. Así la lista
  // tiene una sola forma de filtrarse (antes eran dos filas de pestañas apiladas). Se recuerda la
  // última elección en la pestaña.
  let filter = 'all';
  try { const saved = sessionStorage.getItem('chatsFilter'); if (['unread', 'requests', 'archived', 'calls'].includes(saved) || saved?.startsWith('l:')) filter = saved; } catch {}
  const listOf = () => (filter.startsWith('l:') ? chatLists().find((l) => `l:${l.id}` === filter) : null);
  const choose = (id) => { filter = id; try { sessionStorage.setItem('chatsFilter', id); } catch { /* se recuerda solo mientras tanto */ } paint(); };
  const segments = h('div', { class: 'chat-segments', role: 'group', 'aria-label': 'Ver chats' });
  // "No leído" es lo que tiene mensajes sin leer o lo que marcaste tú a mano. Los archivados salen de la lista normal (26-dic).
  const isUnread = (c) => !c.prefs?.archived && (c.unread > 0 || !!c.prefs?.markedUnread);
  const isArchived = (c) => !!c.prefs?.archived;
  const count = (n) => (n > 99 ? '99+' : String(n));
  const editList = (l) => openListEditor(root.closest('.shell') ?? root, l, (made) => choose(made ? `l:${made.id}` : 'all'));
  const paintSegments = () => {
    const unreadCount = store.chats.filter(isUnread).length;
    const requests = store.chatRequests.length;
    const seg = (id, label) => h('button', { type: 'button', 'aria-pressed': String(filter === id), onClick: () => (filter === id && id.startsWith('l:') ? editList(listOf()) : choose(id)) }, label);
    const seen = segments.scrollLeft;
    segments.replaceChildren(
      seg('all', 'Todos'),
      seg('unread', unreadCount ? `No leídos · ${count(unreadCount)}` : 'No leídos'),
      seg('calls', 'Llamadas'),
      ...chatLists().map((l) => onHold(seg(`l:${l.id}`, l.name), () => editList(l))),
      ...(requests || filter === 'requests' ? [seg('requests', requests ? `Solicitudes · ${count(requests)}` : 'Solicitudes')] : []), // sin ninguna, sobra
      store.chats.length + store.groups.length > 0 ? h('button', { class: 'seg-add', type: 'button', 'aria-label': 'Nueva lista', onClick: () => editList(null) }, icon('plus', 18)) : '',
    );
    segments.scrollLeft = seen;
    const on = segments.querySelector('[aria-pressed="true"]');
    if (on) segments.scrollLeft = Math.max(Math.min(seen, on.offsetLeft - segments.offsetLeft - 24), on.offsetLeft - segments.offsetLeft + on.offsetWidth - segments.clientWidth + 24); // la elegida, entera a la vista
    segments.parentElement.hidden = filter === 'archived';
  };

  async function respondToRequest(username, accept) {
    try {
      await api('POST', `/api/chats/${encodeURIComponent(username)}/requests/${accept ? 'accept' : 'decline'}`);
      await refreshChats();
      toast(accept ? 'Solicitud aceptada' : 'Solicitud rechazada');
      if (accept) location.hash = `#/chat/${encodeURIComponent(username)}`;
    } catch (err) {
      toast(err.message, true);
    }
  }

  const paintRequestsList = () => {
    if (store.chatRequests.length === 0) {
      list.append(h('div', { class: 'empty' }, emptyArt('chat'), h('h2', null, 'Sin solicitudes'), h('p', null, 'Aquí aparecerán los mensajes de personas que no sigues, hasta que decidas aceptarlas.')));
      return;
    }
    for (const r of store.chatRequests) {
      list.append(
        h(
          'div',
          { class: 'row req-item' },
          h('a', { class: 'av', href: `#/chat/${encodeURIComponent(r.user.username)}`, 'aria-label': `Ver la conversación con ${r.user.name}` }, avatar(r.user, { size: 52 })),
          h('a', { class: 'body', href: `#/chat/${encodeURIComponent(r.user.username)}` }, h('div', { class: 'name with-marks' }, ...nameWithMarks(r.user.name, r.user)), h('div', { class: 'sub' }, ...(r.filtered ? ['Contiene palabras que has ocultado'] : previewEl(r.preview)))),
          h('div', { class: 'req-actions' },
            h('button', { class: 'btn line small', type: 'button', onClick: () => respondToRequest(r.user.username, false) }, 'Rechazar'),
            h('button', { class: 'btn primary small', type: 'button', onClick: () => respondToRequest(r.user.username, true) }, 'Aceptar')),
        ),
      );
    }
  };

  // Orden de la pantalla: título y acción principal, buscador, personas (historias y notas), filtro y lista.
  const rail = h('div', { class: 'rail' }, stories.el);
  const segmentsWrap = h('div', { class: 'chat-segments-wrap' }, segments);
  const search = chatSearch(() => [rail, segmentsWrap, list]);
  root.append(
    h('header', { class: 'top chats-top' }, h('a', { class: 'icon-btn', href: '#/buscar', 'aria-label': 'Buscar personas' }, icon('user-plus')), h('h1', null, 'Mensajes'), h('a', { class: 'icon-btn', href: '#/buscar', 'aria-label': 'Nuevo mensaje' }, icon('edit'))),
    search.el,
    rail,
    segmentsWrap,
    list,
    search.results,
  );

  // Notas de la gente con quien hablas (duran 24 horas), como en Instagram.
  const loadNotes = () => api('GET', '/api/notes').then(stories.setNotes).catch(() => {});
  loadNotes();
  const offNotes = [bus.on('shown', ({ view }) => { if (view.contains(rail)) loadNotes(); }), bus.on('mention', loadNotes), bus.on('reconnected', loadNotes)];

  // Actividad arriba de la lista, como en TikTok: cuántas novedades hay sin ver, con el mismo
  // contador rojo que los chats. Se reutiliza la misma fila en cada repintado.
  let alerts = 0;
  const actSub = h('small');
  const actBadge = h('span', { class: 'badge', hidden: true });
  const actRow = h('a', { class: 'archived-row act-row', href: '#/actividad' }, h('span', { class: 'ar-ic' }, icon('bell', 24)), h('span', { class: 'ar-body' }, h('b', null, 'Actividad'), actSub), actBadge);
  const paintAlerts = () => {
    actSub.textContent = alerts > 0 ? (alerts === 1 ? '1 novedad sin ver' : `${count(alerts)} novedades sin ver`) : 'Me gusta, comentarios y seguidores';
    actBadge.hidden = !(alerts > 0);
    actBadge.textContent = count(alerts);
    actBadge.setAttribute('aria-label', `${alerts} sin ver`);
    actRow.classList.toggle('unread', alerts > 0);
  };
  paintAlerts();
  const readAlerts = () => api('GET', '/api/notifications/unread-count').then((d) => { alerts = Number(d.count) || 0; paintAlerts(); }).catch(() => {});
  readAlerts();
  offNotes.push(
    bus.on('shown', ({ view }) => { if (view.contains(rail)) readAlerts(); }),
    bus.on('notifications-read', () => { alerts = 0; paintAlerts(); }),
    ...['follow', 'visit', 'postcomment', 'mention', 'postreact', 'reconnected'].map((ev) => bus.on(ev, readAlerts)),
  );

  // Mantener pulsada una fila (o clic derecho) abre sus acciones; deslizarla archiva o cambia si está leída.
  const setPrefs = async (c, body, okText, undo) => {
    try {
      await api('POST', `/api/chats/${encodeURIComponent(c.user.username)}/prefs`, body);
      await refreshChats();
      if (okText) toast(okText, false, undo && { label: 'Deshacer', run: () => setPrefs(c, undo) });
    } catch (err) { toast(err.message, true); }
  };
  const attachRowActions = (row, c) => {
    onHold(row, () => openRowActions(c));
    const archived = isArchived(c);
    const unread = c.unread > 0 || !!c.prefs?.markedUnread;
    swipeRow(row, {
      left: { ic: 'archive', label: archived ? 'Desarchivar' : 'Archivar', run: () => setPrefs(c, { archived: !archived }, archived ? 'Chat desarchivado' : 'Chat archivado', { archived }) },
      right: { ic: unread ? 'check' : 'chat', label: unread ? 'Leído' : 'No leído', run: () => setPrefs(c, unread ? (c.unread > 0 ? { read: true } : { unread: false }) : { unread: true }) },
    });
  };

  // Acciones de un chat: fijar arriba, marcar como leído o no leído, y archivar.
  const openRowActions = (c) => {
    const pinned = c.prefs?.pinnedAt != null;
    const archived = isArchived(c);
    const marked = !!c.prefs?.markedUnread;
    const send = (body, okText) => setPrefs(c, body, okText);
    let close = () => {};
    const act = (label, ic, run) => h('button', { class: 'opt', type: 'button', onClick: () => { close(); run(); } }, icon(ic, 24), h('span', { class: 'lb' }, label));
    const options = [
      act(pinned ? 'Dejar de fijar' : 'Fijar arriba', 'pin', () => send({ pinned: !pinned }, pinned ? 'Chat desfijado' : 'Chat fijado arriba')),
      c.unread > 0
        ? act('Marcar como leído', 'check', () => send({ read: true }))
        : act(marked ? 'Quitar la marca de no leído' : 'Marcar como no leído', 'chat', () => send({ unread: !marked })),
      act(c.muted ? 'Activar avisos' : 'Silenciar avisos', c.muted ? 'bell' : 'bell-off', () => toggleMute(root, c.muted, async (on, hours) => { await api('PUT', `/api/chats/${encodeURIComponent(c.user.username)}/mute`, { on, hours }); await refreshChats(); })),
      act('Añadir a una lista', 'list', () => openInLists(root, { user: c.user.username }, c.user.name)),
      act(archived ? 'Desarchivar' : 'Archivar', 'archive', () => send({ archived: !archived }, archived ? 'Chat desarchivado' : 'Chat archivado')),
    ];
    close = openSheet(root, c.user.name, h('div', { class: 'opts-menu' }, optGroup(...options)));
  };

  // Con cientos de chats, cada mensaje repintaba la lista entera: ahora una fila que no ha cambiado se reutiliza y solo
  // se crean las que se van a ver (el resto, al acercarse al final).
  const kept = new Map(); // usuario -> { sig, el }
  const rowFor = (c) => {
    const name = c.user.username;
    const sig = JSON.stringify([c, draftOf(`u:${name}`), typingIn(`u:${name}`), location.hash === `#/chat/${encodeURIComponent(name)}`, shortTime(c.last.at)]);
    if (kept.get(name)?.sig !== sig) kept.set(name, { sig, el: chatRow(c) });
    return kept.get(name).el;
  };
  let shown = 40;
  const sentinel = h('div', { class: 'fsentinel', 'aria-hidden': 'true' });
  const grow = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) { shown += 60; paint(); } }, { rootMargin: '900px' });

  const chatRow = (c) => {
    const href = `#/chat/${encodeURIComponent(c.user.username)}`;
    const draft = draftOf(`u:${c.user.username}`);
    const typing = typingIn(`u:${c.user.username}`);
    const lastText = typing ? h('span', { class: 'typing-sub' }, 'Escribiendo…') : draft ? [h('span', { class: 'draft' }, 'Borrador: '), draft] : c.requestSentByMe ? 'Solicitud de mensaje enviada' : c.last.deleted ? deletedLabel(c.last.mine ? 'me' : 'sender') : [c.last.mine && statusMark(c.last), ...previewEl(c.last.body)];
    const pinned = c.prefs?.pinnedAt != null;
    const markedOnly = !!c.prefs?.markedUnread && !(c.unread > 0);
    const unread = c.unread > 0 || markedOnly;
    // La racha va junto al nombre, como la llama de TikTok, pero en el color de vuestro vínculo (el mismo
    // de la mascota). Gris si hoy todavía no habéis escrito las dos: así se ve qué racha hay que salvar.
    const link = c.link;
    // Los días de la racha cambian a medianoche UTC (así los cuenta el servidor): en las últimas cuatro
    // horas, si aún no habéis escrito las dos, sale un reloj de arena, como en TikTok.
    const ending = link?.streak > 0 && !link.todayBoth && 24 - new Date().getUTCHours() <= 4;
    const streak = link?.streak > 0 && h('span', {
      class: `streak${link.todayBoth ? '' : ' waiting'}`,
      style: { '--tier': (TIERS[link.tier] ?? TIERS[0]).color },
      title: link.todayBoth ? `Racha de ${link.streak} ${link.streak === 1 ? 'día' : 'días'}` : `Racha de ${link.streak} ${link.streak === 1 ? 'día' : 'días'}: escribíos hoy para no perderla`,
      'aria-label': link.todayBoth ? `Racha de ${link.streak} ${link.streak === 1 ? 'día' : 'días'}` : `Racha de ${link.streak} ${link.streak === 1 ? 'día' : 'días'}, hoy todavía no`,
    }, icon('flame', 15), String(link.streak), ending && h('span', { class: 'streak-end', title: 'Se acaba pronto: escribíos antes de medianoche', 'aria-label': 'se acaba pronto' }, icon('hourglass', 13)));
    // Fijado y silenciado van junto al nombre, como la chincheta de Instagram.
    const marks = [
      streak,
      pinned && h('span', { class: 'pin-mark', title: 'Fijado', 'aria-label': 'Fijado' }, icon('pin', 13)),
      c.muted && h('span', { class: 'pin-mark', title: 'Silenciado', 'aria-label': 'Silenciado' }, icon('bell-off', 14)),
    ].filter(Boolean);
    // Como TikTok: la hora cierra la segunda línea («Perfecto, sin prisa · Ayer») y la derecha queda
    // para lo que pide un toque: el contador rojo si hay algo sin leer, y si no, la cámara.
    const when = !typing && !draft && h('span', { class: 'sub-time' }, ` · ${shortTime(c.last.at)}`);
    const row = h(
      'a',
      { class: `row chat-row inline-time${unread ? ' unread' : ''}${pinned ? ' pinned' : ''}`, href, 'aria-current': location.hash === href ? 'page' : null },
      avatar(c.user, { size: 56, presence: true }),
      h('div', { class: 'body' },
        h('div', { class: 'name with-marks' }, ...nameWithMarks(c.user.name, c.user, ...marks)),
        h('div', { class: `sub${unread ? ' strong' : ''}${c.requestSentByMe ? ' muted-italic' : ''}` }, h('span', { class: 'sub-text' }, lastText), when)),
      unread && h('div', { class: 'meta' },
        c.unread > 0 && h('span', { class: 'badge', 'aria-label': `${c.unread} sin leer` }, c.unread > 99 ? '99+' : c.unread),
        markedOnly && h('span', { class: 'dot-unread', 'aria-label': 'Marcado como no leído' })),
    );
    // La cámara es un botón aparte (no cabe un botón dentro de un enlace): abre el chat con la cámara lista.
    const cam = !unread && !c.requestSentByMe && h('button', {
      class: 'icon-btn row-cam', type: 'button', 'aria-label': `Enviar una foto a ${c.user.name}`,
      onClick: () => { try { sessionStorage.setItem('openCamera', JSON.stringify({ u: c.user.username, at: Date.now() })); } catch {} location.hash = href; },
    }, icon('camera', 24));
    const item = h('div', { class: `chat-item${cam ? ' has-cam' : ''}` }, row, cam);
    attachRowActions(item, c);
    return item;
  };

  const paint = () => {
    grow.disconnect();
    list.replaceChildren();
    // Si ya no quedan archivados (los desarchivaste o te escribieron), la pestaña desaparece sola.
    if (filter === 'archived' && !store.chats.some(isArchived)) filter = 'all';
    const mine = listOf();
    if (filter.startsWith('l:') && !mine && asked) filter = 'all'; // la lista se borró
    paintSegments();
    if (filter === 'requests') {
      paintRequestsList();
      return;
    }
    if (filter === 'calls') return void paintCalls(list, () => filter === 'calls' && list.isConnected);
    if (mine) {
      const both = [...store.chats.filter((c) => mine.people.includes(c.user.username)).map((c) => [c.last.at, () => rowFor(c)]), ...store.groups.filter((g) => mine.groups.includes(g.id)).map((g) => [g.last?.at ?? 0, () => groupRow(g)])];
      list.append(...both.sort((a, b) => b[0] - a[0]).map(([, row]) => row()));
      if (!both.length) list.append(h('div', { class: 'list-note' }, h('b', null, 'Esta lista está vacía'), h('span', null, 'Añade chats y grupos para tenerlos juntos.'), h('button', { class: 'btn soft small', type: 'button', onClick: () => editList(mine) }, 'Añadir')));
      return;
    }
    // Como WhatsApp: los archivados son una fila arriba de la lista, con su cuenta, no una pestaña más.
    const archivedCount = store.chats.filter(isArchived).length;
    const goTo = (id) => { filter = id; try { sessionStorage.setItem('chatsFilter', id); } catch {} paint(); };
    // Como TikTok: la actividad, arriba de la lista, con su icono de color (no hace falta buscarla en otra pantalla).
    if (filter === 'all') list.append(actRow);
    if (filter === 'archived') {
      list.append(h('button', { class: 'archived-row', type: 'button', onClick: () => goTo('all') }, h('span', { class: 'ar-ic' }, icon('back', 20)), h('span', { class: 'ar-body' }, h('b', null, 'Chats'), h('small', null, 'Volver a la lista'))));
    } else if (archivedCount > 0) {
      list.append(h('button', { class: 'archived-row', type: 'button', onClick: () => goTo('archived') }, h('span', { class: 'ar-ic' }, icon('archive', 20)), h('span', { class: 'ar-body' }, h('b', null, 'Archivados'), h('small', null, archivedCount === 1 ? '1 chat' : `${count(archivedCount)} chats`))));
    }
    if (store.chats.length === 0) {
      list.append(
        h(
          'div',
          { class: 'empty' },
          h('div', { class: 'art art-icon', 'aria-hidden': 'true' }, icon('chat', 28)),
          h('h2', null, 'Aún no hay conversaciones'),
          h('p', null, 'Busca a alguien por su nombre o usuario y escríbele el primer mensaje.'),
          h('div', { class: 'empty-actions' }, h('a', { class: 'btn primary', href: '#/buscar' }, 'Buscar a alguien'), h('button', { class: 'btn line', type: 'button', onClick: () => openInvite(root) }, 'Invitar a amigos')),
        ),
      );
      return;
    }
    const visible = store.chats.filter((c) => (filter === 'archived' ? isArchived(c) : !isArchived(c) && (filter !== 'unread' || isUnread(c))));
    if (visible.length === 0) {
      list.append(
        filter === 'archived'
          ? h('div', { class: 'list-note' }, h('b', null, 'Nada archivado'), h('span', null, 'Aquí aparecen los chats que archivas. Vuelven solos cuando te escriben.'))
          : h('div', { class: 'list-note' }, h('b', null, 'Estás al día'), h('span', null, 'No tienes mensajes sin leer.')),
      );
      return;
    }
    // Fijados arriba, el último que fijaste primero (igual que los mensajes, los grupos y las publicaciones
    // fijadas): así lo recién fijado se ve arriba y no al final del bloque. Después, el resto por último mensaje.
    const pinnedRows = visible.filter((c) => c.prefs?.pinnedAt != null).sort((x, y) => y.prefs.pinnedAt - x.prefs.pinnedAt);
    const restRows = visible.filter((c) => c.prefs?.pinnedAt == null);
    const all = [...pinnedRows, ...restRows];
    list.append(...all.slice(0, shown).map(rowFor));
    if (all.length > shown) { list.append(sentinel); grow.observe(sentinel); }
  };

  let asked = false;
  paint();
  loadLists().then(() => { asked = true; paint(); }).catch(() => {});
  const calm = () => { if (filter !== 'calls') paint(); else paintSegments(); }; // la lista de llamadas no cambia porque alguien escriba
  const off = [bus.on('chats', calm), bus.on('chatRequests', calm), bus.on('draft', calm), bus.on('typers', calm), bus.on('lists', paint), bus.on('groups', () => { if (listOf()) paint(); }), bus.on('callsreload', () => { if (filter === 'calls') paint(); })];
  window.addEventListener('hashchange', calm);
  refreshChats().catch(() => {});
  return () => {
    grow.disconnect();
    off.forEach((f) => f());
    offNotes.forEach((f) => f());
    stories.destroy();
    window.removeEventListener('hashchange', calm);
  };
}

// ---------- solicitudes de mensaje (24-dic) ----------
// Quien escribe a alguien que no sigue (y esa persona tiene activado "requests" en Privacidad)
// entra aquí en vez de al chat normal — como en Instagram. Aceptar/rechazar también se puede hacer
// desde dentro del chat (ver views-chat.js), esto es solo el acceso rápido de toda la lista.
export async function requestsView(root) {
  const list = h('div', { class: 'list' });
  root.append(h('header', { class: 'top has-back' }, h('a', { class: 'icon-btn', href: '#/', 'aria-label': 'Volver a Chats' }, icon('back')), h('h1', null, 'Solicitudes de mensaje')), list);

  async function respond(username, accept) {
    try {
      await api('POST', `/api/chats/${encodeURIComponent(username)}/requests/${accept ? 'accept' : 'decline'}`);
      await refreshChats();
      toast(accept ? 'Solicitud aceptada' : 'Solicitud rechazada');
      if (accept) location.hash = `#/chat/${encodeURIComponent(username)}`;
    } catch (err) {
      toast(err.message, true);
    }
  }

  const paint = () => {
    list.replaceChildren();
    if (store.chatRequests.length === 0) {
      list.append(h('div', { class: 'empty' }, emptyArt('chat'), h('h2', null, 'Sin solicitudes'), h('p', null, 'Aquí aparecerán los mensajes de personas que no sigues, hasta que decidas aceptarlas.')));
      return;
    }
    for (const r of store.chatRequests) {
      list.append(
        h(
          'div',
          { class: 'row req-item' },
          h('a', { class: 'av', href: `#/chat/${encodeURIComponent(r.user.username)}`, 'aria-label': `Ver la conversación con ${r.user.name}` }, avatar(r.user, { size: 52 })),
          h('a', { class: 'body', href: `#/chat/${encodeURIComponent(r.user.username)}` }, h('div', { class: 'name with-marks' }, ...nameWithMarks(r.user.name, r.user)), h('div', { class: 'sub' }, ...(r.filtered ? ['Contiene palabras que has ocultado'] : previewEl(r.preview)))),
          h('div', { class: 'req-actions' },
            h('button', { class: 'btn line small', type: 'button', onClick: () => respond(r.user.username, false) }, 'Rechazar'),
            h('button', { class: 'btn primary small', type: 'button', onClick: () => respond(r.user.username, true) }, 'Aceptar')),
        ),
      );
    }
  };
  paint();
  const off = bus.on('chatRequests', paint);
  refreshChats().catch(() => {});
  return () => off();
}

// ---------- búsqueda ----------
// ---------- gente que quizás conozcas (por amigos o grupos en común) ----------

// 21-dic: "Buscar" entraba siempre sin nada propio que mostrar hasta escribir algo — ni una sola
// app real hace esto (Instagram, Twitter, Discord, todas recuerdan a quién buscaste la última vez,
// para no tener que volver a teclear el mismo @usuario cada vez). Se guarda localmente (en este
// dispositivo, nunca en el servidor) a quién se visitó desde aquí, con lo mínimo necesario para
// pintar su fila sin pedirlo de nuevo a la red (foto, nombre, insignias) — nunca el texto exacto
// que se tecleó, que es menos útil y podría incluir búsquedas que no llevaron a nadie.
const RECENTS_KEY = 'shuji-recent-searches';
const MAX_RECENTS = 8;
function loadRecents() {
  try {
    const list = JSON.parse(localStorage.getItem(RECENTS_KEY) || '[]');
    return Array.isArray(list) ? list : [];
  } catch { return []; }
}
function saveRecents(list) {
  try { localStorage.setItem(RECENTS_KEY, JSON.stringify(list)); } catch { /* localStorage puede fallar (privado/lleno); no es crítico */ }
}
function pushRecent(u) {
  const entry = { username: u.username, name: u.name, photo: u.photo ?? null, cover: u.cover ?? null, premium: !!u.premium, sponsored: !!u.sponsored, official: !!u.official, verified: !!u.verified, notable: !!u.notable };
  const list = [entry, ...loadRecents().filter((r) => r.username !== entry.username)].slice(0, MAX_RECENTS);
  saveRecents(list);
}
function removeRecent(username) {
  saveRecents(loadRecents().filter((r) => r.username !== username));
}

export function searchView(root) {
  const results = h('div', { class: 'list' });
  // «Recientes» va antes que «Tendencias» y que «Gente que quizás conozcas»: lo que la persona ya
  // buscó es lo primero que quiere volver a abrir. Por eso vive en su propio bloque, por delante.
  // Sin la clase «list»: esa lleva un relleno inferior de 96 px pensado para el final de la lista.
  const recentsBox = h('div', { class: 'recents-box' });
  const trending = h('div', { class: 'pad trend-wrap', hidden: true });
  let timer;
  let token = 0;
  let suggestions = null;
  let peek = null; // comunidades abiertas, debajo de la gente
  let trendingList = []; // etiquetas en tendencia: se filtran al escribir en la pestaña «Etiquetas»
  let scope = 'people'; // qué busca el campo: 'people' (personas), 'posts' (publicaciones), 'groups' (comunidades) o 'tags' (etiquetas)
  const removed = new Set(); // seguidas o quitadas en esta visita a la pantalla

  // Etiquetas en tendencia (6-dic): "descubrir sin saber el nombre de antemano", la parte del
  // pendiente de hashtags que seguía sin construir tras poder buscar una etiqueta a mano. Se
  // carga una sola vez y se deja visible encima de los resultados mientras el campo está vacío.
  async function loadTrending() {
    try {
      const { trending: list } = await api('GET', '/api/hashtags/trending');
      trendingList = list;
      if (!list.length) return;
      trending.replaceChildren(
        h('h2', { class: 'list-title' }, 'Tendencias'),
        h('div', { class: 'list' }, ...list.slice(0, 5).map(({ tag, label, count }) => tagRow(tag, usesText(count), label))),
      );
      trending.hidden = false;
    } catch { /* si falla, se omite en silencio: no es una pieza crítica de la pantalla */ }
  }
  loadTrending();

  function suggestionRow(s) {
    const u = s.user;
    const followBtn = h('button', { class: 'btn small follow', type: 'button', onClick: async (e) => {
      e.preventDefault();
      e.stopPropagation();
      followBtn.disabled = true;
      try {
        await api('POST', `/api/follow/${encodeURIComponent(u.username)}`, { on: true });
        toast(`Ahora sigues a ${u.name}`);
        removed.add(u.username);
        paintSuggestions();
      } catch (err) {
        toast(err.message, true);
        followBtn.disabled = false;
      }
    } }, 'Seguir');
    const dismissBtn = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Quitar sugerencia', onClick: (e) => { e.preventDefault(); e.stopPropagation(); removed.add(u.username); paintSuggestions(); } }, icon('close', 16));
    return h(
      'a',
      { class: 'row sugg', href: `#/u/${encodeURIComponent(u.username)}`, onClick: () => pushRecent(u) },
      avatar(u, { size: 52 }),
      h('div', { class: 'body' }, h('div', { class: 'name with-marks' }, ...nameWithMarks(u.name, u), sponsoredPill(u)), h('div', { class: 'sub' }, suggestionReason(s) || `@${u.username}`)),
      followBtn,
      dismissBtn,
    );
  }

  // Chip de "Recientes": 21-dic, tarde, pedido explícito de la persona viendo la pantalla real
  // ("quita lo del nombre, usuario, todo") — se quitó el nombre y el @usuario que llevaba la
  // primera versión (fila completa igual que una sugerencia) y se dejó solo el avatar, en una
  // tira horizontal deslizable (como los chips de "recientes" de otras apps), con una "X" pequeña
  // superpuesta para quitarlo. Tocar el avatar entero sigue llevando al perfil.
  function recentChip(u) {
    const dismissBtn = h('button', { class: 'recent-x', type: 'button', 'aria-label': `Quitar a ${u.name} de recientes`, onClick: (e) => { e.preventDefault(); e.stopPropagation(); removeRecent(u.username); paintSuggestions(); } }, icon('close', 11));
    return h(
      'a',
      { class: 'recent-chip', href: `#/u/${encodeURIComponent(u.username)}`, onClick: () => pushRecent(u), 'aria-label': u.name },
      avatar(u, { size: 56 }),
      dismissBtn,
    );
  }

  function paintSuggestions() {
    const recents = loadRecents();
    const list = (suggestions ?? []).filter((s) => !removed.has(s.user.username) && !recents.some((r) => r.username === s.user.username));
    recentsBox.replaceChildren(...(recents.length ? [
      h('div', { class: 'list-title-row' },
        h('h2', { class: 'list-title' }, 'Recientes'),
        h('button', { class: 'text-btn', type: 'button', onClick: () => { saveRecents([]); paintSuggestions(); } }, 'Borrar todo')),
      h('div', { class: 'recents-strip' }, ...recents.map(recentChip)),
    ] : []));
    recentsBox.style.display = recents.length ? '' : 'none';
    const blocks = [];
    if (list.length) {
      blocks.push(h('h2', { class: 'list-title' }, 'Gente que quizás conozcas'), ...list.map(suggestionRow));
    }
    blocks.push(inviteRow(root), peek ??= communityPeek(3));
    results.replaceChildren(...blocks);
  }

  async function loadSuggestions() {
    if (suggestions) {
      paintSuggestions();
      return;
    }
    if (!results.childElementCount) results.replaceChildren(skelRows(5));
    try {
      ({ suggestions } = await api('GET', '/api/users/suggestions'));
    } catch {
      suggestions = [];
    }
    paintSuggestions();
  }

  const input = h('input', {
    class: 'input',
    id: 'q',
    type: 'search',
    // 21-dic, tarde: placeholder recortado a un simple "Buscar" — la persona lo pidió varias veces
    // ("quita lo del nombre, usuario... ya aparece como buscar"): el título de la propia pantalla
    // ya dice "Buscar", así que deletrear aquí dentro "Nombre, @usuario o #etiqueta" era redundante.
    placeholder: 'Buscar',
    autocomplete: 'off',
    autocapitalize: 'none',
    onInput: () => {
      clearTimeout(timer);
      timer = setTimeout(run, 250);
    },
  });

  // Filas de «Etiquetas» y «Comunidades»: el mismo bloque que una persona (avatar o icono,
  // nombre, línea secundaria y acción a la derecha), para que las tres pestañas se lean igual.
  const usesText = (n) => `${n} ${n === 1 ? 'uso' : 'usos'} esta semana`;

  function tagRow(tag, sub, label = tag) {
    return h(
      'a',
      { class: 'row', href: `#/tag/${encodeURIComponent(tag)}` },
      h('span', { class: 'cs-ic' }, icon('hashtag', 22)),
      h('div', { class: 'body' }, h('div', { class: 'name' }, `#${label}`), h('div', { class: 'sub' }, sub)),
      h('span', { class: 'row-chev', 'aria-hidden': 'true' }, icon('back', 18)),
    );
  }

  // «Etiquetas»: la etiqueta escrita siempre aparece (lleva a su página), y debajo las tendencias
  // que la contienen, para encontrar una etiqueta sin conocer el nombre exacto.
  function runTags(raw) {
    token++;
    const tag = raw.replace(/^#/, '').trim().toLowerCase();
    results.replaceChildren();
    if (!tag) {
      results.append(h('div', { class: 'list-note' }, h('b', null, 'Busca una etiqueta'), h('span', null, 'Escribe su nombre, con o sin #.')));
      return;
    }
    results.append(tagRow(tag, 'Ver publicaciones con esta etiqueta'));
    // las etiquetas se guardan sin tildes: «música» también encuentra «musica»
    const key = foldText(tag);
    for (const { tag: other, count, label } of trendingList) {
      const otherKey = foldText(other);
      if (otherKey !== key && otherKey.includes(key)) results.append(tagRow(other, usesText(count), label));
    }
  }

  // «Comunidades»: solo las verificadas que aceptan miembros nuevos (la misma consulta de «Comunidades»).
  async function runGroups(raw) {
    const mine = ++token;
    try {
      const { groups } = await api('GET', `/api/groups/discover?q=${encodeURIComponent(raw)}`);
      if (mine !== token) return;
      results.replaceChildren();
      if (!groups.length) results.append(h('div', { class: 'list-note' }, h('b', null, raw ? 'Sin resultados' : 'Todavía no hay comunidades'), h('span', null, raw ? `No hay comunidades con «${raw}» que se puedan unir.` : 'Cuando un grupo grande se abra a todo el mundo, saldrá aquí.')));
      for (const g of groups) results.append(communityRow(g));
    } catch (err) {
      if (mine === token) results.replaceChildren(h('p', { class: 'error pad' }, err.message));
    }
  }

  // «Publicaciones»: lo que dicen, con lo buscado resaltado; al llegar al final se cargan más.
  const moreEnd = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) runPosts(input.value.trim(), nextPost); }, { rootMargin: '400px' });
  let nextPost = null;
  function postRow(p, q) {
    const pic = p.kind === 'video' ? (p.cover ? h('img', { src: p.cover, alt: '', loading: 'lazy' }) : null) : p.kind === 'image' ? h('img', { src: `${p.media}?thumb=1&v=${p.thumbV ?? 0}`, alt: '', loading: 'lazy', decoding: 'async' }) : null;
    const text = p.caption.replace(/\s+/g, ' ');
    return h('a', { class: 'row post-hit', href: `#/post/${p.id}` },
      avatar(p.user, { size: 44 }),
      h('div', { class: 'body' }, h('div', { class: 'name with-marks' }, ...nameWithMarks(p.user.name, p.user), h('time', null, agoShort(p.at))), h('p', null, ...(text ? snippet(text, q.split(/\s+/)[0], 60) : [p.location]))),
      pic && h('span', { class: 'ph-pic' }, pic));
  }
  async function runPosts(raw, before = null) {
    moreEnd.disconnect();
    const mine = ++token;
    if (raw.length < 2) { results.replaceChildren(h('div', { class: 'list-note' }, h('b', null, 'Busca publicaciones'), h('span', null, 'Por lo que dicen o por el lugar.'))); return; }
    if (!before) results.replaceChildren(skelRows(4));
    try {
      const { posts, next } = await api('GET', `/api/search/posts?q=${encodeURIComponent(raw)}${before ? `&before=${before}` : ''}`);
      if (mine !== token) return;
      if (!before) results.replaceChildren();
      results.append(...posts.map((p) => postRow(p, raw)));
      if (!results.childElementCount && next == null) results.append(h('div', { class: 'list-note' }, h('b', null, 'Sin resultados'), h('span', null, `Ninguna publicación dice «${raw}».`)));
      nextPost = next;
      if (next == null) return;
      const end = h('div', { class: 'fsentinel', 'aria-hidden': 'true' });
      results.append(end);
      moreEnd.observe(end);
    } catch (err) { if (mine === token) results.replaceChildren(h('p', { class: 'error pad' }, err.message)); }
  }

  async function run() {
    const raw = input.value.trim();
    // El bloque de tendencias se ve con el campo vacío en «Personas» y «Etiquetas»; en «Comunidades» no aplica.
    trending.style.display = raw || scope === 'groups' || scope === 'posts' ? 'none' : '';
    explore.style.display = raw || scope !== 'people' ? 'none' : '';
    // «Recientes» solo se ve en la vista de sugerencias de «Personas»: paintSuggestions lo muestra si hay.
    recentsBox.style.display = 'none';
    if (scope === 'groups') return runGroups(raw);
    if (scope === 'tags') return runTags(raw);
    if (scope === 'posts') return runPosts(raw);
    // Un # al principio busca una etiqueta, no una persona: lleva directo a la pantalla de esa
    // etiqueta (la misma que ya se abre al tocar un #hashtag en el pie de foto de una
    // publicación), en vez de intentar encontrar a alguien llamado así.
    if (raw.startsWith('#')) {
      const tag = raw.slice(1).trim();
      const mine = ++token;
      results.replaceChildren();
      if (tag.length < 1) {
        results.append(h('div', { class: 'list-note' }, h('b', null, 'Buscar una etiqueta'), h('span', null, 'Escribe el nombre de la etiqueta después del #.')));
        return;
      }
      if (mine !== token) return;
      results.append(
        h(
          'a',
          { class: 'row', href: `#/tag/${encodeURIComponent(tag)}` },
          icon('hashtag', 22),
          h('div', { class: 'body' }, h('div', { class: 'name' }, `#${tag}`), h('div', { class: 'sub' }, 'Ver publicaciones con esta etiqueta')),
          h('span', { class: 'row-chev', 'aria-hidden': 'true' }, icon('back', 18)),
        ),
      );
      return;
    }
    const q = raw.replace(/^@/, '');
    const mine = ++token;
    if (q.length < 2) {
      loadSuggestions();
      return;
    }
    try {
      const { users } = await api('GET', `/api/users?q=${encodeURIComponent(q)}`);
      if (mine !== token) return;
      results.replaceChildren();
      if (users.length === 0) results.append(h('div', { class: 'list-note' }, h('b', null, 'Sin resultados'), h('span', null, `No encontramos a nadie con «${q}».`), h('button', { class: 'btn soft small', type: 'button', onClick: () => setScope('posts') }, 'Buscar en publicaciones')));
      for (const u of users) {
        results.append(
          h(
            'a',
            { class: 'row', href: `#/u/${encodeURIComponent(u.username)}`, onClick: () => pushRecent(u) },
            avatar(u, { size: 52, presence: true }),
            h('div', { class: 'body' }, h('div', { class: 'name with-marks' }, ...nameWithMarks(u.name, u), sponsoredPill(u)), h('div', { class: 'sub' }, `@${u.username}`)),
            h('span', { class: 'row-chev', 'aria-hidden': 'true' }, icon('back', 18)),
          ),
        );
      }
    } catch (err) {
      results.replaceChildren(h('p', { class: 'error pad' }, err.message));
    }
  }

  // Qué busca el campo: personas (lo de siempre), comunidades verificadas o etiquetas. Son
  // pestañas del mismo selector que ya usa la app; cambiar de pestaña repite la búsqueda con lo escrito.
  const scopeBtns = [['people', 'Personas'], ['posts', 'Publicaciones'], ['groups', 'Comunidades'], ['tags', 'Etiquetas']].map(([id, label]) => h(
    'button',
    { type: 'button', 'data-scope': id, 'aria-pressed': String(id === scope), onClick: () => setScope(id) },
    label,
  ));

  function setScope(id) {
    if (id === scope) return;
    scope = id;
    for (const b of scopeBtns) b.setAttribute('aria-pressed', String(b.dataset.scope === id));
    root.querySelector('.search-scope [aria-pressed="true"]')?.scrollIntoView({ block: 'nearest', inline: 'center' });
    clearTimeout(timer);
    run();
  }

  // Explorar (2-ene), como en Instagram y como pide la especificación para la pestaña de la lupa: debajo de
  // las tendencias y la gente, una cuadrícula de publicaciones de «Para ti» para descubrir sin saber qué
  // buscar. Se carga una vez y solo se ve con el campo vacío en «Personas».
  const explore = h('div', { class: 'explore', hidden: true });
  (async () => {
    try {
      const { posts } = await api('GET', `/api/feed?tab=foryou&seed=${Math.random().toString(36).slice(2)}`);
      const media = (posts ?? []).filter((p) => !p.mine && p.media && (p.kind === 'image' || p.kind === 'video')).slice(0, 30); // lo propio ya está en tu perfil
      if (!media.length) return;
      const { thumb } = await import('./views-feed.js');
      explore.replaceChildren(h('h2', { class: 'list-title pad' }, 'Explorar'), h('div', { class: 'pgrid' }, ...media.map(thumb)));
      explore.hidden = false;
    } catch { /* sin conexión o sin publicaciones: la pantalla sigue sin esta parte */ }
  })();

  root.append(
    h('header', { class: 'top' }, h('h1', null, 'Buscar')),
    // 21-dic, tarde: se quita la lupa de dentro del campo (pedido de la persona: "ya está lo de
    // buscar afuera" — la pestaña "Buscar" de abajo ya lleva su propio icono de lupa, así que
    // repetirla dentro del campo era redundante).
    h('div', { class: 'pad search-wrap' }, h('label', { class: 'sr-only', for: 'q' }, 'Buscar personas, publicaciones, comunidades o etiquetas'), h('div', { class: 'search-field' }, input)),
    h('div', { class: 'pad' }, h('div', { class: 'search-scope', role: 'group', 'aria-label': 'Qué buscar' }, ...scopeBtns)),
    recentsBox,
    trending,
    results,
    explore,
  );
  run();
  if (matchMedia('(pointer: fine)').matches) input.focus(); // en un móvil taparía las tendencias con el teclado
}
