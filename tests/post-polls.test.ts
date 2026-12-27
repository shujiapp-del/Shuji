// Encuestas en publicaciones y citar una publicación.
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
const poll = (list: unknown, days = 1) => `poll=${encodeURIComponent(JSON.stringify(list))}&polldays=${days}`;

test('se vota una vez, y los resultados solo se ven al votar', async () => {
  const [ana, beto, carla] = [await person('pp.ana'), await person('pp.beto'), await person('pp.carla')];
  const { post } = (await ana('PUT', `/api/posts?kind=text&caption=%C2%BFD%C3%B3nde%20vamos%3F&${poll(['Playa', ' Monte '], 3)}`)).body;
  expect(post.poll).toMatchObject({ options: [{ text: 'Playa', votes: 0 }, { text: 'Monte', votes: 0 }], total: 0, choice: null, ended: false });
  const seen = (await beto('GET', `/api/posts/${post.id}`)).body.post.poll;
  expect(seen.options.map((o: any) => o.votes)).toEqual([null, null]);
  expect((await beto('POST', `/api/posts/${post.id}/vote`, { choice: 1 })).body.poll).toMatchObject({ choice: 1, total: 1, options: [{ votes: 0 }, { votes: 1 }] });
  expect((await beto('POST', `/api/posts/${post.id}/vote`, { choice: 0 })).status).toBe(409);
  expect((await carla('POST', `/api/posts/${post.id}/vote`, { choice: 7 })).status).toBe(400);
  expect((await ana('GET', `/api/posts/${post.id}`)).body.post.poll.total).toBe(1);
});

test('opciones de menos, repetidas o de una duración rara no se publican', async () => {
  const dani = await person('pp.dani');
  for (const q of [poll(['Una']), poll(['Sí', 'sí']), poll(['A', 'B', 'C', 'D', 'E']), poll(['A', 'B'], 90), 'poll=%7B']) expect((await dani('PUT', `/api/posts?kind=text&caption=x&${q}`)).status).toBe(400);
  expect((await dani('GET', '/api/users/pp.dani/posts?kind=text')).body.posts).toEqual([]);
});

test('citar enseña la publicación de dentro solo a quien puede verla', async () => {
  const [eva, fran, gala] = [await person('pp.eva'), await person('pp.fran'), await person('pp.gala')];
  await fran('POST', '/api/follow/pp.eva', { on: true });
  const { post } = (await eva('PUT', '/api/posts?kind=text&caption=Solo%20para%20quien%20me%20sigue&audience=followers')).body;
  const quote = (await fran('PUT', `/api/posts?kind=text&caption=Muy%20de%20acuerdo&quote=${post.id}`)).body.post;
  expect(quote.quote).toMatchObject({ id: post.id, caption: 'Solo para quien me sigue', user: { username: 'pp.eva' } });
  expect((await gala('GET', `/api/posts/${quote.id}`)).body.post.quote).toEqual({ gone: true });
  expect((await gala('PUT', `/api/posts?kind=text&caption=x&quote=${post.id}`)).status).toBe(404); // no puede citar lo que no ve
  await eva('DELETE', `/api/posts/${post.id}`);
  expect((await fran('GET', `/api/posts/${quote.id}`)).body.post).toMatchObject({ caption: 'Muy de acuerdo', quote: { gone: true } });
});

test('al terminar la encuesta se avisa una vez a quien la publicó y a quien votó', async () => {
  const [ana, beto, carla] = [await person('pe.ana'), await person('pe.beto'), await person('pe.carla')];
  const { post } = (await ana('PUT', `/api/posts?kind=text&caption=x&${poll(['A', 'B'])}`)).body;
  await ana('PUT', `/api/posts?kind=text&caption=sin%20votos&${poll(['A', 'B'])}`);
  await beto('POST', `/api/posts/${post.id}/vote`, { choice: 1 });
  const ends = async (p: any) => (await p('GET', '/api/notifications')).body.items.filter((n: any) => n.type === 'pollend');
  app.sweepPolls();
  expect(await ends(ana)).toEqual([]);
  app.sweepPolls(Date.now() + 2 * 86_400_000);
  app.sweepPolls(Date.now() + 2 * 86_400_000);
  expect(await ends(ana)).toMatchObject([{ mine: true, post: { id: post.id } }]);
  expect(await ends(beto)).toMatchObject([{ mine: false, post: { id: post.id } }]);
  expect(await ends(carla)).toEqual([]);
});
