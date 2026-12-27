// Entrar, crear cuenta, recuperar la contraseña y guardar el código al terminar el registro.
import { switchTo } from './accounts.js';
import { api, bus, store } from './core.js';
import { APP_NAME, avatar, h, icon, toast } from './dom.js';
import { dropInvite, invitedBy, keptInvite } from './invite.js';

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

const input = (id, attrs = {}) => h('input', { class: 'input', id, required: true, ...attrs });
const userInput = () => input('f-user', { autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false', maxlength: '21' });
const cleanUser = (el) => el.value.trim().toLowerCase().replace(/^@/, '');
const field = (label, el, extra) => h('label', { class: 'field', for: el.id }, h('span', null, label), h('div', { class: 'au-in' }, el, extra));

/** Contraseña con su ojo: escribirla a ciegas en el teléfono es lo que más errores provoca. */
function passwordField(label, isNew) {
  const el = input('f-pass', { type: 'password', autocomplete: isNew ? 'new-password' : 'current-password' });
  const eye = h('button', { type: 'button', class: 'au-eye', 'aria-label': 'Mostrar contraseña', onClick: () => {
    const show = el.type === 'password';
    el.type = show ? 'text' : 'password';
    eye.setAttribute('aria-label', show ? 'Ocultar contraseña' : 'Mostrar contraseña');
    eye.replaceChildren(icon(show ? 'eye-off' : 'eye', 20));
  } }, icon('eye', 20));
  return { el, node: field(label, el, eye) };
}

/** Fecha de nacimiento en tres listas: más fácil en el teléfono que abrir un calendario. Hay que tener 16 años. */
function birthField() {
  const year = new Date().getFullYear();
  const sel = (label, items) => h('select', { class: 'input', 'aria-label': label }, h('option', { value: '' }, label), ...items.map(([v, t]) => h('option', { value: v }, t)));
  const day = sel('Día', Array.from({ length: 31 }, (_, i) => [i + 1, i + 1]));
  const month = sel('Mes', MONTHS.map((m, i) => [i + 1, m]));
  const yr = sel('Año', Array.from({ length: 85 }, (_, i) => [year - 16 - i, year - 16 - i]));
  return {
    first: day,
    value: () => (day.value && month.value && yr.value ? `${yr.value}-${month.value.padStart(2, '0')}-${day.value.padStart(2, '0')}` : ''),
    node: h('div', { class: 'field' }, h('span', null, 'Fecha de nacimiento'), h('div', { class: 'au-date' }, ...[day, month, yr].map((s) => h('div', null, s)))),
  };
}

/** Formulario común: valida que no falte nada, bloquea el botón mientras envía y enseña el error debajo. */
function authForm({ action, parts, needs, send }) {
  const error = h('p', { class: 'error', role: 'alert' });
  const submit = h('button', { class: 'btn primary block', type: 'submit' }, action);
  return h('form', { novalidate: true, onInput: () => { error.textContent = ''; }, onSubmit: async (e) => {
    e.preventDefault();
    error.textContent = '';
    const missing = needs.filter(([ok]) => !ok());
    if (missing.length) {
      const words = missing.map(([, , what]) => what);
      error.textContent = `Falta ${words.length > 1 ? `${words.slice(0, -1).join(', ')} y ${words.at(-1)}` : words[0]}.`;
      missing[0][1].focus(); // el cursor va al primer campo que falta
      return;
    }
    submit.disabled = true;
    try { await send(); } catch (err) { error.textContent = err.message; submit.disabled = false; }
  } }, ...parts, error, submit);
}

const enter = (me) => { store.me = me; bus.emit('login'); };
const brand = (big) => h('div', { class: `au-brand${big ? '' : ' small'}` },
  h('img', { src: '/logo.svg', alt: '', width: '44', height: '44' }),
  h('p', { class: 'au-word' }, h('span', null, APP_NAME.slice(0, 3)), APP_NAME.slice(3)));

function page(root, cls, ...kids) {
  root.classList.add('fixed');
  root.append(h('div', { class: `au ${cls}` }, h('div', { class: 'au-col' }, ...kids)));
}

/** Si hay otra cuenta guardada en este aparato, una flecha para volver a ella sin escribir nada. */
async function offerBack(root) {
  const { accounts } = await api('GET', '/api/accounts').catch(() => ({ accounts: [] }));
  if (!accounts.length || !root.isConnected) return;
  root.querySelector('.au-col')?.prepend(h('button', { class: 'au-return', type: 'button', onClick: () => switchTo(accounts[0].username).catch((err) => toast(err.message, true)) }, icon('back', 24), avatar(accounts[0], { size: 28 }), h('span', null, accounts[0].username)));
}

/** Entrar; si la cuenta tiene los dos pasos, se cambia a la pantalla que pide el código. */
async function login(root, who) {
  const r = await api('POST', '/api/login', who);
  if (!r.needsCode) return enter(r.user);
  const code = input('f-code2', { inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: '7', placeholder: '000000', class: 'input au-digits' });
  root.replaceChildren();
  page(root, 'reg',
    h('button', { class: 'icon-btn au-back', type: 'button', 'aria-label': 'Volver', onClick: () => { root.replaceChildren(); authView(root, 'entrar'); } }, icon('back')),
    h('h1', { class: 'au-title' }, 'Escribe tu código'),
    h('p', { class: 'au-p' }, 'Míralo en tu app de códigos. Cambia cada 30 segundos.'),
    authForm({ action: 'Entrar', parts: [field('Código de 6 cifras', code)], needs: [[() => code.value.trim(), code, 'el código']],
      send: async () => { try { enter((await api('POST', '/api/login', { ...who, code: code.value })).user); } catch (err) { code.select(); throw err; } } }),
    h('a', { class: 'au-link', href: '#/recuperar' }, 'No tengo mi móvil'));
  code.focus();
  // Con las seis cifras ya no hace falta tocar nada más.
  code.addEventListener('input', () => { if (/^\d{3}\s?\d{3}$/.test(code.value.trim())) code.form.requestSubmit(); });
}

export function authView(root, mode) {
  if (mode === 'recuperar') return recoverView(root);
  offerBack(root);
  const user = userInput();
  if (mode !== 'registro') {
    const pass = passwordField('Contraseña');
    page(root, 'in',
      h('div', { class: 'au-mid' },
        brand(true),
        h('h1', { class: 'au-lead' }, 'Habla con tus amigos, comparte fotos y vídeos y únete a grupos.'),
        authForm({ action: 'Entrar', parts: [field('Usuario', user), pass.node],
          needs: [[() => user.value.trim(), user, 'tu usuario'], [() => pass.el.value, pass.el, 'tu contraseña']],
          send: () => login(root, { username: cleanUser(user), password: pass.el.value }) }),
        h('a', { class: 'au-link', href: '#/recuperar' }, '¿Has olvidado la contraseña?')),
      h('a', { class: 'btn line block', href: '#/registro' }, 'Crear cuenta nueva'));
    return void user.focus();
  }
  const name = input('f-name', { autocomplete: 'name', maxlength: '40' });
  const pass = passwordField('Contraseña', true);
  const birth = birthField();
  const terms = h('input', { type: 'checkbox', id: 'f-terms' });
  const doc = (href, text) => h('a', { href, target: '_blank', rel: 'noopener' }, text);
  page(root, 'reg',
    brand(false),
    invitedBy(),
    h('h1', { class: 'au-title' }, 'Crea tu cuenta'),
    authForm({ action: 'Crear cuenta',
      parts: [field('Tu nombre', name), field('Usuario', user), pass.node, birth.node,
        h('label', { class: 'au-terms' }, terms, h('span', null, 'Acepto los ', doc('/terminos.html', 'términos de uso'), ' y la ', doc('/privacidad.html', 'política de privacidad')))],
      needs: [[() => name.value.trim(), name, 'tu nombre'], [() => user.value.trim(), user, 'un usuario'], [() => pass.el.value, pass.el, 'una contraseña'], [birth.value, birth.first, 'tu fecha de nacimiento'], [() => terms.checked, terms, 'aceptar los términos de uso']],
      send: async () => {
        const password = pass.el.value;
        const { user: me } = await api('POST', '/api/register', { name: name.value, username: cleanUser(user), password, birthDate: birth.value(), acceptedTerms: true, invite: keptInvite() ?? undefined });
        store.me = me;
        dropInvite();
        try { sessionStorage.setItem('welcome', '1'); } catch { /* se entra sin la bienvenida */ }
        const made = await api('POST', '/api/me/recovery', { password }).catch(() => null); // si falla, se crea luego en Ajustes
        if (made) await saveCode(root, made.code);
        else enter(me);
      } }),
    h('p', { class: 'au-switch' }, '¿Ya tienes cuenta? ', h('a', { href: '#/entrar' }, 'Entra')));
  name.focus();
}

/** Último paso del registro: el código para volver a entrar si se olvida la contraseña. */
async function saveCode(root, code) {
  const { recoveryCard } = await import('./views-settings.js');
  root.replaceChildren();
  page(root, 'reg saved',
    h('div', { class: 'au-mid' },
      h('span', { class: 'au-badge' }, icon('key', 30)),
      h('h1', { class: 'au-title' }, 'Guarda este código'),
      h('p', { class: 'au-p' }, 'Si olvidas la contraseña, es la única manera de volver a entrar. No te pedimos correo ni teléfono.'),
      recoveryCard(code)),
    h('button', { class: 'btn primary block', type: 'button', onClick: () => enter(store.me) }, 'Ya lo he guardado'));
}

function recoverView(root) {
  const user = userInput();
  const code = input('f-code', { autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', maxlength: '24', placeholder: 'XXXX-XXXX-XXXX-XXXX' });
  const pass = passwordField('Contraseña nueva', true);
  page(root, 'reg',
    h('a', { class: 'icon-btn au-back', href: '#/entrar', 'aria-label': 'Volver' }, icon('back')),
    h('h1', { class: 'au-title' }, 'Recupera tu cuenta'),
    h('p', { class: 'au-p' }, 'Escribe el código que guardaste al crearla. Sin él no hay forma de comprobar que es tuya.'),
    authForm({ action: 'Cambiar contraseña y entrar', parts: [field('Usuario', user), field('Código de recuperación', code), pass.node],
      needs: [[() => user.value.trim(), user, 'tu usuario'], [() => code.value.trim(), code, 'el código'], [() => pass.el.value, pass.el, 'la contraseña nueva']],
      send: async () => {
        await api('POST', '/api/recover', { username: cleanUser(user), code: code.value, password: pass.el.value });
        enter((await api('POST', '/api/login', { username: cleanUser(user), password: pass.el.value })).user);
      } }));
  user.focus();
}
