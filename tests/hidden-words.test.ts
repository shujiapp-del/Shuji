// Palabras ocultas: qué coincide, y que un comentario oculto solo lo vean quien lo escribió y, aparte, quien publica.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createApp } from '../server/app';
import { cleanWords, hits } from '../server/hidden-words';

let app: any; let base = '';
beforeAll(() => { app = createApp({ dbPath: ':memory:', webDir: 'web', port: 0, authAttemptsPerMinute: 10_000 } as any); base = `http://localhost:${app.port}`; });
afterAll(() => app.stop());
async function person(username: string) {
  const res = await fetch(`${base}/api/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, name: username, password: 'claveSegura123', birthDate: '1995-04-02', acceptedTerms: true }) });
  const cookie = res.headers.get('set-cookie')!.split(';')[0];
  return async (method: string, path: string, body?: unknown) => { const r = await fetch(base + path, { method, headers: { cookie, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, body: (await r.json().catch(() => null)) as any }; };
}

test('coincide con la palabra entera, sin mirar tildes ni mayúsculas', () => {
  const w = { words: ['tonto', 'qué asco', '🤡'], common: false };
  for (const t of ['eres TONTO', 'tontó!', '¡Que  asco!', 'jaja 🤡🤡']) expect([t, hits(w, t)]).toEqual([t, true]);
  for (const t of ['tontos', 'atontado', 'qué rico', '']) expect([t, hits(w, t)]).toEqual([t, false]);
  expect([hits({ words: [], common: true }, 'vaya gilipollas'), hits({ words: [], common: false }, 'vaya gilipollas')]).toEqual([true, false]);
  expect(cleanWords([' Tonto ', 'tónto', '', 'x'.repeat(60), 5])).toEqual(['Tonto', 'x'.repeat(40)]);
});

describe('comentarios y solicitudes', () => {
  test('se ocultan a los demás, no avisan, y quien publica puede verlos y mostrarlos', async () => {
    const [ana, beto, caro] = [await person('hw.ana'), await person('hw.beto'), await person('hw.caro')];
    const set = await ana('PUT', '/api/me/hidden-words', { words: ['feo'], common: false });
    expect(set.body).toEqual({ words: ['feo'], common: false });
    const post = (await ana('PUT', '/api/posts?kind=text&caption=hola')).body.post;
    await beto('POST', `/api/posts/${post.id}/comments`, { body: 'qué feo' });
    await beto('POST', `/api/posts/${post.id}/comments`, { body: 'qué bonito' });
    const see = async (p: any, q = '') => { const { body } = await p('GET', `/api/posts/${post.id}/comments${q}`); return [body.comments.map((x: any) => x.body), body.total, body.hidden]; };
    expect(await see(caro)).toEqual([['qué bonito'], 1, undefined]);
    expect(await see(beto)).toEqual([['qué feo', 'qué bonito'], 1, undefined]); // a quien lo escribió no se le dice
    expect(await see(ana)).toEqual([['qué bonito'], 1, 1]);
    expect((await see(ana, '?hidden=1'))[0]).toEqual(['qué feo']);
    expect((await see(caro, '?hidden=1'))[0]).toEqual(['qué bonito']);
    expect((await ana('GET', '/api/notifications')).body.items.filter((n: any) => n.type === 'comment').length).toBe(1);
    const id = (await ana('GET', `/api/posts/${post.id}/comments?hidden=1`)).body.comments[0].id;
    expect((await caro('POST', `/api/comments/${id}/show`)).status).toBe(403);
    expect((await ana('POST', `/api/comments/${id}/show`)).status).toBe(200);
    expect((await see(caro))[1]).toBe(2);
    // cambiar la lista revisa lo ya comentado, pero respeta lo que se decidió mostrar
    await ana('PUT', '/api/me/hidden-words', { words: ['feo', 'bonito'], common: false });
    expect(await see(caro)).toEqual([['qué feo'], 1, undefined]);
    await ana('PUT', '/api/me/hidden-words', { words: [], common: false });
    expect((await see(caro))[1]).toBe(2);
  });
  test('una solicitud de mensaje con esas palabras no enseña el texto', async () => {
    const [ana, beto] = [await person('hw.dana'), await person('hw.eloy')];
    await ana('PATCH', '/api/me', { privacy: { messagePolicy: 'requests' } });
    await ana('PUT', '/api/me/hidden-words', { words: ['feo'], common: false });
    await beto('POST', '/api/chats/hw.dana/messages', { body: 'hola feo' });
    expect((await ana('GET', '/api/chats/requests')).body.requests[0]).toMatchObject({ preview: '', filtered: true });
  });
});
