// Conexiones del perfil: cada persona enlaza sus otras apps y sitios (como en Discord).
// Antes de salir de la app siempre se avisa a qué sitio lleva el enlace.
import { api, store } from './core.js';
import { h, icon, toast } from './dom.js';
import { confirmSheet, openSheet } from './views-groups.js';

/** Colores suaves por sitio, a juego con la paleta de la app. */
const SITE_COLORS = {
  Instagram: '#FF5C8A', TikTok: '#4FD1FF', YouTube: '#FF4D4D', X: '#9AA0A6',
  Twitch: '#B07CFF', Spotify: '#3DDC84', Discord: '#98A4FF', GitHub: '#C9CCD6',
  Steam: '#4F5DF0', Telegram: '#4FD1FF', Facebook: '#4F7DF0', Reddit: '#FF7A00',
  Pinterest: '#FF4D6D', WhatsApp: '#3DDC84', SoundCloud: '#FF7A00', Roblox: '#C9CCD6',
};
const siteColor = (l) => SITE_COLORS[l.site] ?? '#98A4FF';

/** Texto blanco o casi negro según qué se lea mejor sobre ese color (luminancia relativa, W3C). */
function readableOn(hex) {
  const n = parseInt(hex.replace('#', ''), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return lum > 0.5 ? '#17151E' : '#fff';
}

/** Aviso claro antes de abrir un enlace que sale de la app. */
export function openExternal(root, link) {
  let host = '';
  try { host = new URL(link.url).hostname.replace(/^www\./, ''); } catch {}
  confirmSheet(root, {
    title: 'Vas a salir de la app',
    text: `Este enlace lleva a ${host}. Ábrelo solo si confías en el sitio.`,
    action: `Abrir ${host}`,
    danger: false,
    onYes: () => { window.open(link.url, '_blank', 'noopener'); },
  });
}

/** Fila de una conexión: ícono con el color real del sitio + nombre + dirección, como en Discord. */
function connRow(root, l) {
  const c = siteColor(l);
  let host = '';
  try { host = new URL(l.url).hostname.replace(/^www\./, ''); } catch { host = l.url; }
  return h('button', { class: 'conn2', type: 'button', 'aria-label': `Abrir ${l.label} (enlace externo)`, onClick: () => openExternal(root, l) },
    h('span', { class: 'conn-ic', style: { '--c': c, '--t': readableOn(c) }, 'aria-hidden': 'true' }, l.site?.[0]?.toUpperCase() ?? '?'),
    h('span', { class: 'body' }, h('span', { class: 'name' }, l.label), h('span', { class: 'sub ellip' }, host)),
    icon('external', 16));
}

/** Conexiones de un perfil: cada persona enlaza sus otras apps y sitios (como en Discord). */
export function linksChips(user, root) {
  const box = h('div', { class: 'conns' });
  const paint = (links) => {
    links = links ?? [];
    box.hidden = !links.length;
    box.replaceChildren(
      links.length ? h('h3', { class: 'conns-h' }, 'Conexiones') : null,
      ...links.map((l) => connRow(root, l)),
    );
  };
  paint(user.links);
  return { el: box, paint };
}

/** Fila de ajustes del perfil propio. */
export function linksRow(root, onChange = () => {}) {
  return h('button', { class: 'row setting', type: 'button', onClick: () => openLinksEditor(root, onChange) },
    icon('link', 20),
    h('div', { class: 'body' }, h('div', { class: 'name' }, 'Conexiones'), h('div', { class: 'sub' }, 'Tus otras apps y sitios, en tu perfil')));
}

function openLinksEditor(root, onChange) {
  let links = [...(store.me.links ?? [])];
  const list = h('div', { class: 'conn-list' });
  const urlIn = h('input', { class: 'input', id: 'conn-url', placeholder: 'Por ejemplo, instagram.com/tunombre', autocomplete: 'off', inputmode: 'url', maxlength: '300', 'aria-label': 'Enlace' });
  const labelIn = h('input', { class: 'input', id: 'conn-label', maxlength: '24', placeholder: 'Se pone solo si lo dejas vacío', autocomplete: 'off', 'aria-label': 'Nombre de la conexión' });
  const error = h('p', { class: 'error', role: 'alert' });
  urlIn.addEventListener('input', () => { error.textContent = ''; });

  async function save(next, msg) {
    try {
      ({ links } = await api('PUT', '/api/me/links', { links: next }));
      store.me = { ...store.me, links };
      paint();
      onChange(links);
      if (msg) toast(msg);
      return true;
    } catch (e) {
      error.textContent = e.message;
      return false;
    }
  }
  const paint = () => {
    if (!links.length) {
      list.replaceChildren(h('p', { class: 'hint' }, 'Enlaza tu Instagram, TikTok, YouTube, Twitch, tu web… Cada persona decide qué enlaza.'));
      return;
    }
    list.replaceChildren(...links.map((l, i) => h('div', { class: 'row', style: { cursor: 'default' } },
      h('span', { class: 'conn', style: { '--c': siteColor(l) } }, h('i', { 'aria-hidden': 'true' }), l.label),
      h('div', { class: 'body' }, h('div', { class: 'sub ellip' }, l.url)),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': `Quitar ${l.label}`, onClick: () => save(links.filter((_, j) => j !== i), 'Conexión quitada') }, icon('close', 18)))));
  };
  const add = h('button', { class: 'btn primary block', type: 'button', onClick: async () => {
    const url = urlIn.value.trim();
    if (!url) return;
    error.textContent = '';
    add.disabled = true;
    const ok = await save([...links, { url, label: labelIn.value.trim() }], 'Conexión añadida');
    add.disabled = false;
    if (ok) { urlIn.value = ''; labelIn.value = ''; }
  } }, icon('plus', 18), 'Añadir');

  openSheet(root, 'Conexiones', h('div', { class: 'stack' },
    list,
    h('label', { class: 'field', for: 'conn-url' }, h('span', null, 'Enlace'), urlIn),
    h('label', { class: 'field', for: 'conn-label' }, h('span', null, 'Nombre (opcional)'), labelIn),
    error, add,
    h('p', { class: 'hint' }, 'Hasta 8 conexiones. Las ve quien puede ver tu perfil, con un aviso antes de abrir cada enlace.')));
  paint();
}
