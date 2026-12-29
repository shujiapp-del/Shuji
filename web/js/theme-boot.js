// Aplica el tema guardado antes de pintar, para que no haya parpadeo oscuro→claro al cargar.
// Script clásico (no module) para que corra antes del body y respete la CSP (script-src 'self').
(function () {
  try {
    var t = localStorage.getItem('shuji-theme');
    var a = localStorage.getItem('shuji-accent');
    if (t === 'auto') t = matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
    if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t;
    var z = localStorage.getItem('shuji-text');
    if (z) document.documentElement.dataset.text = z;
    document.documentElement.dataset.accent = a || 'mono';
    // La entrada animada se ve una vez por visita; al recargar, la app aparece en cuanto está lista.
    if (sessionStorage.getItem('shuji-seen')) document.documentElement.dataset.seen = '';
    sessionStorage.setItem('shuji-seen', '1');
  } catch (e) {}
})();
