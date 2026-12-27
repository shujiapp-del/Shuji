// Quién puede etiquetarte y mencionarte: si no te dejan, tu nombre queda como texto y no te llega nada.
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

test('solo etiqueta y menciona quien cada persona deja', async () => {
  const [ana, beto] = [await person('tp.ana'), await person('tp.beto')];
  const post = async () => (await beto('PUT', '/api/posts?kind=text&caption=' + encodeURIComponent('hola @tp.ana') + '&tags=tp.ana')).body.post;
  const avisos = async () => (await ana('GET', '/api/notifications')).body.items.filter((n: any) => ['tag', 'mention', 'storymention'].includes(n.type)).length;
  const puede = async () => (await beto('GET', '/api/users/tp.ana/taggable')).body.ok;

  expect((await ana('GET', '/api/me')).body.user.privacy.tagPolicy).toBe('everyone');
  let p = await post();
  expect([p.mentions, p.taggedUsers.length, await puede()]).toEqual([['tp.ana'], 1, true]);
  const antes = await avisos();
  expect(antes).toBeGreaterThan(0);

  expect((await ana('PATCH', '/api/me', { privacy: { tagPolicy: 'nobody' } })).body.user.privacy.tagPolicy).toBe('nobody');
  p = await post();
  await beto('POST', `/api/posts/${p.id}/comments`, { body: 'mira @tp.ana' });
  await beto('POST', '/api/stories', { text: 'hola @tp.ana', bg: 'indigo', audience: 'everyone' });
  await beto('PUT', '/api/me/note', { text: 'con @tp.ana' });
  expect([p.mentions, p.taggedUsers.length, await puede()]).toEqual([[], 0, false]);
  expect(await avisos()).toBe(antes);

  await ana('PATCH', '/api/me', { privacy: { tagPolicy: 'following' } });
  expect(await puede()).toBe(false);
  await ana('POST', '/api/follow/tp.beto', { on: true });
  expect(await puede()).toBe(true);
  expect((await ana('PATCH', '/api/me', { privacy: { tagPolicy: 'x' } })).status).toBe(400);
});
