// Mascota de la pareja: dibujo, y panel para vestirla.
import { api } from './core.js';
import { h, icon, toast } from './dom.js';
import { openSheet } from './sheet.js';

// `hue`: el nombre del color de los mensajes en ese grado (look.css, [data-bond]).
export const TIERS = [
  { name: 'Recién llegados', color: '#FFC27A', hue: 'brasa' },
  { name: 'Una semana', color: '#4FD1FF', hue: 'mar' },
  { name: 'Un mes', color: '#3DDC84', hue: 'bosque' },
  { name: 'Tres meses', color: '#7C86FF', hue: 'añil' },
  { name: 'Medio año', color: '#B07CFF', hue: 'violeta' },
  { name: 'Un año', color: '#FF8FC8', hue: 'rosa' },
];

/** Días desde el primer mensaje a partir de los que empieza cada grado (los mismos que usa el servidor en bondFrom). */
export const TIER_DAYS = [0, 7, 30, 90, 180, 365];
/** Grado del vínculo el día `at` (ms), sabiendo cuántos días lleva hoy (`link.days`). Días en UTC, como el servidor. */
export function tierAt(at, link) {
  if (!link) return null;
  const first = Math.floor(Date.now() / 86400000) - link.days;
  const days = Math.floor(at / 86400000) - first;
  return TIER_DAYS.reduce((t, limit, i) => (days >= limit ? i : t), 0);
}

const DARK = '#0B0B0F';
const STAGES = {
  egg: null,
  baby: { R: 27, cy: 61 },
  teen: { R: 30, cy: 59 },
  grown: { R: 32, cy: 57 },
  legend: { R: 32, cy: 57 },
  mythic: { R: 32, cy: 57 },
};
const STAGE_TEXT = { baby: 'Todavía es pequeña.', teen: 'Está creciendo.', grown: 'Ya es mayor.', legend: 'Es legendaria.', mythic: 'Es única.' };

let uid = 0;

const heart = (x, y, k, color, extra = '') =>
  `<path d="M${x} ${y + k * 0.9}C${x - k * 1.6} ${y - k * 0.2} ${x - k * 0.5} ${y - k * 1.1} ${x} ${y - k * 0.3}C${x + k * 0.5} ${y - k * 1.1} ${x + k * 1.6} ${y - k * 0.2} ${x} ${y + k * 0.9}Z" fill="${color}" ${extra}/>`;
const star = (x, y, r, color) => {
  const pts = [];
  for (let i = 0; i < 10; i++) {
    const rad = i % 2 ? r * 0.45 : r;
    const ang = (Math.PI / 5) * i - Math.PI / 2;
    pts.push(`${(x + Math.cos(ang) * rad).toFixed(1)},${(y + Math.sin(ang) * rad).toFixed(1)}`);
  }
  return `<polygon points="${pts.join(' ')}" fill="${color}"/>`;
};

/** SVG de la mascota. Solo usa texto fijo y colores de una lista: nada de lo que escribe la gente entra aquí. */
export function petSvg(pet, tier = 0, size = 64) {
  const id = `pet${++uid}`;
  const c = TIERS[tier]?.color ?? TIERS[0].color;
  const st = STAGES[pet.stage];
  const back = [];
  const parts = [];
  const front = [];
  const defs = `<defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#4FD1FF"/><stop offset=".55" stop-color="#B07CFF"/><stop offset="1" stop-color="#FF8FC8"/></linearGradient>`
    // luz desde arriba a la izquierda y sombra abajo: el mismo volumen con cualquier color
    + `<radialGradient id="${id}v" cx=".34" cy=".24" r=".86"><stop offset="0" stop-color="#fff" stop-opacity=".62"/><stop offset=".42" stop-color="#fff" stop-opacity=".08"/><stop offset=".62" stop-color="#5A1E00" stop-opacity="0"/><stop offset="1" stop-color="#5A1E00" stop-opacity=".3"/></radialGradient></defs>`;
  const vol = `url(#${id}v)`;
  const fill = tier === 5 ? `url(#${id})` : c;
  const R = st ? st.R : 26;
  const cy = st ? st.cy : 58;
  const top = st ? cy - R : 28;
  const X = 50;

  // ----- detrás del cuerpo
  if (pet.stage === 'mythic') {
    back.push(`<circle cx="50" cy="${cy}" r="${R + 14}" fill="none" stroke="${fill}" stroke-width="1" opacity=".25"/><circle cx="50" cy="${cy}" r="${R + 9}" fill="none" stroke="${fill}" stroke-width="1.5" opacity=".45"/>`);
    back.push(star(14, 28, 4, '#F4F4F6'), star(88, 22, 5, '#FFC83D'), star(92, 70, 3.5, '#F4F4F6'), star(8, 72, 4, '#FFC83D'));
  } else if (pet.stage === 'legend') {
    back.push(`<circle cx="50" cy="${cy}" r="${R + 9}" fill="none" stroke="${fill}" stroke-width="1" opacity=".35"/>`);
    back.push(`<circle cx="14" cy="30" r="2" fill="#F4F4F6" opacity=".8"/><circle cx="88" cy="24" r="2.5" fill="#F4F4F6" opacity=".7"/><circle cx="90" cy="68" r="1.6" fill="#F4F4F6" opacity=".8"/><circle cx="10" cy="70" r="1.8" fill="#F4F4F6" opacity=".6"/>`);
  }
  if (st && pet.back === 'cape') back.push(`<path d="M${X - R * 0.8} ${cy - R * 0.3} L${X - R * 1.2} ${cy + R * 1.05} Q${X} ${cy + R * 1.55} ${X + R * 1.2} ${cy + R * 1.05} L${X + R * 0.8} ${cy - R * 0.3} Z" fill="#B07CFF" opacity=".95"/>`);
  if (st && pet.back === 'wings')
    back.push(`<ellipse cx="${X - R * 1.1}" cy="${cy - R * 0.2}" rx="${R * 0.55}" ry="${R * 0.22}" transform="rotate(-35 ${X - R * 1.1} ${cy - R * 0.2})" fill="#F4F4F6" opacity=".92"/><ellipse cx="${X + R * 1.1}" cy="${cy - R * 0.2}" rx="${R * 0.55}" ry="${R * 0.22}" transform="rotate(35 ${X + R * 1.1} ${cy - R * 0.2})" fill="#F4F4F6" opacity=".92"/><ellipse cx="${X - R * 1.0}" cy="${cy + R * 0.12}" rx="${R * 0.4}" ry="${R * 0.16}" transform="rotate(-20 ${X - R * 1.0} ${cy + R * 0.12})" fill="#DDE1EE" opacity=".9"/><ellipse cx="${X + R * 1.0}" cy="${cy + R * 0.12}" rx="${R * 0.4}" ry="${R * 0.16}" transform="rotate(20 ${X + R * 1.0} ${cy + R * 0.12})" fill="#DDE1EE" opacity=".9"/>`);
  if (st && pet.back === 'backpack') back.push(`<rect x="${X + R * 0.5}" y="${cy - R * 0.15}" width="${R * 0.62}" height="${R * 0.85}" rx="${R * 0.22}" fill="#D9A066"/><rect x="${X + R * 0.58}" y="${cy + R * 0.18}" width="${R * 0.38}" height="${R * 0.22}" rx="${R * 0.08}" fill="#B9824A"/>`);

  // ----- cuerpo
  if (!st) {
    parts.push(`<ellipse cx="50" cy="58" rx="26" ry="33" fill="${fill}"/><ellipse cx="50" cy="58" rx="26" ry="33" fill="${vol}"/>`);
    parts.push(`<circle cx="42" cy="48" r="4" fill="${DARK}" opacity=".18"/><circle cx="58" cy="64" r="5" fill="${DARK}" opacity=".18"/><circle cx="46" cy="72" r="3" fill="${DARK}" opacity=".18"/>`);
  } else {
    const ear = (s, k = pet.stage === 'baby' ? 0.24 : 0.3) => `<circle cx="${X + s * R * 0.7}" cy="${cy - R * 0.76}" r="${R * k}" fill="${fill}"/><circle cx="${X + s * R * 0.7}" cy="${cy - R * 0.76}" r="${R * k}" fill="${vol}"/><circle cx="${X + s * R * 0.7}" cy="${cy - R * 0.74}" r="${R * k * 0.5}" fill="#FF6FA8" opacity=".5"/>`;
    parts.push(ear(-1), ear(1));
    if (pet.stage === 'grown' || pet.stage === 'legend' || pet.stage === 'mythic') {
      parts.push(`<circle cx="${X - R * 0.42}" cy="${cy + R}" r="${R * 0.2}" fill="${fill}"/><circle cx="${X + R * 0.42}" cy="${cy + R}" r="${R * 0.2}" fill="${fill}"/>`);
    }
    parts.push(`<circle cx="50" cy="${cy}" r="${R}" fill="${fill}"/><circle cx="50" cy="${cy}" r="${R}" fill="${vol}"/>`);
    // brazo que saluda (solo se ve en la acción "saludar")
    parts.push(`<g class="arm"><ellipse cx="${X + R * 1.0}" cy="${cy - R * 0.1}" rx="${R * 0.2}" ry="${R * 0.34}" fill="${fill}"/></g>`);
    // cara
    const ey = cy - R * 0.08;
    const dx = R * 0.36;
    const er = R * 0.125;
    const my = cy + R * 0.3;
    if (pet.mood === 'sleepy') {
      parts.push(`<path d="M${X - dx - er * 1.4} ${ey} q${er * 1.4} ${er * 1.5} ${er * 2.8} 0M${X + dx - er * 1.4} ${ey} q${er * 1.4} ${er * 1.5} ${er * 2.8} 0" fill="none" stroke="${DARK}" stroke-width="2" stroke-linecap="round"/>`);
    } else {
      for (const x of [X - dx, X + dx]) parts.push(`<ellipse cx="${x}" cy="${ey}" rx="${er}" ry="${er * 1.18}" fill="${DARK}"/><circle cx="${x + er * 0.34}" cy="${ey - er * 0.42}" r="${er * 0.38}" fill="#fff"/><circle cx="${x - er * 0.36}" cy="${ey + er * 0.44}" r="${er * 0.18}" fill="#fff" opacity=".8"/>`);
    }
    for (const x of [X - dx * 1.6, X + dx * 1.6]) parts.push(`<ellipse cx="${x}" cy="${ey + R * 0.25}" rx="${R * 0.13}" ry="${R * 0.085}" fill="#FF6FA8" opacity=".42"/>`);
    if (pet.mood === 'happy') parts.push(`<path d="M${X - R * 0.17} ${my - R * 0.09} h${R * 0.34} a${R * 0.17} ${R * 0.2} 0 0 1 -${R * 0.34} 0 Z" fill="${DARK}" stroke="${DARK}" stroke-width="1.6" stroke-linejoin="round"/><ellipse cx="50" cy="${my + R * 0.05}" rx="${R * 0.09}" ry="${R * 0.045}" fill="#FF6FA8"/>`);
    else if (pet.mood === 'waiting') parts.push(`<circle cx="50" cy="${my + 1}" r="${R * 0.07}" fill="${DARK}"/>`);
    else parts.push(`<path d="M${X - R * 0.12} ${my + 1} h${R * 0.24}" stroke="${DARK}" stroke-width="2" stroke-linecap="round"/>`);
    // cara
    if (pet.face === 'glasses') parts.push(`<g fill="none" stroke="#F4F4F6" stroke-width="2"><circle cx="${X - dx}" cy="${ey}" r="${R * 0.2}"/><circle cx="${X + dx}" cy="${ey}" r="${R * 0.2}"/><path d="M${X - dx + R * 0.2} ${ey} h${2 * dx - R * 0.4}"/></g>`);
    if (pet.face === 'shades') parts.push(`<g fill="${DARK}" stroke="#F4F4F6" stroke-width="1.5"><circle cx="${X - dx}" cy="${ey}" r="${R * 0.21}"/><circle cx="${X + dx}" cy="${ey}" r="${R * 0.21}"/><path d="M${X - dx + R * 0.21} ${ey} h${2 * dx - R * 0.42}" fill="none"/></g>`);
    if (pet.face === 'blush') parts.push(`<circle cx="${X - dx - R * 0.12}" cy="${ey + R * 0.3}" r="${R * 0.12}" fill="#FF6FA8" opacity=".65"/><circle cx="${X + dx + R * 0.12}" cy="${ey + R * 0.3}" r="${R * 0.12}" fill="#FF6FA8" opacity=".65"/>`);
    if (pet.face === 'freckles') {
      for (const sx of [-1, 1]) for (const [ox, oy] of [[0.0, 0.32], [0.12, 0.4], [-0.1, 0.42]]) parts.push(`<circle cx="${X + sx * (dx + R * 0.1) + ox * R}" cy="${ey + oy * R}" r="${R * 0.035}" fill="${DARK}" opacity=".4"/>`);
    }
    if (pet.face === 'mustache') parts.push(`<ellipse cx="${X - R * 0.14}" cy="${my - R * 0.1}" rx="${R * 0.18}" ry="${R * 0.07}" transform="rotate(14 ${X - R * 0.14} ${my - R * 0.1})" fill="#3A2A22"/><ellipse cx="${X + R * 0.14}" cy="${my - R * 0.1}" rx="${R * 0.18}" ry="${R * 0.07}" transform="rotate(-14 ${X + R * 0.14} ${my - R * 0.1})" fill="#3A2A22"/>`);
    if (pet.face === 'hearts') parts.push(heart(X - dx, ey - R * 0.02, R * 0.17, '#FF4F8B') + heart(X + dx, ey - R * 0.02, R * 0.17, '#FF4F8B'));
    // cuello
    const ny = cy + R * 0.74;
    if (pet.neck === 'scarf') parts.push(`<path d="M${X - R * 0.62} ${ny - R * 0.08} Q50 ${ny + R * 0.28} ${X + R * 0.62} ${ny - R * 0.08}" fill="none" stroke="#FF6FA8" stroke-width="${R * 0.2}" stroke-linecap="round"/>`);
    if (pet.neck === 'bow') parts.push(`<path d="M50 ${ny} l-${R * 0.3} -${R * 0.16} v${R * 0.32} Z M50 ${ny} l${R * 0.3} -${R * 0.16} v${R * 0.32} Z" fill="#4F5DF0"/><circle cx="50" cy="${ny}" r="${R * 0.08}" fill="#98A4FF"/>`);
    if (pet.neck === 'medal') parts.push(`<path d="M${X - R * 0.3} ${ny - R * 0.2} L50 ${ny + R * 0.1} L${X + R * 0.3} ${ny - R * 0.2}" fill="none" stroke="#C9CCD6" stroke-width="1.5"/><circle cx="50" cy="${ny + R * 0.2}" r="${R * 0.14}" fill="#FFC83D"/>`);
    if (pet.neck === 'tie') parts.push(`<path d="M${X - R * 0.1} ${ny - R * 0.05} h${R * 0.2} l${R * 0.08} ${R * 0.5} l-${R * 0.18} ${R * 0.12} l-${R * 0.18} -${R * 0.12} Z" fill="#3DDC84"/>`);
    if (pet.neck === 'bandana') parts.push(`<path d="M${X - R * 0.58} ${ny - R * 0.12} Q50 ${ny + R * 0.05} ${X + R * 0.58} ${ny - R * 0.12} L50 ${ny + R * 0.55} Z" fill="#FF6F6F"/><circle cx="${X - R * 0.15}" cy="${ny + R * 0.08}" r="${R * 0.04}" fill="#F4F4F6"/><circle cx="${X + R * 0.15}" cy="${ny + R * 0.08}" r="${R * 0.04}" fill="#F4F4F6"/><circle cx="50" cy="${ny + R * 0.25}" r="${R * 0.04}" fill="#F4F4F6"/>`);
    if (pet.neck === 'pearls') {
      for (let i = 0; i < 7; i++) {
        const t = i / 6;
        parts.push(`<circle cx="${X - R * 0.62 + R * 1.24 * t}" cy="${ny - R * 0.04 + Math.sin(t * Math.PI) * R * 0.26}" r="${R * 0.07}" fill="#F4F4F6"/>`);
      }
    }
  }

  // ----- sombreros (la altura sale de la cabeza)
  const H = R; // escala
  if (pet.hat === 'beanie') parts.push(`<path d="M${X - H * 0.63} ${top + H * 0.38} a${H * 0.63} ${H * 0.53} 0 0 1 ${H * 1.26} 0 Z" fill="#4F5DF0"/><circle cx="${X}" cy="${top - H * 0.15}" r="${H * 0.11}" fill="#98A4FF"/>`);
  if (pet.hat === 'leaf') parts.push(`<ellipse cx="${X - 5}" cy="${top - 4}" rx="9" ry="4.5" transform="rotate(-30 ${X - 5} ${top - 4})" fill="#3DDC84"/><ellipse cx="${X + 6}" cy="${top - 4}" rx="9" ry="4.5" transform="rotate(25 ${X + 6} ${top - 4})" fill="#2BB56A"/>`);
  if (pet.hat === 'crown') parts.push(`<path d="M${X - H * 0.47} ${top + H * 0.19} l-${H * 0.06} -${H * 0.5} l${H * 0.28} ${H * 0.22} l${H * 0.25} -${H * 0.34} l${H * 0.25} ${H * 0.34} l${H * 0.28} -${H * 0.22} l-${H * 0.06} ${H * 0.5} Z" fill="#FFC83D"/>`);
  if (pet.hat === 'halo') parts.push(`<ellipse cx="${X}" cy="${top - 7}" rx="15" ry="4.5" fill="none" stroke="#FFC83D" stroke-width="2.5"/>`);
  if (pet.hat === 'cap') parts.push(`<path d="M${X - H * 0.62} ${top + H * 0.42} a${H * 0.62} ${H * 0.5} 0 0 1 ${H * 1.24} 0 Z" fill="#4FD1FF"/><rect x="${X + H * 0.05}" y="${top + H * 0.32}" width="${H * 0.82}" height="${H * 0.15}" rx="${H * 0.075}" fill="#2AA6D6"/>`);
  if (pet.hat === 'party') parts.push(`<path d="M${X - H * 0.38} ${top + H * 0.3} L${X} ${top - H * 0.95} L${X + H * 0.38} ${top + H * 0.3} Z" fill="#FF8FC8"/><circle cx="${X - H * 0.1}" cy="${top - H * 0.15}" r="${H * 0.05}" fill="#F4F4F6"/><circle cx="${X + H * 0.12}" cy="${top + H * 0.05}" r="${H * 0.05}" fill="#FFC83D"/><circle cx="${X}" cy="${top - H * 0.98}" r="${H * 0.1}" fill="#FFC83D"/>`);
  if (pet.hat === 'flower') {
    const fx = X - H * 0.5;
    const fy = top + H * 0.15;
    parts.push([0, 72, 144, 216, 288].map((a) => `<circle cx="${(fx + Math.cos((a * Math.PI) / 180) * H * 0.15).toFixed(1)}" cy="${(fy + Math.sin((a * Math.PI) / 180) * H * 0.15).toFixed(1)}" r="${H * 0.1}" fill="#FF8FC8"/>`).join('') + `<circle cx="${fx}" cy="${fy}" r="${H * 0.08}" fill="#FFC83D"/>`);
  }
  if (pet.hat === 'headphones') parts.push(`<path d="M${X - H * 0.98} ${top + H * 0.95} A${H * 0.98} ${H * 0.98} 0 0 1 ${X + H * 0.98} ${top + H * 0.95}" fill="none" stroke="#4F5DF0" stroke-width="3" stroke-linecap="round"/><circle cx="${X - H * 0.98}" cy="${top + H * 0.98}" r="${H * 0.2}" fill="#98A4FF"/><circle cx="${X + H * 0.98}" cy="${top + H * 0.98}" r="${H * 0.2}" fill="#98A4FF"/>`);
  if (pet.hat === 'wizard') parts.push(`<path d="M${X - H * 0.5} ${top + H * 0.3} L${X + H * 0.1} ${top - H * 1.35} L${X + H * 0.5} ${top + H * 0.3} Z" fill="#7C86FF"/><ellipse cx="${X}" cy="${top + H * 0.3}" rx="${H * 0.82}" ry="${H * 0.16}" fill="#5A64D8"/>${star(X + H * 0.05, top - H * 0.45, H * 0.14, '#FFC83D')}`);

  // ----- objeto en la mano
  if (st) {
    const hx = X + R * 0.98;
    const hy = cy + R * 0.42;
    if (pet.held === 'flower') front.push(`<path d="M${hx} ${hy} q${R * 0.1} -${R * 0.4} 0 -${R * 0.75}" stroke="#2BB56A" stroke-width="2" fill="none"/>` + [0, 72, 144, 216, 288].map((a) => `<circle cx="${(hx + Math.cos((a * Math.PI) / 180) * R * 0.16).toFixed(1)}" cy="${(hy - R * 0.85 + Math.sin((a * Math.PI) / 180) * R * 0.16).toFixed(1)}" r="${R * 0.11}" fill="#FF8FC8"/>`).join('') + `<circle cx="${hx}" cy="${hy - R * 0.85}" r="${R * 0.09}" fill="#FFC83D"/>`);
    if (pet.held === 'balloon') front.push(`<path d="M${hx} ${hy} q${R * 0.25} -${R * 0.5} ${R * 0.1} -${R * 1.0}" stroke="#C9CCD6" stroke-width="1.2" fill="none"/><ellipse cx="${hx + R * 0.12}" cy="${hy - R * 1.2}" rx="${R * 0.3}" ry="${R * 0.38}" fill="#FF6FA8"/><circle cx="${hx + R * 0.04}" cy="${hy - R * 1.3}" r="${R * 0.07}" fill="#fff" opacity=".6"/>`);
    if (pet.held === 'icecream') front.push(`<path d="M${hx - R * 0.17} ${hy - R * 0.5} L${hx} ${hy + R * 0.2} L${hx + R * 0.17} ${hy - R * 0.5} Z" fill="#D9A066"/><circle cx="${hx}" cy="${hy - R * 0.58}" r="${R * 0.2}" fill="#FF8FC8"/><circle cx="${hx}" cy="${hy - R * 0.85}" r="${R * 0.17}" fill="#F4F4F6"/>`);
    if (pet.held === 'wand') front.push(`<path d="M${hx} ${hy} L${hx + R * 0.35} ${hy - R * 0.9}" stroke="#C9CCD6" stroke-width="2.5" stroke-linecap="round"/>${star(hx + R * 0.38, hy - R * 1.0, R * 0.22, '#FFC83D')}`);
    if (pet.held === 'trophy') front.push(`<path d="M${hx - R * 0.2} ${hy - R * 0.6} h${R * 0.4} v${R * 0.18} a${R * 0.2} ${R * 0.2} 0 0 1 -${R * 0.4} 0 Z" fill="#FFC83D"/><rect x="${hx - R * 0.03}" y="${hy - R * 0.28}" width="${R * 0.06}" height="${R * 0.2}" fill="#E5A92B"/><rect x="${hx - R * 0.14}" y="${hy - R * 0.1}" width="${R * 0.28}" height="${R * 0.08}" rx="${R * 0.03}" fill="#E5A92B"/>`);
  }

  const svg = h('span', { class: 'pet', style: { width: `${size}px`, height: `${size}px` }, 'aria-hidden': 'true' });
  svg.innerHTML = `<svg viewBox="0 0 100 100" width="${size}" height="${size}" focusable="false">${defs}${back.join('')}${parts.join('')}${front.join('')}</svg>`;
  return svg;
}

const FX = {
  heart: [0, 1, 2, 3].map((i) => `<i class="fx fx-heart" style="--x:${[-18, 10, -4, 22][i]}px;--d:${i * 0.18}s"><svg viewBox="0 0 24 24" width="14" height="14"><path d="M12 21s-7-4.6-9.2-9.3C1.2 8.2 3.2 5 6.4 5c1.9 0 3.4 1 4.4 2.5h2.4C14.2 6 15.7 5 17.6 5c3.2 0 5.2 3.2 3.6 6.7C19 16.4 12 21 12 21Z" fill="#FF4F8B"/></svg></i>`).join(''),
  sparkle: [0, 1, 2, 3, 4].map((i) => `<i class="fx fx-spark" style="--x:${[-26, 22, -10, 30, 0][i]}px;--y:${[-20, -26, -34, 0, -40][i]}px;--d:${i * 0.12}s"><svg viewBox="0 0 24 24" width="12" height="12"><path d="M12 1l2.6 8.4L23 12l-8.4 2.6L12 23l-2.6-8.4L1 12l8.4-2.6Z" fill="#FFC83D"/></svg></i>`).join(''),
};

/** Hace que la mascota haga una acción (saludar, saltar, bailar…). */
export function playAction(el, action) {
  if (!el) return;
  clearTimeout(el._act);
  el.querySelectorAll('.fx').forEach((n) => n.remove());
  for (const cls of [...el.classList]) if (cls.startsWith('act-')) el.classList.remove(cls);
  void el.offsetWidth; // reinicia la animación
  el.classList.add(`act-${action}`);
  if (FX[action]) el.insertAdjacentHTML('beforeend', FX[action]);
  el._act = setTimeout(() => {
    el.classList.remove(`act-${action}`);
    el.querySelectorAll('.fx').forEach((n) => n.remove());
  }, 1900);
}

const SLOTS = [
  ['hat', 'Sombrero'],
  ['face', 'Cara'],
  ['neck', 'Cuello'],
  ['back', 'Espalda'],
  ['held', 'En la mano'],
];
const MOODS = {
  egg: 'Escribíos los dos el mismo día y nacerá.',
  happy: 'Hoy os habéis escrito y está feliz.',
  waiting: 'Escribíos hoy los dos para que siga contenta.',
  sleepy: 'Está dormida: escribíos hoy y despertará.',
};

const needText = (need) => (need.level ? `Nivel ${need.level}` : need.streak ? `${need.streak} días` : '');

/** Ver, jugar y vestir a la mascota: ella arriba, siempre a la vista, y debajo una pestaña por cada cosa. */
export function openPetPanel(root, username, pet, onChange, onAction) {
  const base = `/api/chats/${encodeURIComponent(username)}/pet`;
  let current = pet;
  let tab = 'play';
  const preview = h('div', { class: 'pet-big' });
  const stats = h('div', { class: 'pet-stats' });
  const mood = h('p', { class: 'pet-mood' });
  const road = h('div', { class: 'bond-road' });
  const tabs = h('div', { class: 'feed-tabs pet-tabs', role: 'tablist', 'aria-label': 'Mascota' });
  const grid = h('div', { class: 'pet-grid' });
  const name = h('input', { class: 'pet-name', maxlength: '16', 'aria-label': 'Nombre de la mascota', autocomplete: 'off', enterkeyhint: 'done', value: current.name });

  async function save(change) {
    try {
      ({ pet: current } = await api('PUT', base, change));
      paint();
      onChange(current);
    } catch (err) {
      toast(err.message, true);
      name.value = current.name;
    }
  }
  async function act(action) {
    playAction(preview.querySelector('.pet'), action);
    onAction?.(action);
    try { await api('POST', `${base}/act`, { action }); } catch (err) { toast(err.message, true); }
  }
  const lockedNote = (it) => toast(it.need.level ? `Hablad más: se abre en el nivel ${it.need.level}` : `Se abre al escribiros ${it.need.streak} días seguidos`);
  const tile = (it, on, art, run) => h('button', { class: `pet-tile${it.unlocked ? '' : ' locked'}`, type: 'button', 'aria-pressed': on == null ? null : String(on), 'aria-label': it.unlocked ? it.label : `${it.label}, bloqueado`, onClick: () => (it.unlocked ? run() : lockedNote(it)) }, art, h('span', null, it.label), !it.unlocked && h('small', null, icon('lock', 12), needText(it.need)));

  function paint() {
    const { link } = current;
    const stat = (n, label) => h('div', null, h('b', null, String(n)), h('span', null, label));
    preview.replaceChildren(petSvg(current, link.tier, 150));
    stats.replaceChildren(stat(link.level, 'nivel'), stat(link.streak, link.streak === 1 ? 'día seguido' : 'días seguidos'), stat(link.best, 'récord'));
    mood.textContent = current.stage === 'egg' ? MOODS.egg : `${STAGE_TEXT[current.stage]} ${MOODS[current.mood]}`;
    // 2-ene, tarde: el camino de vuestro color, los seis tonos en fila: los que ya pasasteis, el de ahora y los que
    // vendrán. Cambia solo con el tiempo desde el primer mensaje, así que no hay nada que perder.
    const next = TIER_DAYS[link.tier + 1];
    const left = next != null ? Math.max(1, next - (link.days ?? 0)) : 0;
    road.replaceChildren(
      h('div', { class: 'br-dots', 'aria-hidden': 'true' }, ...TIERS.map((_, i) => h('i', { 'data-bond': i, class: i < link.tier ? 'past' : i === link.tier ? 'now' : 'later' }))),
      h('p', { class: 'br-text' }, `${TIERS[link.tier].name}${link.tier > 0 ? ' hablando' : ''}: vuestro color es ${TIERS[link.tier].hue}. `, next != null ? `En ${left} ${left === 1 ? 'día' : 'días'}, ${TIERS[link.tier + 1].hue}.` : 'Es el último color.'));
    tabs.replaceChildren(...[['play', 'Jugar'], ...SLOTS].map(([id, label]) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(tab === id), onClick: (e) => { tab = id; const at = tabs.scrollLeft; paint(); tabs.scrollLeft = at; [...tabs.children].find((b) => b.getAttribute('aria-selected') === 'true')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); e.preventDefault(); } }, label)));
    grid.replaceChildren(...(tab === 'play'
      ? current.actions.map((ac) => tile(ac, null, h('span', { class: 'pet-tile-art' }, petSvg(current, link.tier, 72)), () => act(ac.id)))
      : current.items[tab].map((it) => tile(it, current[tab] === it.id, h('span', { class: 'pet-tile-art' }, petSvg({ ...current, [tab]: it.id }, link.tier, 72)), () => save({ [tab]: it.id })))));
  }
  name.addEventListener('keydown', (e) => { if (e.key === 'Enter') name.blur(); });
  name.addEventListener('change', () => { if (name.value.trim() && name.value.trim() !== current.name) save({ name: name.value.trim() }); else name.value = current.name; });
  paint();
  return openSheet(root, 'Vuestra mascota', h('div', { class: 'pet-panel' }, h('div', { class: 'pet-top' }, preview, name, mood, stats, road), tabs, grid));
}

/** La racha de un chat: llama en el color del vínculo y los días; gris si hoy todavía no habéis escrito las dos.
 *  2-ene: sin el reloj de arena de «se acaba pronto»: el proyecto prohíbe las rachas que castigan y los contadores
 *  de culpa (esquema-de-diseno.md); la racha informa, no presiona. La usan la lista de chats y la cabecera. */
export function streakChip(link) {
  // 2-ene: una «racha» de un día no es racha, y con ella salía una llama en casi todos los chats. La llama aparece a
  // partir del tercer día seguido, cuando ya dice algo; los días siguen contándose desde el primero.
  if (!(link?.streak >= 3)) return null;
  const days = `${link.streak} ${link.streak === 1 ? 'día' : 'días'}`;
  return h('span', {
    class: `streak${link.todayBoth ? '' : ' waiting'}`,
    style: { '--tier': (TIERS[link.tier] ?? TIERS[0]).color },
    title: link.todayBoth ? `Racha de ${days}` : `Racha de ${days}; hoy todavía no habéis escrito las dos`,
    'aria-label': link.todayBoth ? `Racha de ${days}` : `Racha de ${days}, hoy todavía no`,
  }, icon('flame', 15), String(link.streak));
}
