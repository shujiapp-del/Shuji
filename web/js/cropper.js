// Ajustar una imagen antes de subirla: mover con el dedo (o ratón), acercar con el control o la rueda.
// Sirve para la portada (panorámica) y para la foto de perfil (redonda).
import { h, icon } from './dom.js';

/**
 * @param {File} file imagen elegida en la galería
 * @param {{aspect:number,outW:number,outH:number,round?:boolean,title?:string,maxBytes?:number}} opts
 * @returns {Promise<Blob|null>} la imagen ya recortada, o null si se cancela
 */
export async function openCropper(file, { aspect, outW, outH, round = false, title = 'Ajusta la imagen', maxBytes = 650 * 1024 }) {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) throw new Error('Usa una imagen PNG, JPG o WebP');
  let bmp;
  try {
    bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new Error('No se pudo leer esa imagen');
  }
  return new Promise((resolve) => {
    const previous = document.activeElement;
    // el marco ocupa casi toda la pantalla (como el recorte de TikTok o de la cámara del
    // teléfono), no una tarjeta pequeña flotando en medio de un fondo oscuro: así se ve mejor lo
    // que se está recortando y no "un cuadrado suelto en el medio" sin relación con el resto. Vale
    // para todas las fotos que se recortan en la app (portada, perfil, publicaciones, grupos,
    // stickers, historias), no solo para historias.
    const frameW = Math.max(120, Math.min(window.innerWidth, Math.floor((window.innerHeight - 170) * aspect)));
    const frameH = Math.round(frameW / aspect);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const canvas = h('canvas', { class: 'crop-canvas', width: String(Math.round(frameW * dpr)), height: String(Math.round(frameH * dpr)), role: 'img', 'aria-label': 'Vista previa: arrastra para mover la imagen', tabindex: '0' });
    canvas.style.width = `${frameW}px`;
    canvas.style.height = `${frameH}px`;
    const ctx = canvas.getContext('2d');
    const base = Math.max(frameW / bmp.width, frameH / bmp.height); // la imagen siempre llena el marco
    let zoom = 1;
    let cx = bmp.width / 2; // punto de la imagen que queda en el centro del marco
    let cy = bmp.height / 2;

    const clamp = () => {
      const s = base * zoom;
      const halfW = frameW / 2 / s;
      const halfH = frameH / 2 / s;
      cx = Math.min(bmp.width - halfW, Math.max(halfW, cx));
      cy = Math.min(bmp.height - halfH, Math.max(halfH, cy));
    };
    const draw = () => {
      clamp();
      const s = base * zoom;
      ctx.fillStyle = '#0B0B0F';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(bmp, cx - frameW / 2 / s, cy - frameH / 2 / s, frameW / s, frameH / s, 0, 0, canvas.width, canvas.height);
    };

    // arrastrar
    let drag = null;
    canvas.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY }; canvas.setPointerCapture(e.pointerId); });
    canvas.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const s = base * zoom;
      cx -= (e.clientX - drag.x) / s;
      cy -= (e.clientY - drag.y) / s;
      drag = { x: e.clientX, y: e.clientY };
      draw();
    });
    for (const ev of ['pointerup', 'pointercancel']) canvas.addEventListener(ev, () => { drag = null; });
    canvas.addEventListener('wheel', (e) => { e.preventDefault(); setZoom(zoom * (e.deltaY < 0 ? 1.08 : 0.93)); }, { passive: false });
    canvas.addEventListener('keydown', (e) => {
      const step = 24 / (base * zoom);
      const moves = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
      if (moves[e.key]) { e.preventDefault(); cx += moves[e.key][0]; cy += moves[e.key][1]; draw(); }
    });

    const slider = h('input', { class: 'crop-zoom', type: 'range', min: '1', max: '4', step: '0.01', value: '1', 'aria-label': 'Acercar' });
    const setZoom = (z) => { zoom = Math.min(4, Math.max(1, z)); slider.value = String(zoom); draw(); };
    slider.addEventListener('input', () => setZoom(Number(slider.value)));

    const done = (blob) => {
      document.removeEventListener('keydown', onKey);
      layer.remove();
      bmp.close?.();
      previous?.focus?.();
      resolve(blob);
    };
    const onKey = (e) => e.key === 'Escape' && done(null);
    const ok = h('button', { class: 'btn primary', type: 'button', onClick: async () => {
      ok.disabled = true;
      const s = base * zoom;
      const out = document.createElement('canvas');
      out.width = outW;
      out.height = outH;
      out.getContext('2d').drawImage(bmp, cx - frameW / 2 / s, cy - frameH / 2 / s, frameW / s, frameH / s, 0, 0, outW, outH);
      for (const q of [0.88, 0.76, 0.64, 0.52]) {
        const blob = await new Promise((r) => out.toBlob(r, 'image/jpeg', q));
        if (blob && blob.size <= maxBytes) return done(blob);
      }
      ok.disabled = false;
      resolve(null);
      layer.remove();
    } }, 'Usar esta imagen');

    const layer = h('div', { class: 'crop-layer', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h('div', { class: 'crop-head' }, h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Cancelar', onClick: () => done(null) }, icon('close')), h('h2', null, title)),
      h('div', { class: 'crop-stage' },
        h('div', { class: `crop-frame${round ? ' round' : ''}` }, canvas)),
      h('div', { class: 'crop-bottom' },
        h('p', { class: 'hint' }, 'Arrastra para mover y usa el control para acercar.'),
        h('div', { class: 'crop-zoomrow' }, h('span', { 'aria-hidden': 'true' }, '−'), slider, h('span', { 'aria-hidden': 'true' }, '+')),
        h('div', { class: 'crop-actions' }, h('button', { class: 'btn line', type: 'button', onClick: () => done(null) }, 'Cancelar'), ok)));
    document.addEventListener('keydown', onKey);
    (document.getElementById('app') ?? document.body).append(layer);
    draw();
    canvas.focus();
  });
}
