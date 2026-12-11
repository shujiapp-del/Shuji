// Mensajes anónimos a un perfil, al estilo de la caja de preguntas de Instagram.
import { api, bus, store } from './core.js';
import { h, icon, shortTime, toast } from './dom.js';
import { openSheet } from './views-groups.js';

/** Hoja para escribir un mensaje anónimo a otra persona. */
export function openAnonSend(root, user) {
  const area = h('textarea', { class: 'input anon-area', maxlength: '300', rows: '4', placeholder: 'Escribe tu mensaje…', 'aria-label': 'Mensaje anónimo' });
  const count = h('span', { class: 'hint' }, '0/300');
  const error = h('p', { class: 'error', role: 'alert' });
  area.addEventListener('input', () => { count.textContent = `${area.value.length}/300`; error.textContent = ''; });
  const send = h('button', { class: 'btn primary block', type: 'button', onClick: async () => {
    const body = area.value.trim();
    if (body.length < 2) { error.textContent = 'Escribe un mensaje'; return; }
    send.disabled = true; error.textContent = '';
    try {
      await api('POST', `/api/anon/send/${encodeURIComponent(user.username)}`, { body });
      close();
      toast('Enviado. Nadie sabrá que fuiste tú');
    } catch (err) { error.textContent = err.message; send.disabled = false; }
  } }, 'Enviar');
  const close = openSheet(root, 'Mensaje anónimo', h('div', { class: 'stack anon-sheet' },
    h('p', { class: 'hint' }, `${user.name} verá tu mensaje, pero no tu nombre. No se pueden enviar enlaces ni teléfonos, y si alguien abusa, puede denunciarlo.`),
    area, h('div', { class: 'anon-foot' }, count), error, send));
  area.focus();
}

/** ¿Esta persona recibe mensajes anónimos? */
export async function anonOpenFor(username) {
  try { return (await api('GET', `/api/anon/status/${encodeURIComponent(username)}`)).open; } catch { return false; }
}

/** Bandeja propia: interruptor, mensajes y acciones. */
export async function anonInboxView(root) {
  root.append(h('header', { class: 'top has-back' }, h('a', { class: 'icon-btn', href: '#/perfil', 'aria-label': 'Volver al perfil' }, icon('back')), h('h1', null, 'Mensajes anónimos')));
  const body = h('div', { class: 'pad' });
  root.append(body);
  let data;
  try { data = await api('GET', '/api/anon'); } catch (err) { body.append(h('p', { class: 'error' }, err.message)); return; }
  api('POST', '/api/anon/seen').catch(() => {});

  const list = h('div', { class: 'anon-list' });
  const sw = h('button', { class: 'switch', type: 'button', role: 'switch', id: 'anon-open', 'aria-checked': String(data.open), 'aria-labelledby': 'anon-open-t', onClick: async () => {
    const next = sw.getAttribute('aria-checked') !== 'true';
    sw.setAttribute('aria-checked', String(next));
    try { await api('PUT', '/api/anon/settings', { open: next }); data.open = next; toast(next ? 'Ya pueden escribirte de forma anónima' : 'Mensajes anónimos desactivados'); paint(); }
    catch (err) { sw.setAttribute('aria-checked', String(!next)); toast(err.message, true); }
  } }, h('i'));
  body.append(
    h('div', { class: 'setting' }, h('div', { class: 'body' }, h('div', { class: 'name', id: 'anon-open-t' }, 'Recibir mensajes anónimos'), h('div', { class: 'sub wrap' }, 'Quien te escriba no verá su nombre ante ti. Puedes silenciar y denunciar.')), sw),
    list);

  const act = (label, onClick) => h('button', { class: 'anon-act', type: 'button', onClick }, label);
  const remove = (m) => { data.messages = data.messages.filter((x) => x.id !== m.id); paint(); };
  const card = (m) => h('article', { class: 'anon-card' },
    h('p', { class: 'anon-body' }, m.body),
    h('div', { class: 'anon-meta' }, h('span', null, shortTime(m.at)),
      h('span', { class: 'anon-acts' },
        act('Eliminar', async () => { try { await api('DELETE', `/api/anon/${m.id}`); remove(m); } catch (e) { toast(e.message, true); } }),
        act('Silenciar', async () => { try { await api('POST', `/api/anon/${m.id}/block`); data.messages = (await api('GET', '/api/anon')).messages; paint(); toast('No recibirás más de esa persona'); } catch (e) { toast(e.message, true); } }),
        act('Denunciar', async () => { try { await api('POST', `/api/anon/${m.id}/report`, { reason: 'acoso' }); data.messages = (await api('GET', '/api/anon')).messages; paint(); toast('Denuncia enviada. Gracias por avisar'); } catch (e) { toast(e.message, true); } }))));
  function paint() {
    list.replaceChildren(...(data.messages.length ? data.messages.map(card) : [h('div', { class: 'empty' }, h('h2', null, data.open ? 'Aún no tienes mensajes' : 'Los mensajes anónimos están desactivados'), h('p', null, data.open ? 'Cuando alguien te escriba, aparecerá aquí.' : 'Actívalos arriba si quieres que te escriban sin mostrar su nombre.'))]));
  }
  paint();
  return bus.on('anon', async () => { try { data = await api('GET', '/api/anon'); paint(); api('POST', '/api/anon/seen').catch(() => {}); } catch {} });
}

/** Fila del perfil propio con contador de nuevos. */
export function anonRow() {
  const badge = h('span', { class: 'badge', hidden: true });
  const refresh = () => api('GET', '/api/anon/settings').then((d) => { badge.textContent = String(d.unread); badge.hidden = !d.unread; }).catch(() => {});
  refresh();
  bus.on('anon', refresh);
  return h('a', { class: 'row setting', href: '#/perfil/anonimos' }, icon('lock', 20), h('div', { class: 'body' }, h('div', { class: 'name' }, 'Mensajes anónimos'), h('div', { class: 'sub' }, 'Recibe mensajes sin ver quién los envía')), badge);
}

bus.on('anon', () => { if (location.hash !== '#/perfil/anonimos') toast('Tienes un mensaje anónimo nuevo'); });
