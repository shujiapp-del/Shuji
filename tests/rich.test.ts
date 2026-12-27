// Formato de los mensajes: qué signos cuentan y cuáles se dejan como están.
import { expect, test } from 'bun:test';
import { unmark } from '../web/js/marks.js';

test('quita los signos solo cuando dan formato', () => {
  expect(unmark('esto es *importante* y _raro_')).toBe('esto es importante y raro');
  expect(unmark('*_las dos cosas_*')).toBe('las dos cosas');
  expect(unmark('> citado\nrespuesta ~no~ `x=1`')).toBe('citado\nrespuesta no x=1');
  for (const same of ['3*4*5', 'mi_archivo_final.txt', 'a * b * c', '**', '_', '* hola*', '5 > 3', '¿quedamos?']) expect(unmark(same)).toBe(same);
});
