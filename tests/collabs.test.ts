// Publicar juntos: invitar, aceptar o no, y que la publicación salga en los dos perfiles y a quien sigue a cualquiera.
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
const captions = async (p: any, path: string) => (await p('GET', path)).body.posts.map((x: any) => x.caption);

test('hasta que acepta no se ve su nombre; al aceptar es de los dos', async () => {
  const [ana, beto, carla] = [await person('co.ana'), await person('co.beto'), await person('co.carla')];
  await carla('POST', '/api/follow/co.beto', { on: true }); // solo sigue a Beto
  const { post } = (await ana('PUT', '/api/posts?kind=text&caption=Juntos&audience=followers&with=co.beto,co.beto,co.ana,no.existe')).body;
  expect(post).toMatchObject({ coauthors: [], invited: ['co.beto'] });
  expect((await carla('GET', `/api/posts/${post.id}`)).status).toBe(404);
  expect(await captions(beto, '/api/users/co.beto/posts?kind=text')).toEqual([]);

  // la invitación llega a Actividad y deja ver la publicación aunque sea solo para seguidores
  expect((await beto('GET', '/api/notifications')).body.items[0]).toMatchObject({ type: 'collab', actor: { username: 'co.ana' }, post: { id: post.id }, pending: true });
  expect((await beto('GET', `/api/posts/${post.id}`)).body.post).toMatchObject({ invitedMe: true, coauthors: [] });
  expect((await carla('POST', `/api/posts/${post.id}/collab`, { accept: true })).status).toBe(404); // a ella nadie la invitó

  const mine = (await beto('POST', `/api/posts/${post.id}/collab`, { accept: true })).body.post;
  expect(mine).toMatchObject({ coauthors: [{ username: 'co.beto' }], invitedMe: false });
  expect((await ana('GET', '/api/notifications')).body.items[0]).toMatchObject({ type: 'collabok', actor: { username: 'co.beto' } });
  expect(await captions(carla, '/api/users/co.beto/posts?kind=text')).toEqual(['Juntos']);
  expect(await captions(carla, '/api/feed?tab=people')).toEqual(['Juntos']); // le llega por seguir a Beto
  expect((await carla('GET', '/api/users/co.beto/social')).body.posts).toBe(1);

  // salirse la quita de su perfil; la publicación sigue
  await beto('POST', `/api/posts/${post.id}/collab`, { accept: false });
  expect(await captions(carla, '/api/users/co.beto/posts?kind=text')).toEqual([]);
  expect((await ana('GET', `/api/posts/${post.id}`)).body.post.coauthors).toEqual([]);
});

test('no se invita a quien no deja que le etiqueten, ni a más de tres', async () => {
  const eva = await person('co.eva');
  const fran = await person('co.fran');
  expect((await fran('PATCH', '/api/me', { privacy: { tagPolicy: 'nobody' } })).status).toBe(200);
  for (const n of ['uno', 'dos', 'tres', 'cuatro']) await person(`co.${n}`);
  const { post } = (await eva('PUT', '/api/posts?kind=text&caption=Muchos&with=co.fran,co.uno,co.dos,co.tres,co.cuatro')).body;
  expect(post.invited).toEqual(['co.uno', 'co.dos', 'co.tres']);
});
