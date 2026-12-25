// Portadas ambientales (estilo banners de Discord): degradados vivos, luces, partículas y escenas suaves.
// Todo sale de la tabla AMB (constantes del código); nunca se inserta texto de personas.
const rnd = (a, b) => a + Math.random() * (b - a);
const px = (n) => `${n.toFixed(1)}px`;
const pick = (arr, i) => arr[i % arr.length];

const RAINBOW = ['#FF8FA3', '#FFD08F', '#F3F59A', '#9FEFA8', '#8FD0FF', '#C3A3FF'];

/** id → { bg, k: tipo de fondo, c: colores, + capas opcionales (tw estrellas, em emojis, ff luciérnagas, emb brasas) } */
const AMB = {
  // gratis
  // antes caía en el relleno genérico (dos manchas difuminadas sobre fondo plano, sin forma); ahora
  // tiene su propio degradado de fondo y tonos que combinan con el color de la persona, como "pro".
  // 14-dic: el fondo era un degradado azul fijo que ignoraba el color de la persona (--tint) por
  // completo, a pesar del comentario de abajo ("combina con el color de la persona, como 'pro'") —
  // por eso un perfil nuevo (sin elegir nada) se veía azul igual que antes del arreglo de color por
  // defecto. Ahora el fondo sí deriva de --tint de verdad: neutro para quien no ha elegido color,
  // y con el tono real de quien sí lo eligió.
  // 14-dic: con un mezclado tan suave (antes 16/26/40%) la portada por defecto se veía apagada y
  // plana, en vez de un aurora de verdad — se sube para que se note como un fondo vistoso de
  // verdad, siga siendo del color que la persona elija y no vuelva a quedar fija en un azul.
  aurora: { bg: 'linear-gradient(165deg, color-mix(in srgb, var(--tint) 45%, var(--bg)), color-mix(in srgb, var(--tint) 70%, var(--bg)) 55%, color-mix(in srgb, var(--tint) 92%, var(--bg)))', k: 'mesh', c: ['var(--tint)', 'color-mix(in srgb, var(--tint) 70%, var(--bg))', 'color-mix(in srgb, var(--tint) 50%, var(--bg))'] },
  tint: { bg: '#0E1030', k: 'mesh', c: ['var(--tint)', '#8E9BFF', '#FF9ECF'] },
  cotton: { bg: '#2B2250', k: 'mesh', c: ['#FF9ECF', '#9EC9FF', '#C5A6FF'], tw: 10 },
  peach: { bg: '#3A2230', k: 'mesh', c: ['#FFB38A', '#FF8FA3', '#FFD6A5'] },
  lavender: { bg: '#241F4A', k: 'mesh', c: ['#B79CFF', '#8FA8FF', '#E6B8FF'], tw: 8 },
  ocean: { bg: '#082A4A', k: 'mesh', c: ['#2E8BFF', '#27C6D9', '#6A7BFF'], em: { l: ['🫧'], n: 9, m: 'rise' } },
  mint: { bg: '#0F2E2E', k: 'mesh', c: ['#5EEAD4', '#86EFAC', '#67B8FF'] },
  bokeh: { bg: '#241526', k: 'bokeh', c: ['#FFC27A', '#FF9EAE', '#FFE3A3', '#FFB36B'], n: 16 },
  snow: { bg: 'linear-gradient(180deg,#0F1D3A,#27406E)', k: 'none', em: { l: ['❄️', '❄️', '✦'], n: 22, m: 'fall' } },
  rainsoft: { bg: 'linear-gradient(180deg,#1A2236,#2C3A57)', k: 'rain' },
  hearts: { bg: 'linear-gradient(160deg,#4A1F4F,#9A3A78)', k: 'mesh', c: ['#FF7AB6', '#FFB3D1', '#C77DFF'], em: { l: ['💗', '💖', '💕', '🤍'], n: 12, m: 'rise' } },
  stardust: { bg: '#0B0F2A', k: 'mesh', c: ['#6A5CFF', '#4FD1FF', '#C77DFF'], tw: 30 },
  forest: { bg: 'linear-gradient(180deg,#07211A,#0F3B2C)', k: 'mesh', c: ['#2FBF71', '#7AE582', '#1FA39A'], ff: 16 },
  // Premium
  dream: { bg: '#1B1440', k: 'mesh', c: ['#8E7CFF', '#FF8FD0', '#6FD6FF'], tw: 20, em: { l: ['✨'], n: 8, m: 'float' } },
  northern: { bg: 'linear-gradient(180deg,#050B1E,#0B1F3A)', k: 'curtain', c: ['#4DFFB0', '#4FD1FF', '#9B7CFF'], tw: 24 },
  pulse: { bg: '#10122E', k: 'rings', c: ['var(--tint)'] },
  // antes era confeti de neón a toda velocidad; ahora son luces de fiesta de verdad, cálidas y menos
  // saturadas, como una foto de un evento, en vez de puntos de colores chillones parpadeando.
  disco: { bg: 'linear-gradient(165deg,#1B0F2E,#341B3F 55%,#4A2142)', k: 'bokeh', c: ['#FFD37A', '#FF9EC4', '#C9A6FF', '#8FD9FF'], n: 16 },
  autumn: { bg: 'linear-gradient(180deg,#3A1E12,#7A3A1A)', k: 'mesh', c: ['#FF9A3D', '#E5532D', '#FFC857'], em: { l: ['🍂', '🍁', '🍂'], n: 14, m: 'fall' } },
  cherry: { bg: 'linear-gradient(180deg,#3B2147,#B05A86)', k: 'mesh', c: ['#FFB3D1', '#FF8FB8', '#E0A8FF'], em: { l: ['🌸', '🌸', '🌺'], n: 14, m: 'fall' } },
  lava: { bg: '#240A2E', k: 'lamp', c: ['#FF5D8F', '#FF9A5A', '#FFC857'] },
  prism: { bg: '#0D0F26', k: 'conic', c: RAINBOW },
  spring: { bg: 'linear-gradient(180deg,#1C4A52,#3E8A5C)', k: 'mesh', c: ['#A8F0A0', '#FFF08F', '#7FD6FF'], em: { l: ['🦋', '🌼', '🐝'], n: 9, m: 'float' } },
  // Premium Plus
  holo: { bg: '#12122B', k: 'conic', c: [...RAINBOW, '#FF8FA3'], sheen: true },
  gold: { bg: '#2A1D08', k: 'gold' },
  plasma: { bg: '#0A0620', k: 'lamp', c: ['#FF2E93', '#7B2EFF', '#2EE6FF'], fast: true },
  synthwave: { bg: 'linear-gradient(180deg,#1B0B3F,#5B1B72 60%,#C2437E)', k: 'synth' },
  tunnel: { bg: '#07071A', k: 'rings', c: ['#4FD1FF', '#FF4FA3'], zoom: true },
  matrix: { bg: '#031208', k: 'matrix' },
  space: { bg: '#05050F', k: 'space', tw: 34 },
  ember: { bg: 'linear-gradient(180deg,#120808,#3A1208)', k: 'mesh', c: ['#FF5A1F', '#FF9A3D', '#8A1F0F'], emb: 26 },
  diamond: { bg: 'linear-gradient(180deg,#071A33,#0F3A66)', k: 'mesh', c: ['#4FD1FF', '#7B8CFF', '#B8F0FF'], em: { l: ['💎', '✨'], n: 14, m: 'fall' } },
  // seria y limpia, pensada para perfiles y grupos de negocio (sin fiesta, sin fantasía)
  pro: { bg: 'linear-gradient(165deg,#161B26,#1E2636 55%,#283347)', k: 'mesh', c: ['#5B8DEF', '#64748B', '#8FA6C9'] },
  // segunda opción seria, en verde azulado en vez de azul, para quien quiera variar sin perder lo formal
  graphite: { bg: 'linear-gradient(165deg,#10171A,#17242A 55%,#1F3038)', k: 'mesh', c: ['#2DD4BF', '#64748B', '#8FA6B0'] },
};

export const AMBIENT_IDS = Object.keys(AMB);

const add = (h, el, tag, cls, style, text) => el.append(h(tag, { class: cls, style }, text ?? null));

const KINDS = {
  mesh(h, el, a) {
    a.c.forEach((col, i) => add(h, el, 'i', `mb mb${i % 3}`, { '--bc': col, '--d': `${(-i * 3.7).toFixed(1)}s` }));
  },
  lamp(h, el, a) {
    for (let i = 0; i < 7; i++) add(h, el, 'i', 'lp', { '--bc': pick(a.c, i), left: `${rnd(4, 90)}%`, '--s': px(rnd(40, 78)), '--t': `${(a.fast ? rnd(4, 7) : rnd(7, 12)).toFixed(1)}s`, '--d': `${rnd(-12, 0).toFixed(1)}s` });
  },
  bokeh(h, el, a) {
    for (let i = 0; i < a.n; i++) add(h, el, 'i', 'bk', { '--bc': pick(a.c, i), left: `${rnd(0, 96)}%`, top: `${rnd(0, 90)}%`, '--s': px(rnd(10, 34)), '--t': `${(a.fast ? rnd(2.4, 4.2) : rnd(5, 9)).toFixed(1)}s`, '--d': `${rnd(-9, 0).toFixed(1)}s` });
  },
  conic(h, el, a) {
    add(h, el, 'i', 'cn', { '--cg': `conic-gradient(from 0deg, ${a.c.join(', ')})` });
    if (a.sheen) add(h, el, 'i', 'sheen');
  },
  rings(h, el, a) {
    for (let i = 0; i < 5; i++) add(h, el, 'i', `rg${a.zoom ? ' zoom' : ''}`, { '--bc': pick(a.c, i), '--d': `${(-i * 1.1).toFixed(1)}s` });
  },
  curtain(h, el, a) {
    for (let i = 0; i < 9; i++) add(h, el, 'i', 'ct', { '--bc': pick(a.c, i), left: `${i * 11 - 4}%`, '--w': px(rnd(36, 70)), '--t': `${rnd(5, 9).toFixed(1)}s`, '--d': `${rnd(-9, 0).toFixed(1)}s`, '--hh': `${rnd(55, 95).toFixed(0)}%` });
  },
  gold(h, el) {
    add(h, el, 'i', 'lq');
    add(h, el, 'i', 'sheen');
    for (let i = 0; i < 16; i++) add(h, el, 'i', 'tw gl', { left: `${rnd(0, 98)}%`, top: `${rnd(0, 90)}%`, '--s': px(rnd(2, 4.5)), '--t': `${rnd(1.6, 3.6).toFixed(1)}s`, '--d': `${rnd(0, 3).toFixed(1)}s` });
  },
  synth(h, el) {
    add(h, el, 'i', 'sw-sun');
    for (let i = 0; i < 4; i++) add(h, el, 'i', 'sw-bar', { '--i': String(i) });
    add(h, el, 'div', 'grid-floor');
  },
  matrix(h, el) {
    const chars = '01アイウエオカキクケコ';
    for (let i = 0; i < 16; i++) {
      let s = '';
      for (let j = 0; j < 9; j++) s += chars[Math.floor(Math.random() * chars.length)] + '\n';
      add(h, el, 'span', 'mx', { left: `${i * 6.4 + rnd(0, 2)}%`, '--t': `${rnd(3, 6.5).toFixed(1)}s`, '--d': `${rnd(-6, 0).toFixed(1)}s`, '--o': rnd(0.4, 0.95).toFixed(2) }, s);
    }
  },
  space(h, el) {
    const pl = [['🪐', 34], ['🌍', 22], ['🌙', 18], ['☄️', 20]];
    pl.forEach(([e, s], i) => add(h, el, 'span', `pl${i === 3 ? ' comet' : ''}`, { top: `${rnd(10, 62)}%`, '--s': px(s), '--t': `${rnd(18, 32).toFixed(0)}s`, '--d': `${(-i * 7).toFixed(0)}s` }, e));
  },
  rain(h, el) {
    for (let i = 0; i < 30; i++) add(h, el, 'i', 'rain', { left: `${rnd(0, 100)}%`, '--t': `${rnd(0.6, 1.1).toFixed(2)}s`, '--d': `${rnd(-1, 0).toFixed(2)}s`, '--h': px(rnd(10, 18)) });
  },
  none() {},
};

export function ambient(style, el, h) {
  const a = AMB[style];
  if (!a) return false;
  el.style.setProperty('background', a.bg);
  el.classList.add('amb');
  KINDS[a.k]?.(h, el, a);
  if (a.tw) for (let i = 0; i < a.tw; i++) add(h, el, 'i', 'tw', { left: `${rnd(0, 98)}%`, top: `${rnd(0, 88)}%`, '--s': px(rnd(1, 2.8)), '--t': `${rnd(2, 4.5).toFixed(1)}s`, '--d': `${rnd(0, 3).toFixed(1)}s` });
  if (a.ff) for (let i = 0; i < a.ff; i++) add(h, el, 'i', 'ff', { left: `${rnd(2, 96)}%`, top: `${rnd(20, 92)}%`, '--t': `${rnd(4, 8).toFixed(1)}s`, '--d': `${rnd(-8, 0).toFixed(1)}s`, '--dx': px(rnd(-30, 30)) });
  if (a.emb) for (let i = 0; i < a.emb; i++) add(h, el, 'i', 'emb', { left: `${rnd(2, 96)}%`, '--t': `${rnd(2.4, 4.6).toFixed(1)}s`, '--d': `${rnd(-5, 0).toFixed(1)}s`, '--s': px(rnd(2, 5)), '--dx': px(rnd(-40, 40)) });
  if (a.em) for (let i = 0; i < a.em.n; i++) add(h, el, 'span', `em ${a.em.m}`, { left: `${rnd(0, 96)}%`, '--s': px(rnd(11, 20)), '--t': `${rnd(5, 10).toFixed(1)}s`, '--d': `${rnd(-10, 0).toFixed(1)}s`, '--dx': px(rnd(-26, 26)) }, pick(a.em.l, i));
  return true;
}

/** Fondo estático para las miniaturas redondas del selector de portadas (sin animar, para que sea ligero). */
const SCENE_THUMBS = {
  waves: 'linear-gradient(180deg,#27327A,#4F5DF0)',
  particles: 'radial-gradient(circle at 30% 30%,#6B73FF,#1B2060)',
  sunset: 'linear-gradient(180deg,#3B2A6B,#D1558C 55%,#FFB066)',
  night: 'linear-gradient(180deg,#060818,#1B2A5A)',
  nebula: 'linear-gradient(160deg,#7B5CFF,#FF6FA8 60%,#1B1535)',
  sakura: 'linear-gradient(180deg,#3B1F4A,#C46A8A)',
  aquarium: 'linear-gradient(180deg,#0B4F7A,#0E7FA6)',
  galaxy: 'radial-gradient(circle at 50% 50%,#FFE9BE,#6A5CFF 30%,#0A0A1E 75%)',
  arena: 'linear-gradient(180deg,#0A0B14,#1A1E33 55%,#2A3350)',
  ninja: 'linear-gradient(180deg,#0C0E24,#262A58)',
  cyber: 'linear-gradient(180deg,#14083A,#7A2A78)',
  storm: 'linear-gradient(180deg,#0D1020,#34405E)',
  volcano: 'linear-gradient(180deg,#170A12,#8A2412)',
};
export const coverThumb = (id) => (AMB[id] ? AMB[id].bg.replace(/var\(--tint\)/g, '#4F5DF0') : SCENE_THUMBS[id]) ?? '#1B1B26';
