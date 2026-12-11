// Aplica el tema guardado antes de pintar, para que no haya parpadeo oscuro→claro al cargar.
// Script clásico (no module) para que corra antes del body y respete la CSP (script-src 'self').
(function () {
  try {
    var t = localStorage.getItem('shuji-theme');
    var a = localStorage.getItem('shuji-accent');
    if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t;
    if (a) document.documentElement.dataset.accent = a;
  } catch (e) {}
})();
