// Mensajes anónimos a un perfil, al estilo de la caja de preguntas de Instagram.
import { api, bus } from './core.js';
import { emptyArt, h, icon, shortTime, toast } from './dom.js';
import { optGroup, optSwitch, textBox } from './options.js';
import { openSheet } from './sheet.js';

/** Hoja para escribir un mensaje anónimo a otra persona. */
export function openAnonSend(root, user) {
  const error = h('p', { class: 'error', role: 'alert' });
  const box = textBox({ label: 'Mensaje anónimo', placeholder: 'Escribe tu mensaje', max: 300, onInput: () => { error.textContent = ''; send.disabled = box.value.length < 2; } });
  const send = h('button', { class: 'btn primary block', type: 'button', disabled: true, onClick: async () => {
    const body = box.value;
    send.disabled = true; error.textContent = '';
    try {
      await api('POST', `/api/anon/send/${encodeURIComponent(user.username)}`, { body });
      close();
      toast('Enviado. Nadie sabrá que fuiste tú');
    } catch (err) { error.textContent = err.message; send.disabled = false; }
  } }, 'Enviar');
  const close = openSheet(root, 'Mensaje anónimo', h('div', { class: 'opts-menu' }, box.el,
    h('p', { class: 'opts-note' }, `${user.name} verá tu mensaje, pero no tu nombre. No se pueden enviar enlaces ni teléfonos.`), error, send));
  box.input.focus();
}

/** ¿Esta persona recibe mensajes anónimos? */
export async function anonOpenFor(username) {
  try { return (await api('GET', `/api/anon/status/${encodeURIComponent(username)}`)).open; } catch { return false; }
}

/** Bandeja propia: interruptor, mensajes y acciones. */
export async function anonInboxView(root) {
  root.append(h('header', { class: 'top has-back' }, h('a', { class: 'icon-btn', href: '#/perfil/ajustes', 'aria-label': 'Volver' }, icon('back')), h('h1', null, 'Mensajes anónimos')));
  const body = h('div', { class: 'opts-page' });
  root.append(body);
  let data;
  try { data = await api('GET', '/api/anon'); } catch (err) { body.append(h('p', { class: 'error' }, err.message)); return; }
  api('POST', '/api/anon/seen').catch(() => {});

  const list = h('div', { class: 'anon-list' });
  body.append(optGroup(optSwitch({ label: 'Recibir mensajes anónimos', sub: 'No verás quién te escribe. Puedes silenciar y denunciar.', get: () => data.open, set: async (on) => {
    try { await api('PUT', '/api/anon/settings', { open: on }); data.open = on; paint(); } catch (err) { toast(err.message, true); }
  } })), list);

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
    list.replaceChildren(...(data.messages.length ? data.messages.map(card) : [h('div', { class: 'empty' }, emptyArt('chat'), h('h2', null, data.open ? 'Aún no tienes mensajes' : 'Los mensajes anónimos están desactivados'), h('p', null, data.open ? 'Cuando alguien te escriba, aparecerá aquí.' : 'Actívalos arriba si quieres que te escriban sin mostrar su nombre.'))]));
  }
  paint();
  return bus.on('anon', async () => { try { data = await api('GET', '/api/anon'); paint(); api('POST', '/api/anon/seen').catch(() => {}); } catch {} });
}

bus.on('anon', () => { if (location.hash !== '#/perfil/anonimos') toast('Tienes un mensaje anónimo nuevo'); });
