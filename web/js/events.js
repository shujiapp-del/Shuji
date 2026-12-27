// Eventos de un grupo: la tarjeta en la conversación, su ficha con quién va, y crearlos o cambiarlos.
// Ver server/group-events.ts.
import { api, bus } from './core.js';
import { linkText } from './decor.js';
import { avatar, h, icon, toast } from './dom.js';
import { grew } from './msg-motion.js';
import { optGroup, pageSheet, textBox } from './options.js';
import { confirmSheet, openSheet } from './sheet.js';

const EVENT_RE = /^:event:(\d{1,9}):$/;
const ANSWERS = [['yes', 'Voy'], ['maybe', 'Quizá'], ['no', 'No voy']];
const states = new Map(); // «grupo:evento» -> lo último que se sabe de él (null: ya no existe)
const key = (gid, id) => `${gid}:${id}`;

const hour = (ts) => new Date(ts).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
const cap = (s) => s.replace(/^./, (c) => c.toUpperCase());
const daysTo = (ts) => Math.round((new Date(ts).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 86_400_000);
/** «Hoy, 21:00», «Mañana, 10:00» o «Sábado 2 de enero, 10:00». */
export function eventWhen(ts, short = false) {
  const d = daysTo(ts);
  if (d === 0) return `Hoy, ${hour(ts)}`;
  if (d === 1) return `Mañana, ${hour(ts)}`;
  const far = new Date(ts).getFullYear() !== new Date().getFullYear() && d > 60;
  return `${cap(new Date(ts).toLocaleDateString('es-ES', { weekday: short ? 'short' : 'long', day: 'numeric', month: short ? 'short' : 'long', ...(far ? { year: 'numeric' } : {}) }).replace(/[,.]/g, ''))}, ${hour(ts)}`;
}
function leftText(ts) {
  const ms = ts - Date.now();
  if (ms < -4 * 3_600_000) return 'Ya pasó';
  if (ms <= 0) return 'Ha empezado';
  if (ms < 3_600_000) return `Empieza en ${Math.max(1, Math.round(ms / 60_000))} min`;
  const d = daysTo(ts);
  return d === 0 ? `Empieza en ${Math.round(ms / 3_600_000)} h` : d === 1 ? 'Es mañana' : `Faltan ${d} días`;
}

/** La hoja de calendario: el mes pequeño y el día grande. */
const dateTile = (ts, off) => h('span', { class: `ev-date${off ? ' off' : ''}`, 'aria-hidden': 'true' },
  h('small', null, new Date(ts).toLocaleDateString('es-ES', { month: 'short' }).replace('.', '')), h('b', null, String(new Date(ts).getDate())));

const going = (ev) => {
  const { yes, maybe } = ev.counts;
  return [yes ? `${yes} ${yes === 1 ? 'va' : 'van'}` : 'Nadie ha confirmado', maybe ? `${maybe} quizá` : ''].filter(Boolean).join(', ');
};

const answerBar = (gid, ev, after) => h('div', { class: 'ev-answers', role: 'group', 'aria-label': '¿Vas a ir?' }, ...ANSWERS.map(([id, label]) => h('button', { type: 'button', 'aria-pressed': String(ev.mine === id), onClick: async (e) => {
  e.stopPropagation();
  const was = ev.mine;
  const next = was === id ? null : id;
  // Se ve al momento; si falla, vuelve a como estaba.
  states.set(key(gid, ev.id), { ...ev, mine: next, counts: { ...ev.counts, ...(was ? { [was]: ev.counts[was] - 1 } : {}), ...(next ? { [next]: ev.counts[next] + 1 - (next === was ? 1 : 0) } : {}) } });
  bus.emit('eventstate', { gid, id: ev.id });
  try { states.set(key(gid, ev.id), (await api('POST', `/api/groups/${gid}/events/${ev.id}/rsvp`, { answer: next })).event); } catch (err) { states.set(key(gid, ev.id), ev); toast(err.message, true); }
  bus.emit('eventstate', { gid, id: ev.id });
  after?.();
} }, label)));

const load = (gid, id) => api('GET', `/api/groups/${gid}/events/${id}`).then((d) => states.set(key(gid, id), d.event), (err) => { if (err.status === 404) states.set(key(gid, id), null); }).then(() => bus.emit('eventstate', { gid, id }));
// Alguien contestó o cambió algo: solo se vuelve a pedir lo que ya estaba en pantalla.
bus.on('group', (ev) => { if (ev.event === 'groupevent' && states.has(key(ev.group, ev.ev))) load(ev.group, ev.ev); });

/** La tarjeta de un evento dentro de la conversación, o null si el mensaje es otra cosa. */
export function eventEl(body, gid, root) {
  const m = EVENT_RE.exec(body ?? '');
  if (!m) return null;
  const id = Number(m[1]);
  const el = h('div', { class: 'ev-card' });
  const paint = () => {
    const ev = states.get(key(gid, id));
    if (ev === undefined) return el.replaceChildren(h('div', { class: 'ev-top' }, h('span', { class: 'ev-date' }), h('span', { class: 'ev-t' }, h('b', null, 'Evento'), h('small', null, 'Cargando…'))));
    if (ev === null) { el.classList.add('gone'); return el.replaceChildren(icon('calendar', 20), 'Este evento ya no está disponible'); }
    const past = ev.startsAt < Date.now() - 4 * 3_600_000;
    el.classList.toggle('off', ev.cancelled || past);
    el.replaceChildren(...[
      h('button', { class: 'ev-top', type: 'button', 'aria-label': `Evento: ${ev.title}`, onClick: () => openEvent(root, gid, id) }, dateTile(ev.startsAt, ev.cancelled || past),
        h('span', { class: 'ev-t' }, h('b', null, ev.title), h('small', null, ev.cancelled ? 'Cancelado' : eventWhen(ev.startsAt, true)), ev.place && h('small', { class: 'ev-place' }, icon('map-pin', 14), h('span', null, ev.place)))),
      !ev.cancelled && h('button', { class: 'ev-who', type: 'button', onClick: () => openEvent(root, gid, id) }, ev.faces.length > 0 && h('span', { class: 'ev-faces' }, ...ev.faces.slice(0, 3).map((u) => avatar(u, { size: 24 }))), h('span', null, going(ev))),
      !ev.cancelled && !past && answerBar(gid, ev)].filter(Boolean));
    grew(el);
  };
  paint();
  if (!states.has(key(gid, id))) load(gid, id);
  const off = bus.on('eventstate', (x) => { if (!el.isConnected && el.dataset.seen) return off(); el.dataset.seen = '1'; if (x.id === id && String(x.gid) === String(gid)) paint(); });
  return el;
}

/** Para guardarlo en el calendario del teléfono: un archivo .ics, que entienden todos. */
function saveToCalendar(ev, gid) {
  const stamp = (ts) => new Date(ts).toISOString().replace(/[-:]|\.\d{3}/g, '');
  const esc = (s) => s.replace(/[\\;,]/g, '\\$&').replace(/\n/g, '\\n');
  const text = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Shuji//ES', 'BEGIN:VEVENT', `UID:evento-${gid}-${ev.id}@shuji`, `DTSTAMP:${stamp(Date.now())}`, `DTSTART:${stamp(ev.startsAt)}`, `DTEND:${stamp(ev.startsAt + 7_200_000)}`,
    `SUMMARY:${esc(ev.title)}`, ev.place && `LOCATION:${esc(ev.place)}`, ev.detail && `DESCRIPTION:${esc(ev.detail)}`, 'END:VEVENT', 'END:VCALENDAR'].filter(Boolean).join('\r\n');
  const url = URL.createObjectURL(new Blob([text], { type: 'text/calendar' }));
  h('a', { href: url, download: `${ev.title.replace(/[^\p{L}\p{N} _-]/gu, '').trim() || 'evento'}.ics` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** La ficha: cuándo, dónde, quién va, y lo que puede hacer quien la mira. */
export function openEvent(root, gid, id) {
  const box = h('div', { class: 'ev-page' });
  const close = openSheet(root, 'Evento', box, { onClose: () => off() });
  const act = (ic, label, run, danger) => h('button', { class: `opt${danger ? ' danger' : ''}`, type: 'button', onClick: run }, icon(ic, 24), h('span', { class: 'lb' }, label));
  const line = (ic, ...kids) => h('div', { class: 'ev-line' }, icon(ic, 22), h('div', null, ...kids));
  const paint = () => {
    const ev = states.get(key(gid, id));
    if (ev === null) return box.replaceChildren(h('div', { class: 'empty' }, h('h2', null, 'Ya no está'), h('p', null, 'Este evento se borró.')));
    if (!ev?.people) return;
    const past = ev.startsAt < Date.now() - 4 * 3_600_000;
    const people = ANSWERS.filter(([a]) => ev.people[a].length).map(([a, label]) => [h('h3', null, `${{ yes: 'Van', maybe: 'Quizá', no: 'No van' }[a] ?? label} · ${ev.people[a].length}`),
      h('div', { class: 'ev-people' }, ...ev.people[a].map((u) => h('a', { href: `#/u/${encodeURIComponent(u.username)}` }, avatar(u, { size: 40 }), h('b', null, u.name))))]);
    box.replaceChildren(...[
      h('div', { class: 'ev-head' }, dateTile(ev.startsAt, ev.cancelled || past), h('div', null, h('h2', null, ev.title), h('p', null, ev.cancelled ? 'Cancelado' : leftText(ev.startsAt)))),
      line('clock', eventWhen(ev.startsAt)),
      ev.place && line('map-pin', h('a', { href: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(ev.place)}`, target: '_blank', rel: 'noopener noreferrer' }, ev.place)),
      ev.detail && line('info', ...linkText(ev.detail)),
      ev.by && line('user', 'Lo organiza ', h('b', null, ev.by.name)),
      !ev.cancelled && !past && answerBar(gid, ev, () => load(gid, id)),
      ...people.flat(),
      !ev.cancelled && !past && optGroup(...[act('calendar', 'Guardar en mi calendario', () => saveToCalendar(ev, gid)),
        ev.canManage && act('edit', 'Cambiar', () => { close(); openEventForm(root, gid, { ev }); })].filter(Boolean)),
      !ev.cancelled && !past && ev.canManage && optGroup(act('close', 'Cancelar el evento', () => confirmSheet(root, { title: `¿Cancelar «${ev.title}»?`, text: 'Quien había dicho que iba verá que se ha cancelado.', action: 'Cancelar el evento', onYes: async () => {
        states.set(key(gid, id), (await api('DELETE', `/api/groups/${gid}/events/${id}`)).event);
        bus.emit('eventstate', { gid, id });
      } }), true))].filter(Boolean));
  };
  const off = bus.on('eventstate', (x) => { if (x.id === id && String(x.gid) === String(gid)) paint(); });
  paint();
  load(gid, id);
  return close;
}

/** Crear un evento en un canal o cambiar uno que ya existe. */
export function openEventForm(root, gid, { ev = null, channel = null } = {}) {
  const pad = (n) => String(n).padStart(2, '0');
  const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const start = ev ? new Date(ev.startsAt) : (() => { const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(20, 0, 0, 0); return d; })();
  const input = (o) => h('input', { autocomplete: 'off', onInput: () => check(), ...o });
  const title = input({ maxlength: '80', placeholder: 'Cena, ruta, partido…', value: ev?.title ?? '' });
  const day = input({ type: 'date', min: iso(new Date()), value: iso(start) });
  const time = input({ type: 'time', value: `${pad(start.getHours())}:${pad(start.getMinutes())}` });
  const place = input({ maxlength: '80', placeholder: 'Opcional', value: ev?.place ?? '' });
  const detail = textBox({ label: 'Detalles', placeholder: 'Detalles: qué llevar, dónde quedamos…', max: 500, rows: 3 });
  detail.input.value = ev?.detail ?? '';
  const error = h('p', { class: 'error', role: 'alert' });
  const at = () => +new Date(`${day.value}T${time.value}`);
  const field = (label, el) => h('label', { class: 'opt field' }, h('span', { class: 'lb' }, label), el);
  const go = h('button', { class: 'txt-btn go', type: 'button', onClick: async () => {
    go.disabled = true;
    error.textContent = '';
    try {
      const data = { title: title.value.trim(), startsAt: at(), place: place.value.trim(), detail: detail.value };
      const d = ev ? await api('PATCH', `/api/groups/${gid}/events/${ev.id}`, data) : await api('POST', `/api/groups/${gid}/events`, { ...data, channel });
      states.set(key(gid, d.event.id), d.event);
      bus.emit('eventstate', { gid, id: d.event.id });
      close();
    } catch (err) { error.textContent = err.message; check(); }
  } }, ev ? 'Guardar' : 'Crear');
  const check = () => {
    const past = Number.isFinite(at()) && at() < Date.now() - 60_000 && at() !== ev?.startsAt;
    error.textContent = past ? 'Esa hora ya ha pasado' : '';
    go.disabled = !title.value.trim() || !Number.isFinite(at()) || past;
  };
  const close = pageSheet(root, ev ? 'Cambiar evento' : 'Nuevo evento', go, h('div', { class: 'fnew' }, optGroup(field('Nombre', title), field('Día', day), field('Hora', time), field('Lugar', place)), detail.el, error));
  check();
  if (!ev) setTimeout(() => title.focus(), 60);
}

/** Los próximos eventos de un grupo, para su página y para el panel de miembros. Vacío si no hay ninguno. */
export function upcomingEvents(root, gid, { onCount } = {}) {
  const el = h('div', { class: 'ev-next', hidden: true });
  const paint = (events) => {
    el.hidden = !events.length;
    onCount?.(events.length);
    el.replaceChildren(...events.slice(0, 5).map((ev) => h('button', { class: 'ev-row', type: 'button', onClick: () => openEvent(root, gid, ev.id) }, dateTile(ev.startsAt), h('span', { class: 'ev-t' }, h('b', null, ev.title), h('small', null, `${eventWhen(ev.startsAt)} · ${going(ev)}`)))));
  };
  const reload = () => api('GET', `/api/groups/${gid}/events`).then((d) => { for (const e of d.events) if (!states.get(key(gid, e.id))) states.set(key(gid, e.id), e); paint(d.events); }).catch(() => {});
  reload();
  return { el, reload };
}
