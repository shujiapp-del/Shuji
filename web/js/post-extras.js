// Lo que puede llevar una publicación además del texto y la foto: una encuesta o la cita de otra.
import { api } from './core.js';
import { avatar, h, icon, nameWithMarks, shortTime, toast } from './dom.js';

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const left = (ms) => (ms < 3_600_000 ? `Quedan ${Math.max(1, Math.round(ms / 60_000))} min` : ms < 86_400_000 ? `Quedan ${Math.round(ms / 3_600_000)} h` : `Quedan ${plural(Math.round(ms / 86_400_000), 'día', 'días')}`);

/** La encuesta de una publicación: se vota tocando y, a partir de ahí, se ven los resultados. */
export function postPollEl(post) {
  const el = h('div', { class: 'ppoll' });
  const paint = () => {
    const p = post.poll;
    const open = p.options[0].votes === null;
    const top = Math.max(...p.options.map((o) => o.votes ?? 0));
    const share = (o) => (p.total ? Math.round((o.votes / p.total) * 100) : 0);
    el.replaceChildren(
      h('div', { class: 'ppoll-list', role: open ? 'group' : null, 'aria-label': 'Encuesta' }, ...p.options.map((o, i) => (open
        ? h('button', { class: 'ppoll-opt', type: 'button', onClick: () => vote(i) }, o.text)
        : h('div', { class: `ppoll-opt done${top > 0 && o.votes === top ? ' top' : ''}`, style: { '--p': `${share(o)}%` } }, h('span', null, o.text), p.choice === i && icon('check', 18), h('b', null, `${share(o)} %`))))),
      h('p', { class: 'ppoll-foot' }, `${plural(p.total, 'voto', 'votos')}, ${p.ended ? 'terminada' : left(p.endsAt - Date.now()).toLowerCase()}`));
  };
  const vote = async (choice) => {
    for (const b of el.querySelectorAll('button')) b.disabled = true;
    try { post.poll = (await api('POST', `/api/posts/${post.id}/vote`, { choice })).poll; } catch (err) { toast(err.message, true); }
    paint();
  };
  paint();
  return el;
}

/** La publicación citada, en una tarjeta pequeña que lleva a la de verdad. */
export function quotedEl(q, { link = true } = {}) {
  if (q.gone) return h('div', { class: 'fquote gone' }, 'Esta publicación ya no está disponible');
  const pic = q.kind === 'text' ? null : q.kind === 'video' ? (q.cover ? h('img', { src: q.cover, alt: '', loading: 'lazy' }) : h('span', { class: 'fq-vid' }, icon('play', 24))) : h('img', { src: `${q.media}?thumb=1&v=${q.thumbV ?? 0}`, alt: '', loading: 'lazy' });
  return h(link ? 'a' : 'div', { class: 'fquote', href: link ? `#/post/${q.id}` : null },
    h('span', { class: 'fq-t' },
      h('span', { class: 'fq-who' }, avatar(q.user, { size: 22 }), h('b', { class: 'with-marks' }, ...nameWithMarks(q.user.name, q.user)), h('time', null, shortTime(q.at))),
      h('span', { class: 'fq-cap' }, q.caption || (q.kind === 'video' ? 'Vídeo' : 'Foto'))),
    pic && h('span', { class: 'fq-pic' }, pic));
}

/** Escribir una encuesta. `value()` la da lista para enviar, o null si no hay; `ok()` dice si se puede publicar así. */
export function pollEditor(onChange) {
  const el = h('section', { class: 'pollx', hidden: true, 'aria-label': 'Encuesta' });
  let options = null; // null: sin encuesta
  let days = 1;
  const add = h('button', { class: 'btn soft small', type: 'button', onClick: () => { options.push(''); paint(options.length - 1); } }, icon('plus', 18), 'Añadir opción');
  function paint(focus = -1) {
    el.hidden = !options;
    if (!options) { el.replaceChildren(); onChange(); return; }
    const rows = options.map((v, i) => h('div', { class: 'pollx-row' },
      h('input', { type: 'text', maxlength: '40', placeholder: `Opción ${i + 1}`, 'aria-label': `Opción ${i + 1}`, value: v, autocomplete: 'off', onInput: (e) => { options[i] = e.target.value; onChange(); } }),
      options.length > 2 && h('button', { class: 'icon-btn', type: 'button', 'aria-label': `Quitar la opción ${i + 1}`, onClick: () => { options.splice(i, 1); paint(); } }, icon('close', 18))));
    el.replaceChildren(
      h('div', { class: 'pollx-head' }, h('b', null, 'Encuesta'), h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Quitar la encuesta', onClick: () => { options = null; paint(); } }, icon('close', 20))),
      ...rows,
      h('div', { class: 'pollx-foot' }, options.length < 4 ? add : h('span'),
        h('div', { class: 'pollx-days', role: 'radiogroup', 'aria-label': 'Cuánto dura' }, ...[[1, '1 día'], [3, '3 días'], [7, '7 días']].map(([n, label]) => h('button', { type: 'button', role: 'radio', 'aria-checked': String(n === days), onClick: () => { days = n; paint(); } }, label)))));
    if (focus >= 0) rows[focus].querySelector('input').focus();
    onChange();
  }
  const full = () => options.map((x) => x.trim()).filter(Boolean);
  return {
    el,
    open: () => { options ??= ['', '']; paint(0); },
    on: () => !!options,
    ok: () => !options || full().length >= 2,
    value: () => (options ? { options: full(), days } : null),
    set: (v) => { options = v ? [...v.options, '', ''].slice(0, Math.max(2, v.options.length)) : null; days = v?.days ?? 1; paint(); },
  };
}
