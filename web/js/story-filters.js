// Filtros gratis para historias (estilo Snapchat/Instagram). Todo se calcula en el aparato, sin servidor.
// Ampliado (11-dic) de 12 a 20, para acercarse más a la variedad que se espera de una app moderna de fotos
// (Instagram/CapCut tienen decenas) sin inflar la lista de "parecidos pero distintos sin razón": cada filtro
// nuevo cubre un hueco de look que no cubría ninguno de los anteriores (nítido neutro, blanco y negro suave,
// cine de dos tonos, polaroid, hielo, pastel, dorado, menta) en vez de ser una variación tibia de uno ya existente.
export const FILTERS = [
  { id: 'none', name: 'Normal' },
  { id: 'warm', name: 'Cálido', p: { sepia: .22, saturate: 1.2, brightness: 1.05, hue: -6 }, tint: [255, 150, 60, .10] },
  { id: 'cool', name: 'Frío', p: { saturate: 1.1, brightness: 1.03, hue: 10 }, tint: [70, 130, 255, .12] },
  { id: 'vintage', name: 'Vintage', p: { sepia: .5, contrast: .92, brightness: 1.05, saturate: .9 }, vignette: .45 },
  { id: 'bw', name: 'Blanco y negro', p: { gray: 1, contrast: 1.15 } },
  { id: 'drama', name: 'Drama', p: { contrast: 1.3, saturate: 1.2, brightness: .95 }, vignette: .5 },
  { id: 'fade', name: 'Desvanecido', p: { contrast: .85, brightness: 1.1, saturate: .8 } },
  { id: 'pop', name: 'Pop', p: { saturate: 1.6, contrast: 1.1, brightness: 1.05 } },
  { id: 'sunset', name: 'Atardecer', p: { sepia: .3, saturate: 1.4, hue: -14 }, tint: [255, 90, 110, .14] },
  { id: 'dream', name: 'Sueño', p: { brightness: 1.1, contrast: .9, saturate: 1.1 }, tint: [255, 170, 220, .15] },
  { id: 'film', name: 'Película', p: { sepia: .2, contrast: 1.15, saturate: .85 }, vignette: .35 },
  { id: 'night', name: 'Noche', p: { brightness: .85, contrast: 1.2, saturate: .9 }, tint: [20, 30, 100, .22] },
  { id: 'crisp', name: 'Nítido', p: { contrast: 1.22, saturate: 1.12, brightness: 1.02 } },
  { id: 'noir', name: 'Noir', p: { gray: 1, contrast: 1.4, brightness: .9 }, vignette: .6 },
  { id: 'golden', name: 'Dorado', p: { sepia: .18, saturate: 1.35, brightness: 1.08, hue: -4 }, tint: [255, 195, 90, .10] },
  { id: 'arctic', name: 'Ártico', p: { saturate: .7, brightness: 1.1, contrast: 1.08, hue: 4 }, tint: [120, 180, 255, .14] },
  { id: 'pastel', name: 'Pastel', p: { contrast: .8, brightness: 1.14, saturate: .82 }, tint: [255, 200, 220, .10] },
  { id: 'cinema', name: 'Cine', p: { contrast: 1.2, saturate: 1.08, hue: -8, brightness: .98 }, tint: [255, 140, 60, .08], vignette: .4 },
  { id: 'mint', name: 'Menta', p: { saturate: 1.15, brightness: 1.05, hue: 24 }, tint: [90, 230, 190, .10] },
  { id: 'polaroid', name: 'Polaroid', p: { sepia: .28, contrast: .9, brightness: 1.12, saturate: .88 }, tint: [255, 230, 190, .12], vignette: .3 },
];

const cssOf = (p = {}) => [
  p.brightness != null && `brightness(${p.brightness})`,
  p.contrast != null && `contrast(${p.contrast})`,
  p.saturate != null && `saturate(${p.saturate})`,
  p.sepia != null && `sepia(${p.sepia})`,
  p.gray != null && `grayscale(${p.gray})`,
  p.hue != null && `hue-rotate(${p.hue}deg)`,
].filter(Boolean).join(' ') || 'none';

// matriz de color 3x3 + brillo, para navegadores sin ctx.filter
function matrixOf(p = {}) {
  let m = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const mul = (a, b) => [0, 1, 2].flatMap((r) => [0, 1, 2].map((c) => a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c]));
  if (p.sepia != null) { const s = p.sepia; m = mul([.393 + .607 * (1 - s), .769 - .769 * (1 - s), .189 - .189 * (1 - s), .349 - .349 * (1 - s), .686 + .314 * (1 - s), .168 - .168 * (1 - s), .272 - .272 * (1 - s), .534 - .534 * (1 - s), .131 + .869 * (1 - s)], m); }
  if (p.gray != null) { const g = 1 - p.gray; m = mul([.2126 + .7874 * g, .7152 - .7152 * g, .0722 - .0722 * g, .2126 - .2126 * g, .7152 + .2848 * g, .0722 - .0722 * g, .2126 - .2126 * g, .7152 - .7152 * g, .0722 + .9278 * g], m); }
  if (p.saturate != null) { const s = p.saturate; m = mul([.213 + .787 * s, .715 - .715 * s, .072 - .072 * s, .213 - .213 * s, .715 + .285 * s, .072 - .072 * s, .213 - .213 * s, .715 - .715 * s, .072 + .928 * s], m); }
  if (p.hue != null) { const a = (p.hue * Math.PI) / 180; const c = Math.cos(a); const s = Math.sin(a); m = mul([.213 + c * .787 - s * .213, .715 - c * .715 - s * .715, .072 - c * .072 + s * .928, .213 - c * .213 + s * .143, .715 + c * .285 + s * .140, .072 - c * .072 - s * .283, .213 - c * .213 - s * .787, .715 - c * .715 + s * .715, .072 + c * .928 + s * .072], m); }
  return m;
}

function pixelFilter(ctx, w, h, p = {}) {
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  const m = matrixOf(p);
  const b = p.brightness ?? 1;
  const c = p.contrast ?? 1;
  for (let i = 0; i < d.length; i += 4) {
    let r = d[i]; let g = d[i + 1]; let bl = d[i + 2];
    const nr = m[0] * r + m[1] * g + m[2] * bl;
    const ng = m[3] * r + m[4] * g + m[5] * bl;
    const nb = m[6] * r + m[7] * g + m[8] * bl;
    r = ((nr * b - 128) * c + 128); g = ((ng * b - 128) * c + 128); bl = ((nb * b - 128) * c + 128);
    d[i] = r < 0 ? 0 : r > 255 ? 255 : r; d[i + 1] = g < 0 ? 0 : g > 255 ? 255 : g; d[i + 2] = bl < 0 ? 0 : bl > 255 ? 255 : bl;
  }
  ctx.putImageData(img, 0, 0);
}

export const supportsCtxFilter = () => !globalThis.__noCtxFilter && 'filter' in CanvasRenderingContext2D.prototype;

/** Devuelve un canvas w×h con la imagen y el filtro aplicados (incluye tinte y viñeta). */
export function filtered(src, w, h, id) {
  const f = FILTERS.find((x) => x.id === id) ?? FILTERS[0];
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const ctx = cv.getContext('2d', { willReadFrequently: !supportsCtxFilter() });
  const css = cssOf(f.p);
  if (f.p && supportsCtxFilter()) ctx.filter = css;
  ctx.drawImage(src, 0, 0, w, h);
  ctx.filter = 'none';
  if (f.p && !supportsCtxFilter()) pixelFilter(ctx, w, h, f.p);
  if (f.tint) { ctx.fillStyle = `rgba(${f.tint[0]},${f.tint[1]},${f.tint[2]},${f.tint[3]})`; ctx.fillRect(0, 0, w, h); }
  if (f.vignette) {
    const g = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * .25, w / 2, h / 2, Math.max(w, h) * .62);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, `rgba(0,0,0,${f.vignette})`);
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  }
  return cv;
}
