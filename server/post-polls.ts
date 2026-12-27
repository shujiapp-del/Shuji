// Encuestas dentro de una publicación: de dos a cuatro opciones, un voto por persona y una fecha de cierre. Los resultados se
// ven al votar, al cerrarse o si la publicación es tuya, para no empujar a nadie hacia lo que va ganando.
import type { Database } from "bun:sqlite";

type Row = Record<string, any>;
const DAY = 86_400_000;

export function createPostPolls(db: Database, HttpError: new (status: number, message: string) => Error, text: (v: unknown, max: number) => string) {
  db.exec(`CREATE TABLE IF NOT EXISTS post_polls (post_id INTEGER PRIMARY KEY REFERENCES posts(id) ON DELETE CASCADE, options TEXT NOT NULL, ends_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS post_poll_votes (post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, choice INTEGER NOT NULL, PRIMARY KEY (post_id, user_id))`);
  const cols = (db.query("PRAGMA table_info(post_polls)").all() as Row[]).map((c) => c.name);
  if (!cols.includes("told")) db.exec("ALTER TABLE post_polls ADD COLUMN told INTEGER NOT NULL DEFAULT 0"); // ya se avisó de que terminó
  return {
    /** Las que acaban de cerrarse: una sola vez cada una, con quien votó. Sin votos no hay nada que contar. */
    sweep(done: (postId: number, voters: number[]) => void, now = Date.now()) {
      for (const p of db.query("SELECT post_id FROM post_polls WHERE told = 0 AND ends_at <= ?").all(now) as Row[]) {
        db.query("UPDATE post_polls SET told = 1 WHERE post_id = ?").run(p.post_id);
        const voters = (db.query("SELECT user_id FROM post_poll_votes WHERE post_id = ?").all(p.post_id) as Row[]).map((r) => r.user_id as number);
        if (voters.length) done(p.post_id, voters);
      }
    },
    /** Lo que llega al publicar (`poll=["Sí","No"]&polldays=1`), comprobado; null si no hay encuesta. */
    read(url: URL): { options: string[]; days: number } | null {
      const raw = url.searchParams.get("poll");
      if (!raw) return null;
      let list: unknown;
      try { list = JSON.parse(raw); } catch { list = null; }
      const options = (Array.isArray(list) ? list : []).map((x) => text(x, 40)).filter(Boolean);
      if (options.length < 2 || options.length > 4) throw new HttpError(400, "Una encuesta tiene entre dos y cuatro opciones");
      if (new Set(options.map((x) => x.toLowerCase())).size !== options.length) throw new HttpError(400, "Hay dos opciones iguales");
      const days = Number(url.searchParams.get("polldays") ?? 1);
      if (![1, 3, 7].includes(days)) throw new HttpError(400, "La encuesta dura 1, 3 o 7 días");
      return { options, days };
    },
    add: (postId: number, p: { options: string[]; days: number }) => { db.query("INSERT INTO post_polls (post_id, options, ends_at) VALUES (?, ?, ?)").run(postId, JSON.stringify(p.options), Date.now() + p.days * DAY); },
    view(postId: number, me: number, mine: boolean) {
      const p = db.query("SELECT * FROM post_polls WHERE post_id = ?").get(postId) as Row | null;
      if (!p) return null;
      const votes = new Map((db.query("SELECT choice, COUNT(*) AS n FROM post_poll_votes WHERE post_id = ? GROUP BY choice").all(postId) as Row[]).map((r) => [r.choice as number, r.n as number]));
      const choice = (db.query("SELECT choice FROM post_poll_votes WHERE post_id = ? AND user_id = ?").get(postId, me) as Row | null)?.choice ?? null;
      const ended = p.ends_at <= Date.now();
      const show = mine || choice !== null || ended;
      return { options: (JSON.parse(p.options) as string[]).map((t, i) => ({ text: t, votes: show ? votes.get(i) ?? 0 : null })), total: [...votes.values()].reduce((a, b) => a + b, 0), choice, endsAt: p.ends_at as number, ended };
    },
    vote(postId: number, me: number, choice: unknown) {
      const p = db.query("SELECT * FROM post_polls WHERE post_id = ?").get(postId) as Row | null;
      if (!p) throw new HttpError(404, "Esta publicación no tiene encuesta");
      if (p.ends_at <= Date.now()) throw new HttpError(409, "La encuesta ya ha terminado");
      if (!Number.isInteger(choice) || (choice as number) < 0 || (choice as number) >= JSON.parse(p.options).length) throw new HttpError(400, "Opción no válida");
      if (!db.query("INSERT OR IGNORE INTO post_poll_votes (post_id, user_id, choice) VALUES (?, ?, ?)").run(postId, me, choice as number).changes) throw new HttpError(409, "Ya has votado");
    },
  };
}
