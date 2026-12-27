// Invitar a amigos: cada persona tiene un enlace propio (#/i/código). Quien lo abre ve quién le invita, y al
// crear su cuenta quien invitó recibe un aviso. El código es al azar: con él no se puede ir probando nombres.
import type { Database } from "bun:sqlite";

type Row = Record<string, any>;
const LETTERS = "abcdefghijkmnpqrstuvwxyz23456789"; // sin l, o, 0 ni 1: se confunden al leerlos

export function createInvites(db: Database) {
  db.exec(`CREATE TABLE IF NOT EXISTS invites (user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, code TEXT NOT NULL UNIQUE);
    CREATE TABLE IF NOT EXISTS invited (user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, by_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_invited_by ON invited (by_id)`);

  const ownerOf = (code: unknown): number | null =>
    typeof code === "string" && /^[a-z0-9]{10}$/.test(code) ? ((db.query("SELECT user_id FROM invites WHERE code = ?").get(code) as Row | null)?.user_id ?? null) : null;

  return {
    ownerOf,
    codeOf(userId: number): string {
      const old = db.query("SELECT code FROM invites WHERE user_id = ?").get(userId) as Row | null;
      if (old) return old.code;
      const code = [...crypto.getRandomValues(new Uint8Array(10))].map((n) => LETTERS[n % LETTERS.length]).join("");
      db.query("INSERT INTO invites (user_id, code) VALUES (?, ?)").run(userId, code);
      return code;
    },
    joinedWith: (userId: number): number[] => (db.query("SELECT user_id FROM invited WHERE by_id = ? ORDER BY at DESC, user_id DESC LIMIT 50").all(userId) as Row[]).map((r) => r.user_id),
    /** Quién trajo a esta persona, o null. */
    inviterOf: (userId: number): number | null => (db.query("SELECT by_id FROM invited WHERE user_id = ?").get(userId) as Row | null)?.by_id ?? null,
    join(userId: number, byId: number) {
      db.query("INSERT OR IGNORE INTO invited (user_id, by_id, at) VALUES (?, ?, ?)").run(userId, byId, Date.now());
    },
  };
}
