// Dar formato al escribir, con los mismos signos que WhatsApp: *negrita*, _cursiva_, ~tachado~, `código` y «> » para citar.
import { linkText } from './decor.js';
import { h } from './dom.js';
import { MARK } from './marks.js';

const TAGS = { '*': 'strong', _: 'em', '~': 's', '`': 'code' };
function style(text) {
  const m = MARK.exec(text);
  if (!m) return text ? [text] : [];
  const at = m.index + m[1].length;
  return [text.slice(0, at), h(TAGS[m[2]], null, ...(m[2] === '`' ? [m[3]] : style(m[3]))), ...style(text.slice(at + m[3].length + 2))].filter((x) => x !== '');
}
const inline = (text) => [linkText(text)].flat().flatMap((x) => (typeof x === 'string' ? style(x) : [x]));

/** El texto de un mensaje, con sus enlaces y su formato. */
export function rich(text) {
  if (!/[*_~`>]/.test(text)) return linkText(text);
  const out = [];
  let quote = [];
  let plain = [];
  const flushPlain = () => { if (plain.length) out.push(...inline(plain.join('\n'))); plain = []; };
  const flushQuote = () => { if (quote.length) out.push(h('blockquote', null, ...inline(quote.join('\n')))); quote = []; };
  for (const line of text.split('\n')) {
    const q = /^> ?(\S.*)$/.exec(line);
    if (q) { flushPlain(); quote.push(q[1]); } else { flushQuote(); plain.push(line); }
  }
  flushPlain();
  flushQuote();
  return out;
}
/** Con texto seleccionado sale una barrita encima del cuadro; en un ordenador, también Ctrl+B y Ctrl+I. */
export function formatBar(input) {
  const wrap = (mark) => {
    const { selectionStart: a, selectionEnd: z, value } = input;
    if (a === z) return;
    const raw = value.slice(a, z);
    const text = raw.trim();
    if (!text) return;
    const from = a + raw.indexOf(text);
    const to = from + text.length;
    const on = value[from - 1] === mark && value[to] === mark; // ya lo tenía: se quita
    input.setRangeText(on ? text : `${mark}${text}${mark}`, on ? from - 1 : from, on ? to + 1 : to, 'end');
    const start = on ? from - 1 : from + 1;
    input.setSelectionRange(start, start + text.length);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.focus();
  };
  const btn = (mark, label, face) => h('button', { type: 'button', 'aria-label': label, title: label, onPointerdown: (e) => e.preventDefault(), onClick: () => wrap(mark) }, face);
  const bar = h('div', { class: 'fmt-bar', role: 'toolbar', 'aria-label': 'Formato', hidden: true },
    btn('*', 'Negrita', h('b', null, 'N')), btn('_', 'Cursiva', h('i', null, 'C')), btn('~', 'Tachado', h('s', null, 'T')), btn('`', 'Código', h('code', null, '</>')));
  const watch = () => { bar.hidden = document.activeElement !== input || input.selectionStart === input.selectionEnd || !input.value.slice(input.selectionStart, input.selectionEnd).trim(); };
  for (const ev of ['select', 'keyup', 'pointerup', 'blur', 'input']) input.addEventListener(ev, () => setTimeout(watch));
  input.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
    const mark = { b: '*', i: '_' }[e.key.toLowerCase()];
    if (mark) { e.preventDefault(); wrap(mark); }
  });
  return bar;
}
