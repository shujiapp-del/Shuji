// Grabar una nota de voz desde la barra de escribir, igual en chats y grupos. Dos maneras:
// mantener pulsado y soltar (deslizar a la izquierda cancela), o tocar una vez —también deslizar hacia
// arriba o pulsar Intro— para grabar con las manos libres, con «Cancelar» y enviar.
import { h, icon } from './dom.js';
import { createHoldRecorder } from './mystickers.js';

const MAX_MS = 120_000;
const CANCEL_PX = 80;
const LOCK_PX = 60;
const TAP_MS = 350;
const clock = (ms) => { const s = Math.floor(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

/** Botón de micrófono ya preparado. `composer()` es la barra; `onClip(audio, milisegundos)` recibe lo grabado. */
export function voiceButton(composer, onClip) {
  let now = null; // lo que se está grabando
  const btn = h('button', { class: 'icon-btn mic-hold', type: 'button', 'aria-label': 'Grabar una nota de voz' }, icon('mic', 20));

  const begin = (locked) => {
    const time = h('span', { class: 'rec-hold-time' }, '0:00');
    const hint = h('span', { class: 'rec-hold-hint' }, icon('back', 16), 'Desliza para cancelar');
    const info = h('div', { class: 'rec-hold-info' }, h('span', { class: 'rec-dot', 'aria-hidden': 'true' }), time, hint);
    const recorder = createHoldRecorder(MAX_MS, (ms) => { time.textContent = clock(ms); });
    now = { recorder, info, hint, at: performance.now(), armed: false, locked: false };
    composer().classList.add('recording');
    composer().insertBefore(info, btn);
    btn.classList.add('recording');
    window.addEventListener('hashchange', cancel); // salir de la conversación no deja el micrófono abierto
    const mine = now;
    recorder.start().then((ok) => { if (!ok && now === mine) finish(true); }); // sin micrófono: ya se avisó
    if (locked) lock();
  };
  const lock = () => {
    now.locked = true;
    now.info.style.transform = '';
    now.hint.replaceWith(h('button', { class: 'rec-cancel', type: 'button', onClick: () => cancel() }, 'Cancelar'));
    btn.classList.add('locked');
    btn.replaceChildren(icon('send', 22));
    btn.setAttribute('aria-label', 'Enviar la nota de voz');
  };
  const finish = async (drop) => {
    const { recorder, info } = now;
    now = null;
    window.removeEventListener('hashchange', cancel);
    info.remove();
    composer().classList.remove('recording');
    btn.classList.remove('recording', 'locked');
    btn.replaceChildren(icon('mic', 20));
    btn.setAttribute('aria-label', 'Grabar una nota de voz');
    const clip = await recorder.stop(drop);
    if (clip) onClip(clip.blob, clip.ms);
  };
  function cancel() { if (now) finish(true); }

  btn.addEventListener('pointerdown', (e) => {
    if (e.button) return;
    e.preventDefault();
    if (now) { if (now.locked) finish(false); return; }
    btn.setPointerCapture?.(e.pointerId);
    begin(false);
    Object.assign(now, { x: e.clientX, y: e.clientY, pointer: e.pointerId });
  });
  btn.addEventListener('pointermove', (e) => {
    if (!now || now.locked || e.pointerId !== now.pointer) return;
    const dx = Math.min(0, e.clientX - now.x);
    if (now.y - e.clientY > LOCK_PX && dx > -CANCEL_PX / 2) return lock();
    now.info.style.transform = `translateX(${dx}px)`;
    const armed = dx < -CANCEL_PX;
    if (armed !== now.armed) {
      now.armed = armed;
      now.info.classList.toggle('cancel-armed', armed);
      now.hint.replaceChildren(...(armed ? ['Suelta para cancelar'] : [icon('back', 16), 'Desliza para cancelar']));
    }
  });
  const release = (e) => {
    if (!now || now.locked || e.pointerId !== now.pointer) return;
    if (e.type === 'pointerup' && !now.armed && performance.now() - now.at < TAP_MS) return lock();
    finish(now.armed || e.type === 'pointercancel');
  };
  btn.addEventListener('pointerup', release);
  btn.addEventListener('pointercancel', release);
  // Con el teclado o un lector de pantalla llega un clic sin puntero.
  btn.addEventListener('click', (e) => { if (e.detail === 0) { if (now) finish(false); else begin(true); } });
  return btn;
}
