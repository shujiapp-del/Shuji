// Stickers ilustrados y animados, hechos aquí desde cero (personajes propios, no copias de ninguna app).
// Un sticker es «animal:humor:accesorio», por ejemplo «cat:laugh» o «ninja:cool:crown».
// Todo el SVG sale de constantes del código; ningún dato de personas entra aquí.
const NS = 'http://www.w3.org/2000/svg';

const KINDS = {
  cat: { fill: '#FFB86B', line: '#C9773A' },
  bear: { fill: '#C99A6B', line: '#8C6039' },
  panda: { fill: '#FFFFFF', line: '#3A3A48' },
  bunny: { fill: '#F6EAF2', line: '#B58AA6' },
  frog: { fill: '#7BD88F', line: '#3F9A5C' },
  chick: { fill: '#FFD84D', line: '#D49B14' },
  ninja: { fill: '#2B2F42', line: '#14161F' },
};
const INK = '#2A2433';
const PINK = '#FF9DB8';

const ears = {
  cat: (c) => `<g class="ear l"><polygon points="20,38 24,6 48,24" fill="${c.fill}" stroke="${c.line}" stroke-width="2.5" stroke-linejoin="round"/><polygon points="26,30 28,15 40,24" fill="${PINK}"/></g><g class="ear r"><polygon points="80,38 76,6 52,24" fill="${c.fill}" stroke="${c.line}" stroke-width="2.5" stroke-linejoin="round"/><polygon points="74,30 72,15 60,24" fill="${PINK}"/></g>`,
  bear: (c) => `<circle cx="24" cy="28" r="12" fill="${c.fill}" stroke="${c.line}" stroke-width="2.5"/><circle cx="24" cy="28" r="6" fill="#E8C3A0"/><circle cx="76" cy="28" r="12" fill="${c.fill}" stroke="${c.line}" stroke-width="2.5"/><circle cx="76" cy="28" r="6" fill="#E8C3A0"/>`,
  panda: () => `<circle cx="22" cy="28" r="12" fill="#2A2A36"/><circle cx="78" cy="28" r="12" fill="#2A2A36"/>`,
  bunny: (c) => `<g class="ear l"><ellipse cx="35" cy="14" rx="9" ry="22" fill="${c.fill}" stroke="${c.line}" stroke-width="2.5"/><ellipse cx="35" cy="16" rx="4" ry="14" fill="${PINK}"/></g><g class="ear r"><ellipse cx="65" cy="14" rx="9" ry="22" fill="${c.fill}" stroke="${c.line}" stroke-width="2.5"/><ellipse cx="65" cy="16" rx="4" ry="14" fill="${PINK}"/></g>`,
  frog: (c) => `<circle cx="30" cy="26" r="13" fill="${c.fill}" stroke="${c.line}" stroke-width="2.5"/><circle cx="70" cy="26" r="13" fill="${c.fill}" stroke="${c.line}" stroke-width="2.5"/>`,
  chick: () => `<ellipse cx="46" cy="22" rx="4" ry="8" fill="#FFD84D" transform="rotate(-18 46 22)"/><ellipse cx="54" cy="21" rx="4" ry="9" fill="#FFD84D" transform="rotate(14 54 21)"/>`,
  ninja: () => '',
};

/** Marcas de la cara según el animal (parches del panda, pico del pollito, máscara del ninja). */
const marks = {
  panda: () => `<ellipse cx="35" cy="54" rx="10" ry="12" fill="#2A2A36" transform="rotate(-18 35 54)"/><ellipse cx="65" cy="54" rx="10" ry="12" fill="#2A2A36" transform="rotate(18 65 54)"/><ellipse cx="50" cy="66" rx="5" ry="3.5" fill="#2A2A36"/>`,
  chick: () => `<polygon points="43,64 57,64 50,74" fill="#FF9A3D" stroke="#D9731A" stroke-width="1.5" stroke-linejoin="round"/>`,
  cat: () => `<path d="M14 60h12M14 67l11-3M86 60H74M86 67l-11-3" stroke="${KINDS.cat.line}" stroke-width="2" stroke-linecap="round" opacity=".7"/><polygon points="46,63 54,63 50,68" fill="${PINK}"/>`,
  bear: () => `<ellipse cx="50" cy="68" rx="12" ry="9" fill="#E8C3A0"/><ellipse cx="50" cy="64" rx="4.5" ry="3" fill="#3A2A22"/>`,
  bunny: () => `<ellipse cx="50" cy="64" rx="3.5" ry="2.6" fill="${PINK}"/>`,
  frog: () => '',
  ninja: () => `<rect x="16" y="43" width="68" height="25" rx="12.5" fill="#F1C9A0"/>`,
};

const dot = (x, y) => `<g class="eye"><circle cx="${x}" cy="${y}" r="4.6" fill="${INK}"/><circle cx="${x + 1.6}" cy="${y - 1.7}" r="1.5" fill="#fff"/></g>`;
const arcUp = (x, y) => `<path d="M${x - 7} ${y + 2}q7 -10 14 0" fill="none" stroke="${INK}" stroke-width="3.4" stroke-linecap="round"/>`;
const arcDown = (x, y) => `<path d="M${x - 6} ${y}q6 6 12 0" fill="none" stroke="${INK}" stroke-width="3.2" stroke-linecap="round"/>`;
const heart = (x, y, s = 1) => `<path transform="translate(${x} ${y}) scale(${s})" d="M0 4C-9 -3 -6 -9 0 -5C6 -9 9 -3 0 4Z" fill="#FF4D6D"/>`;
const blush = (y) => `<ellipse cx="27" cy="${y}" rx="6" ry="3.6" fill="#FF8FA8" opacity=".55"/><ellipse cx="73" cy="${y}" rx="6" ry="3.6" fill="#FF8FA8" opacity=".55"/>`;

/** Cara según el humor. `ninja` solo enseña los ojos (lleva máscara). */
function face(mood, kind) {
  const ey = kind === 'ninja' ? 55 : 54;
  const mask = kind === 'ninja';
  const m = (svg) => (mask ? '' : svg);
  const mouthY = kind === 'chick' ? 0 : 1;
  switch (mood) {
    case 'laugh':
      return `${arcUp(36, ey)}${arcUp(64, ey)}${m(`<path d="M37 65q13 20 26 0z" fill="#7A2A3A"/><path d="M42 71q8 6 16 0" fill="${PINK}"/>`)}<path class="tear t1" d="M24 ${ey + 2}q-4 6 0 9q4 -3 0 -9z" fill="#5CC8FF"/><path class="tear t2" d="M76 ${ey + 2}q-4 6 0 9q4 -3 0 -9z" fill="#5CC8FF"/>${mask ? '' : blush(66)}`;
    case 'cry':
      return `${dot(36, ey)}${dot(64, ey)}<path class="stream s1" d="M33 ${ey + 5}q-3 10 0 18q3 -8 0 -18z" fill="#5CC8FF"/><path class="stream s2" d="M67 ${ey + 5}q-3 10 0 18q3 -8 0 -18z" fill="#5CC8FF"/>${m('<path d="M41 75q9 -8 18 0" fill="none" stroke="#2A2433" stroke-width="3" stroke-linecap="round"/>')}`;
    case 'love':
      return `${heart(36, ey, 1.5)}${heart(64, ey, 1.5)}${m('<path d="M42 68q8 9 16 0" fill="none" stroke="#2A2433" stroke-width="3" stroke-linecap="round"/>')}${mask ? '' : blush(66)}<g class="hrt h1">${heart(84, 18, 1.1)}</g><g class="hrt h2">${heart(14, 26, 0.8)}</g>`;
    case 'cool':
      return `<g class="shades"><rect x="22" y="${ey - 8}" width="25" height="16" rx="7" fill="#1B1B24"/><rect x="53" y="${ey - 8}" width="25" height="16" rx="7" fill="#1B1B24"/><path d="M47 ${ey - 2}h6" stroke="#1B1B24" stroke-width="3"/><path d="M27 ${ey - 4}l7 0M58 ${ey - 4}l7 0" stroke="#fff" stroke-width="2" stroke-linecap="round" opacity=".7"/></g>${m('<path d="M41 70q10 7 21 -2" fill="none" stroke="#2A2433" stroke-width="3" stroke-linecap="round"/>')}`;
    case 'angry':
      return `${dot(36, ey + 1)}${dot(64, ey + 1)}<path d="M26 ${ey - 9}L45 ${ey - 3}M74 ${ey - 9}L55 ${ey - 3}" stroke="${INK}" stroke-width="3.6" stroke-linecap="round"/>${m('<path d="M40 76q10 -9 20 0" fill="none" stroke="#2A2433" stroke-width="3.2" stroke-linecap="round"/>')}<ellipse cx="27" cy="66" rx="6" ry="3.6" fill="#FF5A5A" opacity=".55"/><ellipse cx="73" cy="66" rx="6" ry="3.6" fill="#FF5A5A" opacity=".55"/><g class="steam"><path d="M14 22q-5 -6 0 -11M86 22q5 -6 0 -11" fill="none" stroke="#FF6B6B" stroke-width="3" stroke-linecap="round"/></g>`;
    case 'sleep':
      return `${arcDown(36, ey)}${arcDown(64, ey)}${m('<ellipse cx="50" cy="71" rx="4" ry="5" fill="#7A2A3A"/>')}<g class="zz"><text x="76" y="26" font-size="16" font-weight="800" fill="#7FA0FF" font-family="system-ui,sans-serif">Z</text><text x="86" y="12" font-size="11" font-weight="800" fill="#7FA0FF" font-family="system-ui,sans-serif">z</text></g>`;
    case 'shock':
      return `<circle cx="36" cy="${ey}" r="8.5" fill="#fff" stroke="${INK}" stroke-width="2"/><circle cx="64" cy="${ey}" r="8.5" fill="#fff" stroke="${INK}" stroke-width="2"/><circle class="pupil" cx="36" cy="${ey}" r="3.4" fill="${INK}"/><circle class="pupil" cx="64" cy="${ey}" r="3.4" fill="${INK}"/>${m('<ellipse cx="50" cy="73" rx="6" ry="8" fill="#7A2A3A"/>')}<path class="sweat" d="M84 30q-5 8 0 11q5 -3 0 -11z" fill="#5CC8FF"/>`;
    case 'kiss':
      return `${dot(36, ey)}${arcUp(64, ey)}${m(`<circle cx="50" cy="71" r="4.2" fill="#E5586F"/>`)}${mask ? '' : blush(66)}<g class="hrt h1">${heart(82, 40, 1.3)}</g><g class="hrt h2">${heart(90, 24, 0.9)}</g>`;
    case 'dance':
      return `${arcUp(36, ey)}${arcUp(64, ey)}${m('<path d="M40 66q10 14 20 0z" fill="#7A2A3A"/>')}${mask ? '' : blush(66)}<g class="hrt h2"><path transform="translate(88 30) scale(.8)" d="M0 4C-9 -3 -6 -9 0 -5C6 -9 9 -3 0 4Z" fill="#B07CFF"/></g><g class="note n1"><text x="2" y="20" font-size="14" font-weight="800" fill="#4FD1FF" font-family="system-ui,sans-serif">♪</text></g><g class="note n2"><text x="86" y="14" font-size="12" font-weight="800" fill="#FF6FA8" font-family="system-ui,sans-serif">♫</text></g>`;
    default:
      return `${dot(36, ey)}${dot(64, ey)}${m('<path d="M41 68q9 9 18 0" fill="none" stroke="#2A2433" stroke-width="3.2" stroke-linecap="round"/>')}${mask ? '' : blush(66)}`;
  }
  // eslint-disable-next-line no-unreachable
  return String(mouthY);
}

/** Brazos y manos según el humor: bailar (brazos arriba) o pulgar arriba. */
const hands = (mood, c) => {
  const arm = (cx, cls) => `<g class="arm ${cls}"><circle cx="${cx}" cy="60" r="8" fill="${c.fill}" stroke="${c.line}" stroke-width="2.5"/></g>`;
  if (mood === 'dance') return `${arm(10, 'l')}${arm(90, 'r')}`;
  if (mood === 'thumbs') return `<g class="thumb"><rect x="66" y="74" width="26" height="22" rx="9" fill="${c.fill}" stroke="${c.line}" stroke-width="2.5"/><rect x="73" y="56" width="10" height="24" rx="5" fill="${c.fill}" stroke="${c.line}" stroke-width="2.5"/></g>`;
  return '';
};

const accessories = {
  crown: () => `<g class="acc"><path d="M30 26L35 6l11 12L50 2l4 16L65 6l5 20z" fill="#FFC83D" stroke="#C9962B" stroke-width="2.2" stroke-linejoin="round"/><circle cx="50" cy="12" r="2.4" fill="#FF4D6D"/><circle cx="36" cy="14" r="1.8" fill="#4FD1FF"/><circle cx="64" cy="14" r="1.8" fill="#4FD1FF"/></g>`,
  hat: () => `<g class="acc"><polygon points="38,26 50,-8 62,26" fill="#FF6FA8" stroke="#D44A85" stroke-width="2" stroke-linejoin="round"/><path d="M42 16l16 4M45 6l11 3" stroke="#fff" stroke-width="2.4" stroke-linecap="round" opacity=".85"/><circle cx="50" cy="-8" r="4" fill="#FFC83D"/></g>`,
};

/** Cinta y nudo del ninja (la cola ondea). */
const ninjaBand = () => `<rect x="15" y="33" width="70" height="10" rx="3" fill="#E5484D"/><rect x="39" y="34" width="22" height="8" rx="2" fill="#C9CCD6" stroke="#8A8FA3" stroke-width="1"/><path d="M42 38h16" stroke="#6B7085" stroke-width="2" stroke-linecap="round"/><g class="tail"><path d="M84 36q10 -4 14 4q-8 0 -12 8z" fill="#E5484D"/><path d="M84 40q9 6 10 16q-7 -5 -11 -8z" fill="#C93A3F"/></g>`;

export const BUDDY_KINDS = Object.keys(KINDS);

/** Devuelve el SVG del sticker ilustrado («animal:humor[:accesorio]»). */
export function buddy(art) {
  const [kind, mood = 'happy', acc] = String(art).split(':');
  const c = KINDS[kind];
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '-4 -12 108 112');
  svg.setAttribute('class', `bd bd-${kind} mood-${mood}`);
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  if (!c) return svg;
  const head = `<circle class="head" cx="50" cy="56" r="34" fill="${c.fill}" stroke="${c.line}" stroke-width="2.5"/>`;
  svg.innerHTML = `<g class="bd-all">${ears[kind](c)}${head}${marks[kind]()}${kind === 'ninja' ? ninjaBand() : ''}${face(mood === 'thumbs' ? 'happy' : mood, kind)}${accessories[acc]?.() ?? ''}${hands(mood, c)}</g>`;
  return svg;
}
