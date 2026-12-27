// Código QR propio (modo byte, corrección M, versiones 1 a 6: hasta 106 caracteres). Se dibuja aquí
// mismo, sin mandar la dirección del perfil a ningún servicio de fuera.

// Por versión: [palabras de corrección por bloque, tamaños de datos de cada bloque].
const BLOCKS = [null, [10, [16]], [16, [28]], [26, [44]], [18, [32, 32]], [24, [43, 43]], [16, [27, 27, 27, 27]]];
const EXP = [];
const LOG = [];
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x > 255) x ^= 0x11d; }
const mul = (a, b) => (a && b ? EXP[(LOG[a] + LOG[b]) % 255] : 0);

/** Palabras de corrección (Reed-Solomon) de un bloque. */
function ecc(data, n) {
  let gen = [1];
  for (let i = 0; i < n; i++) {
    const next = [...gen, 0];
    gen.forEach((g, j) => { next[j + 1] ^= mul(g, EXP[i]); });
    gen = next;
  }
  const rest = [...data, ...Array(n).fill(0)];
  for (let i = 0; i < data.length; i++) {
    const f = rest[i];
    if (f) for (let j = 0; j < gen.length; j++) rest[i + j] ^= mul(gen[j], f);
  }
  return rest.slice(data.length);
}

/** Matriz del QR: filas de true (oscuro) y false. null si el texto no cabe. */
export function qrMatrix(text) {
  const bytes = [...new TextEncoder().encode(text)];
  const v = BLOCKS.findIndex((b) => b && b[1].reduce((a, n) => a + n, 0) >= bytes.length + 2);
  if (v < 1) return null;
  const [eccLen, sizes] = BLOCKS[v];
  const cap = sizes.reduce((a, n) => a + n, 0);
  let bits = `0100${bytes.length.toString(2).padStart(8, '0')}${bytes.map((b) => b.toString(2).padStart(8, '0')).join('')}0000`;
  bits = bits.slice(0, cap * 8).padEnd(Math.ceil(bits.length / 8) * 8, '0').slice(0, cap * 8);
  const data = bits.match(/.{8}/g).map((b) => parseInt(b, 2));
  for (let i = 0; data.length < cap; i++) data.push(i % 2 ? 0x11 : 0xec);
  let at = 0;
  const blocks = sizes.map((n) => data.slice(at, (at += n)));
  const checks = blocks.map((b) => ecc(b, eccLen));
  const words = [];
  for (let i = 0; i < Math.max(...sizes); i++) for (const b of blocks) if (i < b.length) words.push(b[i]);
  for (let i = 0; i < eccLen; i++) for (const c of checks) words.push(c[i]);

  const n = 17 + 4 * v;
  const m = Array.from({ length: n }, () => Array(n).fill(null));
  const put = (r, c, on) => { if (r >= 0 && c >= 0 && r < n && c < n) m[r][c] = on; };
  const finder = (r0, c0) => { for (let r = -1; r < 8; r++) for (let c = -1; c < 8; c++) { const d = Math.max(Math.abs(r - 3), Math.abs(c - 3)); put(r0 + r, c0 + c, d !== 2 && d !== 4); } };
  finder(0, 0); finder(0, n - 7); finder(n - 7, 0);
  if (v > 1) for (let r = -2; r < 3; r++) for (let c = -2; c < 3; c++) put(n - 7 + r, n - 7 + c, Math.max(Math.abs(r), Math.abs(c)) !== 1);
  for (let i = 8; i < n - 8; i++) { m[6][i] = i % 2 === 0; m[i][6] = i % 2 === 0; }
  // Formato: corrección M (00) con la máscara 0, ya con su código de comprobación (101010000010010).
  const f = [...'101010000010010'].map((b) => b === '1');
  for (let i = 0; i < 6; i++) { m[8][i] = f[i]; m[i][8] = f[14 - i]; }
  m[8][7] = f[6]; m[8][8] = f[7]; m[7][8] = f[8];
  for (let i = 0; i < 7; i++) m[n - 1 - i][8] = f[i];
  for (let i = 0; i < 8; i++) m[8][n - 8 + i] = f[7 + i];
  m[n - 8][8] = true;
  // Los datos suben y bajan en columnas de dos, con la máscara (fila + columna) par.
  const stream = words.flatMap((w) => [...w.toString(2).padStart(8, '0')].map((b) => b === '1'));
  let k = 0;
  let up = true;
  for (let c = n - 1; c > 0; c -= 2) {
    if (c === 6) c--;
    for (let i = 0; i < n; i++) {
      const r = up ? n - 1 - i : i;
      for (const cc of [c, c - 1]) if (m[r][cc] === null) m[r][cc] = (stream[k++] ?? false) !== ((r + cc) % 2 === 0);
    }
    up = !up;
  }
  return m;
}

const svgEl = (tag, attrs, ...kids) => { const el = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v); el.append(...kids); return el; };

/** El QR como dibujo: puntos negros sobre blanco siempre, para que cualquier cámara lo lea. */
export function qrEl(text, label = 'Código QR de este perfil') {
  const m = qrMatrix(text);
  if (!m) return null;
  const d = m.flatMap((row, r) => row.map((on, c) => (on ? `M${c + 4} ${r + 4}h1v1h-1z` : ''))).join('');
  const n = m.length + 8;
  return svgEl('svg', { class: 'qr', viewBox: `0 0 ${n} ${n}`, role: 'img', 'aria-label': label, 'shape-rendering': 'crispEdges' }, svgEl('rect', { width: n, height: n, fill: '#fff' }), svgEl('path', { d, fill: '#000' }));
}
