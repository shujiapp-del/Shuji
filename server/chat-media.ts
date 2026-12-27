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
  const file = FILE_RE.exec(m.body as string);
  if (file) return foldText(file[3]).includes(q) ? [m] : [];
  const img = IMG_RE.exec(m.body as string);
  if (!img) return [m];
  return img[4] && foldText(img[4]).includes(q) ? [{ ...m, body: img[4] }] : [];
}

export const IMG_RE = /^:(?:img|vid\d{1,4}):([a-z0-9]{16}):(\d{1,5}):(\d{1,5}):(?: ([\s\S]+))?$/;
/** Una ubicación en un mensaje: «:loc:lat,lon:» y, si se quiso, el nombre del sitio. */
export const PLACE_RE = /^:loc:(-?\d{1,2}\.\d{1,5}),(-?\d{1,3}\.\d{1,5}):(?: (.{1,60}))?$/u;
/** Un documento: «:file:código:bytes: nombre». */
export const FILE_RE = /^:file:([a-z0-9]{16}):(\d{1,9}): (.+)$/;
/** Una foto (0) o un vídeo (sus segundos) que se puede abrir una sola vez: «:once:código:segundos:». */
export const ONCE_RE = /^:once:([a-z0-9]{16}):(\d{1,4}):$/;
const ONCE_DAYS = 14; // si nadie la abre, caduca
const ONCE_RETRY_MS = 120_000; // para repetir una descarga que se cortó, hasta que la app confirma que se vio
export const FILE_MAX_BYTES = 20 * 1024 * 1024;
const FILE_DAY_BYTES = 200 * 1024 * 1024; // por persona cada 24 h, para que nadie llene el disco
/** Lo que se ejecuta al abrirlo no viaja por el chat, como en el correo. */
const RUNS_RE = /\.(exe|msi|msix|bat|cmd|com|scr|pif|cpl|ps1|vbs|vbe|js|jse|wsf|wsh|hta|lnk|reg|jar|apk|xapk|ipa|app|dmg|pkg|deb|rpm|sh|command|html?|xhtml|svg)$/i;
/** Texto donde se puede buscar un mensaje: lo escrito, el pie de una foto o el nombre de un documento. */
export const searchable = (col = "body") => `(${col} NOT LIKE ':%' OR ${col} LIKE ':img:%: %' OR ${col} LIKE ':vid%: %' OR ${col} LIKE ':file:%')`;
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
  db.exec(`CREATE TABLE IF NOT EXISTS chat_files (
    token TEXT PRIMARY KEY,
    sender INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    a INTEGER NOT NULL DEFAULT 0,
    b INTEGER NOT NULL DEFAULT 0,
    group_id INTEGER,
    name TEXT NOT NULL,
    size INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS chat_files_sender ON chat_files(sender, created_at);`);
  if (!(db.query("PRAGMA table_info(chat_images)").all() as Row[]).some((r) => r.name === "video_file")) db.exec("ALTER TABLE chat_images ADD COLUMN video_file TEXT; ALTER TABLE chat_images ADD COLUMN video_mime TEXT;");
  if (!(db.query("PRAGMA table_info(chat_images)").all() as Row[]).some((r) => r.name === "once")) db.exec("ALTER TABLE chat_images ADD COLUMN once INTEGER NOT NULL DEFAULT 0;");
  // Quién ha abierto cada foto de ver una vez. Se queda aunque la foto ya no exista: así se sabe que se abrió.
  db.exec(`CREATE TABLE IF NOT EXISTS chat_once_views (
    token TEXT NOT NULL,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    opened_at INTEGER NOT NULL,
    seen_at INTEGER,
    PRIMARY KEY (token, user_id)
  );`);
  // Si la fila de un mensaje desaparece (cuenta, grupo o hilo borrados), se va con ella su foto o su audio.
  for (const table of ["messages", "group_messages"]) {
    db.exec(`DROP TRIGGER IF EXISTS ${table}_media_gone`);
    db.exec(`CREATE TRIGGER ${table}_media_gone AFTER DELETE ON ${table} WHEN OLD.body LIKE ':img:%' OR OLD.body LIKE ':vid%:%' OR OLD.body LIKE ':voice:%' OR OLD.body LIKE ':file:%' OR OLD.body LIKE ':once:%' BEGIN
      DELETE FROM chat_once_views WHERE token = substr(OLD.body, 7, 16) AND OLD.body LIKE ':once:%';
      DELETE FROM chat_images WHERE token = substr(OLD.body, instr(substr(OLD.body, 2), ':') + 2, 16);
      DELETE FROM voice_notes WHERE token = substr(OLD.body, instr(substr(OLD.body, 2), ':') + 2, 16);
      DELETE FROM chat_files WHERE token = substr(OLD.body, instr(substr(OLD.body, 2), ':') + 2, 16);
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
    const once = req.headers.get("x-once") === "1";
    if (clip && kind) {
      saveVideo(token, clip, kind);
      shrinkLater(token, kind.ext);
      tag = `vid${Math.min(9999, Math.max(1, Math.round(Number(req.headers.get("x-video-secs"))) || 1))}`;
    }
    if (once) {
      db.query("UPDATE chat_images SET once = 1 WHERE token = ?").run(token);
      return `:once:${token}:${tag === "img" ? 0 : tag.slice(3)}:`;
    }
    return `:${tag}:${token}:${info.w}:${info.h}:${caption ? ` ${caption}` : ""}`;
  }

  /** Guarda el documento que llega en la petición y devuelve el cuerpo del mensaje. */
  async function storeFile(req: Request, me: Row, target: MediaTarget): Promise<string> {
    if (!c.limiter(String(me.id))) throw new HttpError(429, "Has mandado muchos archivos seguidos, espera un poco");
    let name = "";
    try { name = decodeURIComponent(req.headers.get("x-file-name") ?? ""); } catch { /* cabecera mal codificada */ }
    // Solo el nombre (sin carpetas), sin saltos de línea ni marcas invisibles que disfracen la extensión.
    name = name.replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ").replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, "").split(/[\\/]/).pop()!.trim();
    if (name.length > 120) { const ext = /\.[^.]{1,10}$/.exec(name)?.[0] ?? ""; name = name.slice(0, 120 - ext.length) + ext; }
    if (!name || /^\.+$/.test(name)) throw new HttpError(400, "El archivo no tiene nombre");
    if (RUNS_RE.test(name.replace(/[. ]+$/, ""))) throw new HttpError(415, "Por seguridad, no se pueden mandar programas ni páginas web");
    const tooBig = () => new HttpError(413, `El archivo pesa demasiado (máximo ${FILE_MAX_BYTES / 1024 / 1024} MB)`);
    if (Number(req.headers.get("content-length") ?? 0) > FILE_MAX_BYTES) throw tooBig();
    const bytes = new Uint8Array(await req.arrayBuffer());
    if (!bytes.length) throw new HttpError(400, "El archivo está vacío");
    if (bytes.length > FILE_MAX_BYTES) throw tooBig();
    const day = (db.query("SELECT COALESCE(SUM(size), 0) n FROM chat_files WHERE sender = ? AND created_at > ?").get(me.id, Date.now() - 86_400_000) as Row).n as number;
    if (day + bytes.length > FILE_DAY_BYTES) throw new HttpError(429, "Has llegado al límite de archivos de hoy");
    const token = c.newToken();
    mkdirSync(c.dir(), { recursive: true });
    writeFileSync(join(c.dir(), `doc-${token}`), bytes);
    db.query("INSERT INTO chat_files (token, a, b, group_id, sender, name, size, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(token, ...spread(target), me.id, name, bytes.length, Date.now());
    return `:file:${token}:${bytes.length}: ${name}`;
  }
  /** Siempre como descarga y sin decir de qué tipo es: un documento ajeno nunca se abre dentro de la app. */
  function serveFile(token: string, me: Row): Response {
    const r = /^[a-z0-9]{16}$/.test(token) ? (db.query("SELECT a, b, group_id, name FROM chat_files WHERE token = ?").get(token) as Row | null) : null;
    const path = join(c.dir(), `doc-${token}`);
    if (!r || !sees(r, me.id) || !existsSync(path)) throw new HttpError(404, "Ese archivo ya no está disponible");
    const name = encodeURIComponent(r.name as string).replace(/['()*]/g, (x) => `%${x.charCodeAt(0).toString(16).toUpperCase()}`);
    return new Response(Bun.file(path), { headers: { "Content-Type": "application/octet-stream", "Content-Disposition": `attachment; filename*=UTF-8''${name}`, "Content-Security-Policy": "sandbox; default-src 'none'", "Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff" } });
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
    for (const r of db.query("SELECT token FROM chat_images WHERE once = 1 AND created_at < ?").all(Date.now() - ONCE_DAYS * 86_400_000) as Row[]) dropImage(r.token as string);
    if (!existsSync(c.dir())) return;
    for (const f of readdirSync(c.dir())) {
      const doc = /^doc-([a-z0-9]{16})$/.exec(f);
      if (doc && !db.query("SELECT 1 FROM chat_files WHERE token = ?").get(doc[1])) removeFile(f);
      const m = /^chat-([a-z0-9]{16})(?:-m)?\.\w+$/.exec(f);
      if (m && !db.query("SELECT 1 FROM chat_images WHERE video_file = ?").get(f)) removeFile(f);
    }
  }

  /** Reenviar una foto o una nota de voz: se copia para la conversación nueva, porque la original solo la ve
   *  quien estaba en la primera. Si quien reenvía no podía verla, no hay copia. */
  function rehome(body: string, me: Row, target: MediaTarget): string {
    if (ONCE_RE.test(body)) throw new HttpError(400, "Lo que se ve una sola vez no se puede reenviar");
    const img = IMG_RE.exec(body);
    const voice = VOICE_RE.exec(body);
    const doc = FILE_RE.exec(body);
    if (!img && !voice && !doc) return body;
    const table = img ? "chat_images" : voice ? "voice_notes" : "chat_files";
    const old = (img ?? voice ?? doc)![1];
    if (!sees(db.query(`SELECT a, b, group_id FROM ${table} WHERE token = ?`).get(old) as Row | null, me.id)) throw new HttpError(404, "Ese archivo ya no está disponible");
    const token = c.newToken();
    const cols = img ? "mime, data" : voice ? "mime, data, duration_ms" : "name, size";
    if (doc) {
      if (!existsSync(join(c.dir(), `doc-${old}`))) throw new HttpError(404, "Ese archivo ya no está disponible");
      copyFileSync(join(c.dir(), `doc-${old}`), join(c.dir(), `doc-${token}`));
    }
    db.query(`INSERT INTO ${table} (token, a, b, group_id, sender, created_at, ${cols}) SELECT ?, ?, ?, ?, ?, ?, ${cols} FROM ${table} WHERE token = ?`).run(token, ...spread(target), me.id, Date.now(), old);
    const src = img && (db.query("SELECT video_file, video_mime FROM chat_images WHERE token = ?").get(old) as Row);
    if (src && src.video_file) {
      const file = (src.video_file as string).replace(old, token);
      copyFileSync(join(c.dir(), src.video_file), join(c.dir(), file));
      db.query("UPDATE chat_images SET video_file = ?, video_mime = ? WHERE token = ?").run(file, src.video_mime, token);
    }
    if (doc) { // el nombre y el tamaño, de lo guardado y no de lo que diga quien reenvía
      const r = db.query("SELECT name, size FROM chat_files WHERE token = ?").get(token) as Row;
      return `:file:${token}:${r.size}: ${r.name}`;
    }
    return body.replace(old, token);
  }

  // ---------- ver una vez ----------
  const onceSeen = (v: Row | null) => !!v && (v.seen_at != null || (v.opened_at as number) < Date.now() - ONCE_RETRY_MS);
  /** Cómo está para quien mira: si la mandaste tú, si alguien la ha abierto; si la recibes, si ya la abriste o caducó. */
  function onceView(body: string, viewer: number, sender: number): { opened: boolean; gone?: true } | null {
    const token = ONCE_RE.exec(body)?.[1];
    if (!token) return null;
    if (viewer === sender) return { opened: (db.query("SELECT COUNT(*) n FROM chat_once_views WHERE token = ?").get(token) as Row).n > 0 };
    if (onceSeen(db.query("SELECT * FROM chat_once_views WHERE token = ? AND user_id = ?").get(token, viewer) as Row | null)) return { opened: true };
    return db.query("SELECT 1 FROM chat_images WHERE token = ?").get(token) ? { opened: false } : { opened: false, gone: true };
  }
  const onceRow = (token: string, me: Row) => {
    const r = /^[a-z0-9]{16}$/.test(token) ? (db.query("SELECT * FROM chat_images WHERE token = ? AND once = 1").get(token) as Row | null) : null;
    if (r && !sees(r, me.id)) throw new HttpError(404, "No encontramos esa foto");
    return r;
  };
  /** Abrirla: devuelve la foto o el vídeo, una sola vez por persona. */
  function openOnce(token: string, me: Row): Response {
    const r = onceRow(token, me);
    const before = db.query("SELECT * FROM chat_once_views WHERE token = ? AND user_id = ?").get(token, me.id) as Row | null;
    if (onceSeen(before)) throw new HttpError(410, "Ya la abriste: solo se podía ver una vez");
    if (!r) throw new HttpError(404, "Ya no está disponible");
    if (r.sender === me.id) throw new HttpError(403, "Solo puede abrirla quien la recibe");
    const path = r.video_file ? join(c.dir(), r.video_file) : "";
    if (path && !existsSync(path)) throw new HttpError(404, "Ya no está disponible");
    if (!before) db.query("INSERT INTO chat_once_views (token, user_id, opened_at) VALUES (?, ?, ?)").run(token, me.id, Date.now());
    return new Response(path ? Bun.file(path) : (r.data as Uint8Array), { headers: { "Content-Type": path ? r.video_mime : r.mime, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
  }
  /** La app confirma que se vio: ya no se puede repetir y, si no queda nadie por verla, se borra. Devuelve quién la mandó. */
  function sawOnce(token: string, me: Row): number | null {
    const r = onceRow(token, me);
    db.query("UPDATE chat_once_views SET seen_at = COALESCE(seen_at, ?) WHERE token = ? AND user_id = ?").run(Date.now(), token, me.id);
    if (!r) return null;
    const people = r.group_id != null ? (db.query("SELECT COUNT(*) n FROM group_members WHERE group_id = ? AND user_id != ?").get(r.group_id, r.sender) as Row).n : 1;
    const saw = (db.query("SELECT COUNT(*) n FROM chat_once_views WHERE token = ? AND seen_at IS NOT NULL").get(token) as Row).n;
    if (saw >= people) dropImage(token);
    return r.sender as number;
  }
  const dropImage = (token: string) => removeFile((db.query("DELETE FROM chat_images WHERE token = ? RETURNING video_file").get(token) as Row | null)?.video_file);

  /** Al borrar un mensaje para todos se borra también su foto o su audio. */
  function drop(body: string) {
    const once = ONCE_RE.exec(body);
    if (once) dropImage(once[1]);
    const img = IMG_RE.exec(body);
    const voice = VOICE_RE.exec(body);
    if (img) dropImage(img[1]);
    if (voice) db.query("DELETE FROM voice_notes WHERE token = ?").run(voice[1]);
    const doc = FILE_RE.exec(body);
    if (doc && db.query("DELETE FROM chat_files WHERE token = ?").run(doc[1]).changes) removeFile(`doc-${doc[1]}`);
  }

  function serve(token: string, me: Row): Response {
    const r = /^[a-z0-9]{16}$/.test(token) ? (db.query("SELECT * FROM chat_images WHERE token = ?").get(token) as Row | null) : null;
    if (!sees(r, me.id) || r!.once) throw new HttpError(404, "No encontramos esa foto");
    return new Response(r!.data as Uint8Array, { headers: { "Content-Type": r!.mime, "Cache-Control": "private, max-age=604800, immutable", "X-Content-Type-Options": "nosniff" } });
  }

  function serveVideo(token: string, me: Row, req: Request): Response {
    const r = /^[a-z0-9]{16}$/.test(token) ? (db.query("SELECT a, b, group_id, once, video_file, video_mime FROM chat_images WHERE token = ?").get(token) as Row | null) : null;
    const path = r?.video_file ? join(c.dir(), r.video_file) : "";
    if (!sees(r, me.id) || r!.once || !path || !existsSync(path)) throw new HttpError(404, "No encontramos ese vídeo");
    return videoFileResponse(req, path, { "Content-Type": r!.video_mime, "Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff" });
  }

  return { store, storeFile, serveFile, rehome, drop, serve, serveVideo, onceView, openOnce, sawOnce, sweep };
}
export type ChatMedia = ReturnType<typeof createChatMedia>;
