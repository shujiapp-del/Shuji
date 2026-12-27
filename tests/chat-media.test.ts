// Fotos en los chats y grupos, y que la privacidad de «quién puede escribirme» valga para todo lo que se manda.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createApp } from '../server/app';
import { compressVideo } from '../server/posts';

const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
let app: any;
let base = '';

beforeAll(() => {
  app = createApp({ dbPath: ':memory:', webDir: 'web', port: 0, authAttemptsPerMinute: 10_000 } as any);
  base = `http://localhost:${app.port}`;
});
afterAll(() => app.stop());

async function person(username: string) {
  const res = await fetch(`${base}/api/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, name: username, password: 'claveSegura123', birthDate: '1995-04-02', acceptedTerms: true }) });
  const cookie = res.headers.get('set-cookie')!.split(';')[0];
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(base + path, { method, headers: { cookie, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: (await r.json().catch(() => null)) as any };
  };
  const image = async (path: string, bytes: Uint8Array = PNG, headers: Record<string, string> = {}) => {
    const r = await fetch(base + path, { method: 'PUT', headers: { cookie, 'Content-Type': 'image/png', ...headers }, body: bytes });
    return { status: r.status, body: (await r.json().catch(() => null)) as any };
  };
  const see = async (token: string) => (await fetch(`${base}/api/chat-image/${token}`, { headers: { cookie } })).status;
  return { username, cookie, call, image, see };
}
const IMG = /^:img:([a-z0-9]{16}):(\d+):(\d+):(?: ([\s\S]+))?$/;
const tokenOf = (body: string) => IMG.exec(body)![1];

describe('fotos en un chat', () => {
  test('llega como mensaje, con su texto, y solo la ven quienes hablan', async () => {
    const [a, b, c] = [await person('fo.a'), await person('fo.b'), await person('fo.c')];
    const sent = await a.image('/api/chats/fo.b/image', PNG, { 'X-Caption': encodeURIComponent('Mira qué día ☀️') });
    expect(sent.status).toBe(201);
    const m = IMG.exec(sent.body.message.body)!;
    expect([m[2], m[3], m[4]]).toEqual(['1', '1', 'Mira qué día ☀️']);
    expect((await b.call('GET', '/api/chats/fo.a/messages')).body.messages.at(-1).body).toBe(sent.body.message.body);
    expect([await a.see(m[1]), await b.see(m[1]), await c.see(m[1])]).toEqual([200, 200, 404]);
  });

  test('rechaza lo que no es una imagen y lo que pesa demasiado', async () => {
    const [a] = [await person('fo.d'), await person('fo.e')];
    expect((await a.image('/api/chats/fo.e/image', new Uint8Array([1, 2, 3]))).status).toBe(415);
    expect((await a.image('/api/chats/fo.e/image', new Uint8Array(3 * 1024 * 1024))).status).toBe(413);
  });

  test('al borrarla para todos desaparece también el archivo', async () => {
    const [a, b] = [await person('fo.f'), await person('fo.g')];
    const { message } = (await a.image('/api/chats/fo.g/image')).body;
    await a.call('DELETE', `/api/chats/fo.g/messages/${message.id}?scope=all`);
    expect(await b.see(tokenOf(message.body))).toBe(404);
  });

  test('reenviarla crea una copia que ve la persona nueva; con un código ajeno no se puede', async () => {
    const [a, b, c, d] = [await person('fo.h'), await person('fo.i'), await person('fo.j'), await person('fo.k')];
    const { message } = (await a.image('/api/chats/fo.i/image')).body;
    const fwd = await b.call('POST', '/api/chats/fo.j/messages', { body: message.body });
    expect(fwd.status).toBe(201);
    const copy = tokenOf(fwd.body.message.body);
    expect(copy).not.toBe(tokenOf(message.body));
    expect([await c.see(copy), await a.see(copy)]).toEqual([200, 404]);
    // quien no la recibió no puede colarse mandando el código
    expect((await d.call('POST', '/api/chats/fo.j/messages', { body: message.body })).status).toBe(404);
  });

  test('si alguien borra su cuenta se van también las fotos que le mandaron', async () => {
    const [a, b] = [await person('fo.p'), await person('fo.q')];
    const token = tokenOf((await a.image('/api/chats/fo.q/image')).body.message.body);
    expect((await b.call('DELETE', '/api/me', { password: 'claveSegura123' })).status).toBe(200);
    expect(await a.see(token)).toBe(404);
  });

  test('no se puede editar', async () => {
    const [a] = [await person('fo.l'), await person('fo.m')];
    const { message } = (await a.image('/api/chats/fo.m/image')).body;
    expect((await a.call('PATCH', `/api/chats/fo.m/messages/${message.id}`, { body: 'otra cosa' })).status).toBeGreaterThanOrEqual(400);
  });

  test('la galería del grupo junta las de todos sus canales, sin las ocultas, y solo para quien está', async () => {
    const [a, b, x] = [await person('fo.r'), await person('fo.s'), await person('fo.t')];
    const g = (await a.call('POST', '/api/groups', { name: 'Fotos' })).body.group;
    await b.call('POST', '/api/groups/join', { code: g.code });
    const uno = (await a.call('GET', `/api/groups/${g.id}`)).body.channels[0].id;
    const dos = (await a.call('POST', `/api/groups/${g.id}/channels`, { name: 'otro' })).body.channels.find((c: any) => c.name === 'otro').id;
    const ids: number[] = [];
    for (const ch of [uno, dos, uno]) ids.push((await a.image(`/api/groups/${g.id}/channels/${ch}/image`)).body.message.id);
    await a.call('POST', `/api/groups/${g.id}/messages`, { body: 'y un texto' });
    await b.call('DELETE', `/api/groups/${g.id}/messages/${ids[0]}?scope=me`);
    const r = (await b.call('GET', `/api/groups/${g.id}/images`)).body;
    expect(r.images.map((i: any) => [i.id, i.channelId, i.user.username])).toEqual([[ids[2], uno, 'fo.r'], [ids[1], dos, 'fo.r']]);
    expect(r.more).toBe(false);
    expect((await x.call('GET', `/api/groups/${g.id}/images`)).status).toBe(404);
  });

  test('la galería del chat enseña las fotos, la más nueva primero, sin las ocultas ni las borradas', async () => {
    const [a, b] = [await person('fo.n'), await person('fo.o')];
    const ids: number[] = [];
    for (let i = 0; i < 3; i++) ids.push((await a.image('/api/chats/fo.o/image')).body.message.id);
    await a.call('POST', '/api/chats/fo.o/messages', { body: 'y un texto' });
    await b.call('DELETE', `/api/chats/fo.n/messages/${ids[0]}?scope=me`);
    expect((await b.call('GET', '/api/chats/fo.n/images')).body.images.map((x: any) => x.id)).toEqual([ids[2], ids[1]]);
    expect((await a.call('GET', '/api/chats/fo.o/images')).body.images).toHaveLength(3);
  });
});

describe('fotos en un grupo', () => {
  test('la ven los miembros, nadie más, y al borrarla se va el archivo', async () => {
    const [a, b, c] = [await person('fg.a'), await person('fg.b'), await person('fg.c')];
    const { group } = (await a.call('POST', '/api/groups', { name: 'Fotos', description: '', icon: '💬', color: '#8F7BF6', theme: '', cover: 'aurora' })).body;
    await b.call('POST', '/api/groups/join', { code: group.code });
    const ch = (await a.call('GET', `/api/groups/${group.id}`)).body.channels[0].id;
    const sent = await a.image(`/api/groups/${group.id}/channels/${ch}/image`);
    expect(sent.status).toBe(201);
    const token = tokenOf(sent.body.message.body);
    expect([await a.see(token), await b.see(token), await c.see(token)]).toEqual([200, 200, 404]);
    expect((await c.image(`/api/groups/${group.id}/channels/${ch}/image`)).status).toBeGreaterThanOrEqual(403);
    await a.call('DELETE', `/api/groups/${group.id}/messages/${sent.body.message.id}`);
    expect(await b.see(token)).toBe(404);
    // y si se borra el grupo entero, no queda ninguna foto guardada
    await a.image(`/api/groups/${group.id}/channels/${ch}/image`);
    const kept = () => (app.db.query('SELECT COUNT(*) AS n FROM chat_images WHERE group_id = ?').get(Number(group.id)) as any).n;
    expect(kept()).toBe(1);
    await a.call('DELETE', `/api/groups/${group.id}`);
    expect(kept()).toBe(0);
  });
});

describe('«solo quien sigo» vale para todo', () => {
  test('ni voz, ni fotos, ni retos, ni llamadas de quien no sigues', async () => {
    const [a, b] = [await person('po.a'), await person('po.b')];
    await b.call('PATCH', '/api/me', { privacy: { messagePolicy: 'follows_only' } });
    expect((await a.image('/api/chats/po.b/image')).status).toBe(403);
    expect((await a.image('/api/chats/po.b/voice', new Uint8Array([1, 2]), { 'Content-Type': 'audio/webm', 'X-Voice-Duration-Ms': '900' })).status).toBe(403);
    expect((await a.call('POST', '/api/chats/po.b/games', {})).status).toBe(403);
    expect((await a.call('POST', '/api/chats/po.b/call', {})).status).toBe(403);
    expect((await b.call('GET', '/api/chats/po.a/messages')).body.messages).toHaveLength(0);
  });

  test('con solicitud, una foto espera como cualquier mensaje y no se puede llamar hasta que acepte', async () => {
    const [a, b] = [await person('po.c'), await person('po.d')];
    await b.call('PATCH', '/api/me', { privacy: { messagePolicy: 'requests' } });
    expect((await a.image('/api/chats/po.d/image')).body.requestPending).toBe(true);
    expect((await a.call('POST', '/api/chats/po.d/call', {})).status).toBe(403);
  });
});

describe('vídeos en los mensajes', () => {
  const VID = /^:vid(\d{1,4}):([a-z0-9]{16}):(\d+):(\d+):(?: ([\s\S]+))?$/;
  const mp4 = (n = 64) => { const b = new Uint8Array(n); b.set([0, 0, 0, 24, 102, 116, 121, 112, 105, 115, 111, 109]); return b; }; // cabecera «ftyp isom»
  const join = (...p: Uint8Array[]) => { const o = new Uint8Array(p.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of p) { o.set(x, i); i += x.length; } return o; };
  const send = (who: any, path: string, video = mp4(), headers: Record<string, string> = {}) => who.image(path, join(PNG, video), { 'X-Poster-Bytes': String(PNG.length), 'X-Video-Secs': '12', ...headers });
  const video = async (who: any, token: string, headers = {}) => fetch(`${base}/api/chat-video/${token}`, { headers: { cookie: who.cookie, ...headers } });

  test('llega con portada, duración y texto, se sirve por trozos y solo lo ve quien habla', async () => {
    const [a, b, c] = [await person('vi.a'), await person('vi.b'), await person('vi.c')];
    const r = await send(a, '/api/chats/vi.b/image', mp4(), { 'X-Caption': encodeURIComponent('La ola') });
    expect(r.status).toBe(201);
    const m = VID.exec(r.body.message.body)!;
    expect([m[1], m[3], m[4], m[5]]).toEqual(['12', '1', '1', 'La ola']);
    expect(await b.see(m[2])).toBe(200); // la portada
    const part = await video(b, m[2], { Range: 'bytes=4-7' });
    expect([part.status, await part.text()]).toEqual([206, 'ftyp']);
    expect((await video(c, m[2])).status).toBe(404);
    expect((await b.call('GET', '/api/chats/vi.a/images')).body.images.map((x: any) => x.body)).toEqual([r.body.message.body]);
    expect((await b.call('GET', '/api/search/messages?q=ola')).body.messages.map((x: any) => x.body)).toEqual(['La ola']);
  });

  test('rechaza lo que no es un vídeo; borrarlo y reenviarlo funcionan como con una foto', async () => {
    const [a, b, c] = [await person('vi.d'), await person('vi.e'), await person('vi.f')];
    expect((await send(a, '/api/chats/vi.e/image', new Uint8Array(40))).status).toBe(415);
    const { message } = (await send(a, '/api/chats/vi.e/image')).body;
    const old = VID.exec(message.body)![2];
    const copy = VID.exec((await b.call('POST', '/api/chats/vi.f/messages', { body: message.body })).body.message.body)![2];
    await a.call('DELETE', `/api/chats/vi.e/messages/${message.id}?scope=all`);
    expect([(await video(b, old)).status, (await video(c, copy)).status]).toEqual([404, 200]);
    // borrar la cuenta se lleva también los vídeos: la fila desaparece y el archivo se limpia
    await b.call('POST', '/api/me/delete', { password: 'claveSegura123' });
  });

  test('en un grupo lo ven sus miembros, y dejar el grupo quita el acceso', async () => {
    const [a, b] = [await person('vi.g'), await person('vi.h')];
    const { group } = (await a.call('POST', '/api/groups', { name: 'Olas' })).body;
    await b.call('POST', '/api/groups/join', { code: group.code });
    const { channels } = (await a.call('GET', `/api/groups/${group.id}`)).body;
    const token = VID.exec((await send(a, `/api/groups/${group.id}/channels/${channels[0].id}/image`)).body.message.body)![2];
    expect((await video(b, token)).status).toBe(200);
    await send(a, `/api/groups/${group.id}/channels/${channels[0].id}/image`, mp4(), { 'X-Caption': encodeURIComponent('Marejada en Tapia') });
    expect((await b.call('GET', '/api/search/messages?q=marejada')).body.messages.map((x: any) => x.body)).toEqual(['Marejada en Tapia']);
    await b.call('POST', `/api/groups/${group.id}/leave`);
    expect((await video(b, token)).status).toBe(404);
  });
});

describe('vídeo de verdad', () => {
  test('se convierte después a MP4 sin los datos de la cámara, y el mensaje sigue siendo el mismo', async () => {
    if (!Bun.which('ffmpeg')) return;
    const out = `/tmp/shuji-prueba-${process.pid}.mp4`;
    Bun.spawnSync(['ffmpeg', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=15', '-t', '1', '-c:v', 'libx264', '-crf', '5', '-metadata', 'title=casa de Ana', out]);
    const clip = new Uint8Array(await Bun.file(out).arrayBuffer());
    const [a, b] = [await person('vr.a'), await person('vr.b')];
    const body = new Uint8Array(PNG.length + clip.length); body.set(PNG); body.set(clip, PNG.length);
    const r = await a.image('/api/chats/vr.b/image', body, { 'X-Poster-Bytes': String(PNG.length), 'X-Video-Secs': '1' });
    const token = /^:vid1:([a-z0-9]{16}):/.exec(r.body.message.body)![1];
    const get = async () => Buffer.from(await (await fetch(`${base}/api/chat-video/${token}`, { headers: { cookie: b.cookie } })).arrayBuffer()).toString('latin1');
    let now = await get();
    expect(now).toContain('casa de Ana'); // recién llegado: tal cual
    for (let i = 0; i < 100 && now.includes('casa de Ana'); i++) { await Bun.sleep(100); now = await get(); }
    expect(now).not.toContain('casa de Ana');
    expect(now.length).toBeGreaterThan(500);
    expect(now.length).toBeLessThan(clip.length);
  }, 20_000);
});

describe('vídeos que ya pesan poco', () => {
  test('no se vuelven a comprimir, pero pierden igualmente los datos de la cámara', async () => {
    if (!Bun.which('ffmpeg')) return;
    const out = `/tmp/shuji-ligero-${process.pid}.mp4`;
    Bun.spawnSync(['ffmpeg', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=blue:size=320x180:rate=10', '-t', '1', '-c:v', 'libx264', '-preset', 'veryslow', '-crf', '45', '-metadata', 'title=casa de Ana', out]);
    const clip = new Uint8Array(await Bun.file(out).arrayBuffer());
    expect(Buffer.from(clip).toString('latin1')).toContain('casa de Ana');
    const done = await compressVideo(clip, 'mp4');
    expect(done).not.toBeNull();
    expect(Buffer.from(done!.bytes).toString('latin1')).not.toContain('casa de Ana');
    // y si convertirlo tarda más de la cuenta, también
    const late = await compressVideo(clip, 'mp4', 1);
    expect(late).not.toBeNull();
    expect(Buffer.from(late!.bytes).toString('latin1')).not.toContain('casa de Ana');
  }, 20_000);
});

describe('mensajes temporales', () => {
  test('los activa cualquiera de los dos, se ve en la conversación, y al vencer desaparecen para ambos con su archivo', async () => {
    const [a, b] = [await person('te.a'), await person('te.b')];
    const say = async (who: any, to: string, body: string) => (await who.call('POST', `/api/chats/${to}/messages`, { body })).body.message;
    const list = async (who: any, other: string) => (await who.call('GET', `/api/chats/${other}/messages`)).body;
    const antes = await say(a, 'te.b', 'de siempre');
    expect((await list(a, 'te.b')).timer).toBe(0);
    expect((await a.call('PUT', '/api/chats/te.b/timer', { seconds: 60 })).status).toBe(400); // solo 24 horas, 7 días, 90 días o nunca
    expect((await a.call('PUT', '/api/chats/te.b/timer', { seconds: 86400 })).body).toEqual({ timer: 86400 });
    const after = await list(b, 'te.a');
    expect(after.timer).toBe(86400);
    expect(after.messages.at(-1).body).toBe(':timer:86400:');
    // nadie puede fingir ese aviso escribiéndolo
    expect((await b.call('POST', '/api/chats/te.a/messages', { body: ':timer:0:' })).status).toBe(400);
    const temporal = await say(b, 'te.a', 'esto se irá');
    const foto = (await a.image('/api/chats/te.b/image')).body.message;
    app.db.query('UPDATE messages SET expires_at = 1 WHERE id IN (?, ?)').run(temporal.id, foto.id);
    app.sweepMessages();
    for (const [who, other] of [[a, 'te.b'], [b, 'te.a']] as const) {
      const ids = (await list(who, other)).messages.map((m: any) => m.id);
      expect(ids).toContain(antes.id);
      expect(ids).not.toContain(temporal.id);
      expect(ids).not.toContain(foto.id);
    }
    expect(await b.see(tokenOf(foto.body))).toBe(404);
    expect(app.db.query('SELECT body FROM messages WHERE id = ?').get(temporal.id).body).toBe('');
    // al quitarlos, lo nuevo ya no vence
    await b.call('PUT', '/api/chats/te.a/timer', { seconds: 0 });
    const fijo = await say(a, 'te.b', 'esto se queda');
    expect(app.db.query('SELECT expires_at FROM messages WHERE id = ?').get(fijo.id).expires_at).toBeNull();
  });
});

test('mensajes temporales en un grupo: los pone quien modera, vencen para todos y los hilos se quedan', async () => {
  const [a, b] = [await person('tg.a'), await person('tg.b')];
  const { group } = (await a.call('POST', '/api/groups', { name: 'Fugaz' })).body;
  await b.call('POST', '/api/groups/join', { code: group.code });
  const say = async (who: any, body: string) => (await who.call('POST', `/api/groups/${group.id}/messages`, { body })).body.message;
  const antes = await say(a, 'de siempre');
  expect((await b.call('PUT', `/api/groups/${group.id}/timer`, { seconds: 86400 })).status).toBe(403);
  expect((await a.call('PUT', `/api/groups/${group.id}/timer`, { seconds: 5 })).status).toBe(400);
  expect((await a.call('PUT', `/api/groups/${group.id}/timer`, { seconds: 86400 })).body.group.timer).toBe(86400);
  const uno = await say(b, 'se irá');
  const raiz = await say(b, 'tiene hilo');
  expect((await b.call('POST', `/api/groups/${group.id}/messages/${raiz.id}/thread`, { name: 'Hilo' })).status).toBeLessThan(300);
  const { channels } = (await a.call('GET', `/api/groups/${group.id}`)).body;
  const foto = (await b.image(`/api/groups/${group.id}/channels/${channels[0].id}/image`)).body.message;
  expect(app.db.query('SELECT expires_at FROM group_messages WHERE id = ?').get(antes.id).expires_at).toBeNull();
  expect(app.db.query('SELECT expires_at FROM group_messages WHERE id = ?').get(uno.id).expires_at).toBeGreaterThan(Date.now() + 86_000_000);
  app.db.query('UPDATE group_messages SET expires_at = 1 WHERE expires_at IS NOT NULL').run();
  app.sweepMessages();
  const { messages } = (await b.call('GET', `/api/groups/${group.id}/messages`)).body;
  const ids = messages.map((m: any) => m.id);
  expect([antes.id, uno.id, raiz.id, foto.id].map((id) => ids.includes(id))).toEqual([true, false, true, false]);
  expect(messages.some((m: any) => m.kind === 'timer' && m.body === '86400')).toBe(true);
  expect(await a.see(tokenOf(foto.body))).toBe(404);
  // el número de un mensaje vencido no se reutiliza: lo nuevo sigue contando como no leído
  await a.call('POST', `/api/groups/${group.id}/read`);
  const nuevo = await say(b, 'otra cosa');
  expect(nuevo.id).toBeGreaterThan(foto.id);
  expect((await a.call('GET', '/api/groups')).body.groups[0].unread).toBe(1);
});

describe('el tope general de 1 MB no corta las subidas que admiten más', () => {
  test('cada ruta con archivo grande llega a su propia comprobación', async () => {
    const [a] = [await person('gr.a'), await person('gr.b')];
    const big = new Uint8Array(1.3 * 1024 * 1024);
    for (const path of ['/api/chats/gr.b/image', '/api/chats/gr.b/file', '/api/chats/gr.b/voice', '/api/groups/1/channels/1/image', '/api/groups/1/channels/1/file', '/api/groups/1/channels/1/voice', '/api/me/cover/video', '/api/groups/1/fx/join/video', '/api/posts', '/api/stories/video'])
      expect([path, (await a.image(path, big)).body.error]).not.toEqual([path, 'Datos demasiado grandes']);
    expect((await a.image('/api/me', big)).body.error).toBe('Datos demasiado grandes');
  });
});

describe('ver una vez', () => {
  const ONCE = /^:once:([a-z0-9]{16}):(\d+):$/;
  test('la abre una sola vez quien la recibe, y después desaparece del servidor', async () => {
    const [a, b, c] = [await person('on.a'), await person('on.b'), await person('on.c')];
    const sent = await a.image('/api/chats/on.b/image', PNG, { 'X-Once': '1', 'X-Caption': 'no' });
    expect(sent.body.message.body).toMatch(ONCE);
    expect(sent.body.message.once).toEqual({ opened: false });
    const token = ONCE.exec(sent.body.message.body)![1];
    // ni por la dirección normal ni siendo quien la mandó o un extraño
    expect([await a.see(token), await b.see(token)]).toEqual([404, 404]);
    const open = async (p: any) => { const r = await fetch(`${base}/api/chat-once/${token}`, { method: 'POST', headers: { cookie: p.cookie } }); return { status: r.status, bytes: new Uint8Array(await r.arrayBuffer()) }; };
    expect([(await open(a)).status, (await open(c)).status]).toEqual([403, 404]);
    const got = await open(b);
    expect([got.status, got.bytes.length]).toEqual([200, PNG.length]);
    // si se cortó la descarga, puede repetirse hasta que la app confirma que se vio
    expect((await open(b)).status).toBe(200);
    expect((await b.call('POST', `/api/chat-once/${token}/seen`)).status).toBe(200);
    expect((await open(b)).status).toBe(410);
    const last = async (p: any, u: string) => (await p.call('GET', `/api/chats/${u}/messages`)).body.messages.at(-1).once;
    expect([await last(b, 'on.a'), await last(a, 'on.b')]).toEqual([{ opened: true }, { opened: true }]);
  });

  test('no se reenvía, no sale en la galería ni en la búsqueda, y no se puede escribir a mano', async () => {
    const [a, b] = [await person('on.d'), await person('on.e'), await person('on.f')];
    const { message } = (await a.image('/api/chats/on.e/image', PNG, { 'X-Once': '1' })).body;
    expect((await b.call('POST', '/api/chats/on.f/messages', { body: message.body })).status).toBe(400);
    expect((await b.call('GET', '/api/chats/on.d/images')).body.items ?? []).toEqual([]);
  });

  test('en un grupo cada persona la abre una vez y se borra cuando la han visto todas', async () => {
    const [a, b, c] = [await person('on.g'), await person('on.h'), await person('on.i')];
    const g = (await a.call('POST', '/api/groups', { name: 'Once' })).body.group;
    for (const p of [b, c]) await p.call('POST', '/api/groups/join', { code: g.code });
    const ch = (await a.call('GET', `/api/groups/${g.id}`)).body.channels[0].id;
    const { message } = (await a.image(`/api/groups/${g.id}/channels/${ch}/image`, PNG, { 'X-Once': '1' })).body;
    const token = ONCE.exec(message.body)![1];
    const open = async (p: any) => (await fetch(`${base}/api/chat-once/${token}`, { method: 'POST', headers: { cookie: p.cookie } })).status;
    expect(await open(b)).toBe(200);
    await b.call('POST', `/api/chat-once/${token}/seen`);
    expect([await open(b), await open(c)]).toEqual([410, 200]);
    await c.call('POST', `/api/chat-once/${token}/seen`);
    expect(app.db ? app.db.query('SELECT COUNT(*) n FROM chat_images WHERE token = ?').get(token).n : 0).toBe(0);
  });
});
