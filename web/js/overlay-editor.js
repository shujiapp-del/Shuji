// Motor de edición de superposiciones (texto, stickers, dibujo, filtros), compartido entre el editor de
// historias (story-editor.js) y el editor de publicaciones. Aquí vive todo lo que NO depende de "historia"
// (nada de audiencia, menciones, canción, audio ni pegatinas interactivas): el modelo de elementos, cómo se
// dibujan, la interacción en el lienzo (arrastrar, pellizcar, girar) y los paneles de texto/stickers/dibujo.
// Cada consumidor añade encima sus propios tipos de elemento y paneles si los necesita.
import { api, store } from './core.js';
import { FILTERS, filtered } from './story-filters.js';
import { getMyStickers, openStickerMaker } from './mystickers.js';
import { avatar, h, icon, toast } from './dom.js';

export const COLORS = ['#FFFFFF', '#111111', '#FFD60A', '#FF6FA5', '#4FD1FF', '#5BE37D', '#FF9A3D', '#A98BFF'];
// Ampliado (11-dic) de 7 a 9 estilos: "Título" (reusa Poppins, ya instalada en el proyecto para los
// "momentos grandes" del resto de la app) y "Contorno" (letra gruesa con borde, el típico estilo
// "remera/meme" que Instagram/CapCut ya tienen y aquí faltaba) — los dos cubren un hueco real, no son
// una variación tibia de uno ya existente.
export const TEXT_STYLES = [['classic', 'Clásico'], ['neon', 'Neón'], ['dark', 'Oscuro'], ['bold', 'Negrita'], ['italic', 'Cursiva'], ['mono', 'Máquina'], ['arc', 'Curvo'], ['display', 'Título'], ['outline', 'Contorno']];
const SANS = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
const FONTS = {
  classic: [`700 34px ${SANS}`, 34], neon: [`600 36px ${SANS}`, 36], dark: [`600 30px ${SANS}`, 30], bold: [`900 44px ${SANS}`, 44],
  italic: [`italic 600 38px Georgia, "Times New Roman", serif`, 38], mono: [`600 30px ui-monospace, Menlo, Consolas, monospace`, 30], arc: [`800 34px ${SANS}`, 34],
  display: [`700 36px 'Poppins', ${SANS}`, 36], outline: [`800 40px ${SANS}`, 40],
};
const EMOJI_FONT = '"Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';
// Ampliado (11-dic) de 48 a 103, para no quedarse corto frente al selector de stickers de Instagram/CapCut
// (sin llegar a inventar categorías con pestañas, que sería un cambio de interfaz más grande y arriesgado
// que lo pedido): caras y reacciones, manos, corazones/símbolos, clima y naturaleza, comida, y actividades
// y objetos, en ese orden dentro de la misma rejilla ya existente.
export const EMOJIS = [
  '❤️', '🔥', '😂', '😍', '😎', '🥹', '😭', '🥳', '🤩', '😘', '😴', '😅', '🤭', '🙄', '😏', '😳', '🥰', '😇', '🤗', '🤯', '🤔', '🙈', '😤', '🫠', '💀', '👻', '🤡',
  '👏', '🙌', '💪', '🙏', '👀', '👍', '👎', '🫶', '🤝', '✌️',
  '💯', '💜', '💙', '🖤', '🤍', '💔', '✨', '💫', '👑', '🏆',
  '🎉', '🎊', '🎁', '🎈', '🎂',
  '🌈', '☀️', '🌙', '⭐', '🌟', '🌊', '🏖️', '🌸', '🌻', '🍀', '🌺', '🌍', '⚡', '🪩',
  '🍕', '🍰', '🍉', '🍓', '🍿', '🍔', '🍟', '🍩', '🍫', '🥤', '☕',
  '✈️', '🚗', '🚀', '📍', '🎮', '📚', '🎧', '🎵', '🎤', '📸', '🖼️', '💡', '🔑', '💸', '📈',
  '🐶', '🐱', '🦋', '🐼', '🐸', '🦄',
  '⚽', '🏀', '🏈', '🎯', '🎲',
];
export const uid = (() => { let n = 0; return () => ++n; })();

export const lum = (hex) => { const n = parseInt(hex.slice(1), 16); return (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255; };
export function rrect(ctx, x, y, w, hh, r) { ctx.beginPath(); ctx.roundRect(x, y, w, hh, r); }

// ---------- texto ----------
function wrap(ctx, text, maxW) {
  const out = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const t = line ? `${line} ${word}` : word;
      if (ctx.measureText(t).width > maxW && line) { out.push(line); line = word; } else line = t;
    }
    out.push(line);
  }
  return out.slice(0, 7);
}
export function textLayout(ctx, it) {
  const [font, size] = FONTS[it.style] ?? FONTS.classic;
  ctx.font = font;
  if (it.style === 'arc') {
    const t = it.text.replace(/\s+/g, ' ').trim();
    const w = Math.min(300, ctx.measureText(t).width);
    const R = Math.max(110, w * 0.75);
    const a = Math.min(Math.PI * 1.2, w / R);
    const sag = R * (1 - Math.cos(a / 2));
    return { arc: true, t, w, R, a, h: size * 1.3 + sag, size, sag, pad: 6 };
  }
  const lines = wrap(ctx, it.text, 290);
  const lh = size * 1.22;
  const w = Math.max(...lines.map((l) => ctx.measureText(l).width), 10);
  const pad = it.style === 'dark' || it.style === 'mono' ? 14 : 6;
  return { lines, lh, w: w + pad * 2, h: lines.length * lh + pad * 2, pad, size };
}
export function drawText(ctx, it) {
  const L = textLayout(ctx, it);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = FONTS[it.style][0];
  const c = it.color;
  if (it.style === 'arc') {
    const cy = L.R - L.sag / 2;
    const chars = [...L.t];
    const widths = chars.map((ch) => ctx.measureText(ch).width);
    const total = widths.reduce((x, y) => x + y, 0) || 1;
    const place = [];
    let ang = -L.a / 2;
    chars.forEach((ch, i) => {
      const part = (widths[i] / total) * L.a;
      place.push({ ch, th: ang + part / 2 - Math.PI / 2 });
      ang += part;
    });
    // Igual que el resto de estilos: primero el halo oscuro de todas las letras y después las letras,
    // para que la sombra no quede pintada encima de las letras vecinas.
    ctx.lineJoin = 'round'; ctx.lineWidth = L.size * 0.14; ctx.strokeStyle = 'rgba(0,0,0,.30)';
    ctx.shadowColor = 'rgba(0,0,0,.42)'; ctx.shadowBlur = 10; ctx.shadowOffsetY = 2;
    for (const pass of ['halo', 'letras']) {
      if (pass === 'letras') { ctx.shadowColor = 'transparent'; ctx.fillStyle = c; }
      for (const { ch, th } of place) {
        ctx.save();
        ctx.translate(Math.cos(th) * L.R, cy + Math.sin(th) * L.R);
        ctx.rotate(th + Math.PI / 2);
        if (pass === 'halo') ctx.strokeText(ch, 0, 0); else ctx.fillText(ch, 0, 0);
        ctx.restore();
      }
    }
    return;
  }
  const y0 = -((L.lines.length - 1) * L.lh) / 2;
  if (it.style === 'dark' || it.style === 'mono') {
    ctx.fillStyle = it.style === 'dark' ? 'rgba(8,8,14,.72)' : c;
    rrect(ctx, -L.w / 2, -L.h / 2, L.w, L.h, it.style === 'dark' ? 22 : 10);
    ctx.fill();
    ctx.fillStyle = it.style === 'dark' ? c : lum(c) > 0.55 ? '#111' : '#fff';
    L.lines.forEach((l, i) => ctx.fillText(l, 0, y0 + i * L.lh));
    return;
  }
  if (it.style === 'outline') {
    ctx.lineJoin = 'round'; ctx.miterLimit = 2;
    ctx.lineWidth = L.size * 0.16;
    ctx.strokeStyle = lum(c) > 0.55 ? '#111' : '#fff';
    ctx.fillStyle = c;
    L.lines.forEach((l, i) => { ctx.strokeText(l, 0, y0 + i * L.lh); ctx.fillText(l, 0, y0 + i * L.lh); });
    return;
  }
  if (it.style === 'neon') {
    const glow = c === '#FFFFFF' ? '#8FB8FF' : c;
    // Halo oscuro fino debajo del resplandor: el neón blanco se perdía en cielos, sol y nieve claros.
    // Va antes del resplandor y de las letras, que cubren su parte interior: solo queda el borde exterior.
    ctx.save();
    ctx.shadowBlur = 0;
    ctx.lineJoin = 'round';
    ctx.lineWidth = L.size * 0.18;
    ctx.strokeStyle = 'rgba(0,0,0,.5)';
    L.lines.forEach((l, i) => ctx.strokeText(l, 0, y0 + i * L.lh));
    ctx.restore();
    ctx.shadowColor = glow;
    for (const b of [30, 16, 8]) { ctx.shadowBlur = b; ctx.fillStyle = '#fff'; L.lines.forEach((l, i) => ctx.fillText(l, 0, y0 + i * L.lh)); }
    ctx.shadowBlur = 0;
    ctx.fillStyle = c === '#FFFFFF' ? '#fff' : c;
    ctx.globalAlpha = 0.55;
    L.lines.forEach((l, i) => ctx.fillText(l, 0, y0 + i * L.lh));
    ctx.globalAlpha = 1;
    return;
  }
  // Halo oscuro fino detrás de las letras: el texto claro sigue leyéndose sobre cielos, sol y nieve
  // claros (antes solo tenía una sombra suave, que se perdía en esos fondos). Se restaura el estado del canvas.
  const lines = it.style === 'bold' ? L.lines.map((l) => l.toUpperCase()) : L.lines;
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineWidth = L.size * 0.14;
  ctx.strokeStyle = 'rgba(0,0,0,.30)';
  ctx.shadowColor = 'rgba(0,0,0,.42)'; ctx.shadowBlur = 10; ctx.shadowOffsetY = 2;
  lines.forEach((l, i) => ctx.strokeText(l, 0, y0 + i * L.lh));
  ctx.shadowColor = 'transparent';
  ctx.fillStyle = c;
  lines.forEach((l, i) => ctx.fillText(l, 0, y0 + i * L.lh));
  ctx.restore();
}

// ---------- elementos reutilizables: texto, emoji, imagen (sticker) ----------
export function sizeOf(ctx, it) {
  switch (it.type) {
    case 'text': { const L = textLayout(ctx, it); return [L.w, L.h]; }
    case 'emoji': return [92, 92];
    case 'img': return [it.w, it.h];
    default: return [10, 10];
  }
}
export function drawItem(ctx, it, S) {
  ctx.save();
  ctx.translate(it.x * S, it.y * S);
  ctx.rotate(it.rot);
  ctx.scale(it.scale * S, it.scale * S);
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  if (it.type === 'text') drawText(ctx, it);
  else if (it.type === 'emoji') { ctx.font = `72px ${EMOJI_FONT}`; ctx.fillText(it.char, 0, 4); }
  else if (it.type === 'img') { ctx.shadowColor = 'rgba(0,0,0,.25)'; ctx.shadowBlur = 10; ctx.shadowOffsetY = 3; ctx.drawImage(it.bmp, -it.w / 2, -it.h / 2, it.w, it.h); }
  ctx.restore();
}
export function clip(ctx, t, max) {
  if (ctx.measureText(t).width <= max) return t;
  let s = t;
  while (s.length > 1 && ctx.measureText(`${s}…`).width > max) s = s.slice(0, -1);
  return `${s}…`;
}
export function drawStrokes(ctx, strokes, S) {
  ctx.save();
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  for (const st of strokes) {
    ctx.strokeStyle = st.c; ctx.fillStyle = st.c; ctx.lineWidth = st.w * S;
    const p = st.pts;
    if (p.length === 1) { ctx.beginPath(); ctx.arc(p[0][0] * S, p[0][1] * S, (st.w * S) / 2, 0, Math.PI * 2); ctx.fill(); continue; }
    ctx.beginPath(); ctx.moveTo(p[0][0] * S, p[0][1] * S);
    for (let i = 1; i < p.length - 1; i++) ctx.quadraticCurveTo(p[i][0] * S, p[i][1] * S, ((p[i][0] + p[i + 1][0]) / 2) * S, ((p[i][1] + p[i + 1][1]) / 2) * S);
    ctx.lineTo(p[p.length - 1][0] * S, p[p.length - 1][1] * S);
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * Editor de superposiciones reutilizable: dado un ImageBitmap ya recortado al tamaño final, muestra un lienzo
 * con herramientas de filtro, texto, stickers y dibujo a mano, y devuelve (por `onDone`) un blob de imagen con
 * todo compuesto, igual que "lo que ves es lo que se publica" en historias. `onCancel` se llama si cierra sin
 * aplicar nada.
 */
export function openOverlayEditor(photo, { title = 'Editar foto', doneLabel = 'Listo', filters = true, imageMaxKb = 1400, round = false, onDone, onCancel } = {}) {
  const previous = document.activeElement;
  const LW = 360;
  const LH = Math.round((LW * photo.height) / photo.width);
  const PS = Math.min(3, Math.max(1, Math.round(1080 / LW))) || 2;
  const ES = photo.width / LW; // escala al tamaño real de la foto
  let filterId = 'none';
  // Poppins ya está instalada en el proyecto (se usa en el resto de la app para "momentos grandes"), pero
  // el lienzo necesita tenerla cargada de verdad antes de dibujar con ella (el CSS por sí solo no garantiza
  // que esté lista para <canvas>) — si al abrir el editor todavía no había cargado, se vuelve a pintar en
  // cuanto esté lista, y el "Usar foto"/"Listo" final espera a que lo esté antes de componer la imagen.
  const fontsReady = document.fonts?.load ? document.fonts.load("700 36px 'Poppins'").catch(() => {}) : Promise.resolve();
  const strokes = [];
  let drawColor = '#FFFFFF';
  let drawSize = 7;
  let curStroke = null;
  let sel = null;
  const items = [];
  let bgPrev = filtered(photo, LW * PS, LH * PS, filterId);

  // ----- deshacer/rehacer (Ctrl+Z / Ctrl+Shift+Z o Ctrl+Y): un paso por acción real, no por cada
  // píxel de un arrastre — se agrupan los gestos continuos (arrastrar la barra de tamaño, la rueda
  // del ratón, mantener una flecha) en un solo paso mientras se repiten en menos de 700ms seguidos.
  const undoStack = []; const redoStack = [];
  let lastGestureKind = null; let lastGestureAt = 0;
  const cloneItems = (arr) => arr.map((it) => ({ ...it }));
  const cloneStrokes = (arr) => arr.map((s) => ({ ...s, pts: s.pts.map((p) => [p[0], p[1]]) }));
  const snapshot = () => ({ items: cloneItems(items), strokes: cloneStrokes(strokes), filterId, selId: sel?.id ?? null });
  function pushSnapshot(snap) {
    redoStack.length = 0;
    undoStack.push(snap);
    if (undoStack.length > 60) undoStack.shift();
    updateUndoUi();
  }
  // para una acción puntual (añadir, borrar, elegir filtro, girar…): guarda siempre y rompe
  // cualquier agrupación de gesto en curso
  function commitNow() { pushSnapshot(snapshot()); lastGestureKind = null; lastGestureAt = 0; }
  // para un gesto que se repite rápido (deslizar el tamaño, la rueda, mantener una flecha): un solo
  // paso de deshacer por ráfaga, no uno por cada tic
  function commitGesture(kind) {
    const now = Date.now();
    if (kind === lastGestureKind && now - lastGestureAt < 700) { lastGestureAt = now; return; }
    pushSnapshot(snapshot());
    lastGestureKind = kind; lastGestureAt = now;
  }
  function restore(snap) {
    items.length = 0; items.push(...cloneItems(snap.items));
    strokes.length = 0; strokes.push(...cloneStrokes(snap.strokes));
    filterId = snap.filterId;
    sel = snap.selId != null ? items.find((it) => it.id === snap.selId) ?? null : null;
    lastGestureKind = null; lastGestureAt = 0;
    rebuildBg();
    paintContext();
  }
  function doUndo() {
    if (!undoStack.length) return;
    redoStack.push(snapshot());
    restore(undoStack.pop());
    updateUndoUi();
  }
  function doRedo() {
    if (!redoStack.length) return;
    undoStack.push(snapshot());
    restore(redoStack.pop());
    updateUndoUi();
  }
  function updateUndoUi() {
    if (undoBtn) undoBtn.disabled = !undoStack.length;
    if (redoBtn) redoBtn.disabled = !redoStack.length;
  }

  const canvas = h('canvas', { class: 'ecanvas', width: String(LW * PS), height: String(LH * PS), tabindex: '0', role: 'img', 'aria-label': 'Tu foto. Arrastra los elementos para moverlos; con el teclado, flechas para mover, + y − para el tamaño y Suprimir para quitar.' });
  // Foto de perfil: la vista previa se ve circular, igual que se verá al final (antes se veía un rectángulo).
  if (round) canvas.classList.add('round');
  const ctx = canvas.getContext('2d');
  const trash = h('div', { class: 'etrash', 'aria-hidden': 'true' }, icon('trash', 22));
  // la caja de .estage trae una altura fija en CSS (pensada para el 9:16 de las historias), así que aquí se
  // sobreescribe a "automática" para que la relación de aspecto real de la foto (cuadrada, apaisada, lo que sea)
  // mande de verdad y no se vea estirada ni aplastada mientras se edita
  const stage = h('div', { class: 'estage', style: { 'aspect-ratio': `${LW} / ${LH}`, flex: 'none', height: 'auto', 'min-height': '0', 'max-height': 'none', width: `min(100% - 24px, ${(54 * LW / LH).toFixed(2)}vh)` } }, canvas, trash);

  function redraw() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bgPrev, 0, 0, canvas.width, canvas.height);
    for (const it of items) drawItem(ctx, it, PS);
    drawStrokes(ctx, strokes, PS);
    if (sel) {
      const [w, hh] = sizeOf(ctx, sel);
      ctx.save();
      ctx.translate(sel.x * PS, sel.y * PS); ctx.rotate(sel.rot); ctx.scale(sel.scale * PS, sel.scale * PS);
      ctx.setLineDash([6, 5]); ctx.lineWidth = 1.6 / sel.scale; ctx.strokeStyle = 'rgba(255,255,255,.95)'; ctx.shadowColor = 'rgba(0,0,0,.5)'; ctx.shadowBlur = 3;
      rrect(ctx, -w / 2 - 6, -hh / 2 - 6, w + 12, hh + 12, 14); ctx.stroke();
      ctx.restore();
    }
  }
  function rebuildBg() { bgPrev = filtered(photo, LW * PS, LH * PS, filterId); redraw(); }

  // ----- interacción en el lienzo (idéntica a historias) -----
  const pts = new Map();
  let drag = null; let pinch = null; let moved = 0; let downAt = 0;
  // el estado "de antes" de un arrastre/pellizco se guarda al tocar, pero solo se manda de verdad al
  // historial de deshacer si de verdad llega a moverse algo — un simple toque para seleccionar no
  // debería gastar un paso de deshacer
  let pendingGestureSnap = null; let gestureSnapPushed = false;
  const toL = (e) => { const r = canvas.getBoundingClientRect(); return [((e.clientX - r.left) / r.width) * LW, ((e.clientY - r.top) / r.height) * LH]; };
  const hit = (x, y) => {
    for (let i = items.length - 1; i >= 0; i--) {
      const it = items[i];
      const [w, hh] = sizeOf(ctx, it);
      const dx = x - it.x; const dy = y - it.y;
      const c = Math.cos(-it.rot); const s = Math.sin(-it.rot);
      const lx = (dx * c - dy * s) / it.scale; const ly = (dx * s + dy * c) / it.scale;
      if (Math.abs(lx) <= w / 2 + 8 && Math.abs(ly) <= hh / 2 + 8) return it;
    }
    return null;
  };
  const overTrash = (e) => { const r = trash.getBoundingClientRect(); return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom; };
  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    if (mode === 'draw') { curStroke = { c: drawColor, w: drawSize, pts: [toL(e)] }; strokes.push(curStroke); redraw(); return; }
    pts.set(e.pointerId, [e.clientX, e.clientY]);
    const [x, y] = toL(e);
    if (pts.size === 1) {
      const it = hit(x, y);
      downAt = Date.now(); moved = 0;
      if (it) {
        sel = it; items.splice(items.indexOf(it), 1); items.push(it);
        drag = { it, ox: x - it.x, oy: y - it.y }; trash.classList.add('on');
        pendingGestureSnap = snapshot(); gestureSnapPushed = false;
      } else { sel = null; drag = null; pendingGestureSnap = null; gestureSnapPushed = false; }
      paintContext(); redraw();
    } else if (pts.size === 2 && sel) {
      const [a, b] = [...pts.values()];
      pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, ang: Math.atan2(b[1] - a[1], b[0] - a[0]), scale: sel.scale, rot: sel.rot };
      drag = null;
      if (!pendingGestureSnap) { pendingGestureSnap = snapshot(); gestureSnapPushed = false; }
    }
  });
  canvas.addEventListener('pointermove', (e) => {
    if (curStroke) { curStroke.pts.push(toL(e)); redraw(); return; }
    if (!pts.has(e.pointerId)) return;
    const prev = pts.get(e.pointerId);
    moved += Math.hypot(e.clientX - prev[0], e.clientY - prev[1]);
    pts.set(e.pointerId, [e.clientX, e.clientY]);
    if (pinch && pts.size >= 2 && sel) {
      if (pendingGestureSnap && !gestureSnapPushed) { pushSnapshot(pendingGestureSnap); gestureSnapPushed = true; }
      const [a, b] = [...pts.values()];
      sel.scale = Math.min(4, Math.max(0.3, pinch.scale * (Math.hypot(a[0] - b[0], a[1] - b[1]) / pinch.d)));
      sel.rot = pinch.rot + (Math.atan2(b[1] - a[1], b[0] - a[0]) - pinch.ang);
      redraw();
    } else if (drag) {
      if (pendingGestureSnap && !gestureSnapPushed) { pushSnapshot(pendingGestureSnap); gestureSnapPushed = true; }
      const [x, y] = toL(e);
      drag.it.x = Math.min(LW + 20, Math.max(-20, x - drag.ox));
      drag.it.y = Math.min(LH + 20, Math.max(-20, y - drag.oy));
      trash.classList.toggle('hot', overTrash(e));
      redraw();
    }
  });
  const up = (e) => {
    if (curStroke) { curStroke = null; return; }
    const wasTap = moved < 6 && Date.now() - downAt < 350;
    if (drag && overTrash(e) && !wasTap) { removeItem(drag.it); }
    else if (drag && wasTap && drag.it.type === 'text') openText(drag.it);
    pts.delete(e.pointerId);
    if (pts.size < 2) pinch = null;
    if (!pts.size) { drag = null; pendingGestureSnap = null; gestureSnapPushed = false; trash.classList.remove('on', 'hot'); paintContext(); }
  };
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('wheel', (e) => { if (!sel) return; e.preventDefault(); commitGesture('wheel-scale'); sel.scale = Math.min(4, Math.max(0.3, sel.scale * (e.deltaY < 0 ? 1.06 : 0.94))); redraw(); paintContext(); }, { passive: false });
  canvas.addEventListener('keydown', (e) => {
    if (!sel) return;
    const st = 8;
    const k = { ArrowLeft: [-st, 0], ArrowRight: [st, 0], ArrowUp: [0, -st], ArrowDown: [0, st] }[e.key];
    if (k) { e.preventDefault(); commitGesture('key-move'); sel.x += k[0]; sel.y += k[1]; redraw(); }
    else if (e.key === '+' || e.key === '=') { commitGesture('key-scale'); sel.scale = Math.min(4, sel.scale * 1.08); redraw(); paintContext(); }
    else if (e.key === '-') { commitGesture('key-scale'); sel.scale = Math.max(0.3, sel.scale / 1.08); redraw(); paintContext(); }
    else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); commitNow(); removeItem(sel); }
    else if (e.key === 'Enter' && sel.type === 'text') openText(sel);
  });

  function addItem(it) {
    const o = { id: uid(), x: LW / 2, y: LH / 2 + (items.length % 5) * 18 - 36, rot: 0, scale: 1, ...it };
    items.push(o); sel = o; paintContext(); redraw();
    return o;
  }
  function removeItem(it) {
    const i = items.indexOf(it);
    if (i >= 0) items.splice(i, 1);
    if (sel === it) sel = null;
    paintContext(); redraw();
  }

  // ----- paneles -----
  const ctl = h('div', { class: 'ectl' });
  let thumbs = null;
  function filterThumbs() {
    if (thumbs) return thumbs;
    const sq = document.createElement('canvas'); sq.width = 64; sq.height = 64;
    const sctx = sq.getContext('2d');
    const k = Math.max(64 / photo.width, 64 / photo.height);
    sctx.drawImage(photo, 32 - (photo.width * k) / 2, 32 - (photo.height * k) / 2, photo.width * k, photo.height * k);
    thumbs = FILTERS.map((f) => ({ f, cv: filtered(sq, 64, 64, f.id) }));
    return thumbs;
  }
  const thumbCanvas = (cv) => { const c = document.createElement('canvas'); c.width = cv.width; c.height = cv.height; c.getContext('2d').drawImage(cv, 0, 0); return c; };
  const tool = (label, ico, fn, on) => h('button', { class: `etool${on ? ' on' : ''}`, type: 'button', onClick: fn }, h('span', { class: 'ti', 'aria-hidden': 'true' }, ico), h('small', null, label));

  // Pista de "esto existe", solo la primera vez que alguien abre el editor en este aparato: en las
  // pruebas con capturas propias las herramientas (texto/stickers/dibujo/filtros) se veían bien, pero
  // nada le decía a alguien que entra por primera vez que puede tocarlas — igual que hacen Instagram o
  // CapCut la primera vez que abres su editor. Se guarda en localStorage (no en el servidor: es un gesto
  // de "ya lo vi", no un dato de la cuenta) y desaparece en cuanto se toca cualquier herramienta, o sola
  // a los pocos segundos si no se toca nada.
  const HINT_KEY = 'shuji_overlay_hint_seen';
  let hintActive = !(() => { try { return localStorage.getItem(HINT_KEY); } catch { return true; } })();
  let hintTimer = null;
  function dismissHint() {
    if (!hintActive) return;
    hintActive = false;
    try { localStorage.setItem(HINT_KEY, '1'); } catch {}
    clearTimeout(hintTimer);
    paintContext();
  }
  const withHintDismiss = (fn) => (...a) => { dismissHint(); return fn(...a); };

  let mode = 'main';
  let draft = null;
  function paintContext() {
    if (mode === 'text' || mode === 'draw') return;
    const tools = h('div', { class: `etools${hintActive ? ' hint' : ''}`, role: 'toolbar', 'aria-label': 'Herramientas' },
      tool('Texto', h('b', null, 'Aa'), withHintDismiss(() => openText(null))),
      tool('Stickers', icon('smile', 20), withHintDismiss(openStickers)),
      tool('Dibujar', icon('edit', 20), withHintDismiss(openDraw), !!strokes.length));
    const hintBubble = hintActive ? h('p', { class: 'ehint-bubble', role: 'status' }, 'Toca Texto, Stickers o Dibujar para decorar tu foto') : null;
    if (hintActive && !hintTimer) hintTimer = setTimeout(dismissHint, 5000);
    let row;
    if (sel) {
      row = h('div', { class: 'esel' },
        h('label', { class: 'esize' }, h('span', null, 'Tamaño'), h('input', { type: 'range', min: '0.3', max: '4', step: '0.05', value: String(sel.scale), 'aria-label': 'Tamaño del elemento', onInput: (e) => { commitGesture('size-slider'); sel.scale = Number(e.target.value); redraw(); } })),
        sel.type === 'text' && h('button', { class: 'chip', type: 'button', onClick: () => openText(sel) }, 'Editar'),
        h('button', { class: 'chip', type: 'button', onClick: () => { commitNow(); sel.rot += Math.PI / 12; redraw(); } }, 'Girar'),
        h('button', { class: 'chip', type: 'button', 'aria-label': 'Quitar elemento', onClick: () => { commitNow(); removeItem(sel); } }, icon('trash', 16)));
    } else if (filters) {
      row = h('div', { class: 'efilters', role: 'group', 'aria-label': 'Filtros' }, ...filterThumbs().map(({ f, cv }) => h('button', { class: 'efilter', type: 'button', 'aria-pressed': String(filterId === f.id), onClick: () => { if (filterId === f.id) return; commitNow(); filterId = f.id; rebuildBg(); paintContext(); } }, h('span', { class: 'fcv' }, thumbCanvas(cv)), h('small', null, f.name))));
    } else row = null;
    ctl.replaceChildren(hintBubble, tools, row, doneBtn);
  }

  // dibujar a mano
  function openDraw() {
    // un solo paso de deshacer por toda la sesión de dibujo (puede haber muchos trazos dentro):
    // deshacer fuera de este modo vuelve de un golpe a como estaba la foto antes de empezar a dibujar
    commitNow();
    mode = 'draw'; sel = null; redraw();
    const colors = h('div', { class: 'chips ecolors', role: 'group', 'aria-label': 'Color del lápiz' });
    const sizes = h('div', { class: 'chips', role: 'group', 'aria-label': 'Grosor' });
    const paint = () => {
      colors.replaceChildren(...COLORS.map((c) => h('button', { class: 'swatch', type: 'button', style: { '--c': c }, 'aria-label': `Color ${c}`, 'aria-pressed': String(drawColor === c), onClick: () => { drawColor = c; paint(); } })));
      sizes.replaceChildren(...[['Fino', 3], ['Medio', 7], ['Grueso', 14]].map(([l, v]) => h('button', { class: 'chip', type: 'button', 'aria-pressed': String(drawSize === v), onClick: () => { drawSize = v; paint(); } }, l)),
        h('button', { class: 'chip', type: 'button', onClick: () => { strokes.pop(); redraw(); } }, 'Deshacer'));
    };
    paint();
    ctl.replaceChildren(h('p', { class: 'hint', style: { color: '#fff' } }, 'Dibuja con el dedo sobre la foto.'), colors, sizes, h('button', { class: 'btn primary block', type: 'button', onClick: () => { mode = 'main'; paintContext(); redraw(); } }, 'Listo'));
  }

  // texto
  function openText(it) {
    mode = 'text';
    const isNew = !it;
    // el estado "de antes" se congela ya, antes de crear el texto nuevo o de tocar uno existente —
    // se manda al historial de deshacer solo si al terminar queda de verdad un cambio real (ver
    // `finish`); cancelar un texto nuevo vacío no debe gastar un paso de deshacer
    const preSnap = snapshot();
    draft = it ?? addItem({ type: 'text', text: '', style: 'classic', color: '#FFFFFF' });
    sel = draft;
    const area = h('textarea', { class: 'etext', rows: '2', maxlength: '120', placeholder: 'Escribe algo…', 'aria-label': 'Texto' });
    area.value = draft.text;
    area.addEventListener('input', () => { draft.text = area.value; redraw(); });
    const styles = h('div', { class: 'chips estyles', role: 'group', 'aria-label': 'Estilo del texto' });
    const colors = h('div', { class: 'chips ecolors', role: 'group', 'aria-label': 'Color del texto' });
    const paint = () => {
      styles.replaceChildren(...TEXT_STYLES.map(([id, label]) => h('button', { class: `chip st-${id}`, type: 'button', 'aria-pressed': String(draft.style === id), onClick: () => { draft.style = id; paint(); redraw(); } }, label)));
      colors.replaceChildren(...COLORS.map((c) => h('button', { class: 'swatch', type: 'button', style: { '--c': c }, 'aria-label': `Color ${c}`, 'aria-pressed': String(draft.color === c), onClick: () => { draft.color = c; paint(); redraw(); } })));
    };
    const finish = () => {
      mode = 'main';
      const emptied = !draft.text.trim();
      if (emptied) removeItem(draft);
      // si era un texto nuevo y se queda vacío, no pasó nada de verdad (se añadió y se quitó
      // seguido): se descarta el estado "de antes" en vez de ensuciar el historial con un paso que
      // no cambia nada al deshacerlo
      if (!(isNew && emptied)) pushSnapshot(preSnap);
      draft = null;
      paintContext(); redraw();
    };
    const cancel = isNew ? () => { mode = 'main'; removeItem(draft); draft = null; paintContext(); } : finish;
    paint();
    ctl.replaceChildren(area, styles, colors, h('div', { class: 'crop-actions' }, h('button', { class: 'btn line', type: 'button', onClick: cancel }, 'Cancelar'), h('button', { class: 'btn primary', type: 'button', onClick: finish }, 'Listo')));
    redraw();
    area.focus();
  }

  const sheetOf = (title2, ...content) => {
    const close = () => { sheet.remove(); };
    const sheet = h('div', { class: 'sheet-wrap sv-sheet' }, h('div', { class: 'sheet-back', onClick: close }),
      h('div', { class: 'sheet tall', role: 'dialog', 'aria-modal': 'true', 'aria-label': title2 }, h('div', { class: 'sheet-head' }, h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Cerrar', onClick: close }, icon('back')), h('h2', null, title2)), ...content));
    layer.append(sheet);
    return { sheet, close };
  };

  // stickers (emoji + mis stickers); sin pegatinas interactivas ni menciones: eso es propio de historias
  async function openStickers() {
    const grid = h('div', { class: 'egrid' }, ...EMOJIS.map((ch) => h('button', { class: 'emo', type: 'button', 'aria-label': `Emoji ${ch}`, onClick: () => { commitNow(); addItem({ type: 'emoji', char: ch }); close(); } }, ch)));
    const mine = h('div', { class: 'egrid imgs' });
    const addImg = async (token) => {
      try {
        const res = await fetch(`/api/sticker-img/${token}`);
        if (!res.ok) throw new Error('No se pudo cargar el sticker');
        const bmp = await createImageBitmap(await res.blob());
        const k = 150 / Math.max(bmp.width, bmp.height);
        commitNow();
        addItem({ type: 'img', bmp, w: bmp.width * k, h: bmp.height * k, alt: 'sticker' });
        close();
      } catch (e) { toast(e.message, true); }
    };
    const paintMine = (d) => mine.replaceChildren(
      h('button', { class: 'cstk-tile add', type: 'button', 'aria-label': 'Crear un sticker', onClick: async () => { const t = await openStickerMaker(); if (t) paintMine(await getMyStickers()); } }, icon('plus', 24)),
      ...[...d.mine, ...d.saved].map((s) => h('button', { class: 'cstk-tile', type: 'button', 'aria-label': 'Sticker', onClick: () => addImg(s.token) }, h('img', { class: 'cstk', src: s.url, alt: '', draggable: 'false' }))));
    paintMine({ mine: [], saved: [] });
    getMyStickers(true).then(paintMine).catch(() => {});
    const { close } = sheetOf('Stickers', h('p', { class: 'pack' }, 'Mis stickers y guardados'), mine, h('p', { class: 'pack' }, 'Emojis'), grid);
  }

  // ----- terminar -----
  const doneBtn = h('button', { class: 'btn primary block', type: 'button' }, doneLabel);
  doneBtn.addEventListener('click', async () => {
    doneBtn.disabled = true;
    try {
      await fontsReady;
      sel = null; redraw();
      const w = photo.width; const hh = photo.height;
      const out = document.createElement('canvas'); out.width = w; out.height = hh;
      const octx = out.getContext('2d');
      octx.drawImage(filtered(photo, w, hh, filterId), 0, 0);
      for (const it of items) drawItem(octx, it, ES);
      drawStrokes(octx, strokes, ES);
      let blob = null;
      for (const q of [0.9, 0.82, 0.72, 0.62, 0.5]) {
        const b = await new Promise((r) => out.toBlob(r, 'image/jpeg', q));
        if (b && b.size <= imageMaxKb * 1024) { blob = b; break; }
      }
      if (!blob) throw new Error('La imagen es demasiado pesada, prueba con otra foto');
      close();
      onDone?.(blob);
    } catch (e) { toast(e.message, true); doneBtn.disabled = false; }
  });

  const close = () => { clearTimeout(hintTimer); document.removeEventListener('keydown', onKey); window.removeEventListener('hashchange', onRoute); layer.remove(); previous?.focus?.(); };
  // Deshacer/rehacer: solo tienen sentido con el panel principal a la vista (no mientras se edita
  // texto, donde Ctrl+Z debe deshacer el propio texto escrito, el comportamiento nativo del
  // navegador) y nunca mientras hay una hoja (stickers) abierta encima.
  const undoBtn = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Deshacer', disabled: true, onClick: doUndo }, icon('undo', 20));
  const redoBtn = h('button', { class: 'icon-btn flip', type: 'button', 'aria-label': 'Rehacer', disabled: true, onClick: doRedo }, icon('undo', 20));
  const onKey = (e) => {
    if (e.key === 'Escape' && mode === 'main' && !layer.querySelector('.sv-sheet')) { close(); onCancel?.(); return; }
    if (!(e.ctrlKey || e.metaKey) || mode !== 'main' || layer.querySelector('.sv-sheet')) return;
    if (e.target instanceof HTMLElement && /^(INPUT|TEXTAREA)$/.test(e.target.tagName)) return;
    const k = e.key.toLowerCase();
    if (k === 'z' && !e.shiftKey) { e.preventDefault(); doUndo(); }
    else if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); doRedo(); }
  };
  const layer = h('div', { class: 'sview editor', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
    h('div', { class: 'ctop' }, h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Cerrar', onClick: () => { close(); onCancel?.(); } }, icon('close')), h('h2', null, title), h('div', { class: 'etop-actions' }, undoBtn, redoBtn)),
    stage, ctl);
  // Al cambiar de pantalla (flecha del móvil, enlace...) el editor no puede quedarse encima de la
  // nueva: se cierra como con la X, y así se conserva la foto tal como estaba (onCancel), sin perderla.
  const onRoute = () => { if (!layer.isConnected) return; close(); onCancel?.(); };
  window.addEventListener('hashchange', onRoute);
  document.addEventListener('keydown', onKey);
  (document.getElementById('app') ?? document.body).append(layer);
  paintContext(); redraw();
  fontsReady.then(redraw);
  return { close };
}
