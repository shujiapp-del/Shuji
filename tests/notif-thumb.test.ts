// La miniatura que lleva un aviso de Actividad tiene que existir: una historia que comparte una publicación
// no tiene foto propia, así que enseña la de la publicación.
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

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

test('el aviso de una historia que comparte una publicación lleva una miniatura que se puede abrir', async () => {
  const [ana, beto] = [await person('nt.ana'), await person('nt.beto')];
  const login = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'nt.ana', password: 'claveSegura123' }) });
  const cookie = login.headers.get('set-cookie')!.split(';')[0];
  const { post } = await (await fetch(`${base}/api/posts?kind=image&caption=foto&audience=everyone`, { method: 'PUT', headers: { cookie, 'Content-Type': 'image/png' }, body: PNG })).json() as any;
  const texto = (await ana('PUT', '/api/posts?kind=text&caption=hola&audience=everyone')).body.post;
  const aviso = async (postId: number) => {
    const { story } = (await ana('POST', '/api/stories/share-post', { postId, audience: 'everyone' })).body;
    await beto('POST', `/api/stories/${story.id}/react`, { emoji: '❤️' });
    return (await ana('GET', '/api/notifications')).body.items.find((n: any) => n.type === 'storyreact' && n.story?.id === story.id);
  };
  const conFoto = await aviso(post.id);
  expect(conFoto.story).toMatchObject({ kind: 'image', media: `/api/posts/${post.id}/media` });
  expect((await fetch(base + conFoto.story.media, { headers: { cookie } })).status).toBe(200);
  expect((await aviso(texto.id)).story.media).toBeNull();
});

test('volver a seguir a alguien no repite el aviso: se queda solo el último', async () => {
  const [ana, beto, caro] = [await person('nt.ana2'), await person('nt.beto2'), await person('nt.caro2')];
  await caro('POST', '/api/follow/nt.ana2', { on: true });
  for (const on of [true, false, true, false, true]) await beto('POST', '/api/follow/nt.ana2', { on });
  const items = (await ana('GET', '/api/notifications')).body.items.filter((n: any) => n.type === 'follow');
  expect(items.map((n: any) => n.actor.username)).toEqual(['nt.beto2', 'nt.caro2']);
  expect((await ana('GET', '/api/notifications/unread-count')).body.count).toBe(2);
});
