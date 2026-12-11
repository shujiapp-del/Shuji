// Notificaciones push de verdad (Web Push): un aviso que llega al aparato aunque la app esté
// cerrada o la pestaña no esté abierta — lo que ya existía (push() dentro de app.ts, por WebSocket)
// solo funciona con la app abierta en ese momento, que es justo el hueco que esto cierra.
//
// Implementado sin ninguna librería externa (bun-nativo, solo Web Crypto): VAPID (RFC 8292) para que
// el servicio de notificaciones (el de Google/Mozilla/etc. en el navegador de cada persona) sepa que
// el aviso viene de verdad de este servidor, y el cifrado del mensaje en sí (RFC 8291, "aes128gcm")
// para que ni el servicio de notificaciones de por medio pueda leer el contenido — nadie entre este
// servidor y el navegador de la persona ve el texto del aviso.
//
// De alcance honesto y deliberado, para la primera pasada: solo se manda un push por un mensaje
// nuevo de chat 1 a 1, y solo cuando la otra persona no tiene la app abierta en ningún aparato en
// ese momento (si la tiene abierta, ya se entera al momento por el mecanismo de siempre — mandar
// las dos cosas sería un aviso duplicado). El contenido del aviso no incluye el texto del mensaje en
// sí, solo "Nuevo mensaje de <nombre>" — por privacidad en la pantalla de bloqueo, no por limitación
// técnica (sí se sabe el texto en el momento de mandar el push).
import type { Database } from "bun:sqlite";

type Row = Record<string, any>;

type PushContext = {
  db: Database;
  route: (method: string, path: string, auth: boolean, fn: (ctx: any) => any) => void;
  json: (data: unknown, status?: number) => Response;
  body: (req: Request) => Promise<any>;
  text: (v: unknown, max: number) => string;
  HttpError: new (status: number, message: string) => Error & { status: number };
  makeLimiter: (max: number, windowMs: number) => (key: string) => boolean;
};

const b64urlEncode = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64url");
const b64urlDecode = (s: string) => new Uint8Array(Buffer.from(s, "base64url"));

function ensureTables(db: Database) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS app_kv (k TEXT PRIMARY KEY, v TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS push_subscriptions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      endpoint TEXT NOT NULL UNIQUE,
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_push_subs_user ON push_subscriptions (user_id);
  `);
}

/** Claves VAPID propias del servidor (par de claves EC P-256): se generan solo una vez y se guardan
 *  en la base de datos, para que sigan siendo las mismas aunque se reinicie el servidor — si
 *  cambiaran, las suscripciones ya hechas en los navegadores dejarían de funcionar (el navegador
 *  recuerda con qué clave pública se suscribió). */
async function loadOrCreateVapidKeys(db: Database) {
  // Nota sobre el try/catch de fuera: en los tests, algunas instancias de la app se crean y se
  // paran (db.close()) casi al momento, dentro del mismo test — si esta función todavía está en
  // mitad de un await cuando eso pasa, un intento de leer/escribir en una base ya cerrada no debe
  // tumbar nada (no es parte de lo que ese test está comprobando); sendPush/las rutas de abajo ya
  // comprueban que `vapid` no sea null antes de usarlo.
  try {
    const row = db.query("SELECT v FROM app_kv WHERE k = 'vapid_keys'").get() as Row | null;
    if (row) {
      const saved = JSON.parse(row.v as string) as { publicJwk: JsonWebKey; privateJwk: JsonWebKey };
      const publicKey = await crypto.subtle.importKey("jwk", saved.publicJwk, { name: "ECDSA", namedCurve: "P-256" }, true, []);
      const privateKey = await crypto.subtle.importKey("jwk", saved.privateJwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
      const publicRaw = new Uint8Array(await crypto.subtle.exportKey("raw", publicKey));
      return { publicKey, privateKey, publicKeyB64url: b64urlEncode(publicRaw) };
    }
    const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    const publicJwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
    const privateJwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
    db.query("INSERT INTO app_kv (k, v) VALUES ('vapid_keys', ?)").run(JSON.stringify({ publicJwk, privateJwk }));
    const publicRaw = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
    return { publicKey: pair.publicKey, privateKey: pair.privateKey, publicKeyB64url: b64urlEncode(publicRaw) };
  } catch {
    return null;
  }
}

/** Firma el token VAPID (un JWT corto, ES256) que demuestra a quien recibe el aviso (el servicio de
 *  notificaciones del navegador) que viene de verdad de este servidor, sin que haga falta ninguna
 *  cuenta ni clave de terceros (es "de nadie": autofirmado, como corresponde a VAPID). */
async function signVapidJwt(privateKey: CryptoKey, audience: string) {
  const header = { typ: "JWT", alg: "ES256" };
  const payload = { aud: audience, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: "mailto:no-reply@shuji.app" };
  const signingInput = `${b64urlEncode(new TextEncoder().encode(JSON.stringify(header)))}.${b64urlEncode(new TextEncoder().encode(JSON.stringify(payload)))}`;
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, privateKey, new TextEncoder().encode(signingInput));
  return `${signingInput}.${b64urlEncode(new Uint8Array(sig))}`;
}

async function hkdf(ikm: Uint8Array, salt: Uint8Array, info: Uint8Array, length: number) {
  const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, length * 8);
  return new Uint8Array(bits);
}

const concatBytes = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let off = 0;
  for (const p of parts) { out.set(p, off); off += p.length; }
  return out;
};

/** Cifra el payload (RFC 8291, esquema "aes128gcm") para una suscripción concreta (sus claves
 *  p256dh/auth, las mismas que el navegador generó al suscribirse) — devuelve el cuerpo ya listo
 *  para mandar tal cual al "endpoint" de la suscripción. */
async function encryptPayload(p256dh: string, auth: string, plaintext: Uint8Array) {
  const uaPublicRaw = b64urlDecode(p256dh);
  const authSecret = b64urlDecode(auth);
  const uaPublicKey = await crypto.subtle.importKey("raw", uaPublicRaw, { name: "ECDH", namedCurve: "P-256" }, true, []);
  const asKeyPair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const asPublicRaw = new Uint8Array(await crypto.subtle.exportKey("raw", asKeyPair.publicKey));
  const ecdhSecret = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaPublicKey }, asKeyPair.privateKey, 256));

  const keyInfo = concatBytes(new TextEncoder().encode("WebPush: info\0"), uaPublicRaw, asPublicRaw);
  const ikm = await hkdf(ecdhSecret, authSecret, keyInfo, 32);

  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(ikm, salt, new TextEncoder().encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(ikm, salt, new TextEncoder().encode("Content-Encoding: nonce\0"), 12);

  // Un único "record" (el mensaje de un aviso siempre es corto): el delimitador 0x02 marca que es
  // el último (y único) trozo, sin relleno extra detrás — no hace falta para un mensaje tan corto.
  const padded = concatBytes(plaintext, new Uint8Array([2]));
  const aesKey = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce, tagLength: 128 }, aesKey, padded));

  const rs = new Uint8Array(4);
  new DataView(rs.buffer).setUint32(0, 4096, false);
  const header = concatBytes(salt, rs, new Uint8Array([asPublicRaw.length]), asPublicRaw);
  return concatBytes(header, ciphertext);
}

export type SendPush = (userId: number, notif: { title: string; body?: string; url?: string; tag?: string }) => void;

export function registerPush(c: PushContext): { sendPush: SendPush } {
  const { db, route, json, body, text, HttpError, makeLimiter } = c;
  ensureTables(db);
  const subLimit = makeLimiter(20, 3_600_000);

  let vapid: Awaited<ReturnType<typeof loadOrCreateVapidKeys>> | null = null;
  const vapidReady = loadOrCreateVapidKeys(db).then((v) => (vapid = v));

  route("GET", "/api/push/vapid-public-key", true, async () => {
    await vapidReady;
    if (!vapid) throw new HttpError(503, "Las notificaciones push no están disponibles ahora mismo");
    return json({ key: vapid.publicKeyB64url });
  });

  // Un endpoint de verdad (el que da el navegador al suscribirse) siempre es "https://" — los
  // servicios de notificaciones reales (de Google, Mozilla, Apple...) no usan otra cosa. Se acepta
  // "http://localhost" o "http://127.0.0.1" únicamente para poder probar esto con un servidor de
  // prueba local (ver tests/api.test.ts) — ningún navegador real genera jamás un endpoint así.
  const validEndpoint = (e: string) => /^https:\/\//.test(e) || /^http:\/\/(localhost|127\.0\.0\.1):\d+\//.test(e);

  route("POST", "/api/push/subscribe", true, async ({ req, me }) => {
    if (!subLimit(String(me.id))) throw new HttpError(429, "Demasiados intentos, espera un momento");
    const b = await body(req);
    const endpoint = text(b.endpoint, 2000);
    const p256dh = text(b.keys?.p256dh, 200);
    const auth = text(b.keys?.auth, 100);
    if (!endpoint || !validEndpoint(endpoint) || !p256dh || !auth) throw new HttpError(400, "Suscripción no válida");
    db.query("DELETE FROM push_subscriptions WHERE endpoint = ?").run(endpoint); // por si ya existía de otra cuenta en este aparato
    db.query("INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, created_at) VALUES (?, ?, ?, ?, ?)").run(me.id, endpoint, p256dh, auth, Date.now());
    return json({ ok: true });
  });

  route("POST", "/api/push/unsubscribe", true, async ({ req, me }) => {
    const b = await body(req);
    const endpoint = text(b.endpoint, 2000);
    if (endpoint) db.query("DELETE FROM push_subscriptions WHERE endpoint = ? AND user_id = ?").run(endpoint, me.id);
    return json({ ok: true });
  });

  const sendPush: SendPush = (userId, notif) => {
    (async () => {
      await vapidReady;
      if (!vapid) return; // app de prueba de vida corta, u otro fallo al preparar las claves: nada que mandar
      const subs = db.query("SELECT * FROM push_subscriptions WHERE user_id = ?").all(userId) as Row[];
      for (const sub of subs) {
        try {
          const plaintext = new TextEncoder().encode(JSON.stringify(notif));
          const encryptedBody = await encryptPayload(sub.p256dh as string, sub.auth as string, plaintext);
          const audience = new URL(sub.endpoint as string).origin;
          const jwt = await signVapidJwt(vapid!.privateKey, audience);
          const res = await fetch(sub.endpoint as string, {
            method: "POST",
            headers: {
              TTL: "86400",
              "Content-Encoding": "aes128gcm",
              "Content-Type": "application/octet-stream",
              Authorization: `vapid t=${jwt}, k=${vapid!.publicKeyB64url}`,
            },
            body: encryptedBody,
          });
          // 404/410: el navegador ya dio de baja esa suscripción (reinstaló, borró datos, etc.) — se
          // limpia de nuestro lado, igual que haría cualquier emisor de push serio.
          if (res.status === 404 || res.status === 410) db.query("DELETE FROM push_subscriptions WHERE id = ?").run(sub.id);
        } catch {
          // un fallo de red mandando un aviso no debe tumbar nada más (no es la ruta principal);
          // se intentará de nuevo con el siguiente evento, no hace falta reintentar aquí.
        }
      }
    })();
  };

  return { sendPush };
}
