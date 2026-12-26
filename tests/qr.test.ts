// El QR del perfil: se comprueba que respeta la estructura del estándar y un caso conocido.
import { expect, test } from 'bun:test';
import { qrMatrix } from '../web/js/qr.js';

test('el QR tiene el tamaño que toca a cada longitud y nada si no cabe', () => {
  expect(qrMatrix('hola')!.length).toBe(21);
  expect(qrMatrix('http://127.0.0.1:4600/#/u/shuji')!.length).toBe(29);
  expect(qrMatrix('x'.repeat(106))!.length).toBe(41);
  expect(qrMatrix('x'.repeat(107))).toBeNull();
});

test('el QR no deja ninguna casilla sin decidir y lleva sus tres esquinas', () => {
  const m = qrMatrix('https://shuji.app/#/u/ana')!;
  const n = m.length;
  expect(m.flat().every((c: unknown) => typeof c === 'boolean')).toBe(true);
  for (const [r, c] of [[0, 0], [0, n - 7], [n - 7, 0]]) {
    expect(m[r].slice(c, c + 7).every(Boolean)).toBe(true);
    expect(m[r + 1].slice(c + 1, c + 6).some(Boolean)).toBe(false);
    expect(m[r + 3][c + 3]).toBe(true);
  }
});
