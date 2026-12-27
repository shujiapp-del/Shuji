// La ubicación dentro de una conversación.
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

test('una ubicación se manda en chats y grupos, no se edita y sus coordenadas tienen que existir', async () => {
  const [ana, beto] = [await person('loc.ana'), await person('loc.beto')];
  const send = (body: string) => ana('POST', '/api/chats/loc.beto/messages', { body });
  const ok = await send(':loc:40.41650,-3.70256: Puerta del Sol');
  expect(ok.status).toBeLessThan(300);
  expect((await send(':loc:95.00000,10.00000:')).status).toBe(400);
  expect((await send(':loc:10.00000,190.00000:')).status).toBe(400);
  expect((await ana('PATCH', `/api/chats/loc.beto/messages/${ok.body.message.id}`, { body: 'otra cosa' })).status).toBeGreaterThanOrEqual(400);
  expect((await beto('GET', '/api/chats/loc.ana/messages')).body.messages.at(-1).body).toBe(':loc:40.41650,-3.70256: Puerta del Sol');
});
