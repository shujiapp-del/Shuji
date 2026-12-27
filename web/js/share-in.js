// Lo que llega desde otra app con «Compartir → Shuji» (fotos, vídeos, documentos, texto o un enlace): se elige a
// quién va y el chat lo abre ya listo para enviar. El service worker recibe el envío y lo deja en la caché.
import { store } from './core.js';
import { avatar, emptyArt, foldText, groupIcon, h, icon } from './dom.js';
import { sendable } from './file-msg.js';
import { openPhotoSend } from './chat-photo.js';
import { optGroup, optRow } from './options.js';

const BOX = 'shared-in'; // el mismo nombre que en sw.js
let waiting = null;

const isMedia = (f) => /^(image|video)\//.test(f.type);

/** Lo recibido, una sola vez. */
async function readShared() {
  if (!('caches' in window)) return null;
  const box = await caches.open(BOX);
  const meta = await (await box.match('/shared/meta'))?.json();
  if (!meta) return null;
  const files = [];
  for (const [i, f] of meta.files.entries()) {
    const blob = await (await box.match(`/shared/${i}`))?.blob();
    if (blob) files.push(new File([blob], f.name, { type: f.type }));
  }
  await caches.delete(BOX);
  const text = [meta.title, meta.text, meta.url].map((x) => (x ?? '').trim()).filter((x, i, all) => x && all.findIndex((y) => y.includes(x)) === i).join('\n');
  return files.length || text ? { files, text } : null;
}

/** En un chat o grupo: abre lo que se eligió compartir aquí (las fotos en su pantalla previa, el texto en el cuadro). */
export function takeShared({ input, onSend, onFile }) {
  if (!waiting) return;
  const { files, text } = waiting;
  waiting = null;
  const media = files.filter(isMedia);
  if (media.length) openPhotoSend(media, onSend, text);
  else if (text) { input.value = text.slice(0, 2000); input.dispatchEvent(new Event('input')); input.focus(); }
  sendable(files.filter((f) => !isMedia(f))).forEach(onFile);
}
/** Lo mismo para «Nueva publicación». */
export function takeSharedForPost() { const w = waiting; waiting = null; return w; }

export async function shareView(root) {
  const got = await readShared().catch(() => null);
  root.append(h('header', { class: 'edit-top' }, h('a', { class: 'txt-btn', href: '#/' }, 'Cancelar'), h('h1', null, 'Compartir')));
  if (!got) {
    root.append(h('div', { class: 'empty' }, emptyArt('share'), h('h2', null, 'Nada que compartir'), h('p', null, 'Abre una foto o un enlace en otra app, toca «Compartir» y elige Shuji.'), h('a', { class: 'btn primary', href: '#/' }, 'Ir a los chats')));
    return;
  }
  const go = (hash) => { waiting = got; location.hash = hash; };
  const media = got.files.filter(isMedia);
  const urls = media.slice(0, 4).map((f) => URL.createObjectURL(f));
  const what = h('div', { class: 'sh-what' },
    urls.length > 0 && h('div', { class: 'sh-pics' }, ...media.slice(0, 4).map((f, i) => (f.type.startsWith('video/') ? h('video', { src: `${urls[i]}#t=0.1`, muted: true, playsinline: true, preload: 'metadata', 'aria-hidden': 'true' }) : h('img', { src: urls[i], alt: '' })))),
    ...got.files.filter((f) => !isMedia(f)).map((f) => h('p', { class: 'sh-doc' }, icon('file', 20), f.name)),
    got.text && h('p', { class: 'sh-text' }, got.text));
  const own = [
    media.length === 1 && optRow({ ic: 'camera', label: 'Tu historia', onClick: async () => {
      const { openCreator } = await import('./views-stories.js');
      openCreator(() => { location.hash = '#/'; }, media[0]);
    } }),
    (media.length > 0 || got.text) && !got.files.some((f) => !isMedia(f)) && optRow({ ic: 'grid', label: 'Publicación', onClick: () => go('#/crear') }),
  ].filter(Boolean);
  const row = (lead, name, sub, hash) => h('button', { class: 'row sh-row', type: 'button', onClick: () => go(hash) }, lead, h('span', { class: 'body' }, h('span', { class: 'name' }, name), h('span', { class: 'sub' }, sub)));
  const rows = [
    ...store.chats.map((c) => row(avatar(c.user, { size: 48 }), c.user.name, `@${c.user.username}`, `#/chat/${encodeURIComponent(c.user.username)}`)),
    ...store.groups.map((g) => row(groupIcon(g, 48), g.name, `${g.members} ${g.members === 1 ? 'miembro' : 'miembros'}`, `#/grupo/${g.id}`)),
  ];
  const none = h('p', { class: 'hint share-none', hidden: true }, 'Nadie con ese nombre.');
  const q = h('input', { type: 'search', placeholder: 'Buscar', 'aria-label': 'Buscar a quién enviarlo', autocomplete: 'off', onInput: () => {
    const text = foldText(q.value.trim());
    let some = false;
    for (const r of rows) { r.hidden = !foldText(r.textContent).includes(text); some ||= !r.hidden; }
    none.hidden = some;
  } });
  root.append(h('div', { class: 'sh-body' }, what,
    own.length > 0 && optGroup(...own),
    rows.length > 6 && h('div', { class: 'search-field' }, icon('search', 18), q),
    rows.length > 0 && h('h2', { class: 'notif-section' }, 'Enviar a'),
    h('div', { class: 'list' }, ...rows, none)));
  return () => urls.forEach((u) => URL.revokeObjectURL(u));
}
