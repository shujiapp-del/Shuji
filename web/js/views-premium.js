// Premium: opcional, regalable y solo de estilo. Ahora funciona en modo prueba (sin cobro real).
import { api, bus, store } from './core.js';
import { avatar, h, icon, toast } from './dom.js';
import { joinFx } from './fx.js';

const GOLD = '#F5C451';
const fmtDate = new Intl.DateTimeFormat('es', { day: 'numeric', month: 'long', year: 'numeric' });
const PLAN_NAMES = { month: 'Un mes', year: 'Un año', 'plus-month': 'Un mes', 'plus-year': 'Un año' };
const GIFT_PLANS = ['plus-month', 'plus-year']; // por ahora se ofrece un solo Premium, con todo desbloqueado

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
  try {
    ({ premium: st } = await api('GET', '/api/premium'));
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

      // Ventajas: dos niveles (Premium y Premium Plus) con las ventajas como tarjetas
      ...st.tiers.map((tier) => h('div', { class: `tierbox t${tier.tier}${st.active && st.tier === tier.tier ? ' current' : ''}` },
        h('div', { class: 'tierbox-head' },
          h('div', { class: 't' }, h('h3', null, tier.name), h('p', null, tier.text)),
          st.active && st.tier === tier.tier && h('span', { class: 'pill gold' }, 'Tu plan')),
        h('div', { class: 'perk-grid' }, ...tier.perks.map((p) => h('div', { class: 'perk' },
          h('span', { class: 'perk-ic', 'aria-hidden': 'true' }, icon(p.icon ?? 'star', 18)),
          h('div', { class: 't' }, h('b', null, p.title), h('span', null, p.text))))),
        // Planes
        st.testMode && h('div', { class: 'plan-grid' }, ...st.plans.filter((p) => p.tier === tier.tier).map((p) =>
          h('button', { class: 'plan-card', type: 'button', onClick: () => run(() => api('POST', '/api/premium/activate', { plan: p.id }), `¡Bienvenida a ${tier.name}! Elige tu nuevo estilo.`) },
            p.saveLabel && h('span', { class: 'plan-badge' }, p.saveLabel),
            h('b', null, p.label),
            h('span', { class: 'plan-price' }, p.price),
            h('small', null, 'en modo prueba se activa gratis')))))),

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
