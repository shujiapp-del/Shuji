// Eventos de un grupo: quién los crea, quién dice que va, y el aviso una hora antes.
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

test('crear un evento, decir si vas y ver quién va', async () => {
  const [ana, beto, otra] = [await person('ev.ana'), await person('ev.beto'), await person('ev.otra')];
  const { group } = (await ana('POST', '/api/groups', { name: 'Excursiones' })).body;
  await beto('POST', '/api/groups/join', { code: (await ana('GET', `/api/groups/${group.id}`)).body.group.code });
  const channel = (await ana('GET', `/api/groups/${group.id}`)).body.channels[0].id;
  const at = Date.now() + 48 * HOUR;

  expect((await ana('POST', `/api/groups/${group.id}/events`, { channel, title: '', startsAt: at })).status).toBe(400);
  expect((await ana('POST', `/api/groups/${group.id}/events`, { channel, title: 'Ayer', startsAt: Date.now() - HOUR })).status).toBe(400);
  const made = await ana('POST', `/api/groups/${group.id}/events`, { channel, title: 'Ruta del Cares', startsAt: at, place: 'Poncebos', detail: 'Llevad agua' });
  expect(made.status).toBe(201);
  const ev = made.body.event;
  expect(ev).toMatchObject({ title: 'Ruta del Cares', place: 'Poncebos', startsAt: at, mine: 'yes', counts: { yes: 1, maybe: 0, no: 0 }, canManage: true });
  expect(made.body.message.body).toBe(`:event:${ev.id}:`);

  const url = `/api/groups/${group.id}/events/${ev.id}`;
  expect((await beto('GET', url)).body.event).toMatchObject({ mine: null, canManage: false });
  expect((await beto('POST', `${url}/rsvp`, { answer: 'quizas' })).status).toBe(400);
  expect((await beto('POST', `${url}/rsvp`, { answer: 'maybe' })).body.event.counts).toEqual({ yes: 1, maybe: 1, no: 0 });
  expect((await beto('POST', `${url}/rsvp`, { answer: 'yes' })).body.event).toMatchObject({ mine: 'yes', counts: { yes: 2, maybe: 0, no: 0 } });
  const full = (await ana('GET', url)).body.event;
  expect(full.people.yes.map((u: any) => u.username).sort()).toEqual(['ev.ana', 'ev.beto']);

  // quien no es del grupo no lo ve; quien no lo creó no lo cambia
  expect((await otra('GET', url)).status).toBe(404);
  expect((await beto('PATCH', url, { title: 'Otro' })).status).toBe(403);
  expect((await ana('PATCH', url, { title: 'Ruta larga', startsAt: at + HOUR })).body.event).toMatchObject({ title: 'Ruta larga', startsAt: at + HOUR, place: 'Poncebos' });

  // la lista del grupo trae lo que viene; un evento cancelado sale de ella pero sigue explicando qué pasó
  expect((await beto('GET', `/api/groups/${group.id}/events`)).body.events.map((e: any) => e.id)).toEqual([ev.id]);
  expect((await beto('DELETE', url)).status).toBe(403);
  expect((await ana('DELETE', url)).body.event.cancelled).toBe(true);
  expect((await beto('GET', `/api/groups/${group.id}/events`)).body.events).toEqual([]);
  expect((await beto('POST', `${url}/rsvp`, { answer: 'no' })).status).toBe(400);
});

test('una hora antes se avisa una sola vez a quien va o quizá vaya', async () => {
  const [ana, beto, caro] = [await person('ev.ana2'), await person('ev.beto2'), await person('ev.caro2')];
  const { group } = (await ana('POST', '/api/groups', { name: 'Cena' })).body;
  const info = (await ana('GET', `/api/groups/${group.id}`)).body;
  for (const p of [beto, caro]) await p('POST', '/api/groups/join', { code: info.group.code });
  const { event } = (await ana('POST', `/api/groups/${group.id}/events`, { channel: info.channels[0].id, title: 'Cena', startsAt: Date.now() + 50 * 60_000 })).body;
  await beto('POST', `/api/groups/${group.id}/events/${event.id}/rsvp`, { answer: 'maybe' });
  await caro('POST', `/api/groups/${group.id}/events/${event.id}/rsvp`, { answer: 'no' });
  app.sweepEvents();
  app.sweepEvents();
  const got = async (p: any) => (await p('GET', '/api/notifications')).body.items.filter((n: any) => n.type === 'eventsoon');
  expect(await got(ana)).toHaveLength(1);
  expect((await got(beto))[0]).toMatchObject({ type: 'eventsoon', group: { name: 'Cena', title: 'Cena' } });
  expect(await got(beto)).toHaveLength(1);
  expect(await got(caro)).toHaveLength(0);
});
