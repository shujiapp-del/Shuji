// Pide cuanto antes los archivos de la pantalla que se está abriendo (la lista la pone el servidor en index.html).
// Script clásico, para que corra antes que los módulos.
(function () {
  try {
    var list = JSON.parse(document.getElementById('screens').textContent)[location.hash.split('/')[1]] || [];
    list.forEach(function (rel) {
      var l = document.createElement('link');
      l.rel = 'modulepreload';
      l.href = '/' + rel;
      document.head.appendChild(l);
    });
  } catch (e) {}
})();
