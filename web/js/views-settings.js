// Ajustes: una página de filas cortas; cada fila abre la suya. Privacidad, avisos, contraseña, tiempo y datos.
import { api, bus, disconnect, store, wantsNotice } from './core.js';
import { leaveAccount, openAccounts } from './accounts.js';
import { avatar, h, icon, toast } from './dom.js';
import { clearDrafts } from './drafts.js';
import { optGroup, optRow, optSwitch, pageHead, pickOne } from './options.js';
import { disablePush, enablePush, pushStatus } from './push.js';
import { openSheet } from './sheet.js';
import { LIMIT_OPTIONS, getTimeLimit, setTimeLimit, usageToday } from './time-limit.js';
import { ACCENTS, THEMES, getAccent, getTheme } from './theme.js';

const HOME = '#/perfil/ajustes';
const title = (t) => h('h2', { class: 'opts-title' }, t);
const note = (t) => h('p', { class: 'opts-note' }, t);
const minutes = (m) => (m === 0 ? 'Apagado' : m >= 60 ? `${m / 60} h al día` : `${m} min al día`);

function endSession() {
  clearDrafts();
  disconnect();
  store.me = null;
  store.chats = [];
  store.groups = [];
  bus.emit('logout');
}

export function settingsView(root) {
  let anon = 0;
  const go = (ic, label, href, value) => optRow({ ic, label, value, href });
  const anonRow = go('mail', 'Mensajes anónimos', '#/perfil/anonimos', () => (anon ? `${anon} ${anon === 1 ? 'nuevo' : 'nuevos'}` : ''));
  const refresh = () => api('GET', '/api/anon/settings').then((d) => { anon = d.unread; anonRow.paint(); }).catch(() => {});
  refresh();
  const logout = async () => { if (!(await leaveAccount())) endSession(); };
  root.append(
    pageHead('Ajustes', '#/perfil'),
    h('div', { class: 'opts-page' },
      h('a', { class: 'opts-me', href: '#/perfil/editar' }, avatar(store.me, { size: 60 }), h('span', { class: 'tx' }, h('b', null, store.me.name), h('small', null, `@${store.me.username}`)), h('span', { class: 'chev' }, icon('back', 18))),
      title('Tu contenido'),
      optGroup(
        go('clock', 'Mi nota', '#/perfil/nota'),
        go('archive', 'Archivo y destacadas', '#/perfil/archivo'),
        go('user', 'Visitas a tu perfil', '#/perfil/visitas'),
        anonRow),
      title('Cuenta'),
      optGroup(
        go('key', 'Contraseña y seguridad', '#/perfil/seguridad'),
        go('lock', 'Privacidad', '#/perfil/privacidad', store.me.privacy.profile === 'everyone' ? 'Pública' : 'Privada'),
        go('download', 'Tus datos', '#/perfil/datos')),
      title('Aplicación'),
      optGroup(
        go('theme', 'Aspecto', '#/perfil/tema', `${THEMES.find((t) => t.id === getTheme())?.label ?? ''}, ${(ACCENTS.find((a) => a.id === getAccent())?.label ?? '').toLowerCase()}`),
        go('bell', 'Avisos', '#/perfil/avisos'),
        optRow({ ic: 'hourglass', label: 'Tiempo de uso', href: '#/perfil/tiempo', value: `Hoy ${usageToday()} min` })),
      title('Más de Shuji'),
      optGroup(
        go('crown', 'Premium', '#/perfil/premium', store.me.premium ? 'Activo' : ''),
        go('boost', 'Promoción', '#/perfil/promocion', store.me.sponsored ? 'Activa' : ''),
        go('info', 'Novedades y ayuda', '#/informacion'),
        store.me.isAdmin && go('shield', 'Administración', '#/perfil/admin')),
      h('div', { class: 'opts-gap' }),
      optGroup(h('button', { class: 'opt', type: 'button', onClick: () => openAccounts(root) }, icon('group', 24), h('span', { class: 'lb' }, 'Cambiar de cuenta')), h('button', { class: 'opt danger', type: 'button', onClick: logout }, icon('logout', 24), h('span', { class: 'lb' }, 'Cerrar sesión')))));
  return bus.on('anon', refresh);
}

export function privacyView(root) {
  const p = () => store.me.privacy;
  const save = async (change) => {
    try { ({ user: store.me } = await api('PATCH', '/api/me', { privacy: change })); } catch (err) { toast(err.message, true); }
  };
  const sw = (key, label, sub) => optSwitch({ label, sub, get: () => p()[key], set: (on) => save({ [key]: on }) });
  const PROFILE = [{ id: 'everyone', label: 'Todo el mundo' }, { id: 'contacts', label: 'Solo con quien hablo', sub: 'Los demás ven solo tu nombre y tu usuario' }];
  const WRITE = [{ id: 'everyone', label: 'Todos' }, { id: 'requests', label: 'Todos, con solicitud', sub: 'Lo de quien no sigues espera en Solicitudes hasta que lo aceptes' }, { id: 'follows_only', label: 'Solo quien sigues' }];
  const choice = (label, key, options) => {
    const row = optRow({ label, value: () => options.find((o) => o.id === p()[key])?.label ?? '', onClick: () => pickOne(root, label, options, p()[key], async (id) => { await save({ [key]: id }); row.paint(); }) });
    return row;
  };
  root.append(pageHead('Privacidad', HOME),
    h('div', { class: 'opts-page' },
      title('Quién puede'),
      optGroup(choice('Ver tu perfil', 'profile', PROFILE), choice('Escribirte', 'messagePolicy', WRITE)),
      title('Qué ven de ti'),
      optGroup(
        sw('showOnline', 'Cuándo estás en línea', 'Si lo ocultas, tampoco verás el de los demás.'),
        sw('readReceipts', 'Confirmación de lectura', 'Si la quitas, tampoco sabrás si leen lo tuyo.'),
        sw('achievements', 'Tus logros en los grupos'),
        sw('ghost', 'Visitar perfiles sin dejar rastro', 'A cambio, tampoco verás quién visita el tuyo.')),
      title('Personas'),
      optGroup(optRow({ label: 'Personas bloqueadas', href: '#/perfil/bloqueados' }), optRow({ label: 'Sin acceso a tus historias', href: '#/perfil/historia-oculta' }))));
}

export function noticesView(root) {
  let st = { supported: true, permission: 'default', subscribed: false };
  const box = h('div');
  const paint = () => {
    const blocked = !st.supported || st.permission === 'denied';
    box.replaceChildren(
      optGroup(optSwitch({ label: 'Avisos en este aparato', sub: 'Te llegan aunque la app esté cerrada.', off: blocked, get: () => st.subscribed, set: async (on) => {
        try { if (on) await enablePush(); else await disablePush(); st.subscribed = on; } catch (err) { toast(err.message, true); }
      } })),
      blocked ? note(st.supported ? 'Este navegador tiene bloqueados los avisos de Shuji. Se activan en los ajustes del sitio, desde el candado de la barra de direcciones.' : 'Este navegador no admite avisos.') : '');
  };
  paint();
  pushStatus().then((s) => { st = s; paint(); });
  // De qué avisar: cada clase por separado, como en Instagram. Se guarda al tocarla y vale para todos tus aparatos.
  const kind = (id, label, sub) => optSwitch({ label, sub, get: () => wantsNotice(id), set: async (on) => {
    try { ({ user: store.me } = await api('PATCH', '/api/me', { notices: { [id]: on } })); } catch (err) { toast(err.message, true); }
  } });
  root.append(pageHead('Avisos', HOME), h('div', { class: 'opts-page' }, h('div', { class: 'opts-gap' }), box,
    title('Mensajes'), optGroup(kind('messages', 'Chats'), kind('groups', 'Grupos')),
    note('Para callar solo una conversación, silénciala desde su menú.'),
    title('Tus publicaciones y tu perfil'),
    optGroup(kind('reacts', 'Me gusta y reacciones'), kind('comments', 'Comentarios'), kind('mentions', 'Menciones y etiquetas'), kind('shares', 'Cuando compartan lo tuyo'), kind('follows', 'Seguidores nuevos'), kind('visits', 'Visitas a tu perfil')),
    note('Lo que apagues seguirá en Actividad, pero sin avisarte.')));
}

export function timeView(root) {
  const row = optRow({ label: 'Avisarme al llegar a', value: () => minutes(getTimeLimit()), onClick: () => pickOne(root, 'Avisarme al llegar a', LIMIT_OPTIONS.map((m) => ({ id: m, label: minutes(m) })), getTimeLimit(), (m) => { setTimeLimit(m); row.paint(); }) });
  root.append(pageHead('Tiempo de uso', HOME), h('div', { class: 'opts-page' },
    h('div', { class: 'opts-big' }, h('b', null, `${usageToday()} min`), h('span', null, 'Hoy, en este aparato')),
    optGroup(row), note('Es solo un recordatorio: te avisa una vez y no bloquea nada.')));
}

export function dataView(root) {
  const out = (label, href) => optRow({ label, href, target: '_blank' });
  root.append(pageHead('Tus datos', HOME), h('div', { class: 'opts-page' },
    h('div', { class: 'opts-gap' }),
    optGroup(optRow({ label: 'Descargar una copia', href: '/api/me/export' })),
    note('Un archivo con tu perfil, tus publicaciones, tus destacadas y tus conexiones.'),
    title('Documentos'), optGroup(out('Términos de uso', '/terminos.html'), out('Política de privacidad', '/privacidad.html')),
    h('div', { class: 'opts-gap' }),
    optGroup(h('button', { class: 'opt danger', type: 'button', onClick: () => openDeleteSheet(root) }, h('span', { class: 'lb' }, 'Borrar mi cuenta')))));
}

/** Contraseña como una fila más, con el ojo para verla. */
const passField = (id, label, auto) => {
  const input = h('input', { id, type: 'password', autocomplete: auto, required: true, placeholder: label });
  const eye = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Mostrar contraseña', onClick: () => {
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    eye.setAttribute('aria-label', show ? 'Ocultar contraseña' : 'Mostrar contraseña');
    eye.replaceChildren(icon(show ? 'eye-off' : 'eye', 20));
    input.focus();
  } }, icon('eye', 20));
  return { input, el: h('label', { class: 'opt field', for: id }, input, eye) };
};

/** Hoja con un formulario corto: enseña el error dentro y no se cierra hasta que sale bien. */
function formSheet(root, name, { intro, fields, action, danger, run }) {
  const error = h('p', { class: 'error', role: 'alert' });
  const btn = h('button', { class: `btn ${danger ? 'danger-solid' : 'primary'} block`, type: 'submit' }, action);
  const close = openSheet(root, name, h('form', { class: 'sheet-form', novalidate: true, onSubmit: async (e) => {
    e.preventDefault();
    const empty = fields.find((f) => !f.input.value);
    if (empty) { error.textContent = 'Falta rellenar este campo.'; empty.input.focus(); return; }
    error.textContent = '';
    btn.disabled = true;
    try { await run(close); } catch (err) { error.textContent = err.message; btn.disabled = false; }
  } }, intro && h('p', { class: 'opts-note' }, intro), optGroup(...fields.map((f) => f.el)), error, btn));
  fields[0].input.focus();
}

/** El código recién creado: se enseña una vez, para copiarlo o guardarlo como archivo. */
export function recoveryCard(code) {
  const copy = async () => { try { await navigator.clipboard.writeText(code); toast('Código copiado'); } catch { toast('No se pudo copiar. Apúntalo a mano', true); } };
  const file = `data:text/plain;charset=utf-8,${encodeURIComponent(`Código de recuperación de Shuji\nUsuario: ${store.me.username}\n${code}\n\nSirve una sola vez para poner una contraseña nueva.\n`)}`;
  return h('div', { class: 'rec-card' }, h('output', { class: 'rec-code' }, code),
    h('div', { class: 'prof-actions' }, h('button', { class: 'btn soft', type: 'button', onClick: copy }, 'Copiar'), h('a', { class: 'btn soft', href: file, download: 'codigo-shuji.txt' }, 'Descargar')));
}

export function securityView(root) {
  let active = null;
  const code = optRow({ label: 'Código de recuperación', value: () => (active === null ? '' : active ? 'Creado' : 'Sin crear'), onClick: () => {
    const pass = passField('rec-pass', 'Tu contraseña', 'current-password');
    formSheet(root, 'Código de recuperación', {
      intro: active ? 'Al crear uno nuevo, el anterior deja de servir.' : 'Si olvidas la contraseña, este código es la única manera de volver a entrar.',
      fields: [pass], action: 'Crear código', run: async (close) => {
        const { code: made } = await api('POST', '/api/me/recovery', { password: pass.input.value });
        active = true;
        code.paint();
        close();
        openSheet(root, 'Tu código', h('div', { class: 'sheet-form' }, h('p', { class: 'opts-note' }, 'Guárdalo fuera de la app. No se vuelve a mostrar.'), recoveryCard(made)));
      },
    });
  } });
  api('GET', '/api/me/recovery').then((r) => { active = r.active; code.paint(); }).catch(() => {});
  const change = () => {
    const now = passField('pw-now', 'Contraseña actual', 'current-password');
    const next = passField('pw-next', 'Contraseña nueva', 'new-password');
    formSheet(root, 'Cambiar contraseña', { intro: 'Se cerrará la sesión en los demás aparatos.', fields: [now, next], action: 'Cambiar contraseña', run: async (close) => {
      await api('POST', '/api/me/password', { current: now.input.value, next: next.input.value });
      close();
      toast('Contraseña cambiada');
    } });
  };
  root.append(pageHead('Contraseña y seguridad', HOME), h('div', { class: 'opts-page' },
    h('div', { class: 'opts-gap' }),
    optGroup(optRow({ label: 'Cambiar contraseña', onClick: change }), code),
    note('Shuji no te pide correo ni teléfono, así que nadie puede devolverte la cuenta sin ese código.')));
}

/** Borrar la cuenta: pide la contraseña y explica qué se pierde. */
function openDeleteSheet(root) {
  const pass = passField('del-pass', 'Tu contraseña', 'current-password');
  formSheet(root, 'Borrar mi cuenta', {
    intro: 'Se borran tu perfil, tus publicaciones, tus mensajes y tu lugar en los grupos. Los grupos que diriges pasan a otra persona. No se puede deshacer.',
    fields: [pass], action: 'Borrar para siempre', danger: true, run: async (close) => {
      await api('DELETE', '/api/me', { password: pass.input.value });
      close();
      endSession();
    },
  });
}
