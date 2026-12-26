// Buscador de Chats: conversaciones, grupos y mensajes, sin salir de la pantalla.
import { api, store } from './core.js';
import { avatar, foldText, groupIcon, h, icon, nameWithMarks, shortTime, toast } from './dom.js';

/** El trozo del mensaje donde está lo buscado, con lo buscado resaltado. */
function snippet(body, q) {
  const at = foldText(body).indexOf(foldText(q));
  if (at < 0 || foldText(body).length !== body.length) return [body];
  const from = at > 28 ? at - 20 : 0;
  return [`${from ? '…' : ''}${body.slice(from, at)}`, h('mark', null, body.slice(at, at + q.length)), body.slice(at + q.length)];
}

/** `rest`: lo que se esconde mientras se busca. Devuelve el campo y la lista de resultados. */
export function chatSearch(rest) {
  const results = h('div', { class: 'list cs-results', hidden: true });
  const input = h('input', { type: 'search', placeholder: 'Buscar', 'aria-label': 'Buscar chats y mensajes', autocomplete: 'off', enterkeyhint: 'search' });
  const cancel = h('button', { class: 'txt-btn', type: 'button', hidden: true, onClick: () => { input.value = ''; close(); } }, 'Cancelar');
  const el = h('div', { class: 'chats-search-wrap cs-bar' }, h('div', { class: 'search-field' }, icon('search', 18), input), cancel);
  let timer = 0;
  const show = (on) => {
    for (const x of rest()) x.classList.toggle('cs-off', on);
    results.hidden = !on;
    cancel.hidden = !on;
  };
  const close = () => { show(false); results.replaceChildren(); input.blur(); };
  const title = (text) => h('h2', { class: 'cs-title' }, text);
  const row = (href, pic, name, sub, at) => h('a', { class: 'row chat-row', href }, pic, h('div', { class: 'body' }, h('div', { class: 'name with-marks' }, ...name), h('div', { class: 'sub' }, ...sub)), at && h('div', { class: 'meta' }, h('span', null, shortTime(at))));
  const chatOf = (c) => row(`#/chat/${encodeURIComponent(c.user.username)}`, avatar(c.user, { size: 52, presence: true }), nameWithMarks(c.user.name, c.user), [`@${c.user.username}`]);
  const groupOf = (g) => row(`#/grupo/${g.id}`, groupIcon(g, 52), [g.name], [`${g.members} ${g.members === 1 ? 'miembro' : 'miembros'}`]);
  const msgOf = (m, q) => {
    if (m.kind === 'dm') return row(`#/chat/${encodeURIComponent(m.user.username)}/mensaje/${m.id}`, avatar(m.user, { size: 52 }), nameWithMarks(m.user.name, m.user), [m.mine ? 'Tú: ' : '', ...snippet(m.body, q)], m.at);
    const g = store.groups.find((x) => x.id === m.group.id) ?? { ...m.group, icon: '💬' };
    return row(`#/grupo/${m.group.id}/mensaje/${m.id}`, groupIcon(g, 52), [m.group.name], [`${m.mine ? 'Tú' : m.who}: `, ...snippet(m.body, q)], m.at);
  };

  const run = async () => {
    const q = input.value.trim();
    const key = foldText(q);
    const match = (...texts) => texts.some((t) => foldText(t).includes(key));
    const chats = store.chats.filter((c) => match(c.user.name, c.user.username));
    const groups = store.groups.filter((g) => match(g.name));
    const people = h('a', { class: 'row chat-row cs-people', href: '#/buscar' }, h('span', { class: 'cs-ic' }, icon('search', 22)), h('div', { class: 'body' }, h('div', { class: 'name' }, 'Buscar personas nuevas'), h('div', { class: 'sub' }, 'Por su nombre o su usuario')));
    const paint = (messages) => {
      const found = chats.length + groups.length + (messages?.length ?? 0);
      results.replaceChildren(
        ...(chats.length ? [title('Chats'), ...chats.map(chatOf)] : []),
        ...(groups.length ? [title('Grupos'), ...groups.map(groupOf)] : []),
        ...(messages?.length ? [title('Mensajes'), ...messages.map((m) => msgOf(m, q))] : []),
        ...(messages && !found ? [h('div', { class: 'list-note' }, h('b', null, `Nada con «${q}»`), h('span', null, 'Prueba con otra palabra o busca a la persona.'))] : []),
        people,
      );
    };
    if (q.length < 2) return paint(q ? [] : null);
    paint(null);
    try {
      const { messages } = await api('GET', `/api/search/messages?q=${encodeURIComponent(q)}`);
      if (input.value.trim() === q) paint(messages); // si ya se escribió otra cosa, esta respuesta no vale
    } catch (err) { toast(err.message, true); }
  };
  input.addEventListener('focus', () => { if (results.hidden) { show(true); run(); } });
  input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(run, 200); });
  input.addEventListener('keydown', (e) => { if (e.key === 'Escape') { input.value = ''; close(); } });
  return { el, results };
}
