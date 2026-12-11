// Promoción de pago (visibilidad) para el perfil propio y para un grupo del que se es dueño.
// Nunca vende seguidores/visitas falsos (decisión del 17-nov): solo aparecer antes en
// búsqueda/sugerencias/Comunidades durante un tiempo, siempre marcado con claridad "Patrocinado".
// Funciona en modo prueba (sin cobro real), igual que Premium (ver views-premium.js).
import { api } from './core.js';
import { h, icon, toast } from './dom.js';

const fmtDate = new Intl.DateTimeFormat('es', { day: 'numeric', month: 'long', year: 'numeric' });

function hero(active, until) {
  return h('div', { class: 'prem-hero' },
    h('div', { class: 'prem-star', 'aria-hidden': 'true' }, '📣'),
    h('h2', null, 'Promoción'),
    h('p', null, 'Opcional: aparece antes en búsqueda y sugerencias durante un tiempo, siempre marcado como "Patrocinado". Nunca infla tus seguidores ni tus visitas reales.'),
    h('span', { class: `prem-status${active ? '' : ' off'}` }, active ? `Activa hasta el ${fmtDate.format(until)}` : 'No activa'));
}

function planGrid(st, onPick) {
  return h('div', { class: 'plan-grid' }, ...st.plans.map((p) =>
    h('button', { class: 'plan-card', type: 'button', onClick: () => onPick(p.id) },
      p.saveLabel && h('span', { class: 'plan-badge' }, p.saveLabel),
      h('b', null, p.label),
      h('span', { class: 'plan-price' }, p.price),
      h('small', null, st.testMode ? 'en modo prueba se activa gratis' : 'pago con Google Play'))));
}

export async function promotionView(root) {
  root.append(h('header', { class: 'top has-back' }, h('a', { class: 'icon-btn', href: '#/perfil', 'aria-label': 'Volver al perfil' }, icon('back')), h('h1', null, 'Promoción')));
  const body = h('div', { class: 'prem-body' });
  root.append(body);
  let st;
  try {
    ({ promotion: st } = await api('GET', '/api/promotion'));
  } catch (err) {
    body.append(h('div', { class: 'empty' }, h('h2', null, 'No se pudo cargar'), h('p', null, err.message)));
    return;
  }

  async function activate(plan) {
    try {
      ({ promotion: st } = await api('POST', '/api/promotion/activate', { plan }));
      paint();
      toast('Promoción activada. Ya apareces como "Patrocinado" en búsqueda y sugerencias.');
    } catch (err) {
      toast(err.message, true);
    }
  }

  function paint() {
    body.replaceChildren(
      hero(st.active, st.until),
      planGrid(st, activate),
      h('p', { class: 'prem-note' }, st.testMode ? 'Modo prueba: no se cobra nada. Los pagos reales se activarán al publicar la app en la tienda (Google Play).' : 'Pagos con Google Play. Cancela cuando quieras desde la tienda.'),
    );
  }
  paint();
}

// La promoción de un GRUPO se gestiona desde un sheet dentro de views-groups.js (ajustes del
// grupo, solo visible a quien lo creó), reutilizando las mismas clases visuales que esta pantalla.
