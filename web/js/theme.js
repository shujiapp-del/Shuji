// Tema de la app: modo (oscuro/claro) y color de acento, separado de la marca (shuriken + morado),
// que no cambia. Se guarda por dispositivo (localStorage) y se aplica al instante sin recargar.
const KEY_THEME = 'shuji-theme';
const KEY_ACCENT = 'shuji-accent';

export const THEMES = [
  { id: 'dark', label: 'Oscuro' },
  { id: 'light', label: 'Claro' },
];

export const ACCENTS = [
  { id: 'indigo', label: 'Índigo (de fábrica)', color: '#4F5DF0' },
  { id: 'rosa', label: 'Rosa', color: '#E0529C' },
  { id: 'verde', label: 'Verde', color: '#2FAE68' },
  { id: 'naranja', label: 'Naranja', color: '#E07A2F' },
  { id: 'azul', label: 'Azul', color: '#2E8FE0' },
];

const META_BG = { dark: '#0B0B0F', light: '#FFFFFF' };

export function getTheme() {
  try { const v = localStorage.getItem(KEY_THEME); return THEMES.some((t) => t.id === v) ? v : 'dark'; } catch { return 'dark'; }
}

export function getAccent() {
  try { const v = localStorage.getItem(KEY_ACCENT); return ACCENTS.some((a) => a.id === v) ? v : 'indigo'; } catch { return 'indigo'; }
}

function paintMeta(theme) {
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', META_BG[theme] || META_BG.dark);
}

export function setTheme(id) {
  document.documentElement.dataset.theme = id;
  try { localStorage.setItem(KEY_THEME, id); } catch {}
  paintMeta(id);
}

export function setAccent(id) {
  document.documentElement.dataset.accent = id;
  try { localStorage.setItem(KEY_ACCENT, id); } catch {}
}

/** Al arrancar la app: /js/theme-boot.js ya aplicó el tema guardado antes de pintar (sin parpadeo);
 * esto asegura que quede aplicado igual (por si ese script no corrió) y mantiene varias pestañas en sincronía. */
export function initTheme() {
  document.documentElement.dataset.theme = getTheme();
  document.documentElement.dataset.accent = getAccent();
  paintMeta(getTheme());
  window.addEventListener('storage', (e) => {
    if (e.key === KEY_THEME && e.newValue) document.documentElement.dataset.theme = e.newValue;
    if (e.key === KEY_ACCENT && e.newValue) document.documentElement.dataset.accent = e.newValue;
  });
}
