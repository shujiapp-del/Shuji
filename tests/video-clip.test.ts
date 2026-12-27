// Recortar un vídeo al publicarlo y elegir su portada.
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server/app';

let app: any; let base = '';
const dir = mkdtempSync(join(tmpdir(), 'clip-'));
const sh = (...args: string[]) => { try { return Bun.spawnSync(args, { stderr: 'ignore' }); } catch { return null; } };
const hasFfmpeg = sh('ffmpeg', '-version')?.exitCode === 0;
beforeAll(() => { app = createApp({ dbPath: ':memory:', mediaDir: dir, webDir: 'web', port: 0, authAttemptsPerMinute: 10_000 } as any); base = `http://localhost:${app.port}`; });
afterAll(() => app.stop());
async function person(username: string) {
  const res = await fetch(`${base}/api/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, name: username, password: 'claveSegura123', birthDate: '1995-04-02', acceptedTerms: true }) });
  return res.headers.get('set-cookie')!.split(';')[0];
}
const seconds = (file: string) => Number(new TextDecoder().decode(sh('ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file)!.stdout));

test.if(hasFfmpeg)('el trozo elegido es lo único que se guarda, y la portada se puede ver', async () => {
  const src = join(dir, 'src.mp4');
  sh('ffmpeg', '-y', '-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=15:duration=8', '-f', 'lavfi', '-i', 'sine=duration=8', '-shortest', '-pix_fmt', 'yuv420p', src);
  const cookie = await person('vc.ana');
  const put = (q: string) => fetch(`${base}/api/posts?kind=video&caption=trozo&w=320&h=240${q}`, { method: 'PUT', headers: { cookie, 'Content-Type': 'video/mp4' }, body: readFileSync(src) });
  expect((await put('&from=5000&to=5200')).status).toBe(400); // menos de un segundo
  expect((await put('&from=6000&to=2000')).status).toBe(400);
  const res = await put('&from=2000&to=5000');
  expect(res.status).toBe(201);
  const { post } = await res.json() as any;
  expect(post.clip).toBeNull(); // ya está cortado de verdad: no hace falta recortarlo al verlo
  const out = join(dir, 'out.mp4');
  writeFileSync(out, new Uint8Array(await (await fetch(base + post.media, { headers: { cookie } })).arrayBuffer()));
  expect(seconds(out)).toBeGreaterThan(2.7);
  expect(seconds(out)).toBeLessThan(3.4);

  expect(post.cover).toBeNull();
  const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
  expect((await fetch(`${base}/api/posts/${post.id}/thumb`, { method: 'PUT', headers: { cookie, 'Content-Type': 'image/jpeg' }, body: jpg })).status).toBe(200);
  const again = (await (await fetch(`${base}/api/posts/${post.id}`, { headers: { cookie } })).json() as any).post;
  const pic = await fetch(base + again.cover, { headers: { cookie } });
  expect(pic.headers.get('content-type')).toBe('image/jpeg');
  expect(new Uint8Array(await pic.arrayBuffer())).toEqual(jpg);
}, 30_000);
