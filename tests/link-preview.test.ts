// Vista previa de enlaces: qué se lee de la página y, sobre todo, a dónde nunca se conecta el servidor.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createApp } from '../server/app';
import { isPublicAddress, readPage, safeUrl } from '../server/link-preview';

const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAGQAAABkCAIAAAD/gAIDAAAAtUlEQVR4nO3QQQkAIADAQDvZyU62tYIfGcLBAowbc21dNvKDj4IFC1YeLFiw8mDBgpUHCxasPFiwYOXBggUrDxYsWHmwYMHKgwULVh4sWLDyYMGClQcLFqw8WLBg5cGCBSsPFixYebBgwcqDBQtWHixYsPJgwYKVBwsWrDxYsGDlwYIFKw8WLFh5sGDByoMFC1YeLFiw8mDBgpUHCxasPFiwYOXBggUrDxYsWHmwYMHKgwXrTQfHirPTexnD0wAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
const visited: string[] = [];
const PAGES: Record<string, any> = {
  'https://blog.com/nota': { status: 200, type: 'text/html; charset=utf-8', body: '<title>x</title><meta property="og:title" content="Ruta por los Picos &amp; m&aacute;s"><meta name="description" content="Tres días &#128507;"><meta content="/foto.png" property="og:image">' },
  'https://blog.com/foto.png': { status: 200, type: 'image/png', body: PNG },
  'https://corto.com/a': { status: 301, type: '', body: '', location: 'https://blog.com/nota' },
  'https://malo.com/a': { status: 302, type: '', body: '', location: 'http://169.254.169.254/latest/meta-data' },
};
let app: any; let base = ''; let cookie = '';
beforeAll(async () => {
  app = createApp({ dbPath: ':memory:', webDir: 'web', port: 0, authAttemptsPerMinute: 10_000, linkFetch: async (u: URL) => { visited.push(u.href); const p = PAGES[u.href]; if (!p) throw new Error('nada'); return { location: null, ...p, body: typeof p.body === 'string' ? new TextEncoder().encode(p.body) : p.body }; } } as any);
  base = `http://localhost:${app.port}`;
  const res = await fetch(`${base}/api/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'enlaza', name: 'E', password: 'claveSegura123', birthDate: '1995-04-02', acceptedTerms: true }) });
  cookie = res.headers.get('set-cookie')!.split(';')[0];
});
afterAll(() => app.stop());
const ask = async (url: string) => (await (await fetch(`${base}/api/link-preview?url=${encodeURIComponent(url)}`, { headers: { cookie } })).json() as any).preview;

test('solo direcciones públicas de internet', () => {
  for (const ip of ['8.8.8.8', '93.184.216.34', '172.32.0.1', '2606:4700::1111']) expect([ip, isPublicAddress(ip)]).toEqual([ip, true]);
  for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.1.1', '172.16.0.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '::1', '::', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1', '64:ff9b::7f00:1', '2002:7f00:1::', '2001:db8::1', 'hola']) expect([ip, isPublicAddress(ip)]).toEqual([ip, false]);
});

test('qué direcciones no se visitan nunca', () => {
  for (const u of ['http://127.0.0.1/', 'http://2130706433/', 'http://0x7f.1/', 'http://[::1]/', 'http://localhost/', 'http://servidor/', 'http://x.internal/', 'http://web.com:8080/', 'http://u:p@web.com/', 'ftp://web.com/', 'file:///etc/passwd', 'javascript:alert(1)']) expect([u, safeUrl(u)]).toEqual([u, null]);
  expect(safeUrl('https://web.com/a?b=1#c')!.href).toBe('https://web.com/a?b=1');
});

test('lee el título, la descripción y la foto, y si falta algo usa lo que haya', () => {
  expect(readPage('<title> Hola\n mundo </title>', new URL('https://www.web.es/x'))).toEqual({ title: 'Hola mundo', text: '', site: 'web.es', image: null });
  expect(readPage(`<script>"<meta property='og:title' content='falso'>"</script><meta property='og:title' content='real'>`, new URL('https://a.com')).title).toBe('real');
});

describe('la ruta', () => {
  test('da la vista previa, sirve la foto desde aquí y no repite la visita', async () => {
    const p = await ask('https://corto.com/a');
    expect(p).toMatchObject({ title: 'Ruta por los Picos & más', text: 'Tres días 🗻', site: 'blog.com' });
    const img = await fetch(base + p.image.src, { headers: { cookie } });
    expect([img.status, img.headers.get('content-type')]).toEqual([200, 'image/png']);
    const n = visited.length;
    await ask('https://corto.com/a');
    expect(visited.length).toBe(n);
  });
  test('un salto hacia la red interna no se sigue', async () => {
    expect(await ask('https://malo.com/a')).toBeNull();
    expect(visited.some((u) => u.includes('169.254'))).toBe(false);
  });
  test('sin sesión no se puede usar', async () => {
    expect((await fetch(`${base}/api/link-preview?url=https://blog.com/nota`)).status).toBe(401);
  });
});
