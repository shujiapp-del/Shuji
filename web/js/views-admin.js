// Panel de administración: solo lo ve quien administra la app entera (store.me.isAdmin).
// Cada pestaña es una lista; tocar una fila abre su ficha, con todo lo que se puede hacer ahí.
import { api } from './core.js';
import { avatar, emptyArt, h, icon, shortTime, toast } from './dom.js';
import { optGroup, optRow, optSwitch, pageHead, pageSheet } from './options.js';
import { confirmSheet, openSheet } from './sheet.js';

const compact = new Intl.NumberFormat('es', { notation: 'compact', maximumFractionDigits: 1 });
const num = (n) => (n >= 1000 ? compact.format(n) : String(n));
// Mismos 3 umbrales que REACH_TIERS en server/app.ts.
const REACH_TIER_NAMES = ['Cobre', 'Plata', 'Oro'];
const REACH_FROM = 100;

const REASON_LABELS = {
  spam: 'Spam o publicidad',
  acoso: 'Acoso o insultos',
  contenido: 'Contenido que no debería estar',
  derechos_autor: 'Dice que es suyo y lo publicaron sin permiso',
  suplantacion: 'Se hace pasar por otra persona',
  menor: 'Parece una persona menor de edad',
  otro: 'Otro motivo',
};

const reasonText = (r) => REASON_LABELS[r.reason] ?? r.reason;
const KINDS = {
  account: { label: 'La cuenta' },
  message: { label: 'Un mensaje', remove: 'Eliminar el mensaje' },
  post: { label: 'Una publicación', remove: 'Eliminar la publicación' },
  comment: { label: 'Un comentario', remove: 'Eliminar el comentario' },
  group: { label: 'El grupo', remove: 'Eliminar el grupo' },
  story: { label: 'Una historia', remove: 'Eliminar la historia' },
  sticker: { label: 'Un sticker', remove: 'Ocultar el sticker' },
};
const STATUS = { open: 'Pendiente', resolved: 'Resuelta', dismissed: 'Descartada' };

const empty = (art, title, text) => h('div', { class: 'empty' }, emptyArt(art), h('h2', null, title), text && h('p', null, text));
const danger = (ic, label, onClick) => h('button', { class: 'opt danger', type: 'button', onClick }, icon(ic, 24), h('span', { class: 'lb' }, label));
const plain = (ic, label, onClick) => h('button', { class: 'opt', type: 'button', onClick }, icon(ic, 24), h('span', { class: 'lb' }, label));
const fact = (label, value) => h('div', { class: 'opt' }, h('span', { class: 'lb' }, label), h('span', { class: 'vl' }, value));
const personRow = (u, sub, end, onClick) => h('button', { class: 'row adm-row', type: 'button', onClick },
  avatar(u, { size: 48 }), h('div', { class: 'body' }, h('div', { class: 'name' }, u.name), h('div', { class: 'sub' }, sub)), end && h('span', { class: 'adm-end' }, end));
/** Pide los datos y pinta; si falla, lo dice en el mismo sitio y deja reintentar. */
async function fill(box, load) {
  try { box.replaceChildren(...[await load()].flat()); } catch (err) {
    box.replaceChildren(h('div', { class: 'empty' }, emptyArt('info'), h('h2', null, 'No se pudo cargar'), h('p', null, err.message), h('button', { class: 'btn', type: 'button', onClick: () => fill(box, load) }, 'Reintentar')));
  }
}

// ---------- denuncias ----------
/** La ficha de una denuncia: la prueba guardada, lo que se sabe de la cuenta y las decisiones. */
function openReportSheet(root, r, onDone) {
  const isGroup = r.kind === 'group';
  const kind = KINDS[r.targetKind] ?? KINDS.account;
  const act = async (action, extra) => {
    try {
      await api('POST', `/api/admin/reports/${r.kind}/${r.id}/resolve`, { action, ...extra });
      toast(action === 'resolved' ? 'Denuncia resuelta' : 'Denuncia descartada');
      close();
      onDone();
    } catch (err) { toast(err.message, true); }
  };
  // Un sticker no se borra: se oculta, y quien ya lo tiene lo sigue viendo donde esté.
  const remove = () => confirmSheet(root, {
    title: r.targetKind === 'sticker' ? '¿Ocultar este sticker?' : `¿${kind.remove}?`,
    text: r.targetKind === 'sticker' ? 'Deja de poder usarse o guardarse. La denuncia queda resuelta.' : 'Se borra para siempre, para todo el mundo. La denuncia queda resuelta.',
    action: r.targetKind === 'sticker' ? 'Ocultar' : 'Eliminar',
    onYes: () => act('resolved', { removeContent: true }),
  });
  const setSuspended = async (on) => {
    try {
      await api('POST', `/api/admin/users/${encodeURIComponent(r.target)}/suspend`, { on, reason: r.reason });
      toast(on ? 'Cuenta suspendida' : 'Cuenta reactivada');
      close();
      onDone();
    } catch (err) { toast(err.message, true); }
  };
  const suspend = () => (r.targetSuspended ? setSuspended(false) : confirmSheet(root, {
    title: `¿Suspender a @${r.target}?`,
    text: 'No podrá hacer nada en la app desde este momento. Puedes reactivarla cuando quieras.',
    action: 'Suspender', onYes: () => setSuspended(true),
  }));
  const evidence = [
    r.messageBody && h('blockquote', { class: 'adm-quote' }, r.messageBody),
    r.hasEvidenceImage && h('img', { class: 'adm-evidence', src: `/api/admin/reports/${r.id}/evidence-image`, alt: 'Lo denunciado, tal como estaba en ese momento', loading: 'lazy' }),
  ].filter(Boolean);
  const canRemove = kind.remove && r.contentExists;
  const canSuspend = !isGroup && r.target !== '(cuenta borrada)';
  const close = openSheet(root, 'Denuncia', h('div', { class: 'opts-menu adm-sheet' }, ...[
    h('div', { class: 'adm-who' }, !isGroup && avatar({ username: r.target, name: r.targetName ?? r.target, photo: r.targetPhoto }, { size: 48 }),
      h('div', null, h('b', null, isGroup ? r.target : r.targetName ?? r.target), h('span', null, reasonText(r)))),
    ...evidence,
    r.detail && h('p', { class: 'adm-detail' }, r.detail),
    optGroup(...[
      fact('Qué se denuncia', kind.label),
      fact('Denunció', `@${r.reporter}`),
      fact('Cuándo', new Date(r.createdAt).toLocaleString('es-ES', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })),
      fact('Otras denuncias', r.targetReportCount || 'Ninguna'),
      r.targetSuspended && fact('Cuenta', 'Suspendida'),
      r.contentLink && (r.contentExists ? optRow({ label: 'Ver cómo está ahora', href: r.contentLink, target: '_blank' }) : fact('Contenido', 'Ya no existe')),
    ].filter(Boolean)),
    r.status === 'open' && optGroup(plain('check', 'Marcar como resuelta', () => act('resolved')), plain('close', 'Descartar', () => act('dismissed'))),
    (canRemove || canSuspend) && optGroup(...[
      canRemove && danger(r.targetKind === 'sticker' ? 'eye-off' : 'trash', kind.remove, remove),
      canSuspend && (r.targetSuspended ? plain('shield', 'Reactivar la cuenta', suspend) : danger('shield', 'Suspender la cuenta', suspend)),
    ].filter(Boolean)),
  ].filter(Boolean)));
}

function reportsSection(root, status) {
  const list = h('div', { class: 'list adm-list' });
  const load = () => fill(list, async () => {
    const { reports } = await api('GET', `/api/admin/reports?status=${status}`);
    if (!reports.length) return empty('shield', status === 'open' ? 'Sin denuncias pendientes' : 'No hay denuncias', 'Todo tranquilo por ahora.');
    return reports.map((r) => h('button', { class: 'row adm-row', type: 'button', onClick: () => openReportSheet(root, r, load) },
      r.kind === 'group' ? h('span', { class: 'adm-ic' }, icon('group', 24)) : avatar({ username: r.target, name: r.targetName ?? r.target, photo: r.targetPhoto }, { size: 48 }),
      h('div', { class: 'body' }, h('div', { class: 'name' }, r.kind === 'group' ? r.target : r.targetName ?? r.target), h('div', { class: 'sub' }, reasonText(r))),
      h('span', { class: 'adm-end' }, h('time', null, shortTime(r.createdAt)), status !== 'open' && h('small', null, STATUS[r.status]))));
  });
  load();
  return list;
}

// ---------- sellos ----------
const SEALS = [
  { key: 'official', path: 'officials', label: 'Cuenta oficial', short: 'Oficial', sub: 'Dorado. Cuentas del equipo.' },
  { key: 'verified', path: 'verified', label: 'Verificada', short: 'Verificada', sub: 'Verde azulado. Esa persona es quien dice ser.' },
  { key: 'notable', path: 'notable', label: 'Destacada', short: 'Destacada', sub: 'Azul. Personas reconocidas; no se ve si ya es oficial.' },
];

/** La ficha de una cuenta: sus tres sellos y la insignia de alcance, que se gana sola pero se puede impedir. */
async function openAccount(root, username, onChange) {
  try {
    const { user } = await api('GET', `/api/admin/lookup/${encodeURIComponent(username)}`);
    const toggle = (path, key, body) => async (on) => {
      try { await api('POST', `/api/admin/${path}/${encodeURIComponent(user.username)}`, body(on)); user[key] = on; onChange(); } catch (err) { toast(err.message, true); }
    };
    openSheet(root, 'Sellos', h('div', { class: 'opts-menu adm-sheet' },
      h('div', { class: 'adm-who' }, avatar(user, { size: 48 }), h('div', null, h('b', null, user.name), h('span', null, `@${user.username}`))),
      optGroup(...SEALS.map((d) => optSwitch({ label: d.label, sub: d.sub, get: () => !!user[d.key], set: toggle(d.path, d.key, (on) => ({ on })) }))),
      optGroup(optSwitch({ label: 'Impedir la insignia de alcance', sub: 'Sigue sumando seguidores, pero no se le da la insignia.', get: () => !!user.reachBlocked, set: toggle('reach', 'reachBlocked', (on) => ({ blocked: on })) }))));
  } catch (err) { toast(err.message, true); }
}

function sealsSection(root) {
  const input = h('input', { type: 'search', placeholder: 'Nombre de usuario', maxlength: '21', autocomplete: 'off', autocapitalize: 'none', enterkeyhint: 'search', 'aria-label': 'Buscar una cuenta por su nombre de usuario' });
  const sealed = h('div', { class: 'list adm-list' });
  const reach = h('div', { class: 'list adm-list' });
  const open = (username) => openAccount(root, username, load);
  input.addEventListener('keydown', (e) => {
    const name = input.value.trim().replace(/^@/, '');
    if (e.key === 'Enter' && !e.isComposing && name) { e.preventDefault(); input.blur(); open(name); }
  });
  function load() {
    fill(sealed, async () => {
      const lists = await Promise.all(SEALS.map((d) => api('GET', `/api/admin/${d.path}`)));
      const byUser = new Map();
      SEALS.forEach((d, i) => { for (const u of lists[i][d.path]) byUser.set(u.username, { ...byUser.get(u.username), ...u, [d.key]: true }); });
      const all = [...byUser.values()].sort((a, b) => a.name.localeCompare(b.name));
      if (!all.length) return h('p', { class: 'hint adm-none' }, 'Todavía nadie tiene un sello. Busca una cuenta para darle uno.');
      return all.map((u) => personRow(u, `@${u.username}`, SEALS.filter((d) => u[d.key]).map((d) => d.short).join(', '), () => open(u.username)));
    });
    fill(reach, async () => {
      const { accounts } = await api('GET', '/api/admin/reach');
      if (!accounts.length) return h('p', { class: 'hint adm-none' }, `Se gana sola a partir de ${REACH_FROM} seguidores. Nadie ha llegado todavía.`);
      return accounts.map((u) => personRow(u, `${num(u.followerCount)} seguidores`, u.reachBlocked ? 'Impedida' : REACH_TIER_NAMES[u.reachTier - 1] ?? '', () => open(u.username)));
    });
  }
  load();
  return h('div', null, h('div', { class: 'adm-search' }, h('div', { class: 'search-field' }, icon('search', 18), input)),
    h('h2', { class: 'opts-title adm-title' }, 'Con sello'), sealed,
    h('h2', { class: 'opts-title adm-title' }, 'Con insignia de alcance'), reach);
}

// ---------- avisos de la cuenta oficial: se ven en «Información», junto a Inicio ----------
function openNoticeForm(root, onDone) {
  const field = (label, el) => h('label', { class: 'opt field' }, h('span', { class: 'lb' }, label), el);
  const title = h('input', { maxlength: '80', placeholder: 'Novedad de la semana', autocomplete: 'off' });
  const text = h('textarea', { maxlength: '500', rows: '5', placeholder: 'Qué quieres contar' });
  const link = h('input', { type: 'url', placeholder: 'Opcional', autocomplete: 'off', autocapitalize: 'none' });
  const error = h('p', { class: 'error', role: 'alert', style: { margin: '12px 16px 0' } });
  const send = h('button', { class: 'txt-btn go', type: 'button', disabled: true, onClick: async () => {
    send.disabled = true;
    error.textContent = '';
    try {
      await api('POST', '/api/admin/notices', { title: title.value.trim(), body: text.value.trim(), link: link.value.trim() });
      toast('Aviso publicado');
      close();
      onDone();
    } catch (err) { error.textContent = err.message; check(); }
  } }, 'Publicar');
  const check = () => { send.disabled = !title.value.trim() || !text.value.trim(); };
  title.addEventListener('input', check);
  text.addEventListener('input', check);
  const close = pageSheet(root, 'Nuevo aviso', send, h('div', { class: 'opts-page adm-form' }, h('div', { class: 'opts-gap' }), optGroup(field('Título', title), field('Texto', text), field('Enlace', link)), error));
  setTimeout(() => title.focus(), 60);
}

function openNotice(root, n, onDone) {
  const run = async (method, body, done) => {
    try { await api(method, `/api/admin/notices/${n.id}`, body); toast(done); close(); onDone(); } catch (err) { toast(err.message, true); }
  };
  const close = openSheet(root, 'Aviso', h('div', { class: 'opts-menu adm-sheet' },
    h('div', { class: 'adm-notice' }, h('b', null, n.title), h('p', null, n.body)),
    optGroup(...[
      n.link && optRow({ ic: 'link', label: 'Abrir el enlace', href: n.link, target: '_blank' }),
      plain('pin', n.pinned ? 'Dejar de fijar' : 'Fijar arriba', () => run('PATCH', { pinned: !n.pinned }, n.pinned ? 'Ya no está fijado' : 'Aviso fijado')),
      danger('trash', 'Borrar', () => confirmSheet(root, { title: '¿Borrar este aviso?', text: 'Deja de verse en Información.', action: 'Borrar', onYes: () => run('DELETE', undefined, 'Aviso borrado') })),
    ].filter(Boolean))));
}

function noticesSection(root) {
  const list = h('div', { class: 'list adm-list' });
  const load = () => fill(list, async () => {
    const { notices } = await api('GET', '/api/admin/notices');
    if (!notices.length) return empty('info', 'Todavía no hay avisos', 'Lo que publiques aquí lo ve todo el mundo en Información.');
    return notices.map((n) => h('button', { class: 'row adm-row', type: 'button', onClick: () => openNotice(root, n, load) },
      h('span', { class: 'adm-ic' }, icon(n.pinned ? 'pin' : 'info', 24)), h('div', { class: 'body' }, h('div', { class: 'name' }, n.title), h('div', { class: 'sub' }, n.body)), h('time', { class: 'adm-end' }, shortTime(n.at))));
  });
  load();
  return h('div', null, h('div', { class: 'adm-new' }, optGroup(optRow({ ic: 'plus', label: 'Nuevo aviso', onClick: () => openNoticeForm(root, load) }))), list);
}

const TABS = [
  ['open', 'Pendientes', (root) => reportsSection(root, 'open')],
  ['all', 'Todas', (root) => reportsSection(root, 'all')],
  ['seals', 'Sellos', sealsSection],
  ['notices', 'Avisos', noticesSection],
];

export function adminReportsView(root) {
  const tabs = h('div', { class: 'feed-tabs adm-tabs', role: 'tablist', 'aria-label': 'Sección' });
  const body = h('div', { class: 'adm' });
  const show = (id) => {
    tabs.replaceChildren(...TABS.map(([key, label]) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(key === id), onClick: () => show(key) }, label)));
    body.replaceChildren(TABS.find(([key]) => key === id)[2](root));
  };
  root.append(pageHead('Administración', '#/perfil/ajustes'), h('div', { class: 'feed-tabbar' }, tabs), body);
  show('open');
}
