// Poner orden en un grupo: vetar a alguien (no puede volver a entrar), silenciarlo un rato, el modo lento de un canal y un
// registro de lo que ha hecho cada persona que administra.
import type { Database } from "bun:sqlite";

type Row = Record<string, any>;
/** Minutos que puede durar un silencio; 0 lo quita. */
export const SILENCES = [0, 10, 60, 1440, 10_080];
const SILENCE_TEXT: Record<number, string> = { 10: "10 minutos", 60: "1 hora", 1440: "1 día", 10_080: "1 semana" };
/** Segundos entre mensajes de una misma persona; 0 es sin límite. */
export const SLOWS = [0, 10, 30, 60, 300, 3600];
const LOG_KEEP = 500;
const LOG_PAGE = 40;

export function registerGroupModeration(c: {
  db: Database;
  route: (method: string, path: string, auth: boolean, fn: (c: any) => Promise<Response> | Response) => void;
  json: (data: unknown, status?: number) => Response;
  body: (req: Request) => Promise<Row>;
  text: (v: unknown, max: number) => string;
  HttpError: new (status: number, message: string) => Error;
  userById: (id: number) => Row | null;
  userByName: (name: string) => Row | null;
  publicUser: (u: Row, viewer: Row | null) => Row;
  push: (userId: number, payload: Record<string, unknown>) => void;
  member: (id: string, me: Row) => Row;
  isMember: (gid: number, uid: number) => boolean;
  can: (g: Row, uid: number, perm: "kick" | "messages" | "channels" | "roles") => boolean;
  roleOf: (g: Row, uid: number) => string;
  members: (g: Row, me: Row) => unknown;
  quietVoice: (gid: number, uid: number) => void;
}) {
  const { db, route, json, HttpError } = c;
  db.exec(`CREATE TABLE IF NOT EXISTS group_bans (group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, by_id INTEGER, at INTEGER NOT NULL, PRIMARY KEY (group_id, user_id));
    CREATE TABLE IF NOT EXISTS group_log (id INTEGER PRIMARY KEY AUTOINCREMENT, group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE, actor_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, target_id INTEGER REFERENCES users(id) ON DELETE SET NULL, kind TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_group_log ON group_log (group_id, id)`);
  const cols = (table: string) => (db.query(`PRAGMA table_info(${table})`).all() as Row[]).map((r) => r.name);
  if (!cols("group_members").includes("silenced_until")) db.exec("ALTER TABLE group_members ADD COLUMN silenced_until INTEGER NOT NULL DEFAULT 0");
  if (!cols("group_channels").includes("slow")) db.exec("ALTER TABLE group_channels ADD COLUMN slow INTEGER NOT NULL DEFAULT 0");

  const banned = (gid: number, uid: number) => !!db.query("SELECT 1 FROM group_bans WHERE group_id = ? AND user_id = ?").get(gid, uid);
  /** Hasta cuándo está en silencio, o 0. */
  const silencedUntil = (gid: number, uid: number): number => {
    const until = (db.query("SELECT silenced_until AS n FROM group_members WHERE group_id = ? AND user_id = ?").get(gid, uid) as Row | null)?.n ?? 0;
    return until > Date.now() ? until : 0;
  };
  const wait = (ms: number) => { const s = Math.ceil(ms / 1000); return s < 90 ? `${s} s` : s < 5400 ? `${Math.ceil(s / 60)} min` : s < 129_600 ? `${Math.ceil(s / 3600)} h` : `${Math.ceil(s / 86_400)} días`; };
  /** Con quien ha creado el grupo no puede nadie, y con quien lo administra solo quien lo creó. */
  const target = (g: Row, me: Row, username: unknown): Row => {
    const u = c.userByName(c.text(username, 20));
    if (!u || !c.isMember(g.id, u.id)) throw new HttpError(404, "Esa persona no está en el grupo");
    if (u.id === me.id) throw new HttpError(400, "No puedes hacerlo contigo");
    if (c.roleOf(g, u.id) !== "member" && g.owner_id !== me.id) throw new HttpError(403, "Solo quien creó el grupo puede hacerlo con alguien que lo administra");
    return u;
  };
  const need = (g: Row, me: Row) => { if (!c.can(g, me.id, "kick")) throw new HttpError(403, "No tienes permiso para moderar este grupo"); };

  function log(gid: number, actorId: number, kind: string, targetId: number | null = null, detail = "") {
    db.query("INSERT INTO group_log (group_id, actor_id, target_id, kind, detail, at) VALUES (?, ?, ?, ?, ?, ?)").run(gid, actorId, targetId, kind, detail.slice(0, 80), Date.now());
    db.query("DELETE FROM group_log WHERE group_id = ?1 AND id <= (SELECT id FROM group_log WHERE group_id = ?1 ORDER BY id DESC LIMIT 1 OFFSET ?2)").run(gid, LOG_KEEP);
  }

  route("POST", "/api/groups/:id/silence", true, async ({ req, params, me }) => {
    const g = c.member(params[0], me);
    need(g, me);
    const b = await c.body(req);
    if (!SILENCES.includes(b.minutes)) throw new HttpError(400, "Duración no válida");
    const u = target(g, me, b.username);
    const until = b.minutes ? Date.now() + b.minutes * 60_000 : 0;
    db.query("UPDATE group_members SET silenced_until = ? WHERE group_id = ? AND user_id = ?").run(until, g.id, u.id);
    if (until) c.quietVoice(g.id, u.id);
    log(g.id, me.id, until ? "silence" : "unsilence", u.id, SILENCE_TEXT[b.minutes] ?? "");
    c.push(u.id, { t: "group", event: "silenced", group: g.id, until });
    return json({ members: c.members(g, me) });
  });

  route("GET", "/api/groups/:id/bans", true, ({ params, me }) => {
    const g = c.member(params[0], me);
    need(g, me);
    const rows = db.query("SELECT * FROM group_bans WHERE group_id = ? ORDER BY at DESC").all(g.id) as Row[];
    return json({ bans: rows.flatMap((r) => { const u = c.userById(r.user_id); return u ? [{ user: c.publicUser(u, me), by: c.userById(r.by_id)?.name ?? null, at: r.at }] : []; }) });
  });
  route("DELETE", "/api/groups/:id/bans/:username", true, ({ params, me }) => {
    const g = c.member(params[0], me);
    need(g, me);
    const u = c.userByName(decodeURIComponent(params[1]));
    if (u && db.query("DELETE FROM group_bans WHERE group_id = ? AND user_id = ?").run(g.id, u.id).changes) log(g.id, me.id, "unban", u.id);
    return json({ ok: true });
  });

  route("GET", "/api/groups/:id/log", true, ({ url, params, me }) => {
    const g = c.member(params[0], me);
    if (!(["kick", "messages", "channels", "roles"] as const).some((p) => c.can(g, me.id, p))) throw new HttpError(403, "Solo quien administra el grupo puede ver el registro");
    const rows = db.query("SELECT * FROM group_log WHERE group_id = ? AND id < ? ORDER BY id DESC LIMIT ?").all(g.id, Number(url.searchParams.get("before")) || Number.MAX_SAFE_INTEGER, LOG_PAGE + 1) as Row[];
    const page = rows.slice(0, LOG_PAGE);
    return json({
      log: page.map((r) => ({ id: r.id, kind: r.kind, detail: r.detail, at: r.at, actor: c.publicUser(c.userById(r.actor_id)!, me), target: r.target_id ? c.userById(r.target_id)?.name ?? null : null })),
      next: rows.length > LOG_PAGE ? page.at(-1)!.id : null,
    });
  });

  return {
    log,
    silencedUntil,
    ban(gid: number, uid: number, byId: number) { db.query("INSERT OR REPLACE INTO group_bans (group_id, user_id, by_id, at) VALUES (?, ?, ?, ?)").run(gid, uid, byId, Date.now()); },
    assertCanEnter(gid: number, uid: number) { if (banned(gid, uid)) throw new HttpError(403, "No puedes volver a entrar en este grupo"); },
    /** Antes de escribir o de entrar a hablar. */
    assertNotSilenced(gid: number, uid: number) {
      const until = silencedUntil(gid, uid);
      if (until) throw new HttpError(403, `Estás en silencio en este grupo. Podrás escribir en ${wait(until - Date.now())}`);
    },
    /** Modo lento: a quien gestiona los mensajes no le afecta. */
    assertSlow(g: Row, ch: Row, uid: number) {
      if (!ch.slow || c.can(g, uid, "messages")) return;
      const last = (db.query("SELECT created_at AS at FROM group_messages WHERE channel_id = ? AND sender = ? AND kind = 'text' AND thread_id IS NULL ORDER BY id DESC LIMIT 1").get(ch.id, uid) as Row | null)?.at ?? 0;
      const left = last + ch.slow * 1000 - Date.now();
      if (left > 0) throw new HttpError(403, `Modo lento: podrás escribir en ${wait(left)}`);
    },
    slowOf(v: unknown): number { if (!SLOWS.includes(v as number)) throw new HttpError(400, "Modo lento no válido"); return v as number; },
  };
}
