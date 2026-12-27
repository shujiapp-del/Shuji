// Historias «Añade la tuya»: cada persona suma la suya a la misma cadena, y cada quien ve solo lo que puede ver.
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { createApp } from '../server/app';

let app: any; let base = '';
beforeAll(() => { app = createApp({ dbPath: ':memory:', webDir: 'web', port: 0, authAttemptsPerMinute: 10_000 } as any); base = `http://localhost:${app.port}`; });
afterAll(() => app.stop());
const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
async function person(username: string) {
  const res = await fetch(`${base}/api/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, name: username, password: 'claveSegura123', birthDate: '1995-04-02', acceptedTerms: true }) });
  const cookie = res.headers.get('set-cookie')!.split(';')[0];
  const call = async (method: string, path: string, body?: unknown) => { const r = await fetch(base + path, { method, headers: { cookie, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, body: await r.json().catch(() => null) as any }; };
  const story = async (widgets: unknown) => { const r = await fetch(`${base}/api/stories?audience=contacts&widgets=${encodeURIComponent(JSON.stringify(widgets))}`, { method: 'PUT', headers: { cookie, 'Content-Type': 'image/png' }, body: PNG }); return { status: r.status, body: await r.json() as any }; };
  return Object.assign(call, { story });
}
const talk = async (a: any, an: string, b: any, bn: string) => {
  await a('POST', `/api/users/${bn}/follow`); await b('POST', `/api/users/${an}/follow`);
  await a('POST', `/api/chats/${bn}/messages`, { body: 'hola' }); await b('POST', `/api/chats/${an}/messages`, { body: 'hola' });
};
const at = { x: 0.5, y: 0.5, s: 1 };

test('se suma a la cadena con el mismo texto, y avisa a quien la tenía', async () => {
  const [ana, beto, carla] = [await person('ch.ana'), await person('ch.beto'), await person('ch.carla')];
  await talk(ana, 'ch.ana', beto, 'ch.beto'); await talk(beto, 'ch.beto', carla, 'ch.carla');
  expect((await ana.story([{ t: 'yours', q: '', ...at }])).status).toBe(400);
  const first = (await ana.story([{ t: 'yours', q: 'Tu desayuno', ...at }])).body.story;
  expect(first.widgets[0]).toMatchObject({ t: 'yours', q: 'Tu desayuno', total: 1, joined: true });

  const joined = (await beto.story([{ t: 'yours', q: 'otra cosa', from: first.id, ...at }])).body.story;
  expect(joined.widgets[0]).toMatchObject({ q: 'Tu desayuno', total: 2, joined: true });
  expect(joined.widgets[0].from).toBeUndefined();
  expect((await ana('GET', '/api/notifications')).body.items[0]).toMatchObject({ type: 'storychain', actor: { username: 'ch.beto' }, story: { id: first.id } });

  const chain = (await ana('GET', `/api/stories/${first.id}/chain`)).body.people;
  expect(chain.map((p: any) => p.user.username)).toEqual(['ch.beto', 'ch.ana']);
  // carla habla con beto pero no con ana: solo le llega la de beto, y no puede entrar por la de ana
  expect((await carla('GET', `/api/stories/${joined.id}/chain`)).body.people.map((p: any) => p.user.username)).toEqual(['ch.beto']);
  expect((await carla('GET', `/api/stories/${first.id}/chain`)).status).toBe(404);
  const sneaky = (await carla.story([{ t: 'yours', q: 'Hola', from: first.id, ...at }])).body.story;
  expect(sneaky.widgets[0]).toMatchObject({ q: 'Hola', total: 1 }); // sin verla no se entra: empieza la suya
});
