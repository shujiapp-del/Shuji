// Elegir a quién se manda algo (compartir una publicación, reenviar uno o varios mensajes): la misma lista en todas partes.
import { api, store } from './core.js';
import { avatar, foldText, groupIcon, h, icon, toast } from './dom.js';
import { openSheet, sendToGroupChannel } from './sheet.js';

/** Fila de lista con avatar, nombre, línea secundaria y un elemento a la derecha (no navegable). */
export function personRow(lead, name, sub, trailing) {
  return h('div', { class: 'row', style: { cursor: 'default' } }, lead, h('div', { class: 'body' }, h('div', { class: 'name' }, name), h('div', { class: 'sub' }, sub)), trailing);
}

/** Botón «Enviar»: `send` devuelve true si se envió (false = se canceló). `attrs`: el color de esa conversación
 *  (data-bond o el color del grupo); 2-ene, tarde: el botón es neutro y, al enviar, «Enviado» se llena de ese color. */
function sendChip(send, attrs = {}) {
  const btn = h('button', { class: 'send-chip', type: 'button', ...attrs }, 'Enviar');
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    try {
      if (await send()) { btn.textContent = 'Enviado'; btn.classList.add('sent'); } else btn.disabled = false;
    } catch (e) { toast(e.message, true); btn.disabled = false; }
  });
  return btn;
}

/** `bodies`: un mensaje o varios, en orden. `extra(close)`: otras formas de compartir, debajo de la lista. */
export function openSendTo(root, title, bodies, { extra, empty = 'Aún no tienes chats ni grupos.', onSent } = {}) {
  const all = [bodies].flat();
  const done = (ok) => { if (ok) onSent?.(); return ok; };
  // 2-ene: un mensaje opcional que va detrás de lo compartido («mira esto»), como en Instagram.
  const note = h('input', { class: 'share-note', type: 'text', maxlength: '500', placeholder: 'Escribe un mensaje…', 'aria-label': 'Mensaje para acompañarlo (opcional)', autocomplete: 'off', enterkeyhint: 'done' });
  const withNote = () => { const t = note.value.trim(); return t ? [...all, t] : all; };
  const toPerson = (u, link) => sendChip(async () => {
    for (const body of withNote()) await api('POST', `/api/chats/${encodeURIComponent(u.username)}/messages`, { body });
    return done(true);
  }, { 'data-bond': link?.tier ?? 0 });
  const rows = [
    ...store.chats.map((c) => personRow(avatar(c.user, { size: 48 }), c.user.name, `@${c.user.username}`, toPerson(c.user, c.link))),
    ...store.groups.map((g) => personRow(groupIcon(g, 48), g.name, `${g.members} ${g.members === 1 ? 'miembro' : 'miembros'}`, sendChip(async () => done(await sendToGroupChannel(root, g, withNote())), { 'data-group': '1', style: { '--g': g.color } }))),
  ];
  // Antes solo se podía mandar a quien ya tenía un chat abierto: al escribir, también sale cualquier cuenta.
  const known = new Set([store.me.username, ...store.chats.map((c) => c.user.username)]);
  const found = h('div', { class: 'list share-list share-found' });
  const none = h('p', { class: 'hint share-none', hidden: true }, 'Nadie con ese nombre.');
  let seq = 0;
  let timer = 0;
  const q = h('input', { type: 'search', placeholder: 'Buscar', 'aria-label': 'Buscar a quién enviarlo', autocomplete: 'off', autocapitalize: 'none', onInput: () => {
    const text = foldText(q.value.trim().replace(/^@/, ''));
    let some = false;
    for (const r of rows) { r.hidden = !foldText(r.textContent).includes(text); some ||= !r.hidden; }
    none.hidden = some || text.length >= 2; // con 2 letras o más, «nadie» se decide cuando responda la búsqueda
    found.replaceChildren();
    clearTimeout(timer);
    const my = ++seq;
    if (text.length < 2) return;
    timer = setTimeout(async () => {
      try {
        const { users } = await api('GET', `/api/users?q=${encodeURIComponent(text)}`);
        if (my !== seq) return;
        const more = users.filter((u) => !known.has(u.username)).slice(0, 8);
        found.replaceChildren(...more.map((u) => personRow(avatar(u, { size: 48 }), u.name, `@${u.username}`, toPerson(u))));
        none.hidden = some || more.length > 0;
      } catch { if (my === seq) none.hidden = some; /* sin conexión: se queda la lista de chats */ }
    }, 200);
  } });
  const close = openSheet(root, title, h('div', null,
    h('div', { class: 'search-field' }, icon('search', 18), q),
    rows.length ? h('div', { class: 'list share-list' }, ...rows) : h('p', { class: 'hint' }, empty),
    found, none,
    h('div', { class: 'share-note-wrap' }, note),
    extra?.(() => close())));
  return close;
}
