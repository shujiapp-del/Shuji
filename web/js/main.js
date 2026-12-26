// Arranque, rutas y barra inferior.
import { swipeTabs } from './tab-swipe.js';
import { ApiError, NetError, api, bus, connect, disconnect, refreshChats, refreshGroups, reportError, store, unreadGroups, unreadTotal } from './core.js';
import { h, icon, toast } from './dom.js';
import { authView, chatsView, requestsView, searchView } from './views-basic.js';
// Las vistas pesadas se cargan al entrar en ellas, no al abrir la app (26-dic): el arranque baja mucho de peso.
const chatMod = () => import('./views-chat.js');
import { startGroupAlerts } from './group-alerts.js';
const groupsMod = () => import('./views-groups.js');
import { startCallAlerts } from './calls.js';
const feedMod = () => import('./views-feed.js');
const profileMod = () => import('./views-profile.js');
import { initTheme } from './theme.js';
import { startTimeLimit } from './time-limit.js';
import { leaveGuard, clearLeaveGuard } from './leave-guard.js';

initTheme();

const splashT0 = performance.now();
const SPLASH_MIN_MS = 1400;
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
const nav = h('nav', { class: 'nav', 'aria-label': 'Secciones' });
let view = null;
let cleanup = null;
let renderId = 0;
let currentTab = null;
const side = h('aside', { class: 'side', 'aria-label': 'Conversaciones' });
let sideCleanup = null;
const wideQuery = matchMedia('(min-width: 900px)');
const netbar = h('div', { class: 'netbar', role: 'status', 'aria-live': 'polite', hidden: true });

/** Pantalla amable cuando algo falla o no hay conexión. */
function errorScreen({ title, text, retry, offline = false }) {
  return h(
    'div',
    { class: 'empty error-screen' },
    h('div', { class: `err-art${offline ? ' off' : ''}`, 'aria-hidden': 'true' }, h('i'), h('i'), h('b', null, offline ? '⌁' : '!')),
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
    h('div', { class: 'err-art', 'aria-hidden': 'true' }, h('i'), h('i'), h('b', null, '⛔')),
    h('h2', null, 'Tu cuenta está suspendida'),
    h('p', null, reason ? `Motivo: ${reason}` : 'Has incumplido las normas de la comunidad de Shuji.'),
    h('div', { class: 'empty-actions' }, h('button', { class: 'btn primary', type: 'button', onClick: async () => { await api('POST', '/api/logout').catch(() => {}); store.me = null; location.hash = '#/entrar'; location.reload(); } }, 'Cerrar sesión')),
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

function paintNav(active) {
  nav.replaceChildren(
    ...TABS.map((t) => {
      const count = t.id === 'chats' ? unreadTotal() : t.id === 'grupos' ? unreadGroups() : 0;
      return h('a', { href: t.href, 'aria-current': t.id === active ? 'page' : null }, h('span', { class: 'nicon' }, icon(t.icon)), t.label, count > 0 && h('span', { class: 'count', 'aria-label': `${count} sin leer` }, count > 99 ? '99+' : count));
    }),
  );
}

// Botón de publicar: se probó como sexta pestaña dentro de la barra y "dañaba el diseño" (seis
// iconos apretados) — ahora es un botón flotante aparte, de modo que se ve (siempre encima de
// todo) sin apretar ni competir con las cinco pestañas reales.
const createFab = h('a', { class: 'create-fab', href: '#/crear', 'aria-label': 'Publicar' }, icon('plus', 24));

/** Quien abre un enlace sin sesión (un perfil por su QR, una publicación, una invitación) va allí tras entrar. */
function rememberTarget(hash) {
  if (!hash || /^#\/?($|entrar|registro)/.test(hash)) return;
  try { sessionStorage.setItem('pendingHash', hash); } catch {}
}

// Cada ruta dice qué pestaña resalta y si lleva la barra inferior.
function resolve(hash) {
  const parts = hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);
  const [a, b] = parts;
  if (!store.me) {
    rememberTarget(hash);
    return { tab: null, nav: false, mount: (root) => authView(root, a === 'registro' ? 'registro' : 'entrar'), guest: true, ok: a === 'entrar' || a === 'registro' };
  }
  if (!a) return { tab: 'chats', nav: true, mount: wideQuery.matches ? placeholderView : chatsView };
  if (a === 'grupos' && b === 'unirse' && parts[2]) return { tab: 'grupos', nav: false, mount: (root) => groupsMod().then((m) => m.joinView(root, parts[2])) };
  if (a === 'comunidades') return { tab: 'grupos', nav: true, mount: (root) => groupsMod().then((m) => m.communitiesView(root)) };
  if (a === 'grupos') return { tab: 'grupos', nav: true, mount: (root) => groupsMod().then((m) => m.groupsView(root)) };
  if (a === 'grupo' && b && parts[2] === 'info') return { tab: 'grupos', nav: false, mount: (root) => groupsMod().then((m) => m.groupInfoView(root, b)) };
  // 24-dic: enlace directo a un mensaje concreto (desde el panel de denuncias) — mismo groupChatView
  // de siempre, pero le pasa qué mensaje enfocar en cuanto cargue.
  if (a === 'grupo' && b && parts[2] === 'mensaje' && parts[3]) return { tab: 'grupos', nav: false, mount: (root) => groupsMod().then((m) => m.groupChatView(root, b, { focusMessageId: Number(parts[3]) })) };
  if (a === 'grupo' && b) return { tab: 'grupos', nav: false, mount: (root) => groupsMod().then((m) => m.groupChatView(root, b)) };
  if (a === 'inicio') return { tab: 'inicio', nav: true, mount: (root) => feedMod().then((m) => m.feedView(root)) };
  if (a === 'informacion') return { tab: 'inicio', nav: false, mount: (root) => feedMod().then((m) => m.informationView(root)) };
  if (a === 'actividad') return { tab: 'inicio', nav: false, mount: (root) => import('./views-notifications.js').then((m) => m.notificationsView(root)) };
  if (a === 'crear') return { tab: 'inicio', nav: false, mount: (root) => feedMod().then((m) => m.createPostView(root)) };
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
  if (a === 'perfil' && b === 'historia-oculta') return { tab: 'perfil', nav: false, mount: (root) => profileMod().then((m) => m.hiddenStoriesView(root)) };
  if (a === 'perfil' && b === 'visitas') return { tab: 'perfil', nav: false, mount: (root) => profileMod().then((m) => m.visitsView(root)) };
  if (a === 'perfil' && b === 'privacidad') return { tab: 'perfil', nav: false, mount: (root) => profileMod().then((m) => m.privacyView(root)) };
  if (a === 'perfil' && b === 'tema') return { tab: 'perfil', nav: false, mount: (root) => profileMod().then((m) => m.themeView(root)) };
  if (a === 'perfil' && b === 'admin') return { tab: 'perfil', nav: false, mount: (root) => (store.me.isAdmin ? import('./views-admin.js').then((m) => m.adminReportsView(root)) : profileMod().then((m) => m.profileView(root))) };
  if (a === 'perfil' && b === 'premium') return { tab: 'perfil', nav: false, mount: (root) => import('./views-premium.js').then((m) => m.premiumView(root)) };
  if (a === 'perfil' && b === 'promocion') return { tab: 'perfil', nav: false, mount: (root) => import('./views-promotion.js').then((m) => m.promotionView(root)) };
  if (a === 'perfil' && b === 'nota') return { tab: 'perfil', nav: false, mount: (root) => profileMod().then((m) => m.noteView(root)) };
  if (a === 'perfil' && b === 'editar') return { tab: 'perfil', nav: false, mount: (root) => profileMod().then((m) => m.editView(root)) };
  if (a === 'perfil') return { tab: 'perfil', nav: true, mount: (root) => profileMod().then((m) => m.profileView(root)) };
  if (a === 'u' && b) return { tab: b === store.me.username ? 'perfil' : 'buscar', nav: true, mount: (root) => profileMod().then((m) => m.profileView(root, b)) };
  if (a === 'chat' && b) return { tab: 'chats', nav: false, hideFab: true, mount: (root) => chatMod().then((m) => m.chatView(root, b)) };
  if (a === 'solicitudes') return { tab: 'chats', nav: false, mount: requestsView };
  return { redirect: '#/' };
}

function placeholderView(root) {
  root.classList.add('fixed');
  root.append(h('div', { class: 'empty' }, h('div', { class: 'art art-icon', 'aria-hidden': 'true' }, icon('chat', 28)), h('h2', null, 'Elige una conversación'), h('p', null, 'Tus chats están a la izquierda. También puedes buscar a alguien nuevo.'), h('a', { class: 'btn primary', href: '#/buscar' }, 'Buscar a alguien')));
}

// En pantallas anchas la lista de chats se queda a un lado (como WhatsApp Web o Discord).
function syncSide(show) {
  if (show && !side.isConnected) {
    shell.insertBefore(side, nav);
    const r = chatsView(side);
    Promise.resolve(r).then((fn) => {
      if (typeof fn === 'function') sideCleanup = side.isConnected ? fn : (fn(), null);
    });
  } else if (!show && side.isConnected) {
    sideCleanup?.();
    sideCleanup = null;
    side.remove();
    side.replaceChildren();
  }
  shell.classList.toggle('has-side', show);
}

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
  const route = resolve(location.hash);
  if (!store.me && route.ok === false) return void (location.hash = '#/entrar');
  if (route.redirect) return void (location.hash = route.redirect);

  cleanup?.();
  cleanup = null;
  view?.remove();
  view = h('main', { class: `view${shell.dataset.from ? ` from-${shell.dataset.from}` : ''}`, id: 'main' });
  delete shell.dataset.from;
  shell.insertBefore(view, nav);
  const wide = wideQuery.matches;
  shell.classList.toggle('no-nav', !(route.nav || (wide && !route.guest)));
  syncSide(wide && route.tab === 'chats' && !route.guest);
  currentTab = route.tab;
  paintNav(currentTab);
  // En Inicio ya hay un "+" propio en la cabecera del feed, en Perfil ya está "Publicar"/"Nueva",
  // y en Grupos el "+" de la cabecera ya es "Crear un grupo" — mostrar también el flotante ahí
  // es redundante y, peor, pone dos "+" en pantalla con significados distintos a la vez. Dentro de
  // una conversación abierta (`hideFab`) tampoco: en escritorio la barra lateral se queda fija y,
  // sin este aviso, el botón flotante de "Publicar" se quedaba encima del todo del cuadro de
  // escribir mensaje — ruido visual justo donde la persona está escribiendo (19-dic). 21-dic:
  // también se quita de Buscar, señalado por la persona como "cosa innecesaria" ahí — tiene sentido
  // en Inicio/Chats (se puede querer publicar o escribir en cualquier momento), pero no mientras se
  // busca a alguien: no tiene relación con lo que se está haciendo en esa pantalla, solo tapaba la
  // esquina sin ninguna razón ligada a buscar.
  document.title = 'Shuji';

  let result;
  try {
    result = await route.mount(view);
  } catch (err) {
    if (id !== renderId) return;
    const offline = err instanceof NetError;
    if (!offline && !(err instanceof ApiError)) reportError(err, 'pantalla');
    view.classList.remove('fixed');
    view.replaceChildren(errorScreen(offline ? { title: 'Sin conexión', text: 'No podemos llegar al servidor. Revisa tu internet y vuelve a intentarlo.', retry: render, offline: true } : { title: 'Algo no salió bien', text: 'Ya hemos anotado el fallo. Prueba de nuevo o vuelve al inicio.', retry: render }));
    return;
  }
  if (id !== renderId) {
    if (typeof result === 'function') result();
    return;
  }
  cleanup = typeof result === 'function' ? result : null;
  view.scrollTop = 0;
}

function start() {
  // El botón flotante de "Publicar" se quitó (26-dic): en Chats no tenía sentido y Inicio y Perfil ya tienen su "+".
  shell.append(netbar, nav);
  swipeTabs(shell, () => TABS.map((t) => t.href), () => (wideQuery.matches || shell.classList.contains('no-nav') ? -1 : TABS.findIndex((t) => t.href === (location.hash || '#/'))));
  app.replaceChildren(shell);
  window.addEventListener('hashchange', render);
  wideQuery.addEventListener('change', render);

  bus.on('net', (ev) => showNet(ev.online));
  bus.on('chats', () => {
    if (store.me) paintNav(currentTab);
  });
  bus.on('groups', () => {
    if (store.me) paintNav(currentTab);
  });
  startTimeLimit();
  startGroupAlerts();
  startCallAlerts();
  bus.on('gift', (ev) => toast(`${ev.from.name} te ha regalado Premium. Míralo en Perfil → Premium`));
  bus.on('mention', (ev) => toast(`${ev.from.name} te mencionó en su nota`));
  bus.on('groupmention', (ev) => toast(`${ev.from.name} te mencionó en #${ev.channelName} · ${ev.groupName}`));
  bus.on('login', async () => {
    connect();
    await Promise.all([refreshChats().catch(() => {}), refreshGroups().catch(() => {})]);
    let next = '#/';
    try {
      next = sessionStorage.getItem('pendingHash') || '#/';
      sessionStorage.removeItem('pendingHash');
    } catch {}
    location.hash = next;
  });
  bus.on('logout', () => {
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

// Service worker: deja abrir la app aunque no haya conexión y permite instalarla (solo en localhost o HTTPS).
if ('serviceWorker' in navigator && window.isSecureContext) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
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
  if (!store.me && !/^#\/(entrar|registro)/.test(location.hash)) { rememberTarget(location.hash); location.hash = '#/entrar'; }
  start();
  if (store.me?.suspended) app.replaceChildren(suspendedScreen(store.me.suspendedReason));
  hideSplash();
})();
