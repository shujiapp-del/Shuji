import type { Database } from "bun:sqlite";
import { foldText } from "./fold";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { VIDEO_MAX_BYTES, compressVideo, videoFileResponse, videoKind } from "./posts";

type Row = Record<string, any>;
/** Una foto o un vídeo dentro del cuerpo de un mensaje: «:img:código:ancho:alto: pie opcional» y, si es un vídeo,
 *  «:vidSEGUNDOS:código:…». El código es el mismo para la portada del vídeo y para el vídeo. */
/** Al buscar `q` (ya sin acentos): de una foto o un vídeo solo cuenta su pie, nunca su código. */
export function searchHit<T extends Record<string, unknown>>(m: T, q: string): T[] {
  const img = IMG_RE.exec(m.body as string);
  if (!img) return [m];
  return img[4] && foldText(img[4]).includes(q) ? [{ ...m, body: img[4] }] : [];
}

export const IMG_RE = /^:(?:img|vid\d{1,4}):([a-z0-9]{16}):(\d{1,5}):(\d{1,5}):(?: ([\s\S]+))?$/;
const VOICE_RE = /^:voice:([a-z0-9]{16}):(\d{1,6}):$/;
const MAX_BYTES = 2 * 1024 * 1024; // el cliente la reduce antes a unos 300-500 KB
const CAPTION_MAX = 1000;

/** A quién se le manda: a las dos personas de un chat o a un grupo. */
export type MediaTarget = { a: number; b: number } | { groupId: number };

export function createChatMediaSchema(db: Database) {
  db.exec(`CREATE TABLE IF NOT EXISTS chat_images (
    token TEXT PRIMARY KEY,
    sender INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    a INTEGER NOT NULL DEFAULT 0,
    b INTEGER NOT NULL DEFAULT 0,
    group_id INTEGER,
    mime TEXT NOT NULL,
    data BLOB NOT NULL,
    created_at INTEGER NOT NULL,
    video_file TEXT, -- si es un vídeo, su archivo; «data» es entonces la portada
    video_mime TEXT
  );`);
  if (!(db.query("PRAGMA table_info(chat_images)").all() as Row[]).some((r) => r.name === "video_file")) db.exec("ALTER TABLE chat_images ADD COLUMN video_file TEXT; ALTER TABLE chat_images ADD COLUMN video_mime TEXT;");
  // Si la fila de un mensaje desaparece (cuenta, grupo o hilo borrados), se va con ella su foto o su audio.
  for (const table of ["messages", "group_messages"]) {
    db.exec(`DROP TRIGGER IF EXISTS ${table}_media_gone`);
    db.exec(`CREATE TRIGGER ${table}_media_gone AFTER DELETE ON ${table} WHEN OLD.body LIKE ':img:%' OR OLD.body LIKE ':vid%:%' OR OLD.body LIKE ':voice:%' BEGIN
      DELETE FROM chat_images WHERE token = substr(OLD.body, instr(substr(OLD.body, 2), ':') + 2, 16);
      DELETE FROM voice_notes WHERE token = substr(OLD.body, instr(substr(OLD.body, 2), ':') + 2, 16);
    END`);
  }
}

export interface ChatMediaContext {
  db: Database;
  HttpError: new (status: number, message: string) => Error;
  text: (v: unknown, max: number) => string;
  imageInfo: (b: Uint8Array) => { mime: string; w: number; h: number } | null;
  newToken: () => string;
  limiter: (key: string) => boolean;
  isMember: (groupId: number, userId: number) => boolean;
  /** Carpeta de los vídeos (se conoce un poco después de crear esto). */
  dir: () => string;
}

export function createChatMedia(c: ChatMediaContext) {
  const { db, HttpError } = c;
  const sees = (r: Row | null, uid: number) => !!r && (r.group_id != null ? c.isMember(r.group_id, uid) : r.a === uid || r.b === uid);
  const spread = (t: MediaTarget) => ("groupId" in t ? [0, 0, t.groupId] : [t.a, t.b, null]) as [number, number, number | null];

  /** Guarda la foto que llega en la petición y devuelve el cuerpo del mensaje. */
  async function store(req: Request, me: Row, target: MediaTarget): Promise<string> {
    if (!c.limiter(String(me.id))) throw new HttpError(429, "Has mandado muchas fotos seguidas, espera un poco");
    const poster = Math.floor(Number(req.headers.get("x-poster-bytes"))) || 0; // con portada delante, es un vídeo
    const max = poster > 0 ? VIDEO_MAX_BYTES + MAX_BYTES : MAX_BYTES;
    const tooBig = () => new HttpError(413, poster > 0 ? `El vídeo pesa demasiado (máximo ${VIDEO_MAX_BYTES / 1024 / 1024} MB)` : `La foto pesa demasiado (máximo ${MAX_BYTES / 1024 / 1024} MB)`);
    if (Number(req.headers.get("content-length") ?? 0) > max) throw tooBig();
    const all = new Uint8Array(await req.arrayBuffer());
    if (all.length > max || poster > MAX_BYTES || all.length - poster > VIDEO_MAX_BYTES) throw tooBig();
    const bytes = poster > 0 ? all.slice(0, poster) : all;
    const clip = poster > 0 ? all.slice(poster) : null;
    const kind = clip && videoKind(clip);
    if (clip && !kind) throw new HttpError(415, "Eso no es un vídeo válido (MP4, MOV o WebM)");
    const info = c.imageInfo(bytes); // por sus bytes, no por lo que diga la cabecera
    if (!info || !info.w || !info.h) throw new HttpError(415, "Debe ser una imagen PNG, JPG o WebP");
    let caption = "";
    try { caption = c.text(decodeURIComponent(req.headers.get("x-caption") ?? ""), CAPTION_MAX); } catch { /* cabecera mal codificada: sin pie */ }
    const token = c.newToken();
    db.query("INSERT INTO chat_images (token, a, b, group_id, sender, mime, data, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(token, ...spread(target), me.id, info.mime, bytes, Date.now());
    let tag = "img";
    if (clip && kind) {
      saveVideo(token, clip, kind);
      shrinkLater(token, kind.ext);
      tag = `vid${Math.min(9999, Math.max(1, Math.round(Number(req.headers.get("x-video-secs"))) || 1))}`;
    }
    return `:${tag}:${token}:${info.w}:${info.h}:${caption ? ` ${caption}` : ""}`;
  }

  const removeFile = (file: string | null | undefined) => { if (file) try { unlinkSync(join(c.dir(), file)); } catch { /* ya no estaba */ } };
  function saveVideo(token: string, bytes: Uint8Array, kind: { mime: string; ext: string }, suffix = "") {
    mkdirSync(c.dir(), { recursive: true });
    const file = `chat-${token}${suffix}.${kind.ext}`;
    writeFileSync(join(c.dir(), file), bytes);
    db.query("UPDATE chat_images SET video_file = ?, video_mime = ? WHERE token = ?").run(file, kind.mime, token);
  }
  /** El mensaje sale al momento; el vídeo se convierte después a un MP4 más ligero, que se ve en cualquier aparato. */
  let queue: Promise<unknown> = Promise.resolve(); // de uno en uno: convertir gasta mucho procesador
  function shrinkLater(token: string, ext: string) {
    const current = () => (db.query("SELECT video_file FROM chat_images WHERE token = ?").get(token) as Row | null)?.video_file as string | undefined;
    queue = queue.then(async () => {
      const file = current();
      if (!file) return; // el mensaje ya se borró
      const out = await compressVideo(new Uint8Array(readFileSync(join(c.dir(), file))), ext);
      if (!out || current() !== file) return; // no hizo falta, o se borró mientras tanto
      saveVideo(token, out.bytes, out, "-m");
      removeFile(file);
    }).catch(() => {});
  }
  /** Archivos de mensajes que ya no existen (cuentas o grupos borrados). */
  function sweep() {
    if (!existsSync(c.dir())) return;
    for (const f of readdirSync(c.dir())) {
      const m = /^chat-([a-z0-9]{16})(?:-m)?\.\w+$/.exec(f);
      if (m && !db.query("SELECT 1 FROM chat_images WHERE video_file = ?").get(f)) removeFile(f);
    }
  }

  /** Reenviar una foto o una nota de voz: se copia para la conversación nueva, porque la original solo la ve
   *  quien estaba en la primera. Si quien reenvía no podía verla, no hay copia. */
  function rehome(body: string, me: Row, target: MediaTarget): string {
    const img = IMG_RE.exec(body);
    const voice = VOICE_RE.exec(body);
    if (!img && !voice) return body;
    const table = img ? "chat_images" : "voice_notes";
    const old = (img ?? voice)![1];
    if (!sees(db.query(`SELECT a, b, group_id FROM ${table} WHERE token = ?`).get(old) as Row | null, me.id)) throw new HttpError(404, "Ese archivo ya no está disponible");
    const token = c.newToken();
    const cols = img ? "mime, data" : "mime, data, duration_ms";
    db.query(`INSERT INTO ${table} (token, a, b, group_id, sender, created_at, ${cols}) SELECT ?, ?, ?, ?, ?, ?, ${cols} FROM ${table} WHERE token = ?`).run(token, ...spread(target), me.id, Date.now(), old);
    const src = img && (db.query("SELECT video_file, video_mime FROM chat_images WHERE token = ?").get(old) as Row);
    if (src && src.video_file) {
      const file = (src.video_file as string).replace(old, token);
      copyFileSync(join(c.dir(), src.video_file), join(c.dir(), file));
      db.query("UPDATE chat_images SET video_file = ?, video_mime = ? WHERE token = ?").run(file, src.video_mime, token);
    }
    return body.replace(old, token);
  }

  /** Al borrar un mensaje para todos se borra también su foto o su audio. */
  function drop(body: string) {
    const img = IMG_RE.exec(body);
    const voice = VOICE_RE.exec(body);
    if (img) removeFile((db.query("DELETE FROM chat_images WHERE token = ? RETURNING video_file").get(img[1]) as Row | null)?.video_file);
    if (voice) db.query("DELETE FROM voice_notes WHERE token = ?").run(voice[1]);
  }

  function serve(token: string, me: Row): Response {
    const r = /^[a-z0-9]{16}$/.test(token) ? (db.query("SELECT * FROM chat_images WHERE token = ?").get(token) as Row | null) : null;
    if (!sees(r, me.id)) throw new HttpError(404, "No encontramos esa foto");
    return new Response(r!.data as Uint8Array, { headers: { "Content-Type": r!.mime, "Cache-Control": "private, max-age=604800, immutable", "X-Content-Type-Options": "nosniff" } });
  }

  function serveVideo(token: string, me: Row, req: Request): Response {
    const r = /^[a-z0-9]{16}$/.test(token) ? (db.query("SELECT a, b, group_id, video_file, video_mime FROM chat_images WHERE token = ?").get(token) as Row | null) : null;
    const path = r?.video_file ? join(c.dir(), r.video_file) : "";
    if (!sees(r, me.id) || !path || !existsSync(path)) throw new HttpError(404, "No encontramos ese vídeo");
    return videoFileResponse(req, path, { "Content-Type": r!.video_mime, "Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff" });
  }

  return { store, rehome, drop, serve, serveVideo, sweep };
}
export type ChatMedia = ReturnType<typeof createChatMedia>;
