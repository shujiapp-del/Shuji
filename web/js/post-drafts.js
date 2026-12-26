// Borradores de publicaciones: el texto, las fotos o el vídeo y lo elegido, guardados solo en este aparato.
import { store } from './core.js';
import { h, icon, shortTime, toast } from './dom.js';
import { openSheet } from './sheet.js';

export const MAX_DRAFTS = 10;
const open = () => new Promise((ok, no) => {
  const r = indexedDB.open('shuji', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('posts', { keyPath: 'id', autoIncrement: true });
  r.onsuccess = () => ok(r.result);
  r.onerror = () => no(r.error);
});
async function run(mode, fn) {
  const db = await open();
  try {
    return await new Promise((ok, no) => {
      const tx = db.transaction('posts', mode);
      const r = fn(tx.objectStore('posts'));
      tx.oncomplete = () => ok(r?.result);
      tx.onerror = tx.onabort = () => no(tx.error);
    });
  } finally { db.close(); }
}

/** Los míos, el más reciente primero. Si el navegador no deja guardar nada, es como no tener ninguno. */
export const postDrafts = async () => ((await run('readonly', (s) => s.getAll()).catch(() => [])) ?? []).filter((d) => d.user === store.me?.username).sort((a, b) => b.at - a.at);
export const dropPostDraft = (id) => run('readwrite', (s) => s.delete(id));
/** Guarda uno nuevo o, si trae `id`, sustituye al que ya había. */
export async function savePostDraft(draft) {
  if (!draft.id) {
    delete draft.id;
    if ((await postDrafts()).length >= MAX_DRAFTS) throw new Error(`Puedes guardar hasta ${MAX_DRAFTS} borradores. Borra alguno antes.`);
  }
  await run('readwrite', (s) => s.put({ ...draft, user: store.me.username, at: Date.now() }));
}
/** Al cerrar sesión no queda nada en el aparato. */
export const clearPostDrafts = async () => { for (const d of await postDrafts()) await dropPostDraft(d.id).catch(() => {}); };

/** Hoja con los borradores: tocar uno lo abre. `onChange(n)` avisa de cuántos quedan. */
export async function openPostDrafts(root, onPick, onChange) {
  const urls = [];
  const box = h('div', { class: 'ct-list' });
  const pic = (d) => {
    if (!d.media) return h('span', { class: 'ct-ic pd-pic' }, icon('list', 22));
    const url = URL.createObjectURL(d.media.blob);
    urls.push(url);
    return d.media.kind === 'video' ? h('video', { class: 'pd-pic', src: `${url}#t=0.1`, muted: true, playsinline: true, preload: 'metadata' }) : h('span', { class: 'pd-pic', style: { background: `center / cover url("${url}")` } });
  };
  const paint = (list) => box.replaceChildren(...list.map((d) => h('div', { class: 'ct-row' },
    h('button', { type: 'button', onClick: () => { close(); onPick(d); } }, pic(d), h('span', { class: 'ct-t' }, h('b', null, d.text.trim() || (d.media?.kind === 'video' ? 'Vídeo' : 'Foto')), h('span', { class: 'ct-body' }, shortTime(d.at)))),
    h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Borrar este borrador', onClick: async () => {
      try { await dropPostDraft(d.id); } catch { return toast('No se pudo borrar', true); }
      const rest = list.filter((x) => x !== d);
      onChange(rest.length);
      if (rest.length) paint(rest); else close();
    } }, icon('trash', 20)))));
  const close = openSheet(root, 'Borradores', box, { onClose: () => urls.forEach((u) => URL.revokeObjectURL(u)) });
  paint(await postDrafts());
}
