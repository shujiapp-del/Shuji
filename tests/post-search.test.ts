// Buscar publicaciones por lo que dicen, sin tildes y respetando quién puede verlas.
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { createApp } from '../server/app';

let app: any; let base = '';
beforeAll(() => { app = createApp({ dbPath: ':memory:', webDir: 'web', port: 0, authAttemptsPerMinute: 10_000 } as any); base = `http://localhost:${app.port}`; });
afterAll(() => app.stop());
async function person(username: string) {
  const res = await fetch(`${base}/api/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, name: username, password: 'claveSegura123', birthDate: '1995-04-02', acceptedTerms: true }) });
  const cookie = res.headers.get('set-cookie')!.split(';')[0];
  return async (method: string, path: string, body?: unknown) => { const r = await fetch(base + path, { method, headers: { cookie, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, body: await r.json().catch(() => null) as any }; };
}
const enc = encodeURIComponent;
const say = async (p: any, caption: string, more = '') => (await p('PUT', `/api/posts?kind=text&caption=${enc(caption)}${more}`)).body.post.id;
const found = async (p: any, q: string) => (await p('GET', `/api/search/posts?q=${enc(q)}`)).body.posts.map((x: any) => x.id);

test('todas las palabras, en cualquier orden y sin tildes; lo privado no sale', async () => {
  const [ana, beto] = [await person('ps.ana'), await person('ps.beto')];
  const cafe = await say(ana, 'El mejor CAFÉ de Gijón');
  const plan = await say(ana, 'Plan de domingo en Gijón');
  const solo = await say(ana, 'Café secreto', '&audience=only_me');
  expect(await found(beto, 'cafe')).toEqual([cafe]);
  expect(await found(ana, 'cafe')).toEqual([solo, cafe]);
  expect(await found(beto, 'gijon')).toEqual([plan, cafe]);
  expect(await found(beto, 'gijón café')).toEqual([cafe]);
  expect(await found(beto, '100%')).toEqual([]);
  expect(await found(beto, 'c')).toEqual([]);
  await ana('POST', '/api/users/ps.beto/block');
  expect(await found(beto, 'gijon')).toEqual([]);
});

test('por páginas, sin repetir ni saltarse ninguna', async () => {
  const carla = await person('ps.carla');
  const ids: number[] = [];
  for (let i = 0; i < 12; i++) ids.unshift(await say(carla, `marmota ${i}`));
  const got: number[] = [];
  for (let before: number | null = 0, n = 0; before !== null && n < 9; n++) {
    const { posts, next } = (await carla('GET', `/api/search/posts?q=marmota${before ? `&before=${before}` : ''}`)).body;
    got.push(...posts.map((x: any) => x.id)); before = next;
  }
  expect(got).toEqual(ids);
});
