// Service worker: primero la red (para recibir siempre lo último) y, sin conexión, lo guardado.
// Desde el 11-dic, también recibe y muestra los avisos push de verdad (ver web/js/push.js y
// server/push.ts) — esta es la única parte que de verdad necesita que el service worker exista
// mientras la pestaña está cerrada; el resto de este archivo es solo caché para no depender de red.
const CACHE = "app-v111";
const SHELL = ["/", "/css/app.css", "/fonts/Inter-latin.woff2", "/css/design.css", "/css/messages.css", "/css/lists.css", "/css/chat-photo.css", "/css/profile.css", "/css/groups.css", "/css/editor.css", "/css/auth.css", "/css/videos.css", "/js/main.js", "/js/core.js", "/js/dom.js", "/js/msg-kinds.js", "/js/file-msg.js", "/js/msg-menu.js", "/js/msg-motion.js", "/js/bubble.js", "/js/options.js", "/js/chat-photo.js", "/js/emojis.js", "/js/group-form.js", "/js/qr.js", "/js/views-auth.js", "/js/views-settings.js", "/js/drafts.js", "/js/tab-swipe.js", "/js/views-basic.js", "/js/views-chat.js", "/js/views-profile.js", "/js/pet.js", "/js/safety.js", "/js/fx.js", "/js/views-premium.js", "/js/views-groups.js", "/js/sheet.js", "/js/mute.js", "/js/channel-manage.js", "/js/text-tool.js", "/js/text-styles.js", "/js/post-drafts.js", "/js/accounts.js", "/js/people-pick.js", "/js/person-card.js", "/js/chat-tools.js", "/js/group-manage.js", "/js/video-viewer.js", "/js/voice-record.js", "/js/voice-note.js", "/js/send-to.js", "/js/msg-select.js", "/js/chat-search.js", "/js/reaction-list.js", "/js/group-alerts.js", "/js/decor.js", "/js/buddies.js", "/js/covers.js", "/js/covers-ambient.js", "/js/views-stories.js", "/js/story-editor.js", "/js/story-filters.js", "/js/cropper.js", "/js/mystickers.js", "/js/views-anon.js", "/js/views-archive.js", "/js/views-feed.js", "/js/external-link.js", "/js/push.js", "/icon.svg", "/logo.svg", "/manifest.webmanifest", "/js/calls.js", "/js/layers.js", "/js/story-audience.js", "/js/leave-guard.js", "/js/overlay-editor.js", "/js/resize.js", "/js/theme-boot.js", "/js/theme.js", "/js/time-limit.js", "/js/views-admin.js", "/js/views-bg.js", "/js/views-notifications.js", "/js/views-promotion.js"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin) return;
  if (url.pathname.startsWith("/api/") || url.pathname === "/ws") return; // los datos nunca se guardan
  e.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(async () => (await caches.match(req)) || (req.mode === "navigate" ? caches.match("/") : Response.error())),
  );
});

// Avisos push: el servidor nunca manda el texto del mensaje en sí en el aviso (solo "Nuevo mensaje
// de <nombre>"), así que no hay nada sensible que proteger aquí — solo mostrarlo.
self.addEventListener("push", (e) => {
  let data = {};
  try { data = e.data ? e.data.json() : {}; } catch {}
  e.waitUntil(self.registration.showNotification(data.title || "Shuji", {
    body: data.body || "",
    icon: "/icon.svg",
    tag: data.tag || "shuji",
    data: { url: data.url || "/" },
  }));
});

// Tocar el aviso: si ya hay una pestaña de la app abierta, la trae al frente y la lleva a la
// conversación en concreto; si no, abre una nueva.
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = e.notification.data?.url || "/";
  e.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      for (const c of list) {
        if ("focus" in c) { c.postMessage({ type: "nav", url }); return c.focus(); }
      }
      return self.clients.openWindow(url);
    }),
  );
});
