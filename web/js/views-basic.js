// Pantallas: acceso, lista de chats y búsqueda.
import { api, bus, refreshChats, refreshGroups, store } from './core.js';
import { APP_NAME, avatar, businessMark, foldText, groupIcon, h, icon, nameWithMarks, notableMark, officialMark, personVerifiedMark, premiumStar, deletedLabel, previewBody, shortTime, sponsoredPill, toast, verifiedMark } from './dom.js';
import { noteBubble } from './decor.js';
import { draftOf } from './drafts.js';
import { storiesRow } from './views-stories.js';
import { openSheet } from './sheet.js';

// ---------- acceso ----------
export function authView(root, mode) {
  const registering = mode === 'registro';
  const error = h('p', { class: 'error', role: 'alert' });
  // El espaciado de arriba del botón lo pone `.auth-card .btn.primary` en app.css (con
  // !important, de una pasada vieja) — no un estilo en línea aquí, para que no haya dos lugares
  // distintos diciendo cuánto margen lleva y se vuelvan a desincronizar como pasó el 13-dic.
  const submit = h('button', { class: 'btn primary block', type: 'submit' }, registering ? 'Crear cuenta' : 'Entrar');

  const name = h('input', { class: 'input', id: 'f-name', autocomplete: 'name', maxlength: '40', required: true });
  const user = h('input', { class: 'input', id: 'f-user', autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false', maxlength: '20', required: true });
  const pass = h('input', { class: 'input', id: 'f-pass', type: 'password', autocomplete: registering ? 'new-password' : 'current-password', minlength: registering ? '8' : null, required: true });
  const termsOk = h('input', { type: 'checkbox', id: 'f-terms', 'aria-labelledby': 'f-terms-l' });

  // Fecha de nacimiento (13-dic: el selector nativo de calendario era difícil de usar en el
  // teléfono — hay que acertarle a flechitas pequeñas o abrir un calendario entero solo para poner
  // el año. Se cambia por tres listas (día/mes/año), como hacen Instagram y Facebook en su
  // registro: se elige tocando, sin calendario. `birth` sigue siendo el valor real (oculto) que
  // usa la validación y el envío, armado a partir de las tres listas.
  const thisYear = new Date().getFullYear();
  const maxBirthYear = thisYear - 16; // hay que tener al menos 16 años
  const minBirthYear = thisYear - 100;
  const birth = h('input', { type: 'hidden', id: 'f-birth' });
  const daySel = h(
    'select',
    { class: 'input date-part', 'aria-label': 'Día' },
    h('option', { value: '' }, 'Día'),
    ...Array.from({ length: 31 }, (_, i) => h('option', { value: String(i + 1) }, String(i + 1))),
  );
  const monthNames = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  const monthSel = h(
    'select',
    { class: 'input date-part', 'aria-label': 'Mes' },
    h('option', { value: '' }, 'Mes'),
    ...monthNames.map((m, i) => h('option', { value: String(i + 1) }, m)),
  );
  const yearSel = h(
    'select',
    { class: 'input date-part', 'aria-label': 'Año' },
    h('option', { value: '' }, 'Año'),
    ...Array.from({ length: maxBirthYear - minBirthYear + 1 }, (_, i) => maxBirthYear - i).map((y) => h('option', { value: String(y) }, String(y))),
  );
  const syncBirth = () => {
    birth.value = daySel.value && monthSel.value && yearSel.value
      ? `${yearSel.value}-${monthSel.value.padStart(2, '0')}-${daySel.value.padStart(2, '0')}`
      : '';
  };
  daySel.onchange = monthSel.onchange = yearSel.onchange = syncBirth;
  // Cada lista va envuelta en su propio div (13-dic, "las flechitas son las del navegador por
  // defecto"): así se le puede quitar la flecha nativa a cada <select> y dibujar una propia con
  // el mismo trazo que el resto de los íconos de la app, en vez de la que pone el navegador.
  const datePartWrap = (sel) => h('div', { class: 'date-part-wrap' }, sel);
  const birthField = h(
    'div',
    { class: 'field' },
    h('span', null, 'Fecha de nacimiento'),
    h('div', { class: 'date-parts' }, datePartWrap(daySel), datePartWrap(monthSel), datePartWrap(yearSel)),
    birth,
  );

  const field = (label, input, hint, iconName) =>
    h(
      'label',
      { class: iconName ? 'field has-icon' : 'field', for: input.id },
      h('span', null, label),
      iconName
        ? h('div', { class: 'field-input-wrap' }, h('span', { class: 'f-ic', 'aria-hidden': 'true' }, icon(iconName, 18)), input)
        : input,
      hint && h('p', { class: 'hint' }, hint),
    );

  // Campos de usuario/contraseña (corregido 9-dic, con la imagen real de referencia en mano):
  // sencillos, con su etiqueta encima ("Usuario"/"Contraseña") y sin icono dentro — tal como se
  // ve en la imagen que la persona mandó. Se había probado antes una versión solo con icono y sin
  // etiqueta; se deshizo porque no es lo que la referencia mostraba.
  const userField = field('Usuario', user);

  // (13-dic: se quitan los textos de ayuda bajo los campos — placeholder, formato de usuario,
  // longitud mínima, edad mínima — la persona los pidió fuera por innecesarios/recargados; la
  // validación real sigue intacta, solo ya no se explica por adelantado.)
  // Botón de "mostrar contraseña" (13-dic, "fijarse en cosas que pueden molestar"): escribir una
  // contraseña a ciegas, sobre todo en el teléfono, es de lo que más hace que la gente se
  // equivoque y no entienda por qué falla el formulario. Casi todas las apps grandes lo tienen.
  const passToggle = h(
    'button',
    {
      type: 'button',
      class: 'f-toggle',
      'aria-label': 'Mostrar contraseña',
      onClick: () => {
        const show = pass.type === 'password';
        pass.type = show ? 'text' : 'password';
        passToggle.setAttribute('aria-label', show ? 'Ocultar contraseña' : 'Mostrar contraseña');
        passToggle.replaceChildren(icon(show ? 'eye-off' : 'eye', 18));
      },
    },
    icon('eye', 18),
  );
  const passField = h(
    'label',
    { class: 'field has-icon-right', for: pass.id },
    h('span', null, 'Contraseña'),
    h('div', { class: 'field-input-wrap' }, pass, passToggle),
  );

  const form = h(
    'form',
    {
      novalidate: true,
      onSubmit: async (e) => {
        e.preventDefault();
        error.textContent = '';
        if (registering) {
          // Se revisa todo de una vez y se dice qué falta (antes solo se mencionaban la fecha y los términos,
          // y el nombre, el usuario y la contraseña solo se descubrían después, en el servidor).
          const missing = [
            [!name.value.trim(), name, 'tu nombre'],
            [!user.value.trim(), user, 'un usuario'],
            [!pass.value, pass, 'una contraseña'],
            [!birth.value, birth, 'tu fecha de nacimiento'],
            [!termsOk.checked, termsOk, 'aceptar los términos de uso'],
          ].filter(([isMissing]) => isMissing);
          if (missing.length) {
            const words = missing.map(([, , what]) => what);
            const list = words.length > 1 ? `${words.slice(0, -1).join(', ')} y ${words.at(-1)}` : words[0];
            error.textContent = `Para crear tu cuenta falta: ${list}.`;
            missing[0][1].focus(); // el cursor va al primer campo que falta
            return;
          }
        }
        submit.disabled = true;
        try {
          const data = registering
            ? { name: name.value, username: user.value.trim().toLowerCase(), password: pass.value, birthDate: birth.value, acceptedTerms: true }
            : { username: user.value.trim().toLowerCase(), password: pass.value };
          const { user: me } = await api('POST', registering ? '/api/register' : '/api/login', data);
          store.me = me;
          bus.emit('login');
        } catch (err) {
          error.textContent = err.message;
          submit.disabled = false;
        }
      },
    },
    registering && field('Tu nombre', name),
    userField,
    passField,
    registering && birthField,
    registering && h('div', { class: 'consent' },
      h('label', { class: 'consent-row' }, termsOk, h('span', null, 'He leído y acepto los ', h('a', { href: '/terminos.html', target: '_blank', rel: 'noopener' }, 'términos de uso'), ' y la ', h('a', { href: '/privacidad.html', target: '_blank', rel: 'noopener' }, 'política de privacidad'), '.'))),
    error,
    submit,
  );

  // Primera impresión (corregido 9-dic, con la imagen real de referencia que mandó la persona):
  // tras varias vueltas (estilo calcado de X el 29-nov, un corte diagonal + shuriken gigante el
  // 6-dic, sobrio total tipo banco el 6-dic, y un primer intento propio morado/granate el 9-dic —
  // todos rechazados o corregidos), la persona volvió a mandar la imagen original que había
  // señalado desde el principio ("idea_portada_1.png"): estrella blanca flotando sin placa detrás,
  // brillos de esquina en rojo/rosa (arriba-izquierda) y cian/turquesa (abajo-derecha), el nombre
  // en degradado de esos mismos dos colores con una línea de acento debajo, y los campos con su
  // etiqueta encima, sin icono dentro. Se implementa tal cual la imagen, sin inventar nada más.
  const w1 = APP_NAME.slice(0, 3);
  const w2 = APP_NAME.slice(3);
  root.classList.add('fixed');
  root.append(
    h(
      'div',
      { class: `auth v2${registering ? ' reg' : ''}` },
      h('div', { class: 'auth-glow g1', 'aria-hidden': 'true' }),
      h('div', { class: 'auth-glow g2', 'aria-hidden': 'true' }),
      h(
        'div',
        { class: 'auth-hero' },
        h('div', { class: 'logo-wrap' }, h('img', { class: 'logo', src: '/logo.svg', alt: '', width: '30', height: '30' })),
        h('h1', { class: 'word' }, h('span', { class: 'w1' }, w1), w2 && h('span', { class: 'w2' }, w2)),
        h('div', { class: 'word-underline' }),
        h('p', { class: 'lead' }, registering ? 'Crea tu cuenta y empieza a hablar con tu gente.' : 'Habla con tus amigos, comparte fotos y vídeos y únete a grupos.'),
      ),
      h(
        'div',
        { class: 'auth-card' },
        form,
        // 13-dic: se quita la pestaña-píldora (Entrar/Crear cuenta) por el esquema que usan
        // Instagram y WhatsApp — un solo formulario y, debajo, un enlace para cambiar de modo. Se
        // quita también "Gratis y sin anuncios": era redundante con la frase de arriba ("Sin
        // anuncios, sin vueltas") y sonaba a texto publicitario metido dentro del formulario.
        h(
          'p',
          { class: 'switch-mode' },
          registering ? '¿Ya tienes cuenta? ' : '¿No tienes cuenta? ',
          h('a', { href: registering ? '#/entrar' : '#/registro' }, registering ? 'Entra' : 'Regístrate'),
        ),
      ),
    ),
  );
  (registering ? name : user).focus();
}

// ---------- lista de chats ----------
export async function chatsView(root) {
  const list = h('div', { class: 'list enter' });
  setTimeout(() => list.classList.remove('enter'), 900); // la entrada se anima una vez, no en cada repintado
  // Lo tuyo primero: tu nota va dentro de la misma fila, justo después de «Tu historia» y «Añadir».
  // Las notas de los demás van al final, después de sus historias.
  const ownNote = h('div', { class: 'notes-row', 'aria-label': 'Tu nota' });
  const notes = h('div', { class: 'notes-row', 'aria-label': 'Notas de otras personas' });
  const stories = storiesRow({ ownNote });
  // Un solo control de segmentos, arriba de la lista: Todos · No leídos · Solicitudes. Así la lista
  // tiene una sola forma de filtrarse (antes eran dos filas de pestañas apiladas). Se recuerda la
  // última elección en la pestaña.
  let filter = 'all';
  try { const saved = sessionStorage.getItem('chatsFilter'); if (['unread', 'requests', 'archived'].includes(saved)) filter = saved; } catch {}
  const segments = h('div', { class: 'chat-segments', role: 'tablist', 'aria-label': 'Ver chats' });
  // "No leído" es lo que tiene mensajes sin leer o lo que marcaste tú a mano. Los archivados salen de la lista normal (26-dic).
  const isUnread = (c) => !c.prefs?.archived && (c.unread > 0 || !!c.prefs?.markedUnread);
  const isArchived = (c) => !!c.prefs?.archived;
  const count = (n) => (n > 99 ? '99+' : String(n));
  const paintSegments = () => {
    const unreadCount = store.chats.filter(isUnread).length;
    const requests = store.chatRequests.length;
    const seg = (id, label) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(filter === id), onClick: () => { filter = id; try { sessionStorage.setItem('chatsFilter', id); } catch {} paint(); } }, label);
    segments.replaceChildren(
      seg('all', 'Todos'),
      seg('unread', unreadCount ? `No leídos · ${count(unreadCount)}` : 'No leídos'),
      seg('requests', requests ? `Solicitudes · ${count(requests)}` : 'Solicitudes'),
    );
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
      list.append(h('div', { class: 'empty' }, h('h2', null, 'Sin solicitudes'), h('p', null, 'Aquí aparecerán los mensajes de personas que no sigues, hasta que decidas aceptarlas.')));
      return;
    }
    for (const r of store.chatRequests) {
      list.append(
        h(
          'div',
          { class: 'row req-item' },
          h('a', { class: 'av', href: `#/chat/${encodeURIComponent(r.user.username)}`, 'aria-label': `Ver la conversación con ${r.user.name}` }, avatar(r.user, { size: 52 })),
          h('a', { class: 'body', href: `#/chat/${encodeURIComponent(r.user.username)}` }, h('div', { class: 'name with-marks' }, ...nameWithMarks(r.user.name, r.user)), h('div', { class: 'sub' }, previewBody(r.preview))),
          h('div', { class: 'req-actions' },
            h('button', { class: 'btn line small', type: 'button', onClick: () => respondToRequest(r.user.username, false) }, 'Rechazar'),
            h('button', { class: 'btn primary small', type: 'button', onClick: () => respondToRequest(r.user.username, true) }, 'Aceptar')),
        ),
      );
    }
  };

  // Orden de la pantalla: título y acción principal, buscador, personas (historias y notas), filtro y lista.
  const search = h('a', { class: 'chat-search', href: '#/buscar', 'aria-label': 'Buscar personas' }, icon('search', 18), h('span', null, 'Buscar'));
  root.append(
    h('header', { class: 'top chats-top' }, h('h1', null, 'Chats'), h('a', { class: 'icon-btn', href: '#/buscar', 'aria-label': 'Nuevo mensaje' }, icon('edit'))),
    h('div', { class: 'chats-search-wrap' }, search),
    h('div', { class: 'rail' }, stories.el, notes),
    h('div', { class: 'chat-segments-wrap' }, segments),
    list,
  );

  // Notas de la gente con quien hablas (duran 24 horas), como en Instagram.
  const paintNotes = (data) => {
    const mine = data?.mine ?? null;
    const me = h('a', { class: 'nitem me', href: '#/perfil/nota', 'aria-label': mine ? 'Tu nota' : 'Crear una nota' }, mine ? noteBubble(mine, { compact: true }) : h('span', { class: 'note ghost', 'aria-hidden': 'true' }, 'Nota…'), h('span', { class: 'av' }, avatar(store.me, { size: 62 })), h('small', null, 'Tu nota'));
    ownNote.replaceChildren(me);
    notes.replaceChildren(...(data?.notes ?? []).map((n) => h('a', { class: 'nitem', href: `#/chat/${encodeURIComponent(n.user.username)}` }, noteBubble(n.note, { compact: true, mention: n.mentionsMe }), h('span', { class: 'av' }, avatar(n.user, { size: 62 })), h('small', null, n.mentionsMe ? 'Te mencionó' : n.user.name))));
  };
  paintNotes(null);
  const loadNotes = () => api('GET', '/api/notes').then(paintNotes).catch(() => {});
  loadNotes();
  const offNotes = [bus.on('mention', loadNotes), bus.on('reconnected', loadNotes)];

  // Mantener pulsada una fila (o clic derecho) abre sus acciones, como en WhatsApp (26-dic).
  const attachRowActions = (row, c) => {
    let timer = 0;
    let opened = false;
    const stop = () => clearTimeout(timer);
    row.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      opened = false;
      stop();
      timer = setTimeout(() => { opened = true; navigator.vibrate?.(10); openRowActions(c); }, 450);
    });
    for (const type of ['pointerup', 'pointerleave', 'pointercancel']) row.addEventListener(type, stop);
    // Si la pulsación ya abrió las acciones, el clic que viene después no debe abrir el chat.
    row.addEventListener('click', (e) => { if (opened) { e.preventDefault(); opened = false; } }, true);
    row.addEventListener('contextmenu', (e) => { e.preventDefault(); stop(); openRowActions(c); });
  };

  // Acciones de un chat: fijar arriba, marcar como leído o no leído, y archivar.
  const openRowActions = (c) => {
    const pinned = c.prefs?.pinnedAt != null;
    const archived = isArchived(c);
    const marked = !!c.prefs?.markedUnread;
    const send = async (body, okText) => {
      try {
        await api('POST', `/api/chats/${encodeURIComponent(c.user.username)}/prefs`, body);
        await refreshChats();
        if (okText) toast(okText);
      } catch (err) {
        toast(err.message, true);
      }
    };
    let close = () => {};
    const act = (label, ic, run) => h('button', { class: 'menu-item', type: 'button', onClick: () => { close(); run(); } }, icon(ic, 20), label);
    const options = [
      act(pinned ? 'Dejar de fijar' : 'Fijar arriba', 'pin', () => send({ pinned: !pinned }, pinned ? 'Chat desfijado' : 'Chat fijado arriba')),
      c.unread > 0
        ? act('Marcar como leído', 'check', () => send({ read: true }))
        : act(marked ? 'Quitar la marca de no leído' : 'Marcar como no leído', 'chat', () => send({ unread: !marked })),
      act(archived ? 'Desarchivar' : 'Archivar', 'archive', () => send({ archived: !archived }, archived ? 'Chat desarchivado' : 'Chat archivado')),
    ];
    close = openSheet(root, c.user.name, h('div', { class: 'row-actions' }, ...options));
  };

  const chatRow = (c) => {
    const href = `#/chat/${encodeURIComponent(c.user.username)}`;
    const draft = draftOf(`u:${c.user.username}`);
    const lastText = draft ? [h('span', { class: 'draft' }, 'Borrador: '), draft] : c.requestSentByMe ? 'Solicitud de mensaje enviada' : c.last.deleted ? deletedLabel(c.last.mine ? 'me' : 'sender') : (c.last.mine ? 'Tú: ' : '') + previewBody(c.last.body);
    const pinned = c.prefs?.pinnedAt != null;
    const markedOnly = !!c.prefs?.markedUnread && !(c.unread > 0);
    const row = h(
      'a',
      { class: `row chat-row${c.unread > 0 ? ' unread' : ''}${pinned ? ' pinned' : ''}`, href, 'aria-current': location.hash === href ? 'page' : null },
      avatar(c.user, { size: 52, presence: true }),
      h('div', { class: 'body' }, h('div', { class: 'name with-marks' }, ...nameWithMarks(c.user.name, c.user)), h('div', { class: `sub${c.unread ? ' strong' : ''}${c.requestSentByMe ? ' muted-italic' : ''}` }, lastText)),
      h(
        'div',
        { class: 'meta' },
        h('span', { class: 'time-line' }, pinned && h('span', { class: 'pin-mark', title: 'Fijado', 'aria-label': 'Fijado' }, icon('pin', 13)), h('span', null, shortTime(c.last.at))),
        c.unread > 0 && h('span', { class: 'badge', 'aria-label': `${c.unread} sin leer` }, c.unread > 99 ? '99+' : c.unread),
        markedOnly && h('span', { class: 'dot-unread', 'aria-label': 'Marcado como no leído' }),
      ),
    );
    attachRowActions(row, c);
    return row;
  };

  const paint = () => {
    list.replaceChildren();
    // Si ya no quedan archivados (los desarchivaste o te escribieron), la pestaña desaparece sola.
    if (filter === 'archived' && !store.chats.some(isArchived)) filter = 'all';
    paintSegments();
    if (filter === 'requests') {
      paintRequestsList();
      return;
    }
    // Como WhatsApp: los archivados son una fila arriba de la lista, con su cuenta, no una pestaña más.
    const archivedCount = store.chats.filter(isArchived).length;
    const goTo = (id) => { filter = id; try { sessionStorage.setItem('chatsFilter', id); } catch {} paint(); };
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
          h('a', { class: 'btn primary', href: '#/buscar' }, 'Buscar a alguien'),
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
    for (const c of [...pinnedRows, ...restRows]) list.append(chatRow(c));
  };

  paint();
  const off = [bus.on('chats', paint), bus.on('chatRequests', paint), bus.on('draft', paint)];
  window.addEventListener('hashchange', paint);
  refreshChats().catch(() => {});
  return () => {
    off.forEach((f) => f());
    offNotes.forEach((f) => f());
    stories.destroy();
    window.removeEventListener('hashchange', paint);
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
      list.append(h('div', { class: 'empty' }, h('h2', null, 'Sin solicitudes'), h('p', null, 'Aquí aparecerán los mensajes de personas que no sigues, hasta que decidas aceptarlas.')));
      return;
    }
    for (const r of store.chatRequests) {
      list.append(
        h(
          'div',
          { class: 'row req-item' },
          h('a', { class: 'av', href: `#/chat/${encodeURIComponent(r.user.username)}`, 'aria-label': `Ver la conversación con ${r.user.name}` }, avatar(r.user, { size: 52 })),
          h('a', { class: 'body', href: `#/chat/${encodeURIComponent(r.user.username)}` }, h('div', { class: 'name with-marks' }, ...nameWithMarks(r.user.name, r.user)), h('div', { class: 'sub' }, previewBody(r.preview))),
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
function suggestionReason(s) {
  if (s.mutualFollows > 0) {
    const extra = s.mutualFollows - 1;
    return `${s.sampleMutual ?? 'Alguien que sigues'}${extra > 0 ? ` y ${extra} más` : ''} ${s.mutualFollows === 1 ? 'sigue' : 'seguís'} a esta persona`;
  }
  if (s.sharedGroups > 0) {
    const extra = s.sharedGroups - 1;
    return `También está en ${s.sampleGroup ?? 'un grupo tuyo'}${extra > 0 ? ` y ${extra} más` : ''}`;
  }
  return '';
}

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
  let trendingList = []; // etiquetas en tendencia: se filtran al escribir en la pestaña «Etiquetas»
  let scope = 'people'; // qué busca el campo: 'people' (personas), 'groups' (comunidades) o 'tags' (etiquetas)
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
        h('div', { class: 'chips row' }, ...list.map(({ tag, count }) => h('a', { class: 'chip', href: `#/tag/${encodeURIComponent(tag)}` }, `#${tag}`, h('small', null, ` · ${count}`)))),
      );
      trending.hidden = false;
    } catch { /* si falla, se omite en silencio: no es una pieza crítica de la pantalla */ }
  }
  loadTrending();

  function suggestionRow(s) {
    const u = s.user;
    const followBtn = h('button', { class: 'btn follow', type: 'button', onClick: async (e) => {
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
    if (!blocks.length) {
      blocks.push(h('div', { class: 'list-note' }, h('b', null, 'Encuentra a tu gente'), h('span', null, 'Escribe al menos 2 letras de su nombre o @usuario.')));
    }
    results.replaceChildren(...blocks);
  }

  async function loadSuggestions() {
    if (suggestions) {
      paintSuggestions();
      return;
    }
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

  function tagRow(tag, sub) {
    return h(
      'a',
      { class: 'row', href: `#/tag/${encodeURIComponent(tag)}` },
      icon('hashtag', 22),
      h('div', { class: 'body' }, h('div', { class: 'name' }, `#${tag}`), h('div', { class: 'sub' }, sub)),
      h('span', { class: 'row-chev', 'aria-hidden': 'true' }, icon('back', 18)),
    );
  }

  // Una comunidad verificada que todavía no tienes: se une desde aquí, igual que en «Comunidades».
  function groupRow(g) {
    const joinBtn = h('button', { class: 'btn follow', type: 'button', disabled: g.full ? true : null }, g.full ? 'Lleno' : 'Unirme');
    joinBtn.addEventListener('click', async (e) => {
      e.preventDefault();
      joinBtn.disabled = true;
      try {
        const res = await api('POST', `/api/groups/discover/${g.id}/join`);
        await refreshGroups().catch(() => {});
        location.hash = `#/grupo/${res.group.id}`;
        toast(`Te uniste a ${g.name}`);
      } catch (err) {
        toast(err.message, true);
        joinBtn.disabled = Boolean(g.full);
      }
    });
    return h(
      'div',
      { class: 'row gres' },
      groupIcon(g, 52),
      h('div', { class: 'body' }, h('div', { class: 'name' }, h('span', { class: 'gname' }, g.name), verifiedMark(g)), h('div', { class: 'sub' }, sponsoredPill(g), ` ${g.members} personas${g.description ? ` · ${g.description}` : ''}`)),
      joinBtn,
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
    for (const { tag: other, count } of trendingList) {
      const otherKey = foldText(other);
      if (otherKey !== key && otherKey.includes(key)) results.append(tagRow(other, usesText(count)));
    }
  }

  // «Comunidades»: solo las verificadas que aceptan miembros nuevos (la misma consulta de «Comunidades»).
  async function runGroups(raw) {
    const mine = ++token;
    if (raw.length < 2) {
      results.replaceChildren(h('div', { class: 'list-note' }, h('b', null, 'Busca una comunidad'), h('span', null, 'Escribe al menos 2 letras de su nombre.'), h('a', { class: 'btn follow', href: '#/comunidades' }, 'Ver comunidades destacadas')));
      return;
    }
    try {
      const { groups } = await api('GET', `/api/groups/discover?q=${encodeURIComponent(raw)}`);
      if (mine !== token) return;
      results.replaceChildren();
      if (!groups.length) results.append(h('div', { class: 'list-note' }, h('b', null, 'Sin resultados'), h('span', null, `No hay comunidades con «${raw}» que se puedan unir.`)));
      for (const g of groups) results.append(groupRow(g));
    } catch (err) {
      if (mine === token) results.replaceChildren(h('p', { class: 'error pad' }, err.message));
    }
  }

  async function run() {
    const raw = input.value.trim();
    // El bloque de tendencias se ve con el campo vacío en «Personas» y «Etiquetas»; en «Comunidades» no aplica.
    trending.style.display = raw || scope === 'groups' ? 'none' : '';
    // «Recientes» solo se ve en la vista de sugerencias de «Personas»: paintSuggestions lo muestra si hay.
    recentsBox.style.display = 'none';
    if (scope === 'groups') return runGroups(raw);
    if (scope === 'tags') return runTags(raw);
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
      if (users.length === 0) results.append(h('div', { class: 'list-note' }, h('b', null, 'Sin resultados'), h('span', null, `No encontramos a nadie con «${q}».`)));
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

  // Qué busca el campo: personas (lo de siempre), comunidades verificadas o etiquetas. Son tres
  // pestañas del mismo selector que ya usa la app; cambiar de pestaña repite la búsqueda con lo escrito.
  const scopeBtns = [['people', 'Personas'], ['groups', 'Comunidades'], ['tags', 'Etiquetas']].map(([id, label]) => h(
    'button',
    { type: 'button', 'data-scope': id, 'aria-pressed': String(id === scope), onClick: () => setScope(id) },
    label,
  ));

  function setScope(id) {
    if (id === scope) return;
    scope = id;
    for (const b of scopeBtns) b.setAttribute('aria-pressed', String(b.dataset.scope === id));
    clearTimeout(timer);
    run();
  }

  root.append(
    h('header', { class: 'top' }, h('h1', null, 'Buscar')),
    // 21-dic, tarde: se quita la lupa de dentro del campo (pedido de la persona: "ya está lo de
    // buscar afuera" — la pestaña "Buscar" de abajo ya lleva su propio icono de lupa, así que
    // repetirla dentro del campo era redundante).
    h('div', { class: 'pad search-wrap' }, h('label', { class: 'sr-only', for: 'q' }, 'Buscar personas, comunidades o etiquetas'), h('div', { class: 'search-field' }, input)),
    h('div', { class: 'pad' }, h('div', { class: 'seg search-scope', role: 'group', 'aria-label': 'Qué buscar' }, ...scopeBtns)),
    recentsBox,
    trending,
    results,
  );
  run();
  input.focus();
}
