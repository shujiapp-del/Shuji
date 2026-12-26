// Filas de opciones (etiqueta, valor, flecha) y elección de una entre varias. Ver css/profile.css.
import { h, icon } from './dom.js';
import { openSheet } from './sheet.js';

const chev = () => h('span', { class: 'chev', 'aria-hidden': 'true' }, icon('back', 18));

/** Cabecera de una página que se abre encima de otra. */
export const pageHead = (title, back) => h('header', { class: 'top has-back' }, h('a', { class: 'icon-btn', href: back, 'aria-label': 'Volver' }, icon('back')), h('h1', null, title));

/** Fila que abre algo (`href` o `onClick`). `value` puede ser una función: así se repinta con `row.paint()`. */
export function optRow({ ic, label, value, href, target, onClick }) {
  const v = h('span', { class: 'vl' });
  const kids = [ic && icon(ic, 24), h('span', { class: 'lb' }, label), v, chev()];
  const row = href
    ? h('a', { class: 'opt', href, target, rel: target ? 'noopener' : null }, ...kids)
    : h('button', { class: 'opt', type: 'button', onClick }, ...kids);
  row.paint = () => { v.textContent = typeof value === 'function' ? value() : value ?? ''; };
  row.paint();
  return row;
}

/** Fila con interruptor. `set` puede devolver una promesa: si falla, el interruptor vuelve a su sitio. */
export function optSwitch({ label, sub, get, set, off }) {
  const btn = h('button', { class: 'switch', type: 'button', role: 'switch', 'aria-label': label, onClick: async () => {
    const want = !get();
    btn.setAttribute('aria-checked', String(want));
    btn.disabled = true;
    try { await set(want); } finally { btn.disabled = false; btn.setAttribute('aria-checked', String(get())); }
  } }, h('i'));
  btn.setAttribute('aria-checked', String(get()));
  btn.disabled = !!off;
  // Vale tocar cualquier punto de la fila, no solo el interruptor.
  return h('div', { class: 'opt sw', onClick: (e) => { if (!btn.contains(e.target)) btn.click(); } }, h('span', { class: 'tx' }, label, sub && h('small', null, sub)), btn);
}

export const optGroup = (...rows) => h('div', { class: 'opts' }, ...rows);

/** Hoja para elegir una opción: [{ id, label, sub }]. Al tocarla se elige y se cierra. */
export function pickOne(root, title, options, current, onPick, note) {
  const close = openSheet(root, title, h('div', null, h('div', { class: 'opts', role: 'radiogroup', 'aria-label': title }, ...options.map((o) => h('button', { class: 'opt', type: 'button', role: 'radio', 'aria-checked': String(o.id === current), onClick: () => { close(); onPick(o.id); } },
    h('span', { class: 'tx' }, o.label, o.sub && h('small', null, o.sub)), o.id === current && h('span', { class: 'ck' }, icon('check', 24))))), note && h('p', { class: 'opts-note' }, note)));
}

/** Hoja a pantalla completa con «Cancelar» a la izquierda y la acción a la derecha, para formularios. */
export function pageSheet(root, title, action, content) {
  const close = openSheet(root, title, content);
  const wrap = [...root.querySelectorAll('.sheet-wrap')].at(-1);
  wrap.classList.add('full');
  wrap.querySelector('.sheet-head').replaceWith(h('header', { class: 'edit-top' }, h('button', { class: 'txt-btn', type: 'button', onClick: close }, 'Cancelar'), h('h1', null, title), action));
  return close;
}

/** Texto largo dentro de una tarjeta, con la cuenta abajo cuando queda poco. `.value` da lo escrito. */
export function textBox({ label, placeholder, max, rows = 4, onInput }) {
  const left = h('span', { class: 'cnt', 'aria-live': 'polite' });
  const input = h('textarea', { rows: String(rows), maxlength: String(max), placeholder, 'aria-label': label, onInput: () => {
    const n = max - input.value.length;
    left.textContent = n <= 50 ? String(n) : '';
    onInput?.();
  } });
  return { input, el: h('label', { class: 'opts text-box' }, input, left), get value() { return input.value.trim(); } };
}
