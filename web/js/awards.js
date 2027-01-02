// Logros del perfil: insignias con cuatro grados que se ganan solas. Las cuentas y los grados, en server/awards.ts.
import { api, bus } from './core.js';
import { h, icon, toast } from './dom.js';
import { optSwitch, optGroup } from './options.js';
import { openSheet } from './sheet.js';

const TIERS = ['', 'Plata', 'Oro', 'Platino', 'Diamante'];
/** Qué se dibuja y cómo se cuenta cada uno. */
const INFO = {
  creator: { ic: 'image', name: 'Publicaciones', what: 'Publicaciones que has compartido', unit: ['publicación', 'publicaciones'] },
  loved: { ic: 'heart', name: 'Me gusta', what: 'Me gusta que han recibido tus publicaciones', unit: ['me gusta', 'me gusta'] },
  talker: { ic: 'chat', name: 'Mensajes', what: 'Mensajes que has enviado en chats y grupos', unit: ['mensaje', 'mensajes'] },
  caller: { ic: 'phone', name: 'Llamadas', what: 'Minutos en llamadas y videollamadas', unit: ['minuto', 'minutos'], more: ' hablando' },
  friends: { ic: 'group', name: 'Amigos', what: 'Personas que sigues y que te siguen', unit: ['amigo', 'amigos'] },
  opinion: { ic: 'thread', name: 'Comentarios', what: 'Comentarios en publicaciones de otras personas', unit: ['comentario', 'comentarios'] },
  plans: { ic: 'calendar', name: 'Planes', what: 'Eventos de tus grupos a los que has ido', unit: ['evento', 'eventos'] },
  veteran: { ic: 'hourglass', name: 'Tiempo en Shuji', what: 'Tiempo que llevas en Shuji', unit: ['día', 'días'], more: ' en Shuji' },
};
const num = (n) => n.toLocaleString('es-ES');
const amount = (id, n) => `${num(n)} ${INFO[id].unit[n === 1 ? 0 : 1]}`;

// Hexágono con las esquinas redondeadas, en una caja de 100 × 110.
const HEX = 'M44 4.5a12 12 0 0 1 12 0l33 19a12 12 0 0 1 6 10.4v42.2a12 12 0 0 1-6 10.4l-33 19a12 12 0 0 1-12 0l-33-19A12 12 0 0 1 5 76.100V33.900a12 12 0 0 1 6-10.400z';
let uid = 0;
/** La insignia: aro de metal, cara hundida con el dibujo y, abajo, un diamante por grado. `tier` 0: por conseguir. */
export function awardBadge(id, tier, size = 72) {
  // 2-ene: en pequeño (junto al nombre, en Actividad, en los grados) la chapa de metal hexagonal con brillos parecía
  // de otra época y, al lado de las fotos redondas, rompía la fila. Ahora es un círculo plano con el icono y un aro
  // fino en el color del grado (plata, oro, platino, diamante); la medalla grande se queda en Logros.
  if (size <= 44) return h('span', { class: `awp t${tier}`, style: { '--s': `${size}px` }, 'aria-hidden': 'true' }, icon(INFO[id].ic, Math.round(size * 0.5)));
  const n = ++uid;
  // Hasta 44 px (junto al nombre, en Actividad, en la lista de grados) va como chapa de metal entera: con la cara oscura se veía como una mancha.
  const wrap = h('span', { class: `aw t${tier}${size <= 44 ? ' pin' : ''}`, style: { '--s': `${size}px` }, 'aria-hidden': 'true' });
  const pips = Array.from({ length: tier }, (_, i) => `<path d="M${50 + (i - (tier - 1) / 2) * 13} 81.500l4.600 5.500-4.600 5.500-4.600-5.500z"/>`).join('');
  const small = size < 40;
  wrap.innerHTML = `<svg viewBox="0 0 100 110"><defs>
    <linearGradient id="awr${n}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" class="r1"/><stop offset=".38" class="r2"/><stop offset=".55" class="r3"/><stop offset="1" class="r4"/></linearGradient>
    <linearGradient id="awf${n}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="f1"/><stop offset="1" class="f2"/></linearGradient>
    <clipPath id="awc${n}"><path d="${HEX}"/></clipPath></defs>
    <path d="${HEX}" fill="url(#awr${n})"/>
    <path d="${HEX}" fill="url(#awf${n})" transform="translate(50 55) scale(${small ? '.86' : '.84'}) translate(-50 -55)"/>
    ${tier ? `<g clip-path="url(#awc${n})"><path class="glint" d="M-10 0h34L-6 110h-34z"/></g>` : ''}
    ${tier && !small ? `<g class="pips">${pips}</g>` : ''}</svg>`;
  const ic = icon(INFO[id].ic, Math.round(size * (small ? 0.5 : 0.42)));
  if (!small && tier) ic.style.marginTop = `${-size * 0.12}px`;
  wrap.append(ic);
  return wrap;
}

/** Cuánta gente lo tiene. Con poca gente un porcentaje no dice nada: se dice cuántas personas. */
const rarity = (share, owners, people) => (people < 50 ? (owners === 1 ? 'Solo una persona lo tiene' : `Lo tienen ${owners} personas`) : share < 0.01 ? 'Lo tiene menos del 1 %' : `Lo tiene el ${Math.round(share * 100)} %`);

function openAward(root, d, x, user, self, again) {
  const info = INFO[x.id];
  const left = self && x.next != null ? x.next - x.value : 0;
  const pinned = () => d.pins.includes(x.id);
  const close = openSheet(root, info.name, h('div', { class: 'aw-page' },
    h('div', { class: `aw-hero t${x.tier}` }, awardBadge(x.id, x.tier, 148)),
    h('p', { class: `aw-tier t${x.tier}` }, x.tier ? TIERS[x.tier] : 'Por conseguir'),
    h('p', { class: 'aw-what' }, self ? info.what : info.what.replace(/que has/g, 'que ha').replace('tus publicaciones', 'sus publicaciones').replace('que sigues y que te siguen', 'que sigue y que le siguen').replace('que llevas', 'que lleva').replace('tus grupos', 'sus grupos')),
    x.tier > 0 && h('p', { class: 'aw-rare' }, rarity(x.share, x.owners, d.people)),
    self && h('div', { class: 'aw-goal' }, h('div', { class: 'aw-bar' }, h('i', { class: `t${Math.min(4, x.tier + 1)}`, style: { width: `${x.next ? Math.min(100, (x.value / x.next) * 100) : 100}%` } })),
      h('p', null, x.next ? `${x.value} de ${amount(x.id, x.next)}. Te falta${left === 1 ? '' : 'n'} ${num(left)} para ${TIERS[x.tier + 1]}.` : `${amount(x.id, x.value)}. Tienes el grado más alto.`)),
    h('ol', { class: 'aw-steps' }, ...x.steps.map((s, i) => h('li', { class: x.tier > i ? 'got' : '' }, awardBadge(x.id, x.tier > i ? i + 1 : 0, 36), h('b', null, TIERS[i + 1]), h('span', null, amount(x.id, s)), x.tier > i && icon('check', 20)))),
    self && x.tier > 0 && optGroup(optSwitch({ label: 'Enseñar en mi perfil', sub: 'Hasta tres, junto a tu nombre.', get: pinned, set: async (on) => {
      const pins = on ? [...d.pins.slice(0, 2), x.id] : d.pins.filter((p) => p !== x.id);
      if (on && d.pins.length >= 3) toast(`Sustituye a «${INFO[d.pins[2]].name}»`);
      try { d.pins = (await api('PUT', '/api/me/award-pins', { pins })).pins; again(); } catch (err) { toast(err.message, true); }
    } }))));
  return close;
}

/** La pestaña de logros: racha, lo conseguido y, en el perfil propio, lo que falta. */
export function awardsBoard(root, d, user, self, again) {
  if (d.hidden) return null;
  const got = d.items.filter((x) => x.tier);
  if (!self && !got.length && !(d.streak?.best > 1)) return null;
  const card = (x) => {
    const pct = self && x.next ? Math.min(100, Math.round((x.value / x.next) * 100)) : 100;
    return h('button', { class: `aw-item${x.tier ? ' got' : ''}`, type: 'button', 'aria-label': `${INFO[x.id].name}, ${TIERS[x.tier] || 'por conseguir'}`, onClick: () => openAward(root, d, x, user, self, again) },
      awardBadge(x.id, x.tier, 76), h('b', null, INFO[x.id].name), h('small', { class: `t${x.tier}` }, x.tier ? TIERS[x.tier] : `${num(x.value)} de ${num(x.next)}`),
      self && x.next != null && h('span', { class: 'aw-bar' }, h('i', { class: `t${x.tier + 1}`, style: { width: `${pct}%` } })));
  };
  const sorted = [...got].sort((a, b) => b.tier - a.tier || a.share - b.share);
  const todo = self ? d.items.filter((x) => !x.tier).sort((a, b) => b.value / b.next - a.value / a.next) : [];
  const st = d.streak;
  return h('div', { class: 'aw-board' },
    st?.best > 1 && h('div', { class: `aw-streak${st.now > 1 ? ' on' : ''}` }, h('span', { class: 'aw-flame' }, icon('flame', 26)), h('div', null, h('b', null, st.now > 1 ? `Racha de ${st.now} días` : `Mejor racha: ${st.best} días`), h('small', null, st.now > 1 ? (st.best > st.now ? `La mejor fue de ${st.best} días` : 'Es la mejor hasta ahora') : 'Días seguidos hablando con alguien'))),
    h('div', { class: 'aw-grid' }, ...sorted.map(card), ...todo.map(card)));
}

/** Junto al nombre: hasta tres insignias elegidas. Al tocarlas se abre la primera. */
export function awardStrip(root, d, user, self, again) {
  const shown = (d?.pins ?? []).map((id) => d.items.find((x) => x.id === id)).filter((x) => x?.tier);
  if (!shown.length) return null;
  return h('span', { class: 'aw-strip' }, ...shown.map((x) => h('button', { type: 'button', 'aria-label': `Logro ${INFO[x.id].name}, ${TIERS[x.tier]}`, title: `${INFO[x.id].name}, ${TIERS[x.tier]}`, onClick: () => openAward(root, d, x, user, self, again) }, awardBadge(x.id, x.tier, 26))));
}

/** Lo que se ha conseguido, tal cual: «50 mensajes», «3 amigos». Los avisos antiguos no traen la cantidad. */
const feat = ({ award, n }) => (n && INFO[award] ? `${amount(award, n)}${INFO[award].more ?? ''}` : INFO[award]?.name ?? '');
export const awardText = (a) => `Nuevo logro de ${TIERS[a.tier].toLowerCase()}: ${feat(a)}`;

/** Al ganar un grado: la insignia aparece un momento encima de todo, estés donde estés. */
export function startAwardAlerts() {
  bus.on('award', ({ award, tier, n }) => {
    if (!INFO[award] || document.querySelector('.call, .sview')) return;
    const el = h('a', { class: `aw-won t${tier}`, href: '#/perfil/logros', role: 'status', onClick: () => el.remove() }, awardBadge(award, tier, 56), h('span', null, h('small', null, `Nuevo logro de ${TIERS[tier].toLowerCase()}`), h('b', null, feat({ award, n }))));
    document.getElementById('app').append(el);
    setTimeout(() => el.classList.add('out'), 5200);
    setTimeout(() => el.remove(), 5600);
  });
}
export const loadAwards = (user) => api('GET', `/api/users/${encodeURIComponent(user.username)}/awards`);
