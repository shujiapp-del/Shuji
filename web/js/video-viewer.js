// Vídeos a pantalla completa: se pasa de uno a otro deslizando hacia arriba, y suena solo el que se ve.
import { api, bus } from './core.js';
import { h, icon } from './dom.js';
import { postCard } from './views-feed.js';

/** `posts`: los vídeos que ya hay a mano; `start`: por cuál se empieza; `tab`: de qué pestaña se piden más. */
export function openVideos(posts, start, tab) {
  const feed = h('div', { class: 'vfeed' });
  const layer = h('div', { class: 'vfull', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Vídeos' },
    feed, h('button', { class: 'icon-btn vclose', type: 'button', 'aria-label': 'Cerrar los vídeos', onClick: () => history.back() }, icon('back', 28)),
    // con ratón no se desliza: flechas a la derecha
    h('div', { class: 'vnav' }, h('button', { type: 'button', 'aria-label': 'Vídeo anterior', onClick: () => go(-1) }, icon('up', 24)), h('button', { type: 'button', 'aria-label': 'Vídeo siguiente', onClick: () => go(1) }, icon('down', 24))));
  const cards = new Map(); // pantalla -> tarjeta
  const seed = Math.random().toString(36).slice(2);
  let current = null;
  let next = 0;
  let loading = false;
  let seen = 0;

  const show = (c) => {
    if (current === c) return;
    current?.pause();
    current = c;
    c.play();
    clearTimeout(seen);
    seen = setTimeout(() => api('POST', `/api/posts/${c.post.id}/view`).catch(() => {}), 1500);
    if ([...cards.values()].indexOf(c) >= cards.size - 2) more();
  };
  const io = new IntersectionObserver((entries) => { for (const e of entries) if (e.isIntersecting) show(cards.get(e.target)); }, { root: feed, threshold: 0.6 });
  const add = (list) => {
    const have = new Set([...cards.values()].map((c) => c.post.id));
    for (const p of list) {
      if (p.kind !== 'video' || have.has(p.id)) continue;
      const slide = h('div', { class: `vslide${p.w && p.h && p.w / p.h <= 0.62 ? ' tall' : ''}` }); // los verticales llenan la pantalla
      const c = postCard(p, { root: layer, onGone: () => { io.unobserve(slide); c.destroy(); cards.delete(slide); slide.remove(); if (!cards.size) history.back(); } });
      // detrás, la portada del propio vídeo desenfocada: da color a la pantalla y rellena los apaisados
      if (p.cover) slide.append(h('img', { class: 'vback', src: p.cover, alt: '', 'aria-hidden': 'true', loading: 'lazy' }));
      slide.append(c.el);
      cards.set(slide, c);
      feed.append(slide);
      io.observe(slide);
    }
  };
  async function more() {
    if (loading || next == null) return;
    loading = true;
    try {
      const before = cards.size;
      while (next != null && cards.size === before) {
        const d = await api('GET', `/api/feed?tab=${tab}&kind=video&seed=${seed}&offset=${next}`);
        next = d.next;
        add(d.posts);
      }
    } catch { /* se vuelve a intentar al pasar al siguiente */ } finally { loading = false; }
  }

  const close = () => {
    window.removeEventListener('popstate', close);
    window.removeEventListener('hashchange', close);
    document.removeEventListener('keydown', onKey);
    io.disconnect();
    clearTimeout(seen);
    for (const c of cards.values()) c.destroy();
    layer.remove();
    bus.emit('videosclosed');
  };
  const go = (d) => feed.scrollBy({ top: d * feed.clientHeight, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  const onKey = (e) => {
    if (layer.querySelector('.sheet-wrap') || e.target.closest?.('input, textarea')) return;
    if (e.key === 'Escape') history.back();
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); go(e.key === 'ArrowDown' ? 1 : -1); }
  };
  // El botón «atrás» del móvil cierra los vídeos y deja el inicio donde estaba.
  history.pushState({ videos: true }, '');
  window.addEventListener('popstate', close);
  window.addEventListener('hashchange', close);
  document.addEventListener('keydown', onKey);
  (document.getElementById('app') ?? document.body).append(layer);
  const i = posts.findIndex((p) => p.id === start.id);
  add([start, ...posts.slice(i + 1)]);
  layer.querySelector('.vclose').focus({ preventScroll: true });
}
