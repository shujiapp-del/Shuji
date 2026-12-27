// Silenciar a alguien: sus publicaciones o historias dejan de salir en Inicio, sin dejar de seguirle y sin que se entere.
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { createApp } from '../server/app';

let app: any; let base = '';
beforeAll(() => { app = createApp({ dbPath: ':memory:', webDir: 'web', port: 0, authAttemptsPerMinute: 10_000 } as any); base = `http://localhost:${app.port}`; });
afterAll(() => app.stop());
async function person(username: string) {
  const res = await fetch(`${base}/api/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, name: username, password: 'claveSegura123', birthDate: '1995-04-02', acceptedTerms: true }) });
  const cookie = res.headers.get('set-cookie')!.split(';')[0];
  return async (method: string, path: string, body?: unknown) => { const r = await fetch(base + path, { method, headers: { cookie, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, body: (await r.json().catch(() => null)) as any }; };
}

test('silencia publicaciones e historias por separado y se puede deshacer', async () => {
  const [ana, beto, caro] = [await person('q.ana'), await person('q.beto'), await person('q.caro')];
  for (const u of ['q.beto', 'q.caro']) await ana('POST', `/api/follow/${u}`, { on: true });
  await beto('PUT', '/api/posts?kind=text&caption=debeto');
  const deCaro = (await caro('PUT', '/api/posts?kind=text&caption=decaro')).body.post;
  await beto('POST', `/api/posts/${deCaro.id}/repost`);
  for (const p of [beto, caro]) expect((await p('POST', '/api/stories', { text: 'hola', bg: 'indigo', audience: 'everyone' })).status).toBeLessThan(300);

  const feed = async (tab: string) => (await ana('GET', `/api/feed?tab=${tab}`)).body.posts.map((p: any) => p.caption).sort();
  const tray = async () => (await ana('GET', '/api/stories')).body.people.map((p: any) => [p.user.username, !!p.quiet]);
  expect(await feed('people')).toEqual(['debeto', 'decaro']);
  expect((await ana('GET', '/api/users/q.beto/quiet')).body).toEqual({ posts: false, stories: false });

  expect((await ana('PUT', '/api/users/q.beto/quiet', { posts: true })).body).toEqual({ posts: true, stories: false });
  expect(await feed('people')).toEqual(['decaro']);
  expect(await feed('foryou')).toEqual(['decaro']);
  expect((await ana('GET', '/api/feed?tab=people')).body.posts[0].repostedBy ?? null).toBeNull(); // tampoco lo que comparte
  expect((await ana('GET', '/api/users/q.beto/posts')).body.posts.length).toBe(1); // en su perfil sí se ve
  expect((await tray()).every((x: any) => !x[1])).toBe(true);

  await ana('PUT', '/api/users/q.beto/quiet', { stories: true });
  expect(await tray()).toEqual([['q.caro', false], ['q.beto', true]]); // las silenciadas, al final
  expect((await ana('GET', '/api/me/quiet')).body.people.map((p: any) => [p.user.username, p.posts, p.stories])).toEqual([['q.beto', true, true]]);
  expect((await ana('GET', '/api/users/q.beto')).body.user.following ?? true).toBeTruthy(); // le sigue igual
  expect((await beto('GET', '/api/me/quiet')).body.people).toEqual([]); // y no se entera

  await ana('PUT', '/api/users/q.beto/quiet', { posts: false, stories: false });
  expect((await ana('GET', '/api/me/quiet')).body.people).toEqual([]);
  expect(await feed('people')).toEqual(['debeto', 'decaro']);
});

test('no vale para una misma ni para quien no existe', async () => {
  const ana = await person('q.sola');
  expect((await ana('PUT', '/api/users/q.sola/quiet', { posts: true })).status).toBe(400);
  expect((await ana('PUT', '/api/users/nadie.aqui/quiet', { posts: true })).status).toBe(404);
  expect((await ana('PUT', '/api/users/q.sola/quiet', { posts: 'si' })).status).toBe(400);
});
