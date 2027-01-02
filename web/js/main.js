// Arranque, rutas y barra inferior.
import './install.js'; // cuanto antes: el aviso del navegador llega una sola vez
import { watchKeyboard } from './keyboard.js';
import { skelScreen } from './skeleton.js';
import { swipeTabs } from './tab-swipe.js';
import { ApiError, NetError, api, bus, connect, disconnect, refreshChats, refreshGroups, reportError, store, unreadGroups, unreadTotal, uploading, wantsNotice } from './core.js';
import { forgetViews, keepView, takeView } from './kept-views.js';
import { layersOpen } from './layers.js';
import { flush } from './outbox.js';
import { avatar, emptyArt, h, icon, onHold, toast } from './dom.js';
import { authView } from './views-auth.js';
import { chatsView, requestsView, searchView } from './views-basic.js';
// Las vistas pesadas se cargan al entrar en ellas, no al abrir la app (26-dic): el arranque baja mucho de peso.
const chatMod = () => import('./views-chat.js');
import { startGroupAlerts } from './group-alerts.js';
const groupsMod = () => import('./views-groups.js');
import { startCallAlerts } from './calls.js';
import { startRoomAlerts } from './voice-room.js';
import { startAwardAlerts } from './awards.js';
const feedMod = () => import('./views-feed.js');
const profileMod = () => import('./views-profile.js');
import { paintSideNav } from './desktop.js';
import { watchKeys } from './quick.js';
import { inviteCard, inviteView, keepInvite } from './invite.js';
import { initTheme } from './theme.js';
import { startTimeLimit } from './time-limit.js';
import { leaveGuard, clearLeaveGuard } from './leave-guard.js';

initTheme();

const splashT0 = performance.now();
const SPLASH_MIN_MS = document.documentElement.dataset.seen === undefined ? 900 : 0; // lo que tarda en montarse la estrella
/** Oculta la pantalla de entrada (shuriken) cuando la app ya está lista, respetando el mínimo para que se vea completa. */
function hideSplash() {
  const el = document.getElementById('splash');
  if (!el) return;
  const wait = Math.max(0, SPLASH_MIN_MS - (performance.now() - splashT0));
  setTimeout(() => {
    el.classList.add('hide');
    setTimeout(() => el.remove(), 220);
  }, wait);
}

const app = document.getElementById('app');
const shell = h('div', { class: 'shell' });
const accounts = () => import('./accounts.js');
const nav = h('nav', { class: 'nav', 'aria-label': 'Secciones' });
let view = null;
let cleanup = null;
let renderId = 0;
let currentTab = null;
const side = h('aside', { class: 'side', 'aria-label': 'Conversaciones' });
let sideCleanup = null;
const wideQuery = matchMedia('(min-width: 768px)');
const netbar = h('div', { class: 'netbar', role: 'status', 'aria-live': 'polite', hidden: true });

/** Pantalla amable cuando algo falla o no hay conexión. */
function errorScreen({ title, text, retry, offline = false }) {
  return h(
    'div',
    { class: 'empty error-screen' },
    emptyArt(offline ? 'wifi-off' : 'info'),
    h('h2', null, title),
    h('p', null, text),
    h('div', { class: 'empty-actions' }, retry && h('button', { class: 'btn primary', type: 'button', onClick: retry }, 'Reintentar'), !offline && h('a', { class: 'btn line', href: '#/' }, 'Ir al inicio')),
  );
}

/** Pantalla de cuenta suspendida (21-dic): bloquea toda la app en cuanto quien administra suspende
 *  la cuenta, tanto si pasa a media sesión (el servidor corta la siguiente acción autenticada) como
 *  si la persona vuelve a abrir la app ya suspendida. Solo deja cerrar sesión. */
function suspendedScreen(reason) {
  return h(
    'div',
    { class: 'empty error-screen' },
    emptyArt('block'),
    h('h2', null, 'Tu cuenta está suspendida'),
    h('p', null, reason ? `Motivo: ${reason}` : 'Has incumplido las normas de la comunidad de Shuji.'),
    h('div', { class: 'empty-actions' }, h('button', { class: 'btn primary', type: 'button', onClick: async () => { if (await accounts().then((m) => m.leaveAccount())) return; store.me = null; location.hash = '#/entrar'; location.reload(); } }, 'Cerrar sesión')),
  );
}

let netTimer = null;
function showNet(online) {
  clearTimeout(netTimer);
  if (!online) {
    netbar.textContent = 'Sin conexión. Reconectando…';
    netbar.className = 'netbar bad';
    netbar.hidden = false;
  } else if (!netbar.hidden && netbar.classList.contains('bad')) {
    netbar.textContent = 'Conectado de nuevo';
    netbar.className = 'netbar good';
    netTimer = setTimeout(() => (netbar.hidden = true), 2200);
  }
}

// Cualquier fallo inesperado se anota y se avisa sin romper la pantalla.
let lastAlert = 0;
function unexpected(err, kind) {
  if (err instanceof ApiError || err instanceof NetError) return; // esos ya se muestran donde ocurren
  const msg = String(err?.message ?? err ?? '');
  if (/ResizeObserver|Script error\.?$/i.test(msg)) return;
  reportError(err, kind);
  if (Date.now() - lastAlert > 8000) {
    lastAlert = Date.now();
    toast('Algo no ha salido bien. Si se repite, recarga la página.', true);
  }
}
window.addEventListener('error', (e) => unexpected(e.error ?? e.message, 'error'));
window.addEventListener('unhandledrejection', (e) => unexpected(e.reason, 'promesa'));
window.addEventListener('offline', () => showNet(false));
window.addEventListener('online', () => showNet(true));

const TABS = [
  { id: 'inicio', label: 'Inicio', href: '#/inicio', icon: 'home' },
  { id: 'chats', label: 'Chats', href: '#/', icon: 'chat' },
  { id: 'grupos', label: 'Grupos', href: '#/grupos', icon: 'group' },
  { id: 'buscar', label: 'Buscar', href: '#/buscar', icon: 'search' },
  { id: 'perfil', label: 'Perfil', href: '#/perfil', icon: 'user' },
];

/** El número de mensajes sin leer en el icono de la app instalada, como cualquier app de mensajes. */
function paintAppBadge() {
  const n = store.me ? unreadTotal() + unreadGroups() : 0;
  if ('setAppBadge' in navigator) (n ? navigator.setAppBadge(n) : navigator.clearAppBadge()).catch(() => {});
  document.title = tabTitle(n);
}
/** El título de la pestaña lleva el número de no leídos: se ve aunque la app esté en otra pestaña. */
function tabTitle(n = store.me ? unreadTotal() + unreadGroups() : 0) { return n ? `(${n > 99 ? '99+' : n}) Shuji` : 'Shuji'; }

function paintNav(active) {
  paintAppBadge();
  if (wideQuery.matches && store.me) return paintSideNav(nav, active, { counts: { chats: unreadTotal(), grupos: unreadGroups() }, repaint: () => paintNav(currentTab), shell });
  nav.replaceChildren(
    ...TABS.map((t) => {
      const count = t.id === 'chats' ? unreadTotal() : t.id === 'grupos' ? unreadGroups() : 0;
      // Perfil lleva tu foto, no un muñeco: se reconoce de un vistazo.
      const face = t.id === 'perfil' && store.me ? avatar(store.me, { size: 28 }) : icon(t.icon, 26);
      const link = h('a', { href: t.href, 'aria-current': t.id === active ? 'page' : null }, h('span', { class: 'nicon' }, face), h('span', { class: 'nlabel' }, t.label), count > 0 && h('span', { class: 'count', 'aria-label': `${count} sin leer` }, count > 99 ? '99+' : count));
      // Mantener pulsado tu perfil cambia de cuenta sin pasar por él.
      return t.id === 'perfil' && store.me ? onHold(link, () => accounts().then((m) => m.openAccounts(shell))) : link;
    }),
  );
}

/** Quien abre un enlace sin sesión (un perfil por su QR, una publicación, una invitación) va allí tras entrar. */
function rememberTarget(hash) {
  if (!hash || /^#\/?($|entrar|registro|recuperar)/.test(hash)) return;
  try { sessionStorage.setItem('pendingHash', hash); } catch {}
}

// Cada ruta dice qué pestaña resalta y si lleva la barra inferior.
function resolve(hash) {
  const parts = hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);
  const [a, b] = parts;
  if (!store.me) {
    rememberTarget(hash);
    if (a === 'i' && b) { keepInvite(b); return { redirect: '#/registro' }; }
    return { tab: null, nav: false, mount: (root) => authView(root, a), guest: true, ok: ['entrar', 'registro', 'recuperar'].includes(a) };
  }
  if (a === 'i' && b) return { tab: 'buscar', nav: false, mount: (root) => inviteView(root, b) };
  if (a === 'bienvenida') return { tab: null, nav: false, guest: true, mount: (root) => import('./views-welcome.js').then((m) => m.welcomeView(root)) };
  if (!a) return { tab: 'chats', nav: true, mount: wideQuery.matches ? placeholderView : chatsView };
  if (a === 'grupos' && b === 'unirse' && parts[2]) return { tab: 'grupos', nav: false, mount: (root) => groupsMod().then((m) => m.joinView(root, parts[2])) };
  if (a === 'comunidades') return { tab: 'grupos', nav: true, mount: (root) => groupsMod().then((m) => m.communitiesView(root)) };
  if (a === 'grupos') return { tab: 'grupos', nav: true, mount: wideQuery.matches ? groupPlaceholder : (root) => groupsMod().then((m) => m.groupsView(root)) };
  if (a === 'grupo' && b && parts[2] === 'info') return { tab: 'grupos', nav: false, mount: (root) => groupsMod().then((m) => m.groupInfoView(root, b)) };
  // 24-dic: enlace directo a un mensaje concreto (desde el panel de denuncias) — mismo groupChatView
  // de siempre, pero le pasa qué mensaje enfocar en cuanto cargue.
  if (a === 'grupo' && b && parts[2] === 'mensaje' && parts[3]) return { tab: 'grupos', nav: false, mount: (root) => groupsMod().then((m) => m.groupChatView(root, b, { focusMessageId: Number(parts[3]) })) };
  if (a === 'grupo' && b) return { tab: 'grupos', nav: false, mount: (root) => groupsMod().then((m) => m.groupChatView(root, b)) };
  if (a === 'inicio') return { tab: 'inicio', nav: true, mount: (root) => feedMod().then((m) => m.feedView(root)) };
  if (a === 'informacion') return { tab: 'inicio', nav: false, mount: (root) => feedMod().then((m) => m.informationView(root)) };
  if (a === 'actividad') return { tab: 'actividad', nav: false, mount: (root) => import('./views-notifications.js').then((m) => m.notificationsView(root)) };
  if (a === 'crear') return { tab: 'crear', nav: false, mount: (root) => feedMod().then((m) => m.createPostView(root, b === 'cita' ? Number(parts[2]) : null, b === 'etiqueta' && parts[2] ? `#${decodeURIComponent(parts[2])} ` : '')) };
  // 24-dic: enlace directo a un comentario concreto (desde el panel de denuncias) — mismo postView
  // de siempre, pero le pasa qué comentario abrir y enfocar en cuanto cargue.
  if (a === 'post' && b && parts[2] === 'comentario' && parts[3]) return { tab: 'inicio', nav: false, mount: (root) => feedMod().then((m) => m.postView(root, b, { focusCommentId: Number(parts[3]) })) };
  if (a === 'post' && b) return { tab: 'inicio', nav: false, mount: (root) => feedMod().then((m) => m.postView(root, b)) };
  if (a === 'tag' && b) return { tab: 'inicio', nav: false, mount: (root) => feedMod().then((m) => m.hashtagView(root, decodeURIComponent(b))) };
  if (a === 'u' && b && (parts[2] === 'seguidores' || parts[2] === 'siguiendo')) return { tab: b === store.me.username ? 'perfil' : 'buscar', nav: false, mount: (root) => feedMod().then((m) => m.peopleView(root, b, parts[2])) };
  if (a === 'buscar') return { tab: 'buscar', nav: true, mount: searchView };
  if (a === 'perfil' && b === 'archivo') return { tab: 'perfil', nav: false, mount: (root) => import('./views-archive.js').then((m) => m.archiveView(root)) };
  if (a === 'perfil' && b === 'anonimos') return { tab: 'perfil', nav: false, mount: (root) => import('./views-anon.js').then((m) => m.anonInboxView(root)) };
  if (a === 'perfil' && b === 'bloqueados') return { tab: 'perfil', nav: false, mount: (root) => profileMod().then((m) => m.blockedView(root)) };
  if (a === 'perfil' && b === 'silenciados') return { tab: 'perfil', nav: false, mount: (root) => import('./quiet.js').then((m) => m.quietView(root)) };
  if (a === 'perfil' && b === 'historia-oculta') return { tab: 'perfil', nav: false, mount: (root) => profileMod().then((m) => m.hiddenStoriesView(root)) };
  if (a === 'perfil' && b === 'visitas') return { tab: 'perfil', nav: false, mount: (root) => profileMod().then((m) => m.visitsView(root)) };
  const setting = { ajustes: 'settingsView', privacidad: 'privacyView', seguridad: 'securityView', avisos: 'noticesView', tiempo: 'timeView', datos: 'dataView', palabras: 'wordsView' }[b];
  if (a === 'perfil' && setting) return { tab: 'perfil', nav: false, mount: (root) => import('./views-settings.js').then((m) => m[setting](root)) };
  if (a === 'perfil' && b === 'tema') return { tab: 'perfil', nav: false, mount: (root) => profileMod().then((m) => m.themeView(root)) };
  if (a === 'perfil' && b === 'admin') return { tab: 'perfil', nav: false, mount: (root) => (store.me.isAdmin ? import('./views-admin.js').then((m) => m.adminReportsView(root)) : profileMod().then((m) => m.profileView(root))) };
  if (a === 'perfil' && b === 'premium') return { tab: 'perfil', nav: false, mount: (root) => import('./views-premium.js').then((m) => m.premiumView(root)) };
  if (a === 'perfil' && b === 'promocion') return { tab: 'perfil', nav: false, mount: (root) => import('./views-promotion.js').then((m) => m.promotionView(root)) };
  if (a === 'perfil' && b === 'nota') return { tab: 'perfil', nav: false, mount: (root) => profileMod().then((m) => m.noteView(root)) };
  if (a === 'perfil' && b === 'editar') return { tab: 'perfil', nav: false, mount: (root) => profileMod().then((m) => m.editView(root)) };
  if (a === 'perfil') return { tab: 'perfil', nav: true, mount: (root) => profileMod().then((m) => m.profileView(root)) };
  if (a === 'u' && b) return { tab: b === store.me.username ? 'perfil' : 'buscar', nav: true, mount: (root) => profileMod().then((m) => m.profileView(root, b)) };
  if (a === 'chat' && b && parts[2] === 'mensaje') return { tab: 'chats', nav: false, hideFab: true, mount: (root) => chatMod().then((m) => m.chatView(root, b, { focusMessageId: Number(parts[3]) })) };
  if (a === 'chat' && b) return { tab: 'chats', nav: false, hideFab: true, mount: (root) => chatMod().then((m) => m.chatView(root, b)) };
  if (a === 'compartir') return { tab: 'chats', nav: false, mount: (root) => import('./share-in.js').then((m) => m.shareView(root)) };
  if (a === 'solicitudes') return { tab: 'chats', nav: false, mount: requestsView };
  return { redirect: '#/' };
}

/** Sin chats o sin grupos, la lista de al lado ya dice qué hacer: aquí va tu invitación, no lo mismo otra vez. */
function invitePane(root) {
  root.append(h('div', { class: 'inv-pane' }, h('h2', null, 'Trae a tus amigos'), h('p', null, 'Quien entre con tu enlace te verá a ti primero.'), inviteCard()));
}

function placeholderView(root) {
  root.classList.add('fixed');
  if (!store.chats.length) return void invitePane(root);
  root.append(h('div', { class: 'empty' }, h('div', { class: 'art art-icon', 'aria-hidden': 'true' }, icon('chat', 28)), h('h2', null, 'Elige una conversación'), h('p', null, 'Tus chats están a la izquierda. También puedes buscar a alguien nuevo.'), h('a', { class: 'btn primary', href: '#/buscar' }, 'Buscar a alguien')));
}

function groupPlaceholder(root) {
  root.classList.add('fixed');
  if (!store.groups.length) return void invitePane(root);
  root.append(h('div', { class: 'empty' }, h('div', { class: 'art art-icon', 'aria-hidden': 'true' }, icon('group', 28)), h('h2', null, 'Tus grupos'), h('p', null, 'Elige uno de la lista, crea el tuyo o descubre comunidades.'),
    h('div', { class: 'empty-actions' }, h('button', { class: 'btn primary', type: 'button', onClick: () => groupsMod().then((m) => m.openCreateSheet(shell)) }, 'Crear un grupo'), h('a', { class: 'btn', href: '#/comunidades' }, 'Ver comunidades'))));
}

// En pantallas anchas la lista (de chats o de grupos) se queda a un lado, como en WhatsApp Web o Discord.
const SIDES = { chats: chatsView, grupos: (root) => groupsMod().then((m) => m.groupsView(root)) };
let sideKind = null;
function syncSide(kind) {
  if (kind !== sideKind) {
    sideCleanup?.();
    sideCleanup = null;
    side.remove();
    side.replaceChildren();
    sideKind = kind;
    if (kind) {
      side.setAttribute('aria-label', kind === 'chats' ? 'Conversaciones' : 'Grupos');
      shell.insertBefore(side, nav);
      Promise.resolve(SIDES[kind](side)).then((fn) => {
        if (typeof fn === 'function') { if (sideKind === kind) sideCleanup = fn; else fn(); }
      });
    }
  }
  markSide();
  shell.classList.toggle('has-side', !!kind);
}
/** En la lista del lado queda marcada la conversación abierta. */
function markSide() {
  const open = location.hash.split('/').slice(0, 3).join('/');
  for (const a of side.querySelectorAll('a.row')) a.toggleAttribute('data-open', a.getAttribute('href') === open);
}
new MutationObserver(markSide).observe(side, { childList: true, subtree: true });

// La flecha de una página vuelve de verdad a la anterior cuando es la misma a la que apunta; si no, se
// irían apilando pantallas y el «atrás» del teléfono daría vueltas en redondo.
let here = location.hash;
let before = null;
let settled = false; // la pantalla terminó de montarse sin fallos: se puede conservar
let visits = Date.now();
document.addEventListener('click', (e) => {
  const a = e.target.closest?.('.has-back > a.icon-btn');
  if (!a || before !== a.getAttribute('href')) return;
  e.preventDefault();
  history.back();
});

async function render() {
  // Vuelta automática tras cancelar una salida con cambios sin guardar: no se repinta nada.
  if (leaveGuard.restoring) return void (leaveGuard.restoring = false);
  // Pantalla con cambios sin guardar (Editar perfil): si la ruta se va de ella, pedir confirmación.
  // Redimensionar la ventana no cuenta como salir (la ruta sigue siendo la misma).
  if (leaveGuard.dirty && location.hash !== leaveGuard.hash && leaveGuard.dirty()) {
    const back = leaveGuard.hash;
    const target = location.hash; // adonde quería ir la persona: se va allí si confirma la salida
    leaveGuard.ask?.(() => { clearLeaveGuard(); location.hash = target; });
    if (back && location.hash !== back) { leaveGuard.restoring = true; location.hash = back; }
    return;
  }
  if (location.hash !== leaveGuard.hash) clearLeaveGuard();
  const id = ++renderId;
  const left = here;
  if (location.hash !== here) { before = here; here = location.hash; }
  // Una entrada nueva del historial empieza de cero; al volver atrás (o a una pestaña) se recupera lo que había.
  const entry = history.state?.nav;
  if (entry == null) history.replaceState({ ...history.state, nav: ++visits }, '');
  const route = resolve(location.hash);
  if (!store.me && route.ok === false) return void (location.hash = '#/entrar');
  if (route.redirect) return void (location.hash = route.redirect);

  const kept = left !== location.hash && (entry != null || TABS.some((t) => t.href === (location.hash || '#/'))) ? takeView(location.hash || '#/') : null;
  if (!(settled && left !== location.hash && keepView(left || '#/', view, cleanup))) cleanup?.();
  cleanup = null;
  settled = false;
  view?.remove();
  view = kept?.view ?? h('main', { class: `view${shell.dataset.from ? ` from-${shell.dataset.from}` : ''}`, id: 'main' });
  delete shell.dataset.from;
  if (kept) view.className = view.className.replace(/ ?from-\w+/, '');
  shell.insertBefore(view, nav);
  const wide = wideQuery.matches;
  shell.classList.toggle('no-nav', !(route.nav || (wide && !route.guest)));
  syncSide(wide && !route.guest && SIDES[route.tab] ? route.tab : null);
  currentTab = route.tab;
  if (route.nav && before) useFresh();
  paintNav(currentTab);
  document.title = tabTitle();
  if (kept) {
    cleanup = kept.cleanup;
    settled = true;
    kept.place();
    bus.emit('shown', { view }); // lo que cambia solo (historias, notas) se pone al día sin mover nada
    return;
  }

  // Si tarda, se enseña la forma de la pantalla; se quita en cuanto la de verdad pinta algo.
  let skel = null;
  const mounting = view;
  const seen = new MutationObserver(() => { if (skel && mounting.childElementCount > 1) { skel.remove(); skel = null; } });
  const wait = setTimeout(() => {
    if (id !== renderId || mounting.childElementCount) return;
    skel = skelScreen(location.hash);
    if (skel) { mounting.append(skel); seen.observe(mounting, { childList: true }); }
  }, 140);
  const ready = () => { clearTimeout(wait); seen.disconnect(); skel?.remove(); };

  let result;
  try {
    result = await route.mount(view);
    ready();
  } catch (err) {
    ready();
    if (id !== renderId) return;
    const offline = err instanceof NetError;
    if (!offline && !(err instanceof ApiError)) reportError(err, 'pantalla');
    view.classList.remove('fixed');
    const up = route.nav || route.guest ? null : h('header', { class: 'top has-back' }, h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Volver', onClick: () => { if (before != null) history.back(); else location.hash = '#/'; } }, icon('back')));
    view.replaceChildren(...[up, errorScreen(offline ? { title: 'Sin conexión', text: 'No podemos llegar al servidor. Revisa tu internet y vuelve a intentarlo.', retry: render, offline: true } : { title: 'Algo no salió bien', text: 'Ya hemos anotado el fallo. Prueba de nuevo o vuelve al inicio.', retry: render })].filter(Boolean));
    return;
  }
  if (id !== renderId) {
    if (typeof result === 'function') result();
    return;
  }
  cleanup = typeof result === 'function' ? result : null;
  settled = true;
  view.scrollTop = 0;
}

/** Tocar la pestaña en la que ya se está: sube arriba del todo y, si ya se estaba arriba, la vuelve a cargar. */
nav.addEventListener('click', (e) => {
  const a = e.target.closest('a');
  if (!a || a.getAttribute('href') !== (location.hash || '#/')) return;
  e.preventDefault();
  if (view && view.scrollTop > 4) view.scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  else render();
});

function start() {
  // El botón flotante de "Publicar" se quitó (26-dic): en Chats no tenía sentido y Inicio y Perfil ya tienen su "+".
  shell.append(netbar, nav);
  swipeTabs(shell, () => TABS.map((t) => t.href), () => (wideQuery.matches || shell.classList.contains('no-nav') ? -1 : TABS.findIndex((t) => t.href === (location.hash || '#/'))));
  app.replaceChildren(shell);
  window.addEventListener('hashchange', render);
  wideQuery.addEventListener('change', () => { forgetViews(); render(); });

  bus.on('net', (ev) => showNet(ev.online));
  bus.on('chats', () => {
    if (store.me) paintNav(currentTab);
  });
  bus.on('groups', () => {
    if (store.me) paintNav(currentTab);
  });
  startTimeLimit();
  watchKeyboard();
  startGroupAlerts();
  startCallAlerts();
  startRoomAlerts();
  startAwardAlerts();
  watchKeys(shell);
  bus.on('gift', (ev) => toast(`${ev.from.name} te ha regalado Premium. Míralo en Ajustes → Premium`));
  bus.on('mention', (ev) => toast(`${ev.from.name} te mencionó en su nota`));
  bus.on('groupmention', (ev) => wantsNotice('mentions') && toast(`${ev.from.name} te mencionó en #${ev.channelName} · ${ev.groupName}`));
  bus.on('login', async () => {
    connect();
    flush();
    await Promise.all([refreshChats().catch(() => {}), refreshGroups().catch(() => {})]);
    let next = '#/';
    try {
      if (sessionStorage.getItem('welcome')) {
        sessionStorage.removeItem('welcome');
        next = '#/bienvenida'; // adonde iba (pendingHash) se abre al terminarla
      } else {
        next = sessionStorage.getItem('pendingHash') || '#/';
        sessionStorage.removeItem('pendingHash');
      }
    } catch {}
    location.hash = next;
  });
  bus.on('logout', () => {
    paintAppBadge();
    location.hash = '#/entrar';
  });
  bus.on('unauthorized', () => {
    if (!store.me) return;
    disconnect();
    store.me = null;
    location.hash = '#/entrar';
  });
  bus.on('suspended', () => {
    if (!store.me) return;
    disconnect();
    app.replaceChildren(suspendedScreen(store.me.suspendedReason));
  });

  render();
}

// Versión nueva ya descargada: se cambia cuando no molesta (al dejar la app en segundo plano o al ir a otra pestaña).
let fresh = null;
const busy = () => leaveGuard.ask || uploading() || layersOpen() || document.querySelector('.call-overlay') || document.activeElement?.value;
function useFresh() {
  if (!fresh || busy()) return;
  fresh.postMessage({ type: 'activate' });
  // A veces el navegador no suelta la versión vieja mientras la página siga abierta: recargar lo resuelve. Como mucho
  // una vez cada diez minutos, para no recargar en bucle si algo falla.
  setTimeout(() => {
    let last = 0;
    try { last = Number(sessionStorage.getItem('fresh-reload')) || 0; } catch { return; }
    if (busy() || Date.now() - last < 600_000) return;
    sessionStorage.setItem('fresh-reload', String(Date.now()));
    location.reload();
  }, 1200);
}
function watchUpdates(reg) {
  const ready = () => { if (reg.waiting && navigator.serviceWorker.controller) fresh = reg.waiting; };
  ready();
  reg.addEventListener('updatefound', () => reg.installing?.addEventListener('statechange', ready));
  let checked = Date.now();
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return void useFresh();
    if (Date.now() - checked > 30 * 60_000) { checked = Date.now(); reg.update().catch(() => {}); }
  });
}

// Service worker: deja abrir la app aunque no haya conexión y permite instalarla (solo en localhost o HTTPS).
if ('serviceWorker' in navigator && window.isSecureContext) {
  navigator.serviceWorker.register('/sw.js').then(watchUpdates).catch(() => {});
  let first = !navigator.serviceWorker.controller; // la primera vez que se instala no hay nada viejo que cambiar
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (first) first = false; else location.reload(); });
  // Al tocar un aviso push con la app ya abierta en una pestaña, el service worker la trae al
  // frente y le manda aquí a dónde ir (no puede cambiar el hash de la página él mismo).
  navigator.serviceWorker.addEventListener('message', (e) => {
    if (e.data?.type === 'nav' && e.data.url) location.hash = e.data.url.replace(/^#/, '');
  });
}

(async () => {
  try {
    const { user } = await api('GET', '/api/me');
    store.me = user;
    if (user) {
      connect();
      flush(); // lo que quedó escrito sin conexión
      await Promise.all([refreshChats().catch(() => {}), refreshGroups().catch(() => {})]);
    }
  } catch (err) {
    if (err instanceof NetError) {
      // sin conexión al abrir: no es que haya salido de su cuenta; se ofrece reintentar
      app.replaceChildren(h('div', { class: 'shell' }, errorScreen({ title: 'Sin conexión', text: 'No podemos llegar al servidor. Revisa tu internet y vuelve a intentarlo.', retry: () => location.reload(), offline: true })));
      hideSplash();
      return;
    }
    store.me = null;
  }
  if (!store.me && !/^#\/(entrar|registro|recuperar|i\/)/.test(location.hash)) { rememberTarget(location.hash); location.hash = '#/entrar'; }
  start();
  if (store.me?.suspended) app.replaceChildren(suspendedScreen(store.me.suspendedReason));
  hideSplash();
})();
