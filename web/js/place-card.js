// La ubicación en una conversación: «:loc:lat,lon:» y, si se quiso, el nombre del sitio. Es un punto fijo:
// dónde estaba esa persona al enviarlo. No se sigue a nadie.
import { h, icon, toast } from './dom.js';
import { textBox } from './options.js';
import { openSheet } from './sheet.js';

export const PLACE_RE = /^:loc:(-?\d{1,2}\.\d{1,5}),(-?\d{1,3}\.\d{1,5}):(?: (.{1,60}))?$/u;
export const placeOf = (body) => { const m = PLACE_RE.exec(body ?? ''); return m ? { lat: m[1], lon: m[2], name: m[3] ?? '' } : null; };

/** La app de mapas del aparato: la de Apple en iPhone, iPad y Mac, y la de Google en los demás. */
const mapUrl = ({ lat, lon }) => (/iPhone|iPad|Macintosh/.test(navigator.userAgent) ? `https://maps.apple.com/?ll=${lat},${lon}&q=${lat},${lon}` : `https://www.google.com/maps/search/?api=1&query=${lat},${lon}`);

export function placeEl(body, { big = false } = {}) {
  const p = placeOf(body);
  if (!p) return null;
  return h('a', { class: `sharecard person place${big ? ' big' : ''}`, href: mapUrl(p), target: '_blank', rel: 'noopener noreferrer', draggable: 'false', 'aria-label': `Ubicación${p.name ? `: ${p.name}` : ''}. Abrir en el mapa` },
    h('span', { class: 'pc-who' }, h('span', { class: 'pl-pin', 'aria-hidden': 'true' }, icon('map-pin', big ? 26 : 20)), h('span', { class: 'sc-body' }, h('b', null, p.name || 'Ubicación'), h('small', null, p.name ? 'Ubicación' : 'Un punto en el mapa'))),
    big && h('span', { class: 'pc-go' }, 'Abrir en el mapa'));
}

const WHY = { 1: 'No has dado permiso para saber dónde estás. Se cambia en los ajustes del navegador o del móvil.', 2: 'No se ha podido saber dónde estás. Mira si tienes la ubicación encendida.', 3: 'Está tardando demasiado. Prueba en un sitio más abierto.' };

/** Pide la ubicación de ahora, la enseña y deja ponerle nombre antes de enviarla con `send(cuerpo)`. */
export function openPlaceSend(root, send) {
  if (!navigator.geolocation) return void toast('Este aparato no puede compartir la ubicación', true);
  let at = null;
  const state = h('small', null, 'Un momento…');
  const title = h('b', null, 'Buscando dónde estás');
  const name = textBox({ label: 'Nombre del sitio', placeholder: 'Nombre del sitio (opcional)', max: 60, rows: 1 });
  const go = h('button', { class: 'btn primary block', type: 'button', disabled: true, onClick: () => { close(); send(`:loc:${at.lat},${at.lon}:${name.value ? ` ${name.value.replace(/\s+/g, ' ')}` : ''}`); } }, 'Enviar ubicación');
  const again = h('button', { class: 'btn soft block', type: 'button', hidden: true, onClick: () => ask() }, 'Probar otra vez');
  const ask = () => {
    again.hidden = true;
    go.hidden = name.el.hidden = false;
    title.textContent = 'Buscando dónde estás';
    state.textContent = 'Un momento…';
    navigator.geolocation.getCurrentPosition(({ coords }) => {
      at = { lat: coords.latitude.toFixed(5), lon: coords.longitude.toFixed(5) };
      title.textContent = 'Tu ubicación ahora';
      const m = Math.round(coords.accuracy);
      state.textContent = `Con un margen de ${m < 1000 ? `${m} m` : `${Math.round(m / 1000)} km`}`;
      go.disabled = false;
    }, (err) => { title.textContent = 'Sin ubicación'; state.textContent = WHY[err.code] ?? WHY[2]; again.hidden = false; go.hidden = name.el.hidden = true; }, { enableHighAccuracy: true, timeout: 20_000, maximumAge: 30_000 });
  };
  const close = openSheet(root, 'Enviar ubicación', h('div', { class: 'pl-send' },
    h('div', { class: 'pc-who' }, h('span', { class: 'pl-pin', 'aria-hidden': 'true' }, icon('map-pin', 26)), h('span', { class: 'sc-body', role: 'status' }, title, state)),
    name.el, go, again,
    h('p', { class: 'opts-note' }, 'Se envía dónde estás en este momento. Si te mueves, no se actualiza.')));
  ask();
}
