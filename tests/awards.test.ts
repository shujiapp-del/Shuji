// Logros por rareza: se ganan solos por lo que se hace, no se pierden y avisan una vez.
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
const get = async (p: any, who: string) => (await p('GET', `/api/users/${who}/awards`)).body;
const one = (d: any, id: string) => d.items.find((x: any) => x.id === id);

test('un logro se gana, se avisa una vez, no se pierde y se puede enseñar', async () => {
  const [ana, beto] = [await person('aw.ana'), await person('aw.beto')];
  // la primera vez que se mira no hay nada: se ven todos, con lo que falta para el primero
  let mine = await get(ana, 'aw.ana');
  expect(one(mine, 'creator')).toMatchObject({ tier: 0, value: 0, next: 1 });
  expect((await get(beto, 'aw.ana')).items).toEqual([]);

  const { post } = (await ana('PUT', '/api/posts?kind=text&caption=hola&audience=everyone')).body;
  mine = await get(ana, 'aw.ana');
  expect(one(mine, 'creator')).toMatchObject({ tier: 1, value: 1, next: 10, share: 0.5, owners: 1 });
  await get(ana, 'aw.ana');
  const seen = (await ana('GET', '/api/notifications')).body.items.filter((n: any) => n.type === 'award');
  expect(seen).toHaveLength(1);
  expect(seen[0].group).toMatchObject({ award: 'creator', tier: 1 });

  // otra persona ve lo conseguido, pero no las cuentas
  const his = await get(beto, 'aw.ana');
  expect(his.items.map((x: any) => x.id)).toEqual(['creator']);
  expect(his.items[0].value).toBeUndefined();

  // las reacciones propias no cuentan; las de los demás, sí
  await ana('POST', `/api/posts/${post.id}/react`, { sticker: ':stk:heart:' });
  await beto('POST', `/api/posts/${post.id}/react`, { sticker: ':stk:heart:' });
  expect(one(await get(ana, 'aw.ana'), 'loved').value).toBe(1);

  // borrar la publicación no quita lo ganado
  await ana('DELETE', `/api/posts/${post.id}`);
  expect(one(await get(ana, 'aw.ana'), 'creator').tier).toBe(1);

  // se elige cuáles enseñar: solo de los conseguidos y como mucho tres
  expect((await ana('PUT', '/api/me/award-pins', { pins: ['creator', 'loved', 'nada'] })).body.pins).toEqual(['creator']);
  expect((await get(beto, 'aw.ana')).pins).toEqual(['creator']);
  expect((await ana('PUT', '/api/me/award-pins', { pins: [] })).body.pins).toEqual([]);
  expect((await get(beto, 'aw.ana')).pins).toEqual([]);

  // con los logros ocultos, los demás no ven nada
  await ana('PATCH', '/api/me', { privacy: { achievements: false } });
  expect(await get(beto, 'aw.ana')).toMatchObject({ hidden: true, items: [] });
  expect((await get(ana, 'aw.ana')).items.length).toBeGreaterThan(5);
});
