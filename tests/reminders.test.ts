// «Recordármelo»: un mensaje vuelve a la hora elegida, y se olvida si ese mensaje ya no está.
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
const HOUR = 3600_000;
const list = async (p: any) => (await p('GET', '/api/me/reminders')).body.reminders;
const activity = async (p: any) => (await p('GET', '/api/notifications')).body.items.filter((n: any) => n.type === 'reminder');

test('un mensaje de un chat vuelve a su hora, solo para quien lo pidió', async () => {
  const [ana, beto, otra] = [await person('re.ana'), await person('re.beto'), await person('re.otra')];
  await ana('POST', '/api/users/re.beto/follow'); await beto('POST', '/api/users/re.ana/follow');
  const id = (await beto('POST', '/api/chats/re.ana/messages', { body: 'Trae las llaves' })).body.message.id;
  const at = Date.now() + HOUR;

  expect((await ana('POST', '/api/me/reminders', { kind: 'chat', message: id, at: Date.now() - 1 })).status).toBe(400);
  expect((await otra('POST', '/api/me/reminders', { kind: 'chat', message: id, at })).status).toBe(404);
  expect((await ana('POST', '/api/me/reminders', { kind: 'chat', message: id, at })).status).toBe(201);
  expect((await ana('POST', '/api/me/reminders', { kind: 'chat', message: id, at: at + HOUR })).status).toBe(201); // cambia la hora
  expect(await list(ana)).toMatchObject([{ chat: 're.beto', body: 'Trae las llaves', at: at + HOUR }]);
  expect(await list(beto)).toEqual([]);

  app.sweepReminders(at);
  expect(await activity(ana)).toEqual([]);
  app.sweepReminders(at + HOUR);
  expect((await activity(ana))[0].remind).toMatchObject({ chat: 're.beto', message: id, body: 'Trae las llaves' });
  expect(await activity(beto)).toEqual([]);
  expect(await list(ana)).toEqual([]);

  await beto('DELETE', `/api/chats/re.ana/messages/${id}?scope=all`);
  expect(await activity(ana)).toEqual([]); // borrado para todos: tampoco queda en Actividad
});

test('en un grupo, y quien sale de él se queda sin el recordatorio', async () => {
  const [ana, beto] = [await person('re.gana'), await person('re.gbeto')];
  const { group } = (await ana('POST', '/api/groups', { name: 'Viaje' })).body;
  await beto('POST', '/api/groups/join', { code: (await ana('GET', `/api/groups/${group.id}`)).body.group.code });
  const mid = (await ana('POST', `/api/groups/${group.id}/messages`, { body: 'Reservad ya' })).body.message.id;
  const at = Date.now() + HOUR;
  for (const p of [ana, beto]) expect((await p('POST', '/api/me/reminders', { kind: 'group', message: mid, at })).status).toBe(201);
  expect(await list(beto)).toMatchObject([{ group: String(group.id), name: 'Viaje', body: 'Reservad ya' }]);
  const mine = (await list(ana))[0].id;
  await beto('DELETE', `/api/me/reminders/${mine}`); // el de otra persona no se toca
  expect(await list(ana)).toHaveLength(1);
  await beto('POST', `/api/groups/${group.id}/leave`);
  app.sweepReminders(at);
  expect(await activity(ana)).toHaveLength(1); // también sirve para lo que escribió uno mismo
  expect(await activity(beto)).toEqual([]);
});
