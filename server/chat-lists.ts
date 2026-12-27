// Listas de chats («Familia», «Trabajo»…): cada persona agrupa a su manera sus conversaciones y sus grupos. No se comparten.
import type { Database } from "bun:sqlite";

type Row = Record<string, any>;
const MAX_LISTS = 12;
const MAX_ITEMS = 300;

export function registerChatLists(c: {
  db: Database;
  route: (method: string, path: string, auth: boolean, fn: (c: any) => Promise<Response> | Response) => void;
  json: (data: unknown, status?: number) => Response;
  body: (req: Request) => Promise<Row>;
  text: (v: unknown, max: number) => string;
  HttpError: new (status: number, message: string) => Error;
}) {
  const { db, route, json, HttpError } = c;
  db.exec(`CREATE TABLE IF NOT EXISTS chat_lists (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_chat_lists_user ON chat_lists (user_id);
    CREATE TABLE IF NOT EXISTS chat_list_items (
      list_id INTEGER NOT NULL REFERENCES chat_lists(id) ON DELETE CASCADE,
      user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
      group_id INTEGER REFERENCES groups(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_chat_list_items ON chat_list_items (list_id)`);

  const view = (l: Row) => ({
    id: l.id as number,
    name: l.name as string,
    people: (db.query("SELECT u.username FROM chat_list_items i JOIN users u ON u.id = i.user_id WHERE i.list_id = ? ORDER BY i.rowid").all(l.id) as Row[]).map((r) => r.username as string),
    // un grupo del que ya no se es parte no sale, aunque siga apuntado
    groups: (db.query("SELECT i.group_id AS id FROM chat_list_items i JOIN group_members m ON m.group_id = i.group_id AND m.user_id = ? WHERE i.list_id = ? ORDER BY i.rowid").all(l.user_id, l.id) as Row[]).map((r) => r.id as number),
  });
  const mine = (id: string, me: Row): Row => {
    const l = db.query("SELECT * FROM chat_lists WHERE id = ? AND user_id = ?").get(Number(id), me.id) as Row | null;
    if (!l) throw new HttpError(404, "Esa lista ya no existe");
    return l;
  };
  const all = (me: Row) => db.query("SELECT * FROM chat_lists WHERE user_id = ? ORDER BY id").all(me.id) as Row[];
  const nameOf = (b: Row, me: Row, id = 0) => {
    const name = c.text(b.name, 24);
    if (!name) throw new HttpError(400, "Ponle un nombre a la lista");
    if (all(me).some((l) => l.id !== id && (l.name as string).toLowerCase() === name.toLowerCase())) throw new HttpError(409, "Ya tienes una lista con ese nombre");
    return name;
  };
  const fill = (id: number, b: Row, me: Row) => db.transaction(() => {
    db.query("DELETE FROM chat_list_items WHERE list_id = ?").run(id);
    for (const u of new Set((Array.isArray(b.people) ? b.people : []).slice(0, MAX_ITEMS).map(String))) db.query("INSERT INTO chat_list_items (list_id, user_id) SELECT ?, id FROM users WHERE username = ? AND id != ?").run(id, u, me.id);
    for (const g of new Set((Array.isArray(b.groups) ? b.groups : []).slice(0, MAX_ITEMS).map(Number))) db.query("INSERT INTO chat_list_items (list_id, group_id) SELECT ?, group_id FROM group_members WHERE group_id = ? AND user_id = ?").run(id, g, me.id);
  })();

  route("GET", "/api/me/lists", true, ({ me }) => json({ lists: all(me).map(view) }));
  route("POST", "/api/me/lists", true, async ({ req, me }) => {
    const b = await c.body(req);
    if (all(me).length >= MAX_LISTS) throw new HttpError(400, `Puedes tener hasta ${MAX_LISTS} listas`);
    const id = Number(db.query("INSERT INTO chat_lists (user_id, name) VALUES (?, ?)").run(me.id, nameOf(b, me)).lastInsertRowid);
    fill(id, b, me);
    return json({ list: view(mine(String(id), me)) }, 201);
  });
  route("PUT", "/api/me/lists/:id", true, async ({ req, params, me }) => {
    const l = mine(params[0], me);
    const b = await c.body(req);
    db.query("UPDATE chat_lists SET name = ? WHERE id = ?").run(nameOf(b, me, l.id), l.id);
    fill(l.id, b, me);
    return json({ list: view(mine(params[0], me)) });
  });
  route("DELETE", "/api/me/lists/:id", true, ({ params, me }) => {
    db.query("DELETE FROM chat_lists WHERE id = ?").run(mine(params[0], me).id);
    return json({ ok: true });
  });
}
