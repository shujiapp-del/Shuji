// Ajustes: una página de filas cortas; cada fila abre la suya. Privacidad, avisos, contraseña, tiempo y datos.
import { canInstall, installed, isIOS, openInstall } from './install.js';
import { api, bus, disconnect, store, wantsNotice } from './core.js';
import { leaveAccount, openAccounts } from './accounts.js';
import { avatar, dayLabel, h, hour, icon, toast } from './dom.js';
import { qrEl } from './qr.js';
import { clearDrafts } from './drafts.js';
import { optGroup, optRow, optSwitch, pageHead, pickOne } from './options.js';
import { disablePush, enablePush, pushStatus } from './push.js';
import { openSheet } from './sheet.js';
import { LIMIT_OPTIONS, getTimeLimit, setTimeLimit, usageToday, usageWeek } from './time-limit.js';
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
        go('chat', 'Mi nota', '#/perfil/nota'),
        go('archive', 'Archivo y destacadas', '#/perfil/archivo'),
        go('user', 'Visitas a tu perfil', '#/perfil/visitas'),
        anonRow),
      title('Cuenta'),
      optGroup(
        go('key', 'Contraseña y seguridad', '#/perfil/seguridad'),
        go('lock', 'Privacidad', '#/perfil/privacidad', store.me.privacy.profile === 'everyone' ? 'Pública' : 'Privada'),
        go('download', 'Tus datos', '#/perfil/datos')),
      title('Aplicación'),
      optGroup(...[
        // 2-ene: el acento se nombra solo si no es el de siempre (blanco y negro); «Oscuro, blanco y ne…» no cabía.
        go('theme', 'Aspecto', '#/perfil/tema', [THEMES.find((t) => t.id === getTheme())?.label ?? '', getAccent() === 'mono' ? '' : (ACCENTS.find((a) => a.id === getAccent())?.label ?? '').toLowerCase()].filter(Boolean).join(', ')),
        go('bell', 'Avisos', '#/perfil/avisos'),
        canInstall() && h('button', { class: 'opt', type: 'button', onClick: () => openInstall(root) }, icon('download', 24), h('span', { class: 'lb' }, 'Instalar la app')),
        optRow({ ic: 'hourglass', label: 'Tiempo de uso', href: '#/perfil/tiempo', value: `Hoy ${usageToday()} min` })].filter(Boolean)),
      title('Más de Shuji'),
      optGroup(
        go('crown', 'Premium', '#/perfil/premium', store.me.premium ? 'Activo' : ''),
        go('boost', 'Promoción', '#/perfil/promocion', store.me.sponsored ? 'Activa' : ''),
        go('info', 'Información', '#/informacion'),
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
  const TAG = [{ id: 'everyone', label: 'Todos' }, { id: 'following', label: 'Solo quien sigues' }, { id: 'nobody', label: 'Nadie', sub: 'Tu nombre queda como texto y no te llega ningún aviso' }];
  const choice = (label, key, options) => {
    const row = optRow({ label, value: () => options.find((o) => o.id === p()[key])?.label ?? '', onClick: () => pickOne(root, label, options, p()[key], async (id) => { await save({ [key]: id }); row.paint(); }) });
    return row;
  };
  root.append(pageHead('Privacidad', HOME),
    h('div', { class: 'opts-page' },
      title('Quién puede'),
      optGroup(choice('Ver tu perfil', 'profile', PROFILE), choice('Escribirte', 'messagePolicy', WRITE), choice('Etiquetarte y mencionarte', 'tagPolicy', TAG)),
      title('Qué ven de ti'),
      optGroup(
        sw('showOnline', 'Cuándo estás en línea', 'Si lo ocultas, tampoco verás el de los demás.'),
        sw('readReceipts', 'Confirmación de lectura', 'Si la quitas, tampoco sabrás si leen lo tuyo.'),
        sw('achievements', 'Tus logros en los grupos'),
        sw('ghost', 'Visitar perfiles sin dejar rastro', 'A cambio, tampoco verás quién visita el tuyo.')),
      title('Comentarios y mensajes'),
      optGroup(optRow({ label: 'Palabras ocultas', href: '#/perfil/palabras' })),
      title('Personas'),
      optGroup(optRow({ label: 'Personas silenciadas', href: '#/perfil/silenciados' }), optRow({ label: 'Personas bloqueadas', href: '#/perfil/bloqueados' }), optRow({ label: 'Sin acceso a tus historias', href: '#/perfil/historia-oculta' }))));
}

/** Palabras ocultas: los comentarios que las llevan dejan de verse en tus publicaciones, sin avisar a quien los escribió. */
export async function wordsView(root) {
  let data = { words: [], common: false };
  const page = h('div', { class: 'opts-page' });
  root.append(pageHead('Palabras ocultas', '#/perfil/privacidad'), page);
  try { data = await api('GET', '/api/me/hidden-words'); } catch (err) { page.append(note(err.message)); return; }
  const save = async (change) => {
    const before = data;
    data = { ...data, ...change };
    paint();
    try { data = await api('PUT', '/api/me/hidden-words', data); } catch (err) { data = before; toast(err.message, true); }
    paint();
  };
  const input = h('input', { maxlength: '200', placeholder: 'Añadir palabra o frase', 'aria-label': 'Añadir palabra o frase', autocomplete: 'off', enterkeyhint: 'done', onInput: () => { add.disabled = !input.value.trim(); } });
  const add = h('button', { class: 'txt-btn go', type: 'button', disabled: true, onClick: () => {
    const more = input.value.split(',').map((w) => w.trim()).filter(Boolean);
    if (!more.length) return;
    input.value = '';
    add.disabled = true;
    save({ words: [...more, ...data.words] });
    input.focus();
  } }, 'Añadir');
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); add.click(); } });
  const common = optSwitch({ label: 'Insultos comunes', sub: 'Una lista ya hecha, en español.', get: () => data.common, set: (on) => save({ common: on }) });
  const list = h('div', { class: 'word-list' });
  const paint = () => {
    list.replaceChildren(...data.words.map((w) => h('span', { class: 'word' }, w, h('button', { type: 'button', 'aria-label': `Quitar «${w}»`, onClick: () => save({ words: data.words.filter((x) => x !== w) }) }, icon('close', 16)))));
    list.hidden = !data.words.length;
  };
  paint();
  page.append(h('div', { class: 'opts-gap' }), optGroup(common), note('Los comentarios con estas palabras se ocultan en tus publicaciones y no te avisan. A quien los escribe no se le dice. Tú puedes verlos y mostrarlos desde los comentarios.'),
    title('Tus palabras'), optGroup(h('div', { class: 'opt field' }, input, add)), list, note('Separa varias con comas. Da igual poner tildes o mayúsculas.'));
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
      blocked ? note(st.supported ? 'Este navegador tiene bloqueados los avisos de Shuji. Se activan en los ajustes del sitio, desde el candado de la barra de direcciones.' : isIOS() && !installed() ? 'En el iPhone, los avisos llegan cuando la app está instalada.' : 'Este navegador no admite avisos.') : '',
      !st.supported && isIOS() && !installed() ? h('button', { class: 'btn soft block', type: 'button', onClick: () => openInstall(root) }, 'Cómo instalarla') : '');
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
  const long = (m) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`);
  const week = usageWeek();
  const used = week.filter((d) => d.min);
  const top = Math.max(30, ...week.map((d) => d.min));
  const row = optRow({ label: 'Avisarme al llegar a', value: () => minutes(getTimeLimit()), onClick: () => pickOne(root, 'Avisarme al llegar a', LIMIT_OPTIONS.map((m) => ({ id: m, label: minutes(m) })), getTimeLimit(), (m) => { setTimeLimit(m); row.paint(); }) });
  root.append(pageHead('Tiempo de uso', HOME), h('div', { class: 'opts-page' },
    h('div', { class: 'opts-big' }, h('b', null, long(usageToday())), h('span', null, 'Hoy, en este aparato')),
    h('div', { class: 'week', role: 'img', 'aria-label': `Últimos siete días: ${week.map((d) => `${d.day.toLocaleDateString('es-ES', { weekday: 'long' })}, ${long(d.min)}`).join('; ')}` },
      ...week.map((d, i) => h('div', { class: `wk${i === 6 ? ' now' : ''}` }, h('small', null, d.min ? (d.min < 60 ? `${d.min} m` : `${Math.floor(d.min / 60)} h`) : ''), h('i', { style: { height: `${d.min ? Math.max(4, Math.round((d.min / top) * 100)) : 0}%` } }), h('span', null, d.day.toLocaleDateString('es-ES', { weekday: 'narrow' })))) ),
    used.length > 1 && note(`De media, ${long(Math.round(used.reduce((n, d) => n + d.min, 0) / used.length))} cada día que has entrado.`),
    h('div', { class: 'opts-gap' }),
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
function formSheet(root, name, { intro, before, fields, action, danger, focus = true, run }) {
  const error = h('p', { class: 'error', role: 'alert' });
  const btn = h('button', { class: `btn ${danger ? 'danger-solid' : 'primary'} block`, type: 'submit' }, action);
  const close = openSheet(root, name, h('form', { class: 'sheet-form', novalidate: true, onSubmit: async (e) => {
    e.preventDefault();
    const empty = fields.find((f) => !f.input.value);
    if (empty) { error.textContent = 'Falta rellenar este campo.'; empty.input.focus(); return; }
    error.textContent = '';
    btn.disabled = true;
    try { await run(close); } catch (err) { error.textContent = err.message; btn.disabled = false; }
  } }, intro && h('p', { class: 'opts-note' }, intro), before, optGroup(...fields.map((f) => f.el)), error, btn));
  if (focus) fields[0].input.focus();
}

/** El código recién creado: se enseña una vez, para copiarlo o guardarlo como archivo. */
export function recoveryCard(code) {
  const copy = async () => { try { await navigator.clipboard.writeText(code); toast('Código copiado'); } catch { toast('No se pudo copiar. Apúntalo a mano', true); } };
  const file = `data:text/plain;charset=utf-8,${encodeURIComponent(`Código de recuperación de Shuji\nUsuario: ${store.me.username}\n${code}\n\nSirve una sola vez para poner una contraseña nueva.\n`)}`;
  return h('div', { class: 'rec-card' }, h('output', { class: 'rec-code' }, code),
    h('div', { class: 'prof-actions' }, h('button', { class: 'btn soft', type: 'button', onClick: copy }, 'Copiar'), h('a', { class: 'btn soft', href: file, download: 'codigo-shuji.txt' }, 'Descargar')));
}

/** Código de seis cifras de la app de códigos. */
const digitsField = () => {
  const input = h('input', { id: 'tf-code', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: '7', placeholder: 'Código de 6 cifras', required: true });
  return { input, el: h('label', { class: 'opt field', for: 'tf-code' }, input) };
};

export function securityView(root) {
  let st = { on: false, recovery: false };
  let open = [];
  const code = optRow({ label: 'Código de recuperación', value: () => (st.recovery ? 'Creado' : 'Sin crear'), onClick: () => makeCode() });
  const steps = optRow({ label: 'Verificación en dos pasos', value: () => (st.on ? 'Sí' : 'No'), onClick: () => (st.on ? stepsOff() : st.recovery ? stepsOn() : makeCode(stepsOn)) });
  const devices = optRow({ label: 'Sesiones abiertas', value: () => (open.length ? String(open.length) : ''), onClick: () => openDevices() });
  const refresh = () => Promise.all([
    api('GET', '/api/me/2fa').then((r) => { st = r; code.paint(); steps.paint(); }),
    api('GET', '/api/me/sessions').then((r) => { open = r.sessions; devices.paint(); }),
  ]).catch(() => {});
  refresh();

  /** `next`: con el código creado y guardado, seguir con lo que se estaba haciendo. */
  function makeCode(next = null) {
    const pass = passField('rec-pass', 'Tu contraseña', 'current-password');
    formSheet(root, 'Código de recuperación', {
      intro: next ? 'Antes de activar los dos pasos hace falta este código: es la única forma de entrar si pierdes el móvil.' : st.recovery ? 'Al crear uno nuevo, el anterior deja de servir.' : 'Si olvidas la contraseña, este código es la única manera de volver a entrar.',
      fields: [pass], action: 'Crear código', run: async (close) => {
        const { code: made } = await api('POST', '/api/me/recovery', { password: pass.input.value });
        st.recovery = true;
        code.paint();
        close();
        const shut = openSheet(root, 'Tu código', h('div', { class: 'sheet-form' }, h('p', { class: 'opts-note' }, 'Guárdalo fuera de la app. No se vuelve a mostrar.'), recoveryCard(made),
          next && h('button', { class: 'btn primary block', type: 'button', onClick: () => { shut(); next(); } }, 'Ya lo he guardado')));
      },
    });
  }
  function stepsOn() {
    const pass = passField('tf-pass', 'Tu contraseña', 'current-password');
    formSheet(root, 'Verificación en dos pasos', {
      intro: 'Al entrar en un aparato nuevo, además de la contraseña se pedirá un código que cambia cada 30 segundos en tu móvil. Necesitas una app de códigos: la de Contraseñas del iPhone, Google Authenticator u otra.',
      fields: [pass], action: 'Continuar', run: async (close) => {
        const { secret, url } = await api('POST', '/api/me/2fa/start', { password: pass.input.value });
        close();
        const digits = digitsField();
        const copy = async () => { try { await navigator.clipboard.writeText(secret); toast('Clave copiada'); } catch { toast('No se pudo copiar', true); } };
        formSheet(root, 'Añade Shuji a tu app', {
          before: h('div', { class: 'tf-setup' },
            h('p', { class: 'opts-note' }, 'Escanea este código con tu app de códigos.'), h('div', { class: 'tf-qr' }, qrEl(url, 'Código QR para tu app de códigos')),
            h('p', { class: 'opts-note' }, 'Si estás en el mismo móvil, ábrela desde aquí o copia la clave.'),
            h('div', { class: 'prof-actions' }, h('a', { class: 'btn soft', href: url }, 'Abrir la app'), h('button', { class: 'btn soft', type: 'button', onClick: copy }, 'Copiar la clave'))),
          fields: [digits], action: 'Activar', focus: false, run: async (shut) => {
            await api('POST', '/api/me/2fa/confirm', { code: digits.input.value });
            shut();
            toast('Verificación en dos pasos activada');
            refresh();
          },
        });
      },
    });
  }
  function stepsOff() {
    const pass = passField('tf-pass', 'Tu contraseña', 'current-password');
    formSheet(root, 'Desactivar los dos pasos', { intro: 'Para entrar bastará con la contraseña.', fields: [pass], action: 'Desactivar', danger: true, run: async (close) => {
      await api('POST', '/api/me/2fa/off', { password: pass.input.value });
      close();
      toast('Verificación en dos pasos desactivada');
      refresh();
    } });
  }
  function openDevices() {
    const box = h('div');
    const when = (at) => (at ? `Última vez: ${dayLabel(at).toLowerCase()}, ${hour(at)}` : 'Abierta hace tiempo');
    const end = async (path, text) => { try { await api('DELETE', path); toast(text); } catch (err) { toast(err.message, true); } await refresh(); paint(); };
    const paint = () => {
      const [mine, others] = [open.filter((x) => x.current), open.filter((x) => !x.current)];
      const row = (x) => h('div', { class: 'opt dev' }, h('span', { class: 'tx' }, x.device, h('small', null, x.current ? 'Este aparato' : when(x.at))),
        !x.current && h('button', { class: 'btn small soft', type: 'button', onClick: () => end(`/api/me/sessions/${x.id}`, 'Sesión cerrada') }, 'Cerrar'));
      box.replaceChildren(...[optGroup(...mine.map(row)), others.length > 0 && h('div', { class: 'opts-gap' }), others.length > 0 && optGroup(...others.map(row)),
        others.length > 1 && h('div', { class: 'opts-gap' }), others.length > 1 && optGroup(h('button', { class: 'opt danger', type: 'button', onClick: () => end('/api/me/sessions', 'Se han cerrado las demás sesiones') }, h('span', { class: 'lb' }, 'Cerrar todas las demás'))),
        note(others.length ? 'Si no reconoces alguna, ciérrala y cambia la contraseña.' : 'Solo tienes la sesión abierta aquí.')].filter(Boolean));
    };
    paint();
    openSheet(root, 'Sesiones abiertas', box);
  }
  const change = () => {
    const now = passField('pw-now', 'Contraseña actual', 'current-password');
    const next = passField('pw-next', 'Contraseña nueva', 'new-password');
    formSheet(root, 'Cambiar contraseña', { intro: 'Se cerrará la sesión en los demás aparatos.', fields: [now, next], action: 'Cambiar contraseña', run: async (close) => {
      await api('POST', '/api/me/password', { current: now.input.value, next: next.input.value });
      close();
      toast('Contraseña cambiada');
      refresh();
    } });
  };
  root.append(pageHead('Contraseña y seguridad', HOME), h('div', { class: 'opts-page' },
    h('div', { class: 'opts-gap' }),
    optGroup(optRow({ label: 'Cambiar contraseña', onClick: change }), steps, devices), h('div', { class: 'opts-gap' }), optGroup(code),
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
