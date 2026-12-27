// Bienvenida: lo que se hace una vez al crear la cuenta. Foto, a quién seguir, avisos e invitar; todo se puede dejar para luego.
import { api, store } from './core.js';
import { avatar, groupIcon, h, icon, nameWithMarks, toast, verifiedMark } from './dom.js';
import { inviteCard } from './invite.js';
import { enablePush, pushStatus } from './push.js';
import { suggestionReason } from './suggestions.js';

/** Un botón que se queda marcado: «Seguir» pasa a «Siguiendo». */
function onceBtn(label, done, run) {
  const btn = h('button', { class: 'btn small primary', type: 'button', onClick: async () => {
    btn.disabled = true;
    try { await run(); btn.textContent = done; btn.className = 'btn small soft'; } catch (err) { btn.disabled = false; toast(err.message, true); }
  } }, label);
  return btn;
}

function photoStep(next) {
  const face = h('button', { class: 'wl-face', type: 'button', 'aria-label': 'Elegir foto' });
  const file = h('input', { type: 'file', accept: 'image/*', hidden: true });
  const go = h('button', { class: 'btn primary block', type: 'button' });
  const paint = () => {
    face.replaceChildren(avatar(store.me, { size: 168 }), h('span', { class: 'wl-cam' }, icon('camera', 24)));
    go.textContent = store.me.photo ? 'Continuar' : 'Elegir foto';
    go.onclick = () => (store.me.photo ? next() : file.click());
  };
  face.onclick = () => file.click();
  file.addEventListener('change', async () => {
    const f = file.files?.[0];
    file.value = '';
    if (!f) return;
    go.disabled = true;
    try {
      const [{ openCropper }, { saveAvatar }] = await Promise.all([import('./cropper.js'), import('./views-profile.js')]);
      const blob = await openCropper(f, { aspect: 1, outW: 512, outH: 512, round: true, title: 'Ajusta tu foto', maxBytes: 500 * 1024 });
      if (blob) await saveAvatar(blob);
    } catch (err) { toast(err.message, true); }
    go.disabled = false;
    paint();
  });
  paint();
  return { title: 'Pon una foto', text: 'Para que tus amigos sepan que eres tú.', body: h('div', { class: 'wl-center' }, face, file), go };
}

async function peopleStep(next) {
  const [{ suggestions = [] }, { groups = [] }] = await Promise.all([
    api('GET', '/api/users/suggestions').catch(() => ({})), api('GET', '/api/groups/discover').catch(() => ({}))]);
  if (!suggestions.length && !groups.length) return null;
  const people = suggestions.slice(0, 8).map((s) => h('div', { class: 'row' }, avatar(s.user, { size: 52 }),
    h('div', { class: 'body' }, h('div', { class: 'name with-marks' }, ...nameWithMarks(s.user.name, s.user)), h('div', { class: 'sub' }, suggestionReason(s) || `@${s.user.username}`)),
    onceBtn('Seguir', 'Siguiendo', () => api('POST', `/api/follow/${encodeURIComponent(s.user.username)}`, { on: true }))));
  const places = groups.filter((g) => !g.full).slice(0, 6).map((g) => h('div', { class: 'row' }, groupIcon(g, 52),
    h('div', { class: 'body' }, h('div', { class: 'name' }, h('span', { class: 'gname' }, g.name), verifiedMark(g)), h('div', { class: 'sub' }, `${g.members} personas`)),
    onceBtn('Unirme', 'Dentro', () => api('POST', `/api/groups/discover/${g.id}/join`))));
  return { title: people.length ? 'Sigue a gente' : 'Únete a algo', text: people.length ? 'Lo que publiquen saldrá en tu Inicio.' : 'Comunidades abiertas a todo el mundo.',
    body: h('div', { class: 'wl-list' }, ...people, places.length && people.length ? h('h2', null, 'Comunidades') : null, ...places),
    go: h('button', { class: 'btn primary block', type: 'button', onClick: next }, 'Continuar') };
}

async function noticesStep(next) {
  const { supported, permission } = await pushStatus();
  if (!supported || permission !== 'default') return null;
  const go = h('button', { class: 'btn primary block', type: 'button', onClick: async () => {
    go.disabled = true;
    try { await enablePush(); } catch (err) { toast(err.message, true); }
    next();
  } }, 'Activar avisos');
  const line = (who, what, when) => h('div', { class: 'wl-note' }, h('img', { src: '/icons/icon-192.png', alt: '', width: '40', height: '40' }), h('span', null, h('b', null, who), h('small', null, what)), h('time', null, when));
  return { title: 'Entérate al momento', text: 'Solo cuando te escriban, te llamen o pase algo contigo. Elige cuáles en Ajustes.',
    body: h('div', { class: 'wl-center wl-notes', 'aria-hidden': 'true' }, line('Lucía', 'Nuevo mensaje', 'ahora'), line('Marcos', 'Empezó a seguirte', '5 min')), go };
}

const inviteStep = (next) => ({ title: 'Trae a tus amigos', text: 'Quien entre con tu enlace te verá a ti primero.', body: h('div', { class: 'wl-center' }, inviteCard()), go: h('button', { class: 'btn primary block', type: 'button', onClick: next }, 'Entrar en Shuji'), last: true });

export function welcomeView(root) {
  root.classList.add('fixed');
  const bar = h('div', { class: 'wl-bar', role: 'progressbar', 'aria-label': 'Primeros pasos', 'aria-valuemin': '0' });
  const stage = h('div', { class: 'au-col' });
  root.append(h('div', { class: 'au wl' }, bar, stage));
  const steps = [photoStep, peopleStep, noticesStep, inviteStep];
  let at = -1;
  const leave = () => {
    let to = '#/inicio';
    try { const kept = sessionStorage.getItem('pendingHash'); sessionStorage.removeItem('pendingHash'); if (kept && !kept.startsWith('#/i/')) to = kept; } catch { /* a Inicio */ }
    location.replace(to);
  };
  const next = async () => {
    const mine = ++at;
    if (at >= steps.length) return leave();
    const s = await steps[at](next);
    if (mine !== at || !root.isConnected) return;
    if (!s) return next(); // un paso que no aplica (sin gente que sugerir, sin avisos en este navegador) se salta
    bar.replaceChildren(...steps.map((_, i) => h('i', { class: i <= at ? 'on' : '' })));
    bar.setAttribute('aria-valuemax', String(steps.length));
    bar.setAttribute('aria-valuenow', String(at + 1));
    stage.replaceChildren(h('div', { class: 'wl-step' }, h('h1', { class: 'au-title' }, s.title), h('p', { class: 'au-p' }, s.text), s.body),
      h('div', { class: 'wl-foot' }, s.go, !s.last && h('button', { class: 'au-link', type: 'button', onClick: next }, 'Ahora no')));
    stage.parentElement.scrollTop = 0;
  };
  next();
}
