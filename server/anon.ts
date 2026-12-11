// Mensajes anónimos a un perfil (como la caja de preguntas de Instagram).
// La persona que recibe nunca ve quién escribió. Quien modera sí puede verlo si hay una denuncia.
// Es opcional: cada persona decide si abre la bandeja (por defecto está cerrada).
import type { Database } from "bun:sqlite";

type Row = Record<string, any>;
const MAX_LEN = 300;
const MIN_LEN = 2;
const INBOX_MAX = 100;
const REASONS = ["acoso", "spam", "contenido", "otro"];
/** Enlaces, correos y teléfonos no se aceptan: en el anonimato son la vía de las estafas. */
const FORBIDDEN = /(https?:|www\.|\b[a-z0-9-]+\.(com|net|org|es|io|me|ly|gg|xyz)\b|[\w.+-]+@[\w-]+\.\w+|\d[\d\s.-]{6,}\d)/i;

export interface AnonContext {
  db: Database;
  route: (method: string, path: string, auth: boolean, fn: (c: any) => Promise<Response> | Response) => void;
  json: (data: unknown, status?: number) => Response;
  body: (req: Request) => Promise<Row>;
  text: (v: unknown, max: number) => string;
  HttpError: new (status: number, message: string) => Error;
  push: (userId: number, payload: unknown) => void;
  userByName: (name: string) => Row | null;
  blockedEither: (a: number, b: number) => boolean;
  makeLimiter: (max: number, windowMs: number) => (key: string) => boolean;
}

export function createAnonSchema(db: Database) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS anon_open (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      open INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS anon_msgs (
      id INTEGER PRIMARY KEY,
      to_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      from_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      body TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      seen INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_anon_to ON anon_msgs (to_id, created_at);
    CREATE TABLE IF NOT EXISTS anon_blocks (
      owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      sender_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      PRIMARY KEY (owner_id, sender_id)
    );
  `);
}

export function registerAnon(c: AnonContext) {
  const { db, route, json, HttpError } = c;
  const perHour = c.makeLimiter(8, 3_600_000);
  const perPair = c.makeLimiter(1, 30_000);
  const perTarget = c.makeLimiter(40, 3_600_000);
  const isOpen = (id: number) => !!(db.query("SELECT open FROM anon_open WHERE user_id = ?").get(id) as Row | null)?.open;
  const unread = (id: number) => (db.query("SELECT COUNT(*) AS n FROM anon_msgs WHERE to_id = ? AND seen = 0").get(id) as Row).n as number;

  route("GET", "/api/anon/settings", true, ({ me }) => json({ open: isOpen(me.id), unread: unread(me.id) }));
  route("PUT", "/api/anon/settings", true, async ({ req, me }) => {
    const b = await c.body(req);
    if (typeof b.open !== "boolean") throw new HttpError(400, "Valor no válido");
    db.query("INSERT INTO anon_open (user_id, open) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET open = excluded.open").run(me.id, b.open ? 1 : 0);
    return json({ open: b.open });
  });

  /** ¿Se pueden enviar mensajes anónimos a esta persona? (no revela si te silenció) */
  route("GET", "/api/anon/status/:username", true, ({ me, params }) => {
    const u = c.userByName(decodeURIComponent(params[0]));
    if (!u || u.id === me.id || c.blockedEither(me.id, u.id)) return json({ open: false });
    return json({ open: isOpen(u.id) });
  });

  route("POST", "/api/anon/send/:username", true, async ({ req, me, params }) => {
    const u = c.userByName(decodeURIComponent(params[0]));
    if (!u || u.id === me.id || c.blockedEither(me.id, u.id) || !isOpen(u.id)) throw new HttpError(404, "Esta persona no recibe mensajes anónimos");
    const b = await c.body(req);
    const t = c.text(b.body, MAX_LEN);
    if (t.length < MIN_LEN) throw new HttpError(400, "Escribe un mensaje");
    if (FORBIDDEN.test(t)) throw new HttpError(400, "Por seguridad, en los mensajes anónimos no se pueden enviar enlaces, correos ni teléfonos");
    if (!perHour(String(me.id)) || !perPair(`${me.id}:${u.id}`)) throw new HttpError(429, "Espera un poco antes de enviar otro mensaje anónimo");
    // si te silenció, parece enviado pero no llega (así no se sabe que te silenciaron)
    const muted = db.query("SELECT 1 FROM anon_blocks WHERE owner_id = ? AND sender_id = ?").get(u.id, me.id);
    if (!muted && perTarget(String(u.id))) {
      const n = (db.query("SELECT COUNT(*) AS n FROM anon_msgs WHERE to_id = ?").get(u.id) as Row).n as number;
      if (n >= INBOX_MAX) db.query("DELETE FROM anon_msgs WHERE id IN (SELECT id FROM anon_msgs WHERE to_id = ? ORDER BY id LIMIT ?)").run(u.id, n - INBOX_MAX + 1);
      db.query("INSERT INTO anon_msgs (to_id, from_id, body, created_at) VALUES (?, ?, ?, ?)").run(u.id, me.id, t, Date.now());
      c.push(u.id, { t: "anon" });
    }
    return json({ ok: true }, 201);
  });

  route("GET", "/api/anon", true, ({ me }) => {
    const rows = db.query("SELECT id, body, created_at, seen FROM anon_msgs WHERE to_id = ? ORDER BY id DESC LIMIT ?").all(me.id, INBOX_MAX) as Row[];
    return json({ open: isOpen(me.id), messages: rows.map((r) => ({ id: r.id, body: r.body, at: r.created_at, seen: !!r.seen })) });
  });
  route("POST", "/api/anon/seen", true, ({ me }) => {
    db.query("UPDATE anon_msgs SET seen = 1 WHERE to_id = ?").run(me.id);
    return json({ ok: true });
  });

  const mine = (me: Row, id: string) => db.query("SELECT * FROM anon_msgs WHERE id = ? AND to_id = ?").get(Number(id) || 0, me.id) as Row | null;
  route("DELETE", "/api/anon/:id", true, ({ me, params }) => {
    if (!mine(me, params[0])) throw new HttpError(404, "No encontramos ese mensaje");
    db.query("DELETE FROM anon_msgs WHERE id = ?").run(Number(params[0]));
    return json({ ok: true });
  });
  /** Silenciar: no vuelves a recibir mensajes de esa persona, sin que se entere. */
  route("POST", "/api/anon/:id/block", true, ({ me, params }) => {
    const m = mine(me, params[0]);
    if (!m) throw new HttpError(404, "No encontramos ese mensaje");
    db.query("INSERT OR IGNORE INTO anon_blocks (owner_id, sender_id) VALUES (?, ?)").run(me.id, m.from_id);
    db.query("DELETE FROM anon_msgs WHERE to_id = ? AND from_id = ?").run(me.id, m.from_id);
    return json({ ok: true });
  });
  /** Denunciar: el equipo de moderación ve quién lo envió; tú no. */
  route("POST", "/api/anon/:id/report", true, async ({ req, me, params }) => {
    const m = mine(me, params[0]);
    if (!m) throw new HttpError(404, "No encontramos ese mensaje");
    const b = await c.body(req);
    const reason = REASONS.includes(b.reason) ? b.reason : "acoso";
    db.query("INSERT INTO reports (reporter_id, target_id, message_id, message_body, reason, detail, created_at) VALUES (?, ?, NULL, ?, ?, 'Mensaje anónimo', ?)").run(me.id, m.from_id, m.body, reason, Date.now());
    db.query("INSERT OR IGNORE INTO anon_blocks (owner_id, sender_id) VALUES (?, ?)").run(me.id, m.from_id);
    db.query("DELETE FROM anon_msgs WHERE to_id = ? AND from_id = ?").run(me.id, m.from_id);
    return json({ ok: true }, 201);
  });
}
