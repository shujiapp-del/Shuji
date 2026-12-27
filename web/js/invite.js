// Invitar a amigos: tu enlace (#/i/código) con su QR, y quién se ha unido con él.
import { api, store } from './core.js';
import { avatar, h, icon, nameWithMarks, toast } from './dom.js';
import { qrEl } from './qr.js';
import { openSheet } from './sheet.js';

const KEY = 'shuji-invite';
let mine = null; // el código no cambia: se pide una vez por cuenta
const load = async () => {
  if (mine?.who !== store.me.username) mine = { who: store.me.username, ...(await api('GET', '/api/me/invite')) };
  return mine;
};
export const inviteLink = (code) => `${location.origin}/#/i/${code}`;

/** La tarjeta con el QR y los botones. La usan la hoja «Invitar a amigos» y la bienvenida. */
export function inviteCard() {
  const box = h('div', { class: 'qr-sheet inv' }, h('div', { class: 'qr-card' }, avatar(store.me, { size: 64 }), h('div', { class: 'inv-wait' }), h('b', null, `@${store.me.username}`)));
  load().then(({ code, joined }) => {
    const link = inviteLink(code);
    const text = `Te invito a Shuji: ${link}`;
    const copy = async () => { try { await navigator.clipboard.writeText(link); toast('Enlace copiado'); } catch { toast(`No se pudo copiar. El enlace es ${link}`, true); } };
    box.querySelector('.inv-wait').replaceWith(qrEl(link, 'Código QR de tu invitación'));
    box.append(h('div', { class: 'prof-actions' },
      h('button', { class: 'btn soft', type: 'button', onClick: copy }, icon('link', 18), 'Copiar enlace'),
      navigator.share
        ? h('button', { class: 'btn primary', type: 'button', onClick: () => navigator.share({ text }).catch(() => {}) }, icon('send', 18), 'Enviar')
        : h('a', { class: 'btn primary', href: `https://wa.me/?text=${encodeURIComponent(text)}`, target: '_blank', rel: 'noopener noreferrer' }, icon('send', 18), 'WhatsApp')));
    if (joined.length) {
      box.append(h('section', { class: 'inv-joined' }, h('h3', null, joined.length === 1 ? 'Se ha unido 1 persona' : `Se han unido ${joined.length} personas`),
        ...joined.slice(0, 20).map((u) => h('a', { class: 'row', href: `#/u/${encodeURIComponent(u.username)}` }, avatar(u, { size: 44 }), h('div', { class: 'body' }, h('div', { class: 'name with-marks' }, ...nameWithMarks(u.name, u)), h('div', { class: 'sub' }, `@${u.username}`))))));
    }
  }).catch((err) => { mine = null; box.replaceChildren(h('p', { class: 'error' }, err.message)); });
  return box;
}

export function openInvite(root) {
  mine = null; // por si alguien se ha unido desde la última vez
  openSheet(root, 'Invitar a amigos', inviteCard());
}

/** Fila para listas: icono, texto y flecha. */
export const inviteRow = (root) => h('button', { class: 'row inv-row', type: 'button', onClick: () => openInvite(root) },
  h('span', { class: 'cs-ic' }, icon('user-plus', 22)),
  h('div', { class: 'body' }, h('div', { class: 'name' }, 'Invitar a amigos'), h('div', { class: 'sub' }, 'Con un enlace o tu código QR')),
  h('span', { class: 'row-chev', 'aria-hidden': 'true' }, icon('back', 18)));

// ---------- quien llega con un enlace ----------
export const keepInvite = (code) => { try { localStorage.setItem(KEY, code); } catch { /* se registrará sin invitación */ } };
export const keptInvite = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
export const dropInvite = () => { try { localStorage.removeItem(KEY); } catch { /* da igual */ } };

/** «Marcos te invita»: encima del formulario de crear cuenta. Vacío si no hay invitación. */
export function invitedBy() {
  const box = h('div', { class: 'inv-by', hidden: true });
  const code = keptInvite();
  if (code) {
    api('GET', `/api/invites/${encodeURIComponent(code)}`).then(({ from }) => {
      box.replaceChildren(avatar(from, { size: 72 }), h('p', null, h('b', null, from.name), ' te invita'));
      box.hidden = false;
    }).catch((err) => { if (err.status === 404) dropInvite(); });
  }
  return box;
}

/** Con la sesión abierta, el enlace lleva al perfil de quien invita. */
export async function inviteView(root, code) {
  const { from } = await api('GET', `/api/invites/${encodeURIComponent(code)}`);
  location.replace(`#/u/${encodeURIComponent(from.username)}`);
}
