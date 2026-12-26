// Mensajes anónimos a un perfil, al estilo de la caja de preguntas de Instagram.
import { api, bus } from './core.js';
import { emptyArt, h, icon, shortTime, toast } from './dom.js';
import { optGroup, optSwitch } from './options.js';
import { openSheet } from './sheet.js';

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
