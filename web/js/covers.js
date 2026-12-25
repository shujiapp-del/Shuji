// Portadas animadas del perfil con escena propia (ninja, ciudad neón, tormenta, acuario…).
// Todo se dibuja con SVG y CSS escritos aquí; ningún dato de personas entra en estas escenas.
import { ambient } from './covers-ambient.js';
const rnd = (a, b) => a + Math.random() * (b - a);
const px = (n) => `${n.toFixed(1)}px`;

const NINJA_SVG = `
<svg class="scene" viewBox="0 0 400 168" preserveAspectRatio="xMidYMax slice" aria-hidden="true" focusable="false">
  <defs>
    <radialGradient id="moonGlow"><stop offset="0" stop-color="#FFF4D6" stop-opacity=".9"/><stop offset="1" stop-color="#FFF4D6" stop-opacity="0"/></radialGradient>
  </defs>
  <circle class="moon-glow" cx="310" cy="46" r="62" fill="url(#moonGlow)"/>
  <circle cx="310" cy="46" r="26" fill="#FFF1CC"/>
  <circle cx="302" cy="40" r="5" fill="#F2DDA6" opacity=".7"/><circle cx="318" cy="54" r="3.5" fill="#F2DDA6" opacity=".7"/>
  <g class="cloud c1"><ellipse cx="60" cy="34" rx="34" ry="7" fill="#2E3258" opacity=".8"/><ellipse cx="84" cy="30" rx="22" ry="6" fill="#2E3258" opacity=".8"/></g>
  <g class="cloud c2"><ellipse cx="220" cy="22" rx="30" ry="6" fill="#2E3258" opacity=".7"/></g>
  <path d="M0 168V120l18-4 6-14 6 14 20 4v-6l14-10 14 10v6h26l8-18 8 18h30v-8l12-12 12 12v8h40l10-16 10 16h36v-4l14-14 14 14v4h30l8-20 8 20h40V168z" fill="#1B1E3A"/>
  <path d="M0 168v-34h400v34z" fill="#0F1128"/>
  <path d="M0 134h400" stroke="#2A2E55" stroke-width="2"/>
  <g class="shuri s1"><g class="spin"><path d="M0 -7L2 -2L7 0L2 2L0 7L-2 2L-7 0L-2 -2Z" fill="#C9CCD6"/><circle r="1.6" fill="#0F1128"/></g></g>
  <g class="shuri s2"><g class="spin"><path d="M0 -6L2 -2L6 0L2 2L0 6L-2 2L-6 0L-2 -2Z" fill="#C9CCD6"/><circle r="1.4" fill="#0F1128"/></g></g>
  <g class="nj"><g class="bob">
    <line class="leg a" x1="0" y1="0" x2="0" y2="20" stroke="#0A0B16" stroke-width="5.5" stroke-linecap="round"/>
    <line class="leg b" x1="0" y1="0" x2="0" y2="20" stroke="#0A0B16" stroke-width="5.5" stroke-linecap="round"/>
    <line x1="-6" y1="-27" x2="9" y2="-46" stroke="#8C93AD" stroke-width="2.4" stroke-linecap="round"/>
    <rect x="-8" y="-26" width="16" height="28" rx="7" fill="#12142A"/>
    <line class="arm" x1="5" y1="-19" x2="17" y2="-27" stroke="#12142A" stroke-width="5" stroke-linecap="round"/>
    <circle cx="0" cy="-34" r="9" fill="#12142A"/>
    <rect x="-9" y="-39" width="18" height="6" rx="2" fill="#E5484D"/>
    <rect x="-1" y="-35" width="9" height="4.4" rx="2" fill="#F1C9A0"/><circle cx="3" cy="-33" r="1" fill="#14161F"/><circle cx="6.4" cy="-33" r=".9" fill="#14161F"/>
    <g class="scarf"><path d="M-8 -37q-14 -2 -24 7q9 -1 14 -4z" fill="#E5484D"/><path d="M-8 -36q-12 4 -20 14q8 -3 15 -9z" fill="#C93A3F"/></g>
  </g></g>
</svg>`;

const CYBER_SVG = `
<svg class="scene" viewBox="0 0 400 168" preserveAspectRatio="xMidYMax slice" aria-hidden="true" focusable="false">
  <defs><linearGradient id="sunG" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFE066"/><stop offset=".55" stop-color="#FF6FA8"/><stop offset="1" stop-color="#B07CFF"/></linearGradient>
  <mask id="sunMask"><rect width="400" height="168" fill="#fff"/><g fill="#000"><rect x="0" y="62" width="400" height="2.4"/><rect x="0" y="70" width="400" height="3.2"/><rect x="0" y="79" width="400" height="4.2"/></g></mask></defs>
  <circle cx="200" cy="64" r="44" fill="url(#sunG)" mask="url(#sunMask)" class="sun"/>
  <g fill="#120C2B"><rect x="8" y="78" width="26" height="60"/><rect x="38" y="60" width="20" height="78"/><rect x="62" y="88" width="30" height="50"/><rect x="96" y="70" width="18" height="68"/><rect x="288" y="74" width="24" height="64"/><rect x="316" y="52" width="20" height="86"/><rect x="340" y="84" width="30" height="54"/><rect x="374" y="66" width="22" height="72"/><rect x="236" y="96" width="34" height="42"/><rect x="130" y="100" width="30" height="38"/></g>
  <g class="win" fill="#4FD1FF"><rect x="14" y="86" width="3" height="3"/><rect x="22" y="98" width="3" height="3"/><rect x="44" y="70" width="3" height="3"/><rect x="46" y="94" width="3" height="3"/><rect x="70" y="98" width="3" height="3"/><rect x="100" y="80" width="3" height="3"/><rect x="294" y="84" width="3" height="3"/><rect x="322" y="62" width="3" height="3"/><rect x="326" y="92" width="3" height="3"/><rect x="348" y="94" width="3" height="3"/><rect x="380" y="76" width="3" height="3"/></g>
  <g class="win w2" fill="#FF6FA8"><rect x="20" y="108" width="3" height="3"/><rect x="50" y="82" width="3" height="3"/><rect x="104" y="96" width="3" height="3"/><rect x="298" y="104" width="3" height="3"/><rect x="330" y="74" width="3" height="3"/><rect x="384" y="90" width="3" height="3"/></g>
</svg>`;

const SAKURA_SVG = `
<svg class="scene" viewBox="0 0 400 168" preserveAspectRatio="xMidYMax slice" aria-hidden="true" focusable="false">
  <circle cx="86" cy="42" r="22" fill="#FFE8EE" opacity=".95"/>
  <path d="M0 168V128l60-12 70 10 90-16 80 12 100-10V168z" fill="#3A1F3F"/>
  <g fill="#1E1024"><path d="M240 130h120l-10 -12h-100z"/><path d="M252 118h96l-8 -12h-80z"/><path d="M266 106h68l-8 -12h-52z"/><path d="M280 94h40l-6 -10h-28z"/><rect x="262" y="118" width="76" height="12"/><rect x="274" y="106" width="52" height="12"/><path d="M300 84l0 -14M296 72h8" stroke="#1E1024" stroke-width="2"/></g>
  <g fill="#E5484D"><rect x="120" y="96" width="5" height="40"/><rect x="152" y="96" width="5" height="40"/><path d="M110 98q28 -10 58 0l-4 7h-50z"/><rect x="122" y="108" width="34" height="3.5"/></g>
  <g stroke="#2A1530" stroke-width="3" fill="none" stroke-linecap="round"><path d="M-6 168Q10 120 40 96M20 128q16 -6 30 -22M30 112q-6 -14 -2 -26"/></g>
  <g fill="#FFB3CC"><circle cx="44" cy="92" r="9"/><circle cx="30" cy="100" r="8"/><circle cx="56" cy="102" r="8"/><circle cx="38" cy="80" r="7"/><circle cx="52" cy="82" r="7"/></g>
</svg>`;

const VOLCANO_SVG = `
<svg class="scene" viewBox="0 0 400 168" preserveAspectRatio="xMidYMax slice" aria-hidden="true" focusable="false">
  <defs><linearGradient id="lavaG" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFE066"/><stop offset="1" stop-color="#FF5A1F"/></linearGradient></defs>
  <path d="M0 168V120l50-18 40 12 50-30 40-8 30-40h40l30 40 40 8 50 30 40-12 50 18V168z" fill="#1B0E10"/>
  <path class="lava" d="M170 40l8 22-6 14 12 18-8 20h40l-6-24 12-16-8-18 8-16z" fill="url(#lavaG)" opacity=".95"/>
  <path d="M0 150q50 -8 100 0t100 0t100 0t100 0V168H0z" fill="#FF5A1F" opacity=".5" class="pool"/>
</svg>`;

const STORM_SVG = `
<svg class="scene" viewBox="0 0 400 168" preserveAspectRatio="xMidYMax slice" aria-hidden="true" focusable="false">
  <g class="cl c1"><ellipse cx="80" cy="22" rx="70" ry="22" fill="#2A3150"/><ellipse cx="150" cy="30" rx="60" ry="18" fill="#232944"/></g>
  <g class="cl c2"><ellipse cx="300" cy="18" rx="80" ry="24" fill="#2A3150"/><ellipse cx="240" cy="30" rx="58" ry="17" fill="#232944"/></g>
  <path class="bolt" d="M214 30l-16 40h14l-12 46 32 -56h-16l14 -30z" fill="#FFF6B0" stroke="#fff" stroke-width="1"/>
</svg>`;

// Escenario de esports, seria y cinematográfica (luces de escenario, sin neón de fiesta): para gaming
// y streaming sin que parezca payasa ni infantil.
const ARENA_SVG = `
<svg class="scene" viewBox="0 0 400 168" preserveAspectRatio="xMidYMax slice" aria-hidden="true" focusable="false">
  <defs>
    <linearGradient id="beamL" x1="0" y1="0" x2=".6" y2="1"><stop offset="0" stop-color="#9FC2FF" stop-opacity=".5"/><stop offset="1" stop-color="#9FC2FF" stop-opacity="0"/></linearGradient>
    <linearGradient id="beamR" x1="1" y1="0" x2=".4" y2="1"><stop offset="0" stop-color="#FF9ED6" stop-opacity=".42"/><stop offset="1" stop-color="#FF9ED6" stop-opacity="0"/></linearGradient>
    <radialGradient id="arenaGlow" cx="50%" cy="100%" r="75%"><stop offset="0" stop-color="#C9D8FF" stop-opacity=".45"/><stop offset="1" stop-color="#C9D8FF" stop-opacity="0"/></radialGradient>
  </defs>
  <rect width="400" height="168" fill="#0A0B14"/>
  <ellipse cx="200" cy="168" rx="230" ry="50" fill="url(#arenaGlow)"/>
  <g class="beam beam-l"><polygon points="20,0 74,0 236,168 148,168" fill="url(#beamL)"/></g>
  <g class="beam beam-r"><polygon points="326,0 380,0 252,168 334,168" fill="url(#beamR)"/></g>
  <path d="M0 150q50 -8 100 0t100 0t100 0t100 0V168H0z" fill="#12131F"/>
  <rect x="0" y="146" width="400" height="2" fill="#2A2E44"/>
</svg>`;

const svgBox = (h, markup) => {
  const w = h('div', { class: 'scene-box' });
  w.innerHTML = markup; // constante del código
  return w;
};

function drops(h, el, n, cls, make) {
  for (let i = 0; i < n; i++) el.append(h('i', { class: cls, style: make(i) }));
}

/** Construye la escena de una portada. Devuelve true si la conoce. */
export function buildScene(style, el, h) {
  switch (style) {
    case 'ninja':
      el.append(svgBox(h, NINJA_SVG));
      drops(h, el, 14, 'tw', () => ({ left: `${rnd(2, 70)}%`, top: `${rnd(4, 50)}%`, '--s': px(rnd(1.2, 2.6)), '--t': `${rnd(2, 4.5).toFixed(1)}s`, '--d': `${rnd(0, 3).toFixed(1)}s` }));
      drops(h, el, 8, 'pet', () => ({ left: `${rnd(0, 98)}%`, '--t': `${rnd(5, 9).toFixed(1)}s`, '--d': `${rnd(-9, 0).toFixed(1)}s`, '--s': px(rnd(5, 8)) }));
      return true;
    case 'cyber':
      el.append(svgBox(h, CYBER_SVG), h('div', { class: 'grid-floor' }));
      return true;
    case 'sakura':
      el.append(svgBox(h, SAKURA_SVG));
      drops(h, el, 16, 'pet', () => ({ left: `${rnd(0, 98)}%`, '--t': `${rnd(4, 8).toFixed(1)}s`, '--d': `${rnd(-8, 0).toFixed(1)}s`, '--s': px(rnd(6, 10)) }));
      return true;
    case 'volcano':
      el.append(svgBox(h, VOLCANO_SVG), h('div', { class: 'smoke' }));
      drops(h, el, 20, 'emb', () => ({ left: `${rnd(30, 70)}%`, '--t': `${rnd(2.4, 4.6).toFixed(1)}s`, '--d': `${rnd(-5, 0).toFixed(1)}s`, '--s': px(rnd(2, 5)), '--dx': px(rnd(-40, 40)) }));
      return true;
    case 'storm':
      el.append(svgBox(h, STORM_SVG), h('div', { class: 'flash' }));
      drops(h, el, 34, 'rain', () => ({ left: `${rnd(0, 100)}%`, '--t': `${rnd(0.5, 0.9).toFixed(2)}s`, '--d': `${rnd(-1, 0).toFixed(2)}s`, '--h': px(rnd(10, 18)) }));
      return true;
    case 'arena':
      el.append(svgBox(h, ARENA_SVG));
      drops(h, el, 14, 'tw', () => ({ left: `${rnd(14, 86)}%`, top: `${rnd(14, 72)}%`, '--s': px(rnd(1, 2.2)), '--t': `${rnd(3, 5.5).toFixed(1)}s`, '--d': `${rnd(0, 3).toFixed(1)}s` }));
      return true;
    case 'aquarium': {
      el.append(h('div', { class: 'rays' }));
      const fish = ['🐠', '🐟', '🐡', '🐬', '🦈'];
      for (let i = 0; i < 6; i++) el.append(h('span', { class: `fish${i % 2 ? ' rev' : ''}`, style: { top: `${rnd(14, 70)}%`, '--t': `${rnd(9, 18).toFixed(1)}s`, '--d': `${rnd(-18, 0).toFixed(1)}s`, 'font-size': px(rnd(16, 30)) } }, fish[i % fish.length]));
      drops(h, el, 14, 'bub', () => ({ left: `${rnd(0, 98)}%`, '--t': `${rnd(3, 7).toFixed(1)}s`, '--d': `${rnd(-7, 0).toFixed(1)}s`, '--s': px(rnd(4, 12)) }));
      el.append(h('span', { class: 'weed w1' }, '🌿'), h('span', { class: 'weed w2' }, '🪸'));
      return true;
    }
    case 'galaxy':
      el.append(h('div', { class: 'spiral' }), h('div', { class: 'spiral2' }), h('div', { class: 'core' }));
      drops(h, el, 26, 'tw', () => ({ left: `${rnd(0, 98)}%`, top: `${rnd(0, 90)}%`, '--s': px(rnd(1, 2.6)), '--t': `${rnd(2, 4.5).toFixed(1)}s`, '--d': `${rnd(0, 3).toFixed(1)}s` }));
      return true;
    case 'sunset':
      el.append(h('div', { class: 'sun' }), h('i', { class: 'cl c1' }), h('i', { class: 'cl c2' }), h('i', { class: 'cl c3' }), h('div', { class: 'sea' }));
      return true;
    case 'night':
      el.append(h('div', { class: 'moon' }), h('i', { class: 'shoot' }), h('i', { class: 'shoot s2' }));
      drops(h, el, 28, 'tw', () => ({ left: `${rnd(0, 98)}%`, top: `${rnd(0, 80)}%`, '--s': px(rnd(1, 2.8)), '--t': `${rnd(2, 4.5).toFixed(1)}s`, '--d': `${rnd(0, 3).toFixed(1)}s` }));
      return true;
    default:
      return ambient(style, el, h);
  }
}
