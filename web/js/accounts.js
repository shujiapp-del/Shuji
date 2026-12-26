// Varias cuentas en el mismo aparato: verlas, pasar de una a otra y añadir otra. Ver server/accounts.ts.
import { api, disconnect, store } from './core.js';
import { avatar, h, icon, toast } from './dom.js';
import { clearDrafts } from './drafts.js';
import { optGroup } from './options.js';
import { clearPostDrafts } from './post-drafts.js';
import { disablePush, movePush } from './push.js';
import { openSheet } from './sheet.js';

/** Todo lo que hay en pantalla es de la cuenta anterior: se vuelve a cargar la app entera. */
function restart(hash = '#/') {
  disconnect();
  history.replaceState(null, '', hash);
  location.reload();
}

export async function switchTo(username) {
  await api('POST', '/api/accounts/switch', { username });
  await movePush().catch(() => {}); // los avisos de este aparato pasan a la cuenta que se usa
  restart();
}

/** Cerrar la sesión de esta cuenta. Si hay otra guardada se pasa a ella; devuelve si fue así. */
export async function leaveAccount() {
  clearDrafts();
  await clearPostDrafts();
  const { accounts } = await api('GET', '/api/accounts').catch(() => ({ accounts: [] }));
  if (!accounts.length) await disablePush().catch(() => {}); // sin nadie dentro, este aparato no debe recibir nada
  const { next } = await api('POST', '/api/logout').catch(() => ({}));
  if (!next) return false;
  await movePush().catch(() => {});
  restart();
  return true;
}

export async function openAccounts(root) {
  let data;
  try { data = await api('GET', '/api/accounts'); } catch (err) { return void toast(err.message, true); }
  const row = (u, end, onClick) => h('button', { class: 'opt acc-row', type: 'button', onClick }, avatar(u, { size: 48 }), h('span', { class: 'tx' }, h('b', null, u.name), h('small', null, `@${u.username}`)), end);
  const run = (fn) => async () => { try { await fn(); } catch (err) { toast(err.message, true); } };
  const close = openSheet(root, 'Tus cuentas', h('div', { class: 'opts-menu' },
    optGroup(
      row(store.me, h('span', { class: 'ck', 'aria-label': 'En uso' }, icon('check', 24)), () => close()),
      ...data.accounts.map((u) => row(u, u.unread > 0 && h('span', { class: 'acc-n', 'aria-label': `${u.unread} sin leer` }, u.unread > 99 ? '99+' : u.unread), run(() => switchTo(u.username))))),
    data.accounts.length + 1 < data.max && optGroup(h('button', { class: 'opt', type: 'button', onClick: run(async () => { await api('POST', '/api/accounts/add'); restart('#/entrar'); }) }, icon('plus', 24), h('span', { class: 'lb' }, 'Añadir una cuenta')))));
}
