// Moderar un grupo: vetar, silenciar, modo lento y el registro de lo que se ha hecho.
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
async function setup(tag: string) {
  const [ana, beto, carla] = [await person(`${tag}.ana`), await person(`${tag}.beto`), await person(`${tag}.carla`)];
  const { group } = (await ana('POST', '/api/groups', { name: 'Plaza' })).body;
  const url = `/api/groups/${group.id}`;
  const { code } = (await ana('GET', url)).body.group;
  for (const p of [beto, carla]) await p('POST', '/api/groups/join', { code });
  return { ana, beto, carla, url, code, channel: (await ana('GET', url)).body.channels[0].id };
}

test('vetar impide volver a entrar con el código, y se puede levantar', async () => {
  const { ana, beto, carla, url, code } = await setup('mb');
  expect((await beto('POST', `${url}/kick`, { username: 'mb.carla', ban: true })).status).toBe(403);
  expect((await ana('POST', `${url}/kick`, { username: 'mb.beto' })).status).toBe(200);
  expect((await beto('POST', '/api/groups/join', { code })).status).toBe(201); // expulsar a secas deja volver
  await ana('POST', `${url}/kick`, { username: 'mb.beto', ban: true });
  expect((await beto('POST', '/api/groups/join', { code })).status).toBe(403);
  expect((await carla('GET', `${url}/bans`)).status).toBe(403);
  expect((await ana('GET', `${url}/bans`)).body.bans).toMatchObject([{ user: { username: 'mb.beto' }, by: 'mb.ana' }]);
  await ana('DELETE', `${url}/bans/mb.beto`);
  expect((await beto('POST', '/api/groups/join', { code })).status).toBe(201);
});

test('en silencio se lee pero no se escribe, ni en hilos ni hablando', async () => {
  const { ana, beto, carla, url } = await setup('ms');
  const root = (await beto('POST', `${url}/messages`, { body: 'hola' })).body.message.id;
  const thread = (await ana('POST', `${url}/messages/${root}/thread`, { name: 'Hilo' })).body.thread.id;
  expect((await ana('POST', `${url}/silence`, { username: 'ms.beto', minutes: 7 })).status).toBe(400);
  expect((await beto('POST', `${url}/silence`, { username: 'ms.carla', minutes: 10 })).status).toBe(403);
  const { members } = (await ana('POST', `${url}/silence`, { username: 'ms.beto', minutes: 60 })).body;
  const until = (list: any[], name: string) => list.find((m) => m.user.username === name).silencedUntil;
  expect(until(members, 'ms.beto')).toBeGreaterThan(Date.now());
  expect(until((await carla('GET', url)).body.members, 'ms.beto')).toBe(0); // los demás no se enteran
  expect(until((await beto('GET', url)).body.members, 'ms.beto')).toBeGreaterThan(0);
  const no = await beto('POST', `${url}/messages`, { body: 'y ahora' });
  expect(no.status).toBe(403);
  expect(no.body.error).toContain('silencio');
  expect((await beto('POST', `${url}/threads/${thread}/messages`, { body: 'por aquí' })).status).toBe(403);
  expect((await beto('POST', `${url}/call`)).status).toBe(403);
  expect((await beto('GET', `${url}/messages`)).status).toBe(200);
  await ana('POST', `${url}/silence`, { username: 'ms.beto', minutes: 0 });
  expect((await beto('POST', `${url}/messages`, { body: 'gracias' })).status).toBe(201);
});

test('modo lento: frena a quien escribe seguido, menos a quien gestiona los mensajes', async () => {
  const { ana, beto, url, channel } = await setup('ml');
  expect((await ana('PATCH', `${url}/channels/${channel}`, { slow: 45 })).status).toBe(400);
  expect((await ana('PATCH', `${url}/channels/${channel}`, { slow: 30 })).body.channels[0].slow).toBe(30);
  expect((await beto('POST', `${url}/messages`, { body: 'uno' })).status).toBe(201);
  const no = await beto('POST', `${url}/messages`, { body: 'dos' });
  expect([no.status, no.body.error.startsWith('Modo lento')]).toEqual([403, true]);
  for (const t of ['a', 'b']) expect((await ana('POST', `${url}/messages`, { body: t })).status).toBe(201);
  await ana('PATCH', `${url}/channels/${channel}`, { slow: 0 });
  expect((await beto('POST', `${url}/messages`, { body: 'dos' })).status).toBe(201);
});

test('el registro cuenta quién hizo qué, y solo lo ve quien administra', async () => {
  const { ana, beto, carla, url } = await setup('mr');
  const mid = (await beto('POST', `${url}/messages`, { body: 'spam' })).body.message.id;
  await ana('POST', `${url}/admins`, { username: 'mr.carla', admin: true });
  await carla('DELETE', `${url}/messages/${mid}`);
  await ana('POST', `${url}/channels`, { name: 'fotos' });
  await carla('POST', `${url}/kick`, { username: 'mr.beto', ban: true });
  const { log } = (await ana('GET', `${url}/log`)).body;
  expect(log.map((x: any) => [x.actor.username, x.kind, x.target, x.detail])).toEqual([['mr.carla', 'ban', 'mr.beto', ''], ['mr.ana', 'channel', null, 'fotos'], ['mr.carla', 'msgdel', 'mr.beto', ''], ['mr.ana', 'admin', 'mr.carla', '']]);
  expect((await carla('GET', `${url}/log`)).status).toBe(200);
  await ana('POST', `${url}/admins`, { username: 'mr.carla', admin: false });
  expect((await carla('GET', `${url}/log`)).status).toBe(403);
});

test('guardar un canal sin cambiarlo de categoría no lo mueve de sitio', async () => {
  const { ana, url, channel } = await setup('mo');
  await ana('POST', `${url}/channels`, { name: 'fotos' });
  const { channels } = (await ana('PATCH', `${url}/channels/${channel}`, { name: 'general', categoryId: null, slow: 10 })).body;
  expect(channels.map((c: any) => c.name)).toEqual(['general', 'fotos']);
});
