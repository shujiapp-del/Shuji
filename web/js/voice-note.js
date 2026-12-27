// Notas de voz en los mensajes («:voice:código:milisegundos:»): el reproductor, igual en chats y grupos.
import { h, icon, toast } from './dom.js';

const VOICE_RE = /^:voice:([a-z0-9]{16}):(\d{1,6}):$/;
export const voiceNoteOf = (body) => { const m = VOICE_RE.exec(body ?? ''); return m ? { token: m[1], ms: Number(m[2]) } : null; };
export const fmtVoiceDur = (ms) => { const t = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`; };

const BARS = 34;
/** Onda de relleno mientras se lee la de verdad: siempre la misma para la misma duración. */
function placeholder(ms) {
  let seed = Math.max(1, Math.round(ms)) * 2654435761;
  return Array.from({ length: BARS }, () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return 0.2 + (seed / 0x7fffffff) * 0.6; });
}
const waves = new Map(); // audio -> promesa de sus alturas
function readWave(src) {
  if (!waves.has(src)) waves.set(src, (async () => {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const data = (await ctx.decodeAudioData(await (await fetch(src)).arrayBuffer())).getChannelData(0);
      ctx.close().catch(() => {});
      const step = Math.max(1, Math.floor(data.length / BARS));
      const peaks = Array.from({ length: BARS }, (_, i) => { let sum = 0; for (let j = i * step; j < Math.min(data.length, (i + 1) * step); j++) sum += Math.abs(data[j]); return sum / step; });
      const max = Math.max(...peaks, 0.0001);
      return peaks.map((p) => Math.min(1, Math.max(0.14, p / max)));
    } catch { return null; }
  })());
  return waves.get(src);
}

// La conversación se repinta cada vez que llega algo. El reproductor de cada audio se guarda y se vuelve a
// colocar tal cual: si no, lo que estaba sonando seguiría sonando sin ningún botón que lo parase.
const players = new Map();
let playing = null;
let speed = 1; // se recuerda de una nota a la siguiente
window.addEventListener('hashchange', () => { playing?.pause(); players.clear(); });

export function voiceNoteEl(src, ms, pending) {
  const kept = pending ? null : players.get(src);
  if (kept && !kept.isConnected) return kept; // si está a la vista en otro sitio (un hilo abierto), se hace otro
  const audio = new Audio();
  audio.preload = 'none';
  audio.src = src;
  const total = Math.max(0.3, ms / 1000); // la del mensaje: algunos navegadores no saben cuánto dura lo que graban
  const play = h('button', { class: 'vn-play', type: 'button', 'aria-label': 'Reproducir la nota de voz', disabled: !!pending }, icon('play', 20));
  const rate = h('button', { class: 'vn-speed', type: 'button', hidden: true });
  const time = h('span', { class: 'vn-time' }, fmtVoiceDur(ms));
  const bars = [h('div', { class: 'vn-bars' }), h('div', { class: 'vn-bars on' })];
  const draw = (heights) => bars.forEach((b) => b.replaceChildren(...heights.map((v) => h('span', { style: { height: `${Math.round(v * 100)}%` } }))));
  const wave = h('div', { class: 'vn-wave', role: 'slider', tabindex: pending ? null : '0', 'aria-label': 'Posición de la nota de voz', 'aria-valuemin': '0', 'aria-valuenow': '0', 'aria-valuemax': String(Math.round(total)) }, ...bars);
  const el = h('div', { class: 'voice-note' }, play, wave, rate, time);

  let raf = 0;
  const paint = () => {
    const at = Math.min(total, audio.currentTime);
    bars[1].style.setProperty('--p', `${(at / total) * 100}%`);
    time.textContent = fmtVoiceDur((at > 0 ? at : total) * 1000);
    wave.setAttribute('aria-valuenow', String(Math.round(at)));
    wave.setAttribute('aria-valuetext', `${fmtVoiceDur(at * 1000)} de ${fmtVoiceDur(ms)}`);
    if (!audio.paused) raf = requestAnimationFrame(paint);
  };
  const paintRate = () => { rate.textContent = `${String(speed).replace('.', ',')}×`; rate.setAttribute('aria-label', `Velocidad: ${speed}`); };
  const seek = (to) => { audio.currentTime = Math.min(total - 0.05, Math.max(0, to)); cancelAnimationFrame(raf); paint(); };
  draw(placeholder(ms));
  bars[1].style.setProperty('--p', '0%');
  if (!pending) readWave(src).then((real) => real && draw(real));

  audio.addEventListener('play', () => {
    if (playing && playing !== audio) playing.pause();
    playing = audio;
    audio.playbackRate = speed;
    paintRate();
    rate.hidden = false;
    play.replaceChildren(icon('pause', 20));
    play.setAttribute('aria-label', 'Pausar la nota de voz');
    paint();
  });
  audio.addEventListener('pause', () => { play.replaceChildren(icon('play', 20)); play.setAttribute('aria-label', 'Reproducir la nota de voz'); cancelAnimationFrame(raf); paint(); });
  audio.addEventListener('ended', () => {
    audio.currentTime = 0;
    rate.hidden = true;
    paint();
    // Si justo después viene otra nota de voz, sigue con ella.
    const next = el.closest('.gm, .msg.voice-msg')?.closest('.messages > *')?.nextElementSibling?.querySelector('.vn-play');
    next?.click();
  });
  play.addEventListener('click', () => { if (audio.paused) audio.play().catch(() => toast('No se pudo reproducir', true)); else audio.pause(); });
  rate.addEventListener('click', () => { speed = speed === 1 ? 1.5 : speed === 1.5 ? 2 : 1; audio.playbackRate = speed; paintRate(); });
  if (!pending) {
    const at = (e) => { const r = wave.getBoundingClientRect(); return ((e.clientX - r.left) / r.width) * total; };
    wave.addEventListener('pointerdown', (e) => { e.stopPropagation(); wave.setPointerCapture?.(e.pointerId); seek(at(e)); });
    wave.addEventListener('pointermove', (e) => { if (wave.hasPointerCapture?.(e.pointerId)) seek(at(e)); });
    wave.addEventListener('touchstart', (e) => e.stopPropagation(), { passive: true }); // arrastrar la onda no es deslizar para responder
    wave.addEventListener('keydown', (e) => { const d = { ArrowRight: 2, ArrowLeft: -2 }[e.key]; if (d) { e.preventDefault(); seek(audio.currentTime + d); } });
    players.set(src, el);
  }
  return el;
}
