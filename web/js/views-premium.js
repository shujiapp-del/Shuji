// Premium: opcional, regalable y solo de estilo. Ahora funciona en modo prueba (sin cobro real).
import { api, bus, getDecor, store } from './core.js';
import { avatar, cover, h, icon, toast } from './dom.js';
import { effectLayer, stickerEl } from './decor.js';
import { joinFx } from './fx.js';

const GOLD = '#F5C451';
const fmtDate = new Intl.DateTimeFormat('es', { day: 'numeric', month: 'long', year: 'numeric' });
const PLAN_NAMES = { month: 'Un mes', year: 'Un año', 'plus-month': 'Un mes', 'plus-year': 'Un año' };
const GIFT_PLANS = ['plus-month', 'plus-year']; // por ahora se ofrece un solo Premium, con todo desbloqueado

// Las ventajas ya no se ven como una lista plana suelta: se agrupan en paquetes con nombre,
// color propio y una frase de venta — para que cada uno se vea "bien equipado" (lo pidió la
// persona explícitamente: "los paquetes tienen que estar bien equipados... si no, ¿para qué
// una persona pagaría?"). El paquete lo decide el icono de cada ventaja (dato ya real del
// servidor), nunca su texto — así sigue funcionando si se añaden más ventajas el día de mañana.
const PACKS = [
  { id: 'estilo', label: 'Estilo', icon: 'crown', match: ['star', 'frame', 'sparkle', 'font', 'cover'],
    tagline: { 1: 'Marco, efecto, nombre y portada propios — tu perfil, aparte de todos.', 2: 'La versión más espectacular de marco, efecto y nombre.' } },
  { id: 'comunidad', label: 'Comunidad', icon: 'group', match: ['sticker', 'boost', 'gift'],
    tagline: { 1: 'Stickers extra y un impulso para el grupo que más te gusta.', 2: 'Stickers con brillo, animaciones propias y el doble de impulsos.' } },
];
// Un color por paquete, pero más intenso en Premium Plus — mismo paquete, versión "top".
const PACK_COLOR = { estilo: { 1: '#8F7BF6', 2: '#D9A64E' }, comunidad: { 1: '#4FBDBE', 2: '#E2735B' } };
// Qué lista real del catálogo (/api/decor) corresponde a cada icono de ventaja — para mostrar una
// muestra real (marco, efecto, portada, estilo de nombre o sticker de verdad) en vez de un icono
// genérico, y para calcular cuánto costaría cada pieza suelta (ver server/premium.ts, piezas
// sueltas) si se comprara aparte. "Insignia dorada" e impulsos de grupo no son piezas de catálogo
// con id/tier propio, así que no entran aquí — no se pueden comprar sueltas.
const ICON_CATALOG = { frame: 'frames', sparkle: 'effects', cover: 'covers', font: 'nameStyles', sticker: 'stickers' };
const parsePrice = (s) => parseFloat(String(s ?? '0').replace(/[^0-9,]/g, '').replace(',', '.')) || 0;
const fmtPrice = (n) => `${n.toFixed(2).replace('.', ',')} €`;

/** Reparte las ventajas de un nivel en sus paquetes (y separa la de "incluye todo lo de
 *  abajo", que no es un paquete en sí — es la entradilla de Premium Plus). Para cada paquete,
 *  suma también las piezas reales del catálogo que cubre en ese nivel (muestra visual + precio
 *  real si se compraran sueltas — ver `ICON_CATALOG`) — pedido explícito: los paquetes tienen que
 *  "llamar la atención" y "estar bien equipados", no solo un texto describiéndolos. */
function packsOf(tier, catalog, itemPrices) {
  const lead = tier.perks.find((p) => p.icon === 'all');
  const rest = tier.perks.filter((p) => p.icon !== 'all');
  const price = parsePrice(itemPrices?.[tier.tier]);
  const packs = PACKS.map((def) => {
    const perks = rest.filter((p) => def.match.includes(p.icon));
    const items = [];
    for (const p of perks) {
      const key = ICON_CATALOG[p.icon];
      for (const it of catalog?.[key] ?? []) if (it.tier === tier.tier) items.push({ kind: key, ...it });
    }
    // muestra: variedad primero (una pieza de cada tipo), y si sobra hueco, se llena con más del
    // tipo que tenga más piezas (ej. stickers), hasta un máximo de 4 para no saturar la tarjeta.
    const seen = new Set();
    const preview = items.filter((it) => (seen.has(it.kind) ? false : (seen.add(it.kind), true))).slice(0, 4);
    for (const it of items) { if (preview.length >= 4) break; if (!preview.includes(it)) preview.push(it); }
    return { ...def, perks, preview, value: items.length * price };
  }).filter((p) => p.perks.length);
  return { lead, packs };
}

/** Una muestra pequeña y real (no un icono genérico) de una pieza del catálogo: el marco, efecto,
 *  portada, estilo de nombre o sticker de verdad, reutilizando los mismos componentes que ya
 *  pinta Editar perfil — para que el paquete "llame la atención" con algo real, no una promesa. */
function packSwatch(it) {
  // size 32 + el aro del marco (que sobresale 4px por lado, ver .avatar .ring) da un tamaño visual
  // total de 40px — igual que las otras 4 muestras, que ya son 40x40: antes esta era la única más
  // grande del grupo ("fuera mejor que estuvieran del mismo tamaño", pedido directo, 20-dic, noche).
  if (it.kind === 'frames') return avatar({ username: it.id, frame: it.id, cover: {} }, { size: 32, framed: true });
  if (it.kind === 'effects') return h('div', { class: 'pack-fx', 'aria-hidden': 'true' }, effectLayer(it.id));
  // la escena real de la portada (nebulosa, auroras, partículas...), no un círculo de color liso:
  // antes ignoraba it.id y se veía igual para todas, sin comunicar nada de la portada de verdad.
  if (it.kind === 'covers') return h('div', { class: 'pack-cov' }, cover({ style: it.id }));
  if (it.kind === 'nameStyles') return h('span', { class: 'pack-ns' }, h('b', { class: `ns-${it.id}` }, 'Aa'));
  if (it.kind === 'stickers') return stickerEl(it);
  return null;
}

export const premiumFx = (text) => joinFx({ name: 'Premium', icon: '✦', color: GOLD, eyebrow: 'Activado', text });

function openSheet(root, title, content) {
  const previous = document.activeElement;
  const close = () => {
    sheet.remove();
    document.removeEventListener('keydown', onKey);
    previous?.focus?.();
  };
  const onKey = (e) => e.key === 'Escape' && close();
  const sheet = h('div', { class: 'sheet-wrap' }, h('div', { class: 'sheet-back', onClick: close }), h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': title }, h('div', { class: 'sheet-head' }, h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Cerrar', onClick: close }, icon('back')), h('h2', null, title)), content));
  root.append(sheet);
  document.addEventListener('keydown', onKey);
  return close;
}

/** Regalar Premium a otra persona. Si ya se sabe a quién, se pasa `target`. */
export function openGiftSheet(root, target = null) {
  let to = target;
  let plan = 'plus-month';
  const error = h('p', { class: 'error', role: 'alert' });
  const picked = h('div');
  const results = h('div', { class: 'list' });
  const search = h('input', { class: 'input', id: 'gift-q', type: 'search', placeholder: 'Nombre o @usuario', autocomplete: 'off', autocapitalize: 'none' });
  const plans = h('div', { class: 'chips', role: 'group', 'aria-label': 'Plan' });
  const send = h('button', { class: 'btn gold block', type: 'button', disabled: !to, onClick: async () => {
    send.disabled = true;
    error.textContent = '';
    try {
      await api('POST', '/api/premium/gift', { username: to.username, plan });
      close();
      joinFx({ name: 'Regalo enviado', icon: '🎁', color: GOLD, eyebrow: `Para ${to.name}`, text: 'Le llegará un aviso para aceptarlo.' });
    } catch (err) {
      error.textContent = err.message;
      send.disabled = false;
    }
  } }, 'Enviar regalo');
  const paintPlans = () => plans.replaceChildren(...GIFT_PLANS.map((id) => [id, PLAN_NAMES[id]]).map(([id, label]) => h('button', { class: 'chip', type: 'button', 'aria-pressed': String(plan === id), onClick: () => { plan = id; paintPlans(); } }, label)));
  const paintPicked = () => {
    picked.replaceChildren(to ? h('div', { class: 'row', style: { padding: '8px 0' } }, avatar(to, { size: 44 }), h('div', { class: 'body' }, h('div', { class: 'name' }, to.name), h('div', { class: 'sub' }, `@${to.username}`)), !target && h('button', { class: 'chip', type: 'button', onClick: () => { to = null; send.disabled = true; paintPicked(); search.focus(); } }, 'Cambiar')) : null);
    search.hidden = !!to;
    results.hidden = !!to;
  };
  let timer;
  let token = 0;
  search.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const q = search.value.trim().replace(/^@/, '');
      const mine = ++token;
      if (q.length < 2) return void results.replaceChildren();
      try {
        const { users } = await api('GET', `/api/users?q=${encodeURIComponent(q)}`);
        if (mine !== token) return;
        results.replaceChildren(...users.map((u) => h('button', { class: 'row', type: 'button', onClick: () => { to = u; send.disabled = false; paintPicked(); } }, avatar(u, { size: 44 }), h('div', { class: 'body' }, h('div', { class: 'name' }, u.name), h('div', { class: 'sub' }, `@${u.username}`)))));
        if (!users.length) results.replaceChildren(h('p', { class: 'hint' }, 'No encontramos a nadie con ese nombre.'));
      } catch (err) {
        results.replaceChildren(h('p', { class: 'error' }, err.message));
      }
    }, 250);
  });
  paintPlans();
  paintPicked();
  const close = openSheet(root, 'Regalar Premium', h('div', null, h('p', { class: 'hint', style: { margin: '4px 0 12px' } }, 'Solo estilo: marcos, efectos, stickers y animaciones. La otra persona decide si lo acepta.'), picked, search, results, h('div', { class: 'section-label', style: { padding: '16px 0 8px' } }, 'Duración'), plans, error, h('div', { style: { 'margin-top': '16px' } }, send)));
  if (!to) search.focus();
}

export async function premiumView(root) {
  root.append(h('header', { class: 'top has-back' }, h('a', { class: 'icon-btn', href: '#/perfil', 'aria-label': 'Volver al perfil' }, icon('back')), h('h1', null, 'Premium')));
  const body = h('div', { class: 'prem-body' });
  root.append(body);
  let st;
  let catalog = { frames: [], effects: [], covers: [], nameStyles: [], stickers: [] };
  try {
    const [premiumRes, decorRes] = await Promise.all([api('GET', '/api/premium'), getDecor().catch(() => null)]);
    st = premiumRes.premium;
    if (decorRes) catalog = decorRes;
  } catch (err) {
    body.append(h('div', { class: 'empty' }, h('h2', null, 'No se pudo cargar Premium'), h('p', null, err.message)));
    return;
  }

  const apply = (res, message) => {
    st = res.premium;
    if (res.user) store.me = res.user;
    paint();
    if (message) premiumFx(message);
  };
  const run = async (fn, message) => {
    try {
      apply(await fn(), message);
    } catch (err) {
      toast(err.message, true);
    }
  };

  function paint() {
    body.replaceChildren(
      // Hero visual con la estrella ✦ grande y brillante
      h('div', { class: 'prem-hero' },
        h('div', { class: 'prem-star', 'aria-hidden': 'true' }, '✦'),
        h('h2', null, 'Premium'),
        h('p', null, 'Opcional y solo de estilo. Nada básico es de pago ni da ventaja: la app es gratis y sin anuncios.'),
        h('span', { class: `prem-status${st.active ? '' : ' off'}` }, st.active ? `Activo hasta el ${fmtDate.format(st.until)}` : 'No activo')),

      // Regalos pendientes
      ...st.gifts.map((g) => h('div', { class: 'gift-row' }, h('span', { style: { 'font-size': '26px' }, 'aria-hidden': 'true' }, '🎁'), h('div', { class: 't' }, h('b', null, `${g.from.name} te regala Premium`), PLAN_NAMES[g.plan] ?? `${g.days} días`), h('button', { class: 'btn gold', type: 'button', onClick: () => run(() => api('POST', `/api/premium/gifts/${g.id}/accept`), '¡Regalo aceptado! Disfruta tu estilo nuevo.') }, 'Aceptar'))),

      // Prueba gratuita destacada
      !st.active && st.trialAvailable && h('div', { class: 'prem-trial' },
        h('div', { class: 't' }, h('b', null, `Pruébalo ${st.trialDays} días gratis`), h('span', null, 'Sin compromiso. Al terminar sigues con la app normal.')),
        h('button', { class: 'btn gold', type: 'button', onClick: () => run(() => api('POST', '/api/premium/trial'), `Tienes ${st.trialDays} días de Premium. Elige tu marco, efecto y stickers en Editar perfil.`) }, 'Empezar prueba')),

      // Ventajas: dos niveles (Premium y Premium Plus), cada uno con sus ventajas repartidas
      // en paquetes con nombre y color propio — no una lista plana (ver PACKS, arriba).
      ...st.tiers.map((tier) => { const { lead, packs } = packsOf(tier, catalog, st.itemPrices); return h('div', { class: `tierbox t${tier.tier}${st.active && st.tier === tier.tier ? ' current' : ''}` },
        h('div', { class: 'tierbox-head' },
          h('div', { class: 't' }, h('h3', null, tier.name), h('p', null, tier.text)),
          st.active && st.tier === tier.tier && h('span', { class: 'pill gold' }, 'Tu plan')),
        lead && h('p', { class: 'tier-lead' }, h('span', { class: 'ic' }, icon('check', 14)), 'Incluye todo lo de Premium, más estos paquetes:'),
        h('div', { class: 'pack-stack' }, ...packs.map((pack) => h('div', { class: 'pack', style: { '--pack-color': PACK_COLOR[pack.id][tier.tier] } },
          h('div', { class: 'pack-head' },
            h('span', { class: 'pack-ic', 'aria-hidden': 'true' }, icon(pack.icon, 18)),
            h('div', { class: 't' }, h('b', null, `Paquete ${pack.label}`), h('span', { class: 'tagline' }, pack.tagline[tier.tier])),
            h('span', { class: 'pack-count' }, `${pack.perks.length} ventaja${pack.perks.length === 1 ? '' : 's'}`)),
          // La primera muestra (la de más variedad, normalmente el marco) va aparte del resto,
          // con una línea fina en medio: todas pegadas en una sola fila se veían "raras" amontonadas
          // — pedido directo: "lo mas importante puede ir separado, asi se ve limpio" (20-dic, noche).
          pack.preview.length > 0 && h('div', { class: 'pack-preview' },
            packSwatch(pack.preview[0]),
            pack.preview.length > 1 && h('span', { class: 'pack-preview-sep', 'aria-hidden': 'true' }),
            pack.preview.length > 1 && h('div', { class: 'pack-preview-rest' }, ...pack.preview.slice(1).map(packSwatch))),
          h('div', { class: 'pack-items' }, ...pack.perks.map((p) => h('div', { class: 'perk' },
            h('span', { class: 'perk-ic', 'aria-hidden': 'true' }, icon(p.icon ?? 'star', 16)),
            h('div', { class: 't' }, h('b', null, p.title), h('span', null, p.text))))),
          pack.value > 0 && h('p', { class: 'pack-value' }, h('span', { class: 'ic' }, icon('check', 13)), `Comprado suelto costaría ${fmtPrice(pack.value)} — incluido en este paquete`)))),
        // Planes
        st.testMode && h('div', { class: 'plan-grid' }, ...st.plans.filter((p) => p.tier === tier.tier).map((p) =>
          h('button', { class: 'plan-card', type: 'button', onClick: () => run(() => api('POST', '/api/premium/activate', { plan: p.id }), `¡Bienvenida a ${tier.name}! Elige tu nuevo estilo.`) },
            p.saveLabel && h('span', { class: 'plan-badge' }, p.saveLabel),
            h('b', null, p.label),
            h('span', { class: 'plan-price' }, p.price),
            h('small', null, 'en modo prueba se activa gratis')))),
      ); }),

      // Acciones adicionales
      h('div', { class: 'prem-actions' },
        h('button', { class: 'btn line block', type: 'button', onClick: () => openGiftSheet(root) }, icon('gift', 18), 'Regalar Premium'),
        st.active && h('a', { class: 'btn plain block', href: '#/perfil/editar' }, 'Elegir mi estilo')),

      // Nota legal clara
      h('p', { class: 'prem-note' }, st.testMode ? 'Modo prueba: no se cobra nada. Los precios y los pagos reales se activarán al publicar la app en la tienda (Google Play). Podrás cancelar cuando quieras desde la propia tienda.' : 'Pagos con Google Play. Cancela cuando quieras desde la tienda.'),
    );
  }
  paint();
  return bus.on('gift', async () => {
    try {
      ({ premium: st } = await api('GET', '/api/premium'));
      paint();
    } catch {}
  });
}
