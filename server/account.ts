import type { Database } from "bun:sqlite";

type Row = Record<string, any>;
const DAY = 86_400_000;
export const LINKS_MAX = 5;
const HOLD_DAYS = 30; // cuánto se guarda un nombre de usuario que alguien deja
const RENAMES_MAX = 2; // cambios permitidos cada 14 días
const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // sin I, O, 0 ni 1: se copian a mano

export function createAccountSchema(db: Database) {
  const cols = (db.query("PRAGMA table_info(users)").all() as Row[]).map((c) => c.name);
  if (!cols.includes("pronouns")) db.exec("ALTER TABLE users ADD COLUMN pronouns TEXT NOT NULL DEFAULT ''");
  if (!cols.includes("links")) db.exec("ALTER TABLE users ADD COLUMN links TEXT NOT NULL DEFAULT '[]'");
  if (!cols.includes("recovery")) db.exec("ALTER TABLE users ADD COLUMN recovery TEXT NOT NULL DEFAULT ''");
  db.exec(`CREATE TABLE IF NOT EXISTS username_holds (
    username TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    at INTEGER NOT NULL
  )`);
}

export const linksOf = (u: Row): { title: string; url: string }[] => {
  try { return JSON.parse(u.links || "[]"); } catch { return []; }
};

/** Enlaces del perfil: solo direcciones web. Sin título, se enseña el dominio. `null` si alguno no vale. */
export function parseLinks(raw: unknown, text: (v: unknown, max: number) => string) {
  if (!Array.isArray(raw) || raw.length > LINKS_MAX) return null;
  const out: { title: string; url: string }[] = [];
  for (const it of raw) {
    const typed = text((it as Row)?.url, 300);
    let url: URL;
    try { url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(typed) ? typed : `https://${typed}`); } catch { return null; }
    if (!/^https?:$/.test(url.protocol) || !url.hostname.includes(".") || url.username || url.password) return null;
    out.push({ title: text((it as Row)?.title, 40) || url.hostname.replace(/^www\./, ""), url: url.href });
  }
  return out;
}

export interface AccountContext {
  db: Database;
  route: (method: string, path: string, auth: boolean, fn: (c: any) => any) => void;
  json: (data: unknown, status?: number) => Response;
  body: (req: Request) => Promise<Row>;
  text: (v: unknown, max: number) => string;
  HttpError: new (status: number, message: string) => Error;
  userByName: (name: string) => Row | null;
  userById: (id: number) => Row | null;
  selfUser: (u: Row) => unknown;
  usernameRe: RegExp;
  sha256: (v: string) => string;
  sessionToken: (req: Request) => string | null;
  /** Lanza un 429 si desde esa dirección se han hecho demasiados intentos. */
  limitAttempts: (req: Request, server: unknown) => void;
  closeSockets: (userId: number) => void;
}

export function registerAccount(c: AccountContext) {
  const { db, route, json, body, text, HttpError, sha256 } = c;
  const dummyHash = Bun.password.hashSync("código-falso-para-igualar-tiempos");
  const checkNew = (p: unknown) => {
    if (typeof p !== "string" || p.length < 8 || p.length > 200) throw new HttpError(400, "La contraseña debe tener al menos 8 caracteres");
    return p;
  };
  const plainCode = (v: unknown) => text(v, 40).toUpperCase().replace(/[^A-Z0-9]/g, "");

  /** Pone la contraseña nueva y cierra las sesiones abiertas (menos la de quien la cambia). */
  async function setPassword(userId: number, password: string, keep: string | null) {
    const hash = await Bun.password.hash(password);
    db.query("UPDATE users SET pass = ? WHERE id = ?").run(hash, userId);
    db.query("DELETE FROM sessions WHERE user_id = ? AND token_hash != ?").run(userId, keep ? sha256(keep) : "");
    c.closeSockets(userId);
  }

  route("POST", "/api/me/password", true, async ({ req, me, server }) => {
    c.limitAttempts(req, server);
    const b = await body(req);
    const next = checkNew(b.next);
    if (!(await Bun.password.verify(String(b.current ?? ""), me.pass))) throw new HttpError(403, "La contraseña actual no es correcta");
    await setPassword(me.id, next, c.sessionToken(req));
    return json({ ok: true });
  });

  // Código de recuperación: la única forma de volver a entrar si se olvida la contraseña, porque la app no
  // pide correo ni teléfono. Se enseña una sola vez y aquí solo queda su huella, como con la contraseña.
  route("GET", "/api/me/recovery", true, ({ me }) => json({ active: !!me.recovery }));
  route("POST", "/api/me/recovery", true, async ({ req, me, server }) => {
    c.limitAttempts(req, server);
    if (!(await Bun.password.verify(String((await body(req)).password ?? ""), me.pass))) throw new HttpError(403, "La contraseña no es correcta");
    const raw = [...crypto.getRandomValues(new Uint8Array(16))].map((n) => CODE_CHARS[n % CODE_CHARS.length]).join("");
    db.query("UPDATE users SET recovery = ? WHERE id = ?").run(await Bun.password.hash(raw), me.id);
    return json({ code: raw.match(/.{4}/g)!.join("-") }, 201);
  });
  route("POST", "/api/recover", false, async ({ req, server }) => {
    c.limitAttempts(req, server);
    const b = await body(req);
    const next = checkNew(b.password);
    const user = c.userByName(text(b.username, 20).replace(/^@/, ""));
    const ok = await Bun.password.verify(plainCode(b.code) || "-", user?.recovery || dummyHash);
    if (!user || !user.recovery || !ok) throw new HttpError(401, "El usuario o el código no son correctos");
    db.query("UPDATE users SET recovery = '', totp_on = 0, totp_secret = NULL, totp_last = 0 WHERE id = ?").run(user.id); // sirve una sola vez, y quita los dos pasos: es la salida si se pierde el móvil
    await setPassword(user.id, next, null);
    return json({ ok: true });
  });

  const taken = (name: string, meId = 0) => {
    const u = c.userByName(name);
    return (!!u && u.id !== meId) || heldByOther(db, name, meId);
  };
  route("GET", "/api/me/username", true, ({ url, me }) => {
    const name = (url.searchParams.get("name") ?? "").trim().toLowerCase();
    if (!c.usernameRe.test(name)) return json({ ok: false, reason: "De 3 a 20 letras sin tilde, números, punto o guion bajo" });
    return json(taken(name, me.id) ? { ok: false, reason: "Ese usuario no está disponible" } : { ok: true });
  });
  route("PUT", "/api/me/username", true, async ({ req, me }) => {
    const name = text((await body(req)).username, 20).toLowerCase();
    if (!c.usernameRe.test(name)) throw new HttpError(400, "De 3 a 20 letras sin tilde, números, punto o guion bajo");
    if (name === me.username) return json({ user: c.selfUser(me) });
    if (me.is_official) throw new HttpError(403, "La cuenta oficial no cambia de nombre");
    if (taken(name, me.id)) throw new HttpError(409, "Ese usuario no está disponible");
    const recent = (db.query("SELECT COUNT(*) AS n FROM username_holds WHERE user_id = ? AND at > ?").get(me.id, Date.now() - 14 * DAY) as Row).n;
    if (recent >= RENAMES_MAX) throw new HttpError(429, "Solo puedes cambiarlo dos veces cada 14 días");
    db.transaction(() => {
      db.query("DELETE FROM username_holds WHERE username = ? OR at < ?").run(name, Date.now() - HOLD_DAYS * DAY);
      db.query("INSERT OR REPLACE INTO username_holds (username, user_id, at) VALUES (?, ?, ?)").run(me.username, me.id, Date.now());
      db.query("UPDATE users SET username = ? WHERE id = ?").run(name, me.id);
    })();
    return json({ user: c.selfUser(c.userById(me.id)!) });
  });
}

/** ¿Alguien dejó ese nombre hace poco? Mientras tanto nadie más puede usarlo, para que no se haga pasar por él. */
export const heldByOther = (db: Database, name: string, meId = 0) =>
  !!db.query("SELECT 1 FROM username_holds WHERE username = ? AND user_id != ? AND at > ?").get(name, meId, Date.now() - HOLD_DAYS * DAY);
