// Animaciones de celebración estilo Discord: subida de nivel, entrar a un grupo y salir de él.
// En los grupos, quien los crea elige el estilo de cada una (confeti, globos, fuegos artificiales, aurora, portal…).
// Todo se dibuja con elementos y animaciones propias; los textos entran siempre como texto (nunca como HTML).
import { h } from './dom.js';

const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
let current = null;

function mix(hex, amount) {
  // amount > 0 aclara hacia blanco, < 0 oscurece
  const n = parseInt(hex.slice(1), 16);
  const ch = (v) => Math.round(Math.min(255, Math.max(0, amount >= 0 ? v + (255 - v) * amount : v * (1 + amount))));
  return `rgb(${ch((n >> 16) & 255)}, ${ch((n >> 8) & 255)}, ${ch(n & 255)})`;
}

function mount(cls, color, children, ms) {
  current?.close(true);
  const layer = h('div', { class: `fx-layer ${cls}`, style: { '--c': color, '--c-light': mix(color, 0.45), '--c-dark': mix(color, -0.4) }, role: 'status', 'aria-live': 'polite' }, children);
  const timers = [];
  const close = (now = false) => {
    if (!layer.isConnected) return;
    timers.forEach(clearTimeout);
    if (current?.layer === layer) current = null;
    if (now) return layer.remove();
    layer.classList.add('out');
    setTimeout(() => layer.remove(), 380);
  };
  layer.addEventListener('click', () => close());
  document.body.append(layer);
  timers.push(setTimeout(close, reduced() ? Math.min(ms, 2400) : ms));
  current = { layer, close };
  return layer;
}

const rand = (a, b) => a + Math.random() * (b - a);
const STAR = 'polygon(50% 0, 62% 38%, 100% 50%, 62% 62%, 50% 100%, 38% 62%, 0 50%, 38% 38%)';

/** Explosión de partículas desde un punto (puntos, confeti y destellos). */
function burst(layer, { x, y, count = 36, colors, power = 160, gravity = 90, life = [900, 1500] }) {
  if (reduced()) return;
  for (let i = 0; i < count; i++) {
    const shape = i % 5 === 0 ? 'star' : i % 3 === 0 ? 'bar' : 'dot';
    const size = shape === 'star' ? rand(10, 18) : shape === 'bar' ? rand(6, 10) : rand(4, 8);
    const p = h('i', { class: `fx-p ${shape}`, style: { left: `${x}px`, top: `${y}px`, width: `${size}px`, height: shape === 'bar' ? `${size * 0.45}px` : `${size}px`, background: colors[i % colors.length], ...(shape === 'star' ? { 'clip-path': STAR } : {}) } });
    layer.append(p);
    const angle = rand(0, Math.PI * 2);
    const dist = rand(power * 0.45, power);
    const dx = Math.cos(angle) * dist;
    const dy = Math.sin(angle) * dist;
    const spin = rand(-360, 360);
    const dur = rand(life[0], life[1]);
    p.animate(
      [
        { transform: 'translate(-50%, -50%) scale(0.2) rotate(0deg)', opacity: 0 },
        { transform: `translate(calc(-50% + ${dx * 0.7}px), calc(-50% + ${dy * 0.7}px)) scale(1) rotate(${spin * 0.5}deg)`, opacity: 1, offset: 0.35 },
        { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy + gravity}px)) scale(0.4) rotate(${spin}deg)`, opacity: 0 },
      ],
      { duration: dur, easing: 'cubic-bezier(.16,.8,.3,1)', fill: 'forwards' },
    ).onfinish = () => p.remove();
  }
}

/** Lluvia de confeti que cae desde arriba. */
function rain(layer, colors, count = 70) {
  if (reduced()) return;
  const w = window.innerWidth;
  const hgt = window.innerHeight;
  for (let i = 0; i < count; i++) {
    const size = rand(6, 11);
    const bar = i % 2 === 0;
    const x0 = rand(0, w);
    const sway = rand(-60, 60);
    const p = h('i', { class: 'fx-p', style: { left: `${x0}px`, top: '-20px', width: `${size}px`, height: `${bar ? size * 0.5 : size}px`, background: colors[i % colors.length], 'border-radius': bar ? '2px' : '50%' } });
    layer.append(p);
    const dur = rand(1800, 3000);
    p.animate(
      [
        { transform: 'translate(0, 0) rotate(0deg)', opacity: 1 },
        { transform: `translate(${sway}px, ${hgt * 0.5}px) rotate(${rand(120, 360)}deg)`, opacity: 1, offset: 0.6 },
        { transform: `translate(${-sway * 0.6}px, ${hgt + 40}px) rotate(${rand(360, 720)}deg)`, opacity: 0 },
      ],
      { duration: dur, delay: rand(0, 700), easing: 'cubic-bezier(.3,.1,.6,1)', fill: 'both' },
    ).onfinish = () => p.remove();
  }
}

function countUp(el, from, to, ms) {
  if (reduced() || from >= to) return void (el.textContent = String(to));
  const start = performance.now();
  const tick = (now) => {
    const t = Math.min(1, (now - start) / ms);
    el.textContent = String(Math.round(from + (to - from) * (1 - (1 - t) ** 3)));
    if (t < 1 && el.isConnected) requestAnimationFrame(tick);
  };
  el.textContent = String(from);
  requestAnimationFrame(tick);
}


/** Fuegos artificiales: varias explosiones en distintos puntos de la mitad de arriba. */
function fireworks(layer, colors, shots = 6) {
  if (reduced()) return;
  const w = window.innerWidth;
  const hgt = window.innerHeight;
  for (let i = 0; i < shots; i++) {
    setTimeout(() => {
      if (!layer.isConnected) return;
      const x = rand(0.15, 0.85) * w;
      const y = rand(0.14, 0.5) * hgt;
      const tone = [colors[i % colors.length], mix(colors[i % colors.length], 0.55), '#FFFFFF'];
      burst(layer, { x, y, count: 34, colors: tone, power: Math.min(150, w * 0.4), gravity: 70, life: [900, 1500] });
    }, 250 + i * 430);
  }
}

/** Aurora: dos cortinas de luz que se mecen. */
function auroraScene(layer) {
  layer.prepend(h('div', { class: 'fx-auroraband' }), h('div', { class: 'fx-auroraband b2' }));
}

/** Anillo de "portal" que se abre (entra alguien) o se cierra (sale alguien), con un giro de luz. */
function portalScene(layer, { color, closing = false }) {
  layer.prepend(h('div', { class: `fx-portal${closing ? ' closing' : ''}` }, h('i', { class: 'ring r1' }), h('i', { class: 'ring r2' }), h('i', { class: 'ring r3' }), h('i', { class: 'core' })));
}

/** Como `rain()` pero con emoji/símbolos de verdad en vez de rectángulos de color — hojas, murciélagos,
    estrellas, globos… Con `rise: true` flotan hacia arriba en vez de caer (p. ej. globos). */
function glyphRain(layer, { glyphs, count = 26, rise = false, sway = 70, size = [20, 32], dur = [2200, 3600] }) {
  if (reduced()) return;
  const w = window.innerWidth;
  const hgt = window.innerHeight;
  for (let i = 0; i < count; i++) {
    const s = rand(size[0], size[1]);
    const x0 = rand(0, w);
    const y0 = rise ? hgt + 30 : -30;
    const drift = rand(-sway, sway);
    const p = h('i', { class: 'fx-p glyph', style: { left: `${x0}px`, top: `${y0}px`, 'font-size': `${s}px` } }, glyphs[i % glyphs.length]);
    layer.append(p);
    const travel = rise ? -(hgt + 60) : hgt + 60;
    const d = rand(dur[0], dur[1]);
    p.animate(
      [
        { transform: 'translate(0, 0) rotate(0deg)', opacity: 0 },
        { transform: `translate(${drift * 0.5}px, ${travel * 0.3}px) rotate(${rand(-40, 40)}deg)`, opacity: 1, offset: 0.12 },
        { transform: `translate(${drift}px, ${travel}px) rotate(${rand(-200, 200)}deg)`, opacity: rise ? 1 : 0.9, offset: 0.85 },
        { transform: `translate(${drift * 1.1}px, ${travel * 1.08}px) rotate(${rand(-220, 220)}deg)`, opacity: 0 },
      ],
      { duration: d, delay: rand(0, 650), easing: 'cubic-bezier(.3,.1,.5,1)', fill: 'both' },
    ).onfinish = () => p.remove();
  }
}

/** Como `burst()` pero lanzando emoji/símbolos de verdad (corazones, murciélagos…) desde un punto. */
function glyphBurst(layer, { x, y, glyphs, count = 26, power = 150, gravity = 60, life = [900, 1500], size = [16, 26] }) {
  if (reduced()) return;
  for (let i = 0; i < count; i++) {
    const s = rand(size[0], size[1]);
    const p = h('i', { class: 'fx-p glyph', style: { left: `${x}px`, top: `${y}px`, 'font-size': `${s}px` } }, glyphs[i % glyphs.length]);
    layer.append(p);
    const angle = rand(0, Math.PI * 2);
    const dist = rand(power * 0.45, power);
    const dx = Math.cos(angle) * dist;
    const dy = Math.sin(angle) * dist;
    const spin = rand(-200, 200);
    const dur = rand(life[0], life[1]);
    p.animate(
      [
        { transform: 'translate(-50%, -50%) scale(0.3) rotate(0deg)', opacity: 0 },
        { transform: `translate(calc(-50% + ${dx * 0.7}px), calc(-50% + ${dy * 0.7}px)) scale(1) rotate(${spin * 0.5}deg)`, opacity: 1, offset: 0.35 },
        { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy + gravity}px)) scale(0.5) rotate(${spin}deg)`, opacity: 0 },
      ],
      { duration: dur, easing: 'cubic-bezier(.16,.8,.3,1)', fill: 'forwards' },
    ).onfinish = () => p.remove();
  }
}

/** "Subiste de nivel": medalla con anillos de energía, partículas y número que sube. */
export function levelUpFx({ title, subtitle = '', level, color = '#4F5DF0', label = 'Nivel', style = 'medal' }) {
  if (style === 'none') return null;
  const num = h('b', { class: 'n' }, String(level));
  const layer = mount(
    'fx-level',
    color,
    [
      h('div', { class: 'fx-glow' }),
      h('div', { class: 'fx-ring r1' }),
      h('div', { class: 'fx-ring r2' }),
      h('div', { class: 'fx-ring r3' }),
      h('div', { class: 'fx-medal' }, h('div', { class: 'fx-medal-ring' }), h('div', { class: 'fx-medal-core' }, h('span', { class: 'k' }, label), num), h('div', { class: 'fx-shine' })),
      h('div', { class: 'fx-text' }, h('h2', null, title), subtitle && h('p', null, subtitle)),
    ],
    3600,
  );
  const x = window.innerWidth / 2;
  const y = window.innerHeight / 2 - 40;
  setTimeout(() => burst(layer, { x, y, count: 44, colors: [color, mix(color, 0.5), '#FFFFFF', mix(color, -0.2)], power: Math.min(220, window.innerWidth * 0.5) }), 280);
  setTimeout(() => burst(layer, { x, y, count: 22, colors: ['#FFFFFF', mix(color, 0.6)], power: 110, gravity: 30, life: [700, 1100] }), 620);
  countUp(num, Math.max(1, level - 1), level, 650);
  if (style === 'fireworks') fireworks(layer, [color, '#FFC83D', '#FF6FA8', '#4FD1FF'], 7);
  if (style === 'aurora') auroraScene(layer);
  return layer;
}

/** Tarjeta con confeti para avisos puntuales (Premium activado, regalo enviado). */
export function joinFx({ name, icon = '💬', color = '#4F5DF0', eyebrow = '', text = '' }) {
  const layer = mount(
    'fx-join',
    color,
    [
      h('div', { class: 'fx-glow soft' }),
      h('div', { class: 'fx-card' }, h('div', { class: 'fx-badge' }, h('i', { class: 'wave w1' }), h('i', { class: 'wave w2' }), h('span', { class: 'ic' }, icon)), h('small', null, eyebrow), h('h2', null, name), h('p', null, text)),
    ],
    3400,
  );
  rain(layer, [color, mix(color, 0.5), '#FFFFFF', mix(color, -0.25), '#FFD166']);
  return layer;
}

/** "Nueva insignia": medalla con rayos giratorios, el símbolo grande y destellos (como un logro de Discord). */
export function badgeFx({ name, emoji, color = '#4F5DF0', eyebrow = 'Nueva insignia', text = '' }) {
  const layer = mount(
    'fx-badgeaward',
    color,
    [
      h('div', { class: 'fx-glow' }),
      h('div', { class: 'fx-rays' }),
      h('div', { class: 'fx-ring r1' }),
      h('div', { class: 'fx-ring r2' }),
      h('div', { class: 'fx-medal' }, h('div', { class: 'fx-medal-ring' }), h('div', { class: 'fx-medal-core' }, h('span', { class: 'sym' }, emoji)), h('div', { class: 'fx-shine' })),
      h('div', { class: 'fx-text' }, h('small', { class: 'eyebrow' }, eyebrow), h('h2', null, name), text && h('p', null, text)),
    ],
    3800,
  );
  const x = window.innerWidth / 2;
  const y = window.innerHeight / 2 - 40;
  setTimeout(() => burst(layer, { x, y, count: 40, colors: [color, mix(color, 0.5), '#FFFFFF', '#FFD166'], power: Math.min(230, window.innerWidth * 0.5) }), 300);
  setTimeout(() => burst(layer, { x, y, count: 18, colors: ['#FFFFFF', mix(color, 0.6)], power: 100, gravity: 20, life: [700, 1000] }), 700);
  return layer;
}

/** Mejora de la comunidad: una gema sube y se rompe en luz; si sube de nivel, también lo dice. */
export function boostFx({ name, icon = '💬', color = '#4F5DF0', tier = 0, tierUp = false, who = '' }) {
  const title = tierUp ? `${name} sube a mejora ${tier}` : `${who || 'Alguien'} mejoró ${name}`;
  const sub = tierUp ? ['', 'Portada Nebulosa desbloqueada', 'Marco animado más brillante', 'Máximo brillo para la comunidad'][tier] ?? '' : 'Gracias por darle más vida a la comunidad';
  const layer = mount(
    'fx-boost',
    color,
    [
      h('div', { class: 'fx-glow soft' }),
      h('div', { class: 'fx-gem' }, h('i', { class: 'f1' }), h('i', { class: 'f2' }), h('i', { class: 'f3' }), h('span', null, icon)),
      h('div', { class: 'fx-text' }, h('small', { class: 'eyebrow' }, tierUp ? `Mejora ${tier}` : 'Mejora de comunidad'), h('h2', null, title), sub && h('p', null, sub)),
    ],
    3600,
  );
  const x = window.innerWidth / 2;
  const y = window.innerHeight / 2 - 50;
  setTimeout(() => burst(layer, { x, y, count: tierUp ? 56 : 30, colors: [color, mix(color, 0.55), '#FFFFFF'], power: Math.min(240, window.innerWidth * 0.55), gravity: 40 }), 650);
  return layer;
}

/** Comunidad verificada: un sello que se estampa con un anillo de luz. */
export function verifiedFx({ name, icon = '💬', color = '#4F5DF0' }) {
  const layer = mount(
    'fx-verified',
    color,
    [
      h('div', { class: 'fx-glow soft' }),
      h('div', { class: 'fx-card' }, h('div', { class: 'fx-badge' }, h('span', { class: 'ic' }, icon), h('span', { class: 'fx-seal' }, '✓')), h('small', null, 'Comunidad verificada'), h('h2', null, name), h('p', null, 'Ya sois muchas personas. Ahora puedes aparecer en Comunidades.')),
    ],
    3600,
  );
  rain(layer, [color, mix(color, 0.5), '#FFFFFF', '#FFD166'], 46);
  return layer;
}

// Vídeo propio del grupo para el momento de unirse/salir (12-dic, rehecho la misma noche tras
// mirar cómo lo hace Discord de verdad): la primera versión ponía el vídeo a pantalla completa,
// como las animaciones de catálogo (confeti, corazones…) — pero investigando cómo celebra Discord
// estos mismos momentos (subir de nivel del servidor, alguien da un boost) no hay NINGÚN caso en el
// que tape la pantalla entera: es siempre algo pequeño y contenido — una insignia, un brillo breve,
// una línea en el chat — nunca algo que te obligue a dejar de ver lo que estabas viendo. Un vídeo
// propio a pantalla completa, además, se sentía desordenado al lado de esa comedida referencia.
// Por eso el vídeo propio ahora es una tarjeta pequeña que entra deslizándose por arriba del chat
// (como un aviso de notificación moderno) y se retira sola — nunca bloquea el resto de la pantalla.
// Dure lo que dure el archivo subido, aquí se corta siempre a este máximo — la propia promesa de
// "una pequeña cantidad de tiempo": nadie ve más que esto, nunca un vídeo largo de sorpresa. Mudo
// siempre (ningún navegador deja reproducir con sonido sin que la propia persona lo toque primero,
// y aquí el vídeo lo dispara la llegada de otra persona, no un toque).
const FX_VIDEO_MAX_MS = 5000;

function groupVideoToast(kind, label, name, videoUrl, color) {
  document.querySelector('.fxv-toast')?.remove();
  const toast = h(
    'div',
    { class: `fxv-toast ${kind}`, style: { '--c': color }, role: 'status', 'aria-live': 'polite' },
    h('video', { class: 'fxv-toast-vid', src: videoUrl, autoplay: true, muted: true, loop: true, playsinline: true, 'webkit-playsinline': true }),
    h('div', { class: 'fxv-toast-body' }, h('span', { class: 'fxv-toast-tag' }, h('span', { class: 'dot' }), label), h('strong', null, name)),
    h('div', { class: 'fxv-toast-bar' }, h('i', { style: { animationDuration: reduced() ? '2400ms' : `${FX_VIDEO_MAX_MS}ms` } })),
  );
  const close = () => {
    if (!toast.isConnected) return;
    clearTimeout(timer);
    toast.classList.add('out');
    setTimeout(() => toast.remove(), 320);
  };
  toast.addEventListener('click', close);
  document.body.append(toast);
  const timer = setTimeout(close, reduced() ? 2400 : FX_VIDEO_MAX_MS);
  return toast;
}

/** Alguien se une a un grupo: la tarjeta de bienvenida de siempre (joinFx) con el estilo de
    partículas que la persona que creó el grupo haya elegido en sus ajustes (confeti, globos,
    corazones, estrellas, fuegos artificiales, aurora, portal, ola de saludos, o ninguna) — o, si
    el grupo subió su propio vídeo corto para este momento, ese vídeo en vez de todo lo anterior. */
export function groupJoinFx({ name, icon = '👋', color = '#4F5DF0', style = 'confetti', text = '', videoUrl = null }) {
  if (videoUrl) return groupVideoToast('join', 'Nuevo miembro', name, videoUrl, color);
  if (style === 'none') return null;
  const card = h('div', { class: 'fx-card' }, h('div', { class: 'fx-badge' }, h('i', { class: 'wave w1' }), h('i', { class: 'wave w2' }), h('span', { class: 'ic' }, icon)), h('small', null, 'Nuevo miembro'), h('h2', null, name), text && h('p', null, text));
  if (style === 'portal') {
    const layer = mount('fx-join fx-portalmoment', color, [h('div', { class: 'fx-glow soft' }), card], 3600);
    portalScene(layer, { color, closing: false });
    return layer;
  }
  if (style === 'aurora') {
    const layer = mount('fx-join', color, [h('div', { class: 'fx-glow soft' }), card], 3600);
    auroraScene(layer);
    rain(layer, [color, mix(color, 0.5), '#FFFFFF'], 28);
    return layer;
  }
  if (style === 'fireworks') {
    const layer = mount('fx-join', color, [h('div', { class: 'fx-glow soft' }), card], 3700);
    fireworks(layer, [color, '#FFC83D', '#FF6FA8', '#4FD1FF'], 5);
    return layer;
  }
  if (style === 'wave') return mount('fx-join', color, [h('div', { class: 'fx-glow soft' }), card], 3000);
  const layer = mount('fx-join', color, [h('div', { class: 'fx-glow soft' }), card], 3400);
  if (style === 'hearts') glyphRain(layer, { glyphs: ['💜', '💙', '💛', '💚', '❤️'], count: 24, size: [18, 30] });
  else if (style === 'balloons') glyphRain(layer, { glyphs: ['🎈'], count: 16, rise: true, sway: 50, size: [26, 38], dur: [2600, 4000] });
  else if (style === 'stars') glyphRain(layer, { glyphs: ['⭐', '✨', '🌟'], count: 26, sway: 50, size: [16, 26] });
  else rain(layer, [color, mix(color, 0.5), '#FFFFFF', mix(color, -0.25), '#FFD166']); // confetti, por defecto
  return layer;
}

/** Alguien sale de un grupo: una tarjeta más discreta, con el estilo elegido (polvo de luz, adiós
    con la mano, hojas, lluvia suave, murciélagos, o un portal que se cierra) — o el vídeo propio
    del grupo para este momento, si lo subieron, en vez del catálogo. */
export function groupLeaveFx({ name, icon = '👋', color = '#4F5DF0', style = 'dust', videoUrl = null }) {
  if (videoUrl) return groupVideoToast('leave', 'Se fue del grupo', name, videoUrl, color);
  if (style === 'none') return null;
  const card = h('div', { class: 'fx-card leave' }, h('div', { class: 'fx-badge' }, h('span', { class: 'ic' }, icon)), h('small', null, 'Se fue del grupo'), h('h2', null, name));
  if (style === 'portal') {
    const layer = mount('fx-join fx-portalmoment leaving', color, [h('div', { class: 'fx-glow soft' }), card], 3200);
    portalScene(layer, { color, closing: true });
    return layer;
  }
  if (style === 'wave') return mount('fx-join leaving', color, [h('div', { class: 'fx-glow soft' }), card], 2600);
  const layer = mount('fx-join leaving', color, [h('div', { class: 'fx-glow soft' }), card], 3000);
  if (style === 'leaves') glyphRain(layer, { glyphs: ['🍂', '🍁'], count: 20, sway: 90, size: [18, 28], dur: [2600, 4200] });
  else if (style === 'rain') glyphRain(layer, { glyphs: ['💧'], count: 30, sway: 20, size: [10, 16], dur: [1400, 2200] });
  else if (style === 'bats') { const x = window.innerWidth / 2; const y = window.innerHeight * 0.35; glyphBurst(layer, { x, y, glyphs: ['🦇'], count: 14, power: 260, gravity: -20, life: [1100, 1700], size: [18, 26] }); }
  else glyphRain(layer, { glyphs: ['✨', '·', '•'], count: 24, sway: 30, size: [8, 16], dur: [1800, 2800] }); // polvo de luz, por defecto
  return layer;
}
