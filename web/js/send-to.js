// Elegir a quién se manda algo (compartir una publicación, reenviar uno o varios mensajes): la misma lista en todas partes.
import { api, store } from './core.js';
import { avatar, foldText, groupIcon, h, icon, toast } from './dom.js';
import { openSheet, sendToGroupChannel } from './sheet.js';

/** Fila de lista con avatar, nombre, línea secundaria y un elemento a la derecha (no navegable). */
export function personRow(lead, name, sub, trailing) {
  return h('div', { class: 'row', style: { cursor: 'default' } }, lead, h('div', { class: 'body' }, h('div', { class: 'name' }, name), h('div', { class: 'sub' }, sub)), trailing);
}

/** Botón «Enviar»: `send` devuelve true si se envió (false = se canceló). */
function sendChip(send) {
  const btn = h('button', { class: 'send-chip', type: 'button' }, 'Enviar');
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    try {
      if (await send()) btn.textContent = 'Enviado'; else btn.disabled = false;
    } catch (e) { toast(e.message, true); btn.disabled = false; }
  });
  return btn;
}

/** `bodies`: un mensaje o varios, en orden. `extra(close)`: otras formas de compartir, debajo de la lista. */
export function openSendTo(root, title, bodies, { extra, empty = 'Aún no tienes chats ni grupos.', onSent } = {}) {
  const all = [bodies].flat();
  const done = (ok) => { if (ok) onSent?.(); return ok; };
  const rows = [
    ...store.chats.map((c) => personRow(avatar(c.user, { size: 48 }), c.user.name, `@${c.user.username}`, sendChip(async () => {
      for (const body of all) await api('POST', `/api/chats/${encodeURIComponent(c.user.username)}/messages`, { body });
      return done(true);
    }))),
    ...store.groups.map((g) => personRow(groupIcon(g, 48), g.name, `${g.members} ${g.members === 1 ? 'miembro' : 'miembros'}`, sendChip(async () => done(await sendToGroupChannel(root, g, all))))),
  ];
  const none = h('p', { class: 'hint share-none', hidden: true }, 'Nadie con ese nombre.');
  const q = h('input', { type: 'search', placeholder: 'Buscar', 'aria-label': 'Buscar a quién enviarlo', autocomplete: 'off', onInput: () => {
    const text = foldText(q.value.trim());
    let some = false;
    for (const r of rows) { r.hidden = !foldText(r.textContent).includes(text); some ||= !r.hidden; }
    none.hidden = some;
  } });
  const close = openSheet(root, title, h('div', null,
    rows.length > 6 && h('div', { class: 'search-field' }, icon('search', 18), q),
    rows.length ? h('div', { class: 'list share-list' }, ...rows, none) : h('p', { class: 'hint' }, empty),
    extra?.(() => close())));
  return close;
}
