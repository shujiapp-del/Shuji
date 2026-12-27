// Lo que se abre desde el menú de una conversación, igual en los chats y en los grupos: buscar, fotos y vídeos,
// fijados, destacados y mensajes programados.
import { api } from './core.js';
import { openPhotoViewer, photoOf } from './chat-photo.js';
import { findLinks, openLink } from './decor.js';
import { sizeText } from './file-msg.js';
import { avatar, dayLabel, emptyArt, foldText, h, hour, icon, shortTime, toast } from './dom.js';
import { fileOf, previewEl } from './msg-kinds.js';
import { optGroup } from './options.js';
import { openSheet } from './sheet.js';

/** El trozo del mensaje donde está lo buscado, con lo buscado resaltado. */
export function snippet(body, q, lead = 28) {
  const at = foldText(body).indexOf(foldText(q));
  if (at < 0 || foldText(body).length !== body.length) return [body];
  const from = at > lead ? body.lastIndexOf(' ', at - Math.round(lead * 0.7)) + 1 : 0; // empieza en una palabra entera
  return [`${from ? '…' : ''}${body.slice(from, at)}`, h('mark', null, body.slice(at, at + q.length)), body.slice(at + q.length)];
}

const empty = (art, title, text) => h('div', { class: 'empty ct-empty' }, emptyArt(art), h('h2', null, title), text && h('p', null, text));

/** Un mensaje en una lista: quién, cuándo y qué. `who(m)` da { user, name }; `end` es un botón opcional a la derecha. */
function msgRow(m, { who, text, onClick, end }) {
  const { user, name } = who(m);
  return h('div', { class: 'ct-row' },
    h('button', { type: 'button', onClick }, avatar(user, { size: 44 }),
      h('span', { class: 'ct-t' }, h('span', { class: 'ct-top' }, h('b', null, name), h('time', { datetime: new Date(m.at).toISOString() }, shortTime(m.at))), h('span', { class: 'ct-body' }, ...text))),
    end);
}

/** Buscar en la conversación. `path` es la ruta que busca y `go(m)` lleva al mensaje. */
export function openFind(root, { path, who, go }) {
  const input = h('input', { type: 'search', placeholder: 'Buscar mensajes', 'aria-label': 'Buscar en esta conversación', autocomplete: 'off', enterkeyhint: 'search' });
  const results = h('div', { class: 'ct-list' });
  const close = openSheet(root, 'Buscar', h('div', { class: 'ct-tall' }, h('div', { class: 'search-field' }, icon('search', 18), input), results));
  let timer = 0;
  const run = async () => {
    const q = input.value.trim();
    if (q.length < 2) return void results.replaceChildren(empty('search', 'Busca en esta conversación', 'Escribe una palabra y toca el resultado para ir a ese mensaje.'));
    try {
      const { messages } = await api('GET', `${path}?q=${encodeURIComponent(q)}`);
      if (input.value.trim() !== q) return; // llegó tarde: ya hay otra búsqueda en marcha
      results.replaceChildren(...(messages.length ? messages.map((m) => msgRow(m, { who, text: snippet(m.body, q), onClick: () => { close(); go(m); } })) : [empty('search', `Nada con «${q}»`)]));
    } catch (err) { toast(err.message, true); }
  };
  input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(run, 200); });
  run();
  setTimeout(() => input.focus(), 60);
}

/** Fijados o destacados. `load()` da los mensajes y `remove(m)`, si está, los quita de la lista. */
export async function openMessages(root, { title, art, none, load, who, go, remove, removeLabel }) {
  const box = h('div', { class: 'ct-list' });
  const close = openSheet(root, title, box);
  const paint = (list) => box.replaceChildren(...(list.length ? list.map((m) => msgRow(m, { who, text: previewEl(m.body), onClick: () => { close(); go(m); },
    end: remove && h('button', { class: 'icon-btn', type: 'button', 'aria-label': removeLabel, onClick: async () => { try { await remove(m); paint(list.filter((x) => x !== m)); } catch (err) { toast(err.message, true); } } }, icon('close', 20)) })) : [empty(art, none[0], none[1])]));
  try { paint(await load()); } catch (err) { close(); toast(err.message, true); }
}

/** Lo compartido en la conversación: fotos y vídeos por meses (con más al llegar abajo) y, en otra pestaña, los enlaces. */
export async function openGallery(root, { path, who, go }) {
  const all = [];
  let more = true;
  let busy = false;
  const box = h('div', { class: 'ct-gal' });
  const end = h('div', { 'aria-hidden': 'true' });
  const month = (at) => { const t = new Date(at).toLocaleDateString('es-ES', { month: 'long', year: 'numeric' }); return t[0].toUpperCase() + t.slice(1).replace(' de ', ' '); };
  const next = async () => {
    if (busy || !more) return;
    busy = true;
    try {
      const last = all.at(-1);
      const d = await api('GET', `${path}${last ? `?before=${last.id}` : ''}`);
      more = d.more && d.images.length > 0;
      let grid = box.querySelector('.gal:last-of-type');
      for (const x of d.images) {
        const at = all.length;
        const item = { id: x.id, photo: photoOf(x.body), who: who(x).name, at: x.at };
        if (!all.length || month(all.at(-1).at) !== month(x.at)) box.insertBefore(h('h3', { class: 'opts-title' }, month(x.at)), end), box.insertBefore(grid = h('div', { class: 'gal' }), end);
        all.push(item);
        grid.append(h('button', { type: 'button', 'aria-label': `${item.photo.video ? 'Vídeo' : 'Foto'} de ${item.who}`, onClick: () => openPhotoViewer(all, at) }, h('img', { src: item.photo.src, alt: '', loading: 'lazy' }), item.photo.secs && h('i', { 'aria-hidden': 'true' }, icon('play', 22))));
      }
      if (!all.length) box.replaceChildren(empty('image', 'Todavía no hay fotos', 'Las fotos y los vídeos que os mandéis aparecerán aquí.'));
    } catch (err) { more = false; toast(err.message, true); }
    busy = false;
  };
  box.append(end);
  const watch = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && next(), { rootMargin: '400px' });
  const line = (m, ic, title, sub, attrs) => h('div', { class: 'ct-row' },
    h(attrs.href ? 'a' : 'button', { class: 'ct-item', type: attrs.href ? null : 'button', ...attrs }, h('span', { class: 'ct-ic' }, icon(ic, 22)), h('span', { class: 'ct-t' }, h('span', { class: 'ct-top' }, h('b', null, title), h('time', { datetime: new Date(m.at).toISOString() }, shortTime(m.at))), h('span', { class: 'ct-body' }, `${who(m).name}: ${sub}`))),
    h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Ver el mensaje', onClick: () => { close(); go(m); } }, icon('chat', 20)));
  const loadLinks = async (pane) => {
    const find = path.replace(/images$/, 'search');
    const lists = await Promise.all(['http', 'www.'].map((q) => api('GET', `${find}?q=${q}`)));
    const seen = new Map(lists.flatMap((l) => l.messages).map((m) => [m.id, m]));
    const rows = [...seen.values()].sort((a, b) => b.id - a.id).flatMap((m) => findLinks(m.body).map(({ url }) => line(m, 'link', url.hostname.replace(/^www\./, ''), url.href.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, ''), { onClick: () => openLink(url) })));
    pane.replaceChildren(...(rows.length ? rows : [empty('link', 'Todavía no hay enlaces', 'Las direcciones web que os mandéis aparecerán aquí.')]));
  };
  const loadFiles = async (pane) => {
    const { files } = await api('GET', path.replace(/images$/, 'files'));
    pane.replaceChildren(...(files.length ? files.map((m) => { const f = fileOf(m.body); return line(m, 'file', f.name, sizeText(f.size), { href: f.href, download: f.name }); }) : [empty('file', 'Todavía no hay documentos', 'Los archivos que os mandéis aparecerán aquí.')]));
  };
  // Cada pestaña se pide la primera vez que se abre.
  const panes = [['Fotos', box], ['Documentos', h('div', { class: 'ct-list', hidden: true }), loadFiles], ['Enlaces', h('div', { class: 'ct-list', hidden: true }), loadLinks]];
  const tabs = h('div', { class: 'txt-tabs', role: 'tablist' }, ...panes.map((p, i) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(i === 0), onClick: async (e) => {
    for (const t of tabs.children) t.setAttribute('aria-selected', String(t === e.currentTarget));
    for (const [, pane] of panes) pane.hidden = pane !== p[1];
    if (!p[2] || p.asked) return;
    p.asked = true;
    try { await p[2](p[1]); } catch (err) { p.asked = false; toast(err.message, true); }
  } }, p[0])));
  const close = openSheet(root, 'Compartido aquí', h('div', { class: 'ct-shared' }, tabs, ...panes.map((p) => p[1])), { onClose: () => watch.disconnect() });
  await next();
  watch.observe(end);
}

// ---------- mensajes programados ----------
const atTime = (days, hours) => { const d = new Date(); d.setDate(d.getDate() + days); d.setHours(hours, 0, 0, 0); return d; };
const whenText = (d) => `${dayLabel(+d)}, ${hour(+d)}`;
/** «Hoy» o «Mañana» y la hora; más lejos, la fecha. */
export function futureText(ts) {
  const days = Math.round((new Date(ts).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 86_400_000);
  if (days === 1) return `Mañana, ${hour(ts)}`;
  return days <= 0 ? whenText(new Date(ts)) : `${new Date(ts).toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric', month: 'short' })}, ${hour(ts)}`;
}

/** Elegir cuándo se envía lo que está escrito. */
export const openSchedule = (root, send) => openWhen(root, { title: 'Programar mensaje', action: 'Programar', done: 'Se enviará', run: send });

/** «Recordármelo»: el mensaje vuelve a su hora, en Actividad y en el teléfono. `kind`: 'chat' o 'group'. */
export const openReminder = (root, kind, m) => openWhen(root, { title: 'Recordármelo', action: 'Guardar', done: 'Te lo recordaremos', run: (at) => api('POST', '/api/me/reminders', { kind, message: m.id, at }) });

/** Lo que he pedido que me recuerden, lo más próximo primero. */
export const openReminders = (root, onChange = () => {}) => openScheduled(root, {
  title: 'Recordatorios', none: ['Sin recordatorios', 'Mantén pulsado un mensaje y elige «Recordármelo» para que vuelva cuando te haga falta.'], dropLabel: 'Quitar este recordatorio', dropped: 'Recordatorio quitado',
  load: async () => (await api('GET', '/api/me/reminders')).reminders.map((r) => ({ ...r, sendAt: r.at, href: r.group ? `#/grupo/${encodeURIComponent(r.group)}/mensaje/${r.message}` : `#/chat/${encodeURIComponent(r.chat)}/mensaje/${r.message}`, where: r.name })),
  drop: async (id) => { await api('DELETE', `/api/me/reminders/${id}`); onChange(); },
});

/** Horas sueltas a un toque o una fecha concreta. `run(ms)` lo guarda; la hoja se cierra si sale bien. */
function openWhen(root, { title, action, done, run }) {
  const pad = (n) => String(n).padStart(2, '0');
  const soon = new Date(Date.now() + 3_600_000);
  const quick = [['En una hora', soon], new Date().getHours() < 20 && ['Esta noche', atTime(0, 21)], ['Mañana por la mañana', atTime(1, 9)], ['Mañana por la tarde', atTime(1, 17)]].filter(Boolean);
  const pick = async (date) => {
    if (!(+date > Date.now())) return toast('Elige una hora que no haya pasado', true);
    try { await run(+date); close(); toast(`${done} ${futureText(+date).replace(/^./, (c) => c.toLowerCase())}`); } catch (err) { toast(err.message, true); }
  };
  const day = h('input', { type: 'date', 'aria-label': 'Día', min: `${soon.getFullYear()}-${pad(soon.getMonth() + 1)}-${pad(soon.getDate())}`, value: `${soon.getFullYear()}-${pad(soon.getMonth() + 1)}-${pad(soon.getDate())}` });
  const time = h('input', { type: 'time', 'aria-label': 'Hora', value: `${pad(soon.getHours())}:${pad(soon.getMinutes())}` });
  const field = (label, el) => h('label', { class: 'opt field' }, h('span', { class: 'lb' }, label), el);
  const close = openSheet(root, title, h('div', { class: 'opts-menu' },
    optGroup(...quick.map(([label, date]) => h('button', { class: 'opt', type: 'button', onClick: () => pick(date) }, h('span', { class: 'lb' }, label), h('span', { class: 'vl' }, hour(+date))))),
    h('h2', { class: 'opts-title' }, 'Otro momento'),
    optGroup(field('Día', day), field('Hora', time)),
    h('button', { class: 'btn primary block', type: 'button', onClick: () => pick(new Date(`${day.value}T${time.value}`)) }, action)));
}

/** Los mensajes que esperan su hora, con la opción de quitarlos. `drop(id)` lo cancela en el servidor. */
export async function openScheduled(root, { load, drop, title = 'Mensajes programados', dropLabel = 'Cancelar este mensaje', dropped = 'Mensaje cancelado', none = ['Nada programado', 'Escribe un mensaje y mantén pulsado el botón de enviar para elegir cuándo sale.'] }) {
  const box = h('div', { class: 'ct-list' });
  const close = openSheet(root, title, box);
  const paint = (list) => box.replaceChildren(...(list.length ? list.map((s) => h('div', { class: 'ct-row' },
    h(s.href ? 'a' : 'div', { class: 'ct-item', href: s.href, onClick: s.href && (() => close()) }, h('span', { class: 'ct-ic' }, icon('clock', 22)), h('span', { class: 'ct-t' }, h('b', null, futureText(s.sendAt)), h('span', { class: 'ct-body' }, ...previewEl(s.body)), s.where && h('small', null, s.where))),
    h('button', { class: 'icon-btn', type: 'button', 'aria-label': dropLabel, onClick: async () => { try { await drop(s.id); paint(list.filter((x) => x !== s)); toast(dropped); } catch (err) { toast(err.message, true); } } }, icon('trash', 20)))) : [empty('clock', ...none)]));
  try { paint(await load()); } catch (err) { close(); toast(err.message, true); }
}
