// Utilidades para construir la interfaz sin innerHTML con datos de personas (evita inyección de código).
import { buildScene } from './covers.js';

export const APP_NAME = 'Shuji';

// `x && h(...)` puede dar false o null: el navegador los pintaría como texto («false», «null»). Aquí se ignoran.
for (const name of ['append', 'prepend', 'replaceChildren']) {
  const native = Element.prototype[name];
  Element.prototype[name] = function (...nodes) {
    return native.apply(this, nodes.flat(Infinity).filter((n) => n != null && n !== false));
  };
}

export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'style' && typeof v === 'object') for (const [p, val] of Object.entries(v)) el.style.setProperty(p, val);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  add(el, children);
  return el;
}

export function add(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

// Iconos: trazos sencillos. Son constantes del código, nunca datos de personas.
const ICONS = {
  chat: '<path d="M21 12a8 8 0 0 1-11.6 7.1L3 21l1.9-5.4A8 8 0 1 1 21 12Z"/>',
  flame: '<path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/>', // llama de Lucide (ISC): se lee como llama, no como gota
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.6-6.5 8-6.5s8 2.5 8 6.5"/>',
  back: '<path d="m15 5-7 7 7 7"/>',
  send: '<path d="m5 12 14-8-4 16-3-6Z"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16Z"/><path d="m13.5 6.5 4 4"/>',
  flag: '<path d="M5 21V4"/><path d="M5 4h11l-2 4 2 4H5"/>',
  block: '<circle cx="12" cy="12" r="9"/><path d="m6 6 12 12"/>',
  more: '<circle cx="5" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="19" cy="12" r="1.4"/>',
  'user-plus': '<circle cx="10" cy="8" r="4"/><path d="M2.5 21c0-4 3.300-6.500 7.500-6.500 1.800 0 3.500.5 4.800 1.300"/><path d="M18.500 14v6"/><path d="M15.500 17h6"/>',
  'user-minus': '<circle cx="10" cy="8" r="4"/><path d="M2.5 21c0-4 3.300-6.500 7.500-6.500 1.800 0 3.500.5 4.800 1.300"/><path d="M15.500 17h6"/>',
  'bell-off': '<path d="M8.500 5.200A6 6 0 0 1 18 10c0 3 .8 4.700 1.500 5.800"/><path d="M15.500 16.500H4c.6-.9 2-2.500 2-6.500 0-.7.100-1.300.300-1.900"/><path d="M10 19a2 2 0 0 0 4 0"/><path d="m3 3 18 18"/>',
  'check-circle': '<circle cx="12" cy="12" r="9"/><path d="m8 12.300 2.700 2.700L16 9.500"/>',
  camera: '<path d="M4 8h3l1.500-2.500h7L17 8h3a1.500 1.500 0 0 1 1.500 1.500v8A1.500 1.500 0 0 1 20 19H4a1.500 1.500 0 0 1-1.500-1.500v-8A1.500 1.500 0 0 1 4 8Z"/><circle cx="12" cy="13" r="3.500"/>',
  rotate: '<path d="M20 12a8 8 0 1 1-2.500-5.800"/><path d="M20 3v5h-5"/>',
  key: '<circle cx="8" cy="15" r="4.5"/><path d="m11.3 11.7 8.2-8.2"/><path d="m16 7 3 3"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="m4 7.5 8 6 8-6"/>',
  hourglass: '<path d="M6 3h12"/><path d="M6 21h12"/><path d="M7 3v3.5c0 2.5 5 4 5 5.5s-5 3-5 5.500V21"/><path d="M17 3v3.500c0 2.500-5 4-5 5.500s5 3 5 5.500V21"/>',
  lock: '<rect x="5" y="11" width="14" height="9" rx="3"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  group: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6"/><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8"/><path d="M18 14.4c2.2.7 3.5 2.6 3.5 5.6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  download: '<path d="M12 4v11"/><path d="m7 11 5 5 5-5"/><path d="M5 20h14"/>',
  archive: '<rect x="3" y="4" width="18" height="5" rx="1.5"/><path d="M5 9v9a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9"/><path d="M10 13h4"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  trash: '<path d="M5 7h14"/><path d="M10 11v6M14 11v6"/><path d="M7 7l1 12a2 2 0 0 0 2 2h4a2 2 0 0 0 2-2l1-12"/><path d="M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="3"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
  smile: '<circle cx="12" cy="12" r="9"/><path d="M8.5 14.3c.9 1.3 2 2 3.5 2s2.6-.7 3.5-2"/><path d="M9.2 9.6h.01M14.8 9.6h.01"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5"/><circle cx="12" cy="7.8" r=".6"/>',
  crown: '<path d="m4 8 4 4 4-7 4 7 4-4-2 11H6Z"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  folder: '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
  checks: '<path d="m2 12.5 4.5 4.5L16 7.5"/><path d="m11.5 16.2.8.8L22 7.5"/>',
  gem: '<path d="M6 4h12l3 5-9 11L3 9Z"/><path d="M3 9h18M9 4l-2 5 5 11 5-11-2-5"/>',
  compass: '<circle cx="12" cy="12" r="9"/><path d="m15.5 8.5-2 5-5 2 2-5Z"/>',
  award: '<circle cx="12" cy="9" r="5.5"/><path d="m8.5 13.5-1.5 7 5-2.5 5 2.5-1.5-7"/>',
  shield: '<path d="M12 3 5 6v5c0 4.5 3 8 7 10 4-2 7-5.5 7-10V6Z"/>',
  eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
  eyeoff: '<path d="M3 3l18 18"/><path d="M10.6 5.1A9.8 9.8 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.2 4"/><path d="M6.3 6.3A17 17 0 0 0 2 12s3.6 7 10 7a9.6 9.6 0 0 0 4.1-.9"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
  at: '<circle cx="12" cy="12" r="4"/><path d="M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-4 8"/>',
  music: '<path d="M9 18V6l11-2v12"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="17.5" cy="16" r="2.5"/>',
  theme: '<circle cx="12" cy="12" r="8.5"/><path d="M12 3.5a8.5 8.5 0 0 1 0 17Z" fill="currentColor" stroke="none"/>',
  arrow: '<path d="M12 19V5"/><path d="m6 11 6-6 6 6"/>',
  calendar: '<rect x="3.5" y="5" width="17" height="15" rx="2.5"/><path d="M3.5 9.5h17"/><path d="M8 3v3.6M16 3v3.6"/>',
  sparkle: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M18 6l-2.5 2.5M8.5 15.5 6 18"/>',
  home: '<path d="M4 11 12 4l8 7"/><path d="M6 10v9a1 1 0 0 0 1 1h3.5v-6h3V20H17a1 1 0 0 0 1-1v-9"/>',
  heart: '<path d="M12 20.5s-8-4.9-8-10.7A4.6 4.6 0 0 1 8.5 5c1.5 0 2.8.8 3.5 2 .7-1.2 2-2 3.5-2A4.6 4.6 0 0 1 20 9.8c0 5.8-8 10.7-8 10.7Z"/>',
  bookmark: '<path d="M6.5 4h11a1 1 0 0 1 1 1v15l-6.5-4.5L5.5 20V5a1 1 0 0 1 1-1Z"/>',
  'share-up': '<path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><path d="m16 6-4-4-4 4M12 2v13"/>',
  share: '<path d="M21 4 10 14"/><path d="m21 4-6.5 17-4.5-7-7-4.5Z"/>',
  volume: '<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4Z"/><path d="M15.5 9a4 4 0 0 1 0 6"/><path d="M18 6.5a7.5 7.5 0 0 1 0 11"/>',
  mute: '<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4Z"/><path d="m16 9.5 5 5M21 9.5l-5 5"/>',
  file: '<path d=\"M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z\"/><path d=\"M14 3v5h5\"/>',
  image: '<rect x="3.5" y="4.5" width="17" height="15" rx="3"/><circle cx="9" cy="10" r="1.6"/><path d="m4 17 5-4.5 3.5 3 3-2.5L20 16"/>',
  play: '<path d="M8 5.5v13l11-6.5Z"/>',
  grid: '<rect x="4" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5"/>',
  poll: '<path d="M4 20V10"/><path d="M12 20V4"/><path d="M20 20v-7"/>',
  external: '<path d="M13.5 5.5H18a.5.5 0 0 1 .5.5v4.5"/><path d="M18.5 5.5 11 13"/><path d="M18.5 13.5V18a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h4.5"/>',
  frame: '<rect x="4.5" y="4.5" width="15" height="15" rx="3.5"/><rect x="8" y="8" width="8" height="8" rx="1.5"/>',
  cover: '<rect x="3.5" y="6" width="17" height="12" rx="2"/><path d="M3.5 14.5 8 11l4 3 3-2 5.5 4"/>',
  font: '<path d="M6 19V5h12v3"/><path d="M12 5v14"/><path d="M9 19h6"/>',
  'map-pin': '<path d="M20 10c0 5-5.5 10.2-7.4 11.8a1 1 0 0 1-1.2 0C9.5 20.2 4 15 4 10a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/>',
  palette: '<circle cx="13.5" cy="6.5" r=".5" fill="currentColor"/><circle cx="17.5" cy="10.5" r=".5" fill="currentColor"/><circle cx="8.5" cy="7.5" r=".5" fill="currentColor"/><circle cx="6.5" cy="12.5" r=".5" fill="currentColor"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 12 2z"/>',
  sticker: '<path d="M14 4H8a4 4 0 0 0-4 4v8a4 4 0 0 0 4 4h8a4 4 0 0 0 4-4v-6"/><path d="M14 4v3a3 3 0 0 0 3 3h3"/>',
  boost: '<path d="M12 4 5 12h4v8l7-8h-4z"/>',
  star: '<path d="m12 3 2.5 5.5L20 9.5l-4 4 1 5.8L12 16.6 7 19.3 8 13.5 4 9.5l5.5-1z"/>',
  all: '<path d="m4 12 5 5 11-11"/>',
  gift: '<rect x="4" y="9" width="16" height="11" rx="1.5"/><path d="M4 13h16"/><path d="M12 9v11"/><path d="M8 9c0-3 4-3 4 0 0-3 4-3 4 0"/>',
  logout: '<path d="M9 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h4"/><path d="m16 8 4 4-4 4"/><path d="M20 12H9"/>',
  up: '<path d="M5 15 12 8l7 7"/>',
  once: '<circle cx="12" cy="12" r="9"/><path d="M10.4 9.3 12.5 8v8"/>',
  'once-open': '<circle cx="12" cy="12" r="9" stroke-dasharray="3.2 3.1"/>',
  'wifi-off': '<path d="M12 20h.01"/><path d="M8.5 16.4a5 5 0 0 1 7 0"/><path d="M5 12.9a10 10 0 0 1 5.2-2.7"/><path d="M19 12.9a10 10 0 0 0-2-1.5"/><path d="M2 8.8a15 15 0 0 1 4.2-2.6"/><path d="M22 8.8a15 15 0 0 0-11.3-3.8"/><path d="m2 2 20 20"/>',
  down: '<path d="M5 9l7 7 7-7"/>',
  list: '<path d="M4 6h16"/><path d="M4 12h16"/><path d="M4 18h16"/>',
  pin: '<path d="M12 17v5"/><path d="M9 10.8a2 2 0 0 1-1.1 1.8l-1.8.9A2 2 0 0 0 5 15.2V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.8a2 2 0 0 0-1.1-1.8l-1.8-.9A2 2 0 0 1 15 10.8V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1Z"/>',
  stats: '<path d="M5 20v-9"/><path d="M12 20V4"/><path d="M19 20v-6"/>',
  story: '<path d="M12 3a9 9 0 0 1 9 9M21 12a9 9 0 0 1-4.500 7.800M12 21a9 9 0 0 1-9-9 9 9 0 0 1 4.500-7.800"/><path d="M12 8.500v7M8.500 12h7"/>',
  layers: '<path d="m12 3-9 5 9 5 9-5Z"/><path d="m3 13 9 5 9-5"/>',
  bell: '<path d="M6 10a6 6 0 0 1 12 0c0 4 1.4 5.6 2 6.5H4c.6-.9 2-2.5 2-6.5Z"/><path d="M10 19a2 2 0 0 0 4 0"/>',
  thread: '<path d="M4 5h16v10H9l-4 4V5Z"/><path d="M8 9h8"/><path d="M8 12h5"/>',
  mic: '<rect x="9" y="3.5" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0"/><path d="M12 17.5V21"/>',
  micoff: '<path d="M3 3l18 18"/><path d="M9 6.3V7.5a3 3 0 0 0 4.6 2.5"/><path d="M15 9.5v-3a3 3 0 0 0-5.8-1.1"/><path d="M5.5 11a6.5 6.5 0 0 0 9.3 5.9"/><path d="M18.5 11a6.4 6.4 0 0 1-.9 3.3"/><path d="M12 17.5V21"/>',
  'camera-flip': '<path d="M4 9a2 2 0 0 1 2-2h1.5l1.2-1.8a1 1 0 0 1 .8-.4h5a1 1 0 0 1 .8.4L16.5 7H18a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2Z"/><path d="M9.2 12.2a3 3 0 0 1 5.3-.9M14.8 13.8a3 3 0 0 1-5.3.9"/><path d="M14.8 9.6v1.8H13M9.2 16.4v-1.8H11"/>',
  screen: '<rect x="3" y="4.5" width="18" height="12" rx="2"/><path d="M8.5 20h7"/><path d="M12 13.5v-6M9.5 9.5 12 7l2.5 2.5"/>',
  phoneoff: '<path d="M3 3l18 18"/><path d="M8 5.3 5.4 7.9c-1 1-.8 3.4.6 6.3a21 21 0 0 0 4 5.5c.6.5 1.6.5 2.2-.1l1.6-1.6"/><path d="M16.3 15.7l2.3-2.3c.6-.6.6-1.7-.1-2.3a15 15 0 0 0-2.7-2"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>',
  phone: '<path d="M6.6 10.8c1.4 2.8 3.8 5.2 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.25 11 11 0 0 0 3.5.56 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A15.5 15.5 0 0 1 4 6.5 1 1 0 0 1 5 5.5h3.5a1 1 0 0 1 1 1 11 11 0 0 0 .56 3.5 1 1 0 0 1-.25 1Z"/>',
  video: '<rect x="3" y="6.5" width="13" height="11" rx="2.5"/><path d="m16.5 10.5 4.2-2.8a.8.8 0 0 1 1.3.66v7.28a.8.8 0 0 1-1.3.66l-4.2-2.8Z"/>',
  pause: '<rect x="7" y="5.5" width="4" height="13" rx="1.2"/><rect x="13" y="5.5" width="4" height="13" rx="1.2"/>',
  text: '<path d="M4 6h16"/><path d="M4 11h16"/><path d="M4 16h10"/>',
  gear: '<path d="M4 7h9"/><path d="M19 7h1"/><circle cx="16" cy="7" r="2.5"/><path d="M4 17h1"/><path d="M11 17h9"/><circle cx="8" cy="17" r="2.5"/>',
  repost: '<path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/>',
  hashtag: '<path d="M9.5 3.5 7 20.5"/><path d="M16.5 3.5 14 20.5"/><path d="M4 9h16"/><path d="M3 15h16"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.500a5.500 5.500 0 0 1 0 11H11"/>',
  reply: '<path d="M9 17 4 12l5-5"/><path d="M20 18v-2a4 4 0 0 0-4-4H4"/>',
  'eye-off': '<path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><path d="M1 1l22 22"/>',
};
export function icon(name, size = 24) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', size);
  svg.setAttribute('height', size);
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.75');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'icon');
  svg.innerHTML = ICONS[name] ?? '';
  return svg;
}

// Tonos del avatar sin foto: colores con contraste suficiente para las iniciales en blanco, y el
// mismo tono siempre para la misma persona (se deriva de su @usuario).
const TONES = ['#4F5DF0', '#7A4FE0', '#C2185B', '#B45309', '#0F8A6A', '#0B7AA8', '#8A5A2B', '#475569'];
export function toneFor(name) {
  // FNV-1a: reparte mejor los tonos que una suma simple, así dos nombres parecidos no caen en el mismo color.
  let n = 2166136261;
  for (const ch of String(name)) n = Math.imul(n ^ ch.charCodeAt(0), 16777619);
  n ^= n >>> 15;
  return TONES[(n >>> 0) % TONES.length];
}

// Quita tildes y mayúsculas para comparar lo que escribe la persona con nombres y etiquetas:
// «Pía» y «pia» coinciden (igual que foldText en server/fold.ts).
export const foldText = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

// Orden de una conversación: el del servidor (id creciente). Un mensaje aún sin confirmar (id
// temporal, en texto) va al final, en su orden de envío. Así, aunque un mensaje de la otra persona
// llegue por tiempo real mientras tu envío espera respuesta, nunca queda por encima de uno guardado antes.
// Ordena en sitio (sort es estable) y devuelve la misma lista.
const orderKey = (m) => (typeof m.id === 'number' ? m.id : Infinity);
export const sortConversation = (list) => list.sort((a, b) => orderKey(a) - orderKey(b));

/** Texto de un mensaje borrado para todos, igual en la burbuja y en la lista. «by»: "me", "mod" o "sender". */
export const deletedLabel = (by) => (by === 'me' ? 'Eliminaste este mensaje' : by === 'mod' ? 'Un moderador eliminó este mensaje' : 'Este mensaje fue eliminado');

/** Aviso de mensajes temporales dentro de un chat («:timer:segundos:»): en segundos, o null si es otra cosa. */
export const timerOf = (body) => { const m = /^:timer:(\d{1,8}):$/.exec(body ?? ''); return m ? Number(m[1]) : null; };
/** Opciones para elegir cuánto duran, iguales en chats y grupos. */
export const timerOptions = () => [0, 86400, 604800, 7776000].map((s) => ({ id: s, label: timerText(s) }));
export const timerText = (s) => (s === 86400 ? '24 horas' : s === 604800 ? '7 días' : s === 7776000 ? '90 días' : 'No');

// Iniciales del avatar sin foto: la primera letra del nombre y la del apellido (o solo la del nombre
// si es una palabra). Salen del nombre que la app ya muestra, así que no añaden ningún dato nuevo.
function initialsOf(name = '') {
  const words = String(name).trim().split(/\s+/).filter(Boolean);
  if (!words.length) return '?';
  const picks = words.length === 1 ? [words[0]] : [words[0], words[words.length - 1]];
  return picks.map((w) => [...w][0].toUpperCase()).join('');
}

/** Avatar redondo; sin foto muestra un muñeco gris. Con `framed` muestra el marco que la persona eligió. */
export function avatar(user, { size = 48, framed = false, presence = false } = {}) {
  const frame = framed ? user.frame : 'none';
  const el = h('div', {
    class: `avatar ${framed && frame !== 'none' ? `framed f-${frame}` : ''}`,
    style: { '--s': `${size}px`, '--bgc': toneFor(user.username), '--tint': user.cover?.color ?? '#9AA3C4' },
    role: 'img',
    'aria-label': `Foto de ${user.name}`,
  });
  if (framed && frame === 'photo' && user.frameImage) {
    const ring = h('img', { class: 'ring-img', src: user.frameImage, alt: '', 'aria-hidden': 'true', draggable: 'false' });
    ring.addEventListener('error', () => ring.remove());
    el.append(ring);
  } else if (framed && frame !== 'none') {
    el.append(h('span', { class: 'ring' }));
  }
  // Sin foto: iniciales sobre el tono propio de la persona. Se escriben como texto (nunca como HTML).
  const monogram = () => h('span', { class: 'mono', 'aria-hidden': 'true' }, initialsOf(user.name || user.username));
  const face = h('span', { class: 'face' });
  if (user.photo) {
    const img = h('img', { src: user.photo, alt: '', decoding: 'async', loading: 'lazy', draggable: 'false' });
    img.addEventListener('error', () => img.replaceWith(monogram()));
    face.append(img);
  } else {
    face.append(monogram());
  }
  el.append(face);
  if (presence && user.online) el.append(h('span', { class: 'presence', title: 'En línea' }));
  return el;
}

/** Portada animada: aurora, ondas o partículas, con el color elegido. */
export function cover({ style = 'aurora', color = '#9AA3C4', color2 = '#17151F', image = null, video = null } = {}) {
  const el = h('div', { class: `cover cover-${style}`, style: { '--tint': color, '--tint2': color2 }, 'aria-hidden': 'true' });
  // portadas de archivo: animaciones SVG guardadas en /anim/
  if (style.startsWith('anim-')) {
    const img = h('img', { class: 'cover-img', src: `/anim/${style.slice(5)}.svg`, alt: '', draggable: 'false' });
    img.addEventListener('error', () => img.remove());
    el.append(img);
    return el;
  }
  if (style === 'photo' && image) {
    const img = h('img', { class: 'cover-img', src: image, alt: '', decoding: 'async', loading: 'lazy', draggable: 'false' });
    img.addEventListener('error', () => img.remove());
    el.append(img);
    return el;
  }
  // vídeo propio de portada (14-dic): se reproduce solo, sin sonido y en bucle, como una historia.
  if (style === 'video' && video) {
    const v = h('video', { class: 'cover-img cover-video', src: video, autoplay: true, muted: true, loop: true, playsinline: true, 'disable-remote-playback': true });
    v.muted = true;
    v.play?.().catch(() => {});
    el.append(v);
    return el;
  }
  if (buildScene(style, el, h)) return el;
  if (style === 'waves') {
    const path = 'M0 50 Q25 25 50 50 T100 50 T150 50 T200 50 T250 50 T300 50 T350 50 T400 50 T450 50 T500 50 T550 50 T600 50 T650 50 T700 50 V120 H0Z';
    for (const cls of ['waves', 'waves w2']) {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('class', cls);
      svg.setAttribute('viewBox', '0 0 700 120');
      const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      p.setAttribute('d', path);
      svg.append(p);
      el.append(svg);
    }
  } else if (style === 'particles') {
    el.append(h('div', { class: 'blob' }));
    for (let i = 0; i < 14; i++) {
      const s = 3 + Math.round(Math.random() * 5);
      el.append(h('span', { class: 'p', style: { left: `${Math.round(Math.random() * 96)}%`, width: `${s}px`, height: `${s}px`, 'animation-duration': `${4 + Math.random() * 4}s`, 'animation-delay': `${Math.random() * 5}s` } }));
    }
  } else if (style === 'nebula') {
    el.append(h('div', { class: 'blob' }), h('div', { class: 'blob b2' }), h('div', { class: 'blob b3' }));
    for (let i = 0; i < 22; i++) {
      const s = 1.5 + Math.random() * 2.5;
      el.append(h('span', { class: 'star', style: { left: `${Math.round(Math.random() * 98)}%`, top: `${Math.round(Math.random() * 80)}%`, width: `${s}px`, height: `${s}px`, 'animation-duration': `${2 + Math.random() * 3}s`, 'animation-delay': `${Math.random() * 3}s` } }));
    }
  } else {
    // Portada por color (aurora, tint, y el resto de "sabores" planos del catálogo): antes dos
    // manchas difuminadas superpuestas — se veían "raras", nadie las usaba. Ahora un degradado
    // limpio y plano de los dos tonos del dúo, sin manchas ni animación: serio, no cartel de
    // feria. La clase .cover-flat lo distingue de las escenas animadas (olas, nebulosa, etc).
    el.classList.add('cover-flat');
  }
  return el;
}

const fmtHour = new Intl.DateTimeFormat('es', { hour: '2-digit', minute: '2-digit' });
const fmtDay = new Intl.DateTimeFormat('es', { day: 'numeric', month: 'short' });
// 25-dic: "25 dic" solo no dice de qué AÑO es — con "Recuerdos" (publicaciones propias de hace
// un año o más) esa misma fecha se repite cada 25 de diciembre, así que una publicación de hace
// un año y otra de este año se veían con el mismo texto, sin forma de distinguirlas de un vistazo.
const fmtDayYear = new Intl.DateTimeFormat('es', { day: 'numeric', month: 'short', year: 'numeric' });
const fmtWeekday = new Intl.DateTimeFormat('es', { weekday: 'short' });
const fmtFull = new Intl.DateTimeFormat('es', { weekday: 'long', day: 'numeric', month: 'long' });

const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
const daysAgo = (ts) => Math.round((startOfDay(new Date()) - startOfDay(new Date(ts))) / 86_400_000);
const dayFmt = (ts) => (new Date(ts).getFullYear() === new Date().getFullYear() ? fmtDay : fmtDayYear).format(ts);

export const hour = (ts) => fmtHour.format(ts);
export function shortTime(ts) {
  const d = daysAgo(ts);
  if (d <= 0) return fmtHour.format(ts);
  if (d === 1) return 'Ayer';
  if (d < 7) return fmtWeekday.format(ts);
  return dayFmt(ts);
}
/** Cuánto hace, como en las publicaciones: «ahora», «12 min», «5 h», «3 d»; a partir de una semana, la fecha corta. */
export function agoShort(ts) {
  const s = (Date.now() - ts) / 1000;
  if (s < 60) return 'ahora';
  if (s < 3600) return `${Math.floor(s / 60)} min`;
  if (s < 86400) return `${Math.floor(s / 3600)} h`;
  if (s < 604800) return `${Math.floor(s / 86400)} d`;
  return shortTime(ts);
}
export function dayLabel(ts) {
  const d = daysAgo(ts);
  if (d <= 0) return 'Hoy';
  if (d === 1) return 'Ayer';
  return fmtFull.format(ts);
}
export function lastSeenText(user) {
  if (user.presenceHidden) return '';
  if (user.online) return 'En línea';
  if (!user.lastSeen) return ''; // sin nada que contar, mejor callar
  const d = daysAgo(user.lastSeen);
  if (d <= 0) return `Últ. vez hoy, ${fmtHour.format(user.lastSeen)}`;
  if (d === 1) return `Últ. vez ayer, ${fmtHour.format(user.lastSeen)}`;
  return `Últ. vez el ${dayFmt(user.lastSeen)}`;
}

/** Aviso breve. `action`: { label, run } pone un botón dentro (por ejemplo, «Deshacer»). */
export function toast(message, bad = false, action = null) {
  document.querySelector('.toast')?.remove();
  const el = h('div', { class: `toast${bad ? ' bad' : ''}`, role: 'status' }, message, action && h('button', { type: 'button', onClick: () => { el.remove(); action.run(); } }, action.label));
  document.body.append(el); // fuera de la pantalla actual: se ve también encima de una historia o del editor
  setTimeout(() => el.remove(), action ? 5000 : 2800);
}

/** Pone un placeholder que puede ser largo (por ejemplo "Escribe en #<nombre de canal>", donde el
 *  nombre lo elige la persona) acortándolo con "…" si no cabe en una línea del campo. 24-dic: hace
 *  falta medir con canvas y no basta con `text-overflow: ellipsis` en CSS — en un <textarea>, con
 *  un nombre de canal largo o un móvil estrecho (320px), ese `::placeholder` se queda en "clip" en
 *  vez de mostrar los puntos, y el texto que no cabe simplemente se recortaba a media altura,
 *  ilegible. El propio elemento debe estar ya en el documento (con su ancho real) cuando se llama. */
let _measureCanvas = null;
export function setFittingPlaceholder(el, text) {
  if (!el.isConnected) { el.placeholder = text; return; }
  const cs = getComputedStyle(el);
  const ctx = (_measureCanvas ??= document.createElement('canvas')).getContext('2d');
  ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  const avail = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 2;
  if (!(avail > 0) || ctx.measureText(text).width <= avail) { el.placeholder = text; return; }
  let lo = 0, hi = text.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (ctx.measureText(text.slice(0, mid) + '…').width <= avail) lo = mid; else hi = mid - 1;
  }
  el.placeholder = lo > 0 ? text.slice(0, lo) + '…' : '…';
}

/** Etiqueta de nivel y barra de progreso hasta el siguiente. */
export function levelPill(info, label = 'Nv') {
  return h('span', { class: 'lvl', 'data-tier': info.tier ?? null, title: `${label ? label + ' ' : 'Nivel '}${info.level} · ${info.xp} puntos` }, `${label ? label + ' ' : ''}${info.level}`);
}
export function levelBar(info) {
  const pct = Math.max(0, Math.min(100, Math.round(((info.xp - info.from) / (info.to - info.from)) * 100)));
  return h('div', { class: 'bar', 'data-tier': info.tier ?? null, role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(pct), 'aria-label': `Progreso al nivel ${info.level + 1}` }, h('i', { style: { width: `${pct}%` } }));
}

/** La portada de un grupo. Sin una propia, su foto desenfocada: queda del color del grupo de verdad y no de uno cualquiera. */
export const groupCover = (group) => (group.iconImage && !group.cover?.image && !group.cover?.video && (group.cover?.style ?? 'aurora') === 'aurora'
  ? h('div', { class: 'cover from-icon', 'aria-hidden': 'true' }, h('img', { src: group.iconImage, alt: '', decoding: 'async', draggable: 'false' })) : cover(group.cover));

/** Icono redondo de un grupo: imagen propia si la subieron, o si no, el emoji sobre un degradado con el color del grupo. */
export function groupIcon(group, size = 52) {
  const tier = group.boost?.tier ?? group.boostTier ?? 0; // las mejoras de la comunidad dan un marco animado
  const face = group.iconImage ? h('img', { class: 'gicon-img', src: group.iconImage, alt: '', decoding: 'async', loading: 'lazy', draggable: 'false' }) : h('span', null, group.icon);
  return h('div', { class: `gicon${tier ? ` boost t${tier}` : ''}`, style: { '--s': `${size}px`, '--g': group.color }, 'aria-hidden': 'true' }, tier ? h('i', { class: 'gring' }) : null, face);
}

/** Sello de comunidad verificada (muchas personas). */
export const verifiedMark = (group) => (group?.verified ? h('span', { class: 'vcheck', title: 'Comunidad verificada', role: 'img', 'aria-label': 'Comunidad verificada' }, icon('check', 12)) : null);

/** Insignia de cuenta oficial de la app (la pone quien administra, desde el panel). */
export const officialMark = (user) => (user?.official ? h('span', { class: 'vcheck official', title: 'Cuenta oficial', role: 'img', 'aria-label': 'Cuenta oficial' }, icon('check', 12)) : null);

/** Sello de verificación personal (la pone quien administra, desde el panel). Distinto del dorado de cuenta
 * oficial y del azul de comunidad verificada: este es para personas. */
export const personVerifiedMark = (user) => (user?.verified ? h('span', { class: 'vcheck person', title: 'Cuenta verificada', role: 'img', 'aria-label': 'Cuenta verificada' }, icon('check', 12)) : null);

/** Check azul: personas destacadas (reconocidas o con muchos seguidores). La da la administración a mano,
 * o se gana solo al pasar cierto número de seguidores. No se muestra si la cuenta ya es oficial (ese check gana). */
export const notableMark = (user) => (user?.notable && !user?.official ? h('span', { class: 'vcheck notable', title: 'Cuenta destacada', role: 'img', 'aria-label': 'Cuenta destacada' }, icon('check', 12)) : null);

/** Insignia automática de alcance (1/2/3), ganada sola por número de seguidores — a diferencia de
 * official/verified/notable, que siguen siendo un sello manual de la administración. Pedido el
 * 24-dic: "un verificado distinto según la cantidad de seguidores, para dar más esfuerzo en
 * conseguir seguidores". Se oculta si la cuenta ya lleva un sello manual (official/verified/notable),
 * para que esos — más prestigiosos, a mano — manden siempre y nunca convivan dos checks a la vez. */
const REACH_TITLES = { 1: 'Insignia de alcance · Nivel 1', 2: 'Insignia de alcance · Nivel 2', 3: 'Insignia de alcance · Nivel 3' };
export const reachMark = (user) => {
  const t = user?.reachTier ?? 0;
  if (!t || user?.official || user?.verified || user?.notable) return null;
  return h('span', { class: `vcheck reach t${t}`, title: REACH_TITLES[t], role: 'img', 'aria-label': REACH_TITLES[t] }, icon('check', 12));
};

/** Etiqueta "Patrocinado": perfiles y grupos que pagaron por visibilidad (nunca seguidores/visitas falsos,
 * solo aparecer antes en búsqueda/sugerencias/Comunidades). Se muestra siempre con claridad, nunca oculta. */
export const sponsoredPill = (entity) => (entity?.sponsored ? h('span', { class: 'pill sponsored' }, 'Patrocinado') : null);

/** Insignia dada por la administración del grupo (símbolo + nombre, con su color). */
export const awardChip = (a, { name = true } = {}) => h('span', { class: `gaward${name ? '' : ' only'}`, style: { '--c': a.color }, title: a.name }, h('i', null, a.emoji), name && a.name);

/** Texto blanco o casi negro según qué se lea mejor sobre ese color (luminancia relativa, W3C). */
export function readableOn(hex) {
  const n = parseInt((hex || '#98A4FF').replace('#', ''), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return lum > 0.5 ? '#17151E' : '#fff';
}

/** Oscurece un color hex hacia el negro en `amt` (0–1). Sirve para sacar, de un solo color elegido
 * a mano, un segundo tono de portada que haga pareja con el primero sin pedirle dos colores a la
 * persona. */
export function darken(hex, amt = 0.55) {
  const n = parseInt((hex || '#8F7BF6').replace('#', ''), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => Math.round(c * (1 - amt)));
  return `#${[r, g, b].map((c) => c.toString(16).padStart(2, '0')).join('').toUpperCase()}`;
}

/** Insignia hexagonal: mismo molde (aro + brillo) usado en logros del perfil y conexiones, con el
 * color real de lo que representa. `content` es un emoji o una inicial, nunca un logo ajeno. */
export function hexBadge(color, content, size = 40) {
  return h('span', { class: 'hexbadge', style: { '--c': color, '--t': readableOn(color), '--s': `${size}px`, 'font-size': `${Math.round(size * 0.4)}px` }, 'aria-hidden': 'true' }, content);
}

/** Estrella dorada de Premium, junto al nombre. */
export const premiumStar = (user) => (user?.premium ? h('span', { class: 'pstar', title: 'Premium', role: 'img', 'aria-label': 'Premium' }, '✦') : null);

/** Junta el nombre de una persona con todas sus insignias (premium, oficial, verificada, destacada,
 * negocio, y cualquier `extra` como el rol de un grupo) en una fila que usa flex-wrap en vez de una
 * elipsis de una sola línea sobre todo el bloque. Antes, cuando el nombre + insignias no cabían, el
 * navegador recortaba el conjunto entero a mitad de camino: se veían marcas de verificación partidas
 * o "colores raros" y alguna insignia desaparecía sin más ("nombre pegado"). Ahora solo el texto del
 * nombre tiene su propia elipsis de una línea; las insignias nunca se recortan, y si no caben todas
 * pasan a una segunda línea en vez de desaparecer. Se usa junto con la clase CSS `with-marks` en el
 * contenedor (p.ej. `h('div', { class: 'name with-marks' }, ...nameWithMarks(u.name, u))`).
 * `nameNode` puede ser un string o ya un elemento (p.ej. un <span> con color propio). */
export const nameWithMarks = (nameNode, user, ...extra) => [
  h('span', { class: 'nm-text' }, nameNode),
  premiumStar(user), officialMark(user), notableMark(user), personVerifiedMark(user), reachMark(user),
  ...extra,
].filter((x) => x != null);

/** Dibujo de las pantallas vacías: un icono dentro de un círculo fino. */
export const emptyArt = (name = 'image') => h('div', { class: 'art art-icon', 'aria-hidden': 'true' }, icon(name, 28));

/** Un mensaje de una a tres caritas, sin nada más: se ve grande y sin burbuja. */
const ONLY_EMOJI = /^(?:(?:\p{Regional_Indicator}{2}|\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?(?:\u200D\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?)*)\s*){1,3}$/u;
export const onlyEmoji = (body) => ONLY_EMOJI.test(body ?? '');

/** Mantener pulsado (o botón derecho). Al soltar no se cuenta un toque: caería sobre lo que se acaba de abrir. */
export function onHold(el, fn) {
  let timer = 0;
  let held = false;
  const stop = () => clearTimeout(timer);
  el.addEventListener('touchstart', () => { held = false; stop(); timer = setTimeout(() => { held = true; navigator.vibrate?.(8); fn(); }, 450); }, { passive: true });
  el.addEventListener('touchmove', stop, { passive: true });
  el.addEventListener('touchcancel', stop, { passive: true });
  el.addEventListener('touchend', (e) => { stop(); if (held && e.cancelable) e.preventDefault(); });
  el.addEventListener('contextmenu', (e) => { e.preventDefault(); stop(); if (!held) fn(); });
  return el;
}
