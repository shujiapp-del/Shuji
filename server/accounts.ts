// Varias cuentas en el mismo aparato. La que se usa va en la cookie «session»; las demás esperan en «accounts»,
// también HttpOnly: la página nunca ve los códigos de sesión, solo pide cambiar de una a otra.
import type { Database } from "bun:sqlite";
import { createHash } from "node:crypto";

export const MAX_ACCOUNTS = 5;
type Row = Record<string, any>;
type Deps = {
  db: Database;
  route: (method: string, path: string, auth: boolean, handler: (ctx: any) => Response | Promise<Response>) => void;
  json: (data: unknown, status?: number, headers?: Record<string, string>) => Response;
  body: (req: Request) => Promise<Row>;
  HttpError: new (status: number, message: string) => Error;
  getCookie: (req: Request, name: string) => string | null;
  isSecure: (req: Request) => boolean;
  publicUser: (u: Row, viewer: Row) => Row;
  days: number;
};
const hash = (token: string) => createHash("sha256").update(token).digest("hex");

export function createAccounts({ db, route, json, body, HttpError, getCookie, isSecure, publicUser, days }: Deps) {
  const userOf = (token: string | null) => (token ? (db.query("SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?").get(hash(token), Date.now()) as Row | null) : null);
  /** Las que esperan y siguen valiendo, sin repetir persona ni contar la que está en uso. */
  function parked(req: Request): { token: string; user: Row }[] {
    const seen = new Set<number>([userOf(getCookie(req, "session"))?.id]);
    return (getCookie(req, "accounts") ?? "").split(".").filter((t) => /^[0-9a-f]{64}$/.test(t)).flatMap((token) => {
      const user = userOf(token);
      if (!user || seen.has(user.id)) return [];
      seen.add(user.id);
      return [{ token, user }];
    });
  }
  const cookie = (name: string, value: string, req: Request) => `${name}=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${value ? days * 86400 : 0}${isSecure(req) ? "; Secure" : ""}`;
  const withCookies = (res: Response, req: Request, session: string, others: string[]) => {
    res.headers.append("Set-Cookie", cookie("session", session, req));
    res.headers.append("Set-Cookie", cookie("accounts", others.join("."), req));
    return res;
  };
  const unread = (u: Row) => (db.query("SELECT COUNT(*) AS n FROM messages WHERE (a = ?1 OR b = ?1) AND sender != ?1 AND read_at IS NULL AND deleted_at IS NULL").get(u.id) as Row).n as number;

  /** Las cuentas guardadas en este aparato. También sin sesión: la pantalla de entrada ofrece volver. */
  route("GET", "/api/accounts", false, ({ req }) => json({ max: MAX_ACCOUNTS, accounts: parked(req).map(({ user }) => ({ ...publicUser(user, user), unread: unread(user) })) }));

  /** Dejar la actual esperando para entrar con otra. */
  route("POST", "/api/accounts/add", true, ({ req }) => {
    const others = parked(req).map((p) => p.token);
    if (others.length + 1 >= MAX_ACCOUNTS) throw new HttpError(409, `Puedes tener hasta ${MAX_ACCOUNTS} cuentas en este aparato`);
    return withCookies(json({ ok: true }), req, "", [getCookie(req, "session")!, ...others]);
  });

  route("POST", "/api/accounts/switch", false, async ({ req }) => {
    const { username } = await body(req);
    const list = parked(req);
    const next = list.find((p) => p.user.username === username);
    if (!next) throw new HttpError(404, "Esa cuenta ya no está abierta aquí. Vuelve a entrar con ella.");
    const current = getCookie(req, "session");
    return withCookies(json({ ok: true }), req, next.token, [...(userOf(current) ? [current!] : []), ...list.filter((p) => p !== next).map((p) => p.token)]);
  });

  /** Al salir de una cuenta se pasa a la siguiente que esté esperando. Devuelve quién queda. */
  function leave(req: Request): Response {
    const [next, ...rest] = parked(req);
    const token = getCookie(req, "session");
    if (token) db.query("DELETE FROM sessions WHERE token_hash = ?").run(hash(token));
    return withCookies(json({ ok: true, next: next?.user.username ?? null }), req, next?.token ?? "", rest.map((p) => p.token));
  }
  return { leave };
}
