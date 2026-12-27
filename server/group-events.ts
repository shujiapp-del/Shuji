// Eventos de un grupo: algo que se queda un día a una hora, con quién va, quién quizá y quién no.
// El evento se anuncia en el canal con un mensaje normal (":event:id:", como las encuestas) y una hora antes
// se avisa a quien dijo que va o que quizá.
import type { Database } from "bun:sqlite";

type Row = Record<string, any>;
export const EVENT_RE = /^:event:\d{1,9}:$/;
const HOUR = 3600_000;
const MAX_OPEN = 50; // eventos por venir en un mismo grupo
const ANSWERS = ["yes", "maybe", "no"] as const;

export function createGroupEventsSchema(db: Database) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS group_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      starts_at INTEGER NOT NULL,
      place TEXT NOT NULL DEFAULT '',
      detail TEXT NOT NULL DEFAULT '',
      created_by INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL,
      cancelled INTEGER NOT NULL DEFAULT 0,
      reminded INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_group_events ON group_events (group_id, starts_at);
    CREATE INDEX IF NOT EXISTS idx_group_events_due ON group_events (reminded, starts_at);
    CREATE TABLE IF NOT EXISTS group_event_answers (
      event_id INTEGER NOT NULL REFERENCES group_events(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      answer TEXT NOT NULL,
      at INTEGER NOT NULL,
      PRIMARY KEY (event_id, user_id)
    );
  `);
}

export interface GroupEventsContext {
  db: Database;
  route: (method: string, path: string, auth: boolean, fn: (c: any) => Promise<Response> | Response) => void;
  json: (data: unknown, status?: number) => Response;
  body: (req: Request) => Promise<Row>;
  text: (v: unknown, max: number) => string;
  HttpError: new (status: number, message: string) => Error;
  userById: (id: number) => Row | null;
  publicUser: (u: Row, viewer: Row | null) => Row;
  blockedEither: (a: number, b: number) => boolean;
  member: (gid: unknown, me: Row) => Row;
  isMember: (gid: number, uid: number) => boolean;
  canManage: (g: Row, uid: number) => boolean;
  /** Publica el anuncio en un canal del grupo y devuelve el mensaje ya preparado para quien lo escribe. */
  announce: (g: Row, channel: number, me: Row, msg: string) => Row;
  /** Cambió algo del evento: quien lo tenga en pantalla lo vuelve a pedir. */
  changed: (g: Row, eventId: number) => void;
  remind: (userId: number, ev: Row, g: Row) => void;
}

export function registerGroupEvents(c: GroupEventsContext) {
  const { db, route, json, HttpError } = c;
  const find = (g: Row, id: unknown) => {
    const e = db.query("SELECT * FROM group_events WHERE id = ? AND group_id = ?").get(Number(id), g.id) as Row | null;
    if (!e) throw new HttpError(404, "Este evento ya no está disponible");
    return e;
  };
  const again = (id: number) => db.query("SELECT * FROM group_events WHERE id = ?").get(id) as Row;

  function view(e: Row, g: Row, me: Row, full = false) {
    const rows = (db.query("SELECT user_id, answer FROM group_event_answers WHERE event_id = ? ORDER BY at").all(e.id) as Row[]).filter((r) => c.isMember(g.id, r.user_id));
    const people = (answer: string) => rows.filter((r) => r.answer === answer).map((r) => c.userById(r.user_id)).filter((u): u is Row => !!u && (u.id === me.id || !c.blockedEither(u.id, me.id))).map((u) => c.publicUser(u, me));
    const by = c.userById(e.created_by);
    return {
      id: e.id, title: e.title, startsAt: e.starts_at, place: e.place, detail: e.detail, cancelled: !!e.cancelled,
      by: by ? { username: by.username, name: by.name } : null,
      mine: rows.find((r) => r.user_id === me.id)?.answer ?? null,
      canManage: e.created_by === me.id || c.canManage(g, me.id),
      counts: Object.fromEntries(ANSWERS.map((a) => [a, rows.filter((r) => r.answer === a).length])),
      faces: people("yes").slice(0, 4),
      ...(full ? { people: Object.fromEntries(ANSWERS.map((a) => [a, people(a)])) } : {}),
    };
  }

  /** Lo que escribe quien crea o cambia un evento, ya comprobado. */
  function fields(b: Row, old: Row | null) {
    const title = b.title === undefined && old ? old.title : c.text(b.title, 80);
    if (!title) throw new HttpError(400, "Ponle un nombre al evento");
    const at = b.startsAt === undefined && old ? old.starts_at : Math.round(Number(b.startsAt));
    if (!Number.isFinite(at)) throw new HttpError(400, "Elige el día y la hora");
    if (at !== old?.starts_at) {
      if (at < Date.now() - 60_000) throw new HttpError(400, "Esa hora ya ha pasado");
      if (at > Date.now() + 2 * 365 * 24 * HOUR) throw new HttpError(400, "Elige una fecha de los próximos dos años");
    }
    return { title, at, place: b.place === undefined && old ? old.place : c.text(b.place, 80), detail: b.detail === undefined && old ? old.detail : c.text(b.detail, 500) };
  }

  route("GET", "/api/groups/:id/events", true, ({ params, me }) => {
    const g = c.member(params[0], me);
    // lo que ya ha empezado sigue a la vista unas horas: hay quien llega tarde
    const rows = db.query("SELECT * FROM group_events WHERE group_id = ? AND cancelled = 0 AND starts_at > ? ORDER BY starts_at LIMIT ?").all(g.id, Date.now() - 4 * HOUR, MAX_OPEN) as Row[];
    return json({ events: rows.map((e) => view(e, g, me)) });
  });

  route("POST", "/api/groups/:id/events", true, async ({ req, params, me }) => {
    const g = c.member(params[0], me);
    const b = await c.body(req);
    const f = fields(b, null);
    const open = (db.query("SELECT COUNT(*) AS n FROM group_events WHERE group_id = ? AND cancelled = 0 AND starts_at > ?").get(g.id, Date.now()) as Row).n;
    if (open >= MAX_OPEN) throw new HttpError(400, `Un grupo admite hasta ${MAX_OPEN} eventos por venir`);
    let id = 0;
    const message = db.transaction(() => {
      id = Number(db.query("INSERT INTO group_events (group_id, title, starts_at, place, detail, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(g.id, f.title, f.at, f.place, f.detail, me.id, Date.now()).lastInsertRowid);
      db.query("INSERT INTO group_event_answers (event_id, user_id, answer, at) VALUES (?, ?, 'yes', ?)").run(id, me.id, Date.now()); // quien lo organiza, va
      return c.announce(g, Number(b.channel), me, `:event:${id}:`);
    })();
    return json({ message, event: view(again(id), g, me) }, 201);
  });

  route("GET", "/api/groups/:id/events/:eid", true, ({ params, me }) => {
    const g = c.member(params[0], me);
    return json({ event: view(find(g, params[1]), g, me, true) });
  });

  route("POST", "/api/groups/:id/events/:eid/rsvp", true, async ({ req, params, me }) => {
    const g = c.member(params[0], me);
    const e = find(g, params[1]);
    if (e.cancelled) throw new HttpError(400, "Este evento se canceló");
    const { answer } = await c.body(req);
    if (answer !== null && !ANSWERS.includes(answer)) throw new HttpError(400, "Respuesta no válida");
    if (answer === null) db.query("DELETE FROM group_event_answers WHERE event_id = ? AND user_id = ?").run(e.id, me.id);
    else db.query("INSERT INTO group_event_answers (event_id, user_id, answer, at) VALUES (?, ?, ?, ?) ON CONFLICT (event_id, user_id) DO UPDATE SET answer = excluded.answer, at = excluded.at").run(e.id, me.id, answer, Date.now());
    c.changed(g, e.id);
    return json({ event: view(e, g, me, true) });
  });

  const managed = (g: Row, id: unknown, me: Row) => {
    const e = find(g, id);
    if (e.created_by !== me.id && !c.canManage(g, me.id)) throw new HttpError(403, "Solo puede cambiarlo quien lo creó o quien administra");
    if (e.cancelled) throw new HttpError(400, "Este evento se canceló");
    return e;
  };
  route("PATCH", "/api/groups/:id/events/:eid", true, async ({ req, params, me }) => {
    const g = c.member(params[0], me);
    const e = managed(g, params[1], me);
    const f = fields(await c.body(req), e);
    // si se cambia la hora, vuelve a tocar avisar
    db.query("UPDATE group_events SET title = ?, starts_at = ?, place = ?, detail = ?, reminded = CASE WHEN starts_at = ?2 THEN reminded ELSE 0 END WHERE id = ?").run(f.title, f.at, f.place, f.detail, e.id);
    c.changed(g, e.id);
    return json({ event: view(again(e.id), g, me, true) });
  });
  route("DELETE", "/api/groups/:id/events/:eid", true, ({ params, me }) => {
    const g = c.member(params[0], me);
    const e = managed(g, params[1], me);
    db.query("UPDATE group_events SET cancelled = 1 WHERE id = ?").run(e.id);
    c.changed(g, e.id);
    return json({ event: view(again(e.id), g, me, true) });
  });

  /** Una hora antes, un aviso a quien va o quizá vaya. Lo que empezó hace rato (servidor apagado) ya no se avisa. */
  function sweep() {
    const now = Date.now();
    for (const e of db.query("SELECT * FROM group_events WHERE reminded = 0 AND cancelled = 0 AND starts_at <= ?").all(now + HOUR) as Row[]) {
      db.query("UPDATE group_events SET reminded = 1 WHERE id = ?").run(e.id);
      if (e.starts_at < now - 10 * 60_000) continue;
      const g = db.query("SELECT * FROM groups WHERE id = ?").get(e.group_id) as Row | null;
      if (!g) continue;
      for (const r of db.query("SELECT user_id FROM group_event_answers WHERE event_id = ? AND answer IN ('yes', 'maybe')").all(e.id) as Row[]) if (c.isMember(g.id, r.user_id)) c.remind(r.user_id, e, g);
    }
  }
  return { sweep };
}
