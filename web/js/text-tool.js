// Escribir texto sobre una foto o una historia: se teclea encima, grande y con su estilo puesto. Lo usan los dos editores.
import { h } from './dom.js';
import { COLORS, TEXT_STYLES } from './text-styles.js';

const MAX = 120;

/** `start` trae { text, style, color }. `onDone` recibe lo escrito, o null si se cancela. */
export function openTextTool(layer, start, onDone) {
  const now = { text: start.text, style: start.style, color: start.color };
  const input = h('div', { class: 'tt-in', role: 'textbox', 'aria-multiline': 'true', 'aria-label': 'Texto', 'data-ph': 'Escribe algo', spellcheck: 'true' });
  try { input.contentEditable = 'plaintext-only'; } catch { input.contentEditable = 'true'; }
  input.textContent = now.text;
  const read = () => input.innerText.replace(/\n$/, '');
  const styles = h('div', { class: 'tt-row', role: 'group', 'aria-label': 'Estilo del texto' });
  const colors = h('div', { class: 'tt-row', role: 'group', 'aria-label': 'Color del texto' });
  // Pulsar un estilo o un color no debe esconder el teclado.
  const keep = (e) => e.preventDefault();
  const chip = (attrs, run, ...kids) => h('button', { type: 'button', ...attrs, onPointerdown: keep, onMousedown: keep, onClick: () => { run(); paint(); } }, ...kids);
  const paint = () => {
    input.className = `tt-in tt-${now.style}`;
    input.style.setProperty('--c', now.color);
    input.style.setProperty('--on', parseInt(now.color.slice(1, 3), 16) * 0.299 + parseInt(now.color.slice(3, 5), 16) * 0.587 + parseInt(now.color.slice(5, 7), 16) * 0.114 > 140 ? '#111' : '#fff');
    styles.replaceChildren(...TEXT_STYLES.map(([id, label]) => chip({ class: `tt-chip st-${id}`, 'aria-pressed': String(now.style === id) }, () => { now.style = id; }, label)));
    colors.replaceChildren(...COLORS.map((c, i) => chip({ class: 'swatch', style: { '--c': c }, 'aria-label': `Color ${i + 1}`, 'aria-pressed': String(now.color === c) }, () => { now.color = c; })));
  };
  const close = (result) => {
    window.visualViewport?.removeEventListener('resize', fit);
    document.removeEventListener('keydown', onKey, true);
    box.remove();
    onDone(result);
  };
  const done = () => close({ ...now, text: read() });
  const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); done(); } };
  input.addEventListener('beforeinput', (e) => {
    const sel = String(getSelection()).length;
    if (e.inputType.startsWith('insert') && read().length - sel + (e.data?.length ?? e.dataTransfer?.getData('text/plain').length ?? 1) > MAX) e.preventDefault();
  });
  const box = h('div', { class: 'tt', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Escribir texto' },
    h('div', { class: 'tt-top' }, h('button', { class: 'txt-btn', type: 'button', onClick: () => close(null) }, 'Cancelar'), h('button', { class: 'txt-btn go', type: 'button', onClick: done }, 'Listo')),
    h('div', { class: 'tt-mid', onClick: (e) => { if (e.target === e.currentTarget) done(); } }, input),
    styles, colors);
  // Con el teclado abierto, los estilos y los colores se quedan justo encima de él.
  const fit = () => { const v = window.visualViewport; if (v) { box.style.height = `${v.height}px`; box.style.top = `${v.offsetTop}px`; } };
  layer.append(box);
  document.addEventListener('keydown', onKey, true);
  window.visualViewport?.addEventListener('resize', fit);
  fit();
  paint();
  input.focus();
  getSelection().selectAllChildren(input);
  getSelection().collapseToEnd();
}
