// Piezas visuales del estilo del perfil: efectos animados sobre la portada, stickers y la nota.
// Todo texto de personas entra como texto (nunca como HTML).
import { customToken, myStickersSection, stickerImg } from './mystickers.js';
import { h, icon } from './dom.js';
import { getDecor, store } from './core.js';
import { toast } from './dom.js';
import { buddy } from './buddies.js';
import { openExternal } from './external-link.js';
import { EMOJI_GROUPS, recentEmojis, rememberEmoji } from './emojis.js';

const mount = () => document.getElementById('app') ?? document.body;

const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const rnd = (a, b) => a + Math.random() * (b - a);

const CONF = ['#4F5DF0', '#FFC83D', '#FF6FA8', '#4FD1FF', '#3DDC84', '#FFFFFF'];
const FW = ['#FFC83D', '#FF6FA8', '#4FD1FF', '#B07CFF', '#FFFFFF'];
/** Cuántas partículas, de qué tamaño, cuánto tardan y (si hace falta) de qué color o carácter es cada una. */
const FX = {
  sparkles: { n: 16, size: [7, 15], t: [3.2, 6.5] },
  hearts: { n: 9, size: [10, 20], t: [3.2, 6.5] },
  snow: { n: 26, size: [3, 7], t: [3.2, 6.5] },
  confetti: { n: 22, size: [6, 11], t: [2.6, 4.6], colors: CONF },
  bubbles: { n: 14, size: [6, 20], t: [3.6, 7] },
  rain: { n: 30, size: [10, 18], t: [0.7, 1.4], dx: 6 },
  fireflies: { n: 12, size: [3, 7], t: [3.2, 6.5] },
  embers: { n: 18, size: [3, 7], t: [3.2, 6.5] },
  galaxy: { n: 24, size: [1.5, 3.5], t: [3.2, 6.5] },
  sakura: { n: 14, size: [9, 15], t: [4, 7.5], dx: 50 },
  aurora: { n: 10, size: [1.5, 3.5], t: [3, 6] },
  fireworks: { n: 4, size: [3, 3], t: [1.8, 2.8], colors: FW, burst: true },
  lightning: { n: 3, size: [14, 22], t: [3.2, 5.5] },
  matrix: { n: 16, size: [10, 15], t: [1.8, 3.6], chars: ['0', '1'], dx: 4 },
  diamonds: { n: 12, size: [8, 14], t: [3, 5.5] },
  // efectos hechos con emojis (se mueven de tres formas: suben, caen o cruzan)
  leaves: { n: 14, size: [14, 22], t: [4, 7], chars: ['🍂', '🍁', '🍃'], motion: 'fall', dx: 50 },
  stars: { n: 14, size: [10, 18], t: [3, 5.5], chars: ['⭐', '✨', '🌟'], motion: 'fall', dx: 30 },
  music: { n: 10, size: [14, 22], t: [4, 7], chars: ['♪', '♫', '🎵'], motion: 'rise', dx: 30 },
  butterflies: { n: 8, size: [16, 24], t: [5, 9], chars: ['🦋'], motion: 'float', dx: 60 },
  clovers: { n: 10, size: [14, 20], t: [4, 7], chars: ['🍀'], motion: 'fall', dx: 40 },
  paws: { n: 9, size: [14, 20], t: [4, 7], chars: ['🐾'], motion: 'cross' },
  ghosts: { n: 7, size: [18, 28], t: [5, 9], chars: ['👻'], motion: 'float', dx: 50 },
  bats: { n: 7, size: [16, 26], t: [4, 7], chars: ['🦇'], motion: 'cross' },
  shuriken: { n: 6, size: [16, 24], t: [2.2, 3.6], chars: ['✴'], motion: 'cross', spin: true },
  fire: { n: 14, size: [16, 26], t: [2.4, 4], chars: ['🔥'], motion: 'rise', dx: 20 },
  rockets: { n: 5, size: [18, 26], t: [3, 5], chars: ['🚀'], motion: 'cross' },
  planets: { n: 6, size: [18, 30], t: [6, 10], chars: ['🪐', '🌕', '☄️'], motion: 'float', dx: 50 },
};

/** Capa de partículas que se pone encima de la portada (como los efectos de perfil de Discord). */
export function effectLayer(id) {
  const cfg = FX[id];
  if (!id || id === 'none' || !cfg) return null;
  const layer = h('div', { class: `fxp fxp-${id}${cfg.motion ? ` fxe fxe-${cfg.motion}${cfg.spin ? ' spin' : ''}` : ''}`, 'aria-hidden': 'true' });
  const n = reduced() ? Math.max(2, Math.ceil(cfg.n / 3)) : cfg.n;
  for (let i = 0; i < n; i++) {
    const style = {
      '--x': `${rnd(cfg.burst ? 14 : 2, cfg.burst ? 86 : 96).toFixed(1)}%`,
      '--y': `${rnd(4, cfg.burst ? 60 : 88).toFixed(1)}%`,
      '--s': `${rnd(...cfg.size).toFixed(1)}px`,
      '--t': `${rnd(...cfg.t).toFixed(1)}s`,
      '--d': `${rnd(-cfg.t[1], 1.5).toFixed(1)}s`,
      '--dx': `${Math.round(rnd(-(cfg.dx ?? 28), cfg.dx ?? 28))}px`,
    };
    if (cfg.colors) style['--cc'] = cfg.colors[i % cfg.colors.length];
    layer.append(h('i', { style }, cfg.chars ? cfg.chars[i % cfg.chars.length] : null));
  }
  return layer;
}

/** Un sticker animado (emoji con movimiento). */
export function stickerEl(def, { onClick, pressed, disabled, locked, big } = {}) {
  const tag = onClick ? 'button' : 'span';
  return h(tag, { class: `stk ${def.anim}${def.tier ? ` tier${def.tier}` : ''}${locked ? ' locked' : ''}${big ? ' big' : ''}`, type: onClick ? 'button' : null, title: locked ? `${def.label} (de pago)` : def.label, 'aria-label': def.label, 'aria-pressed': pressed === undefined ? null : String(pressed), disabled: disabled ? true : null, onClick }, h('span', null, def.art ? buddy(def.art) : def.emoji));
}

export function stickerRow(ids, catalog) {
  const defs = ids.map((id) => catalog.find((s) => s.id === id)).filter(Boolean);
  if (!defs.length) return null;
  return h('div', { class: 'stickers', 'aria-label': 'Stickers' }, ...defs.map((d) => stickerEl(d)));
}

export const equalizer = () => h('span', { class: 'eq', 'aria-hidden': 'true' }, h('i'), h('i'), h('i'));

/** Texto con @menciones (solo las que de verdad existen, en `mentions`) y #etiquetas como enlaces
 *  — como en X/Instagram. Las etiquetas siempre se pintan como enlace (no hace falta una lista,
 *  cualquiera se puede buscar), las menciones solo si están en la lista que mandó el servidor
 *  (ya filtrada por bloqueos), igual que hacía `noteText` antes de generalizarse. */
export function richText(text, mentions = []) {
  const set = new Set(mentions.map((m) => m.toLowerCase()));
  const out = [];
  let last = 0;
  for (const m of text.matchAll(/(?:^|[^\p{L}\p{N}_])(?:@([a-z0-9._]{2,29}[a-z0-9_])|#([\p{L}\p{N}_]{2,30}))/giu)) {
    const sign = m[1] ? '@' : '#';
    const word = m[1] ?? m[2];
    const start = m.index + m[0].indexOf(sign);
    out.push(text.slice(last, start));
    if (sign === '@') {
      const name = word.toLowerCase();
      out.push(set.has(name) && /^[a-z0-9._]{3,20}$/.test(name) ? h('a', { class: 'at', href: `#/u/${name}` }, `@${word}`) : `@${word}`);
    } else {
      const tag = word.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
      out.push(h('a', { class: 'at', href: `#/tag/${tag}` }, `#${word}`));
    }
    last = start + 1 + word.length;
  }
  out.push(text.slice(last));
  return out;
}
/** Direcciones web dentro de un texto: [{ raw, url, at }]. */
export function findLinks(text) {
  const found = [];
  for (const m of text.matchAll(URL_RE)) {
    // La puntuación del final es de la frase, no de la dirección; un paréntesis solo si no se abrió dentro.
    let raw = m[0].replace(/[.,;:!?»”'*]+$/, '');
    if (raw.endsWith(')') && !raw.includes('(')) raw = raw.replace(/\)+$/, '');
    try {
      const url = new URL(/^www\./i.test(raw) ? `https://${raw}` : raw);
      if (url.hostname.includes('.') || url.origin === location.origin) found.push({ raw, url, at: m.index });
    } catch { /* no es una dirección */ }
  }
  return found;
}
/** Abre una dirección: las de la propia app, dentro; las demás avisan antes de salir. */
export const ownHash = (url) => (url.origin === location.origin && url.hash.startsWith('#/') ? url.hash : null);
export const openLink = (url) => (ownHash(url) ? (location.hash = ownHash(url)) : openExternal(mount(), { url: url.href }));
const URL_RE = /(?:https?:\/\/|www\.)[^\s<>"]+/gi;
/** Texto de un mensaje con sus direcciones web como enlaces. */
export function linkText(text) {
  const links = findLinks(text);
  if (!links.length) return text;
  const out = [];
  let last = 0;
  for (const { raw, url, at } of links) {
    out.push(text.slice(last, at), h('a', { class: 'mlink', href: ownHash(url) ?? url.href, rel: 'noopener noreferrer nofollow', draggable: 'false', onClick: (e) => { e.preventDefault(); e.stopPropagation(); openLink(url); } }, raw));
    last = at + raw.length;
  }
  out.push(text.slice(last));
  return out;
}

/** Alias histórico: el texto de la nota solo usaba menciones, sin etiquetas. */
function noteText(text, mentions = []) {
  return richText(text, mentions);
}

/** Burbuja de nota estilo Instagram: texto, canción con ecualizador y GIF. */
export function noteBubble(note, { big = false, compact = false, mention = false } = {}) {
  if (!note) return null;
  const el = h('div', { class: `note${big ? ' big' : ''}${mention ? ' mention' : ''}${note.color ? ' tinted' : ''}`, role: 'note', style: note.color ? { '--note-bg': note.color } : null });
  if (note.gif && !compact) el.append(h('img', { class: 'gif', src: note.gif, alt: 'GIF de la nota', loading: 'lazy', decoding: 'async' }));
  if (note.text) el.append(h('span', { class: 't' }, compact ? note.text : noteText(note.text, note.mentions)));
  if (note.music && !compact) {
    const label = h('span', null, `${note.music.title}${note.music.artist ? ` · ${note.music.artist}` : ''}`);
    el.append(note.music.url ? h('button', { class: 'music', type: 'button', onClick: (e) => { e.preventDefault(); openExternal(mount(), { url: note.music.url, label: note.music.title || 'la canción' }); } }, equalizer(), label) : h('span', { class: 'music' }, equalizer(), label));
  } else if (note.music && compact) {
    el.append(h('span', { class: 'music' }, icon('music', 12), h('span', null, note.music.title)));
  }
  if (compact && !note.text && note.gif) el.append(h('span', { class: 't' }, 'GIF'));
  return el;
}

/** ¿Este mensaje es un sticker (":stk:id:")? Devuelve su definición si existe en el catálogo. */
export const STICKER_RE = /^:stk:([a-z0-9]{2,20}):$/;
export function stickerOf(body, catalog) {
  const m = STICKER_RE.exec(body ?? '');
  return m ? (catalog ?? []).find((s) => s.id === m[1]) ?? null : null;
}

/** La pastilla pequeña de una reacción (un sticker del catálogo o propio, o un emoji de toque rápido
 *  tal cual) — ya se usaba así para reaccionar a una publicación (ver views-feed.js); compartida aquí
 *  para que el chat 1 a 1 y los mensajes de grupo puedan reaccionar con lo mismo (23-dic, "un + donde
 *  se pueda colocar cualquier sticker", no solo los 6 emojis fijos). */
export function reactionThumb(value, catalog) {
  const def = stickerOf(value, catalog);
  if (def) return stickerEl(def, {});
  const token = customToken(value);
  if (token) return stickerImg(token);
  return null;
}

/** Panel de stickers: por colecciones; los de pago llevan un candado y avisan al tocarlos. */
export function stickerPanel(catalog, tier, onPick) {
  const grid = h('div', { class: 'grid' });
  grid.append(myStickersSection(onPick));
  const packs = [];
  for (const st of catalog) if (!packs.includes(st.pack)) packs.push(st.pack);
  for (const pack of packs) {
    grid.append(h('p', { class: 'pack' }, pack));
    for (const st of catalog.filter((x) => x.pack === pack)) {
      const locked = st.tier > tier;
      grid.append(stickerEl(st, { locked, onClick: () => (locked ? toast('Este sticker es de Premium. Lo ves en Ajustes → Premium', true) : onPick(st)) }));
    }
  }
  return h('div', { class: 'sticker-panel', role: 'dialog', 'aria-label': 'Stickers' }, grid);
}

/** Emojis para escribir: los que más usas primero y el resto por grupos. */
function emojiGrid(onEmoji) {
  const btn = (e) => h('button', { type: 'button', 'aria-label': `Emoji ${e}`, onClick: () => { rememberEmoji(e); onEmoji(e); } }, e);
  const recent = recentEmojis();
  return h('div', { class: 'emoji-grid' }, ...[...(recent.length ? [['Recientes', recent]] : []), ...EMOJI_GROUPS].flatMap(([name, list]) => [h('p', { class: 'pack' }, name), ...list.map(btn)]));
}

/** Botón de la barra de escribir: emojis (si se pasa `onEmoji`) y stickers. `composer` debe tener position: relative. */
export function stickerButton(composer, onPick, { onEmoji } = {}) {
  let panel = null;
  const close = () => {
    panel?.remove();
    panel = null;
    btn.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', away, true);
  };
  const away = (e) => {
    if (panel && !panel.contains(e.target) && !btn.contains(e.target)) close();
  };
  const btn = h('button', { class: 'icon-btn sticker-btn', type: 'button', 'aria-label': onEmoji ? 'Emojis y stickers' : 'Stickers', 'aria-expanded': 'false', onClick: async () => {
    if (panel) return close();
    try {
      const { stickers } = await getDecor();
      panel = stickerPanel(stickers, store.me?.tier ?? 0, (st) => {
        close();
        onPick(st);
      });
      if (onEmoji) {
        const grid = panel.querySelector('.grid');
        const emojis = emojiGrid(onEmoji);
        const show = (which) => {
          grid.hidden = which !== 'stickers';
          emojis.hidden = which !== 'emojis';
          tabs.replaceChildren(...[['emojis', 'Emojis'], ['stickers', 'Stickers']].map(([id, label]) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(id === which), onClick: () => show(id) }, label)));
        };
        const tabs = h('div', { class: 'panel-tabs', role: 'tablist' });
        panel.setAttribute('aria-label', 'Emojis y stickers');
        panel.prepend(tabs, emojis);
        show('emojis');
      }
      composer.append(panel);
      btn.setAttribute('aria-expanded', 'true');
      document.addEventListener('pointerdown', away, true);
    } catch (err) {
      toast(err.message, true);
    }
  } }, icon('smile', 24));
  return btn;
}

/** Mete un texto donde está el cursor, como si se hubiera tecleado. */
export function insertAtCursor(input, text) {
  const at = input.selectionStart ?? input.value.length;
  input.setRangeText(text, at, input.selectionEnd ?? at, 'end');
  input.dispatchEvent(new Event('input', { bubbles: true }));
}
