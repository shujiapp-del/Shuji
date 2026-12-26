// Crear y editar un grupo: pantalla completa con la portada y el icono arriba (se tocan para cambiarlos) y filas debajo.
import { getDecor, upload, api } from './core.js';
import { openCropper } from './cropper.js';
import { cover, groupIcon, h, icon, toast } from './dom.js';
import { optGroup, optRow, pageSheet, pickOne } from './options.js';
import { openOverlayEditor } from './overlay-editor.js';
import { openSheet } from './sheet.js';

export const GROUP_ICONS = ['💬', '🎮', '🎵', '📚', '🌍', '⚽', '🎨', '🍕', '🚀', '🌙', '🔥', '🐾'];
const COLORS = [['#8F7BF6', 'Morado'], ['#4FBDBE', 'Turquesa'], ['#D9A64E', 'Dorado'], ['#E2735B', 'Terracota'], ['#C97BA3', 'Malva'], ['#5C8FC9', 'Azul'], ['#B98B6B', 'Tostado']];
const COVERS = {
  aurora: 'Aurora', waves: 'Ondas', particles: 'Partículas', pro: 'Profesional', graphite: 'Grafito', mint: 'Menta', forest: 'Bosque',
  lavender: 'Lavanda', ocean: 'Océano', cotton: 'Algodón', sunset: 'Atardecer',
  nebula: 'Nebulosa', disco: 'Discoteca', cyber: 'Ciudad neón', arena: 'Arena', storm: 'Tormenta', galaxy: 'Galaxia', holo: 'Holográfica', plasma: 'Plasma',
};
/** Temáticas que además activan un tablón donde quien administra publica. */
const BOARDS = { business: 'un catálogo', music: 'un tablón de lanzamientos', gaming: 'un tablón de torneos', sports: 'un tablón de partidos' };

// Las dos imágenes del grupo se eligen igual: recortar, decorar si se quiere y listo.
const IMAGES = {
  icon: { path: 'icon-image', crop: { aspect: 1, outW: 512, outH: 512, round: true, title: 'Ajusta el icono', maxBytes: 500 * 1024 }, edit: { title: 'Decora el icono', doneLabel: 'Usar icono', imageMaxKb: 480 } },
  cover: { path: 'cover-image', crop: { aspect: 1200 / 500, outW: 1200, outH: 500, title: 'Ajusta la portada' }, edit: { title: 'Decora la portada', doneLabel: 'Usar portada', imageMaxKb: 680 } },
};

/** `group` es null al crear. `onSave` recibe los datos y, al crear, también las imágenes elegidas ({ iconBlob, coverBlob }). */
export function openGroupForm(root, group, { title, action, onSave }) {
  const draft = { name: group?.name ?? '', description: group?.description ?? '', icon: group?.icon ?? GROUP_ICONS[0], iconImage: group?.iconImage ?? null, color: group?.color ?? COLORS[0][0], cover: group?.cover?.style ?? 'aurora', coverImage: group?.cover?.image ?? null, theme: group?.theme ?? '' };
  const blobs = { icon: null, cover: null };
  let themes = [];
  let themeCovers = {};
  const unlock = group?.boostUnlock ?? { nebula: 1, disco: 1, cyber: 2, arena: 2, storm: 2, galaxy: 3, holo: 3, plasma: 4 };
  const locked = (id) => (unlock[id] ?? 0) > (group?.boost?.tier ?? 0);

  const error = h('p', { class: 'error', role: 'alert' });
  const save = h('button', { class: 'txt-btn go', type: 'button', onClick: async () => {
    save.disabled = true;
    error.textContent = '';
    try {
      const { name, description, icon: ic, color, theme, cover: cv } = draft;
      await onSave({ name, description, icon: ic, color, theme, cover: cv, iconBlob: blobs.icon, coverBlob: blobs.cover });
      close();
    } catch (err) { error.textContent = err.message; paint(); }
  } }, action);

  const head = h('div', { class: 'gf-head' });
  const coverStyle = () => (draft.coverImage ? { style: 'photo', image: draft.coverImage } : { style: draft.cover, color: draft.color, color2: '#17151F' });
  function paint() {
    save.disabled = draft.name.trim().length < 2;
    head.replaceChildren(
      h('button', { class: 'gf-cover', type: 'button', 'aria-label': 'Cambiar la portada', onClick: openCover }, cover(coverStyle()), h('span', { class: 'gf-edit' }, icon('image', 18))),
      h('button', { class: 'gf-icon', type: 'button', 'aria-label': 'Cambiar el icono', onClick: openIcon }, groupIcon(draft, 96), h('span', { class: 'gf-edit' }, icon('edit', 16))));
    themeRow.paint();
  }

  async function setImage(kind, blob) {
    const key = kind === 'icon' ? 'iconImage' : 'coverImage';
    if (!group) { blobs[kind] = blob; draft[key] = blob ? URL.createObjectURL(blob) : null; return paint(); }
    // Un grupo que ya existe la guarda en el momento.
    try {
      const path = `/api/groups/${group.id}/${IMAGES[kind].path}`;
      const { group: g } = blob ? await upload('PUT', path, blob) : await api('DELETE', path);
      Object.assign(group, { iconImage: g.iconImage, cover: g.cover });
      Object.assign(draft, { iconImage: g.iconImage, cover: g.cover.style, coverImage: g.cover.image ?? null });
      paint();
    } catch (err) { toast(err.message, true); }
  }
  const files = Object.fromEntries(Object.entries(IMAGES).map(([kind, { crop, edit }]) => {
    const input = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', hidden: true, onChange: async () => {
      const file = input.files?.[0];
      input.value = '';
      if (!file) return;
      try {
        const blob = await openCropper(file, crop);
        if (blob) openOverlayEditor(await createImageBitmap(blob), { ...edit, onDone: (out) => setImage(kind, out), onCancel: () => setImage(kind, blob) });
      } catch (err) { toast(err.message, true); }
    } });
    return [kind, input];
  }));

  const imageRows = (kind, current, close) => [
    h('button', { class: 'opt', type: 'button', onClick: () => { close(); files[kind].click(); } }, icon('image', 24), h('span', { class: 'tx' }, 'Elegir de la galería')),
    current && h('button', { class: 'opt danger', type: 'button', onClick: () => { close(); setImage(kind, null); } }, icon('trash', 24), h('span', { class: 'tx' }, 'Quitar la imagen')),
  ];
  function openIcon() {
    const box = h('div', { class: 'gf-pick' });
    const close = openSheet(root, 'Icono', box);
    const fill = () => box.replaceChildren(
      h('div', null, ...imageRows('icon', draft.iconImage, close).filter(Boolean)),
      ...(draft.iconImage ? [] : [
        h('div', { class: 'gf-emojis', role: 'group', 'aria-label': 'Símbolo' }, ...GROUP_ICONS.map((e) => h('button', { type: 'button', 'aria-label': `Símbolo ${e}`, 'aria-pressed': String(draft.icon === e), onClick: () => { draft.icon = e; paint(); fill(); } }, e))),
        colorRow(fill)]));
    fill();
  }
  const colorRow = (after) => h('div', { class: 'chips swatch-row', role: 'group', 'aria-label': 'Color' }, ...COLORS.map(([c, label]) => h('button', { class: 'swatch', type: 'button', style: { '--c': c }, 'aria-label': label, 'aria-pressed': String(draft.color === c), onClick: () => { draft.color = c; paint(); after(); } })));
  function openCover() {
    const box = h('div', { class: 'gf-pick' });
    const close = openSheet(root, 'Portada', box);
    const rank = new Map((themeCovers[draft.theme] ?? []).map((id, i) => [id, i]));
    const ids = Object.keys(COVERS).sort((a, b) => locked(a) - locked(b) || (rank.get(a) ?? 99) - (rank.get(b) ?? 99));
    const fill = () => box.replaceChildren(
      h('div', null, ...imageRows('cover', draft.coverImage, close).filter(Boolean)),
      ...(draft.coverImage ? [] : [
        h('div', { class: 'gf-covers', role: 'group', 'aria-label': 'Estilo' }, ...ids.map((id) => h('button', { type: 'button', disabled: locked(id) && draft.cover !== id, 'aria-pressed': String(draft.cover === id), onClick: () => { draft.cover = id; paint(); fill(); } },
          cover({ style: id, color: draft.color, color2: '#17151F' }), h('small', null, COVERS[id]), locked(id) && h('span', { class: 'gf-lock' }, icon('lock', 14))))),
        h('p', { class: 'hint' }, 'Las que tienen candado se abren con las mejoras de la comunidad.'),
        colorRow(fill)]));
    fill();
  }

  const name = h('input', { id: 'g-name', maxlength: '30', placeholder: 'Nombre del grupo', value: draft.name, autocomplete: 'off', onInput: (e) => { draft.name = e.target.value; save.disabled = draft.name.trim().length < 2; } });
  const desc = h('textarea', { id: 'g-desc', maxlength: '160', rows: '1', placeholder: 'De qué va (opcional)', onInput: (e) => { draft.description = e.target.value; grow(); } });
  desc.value = draft.description;
  const grow = () => { desc.style.height = 'auto'; desc.style.height = `${desc.scrollHeight}px`; };
  const themeRow = optRow({ label: 'Temática', value: () => themes.find((t) => t.id === draft.theme)?.label ?? 'Ninguna', onClick: () => pickOne(root, 'Temática', [{ id: '', label: 'Ninguna' }, ...themes.map((t) => ({ id: t.id, label: t.label, sub: BOARDS[t.id] && `Añade ${BOARDS[t.id]} al grupo` }))], draft.theme, (id) => { draft.theme = id; paint(); }) });
  const field = (id, label, input) => h('label', { class: 'opt field', for: id }, h('span', { class: 'lb' }, label), input);

  const close = pageSheet(root, title, save, h('div', { class: 'edit-body' }, files.icon, files.cover, head, error,
    optGroup(field('g-name', 'Nombre', name), field('g-desc', 'Descripción', desc)),
    h('div', { class: 'opts-gap' }), optGroup(themeRow)));
  paint();
  grow();
  getDecor().then((d) => { themes = d.themes ?? []; themeCovers = d.themeCovers ?? {}; paint(); }).catch(() => {});
  if (!group) name.focus();
}
