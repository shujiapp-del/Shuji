// Llamadas de voz y vídeo entre dos personas: sonar, contestar, colgar y lo que queda anotado.
// El audio y el vídeo van directos entre los dos aparatos (WebRTC, solo STUN); aquí se avisa y se pasa la señalización.
// Al terminar, la conversación guarda un mensaje ":call:voice|video:answered|missed|declined:segundos:" de quien llamó.
import type { Database } from "bun:sqlite";

type Row = Record<string, any>;
type Result = "answered" | "missed" | "declined";
export const CALL_RE = /^:call:(voice|video):(answered|missed|declined):(\d{1,6}):$/;
const RING_MS = 60_000; // el aparato deja de sonar a los 45 s; pasado esto, nadie va a contestar

export function createCallsSchema(db: Database) {
  const cols = (db.query("PRAGMA table_info(dm_calls)").all() as Row[]).map((c) => c.name);
  if (!cols.includes("answered_at")) db.exec("ALTER TABLE dm_calls ADD COLUMN answered_at INTEGER");
  if (!cols.includes("result")) db.exec("ALTER TABLE dm_calls ADD COLUMN result TEXT");
  if (!cols.includes("hidden_a")) db.exec("ALTER TABLE dm_calls ADD COLUMN hidden_a INTEGER NOT NULL DEFAULT 0; ALTER TABLE dm_calls ADD COLUMN hidden_b INTEGER NOT NULL DEFAULT 0");
}

export interface CallsContext {
  db: Database;
  route: (method: string, path: string, auth: boolean, fn: (c: any) => Promise<Response> | Response) => void;
  json: (data: unknown, status?: number) => Response;
  body: (req: Request) => Promise<Row>;
  HttpError: new (status: number, message: string) => Error;
  push: (userId: number, payload: unknown) => void;
  sendPush: (userId: number, notif: { title: string; body?: string; url?: string; tag?: string }) => void;
  online: (userId: number) => boolean;
  /** Si esta persona quiere avisos de este chat (ni silenciado ni con los avisos de mensajes apagados). */
  wantsPush: (userId: number, from: number) => boolean;
  userById: (id: number) => Row | null;
  userByName: (name: string) => Row | null;
  publicUser: (u: Row, viewer: Row | null) => Row;
  photoUrl: (id: number, username: string) => string | null;
  blockedEither: (a: number, b: number) => boolean;
  gatePending: (me: Row, other: Row) => boolean;
  limit: (key: string) => boolean;
  /** Anota la llamada en la conversación. `seen`: no cuenta como mensaje sin leer. */
  log: (caller: Row, other: Row, msg: string, seen: boolean) => void;
}

export function registerCalls(c: CallsContext) {
  const { db, route, json, HttpError, push } = c;
  createCallsSchema(db);
  // Si el servidor se paró con una llamada a medias, esas dos personas no se quedan «en llamada» para siempre.
  db.exec("UPDATE dm_calls SET status = 'ended', ended_at = COALESCE(answered_at, created_at), result = CASE WHEN status = 'active' THEN 'answered' ELSE 'missed' END WHERE status != 'ended'");
  const pair = (x: number, y: number) => (x < y ? [x, y] : [y, x]);
  const busy = (uid: number) => !!db.query("SELECT 1 FROM dm_calls WHERE (a = ? OR b = ?) AND status != 'ended'").get(uid, uid);
  function callOf(id: number, me: Row): Row {
    const call = db.query("SELECT * FROM dm_calls WHERE id = ?").get(id) as Row | null;
    if (!call || (call.a !== me.id && call.b !== me.id)) throw new HttpError(404, "Esa llamada ya no existe");
    return call;
  }
  const otherOf = (call: Row, uid: number) => (call.a === uid ? call.b : call.a) as number;

  /** Da la llamada por terminada y la anota. */
  function finish(call: Row, result: Result) {
    const now = Date.now();
    db.query("UPDATE dm_calls SET status = 'ended', ended_at = ?, result = ? WHERE id = ?").run(now, result, call.id);
    const caller = c.userById(call.caller);
    const other = c.userById(otherOf(call, call.caller));
    if (!caller || !other || c.blockedEither(caller.id, other.id)) return;
    const secs = result === "answered" && call.answered_at ? Math.max(1, Math.round((now - call.answered_at) / 1000)) : 0;
    c.log(caller, other, `:call:${call.video ? "video" : "voice"}:${result}:${secs}:`, result !== "missed");
    if (result === "missed" && !c.online(other.id) && c.wantsPush(other.id, caller.id)) c.sendPush(other.id, { title: `${call.video ? "Videollamada" : "Llamada"} perdida de ${caller.name}`, body: "Toca para abrir el chat", url: `#/chat/${caller.username}`, tag: `call-${caller.id}` });
  }

  const ring = (call: Row, caller: Row, to: number) => push(to, { t: "call", event: "ring", callId: call.id, from: caller.username, name: caller.name, photo: c.photoUrl(caller.id, caller.username), video: call.video === 1 });

  /** Iniciar una llamada: solo si ninguna de las dos personas tiene ya otra sonando o activa. */
  route("POST", "/api/chats/:username/call", true, async ({ req, me, params }) => {
    if (!c.limit(String(me.id))) throw new HttpError(429, "Has llamado muchas veces seguidas, espera un poco");
    const other = c.userByName(decodeURIComponent(params[0]));
    if (!other) throw new HttpError(404, "No encontramos a esa persona");
    if (other.id === me.id) throw new HttpError(400, "No puedes llamarte a ti misma");
    if (c.blockedEither(me.id, other.id)) throw new HttpError(403, "No podéis llamaros");
    if (c.gatePending(me, other)) throw new HttpError(403, `${other.name} tiene que aceptar tu solicitud antes de que puedas llamar`);
    if (busy(me.id)) throw new HttpError(409, "Ya tienes una llamada en curso");
    if (busy(other.id)) throw new HttpError(409, `${other.name} ya está en otra llamada`);
    const video = (await c.body(req)).video === true ? 1 : 0;
    const [a, b] = pair(me.id, other.id);
    const id = Number(db.query("INSERT INTO dm_calls (a, b, caller, video, status, created_at) VALUES (?, ?, ?, ?, 'ringing', ?)").run(a, b, me.id, video, Date.now()).lastInsertRowid);
    ring({ id, video }, me, other.id);
    // Con la app cerrada, el aviso del teléfono: al tocarlo se abre y la llamada sigue sonando (ver `connected`).
    if (!c.online(other.id) && c.wantsPush(other.id, me.id)) c.sendPush(other.id, { title: `${me.name} te está llamando`, body: video ? "Videollamada. Toca para contestar" : "Llamada de voz. Toca para contestar", url: `#/chat/${me.username}`, tag: `call-${me.id}` });
    return json({ callId: id, status: "ringing" }, 201);
  });

  /** Quien recibe la llamada la acepta: a partir de aquí, quien llamó manda la oferta WebRTC por «signal». */
  route("POST", "/api/chats/:username/call/:id/accept", true, ({ params, me }) => {
    const call = callOf(Number(params[1]), me);
    if (call.status !== "ringing") throw new HttpError(409, "Esa llamada ya no está sonando");
    if (call.caller === me.id) throw new HttpError(403, "No puedes aceptar tu propia llamada");
    db.query("UPDATE dm_calls SET status = 'active', answered_at = ? WHERE id = ?").run(Date.now(), call.id);
    push(otherOf(call, me.id), { t: "call", event: "accept", callId: call.id });
    return json({ ok: true });
  });

  /** Rechazar una llamada que suena, cancelarla quien llamó o dejar que se agote el tiempo (`timeout`). */
  route("POST", "/api/chats/:username/call/:id/decline", true, async ({ req, params, me }) => {
    const call = callOf(Number(params[1]), me);
    if (call.status !== "ringing") throw new HttpError(409, "Esa llamada ya no está sonando");
    const timeout = Number(req.headers.get("content-length") ?? 0) > 0 && (await c.body(req)).timeout === true;
    const canceled = call.caller === me.id;
    push(otherOf(call, me.id), { t: "call", event: "end", callId: call.id, reason: canceled ? "canceled" : timeout ? "missed" : "declined" });
    finish(call, canceled || timeout ? "missed" : "declined");
    return json({ ok: true });
  });

  /** Colgar una llamada ya activa (cualquiera de las dos puede hacerlo). */
  route("POST", "/api/chats/:username/call/:id/hangup", true, ({ params, me }) => {
    const call = callOf(Number(params[1]), me);
    if (call.status === "ended") return json({ ok: true });
    push(otherOf(call, me.id), { t: "call", event: "end", callId: call.id, reason: "hangup" });
    finish(call, call.status === "active" ? "answered" : "missed");
    return json({ ok: true });
  });

  /** Relé de señalización WebRTC (oferta, respuesta y candidatos ICE) entre las dos personas. */
  route("POST", "/api/chats/:username/call/:id/signal", true, async ({ req, params, me }) => {
    const call = callOf(Number(params[1]), me);
    if (call.status === "ended") throw new HttpError(404, "Esa llamada ya terminó");
    push(otherOf(call, me.id), { t: "callsignal", callId: call.id, from: me.id, data: (await c.body(req)).data });
    return json({ ok: true });
  });

  /** Mis llamadas, de la más reciente a la más antigua. */
  route("GET", "/api/calls", true, ({ me }) => {
    const rows = db.query("SELECT * FROM dm_calls WHERE ((a = ?1 AND hidden_a = 0) OR (b = ?1 AND hidden_b = 0)) AND status = 'ended' AND result IS NOT NULL ORDER BY id DESC LIMIT 100").all(me.id) as Row[];
    return json({ calls: rows.flatMap((r) => {
      const other = c.userById(otherOf(r, me.id));
      if (!other || c.blockedEither(me.id, other.id)) return [];
      return [{ id: r.id, user: c.publicUser(other, me), mine: r.caller === me.id, video: r.video === 1, result: r.result, secs: r.answered_at && r.ended_at ? Math.max(1, Math.round((r.ended_at - r.answered_at) / 1000)) : 0, at: r.created_at }];
    }) });
  });
  /** Borrar mi historial: la otra persona conserva el suyo. */
  route("DELETE", "/api/calls", true, ({ me }) => {
    db.query("UPDATE dm_calls SET hidden_a = 1 WHERE a = ? AND status = 'ended'").run(me.id);
    db.query("UPDATE dm_calls SET hidden_b = 1 WHERE b = ? AND status = 'ended'").run(me.id);
    return json({ ok: true });
  });

  return {
    /** Termina cualquier llamada de esta persona (se desconectó del todo o borró la cuenta) y avisa al otro lado. */
    endAll(uid: number) {
      for (const call of db.query("SELECT * FROM dm_calls WHERE (a = ? OR b = ?) AND status != 'ended'").all(uid, uid) as Row[]) {
        // A quien le está sonando se le puede ir la conexión un momento: la llamada sigue sonando hasta que se agote.
        if (call.status === "ringing" && call.caller !== uid) continue;
        push(otherOf(call, uid), { t: "call", event: "end", callId: call.id, reason: "disconnected" });
        finish(call, call.status === "active" ? "answered" : "missed");
      }
    },
    /** Al abrir la app con una llamada esperando (por ejemplo, desde el aviso del teléfono), suena. */
    connected(uid: number) {
      const call = db.query("SELECT * FROM dm_calls WHERE (a = ?1 OR b = ?1) AND caller != ?1 AND status = 'ringing' AND created_at > ?2").get(uid, Date.now() - 45_000) as Row | null;
      const caller = call && c.userById(call.caller);
      if (call && caller) ring(call, caller, uid);
    },
    sweep() {
      for (const call of db.query("SELECT * FROM dm_calls WHERE status = 'ringing' AND created_at < ?").all(Date.now() - RING_MS) as Row[]) {
        for (const uid of [call.a, call.b]) push(uid, { t: "call", event: "end", callId: call.id, reason: "missed" });
        finish(call, "missed");
      }
    },
  };
}
