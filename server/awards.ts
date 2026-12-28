// Logros: insignias que se ganan solas por lo que cada persona hace en Shuji, con cuatro grados
// (Plata, Oro, Platino, Diamante) y cuánta gente tiene cada uno. Añadir una categoría es añadir una línea a AWARDS.
// Un grado conseguido no se pierde aunque luego se borre lo que lo dio.
import type { Database } from "bun:sqlite";

type Row = Record<string, any>;
const DAY = 86_400_000;

/** `sql` da la cuenta de una persona (?1). `steps`: a partir de cuánto se gana cada grado. */
const AWARDS: { id: string; steps: [number, number, number, number]; sql: string }[] = [
  { id: "creator", steps: [1, 10, 50, 250], sql: "SELECT COUNT(*) AS n FROM posts WHERE user_id = ?1 AND hidden = 0" },
  { id: "loved", steps: [5, 50, 500, 5000], sql: "SELECT COUNT(*) AS n FROM post_reactions r JOIN posts p ON p.id = r.post_id WHERE p.user_id = ?1 AND r.user_id != ?1" },
  { id: "talker", steps: [50, 500, 5000, 50_000], sql: "SELECT (SELECT COUNT(*) FROM messages WHERE sender = ?1 AND body NOT LIKE ':call:%') + (SELECT COUNT(*) FROM group_messages WHERE sender = ?1 AND kind = 'text') AS n" },
  { id: "caller", steps: [10, 60, 600, 6000], sql: "SELECT COALESCE(SUM(ended_at - answered_at), 0) / 60000 AS n FROM dm_calls WHERE (a = ?1 OR b = ?1) AND result = 'answered' AND answered_at IS NOT NULL" },
  { id: "friends", steps: [3, 15, 50, 150], sql: "SELECT COUNT(*) AS n FROM follows f JOIN follows g ON g.follower_id = f.followed_id AND g.followed_id = f.follower_id WHERE f.follower_id = ?1" },
  { id: "opinion", steps: [10, 100, 500, 2500], sql: "SELECT COUNT(*) AS n FROM comments c JOIN posts p ON p.id = c.post_id WHERE c.user_id = ?1 AND p.user_id != ?1" },
  { id: "plans", steps: [1, 5, 20, 50], sql: `SELECT COUNT(*) AS n FROM group_event_answers a JOIN group_events e ON e.id = a.event_id WHERE a.user_id = ?1 AND a.answer = 'yes' AND e.cancelled = 0 AND e.starts_at < CAST(strftime('%s','now') AS INTEGER) * 1000` },
  { id: "veteran", steps: [7, 90, 365, 1095], sql: `SELECT (CAST(strftime('%s','now') AS INTEGER) * 1000 - created_at) / ${DAY} AS n FROM users WHERE id = ?1` },
];
const PINS = 3;

/** Cuánto hace falta para un grado: es lo que se dice al ganarlo. */
export const awardStep = (id: string, tier: number) => AWARDS.find((a) => a.id === id)?.steps[tier - 1] ?? 0;

export function registerAwards(c: {
  db: Database;
  route: (method: string, path: string, auth: boolean, fn: (c: any) => Promise<Response> | Response) => void;
  json: (data: unknown, status?: number) => Response;
  body: (req: Request) => Promise<Row>;
  HttpError: new (status: number, message: string) => Error;
  userByName: (name: string) => Row | null;
  blockedEither: (a: number, b: number) => boolean;
  /** Días seguidos de la mejor racha de esta persona con alguien, y de la que lleva ahora. */
  streak: (uid: number) => { now: number; best: number };
  /** Acaba de ganar un grado nuevo. */
  won: (uid: number, award: string, tier: number) => void;
}) {
  const { db, route, json, HttpError } = c;
  db.exec(`CREATE TABLE IF NOT EXISTS user_awards (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    award TEXT NOT NULL,
    tier INTEGER NOT NULL,
    at INTEGER NOT NULL,
    PRIMARY KEY (user_id, award)
  ); CREATE INDEX IF NOT EXISTS idx_user_awards ON user_awards (award, tier)`);
  const cols = (db.query("PRAGMA table_info(users)").all() as Row[]).map((x) => x.name);
  if (!cols.includes("awards_at")) db.exec("ALTER TABLE users ADD COLUMN awards_at INTEGER");
  if (!cols.includes("award_pins")) db.exec("ALTER TABLE users ADD COLUMN award_pins TEXT"); // null: los más raros, solos

  /** Cuenta lo de una persona y anota los grados nuevos. La primera vez se anota sin avisar: es lo que ya tenía. */
  function check(uid: number) {
    const u = db.query("SELECT awards_at, created_at FROM users WHERE id = ?").get(uid) as Row | null;
    if (!u) return new Map<string, { value: number; tier: number }>();
    const quiet = u.awards_at == null && u.created_at < Date.now() - DAY;
    const had = new Map((db.query("SELECT award, tier FROM user_awards WHERE user_id = ?").all(uid) as Row[]).map((r) => [r.award as string, r.tier as number]));
    const out = new Map<string, { value: number; tier: number }>();
    for (const a of AWARDS) {
      const value = Math.max(0, Math.floor(Number((db.query(a.sql).get(uid) as Row | null)?.n ?? 0)));
      const reached = a.steps.filter((s) => value >= s).length;
      const before = had.get(a.id) ?? 0;
      if (reached > before) {
        db.query("INSERT INTO user_awards (user_id, award, tier, at) VALUES (?, ?, ?, ?) ON CONFLICT (user_id, award) DO UPDATE SET tier = excluded.tier, at = excluded.at").run(uid, a.id, reached, Date.now());
        if (!quiet) c.won(uid, a.id, reached);
      }
      out.set(a.id, { value, tier: Math.max(before, reached) });
    }
    db.query("UPDATE users SET awards_at = ? WHERE id = ?").run(Date.now(), uid);
    return out;
  }

  const pinsOf = (u: Row, got: string[]): string[] => {
    if (u.award_pins == null) return got.slice(0, PINS);
    try { return (JSON.parse(u.award_pins) as string[]).filter((id) => got.includes(id)); } catch { return []; }
  };

  route("GET", "/api/users/:username/awards", true, ({ params, me }) => {
    const u = c.userByName(decodeURIComponent(params[0]));
    if (!u || c.blockedEither(u.id, me.id)) throw new HttpError(404, "No encontramos a esa persona");
    const mine = u.id === me.id;
    if (!mine && u.show_achievements === 0) return json({ hidden: true, items: [], pins: [], streak: null });
    const now = mine ? check(u.id) : null;
    const total = (db.query("SELECT COUNT(*) AS n FROM users WHERE is_official = 0").get() as Row).n as number;
    const rows = new Map((db.query("SELECT award, tier, at FROM user_awards WHERE user_id = ?").all(u.id) as Row[]).map((r) => [r.award as string, r]));
    // cuántas personas llegan a cada grado de cada logro, en una sola consulta (antes, cuatro por logro)
    const ownersOf = new Map((db.query("SELECT award, SUM(tier >= 1) AS t1, SUM(tier >= 2) AS t2, SUM(tier >= 3) AS t3, SUM(tier >= 4) AS t4 FROM user_awards GROUP BY award").all() as Row[])
      .map((r) => [r.award as string, [1, 2, 3, 4].map((t) => Number(r[`t${t}`]) || 0)]));
    const items = AWARDS.flatMap((a) => {
      const r = rows.get(a.id);
      const tier = r?.tier ?? 0;
      if (!mine && !tier) return [];
      const owners = ownersOf.get(a.id) ?? [0, 0, 0, 0];
      return [{ id: a.id, tier, at: r?.at ?? null, steps: a.steps, owners: tier ? owners[tier - 1] : 0, share: tier ? owners[tier - 1] / total : 0, shares: owners.map((n) => n / total),
        ...(mine ? { value: now!.get(a.id)?.value ?? 0, next: tier < 4 ? a.steps[tier] : null } : {}) }];
    });
    // De más raro a menos: el grado manda y, a igual grado, el que tiene menos gente.
    const got = items.filter((x) => x.tier).sort((x, y) => y.tier - x.tier || x.share - y.share).map((x) => x.id);
    return json({ hidden: false, items, pins: pinsOf(u, got), auto: u.award_pins == null, streak: c.streak(u.id), people: total });
  });

  route("PUT", "/api/me/award-pins", true, async ({ req, me }) => {
    const { pins } = await c.body(req);
    if (!Array.isArray(pins)) throw new HttpError(400, "Lista no válida");
    const got = new Set((db.query("SELECT award FROM user_awards WHERE user_id = ?").all(me.id) as Row[]).map((r) => r.award as string));
    const keep = [...new Set(pins.filter((p: unknown): p is string => typeof p === "string" && got.has(p)))].slice(0, PINS);
    db.query("UPDATE users SET award_pins = ? WHERE id = ?").run(JSON.stringify(keep), me.id);
    return json({ pins: keep });
  });

  return {
    /** Repasa a quien está usando la app, para que el aviso llegue poco después de ganarlo. */
    sweep(uids: Iterable<number>, every = 3 * 60_000) {
      for (const uid of uids) {
        const at = (db.query("SELECT awards_at FROM users WHERE id = ?").get(uid) as Row | null)?.awards_at ?? 0;
        if (Date.now() - at > every) check(uid);
      }
    },
  };
}
