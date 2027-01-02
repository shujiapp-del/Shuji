// Tema de la app: modo (oscuro/claro) y color de acento, separado de la marca (shuriken + morado),
// que no cambia. Se guarda por dispositivo (localStorage) y se aplica al instante sin recargar.
const KEY_THEME = 'shuji-theme';
const KEY_ACCENT = 'shuji-accent';
const KEY_TEXT = 'shuji-text';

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
  // 2-ene, tarde: el de siempre, la app en blanco y negro; lo que envías, en el color de cada conversación (look.css).
  { id: 'mono', label: 'Cada chat con su color', color: 'conic-gradient(#C2410C, #0B6E99, #0F7A4A, #4F46E5, #7E22CE, #BE185D, #C2410C)' },
];

/** Tamaño de lo que se lee: mensajes, publicaciones y comentarios. Los botones y los menús no cambian. */
export const TEXT_SIZES = [
  { id: 's', label: 'Pequeño' },
  { id: 'm', label: 'Normal' },
  { id: 'l', label: 'Grande' },
  { id: 'xl', label: 'Muy grande' },
];

const META_BG = { dark: '#000000', light: '#FFFFFF' };
const system = matchMedia('(prefers-color-scheme: light)');
/** El modo que toca pintar: «Automático» sigue al teléfono. */
const shown = (id) => (id === 'auto' ? (system.matches ? 'light' : 'dark') : id);

export function getTheme() {
  try { const v = localStorage.getItem(KEY_THEME); return THEMES.some((t) => t.id === v) ? v : 'dark'; } catch { return 'dark'; }
}

export function getAccent() {
  // Por defecto, blanco y negro (decidido el 29 dic). Quien ya eligió otro color lo conserva.
  try { const v = localStorage.getItem(KEY_ACCENT); return ACCENTS.some((a) => a.id === v) ? v : 'mono'; } catch { return 'mono'; }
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

export function getTextSize() {
  try { const v = localStorage.getItem(KEY_TEXT); return TEXT_SIZES.some((t) => t.id === v) ? v : 'm'; } catch { return 'm'; }
}

export function setTextSize(id) {
  document.documentElement.dataset.text = id;
  try { localStorage.setItem(KEY_TEXT, id); } catch {}
}

/** Al arrancar la app: /js/theme-boot.js ya aplicó el tema guardado antes de pintar (sin parpadeo);
 * esto asegura que quede aplicado igual (por si ese script no corrió) y mantiene varias pestañas en sincronía. */
export function initTheme() {
  const paint = () => { document.documentElement.dataset.theme = shown(getTheme()); paintMeta(shown(getTheme())); };
  paint();
  system.addEventListener('change', paint);
  document.documentElement.dataset.accent = getAccent();
  document.documentElement.dataset.text = getTextSize();
  window.addEventListener('storage', (e) => {
    if (e.key === KEY_THEME && e.newValue) paint();
    if (e.key === KEY_TEXT && e.newValue) document.documentElement.dataset.text = e.newValue;
    if (e.key === KEY_ACCENT && e.newValue) document.documentElement.dataset.accent = e.newValue;
  });
}
