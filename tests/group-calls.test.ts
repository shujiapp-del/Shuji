// Llamadas de grupo: empezarlas desde cualquier canal, cámara y pantalla, y el aviso a quien no está.
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { createApp } from '../server/app';

let app: any; let base = '';
beforeAll(() => { app = createApp({ dbPath: ':memory:', webDir: 'web', port: 0, authAttemptsPerMinute: 10_000 } as any); base = `http://localhost:${app.port}`; });
afterAll(() => app.stop());
async function person(username: string) {
  const res = await fetch(`${base}/api/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, name: username, password: 'claveSegura123', birthDate: '1995-04-02', acceptedTerms: true }) });
  const cookie = res.headers.get('set-cookie')!.split(';')[0];
  const call = async (method: string, path: string, body?: unknown) => { const r = await fetch(base + path, { method, headers: { cookie, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, body: await r.json().catch(() => null) as any }; };
  return Object.assign(call, { cookie });
}
function live(p: any) {
  const got: any[] = [];
  const ws = new WebSocket(`${base.replace('http', 'ws')}/ws`, { headers: { cookie: p.cookie, origin: base } } as any);
  ws.onmessage = (e) => got.push(JSON.parse(String(e.data)));
  return new Promise<{ got: any[]; close: () => void }>((ok) => { ws.onopen = () => ok({ got, close: () => ws.close() }); });
}
const soon = () => new Promise((r) => setTimeout(r, 80));

test('cualquiera puede llamar al grupo; la segunda persona entra en la misma llamada', async () => {
  const [ana, beto] = [await person('gc.ana'), await person('gc.beto')];
  const { group } = (await ana('POST', '/api/groups', { name: 'Montaña' })).body;
  const { code } = (await ana('GET', `/api/groups/${group.id}`)).body.group;
  await beto('POST', '/api/groups/join', { code });
  const b = await live(beto);
  const first = (await ana('POST', `/api/groups/${group.id}/call`)).body; // no había canal de voz: se crea
  expect(first.channel).toMatchObject({ kind: 'voice', name: 'llamada' });
  await ana('POST', `/api/groups/${group.id}/voice/${first.channel.id}/join`, {});
  await soon();
  expect(b.got.find((e) => e.event === 'callstart')).toMatchObject({ group: group.id, channel: first.channel.id, by: { name: 'gc.ana' } });
  expect((await beto('POST', `/api/groups/${group.id}/call`)).body.channel.id).toBe(first.channel.id);
  await beto('POST', `/api/groups/${group.id}/voice/${first.channel.id}/join`, {});
  await soon();
  expect(b.got.filter((e) => e.event === 'callstart')).toHaveLength(1); // solo avisa quien la empieza
  expect((await beto('GET', '/api/groups')).body.groups[0].inCall).toBe(2);

  await ana('POST', `/api/groups/${group.id}/voice/${first.channel.id}/state`, { cam: true, screen: true });
  const seen = (await beto('GET', `/api/groups/${group.id}/voice`)).body.voice[first.channel.id];
  expect(seen.map((v: any) => [v.username, v.muted, v.cam, v.screen])).toEqual([['gc.ana', false, true, true], ['gc.beto', false, false, false]]);
  // al salir y volver a entrar se empieza sin cámara ni pantalla
  await ana('POST', `/api/groups/${group.id}/voice/${first.channel.id}/leave`, {});
  const again = (await ana('POST', `/api/groups/${group.id}/voice/${first.channel.id}/join`, {})).body.voice;
  expect(again.find((v: any) => v.username === 'gc.ana')).toMatchObject({ cam: false, screen: false });
  b.close();
});

test('quien no es del grupo no puede llamar', async () => {
  const [eva, fran] = [await person('gc.eva'), await person('gc.fran')];
  const { group } = (await eva('POST', '/api/groups', { name: 'Cerrado' })).body;
  expect((await fran('POST', `/api/groups/${group.id}/call`)).status).toBeGreaterThanOrEqual(403);
});
