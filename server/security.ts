// Verificación en dos pasos (códigos de una app de códigos, RFC 6238) y sesiones abiertas en otros aparatos.
import type { Database } from "bun:sqlite";
import { createHmac, timingSafeEqual } from "node:crypto";

type Row = Record<string, any>;
const ABC = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const STEP = 30_000;

export function base32(bytes: Uint8Array): string {
  let bits = "";
  for (const b of bytes) bits += b.toString(2).padStart(8, "0");
  return (bits.match(/.{1,5}/g) ?? []).map((x) => ABC[parseInt(x.padEnd(5, "0"), 2)]).join("");
}
function unbase32(s: string): Uint8Array {
  const bits = [...s].map((ch) => ABC.indexOf(ch).toString(2).padStart(5, "0")).join("");
  return Uint8Array.from((bits.match(/.{8}/g) ?? []).map((x) => parseInt(x, 2)));
}
const codeAt = (secret: string, step: number) => {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(step));
  const mac = createHmac("sha1", unbase32(secret)).update(msg).digest();
  const at = mac[19] & 15;
  return String((mac.readUInt32BE(at) & 0x7fffffff) % 1_000_000).padStart(6, "0");
};
/** El código de seis cifras de un momento dado. */
export const totp = (secret: string, now: number) => codeAt(secret, Math.floor(now / STEP));
/** El paso que corresponde a ese código (con un margen de 30 s a cada lado por si el reloj va desviado), o null. */
function stepOf(secret: string, code: string, now = Date.now()): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const step = Math.floor(now / STEP);
  return [step, step - 1, step + 1].find((s) => timingSafeEqual(Buffer.from(codeAt(secret, s)), Buffer.from(code))) ?? null;
}

/** «iPhone, Safari»: lo justo para reconocer el aparato propio. No se guarda ni la dirección ni el modelo. */
export function deviceName(ua: string): string {
  const system = ([[/iPhone/, "iPhone"], [/iPad/, "iPad"], [/Android/, "Android"], [/Windows/, "Windows"], [/Mac OS X|Macintosh/, "Mac"], [/CrOS/, "Chromebook"], [/Linux/, "Linux"]] as const).find(([re]) => re.test(ua))?.[1];
  const web = ([[/Edg\w*\//, "Edge"], [/OPR\/|Opera/, "Opera"], [/SamsungBrowser/, "Samsung Internet"], [/Firefox|FxiOS/, "Firefox"], [/Chrome|CriOS/, "Chrome"], [/Safari/, "Safari"]] as const).find(([re]) => re.test(ua))?.[1];
  return system ? (web ? `${system}, ${web}` : system) : "Otro aparato";
}

export function securitySchema(db: Database) {
  const cols = (t: string) => (db.query(`PRAGMA table_info(${t})`).all() as Row[]).map((r) => r.name);
  if (!cols("users").includes("totp_secret")) db.exec("ALTER TABLE users ADD COLUMN totp_secret TEXT; ALTER TABLE users ADD COLUMN totp_on INTEGER NOT NULL DEFAULT 0; ALTER TABLE users ADD COLUMN totp_last INTEGER NOT NULL DEFAULT 0;");
  if (!cols("sessions").includes("device")) db.exec("ALTER TABLE sessions ADD COLUMN device TEXT NOT NULL DEFAULT ''; ALTER TABLE sessions ADD COLUMN created_at INTEGER; ALTER TABLE sessions ADD COLUMN last_seen INTEGER;");
}

export interface SecurityContext {
  db: Database;
  route: (method: string, path: string, auth: boolean, fn: (c: any) => Response | Promise<Response>) => void;
  json: (d: unknown, status?: number) => Response;
  body: (req: Request) => Promise<Row>;
  HttpError: new (status: number, message: string) => Error;
  makeLimiter: (n: number, ms: number) => (key: string) => boolean;
  limitAttempts: (req: Request, server: any) => void;
  sessionHash: (req: Request) => string;
  closeSockets: (userId: number) => void;
}

export function registerSecurity(c: SecurityContext) {
  const { db, route, json, body, HttpError } = c;
  const codeLimit = c.makeLimiter(8, 10 * 60_000); // códigos por cuenta: adivinar uno entre un millón no es viable
  const digits = (v: unknown) => (typeof v === "string" ? v.replace(/\s/g, "") : "");
  const needPassword = async (req: Request, server: any, me: Row) => {
    c.limitAttempts(req, server);
    const b = await body(req);
    if (!(await Bun.password.verify(String(b.password ?? ""), me.pass))) throw new HttpError(403, "La contraseña no es correcta");
  };

  route("GET", "/api/me/2fa", true, ({ me }) => json({ on: me.totp_on === 1, recovery: !!me.recovery }));
  route("POST", "/api/me/2fa/start", true, async ({ req, me, server }) => {
    if (me.totp_on === 1) throw new HttpError(409, "Ya está activada");
    // Sin correo ni teléfono, el código de recuperación es la única salida si se pierde el móvil.
    if (!me.recovery) throw new HttpError(409, "Antes crea tu código de recuperación: es la única forma de entrar si pierdes el móvil");
    await needPassword(req, server, me);
    const secret = base32(crypto.getRandomValues(new Uint8Array(20)));
    db.query("UPDATE users SET totp_secret = ? WHERE id = ?").run(secret, me.id);
    return json({ secret, url: `otpauth://totp/Shuji:${me.username}?secret=${secret}&issuer=Shuji` });
  });
  route("POST", "/api/me/2fa/confirm", true, async ({ req, me }) => {
    if (me.totp_on === 1 || !me.totp_secret) throw new HttpError(409, "Empieza otra vez");
    if (!codeLimit(`c${me.id}`)) throw new HttpError(429, "Demasiados intentos. Espera unos minutos.");
    const step = stepOf(me.totp_secret as string, digits((await body(req)).code));
    if (step === null) throw new HttpError(400, "Ese código no es correcto. Escribe el que ves ahora mismo.");
    db.query("UPDATE users SET totp_on = 1, totp_last = ? WHERE id = ?").run(step, me.id);
    return json({ ok: true });
  });
  route("POST", "/api/me/2fa/off", true, async ({ req, me, server }) => {
    await needPassword(req, server, me);
    turnOff(me.id as number);
    return json({ ok: true });
  });
  const turnOff = (id: number) => void db.query("UPDATE users SET totp_on = 0, totp_secret = NULL, totp_last = 0 WHERE id = ?").run(id);

  /** Al entrar, con la contraseña ya comprobada: true si puede pasar, false si falta escribir el código. */
  function secondStep(user: Row, code: unknown): boolean {
    if (user.totp_on !== 1) return true;
    if (code === undefined || code === null || code === "") return false;
    if (!codeLimit(String(user.id))) throw new HttpError(429, "Demasiados intentos. Espera unos minutos.");
    const step = stepOf(user.totp_secret as string, digits(code));
    // Cada código vale una vez: si alguien lo ve por encima del hombro, ya no le sirve.
    const fresh = step !== null && db.query("UPDATE users SET totp_last = ? WHERE id = ? AND totp_last < ?").run(step, user.id, step).changes === 1;
    if (!fresh) throw new HttpError(401, "Ese código no es correcto o ya se usó. Espera al siguiente.");
    return true;
  }

  // ---------- sesiones ----------
  const idOf = (hash: string) => hash.slice(0, 20);
  route("GET", "/api/me/sessions", true, ({ req, me }) => {
    const now = c.sessionHash(req);
    const rows = db.query("SELECT token_hash, device, created_at, last_seen FROM sessions WHERE user_id = ? AND expires_at > ?").all(me.id, Date.now()) as Row[];
    const list = rows.map((r) => ({ id: idOf(r.token_hash), device: r.device || "Otro aparato", at: r.last_seen ?? r.created_at ?? null, current: r.token_hash === now }));
    return json({ sessions: list.sort((a, b) => Number(b.current) - Number(a.current) || (b.at ?? 0) - (a.at ?? 0)) });
  });
  const closeAll = (me: Row, sql: string, ...args: (string | number)[]) => {
    const n = db.query(`DELETE FROM sessions WHERE user_id = ? AND ${sql}`).run(me.id, ...args).changes;
    if (n) c.closeSockets(me.id as number); // los avisos en vivo se vuelven a conectar solos donde la sesión sigue
    return n;
  };
  route("DELETE", "/api/me/sessions", true, ({ req, me }) => json({ ok: true, closed: closeAll(me, "token_hash != ?", c.sessionHash(req)) }));
  route("DELETE", "/api/me/sessions/:id", true, ({ params, me }) => {
    if (!/^[0-9a-f]{20}$/.test(params[0]) || !closeAll(me, "token_hash LIKE ?", `${params[0]}%`)) throw new HttpError(404, "Esa sesión ya no está abierta");
    return json({ ok: true });
  });
  return { secondStep, turnOff };
}
