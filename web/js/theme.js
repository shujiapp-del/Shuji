// Tema de la app: modo (oscuro/claro) y color de acento, separado de la marca (shuriken + morado),
// que no cambia. Se guarda por dispositivo (localStorage) y se aplica al instante sin recargar.
const KEY_THEME = 'shuji-theme';
const KEY_ACCENT = 'shuji-accent';

export const THEMES = [
  { id: 'dark', label: 'Oscuro' },
  { id: 'light', label: 'Claro' },
  { id: 'auto', label: 'Automático' }, // el del teléfono
];

export const ACCENTS = [
  { id: 'azul', label: 'Azul', color: '#0A6FE0' },
  { id: 'rosa', label: 'Rosa', color: '#C73480' },
  { id: 'verde', label: 'Verde', color: '#1E7F49' },
  { id: 'naranja', label: 'Naranja', color: '#B4551A' },
  { id: 'mono', label: 'Blanco y negro', color: 'var(--text)' },
];

const META_BG = { dark: '#000000', light: '#FFFFFF' };
const system = matchMedia('(prefers-color-scheme: light)');
/** El modo que toca pintar: «Automático» sigue al teléfono. */
const shown = (id) => (id === 'auto' ? (system.matches ? 'light' : 'dark') : id);

export function getTheme() {
  try { const v = localStorage.getItem(KEY_THEME); return THEMES.some((t) => t.id === v) ? v : 'dark'; } catch { return 'dark'; }
}

export function getAccent() {
  try { const v = localStorage.getItem(KEY_ACCENT); return ACCENTS.some((a) => a.id === v) ? v : 'azul'; } catch { return 'azul'; }
}

function paintMeta(theme) {
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', META_BG[theme] || META_BG.dark);
}

export function setTheme(id) {
  document.documentElement.dataset.theme = shown(id);
  try { localStorage.setItem(KEY_THEME, id); } catch {}
  paintMeta(shown(id));
}

export function setAccent(id) {
  document.documentElement.dataset.accent = id;
  try { localStorage.setItem(KEY_ACCENT, id); } catch {}
}

/** Al arrancar la app: /js/theme-boot.js ya aplicó el tema guardado antes de pintar (sin parpadeo);
 * esto asegura que quede aplicado igual (por si ese script no corrió) y mantiene varias pestañas en sincronía. */
export function initTheme() {
  const paint = () => { document.documentElement.dataset.theme = shown(getTheme()); paintMeta(shown(getTheme())); };
  paint();
  system.addEventListener('change', paint);
  document.documentElement.dataset.accent = getAccent();
  window.addEventListener('storage', (e) => {
    if (e.key === KEY_THEME && e.newValue) paint();
    if (e.key === KEY_ACCENT && e.newValue) document.documentElement.dataset.accent = e.newValue;
  });
}
