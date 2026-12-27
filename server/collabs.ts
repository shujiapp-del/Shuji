// Publicaciones entre varias personas: quien la hace invita a otras, y al aceptar la publicación es también suya: sale en su
// perfil, llega a quien les sigue y lleva los nombres de todos. Hasta que aceptan no se ve nada.
import type { Database } from "bun:sqlite";

type Row = Record<string, any>;
export const COLLABS_MAX = 3;

export function createCollabs(db: Database) {
  db.exec(`CREATE TABLE IF NOT EXISTS post_collabs (
      post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      accepted INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (post_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS idx_post_collabs_user ON post_collabs (user_id, accepted)`);
  const state = (postId: number, userId: number) => (db.query("SELECT accepted FROM post_collabs WHERE post_id = ? AND user_id = ?").get(postId, userId) as Row | null)?.accepted as number | undefined;
  return {
    invite: (postId: number, userId: number) => db.query("INSERT OR IGNORE INTO post_collabs (post_id, user_id) VALUES (?, ?)").run(postId, userId).changes > 0,
    accept: (postId: number, userId: number) => db.query("UPDATE post_collabs SET accepted = 1 WHERE post_id = ? AND user_id = ? AND accepted = 0").run(postId, userId).changes > 0,
    leave: (postId: number, userId: number) => db.query("DELETE FROM post_collabs WHERE post_id = ? AND user_id = ?").run(postId, userId).changes > 0,
    /** ¿Ya es también suya? */
    isAuthor: (postId: number, userId: number) => state(postId, userId) === 1,
    invited: (postId: number, userId: number) => state(postId, userId) === 0,
    ids: (postId: number, accepted = true): number[] => (db.query("SELECT user_id FROM post_collabs WHERE post_id = ? AND accepted = ? ORDER BY rowid").all(postId, accepted ? 1 : 0) as Row[]).map((r) => r.user_id as number),
  };
}
