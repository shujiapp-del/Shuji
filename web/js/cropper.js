// Ajustar una imagen antes de subirla. Dos modelos, según qué se está ajustando:
// - Foto de perfil e icono de grupo (redondos): arrastrar con el dedo y pellizcar para acercar,
//   como en TikTok — tiene sentido mover la propia foto porque el marco es pequeño y fijo.
// - Todo lo demás (portada, publicaciones, historias, stickers): un recuadro de recorte con un
//   tirador en cada lado — se ve la foto entera y se ajusta el recuadro, más simple y preciso
//   que mover la imagen por debajo de un marco invisible.
import { h, icon } from './dom.js';
import { pushLayer } from './layers.js';

/**
 * @param {File} file imagen elegida en la galería
 * @param {{aspect:number|'auto',outW?:number,outH?:number,round?:boolean,title?:string,maxBytes?:number}} opts
 *   `aspect: 'auto'` (publicaciones): en vez de forzar un recorte fijo que siempre recorta algo de
 *   la foto (una horizontal perdía los lados, una cuadrada perdía arriba/abajo — "se ve
 *   entrecortada"), el marco toma la proporción real de la foto, recortada solo lo justo para caer
 *   dentro del mismo rango que ya acepta el feed (entre 4:5 vertical y 16:9 apaisada, igual que
 *   Instagram). outW/outH se vuelven opcionales con 'auto': se calculan para esa proporción.
 * @returns {Promise<Blob|null>} la imagen ya recortada, o null si se cancela
 */
export async function openCropper(file, { aspect, outW, outH, round = false, title = 'Ajusta la imagen', maxBytes = 650 * 1024 }) {
  let bmp;
  try {
    bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new Error('Este aparato no puede abrir esa imagen. Prueba con una JPG o PNG.');
  }
  if (aspect === 'auto') {
    aspect = Math.min(1.78, Math.max(0.8, bmp.width / bmp.height));
    outW = Math.min(1440, bmp.width); // ni se agranda una pequeña ni se pierde calidad en una grande
    outH = Math.round(outW / aspect);
  }
  return round
    ? openMoveCropper(bmp, { aspect, outW, outH, round, title, maxBytes })
    : openBoxCropper(bmp, { aspect, outW, outH, title, maxBytes });
}

// Cierra el diálogo y limpia listeners/foco, compartido por los dos modelos.
function mountLayer(layer, onEscape) {
  const previous = document.activeElement;
  (document.getElementById('app') ?? document.body).append(layer);
  const free = pushLayer(layer, onEscape);
  return () => {
    free();
    layer.remove();
    previous?.focus?.();
  };
}

async function encode(bmp, sx, sy, sw, sh, outW, outH, maxBytes) {
  const out = document.createElement('canvas');
  out.width = outW;
  out.height = outH;
  // El recuadro se mide en píxeles de pantalla y puede salirse medio píxel de la foto: ahí el navegador mezcla con
  // transparente y el JPEG sale con una raya negra en el borde. Se ajusta a píxeles enteros de dentro.
  const x0 = Math.max(0, Math.ceil(sx - 0.01));
  const y0 = Math.max(0, Math.ceil(sy - 0.01));
  const x1 = Math.max(x0 + 1, Math.min(bmp.width, Math.floor(sx + sw + 0.01)));
  const y1 = Math.max(y0 + 1, Math.min(bmp.height, Math.floor(sy + sh + 0.01)));
  const ctx = out.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = '#fff'; // un PNG transparente tampoco debe quedar negro
  ctx.fillRect(0, 0, outW, outH);
  ctx.drawImage(bmp, x0, y0, x1 - x0, y1 - y0, 0, 0, outW, outH);
  for (const q of [0.88, 0.76, 0.64, 0.52]) {
    const blob = await new Promise((r) => out.toBlob(r, 'image/jpeg', q));
    if (blob && blob.size <= maxBytes) return blob;
  }
  return null;
}

// Modelo "TikTok": la foto llena siempre un marco fijo (redondo), se arrastra con un dedo y se
// pellizca con dos para acercar — usado solo para la foto de perfil y el icono de grupo.
function openMoveCropper(bmp, { aspect, outW, outH, round, title, maxBytes }) {
  return new Promise((resolve) => {
    // El recorte redondo (foto de perfil) deja aire a los lados: si no, el círculo tocaba los bordes de la pantalla.
    const sideGap = round ? 48 : 0;
    const frameW = Math.max(120, Math.min(window.innerWidth - sideGap, Math.floor((window.innerHeight - 170) * aspect)));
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
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(bmp, cx - frameW / 2 / s, cy - frameH / 2 / s, frameW / s, frameH / s, 0, 0, canvas.width, canvas.height);
    };

    const frame = h('div', { class: `crop-frame${round ? ' round' : ''}` }, canvas, h('div', { class: 'crop-grid', 'aria-hidden': 'true' }));
    const pts = new Map(); // pointerId -> {x,y}, para distinguir arrastrar (1 dedo) de pellizcar (2)
    let drag = null;
    let pinch = null; // {dist, zoom} al empezar a pellizcar
    const setZoom = (z) => { zoom = Math.min(4, Math.max(1, z)); draw(); };
    const showGrid = (on) => frame.classList.toggle('active', on);
    const dist2 = () => { const [a, b] = [...pts.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
    canvas.addEventListener('pointerdown', (e) => {
      canvas.setPointerCapture(e.pointerId);
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      showGrid(true);
      if (pts.size === 2) { pinch = { dist: dist2(), zoom }; drag = null; }
      else if (pts.size === 1) drag = { x: e.clientX, y: e.clientY };
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!pts.has(e.pointerId)) return;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size === 2 && pinch) {
        setZoom(pinch.zoom * (dist2() / pinch.dist));
      } else if (pts.size === 1 && drag) {
        const s = base * zoom;
        cx -= (e.clientX - drag.x) / s;
        cy -= (e.clientY - drag.y) / s;
        drag = { x: e.clientX, y: e.clientY };
        draw();
      }
    });
    for (const ev of ['pointerup', 'pointercancel']) canvas.addEventListener(ev, (e) => {
      pts.delete(e.pointerId);
      if (pts.size < 2) pinch = null;
      drag = pts.size === 1 ? [...pts.values()][0] : null;
      if (pts.size === 0) showGrid(false);
    });
    canvas.addEventListener('wheel', (e) => { e.preventDefault(); setZoom(zoom * (e.deltaY < 0 ? 1.08 : 0.93)); }, { passive: false });
    canvas.addEventListener('keydown', (e) => {
      const step = 24 / (base * zoom);
      const moves = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
      if (moves[e.key]) { e.preventDefault(); cx += moves[e.key][0]; cy += moves[e.key][1]; draw(); }
      if (e.key === '+' || e.key === '=') setZoom(zoom * 1.1);
      if (e.key === '-') setZoom(zoom * 0.9);
    });

    let unmount;
    const done = (blob) => { bmp.close?.(); unmount(); resolve(blob); };
    const ok = h('button', { class: 'btn primary', type: 'button', onClick: async () => {
      ok.disabled = true;
      const s = base * zoom;
      const blob = await encode(bmp, cx - frameW / 2 / s, cy - frameH / 2 / s, frameW / s, frameH / s, outW, outH, maxBytes);
      if (blob) return done(blob);
      ok.disabled = false;
    } }, 'Usar esta imagen');

    const layer = h('div', { class: 'crop-layer', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h('div', { class: 'crop-head' }, h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Cancelar', onClick: () => done(null) }, icon('close')), h('h2', null, title)),
      h('div', { class: 'crop-stage' }, frame),
      h('div', { class: 'crop-bottom' },
        h('p', { class: 'hint' }, 'Arrastra para mover. Pellizca con dos dedos (o la rueda del ratón) para acercar.'),
        h('div', { class: 'crop-actions' }, h('button', { class: 'btn line', type: 'button', onClick: () => done(null) }, 'Cancelar'), ok)));
    unmount = mountLayer(layer, () => done(null));
    draw();
    canvas.focus();
  });
}

// Recuadro de recorte con un tirador en cada lado: la foto se ve entera y fija, y se ajusta el
// recuadro (acercándolo desde cualquier lado, o moviéndolo arrastrando dentro). Usado para todo
// lo que no sea foto de perfil / icono de grupo.
function openBoxCropper(bmp, { aspect, outW, outH, title, maxBytes }) {
  return new Promise((resolve) => {
    const maxW = Math.min(window.innerWidth - 32, 560);
    const maxH = window.innerHeight - 230;
    const scale = Math.min(maxW / bmp.width, maxH / bmp.height, 1.5);
    const dispW = Math.max(60, Math.round(bmp.width * scale));
    const dispH = Math.max(60, Math.round(bmp.height * scale));
    const dpr = Math.min(2, window.devicePixelRatio || 1);

    const canvas = h('canvas', { class: 'crop-canvas', width: String(Math.round(dispW * dpr)), height: String(Math.round(dispH * dpr)), role: 'img', 'aria-label': 'Vista previa de la imagen' });
    canvas.style.width = `${dispW}px`;
    canvas.style.height = `${dispH}px`;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bmp, 0, 0, dispW, dispH);

    const minSize = Math.min(dispW, dispH, 72);
    let bw, bh;
    if (aspect <= dispW / dispH) { bh = dispH; bw = bh * aspect; } else { bw = dispW; bh = bw / aspect; }
    let bx = (dispW - bw) / 2;
    let by = (dispH - bh) / 2;

    const clampBox = () => {
      bw = Math.min(dispW, Math.max(minSize * aspect, bw));
      bh = bw / aspect;
      if (bh > dispH) { bh = dispH; bw = bh * aspect; }
      bx = Math.min(dispW - bw, Math.max(0, bx));
      by = Math.min(dispH - bh, Math.max(0, by));
    };
    const corners = ['tl', 'tr', 'bl', 'br'].map((c) => h('div', { class: `crop-corner crop-corner-${c}`, 'aria-hidden': 'true' }));
    const grid = h('div', { class: 'crop-box-grid', 'aria-hidden': 'true' });
    const box = h('div', { class: 'crop-box' }, grid, ...corners);
    const paint = () => {
      clampBox();
      box.style.left = `${bx}px`;
      box.style.top = `${by}px`;
      box.style.width = `${bw}px`;
      box.style.height = `${bh}px`;
    };

    // Un tirador por lado: arrastrarlo acerca/aleja el recuadro (lo escala desde su propio
    // centro, manteniendo la proporción), como "acercar y recortar" en vez de mover la foto.
    const sides = ['top', 'right', 'bottom', 'left'];
    const handles = sides.map((side) => h('div', { class: `crop-handle crop-handle-${side}`, role: 'slider', 'aria-label': `Ajustar el recorte por ${side === 'top' ? 'arriba' : side === 'bottom' ? 'abajo' : side === 'left' ? 'la izquierda' : 'la derecha'}`, tabindex: '0' }));
    let resize = null; // {cx0, cy0, w0, h0, side}
    handles.forEach((handle, i) => {
      const side = sides[i];
      handle.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        handle.setPointerCapture(e.pointerId);
        handle.classList.add('dragging');
        box.classList.add('resizing');
        resize = { startX: e.clientX, startY: e.clientY, cx0: bx + bw / 2, cy0: by + bh / 2, w0: bw, h0: bh, side };
      });
      handle.addEventListener('pointermove', (e) => {
        if (!resize) return;
        const dx = e.clientX - resize.startX;
        const dy = e.clientY - resize.startY;
        let delta = 0;
        if (side === 'right') delta = dx;
        else if (side === 'left') delta = -dx;
        else if (side === 'bottom') delta = dy;
        else delta = -dy;
        let newW, newH;
        if (side === 'left' || side === 'right') { newW = resize.w0 + 2 * delta; newH = newW / aspect; }
        else { newH = resize.h0 + 2 * delta; newW = newH * aspect; }
        bw = newW; bh = newH;
        bx = resize.cx0 - bw / 2;
        by = resize.cy0 - bh / 2;
        paint();
      });
      for (const ev of ['pointerup', 'pointercancel']) handle.addEventListener(ev, () => {
        resize = null;
        handle.classList.remove('dragging');
        box.classList.remove('resizing');
      });
      handle.addEventListener('keydown', (e) => {
        const step = 16;
        const grow = { ArrowRight: side === 'right', ArrowDown: side === 'bottom', ArrowLeft: side === 'left', ArrowUp: side === 'top' };
        const shrink = { ArrowLeft: side === 'right', ArrowUp: side === 'bottom', ArrowRight: side === 'left', ArrowDown: side === 'top' };
        if (!(e.key in grow)) return;
        e.preventDefault();
        const delta = grow[e.key] ? step : shrink[e.key] ? -step : 0;
        if (!delta) return;
        const cx0 = bx + bw / 2, cy0 = by + bh / 2;
        if (side === 'left' || side === 'right') { bw += 2 * delta; bh = bw / aspect; }
        else { bh += 2 * delta; bw = bh * aspect; }
        bx = cx0 - bw / 2; by = cy0 - bh / 2;
        paint();
      });
    });
    box.append(...handles);

    // Arrastrar dentro del recuadro (no en un tirador) lo mueve sobre la foto.
    let drag = null;
    box.addEventListener('pointerdown', (e) => {
      if (e.target !== box) return;
      box.setPointerCapture(e.pointerId);
      box.classList.add('dragging');
      drag = { x: e.clientX, y: e.clientY, bx0: bx, by0: by };
    });
    box.addEventListener('pointermove', (e) => {
      if (!drag) return;
      bx = drag.bx0 + (e.clientX - drag.x);
      by = drag.by0 + (e.clientY - drag.y);
      paint();
    });
    for (const ev of ['pointerup', 'pointercancel']) box.addEventListener(ev, () => { drag = null; box.classList.remove('dragging'); });

    let unmount;
    const done = (blob) => { bmp.close?.(); unmount(); resolve(blob); };
    const ok = h('button', { class: 'btn primary', type: 'button', onClick: async () => {
      ok.disabled = true;
      const blob = await encode(bmp, bx / scale, by / scale, bw / scale, bh / scale, outW, outH, maxBytes);
      if (blob) return done(blob);
      ok.disabled = false;
    } }, 'Usar esta imagen');

    const stage = h('div', { class: 'crop-stage crop-stage-box' }, h('div', { class: 'crop-boxwrap', style: `width:${dispW}px;height:${dispH}px` }, canvas, box));
    const layer = h('div', { class: 'crop-layer', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h('div', { class: 'crop-head' }, h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Cancelar', onClick: () => done(null) }, icon('close')), h('h2', null, title)),
      stage,
      h('div', { class: 'crop-bottom' },
        h('p', { class: 'hint' }, 'Arrastra los lados del recuadro para recortar. Arrastra dentro para moverlo.'),
        h('div', { class: 'crop-actions' }, h('button', { class: 'btn line', type: 'button', onClick: () => done(null) }, 'Cancelar'), ok)));
    unmount = mountLayer(layer, () => done(null));
    paint();
  });
}
