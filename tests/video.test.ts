// Vídeos largos: se guardan al momento y el servidor los convierte después. Necesita ffmpeg (si no está, no se comprueba).
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server/app';
import { compressVideo } from '../server/posts';

const dir = mkdtempSync(join(tmpdir(), 'shuji-t-'));
const ok = Bun.which('ffmpeg') !== null;
let app: any; let base = '';
beforeAll(() => { app = createApp({ dbPath: join(dir, 'a.db'), webDir: 'web', port: 0, authAttemptsPerMinute: 10_000 } as any); base = `http://localhost:${app.port}`; });
afterAll(() => { app.stop(); rmSync(dir, { recursive: true, force: true }); });
const clip = (size: string, secs: number) => { const f = join(dir, `c-${size}-${secs}.mp4`); Bun.spawnSync(['ffmpeg', '-y', '-f', 'lavfi', '-i', `testsrc=size=${size}:rate=10`, '-t', String(secs), '-c:v', 'libx264', '-preset', 'ultrafast', '-qp', '4', f]); return new Uint8Array(readFileSync(f)); };
const probe = (b: Uint8Array) => { const f = join(dir, 'p.mp4'); require('node:fs').writeFileSync(f, b); return JSON.parse(Bun.spawnSync(['ffprobe', '-v', 'error', '-show_entries', 'stream=width,height:format=duration', '-of', 'json', f]).stdout.toString()); };

test.skipIf(!ok)('el lado largo queda en 1280 y se respeta el máximo de segundos', async () => {
  const tall = await compressVideo(clip('1440x2560', 2), 'mp4');
  expect(probe(tall!.bytes).streams[0]).toMatchObject({ width: 720, height: 1280 });
  const cut = await compressVideo(clip('320x240', 6), 'mp4', { maxSecs: 3 });
  expect(Number(probe(cut!.bytes).format.duration)).toBeLessThan(3.5);
}, 60_000);

test.skipIf(!ok)('una publicación en vídeo acaba convertida, con dirección nueva para que nadie se quede con la vieja', async () => {
  const res = await fetch(`${base}/api/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'vid.ana', name: 'Ana', password: 'claveSegura123', birthDate: '1995-04-02', acceptedTerms: true }) });
  const cookie = res.headers.get('set-cookie')!.split(';')[0];
  const src = clip('640x480', 2);
  const { post } = await (await fetch(`${base}/api/posts?kind=video&caption=hola&w=640&h=480`, { method: 'PUT', headers: { cookie, 'Content-Type': 'video/mp4' }, body: src })).json() as any;
  let now = post;
  for (let i = 0; i < 60 && !now.media.includes('?v='); i++) { await Bun.sleep(250); now = ((await (await fetch(`${base}/api/posts/${post.id}`, { headers: { cookie } })).json()) as any).post; }
  expect(now.media).toBe(`/api/posts/${post.id}/media?v=m`);
  const out = await fetch(base + now.media, { headers: { cookie } });
  expect([out.status, out.headers.get('content-type')]).toEqual([200, 'video/mp4']);
  expect((await out.arrayBuffer()).byteLength).toBeLessThan(src.length);
  // queda un solo archivo, y se borra con la publicación
  const files = () => readdirSync(dir, { recursive: true }).map(String).filter((f) => new RegExp(`(^|/)${post.id}(-m)?\\.mp4$`).test(f));
  expect(files().length).toBe(1);
  await fetch(`${base}/api/posts/${post.id}`, { method: 'DELETE', headers: { cookie } });
  expect(files().length).toBe(0);
  expect(existsSync(dir)).toBe(true);
}, 60_000);
