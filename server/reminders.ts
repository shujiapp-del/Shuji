// «Recordármelo»: un mensaje de un chat o de un grupo vuelve a la hora elegida, en Actividad y en el teléfono. Solo se
// guarda qué mensaje es, nunca su texto: si se borra o se deja de tener a la vista, el recordatorio desaparece con él.
import type { Database } from "bun:sqlite";

type Row = Record<string, any>;
const MAX = 50;
const YEAR = 366 * 86_400_000;

export function registerReminders(c: {
  db: Database;
  route: (method: string, path: string, auth: boolean, fn: (c: any) => Promise<Response> | Response) => void;
  json: (data: unknown, status?: number) => Response;
  body: (req: Request) => Promise<Row>;
  HttpError: new (status: number, message: string) => Error;
  /** Llegó la hora: aviso en Actividad, en directo y al teléfono. */
  due: (userId: number, senderId: number, ref: Ref) => void;
}) {
  const { db, route, json, HttpError } = c;
  db.exec(`CREATE TABLE IF NOT EXISTS reminders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind TEXT NOT NULL,
      message_id INTEGER NOT NULL,
      at INTEGER NOT NULL,
      UNIQUE (user_id, kind, message_id)
    );
    CREATE INDEX IF NOT EXISTS idx_reminders_at ON reminders (at)`);

  /** El mensaje, solo si esa persona lo puede ver ahora mismo. */
  function find(kind: string, id: number, uid: number): { ref: Ref; sender: number; body: string } | null {
    if (kind === "chat") {
      const m = db.query(`SELECT m.*, u.username, u.name FROM messages m JOIN users u ON u.id = CASE WHEN m.a = ?2 THEN m.b ELSE m.a END
        WHERE m.id = ?1 AND (m.a = ?2 OR m.b = ?2) AND m.deleted_at IS NULL AND m.id NOT IN (SELECT message_id FROM message_hides WHERE user_id = ?2)`).get(id, uid) as Row | null;
      return m && { ref: { chat: m.username, name: m.name, message: id }, sender: m.sender, body: m.body };
    }
    const m = db.query(`SELECT m.*, g.name FROM group_messages m JOIN groups g ON g.id = m.group_id JOIN group_members gm ON gm.group_id = g.id AND gm.user_id = ?2
      WHERE m.id = ?1 AND m.kind = 'text' AND m.deleted_at IS NULL AND m.id NOT IN (SELECT message_id FROM group_message_hides WHERE user_id = ?2)`).get(id, uid) as Row | null;
    return m && { ref: { group: String(m.group_id), name: m.name, message: id }, sender: m.sender, body: m.body };
  }

  route("GET", "/api/me/reminders", true, ({ me }) => json({
    reminders: (db.query("SELECT * FROM reminders WHERE user_id = ? ORDER BY at").all(me.id) as Row[]).flatMap((r) => {
      const m = find(r.kind, r.message_id, me.id);
      return m ? [{ id: r.id, at: r.at, ...m.ref, body: m.body, mine: m.sender === me.id }] : [];
    }),
  }));

  route("POST", "/api/me/reminders", true, async ({ req, me }) => {
    const b = await c.body(req);
    const kind = b.kind === "group" ? "group" : "chat";
    const at = Number(b.at);
    if (!Number.isFinite(at) || at <= Date.now() || at > Date.now() + YEAR) throw new HttpError(400, "Elige una hora que no haya pasado");
    if (!find(kind, Number(b.message), me.id)) throw new HttpError(404, "Ese mensaje ya no está en la conversación");
    if ((db.query("SELECT COUNT(*) AS n FROM reminders WHERE user_id = ?").get(me.id) as Row).n >= MAX) throw new HttpError(400, `Puedes tener hasta ${MAX} recordatorios a la vez`);
    // pedirlo otra vez para el mismo mensaje cambia la hora
    db.query("INSERT INTO reminders (user_id, kind, message_id, at) VALUES (?, ?, ?, ?) ON CONFLICT (user_id, kind, message_id) DO UPDATE SET at = excluded.at").run(me.id, kind, Number(b.message), Math.round(at));
    return json({ ok: true }, 201);
  });

  route("DELETE", "/api/me/reminders/:id", true, ({ params, me }) => {
    db.query("DELETE FROM reminders WHERE id = ? AND user_id = ?").run(Number(params[0]) || 0, me.id);
    return json({ ok: true });
  });

  return {
    find,
    sweep(now = Date.now()) {
      for (const r of db.query("SELECT * FROM reminders WHERE at <= ?").all(now) as Row[]) {
        db.query("DELETE FROM reminders WHERE id = ?").run(r.id);
        const m = find(r.kind, r.message_id, r.user_id);
        if (m) c.due(r.user_id, m.sender, m.ref);
      }
    },
  };
}

export type Ref = { chat?: string; group?: string; name: string; message: number };
