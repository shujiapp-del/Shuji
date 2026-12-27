// Listas de chats: agrupar conversaciones y grupos propios bajo un nombre. Solo las ve quien las hace.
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

test('crear, cambiar y borrar una lista con personas y grupos', async () => {
  const [ana, beto] = [await person('li.ana'), await person('li.beto')];
  await person('li.carla');
  const { group } = (await ana('POST', '/api/groups', { name: 'Casa' })).body;
  const ajeno = (await beto('POST', '/api/groups', { name: 'De Beto' })).body.group;
  const made = (await ana('POST', '/api/me/lists', { name: ' Familia ', people: ['li.beto', 'li.beto', 'no.existe'], groups: [group.id, ajeno.id] })).body.list;
  expect(made).toMatchObject({ name: 'Familia', people: ['li.beto'], groups: [group.id] }); // ni repetidos, ni inventados, ni grupos donde no estás
  const put = (await ana('PUT', `/api/me/lists/${made.id}`, { name: 'Casa', people: ['li.carla'], groups: [] })).body.list;
  expect(put).toEqual({ id: made.id, name: 'Casa', people: ['li.carla'], groups: [] });
  expect((await ana('GET', '/api/me/lists')).body.lists).toEqual([put]);
  // nadie más la ve ni la toca
  expect((await beto('GET', '/api/me/lists')).body.lists).toEqual([]);
  expect((await beto('PUT', `/api/me/lists/${made.id}`, { name: 'x', people: [], groups: [] })).status).toBe(404);
  expect((await beto('DELETE', `/api/me/lists/${made.id}`)).status).toBe(404);
  expect((await ana('DELETE', `/api/me/lists/${made.id}`)).status).toBe(200);
  expect((await ana('GET', '/api/me/lists')).body.lists).toEqual([]);
});

test('una lista necesita nombre y no se pueden hacer sin fin', async () => {
  const dani = await person('li.dani');
  expect((await dani('POST', '/api/me/lists', { name: '  ' })).status).toBe(400);
  for (let i = 0; i < 12; i++) expect((await dani('POST', '/api/me/lists', { name: `Lista ${i}` })).status).toBe(201);
  expect((await dani('POST', '/api/me/lists', { name: 'Una más' })).status).toBe(400);
  expect((await dani('POST', '/api/me/lists', { name: 'lista 3' })).status).toBeGreaterThanOrEqual(400);
});
