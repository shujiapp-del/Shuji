// Service worker: la app se abre desde lo guardado de esta versión (al instante, también con mala cobertura o sin ella).
// Al cambiar CACHE el navegador baja la versión nueva entera por detrás y main.js la activa en un momento tranquilo:
// así nunca se mezclan archivos de dos versiones. Por eso hay que subir CACHE en cada cambio de la web.
// Desde el 11-dic, también recibe y muestra los avisos push de verdad (ver web/js/push.js y
// server/push.ts) — esta es la única parte que de verdad necesita que el service worker exista
// mientras la pestaña está cerrada; el resto de este archivo es solo caché para no depender de red.
const CACHE = "app-v284";
const SHELL = ["/", "/css/app.css", "/fonts/Inter-latin.woff2", "/css/design.css", "/css/messages.css", "/css/lists.css", "/css/chat-photo.css", "/css/profile.css", "/css/groups.css", "/css/editor.css", "/css/auth.css", "/css/videos.css", "/css/calls.css", "/css/awards.css", "/css/desktop.css", "/css/look.css", "/js/main.js", "/js/desktop.js", "/js/awards.js", "/js/video-trim.js", "/js/video-clip.js", "/js/invite.js", "/js/post-extras.js", "/js/rich.js", "/js/marks.js", "/js/group-row.js", "/js/chat-lists.js", "/js/quick.js", "/js/chat-info.js", "/js/community-row.js", "/js/views-welcome.js", "/js/call-log.js", "/js/events.js", "/js/suggestions.js", "/js/feed-suggest.js", "/js/saved-dirs.js", "/js/core.js", "/js/offline-data.js", "/js/dom.js", "/js/skeleton.js", "/js/msg-kinds.js", "/js/file-msg.js", "/js/msg-menu.js", "/js/msg-motion.js", "/js/bubble.js", "/js/options.js", "/js/chat-photo.js", "/js/zoom.js", "/js/emojis.js", "/js/group-form.js", "/js/qr.js", "/js/views-auth.js", "/js/views-settings.js", "/js/drafts.js", "/js/tab-swipe.js", "/js/views-basic.js", "/js/views-chat.js", "/js/views-profile.js", "/js/pet.js", "/js/safety.js", "/js/fx.js", "/js/views-premium.js", "/js/views-groups.js", "/js/pin-banner.js", "/js/typing-state.js", "/js/reply-bar.js", "/js/write-gate.js", "/js/rtc-config.js", "/js/sheet.js", "/js/mute.js", "/js/row-actions.js", "/js/channel-manage.js", "/js/text-tool.js", "/js/text-styles.js", "/js/post-drafts.js", "/js/accounts.js", "/js/people-pick.js", "/js/person-card.js", "/js/place-card.js", "/js/chat-tools.js", "/js/group-manage.js", "/js/video-viewer.js", "/js/video-backdrop.js", "/js/voice-record.js", "/js/voice-note.js", "/js/send-to.js", "/js/msg-select.js", "/js/chat-search.js", "/js/reaction-list.js", "/js/group-alerts.js", "/js/decor.js", "/js/buddies.js", "/js/covers.js", "/js/covers-ambient.js", "/js/views-stories.js", "/js/story-editor.js", "/js/story-filters.js", "/js/cropper.js", "/js/mystickers.js", "/js/views-anon.js", "/js/views-archive.js", "/js/views-feed.js", "/js/external-link.js", "/js/push.js", "/icon.svg", "/logo.svg", "/manifest.webmanifest", "/js/calls.js", "/js/voice-room.js", "/js/layers.js", "/js/keyboard.js", "/js/install.js", "/js/story-audience.js", "/js/share-in.js", "/js/outbox.js", "/js/quiet.js", "/js/once.js", "/js/link-card.js", "/js/kept-views.js", "/js/leave-guard.js", "/js/overlay-editor.js", "/js/resize.js", "/js/theme-boot.js", "/js/route-boot.js", "/js/theme.js", "/js/time-limit.js", "/js/views-admin.js", "/js/views-bg.js", "/js/views-notifications.js", "/js/views-promotion.js"];

const SHARED = "shared-in"; // lo recibido con «Compartir → Shuji», hasta que se abre (web/js/share-in.js)
const DATA = "datos"; // lo último visto, para leerlo sin conexión (web/js/offline-data.js)

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)));
});

self.addEventListener("message", (e) => { if (e.data?.type === "activate") self.skipWaiting(); });

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== SHARED && k !== DATA).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method === "POST" && url.origin === location.origin && url.pathname === "/compartir") return void e.respondWith(receiveShare(req));
  if (req.method !== "GET" || url.origin !== location.origin) return;
  if (url.pathname.startsWith("/api/") || url.pathname === "/ws") return; // de los datos se ocupa la app (offline-data.js)
  e.respondWith((async () => {
    const box = await caches.open(CACHE);
    const page = req.mode === "navigate";
    const kept = page && !/\.\w+$/.test(url.pathname) ? await box.match("/") : SHELL.includes(url.pathname) ? await box.match(url.pathname) : null;
    if (kept) return kept;
    // Lo demás (dibujos, animaciones, páginas legales): la red primero y, si no hay, lo último visto.
    try {
      const res = await fetch(req);
      if (res.ok) box.put(req, res.clone());
      return res;
    } catch {
      return (await box.match(req)) || Response.error();
    }
  })());
});

// Avisos push: el servidor nunca manda el texto del mensaje en sí en el aviso (solo "Nuevo mensaje
// de <nombre>"), así que no hay nada sensible que proteger aquí — solo mostrarlo.
self.addEventListener("push", (e) => {
  let data = {};
  try { data = e.data ? e.data.json() : {}; } catch {}
  self.navigator.setAppBadge?.().catch(() => {});
  e.waitUntil(self.registration.showNotification(data.title || "Shuji", {
    body: data.body || "",
    icon: "/icons/icon-192.png",
    badge: "/icons/badge-96.png", // en Android solo cuenta la silueta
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

/** Otra app comparte algo con Shuji: se guarda aquí un momento y se abre la pantalla para elegir a quién va. */
async function receiveShare(req) {
  try {
    const form = await req.formData();
    const files = form.getAll("files").filter((f) => f instanceof File && f.size);
    await caches.delete(SHARED);
    const box = await caches.open(SHARED);
    await Promise.all(files.map((f, i) => box.put(`/shared/${i}`, new Response(f, { headers: { "Content-Type": f.type || "application/octet-stream" } }))));
    const field = (k) => { const v = form.get(k); return typeof v === "string" ? v : ""; };
    await box.put("/shared/meta", Response.json({ title: field("title"), text: field("text"), url: field("url"), files: files.map((f) => ({ name: f.name, type: f.type })) }));
  } catch { /* sin nada que enseñar, la pantalla lo dice */ }
  return Response.redirect("/#/compartir", 303);
}
