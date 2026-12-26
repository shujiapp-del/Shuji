// Panel de administración: solo lo ve quien administra la app entera (store.me.isAdmin).
import { api } from './core.js';
import { h, icon, toast } from './dom.js';
import { confirmSheet } from './sheet.js';

// Mismo formato compacto ya usado en el perfil (views-feed.js) para "1 mil"/"10 mil" — duplicado
// aquí para no importar entre módulos de vista que no se importan entre sí.
const compact = new Intl.NumberFormat('es', { notation: 'compact', maximumFractionDigits: 1 });
const num = (n) => (n >= 1000 ? compact.format(n) : String(n));
// Mismos 3 umbrales que REACH_TIERS en server/app.ts (duplicado aquí por el mismo motivo que arriba).
const REACH_TIER_NAMES = [
  { min: 100, label: 'Nivel 1 (cobre)' },
  { min: 1000, label: 'Nivel 2 (plata)' },
  { min: 10000, label: 'Nivel 3 (oro)' },
];

const REASON_LABELS = {
  spam: 'Spam o publicidad',
  acoso: 'Acoso o insultos',
  contenido: 'Contenido que no debería estar',
  derechos_autor: 'Dice que es suyo y lo publicaron sin permiso',
  suplantacion: 'Se hace pasar por otra persona',
  menor: 'Parece una persona menor de edad',
  otro: 'Otro motivo',
};

function reasonText(r) {
  return REASON_LABELS[r.reason] ?? r.reason;
}

const TARGET_KIND_LABELS = { account: 'La cuenta', message: 'Un mensaje', post: 'Una publicación', comment: 'Un comentario', group: 'El grupo', story: 'Una historia', sticker: 'Un sticker' };

// 21-dic, ampliación pedida directamente ("tienen que haber pruebas y cosas... se tiene que ver a
// fondo y resolver a fondo"): cada tarjeta ahora muestra la prueba real (la foto guardada en el
// momento de denunciar, si la hay), un enlace para ver el contenido tal cual está ahora (si sigue
// existiendo), cuántas denuncias más tiene encima esa misma cuenta, y deja actuar de verdad desde
// aquí mismo: borrar el contenido y suspender la cuenta, no solo marcar la denuncia como vista.
function reportCard(r, onResolved, root) {
  const row = h('div', { class: 'admin-report' });
  const act = async (action, extra) => {
    try {
      await api('POST', `/api/admin/reports/${r.kind}/${r.id}/resolve`, { action, ...extra });
      toast(action === 'resolved' ? 'Marcada como resuelta' : 'Descartada');
      onResolved();
    } catch (err) {
      toast(err.message, true);
    }
  };
  // Un sticker no se borra: se oculta (igual que cuando se acumulan denuncias solo, sin que
  // nadie de administración intervenga) — quien ya lo tiene guardado o lo mandó en un chat lo
  // sigue viendo donde esté, solo deja de poder usarse o guardarse de nuevo.
  const removeContent = () => confirmSheet(root, {
    title: r.targetKind === 'group' ? '¿Eliminar el grupo entero?' : r.targetKind === 'sticker' ? '¿Ocultar este sticker?' : `¿Eliminar ${TARGET_KIND_LABELS[r.targetKind]?.toLowerCase() ?? 'el contenido'}?`,
    text: r.targetKind === 'sticker' ? 'Deja de poder usarse o guardarse. La denuncia se marca como resuelta.' : 'Se borra para siempre, para toda la gente que lo vería. La denuncia se marca como resuelta.',
    action: r.targetKind === 'sticker' ? 'Ocultar y resolver' : 'Eliminar y resolver',
    onYes: () => act('resolved', { removeContent: true }),
  });
  const doSuspend = async () => {
    try {
      await api('POST', `/api/admin/users/${encodeURIComponent(r.target)}/suspend`, { on: !r.targetSuspended, reason: r.reason });
      toast(r.targetSuspended ? 'Cuenta reactivada' : 'Cuenta suspendida');
      onResolved();
    } catch (err) {
      toast(err.message, true);
    }
  };
  // Reactivar es deshacer una restricción (de bajo riesgo, sin confirmación, igual que antes), pero
  // suspender bloquea la cuenta al instante — mismo nivel de impacto que "Eliminar contenido", que sí
  // pide confirmación con confirmSheet. Encontrado en la auditoría del 25-dic: era la única acción
  // destructiva del panel de administración sin su confirmSheet, a diferencia de borrar publicación/
  // comentario/canal/categoría/insignia/expulsar, que sí la tienen.
  const suspend = () => r.targetSuspended
    ? doSuspend()
    : confirmSheet(root, {
        title: `¿Suspender a @${r.target}?`,
        text: 'Bloquea cualquier acción suya al instante. Puedes reactivarla después, desde aquí mismo.',
        action: 'Suspender cuenta',
        onYes: doSuspend,
      });
  row.append(
    h('div', { class: 'admin-report-top' },
      h('span', { class: `chip ${r.kind === 'group' ? 'alt' : ''}` }, icon(r.kind === 'group' ? 'group' : 'flag', 14), r.kind === 'group' ? 'Grupo' : 'Persona'),
      h('span', { class: 'sub' }, new Date(r.createdAt).toLocaleString('es-ES', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })),
      r.status !== 'open' && h('span', { class: `chip ${r.status === 'resolved' ? 'ok' : 'off'}` }, r.status === 'resolved' ? 'Resuelta' : 'Descartada'),
    ),
    h('p', { class: 'admin-report-who' }, h('b', null, `@${r.reporter}`), ' denunció a ', h('b', null, r.kind === 'group' ? r.target : `@${r.target}`), r.targetKind !== 'account' && r.targetKind !== 'group' && h('span', { class: 'sub' }, ` · ${TARGET_KIND_LABELS[r.targetKind] ?? r.targetKind}`)),
    (r.targetReportCount > 0 || r.targetSuspended) && h('p', { class: 'hint' },
      r.targetSuspended && h('b', null, 'Cuenta ya suspendida. '),
      r.targetReportCount > 0 && `Tiene ${r.targetReportCount} denuncia${r.targetReportCount === 1 ? '' : 's'} más encima.`,
    ),
    h('p', { class: 'admin-report-reason' }, reasonText(r)),
    r.detail && h('p', { class: 'hint' }, r.detail),
    r.messageBody && h('p', { class: 'admin-report-msg' }, '«', r.messageBody, '»'),
    r.hasEvidenceImage && h('img', { class: 'admin-report-evidence', src: `/api/admin/reports/${r.id}/evidence-image`, alt: 'Foto denunciada, tal como estaba al denunciarla', loading: 'lazy' }),
    r.contentLink && h('a', { class: 'sub', href: r.contentLink, target: '_blank', rel: 'noopener' }, r.contentExists ? 'Ver tal como está ahora →' : 'Ya no existe (se borró)'),
    r.status === 'open' && h('div', { class: 'actions two' },
      h('button', { class: 'btn line', type: 'button', onClick: () => act('dismissed') }, icon('close', 16), 'Descartar'),
      h('button', { class: 'btn primary', type: 'button', onClick: () => act('resolved') }, icon('check', 16), 'Resolver'),
    ),
    (r.targetKind === 'post' || r.targetKind === 'comment' || r.targetKind === 'group' || r.targetKind === 'message' || r.targetKind === 'story' || r.targetKind === 'sticker') && r.contentExists &&
      h('button', { class: 'btn line danger', type: 'button', onClick: removeContent, style: { 'margin-top': '8px' } }, icon(r.targetKind === 'sticker' ? 'eye-off' : 'trash', 16), r.targetKind === 'group' ? 'Eliminar el grupo' : r.targetKind === 'sticker' ? 'Ocultar sticker' : 'Eliminar contenido'),
    r.kind === 'user' && r.target !== '(cuenta borrada)' &&
      h('button', { class: `btn line${r.targetSuspended ? '' : ' danger'}`, type: 'button', onClick: suspend, style: { 'margin-top': '8px' } }, icon('shield', 16), r.targetSuspended ? 'Reactivar cuenta' : 'Suspender cuenta'),
  );
  return row;
}

// ---------- Sellos: un solo buscador para los 3 sellos de una cuenta (antes eran 3 pestañas y 3
// buscadores separados — Oficiales/Verificados/Destacados — que hacían lo mismo tres veces y
// confundían más de lo que ayudaban, "doble verificado" sin entender por qué había dos sellos
// distintos a la vez. Ahora es un solo campo, como el de registrarse: se busca la cuenta por
// usuario y se activan/desactivan sus 3 sellos ahí mismo, con interruptores). ----------
const SEAL_DEFS = [
  { key: 'official', path: 'officials', label: 'Cuenta oficial', short: 'Oficial', hint: 'Dorado — cuentas del equipo o curadas.' },
  { key: 'verified', path: 'verified', label: 'Verificada', short: 'Verificada', hint: 'Verde-azulado — confirma que esa persona es quien dice ser.' },
  { key: 'notable', path: 'notable', label: 'Destacada', short: 'Destacada', hint: 'Azul — personas reconocidas (no se ve si la cuenta ya es oficial).' },
];

function sealSwitch(def, user, onToggle) {
  const btn = h('button', { class: 'switch', type: 'button', role: 'switch', 'aria-checked': String(!!user[def.key]) }, h('i'));
  btn.onclick = async () => {
    const next = !(btn.getAttribute('aria-checked') === 'true');
    btn.setAttribute('aria-checked', String(next));
    btn.disabled = true;
    try {
      await api('POST', `/api/admin/${def.path}/${encodeURIComponent(user.username)}`, { on: next });
      user[def.key] = next;
      toast(`${def.short}: ${next ? 'añadido' : 'quitado'}`);
      onToggle();
    } catch (e) {
      btn.setAttribute('aria-checked', String(!next));
      toast(e.message, true);
    } finally {
      btn.disabled = false;
    }
  };
  return h('div', { class: 'setting' }, h('div', { class: 'body' }, h('div', { class: 'name' }, def.label), h('div', { class: 'sub wrap' }, def.hint)), btn);
}

// 24-dic: la insignia de alcance (por seguidores) no se "da" como los 3 sellos de arriba — se gana
// sola. Este interruptor hace lo contrario: BLOQUEARLA para una cuenta en concreto (seguidores
// comprados, spam, cuenta de prueba), pedido directo tras construirla ("ay que saber a quien se
// les dan, no a cualquiera"). Mismo componente `.setting`, pero con su propia ruta/cuerpo (no
// encaja en el `SEAL_DEFS` genérico porque ahí "on" significa "tiene el sello"; aquí "on" significa
// "se le impide tenerlo").
function reachBlockSwitch(user, onToggle) {
  const btn = h('button', { class: 'switch', type: 'button', role: 'switch', 'aria-checked': String(!!user.reachBlocked) }, h('i'));
  btn.onclick = async () => {
    const next = !(btn.getAttribute('aria-checked') === 'true');
    btn.setAttribute('aria-checked', String(next));
    btn.disabled = true;
    try {
      await api('POST', `/api/admin/reach/${encodeURIComponent(user.username)}`, { blocked: next });
      user.reachBlocked = next;
      toast(next ? 'Insignia de alcance bloqueada para esta cuenta' : 'Insignia de alcance permitida de nuevo');
      onToggle();
    } catch (e) {
      btn.setAttribute('aria-checked', String(!next));
      toast(e.message, true);
    } finally {
      btn.disabled = false;
    }
  };
  return h('div', { class: 'setting' }, h('div', { class: 'body' }, h('div', { class: 'name' }, 'Bloquear insignia de alcance'), h('div', { class: 'sub wrap' }, 'Esta cuenta sigue sumando seguidores, pero nunca se le da la insignia automática (cobre/plata/oro) aunque llegue al umbral.')), btn);
}

function sealCard(user, onChanged) {
  return h('div', { class: 'admin-seal-card' },
    h('div', { class: 'row' }, h('div', { class: 'body' }, h('div', { class: 'name' }, user.name), h('div', { class: 'sub' }, `@${user.username}`))),
    ...SEAL_DEFS.map((def) => sealSwitch(def, user, onChanged)),
    reachBlockSwitch(user, onChanged),
  );
}

function sealsSection() {
  const wrap = h('div');
  // 24-dic: el campo no tenía la clase "input" (se quedaba con el tamaño por defecto del
  // navegador, fijo y sin encoger) — a 320px el botón "Buscar" quedaba parcialmente fuera de
  // la pantalla sin que se notara (overflow-x: hidden lo escondía), y al enfocarlo con un clic
  // el propio navegador desplazaba toda la vista en horizontal para mostrarlo entero, dejando
  // el resto de la pantalla (cabecera incluida) cortado por la izquierda. Arreglado usando la
  // fila "campo + botón" ya existente (".inline-add"), igual que al añadir una categoría de
  // canal en un grupo: el campo encoge de verdad, el botón no.
  const input = h('input', { class: 'input', type: 'text', placeholder: 'Usuario a buscar (sin @)', maxlength: '20' });
  const searchBtn = h('button', { class: 'btn primary', type: 'button' }, 'Buscar');
  const err = h('p', { class: 'hint err', style: { padding: '0 16px' } });
  const card = h('div');
  const list = h('div', { class: 'list' });
  const reachList = h('div', { class: 'list' });

  async function loadList() {
    list.replaceChildren(h('div', { class: 'empty' }, h('p', null, 'Cargando…')));
    try {
      const [{ officials }, { verified }, { notable }] = await Promise.all([
        api('GET', '/api/admin/officials'),
        api('GET', '/api/admin/verified'),
        api('GET', '/api/admin/notable'),
      ]);
      const byUser = new Map();
      const mark = (rows, key) => { for (const u of rows) byUser.set(u.username, { ...byUser.get(u.username), ...u, [key]: true }); };
      mark(officials, 'official');
      mark(verified, 'verified');
      mark(notable, 'notable');
      const all = [...byUser.values()].sort((a, b) => a.username.localeCompare(b.username));
      if (!all.length) {
        list.replaceChildren(h('div', { class: 'empty' }, icon('shield', 36), h('h2', null, 'Ningún sello dado todavía'), h('p', null, 'Busca a alguien arriba para darle uno.')));
        return;
      }
      list.replaceChildren(...all.map((u) => {
        const row = h('div', { class: 'row', style: { cursor: 'pointer' } },
          h('div', { class: 'body' }, h('div', { class: 'name' }, u.name), h('div', { class: 'sub' }, `@${u.username}`)),
          h('div', { class: 'chips' }, ...SEAL_DEFS.filter((def) => u[def.key]).map((def) => h('span', { class: 'chip' }, def.short))),
        );
        // Se re-busca de verdad (en vez de reusar este objeto parcial, que no trae reachBlocked):
        // así el interruptor nuevo de "bloquear insignia de alcance" siempre parte del estado real.
        row.onclick = () => { input.value = u.username; search(); };
        return row;
      }));
    } catch (e) {
      list.replaceChildren(h('div', { class: 'empty' }, h('h2', null, 'No se pudo cargar'), h('p', null, e.message)));
    }
  }

  async function loadReachList() {
    reachList.replaceChildren(h('div', { class: 'empty' }, h('p', null, 'Cargando…')));
    try {
      const { accounts } = await api('GET', '/api/admin/reach');
      if (!accounts.length) {
        reachList.replaceChildren(h('div', { class: 'empty' }, icon('shield', 36), h('h2', null, 'Nadie ha llegado todavía'), h('p', null, `A partir de ${REACH_TIER_NAMES[0].min} seguidores aparecerán aquí.`)));
        return;
      }
      reachList.replaceChildren(...accounts.map((u) => {
        const tierName = REACH_TIER_NAMES[u.reachTier - 1]?.label ?? '';
        const row = h('div', { class: 'row', style: { cursor: 'pointer' } },
          h('div', { class: 'body' }, h('div', { class: 'name' }, u.name), h('div', { class: 'sub' }, `@${u.username} · ${num(u.followerCount)} seguidores`)),
          h('div', { class: 'chips' }, h('span', { class: 'chip' }, u.reachBlocked ? 'Bloqueada' : tierName)),
        );
        row.onclick = () => { input.value = u.username; search(); };
        return row;
      }));
    } catch (e) {
      reachList.replaceChildren(h('div', { class: 'empty' }, h('h2', null, 'No se pudo cargar'), h('p', null, e.message)));
    }
  }

  const refreshAll = () => { loadList(); loadReachList(); };

  async function search() {
    const uname = input.value.trim().replace(/^@/, '');
    if (!uname) return;
    err.textContent = '';
    searchBtn.disabled = true;
    try {
      const { user } = await api('GET', `/api/admin/lookup/${encodeURIComponent(uname)}`);
      card.replaceChildren(sealCard(user, refreshAll));
    } catch (e) {
      card.replaceChildren();
      err.textContent = e.message;
    } finally {
      searchBtn.disabled = false;
    }
  }
  searchBtn.onclick = search;
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); search(); } });

  wrap.append(
    h('p', { class: 'hint', style: { padding: '0 16px 4px' } }, 'Un solo lugar para los 3 sellos de cualquier cuenta: oficial (dorado), verificada (verde-azulado) y destacada (azul), más el control de la insignia de alcance automática. Busca por usuario, igual que al registrarte, y actívalos o desactívalos con el interruptor — sin entrar a varios sitios distintos.'),
    h('div', { class: 'inline-add', style: { padding: '0 16px' } }, input, searchBtn),
    err,
    card,
    h('h3', { class: 'admin-seal-list-title' }, 'Cuentas con algún sello'),
    list,
    h('h3', { class: 'admin-seal-list-title' }, 'Cuentas con insignia de alcance (automática, por seguidores)'),
    h('p', { class: 'hint', style: { padding: '0 16px 4px' } }, 'Se gana sola al pasar cada umbral — aquí solo se ve quién la tiene y, si hace falta, se le puede impedir a una cuenta en concreto.'),
    reachList,
  );
  loadList();
  loadReachList();
  return wrap;
}

// ---------- parte informativa: avisos de la cuenta oficial (la administración los escribe a mano, por ahora) ----------
function noticeRow(n, onChanged) {
  const row = h('div', { class: 'admin-notice' });
  const pinBtn = h('button', { class: `btn line${n.pinned ? ' accent' : ''}`, type: 'button' }, n.pinned ? 'Fijado' : 'Fijar');
  const delBtn = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Borrar aviso' }, icon('trash', 16));
  pinBtn.onclick = async () => {
    try { await api('PATCH', `/api/admin/notices/${n.id}`, { pinned: !n.pinned }); onChanged(); } catch (e) { toast(e.message, true); }
  };
  delBtn.onclick = async () => {
    try { await api('DELETE', `/api/admin/notices/${n.id}`); toast('Aviso borrado'); onChanged(); } catch (e) { toast(e.message, true); }
  };
  row.append(
    h('div', { class: 'body' }, h('div', { class: 'name' }, n.title), h('div', { class: 'sub' }, n.body), n.link && h('div', { class: 'sub' }, n.link)),
    h('div', { class: 'actions two' }, pinBtn, delBtn),
  );
  return row;
}

function noticesSection() {
  const wrap = h('div');
  const list = h('div', { class: 'list' });
  // 24-dic: les faltaba la clase "input" (sin ella no cogen el estilo propio de la app —
  // borde, fondo y radio correctos — y dependen solo del estilo por defecto del navegador,
  // que por casualidad se parecía bastante en modo oscuro). Mismo descuido que el buscador de
  // Sellos, encontrado al revisar esa misma pantalla a fondo.
  const title = h('input', { class: 'input', type: 'text', placeholder: 'Título (ej. Novedad de la semana)', maxlength: '80' });
  const body = h('textarea', { class: 'input', placeholder: 'Qué quieres contar…', maxlength: '500', rows: '3' });
  const link = h('input', { class: 'input', type: 'text', placeholder: 'Enlace opcional (https://…)' });
  const addBtn = h('button', { class: 'btn primary', type: 'button' }, 'Publicar aviso');
  const err = h('p', { class: 'hint err', style: { padding: '0 16px' } });

  async function load() {
    list.replaceChildren(h('div', { class: 'empty' }, h('p', null, 'Cargando…')));
    try {
      const { notices } = await api('GET', '/api/admin/notices');
      if (!notices.length) {
        list.replaceChildren(h('div', { class: 'empty' }, icon('info', 36), h('h2', null, 'Todavía no hay avisos'), h('p', null, 'Escribe el primero arriba. Se verá en "Información", junto al inicio.')));
        return;
      }
      list.replaceChildren(...notices.map((n) => noticeRow(n, load)));
    } catch (e) {
      list.replaceChildren(h('div', { class: 'empty' }, h('h2', null, 'No se pudo cargar'), h('p', null, e.message)));
    }
  }

  addBtn.onclick = async () => {
    err.textContent = '';
    if (!title.value.trim() || !body.value.trim()) { err.textContent = 'Escribe un título y un texto.'; return; }
    addBtn.disabled = true;
    try {
      await api('POST', '/api/admin/notices', { title: title.value.trim(), body: body.value.trim(), link: link.value.trim() });
      title.value = ''; body.value = ''; link.value = '';
      toast('Aviso publicado');
      await load();
    } catch (e) {
      err.textContent = e.message;
    } finally {
      addBtn.disabled = false;
    }
  };

  wrap.append(
    h('p', { class: 'hint', style: { padding: '0 16px 4px' } }, 'Esto es lo que la gente ve en "Información" (junto a Inicio), como novedades de la cuenta oficial de Shuji. Se publica a mano, cuando quieras contar algo.'),
    h('div', { class: 'actions stacked' }, title, body, link, addBtn),
    err,
    list,
  );
  load();
  return wrap;
}

export async function adminReportsView(root) {
  root.append(h('header', { class: 'top has-back' }, h('a', { class: 'icon-btn', href: '#/perfil/ajustes', 'aria-label': 'Volver' }, icon('back')), h('h1', null, 'Administración')));
  const tabsEl = h('div', { class: 'feed-tabs', role: 'tablist', 'aria-label': 'Qué sección ver' });
  const body = h('div');
  let tab = 'open';

  async function loadReports() {
    const list = h('div', { class: 'list admin-reports' });
    body.replaceChildren(list);
    list.replaceChildren(h('div', { class: 'empty' }, h('p', null, 'Cargando…')));
    try {
      const { reports } = await api('GET', `/api/admin/reports?status=${tab === 'open' ? 'open' : 'all'}`);
      if (!reports.length) {
        list.replaceChildren(h('div', { class: 'empty' }, icon('shield', 40), h('h2', null, tab === 'open' ? 'Sin denuncias pendientes' : 'No hay denuncias'), h('p', null, 'Todo tranquilo por ahora.')));
        return;
      }
      list.replaceChildren(...reports.map((r) => reportCard(r, loadReports, root)));
    } catch (err) {
      list.replaceChildren(h('div', { class: 'empty' }, h('h2', null, 'No se pudo cargar'), h('p', null, err.message)));
    }
  }

  const paintTabs = () => tabsEl.replaceChildren(
    h('button', { type: 'button', role: 'tab', 'aria-selected': String(tab === 'open'), onClick: () => { tab = 'open'; paintTabs(); loadReports(); } }, 'Pendientes'),
    h('button', { type: 'button', role: 'tab', 'aria-selected': String(tab === 'all'), onClick: () => { tab = 'all'; paintTabs(); loadReports(); } }, 'Todas'),
    h('button', { type: 'button', role: 'tab', 'aria-selected': String(tab === 'seals'), onClick: () => { tab = 'seals'; paintTabs(); body.replaceChildren(sealsSection()); } }, 'Sellos'),
    h('button', { type: 'button', role: 'tab', 'aria-selected': String(tab === 'notices'), onClick: () => { tab = 'notices'; paintTabs(); body.replaceChildren(noticesSection()); } }, 'Información'),
  );
  paintTabs();
  root.append(h('div', { class: 'feed-tabbar' }, tabsEl), body);
  await loadReports();
}
