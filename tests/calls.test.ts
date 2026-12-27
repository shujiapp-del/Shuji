// Historial de llamadas: qué queda anotado de cada una, en la conversación y en la lista.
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
const last = async (p: any, other: string) => (await p('GET', `/api/chats/${other}/messages`)).body.messages.at(-1);
const unread = async (p: any, other: string) => (await p('GET', '/api/chats')).body.chats.find((c: any) => c.user.username === other)?.unread;

test('una llamada contestada, una rechazada y una perdida', async () => {
  const [ana, beto, caro] = [await person('ca.ana'), await person('ca.beto'), await person('ca.caro')];
  const call = async (video = false) => (await ana('POST', '/api/chats/ca.beto/call', { video })).body.callId;

  // contestada: cuánto duró, y no cuenta como mensaje sin leer
  let id = await call(true);
  await beto('POST', `/api/chats/ca.ana/call/${id}/accept`);
  app.db.query('UPDATE dm_calls SET answered_at = answered_at - 65000 WHERE id = ?').run(id);
  await beto('POST', `/api/chats/ca.ana/call/${id}/hangup`);
  expect((await last(ana, 'ca.beto')).body).toMatch(/^:call:video:answered:6[56]:$/);
  expect((await last(ana, 'ca.beto')).mine).toBe(true);
  expect(await unread(beto, 'ca.ana')).toBe(0);

  // rechazada por quien la recibe
  id = await call();
  await beto('POST', `/api/chats/ca.ana/call/${id}/decline`);
  expect((await last(beto, 'ca.ana')).body).toBe(':call:voice:declined:0:');
  expect(await unread(beto, 'ca.ana')).toBe(0);

  // quien llama se cansa: para la otra persona es una llamada perdida, y eso sí se avisa
  id = await call();
  await ana('POST', `/api/chats/ca.beto/call/${id}/decline`);
  expect((await last(beto, 'ca.ana')).body).toBe(':call:voice:missed:0:');
  expect(await unread(beto, 'ca.ana')).toBe(1);

  // nadie contesta y a quien la recibe se le acaba el tiempo: perdida, no rechazada
  id = await call();
  await beto('POST', `/api/chats/ca.ana/call/${id}/decline`, { timeout: true });
  expect((await last(beto, 'ca.ana')).body).toBe(':call:voice:missed:0:');

  // se cerró todo y la llamada quedó sonando: el barrido la da por perdida y deja volver a llamar
  id = await call();
  app.db.query('UPDATE dm_calls SET created_at = created_at - 120000 WHERE id = ?').run(id);
  app.sweepCalls();
  expect((await ana('POST', '/api/chats/ca.caro/call', {})).status).toBe(201);

  const mine = (await ana('GET', '/api/calls')).body.calls;
  expect(mine.filter((c: any) => c.user.username === 'ca.beto').map((c: any) => [c.mine, c.video, c.result])).toEqual([[true, false, 'missed'], [true, false, 'missed'], [true, false, 'missed'], [true, false, 'declined'], [true, true, 'answered']]);
  const his = (await beto('GET', '/api/calls')).body.calls;
  expect(his[0]).toMatchObject({ mine: false, result: 'missed', user: { username: 'ca.ana' } });
  expect(his.at(-1).secs).toBeGreaterThanOrEqual(65);
  // la que sigue sonando no sale todavía; y nadie ve las llamadas de otras personas
  expect((await caro('GET', '/api/calls')).body.calls).toEqual([]);
  // borrar el historial propio no toca el de la otra persona
  expect((await ana('DELETE', '/api/calls')).status).toBe(200);
  expect((await ana('GET', '/api/calls')).body.calls).toEqual([]);
  expect((await beto('GET', '/api/calls')).body.calls).toHaveLength(5);
});

test('nadie puede escribir a mano el registro de una llamada', async () => {
  const [ana] = [await person('ca.ana2'), await person('ca.beto2')];
  expect((await ana('POST', '/api/chats/ca.beto2/messages', { body: ':call:voice:missed:0:' })).status).toBe(400);
});
