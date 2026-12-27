// Silenciar a alguien, como en Instagram: sus publicaciones o sus historias dejan de salirte en Inicio. Le sigues igual,
// en su perfil lo ves todo y a esa persona no se le dice nada.
import type { Database } from "bun:sqlite";

type Row = Record<string, any>;
export type Quiet = { posts: boolean; stories: boolean };

export function createQuiet(db: Database) {
  db.exec(`CREATE TABLE IF NOT EXISTS quiet_people (
    owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    other_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    posts INTEGER NOT NULL DEFAULT 0,
    stories INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (owner_id, other_id)
  )`);
  const of = (owner: number, other: number): Quiet => {
    const r = db.query("SELECT posts, stories FROM quiet_people WHERE owner_id = ? AND other_id = ?").get(owner, other) as Row | null;
    return { posts: r?.posts === 1, stories: r?.stories === 1 };
  };
  return {
    of,
    /** A quién tiene silenciado en `what`. */
    ids: (owner: number, what: keyof Quiet) => new Set((db.query(`SELECT other_id FROM quiet_people WHERE owner_id = ? AND ${what === "posts" ? "posts" : "stories"} = 1`).all(owner) as Row[]).map((r) => r.other_id as number)),
    list: (owner: number) => (db.query("SELECT other_id, posts, stories FROM quiet_people WHERE owner_id = ? ORDER BY created_at DESC, other_id DESC").all(owner) as Row[]).map((r) => ({ id: r.other_id as number, posts: r.posts === 1, stories: r.stories === 1 })),
    set(owner: number, other: number, change: Partial<Quiet>): Quiet {
      const next = { ...of(owner, other), ...change };
      if (!next.posts && !next.stories) db.query("DELETE FROM quiet_people WHERE owner_id = ? AND other_id = ?").run(owner, other);
      else db.query("INSERT INTO quiet_people (owner_id, other_id, posts, stories, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET posts = excluded.posts, stories = excluded.stories").run(owner, other, Number(next.posts), Number(next.stories), Date.now());
      return next;
    },
  };
}
export type QuietApi = ReturnType<typeof createQuiet>;
