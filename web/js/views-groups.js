// Pantallas de grupos estilo Discord: lista, invitación, chat, información y administración.
import { api, bus, getDecor, refreshGroups, sendEvent, store, upload } from './core.js';
import { reactionThumb, stickerButton, stickerEl, stickerOf, stickerPanel } from './decor.js';
import { createHoldRecorder, customStickerEl, customToken, stickerBody } from './mystickers.js';
import { voiceNoteEl, voiceNoteOf } from './views-chat.js';
import { SHARE_RE, personRow, sendChip, sharedPostEl } from './views-feed.js';
import { STORY_SHARE_RE, sharedStoryEl } from './views-stories.js';
import { avatar, businessMark, awardChip, cover, dayLabel, groupIcon, h, hexBadge, hour, icon, nameWithMarks, notableMark, officialMark, personVerifiedMark, premiumStar, previewBody, setFittingPlaceholder, shortTime, sponsoredPill, toast, verifiedMark } from './dom.js';
import { badgeFx, boostFx, groupJoinFx, groupLeaveFx, verifiedFx } from './fx.js';
import { backgroundLayer, openBackgroundPicker } from './views-bg.js';
import { openExternal } from './external-link.js';
import { openCropper } from './cropper.js';
import { openReport, setBlocked } from './safety.js';
import { openOverlayEditor } from './overlay-editor.js';

export const GROUP_ICONS = ['💬', '🎮', '🎵', '📚', '🌍', '⚽', '🎨', '🍕', '🚀', '🌙', '🔥', '🐾'];
// Paleta de "color de comunidad" ya aprobada para el resto de la identidad de la app (tonos
// suaves y armoniosos, pensados para combinar entre sí — ver docs/plan del proyecto). El color
// del grupo usaba antes una paleta mucho más saturada/neón; se unifica aquí con esa paleta.
const COLORS = ['#8F7BF6', '#4FBDBE', '#D9A64E', '#E2735B', '#C97BA3', '#5C8FC9', '#B98B6B'];
const COLOR_NAMES = ['Morado', 'Teal', 'Dorado', 'Terracota', 'Malva', 'Azul', 'Tostado'];
const COVER_NAMES = {
  aurora: 'Aurora', waves: 'Ondas', particles: 'Partículas', pro: 'Profesional', graphite: 'Grafito', mint: 'Menta', forest: 'Bosque',
  lavender: 'Lavanda', ocean: 'Océano', cotton: 'Algodón de azúcar', sunset: 'Atardecer',
  nebula: 'Nebulosa', disco: 'Discoteca', cyber: 'Ciudad neón', arena: 'Arena', storm: 'Tormenta', galaxy: 'Galaxia espiral', holo: 'Holográfica', plasma: 'Plasma',
};
/** Qué tema desbloquea un tablón de verdad (catálogo, lanzamientos, eventos o partidos) y cómo se llama. */
const BOARD_NAMES = { business: 'Catálogo', music: 'Lanzamientos', gaming: 'Eventos y torneos', sports: 'Partidos y eventos' };
const BADGE_COLORS = ['#4F5DF0', '#FF7A00', '#3DDC84', '#FF5C8A', '#4FD1FF', '#B07CFF', '#F5C451'];
const RELOAD_EVENTS = ['join', 'leave', 'kick', 'update', 'award', 'admin', 'unadmin', 'boost', 'verified', 'roles', 'channels', 'items'];
const STUDY_FOCUS_MS = 25 * 60_000; // igual que server/groups.ts: solo para pintar la barra de progreso, el servidor manda la hora real
const STUDY_BREAK_MS = 5 * 60_000;

// ---------- piezas comunes ----------
/** Panel inferior con título y contenido. Devuelve la función que lo cierra. */
export function openSheet(root, title, content, { onClose } = {}) {
  const previous = document.activeElement;
  const close = () => {
    sheet.remove();
    document.removeEventListener('keydown', onKey);
    previous?.focus?.();
    onClose?.();
  };
  const onKey = (e) => e.key === 'Escape' && close();
  const sheet = h(
    'div',
    { class: 'sheet-wrap' },
    h('div', { class: 'sheet-back', onClick: close }),
    h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': title }, h('div', { class: 'sheet-head' }, h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Cerrar', onClick: close }, icon('back')), h('h2', null, title)), content),
  );
  root.append(sheet);
  document.addEventListener('keydown', onKey);
  return close;
}

/** Pide confirmar una acción delicada. */
export function confirmSheet(root, { title, text, action, danger = true, onYes }) {
  const error = h('p', { class: 'error', role: 'alert' });
  const yes = h('button', { class: `btn ${danger ? 'danger-solid' : 'primary'} block`, type: 'button', onClick: async () => {
    yes.disabled = true;
    try {
      await onYes();
      close();
    } catch (err) {
      error.textContent = err.message;
      yes.disabled = false;
    }
  } }, action);
  const close = openSheet(root, title, h('div', null, h('p', { class: 'hint', style: { margin: '4px 0 16px' } }, text), error, yes, h('button', { class: 'btn line block', type: 'button', style: { 'margin-top': '10px' }, onClick: () => close() }, 'Cancelar')));
}

/** Envía un mensaje (texto normal o una tarjeta compartida como ":post:id:"/":story:id:") al canal de
 *  texto por defecto de un grupo — salvo que el grupo tenga más de un canal de texto, caso en el que
 *  primero se pregunta a cuál, en vez de mandarlo siempre al principal sin que quien comparte pueda
 *  elegir. Antes, compartir algo en un grupo con varios canales iba siempre al canal por defecto
 *  aunque esa conversación en concreto perteneciera a otro canal — alcance que había quedado anotado
 *  dos veces como pendiente en el backlog del proyecto. Un grupo recién creado solo tiene un canal, así
 *  que para la mayoría de grupos esto se manda directo, sin ninguna pregunta de más.
 *  Devuelve una promesa que resuelve en `true` si se envió, o `false` si quien comparte canceló. */
export async function sendToGroupChannel(root, group, body) {
  let channels;
  try { ({ channels } = await api('GET', `/api/groups/${group.id}`)); } catch { channels = null; }
  // Los canales de foro se quedan fuera (ahí se escribe creando una publicación nueva, no mandando
  // un mensaje normal) pero los de voz SÍ entran: se puede compartir algo de la app al canal de una
  // llamada de grupo — el servidor ya lo admitía, solo faltaba ofrecerlo aquí (11-dic).
  const targets = (channels ?? []).filter((c) => c.kind === 'text' || c.kind === 'voice');
  if (targets.length <= 1) {
    await api('POST', `/api/groups/${group.id}/messages`, { body, ...(targets[0] ? { channel: targets[0].id } : {}) });
    return true;
  }
  return new Promise((resolve) => {
    let sent = false; // onClose se dispara también al cerrar tras un envío correcto (ver más abajo);
    // solo cuenta como "canceló" si se cierra ANTES de que algún canal haya recibido el mensaje.
    const close = openSheet(root, `Enviar a ${group.name}`, h('div', { class: 'stack' },
      h('p', { class: 'hint', style: { margin: '2px 0 8px' } }, 'Este grupo tiene varios canales. ¿A cuál lo envías?'),
      h('div', { class: 'list' }, ...targets.map((c) => {
        const btn = h('button', { class: 'row', type: 'button', onClick: async () => {
          btn.disabled = true;
          try {
            await api('POST', `/api/groups/${group.id}/messages`, { body, channel: c.id });
            sent = true; resolve(true); close();
          } catch (e) { toast(e.message, true); btn.disabled = false; }
        } }, icon(c.kind === 'voice' ? 'volume' : 'thread', 18), h('div', { class: 'body' }, h('div', { class: 'name' }, c.kind === 'voice' ? c.name : `#${c.name}`)));
        return btn;
      }))), { onClose: () => { if (!sent) resolve(false); } });
  });
}

const codeFrom = (text) => {
  const m = String(text).toUpperCase().match(/[A-Z2-9]{8}(?![A-Z2-9])/g);
  return m ? m[m.length - 1] : '';
};

function groupForm(group, { onSave, label }) {
  const draft = { name: group?.name ?? '', description: group?.description ?? '', icon: group?.icon ?? GROUP_ICONS[0], iconImage: group?.iconImage ?? null, color: group?.color ?? COLORS[0], cover: group?.cover?.style ?? 'aurora', theme: group?.theme ?? '', iconBlob: null, coverBlob: null, coverPreviewUrl: null };
  // 15-dic: al crear un grupo nuevo, antes se veía ya puesto el globo de chat 💬 y el fondo "Aurora" como
  // si alguien los hubiera elegido — nadie los eligió, son solo el valor técnico de respaldo. Ahora, al
  // crear (no al editar un grupo que ya existe, donde esto sí es lo que de verdad tiene puesto), el catálogo
  // de íconos y estilos queda colapsado detrás de "O elige un ícono/estilo del catálogo" — lo primero y más
  // visible es subir una foto propia, para que cada grupo se vea como la gente que lo hizo, no como la app.
  let showIconPresets = !!group;
  let showCoverPresets = !!group;
  const themes = h('div', { class: 'chips', role: 'group', 'aria-label': 'Temática del grupo' });
  let themeCovers = {};
  const boostUnlock = group?.boostUnlock ?? { nebula: 1, disco: 1, cyber: 2, arena: 2, storm: 2, galaxy: 3, holo: 3, plasma: 4 };
  // Las portadas de catálogo están libres desde el principio; solo las de mejora (boost) siguen con llave.
  const notLocked = (id) => (boostUnlock[id] !== undefined ? (group?.boost?.tier ?? 0) >= boostUnlock[id] : true);
  const boardHint = h('p', { class: 'hint', style: { 'margin-top': '6px' } });
  const paintBoardHint = () => {
    const name = BOARD_NAMES[draft.theme];
    boardHint.textContent = name
      ? `Con "${catalog.themes?.find((t) => t.id === draft.theme)?.label ?? draft.theme}" se activa un tablón de "${name}" de verdad: cualquier administrador podrá publicar ahí, con imagen, enlace y todo.`
      : 'Según lo que elijas, verán antes contenido que combina con eso. Con Negocios, Música, Gaming o Deportes además se activa un tablón de verdad (catálogo, lanzamientos, eventos o partidos).';
  };
  const paintThemes = () => {
    themes.replaceChildren(
      h('button', { class: 'chip', type: 'button', 'aria-pressed': String(!draft.theme), onClick: () => { draft.theme = ''; paintThemes(); } }, 'Sin temática'),
      ...(catalog.themes ?? []).map((t) => h('button', { class: 'chip', type: 'button', 'aria-pressed': String(draft.theme === t.id), onClick: () => {
        draft.theme = t.id;
        // al elegir el tema se adelanta esa portada en la lista y, si ya es dueño del grupo, se aplica ya la primera disponible
        if (group) {
          const topCover = (themeCovers[t.id] ?? []).find((id) => COVER_NAMES[id] && notLocked(id));
          if (topCover) { draft.cover = topCover; toast(`Portada puesta a juego con ${t.label}. Puedes cambiarla abajo.`); }
        }
        paintThemes(); paintChoices();
      } }, `${t.emoji} ${t.label}`)),
    );
    paintBoardHint();
  };
  let catalog = { themes: [] };
  getDecor().then((d) => { catalog = d; themeCovers = d.themeCovers ?? {}; paintThemes(); paintChoices(); }).catch(() => {});
  const error = h('p', { class: 'error', role: 'alert' });
  const preview = h('div', { class: 'gform-preview' });
  // mientras nadie haya tocado ni el ícono ni la foto propia, la vista previa no finge que ya hay algo
  // elegido (antes mostraba el globo de chat puesto como si fuera la decisión de alguien)
  const iconUntouched = () => !group && !draft.iconImage && !showIconPresets;
  const paintPreview = () => preview.replaceChildren(
    iconUntouched() ? h('div', { class: 'gicon-empty', style: { '--s': '64px' }, 'aria-hidden': 'true' }, icon('image', 22)) : groupIcon(draft, 64),
    h('div', { class: 't' }, h('b', null, draft.name || 'Nombre del grupo'), h('span', null, draft.description || 'Sin descripción')),
  );
  const name = h('input', { class: 'input', id: 'g-name', maxlength: '30', placeholder: 'Por ejemplo, Club de música', value: draft.name, autocomplete: 'off', onInput: (e) => { draft.name = e.target.value; paintPreview(); save.disabled = draft.name.trim().length < 2; } });
  const desc = h('textarea', { class: 'input', id: 'g-desc', maxlength: '160', rows: '2', placeholder: 'De qué va el grupo (opcional)', onInput: (e) => { draft.description = e.target.value; paintPreview(); } });
  desc.value = draft.description;
  const icons = h('div', { class: 'chips icons', role: 'group', 'aria-label': 'Icono', hidden: !showIconPresets });
  const colors = h('div', { class: 'chips', role: 'group', 'aria-label': 'Color' });
  const covers = h('div', { class: 'chips', role: 'group', 'aria-label': 'Portada', hidden: !showCoverPresets });
  const moreCoversBtn = h('button', { class: 'chip', type: 'button' });
  const toggleIconPresetsBtn = h('button', { class: 'chip', type: 'button', onClick: () => {
    showIconPresets = !showIconPresets;
    icons.hidden = !showIconPresets;
    toggleIconPresetsBtn.textContent = showIconPresets ? 'Ocultar íconos del catálogo' : 'O elige un ícono del catálogo';
    paintPreview();
  } }, showIconPresets ? 'Ocultar íconos del catálogo' : 'O elige un ícono del catálogo');
  const toggleCoverPresetsBtn = h('button', { class: 'chip', type: 'button', onClick: () => {
    showCoverPresets = !showCoverPresets;
    covers.hidden = !showCoverPresets;
    toggleCoverPresetsBtn.textContent = showCoverPresets ? 'Ocultar estilos del catálogo' : 'O elige un estilo del catálogo';
    paintChoices();
  } }, showCoverPresets ? 'Ocultar estilos del catálogo' : 'O elige un estilo del catálogo');
  let showLockedCovers = false;

  // Libertad de imagen desde el primer momento: icono y portada propios, además de los emojis/
  // estilos de siempre — quien crea el grupo decide cómo lo adorna desde ya, no después de crearlo.
  // Al editar un grupo que ya existe (con id), la imagen se sube al toque, como antes. Al CREARLO
  // (sin id todavía) la imagen elegida se guarda como blob en el borrador y se sube justo después
  // de que el POST /api/groups cree el grupo y por fin exista un id — ver openCreateSheet más abajo.
  const iconFile = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', hidden: true });
  const iconImgBtn = h('button', { class: 'chip', type: 'button', onClick: () => iconFile.click() }, icon('plus', 16), (group?.iconImage || draft.iconBlob) ? 'Cambiar imagen' : 'Subir imagen propia');
  const iconImgDel = h('button', { class: 'chip', type: 'button', hidden: !(group?.iconImage || draft.iconBlob), onClick: async () => {
    if (!group) {
      draft.iconBlob = null;
      draft.iconImage = null;
      iconImgDel.hidden = true;
      iconImgBtn.textContent = '';
      iconImgBtn.append(icon('plus', 16), 'Subir imagen propia');
      paintPreview();
      return;
    }
    try {
      const { group: g2 } = await api('DELETE', `/api/groups/${group.id}/icon-image`);
      group.iconImage = g2.iconImage;
      draft.iconImage = g2.iconImage;
      iconImgDel.hidden = true;
      paintPreview();
      toast('Imagen de icono quitada');
    } catch (err) { toast(err.message, true); }
  } }, 'Quitar imagen');
  async function uploadIconBlob(blob) {
    iconImgBtn.disabled = true;
    try {
      const { group: g2 } = await upload('PUT', `/api/groups/${group.id}/icon-image`, blob);
      group.iconImage = g2.iconImage;
      draft.iconImage = g2.iconImage;
      iconImgDel.hidden = false;
      paintPreview();
      toast('Icono actualizado');
    } catch (err) {
      toast(err.message, true);
    } finally {
      iconImgBtn.disabled = false;
    }
  }
  function setIconBlob(blob) {
    draft.iconBlob = blob;
    draft.iconImage = URL.createObjectURL(blob);
    iconImgDel.hidden = false;
    iconImgBtn.textContent = '';
    iconImgBtn.append(icon('plus', 16), 'Cambiar imagen');
    paintPreview();
  }
  iconFile.addEventListener('change', async () => {
    const file = iconFile.files?.[0];
    iconFile.value = '';
    if (!file) return;
    iconImgBtn.disabled = true;
    try {
      const blob = await openCropper(file, { aspect: 1, outW: 512, outH: 512, round: true, title: 'Ajusta el icono del grupo', maxBytes: 500 * 1024 });
      if (!blob) { iconImgBtn.disabled = false; return; }
      // tras encuadrar, se puede decorar con el mismo editor de texto/stickers/dibujo/filtros de las publicaciones
      const bmp = await createImageBitmap(blob);
      iconImgBtn.disabled = false;
      openOverlayEditor(bmp, {
        title: 'Edita el icono de tu grupo', doneLabel: 'Usar icono', imageMaxKb: 480,
        onDone: (outBlob) => (group ? uploadIconBlob(outBlob) : setIconBlob(outBlob)),
        onCancel: () => (group ? uploadIconBlob(blob) : setIconBlob(blob)),
      });
    } catch (err) {
      toast(err.message, true);
      iconImgBtn.disabled = false;
    }
  });

  const coverFile = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', hidden: true });
  const coverImgBtn = h('button', { class: 'chip', type: 'button', onClick: () => coverFile.click() }, icon('plus', 16), (group?.cover?.image || draft.coverBlob) ? 'Cambiar imagen' : 'Subir imagen propia');
  const coverPreview = h('img', { class: 'gform-cover-preview', hidden: true, alt: '' });
  const coverImgDel = h('button', { class: 'chip', type: 'button', hidden: !(group?.cover?.image || draft.coverBlob), onClick: async () => {
    if (!group) {
      draft.coverBlob = null;
      draft.coverPreviewUrl = null;
      coverPreview.hidden = true;
      coverImgDel.hidden = true;
      coverImgBtn.textContent = '';
      coverImgBtn.append(icon('plus', 16), 'Subir imagen propia');
      return;
    }
    try {
      const { group: g2 } = await api('DELETE', `/api/groups/${group.id}/cover-image`);
      group.cover = g2.cover;
      draft.cover = g2.cover.style;
      coverImgDel.hidden = true;
      paintChoices();
      toast('Imagen de portada quitada');
    } catch (err) { toast(err.message, true); }
  } }, 'Quitar imagen');
  async function uploadCoverBlob(blob) {
    coverImgBtn.disabled = true;
    try {
      const { group: g2 } = await upload('PUT', `/api/groups/${group.id}/cover-image`, blob);
      group.cover = g2.cover;
      draft.cover = g2.cover.style;
      coverImgDel.hidden = false;
      paintChoices();
      toast('Portada actualizada');
    } catch (err) {
      toast(err.message, true);
    } finally {
      coverImgBtn.disabled = false;
    }
  }
  function setCoverBlob(blob) {
    draft.coverBlob = blob;
    draft.coverPreviewUrl = URL.createObjectURL(blob);
    coverPreview.src = draft.coverPreviewUrl;
    coverPreview.hidden = false;
    coverImgDel.hidden = false;
    coverImgBtn.textContent = '';
    coverImgBtn.append(icon('plus', 16), 'Cambiar imagen');
  }
  coverFile.addEventListener('change', async () => {
    const file = coverFile.files?.[0];
    coverFile.value = '';
    if (!file) return;
    coverImgBtn.disabled = true;
    try {
      const blob = await openCropper(file, { aspect: 1200 / 500, outW: 1200, outH: 500, title: 'Ajusta la portada del grupo' });
      if (!blob) { coverImgBtn.disabled = false; return; }
      // igual que con el icono: se puede convertir en un banner de verdad con texto, stickers y dibujo encima
      const bmp = await createImageBitmap(blob);
      coverImgBtn.disabled = false;
      openOverlayEditor(bmp, {
        title: 'Edita la portada de tu grupo', doneLabel: 'Usar portada', imageMaxKb: 680,
        onDone: (outBlob) => (group ? uploadCoverBlob(outBlob) : setCoverBlob(outBlob)),
        onCancel: () => (group ? uploadCoverBlob(blob) : setCoverBlob(blob)),
      });
    } catch (err) {
      toast(err.message, true);
      coverImgBtn.disabled = false;
    }
  });
  const paintChoices = () => {
    icons.replaceChildren(...GROUP_ICONS.map((ic) => h('button', { class: 'chip emoji', type: 'button', 'aria-label': `Icono ${ic}`, 'aria-pressed': String(draft.icon === ic), onClick: () => { draft.icon = ic; paintChoices(); paintPreview(); } }, ic)));
    colors.replaceChildren(...COLORS.map((c, i) => h('button', { class: 'swatch', type: 'button', style: { '--c': c }, 'aria-label': COLOR_NAMES[i], 'aria-pressed': String(draft.color === c), onClick: () => { draft.color = c; paintChoices(); paintPreview(); } })));
    const rank = new Map((themeCovers[draft.theme] ?? []).map((id, i) => [id, i]));
    const ids = Object.keys(COVER_NAMES).sort((a, b) => (rank.get(a) ?? 999) - (rank.get(b) ?? 999));
    const makeChip = (id) => {
      const byBoost = boostUnlock[id] !== undefined;
      const locked = byBoost && (group?.boost?.tier ?? 0) < boostUnlock[id];
      const label = !locked ? COVER_NAMES[id] : `${COVER_NAMES[id]} · Mejora ${boostUnlock[id]}`;
      return { locked, el: h('button', { class: 'chip', type: 'button', disabled: locked && draft.cover !== id ? true : null, 'aria-pressed': String(draft.cover === id), onClick: () => { draft.cover = id; paintChoices(); } }, label) };
    };
    const chips = ids.map(makeChip);
    const lockedCount = chips.filter((c) => c.locked).length;
    // Mostrar de entrada las ~17 portadas, la mayoría bloqueadas con la mejora de la comunidad, abruma
    // al crear un grupo (igual que pasaba en el selector del perfil) — por defecto solo se ven las que
    // ya se pueden usar; las de mejora, que es lo que se va desbloqueando con el impulso de la gente,
    // quedan a un toque de distancia en vez de en la cara desde el día 1.
    moreCoversBtn.hidden = !showCoverPresets || !lockedCount;
    moreCoversBtn.textContent = showLockedCovers ? 'Ocultar las que faltan por desbloquear' : `Ver ${lockedCount} más por desbloquear`;
    moreCoversBtn.onclick = () => { showLockedCovers = !showLockedCovers; paintChoices(); };
    covers.replaceChildren(...chips.filter((c) => !c.locked || showLockedCovers).map((c) => c.el));
  };
  const save = h('button', { class: 'btn primary block', type: 'button', disabled: draft.name.trim().length < 2, onClick: async () => {
    save.disabled = true;
    error.textContent = '';
    try {
      await onSave({ name: draft.name, description: draft.description, icon: draft.icon, color: draft.color, theme: draft.theme, cover: draft.cover, iconBlob: draft.iconBlob, coverBlob: draft.coverBlob });
    } catch (err) {
      error.textContent = err.message;
      save.disabled = false;
    }
  } }, label);
  paintChoices();
  paintPreview();
  const el = h(
    'div',
    { class: 'gform' },
    preview,
    h('label', { class: 'field', for: 'g-name' }, h('span', null, 'Nombre'), name),
    h('label', { class: 'field', for: 'g-desc' }, h('span', null, 'Descripción'), desc),
    h('div', { class: 'section-label', style: { padding: '8px 0' } }, 'Icono'),
    h('div', { class: 'chips' }, iconImgBtn, iconImgDel, iconFile),
    h('p', { class: 'hint' }, 'Una imagen redonda propia, como la foto de un perfil.'),
    h('div', { class: 'chips', style: { 'margin-top': '8px' } }, toggleIconPresetsBtn),
    icons,
    h('div', { class: 'section-label', style: { padding: '16px 0 8px' } }, 'Color'),
    colors,
    h('div', { class: 'section-label', style: { padding: '16px 0 8px' } }, 'Temática'),
    themes,
    boardHint,
    h('div', { class: 'section-label', style: { padding: '16px 0 8px' } }, 'Portada'),
    h('div', { class: 'chips' }, coverImgBtn, coverImgDel, coverFile),
    coverPreview,
    h('p', { class: 'hint' }, 'Una imagen propia para el fondo del grupo.'),
    h('div', { class: 'chips', style: { 'margin-top': '8px' } }, toggleCoverPresetsBtn),
    covers,
    moreCoversBtn,
    error,
    h('div', { style: { 'margin-top': '16px' } }, save),
  );
  return { el, focus: () => name.focus() };
}

// ---------- lista de grupos ----------
// ---------- grupos que quizás te interesen (gente que sigues ya está dentro) ----------
function groupSuggestionReason(s) {
  const extra = s.friendsInGroup - 1;
  return `${s.sampleFriend ?? 'Alguien que sigues'}${extra > 0 ? ` y ${extra} más` : ''} ${s.friendsInGroup === 1 ? 'está' : 'están'} en este grupo`;
}

function groupSuggestions(onJoined) {
  const wrap = h('div', { class: 'gsugg', hidden: true });
  const row = h('div', { class: 'gsugg-row' });
  wrap.append(h('div', { class: 'section-label tight', style: { padding: '2px 16px 6px' } }, 'Grupos que quizás te interesen'), row);
  const removed = new Set();
  let data = null;

  function paint() {
    const list = (data ?? []).filter((s) => !removed.has(s.group.id));
    wrap.hidden = list.length === 0;
    row.replaceChildren(...list.map((s) => {
      const g = s.group;
      const joinBtn = h('button', { class: 'btn primary small', type: 'button', disabled: g.full ? true : null }, g.full ? 'Lleno' : 'Unirme');
      const dismissBtn = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Quitar sugerencia' }, icon('close', 14));
      joinBtn.onclick = async () => {
        joinBtn.disabled = true;
        try {
          const res = await api('POST', `/api/groups/discover/${g.id}/join`);
          removed.add(g.id);
          paint();
          await onJoined();
          location.hash = `#/grupo/${res.group.id}`;
          toast(`Te uniste a ${g.name}`);
        } catch (err) {
          toast(err.message, true);
          joinBtn.disabled = false;
        }
      };
      dismissBtn.onclick = () => { removed.add(g.id); paint(); };
      return h('div', { class: 'gsugg-card', style: { '--g': g.color } }, groupIcon(g, 44), h('div', { class: 'name' }, g.name, verifiedMark(g), sponsoredPill(g)), h('div', { class: 'sub' }, g.sponsored ? 'Comunidad patrocinada' : groupSuggestionReason(s)), h('div', { class: 'actions two' }, joinBtn, dismissBtn));
    }));
  }

  (async () => {
    try { ({ suggestions: data } = await api('GET', '/api/groups/suggestions')); } catch { data = []; }
    paint();
  })();

  return wrap;
}

export async function groupsView(root) {
  const list = h('div', { class: 'list enter' });
  setTimeout(() => list.classList.remove('enter'), 900); // la entrada se anima una vez, no en cada repintado
  const sugg = groupSuggestions(refreshGroups);
  root.append(
    h('header', { class: 'top' }, h('h1', null, 'Grupos'), h('div', { class: 'top-actions' }, h('a', { class: 'icon-btn', href: '#/comunidades', 'aria-label': 'Comunidades destacadas' }, icon('compass')), h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Unirme con un código', onClick: () => openJoinSheet(root) }, icon('link')), h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Crear un grupo', onClick: () => openCreateSheet(root) }, icon('plus')))),
    sugg,
    list,
  );
  const paint = () => {
    list.replaceChildren();
    if (store.groups.length === 0) {
      list.append(h('div', { class: 'empty' }, h('div', { class: 'art' }, h('i'), h('i'), h('i'), h('b')), h('h2', null, 'Aún no estás en ningún grupo'), h('p', null, 'Crea uno para tus amigos o entra con un código de invitación.'), h('div', { class: 'empty-actions' }, h('button', { class: 'btn primary', type: 'button', onClick: () => openCreateSheet(root) }, icon('plus', 18), 'Crear un grupo'), h('button', { class: 'btn line', type: 'button', onClick: () => openJoinSheet(root) }, 'Tengo un código'), h('a', { class: 'btn plain', href: '#/comunidades' }, icon('compass', 18), 'Ver comunidades'))));
      return;
    }
    for (const g of store.groups) {
      // 23-dic: mismo hueco que ya se cerró en la lista de chats 1 a 1 — el último mensaje de un
      // grupo nunca pasaba por previewBody(), así que un sticker/encuesta/reto/historia/nota de
      // voz se veía aquí como su texto crudo («:poll:3:») en vez de un resumen legible.
      const last = g.last ? `${g.last.mine ? 'Tú' : g.last.who}: ${previewBody(g.last.body)}` : 'Aún no hay mensajes';
      list.append(
        h(
          'a',
          { class: `row chat-row${g.unread > 0 ? ' unread' : ''}`, href: `#/grupo/${g.id}`, style: { '--g': g.color } },
          groupIcon(g, 52),
          h('div', { class: 'body' }, h('div', { class: 'name' }, g.name, verifiedMark(g)), h('div', { class: `sub${g.unread ? ' strong' : ''}` }, last)),
          h('div', { class: 'meta' }, g.last && h('span', null, shortTime(g.last.at)), g.unread > 0 && h('span', { class: 'badge', 'aria-label': `${g.unread} sin leer` }, g.unread > 99 ? '99+' : g.unread)),
        ),
      );
    }
  };
  paint();
  const off = bus.on('groups', paint);
  refreshGroups().catch(() => {});
  return off;
}

function openCreateSheet(root) {
  const form = groupForm(null, {
    label: 'Crear grupo',
    onSave: async ({ iconBlob, coverBlob, ...data }) => {
      const { group } = await api('POST', '/api/groups', data);
      // La imagen (si se eligió una) se sube justo aquí, apenas existe el id del grupo nuevo — así
      // la persona ya eligió cómo se ve todo desde el principio, en un solo paso, sin tener que
      // entrar después a Editar grupo a terminarlo.
      try {
        if (iconBlob) await upload('PUT', `/api/groups/${group.id}/icon-image`, iconBlob);
        if (coverBlob) await upload('PUT', `/api/groups/${group.id}/cover-image`, coverBlob);
      } catch {
        toast('El grupo se creó, pero la imagen no se pudo subir — puedes intentarlo de nuevo desde Editar grupo', true);
      }
      close();
      await refreshGroups().catch(() => {});
      location.hash = `#/grupo/${group.id}`;
      toast('Grupo creado. Invita a tu gente con el código del grupo.');
    },
  });
  const close = openSheet(root, 'Nuevo grupo', form.el);
  form.focus();
}

function openJoinSheet(root) {
  const error = h('p', { class: 'error', role: 'alert' });
  const input = h('input', { class: 'input code-input', id: 'j-code', placeholder: 'Código o enlace de invitación', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false' });
  const go = () => {
    const code = codeFrom(input.value);
    if (!code) return void (error.textContent = 'Escribe el código de 8 letras y números que te enviaron.');
    close();
    location.hash = `#/grupos/unirse/${code}`;
  };
  input.addEventListener('keydown', (e) => e.key === 'Enter' && go());
  const close = openSheet(root, 'Unirme con un código', h('div', null, h('p', { class: 'hint', style: { margin: '4px 0 12px' } }, 'Pega el código o el enlace que te pasó alguien del grupo.'), input, error, h('div', { style: { 'margin-top': '16px' } }, h('button', { class: 'btn primary block', type: 'button', onClick: go }, 'Continuar'))));
  input.focus();
}

// ---------- invitación ----------
export async function joinView(root, code) {
  root.append(h('header', { class: 'top has-back' }, h('a', { class: 'icon-btn', href: '#/grupos', 'aria-label': 'Volver a los grupos' }, icon('back')), h('h1', null, 'Invitación')));
  let group;
  try {
    ({ group } = await api('GET', `/api/groups/preview/${encodeURIComponent(code)}`));
  } catch (err) {
    root.append(h('div', { class: 'empty' }, h('h2', null, 'Invitación no válida'), h('p', null, err.message), h('a', { class: 'btn primary', href: '#/grupos' }, 'Volver a mis grupos')));
    return;
  }
  const error = h('p', { class: 'error', role: 'alert' });
  const btn = h('button', { class: 'btn primary block', type: 'button', onClick: async () => {
    btn.disabled = true;
    error.textContent = '';
    try {
      const res = await api('POST', '/api/groups/join', { code });
      await refreshGroups().catch(() => {});
      location.hash = `#/grupo/${res.group.id}`;
      if (res.joined) toast(`Te uniste a ${group.name}`);
    } catch (err) {
      error.textContent = err.message;
      btn.disabled = false;
    }
  } }, group.joined ? 'Abrir el grupo' : 'Unirme al grupo');
  root.append(
    h(
      'div',
      { class: 'invite', style: { '--g': group.color } },
      cover(group.cover),
      h('div', { class: 'invite-body' }, h('div', { class: 'invite-icon' }, groupIcon(group, 84)), h('h2', null, group.name), group.description && h('p', { class: 'desc' }, group.description), h('div', { class: 'invite-meta' }, h('span', { class: 'pill' }, `${group.members} ${group.members === 1 ? 'miembro' : 'miembros'}`)), error, btn),
    ),
  );
}

// ---------- chat del grupo ----------
const SYSTEM_TEXT = {
  create: (m) => [h('b', null, m.sender.name), ' creó el grupo'],
  join: (m) => (m.mine ? ['Te has unido al grupo'] : [h('b', null, m.sender.name), ' se ha unido']),
  leave: (m) => (m.mine ? ['Has salido del grupo'] : [h('b', null, m.sender.name), ' salió del grupo']),
  kick: (m) => [h('b', null, m.sender.name), ' fue expulsado'],
  admin: (m) => [h('b', null, m.sender.name), ' ahora es administrador'],
  unadmin: (m) => [h('b', null, m.sender.name), ' ya no es administrador'],
  award: (m) => {
    const b = parseAward(m.body);
    return [h('b', null, b.by), ' dio ', awardChip({ name: b.n, emoji: b.e, color: b.c }), ' a ', h('b', null, m.mine ? 'ti' : m.sender.name)];
  },
  boost: (m) => [h('b', null, m.sender.name), Number(m.body) > 0 ? ` mejoró la comunidad · Mejora ${m.body}` : ' mejoró la comunidad'],
  verified: () => ['La comunidad ya es verificada ✓'],
};
const SYSTEM_DOT = { create: '✦', join: '+', leave: '–', kick: '×', admin: '◆', unadmin: '◇', award: '✦', boost: '▲', verified: '✓' };
function parseAward(body) {
  try {
    const b = JSON.parse(body);
    return { n: String(b.n ?? ''), e: String(b.e ?? '⭐'), c: /^#[0-9a-f]{6}$/i.test(b.c) ? b.c : '#5B6EF5', by: String(b.by ?? '') };
  } catch {
    return { n: '', e: '⭐', c: '#5B6EF5', by: '' };
  }
}

// Color por defecto del nombre de quien creó el grupo y de la administración (igual en el chat
// y en la lista de miembros); un rol personalizado con su propio color manda sobre este.
const ROLE_COLORS = { owner: '#FFD166', admin: '#FF7A5C' };

/**
 * Etiqueta junto al nombre (chat, lista de miembros y ficha rápida) para que se note de un
 * vistazo quién es quién: una sola forma visual para dueño, administración y rol personalizado,
 * en vez de tres estilos distintos como antes. `customRole` es el rol propio ({ name, color })
 * de alguien sin cargo de dueño/admin — solo se usa cuando no hay `tier`.
 */
function gmRoleTag(tier, customRole) {
  if (tier === 'owner') return h('span', { class: 'gm-tag owner', title: 'Creó el grupo' }, icon('crown', 12), 'Creador');
  if (tier === 'admin') return h('span', { class: 'gm-tag admin', title: 'Administrador' }, icon('shield', 12), 'Admin');
  if (customRole) return h('span', { class: 'gm-tag custom', style: { '--c': customRole.color }, title: 'Rol del grupo' }, icon('star', 12), customRole.name);
  return null;
}

/** Mini-ficha estilo Discord: al tocar un nombre o avatar, en el chat del grupo o en la lista de
 *  miembros — con acceso directo a Reportar/Bloquear, sin tener que salir al perfil completo. */
async function openGroupMiniProfile(root, username, members = []) {
  const member = members.find((x) => x.user.username === username);
  const content = h('div', { class: 'mini-prof' });
  const ren = async () => {
    let m = member;
    let u = m?.user;
    if (!u) {
      try { ({ user: u } = await api('GET', `/api/users/${encodeURIComponent(username)}`)); } catch { return; }
      m = { user: u, roles: [], role: 'member', badges: [], awards: [] };
    }
    const topRole = m.roles?.[0] ?? null;
    const tier = m.role === 'owner' ? 'owner' : m.role === 'admin' ? 'admin' : null;
    const nameColor = m.nameColor ?? topRole?.color ?? (tier === 'owner' ? ROLE_COLORS.owner : tier === 'admin' ? ROLE_COLORS.admin : null);
    content.replaceChildren(
      h('div', { class: 'mini-head' }, avatar(u, { size: 72, framed: true, presence: true }),
        h('h3', { class: 'mini-name with-marks' }, ...nameWithMarks(h('span', nameColor ? { class: 'rc', style: { '--rc': nameColor } } : null, u.name), u, gmRoleTag(tier, !tier && topRole ? topRole : null)))),
      h('div', { class: 'mini-handle' }, `@${u.username}`),
      u.bio && h('p', { class: 'mini-bio' }, u.bio),
      // Si no hay cargo de dueño/admin, el primer rol ya se ve como etiqueta junto al nombre —
      // aquí solo se listan los roles extra, para no repetir la misma pastilla dos veces.
      (() => {
        const rest = tier ? (m.roles ?? []) : (m.roles ?? []).slice(1);
        return rest.length > 0 && h('div', { class: 'mini-section' }, h('div', { class: 'section-label tight' }, 'Roles'), h('div', { class: 'chips' }, ...rest.map((r) => h('span', { class: 'grole', style: { '--c': r.color } }, r.name))));
      })(),
      // Las insignias son un logro, no una etiqueta funcional como el rol — se muestran con el mismo
      // molde hexagonal que la Vitrina del perfil, no como chip de texto plano.
      (m.awards?.length ?? 0) > 0 && h('div', { class: 'mini-section' }, h('div', { class: 'section-label tight' }, 'Insignias'), h('div', { class: 'vitrina-pinned showcase' }, ...m.awards.map((a) => h('div', { class: 'showcase-it', title: a.name }, hexBadge(a.color, a.emoji, 44), h('span', { class: 'showcase-label' }, a.name))))),
      h('div', { class: 'mini-actions' },
        u.username !== store.me.username && h('a', { class: 'btn primary block', href: `#/chat/${encodeURIComponent(u.username)}` }, icon('chat', 18), 'Enviar mensaje'),
        h('a', { class: 'btn line block', href: `#/u/${encodeURIComponent(u.username)}`, style: { 'margin-top': '8px' } }, icon('user', 18), 'Ver perfil completo'),
        // Reportar/bloquear a alguien del grupo sin tener que salir a su perfil aparte — lo pidió
        // explícitamente: "cosas que ayudan a otros y son eficientes como reportar, bloquear".
        u.username !== store.me.username && h('div', { class: 'chips', style: { 'margin-top': '10px' } },
          h('button', { class: 'chip', type: 'button', onClick: () => openReport(root, u) }, icon('flag', 15), 'Reportar'),
          h('button', { class: 'chip', type: 'button', onClick: async () => {
            try {
              await setBlocked(u, true);
              toast(`Bloqueaste a ${u.name}`);
              close();
            } catch (err) { toast(err.message, true); }
          } }, icon('block', 15), 'Bloquear'))));
  };
  const close = openSheet(root, 'Ficha rápida', content);
  ren();
}

// Resalta los @usuario dentro de un mensaje de canal; el servidor ya confirmó cuáles son
// menciones reales (miembros del grupo), así que aquí solo se busca ese mismo texto exacto.
const MENTION_RE = /(^|[^\w])@([a-z0-9._]{3,20})/gi;
function mentionBody(bodyText, mentions) {
  if (!mentions?.length) return bodyText;
  const set = new Set(mentions.map((u) => u.toLowerCase()));
  const out = [];
  let last = 0;
  let m;
  MENTION_RE.lastIndex = 0;
  while ((m = MENTION_RE.exec(bodyText))) {
    const uname = m[2].toLowerCase();
    if (!set.has(uname)) continue;
    const start = m.index + m[1].length;
    out.push(bodyText.slice(last, start));
    out.push(h('span', { class: 'mention' }, `@${m[2]}`));
    last = start + 1 + m[2].length;
  }
  out.push(bodyText.slice(last));
  return out;
}

export async function groupChatView(root, id, { focusMessageId = null } = {}) {
  let data;
  let page;
  try {
    [data, page] = await Promise.all([api('GET', `/api/groups/${id}`), api('GET', `/api/groups/${id}/messages`)]);
  } catch (err) {
    root.append(h('header', { class: 'top has-back' }, h('a', { class: 'icon-btn', href: '#/grupos', 'aria-label': 'Volver' }, icon('back')), h('h1', null, 'Grupo')), h('div', { class: 'empty' }, h('h2', null, 'No se pudo abrir el grupo'), h('p', null, err.message), h('a', { class: 'btn primary', href: '#/grupos' }, 'Volver a mis grupos')));
    return;
  }
  let group = data.group;
  let messages = page.messages;
  let more = page.more;
  let tempId = 0;
  let channels = data.channels ?? [];
  let categories = data.categories ?? [];
  let myPerms = new Set(data.myPermissions ?? []);
  let members = data.members ?? [];
  let currentChannel = channels[0]?.id ?? 0;
  let openThreadId = null;
  let reloadOpenThread = null;
  // ---------- canales de voz: estado de la llamada actual (mesh WebRTC, sin servidor de media) ----------
  const voiceRosters = new Map(); // cid -> [{id, username, name, photo, muted}], se llena con los avisos 'voiceupdate' (lleguen o no estando conectada)
  let joinedVoice = null; // cid del canal de voz al que estás conectada ahora mismo, o null
  let micMuted = false;
  let deafened = false;
  let localStream = null;
  // Vídeo en la llamada de grupo (11-dic): se decide SOLO al unirse ("Unirse"/"Unirse con cámara"),
  // igual que ya funcionaba en las llamadas 1 a 1 (calls.js) — así nunca hace falta renegociar la
  // conexión ya abierta (añadir una pista de vídeo a media llamada obligaría a repetir la oferta/
  // respuesta con cada persona conectada, una por una). Para activar la cámara a mitad de la
  // llamada, de alcance honesto, hay que salir y volver a entrar eligiendo "Con cámara".
  let hasVideo = false; // si YO me uní con cámara a esta llamada
  let camOff = false; // si, habiéndome unido con cámara, la apagué sin salir de la llamada
  let localVideoEl = null; // <video> de mi propia cámara (se reutiliza el mismo nodo entre repintados, como en calls.js)
  let studyTick = null; // intervalo que refresca la cuenta atrás de la sala de estudiar juntos mientras está a la vista
  const peerConns = new Map(); // peerId -> RTCPeerConnection
  const audioEls = new Map(); // peerId -> <audio> con su stream remoto (de cualquiera, tenga o no cámara)
  const videoEls = new Map(); // peerId -> <video> con su cámara, solo para quien se unió con vídeo
  // "Orador activo" tipo Zoom/Meet (11-dic, noche): quien habla más fuerte en cada momento pasa a
  // una celda grande arriba, con el resto en una tira de miniaturas debajo — en vez de que todas
  // las celdas midan siempre lo mismo, como en la cuadrícula plana de Discord. activeSpeaker guarda
  // la clave (id de usuario, como string) de quien está destacada ahora mismo; activeSpeakerSince
  // sirve para no cambiar de foco cada vez que el nivel sube un poco (evita un parpadeo molesto si
  // dos personas hablan casi a la vez).
  let activeSpeaker = null;
  let activeSpeakerSince = 0;
  const RTC_CONFIG = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] }; // solo STUN, sin TURN: puede fallar detrás de algunos NATs simétricos
  // Aro de "quien habla" animado con el volumen real (11-dic, noche): Discord solo enciende un aro
  // verde fijo en cuanto detecta cualquier sonido; aquí se mide el nivel de audio de verdad (Web
  // Audio, un AnalyserNode por persona) y se pinta como un brillo continuo que sube y baja con la
  // voz, más vistoso — "más cosas que Discord", pedido explícito. levelMeters guarda el analizador
  // de cada persona (clave: su id de usuario, como string); voiceLevelRaf es el único bucle de
  // animación compartido que aplica esos niveles a cualquier elemento visible con ese id.
  const levelMeters = new Map(); // key -> { ctx, analyser, data, raf }
  let voiceLevelRaf = null;
  function attachLevelMeter(stream, key) {
    stopLevelMeter(key);
    try {
      const ctx = new AudioContext();
      ctx.resume().catch(() => {}); // los navegadores arrancan el AudioContext "suspended" hasta un gesto del usuario — unirse a la llamada ya cuenta como uno, pero hay que pedirlo explícitamente
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.55;
      src.connect(analyser);
      levelMeters.set(key, { ctx, analyser, data: new Uint8Array(analyser.frequencyBinCount), level: 0 });
    } catch {
      /* AudioContext no disponible (navegador viejo, permiso denegado): sin aro animado, la llamada sigue igual */
    }
  }
  function stopLevelMeter(key) {
    const m = levelMeters.get(key);
    if (!m) return;
    m.ctx.close().catch(() => {});
    levelMeters.delete(key);
  }
  // speakUntil: key -> hasta qué momento se le sigue considerando "hablando" — un pequeño margen
  // (350ms) para que el borde no parpadee a cada rato si la voz baja un instante entre palabras.
  const speakUntil = new Map();
  function startVoiceLevelLoop() {
    if (voiceLevelRaf) return;
    const frame = () => {
      const now = Date.now();
      let maxKey = null;
      let maxLevel = 0;
      for (const [key, m] of levelMeters) {
        m.analyser.getByteTimeDomainData(m.data);
        let sum = 0;
        for (let i = 0; i < m.data.length; i++) { const v = (m.data[i] - 128) / 128; sum += v * v; }
        const rms = Math.sqrt(sum / m.data.length);
        const level = Math.min(1, rms * 7); // amplificado: una voz normal no satura los ±128 de amplitud
        if (level > 0.1) speakUntil.set(key, now + 350);
        const speaking = (speakUntil.get(key) ?? 0) > now;
        // Borde sólido, sin difuminar, igual que en las apps de llamadas más usadas: un simple
        // on/off de "está hablando ahora mismo", no un halo que crece y se encoge con el volumen.
        for (const el of root.querySelectorAll(`[data-voice-peer="${CSS.escape(key)}"]`)) el.classList.toggle('speaking', speaking);
        if (level > maxLevel) { maxLevel = level; maxKey = key; }
      }
      // Cambiar de "orador activo" solo si de verdad alguien está hablando claramente más fuerte
      // (0.15) y ya pasó al menos 600ms desde el último cambio — si no, con dos personas hablando
      // a la vez el foco estaría saltando de una a otra varias veces por segundo, muy molesto.
      if (maxKey && maxLevel > 0.15 && maxKey !== activeSpeaker && now - activeSpeakerSince > 600) {
        activeSpeaker = maxKey;
        activeSpeakerSince = now;
        if (hasVideo || videoEls.size > 0) paintVoicePanel();
      }
      voiceLevelRaf = requestAnimationFrame(frame);
    };
    voiceLevelRaf = requestAnimationFrame(frame);
  }
  function stopVoiceLevelLoop() {
    if (voiceLevelRaf) { cancelAnimationFrame(voiceLevelRaf); voiceLevelRaf = null; }
    for (const key of [...levelMeters.keys()]) stopLevelMeter(key);
    speakUntil.clear();
    activeSpeaker = null;
    activeSpeakerSince = 0;
  }
  const unreadChans = new Set();
  let collapsed;
  try {
    collapsed = new Set(JSON.parse(localStorage.getItem(`gm-collapsed-${id}`) || '[]'));
  } catch {
    collapsed = new Set();
  }

  const headSub = h('span', { class: 'gsub' });
  const headTitle = h('b');
  const headIcon = h('span', { class: 'hi' });
  const pinCountEl = h('span', { class: 'pin-count' });
  const pinBtn = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Mensajes fijados', onClick: () => openPins() }, icon('pin', 20), pinCountEl);
  // 23-dic: mensajes programados en el canal — mismo mecanismo ya probado del chat 1 a 1 (ver
  // views-chat.js). 24-dic: este botón, más el de "Información" al final de la cabecera, dejaban
  // la cabecera con 5 botones fijos de 40px — medido con Playwright a 320px, el nombre del grupo
  // se quedaba con solo 18px de ancho real (una letra y el punto de "…", ilegible). El chat 1 a 1
  // nunca tuvo este problema porque ya mete "Mensajes programados" dentro de un menú "más opciones"
  // en vez de un botón propio (ver openMenu() en views-chat.js) — mismo patrón aplicado aquí: este
  // botón y el de información se unen en un único menú, liberando un hueco entero de 40px+gap para
  // el nombre. No se pierde ningún acceso: solo se agrupan dos acciones secundarias en una.
  function openMoreMenu() {
    const previous = document.activeElement;
    const close = () => { menu.remove(); document.removeEventListener('keydown', onKey); previous?.focus?.(); };
    const onKey = (e) => e.key === 'Escape' && close();
    const item = (label, ic, fn) => h('button', { class: 'menu-item', type: 'button', onClick: () => { close(); fn(); } }, icon(ic, 20), label);
    const menu = h('div', { class: 'sheet-wrap' },
      h('div', { class: 'sheet-back', onClick: close }),
      h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Más opciones' },
        h('div', { class: 'sheet-head' }, h('h2', { style: { 'padding-left': '12px' } }, group.name)),
        item('Mensajes programados', 'clock', openScheduledList),
        item('Información del grupo', 'info', () => { location.hash = `#/grupo/${id}/info`; })));
    root.append(menu);
    document.addEventListener('keydown', onKey);
    menu.querySelector('.menu-item')?.focus();
  }
  const moreBtn = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Más opciones', onClick: openMoreMenu }, icon('more'));
  const paintPinBtn = () => {
    const n = channels.find((c) => c.id === currentChannel)?.pinCount ?? 0;
    pinBtn.classList.toggle('has-pins', n > 0);
    pinCountEl.textContent = n > 0 ? String(n) : '';
  };
  // Barra de fijado (23-dic, pedido directo tras construir "fijar mensaje" en el chat 1 a 1 y en el
  // grupo: "que la gente pueda ver que escribieron" sin abrir la lista) — el más reciente fijado del
  // canal actual, siempre visible debajo de la cabecera. Por canal, como el propio fijado de grupo.
  let pins = [];
  const pinBanner = h('div', { class: 'pin-banner', hidden: true });
  const pinPreviewEl = (m) => stickerOf(m.body, stickers) ? stickerEl(stickerOf(m.body, stickers)) : customStickerEl(m.body) ?? sharedPostEl(m.body) ?? sharedStoryEl(m.body) ?? mentionBody(m.body, m.mentions);
  function paintPinBanner() {
    const top = pins[0];
    pinBanner.hidden = !top;
    if (!top) { pinBanner.replaceChildren(); return; }
    pinBanner.replaceChildren(
      h('button', { class: 'pin-banner-body', type: 'button', onClick: () => jumpTo(top.id) },
        icon('pin', 16),
        h('div', { class: 't' }, h('b', null, top.sender.name), h('span', null, pinPreviewEl(top))),
        pins.length > 1 && h('span', { class: 'n' }, `+${pins.length - 1}`),
      ),
      myPerms.has('messages') && h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Quitar de fijados', onClick: async () => {
        try {
          await api('DELETE', `/api/groups/${id}/messages/${top.id}/pin`);
          const own = messages.find((x) => x.id === top.id);
          if (own) { own.pinned = false; paint(); }
          pins = pins.filter((p) => p.id !== top.id);
          const ch = channels.find((c) => c.id === currentChannel);
          if (ch) ch.pinCount = pins.length;
          paintPinBanner();
          paintPinBtn();
        } catch (err) {
          toast(err.message, true);
        }
      } }, icon('close', 16)),
    );
  }
  async function loadPins() {
    try {
      const d = await api('GET', `/api/groups/${id}/channels/${currentChannel}/pins`);
      pins = d.pins;
    } catch {
      pins = [];
    }
    paintPinBanner();
  }
  // 23-dic: indicador de "escribiendo…" para canales de grupo — el chat 1 a 1 ya lo tenía, los grupos
  // nunca lo tuvieron ("faltan cosas"). Por canal (no por todo el grupo), con varias personas a la vez.
  const typingByChannel = new Map(); // id de canal -> Map(username -> {name, timer})
  function setTyping(channelId, username, name) {
    let m = typingByChannel.get(channelId);
    if (!m) { m = new Map(); typingByChannel.set(channelId, m); }
    clearTimeout(m.get(username)?.timer);
    const timer = setTimeout(() => { m.delete(username); if (channelId === currentChannel) paintHeadSub(); }, 3500);
    m.set(username, { name, timer });
    if (channelId === currentChannel) paintHeadSub();
  }
  function typingText() {
    const names = [...(typingByChannel.get(currentChannel)?.values() ?? [])].map((x) => x.name);
    if (names.length === 0) return null;
    if (names.length === 1) return `${names[0]} está escribiendo…`;
    if (names.length === 2) return `${names[0]} y ${names[1]} están escribiendo…`;
    return 'Varias personas están escribiendo…';
  }
  // la cabecera dice en qué canal estás (antes solo lo decía el texto gris del cuadro de escribir)
  const paintHeadSub = () => {
    const typing = typingText();
    if (typing) { headSub.textContent = typing; headSub.classList.add('typing-now'); return; }
    headSub.classList.remove('typing-now');
    const ch = channels.find((c) => c.id === currentChannel);
    const where = !ch ? '' : ch.kind === 'voice' ? `Voz · ${ch.name}` : ch.kind === 'forum' ? `Foro · ${ch.name}` : `#${ch.name}`;
    headSub.textContent = `${where ? `${where} · ` : ''}${group.members} ${group.members === 1 ? 'miembro' : 'miembros'}`;
  };
  const paintHead = () => {
    root.style.setProperty('--g', group.color);
    headIcon.replaceChildren(groupIcon(group, 40));
    headTitle.replaceChildren(group.name, verifiedMark(group));
    paintHeadSub();
  };

  let bg = null;
  const bgSlot = h('div');
  const paintBg = () => { const layer = backgroundLayer(bg); bgSlot.replaceChildren(...(layer ? [layer] : [])); };
  async function loadBg() {
    try {
      const r = await api('GET', `/api/groups/${id}/background`);
      bg = r.background;
      paintBg();
    } catch {}
  }

  const list = h('div', { class: 'messages gm-list', role: 'log', 'aria-label': `Mensajes de ${group.name}` });
  // "Responder a un mensaje" (23-dic): mismo patrón ya probado del chat 1 a 1 — nunca había llegado
  // a los grupos (solo existía el hilo, mecanismo más pesado para una sub-conversación sostenida).
  let replyingTo = null;
  const replyBar = h('div', { class: 'reply-bar', hidden: true });
  function paintReplyBar() {
    replyBar.hidden = !replyingTo;
    if (!replyingTo) { replyBar.replaceChildren(); return; }
    replyBar.replaceChildren(
      icon('reply', 20),
      h('div', { class: 'rb-t' }, h('b', null, replyingTo.mine ? 'Respondiéndote a ti' : `Respondiendo a ${replyingTo.sender.name}`), h('span', null, previewBody(replyingTo.body))),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Cancelar respuesta', onClick: () => { replyingTo = null; paintReplyBar(); input.focus(); } }, icon('close', 18)),
    );
  }
  function startReply(m) {
    if (typeof m.id !== 'number' || m.pending || m.failed) return;
    replyingTo = m;
    paintReplyBar();
    input.focus();
  }
  function takeReply() {
    const r = replyingTo ? { id: replyingTo.id, mine: replyingTo.mine, senderName: replyingTo.mine ? 'Tú' : replyingTo.sender.name, body: replyingTo.body } : null;
    replyingTo = null;
    paintReplyBar();
    return r;
  }
  // 24-dic: editar un mensaje de canal ya enviado — mismo patrón ya probado en el chat 1 a 1.
  let editingMessage = null;
  const editBar = h('div', { class: 'reply-bar', hidden: true });
  function paintEditBar() {
    editBar.hidden = !editingMessage;
    if (!editingMessage) { editBar.replaceChildren(); return; }
    editBar.replaceChildren(
      icon('edit', 20),
      h('div', { class: 'rb-t' }, h('b', null, 'Editando mensaje')),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Cancelar edición', onClick: () => { cancelEdit(); input.focus(); } }, icon('close', 18)),
    );
  }
  // Como en WhatsApp: mientras se edita, el botón de enviar cambia a una marca de verificación —
  // así queda claro de un vistazo que ese toque guarda el cambio, no manda un mensaje nuevo.
  function paintSendIcon() {
    sendBtn.replaceChildren(icon(editingMessage ? 'check' : 'send', 22));
    sendBtn.setAttribute('aria-label', editingMessage ? 'Guardar edición' : 'Enviar');
  }
  function startEdit(m) {
    if (typeof m.id !== 'number' || !m.mine) return;
    replyingTo = null;
    paintReplyBar();
    editingMessage = m;
    input.value = m.body;
    autoGrow();
    paintEditBar();
    paintSendIcon();
    input.focus();
  }
  function cancelEdit() {
    if (!editingMessage) return;
    editingMessage = null;
    input.value = '';
    autoGrow();
    paintEditBar();
    paintSendIcon();
  }
  async function saveEdit() {
    const m = editingMessage;
    const newBody = input.value.trim();
    if (!newBody) { toast('El mensaje no puede quedar vacío', true); return; }
    input.value = '';
    autoGrow();
    editingMessage = null;
    paintEditBar();
    paintSendIcon();
    if (newBody === m.body) return;
    try {
      const res = await api('PATCH', `/api/groups/${id}/messages/${m.id}`, { body: newBody });
      const i = messages.findIndex((x) => x.id === m.id);
      if (i >= 0) { messages[i] = { ...messages[i], ...res.message }; paint(); }
      refreshGroups().catch(() => {});
    } catch (err) {
      toast(err.message, true);
    }
  }
  function jumpTo(mid) {
    const el = list.querySelector(`.gm[data-id="${mid}"]`);
    if (!el) { toast('Ese mensaje ya no está disponible', true); return; }
    el.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    el.classList.remove('flash');
    void el.offsetWidth;
    el.classList.add('flash');
    setTimeout(() => el.classList.remove('flash'), 1400);
  }
  const input = h('textarea', { id: 'gmsg', rows: '1', maxlength: '2000', placeholder: `Escribe en ${group.name}`, 'aria-label': 'Escribe un mensaje', enterkeyhint: 'send' });
  const sendBtn = h('button', { class: 'send', type: 'button', 'aria-label': 'Enviar', disabled: true }, icon('send', 22));
  const micBtn = h('button', { class: 'icon-btn mic-hold', type: 'button', 'aria-label': 'Mantén pulsado para grabar una nota de voz' }, icon('mic', 20));
  const composer = h('div', { class: 'composer voice-composer' });
  composer.append(stickerButton(composer, (st) => send(stickerBody(st))), h('button', { class: 'icon-btn poll-btn', type: 'button', 'aria-label': 'Crear una encuesta', onClick: () => openPollComposer() }, icon('poll', 20)), input, micBtn, sendBtn);
  wireHoldToRecord(micBtn);
  const voicePanel = h('div', { class: 'voice-bar' });
  voicePanel.hidden = true;
  // ---------- barra lateral de canales, agrupados en categorías (como en Discord) ----------
  const chancats = h('div', { class: 'chancats', role: 'tablist', 'aria-label': 'Canales del grupo' });
  const chanside = h('aside', { class: 'chanside' });
  const backdrop = h('div', { class: 'gm-backdrop', onClick: () => closeSide() });
  function closeSide() {
    chanside.classList.remove('open');
    backdrop.classList.remove('show');
  }
  function toggleSide() {
    const open = chanside.classList.toggle('open');
    backdrop.classList.toggle('show', open);
  }
  function toggleCollapse(catId) {
    const key = String(catId);
    if (collapsed.has(key)) collapsed.delete(key);
    else collapsed.add(key);
    try { localStorage.setItem(`gm-collapsed-${id}`, JSON.stringify([...collapsed])); } catch {}
    paintChans();
  }
  function channelRow(c) {
    const isVoice = c.kind === 'voice';
    const isForum = c.kind === 'forum';
    const isPlain = !isVoice && !isForum;
    const roster = isVoice ? (voiceRosters.get(c.id) ?? []) : [];
    const row = h('button', { class: `chanrow${isPlain && unreadChans.has(c.id) ? ' unread' : ''}${isVoice && joinedVoice === c.id ? ' voice-active' : ''}`, type: 'button', role: 'tab', 'aria-current': String(c.id === currentChannel), onClick: () => { switchChannel(c.id); closeSide(); } },
      isVoice ? icon(c.studyMode ? 'clock' : 'volume', 16) : isForum ? icon('thread', 16) : h('span', { class: 'hash', 'aria-hidden': 'true' }, '#'),
      h('span', { class: 'name' }, c.name),
      isPlain && h('i', { class: 'chdot', 'aria-hidden': 'true' }),
      isVoice && roster.length > 0 && h('span', { class: 'voice-count' }, String(roster.length)),
      isForum && c.postCount > 0 && h('span', { class: 'voice-count' }, String(c.postCount)));
    if (!isVoice || !roster.length) return row;
    // data-voice-peer: lo lee el bucle de animación de abajo (voiceLevelLoop) para que el aro de
    // cada persona brille según su volumen real, no solo un on/off fijo como el verde de Discord.
    return h('div', { class: 'chanrow-wrap' }, row, h('div', { class: 'voice-roster' }, ...roster.map((v) => {
      const av = avatar({ username: v.username, name: v.name, photo: v.photo }, { size: 20 });
      av.dataset.voicePeer = String(v.id);
      return h('div', { class: 'voice-roster-row' }, av, h('span', { class: 'n' }, v.name), v.muted && icon('micoff', 13));
    })));
  }
  const paintChans = () => {
    const uncategorized = channels.filter((c) => !c.categoryId);
    const body = uncategorized.map(channelRow);
    for (const cat of categories) {
      const isCollapsed = collapsed.has(String(cat.id));
      body.push(h('button', { class: `chancat-head${isCollapsed ? ' collapsed' : ''}`, type: 'button', onClick: () => toggleCollapse(cat.id) }, h('span', { class: 'chev' }, icon('down', 14)), h('b', null, cat.name)));
      if (!isCollapsed) body.push(...channels.filter((c) => c.categoryId === cat.id).map(channelRow));
    }
    chancats.replaceChildren(...body);
    const cur = channels.find((c) => c.id === currentChannel);
    if (cur) setFittingPlaceholder(input, `Escribe en #${cur.name}`);
    paintPinBtn();
    paintHeadSub();
  };
  chanside.append(
    h('div', { class: 'chanside-head' }, h('b', null, 'Canales'), myPerms.has('channels') && h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Gestionar canales', onClick: openChannels }, icon('plus', 18)), h('button', { class: 'icon-btn chanside-close', type: 'button', 'aria-label': 'Cerrar canales', onClick: () => closeSide() }, icon('close', 18))),
    chancats,
  );
  async function switchChannel(cid) {
    if (cid === currentChannel) return;
    currentChannel = cid;
    pins = [];
    paintPinBanner();
    unreadChans.delete(cid);
    paintChans();
    const ch = channels.find((c) => c.id === cid);
    // Un canal de voz no reemplaza el chat: se ve la barra de llamada arriba y el chat de texto (con stickers) sigue debajo, igual que en Discord.
    voicePanel.hidden = ch?.kind !== 'voice';
    if (ch?.kind === 'voice') paintVoicePanel();
    else stopStudyTick();
    // Un canal de foro no tiene cuadro de escribir normal: se escribe creando una publicación nueva.
    composer.hidden = ch?.kind === 'forum';
    messages = [];
    more = false;
    seenLen = null;
    firstPaint = true;
    paint();
    try {
      const d = await api('GET', `/api/groups/${id}/messages?channel=${cid}`);
      if (currentChannel !== cid) return;
      messages = d.messages;
      more = d.more;
      seenLen = null;
      firstPaint = true;
      paint('bottom');
      loadPins();
    } catch (err) {
      toast(err.message, true);
    }
  }

  // ---------- canales de voz (como en Discord): unirse/salir y la malla WebRTC entre quienes están conectadas ----------
  // El canal de voz es una barra fija encima del chat de texto del propio canal (no lo reemplaza): se puede
  // hablar y, a la vez, escribir o mandar stickers en el mismo canal, como en Discord.
  /** Cuadrícula de vídeo, como la llamada de grupo de Discord/Zoom: una celda por cada persona que
   *  se unió con cámara (yo incluida), con su nombre debajo. Quien no activó cámara al unirse sigue
   *  solo en la fila de chips de abajo, como siempre — no le falta nada, solo no tiene vídeo. */
  function paintVoiceVideoGrid(roster) {
    // El fondo de cada celda (se ve mientras carga la cámara, o del todo si alguien la apaga sin
    // salir) usa el color del grupo — así la pantalla de llamada se siente parte del grupo en vez
    // de una ventana genérica encima, en vez de un negro liso (pedido explícito, 11-dic: "la
    // portada dependerá de los colores del grupo"). La imagen de la cámara en sí, cuando hay, tapa
    // ese fondo por completo (object-fit: cover), así que no compiten entre sí.
    const tint = { '--g': group.color };
    const tiles = [];
    // Foco de "orador activo" (quien habla más fuerte ahora mismo, ver startVoiceLevelLoop): su
    // celda se marca "spotlight" y el CSS la pone grande arriba, con el resto como una tira de
    // miniaturas debajo — en vez de que todas midan siempre lo mismo.
    const spot = (key) => (activeSpeaker === key ? ' spotlight' : '');
    if (hasVideo) {
      if (!localVideoEl) localVideoEl = h('video', { class: 'voice-video-tile', autoplay: true, muted: true, playsinline: true });
      if (localStream) localVideoEl.srcObject = localStream;
      const meKey = String(store.me.id);
      tiles.push(h('div', { class: `voice-video-cell${camOff ? ' camoff' : ''}${spot(meKey)}`, style: tint, 'data-voice-peer': meKey }, localVideoEl, camOff ? h('div', { class: 'voice-video-camoff-ic' }, icon('video', 22)) : null, h('span', { class: 'voice-video-name' }, 'Tú')));
    }
    for (const [peerId, v] of videoEls) {
      const name = roster.find((r) => r.id === peerId)?.name ?? 'Alguien';
      tiles.push(h('div', { class: `voice-video-cell${spot(String(peerId))}`, style: tint, 'data-voice-peer': String(peerId) }, v, h('span', { class: 'voice-video-name' }, name)));
    }
    return tiles.length ? h('div', { class: 'voice-video-grid' }, ...tiles) : null;
  }
  function paintVoicePanel() {
    const ch = channels.find((c) => c.id === currentChannel);
    if (!ch || ch.kind !== 'voice') { stopStudyTick(); return; }
    const roster = voiceRosters.get(ch.id) ?? [];
    const connected = joinedVoice === ch.id;
    // Una fila como la barra de llamada de Discord/Telegram: icono, canal y estado ("Estás en la llamada"
    // o cuánta gente hay), y a la derecha Unirse o los controles. Debajo, quién está dentro.
    const status = connected ? 'Estás en la llamada' : roster.length ? `${roster.length} en la llamada` : 'Nadie en la llamada todavía';
    voicePanel.classList.toggle('connected', connected);
    // Antes los botones (Unirse/Con cámara, o los 4 controles ya conectada) iban en la misma fila
    // que el icono y el nombre del canal, empujándolo hasta truncarlo aunque hubiera texto corto
    // de sobra para mostrarse entero (ej. "voz-general" → "voz-gen…") — encontrado en auditoría del
    // 21-dic. Ahora van en su propia fila debajo, así el nombre nunca compite por espacio con ellos.
    voicePanel.replaceChildren(
      h('div', { class: 'voice-bar-row' },
        h('span', { class: 'voice-bar-ic', 'aria-hidden': 'true' }, icon(ch.studyMode ? 'clock' : 'volume', 18)),
        h('div', { class: 'voice-bar-info' }, h('b', null, ch.name), h('span', { class: `vb-status${connected ? ' on' : ''}`, role: 'status' }, status))),
      connected
        ? h('div', { class: 'voice-controls' },
            h('button', { class: `icon-btn${micMuted ? ' off' : ''}`, type: 'button', 'aria-label': micMuted ? 'Activar micrófono' : 'Silenciar micrófono', 'aria-pressed': String(micMuted), onClick: toggleMic }, icon(micMuted ? 'micoff' : 'mic', 18)),
            h('button', { class: `icon-btn${!hasVideo ? ' off' : camOff ? ' off' : ''}`, type: 'button', 'aria-label': !hasVideo ? 'Te uniste sin cámara: sal y vuelve a entrar con cámara para activarla' : camOff ? 'Activar cámara' : 'Apagar cámara', 'aria-pressed': String(hasVideo && !camOff), onClick: toggleCam }, icon('video', 18)),
            h('button', { class: `icon-btn${deafened ? ' off' : ''}`, type: 'button', 'aria-label': deafened ? 'Activar sonido' : 'Silenciar sonido', 'aria-pressed': String(deafened), onClick: toggleDeafen }, icon(deafened ? 'mute' : 'volume', 18)),
            h('button', { class: 'icon-btn danger', type: 'button', 'aria-label': 'Salir de la llamada', onClick: voiceLeave }, icon('phoneoff', 18)))
        : h('div', { class: 'voice-join-row' },
            h('button', { class: 'btn primary voice-join-btn', type: 'button', onClick: () => voiceJoin(ch.id, false) }, 'Unirse'),
            h('button', { class: 'btn soft voice-join-btn', type: 'button', onClick: () => voiceJoin(ch.id, true) }, icon('video', 16), 'Con cámara')),
      connected ? paintVoiceVideoGrid(roster) : null,
      roster.length > 0 && h('div', { class: 'voice-bar-members' }, ...roster.map((v) => {
        const av = avatar({ username: v.username, name: v.name, photo: v.photo }, { size: 24 });
        av.dataset.voicePeer = String(v.id);
        return h('div', { class: 'voice-chip', title: v.name }, av, h('span', { class: 'n' }, v.name), v.muted && h('span', { class: 'voice-muted-tag', 'aria-label': 'Micrófono silenciado' }, icon('micoff', 12)));
      })),
      ch.studyMode ? studyTimerBar(ch, connected) : null,
    );
    if (ch.studyMode) ensureStudyTick(ch); else stopStudyTick();
  }
  // ---------- sala de "estudiar juntos": temporizador compartido encima del canal de voz (igual para todas las conectadas) ----------
  function fmtRemain(ms) {
    const s = Math.max(0, Math.round(ms / 1000));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${m}:${String(r).padStart(2, '0')}`;
  }
  function studyTimerBar(ch, connected) {
    const remain = ch.timerEndsAt ? ch.timerEndsAt - Date.now() : null;
    const running = ch.timerPhase && remain !== null && remain > 0;
    const total = ch.timerPhase === 'break' ? STUDY_BREAK_MS : STUDY_FOCUS_MS;
    const pct = running ? Math.min(100, Math.max(0, Math.round((1 - remain / total) * 100))) : 0;
    const phaseLabel = ch.timerPhase === 'focus' ? 'Modo enfoque' : ch.timerPhase === 'break' ? 'Modo descanso' : 'Sin empezar';
    return h('div', { class: `study-card${running ? ` ${ch.timerPhase}` : ''}` },
      h('div', { class: 'study-card-head' },
        h('div', { class: 'study-card-icon' }, icon('clock', 17)),
        h('div', { class: 'study-card-titles' }, h('b', null, 'Estudiar juntos'), h('span', { class: 'study-card-sub' }, phaseLabel)),
        running && h('div', { class: 'study-countdown' }, fmtRemain(remain)),
      ),
      running && h('div', { class: 'study-progress' }, h('div', { class: 'study-progress-fill', style: { width: `${pct}%` } })),
      connected
        ? h('div', { class: 'study-card-controls' },
            h('button', { class: `study-chip${ch.timerPhase === 'focus' ? ' active' : ''}`, type: 'button', onClick: () => studyAction(ch.id, 'focus') }, 'Enfoque · 25 min'),
            h('button', { class: `study-chip${ch.timerPhase === 'break' ? ' active' : ''}`, type: 'button', onClick: () => studyAction(ch.id, 'break') }, 'Descanso · 5 min'),
            running && h('button', { class: 'study-chip stop', type: 'button', onClick: () => studyAction(ch.id, 'stop') }, 'Detener'))
        : h('p', { class: 'hint study-card-hint' }, running ? 'Únete a la llamada para manejar el temporizador.' : 'Un temporizador compartido de enfoque y descanso (como el método pomodoro), igual para todas las personas del canal. Únete a la llamada para manejarlo.'),
    );
  }
  async function studyAction(cid, action) {
    try {
      await api('POST', `/api/groups/${id}/voice/${cid}/timer`, { action });
    } catch (err) {
      toast(err.message, true);
    }
  }
  function stopStudyTick() {
    if (studyTick) { clearInterval(studyTick); studyTick = null; }
  }
  function ensureStudyTick(ch) {
    stopStudyTick();
    if (!ch.timerPhase || !ch.timerEndsAt || ch.timerEndsAt <= Date.now()) return;
    studyTick = setInterval(() => {
      if (currentChannel !== ch.id) return stopStudyTick();
      const fresh = channels.find((c) => c.id === ch.id);
      if (!fresh?.timerPhase || !fresh.timerEndsAt || fresh.timerEndsAt <= Date.now()) return paintVoicePanel();
      paintVoicePanel();
    }, 1000);
  }
  async function ensureMedia(withVideo) {
    if (localStream) return localStream;
    localStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: withVideo ? { facingMode: 'user' } : false });
    return localStream;
  }
  function makePeer(peerId) {
    let pc = peerConns.get(peerId);
    if (pc) return pc;
    pc = new RTCPeerConnection(RTC_CONFIG);
    // Par estable (comparando ids de usuario) para decidir quién cede si chocan dos ofertas a la vez
    // — patrón estándar de "negociación perfecta" de WebRTC, ver handleVoiceSignal más abajo.
    pc.polite = store.me.id > peerId;
    pc.makingOffer = false;
    peerConns.set(peerId, pc);
    if (localStream) for (const t of localStream.getTracks()) pc.addTrack(t, localStream);
    pc.onicecandidate = (e) => { if (e.candidate) sendSignal(peerId, { type: 'candidate', candidate: e.candidate.toJSON() }); };
    // Esto NO es "añadir la cámara a media llamada" (eso sigue sin existir, a propósito: hay que
    // salir y volver a entrar con "Con cámara"). Es solo terminar de encajar, justo al unirse, las
    // pistas que ya tenía cada quien desde el principio: si quien llamó primero (el recién llegado)
    // solo tenía audio pero yo ya tenía cámara, mi primera respuesta solo pudo negociar audio —
    // el navegador dispara esto automáticamente para pedir una segunda ronda que añada mi vídeo.
    pc.onnegotiationneeded = async () => {
      try {
        pc.makingOffer = true;
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        sendSignal(peerId, { type: 'offer', sdp: pc.localDescription.sdp });
      } catch {
        /* si falla, queda para la siguiente vez que cambie algo en la conexión */
      } finally {
        pc.makingOffer = false;
      }
    };
    pc.ontrack = (e) => {
      if (e.track.kind === 'video') {
        // Ambas pistas (audio y vídeo) de la misma persona llegan sobre el mismo MediaStream, así
        // que el <video> queda silenciado a propósito: su sonido ya se reproduce aparte, por el
        // <audio> de abajo (que sí respeta "Silenciar sonido") — si no, se oiría dos veces.
        let v = videoEls.get(peerId);
        if (!v) { v = h('video', { class: 'voice-video-tile', autoplay: true, playsinline: true, muted: true }); videoEls.set(peerId, v); paintVoicePanel(); }
        v.srcObject = e.streams[0];
      } else {
        let a = audioEls.get(peerId);
        if (!a) { a = new Audio(); a.autoplay = true; audioEls.set(peerId, a); }
        a.srcObject = e.streams[0];
        a.muted = deafened;
        attachLevelMeter(e.streams[0], String(peerId));
      }
    };
    return pc;
  }
  function sendSignal(to, data) {
    api('POST', `/api/groups/${id}/voice/${joinedVoice}/signal`, { to, data }).catch(() => {});
  }
  async function startCallTo(peerId) {
    const pc = makePeer(peerId);
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    sendSignal(peerId, { type: 'offer', sdp: offer.sdp });
  }
  function teardownPeer(peerId) {
    peerConns.get(peerId)?.close();
    peerConns.delete(peerId);
    const a = audioEls.get(peerId);
    if (a) a.srcObject = null;
    audioEls.delete(peerId);
    const v = videoEls.get(peerId);
    if (v) v.srcObject = null;
    videoEls.delete(peerId);
    stopLevelMeter(String(peerId));
  }
  function teardownCall() {
    for (const peerId of [...peerConns.keys()]) teardownPeer(peerId);
    if (localStream) { for (const t of localStream.getTracks()) t.stop(); localStream = null; }
    if (localVideoEl) localVideoEl.srcObject = null;
    hasVideo = false;
    camOff = false;
    stopVoiceLevelLoop();
  }
  async function voiceJoin(cid, withVideo) {
    try {
      await ensureMedia(withVideo);
    } catch {
      toast(withVideo ? 'No se pudo acceder a la cámara o el micrófono: revisa los permisos del navegador' : 'No se pudo acceder al micrófono: revisa los permisos del navegador', true);
      return;
    }
    try {
      const r = await api('POST', `/api/groups/${id}/voice/${cid}/join`, {});
      joinedVoice = cid;
      micMuted = false;
      deafened = false;
      hasVideo = withVideo;
      camOff = false;
      voiceRosters.set(cid, r.voice);
      attachLevelMeter(localStream, String(store.me.id));
      startVoiceLevelLoop();
      for (const peerId of r.peers) startCallTo(peerId);
      paintVoicePanel();
      paintChans();
    } catch (err) {
      toast(err.message, true);
    }
  }
  async function voiceLeave() {
    if (!joinedVoice) return;
    const cid = joinedVoice;
    joinedVoice = null;
    teardownCall();
    paintVoicePanel();
    paintChans();
    try { await api('POST', `/api/groups/${id}/voice/${cid}/leave`, {}); } catch {}
  }
  function toggleMic() {
    if (!localStream || !joinedVoice) return;
    micMuted = !micMuted;
    for (const t of localStream.getAudioTracks()) t.enabled = !micMuted;
    api('POST', `/api/groups/${id}/voice/${joinedVoice}/state`, { muted: micMuted }).catch(() => {});
    paintVoicePanel();
  }
  function toggleCam() {
    if (!localStream || !joinedVoice || !hasVideo) return;
    camOff = !camOff;
    for (const t of localStream.getVideoTracks()) t.enabled = !camOff;
    paintVoicePanel();
  }
  function toggleDeafen() {
    deafened = !deafened;
    for (const a of audioEls.values()) a.muted = deafened;
    paintVoicePanel();
  }
  async function handleVoiceSignal(ev) {
    if (ev.group !== Number(id) || !joinedVoice || ev.channel !== joinedVoice) return;
    try {
      const pc = makePeer(ev.from);
      const d = ev.data;
      if (d.type === 'offer') {
        // Las dos personas pueden intentar renegociar a la vez (p. ej. al unirse dos con cámara casi
        // al mismo tiempo). Si choca, la "educada" (la de mayor id) descarta su propia oferta a medio
        // mandar y acepta la que llegó; la otra ignora la oferta ajena y espera a que le respondan.
        const collision = d.type === 'offer' && (pc.makingOffer || pc.signalingState !== 'stable');
        if (collision && !pc.polite) return;
        if (collision) await pc.setLocalDescription({ type: 'rollback' });
        await pc.setRemoteDescription({ type: 'offer', sdp: d.sdp });
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        sendSignal(ev.from, { type: 'answer', sdp: answer.sdp });
      } else if (d.type === 'answer') {
        await pc.setRemoteDescription({ type: 'answer', sdp: d.sdp });
      } else if (d.type === 'candidate') {
        await pc.addIceCandidate(d.candidate);
      }
    } catch {
      /* señalización WebRTC perdida o fuera de orden: la persona puede reintentar saliendo y volviendo a entrar */
    }
  }
  // crear, renombrar, ordenar y borrar canales y categorías (con el permiso de canales)
  function openChannels() {
    let editing = null;
    let editingCat = null;
    const error = h('p', { class: 'error', role: 'alert' });
    const catListEl = h('div', { class: 'chan-list' });
    const chanListEl = h('div', { class: 'chan-list' });
    const catNameIn = h('input', { class: 'input', maxlength: '24', placeholder: 'Nueva categoría', autocomplete: 'off', 'aria-label': 'Nombre de la categoría' });
    catNameIn.addEventListener('input', () => { error.textContent = ''; });
    const addCatBtn = h('button', { class: 'btn soft', type: 'button' }, 'Crear');
    const nameIn = h('input', { class: 'input', id: 'chan-name', maxlength: '24', placeholder: 'nuevo-canal', autocomplete: 'off', 'aria-label': 'Nombre del canal' });
    nameIn.addEventListener('input', () => { error.textContent = ''; });
    const catSelect = h('select', { class: 'input', 'aria-label': 'Categoría del canal' });
    const kindSelect = h('select', { class: 'input', 'aria-label': 'Tipo de canal' }, h('option', { value: 'text' }, '# Texto'), h('option', { value: 'voice' }, '🔊 Voz'), h('option', { value: 'forum' }, '💬 Foro'));
    const studyCheck = h('input', { type: 'checkbox', id: 'chan-study' });
    const studyField = h('label', { class: 'field row-check', for: 'chan-study' }, studyCheck, h('span', null, 'Sala de estudiar juntos (temporizador de enfoque/descanso compartido)'));
    studyField.hidden = true;
    // El campo "Categoría" solo tiene sentido si ya existe alguna: antes se decidía UNA SOLA VEZ
    // al abrir esta ventana (`categories.length > 0 && …`), así que si creabas tu primera
    // categoría sin cerrar y reabrir "Gestionar canales", el selector nunca aparecía — no había
    // forma de poner el canal nuevo dentro de ella hasta reabrir la ventana. Con `hidden`, igual
    // que `studyField`, se puede actualizar cada vez que cambian las categorías.
    const catField = h('label', { class: 'field' }, h('span', null, 'Categoría'), h('div', { class: 'sel-wrap' }, catSelect, icon('down', 18)));
    const addBtn = h('button', { class: 'btn primary block', type: 'button' }, 'Crear canal');
    const formTitle = h('div', { class: 'section-label tight chan-form-title' });
    const cancelEdit = h('button', { class: 'btn plain block', type: 'button', hidden: true, onClick: () => { editing = null; nameIn.value = ''; paintForm(); } }, 'Cancelar');
    // Fila compacta para ordenar, renombrar y borrar: antes eran una pastilla, dos flechas, una pastilla
    // "Renombrar" y la papelera, que no cabían en un móvil (la papelera quedaba fuera de la pantalla).
    const manageRow = (lead, name, { first, last, onUp, onDown, onEdit, onDelete }) => h('div', { class: 'mrow' },
      h('span', { class: 'mrow-ic', 'aria-hidden': 'true' }, lead),
      h('span', { class: 'mrow-name' }, name),
      h('div', { class: 'mrow-acts' },
        h('button', { class: 'icon-btn', type: 'button', disabled: first, 'aria-label': `Subir ${name}`, onClick: onUp }, icon('up', 16)),
        h('button', { class: 'icon-btn', type: 'button', disabled: last, 'aria-label': `Bajar ${name}`, onClick: onDown }, icon('down', 16)),
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': `Renombrar ${name}`, onClick: onEdit }, icon('edit', 16)),
        onDelete && h('button', { class: 'icon-btn del', type: 'button', 'aria-label': `Borrar ${name}`, onClick: onDelete }, icon('trash', 16))));

    const paintSelect = () => { catSelect.replaceChildren(h('option', { value: '' }, 'Sin categoría'), ...categories.map((c) => h('option', { value: String(c.id) }, c.name))); catField.hidden = categories.length === 0; };
    const paintForm = () => {
      addBtn.textContent = editing ? 'Guardar cambios' : 'Crear canal';
      formTitle.textContent = editing ? `Editar #${editing.name}` : 'Nuevo canal';
      cancelEdit.hidden = !editing;
      catSelect.value = editing ? String(editing.categoryId ?? '') : '';
      kindSelect.value = editing ? editing.kind : 'text';
      kindSelect.disabled = !!editing;
      studyCheck.checked = editing ? !!editing.studyMode : false;
      studyCheck.disabled = !!editing;
      studyField.hidden = kindSelect.value !== 'voice';
    };
    kindSelect.addEventListener('change', () => { studyField.hidden = kindSelect.value !== 'voice'; });
    const paintCatForm = () => { addCatBtn.textContent = editingCat ? 'Guardar' : 'Crear'; catNameIn.placeholder = editingCat ? `Nuevo nombre para ${editingCat.name}` : 'Nueva categoría'; };
    async function refreshMeta() {
      try {
        const d = await api('GET', `/api/groups/${id}`);
        categories = d.categories ?? categories;
        channels = d.channels ?? channels;
      } catch {}
      paintCatList();
      paintList();
      paintSelect();
      paintChans();
    }
    const paintCatList = () => catListEl.replaceChildren(...(categories.length ? categories.map((cat, i) => manageRow(icon('list', 16), cat.name, {
      first: i === 0,
      last: i === categories.length - 1,
      onUp: async () => { await api('POST', `/api/groups/${id}/categories/${cat.id}/move`, { dir: 'up' }); await refreshMeta(); },
      onDown: async () => { await api('POST', `/api/groups/${id}/categories/${cat.id}/move`, { dir: 'down' }); await refreshMeta(); },
      onEdit: () => { editingCat = cat; catNameIn.value = cat.name; paintCatForm(); catNameIn.focus(); },
      onDelete: () => { close(); confirmSheet(root, { title: `¿Borrar la categoría «${cat.name}»?`, text: 'Sus canales no se borran: pasan a "Sin categoría".', action: 'Borrar categoría', onYes: async () => { const r = await api('DELETE', `/api/groups/${id}/categories/${cat.id}`); categories = r.categories; channels = r.channels; paintChans(); toast('Categoría borrada'); openChannels(); } }); },
    })) : [h('p', { class: 'hint' }, 'Sin categorías todavía: los canales se ven en una sola lista.')]));
    addCatBtn.addEventListener('click', async () => {
      const name = catNameIn.value.trim();
      if (!name) return;
      addCatBtn.disabled = true;
      error.textContent = '';
      try {
        const r = editingCat ? await api('PATCH', `/api/groups/${id}/categories/${editingCat.id}`, { name }) : await api('POST', `/api/groups/${id}/categories`, { name });
        categories = r.categories;
        if (r.channels) channels = r.channels;
        toast(editingCat ? 'Categoría renombrada' : 'Categoría creada');
        editingCat = null;
        catNameIn.value = '';
        paintCatForm();
        paintCatList();
        paintSelect();
        paintChans();
      } catch (err) {
        error.textContent = err.message;
      }
      addCatBtn.disabled = false;
    });
    const chanLead = (c) => (c.kind === 'voice' ? icon(c.studyMode ? 'clock' : 'volume', 16) : c.kind === 'forum' ? icon('thread', 16) : h('b', null, '#'));
    const paintList = () => chanListEl.replaceChildren(...channels.map((c) => {
      const siblings = channels.filter((x) => (x.categoryId ?? null) === (c.categoryId ?? null));
      const si = siblings.findIndex((x) => x.id === c.id);
      return manageRow(chanLead(c), c.name, {
        first: si === 0,
        last: si === siblings.length - 1,
        onUp: async () => { await api('POST', `/api/groups/${id}/channels/${c.id}/move`, { dir: 'up' }); await refreshMeta(); },
        onDown: async () => { await api('POST', `/api/groups/${id}/channels/${c.id}/move`, { dir: 'down' }); await refreshMeta(); },
        onEdit: () => { editing = c; nameIn.value = c.name; paintForm(); nameIn.focus(); },
        onDelete: channels.length > 1 ? () => { close(); confirmSheet(root, { title: `¿Borrar el canal #${c.name}?`, text: 'Sus mensajes se borran para siempre.', action: 'Borrar canal', onYes: async () => { const r = await api('DELETE', `/api/groups/${id}/channels/${c.id}`); channels = r.channels; if (!channels.some((x) => x.id === currentChannel)) { currentChannel = 0; switchChannel(channels[0].id); } paintChans(); toast('Canal borrado'); } }); } : null,
      });
    }));
    addBtn.addEventListener('click', async () => {
      const name = nameIn.value.trim();
      if (!name) return;
      addBtn.disabled = true;
      error.textContent = '';
      try {
        const categoryId = catSelect.value || null;
        const r = editing ? await api('PATCH', `/api/groups/${id}/channels/${editing.id}`, { name, categoryId }) : await api('POST', `/api/groups/${id}/channels`, { name, categoryId, kind: kindSelect.value, studyMode: studyCheck.checked });
        channels = r.channels;
        toast(editing ? 'Canal actualizado' : 'Canal creado');
        editing = null;
        nameIn.value = '';
        paintForm();
        paintList();
        paintChans();
      } catch (err) {
        error.textContent = err.message;
      }
      addBtn.disabled = false;
    });
    const close = openSheet(root, 'Canales', h('div', { class: 'stack chan-sheet' },
      h('div', { class: 'section-label tight' }, 'Categorías'),
      catListEl,
      h('div', { class: 'inline-add' }, catNameIn, addCatBtn),
      h('div', { class: 'section-label tight' }, 'Canales'),
      chanListEl,
      formTitle,
      h('label', { class: 'field', for: 'chan-name' }, h('span', null, 'Nombre'), nameIn, h('p', { class: 'hint' }, 'En minúsculas; los espacios se vuelven guiones, como en Discord.')),
      h('label', { class: 'field' }, h('span', null, 'Tipo de canal'), h('div', { class: 'sel-wrap' }, kindSelect, icon('down', 18)), h('p', { class: 'hint' }, 'No se puede cambiar después de crear el canal.')),
      studyField,
      catField,
      error, addBtn, cancelEdit));
    paintSelect();
    paintCatList();
    paintList();
    paintForm();
    paintCatForm();
  }
  // mensajes fijados del canal actual: una vitrina aparte, como en Discord/Telegram
  async function openPins() {
    const listEl = h('div', { class: 'pin-list' });
    const chanName = channels.find((c) => c.id === currentChannel)?.name ?? '';
    openSheet(root, `Fijados en #${chanName}`, listEl);
    const row = (m) => h('div', { class: 'pin-row' },
      avatar({ username: m.sender.username, name: m.sender.name, photo: m.sender.photo }, { size: 32 }),
      h('div', { class: 'body' },
        h('div', { class: 'head' }, h('b', null, m.sender.name), h('time', null, hour(m.at))),
        h('div', { class: 'text' }, stickerOf(m.body, stickers) ? stickerEl(stickerOf(m.body, stickers)) : customStickerEl(m.body) ?? sharedPostEl(m.body) ?? sharedStoryEl(m.body) ?? mentionBody(m.body, m.mentions))),
      myPerms.has('messages') && h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Quitar de fijados', onClick: async () => {
        try {
          await api('DELETE', `/api/groups/${id}/messages/${m.id}/pin`);
          const own = messages.find((x) => x.id === m.id);
          if (own) { own.pinned = false; paint(); }
          const ch = channels.find((c) => c.id === currentChannel);
          if (ch) ch.pinCount = Math.max(0, (ch.pinCount ?? 1) - 1);
          paintPinBtn();
          await load();
        } catch (err) { toast(err.message, true); }
      } }, icon('close', 16)));
    async function load() {
      listEl.replaceChildren(h('p', { class: 'hint' }, 'Cargando…'));
      await loadPins();
      listEl.replaceChildren(...(pins.length ? pins.map(row) : [h('p', { class: 'hint' }, 'Todavía no hay mensajes fijados en este canal.')]));
    }
    load();
  }

  // ---------- hilos dentro de un canal (como en Discord) ----------
  async function createThread(m) {
    try {
      const { thread } = await api('POST', `/api/groups/${id}/messages/${m.id}/thread`, {});
      m.thread = thread;
      paint();
      openThread(m);
    } catch (err) { toast(err.message, true); }
  }
  function threadMsgRow(tm) {
    return h('div', { class: 'thread-msg' },
      h('button', { class: 'gm-av-btn', type: 'button', 'aria-label': `Ver ficha de ${tm.sender.name}`, onClick: () => openMiniProfile(tm.sender.username) }, avatar({ username: tm.sender.username, name: tm.sender.name, photo: tm.sender.photo }, { size: 30 })),
      h('div', { class: 'gm-body' },
        h('div', { class: 'gm-head' }, h('b', tm.sender.roleColor ? { class: 'rc', style: { '--rc': tm.sender.roleColor } } : null, tm.sender.name), h('time', null, hour(tm.at))),
        h('div', { class: 'gm-text' }, stickerOf(tm.body, stickers) ? stickerEl(stickerOf(tm.body, stickers)) : customStickerEl(tm.body) ?? sharedPostEl(tm.body) ?? sharedStoryEl(tm.body) ?? mentionBody(tm.body, tm.mentions))));
  }
  async function openThread(rootMsg) {
    const tid = rootMsg.thread.id;
    openThreadId = tid;
    let replies = [];
    const canCloseThread = rootMsg.sender.username === store.me.username || myPerms.has('channels');
    const listEl = h('div', { class: 'thread-list' });
    const replyIn = h('textarea', { rows: '1', maxlength: '2000', placeholder: 'Responder en el hilo', 'aria-label': 'Responder en el hilo' });
    const replySend = h('button', { class: 'send', type: 'button', 'aria-label': 'Enviar' }, icon('send', 20));
    const composerEl = h('div', { class: 'composer thread-composer' }, replyIn, replySend);
    const setComposerState = () => {
      const closed = !!rootMsg.thread.closed;
      replyIn.disabled = closed;
      replySend.disabled = closed;
      replyIn.placeholder = closed ? 'Este hilo está cerrado' : 'Responder en el hilo';
    };
    const toggleThread = async () => {
      try {
        const { thread } = await api('PATCH', `/api/groups/${id}/threads/${tid}`, { closed: !rootMsg.thread.closed });
        rootMsg.thread = { ...rootMsg.thread, closed: thread.closed };
        setComposerState();
        renderList();
      } catch (err) { toast(err.message, true); }
    };
    const renderList = () => {
      listEl.replaceChildren(
        h('div', { class: 'thread-root' },
          avatar({ username: rootMsg.sender.username, name: rootMsg.sender.name, photo: rootMsg.sender.photo }, { size: 32 }),
          h('div', { class: 'gm-body' },
            h('div', { class: 'gm-head' }, h('b', null, rootMsg.sender.name), h('time', null, hour(rootMsg.at))),
            h('div', { class: 'gm-text' }, stickerOf(rootMsg.body, stickers) ? stickerEl(stickerOf(rootMsg.body, stickers)) : customStickerEl(rootMsg.body) ?? sharedPostEl(rootMsg.body) ?? sharedStoryEl(rootMsg.body) ?? mentionBody(rootMsg.body, rootMsg.mentions)))),
        h('div', { class: 'thread-sep' },
          h('span', null, replies.length ? `${replies.length} ${replies.length === 1 ? 'respuesta' : 'respuestas'}` : 'Sé la primera persona en responder'),
          h('div', { class: 'thread-actions' },
            rootMsg.thread.closed && h('span', { class: 'thread-closed-tag' }, icon('lock', 11), 'Cerrado'),
            canCloseThread && h('button', { class: 'thread-close-btn', type: 'button', onClick: toggleThread }, rootMsg.thread.closed ? 'Reabrir hilo' : 'Cerrar hilo'),
          ),
        ),
        ...replies.map(threadMsgRow),
      );
      listEl.scrollTop = listEl.scrollHeight;
    };
    async function load() {
      listEl.replaceChildren(h('p', { class: 'hint' }, 'Cargando…'));
      try {
        const d = await api('GET', `/api/groups/${id}/threads/${tid}`);
        replies = d.messages;
        renderList();
        setComposerState();
      } catch (err) {
        listEl.replaceChildren(h('p', { class: 'error' }, err.message));
      }
    }
    async function sendReply() {
      const text2 = replyIn.value.trim();
      if (!text2) return;
      replyIn.value = '';
      try {
        const { message } = await api('POST', `/api/groups/${id}/threads/${tid}/messages`, { body: text2 });
        if (!replies.some((x) => x.id === message.id)) { replies.push(message); renderList(); }
      } catch (err) { toast(err.message, true); }
    }
    reloadOpenThread = load;
    replySend.addEventListener('click', sendReply);
    replyIn.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); sendReply(); } });
    openSheet(root, `Hilo · ${rootMsg.thread.name}`, h('div', { class: 'thread-sheet' }, listEl, composerEl), { onClose: () => { openThreadId = null; reloadOpenThread = null; } });
    setComposerState();
    load();
  }

  root.classList.add('fixed', 'group-view');
  root.append(
    bgSlot,
    h('header', { class: 'chat-head' },
      h('a', { class: 'icon-btn', href: '#/grupos', 'aria-label': 'Volver a los grupos' }, icon('back')),
      h('button', { class: 'icon-btn chantoggle', type: 'button', 'aria-label': 'Mostrar panel de canales', onClick: toggleSide }, icon('list', 20)),
      h('a', { class: 'who', href: `#/grupo/${id}/info` }, headIcon, h('div', { class: 't' }, headTitle, headSub)),
      pinBtn,
      moreBtn),
    h('div', { class: 'gm-shell' },
      backdrop,
      chanside,
      h('div', { class: 'gm-main' }, voicePanel, pinBanner, list, replyBar, editBar, composer),
    ),
  );

  let stickers = [];
  getDecor().then((d) => { stickers = d.stickers; paint(); }).catch(() => {});

  // 24-dic, pedido directo ("algo que te lleve y te enfoque directamente a lo que denunciaron"):
  // al llegar desde un enlace de denuncia con un mensaje concreto, cambiar primero al canal donde
  // vive ese mensaje (puede no ser el primero) y luego ir a él — mismo jumpTo ya usado para "ir al
  // mensaje citado". Si ya no existe (se borró o el enlace es viejo), un aviso en vez de fallar en
  // silencio.
  if (focusMessageId != null) {
    (async () => {
      try {
        const { channelId } = await api('GET', `/api/groups/${id}/messages/${focusMessageId}`);
        if (channelId !== currentChannel) await switchChannel(channelId);
        jumpTo(focusMessageId);
      } catch (err) {
        toast(err.message || 'Ese mensaje ya no está disponible', true);
      }
    })();
  }

  // ---------- encuestas dentro del canal (23-dic, "algo como las encuestas de wsp") ----------
  const POLL_RE = /^:poll:(\d{1,9}):$/;
  const pollStates = new Map(); // id de encuesta -> último estado ({question, options, counts, mine, multi, closed, total, createdBy})
  async function loadPoll(pollId) {
    try {
      const d = await api('GET', `/api/groups/${id}/polls/${pollId}`);
      pollStates.set(pollId, d.poll);
    } catch {
      pollStates.set(pollId, null); // ya no existe
    }
    paint();
  }
  async function votePoll(pollId, idx) {
    try {
      const d = await api('POST', `/api/groups/${id}/polls/${pollId}/vote`, { option: idx });
      pollStates.set(pollId, d.poll);
      paint();
    } catch (err) {
      toast(err.message, true);
    }
  }
  async function closePoll(pollId) {
    try {
      const d = await api('POST', `/api/groups/${id}/polls/${pollId}/close`);
      pollStates.set(pollId, d.poll);
      paint();
      toast('Encuesta cerrada');
    } catch (err) {
      toast(err.message, true);
    }
  }
  function pollCardEl(body) {
    const mm = POLL_RE.exec(body ?? '');
    if (!mm) return null;
    const pollId = Number(mm[1]);
    const p = pollStates.get(pollId);
    if (p === undefined) { loadPoll(pollId); return h('div', { class: 'poll-card loading', 'aria-label': 'Encuesta' }, icon('poll', 18), 'Cargando la encuesta…'); }
    if (!p) return h('div', { class: 'poll-card gone', 'aria-label': 'Encuesta' }, icon('poll', 18), 'Esta encuesta ya no está disponible');
    const canManage = p.createdBy || myPerms.has('messages');
    return h(
      'div',
      { class: `poll-card${p.closed ? ' closed' : ''}`, 'aria-label': `Encuesta: ${p.question}` },
      h('div', { class: 'poll-head' }, h('span', { class: 'poll-ic' }, icon('poll', 16)), h('b', null, p.question)),
      h('div', { class: 'poll-opts' }, ...p.options.map((opt, i) => {
        const pct = p.total ? Math.round((p.counts[i] / Math.max(1, p.counts.reduce((a, b) => a + b, 0) || 1)) * 100) : 0;
        const mine = (p.mine ?? []).includes(i);
        return h('button', { class: `poll-opt${mine ? ' mine' : ''}`, type: 'button', disabled: p.closed, style: { '--pct': `${pct}%` }, 'aria-pressed': String(mine), onClick: () => votePoll(pollId, i) },
          h('span', { class: 'poll-opt-bar' }),
          h('span', { class: 'poll-opt-label' }, mine ? icon('check', 14) : null, opt),
          h('span', { class: 'poll-opt-pct' }, `${pct}%`));
      })),
      h('div', { class: 'poll-foot' },
        h('span', null, `${p.total} ${p.total === 1 ? 'voto' : 'votos'}`, p.multi ? ' · elige todas las que quieras' : ''),
        p.closed ? h('span', { class: 'poll-closed-tag' }, 'Cerrada') : canManage && h('button', { class: 'poll-close-btn', type: 'button', onClick: () => closePoll(pollId) }, 'Cerrar')),
    );
  }
  function openPollComposer() {
    const qInput = h('input', { class: 'input', maxlength: '200', placeholder: 'Pregunta de la encuesta', autocomplete: 'off' });
    const optWrap = h('div', { class: 'poll-opts-form' });
    const optInputs = [];
    const addOptRow = () => {
      if (optInputs.length >= 10) return;
      const row = h('input', { class: 'input', maxlength: '80', placeholder: `Opción ${optInputs.length + 1}`, autocomplete: 'off' });
      optInputs.push(row);
      optWrap.append(row);
    };
    addOptRow(); addOptRow();
    const addBtn = h('button', { class: 'btn line block', type: 'button', onClick: () => { addOptRow(); error.textContent = ''; } }, icon('plus', 16), 'Añadir opción');
    const multiChk = h('input', { type: 'checkbox', id: 'poll-multi' });
    const error = h('p', { class: 'error' });
    const create = h('button', { class: 'btn primary block', type: 'button', onClick: async () => {
      const question = qInput.value.trim();
      const options = optInputs.map((i) => i.value.trim()).filter(Boolean);
      if (!question) { error.textContent = 'Escribe una pregunta.'; return; }
      if (options.length < 2) { error.textContent = 'Pon al menos 2 opciones.'; return; }
      try {
        await api('POST', `/api/groups/${id}/polls`, { channel: currentChannel, question, options, multi: multiChk.checked });
        close();
      } catch (err) {
        error.textContent = err.message;
      }
    } }, 'Crear encuesta');
    const close = openSheet(root, 'Nueva encuesta', h('div', { class: 'stack' }, qInput, optWrap, addBtn, h('label', { class: 'row chk-row' }, multiChk, h('span', null, 'Permitir elegir varias opciones')), error, create));
  }

  // ---------- reaccionar a un mensaje de grupo (23-dic, "un + donde se pueda colocar cualquier sticker") ----------
  const QUICK_REACTIONS = ['❤️', '😂', '😮', '😢', '🔥', '👍'];
  async function reactGroupMsg(m, value) {
    try {
      const prevMine = (m.reactions ?? []).find((r) => r.mine)?.value;
      const d = await api('POST', `/api/groups/${id}/messages/${m.id}/react`, { value: prevMine === value ? null : value });
      m.reactions = d.reactions;
      paint();
    } catch (err) {
      toast(err.message, true);
    }
  }
  function openGroupReactPicker(m) {
    const myValue = (m.reactions ?? []).find((r) => r.mine)?.value;
    const quickRow = h('div', { class: 'mmenu-bar in-sheet', role: 'group', 'aria-label': 'Reaccionar' },
      ...QUICK_REACTIONS.map((e) => h('button', { type: 'button', class: e === myValue ? 'on' : null, 'aria-label': e === myValue ? `Quitar ${e}` : `Reaccionar ${e}`, onClick: () => { close(); reactGroupMsg(m, e); } }, e)),
      // "+": el mismo panel de stickers (catálogo + propios) que ya se usa para reaccionar a una
      // publicación del feed, no limitado a los 6 de toque rápido (23-dic).
      h('button', { type: 'button', class: 'mmenu-more', 'aria-label': 'Reaccionar con cualquier sticker', onClick: async () => {
        try {
          const { stickers: cat } = await getDecor();
          quickRow.replaceWith(stickerPanel(cat, store.me?.tier ?? 0, (st) => { close(); reactGroupMsg(m, st.custom ? `:cs:${st.token}:` : `:stk:${st.id}:`); }));
        } catch (err) {
          toast(err.message, true);
        }
      } }, icon('plus', 18)),
    );
    const close = openSheet(root, 'Reaccionar', quickRow);
  }
  // Quién está conectada a cada canal de voz, de entrada (no solo lo que llegue por avisos en vivo a partir de
  // ahora) — si no, al abrir el grupo de nuevas, la barra de llamada y la barra lateral dirían "nadie conectada"
  // aunque hubiera gente hablando desde antes de que tu propio navegador se conectara.
  if (channels.some((c) => c.kind === 'voice')) {
    api('GET', `/api/groups/${id}/voice`).then((r) => {
      for (const [cid, roster] of Object.entries(r.voice)) voiceRosters.set(Number(cid), roster);
      paintChans();
      if (channels.find((c) => c.id === currentChannel)?.kind === 'voice') paintVoicePanel();
    }).catch(() => {});
  }
  let firstPaint = true;
  let seenLen = null; // solo se anima la entrada de los mensajes nuevos
  function paint(mode) {
    const curCh = channels.find((c) => c.id === currentChannel);
    if (curCh?.kind === 'forum') return paintForum();
    const nearBottom = firstPaint || list.scrollHeight - list.scrollTop - list.clientHeight < 140;
    const prev = list.scrollHeight;
    list.replaceChildren();
    if (more) list.append(h('button', { class: 'older', type: 'button', onClick: loadOlder }, 'Cargar mensajes anteriores'));
    let lastDay = '';
    let before = null;
    const animFrom = seenLen === null || mode === 'older' ? messages.length : seenLen;
    seenLen = messages.length;
    for (const [idx, m] of messages.entries()) {
      const fresh = idx >= animFrom ? ' new' : '';
      const label = dayLabel(m.at);
      if (label !== lastDay) {
        list.append(h('div', { class: 'day' }, label));
        lastDay = label;
        before = null;
      }
      if (m.kind !== 'text') {
        // Mensajes de sistema al estilo Discord: una sola línea sencilla, sin tarjeta ni confeti.
        list.append(h('div', { class: `sys ${m.kind}${fresh}`, role: 'status' }, h('span', { class: 'dot', 'aria-hidden': 'true' }, SYSTEM_DOT[m.kind] ?? '•'), h('span', null, ...(SYSTEM_TEXT[m.kind]?.(m) ?? [m.body])), m.kind === 'join' && group.fx?.welcome && h('span', { class: 'welcome-note' }, ' · ', group.fx.welcome)));
        before = null;
        continue;
      }
      const cont = before && before.sender.username === m.sender.username && m.at - before.at < 5 * 60 * 1000;
      before = m;
      const gmEl = h(
        'div',
        { class: `gm${cont ? ' cont' : ''}${m.mine ? ' mine' : ''}${m.failed ? ' failed' : ''}${m.pending ? ' pending' : ''}${m.mentionsMe ? ' mentioned' : ''}${fresh}`, 'data-id': typeof m.id === 'number' ? m.id : null },
        cont ? h('span', { class: 'gm-gap' }) : h('button', { class: 'gm-av-btn', type: 'button', 'aria-label': `Ver ficha de ${m.sender.name}`, onClick: () => openMiniProfile(m.sender.username) }, avatar({ username: m.sender.username, name: m.sender.name, photo: m.sender.photo }, { size: 38 })),
        h('div', { class: 'gm-body' }, !cont && h('div', { class: 'gm-head' }, h('button', { class: 'gm-name-btn', type: 'button', onClick: () => openMiniProfile(m.sender.username) }, h('b', { class: `with-marks${m.sender.roleColor ? ' rc' : ''}`, style: m.sender.roleColor ? { '--rc': m.sender.roleColor } : null }, ...nameWithMarks(m.sender.name, m.sender, gmRoleTag(m.sender.roleTier, !m.sender.roleTier && m.sender.roleName ? { name: m.sender.roleName, color: m.sender.roleColor } : null)))), m.pinned && h('span', { class: 'pin-flag', title: 'Mensaje fijado' }, icon('pin', 13)), m.edited && h('span', { class: 'medited' }, 'editado'), h('time', { datetime: new Date(m.at).toISOString() }, hour(m.at))),
          m.replyTo && h('button', { class: 'mquote', type: 'button', 'aria-label': 'Ir al mensaje citado', onClick: (e) => { e.stopPropagation(); jumpTo(m.replyTo.id); } }, h('b', null, m.replyTo.gone ? 'Mensaje' : m.replyTo.senderName), h('span', null, m.replyTo.gone ? 'Este mensaje ya no está disponible' : previewBody(m.replyTo.body))),
          h('div', { class: 'gm-text' }, (m.voicePreview ?? voiceNoteOf(m.body)) ? voiceNoteEl(m.voicePreview ? m.voicePreview.url : `/api/voice-note/${voiceNoteOf(m.body).token}`, (m.voicePreview ?? voiceNoteOf(m.body)).ms, !!m.voicePreview && m.pending) : stickerOf(m.body, stickers) ? stickerEl(stickerOf(m.body, stickers), { big: true }) : pollCardEl(m.body) ?? customStickerEl(m.body) ?? sharedPostEl(m.body) ?? sharedStoryEl(m.body) ?? mentionBody(m.body, m.mentions)), m.thread && h('button', { class: 'thread-preview', type: 'button', onClick: () => openThread(m) }, icon('thread', 14), `${m.thread.replies} ${m.thread.replies === 1 ? 'respuesta' : 'respuestas'}`, m.thread.closed && h('span', { class: 'thread-closed-tag' }, 'Cerrado')),
          (() => { const reacts = m.reactions ?? []; const total = reacts.reduce((n, r) => n + r.count, 0); const myReact = reacts.find((r) => r.mine); return total > 0 && h('button', { class: `gm-reacts${myReact ? ' has-mine' : ''}`, type: 'button', 'aria-label': `Reacciones: ${reacts.map((r) => `${stickerOf(r.value, stickers)?.label ?? r.value} ${r.count}`).join(', ')}${myReact ? '. Toca para quitar la tuya' : ''}`, onClick: () => (myReact ? reactGroupMsg(m, myReact.value) : openGroupReactPicker(m)) }, ...reacts.map((r) => h('span', { class: 'e' }, reactionThumb(r.value, stickers) ?? r.value)), total > 1 && h('span', { class: 'n' }, String(total))); })()),
      );
      // acciones del mensaje: crear/ver hilo siempre; borrar y/o fijar según permisos (pulsación larga o clic derecho)
      const canDelete = m.mine || myPerms.has('messages');
      const canPin = myPerms.has('messages');
      // 23-dic: "Copiar" el texto — el chat 1 a 1 ya lo tenía, nunca había llegado a los grupos.
      // Solo para texto de verdad, nunca el token crudo de un sticker/encuesta/nota de voz/etc.
      const isPlainText = !voiceNoteOf(m.body) && !m.voicePreview && !stickerOf(m.body, stickers) && !customToken(m.body) && !POLL_RE.test(m.body ?? '') && !SHARE_RE.test(m.body ?? '') && !STORY_SHARE_RE.test(m.body ?? '');
      if (typeof m.id === 'number') {
        let pressTimer = null;
        const askDelete = () => confirmSheet(root, { title: '¿Borrar este mensaje?', text: m.mine ? 'Se borra para todo el mundo.' : `Lo escribió ${m.sender.name}. Se borra para todo el mundo.`, action: 'Borrar mensaje', onYes: async () => {
          await api('DELETE', `/api/groups/${id}/messages/${m.id}`);
          const i2 = messages.findIndex((x) => x.id === m.id);
          if (i2 >= 0) { messages.splice(i2, 1); seenLen = messages.length; paint(); }
          toast('Mensaje borrado');
        } });
        const togglePin = async () => {
          // 25-dic: bug real encontrado auditando fijar/editar mensajes — el aviso de group
          // ("pin"/"unpin") que el servidor difunde a todo el grupo, incluida esta misma pestaña,
          // podía llegar DURANTE el `await` de abajo y ya dejaba `m.pinned` en su valor correcto;
          // al terminar el await, `m.pinned = !m.pinned` volvía a invertirlo sobre ese valor ya
          // actualizado, así que a veces fijaba el mensaje de verdad pero el aviso decía "desfijado"
          // (o al revés). Se guarda el valor de ANTES en una variable aparte y se fija el resultado
          // de forma absoluta, no relativa a `m.pinned` en el momento en que responde el servidor.
          const wasPinned = !!m.pinned;
          try {
            await api(wasPinned ? 'DELETE' : 'POST', `/api/groups/${id}/messages/${m.id}/pin`);
            m.pinned = !wasPinned;
            paint();
            loadPins();
            toast(m.pinned ? 'Mensaje fijado' : 'Mensaje desfijado');
          } catch (err) {
            toast(err.message, true);
          }
        };
        // Reenviar un mensaje (23-dic, "conectar lo que existe"): mismo alcance que "Copiar" — solo
        // texto de verdad — y la misma hoja "Enviar a…" ya probada para compartir una publicación.
        const openForward = () => {
          const chatRows = store.chats.map((c) => personRow(
            avatar(c.user, { size: 44 }), c.user.name, `@${c.user.username}`,
            sendChip(async () => { await api('POST', `/api/chats/${encodeURIComponent(c.user.username)}/messages`, { body: m.body }); return true; })));
          const groupRows = store.groups.map((g) => personRow(
            groupIcon(g, 44), g.name, `${g.members} ${g.members === 1 ? 'miembro' : 'miembros'}`,
            sendChip(() => sendToGroupChannel(root, g, m.body))));
          const rows = [...chatRows, ...groupRows];
          openSheet(root, 'Reenviar a…', h('div', { class: 'stack' }, rows.length ? h('div', { class: 'list share-list' }, ...rows) : h('p', { class: 'hint' }, 'Aún no tienes chats ni grupos.')));
        };
        const openActions = () => {
          const buttons = [h('button', { class: 'btn line block', type: 'button', onClick: () => { close(); openGroupReactPicker(m); } }, icon('smile', 18), 'Reaccionar')];
          buttons.push(h('button', { class: 'btn line block', type: 'button', onClick: () => { close(); startReply(m); } }, icon('reply', 18), 'Responder'));
          if (isPlainText && navigator.clipboard) buttons.push(h('button', { class: 'btn line block', type: 'button', onClick: () => { close(); navigator.clipboard.writeText(m.body).then(() => toast('Mensaje copiado'), () => toast('No se pudo copiar', true)); } }, icon('copy', 18), 'Copiar'));
          if (isPlainText) buttons.push(h('button', { class: 'btn line block', type: 'button', onClick: () => { close(); openForward(); } }, icon('share', 18), 'Reenviar'));
          // 24-dic: editar un mensaje propio ya enviado — último hueco de "conectar lo que existe".
          if (m.mine && isPlainText) buttons.push(h('button', { class: 'btn line block', type: 'button', onClick: () => { close(); startEdit(m); } }, icon('edit', 18), 'Editar'));
          buttons.push(h('button', { class: 'btn line block', type: 'button', onClick: () => { close(); m.thread ? openThread(m) : createThread(m); } }, icon('thread', 18), m.thread ? 'Ver hilo' : 'Crear hilo'));
          if (canPin) buttons.push(h('button', { class: 'btn line block', type: 'button', onClick: () => { close(); togglePin(); } }, icon(m.pinned ? 'close' : 'pin', 18), m.pinned ? 'Quitar de fijados' : 'Fijar mensaje'));
          // 23-dic: denunciar un mensaje suelto del grupo — ya se podía denunciar el fondo o el grupo
          // entero, pero nunca un mensaje concreto de alguien (el chat 1 a 1 sí podía).
          if (!m.mine) buttons.push(h('button', { class: 'btn line block', type: 'button', onClick: () => { close(); openReport(root, m.sender, m, () => {}, { kind: 'group-message', groupId: id, id: m.id }); } }, icon('flag', 18), 'Denunciar mensaje'));
          if (canDelete) buttons.push(h('button', { class: 'btn danger-solid block', type: 'button', style: { 'margin-top': '8px' }, onClick: () => { close(); askDelete(); } }, 'Borrar mensaje'));
          const close = openSheet(root, 'Mensaje', h('div', { class: 'stack' }, ...buttons));
        };
        gmEl.addEventListener('contextmenu', (e) => { e.preventDefault(); openActions(); });
        gmEl.addEventListener('touchstart', () => { pressTimer = setTimeout(openActions, 600); }, { passive: true });
        gmEl.addEventListener('touchend', () => clearTimeout(pressTimer));
        gmEl.addEventListener('touchmove', () => clearTimeout(pressTimer));
        // doble toque: reacciona con ❤️ al momento, igual que en el chat 1 a 1 (23-dic)
        gmEl.addEventListener('dblclick', (e) => {
          if (e.target.closest('button, a, .voice-note')) return;
          window.getSelection?.()?.removeAllRanges();
          if (!(m.reactions ?? []).some((r) => r.mine && r.value === '❤️')) reactGroupMsg(m, '❤️');
        });
      }
      list.append(gmEl);
    }
    if (mode === 'older') list.scrollTop = list.scrollHeight - prev;
    else if (mode === 'bottom' || nearBottom) list.scrollTop = list.scrollHeight;
    firstPaint = false;
  }

  // ---------- canales de foro (como en Discord): cada publicación es un hilo propio, con tarjetas en vez de chat ----------
  function paintForum() {
    list.replaceChildren();
    list.append(h('button', { class: 'btn primary block forum-new-btn', type: 'button', onClick: openNewPost }, icon('plus', 16), 'Nueva publicación'));
    const posts = messages.filter((m) => m.kind === 'text' && m.thread).sort((a, b) => (b.thread.lastAt ?? b.at) - (a.thread.lastAt ?? a.at));
    if (!posts.length) list.append(h('p', { class: 'hint forum-empty' }, 'Todavía no hay publicaciones en este canal: sé la primera persona en crear una.'));
    for (const m of posts) {
      list.append(h('button', { class: `forum-card${m.thread.closed ? ' closed' : ''}`, type: 'button', onClick: () => openThread(m) },
        h('div', { class: 'forum-card-head' }, h('b', null, m.thread.name), m.thread.closed && h('span', { class: 'thread-closed-tag' }, 'Cerrado')),
        m.thread.tags.length > 0 && h('div', { class: 'forum-tags' }, ...m.thread.tags.map((t) => h('span', { class: 'forum-tag' }, t))),
        h('div', { class: 'forum-card-body' }, stickerOf(m.body, stickers) ? stickerEl(stickerOf(m.body, stickers)) : customStickerEl(m.body) ?? sharedPostEl(m.body) ?? sharedStoryEl(m.body) ?? mentionBody(m.body, m.mentions)),
        h('div', { class: 'forum-card-foot' },
          avatar({ username: m.sender.username, name: m.sender.name, photo: m.sender.photo }, { size: 20 }),
          h('span', { class: 'n' }, m.sender.name),
          h('span', { class: 'dot', 'aria-hidden': 'true' }, '·'),
          h('span', null, `${m.thread.replies} ${m.thread.replies === 1 ? 'respuesta' : 'respuestas'}`),
          h('span', { class: 'dot', 'aria-hidden': 'true' }, '·'),
          h('time', null, hour(m.thread.lastAt ?? m.at)))));
    }
    list.scrollTop = 0;
    firstPaint = false;
  }
  function openNewPost() {
    const titleIn = h('input', { class: 'input', id: 'fp-title', maxlength: '60', placeholder: 'De qué trata, en pocas palabras', autocomplete: 'off' });
    const tagsIn = h('input', { class: 'input', id: 'fp-tags', maxlength: '120', placeholder: 'Por ejemplo: ui, recursos', autocomplete: 'off' });
    const bodyIn = h('textarea', { class: 'input', id: 'fp-body', rows: '4', maxlength: '2000', placeholder: 'Escribe tu publicación…' });
    const error = h('p', { class: 'error', role: 'alert' });
    const stickerRow = h('div', { class: 'composer forum-sticker-row' });
    stickerRow.append(stickerButton(stickerRow, (st) => { bodyIn.value = stickerBody(st); }));
    const sendBtn = h('button', { class: 'btn primary block', type: 'button' }, 'Publicar');
    sendBtn.addEventListener('click', async () => {
      const title = titleIn.value.trim();
      const bodyText = bodyIn.value.trim();
      if (!title || !bodyText) { error.textContent = 'Pon un título y el contenido de la publicación.'; return; }
      const tags = tagsIn.value.split(',').map((t) => t.trim()).filter(Boolean);
      sendBtn.disabled = true;
      error.textContent = '';
      try {
        const { message } = await api('POST', `/api/groups/${id}/channels/${currentChannel}/posts`, { title, body: bodyText, tags });
        if (!messages.some((x) => x.id === message.id)) messages.push(message);
        paint();
        close();
        toast('Publicación creada');
      } catch (err) {
        error.textContent = err.message;
      }
      sendBtn.disabled = false;
    });
    const close = openSheet(root, 'Nueva publicación', h('div', { class: 'stack forum-new-sheet' },
      h('label', { class: 'field', for: 'fp-title' }, h('span', null, 'Título'), titleIn),
      h('label', { class: 'field', for: 'fp-body' }, h('span', null, 'Publicación'), bodyIn),
      h('div', { class: 'forum-sticker-line' }, stickerRow, h('span', null, 'O publica un sticker')),
      h('label', { class: 'field', for: 'fp-tags' }, h('span', null, 'Etiquetas (opcional, separadas por comas)'), tagsIn),
      error, sendBtn));
  }

  async function loadOlder() {
    const firstId = messages.find((m) => typeof m.id === 'number')?.id;
    const d = await api('GET', `/api/groups/${id}/messages?before=${firstId}`).catch((e) => toast(e.message, true));
    if (!d) return;
    messages = [...d.messages, ...messages];
    more = d.more;
    paint('older');
  }

  const markRead = () => {
    if (document.visibilityState === 'visible') api('POST', `/api/groups/${id}/read`).then(() => refreshGroups()).catch(() => {});
  };
  const reloadGroup = async () => {
    try {
      const d = await api('GET', `/api/groups/${id}`);
      group = d.group;
      channels = d.channels ?? channels;
      categories = d.categories ?? categories;
      myPerms = new Set(d.myPermissions ?? []);
      members = d.members ?? members;
      paintHead();
      paintPinBtn();
      // si borraron el canal de voz en el que estabas, la fila ya se fue en cascada en el servidor:
      // aquí solo se limpia el estado local (sin llamar a /leave, que ya no tendría sentido)
      if (joinedVoice && !channels.some((c) => c.id === joinedVoice)) {
        const was = joinedVoice;
        joinedVoice = null;
        teardownCall();
        if (currentChannel === was) paintVoicePanel();
      }
      if (!channels.some((c) => c.id === currentChannel) && channels.length) {
        currentChannel = 0;
        switchChannel(channels[0].id);
      } else {
        paintChans();
      }
      // reconectar pudo saltarse avisos 'voiceupdate' de quien entró/salió mientras no había conexión
      if (channels.some((c) => c.kind === 'voice')) {
        api('GET', `/api/groups/${id}/voice`).then((r) => {
          for (const [cid, roster] of Object.entries(r.voice)) voiceRosters.set(Number(cid), roster);
          paintChans();
          if (channels.find((c) => c.id === currentChannel)?.kind === 'voice') paintVoicePanel();
        }).catch(() => {});
      }
    } catch {
      /* si ya no estás, el aviso de expulsión o borrado te lleva a la lista */
    }
  };
  const addMessage = (m, liveFx) => {
    if (!m || messages.some((x) => x.id === m.id)) return;
    if (m.channel && m.channel !== currentChannel) {
      if (m.kind === 'text') { unreadChans.add(m.channel); paintChans(); }
      return;
    }
    messages.push(m);
    paint();
    // Momento visual de bienvenida/despedida (12-dic): hasta ahora "unirse"/"salir" de un grupo solo
    // dejaba una línea de texto en el chat — el catálogo de animaciones (confeti, globos, corazones,
    // fuegos artificiales, aurora, portal… y polvo de luz, hojas, lluvia, murciélagos al salir) ya
    // existía en group.fx desde antes, pero nunca se disparaba ninguna animación de verdad. Se
    // dispara aquí, en vivo, para quien esté viendo el grupo en ese momento (incluida la propia
    // persona que se une, como su bienvenida; no para quien se va, porque ya está siendo redirigida
    // fuera del grupo en ese instante). Se usa el `fx` que trae el propio aviso en vivo (más fresco
    // que el `group` ya cargado, que tarda un instante más en refrescarse) cuando está disponible.
    // Si quien administra el grupo subió su propio vídeo corto (ver `openFxForm`), ese vídeo
    // reemplaza por completo el estilo de catálogo para ese momento — ver groupJoinFx/groupLeaveFx.
    const fx = liveFx || group.fx;
    if (m.kind === 'join') groupJoinFx({ name: m.mine ? `¡Bienvenid@, ${store.me.name}!` : m.sender.name, icon: group.icon, color: group.color, style: fx?.join, text: fx?.welcome || '', videoUrl: fx?.joinVideo });
    else if (m.kind === 'leave' && !m.mine) groupLeaveFx({ name: m.sender.name, icon: group.icon, color: group.color, style: fx?.leave, videoUrl: fx?.leaveVideo });
  };

  // ---------- mensajes programados en el canal (23-dic): mismo patrón del chat 1 a 1 ----------
  function openScheduleSheet() {
    const body = input.value.trim();
    if (!body) { toast('Escribe algo primero', true); return; }
    const d = new Date(Date.now() + 3_600_000);
    d.setSeconds(0, 0);
    const pad = (n) => String(n).padStart(2, '0');
    const dt = h('input', { class: 'input', type: 'datetime-local', 'aria-label': 'Fecha y hora', value: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}` });
    const close = () => { wrap.remove(); document.removeEventListener('keydown', onKey); };
    const onKey = (e) => e.key === 'Escape' && close();
    const confirm = async () => {
      const sendAt = new Date(dt.value).getTime();
      if (!Number.isFinite(sendAt) || sendAt <= Date.now()) { toast('Elige una fecha y hora futuras', true); return; }
      try {
        await api('POST', `/api/groups/${id}/channels/${currentChannel}/schedule`, { body, sendAt });
        input.value = '';
        autoGrow();
        toast('Mensaje programado');
        close();
      } catch (err) {
        toast(err.message, true);
      }
    };
    const wrap = h(
      'div',
      { class: 'sheet-wrap' },
      h('div', { class: 'sheet-back', onClick: close }),
      h(
        'div',
        { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Programar mensaje' },
        h('div', { class: 'sheet-head' }, h('h2', null, 'Programar mensaje')),
        h(
          'div',
          { class: 'stack', style: { padding: '0 16px 16px' } },
          h('p', { class: 'hint' }, 'Se enviará solo, a esa hora, a este canal — nadie se entera hasta entonces.'),
          dt,
          h('button', { class: 'btn primary block', type: 'button', onClick: confirm }, 'Programar'),
        ),
      ),
    );
    root.append(wrap);
    document.addEventListener('keydown', onKey);
  }

  async function openScheduledList() {
    const close = () => { wrap.remove(); document.removeEventListener('keydown', onKey); };
    const onKey = (e) => e.key === 'Escape' && close();
    const listEl = h('div', { class: 'stack', style: { padding: '0 16px 16px' } }, h('p', { class: 'hint' }, 'Cargando…'));
    const wrap = h(
      'div',
      { class: 'sheet-wrap' },
      h('div', { class: 'sheet-back', onClick: close }),
      h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Mensajes programados' }, h('div', { class: 'sheet-head' }, h('h2', null, 'Mensajes programados')), listEl),
    );
    root.append(wrap);
    document.addEventListener('keydown', onKey);
    const paintList = (items) => {
      listEl.replaceChildren(
        items.length
          ? h(
              'div',
              { class: 'sched-list' },
              ...items.map((s) =>
                h(
                  'div',
                  { class: 'sched-row' },
                  h('div', { class: 'sched-t' }, h('p', null, previewBody(s.body)), h('span', null, new Date(s.sendAt).toLocaleString())),
                  h('button', {
                    class: 'icon-btn',
                    type: 'button',
                    'aria-label': 'Cancelar mensaje programado',
                    onClick: async () => {
                      try {
                        await api('DELETE', `/api/groups/${id}/schedule/${s.id}`);
                        paintList(items.filter((it) => it.id !== s.id));
                        toast('Cancelado');
                      } catch (err) {
                        toast(err.message, true);
                      }
                    },
                  }, icon('trash', 18)),
                ),
              ),
            )
          : h('p', { class: 'hint' }, 'No tienes ningún mensaje programado en este canal.'),
      );
    };
    try {
      const { scheduled } = await api('GET', `/api/groups/${id}/channels/${currentChannel}/schedule`);
      paintList(scheduled);
    } catch (err) {
      listEl.replaceChildren(h('p', { class: 'hint' }, err.message));
    }
  }

  async function send(forced) {
    if (typeof forced !== 'string' && editingMessage) { saveEdit(); return; }
    const body = typeof forced === 'string' ? forced : input.value.trim();
    if (!body) return;
    const typed = typeof forced !== 'string';
    if (typed) {
      input.value = '';
      autoGrow();
      closeMention();
    }
    const replyTo = takeReply();
    const temp = { id: `t${++tempId}`, kind: 'text', mine: true, body, at: Date.now(), pending: true, replyTo, sender: { username: store.me.username, name: store.me.name, photo: store.me.photo } };
    messages.push(temp);
    paint('bottom');
    try {
      const res = await api('POST', `/api/groups/${id}/messages`, { body, channel: currentChannel, replyTo: replyTo?.id ?? null });
      const i = messages.indexOf(temp);
      if (messages.some((m) => m.id === res.message.id)) messages.splice(i, 1);
      else messages[i] = res.message;
      group = res.group;
      paintHead();
    } catch (err) {
      messages.splice(messages.indexOf(temp), 1);
      if (typed) {
        input.value = body;
        autoGrow();
      }
      toast(err.message, true);
    }
    paint();
    refreshGroups().catch(() => {});
  }

  // ---------- notas de voz en el canal (23-dic): mismo gesto que en el chat 1 a 1 — mantener
  // pulsado el micrófono graba, deslizar hacia la izquierda arma la cancelación ----------
  function sendVoiceBlob(blob, ms) {
    const url = URL.createObjectURL(blob);
    const temp = { id: `t${++tempId}`, kind: 'text', mine: true, body: '', voicePreview: { url, ms }, pending: true, at: Date.now(), sender: { username: store.me.username, name: store.me.name, photo: store.me.photo } };
    messages.push(temp);
    paint('bottom');
    deliverVoice(temp, blob, ms);
  }
  async function deliverVoice(temp, blob, ms) {
    try {
      const res = await upload('PUT', `/api/groups/${id}/channels/${currentChannel}/voice`, blob, { 'X-Voice-Duration-Ms': String(ms) });
      URL.revokeObjectURL(temp.voicePreview.url);
      const i = messages.indexOf(temp);
      if (messages.some((m) => m.id === res.message.id)) messages.splice(i, 1);
      else messages[i] = res.message;
      group = res.group;
      paintHead();
    } catch (err) {
      messages.splice(messages.indexOf(temp), 1);
      toast(err.message, true);
    }
    paint();
    refreshGroups().catch(() => {});
  }
  const VOICE_MAX_MS = 120_000;
  const CANCEL_PX = 80;
  function wireHoldToRecord(btn) {
    let active = null;
    const fmt = (ms) => { const s = Math.floor(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
    function begin(e) {
      if (active || (e.button != null && e.button !== 0)) return;
      e.preventDefault();
      btn.setPointerCapture?.(e.pointerId);
      const dot = h('span', { class: 'rec-dot', 'aria-hidden': 'true' });
      const label = h('span', { class: 'rec-hold-time' }, '0:00');
      const hint = h('span', { class: 'rec-hold-hint' }, '◂ Desliza para cancelar');
      const infoRow = h('div', { class: 'rec-hold-info' }, dot, label, hint);
      composer.classList.add('recording');
      composer.insertBefore(infoRow, btn);
      btn.classList.add('recording');
      const recorder = createHoldRecorder(VOICE_MAX_MS, (elapsed) => { label.textContent = fmt(elapsed); });
      active = { recorder, infoRow, hint, startX: e.clientX, armed: false, pointerId: e.pointerId };
      recorder.start();
    }
    function move(e) {
      if (!active || e.pointerId !== active.pointerId) return;
      const dx = Math.min(0, e.clientX - active.startX);
      active.infoRow.style.transform = `translateX(${dx}px)`;
      const armed = dx < -CANCEL_PX;
      if (armed !== active.armed) {
        active.armed = armed;
        active.infoRow.classList.toggle('cancel-armed', armed);
        active.hint.textContent = armed ? 'Suelta para cancelar' : '◂ Desliza para cancelar';
      }
    }
    async function end(e) {
      if (!active || e.pointerId !== active.pointerId) return;
      const { recorder, infoRow, armed } = active;
      active = null;
      btn.classList.remove('recording');
      infoRow.remove();
      composer.classList.remove('recording');
      const clip = await recorder.stop(armed);
      if (clip) sendVoiceBlob(clip.blob, clip.ms);
    }
    btn.addEventListener('pointerdown', begin);
    btn.addEventListener('pointermove', move);
    btn.addEventListener('pointerup', end);
    btn.addEventListener('pointercancel', end);
  }
  function autoGrow() {
    input.style.height = 'auto';
    input.style.height = `${Math.min(input.scrollHeight, 120)}px`;
    sendBtn.disabled = input.value.trim() === '';
    // como en el chat 1 a 1: con el cuadro vacío se ve el micrófono; al escribir, el botón de enviar
    composer.classList.toggle('has-text', !sendBtn.disabled);
  }

  // ---------- autocompletado de @menciones, como en Discord/Telegram ----------
  const mentionBox = h('div', { class: 'mention-box' });
  composer.append(mentionBox);
  let mentionMatches = [];
  let mentionActive = 0;
  function mentionQuery() {
    const pos = input.selectionStart ?? input.value.length;
    const upto = input.value.slice(0, pos);
    const m = /(^|\s)@([a-z0-9._]{0,20})$/i.exec(upto);
    if (!m) return null;
    return { query: m[2].toLowerCase(), atIndex: pos - m[2].length - 1 };
  }
  function closeMention() {
    mentionMatches = [];
    mentionBox.classList.remove('show');
    mentionBox.replaceChildren();
  }
  function paintMention(ctx) {
    mentionBox.replaceChildren(...mentionMatches.map((mm, i) => h(
      'button',
      { class: `mention-opt${i === mentionActive ? ' active' : ''}`, type: 'button', onMouseDown: (e) => { e.preventDefault(); pickMention(mm, ctx); } },
      avatar({ username: mm.user.username, name: mm.user.name, photo: mm.user.photo }, { size: 22 }),
      h('span', { class: 'n' }, mm.user.name),
      h('span', { class: 'u' }, `@${mm.user.username}`),
    )));
    mentionBox.classList.add('show');
  }
  function renderMention() {
    const ctx = mentionQuery();
    if (!ctx) return closeMention();
    const q = ctx.query;
    mentionMatches = members
      .filter((mm) => mm.user.username !== store.me.username)
      .filter((mm) => !q || mm.user.username.toLowerCase().startsWith(q) || mm.user.name.toLowerCase().startsWith(q))
      .slice(0, 6);
    if (!mentionMatches.length) return closeMention();
    mentionActive = Math.min(mentionActive, mentionMatches.length - 1);
    paintMention(ctx);
  }
  function pickMention(mm, ctx) {
    const before = input.value.slice(0, ctx.atIndex);
    const after = input.value.slice(ctx.atIndex + 1 + ctx.query.length);
    input.value = `${before}@${mm.user.username} ${after}`;
    const caret = `${before}@${mm.user.username} `.length;
    closeMention();
    autoGrow();
    input.focus();
    input.setSelectionRange(caret, caret);
  }

  let lastTypingSent = 0;
  input.addEventListener('input', () => {
    autoGrow();
    renderMention();
    const now = Date.now();
    if (input.value && now - lastTypingSent > 2000) {
      lastTypingSent = now;
      sendEvent({ t: 'typing', group: Number(id), channel: currentChannel });
    }
  });
  input.addEventListener('blur', closeMention);
  input.addEventListener('keydown', (e) => {
    if (mentionMatches.length) {
      if (e.key === 'ArrowDown') { e.preventDefault(); mentionActive = (mentionActive + 1) % mentionMatches.length; paintMention(mentionQuery()); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); mentionActive = (mentionActive - 1 + mentionMatches.length) % mentionMatches.length; paintMention(mentionQuery()); return; }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); pickMention(mentionMatches[mentionActive], mentionQuery()); return; }
      if (e.key === 'Escape') { closeMention(); return; }
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      send();
    } else if (e.key === 'Escape' && editingMessage) {
      cancelEdit();
    }
  });
  // Mantener pulsado "enviar" abre "Programar mensaje" (mismo gesto que en el chat 1 a 1, soltar
  // antes de los 450ms envía normal, como siempre).
  let sendHoldTimer = null;
  let sendHeld = false;
  sendBtn.addEventListener('pointerdown', () => {
    if (sendBtn.disabled || editingMessage) return;
    sendHeld = false;
    sendHoldTimer = setTimeout(() => { sendHeld = true; openScheduleSheet(); }, 450);
  });
  const cancelSendHold = () => { clearTimeout(sendHoldTimer); };
  sendBtn.addEventListener('pointerup', cancelSendHold);
  sendBtn.addEventListener('pointerleave', cancelSendHold);
  sendBtn.addEventListener('click', (e) => {
    if (sendHeld) { e.preventDefault(); sendHeld = false; return; }
    send();
  });

  // Mini-ficha estilo Discord: al tocar el nombre o el avatar en el chat del grupo
  const openMiniProfile = (username) => openGroupMiniProfile(root, username, members);

  const offs = [
    bus.on('gmsg', (ev) => {
      if (ev.group !== Number(id)) return;
      addMessage(ev.message);
      markRead();
    }),
    bus.on('group', (ev) => {
      if (ev.group !== Number(id)) return;
      if (ev.event === 'kicked' || ev.event === 'deleted') return void (location.hash = '#/grupos');
      if (ev.event === 'typing') { setTyping(ev.channel, ev.username, ev.name); return; }
      if (ev.event === 'msgdel') {
        const i = messages.findIndex((x) => x.id === ev.id);
        if (i >= 0) { messages.splice(i, 1); seenLen = messages.length; paint(); }
        return;
      }
      if (ev.event === 'pin' || ev.event === 'unpin') {
        const m = messages.find((x) => x.id === ev.messageId);
        if (m) { m.pinned = ev.event === 'pin'; paint(); }
        reloadGroup(); // refresca el número de fijados por canal
        if (ev.channel === currentChannel) loadPins();
        return;
      }
      if (ev.event === 'threadcreate') {
        const m = messages.find((x) => x.id === ev.messageId);
        if (m) { m.thread = ev.thread; paint(); }
        return;
      }
      if (ev.event === 'threadupdate') {
        const m = messages.find((x) => x.id === ev.messageId || x.thread?.id === ev.threadId);
        if (m?.thread) {
          m.thread = { ...m.thread, replies: ev.replies ?? m.thread.replies, name: ev.name ?? m.thread.name, closed: ev.closed ?? m.thread.closed };
          paint();
        }
        if (openThreadId === ev.threadId) reloadOpenThread?.();
        return;
      }
      if (ev.event === 'threadgone') {
        const m = messages.find((x) => x.thread?.id === ev.threadId);
        if (m) { m.thread = null; paint(); }
        if (openThreadId === ev.threadId) toast('Este hilo ya no existe');
        return;
      }
      if (ev.event === 'react') {
        const m = messages.find((x) => x.id === ev.message?.id);
        if (m) { m.reactions = ev.message.reactions; paint(); }
        return;
      }
      // 24-dic: editar un mensaje de canal ya enviado, en vivo.
      if (ev.event === 'edit') {
        const i = messages.findIndex((x) => x.id === ev.message?.id);
        if (i >= 0) { messages[i] = { ...messages[i], ...ev.message }; paint(); }
        return;
      }
      if (ev.event === 'pollvote') {
        if (pollStates.has(ev.poll)) loadPoll(ev.poll); // solo si ya se pintó esta encuesta aquí
        return;
      }
      if (ev.event === 'voiceupdate') {
        voiceRosters.set(ev.channel, ev.voice);
        if (currentChannel === ev.channel) paintVoicePanel();
        paintChans();
        return;
      }
      if (ev.event === 'studytimer') {
        const c = channels.find((x) => x.id === ev.channel);
        if (c) { c.timerPhase = ev.phase; c.timerEndsAt = ev.endsAt; }
        if (currentChannel === ev.channel) paintVoicePanel();
        return;
      }
      if (ev.message) addMessage(ev.message, ev.fx);
      if (ev.event === 'bg') loadBg();
      if (RELOAD_EVENTS.includes(ev.event)) reloadGroup();
    }),
    bus.on('gthreadmsg', (ev) => {
      if (ev.group !== Number(id) || ev.thread !== openThreadId) return;
      reloadOpenThread?.();
    }),
    bus.on('voicesignal', handleVoiceSignal),
    bus.on('voicepeerleft', (ev) => {
      if (ev.group !== Number(id) || !joinedVoice || ev.channel !== joinedVoice) return;
      teardownPeer(ev.from);
    }),
    bus.on('reconnected', async () => {
      const d = await api('GET', `/api/groups/${id}/messages${currentChannel ? `?channel=${currentChannel}` : ''}`).catch(() => null);
      if (d) {
        messages = [...d.messages, ...messages.filter((m) => m.pending)];
        more = d.more;
        paint();
        reloadGroup();
        markRead();
      }
    }),
  ];
  const onVisible = () => document.visibilityState === 'visible' && markRead();
  document.addEventListener('visibilitychange', onVisible);

  paintHead();
  paintChans();
  paint();
  markRead();
  loadBg();
  loadPins();
  if (matchMedia('(pointer: fine)').matches) input.focus();
  return () => {
    document.removeEventListener('visibilitychange', onVisible);
    for (const off of offs) off();
    stopStudyTick();
    // esta app no tiene un gestor de llamadas global: salir de la vista del grupo cuelga la llamada de voz
    if (joinedVoice) {
      const cid = joinedVoice;
      teardownCall();
      api('POST', `/api/groups/${id}/voice/${cid}/leave`, {}).catch(() => {});
    }
  };
}

// ---------- información y administración ----------
async function copy(text, done) {
  try {
    await navigator.clipboard.writeText(text);
    toast(done);
  } catch {
    toast('No se pudo copiar. Selecciónalo y cópialo a mano.', true);
  }
}

export async function groupInfoView(root, id) {
  let data;
  try {
    data = await api('GET', `/api/groups/${id}`);
  } catch (err) {
    root.append(h('header', { class: 'top has-back' }, h('a', { class: 'icon-btn', href: '#/grupos', 'aria-label': 'Volver' }, icon('back')), h('h1', null, 'Grupo')), h('div', { class: 'empty' }, h('h2', null, 'No se pudo abrir el grupo'), h('p', null, err.message)));
    return;
  }
  let { group, members, customBadges, roles, board, items, maxItems } = data;
  const permissions = data.permissions ?? [];
  let myPerms = new Set(data.myPermissions ?? []);
  const hasPerm = (k) => myPerms.has(k);
  const badgeEmojis = data.badgeEmojis;
  const { fxOptions, fxWelcomeMax, fxVideoMaxMb, fxVideoMaxSecs, tierNames } = data;
  // (12-dic) "join"/"leave" ya tenían su propio catálogo de estilos en el servidor desde hace
  // tiempo (confeti, globos, corazones, fuegos artificiales, aurora, portal… / polvo de luz, hojas,
  // lluvia, murciélagos, portal que se cierra…), pero este formulario solo dejaba elegir la de
  // subir de nivel — nadie podía cambiarlas de verdad, ni se disparaba ninguna animación al unirse
  // o salir de un grupo, solo una línea de texto en el chat. Ahora las tres se eligen aquí y las
  // tres se ven de verdad (ver `addMessage`, más arriba en este archivo).
  const FX_TITLES = { join: 'Cuando alguien se une', leave: 'Cuando alguien se va' };
  const badgeInfo = Object.fromEntries(data.badges.map((b) => [b.id, b]));
  const body = h('div');
  const isOwner = () => group.role === 'owner';
  const canManage = () => group.role !== 'member';
  const BOOST_PERKS = ['Portada Nebulosa para la comunidad', 'Marco animado que gira alrededor del icono', 'Resplandor máximo y más brillo en Comunidades'];

  function boostCard() {
    const b = group.boost;
    const top = b.tiers[b.tiers.length - 1];
    const pct = Math.min(100, Math.round((b.count / top) * 100));
    const premium = store.me.premium;
    let action;
    if (b.mine) action = h('button', { class: 'btn line block', type: 'button', onClick: () => doBoost('DELETE') }, 'Quitar mi mejora');
    else if (!premium) action = h('a', { class: 'btn gold block', href: '#/perfil/premium' }, premiumStar({ premium: true }), 'Consigue Premium para mejorar');
    else if (group.boostsLeft <= 0) action = h('button', { class: 'btn line block', type: 'button', disabled: true }, 'Ya mejoras 2 comunidades');
    else action = h('button', { class: 'btn primary block', type: 'button', onClick: () => doBoost('POST') }, icon('gem', 18), 'Mejorar esta comunidad');
    return h(
      'div',
      { class: 'gboost' },
      h('div', { class: 'gboost-top' }, h('h3', null, icon('gem', 20), 'Mejoras de la comunidad'), h('span', { class: 'pill' }, `${b.count} ${b.count === 1 ? 'mejora' : 'mejoras'}`)),
      h('div', { class: 'gboost-steps' }, ...b.tiers.flatMap((n, i) => [h('span', { class: `gstep${b.tier > i ? ' on' : ''}` }, String(i + 1), h('small', null, `${n}`)), i < b.tiers.length - 1 && h('span', { class: 'gline' }, h('i', { style: { width: `${Math.max(0, Math.min(100, ((b.count - n) / (b.tiers[i + 1] - n)) * 100))}%` } }))])),
      h('div', { class: 'gboost-perks' }, ...BOOST_PERKS.map((t, i) => h('div', { class: `gperk${b.tier > i ? ' on' : ''}` }, h('i', null, b.tier > i ? '✓' : String(i + 1)), t))),
      h('p', { class: 'hint' }, b.next ? `Faltan ${b.next - b.count} para la siguiente mejora. Solo cambia el estilo: nadie gana ventajas.` : 'La comunidad tiene todas las mejoras. Solo cambia el estilo: nadie gana ventajas.'),
      action,
      pct === 100 && null,
    );
  }

  async function doBoost(method) {
    try {
      const res = await api(method, `/api/groups/${id}/boost`);
      group = res.group;
      paint();
      refreshGroups().catch(() => {});
      if (method === 'DELETE') toast('Quitaste tu mejora');
    } catch (err) {
      toast(err.message, true);
    }
  }

  // ---------- tablón del grupo: catálogo, lanzamientos, eventos o partidos, según la temática ----------
  const canEditBoard = () => hasPerm('catalog');
  function boardCard() {
    if (!board) return null;
    const editable = canEditBoard();
    return h(
      'div',
      { class: 'gcard gboard' },
      h('div', { class: 'gcard-row' }, gcardHead('calendar', h('b', null, board.board)), editable && items.length < maxItems && h('button', { class: 'btn plain', type: 'button', style: { 'min-height': '32px', padding: '0' }, onClick: () => openItemForm() }, icon('plus', 16), ' ' + board.addLabel)),
      items.length
        ? h('div', { class: 'board-list' }, ...items.map((it, i) => boardItemRow(it, i, editable)))
        : h('p', { class: 'hint' }, board.empty),
    );
  }

  function boardItemRow(it, i, editable) {
    return h(
      'div',
      { class: 'board-item' },
      it.image ? h('img', { class: 'board-img', src: it.image, alt: '' }) : h('div', { class: 'board-img ph' }, icon('image', 22)),
      h(
        'div',
        { class: 'body' },
        h('div', { class: 'name' }, it.title),
        it.subtitle && h('div', { class: 'board-sub' }, it.subtitle),
        it.detail && h('p', { class: 'hint', style: { margin: '2px 0 0' } }, it.detail),
        it.link && h('button', { class: 'btn line', type: 'button', style: { 'margin-top': '8px', 'min-height': '36px', padding: '0 14px' }, onClick: () => openExternal(root, { url: it.link, label: it.title }) }, board.itemCta, icon('external', 14)),
      ),
      editable && h(
        'div',
        { class: 'board-actions' },
        h('button', { class: 'icon-btn', type: 'button', disabled: i === 0, 'aria-label': 'Subir', onClick: () => moveItem(i, -1) }, icon('up', 18)),
        h('button', { class: 'icon-btn', type: 'button', disabled: i === items.length - 1, 'aria-label': 'Bajar', onClick: () => moveItem(i, 1) }, icon('down', 18)),
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': `Editar ${it.title}`, onClick: () => openItemForm(it) }, icon('edit', 18)),
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': `Borrar ${it.title}`, onClick: () => deleteItem(it) }, icon('trash', 18)),
      ),
    );
  }

  async function moveItem(i, dir) {
    const j = i + dir;
    if (j < 0 || j >= items.length) return;
    const order = items.map((x) => x.id);
    [order[i], order[j]] = [order[j], order[i]];
    try {
      ({ items } = await api('POST', `/api/groups/${id}/items/reorder`, { order }));
      paint();
    } catch (err) {
      toast(err.message, true);
    }
  }

  function deleteItem(it) {
    confirmSheet(root, { title: `¿Borrar «${it.title}»?`, text: 'Se quita del tablón para todo el grupo.', action: 'Borrar', onYes: async () => { ({ items } = await api('DELETE', `/api/groups/${id}/items/${it.id}`)); paint(); } });
  }

  function openItemForm(it) {
    const draft = { title: it?.title ?? '', subtitle: it?.subtitle ?? '', detail: it?.detail ?? '', link: it?.link ?? '' };
    const error = h('p', { class: 'error', role: 'alert' });
    const titleIn = h('input', { class: 'input', maxlength: '60', placeholder: 'Nombre', value: draft.title, onInput: (e) => { draft.title = e.target.value; } });
    const subIn = h('input', { class: 'input', maxlength: '40', placeholder: board.subtitlePlaceholder, value: draft.subtitle, onInput: (e) => { draft.subtitle = e.target.value; } });
    const detailIn = h('textarea', { class: 'input', maxlength: '220', rows: '3', placeholder: 'Descripción (opcional)', onInput: (e) => { draft.detail = e.target.value; } });
    detailIn.value = draft.detail;
    const linkIn = h('input', { class: 'input', maxlength: '300', placeholder: 'Enlace para "{cta}" (opcional)'.replace('{cta}', board.itemCta), value: draft.link, onInput: (e) => { draft.link = e.target.value; } });
    const imgFile = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', hidden: true });
    const imgBtn = h('button', { class: 'btn line', type: 'button', onClick: () => imgFile.click() }, icon('image', 16), it?.image ? 'Cambiar imagen' : 'Agregar imagen');
    let savedId = it?.id ?? null;
    imgFile.addEventListener('change', async () => {
      const file = imgFile.files?.[0];
      imgFile.value = '';
      if (!file) return;
      if (!savedId) { error.textContent = 'Primero guarda el nombre, luego agrega la imagen.'; return; }
      try {
        const blob = await openCropper(file, { aspect: 4 / 3, outW: 960, outH: 720, title: 'Ajusta la imagen' });
        if (!blob) return;
        ({ items } = await upload('PUT', `/api/groups/${id}/items/${savedId}/image`, blob));
        paint();
        toast('Imagen puesta');
      } catch (err) { toast(err.message, true); }
    });
    const save = h('button', { class: 'btn primary block', type: 'button', onClick: async () => {
      error.textContent = '';
      save.disabled = true;
      try {
        if (it) ({ items } = await api('PATCH', `/api/groups/${id}/items/${it.id}`, draft));
        else { ({ items } = await api('POST', `/api/groups/${id}/items`, draft)); savedId = items[items.length - 1].id; }
        paint();
        toast(it ? 'Publicación actualizada' : 'Publicación agregada. Puedes ponerle una imagen ahora.');
        if (it) close();
      } catch (err) {
        error.textContent = err.message;
      } finally {
        save.disabled = false;
      }
    } }, it ? 'Guardar cambios' : 'Publicar');
    const close = openSheet(root, it ? 'Editar publicación' : board.addLabel, h('div', { class: 'stack' },
      h('label', { class: 'field' }, h('span', null, 'Nombre'), titleIn),
      h('label', { class: 'field' }, h('span', null, board.subtitleLabel), subIn),
      h('label', { class: 'field' }, h('span', null, 'Descripción'), detailIn),
      h('label', { class: 'field' }, h('span', null, 'Enlace (opcional)'), linkIn),
      imgBtn, imgFile,
      error, save,
    ));
  }

  function gcardHead(name, ...label) {
    return h('div', { class: 'gcard-h' }, h('span', { class: 'gcard-ic' }, icon(name, 17)), ...label);
  }

  // Fila de la lista de ajustes: icono, título y una línea que dice cómo está ahora; a la derecha un
  // interruptor o una flecha (como los ajustes de WhatsApp/Telegram, en vez de una tarjeta por cosa).
  function settingRow(ic, title, sub, { onClick, trailing } = {}) {
    const inner = [h('span', { class: 'gcard-ic' }, icon(ic, 17)), h('div', { class: 'body' }, h('div', { class: 'name' }, title), sub && h('div', { class: 'sub' }, sub)), trailing ?? (onClick && h('span', { class: 'row-chev', 'aria-hidden': 'true' }, icon('back', 16)))];
    return onClick ? h('button', { class: 'gset-row', type: 'button', onClick }, ...inner) : h('div', { class: 'gset-row' }, ...inner);
  }

  function settingsList() {
    const rows = [];
    // Para cualquier miembro, no solo para quien administra — es una preferencia personal, no un ajuste del grupo.
    rows.push(settingRow('bell', 'Notificaciones', group.muted ? 'Silenciadas' : 'Activadas', { trailing: h('button', { class: 'switch', type: 'button', role: 'switch', 'aria-checked': String(!group.muted), 'aria-label': 'Notificaciones de este grupo', onClick: toggleMuted }, h('i')) }));
    if (isOwner()) rows.push(settingRow('edit', 'Editar grupo', 'Nombre, icono, color y portada', { onClick: editGroup }));
    if (group.verified && isOwner()) rows.push(settingRow('compass', 'Aparecer en Comunidades', 'Cualquiera podrá entrar sin código', { trailing: h('button', { class: 'switch', type: 'button', role: 'switch', 'aria-checked': String(group.discoverable), 'aria-label': 'Aparecer en Comunidades', onClick: toggleListed }, h('i')) }));
    if (isOwner()) rows.push(settingRow('boost', 'Promoción', group.sponsored ? 'Activa: sale como «Patrocinado» en Comunidades' : 'Sale antes, marcado como patrocinado', { onClick: openPromotionSheet }));
    if (hasPerm('fx')) rows.push(settingRow('star', 'Animaciones del grupo', `Unirse: ${fxName('join')} · Salir: ${fxName('leave')}${group.fx.welcome ? ` · Bienvenida: «${group.fx.welcome}»` : ''}`, { onClick: openFxForm }));
    if (hasPerm('fx')) rows.push(settingRow('image', 'Fondo del chat', 'Animado, o tu propia imagen o vídeo', { onClick: () => openBackgroundPicker(root, { title: 'Fondo del grupo', base: `/api/groups/${id}`, canSet: true, onChanged: () => {} }) }));
    if (!rows.length) return [];
    return [h('div', { class: 'section-label ginfo-label' }, 'Ajustes del grupo'), h('div', { class: 'gsettings' }, ...rows)];
  }

  function paint() {
    root.style.setProperty('--g', group.color);
    body.replaceChildren(
      cover(group.cover),
      h('div', { class: 'profile-head ginfo-head' }, h('div', { class: 'ginfo-icon' }, groupIcon(group, 92)), h('h2', { class: 'name' }, group.name, verifiedMark(group)), group.description && h('p', { class: 'desc' }, group.description)),
      h('div', { class: 'pad ginfo' },
        // invitar va primero: es lo que más usa cualquier miembro
        h('div', { class: 'gcard' }, gcardHead('link', h('b', null, 'Invitar')), h('div', { class: 'code-box' }, h('span', { class: 'code' }, group.code.replace(/^(.{4})(.{4})$/, '$1 $2'))), h('div', { class: 'invite-actions' }, h('button', { class: 'btn line', type: 'button', onClick: () => copy(group.code, 'Código copiado') }, icon('copy', 18), 'Copiar código'), h('button', { class: 'btn line', type: 'button', onClick: () => copy(`${location.origin}/#/grupos/unirse/${group.code}`, 'Enlace copiado') }, icon('link', 18), 'Copiar enlace')), isOwner() && h('button', { class: 'btn plain', type: 'button', onClick: resetCode }, 'Generar un código nuevo')),
        boardCard(),
        !group.verified && h('div', { class: 'gcard' }, h('div', { class: 'gcard-row' }, gcardHead('shield', h('b', null, 'Comunidad verificada')), h('span', { class: 'muted' }, `${group.members} / ${group.verifyAt}`)), h('div', { class: 'bar g' }, h('i', { style: { width: `${Math.min(100, Math.round((group.members / group.verifyAt) * 100))}%` } })), h('p', { class: 'hint' }, `Al llegar a ${group.verifyAt} personas el grupo se verifica ✓ y puede aparecer en Comunidades.`)),
        boostCard(),
        ...settingsList(),
        hasPerm('roles') && h('div', { class: 'gcard' }, h('div', { class: 'gcard-row' }, gcardHead('group', h('b', null, 'Roles del grupo')), h('button', { class: 'btn plain', type: 'button', style: { 'min-height': '32px', padding: '0' }, onClick: () => openRoleForm() }, icon('plus', 16), 'Crear')), roles.length ? h('div', { class: 'gbadges-admin' }, ...roles.map((r) => h('button', { class: 'grole big', type: 'button', style: { '--c': r.color }, 'aria-label': `Cambiar el rol ${r.name}`, onClick: () => openRoleForm(r) }, r.name))) : h('p', { class: 'hint' }, 'Crea roles con nombre y color (Moderación, Artista, VIP…) y dáselos a quien quieras: el color pinta su nombre en el chat.')),
        hasPerm('badges') && h('div', { class: 'gcard' }, h('div', { class: 'gcard-row' }, gcardHead('award', h('b', null, 'Insignias del grupo')), h('button', { class: 'btn plain', type: 'button', style: { 'min-height': '32px', padding: '0' }, onClick: openBadgeForm }, icon('plus', 16), 'Crear')), customBadges.length ? h('div', { class: 'gbadges-admin' }, ...customBadges.map((b) => h('span', { class: 'gaward', style: { '--c': b.color } }, h('i', null, b.emoji), b.name, h('button', { type: 'button', 'aria-label': `Borrar la insignia ${b.name}`, onClick: () => confirmSheet(root, { title: `¿Borrar «${b.name}»?`, text: 'Se quita a todas las personas que la tienen.', action: 'Borrar insignia', onYes: async () => { ({ customBadges } = await api('DELETE', `/api/groups/${id}/badges/${b.id}`)); await reload(); } }) }, '×')))) : h('p', { class: 'hint' }, 'Crea insignias con nombre, símbolo y color, y dáselas a quien quieras con una animación.')),
        ...(() => {
          const staff = members.filter((m) => m.role === 'owner' || m.role === 'admin');
          const rest = members.filter((m) => m.role !== 'owner' && m.role !== 'admin');
          if (!staff.length) return [h('div', { class: 'section-label' }, `Miembros · ${members.length}`), h('div', { class: 'list members' }, ...members.map(memberRow))];
          return [
            h('div', { class: 'section-label' }, `Administración · ${staff.length}`),
            h('div', { class: 'list members' }, ...staff.map(memberRow)),
            h('div', { class: 'section-label' }, `Miembros · ${rest.length}`),
            rest.length ? h('div', { class: 'list members' }, ...rest.map(memberRow)) : h('p', { class: 'hint' }, 'Nadie más por ahora.'),
          ];
        })(),
        h('div', { class: 'gactions' }, h('button', { class: 'btn danger block', type: 'button', onClick: leave }, icon('logout', 18), 'Salir del grupo'), h('button', { class: 'btn danger block', type: 'button', onClick: report }, icon('flag', 18), 'Denunciar el grupo'), isOwner() && h('button', { class: 'btn danger block', type: 'button', onClick: remove }, icon('trash', 18), 'Borrar el grupo para todos')),
      ),
    );
  }

  async function reload() {
    try {
      const d = await api('GET', `/api/groups/${id}`);
      ({ group, members, customBadges, roles, board, items, maxItems } = d);
      myPerms = new Set(d.myPermissions ?? []);
      paint();
    } catch {}
  }

  async function toggleListed() {
    try {
      ({ group } = await api('PATCH', `/api/groups/${id}`, { discoverable: !group.discoverable }));
      paint();
      toast(group.discoverable ? 'Ahora aparece en Comunidades' : 'Ya no aparece en Comunidades');
    } catch (err) {
      toast(err.message, true);
    }
  }

  // Silenciar notificaciones de este grupo: sigues dentro, pero deja de avisar al teléfono con cada
  // mensaje nuevo (las menciones directas a ti sí avisan siempre, igual que @alguien en cualquier app).
  async function toggleMuted() {
    try {
      ({ group } = await api('PATCH', `/api/groups/${id}/mute`, { muted: !group.muted }));
      paint();
      toast(group.muted ? 'Notificaciones del grupo silenciadas' : 'Notificaciones del grupo activadas');
    } catch (err) {
      toast(err.message, true);
    }
  }

  // ---------- promoción de pago (visibilidad): solo quien creó el grupo, modo prueba ----------
  async function openPromotionSheet() {
    let st;
    try {
      ({ promotion: st } = await api('GET', `/api/groups/${id}/promotion`));
    } catch (err) {
      toast(err.message, true);
      return;
    }
    const content = h('div');
    const activate = async (plan) => {
      try {
        ({ promotion: st } = await api('POST', `/api/groups/${id}/promotion/activate`, { plan }));
        paintSheet();
        group = { ...group, sponsored: st.active };
        toast('Promoción activada. El grupo ya aparece como "Patrocinado" en Comunidades.');
      } catch (err) {
        toast(err.message, true);
      }
    };
    function paintSheet() {
      content.replaceChildren(
        h('p', { class: 'hint', style: { margin: '4px 0 16px' } }, 'Aparece antes en Comunidades durante un tiempo, siempre marcado como "Patrocinado". Nunca infla los miembros reales del grupo.'),
        h('p', { class: 'prem-status' + (st.active ? '' : ' off'), style: { display: 'inline-flex' } }, st.active ? `Activa hasta el ${new Intl.DateTimeFormat('es', { day: 'numeric', month: 'long', year: 'numeric' }).format(st.until)}` : 'No activa'),
        h('div', { class: 'plan-grid', style: { 'margin-top': '14px' } }, ...st.plans.map((p) =>
          h('button', { class: 'plan-card', type: 'button', onClick: () => activate(p.id) },
            p.saveLabel && h('span', { class: 'plan-badge' }, p.saveLabel),
            h('b', null, p.label),
            h('span', { class: 'plan-price' }, p.price),
            h('small', null, st.testMode ? 'en modo prueba se activa gratis' : 'pago con Google Play')))),
      );
    }
    paintSheet();
    openSheet(root, 'Promoción del grupo', content);
  }

  function memberRow(m) {
    const u = m.user;
    const mine = u.username === store.me.username;
    const canAct = !mine && (hasPerm('kick') || hasPerm('roles') || hasPerm('badges')) && (m.role === 'member' || isOwner());
    const topRole = m.roles?.[0] ?? null;
    const tier = m.role === 'owner' ? 'owner' : m.role === 'admin' ? 'admin' : null;
    // El color automático (rol propio, o el dorado/naranja fijo de dueño/admin) es solo el valor
    // por defecto: si la persona ya eligió el suyo (m.nameColor), ese manda siempre.
    const autoColor = topRole?.color ?? (tier === 'owner' ? ROLE_COLORS.owner : tier === 'admin' ? ROLE_COLORS.admin : null);
    const nameColor = m.nameColor ?? autoColor;
    const identity = [
      avatar(u, { size: 46, presence: true }),
      h('div', { class: 'body' },
        h('div', { class: 'name with-marks' }, ...nameWithMarks(h('span', nameColor ? { class: 'rc', style: { '--rc': nameColor } } : null, u.name), u, gmRoleTag(tier, !tier && topRole ? topRole : null))),
        // El primer rol (el que manda en el color) ya se ve junto al nombre como etiqueta — aquí solo
        // se listan los roles extra, para no repetir la misma pastilla dos veces en la misma fila.
        h('div', { class: 'badges' }, ...(m.roles ?? []).slice(1).map((r) => h('span', { class: 'grole', style: { '--c': r.color } }, r.name)), ...m.badges.map((b) => h('span', { class: 'gbadge', title: badgeInfo[b]?.hint }, badgeInfo[b]?.label ?? b)), ...m.awards.map((a) => awardChip(a)), m.achievementsHidden && h('span', { class: 'lock-note' }, icon('lock', 12), 'Logros ocultos'))),
    ];
    return h(
      'div',
      { class: 'row member' },
      // Para cualquiera (no solo quien administra): tocar a una persona abre su ficha, con "Reportar"
      // y "Bloquear" a mano — antes solo se podía desde dentro del chat, tocando su nombre en un mensaje.
      mine ? h('div', { class: 'member-id' }, ...identity) : h('button', { class: 'member-id', type: 'button', 'aria-label': `Ver ficha de ${u.name}`, onClick: () => openGroupMiniProfile(root, u.username, members) }, ...identity),
      mine && h('button', { class: 'mini-btn', type: 'button', 'aria-label': 'Elegir mi color', title: 'Elegir mi color', onClick: () => openMyColor(m) }, icon('font', 20)),
      canAct && h('button', { class: 'mini-btn', type: 'button', 'aria-label': `Gestionar a ${u.name}`, onClick: () => openManage(u.username) }, icon('more', 20)),
    );
  }

  // --- elegir el color propio del nombre en este grupo (manda sobre el automático) ---
  function openMyColor(m) {
    const topRole = m.roles?.[0] ?? null;
    const tier = m.role === 'owner' ? 'owner' : m.role === 'admin' ? 'admin' : null;
    const autoColor = topRole?.color ?? (tier === 'owner' ? ROLE_COLORS.owner : tier === 'admin' ? ROLE_COLORS.admin : null);
    const draft = { color: m.nameColor ?? null };
    const preview = h('div', { class: 'badge-prev' });
    const colors = h('div', { class: 'chips', role: 'group', 'aria-label': 'Color' });
    const paintForm = () => {
      const shown = draft.color ?? autoColor;
      preview.replaceChildren(h('span', shown ? { class: 'rc', style: { '--rc': shown, 'font-weight': '700' } } : { style: { 'font-weight': '700' } }, m.user.name));
      colors.replaceChildren(
        h('button', { class: 'swatch', type: 'button', title: 'Automático', 'aria-label': 'Automático', 'aria-pressed': String(draft.color === null), style: { '--c': autoColor || 'var(--surface-2)' }, onClick: () => { draft.color = null; paintForm(); } }),
        ...BADGE_COLORS.map((c) => h('button', { class: 'swatch', type: 'button', style: { '--c': c }, 'aria-label': `Color ${c}`, 'aria-pressed': String(draft.color === c), onClick: () => { draft.color = c; paintForm(); } })),
      );
    };
    const save = h('button', { class: 'btn primary block', type: 'button', onClick: async () => {
      try {
        ({ members } = await api('PATCH', `/api/groups/${id}/my-color`, { color: draft.color }));
        close();
        paint();
        toast('Color guardado');
      } catch (err) {
        toast(err.message, true);
      }
    } }, 'Guardar');
    paintForm();
    const close = openSheet(root, 'Mi color en este grupo', h('div', null,
      preview,
      h('p', { class: 'hint' }, 'Así se ve tu nombre en el chat y en la lista de miembros de este grupo. «Automático» usa el color de tu rol o el de dueño/admin si tienes uno.'),
      colors,
      h('div', { style: { 'margin-top': '16px' } }, save),
    ));
  }

  // --- gestionar a una persona: insignias, administración y expulsión ---
  function openManage(username) {
    const content = h('div', { class: 'manage' });
    const paintManage = () => {
      const m = members.find((x) => x.user.username === username);
      if (!m) return close();
      const has = new Set(m.awards.map((a) => a.id));
      content.replaceChildren(
        h('div', { class: 'manage-head' }, avatar(m.user, { size: 48 }), h('div', null, h('b', null, m.user.name), h('div', { class: 'muted' }, `@${m.user.username}`))),
        h('div', { class: 'section-label tight', style: { 'padding-top': '12px' } }, 'Insignias'),
        customBadges.length
          ? h('div', { class: 'award-list' }, ...customBadges.map((b) => h('button', { class: 'row', type: 'button', 'aria-pressed': String(has.has(b.id)), 'aria-label': `${b.name}: ${has.has(b.id) ? 'quitar' : 'dar'}`, onClick: () => toggleAward(b, m, has.has(b.id)) }, awardChip(b), h('div', { class: 'body' }), h('span', { class: `chip mchip${has.has(b.id) ? ' on' : ''}` }, has.has(b.id) ? 'Quitar' : 'Dar'))))
          : h('p', { class: 'hint', style: { margin: '8px 0 0' } }, 'Aún no hay insignias. Crea una desde «Insignias del grupo».'),
        h('div', { class: 'section-label tight', style: { 'padding-top': '12px' } }, 'Roles'),
        roles.length
          ? h('div', { class: 'award-list' }, ...roles.map((r) => { const hasRole = (m.roles ?? []).some((x) => x.id === r.id); return h('button', { class: 'row', type: 'button', 'aria-pressed': String(hasRole), 'aria-label': `${r.name}: ${hasRole ? 'quitar' : 'dar'}`, onClick: () => toggleRole(r, m, hasRole) }, h('span', { class: 'grole big', style: { '--c': r.color } }, r.name), h('div', { class: 'body' }), h('span', { class: `chip mchip${hasRole ? ' on' : ''}` }, hasRole ? 'Quitar' : 'Dar')); }))
          : h('p', { class: 'hint', style: { margin: '8px 0 0' } }, 'Aún no hay roles. Créalos desde «Roles del grupo».'),
        isOwner() && h('div', { class: 'setting', style: { 'margin-top': '12px' } }, h('div', { class: 'body' }, h('div', { class: 'name' }, 'Administrador'), h('div', { class: 'sub wrap' }, 'Puede dar insignias y expulsar a miembros.')), h('button', { class: 'switch', type: 'button', role: 'switch', 'aria-checked': String(m.role === 'admin'), 'aria-label': 'Administrador', onClick: () => setAdmin(m, m.role !== 'admin') }, h('i'))),
        h('button', { class: 'btn danger block', type: 'button', style: { 'margin-top': '12px' }, onClick: () => { close(); confirmSheet(root, { title: `Expulsar a ${m.user.name}`, text: 'Dejará de ver el grupo. Podrá volver si tiene el código, así que cámbialo si no quieres que entre.', action: 'Expulsar', onYes: async () => { await api('POST', `/api/groups/${id}/kick`, { username }); members = members.filter((x) => x.user.username !== username); group.members -= 1; paint(); toast(`${m.user.name} ya no está en el grupo`); } }); } }, 'Expulsar del grupo'),
      );
    };
    async function toggleRole(r, m, remove) {
      try {
        ({ members } = await api('POST', `/api/groups/${id}/roles/${r.id}/assign`, { username, on: !remove }));
        paintManage();
        paint();
        toast(remove ? 'Rol quitado' : `Rol «${r.name}» dado a ${m.user.name}`);
      } catch (err) {
        toast(err.message, true);
      }
    }
    async function toggleAward(b, m, remove) {
      try {
        const res = remove ? await api('DELETE', `/api/groups/${id}/badges/${b.id}/award/${encodeURIComponent(username)}`) : await api('POST', `/api/groups/${id}/badges/${b.id}/award`, { username });
        members = res.members;
        paintManage();
        paint();
        toast(remove ? 'Insignia quitada' : `Insignia dada a ${m.user.name}`);
      } catch (err) {
        toast(err.message, true);
      }
    }
    async function setAdmin(m, admin) {
      try {
        ({ members } = await api('POST', `/api/groups/${id}/admins`, { username, admin }));
        paintManage();
        paint();
        toast(admin ? `${m.user.name} ahora es administrador` : `${m.user.name} ya no es administrador`);
      } catch (err) {
        toast(err.message, true);
      }
    }
    const close = openSheet(root, 'Gestionar', content);
    paintManage();
  }

  const fxName = (kind) => group.fx[`${kind}Video`] ? 'tu propio vídeo' : (fxOptions[kind].find((o) => o.id === group.fx[kind])?.label ?? '');
  // Vista previa de cada animación (12-dic): "join"/"leave" llevaban su catálogo de estilos desde
  // hace tiempo (confeti, globos, corazones… / polvo de luz, hojas, murciélagos…) pero nadie podía
  // elegirlos de verdad — este formulario solo dejaba tocar la de subir de nivel. Ahora las dos.
  const FX_PREVIEW = {
    join: (st) => groupJoinFx({ name: 'Así se vería', icon: group.icon, color: group.color, style: st }),
    leave: (st) => groupLeaveFx({ name: 'Así se vería', icon: group.icon, color: group.color, style: st }),
  };

  // --- animaciones de bienvenida y despedida del grupo ---
  function openFxForm() {
    const draft = { join: group.fx.join, leave: group.fx.leave };
    // Vídeo propio para unirse/salir (12-dic): pedido explícito de la persona — "la idea es que las
    // animaciones las pongan ellos con sus propios vídeos y cosas, solo que una pequeña cantidad de
    // tiempo". Mientras haya un vídeo propio puesto para ese momento, reemplaza por completo el
    // catálogo de estilos (confeti, corazones…) — se decidió así, no como una opción más al lado,
    // porque la propia persona lo pidió como sustituto, no como añadido. Reordenado y modernizado
    // (misma noche): en vez de un catálogo que simplemente se apaga cuando hay vídeo, "Catálogo" y
    // "Mi vídeo" son ahora dos pestañas de un mismo selector — más ordenado, y dejan ver la zona de
    // subida incluso sin haber subido nada todavía, en vez de esconderla hasta que haga falta.
    const video = { join: group.fx.joinVideo, leave: group.fx.leaveVideo };
    const mode = { join: video.join ? 'video' : 'catalog', leave: video.leave ? 'video' : 'catalog' };
    const error = h('p', { class: 'error', role: 'alert' });
    const welcome = h('input', { class: 'input welcome-in', id: 'fx-welcome', maxlength: String(fxWelcomeMax), value: group.fx.welcome, placeholder: 'Por ejemplo: ¡Bienvenid@! Pásate por las normas', autocomplete: 'off' });
    const blocks = {};
    const catalogWraps = {};
    const videoBoxes = {};
    const modeTabs = {};
    const paintAll = () => {
      for (const kind of Object.keys(FX_TITLES)) {
        blocks[kind].replaceChildren(
          ...fxOptions[kind].map((o) => {
            const locked = o.tier > group.fxTier && o.id !== group.fx[kind];
            return h('button', { class: `chip fxchip${locked ? ' locked' : ''}`, type: 'button', 'aria-pressed': String(draft[kind] === o.id), onClick: () => {
              if (locked) return toast('Esta animación se abre con el Premium de quien creó el grupo o con las mejoras de la comunidad', true);
              draft[kind] = o.id;
              paintAll();
              FX_PREVIEW[kind](o.id);
            } }, o.label, locked && h('span', { class: 'lock', 'aria-label': 'Con Premium' }, '🔒'));
          }),
        );
        if (catalogWraps[kind]) catalogWraps[kind].classList.toggle('fx-cat-disabled', mode[kind] === 'video' && (kind === 'join' || kind === 'leave'));
      }
    };
    // Pestañas "Catálogo"/"Mi vídeo" (solo unirse/salir; subir de nivel se queda solo con el
    // catálogo, nadie lo pidió para eso). Cambiar a "Catálogo" con un vídeo puesto lo quita de
    // verdad (se pregunta primero, porque borra el archivo subido); cambiar a "Mi vídeo" solo
    // enseña la zona de subida, no hace falta confirmar nada hasta elegir un archivo.
    const setMode = (kind, next) => {
      if (next === mode[kind]) return;
      if (next === 'catalog' && video[kind]) {
        confirmSheet(root, {
          title: '¿Quitar tu vídeo y volver al catálogo?',
          text: 'El vídeo que subiste para este momento se borra. Podrás volver a subirlo después si quieres.',
          action: 'Quitar vídeo', danger: true,
          onYes: async () => {
            ({ group } = await api('DELETE', `/api/groups/${id}/fx/${kind}/video`));
            video[kind] = null;
            mode[kind] = 'catalog';
            paintModeTabs(kind); paintVideoBox(kind); paintAll(); paint();
            toast('Vídeo quitado, vuelve el catálogo');
          },
        });
        return;
      }
      mode[kind] = next;
      paintModeTabs(kind);
      paintVideoBox(kind);
      paintAll();
    };
    const paintModeTabs = (kind) => {
      modeTabs[kind].replaceChildren(
        h('button', { type: 'button', 'aria-pressed': String(mode[kind] === 'catalog'), onClick: () => setMode(kind, 'catalog') }, icon('star', 15), 'Catálogo'),
        h('button', { type: 'button', 'aria-pressed': String(mode[kind] === 'video'), onClick: () => setMode(kind, 'video') }, icon('video', 15), 'Mi vídeo'),
      );
    };
    // Subir/quitar el vídeo propio de un momento. No hay recorte: se avisa por adelantado de que
    // solo se ven los primeros segundos, sin sonido (ver fx.js, FX_VIDEO_MAX_MS) — alcance honesto,
    // consistente con cómo ya funcionan los vídeos de historias en esta app.
    const paintVideoBox = (kind) => {
      if (mode[kind] !== 'video') { videoBoxes[kind].replaceChildren(); return; }
      const fileInput = h('input', { type: 'file', accept: 'video/mp4,video/quicktime,video/webm', hidden: true, 'aria-label': `Vídeo propio para ${FX_TITLES[kind].toLowerCase()}` });
      fileInput.addEventListener('change', async () => {
        const file = fileInput.files?.[0];
        fileInput.value = '';
        if (!file) return;
        if (file.size > fxVideoMaxMb * 1048576) { toast(`El vídeo pesa demasiado (máximo ${fxVideoMaxMb} MB)`, true); return; }
        try {
          ({ group } = await upload('PUT', `/api/groups/${id}/fx/${kind}/video`, file));
          video[kind] = kind === 'join' ? group.fx.joinVideo : group.fx.leaveVideo;
          paintVideoBox(kind);
          paintAll();
          paint();
          toast('Vídeo guardado');
        } catch (err) { toast(err.message, true); }
      });
      videoBoxes[kind].replaceChildren(
        video[kind]
          ? h('div', { class: 'fxvideo-active' },
              h('video', { class: 'fxvideo-prev', src: video[kind], muted: true, loop: true, autoplay: true, playsinline: true }),
              h('div', { class: 'fxvideo-info' },
                h('span', { class: 'fxv-tag' }, 'Activo'),
                h('p', { class: 'hint' }, `Reemplaza el catálogo mientras lo tengas puesto. Se ven los primeros ${fxVideoMaxSecs} s, sin sonido.`),
                h('button', { class: 'btn line', type: 'button', onClick: () => setMode(kind, 'catalog') }, 'Quitar vídeo')))
          : h('button', { class: 'fxvideo-drop', type: 'button', onClick: () => fileInput.click() },
              h('span', { class: 'fxv-ic' }, icon('video', 22)),
              h('strong', null, 'Subir mi propio vídeo'),
              h('p', { class: 'hint' }, `Hasta ${fxVideoMaxMb} MB. Se ven los primeros ${fxVideoMaxSecs} segundos, sin sonido.`),
              fileInput),
      );
    };
    const section = (kind) => {
      blocks[kind] = h('div', { class: 'opt-grid', role: 'group', 'aria-label': FX_TITLES[kind] });
      catalogWraps[kind] = h('div', { class: 'fx-cat' }, blocks[kind]);
      if (kind !== 'join' && kind !== 'leave') return h('div', null, h('div', { class: 'section-label', style: { padding: '0 0 8px' } }, FX_TITLES[kind]), catalogWraps[kind]);
      modeTabs[kind] = h('div', { class: 'fx-mode', role: 'tablist', 'aria-label': `Elegir entre catálogo y vídeo propio para ${FX_TITLES[kind].toLowerCase()}` });
      videoBoxes[kind] = h('div', { class: 'fxvideo' });
      return h('div', null, h('div', { class: 'section-label', style: { padding: '0 0 8px' } }, FX_TITLES[kind]), modeTabs[kind], catalogWraps[kind], videoBoxes[kind]);
    };
    const save = h('button', { class: 'btn primary block', type: 'button', onClick: async () => {
      save.disabled = true;
      error.textContent = '';
      try {
        ({ group } = await api('PATCH', `/api/groups/${id}/fx`, { join: draft.join, leave: draft.leave, welcome: welcome.value }));
        close();
        paint();
        refreshGroups().catch(() => {});
        toast('Animación guardada');
      } catch (err) {
        error.textContent = err.message;
        save.disabled = false;
      }
    } }, 'Guardar');
    const content = h('div', { class: 'fxset' }, h('p', { class: 'hint' }, 'Toca una para verla. Es solo decoración. Las de 🔒 las abre el Premium de quien creó el grupo o las mejoras de la comunidad.'), section('join'), h('label', { class: 'field', for: 'fx-welcome' }, h('span', null, 'Mensaje de bienvenida al unirse'), welcome), section('leave'), error, save);
    paintAll();
    paintModeTabs('join'); paintVideoBox('join');
    paintModeTabs('leave'); paintVideoBox('leave');
    const close = openSheet(root, 'Animación del grupo', content);
  }

  // --- crear o cambiar un rol (nombre, color y permisos, como en Discord) ---
  function openRoleForm(role) {
    const draft = { name: role?.name ?? '', color: role?.color ?? BADGE_COLORS[0], perms: new Set(role?.perms ?? []) };
    const error = h('p', { class: 'error', role: 'alert' });
    const preview = h('div', { class: 'role-prev' });
    const colors = h('div', { class: 'chips', role: 'group', 'aria-label': 'Color del rol' });
    const permsBox = h('div', { class: 'perm-list' });
    const paintPrev = () => preview.replaceChildren(h('span', { class: 'grole big', style: { '--c': draft.color } }, draft.name.trim() || 'Así se verá'), h('span', { class: 'role-demo', style: { color: draft.color } }, store.me.name));
    const paintColors = () => colors.replaceChildren(...BADGE_COLORS.map((c, i) => h('button', { class: 'swatch', type: 'button', style: { '--c': c }, 'aria-label': `Color ${i + 1}`, 'aria-pressed': String(draft.color === c), onClick: () => { draft.color = c; paintColors(); paintPrev(); } })));
    const paintPerms = () => permsBox.replaceChildren(...permissions.map((p) => {
      const on = draft.perms.has(p.key);
      const id = `perm-${p.key}`;
      const btn = h('button', { class: 'switch', type: 'button', role: 'switch', id, 'aria-checked': String(on), 'aria-labelledby': `${id}-t`, onClick: () => { draft.perms.has(p.key) ? draft.perms.delete(p.key) : draft.perms.add(p.key); paintPerms(); } }, h('i'));
      return h('div', { class: 'setting perm-row' }, h('div', { class: 'body' }, h('div', { class: 'name', id: `${id}-t` }, p.label), h('div', { class: 'sub wrap' }, p.text)), btn);
    }));
    const name = h('input', { class: 'input', id: 'role-name', maxlength: '20', value: draft.name, placeholder: 'Por ejemplo, Moderación', autocomplete: 'off', onInput: (e) => { draft.name = e.target.value; save.disabled = draft.name.trim().length < 2; paintPrev(); } });
    const save = h('button', { class: 'btn primary block', type: 'button', disabled: draft.name.trim().length < 2, onClick: async () => {
      save.disabled = true;
      error.textContent = '';
      try {
        const payload = { name: draft.name, color: draft.color, perms: [...draft.perms] };
        const res = role ? await api('PATCH', `/api/groups/${id}/roles/${role.id}`, payload) : await api('POST', `/api/groups/${id}/roles`, payload);
        roles = res.roles;
        if (res.members) members = res.members;
        close();
        paint();
        toast(role ? 'Rol guardado' : 'Rol creado. Dáselo a alguien desde la lista de miembros');
      } catch (err) {
        error.textContent = err.message;
        save.disabled = false;
      }
    } }, role ? 'Guardar cambios' : 'Crear rol');
    const content = h('div', null,
      preview,
      h('label', { class: 'field', for: 'role-name' }, h('span', null, 'Nombre del rol'), name),
      h('div', { class: 'field' }, h('span', null, 'Color'), colors, h('p', { class: 'hint' }, 'El color pinta el nombre de la persona en el chat y en la lista de miembros.')),
      h('div', { class: 'field' }, h('span', null, 'Permisos'), h('p', { class: 'hint', style: { 'margin-top': '0' } }, 'Lo que puede hacer quien tenga este rol. Puedes marcar varios.'), permsBox),
      error, save,
      role && h('button', { class: 'btn danger block', type: 'button', style: { 'margin-top': '10px' }, onClick: () => { close(); confirmSheet(root, { title: `¿Borrar el rol «${role.name}»?`, text: 'Se quita a todas las personas que lo tienen.', action: 'Borrar rol', onYes: async () => { ({ roles, members } = await api('DELETE', `/api/groups/${id}/roles/${role.id}`)); paint(); toast('Rol borrado'); } }); } }, 'Borrar rol'));
    const close = openSheet(root, role ? 'Cambiar rol' : 'Nuevo rol', content);
    paintPrev();
    paintColors();
    paintPerms();
  }

  // --- crear una insignia propia ---
  function openBadgeForm() {
    const draft = { name: '', emoji: badgeEmojis[0], color: BADGE_COLORS[0] };
    const error = h('p', { class: 'error', role: 'alert' });
    const preview = h('div', { class: 'badge-prev' });
    const emojis = h('div', { class: 'chips emojis', role: 'group', 'aria-label': 'Símbolo' });
    const colors = h('div', { class: 'chips', role: 'group', 'aria-label': 'Color' });
    const save = h('button', { class: 'btn primary block', type: 'button', disabled: true, onClick: async () => {
      save.disabled = true;
      error.textContent = '';
      try {
        ({ customBadges } = await api('POST', `/api/groups/${id}/badges`, draft));
        close();
        paint();
        toast('Insignia creada. Ya puedes darla desde un miembro.');
      } catch (err) {
        error.textContent = err.message;
        save.disabled = false;
      }
    } }, 'Crear insignia');
    const paintForm = () => {
      preview.replaceChildren(awardChip({ name: draft.name || 'Tu insignia', emoji: draft.emoji, color: draft.color }));
      emojis.replaceChildren(...badgeEmojis.map((e) => h('button', { class: 'chip', type: 'button', 'aria-label': `Símbolo ${e}`, 'aria-pressed': String(draft.emoji === e), onClick: () => { draft.emoji = e; paintForm(); } }, e)));
      colors.replaceChildren(...BADGE_COLORS.map((c) => h('button', { class: 'swatch', type: 'button', style: { '--c': c }, 'aria-label': `Color ${c}`, 'aria-pressed': String(draft.color === c), onClick: () => { draft.color = c; paintForm(); } })));
    };
    const name = h('input', { class: 'input', id: 'b-name', maxlength: '16', placeholder: 'Por ejemplo, Crack', autocomplete: 'off', onInput: (e) => { draft.name = e.target.value; save.disabled = draft.name.trim().length < 2; paintForm(); } });
    paintForm();
    const close = openSheet(root, 'Nueva insignia', h('div', { class: 'badge-form' }, preview, h('label', { class: 'field', for: 'b-name' }, h('span', null, 'Nombre'), name), h('div', { class: 'section-label', style: { padding: '14px 0 8px' } }, 'Símbolo'), emojis, h('div', { class: 'section-label', style: { padding: '14px 0 8px' } }, 'Color'), colors, error, h('div', { style: { 'margin-top': '16px' } }, save)));
    name.focus();
  }

  async function resetCode() {
    try {
      ({ group } = await api('POST', `/api/groups/${id}/code`));
      paint();
      toast('Código nuevo creado. El anterior ya no sirve.');
    } catch (err) {
      toast(err.message, true);
    }
  }

  function editGroup() {
    const form = groupForm(group, {
      label: 'Guardar cambios',
      onSave: async (patch) => {
        ({ group } = await api('PATCH', `/api/groups/${id}`, patch));
        close();
        paint();
        toast('Grupo actualizado');
      },
    });
    const close = openSheet(root, 'Editar grupo', form.el);
  }

  function report() {
    const error = h('p', { class: 'error', role: 'alert' });
    const reason = h('textarea', { class: 'input', id: 'rp', maxlength: '300', rows: '3', placeholder: 'Cuéntanos qué pasa' });
    const send = h('button', { class: 'btn danger-solid block', type: 'button', onClick: async () => {
      send.disabled = true;
      try {
        await api('POST', `/api/groups/${id}/report`, { reason: reason.value });
        close();
        toast('Gracias. Revisaremos el grupo.');
      } catch (err) {
        error.textContent = err.message;
        send.disabled = false;
      }
    } }, 'Enviar denuncia');
    const close = openSheet(root, 'Denunciar el grupo', h('div', null, h('p', { class: 'hint', style: { margin: '4px 0 12px' } }, 'La denuncia es privada: el grupo no sabrá quién la envió.'), reason, error, h('div', { style: { 'margin-top': '16px' } }, send)));
    reason.focus();
  }

  const goodbye = async (action, message) => {
    await action();
    await refreshGroups().catch(() => {});
    location.hash = '#/grupos';
    toast(message);
  };
  const leave = () => confirmSheet(root, { title: `¿Salir de ${group.name}?`, text: isOwner() && members.length > 1 ? 'Tu cargo pasará a la persona que lleva más tiempo en el grupo. Perderás las insignias que te dieron aquí.' : members.length === 1 ? 'Eres la única persona del grupo: al salir, el grupo se cierra.' : 'Podrás volver con un código de invitación. Perderás las insignias que te dieron aquí.', action: 'Salir del grupo', onYes: () => goodbye(() => api('POST', `/api/groups/${id}/leave`), `Saliste de ${group.name}`) });
  const remove = () => confirmSheet(root, { title: `¿Borrar ${group.name}?`, text: 'Se borran el grupo y todos sus mensajes para todas las personas. No se puede deshacer.', action: 'Borrar para todos', onYes: () => goodbye(() => api('DELETE', `/api/groups/${id}`), `${group.name} fue borrado`) });

  root.classList.add('group-view');
  root.append(h('header', { class: 'top has-back float', style: { position: 'absolute', 'z-index': '2', left: '0', top: '0' } }, h('a', { class: 'icon-btn ginfo-back', href: `#/grupo/${id}`, 'aria-label': 'Volver al chat del grupo' }, icon('back'))), body);
  paint();

  const off = bus.on('group', (ev) => {
    if (ev.group !== Number(id)) return;
    if (ev.event === 'kicked' || ev.event === 'deleted') return void (location.hash = '#/grupos');
    if (RELOAD_EVENTS.includes(ev.event)) reload();
  });
  return off;
}

// ---------- comunidades destacadas ----------
export async function communitiesView(root) {
  const list = h('div', { class: 'dcards' });
  const search = h('input', { class: 'input', type: 'search', placeholder: 'Buscar comunidades', 'aria-label': 'Buscar comunidades', autocomplete: 'off' });
  root.append(h('header', { class: 'top has-back' }, h('a', { class: 'icon-btn', href: '#/grupos', 'aria-label': 'Volver a los grupos' }, icon('back')), h('h1', null, 'Comunidades')), h('p', { class: 'hint', style: { padding: '0 16px 4px' } }, 'Grupos verificados que han elegido aparecer aquí.'), h('div', { style: { padding: '8px 16px 12px' } }, h('div', { class: 'search-field' }, h('span', { class: 'sf-ic', 'aria-hidden': 'true' }, icon('search', 18)), search)), list);
  let timer;
  async function load() {
    list.replaceChildren(h('p', { class: 'hint', style: { padding: '8px 4px' } }, 'Buscando…'));
    try {
      const { groups } = await api('GET', `/api/groups/discover${search.value.trim() ? `?q=${encodeURIComponent(search.value.trim())}` : ''}`);
      list.replaceChildren();
      if (!groups.length) {
        list.append(h('div', { class: 'empty' }, h('div', { class: 'art' }, h('i'), h('i'), h('i'), h('b')), h('h2', null, search.value ? 'Nada con ese nombre' : 'Aún no hay comunidades'), h('p', null, search.value ? 'Prueba con otra palabra.' : 'Cuando un grupo llegue a muchas personas y su dueño lo publique, saldrá aquí.')));
        return;
      }
      groups.forEach((g, i) => {
        const btn = h('button', { class: 'btn primary', type: 'button', disabled: g.full ? true : null, onClick: async () => {
          btn.disabled = true;
          try {
            const res = await api('POST', `/api/groups/discover/${g.id}/join`);
            await refreshGroups().catch(() => {});
            location.hash = `#/grupo/${res.group.id}`;
            toast(`Te uniste a ${g.name}`);
          } catch (err) {
            toast(err.message, true);
            btn.disabled = false;
          }
        } }, g.full ? 'Lleno' : 'Unirme');
        list.append(h('div', { class: `dcard${g.boostTier >= 2 ? ' hot' : ''}`, style: { '--g': g.color, 'animation-delay': `${i * 60}ms` } }, cover(g.cover), h('div', { class: 'dcard-body' }, groupIcon(g, 60), h('h3', null, g.name, verifiedMark(g)), g.description && h('p', null, g.description), h('div', { class: 'dcard-foot' }, h('span', { class: 'pill' }, `${g.members} personas`), sponsoredPill(g), btn))));
      });
    } catch (err) {
      list.replaceChildren(h('p', { class: 'error', role: 'alert', style: { padding: '8px 4px' } }, err.message));
    }
  }
  search.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(load, 300);
  });
  load();
  return () => clearTimeout(timer);
}

// ---------- avisos globales (en cualquier pantalla) ----------
/** Muestra las animaciones de grupo que llegan en tiempo real, estés donde estés. */
export function startGroupAlerts() {
  bus.on('grouprole', (ev) => badgeFx({ name: ev.role.name, emoji: '🏷️', color: ev.role.color, eyebrow: 'Nuevo rol', text: `${ev.by.name} te lo dio en ${ev.group.name}` }));
  return bus.on('group', (ev) => {
    if (ev.event === 'award' && ev.to.username === store.me.username) {
      const g = store.groups.find((x) => x.id === ev.group);
      badgeFx({ name: ev.badge.name, emoji: ev.badge.emoji, color: ev.badge.color, text: `${ev.by.name} te la dio${g ? ` en ${g.name}` : ''}` });
    } else if (ev.event === 'admin' && ev.to.username === store.me.username) {
      const g = store.groups.find((x) => x.id === ev.group);
      badgeFx({ name: 'Administrador', emoji: '🛡️', color: g?.color ?? '#4F5DF0', eyebrow: 'Nuevo cargo', text: g ? `Ahora ayudas a cuidar ${g.name}` : '' });
    } else if (ev.event === 'boost' && (ev.tierUp || ev.who.username === store.me.username)) {
      const g = store.groups.find((x) => x.id === ev.group);
      boostFx({ name: g?.name ?? 'La comunidad', icon: g?.icon ?? '💬', color: g?.color ?? '#4F5DF0', tier: ev.tier, tierUp: ev.tierUp, who: ev.who.name });
    } else if (ev.event === 'verified') {
      const g = store.groups.find((x) => x.id === ev.group);
      verifiedFx({ name: ev.name, icon: g?.icon ?? '💬', color: g?.color ?? '#4F5DF0' });
    } else if (ev.event === 'kicked') {
      toast(`Te expulsaron de ${ev.name}`, true);
    } else if (ev.event === 'deleted') {
      toast(`El grupo ${ev.name} fue borrado`, true);
    }
  });
}
