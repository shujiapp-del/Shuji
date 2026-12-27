// Invitar a amigos: un enlace propio que dice quién invita y avisa cuando alguien se une con él.
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { createApp } from '../server/app';

let app: any; let base = '';
beforeAll(() => { app = createApp({ dbPath: ':memory:', webDir: 'web', port: 0, authAttemptsPerMinute: 10_000 } as any); base = `http://localhost:${app.port}`; });
afterAll(() => app.stop());
async function person(username: string, invite?: string) {
  const res = await fetch(`${base}/api/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, name: username, password: 'claveSegura123', birthDate: '1995-04-02', acceptedTerms: true, invite }) });
  const cookie = res.headers.get('set-cookie')!.split(';')[0];
  return async (method: string, path: string, body?: unknown) => { const r = await fetch(base + path, { method, headers: { cookie, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, body: await r.json().catch(() => null) as any }; };
}
const open = async (code: string) => { const r = await fetch(`${base}/api/invites/${code}`); return { status: r.status, body: await r.json() as any }; };

test('el enlace es siempre el mismo, dice quién invita y no revela nada más', async () => {
  const ana = await person('inv.ana');
  const { code, joined } = (await ana('GET', '/api/me/invite')).body;
  expect(code).toMatch(/^[a-z0-9]{10}$/);
  expect(joined).toEqual([]);
  expect((await ana('GET', '/api/me/invite')).body.code).toBe(code);
  const seen = await open(code);
  expect(seen.body.from).toEqual({ username: 'inv.ana', name: 'inv.ana', photo: null });
  expect((await open('zzzzzzzzzz')).status).toBe(404);
});

test('al unirse alguien, quien invitó recibe un aviso y le sale en su lista', async () => {
  const beto = await person('inv.beto');
  const { code } = (await beto('GET', '/api/me/invite')).body;
  const carla = await person('inv.carla', code);
  expect((await beto('GET', '/api/me/invite')).body.joined.map((u: any) => u.username)).toEqual(['inv.carla']);
  const notes = (await beto('GET', '/api/notifications')).body.items;
  expect(notes[0]).toMatchObject({ type: 'joined', actor: { username: 'inv.carla' }, following: false });
  // a quien llega se le enseña primero quien le invitó, hasta que le siga
  const first = async () => (await carla('GET', '/api/users/suggestions')).body.suggestions[0];
  expect(await first()).toMatchObject({ user: { username: 'inv.beto' }, invitedYou: true });
  await carla('POST', '/api/follow/inv.beto', { on: true });
  expect(await first()).toBeUndefined();
});

test('un código que no existe no impide crear la cuenta, y nadie se invita a sí mismo', async () => {
  const dani = await person('inv.dani', 'noexiste00');
  expect((await dani('GET', '/api/me')).body.user.username).toBe('inv.dani');
  expect((await dani('GET', '/api/users/suggestions')).body.suggestions).toEqual([]);
});

test('los grupos en común son solo los que compartís', async () => {
  const [eva, fran] = [await person('inv.eva'), await person('inv.fran')];
  const { group } = (await eva('POST', '/api/groups', { name: 'Solo de Eva' })).body;
  expect((await fran('GET', '/api/users/inv.eva/groups')).body.groups).toEqual([]);
  const { code } = (await eva('GET', `/api/groups/${group.id}`)).body.group;
  await fran('POST', '/api/groups/join', { code });
  expect((await fran('GET', '/api/users/inv.eva/groups')).body.groups).toMatchObject([{ id: group.id, name: 'Solo de Eva', members: 2 }]);
  expect((await fran('GET', '/api/users/inv.fran/groups')).status).toBe(404);
});
