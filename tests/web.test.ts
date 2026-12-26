// Comprobaciones baratas de los archivos de la web: lo que, si falla, deja la app sin estilos o sin abrir sin conexión.
import { expect, test } from 'bun:test';
import { existsSync, readdirSync, readFileSync } from 'node:fs';

const read = (f: string) => readFileSync(`web/${f}`, 'utf8');
const shell = [...read('sw.js').match(/const SHELL = \[(.*?)\]/s)![1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);

test('cada hoja de estilos cierra todas sus llaves', () => {
  for (const f of readdirSync('web/css')) {
    const css = read(`css/${f}`).replace(/\/\*[\s\S]*?\*\//g, '');
    let depth = 0;
    for (const ch of css) {
      if (ch === '{') depth++;
      if (ch === '}') depth--;
      expect(depth).toBeGreaterThanOrEqual(0);
    }
    expect([f, depth]).toEqual([f, 0]);
  }
});

test('lo guardado para usar sin conexión existe e incluye todos los estilos y módulos', () => {
  for (const f of shell.filter((x) => x !== '/')) expect([f, existsSync(`web${f}`)]).toEqual([f, true]);
  for (const m of read('index.html').matchAll(/(?:href|src)="(\/(?:css|js)\/[^"]+)"/g)) expect(shell).toContain(m[1]);
  for (const f of readdirSync('web/js')) expect(shell).toContain(`/js/${f}`);
});

test("ningún módulo usa (?<= ni (?<!: en los iPhone anteriores a iOS 16.4 la app entera no arrancaría", async () => {
  for (const f of new Bun.Glob("web/js/*.js").scanSync(".")) expect([f, /\(\?<[=!]/.test(await Bun.file(f).text())]).toEqual([f, false]);
});
