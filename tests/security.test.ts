// Verificación en dos pasos (con los valores de prueba del estándar RFC 6238) y sesiones abiertas.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createApp } from '../server/app';
import { base32, deviceName, totp } from '../server/security';

let app: any; let base = '';
beforeAll(() => { app = createApp({ dbPath: ':memory:', webDir: 'web', port: 0, authAttemptsPerMinute: 10_000 } as any); base = `http://localhost:${app.port}`; });
afterAll(() => app.stop());
const PASS = 'claveSegura123';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
function browser(ua = '') {
  let cookie = '';
  return async (method: string, path: string, body?: unknown) => {
    const r = await fetch(base + path, { method, headers: { cookie, 'user-agent': ua, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const set = r.headers.get('set-cookie'); if (set?.startsWith('session=')) cookie = set.split(';')[0];
    return { status: r.status, body: (await r.json().catch(() => null)) as any };
  };
}
const join = async (username: string, ua = '') => { const b = browser(ua); await b('POST', '/api/register', { username, name: username, password: PASS, birthDate: '1995-04-02', acceptedTerms: true }); return b; };

test('los códigos coinciden con el estándar', () => {
  const secret = base32(new TextEncoder().encode('12345678901234567890'));
  expect(secret).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  expect([totp(secret, 59_000), totp(secret, 1111111109_000), totp(secret, 20000000000_000)]).toEqual(['287082', '081804', '353130']);
});
test('nombre del aparato', () => {
  expect(deviceName(IPHONE)).toBe('iPhone, Safari');
  expect(deviceName('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Mobile Safari/537.36')).toBe('Android, Chrome');
  expect(deviceName('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0 Safari/537.36 Edg/125.0')).toBe('Windows, Edge');
  expect(deviceName('')).toBe('Otro aparato');
});

describe('dos pasos', () => {
  test('se activa con el código, se pide al entrar, no vale dos veces y el código de recuperación la quita', async () => {
    const a = await join('dp.a');
    expect((await a('POST', '/api/me/2fa/start', { password: PASS })).status).toBe(409); // antes hace falta el código de recuperación
    const { code: recovery } = (await a('POST', '/api/me/recovery', { password: PASS })).body;
    expect((await a('POST', '/api/me/2fa/start', { password: 'mala' })).status).toBe(403);
    const { secret, url } = (await a('POST', '/api/me/2fa/start', { password: PASS })).body;
    expect(url).toContain(`secret=${secret}`);
    const enter = (code?: string) => browser()('POST', '/api/login', { username: 'dp.a', password: PASS, ...(code ? { code } : {}) });
    expect((await enter()).body.user.username).toBe('dp.a'); // hasta confirmar, nada cambia
    expect((await a('POST', '/api/me/2fa/confirm', { code: '000000' })).status).toBe(400);
    expect((await a('POST', '/api/me/2fa/confirm', { code: totp(secret, Date.now() - 30_000) })).status).toBe(200);
    expect((await a('GET', '/api/me/2fa')).body).toEqual({ on: true, recovery: true });
    expect(JSON.stringify((await a('GET', '/api/me')).body)).not.toContain('totp');
    const asked = await enter();
    expect([asked.status, asked.body]).toEqual([200, { needsCode: true }]);
    expect((await enter('123')).status).toBe(401);
    const good = totp(secret, Date.now());
    expect((await enter(good)).body.user.username).toBe('dp.a');
    expect((await enter(good)).status).toBe(401); // el mismo código, otra vez
    // sin contraseña correcta no se dice si hay dos pasos
    expect((await browser()('POST', '/api/login', { username: 'dp.a', password: 'mala' })).status).toBe(401);
    expect((await browser()('POST', '/api/recover', { username: 'dp.a', code: recovery, password: 'otraClave456' })).status).toBe(200);
    expect((await browser()('POST', '/api/login', { username: 'dp.a', password: 'otraClave456' })).body.user.username).toBe('dp.a');
  });
  test('a fuerza de probar códigos se bloquea un rato', async () => {
    const a = await join('dp.b');
    await a('POST', '/api/me/recovery', { password: PASS });
    const { secret } = (await a('POST', '/api/me/2fa/start', { password: PASS })).body;
    await a('POST', '/api/me/2fa/confirm', { code: totp(secret, Date.now()) });
    const tries = [];
    for (let i = 0; i < 12; i++) tries.push((await browser()('POST', '/api/login', { username: 'dp.b', password: PASS, code: '111111' })).status);
    expect(tries.at(-1)).toBe(429);
    expect((await a('POST', '/api/me/2fa/off', { password: PASS })).status).toBe(200);
  });
});

test('sesiones: se ven con su aparato y se cierran a distancia', async () => {
  const a = await join('se.a', IPHONE);
  const pc = browser('Mozilla/5.0 (Windows NT 10.0) Chrome/125.0 Safari/537.36');
  await pc('POST', '/api/login', { username: 'se.a', password: PASS });
  const list = (await a('GET', '/api/me/sessions')).body.sessions;
  expect(list.map((s: any) => [s.device, s.current])).toEqual([['iPhone, Safari', true], ['Windows, Chrome', false]]);
  const other = await join('se.b');
  expect((await other('DELETE', `/api/me/sessions/${list[1].id}`)).status).toBe(404);
  expect((await a('DELETE', `/api/me/sessions/${list[1].id}`)).status).toBe(200);
  expect((await pc('GET', '/api/chats')).status).toBe(401);
  await pc('POST', '/api/login', { username: 'se.a', password: PASS });
  expect((await a('DELETE', '/api/me/sessions')).body.closed).toBe(1);
  expect((await a('GET', '/api/chats')).status).toBe(200);
});
