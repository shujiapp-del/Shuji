// Canales y categorías de un grupo: una lista limpia; tocar uno abre su ficha, con todo lo que se le puede cambiar.
import { api } from './core.js';
import { h, icon, toast } from './dom.js';
import { optGroup, optRow, optSwitch, pageSheet, pickOne } from './options.js';
import { confirmSheet, openSheet } from './sheet.js';

const KINDS = [
  { id: 'text', label: 'Texto', sub: 'Mensajes, fotos y notas de voz' },
  { id: 'voice', label: 'Voz', sub: 'Una sala para hablar, con o sin cámara' },
  { id: 'forum', label: 'Foro', sub: 'Cada publicación es una conversación aparte' },
];
const SLOWS = [[0, 'No'], [10, '10 segundos'], [30, '30 segundos'], [60, '1 minuto'], [300, '5 minutos'], [3600, '1 hora']].map(([id, label]) => ({ id, label }));
const kindOf = (id) => KINDS.find((k) => k.id === id);
const picture = (c) => (c.kind === 'voice' ? (c.studyMode ? 'clock' : 'volume') : c.kind === 'forum' ? 'thread' : c.locked ? 'lock' : 'hashtag');

/** `state()` da { channels, categories } del momento y `update(respuesta)` guarda lo que devuelve el servidor. */
export function openChannelManager(root, groupId, { state, update }) {
  const base = `/api/groups/${groupId}`;
  const box = h('div', { class: 'opts-menu' });
  openSheet(root, 'Canales', box);
  const inCategory = (c) => state().channels.filter((x) => (x.categoryId ?? null) === (c.categoryId ?? null));
  const title = (text) => h('h2', { class: 'opts-title', style: { margin: '8px 16px 0' } }, text);

  const paint = () => {
    const { channels, categories } = state();
    box.replaceChildren(...[
      optGroup(...channels.map((c) => optRow({ ic: picture(c), label: c.name, value: categories.find((x) => x.id === c.categoryId)?.name, onClick: () => channelForm(c) })),
        optRow({ ic: 'plus', label: 'Nuevo canal', onClick: () => channelForm(null) })),
      title('Categorías'),
      optGroup(...categories.map((c) => optRow({ ic: 'list', label: c.name, onClick: () => categoryForm(c) })),
        optRow({ ic: 'plus', label: 'Nueva categoría', onClick: () => categoryForm(null) })),
      !categories.length && h('p', { class: 'hint' }, 'Sirven para agrupar canales cuando hay muchos.'),
    ].filter(Boolean));
  };
  const saved = (r, text) => { update(r); paint(); if (text) toast(text); };

  /** Ficha a pantalla completa. `fields(paintSave)` son las filas; `send()` guarda y devuelve la respuesta. */
  function form(heading, action, input, send, done, ...content) {
    const error = h('p', { class: 'error', role: 'alert', style: { margin: '0 16px' } });
    const save = h('button', { class: 'txt-btn go', type: 'button', onClick: async () => {
      save.disabled = true;
      error.textContent = '';
      try { saved(await send(), done); close(); } catch (err) { error.textContent = err.message; check(); }
    } }, action);
    const check = () => { save.disabled = !input.value.trim(); };
    input.addEventListener('input', check);
    check();
    const close = pageSheet(root, heading, save, h('div', { class: 'opts-page', style: { width: '100%', 'box-sizing': 'border-box' } }, h('div', { class: 'opts-gap' }), ...content.flat().filter(Boolean), error));
    return close;
  }
  const nameField = (value, placeholder) => {
    const input = h('input', { maxlength: '24', value, placeholder, autocomplete: 'off', 'aria-label': 'Nombre' });
    return { input, row: h('label', { class: 'opt field' }, h('span', { class: 'lb' }, 'Nombre'), input) };
  };
  /** Subir y bajar: se nota en la lista de detrás, y las filas se apagan al llegar al extremo. */
  const orderRows = (list, id, path) => {
    const group = optGroup();
    const fill = () => {
      const all = list();
      const at = all.findIndex((x) => x.id === id);
      const row = (ic, label, dir, off) => h('button', { class: 'opt', type: 'button', disabled: off, onClick: async () => {
        try {
          await api('POST', `${path}/move`, { dir });
          saved(await api('GET', base));
          fill();
        } catch (err) { toast(err.message, true); }
      } }, icon(ic, 24), h('span', { class: 'lb' }, label));
      group.replaceChildren(row('up', 'Subir', 'up', at <= 0), row('down', 'Bajar', 'down', at === all.length - 1));
    };
    fill();
    return list().length > 1 ? [h('div', { class: 'opts-gap' }), group] : [];
  };
  const removeRow = (label, onClick) => [h('div', { class: 'opts-gap' }), optGroup(h('button', { class: 'opt danger', type: 'button', onClick }, icon('trash', 24), h('span', { class: 'lb' }, label)))];

  function channelForm(c) {
    const { channels, categories } = state();
    const d = { kind: c?.kind ?? 'text', categoryId: c?.categoryId ?? null, locked: !!c?.locked, slow: c?.slow ?? 0, studyMode: !!c?.studyMode };
    const name = nameField(c?.name ?? '', 'nuevo-canal');
    const extra = h('div');
    const slowRow = () => { const r = optRow({ label: 'Modo lento', value: () => SLOWS.find((x) => x.id === d.slow)?.label ?? 'No', onClick: () => pickOne(root, 'Modo lento', SLOWS, d.slow, (id) => { d.slow = id; r.paint(); }, 'Cada persona espera ese tiempo entre un mensaje y el siguiente. A quien gestiona los mensajes no le afecta.') }); return r; };
    const paintExtra = () => extra.replaceChildren(...(d.kind === 'text' ? [h('div', { class: 'opts-gap' }), optGroup(optSwitch({ label: 'Solo anuncios', sub: 'Solo escriben quienes gestionan los mensajes.', get: () => d.locked, set: (on) => { d.locked = on; } }), c && slowRow())]
      : d.kind === 'voice' && !c ? [h('div', { class: 'opts-gap' }), optGroup(optSwitch({ label: 'Estudiar juntos', sub: 'Añade un temporizador de estudio y descanso para todos.', get: () => d.studyMode, set: (on) => { d.studyMode = on; } }))] : []));
    const type = c ? h('div', { class: 'opt' }, h('span', { class: 'lb' }, 'Tipo'), h('span', { class: 'vl' }, kindOf(d.kind).label))
      : optRow({ label: 'Tipo', value: () => kindOf(d.kind).label, onClick: () => pickOne(root, 'Tipo de canal', KINDS, d.kind, (id) => { d.kind = id; type.paint(); paintExtra(); }, 'No se puede cambiar después.') });
    const category = categories.length > 0 && optRow({ label: 'Categoría', value: () => categories.find((x) => x.id === d.categoryId)?.name ?? 'Ninguna', onClick: () => pickOne(root, 'Categoría', [{ id: null, label: 'Ninguna' }, ...categories.map((x) => ({ id: x.id, label: x.name }))], d.categoryId, (id) => { d.categoryId = id; category.paint(); }) });
    paintExtra();
    const body = () => ({ name: name.input.value.trim(), categoryId: d.categoryId, ...(d.kind === 'text' ? { locked: d.locked, ...(c ? { slow: d.slow } : {}) } : {}), ...(c ? {} : { kind: d.kind, studyMode: d.studyMode }) });
    const close = form(c ? 'Editar canal' : 'Nuevo canal', c ? 'Listo' : 'Crear', name.input, () => (c ? api('PATCH', `${base}/channels/${c.id}`, body()) : api('POST', `${base}/channels`, body())), c ? 'Canal actualizado' : 'Canal creado',
      optGroup(...[name.row, type, category].filter(Boolean)), extra,
      c && orderRows(() => inCategory(c), c.id, `${base}/channels/${c.id}`),
      c && channels.length > 1 && removeRow('Borrar canal', () => confirmSheet(root, { title: `¿Borrar #${c.name}?`, text: 'Sus mensajes se borran para siempre.', action: 'Borrar canal', onYes: async () => { saved(await api('DELETE', `${base}/channels/${c.id}`), 'Canal borrado'); close(); } })));
    if (!c) setTimeout(() => name.input.focus(), 60);
  }

  function categoryForm(c) {
    const name = nameField(c?.name ?? '', 'Por ejemplo, Viajes');
    const close = form(c ? 'Editar categoría' : 'Nueva categoría', c ? 'Listo' : 'Crear', name.input, () => (c ? api('PATCH', `${base}/categories/${c.id}`, { name: name.input.value.trim() }) : api('POST', `${base}/categories`, { name: name.input.value.trim() })), c ? 'Categoría actualizada' : 'Categoría creada',
      optGroup(name.row),
      c && orderRows(() => state().categories, c.id, `${base}/categories/${c.id}`),
      c && removeRow('Borrar categoría', () => confirmSheet(root, { title: `¿Borrar «${c.name}»?`, text: 'Sus canales no se borran: se quedan sin categoría.', action: 'Borrar categoría', onYes: async () => { saved(await api('DELETE', `${base}/categories/${c.id}`), 'Categoría borrada'); close(); } })));
    if (!c) setTimeout(() => name.input.focus(), 60);
  }
  paint();
}
