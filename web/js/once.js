// Fotos y vídeos de ver una vez, como en WhatsApp: la burbuja solo dice qué es; al tocarla se abre a pantalla completa
// y al cerrarla deja de existir. Quien la manda ve cuándo se abre. El servidor la borra cuando la han visto (chat-media.ts).
import { h, icon, toast } from './dom.js';
import { pushLayer } from './layers.js';

const ONCE_RE = /^:once:([a-z0-9]{16}):(\d{1,4}):$/;
export const onceOf = (body) => { const m = ONCE_RE.exec(body ?? ''); return m ? { token: m[1], secs: Number(m[2]) } : null; };
const nameOf = (secs) => (secs ? 'Vídeo' : 'Foto');

/** Lo que va dentro de la burbuja. `onSeen` se llama cuando ya no se puede volver a abrir. */
export function onceEl(m, once, onSeen) {
  const state = m.once ?? { opened: false };
  const what = nameOf(once.secs);
  const done = state.opened || state.gone;
  const text = state.gone ? 'Caducada' : state.opened ? (once.secs ? 'Abierto' : 'Abierta') : what;
  const inside = [icon(done ? 'once-open' : 'once', 26), h('span', null, text)];
  if (m.mine || done || !once.token) return h('span', { class: `once${done ? ' done' : ''}`, 'aria-label': `${what} de ver una vez${done ? `, ${text.toLowerCase()}` : ''}` }, ...inside);
  return h('button', { class: 'once can', type: 'button', 'aria-label': `Ver ${once.secs ? 'el vídeo' : 'la foto'}: solo una vez`, onClick: (e) => { e.stopPropagation(); view(once, e.currentTarget, onSeen); } }, ...inside);
}

async function view(once, btn, onSeen) {
  btn.disabled = true;
  btn.classList.add('loading');
  let url;
  try {
    const res = await fetch(`/api/chat-once/${once.token}`, { method: 'POST' });
    if (!res.ok) {
      const { error } = await res.json().catch(() => ({}));
      toast(error || 'No se pudo abrir', true);
      if (res.status === 410) onSeen({ opened: true });
      else if (res.status === 404) onSeen({ opened: false, gone: true });
      return;
    }
    url = URL.createObjectURL(await res.blob());
  } catch {
    return void toast('No se pudo descargar. Tócala para intentarlo otra vez.', true);
  } finally {
    btn.disabled = false;
    btn.classList.remove('loading');
  }
  const media = once.secs
    ? h('video', { src: url, autoplay: true, playsinline: true, controls: true, controlslist: 'nodownload', disablepictureinpicture: true, 'aria-label': 'Vídeo de ver una vez' })
    : h('img', { src: url, alt: 'Foto de ver una vez', draggable: 'false' });
  const close = () => {
    free();
    layer.remove();
    URL.revokeObjectURL(url);
    document.removeEventListener('visibilitychange', onHide);
    onSeen({ opened: true });
  };
  const onHide = () => { if (document.hidden) close(); }; // no se queda en las aplicaciones recientes
  const layer = h('div', { class: 'pv once-view', role: 'dialog', 'aria-modal': 'true', 'aria-label': `${nameOf(once.secs)} de ver una vez`, onContextmenu: (e) => e.preventDefault() },
    h('div', { class: 'pv-top' }, h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Cerrar', onClick: close }, icon('close', 26)), h('span', { class: 'once-tag' }, icon('once', 20), 'Al cerrarla desaparece')),
    h('div', { class: 'pv-stage' }, media));
  (document.getElementById('app') ?? document.body).append(layer);
  const free = pushLayer(layer, close);
  document.addEventListener('visibilitychange', onHide);
  // Con la foto ya en la pantalla, el servidor la da por vista y la borra.
  fetch(`/api/chat-once/${once.token}/seen`, { method: 'POST', keepalive: true }).catch(() => {});
}
