// Gestión de un grupo: personas, roles, insignias, tu color y las animaciones. Todo con las mismas filas y fichas.
// `ctx` lo da la pantalla del grupo: { root, base, data(), can(permiso), isOwner(), apply(respuesta) }.
import { api, refreshGroups, store, upload } from './core.js';
import { avatar, awardChip, h, hour, icon, shortTime, toast } from './dom.js';
import { groupJoinFx, groupLeaveFx } from './fx.js';
import { optGroup, optRow, optSwitch, pageSheet, pickOne } from './options.js';
import { confirmSheet, openSheet } from './sheet.js';

export const BADGE_COLORS = ['#4F5DF0', '#FF7A00', '#3DDC84', '#FF5C8A', '#4FD1FF', '#B07CFF', '#F5C451'];

const title = (text) => h('h2', { class: 'opts-title' }, text);
const line = (ic, label, onClick, danger = false) => h('button', { class: `opt${danger ? ' danger' : ''}`, type: 'button', onClick }, icon(ic, 24), h('span', { class: 'lb' }, label));
const nameField = (value, placeholder, maxlength) => {
  const input = h('input', { value, placeholder, maxlength: String(maxlength), autocomplete: 'off', 'aria-label': 'Nombre' });
  return { input, row: h('label', { class: 'opt field' }, h('span', { class: 'lb' }, 'Nombre'), input) };
};
/** Los siete colores en una fila; `get`/`set` guardan el elegido. */
function colorRow(get, set, label) {
  const row = h('div', { class: 'gm-colors', role: 'group', 'aria-label': label });
  row.paint = () => row.replaceChildren(...BADGE_COLORS.map((c, i) => h('button', { class: 'swatch', type: 'button', style: { '--c': c }, 'aria-label': `Color ${i + 1}`, 'aria-pressed': String(get() === c), onClick: () => { set(c); row.paint(); } })));
  row.paint();
  return row;
}
/** Formulario a pantalla completa con «Cancelar» y la acción arriba. `ready` dice si ya se puede enviar. */
function form(root, heading, action, ready, send, ...content) {
  const error = h('p', { class: 'error', role: 'alert', style: { margin: '12px 16px 0' } });
  const go = h('button', { class: 'txt-btn go', type: 'button', onClick: async () => {
    go.disabled = true;
    error.textContent = '';
    try { await send(); close(); } catch (err) { error.textContent = err.message; go.disabled = !ready(); }
  } }, action);
  const close = pageSheet(root, heading, go, h('div', { class: 'opts-page gm-form' }, ...content.filter(Boolean), error));
  close.check = () => { go.disabled = !ready(); };
  close.check();
  return close;
}

// ---------- una persona ----------
export function openPerson(ctx, username) {
  const { root, base } = ctx;
  const box = h('div', { class: 'opts-menu' });
  const person = () => ctx.data().members.find((x) => x.user.username === username);
  const run = async (method, path, body) => {
    try { ctx.apply(await api(method, `${base}${path}`, body)); } catch (err) { toast(err.message, true); }
  };
  const marked = (row, mark) => { row.querySelector('.tx').before(mark); return row; };
  const m = person();
  if (!m) return;
  const { roles, customBadges } = ctx.data();
  const close = openSheet(root, 'Gestionar', box);
  box.append(...[
    h('div', { class: 'adm-who' }, avatar(m.user, { size: 48 }), h('div', null, h('b', null, m.user.name), h('span', null, `@${username}`))),
    ctx.isOwner() && optGroup(optSwitch({ label: 'Administrador', sub: 'Puede dar insignias y expulsar a miembros.', get: () => person()?.role === 'admin', set: (admin) => run('POST', '/admins', { username, admin }) })),
    ctx.can('roles') && title('Roles'),
    ctx.can('roles') && optGroup(
      ...roles.map((r) => marked(optSwitch({ label: r.name, get: () => !!person()?.roles?.some((x) => x.id === r.id), set: (on) => run('POST', `/roles/${r.id}/assign`, { username, on }) }), h('span', { class: 'gm-dot', style: { '--c': r.color } }))),
      line('plus', 'Crear un rol', () => { close(); openRoleForm(ctx); })),
    ctx.can('badges') && title('Insignias'),
    ctx.can('badges') && optGroup(
      ...customBadges.map((b) => marked(optSwitch({ label: b.name, get: () => !!person()?.awards.some((a) => a.id === b.id), set: (on) => (on ? run('POST', `/badges/${b.id}/award`, { username }) : run('DELETE', `/badges/${b.id}/award/${encodeURIComponent(username)}`)) }), h('span', { class: 'gi-emoji' }, b.emoji))),
      line('plus', 'Crear una insignia', () => { close(); openBadgeForm(ctx); })),
    ctx.can('kick') && h('div', { class: 'opts-gap' }),
    ctx.can('kick') && optGroup(
      optRow({ ic: 'mute', label: 'Silenciar', value: () => (person()?.silencedUntil ? `Hasta ${untilText(person().silencedUntil)}` : 'No'), onClick: () => { close(); openSilence(ctx, username); } }),
      line('logout', 'Expulsar del grupo', () => { close(); openKick(ctx, m.user); }, true)),
  ].filter(Boolean));
}

// ---------- moderar ----------
const untilText = (ts) => (new Date(ts).toDateString() === new Date().toDateString() ? `las ${hour(ts)}` : new Date(ts).toLocaleDateString('es-ES', { day: 'numeric', month: 'short' }));

function openSilence(ctx, username) {
  const m = ctx.data().members.find((x) => x.user.username === username);
  const until = m?.silencedUntil;
  const times = [[10, '10 minutos'], [60, '1 hora'], [1440, '1 día'], [10_080, '1 semana']].map(([id, label]) => ({ id, label }));
  pickOne(ctx.root, `Silenciar a ${m.user.name}`, [...(until ? [{ id: 0, label: 'Quitar el silencio', sub: `Termina ${untilText(until)}` }] : []), ...times], null, async (minutes) => {
    try {
      ctx.apply(await api('POST', `${ctx.base}/silence`, { username, minutes }));
      toast(minutes ? `${m.user.name} no podrá escribir durante ${times.find((t) => t.id === minutes).label.replace(/^1 (hora|semana)/, 'una $1').replace(/^1 día/, 'un día')}` : `${m.user.name} ya puede escribir`);
    } catch (err) { toast(err.message, true); }
  }, 'Seguirá en el grupo y podrá leer, pero no escribir ni hablar.');
}

/** Expulsar: puede volver con el código, o se le cierra la puerta. */
function openKick(ctx, user) {
  let ban = false;
  const go = async () => {
    await api('POST', `${ctx.base}/kick`, { username: user.username, ban });
    ctx.removed(user.username);
    close();
    toast(ban ? `${user.name} ya no podrá volver a entrar` : `${user.name} ya no está en el grupo`);
  };
  const btn = h('button', { class: 'btn danger-solid block', type: 'button', onClick: async () => { btn.disabled = true; try { await go(); } catch (err) { btn.disabled = false; toast(err.message, true); } } }, 'Expulsar');
  const close = openSheet(ctx.root, `¿Expulsar a ${user.name}?`, h('div', { class: 'opts-menu' },
    h('p', { class: 'hint ask' }, 'Dejará de ver el grupo y sus mensajes.'),
    optGroup(optSwitch({ label: 'No dejar que vuelva', sub: 'Aunque tenga el código o el enlace.', get: () => ban, set: (on) => { ban = on; } })),
    btn, h('button', { class: 'btn line block', type: 'button', onClick: () => close() }, 'Cancelar')));
}

/** Quién no puede volver a entrar. */
export async function openBans(ctx) {
  const box = h('div', { class: 'opts-menu' });
  openSheet(ctx.root, 'Personas expulsadas', box);
  const load = async () => {
    try {
      const { bans } = await api('GET', `${ctx.base}/bans`);
      box.replaceChildren(bans.length ? optGroup(...bans.map((b) => h('div', { class: 'opt gm-ban' }, avatar(b.user, { size: 40 }), h('span', { class: 'tx' }, b.user.name, h('small', null, `@${b.user.username}`)),
        h('button', { class: 'btn soft small', type: 'button', onClick: async (e) => { e.currentTarget.disabled = true; try { await api('DELETE', `${ctx.base}/bans/${encodeURIComponent(b.user.username)}`); toast(`${b.user.name} ya puede volver a entrar`); load(); } catch (err) { toast(err.message, true); } } }, 'Dejar entrar'))))
        : h('p', { class: 'hint ask' }, 'Nadie por ahora. Al expulsar a alguien puedes elegir que no vuelva.'));
    } catch (err) { box.replaceChildren(h('p', { class: 'error' }, err.message)); }
  };
  await load();
}

const LOG = {
  kick: ['logout', (x) => ['Expulsión de ', x.target]], ban: ['block', (x) => ['Expulsión de ', x.target, ', sin poder volver']], unban: ['check-circle', (x) => [x.target, ' puede volver a entrar']],
  silence: ['mute', (x) => [x.target, ` en silencio durante ${x.detail}`]], unsilence: ['volume', (x) => ['Fin del silencio de ', x.target]],
  admin: ['star', (x) => [x.target, ' administra el grupo']], unadmin: ['user', (x) => [x.target, ' ya no administra el grupo']],
  msgdel: ['trash', (x) => ['Mensaje borrado de ', x.target]], code: ['key', () => ['Código del grupo cambiado']],
  channel: ['hashtag', (x) => ['Canal nuevo: #', x.detail]], chandel: ['trash', (x) => ['Canal borrado: #', x.detail]], slow: ['hourglass', (x) => ['Modo lento en #', x.detail]], unslow: ['hourglass', (x) => ['Fin del modo lento en #', x.detail]],
};
// «Ayer» o «lunes» llevan también la hora; si es de hoy, shortTime ya la da
const daysAgoText = (ts) => (new Date(ts).toDateString() === new Date().toDateString() ? '' : ` a las ${hour(ts)}`);
/** Lo que ha hecho cada persona que administra, lo último primero. */
export async function openLog(ctx) {
  const list = h('div', { class: 'gm-log' });
  const more = h('button', { class: 'btn line block', type: 'button', hidden: true, onClick: () => load() }, 'Ver más');
  openSheet(ctx.root, 'Cambios recientes', h('div', { class: 'opts-menu' }, list, more));
  let next = null;
  async function load() {
    try {
      const d = await api('GET', `${ctx.base}/log${next ? `?before=${next}` : ''}`);
      list.append(...d.log.filter((x) => LOG[x.kind]).map((x) => h('div', { class: 'gm-log-row' }, h('span', { class: 'cs-ic' }, icon(LOG[x.kind][0], 20)),
        h('p', null, ...LOG[x.kind][1]({ ...x, target: h('b', null, x.target ?? 'alguien que ya no tiene cuenta') }), h('small', null, `${x.actor.username === store.me.username ? 'Por ti' : `Por ${x.actor.name}`}, ${shortTime(x.at).toLowerCase()}${daysAgoText(x.at)}`)))));
      if (!list.childElementCount) list.append(h('p', { class: 'hint ask' }, 'Todavía no hay nada. Aquí verás quién expulsa, silencia, borra mensajes o cambia los canales.'));
      next = d.next;
      more.hidden = !next;
    } catch (err) { toast(err.message, true); }
  }
  await load();
}

// ---------- roles ----------
export function openRoleForm(ctx, role = null) {
  const { root, base } = ctx;
  const draft = { name: role?.name ?? '', color: role?.color ?? BADGE_COLORS[0], perms: new Set(role?.perms ?? []) };
  const sample = h('b', { class: 'rc gm-sample' }, store.me.name);
  const paint = () => { sample.style.setProperty('--rc', draft.color); };
  const name = nameField(draft.name, 'Por ejemplo, Moderación', 20);
  const order = optGroup();
  const paintOrder = () => {
    const at = ctx.data().roles.findIndex((r) => r.id === role?.id);
    order.replaceChildren(...[['up', 'Subir', at <= 0], ['down', 'Bajar', at === ctx.data().roles.length - 1]].map(([dir, label, off]) => {
      const row = line(dir, label, async () => { try { ctx.apply(await api('POST', `${base}/roles/${role.id}/move`, { dir })); paintOrder(); } catch (err) { toast(err.message, true); } });
      row.disabled = off;
      return row;
    }));
  };
  paintOrder();
  const close = form(root, role ? 'Editar rol' : 'Nuevo rol', role ? 'Listo' : 'Crear', () => draft.name.trim().length >= 2, async () => {
    const body = { name: draft.name, color: draft.color, perms: [...draft.perms] };
    ctx.apply(role ? await api('PATCH', `${base}/roles/${role.id}`, body) : await api('POST', `${base}/roles`, body));
    toast(role ? 'Rol guardado' : 'Rol creado');
  },
  h('div', { class: 'gm-top' }, sample, h('span', null, 'Así se verá su nombre en el chat')),
  optGroup(name.row),
  title('Color'), colorRow(() => draft.color, (c) => { draft.color = c; paint(); }, 'Color del rol'),
  title('Puede'),
  optGroup(...ctx.data().permissions.map((p) => optSwitch({ label: p.label, sub: p.text, get: () => draft.perms.has(p.key), set: (on) => { if (on) draft.perms.add(p.key); else draft.perms.delete(p.key); } }))),
  role && ctx.data().roles.length > 1 && title('Orden'),
  role && ctx.data().roles.length > 1 && order,
  role && ctx.data().roles.length > 1 && h('p', { class: 'opts-note' }, 'Si alguien tiene varios, se ve el color del primero.'),
  role && h('div', { class: 'opts-gap' }),
  role && optGroup(line('trash', 'Borrar el rol', () => confirmSheet(root, { title: `¿Borrar el rol «${role.name}»?`, text: 'Se quita a todas las personas que lo tienen.', action: 'Borrar rol', onYes: async () => { ctx.apply(await api('DELETE', `${base}/roles/${role.id}`)); close(); toast('Rol borrado'); } }), true)));
  name.input.addEventListener('input', () => { draft.name = name.input.value; close.check(); });
  paint();
  if (!role) setTimeout(() => name.input.focus(), 60);
}

export function openRoles(ctx) {
  const { roles, members } = ctx.data();
  const count = (r) => members.filter((m) => m.roles?.some((x) => x.id === r.id)).length;
  const close = openSheet(ctx.root, 'Roles', h('div', { class: 'opts-menu' },
    optGroup(...roles.map((r) => optRow({ label: h('span', { class: 'gi-dot', style: { '--c': r.color } }, r.name), value: count(r) ? `${count(r)} ${count(r) === 1 ? 'persona' : 'personas'}` : '', onClick: () => { close(); openRoleForm(ctx, r); } })),
      line('plus', 'Nuevo rol', () => { close(); openRoleForm(ctx); })),
    !roles.length && h('p', { class: 'opts-note' }, 'Un rol reparte permisos y pinta el nombre de quien lo tiene.')));
}

// ---------- insignias ----------
export function openBadgeForm(ctx) {
  const { root, base } = ctx;
  const emojis = ctx.data().badgeEmojis;
  const draft = { name: '', emoji: emojis[0], color: BADGE_COLORS[0] };
  const top = h('div', { class: 'gm-top' });
  const grid = h('div', { class: 'gf-emojis', role: 'group', 'aria-label': 'Símbolo' });
  const name = nameField('', 'Por ejemplo, Crack', 16);
  const paint = () => {
    top.replaceChildren(h('span', { class: 'gm-badge', style: { '--c': draft.color } }, draft.emoji), awardChip({ name: draft.name.trim() || 'Tu insignia', emoji: draft.emoji, color: draft.color }));
    grid.replaceChildren(...emojis.map((e) => h('button', { type: 'button', 'aria-label': `Símbolo ${e}`, 'aria-pressed': String(draft.emoji === e), onClick: () => { draft.emoji = e; paint(); } }, e)));
  };
  const close = form(root, 'Nueva insignia', 'Crear', () => draft.name.trim().length >= 2, async () => {
    ctx.apply(await api('POST', `${base}/badges`, draft));
    toast('Insignia creada. Dásela a alguien desde la lista de miembros.');
  }, top, optGroup(name.row), title('Símbolo'), grid, title('Color'), colorRow(() => draft.color, (c) => { draft.color = c; paint(); }, 'Color de la insignia'));
  name.input.addEventListener('input', () => { draft.name = name.input.value; paint(); close.check(); });
  paint();
  setTimeout(() => name.input.focus(), 60);
}

export function openBadges(ctx) {
  const { customBadges, members } = ctx.data();
  const { root, base } = ctx;
  const count = (b) => members.filter((m) => m.awards.some((a) => a.id === b.id)).length;
  // Tocar una enseña quién la tiene y deja borrarla.
  const openOne = (b) => {
    const has = members.filter((m) => m.awards.some((a) => a.id === b.id));
    const close = openSheet(root, 'Insignia', h('div', { class: 'opts-menu' },
      h('div', { class: 'gm-top' }, h('span', { class: 'gm-badge', style: { '--c': b.color } }, b.emoji), awardChip(b)),
      h('p', { class: 'opts-note gm-has' }, has.length ? `${has.length > 1 ? 'La tienen' : 'La tiene'} ${has.map((m) => m.user.name).join(', ')}` : 'Todavía no la tiene nadie. Se da desde la lista de miembros.'),
      optGroup(line('trash', 'Borrar la insignia', () => confirmSheet(root, { title: `¿Borrar «${b.name}»?`, text: 'Se quita a todas las personas que la tienen.', action: 'Borrar insignia', onYes: async () => { ctx.apply(await api('DELETE', `${base}/badges/${b.id}`), true); close(); } }), true))));
  };
  const close = openSheet(root, 'Insignias', h('div', { class: 'opts-menu' },
    optGroup(...customBadges.map((b) => { const row = optRow({ label: b.name, value: count(b) || '', onClick: () => { close(); openOne(b); } }); row.prepend(h('span', { class: 'gi-emoji' }, b.emoji)); return row; }),
      line('plus', 'Nueva insignia', () => { close(); openBadgeForm(ctx); })),
    !customBadges.length && h('p', { class: 'opts-note' }, 'Un reconocimiento con nombre y símbolo que sale en la ficha de quien lo recibe.')));
}

// ---------- mi color en el grupo: se guarda al tocarlo ----------
export function openMyColor(ctx, auto) {
  const mine = () => ctx.data().members.find((x) => x.user.username === store.me.username);
  let color = mine().nameColor ?? null;
  const sample = h('b', { class: 'rc gm-sample' }, store.me.name);
  const reset = h('button', { class: 'txt-btn gm-auto', type: 'button', onClick: () => pick(null) }, 'Volver al automático');
  const paint = () => { sample.style.setProperty('--rc', color ?? auto ?? 'var(--text)'); reset.disabled = color === null; };
  const pick = async (next) => {
    const before = color;
    color = next;
    paint();
    row.paint();
    try { ctx.apply(await api('PATCH', `${ctx.base}/my-color`, { color: next })); } catch (err) { color = before; paint(); row.paint(); toast(err.message, true); }
  };
  const row = colorRow(() => color, pick, 'Color de tu nombre');
  paint();
  openSheet(ctx.root, 'Mi color', h('div', { class: 'gm-mine' }, h('div', { class: 'gm-top' }, sample, h('span', null, 'Así se ve tu nombre en este grupo')), row, reset));
}

// ---------- animaciones de entrada y salida, y mensaje de bienvenida ----------
const FX = { join: { label: 'Cuando alguien entra', field: 'joinVideo', play: groupJoinFx }, leave: { label: 'Cuando alguien se va', field: 'leaveVideo', play: groupLeaveFx } };

export function openFxForm(ctx) {
  const { root, base } = ctx;
  const { group, fxOptions, fxWelcomeMax } = ctx.data();
  const draft = { join: group.fx.join, leave: group.fx.leave };
  const nameOf = (kind) => (ctx.data().group.fx[FX[kind].field] ? 'Vídeo propio' : fxOptions[kind].find((o) => o.id === draft[kind])?.label ?? 'Ninguna');
  const rows = Object.fromEntries(Object.keys(FX).map((kind) => [kind, optRow({ label: FX[kind].label, value: () => nameOf(kind), onClick: () => openFxPick(ctx, kind, draft, () => rows[kind].paint()) })]));
  const welcome = h('textarea', { rows: '3', maxlength: String(fxWelcomeMax), placeholder: '¡Hola! Pásate por las normas antes de escribir.', 'aria-label': 'Mensaje de bienvenida' });
  welcome.value = group.fx.welcome;
  form(root, 'Mensaje de bienvenida', 'Listo', () => true, async () => {
    ctx.apply(await api('PATCH', `${base}/fx`, { ...draft, welcome: welcome.value }));
    refreshGroups().catch(() => {});
    toast('Bienvenida guardada');
  }, h('div', { class: 'opts-gap' }), optGroup(h('label', { class: 'opt field' }, h('span', { class: 'lb' }, 'Mensaje'), welcome)), h('p', { class: 'opts-note' }, 'Lo lee cada persona al entrar en el grupo.'),
  title('Animaciones'), optGroup(rows.join, rows.leave));
}

/** Elegir la animación de un momento: al tocarla se ve. Un vídeo propio la sustituye mientras esté puesto. */
function openFxPick(ctx, kind, draft, onChange) {
  const { root, base } = ctx;
  const { fxOptions, fxVideoMaxMb, fxVideoMaxSecs } = ctx.data();
  const box = h('div', { class: 'opts-menu' });
  const video = () => ctx.data().group.fx[FX[kind].field];
  const file = h('input', { type: 'file', accept: 'video/mp4,video/quicktime,video/webm', hidden: true, onChange: async () => {
    const f = file.files?.[0];
    file.value = '';
    if (!f) return;
    if (f.size > fxVideoMaxMb * 1048576) return toast(`El vídeo pesa demasiado (máximo ${fxVideoMaxMb} MB)`, true);
    toast('Subiendo el vídeo…');
    try { ctx.apply(await upload('PUT', `${base}/fx/${kind}/video`, f)); refresh(); toast('Vídeo guardado'); } catch (err) { toast(err.message, true); }
  } });
  const refresh = () => { paint(); onChange(); };
  const removeVideo = (then) => confirmSheet(root, { title: '¿Quitar tu vídeo?', text: 'Se borra y vuelve a usarse una animación del catálogo.', action: 'Quitar vídeo', onYes: async () => { ctx.apply(await api('DELETE', `${base}/fx/${kind}/video`)); then?.(); refresh(); } });
  const choose = (o, locked) => {
    if (locked) return toast('Se abre con el Premium de quien creó el grupo o con las mejoras de la comunidad', true);
    const use = () => { draft[kind] = o.id; refresh(); if (o.id !== 'none') FX[kind].play({ name: store.me.name, icon: ctx.data().group.icon, color: ctx.data().group.color, style: o.id }); };
    if (video()) removeVideo(use); else use();
  };
  const paint = () => box.replaceChildren(...[
    optGroup(...fxOptions[kind].map((o) => {
      const locked = o.tier > ctx.data().group.fxTier && o.id !== ctx.data().group.fx[kind];
      const on = !video() && draft[kind] === o.id;
      return h('button', { class: `opt${locked ? ' gm-locked' : ''}`, type: 'button', role: 'radio', 'aria-checked': String(on), onClick: () => choose(o, locked) }, h('span', { class: 'tx' }, o.label), locked ? icon('lock', 20) : on && h('span', { class: 'ck' }, icon('check', 22)));
    })),
    title('Vídeo propio'),
    video() && h('video', { class: 'gm-video', src: video(), muted: true, loop: true, autoplay: true, playsinline: true }),
    optGroup(...[line('video', video() ? 'Cambiar el vídeo' : 'Subir un vídeo', () => file.click()), video() && line('trash', 'Quitar el vídeo', () => removeVideo(), true)].filter(Boolean)),
    h('p', { class: 'opts-note' }, `Se ven los primeros ${fxVideoMaxSecs} segundos, sin sonido. Hasta ${fxVideoMaxMb} MB.`),
    file,
  ].filter(Boolean));
  paint();
  openSheet(root, FX[kind].label, box);
}
