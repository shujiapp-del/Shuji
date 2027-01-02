// Publicaciones estilo TikTok/Instagram: foto o vídeo corto, "Para ti" y "Siguiendo", seguir, likes,
// comentarios con respuestas, guardar, denunciar y compartir. Respeta bloqueos y la privacidad del perfil.
import { foldSql, foldText } from "./fold";
import { COLLABS_MAX, createCollabs } from "./collabs";
import { createPostPolls } from "./post-polls";
import { nextId } from "./ids";
import type { Database } from "bun:sqlite";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseMentions } from "./stories";
import type { HiddenWordsApi } from "./hidden-words";
import type { QuietApi } from "./quiet";

type Row = Record<string, any>;
const DAY = 86_400_000;
// Umbrales de alcance (también los usa server/admin.ts).
// igual que ya pasa con DAY) — insignia automática de alcance por número de seguidores.
export const REACH_TIERS = [100, 1_000, 10_000];
// "only_me" (Solo yo) es audiencia válida desde la edición/publicación nivel Instagram (dic-2026):
// una publicación que solo ve quien la hizo, como un borrador guardado en el feed de nadie más.
export const POST_AUDIENCES = ["everyone", "followers", "close", "only_me"];
export const SHARE_RE = /^:post:(\d{1,12}):$/;
const IMAGE_MAX_BYTES = 1_500_000;
// Miniatura JPEG de la cuadrícula: la genera el navegador al publicar (canvas), sin librerías aquí.
const THUMB_MAX_BYTES = 256 * 1024;
const IMAGE_MAX_PX = 4096;
export const VIDEO_MAX_BYTES = 100 * 1024 * 1024; // un minuto grabado con un móvil; luego se convierte y pesa mucho menos
const TEXT_MAX = 280;
const CAPTION_MAX = 300;
const COMMENT_MAX = 300;
const LOCATION_MAX = 80;
const HIDE_AT = 3;
const PAGE = 8;
const MAX_FOLLOWING = 5000;
const MAX_MENTIONS = 5;
const MAX_TAGS = 20;
const MAX_PINNED = 3;
const MAX_POST_IMAGES = 10; // como Instagram: hasta 10 fotos en una misma publicación (carrusel)
const LINK_RE = /(https?:\/\/|www\.)/i;
/** #etiqueta dentro de un pie de foto: letras, números y guion bajo, 2 a 30 caracteres, sin tilde para que
 *  "#música" y "#musica" no se separen en dos etiquetas distintas (se guardan siempre sin tildes). */
const HASHTAG_RE = /(?:^|[^\p{L}\p{N}_])#([\p{L}\p{N}_]{2,30})/gu;
const stripAccents = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "");
export function parseHashtags(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(HASHTAG_RE)) {
    const tag = stripAccents(m[1]).toLowerCase();
    if (!out.includes(tag)) out.push(tag);
  }
  return out;
}

/** La etiqueta tal como la escribió la gente (con tildes y mayúsculas), del texto más reciente que la lleve. */
function hashtagLabel(tag: string, captions: string[]): string {
  for (const text of captions)
    for (const m of text.matchAll(HASHTAG_RE)) if (stripAccents(m[1]).toLowerCase() === tag) return m[1];
  return tag;
}

export interface PostsContext {
  storyState: (ownerId: number, me: Row) => "new" | "seen" | null;
  db: Database;
  route: (method: string, path: string, auth: boolean, fn: (c: any) => Promise<Response> | Response) => void;
  json: (data: unknown, status?: number) => Response;
  body: (req: Request) => Promise<Row>;
  text: (v: unknown, max: number) => string;
  HttpError: new (status: number, message: string) => Error;
  push: (userId: number, payload: unknown) => void;
  notify: (userId: number, type: "follow" | "comment" | "mention" | "react" | "repost" | "tag" | "reachlevel" | "collab" | "collabok" | "pollend", actorId: number, extra?: { postId?: number; commentId?: number; noteText?: string }) => void;
  userById: (id: number) => Row | null;
  userByName: (name: string) => Row | null;
  publicUser: (u: Row, viewer: Row | null) => Row;
  blockedEither: (a: number, b: number) => boolean;
  hasChat: (a: number, b: number) => boolean;
  imageInfo: (b: Uint8Array) => { mime: string; w: number; h: number } | null;
  makeLimiter: (max: number, windowMs: number) => (key: string) => boolean;
  checkSticker: (msg: string, me: Row) => void;
  hiddenWords: HiddenWordsApi;
  quiet: QuietApi;
  /** ¿Puede `me` etiquetar o mencionar a `u`? */
  canTag: (u: Row, me: Row) => boolean;
  checkReactionSticker: (code: string, me: Row) => void;
  mediaDir: string;
  reportReasons: string[];
}

export function createPostsSchema(db: Database) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS follows (
      follower_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      followed_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (follower_id, followed_id)
    );
    CREATE INDEX IF NOT EXISTS idx_follows_followed ON follows (followed_id);
    CREATE TABLE IF NOT EXISTS posts (
      id INTEGER PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind TEXT NOT NULL,
      caption TEXT NOT NULL DEFAULT '',
      audience TEXT NOT NULL DEFAULT 'everyone',
      comments_on INTEGER NOT NULL DEFAULT 1,
      hide_likes INTEGER NOT NULL DEFAULT 0,
      mime TEXT NOT NULL,
      w INTEGER NOT NULL DEFAULT 0,
      h INTEGER NOT NULL DEFAULT 0,
      file TEXT,
      hidden INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_posts_user ON posts (user_id, id);
    CREATE INDEX IF NOT EXISTS idx_posts_recent ON posts (created_at);
    -- Varias fotos por publicación (carrusel, hasta MAX_POST_IMAGES), en orden por "position".
    CREATE TABLE IF NOT EXISTS post_images (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
      position INTEGER NOT NULL DEFAULT 0,
      data BLOB NOT NULL
    );
    CREATE TABLE IF NOT EXISTS post_saves (
      post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      collection_id INTEGER REFERENCES collections(id) ON DELETE SET NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (post_id, user_id)
    );
    -- Carpetas privadas para organizar lo guardado (estilo Pinterest/Instagram). Sin carpeta
    -- (collection_id NULL en post_saves), el guardado va a la lista general "Guardados".
    CREATE TABLE IF NOT EXISTS collections (
      id INTEGER PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_collections_user ON collections (user_id, created_at);
    CREATE TABLE IF NOT EXISTS post_views (
      post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      PRIMARY KEY (post_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS post_reports (
      post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
      reporter_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (post_id, reporter_id)
    );
    CREATE TABLE IF NOT EXISTS comments (
      id INTEGER PRIMARY KEY,
      post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      parent_id INTEGER REFERENCES comments(id) ON DELETE CASCADE,
      body TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_comments_post ON comments (post_id, id);
    CREATE TABLE IF NOT EXISTS comment_likes (
      comment_id INTEGER NOT NULL REFERENCES comments(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      PRIMARY KEY (comment_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS post_reactions (
      post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      sticker TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (post_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS idx_post_reactions_post ON post_reactions (post_id);
    CREATE INDEX IF NOT EXISTS idx_post_views_user ON post_views (user_id, post_id);
    CREATE INDEX IF NOT EXISTS idx_post_saves_user ON post_saves (user_id, created_at);
    CREATE TABLE IF NOT EXISTS post_reposts (
      post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (post_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS idx_post_reposts_user ON post_reposts (user_id, created_at);
    CREATE TABLE IF NOT EXISTS post_not_interested (
      post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (post_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS idx_post_not_interested_user ON post_not_interested (user_id);
    -- @menciones en el pie de foto, para avisar y para que el cliente las pinte como enlaces
    CREATE TABLE IF NOT EXISTS post_mentions (
      post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      PRIMARY KEY (post_id, user_id)
    );
    -- @menciones dentro de un COMENTARIO (distinto de post_mentions, que es solo del pie de foto),
    -- 22-dic: mismo mecanismo (parseMentions + aviso + enlace en el cliente), aplicado a comentarios.
    CREATE TABLE IF NOT EXISTS comment_mentions (
      comment_id INTEGER NOT NULL REFERENCES comments(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      PRIMARY KEY (comment_id, user_id)
    );
    -- #etiquetas en el pie de foto, ya sin tildes y en minúscula, para poder buscar por etiqueta
    CREATE TABLE IF NOT EXISTS post_hashtags (
      post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
      tag TEXT NOT NULL,
      PRIMARY KEY (post_id, tag)
    );
    CREATE INDEX IF NOT EXISTS idx_post_hashtags_tag ON post_hashtags (tag, post_id);
    -- #etiquetas dentro de un COMENTARIO (22-dic, mismo hueco que comment_mentions): el cliente ya
    -- pintaba cualquier #etiqueta de un comentario como enlace (richText, sin depender de esta
    -- tabla), pero no contaba para nada en el servidor — ni en tendencias ni en la página de la
    -- propia etiqueta. Guardada aparte de post_hashtags para no confundir "la publicación trata de
    -- esto" con "alguien mencionó esto comentando".
    CREATE TABLE IF NOT EXISTS comment_hashtags (
      comment_id INTEGER NOT NULL REFERENCES comments(id) ON DELETE CASCADE,
      post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
      tag TEXT NOT NULL,
      PRIMARY KEY (comment_id, tag)
    );
    CREATE INDEX IF NOT EXISTS idx_comment_hashtags_tag ON comment_hashtags (tag, post_id);
    -- Personas etiquetadas en la publicación (distinto de @mencionar en el pie: esto es una lista
    -- aparte de colaboradores/personas que salen en la foto, como "Etiquetar personas" en Instagram).
    CREATE TABLE IF NOT EXISTS post_tags (
      post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      PRIMARY KEY (post_id, user_id)
    );
  `);
  if (!(db.query("PRAGMA table_info(comments)").all() as Row[]).some((r) => r.name === "filtered")) db.exec("ALTER TABLE comments ADD COLUMN filtered INTEGER NOT NULL DEFAULT 0"); // 1: oculto por las palabras de quien publica; 2: decidió mostrarlo
  // Edición desde el perfil nivel Instagram (dic-2026): ubicación, fijar hasta 3 en el perfil,
  // archivar (ocultar del perfil sin borrar) y una marca de "Editado" cuando cambia el contenido.
  const cols = (db.query("PRAGMA table_info(posts)").all() as Row[]).map((c) => c.name);
  if (!cols.includes("location")) db.exec("ALTER TABLE posts ADD COLUMN location TEXT NOT NULL DEFAULT ''");
  if (!cols.includes("archived")) db.exec("ALTER TABLE posts ADD COLUMN archived INTEGER NOT NULL DEFAULT 0");
  if (!cols.includes("pinned_at")) db.exec("ALTER TABLE posts ADD COLUMN pinned_at INTEGER");
  if (!cols.includes("edited_at")) db.exec("ALTER TABLE posts ADD COLUMN edited_at INTEGER");
  if (!cols.includes("pinned_comment_id")) db.exec("ALTER TABLE posts ADD COLUMN pinned_comment_id INTEGER REFERENCES comments(id) ON DELETE SET NULL");
  const saveCols = (db.query("PRAGMA table_info(post_saves)").all() as Row[]).map((c) => c.name);
  if (!saveCols.includes("collection_id")) db.exec("ALTER TABLE post_saves ADD COLUMN collection_id INTEGER REFERENCES collections(id) ON DELETE SET NULL");
  // Carrusel de varias fotos por publicación (dic-2026, como Instagram): post_images pasa de una
  // sola fila por publicación (post_id como clave) a varias filas en orden (position 0, 1, 2…).
  // Si la tabla ya existía con la forma antigua, se migra sin perder las fotos ya publicadas.
  const imgCols = (db.query("PRAGMA table_info(post_images)").all() as Row[]).map((c) => c.name);
  if (imgCols.length && !imgCols.includes("position")) {
    db.exec(`
      ALTER TABLE post_images RENAME TO post_images_old;
      CREATE TABLE post_images (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
        position INTEGER NOT NULL DEFAULT 0,
        data BLOB NOT NULL
      );
      INSERT INTO post_images (post_id, position, data) SELECT post_id, 0, data FROM post_images_old;
      DROP TABLE post_images_old;
    `);
  }
  const piCols = (db.query("PRAGMA table_info(post_images)").all() as Row[]).map((c) => c.name);
  // Vídeos: portada elegida y, mientras el servidor no lo haya cortado (o si no tiene ffmpeg), el trozo que hay que enseñar.
  const pcols = (db.query("PRAGMA table_info(posts)").all() as Row[]).map((c) => c.name);
  if (!pcols.includes("quote_id")) db.exec("ALTER TABLE posts ADD COLUMN quote_id INTEGER"); // la que cita; si se borra, el número se queda y se ve «ya no está»
  if (!pcols.includes("cover_v")) db.exec("ALTER TABLE posts ADD COLUMN cover_v INTEGER NOT NULL DEFAULT 0; ALTER TABLE posts ADD COLUMN clip TEXT");
  // aparte, para que leer una lista de publicaciones no traiga también las fotos de portada
  db.exec("CREATE TABLE IF NOT EXISTS post_covers (post_id INTEGER PRIMARY KEY REFERENCES posts(id) ON DELETE CASCADE, data BLOB NOT NULL)");
  if (!piCols.includes("thumb")) db.exec("ALTER TABLE post_images ADD COLUMN thumb BLOB");
  // thumb_v: marca de tiempo de la última miniatura o foto de la portada; cambia la URL de la cuadrícula
  // cada vez, para que el navegador no siga mostrando la miniatura vieja tras reeditar.
  if (!piCols.includes("thumb_v")) db.exec("ALTER TABLE post_images ADD COLUMN thumb_v INTEGER NOT NULL DEFAULT 0");
  db.exec("CREATE INDEX IF NOT EXISTS idx_post_images_post ON post_images (post_id, position);");
}

/** ¿Parece un vídeo MP4/MOV o WebM de verdad? (no basta con lo que diga la cabecera) */
export function videoKind(b: Uint8Array): { mime: string; ext: string } | null {
  if (b.length > 12 && String.fromCharCode(b[4], b[5], b[6], b[7]) === "ftyp") {
    const brand = String.fromCharCode(b[8], b[9], b[10], b[11]);
    return brand.startsWith("qt") ? { mime: "video/quicktime", ext: "mov" } : { mime: "video/mp4", ext: "mp4" };
  }
  if (b.length > 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return { mime: "video/webm", ext: "webm" };
  return null;
}

/** Sirve un vídeo guardado en disco admitiendo peticiones por rangos (Range: bytes=…), que es lo que
 *  usan los navegadores para empezar a reproducir antes de bajarlo entero y para saltar a otro punto.
 *  Compartido por las publicaciones, las historias y los fondos de chat. */
/** Compresión real de vídeo (pendiente anotada desde hace tiempo en el proyecto: hoy un vídeo subido se
 *  guardaba tal cual llegaba, sin reducir nada de su peso). Se usa en publicaciones, historias en vídeo y
 *  fondos de chat en vídeo — los tres sitios donde se guarda un vídeo de la persona en disco.
 *
 *  Vuelve a codificar con ffmpeg (ya instalado en el servidor) a H.264/AAC dentro de MP4, reduciendo también
 *  la resolución si el lado más largo pasa de 1280px — de sobra para ver bien un vídeo corto en un móvil o en
 *  una publicación, y bastante menos peso que el vídeo original sin tocar (que puede venir sin comprimir del
 *  todo desde la cámara del móvil). Siempre convierte a MP4, pase lo que pase el formato de entrada (MOV,
 *  WebM...), porque es el que se reproduce sin problema en cualquier navegador o sistema.
 *
 *  Si ffmpeg no está instalado, tarda demasiado, o el archivo de entrada no es un vídeo de verdad que se
 *  pueda decodificar (puede pasar con datos corruptos, o con los datos de prueba de las pruebas automáticas,
 *  que solo llevan la cabecera y no un vídeo real), se devuelve null y quien llama se queda con el archivo
 *  original tal cual — nunca se bloquea ni se rompe una publicación por un fallo de compresión. */
export type Video = { bytes: Uint8Array; mime: string; ext: string };
type Squeeze = { limitMs?: number; maxSecs?: number; clip?: Clip | null };
/** El trozo elegido de un vídeo, en milisegundos. */
export type Clip = { from: number; to: number };
export function clipOf(url: URL, maxMs = 0): Clip | null {
  if (!url.searchParams.has("to")) return null;
  const from = Math.round(Number(url.searchParams.get("from") ?? 0));
  const to = Math.round(Number(url.searchParams.get("to")));
  if (!(from >= 0) || !(to - from >= 1000) || to > 6 * 3_600_000) return null;
  return { from, to: maxMs ? Math.min(to, from + maxMs) : to };
}
export async function compressVideo(bytes: Uint8Array, ext: string, opts: Squeeze = {}): Promise<Video | null> {
  let dir: string;
  try { dir = mkdtempSync(join(tmpdir(), "shuji-vid-")); } catch { return null; }
  try {
    const path = join(dir, `in.${ext || "bin"}`);
    writeFileSync(path, bytes);
    return await compressFile(path, ext, opts);
  } catch { return null; } finally { try { rmSync(dir, { recursive: true, force: true }); } catch {} }
}
/** Lo mismo con un vídeo que ya está en disco (así uno grande no se carga entero en memoria). */
async function compressFile(inPath: string, ext: string, { limitMs = 25_000, maxSecs = 0, clip = null }: Squeeze = {}): Promise<Video | null> {
  let dir: string;
  try { dir = mkdtempSync(join(tmpdir(), "shuji-out-")); } catch { return null; }
  const cut = clip ? ["-t", String((clip.to - clip.from) / 1000)] : maxSecs ? ["-t", String(maxSecs)] : [];
  const seek = clip ? ["-ss", String(clip.from / 1000)] : [];
  /** Ejecuta ffmpeg y devuelve lo que sacó, o null si falló, tardó demasiado o no está instalado. */
  const run = async (name: string, args: string[], ms: number): Promise<Uint8Array | null> => {
    const outPath = join(dir, name);
    let proc: ReturnType<typeof Bun.spawn>;
    try { proc = Bun.spawn(["ffmpeg", "-y", ...seek, "-i", inPath, "-map_metadata", "-1", ...cut, ...args, "-movflags", "+faststart", outPath], { stdout: "ignore", stderr: "ignore" }); } catch { return null; }
    const timer = setTimeout(() => proc.kill(), ms);
    await proc.exited;
    clearTimeout(timer);
    return proc.exitCode === 0 && existsSync(outPath) ? new Uint8Array(readFileSync(outPath)) : null;
  };
  try {
    const small = await run("out.mp4", ["-vf", "scale='if(gt(iw,ih),min(1280,iw),-2)':'if(gt(iw,ih),-2,min(1280,ih))':flags=lanczos", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "veryfast", "-crf", "27", "-c:a", "aac", "-b:a", "96k", "-ac", "2"], limitMs);
    if (small?.length && (clip || small.length < statSync(inPath).size)) return { bytes: small, mime: "video/mp4", ext: "mp4" };
    // Ya pesaba poco, o era tan largo que no dio tiempo: se deja igual, pero sin el lugar ni el aparato con que se grabó.
    const clean = ext === "webm" ? null : await run("clean.mp4", ["-c", "copy"], 20_000);
    return clean?.length ? { bytes: clean, mime: "video/mp4", ext: "mp4" } : null;
  } catch {
    return null;
  } finally {
    try { rmSync(dir, { recursive: true, force: true }); } catch {}
  }
}

/** Convierte un vídeo ya guardado y entrega el resultado con `done`. De uno en uno, porque gasta mucho procesador. Quien
 *  llama espera como mucho unos segundos: los cortos quedan listos al momento y los largos siguen solos después. */
let line: Promise<unknown> = Promise.resolve();
export function convertLater(path: string, ext: string, done: (out: Video) => void, maxSecs = 0, clip: Clip | null = null) {
  const job = line.then(async () => {
    if (!existsSync(path)) return; // se borró mientras esperaba
    const out = await compressFile(path, ext, { limitMs: 300_000, maxSecs, clip });
    if (out && existsSync(path)) done(out);
  }).catch(() => {});
  line = job;
  return Promise.race([job, Bun.sleep(8000)]);
}

export function videoFileResponse(req: Request, path: string, headers: Record<string, string>): Response {
  const size = statSync(path).size;
  const f = Bun.file(path);
  const base = { ...headers, "Accept-Ranges": "bytes" };
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get("range") ?? "");
  if (m && (m[1] || m[2])) {
    let start = m[1] ? Number(m[1]) : size - Number(m[2]);
    let end = m[1] && m[2] ? Number(m[2]) : size - 1;
    if (start < 0 || start >= size || end < start) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
    end = Math.min(end, size - 1); start = Math.max(0, start);
    return new Response(f.slice(start, end + 1), { status: 206, headers: { ...base, "Content-Range": `bytes ${start}-${end}/${size}`, "Content-Length": String(end - start + 1) } });
  }
  return new Response(f, { headers: { ...base, "Content-Length": String(size) } });
}

export function registerPosts(c: PostsContext) {
  const { db, route, json, HttpError } = c;
  const postLimit = c.makeLimiter(12, 3_600_000);
  const likeLimit = c.makeLimiter(200, 60_000);
  const followLimit = c.makeLimiter(60, 3_600_000);
  const commentLimit = c.makeLimiter(20, 60_000);
  const reportLimit = c.makeLimiter(20, 3_600_000);
  mkdirSync(c.mediaDir, { recursive: true });

  // los archivos de vídeo cuyo post ya no existe (cuenta o publicación borradas) se limpian al arrancar y cada hora.
  // Solo se miran los que siguen el nombre de las publicaciones ("<id>.<ext>"): la misma carpeta guarda también
  // los vídeos de fondos de chat ("bg-…") y de historias ("story-…"), que tienen su propia limpieza. Antes se
  // borraba todo lo que no empezara por un número, y eso se llevaba por delante los fondos de chat en vídeo.
  const sweepFiles = () => {
    try {
      for (const f of readdirSync(c.mediaDir)) {
        const m = /^(\d+)(?:-m)?\.(mp4|mov|webm)$/.exec(f);
        if (m && !db.query("SELECT 1 FROM posts WHERE id = ?").get(Number(m[1]))) { try { unlinkSync(join(c.mediaDir, f)); } catch {} }
      }
    } catch {}
  };
  sweepFiles();
  const timer = setInterval(sweepFiles, 3_600_000);
  (timer as any).unref?.();

  const postById = (id: number): Row | null => db.query("SELECT * FROM posts WHERE id = ?").get(id) as Row | null;
  const iFollow = (me: number, other: number) => !!db.query("SELECT 1 FROM follows WHERE follower_id = ? AND followed_id = ?").get(me, other);

  /** Quién puede ver una publicación: la persona, o quien no tiene bloqueos y cumple la audiencia. Lo denunciado y oculto solo lo ve su autor. */
  const collabs = createCollabs(db);
  const polls = createPostPolls(db, c.HttpError, c.text);
  function canSee(p: Row, me: Row): boolean {
    if (p.user_id === me.id) return true;
    if (p.hidden || p.archived || p.audience === "only_me") return false;
    const owner = c.userById(p.user_id);
    // Cuenta suspendida por quien administra: sus publicaciones dejan de verse para los demás.
    if (!owner || owner.suspended === 1 || c.blockedEither(owner.id, me.id)) return false;
    const together = collabs.ids(p.id);
    if (together.includes(me.id) || collabs.invited(p.id, me.id)) return true; // también es suya, o tiene que decidir si lo es
    const follows = iFollow(me.id, owner.id) || together.some((id) => iFollow(me.id, id) && !c.blockedEither(id, me.id));
    if (p.audience === "close") return !!db.query("SELECT 1 FROM close_friends WHERE owner_id = ? AND friend_id = ?").get(owner.id, me.id);
    if (p.audience === "followers") return follows;
    return follows || c.hasChat(owner.id, me.id) || !c.publicUser(owner, me).limited;
  }

  const num = (sql: string, ...args: any[]) => (db.query(sql).get(...args) as Row).n as number;

  /** Reacciones con sticker de una publicación: los 3 stickers más usados con su número, el total y, si la persona
   *  ya reaccionó, con cuál (como en Facebook, pero con stickers propios o del catálogo en vez de emojis fijos). */
  function reactionSummary(postId: number, me: Row, ownerId: number, hideReacts: boolean) {
    const mine = db.query("SELECT sticker FROM post_reactions WHERE post_id = ? AND user_id = ?").get(postId, me.id) as Row | null;
    // el autor puede ocultar cuántas reacciones tiene (y de qué tipo) para los demás; su propia
    // reacción elegida se sigue mostrando siempre, para que ella misma sepa con qué reaccionó.
    if (hideReacts && ownerId !== me.id) return { top: [], total: null as number | null, mine: mine ? (mine.sticker as string) : null, friend: null };
    const top = (db.query("SELECT sticker, COUNT(*) AS n FROM post_reactions WHERE post_id = ? GROUP BY sticker ORDER BY n DESC, MIN(created_at) ASC LIMIT 3").all(postId) as Row[]).map((r) => ({ sticker: r.sticker as string, count: r.n as number }));
    const total = num("SELECT COUNT(*) AS n FROM post_reactions WHERE post_id = ?", postId);
    // 2-ene: «Noa Prieto y 4 más», como el «Le gusta a…» de Instagram: la persona más reciente que sigues y reaccionó.
    const f = total
      ? (db.query(
          `SELECT u.* FROM post_reactions r JOIN follows f ON f.followed_id = r.user_id AND f.follower_id = ?2
           JOIN users u ON u.id = r.user_id WHERE r.post_id = ?1 AND r.user_id != ?2 ORDER BY r.created_at DESC LIMIT 1`,
        ).get(postId, me.id) as Row | null)
      : null;
    return { top, total, mine: mine ? (mine.sticker as string) : null, friend: f ? c.publicUser(f, me) : null };
  }

  /** @menciones y #etiquetas del pie de foto: se guardan aparte (para avisar y para buscar por
   *  etiqueta) y se recalculan por completo cada vez que cambia el pie, incluida la edición. */
  function saveMentionsAndTags(p: Row, me: Row, caption: string) {
    db.query("DELETE FROM post_mentions WHERE post_id = ?").run(p.id);
    db.query("DELETE FROM post_hashtags WHERE post_id = ?").run(p.id);
    let n = 0;
    for (const name of parseMentions(caption)) {
      if (n >= MAX_MENTIONS) break;
      const u = c.userByName(name);
      if (!u || u.id === me.id || !c.canTag(u, me)) continue;
      db.query("INSERT OR IGNORE INTO post_mentions (post_id, user_id) VALUES (?, ?)").run(p.id, u.id);
      c.push(u.id, { t: "postmention", post: p.id, from: { username: me.username, name: me.name } });
      c.notify(u.id, "mention", me.id, { postId: p.id });
      n++;
    }
    for (const tag of parseHashtags(caption)) db.query("INSERT OR IGNORE INTO post_hashtags (post_id, tag) VALUES (?, ?)").run(p.id, tag);
  }

  /** Personas etiquetadas (lista aparte del pie de foto): valida, quita duplicados/bloqueos y
   *  devuelve si la lista final cambió de verdad respecto a la que había, para la marca "Editado". */
  function setTaggedUsers(p: Row, me: Row, usernames: string[]): boolean {
    const before = new Set((db.query("SELECT user_id FROM post_tags WHERE post_id = ?").all(p.id) as Row[]).map((r) => r.user_id as number));
    const ids: number[] = [];
    for (const name of usernames) {
      if (ids.length >= MAX_TAGS) break;
      const u = c.userByName(name);
      if (!u || u.id === me.id || ids.includes(u.id) || !(c.canTag(u, me) || (before.has(u.id) && !c.blockedEither(me.id, u.id)))) continue;
      ids.push(u.id);
    }
    const after = new Set(ids);
    const changed = before.size !== after.size || [...before].some((id) => !after.has(id));
    if (!changed) return false;
    db.query("DELETE FROM post_tags WHERE post_id = ?").run(p.id);
    for (const id of ids) {
      db.query("INSERT OR IGNORE INTO post_tags (post_id, user_id) VALUES (?, ?)").run(p.id, id);
      // 24-dic: ya existía el push en vivo, pero el cliente no lo reconocía (ver core.js) y nunca se
      // guardaba en Actividad — quien etiquetaba a alguien nunca generaba ningún aviso de verdad.
      if (id !== p.user_id) { c.push(id, { t: "posttag", post: p.id, from: { username: me.username, name: me.name } }); c.notify(id, "tag", me.id, { postId: p.id }); }
    }
    return true;
  }

  /** La publicación que va dentro de otra: lo justo para una tarjeta pequeña. */
  function quoted(id: number, me: Row) {
    const q = postById(id);
    if (!q || !canSee(q, me)) return { gone: true };
    const v = view({ ...q, quote_id: null }, me);
    return { id: v.id, user: v.user, kind: v.kind, media: v.media, thumbV: v.thumbV, cover: v.cover, caption: v.caption, at: v.at };
  }
  function view(p: Row, me: Row, repostedBy: Row | null = null) {
    const owner = c.userById(p.user_id)!;
    const mentions = (db.query("SELECT user_id FROM post_mentions WHERE post_id = ?").all(p.id) as Row[])
      .map((r) => c.userById(r.user_id))
      .filter((u): u is Row => !!u && !c.blockedEither(u.id, me.id))
      .map((u) => u.username as string);
    const hashtags = (db.query("SELECT tag FROM post_hashtags WHERE post_id = ?").all(p.id) as Row[]).map((r) => r.tag as string);
    const taggedUsers = (db.query("SELECT user_id FROM post_tags WHERE post_id = ?").all(p.id) as Row[])
      .map((r) => c.userById(r.user_id))
      .filter((u): u is Row => !!u && !c.blockedEither(u.id, me.id))
      .map((u) => c.publicUser(u, me));
    return {
      id: p.id,
      user: c.publicUser(owner, me),
      story: c.storyState(owner.id, me),
      kind: p.kind,
      media: p.kind === "text" ? null : `/api/posts/${p.id}/media${p.file?.includes("-m.") ? "?v=m" : ""}`, // convertido: otra dirección, para no ver la copia vieja
      imageCount: p.kind === "image" ? num("SELECT COUNT(*) AS n FROM post_images WHERE post_id = ?", p.id) : 0,
      thumbV: p.kind === "image" ? num("SELECT COALESCE(MAX(thumb_v), 0) AS n FROM post_images WHERE post_id = ? AND position = 0", p.id) : 0,
      cover: p.kind === "video" && p.cover_v ? `/api/posts/${p.id}/media?cover=${p.cover_v}` : null,
      clip: p.clip ? JSON.parse(p.clip) as Clip : null,
      w: p.w,
      h: p.h,
      caption: p.caption,
      mentions,
      hashtags,
      location: p.location || "",
      taggedUsers,
      coauthors: collabs.ids(p.id).map((id) => c.userById(id)).filter((u): u is Row => !!u && !c.blockedEither(u.id, me.id)).map((u) => c.publicUser(u, me)),
      invited: owner.id === me.id ? collabs.ids(p.id, false).map((id) => c.userById(id)?.username as string) : undefined, // a quién se espera: solo lo ve quien publica
      invitedMe: collabs.invited(p.id, me.id),
      poll: polls.view(p.id, me.id, owner.id === me.id),
      quote: p.quote_id ? quoted(p.quote_id, me) : null,
      audience: p.audience,
      commentsOn: p.comments_on === 1,
      hideReacts: p.hide_likes === 1,
      reactions: reactionSummary(p.id, me, p.user_id, p.hide_likes === 1),
      comments: p.comments_on === 1 ? num("SELECT COUNT(*) AS n FROM comments WHERE post_id = ? AND filtered != 1", p.id) : 0,
      saved: !!db.query("SELECT 1 FROM post_saves WHERE post_id = ? AND user_id = ?").get(p.id, me.id),
      savedCollectionId: (db.query("SELECT collection_id FROM post_saves WHERE post_id = ? AND user_id = ?").get(p.id, me.id) as Row | null)?.collection_id ?? null,
      following: owner.id === me.id ? null : iFollow(me.id, owner.id),
      mine: owner.id === me.id,
      hidden: p.hidden === 1,
      archived: p.archived === 1,
      pinned: p.pinned_at != null,
      edited: p.edited_at != null,
      at: p.created_at,
      reposts: num("SELECT COUNT(*) AS n FROM post_reposts WHERE post_id = ?", p.id),
      reposted: owner.id === me.id ? false : !!db.query("SELECT 1 FROM post_reposts WHERE post_id = ? AND user_id = ?").get(p.id, me.id),
      repostedBy: repostedBy ? c.publicUser(repostedBy, me) : null,
    };
  }

  // ---------- seguir ----------
  /** Quitar a alguien de mis seguidores: ni se le bloquea ni recibe un aviso. */
  route("DELETE", "/api/followers/:username", true, ({ params, me }) => {
    const u = c.userByName(decodeURIComponent(params[0]));
    if (!u || !db.query("DELETE FROM follows WHERE follower_id = ? AND followed_id = ?").run(u.id, me.id).changes) throw new HttpError(404, "Esa persona no te sigue");
    return json({ followers: num("SELECT COUNT(*) AS n FROM follows WHERE followed_id = ?", me.id) });
  });
  route("POST", "/api/follow/:username", true, async ({ req, params, me }) => {
    if (!followLimit(String(me.id))) throw new HttpError(429, "Has seguido a mucha gente seguida, espera un poco");
    const u = c.userByName(decodeURIComponent(params[0]));
    if (!u || u.id === me.id || c.blockedEither(u.id, me.id)) throw new HttpError(404, "No encontramos a esa persona");
    const b = await c.body(req);
    if (typeof b.on !== "boolean") throw new HttpError(400, "Valor no válido");
    if (b.on) {
      if (num("SELECT COUNT(*) AS n FROM follows WHERE follower_id = ?", me.id) >= MAX_FOLLOWING) throw new HttpError(400, "Has llegado al máximo de personas que puedes seguir");
      const r = db.query("INSERT OR IGNORE INTO follows (follower_id, followed_id, created_at) VALUES (?, ?, ?)").run(me.id, u.id, Date.now());
      if (r.changes) {
        c.push(u.id, { t: "follow", from: { username: me.username, name: me.name } });
        c.notify(u.id, "follow", me.id);
        // 24-dic, pedido directo "algo que llame la atención" sobre la insignia de alcance: un aviso
        // de verdad (no solo el check nuevo junto al nombre, que nadie mira dos veces) justo en el
        // momento en que un seguidor nuevo hace cruzar un umbral — igual que seguir ya avisa, esto se
        // suma como una fila aparte. El contador sube de uno en uno con cada follow, así que basta
        // comprobar si el nuevo total es EXACTAMENTE uno de los umbrales (no hace falta comparar
        // antes/después: solo una llamada puede ser la que lo cruza, y es esta misma).
        const newCount = num("SELECT COUNT(*) AS n FROM follows WHERE followed_id = ?", u.id);
        const newTier = REACH_TIERS.indexOf(newCount);
        if (newTier !== -1 && u.reach_blocked !== 1) c.notify(u.id, "reachlevel", me.id, { noteText: String(newTier + 1) });
      }
    } else db.query("DELETE FROM follows WHERE follower_id = ? AND followed_id = ?").run(me.id, u.id);
    return json({ following: b.on, followers: num("SELECT COUNT(*) AS n FROM follows WHERE followed_id = ?", u.id) });
  });

  /** Números y relación con esa persona (como la cabecera de un perfil de Instagram). */
  route("GET", "/api/users/:username/social", true, ({ params, me }) => {
    const u = c.userByName(decodeURIComponent(params[0]));
    if (!u || (u.id !== me.id && c.blockedEither(u.id, me.id))) throw new HttpError(404, "No encontramos a esa persona");
    // el número de publicaciones del perfil cuenta lo mismo que de verdad se ve en su cuadrícula:
    // lo archivado no suma, ni siquiera para quien lo publicó (ya no está "en el perfil").
    const visible = (db.query("SELECT * FROM posts WHERE (user_id = ?1 OR id IN (SELECT post_id FROM post_collabs WHERE user_id = ?1 AND accepted = 1)) AND archived = 0").all(u.id) as Row[]).filter((p) => canSee(p, me)).length;
    const followerCount = num("SELECT COUNT(*) AS n FROM follows WHERE followed_id = ?", u.id);
    // 24-dic, pedido directo "un verificado distinto según la cantidad de seguidores, para que haya
    // más esfuerzo en conseguir seguidores": progreso hacia el siguiente nivel de la insignia de
    // alcance (reachTier, ya expuesta en publicUser). Solo tiene sentido en el propio perfil — a
    // nadie le hace falta ver cuánto le falta a otra persona para su próxima insignia.
    // Si la administración bloqueó la insignia para esta cuenta (panel Sellos, "ay que saber a quien
    // se les dan, no a cualquiera"), no tiene sentido prometerle un progreso que nunca va a cobrar.
    const reachTierNow = u.reach_blocked === 1 ? 0 : REACH_TIERS.filter((t) => followerCount >= t).length;
    const nextReachTier = u.reach_blocked === 1 ? null : reachTierNow < REACH_TIERS.length ? REACH_TIERS[reachTierNow] : null;
    return json({
      followers: followerCount,
      following: num("SELECT COUNT(*) AS n FROM follows WHERE follower_id = ?", u.id),
      posts: visible,
      iFollow: u.id === me.id ? null : iFollow(me.id, u.id),
      story: c.storyState(u.id, me),
      followsMe: u.id === me.id ? null : iFollow(u.id, me.id),
      // 24-dic, pedido pendiente "más cosas de información... como visitas, seguidores": un resumen
      // de seguidores NUEVOS (no solo el total de siempre, que ya se mostraba) — solo tiene sentido
      // para la propia cuenta (nadie necesita saber cuántos seguidores nuevos tuvo otra persona), así
      // que viaja null para cualquier perfil que no sea el propio, igual que iFollow/followsMe al revés.
      newFollowers7d: u.id === me.id ? num("SELECT COUNT(*) AS n FROM follows WHERE followed_id = ? AND created_at >= ?", u.id, Date.now() - 7 * 86400000) : null,
      reachNext: u.id === me.id && nextReachTier !== null ? { tier: reachTierNow, next: nextReachTier, missing: nextReachTier - followerCount } : null,
    });
  });

  const peopleList = (ids: number[], me: Row) =>
    ids.map((id) => c.userById(id)).filter((u): u is Row => !!u && (u.id === me.id || !c.blockedEither(u.id, me.id))).map((u) => ({ ...c.publicUser(u, me), iFollow: u.id === me.id ? null : iFollow(me.id, u.id) }));
  // 2-ene: en la lista de otra persona, primero la gente que tú también sigues (como los «en común» de Instagram);
  // en la propia, el orden de siempre (?3 = tu id o 0, que no coincide con nadie). El orden es estable entre páginas.
  for (const [kind, sql] of [
    ["followers", "SELECT follower_id AS id FROM follows WHERE followed_id = ?1 ORDER BY (follower_id IN (SELECT followed_id FROM follows WHERE follower_id = ?3)) DESC, created_at DESC, follower_id DESC LIMIT 101 OFFSET ?2"],
    ["following", "SELECT followed_id AS id FROM follows WHERE follower_id = ?1 ORDER BY (followed_id IN (SELECT followed_id FROM follows WHERE follower_id = ?3)) DESC, created_at DESC, followed_id DESC LIMIT 101 OFFSET ?2"],
  ] as const) {
    route("GET", `/api/users/:username/${kind}`, true, ({ params, url, me }) => {
      const u = c.userByName(decodeURIComponent(params[0]));
      if (!u || (u.id !== me.id && c.blockedEither(u.id, me.id))) throw new HttpError(404, "No encontramos a esa persona");
      const offset = Math.max(0, Math.floor(Number(url.searchParams.get("offset") ?? 0)) || 0);
      const ids = (db.query(sql).all(u.id, offset, u.id === me.id ? 0 : me.id) as Row[]).map((r) => r.id as number);
      return json({ people: peopleList(ids.slice(0, 100), me), next: ids.length > 100 ? offset + 100 : null });
    });
  }

  // ---------- publicar ----------
  /** Cuerpo = bytes de la foto o del vídeo. Parámetros: kind, caption, audience, comments. */
  route("PUT", "/api/posts", true, async ({ req, url, me }) => {
    if (!postLimit(String(me.id))) throw new HttpError(429, "Has publicado muchas veces seguidas, espera un poco");
    const kind = url.searchParams.get("kind");
    if (kind !== "image" && kind !== "video" && kind !== "text") throw new HttpError(400, "Elige qué publicar: texto, foto o vídeo");
    const caption0 = c.text(url.searchParams.get("caption") ?? "", CAPTION_MAX);
    const location0 = c.text(url.searchParams.get("location") ?? "", LOCATION_MAX);
    const poll0 = polls.read(url);
    const quoteId = Number(url.searchParams.get("quote")) || null;
    if (quoteId) { const q = postById(quoteId); if (!q || !canSee(q, me)) throw new HttpError(404, "La publicación que citas ya no está"); }
    const finish = (id: number) => { if (poll0) polls.add(id, poll0); if (quoteId) db.query("UPDATE posts SET quote_id = ? WHERE id = ?").run(quoteId, id); };
    const taggedUsernames0 = (url.searchParams.get("tags") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    // publicación de solo texto (estilo X): sin archivo
    if (kind === "text") {
      if (!caption0) throw new HttpError(400, "Escribe algo para publicar");
      if (caption0.length > TEXT_MAX) throw new HttpError(400, `Una publicación de texto puede tener hasta ${TEXT_MAX} caracteres`);
      const audience0 = url.searchParams.get("audience") ?? "everyone";
      if (!POST_AUDIENCES.includes(audience0)) throw new HttpError(400, "Audiencia no válida");
      const r0 = db.query("INSERT INTO posts (id, user_id, kind, caption, audience, comments_on, hide_likes, mime, w, h, location, created_at) VALUES (" + nextId("posts") + ", ?, 'text', ?, ?, ?, ?, '', 0, 0, ?, ?)").run(me.id, caption0, audience0, url.searchParams.get("comments") === "off" ? 0 : 1, url.searchParams.get("hidereacts") === "1" ? 1 : 0, location0, Date.now());
      finish(Number(r0.lastInsertRowid));
      const made0 = postById(Number(r0.lastInsertRowid))!;
      saveMentionsAndTags(made0, me, caption0);
      setTaggedUsers(made0, me, taggedUsernames0);
      inviteAll(made0, me, url);
      return json({ post: view(made0, me) }, 201);
    }
    const len = Number(req.headers.get("content-length") ?? 0);
    const max = kind === "video" ? VIDEO_MAX_BYTES : IMAGE_MAX_BYTES;
    if (!len) throw new HttpError(411, "Falta el archivo");
    if (len > max) throw new HttpError(413, kind === "video" ? `El vídeo pesa demasiado (máximo ${Math.round(VIDEO_MAX_BYTES / 1048576)} MB)` : "La foto pesa demasiado");
    const bytes = new Uint8Array(await req.arrayBuffer());
    if (bytes.length > max) throw new HttpError(413, "El archivo pesa demasiado");
    const caption = caption0;
    const audience = url.searchParams.get("audience") ?? "everyone";
    if (!POST_AUDIENCES.includes(audience)) throw new HttpError(400, "Audiencia no válida");
    const commentsOn = url.searchParams.get("comments") === "off" ? 0 : 1;
    const hideLikes = url.searchParams.get("hidereacts") === "1" ? 1 : 0;
    let mime: string; let w = 0; let h = 0; let ext = "";
    const clip = kind === "video" ? clipOf(url) : null;
    if (kind === "video" && url.searchParams.has("to") && !clip) throw new HttpError(400, "El trozo del vídeo tiene que durar al menos un segundo");
    if (kind === "image") {
      const info = c.imageInfo(bytes);
      if (!info) throw new HttpError(400, "Eso no es una foto válida (PNG, JPG o WebP)");
      if (info.w < 1 || info.h < 1 || info.w > IMAGE_MAX_PX || info.h > IMAGE_MAX_PX) throw new HttpError(400, "La foto es demasiado grande");
      mime = info.mime; w = info.w; h = info.h;
    } else {
      const vk = videoKind(bytes);
      if (!vk) throw new HttpError(400, "Eso no es un vídeo válido (MP4, MOV o WebM)");
      mime = vk.mime; ext = vk.ext;
      w = Math.max(0, Math.min(4096, Math.floor(Number(url.searchParams.get("w") ?? 0)) || 0));
      h = Math.max(0, Math.min(4096, Math.floor(Number(url.searchParams.get("h") ?? 0)) || 0));
    }
    const r = db.query("INSERT INTO posts (id, user_id, kind, caption, audience, comments_on, hide_likes, mime, w, h, location, created_at) VALUES (" + nextId("posts") + ", ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(me.id, kind, caption, audience, commentsOn, hideLikes, mime, w, h, location0, Date.now());
    const id = Number(r.lastInsertRowid);
    try {
      if (kind === "image") db.query("INSERT INTO post_images (post_id, position, data) VALUES (?, 0, ?)").run(id, bytes);
      else { const file = `${id}.${ext}`; writeFileSync(join(c.mediaDir, file), bytes); db.query("UPDATE posts SET file = ?, clip = ? WHERE id = ?").run(file, clip && JSON.stringify(clip), id); }
    } catch (e) { db.query("DELETE FROM posts WHERE id = ?").run(id); throw e; }
    if (kind === "video") {
      const old = join(c.mediaDir, `${id}.${ext}`);
      await convertLater(old, ext, (out) => {
        const file = `${id}-m.${out.ext}`;
        writeFileSync(join(c.mediaDir, file), out.bytes);
        if (!db.query("UPDATE posts SET file = ?, mime = ?, clip = NULL WHERE id = ?").run(file, out.mime, id).changes) unlinkSync(join(c.mediaDir, file));
        unlinkSync(old);
      }, 0, clip);
    }
    finish(id);
    const made = postById(id);
    if (!made) throw new HttpError(404, "Esa publicación ya no está");
    saveMentionsAndTags(made, me, caption);
    setTaggedUsers(made, me, taggedUsernames0);
    inviteAll(made, me, url);
    return json({ post: view(made, me) }, 201);
  });
  /** `with=ana,beto`: se les invita a publicarla juntos. */
  function inviteAll(p: Row, me: Row, url: URL) {
    let n = 0;
    for (const name of new Set((url.searchParams.get("with") ?? "").split(",").map((x) => x.trim()).filter(Boolean))) {
      const u = c.userByName(name);
      if (!u || u.id === me.id || n >= COLLABS_MAX || p.audience === "only_me" || p.audience === "close" || !c.canTag(u, me) || !collabs.invite(p.id, u.id)) continue;
      n++;
      c.notify(u.id, "collab", me.id, { postId: p.id });
      c.push(u.id, { t: "posttag", post: p.id, from: { username: me.username, name: me.name }, collab: true });
    }
  }
  route("POST", "/api/posts/:id/vote", true, async ({ req, params, me }) => {
    const p = postById(Number(params[0]));
    if (!p || !canSee(p, me)) throw new HttpError(404, "No encontramos esa publicación");
    polls.vote(p.id, me.id, (await c.body(req)).choice);
    return json({ poll: polls.view(p.id, me.id, p.user_id === me.id) });
  });
  /** Aceptar que la publicación sea también suya, decir que no, o salirse después. */
  route("POST", "/api/posts/:id/collab", true, async ({ req, params, me }) => {
    const p = postById(Number(params[0]));
    const b = await c.body(req);
    const mine = p && (collabs.invited(p.id, me.id) || collabs.isAuthor(p.id, me.id));
    if (!p || !mine || !canSee(p, me)) throw new HttpError(404, "Esa invitación ya no está");
    if (b.accept === true) { if (collabs.accept(p.id, me.id)) c.notify(p.user_id, "collabok", me.id, { postId: p.id }); } else collabs.leave(p.id, me.id);
    return json({ post: canSee(p, me) ? view(p, me) : null });
  });

  route("GET", "/api/posts/:id/media", true, ({ req, url, params, me }) => {
    const p = postById(Number(params[0]));
    if (!p || p.kind === "text" || !canSee(p, me)) throw new HttpError(404, "No encontramos esa publicación");
    const base = { "Content-Type": p.mime, "Cache-Control": "private, max-age=86400", "X-Content-Type-Options": "nosniff", "Accept-Ranges": "bytes" };
    if (p.kind === "image") {
      // ?thumb=1: miniatura de la cuadrícula; si la publicación no tiene (antiguas), la foto completa.
      if (url.searchParams.get("thumb") === "1") {
        const t = db.query("SELECT thumb FROM post_images WHERE post_id = ? AND position = 0").get(p.id) as Row | null;
        if (t?.thumb) return new Response(t.thumb as Uint8Array, { headers: { ...base, "Content-Type": "image/jpeg" } });
      }
      // ?i=N pide la foto N del carrusel (0 = la primera / portada); sin ?i, la primera, igual que antes.
      const idx = Math.max(0, Math.floor(Number(url.searchParams.get("i") ?? 0)) || 0);
      const row = db.query("SELECT data FROM post_images WHERE post_id = ? ORDER BY position LIMIT 1 OFFSET ?").get(p.id, idx) as Row | null;
      if (!row) throw new HttpError(404, "No encontramos esa foto");
      return new Response(row.data as Uint8Array, { headers: base });
    }
    if (url.searchParams.has("cover")) {
      const pic = db.query("SELECT data FROM post_covers WHERE post_id = ?").get(p.id) as Row | null;
      if (!pic) throw new HttpError(404, "Este vídeo no tiene portada");
      return new Response(pic.data as Uint8Array, { headers: { ...base, "Content-Type": "image/jpeg" } });
    }
    const path = join(c.mediaDir, p.file ?? "");
    if (!p.file || !existsSync(path)) throw new HttpError(404, "No encontramos el vídeo");
    return videoFileResponse(req, path, base);
  });

  route("GET", "/api/posts/:id", true, ({ params, me }) => {
    const p = postById(Number(params[0]));
    if (!p || !canSee(p, me)) throw new HttpError(404, "Esta publicación no está disponible");
    return json({ post: view(p, me) });
  });

  /** "Recuerdos" (23-dic, objetivo 2: algo que haga abrir la app SOLA, sin depender de que otra
   *  persona esté activa — ver plan-y-pendientes.md). Nada inventado de cero ni trivia sin
   *  conexión real: son publicaciones propias reales, de un día como hoy en un año anterior —
   *  el mismo patrón que ya usan Instagram/Facebook ("recuerdos de hace X años"), con valor real
   *  (volver a ver algo propio), no entretenimiento de relleno. Solo las propias, nunca ocultas. */
  route("GET", "/api/memories", true, ({ me }) => {
    const rows = db
      .query(
        `SELECT * FROM posts
         WHERE user_id = ? AND hidden = 0
           AND strftime('%m-%d', created_at / 1000, 'unixepoch') = strftime('%m-%d', 'now')
           AND strftime('%Y', created_at / 1000, 'unixepoch') != strftime('%Y', 'now')
         ORDER BY created_at DESC`,
      )
      .all(me.id) as Row[];
    const now = new Date();
    const memories = rows.map((p) => {
      const years = now.getFullYear() - new Date(p.created_at as number).getFullYear();
      return { ...view(p, me), yearsAgo: years, weekly: false };
    });
    // Con una app recién empezada, casi nadie tiene todavía una publicación de hace un año o más —
    // la tira se quedaría vacía durante meses, justo cuando más falta hace algo que haga volver.
    // Resguardo mientras tanto: si no hay ningún recuerdo "de verdad" (de un año anterior), se
    // muestra lo de hace exactamente 7 días (si existe) con su propia etiqueta — nunca se mezclan
    // los dos tipos a la vez, para no diluir el recuerdo de un año cuando sí exista.
    if (memories.length === 0) {
      const weekAgo = now.getTime() - 7 * 86400000;
      const weekRow = db
        .query("SELECT * FROM posts WHERE user_id = ? AND hidden = 0 AND created_at BETWEEN ? AND ? ORDER BY created_at DESC LIMIT 4")
        .all(me.id, weekAgo - 43200000, weekAgo + 43200000) as Row[]; // ventana de ±12h alrededor de "hace 7 días"
      for (const p of weekRow) memories.push({ ...view(p, me), yearsAgo: 0, weekly: true });
    }
    return json({ memories });
  });

  /** Estadísticas básicas de alcance (solo quien la publicó): nada inventado, solo lo que ya se
   *  cuenta de verdad en la base de datos — vistas de personas distintas, reacciones, comentarios,
   *  veces compartida (repost) y veces guardada. */
  route("GET", "/api/posts/:id/stats", true, ({ params, me }) => {
    const p = postById(Number(params[0]));
    if (!p || p.user_id !== me.id) throw new HttpError(404, "No encontramos esa publicación");
    return json({
      stats: {
        views: num("SELECT COUNT(*) AS n FROM post_views WHERE post_id = ?", p.id),
        reactions: num("SELECT COUNT(*) AS n FROM post_reactions WHERE post_id = ?", p.id),
        comments: num("SELECT COUNT(*) AS n FROM comments WHERE post_id = ? AND filtered != 1", p.id),
        reposts: num("SELECT COUNT(*) AS n FROM post_reposts WHERE post_id = ?", p.id),
        saves: num("SELECT COUNT(*) AS n FROM post_saves WHERE post_id = ?", p.id),
      },
    });
  });

  route("DELETE", "/api/posts/:id", true, ({ params, me }) => {
    const p = postById(Number(params[0]));
    // 21-dic: quien administra puede borrar una publicación ajena al resolver una denuncia (antes
    // solo la propia autora podía, así que el panel de administración no podía hacer nada con el
    // contenido en sí, solo marcar la denuncia como vista).
    if (!p || (p.user_id !== me.id && me.is_admin !== 1)) throw new HttpError(404, "No encontramos esa publicación");
    db.query("DELETE FROM posts WHERE id = ?").run(p.id);
    // sus avisos ya no llevan a ninguna parte
    db.query("DELETE FROM notifications WHERE post_id = ? AND type IN ('comment', 'mention', 'react', 'repost', 'tag', 'collab', 'collabok')").run(p.id);
    if (p.file) try { unlinkSync(join(c.mediaDir, p.file)); } catch {}
    return json({ ok: true });
  });

  // Reeditar la foto de una publicación de imagen ya publicada (texto, stickers, dibujo, filtros):
  // reusa el mismo editor compartido del resto de la app, así que lo único nuevo aquí es aceptar
  // los bytes de la foto ya recompuesta y sustituir la que hay, con las mismas validaciones que al
  // publicar por primera vez. Solo para publicaciones propias y de tipo imagen (no vídeo, no texto).
  route("PUT", "/api/posts/:id/media", true, async ({ req, params, me }) => {
    const p = postById(Number(params[0]));
    if (!p || p.user_id !== me.id) throw new HttpError(404, "No encontramos esa publicación");
    if (p.kind !== "image") throw new HttpError(400, "Solo se puede reeditar la foto de una publicación de imagen");
    const len = Number(req.headers.get("content-length") ?? 0);
    if (!len) throw new HttpError(411, "Falta el archivo");
    if (len > IMAGE_MAX_BYTES) throw new HttpError(413, "La foto pesa demasiado");
    const bytes = new Uint8Array(await req.arrayBuffer());
    if (bytes.length > IMAGE_MAX_BYTES) throw new HttpError(413, "La foto pesa demasiado");
    const info = c.imageInfo(bytes);
    if (!info) throw new HttpError(400, "Eso no es una foto válida (PNG, JPG o WebP)");
    if (info.w < 1 || info.h < 1 || info.w > IMAGE_MAX_PX || info.h > IMAGE_MAX_PX) throw new HttpError(400, "La foto es demasiado grande");
    // thumb_v sube siempre al menos en 1 (no solo con la hora): dos cambios en el mismo milisegundo no deben dejar la misma URL
    // la miniatura vieja ya no corresponde a la foto nueva: se quita (la cuadrícula usa la completa hasta que se suba otra)
    db.query("UPDATE post_images SET data = ?, thumb = NULL, thumb_v = MAX(thumb_v + 1, ?) WHERE post_id = ? AND position = 0").run(bytes, Date.now(), p.id);
    db.query("UPDATE posts SET mime = ?, w = ?, h = ? WHERE id = ?").run(info.mime, info.w, info.h, p.id);
    return json({ post: view(postById(p.id)!, me) });
  });

  /** Miniatura de la cuadrícula (dic-2026). El navegador la genera al publicar o reeditar la foto
   *  y la sube aquí como JPEG pequeño. Solo la dueña puede subirla y solo JPEG, para no servir
   *  otro tipo de contenido desde esta ruta. */
  route("PUT", "/api/posts/:id/thumb", true, async ({ req, params, me }) => {
    const p = postById(Number(params[0]));
    if (!p || p.user_id !== me.id) throw new HttpError(404, "No encontramos esa publicación");
    if (p.kind === "text") throw new HttpError(400, "Un texto no lleva miniatura");
    const len = Number(req.headers.get("content-length") ?? 0);
    if (!len) throw new HttpError(411, "Falta la miniatura");
    if (len > THUMB_MAX_BYTES) throw new HttpError(413, "La miniatura pesa demasiado");
    const bytes = new Uint8Array(await req.arrayBuffer());
    if (bytes.length > THUMB_MAX_BYTES) throw new HttpError(413, "La miniatura pesa demasiado");
    if (!(bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)) throw new HttpError(400, "La miniatura debe ser JPEG");
    if (p.kind === "video") {
      db.query("INSERT OR REPLACE INTO post_covers (post_id, data) VALUES (?, ?)").run(p.id, bytes);
      db.query("UPDATE posts SET cover_v = MAX(cover_v + 1, ?) WHERE id = ?").run(Date.now(), p.id);
    } else db.query("UPDATE post_images SET thumb = ?, thumb_v = MAX(thumb_v + 1, ?) WHERE post_id = ? AND position = 0").run(bytes, Date.now(), p.id);
    return json({ ok: true });
  });

  /** Añadir otra foto al carrusel de una publicación de imagen propia (hasta MAX_POST_IMAGES en
   *  total). Se llama una vez por cada foto extra justo después de publicar la primera (que sigue
   *  yendo por el PUT de siempre), así una publicación de imagen puede llevar varias fotos, como
   *  un carrusel de Instagram. */
  route("POST", "/api/posts/:id/images", true, async ({ req, params, me }) => {
    const p = postById(Number(params[0]));
    if (!p || p.user_id !== me.id) throw new HttpError(404, "No encontramos esa publicación");
    if (p.kind !== "image") throw new HttpError(400, "Solo las publicaciones de foto admiten varias imágenes");
    const have = num("SELECT COUNT(*) AS n FROM post_images WHERE post_id = ?", p.id);
    if (have >= MAX_POST_IMAGES) throw new HttpError(400, `Una publicación admite hasta ${MAX_POST_IMAGES} fotos`);
    const len = Number(req.headers.get("content-length") ?? 0);
    if (!len) throw new HttpError(411, "Falta el archivo");
    if (len > IMAGE_MAX_BYTES) throw new HttpError(413, "La foto pesa demasiado");
    const bytes = new Uint8Array(await req.arrayBuffer());
    if (bytes.length > IMAGE_MAX_BYTES) throw new HttpError(413, "La foto pesa demasiado");
    const info = c.imageInfo(bytes);
    if (!info) throw new HttpError(400, "Eso no es una foto válida (PNG, JPG o WebP)");
    if (info.w < 1 || info.h < 1 || info.w > IMAGE_MAX_PX || info.h > IMAGE_MAX_PX) throw new HttpError(400, "La foto es demasiado grande");
    const nextPos = num("SELECT COALESCE(MAX(position), -1) AS n FROM post_images WHERE post_id = ?", p.id) + 1;
    db.query("INSERT INTO post_images (post_id, position, data) VALUES (?, ?, ?)").run(p.id, nextPos, bytes);
    return json({ post: view(postById(p.id)!, me) }, 201);
  });

  /** Quitar una foto del carrusel (no la primera, que es la portada: para cambiarla se usa el PUT
   *  de arriba). Vuelve a numerar las que quedan para que las posiciones sigan seguidas (0,1,2…). */
  route("DELETE", "/api/posts/:id/images/:pos", true, ({ params, me }) => {
    const p = postById(Number(params[0]));
    if (!p || p.user_id !== me.id) throw new HttpError(404, "No encontramos esa publicación");
    const pos = Number(params[1]);
    if (!Number.isInteger(pos) || pos <= 0) throw new HttpError(400, "No se puede quitar la foto de portada");
    const rows = (db.query("SELECT id, position FROM post_images WHERE post_id = ? ORDER BY position").all(p.id) as Row[]);
    const i = rows.findIndex((r) => r.position === pos);
    if (i === -1) throw new HttpError(404, "No encontramos esa foto");
    db.query("DELETE FROM post_images WHERE id = ?").run(rows[i].id);
    rows.splice(i, 1);
    rows.forEach((r, n) => { if (r.position !== n) db.query("UPDATE post_images SET position = ? WHERE id = ?").run(n, r.id); });
    return json({ post: view(postById(p.id)!, me) });
  });

  /** Cambiar pie, ubicación, personas etiquetadas, audiencia o comentarios de una publicación propia.
   *  Solo cambiar el pie, la ubicación o a quién se etiqueta deja la marca "Editado" (igual que
   *  Instagram): cambiar la audiencia o los interruptores de comentarios/reacciones no es "editar
   *  el contenido", así que esos no la activan. */
  route("PATCH", "/api/posts/:id", true, async ({ req, params, me }) => {
    const p = postById(Number(params[0]));
    if (!p || p.user_id !== me.id) throw new HttpError(404, "No encontramos esa publicación");
    const b = await c.body(req);
    let contentChanged = false;
    if (typeof b.caption === "string") {
      const caption = c.text(b.caption, CAPTION_MAX);
      if (caption !== p.caption) { db.query("UPDATE posts SET caption = ? WHERE id = ?").run(caption, p.id); saveMentionsAndTags(p, me, caption); contentChanged = true; }
    }
    if (typeof b.location === "string") {
      const location = c.text(b.location, LOCATION_MAX);
      if (location !== (p.location ?? "")) { db.query("UPDATE posts SET location = ? WHERE id = ?").run(location, p.id); contentChanged = true; }
    }
    // 24-dic, auditoría propia tras aviso directo ("las ultimas cosas que pusite dañan el perfil
    // por completo, que sentido tiene lo otro con publicaciones"): etiquetar a alguien NUNCA se ve
    // en la propia tarjeta de la publicación (solo dentro de la hoja de edición, en "Personas
    // etiquetadas") — así que marcarla como "Editado" por un cambio de etiquetas, sin ningún cambio
    // visible de verdad, no tenía sentido para quien la mira: parecía que el texto había cambiado
    // cuando no era así. Se sigue guardando el cambio de etiquetas (y su aviso), pero ya no cuenta
    // como "contenido editado" — solo el pie de foto y la ubicación, que sí se ven, lo cuentan.
    if (Array.isArray(b.taggedUsernames)) {
      setTaggedUsers(p, me, b.taggedUsernames.filter((x: unknown) => typeof x === "string"));
    }
    if (b.audience !== undefined) {
      if (!POST_AUDIENCES.includes(b.audience)) throw new HttpError(400, "Audiencia no válida");
      db.query("UPDATE posts SET audience = ? WHERE id = ?").run(b.audience, p.id);
    }
    if (typeof b.hideReacts === "boolean") db.query("UPDATE posts SET hide_likes = ? WHERE id = ?").run(b.hideReacts ? 1 : 0, p.id);
    if (typeof b.commentsOn === "boolean") db.query("UPDATE posts SET comments_on = ? WHERE id = ?").run(b.commentsOn ? 1 : 0, p.id);
    if (contentChanged) db.query("UPDATE posts SET edited_at = ? WHERE id = ?").run(Date.now(), p.id);
    return json({ post: view(postById(p.id)!, me) });
  });

  /** Fijar hasta 3 publicaciones en lo alto del perfil (como Instagram). Una archivada no se puede fijar. */
  route("POST", "/api/posts/:id/pin", true, async ({ req, params, me }) => {
    const p = postById(Number(params[0]));
    if (!p || p.user_id !== me.id) throw new HttpError(404, "No encontramos esa publicación");
    const b = await c.body(req);
    if (typeof b.on !== "boolean") throw new HttpError(400, "Valor no válido");
    if (b.on) {
      if (p.archived) throw new HttpError(400, "No se puede fijar una publicación archivada");
      const pinned = num("SELECT COUNT(*) AS n FROM posts WHERE user_id = ? AND pinned_at IS NOT NULL", me.id);
      if (pinned >= MAX_PINNED && !p.pinned_at) throw new HttpError(400, `Ya tienes ${MAX_PINNED} publicaciones fijadas. Quita una antes de fijar otra.`);
      db.query("UPDATE posts SET pinned_at = ? WHERE id = ?").run(Date.now(), p.id);
    } else db.query("UPDATE posts SET pinned_at = NULL WHERE id = ?").run(p.id);
    return json({ post: view(postById(p.id)!, me) });
  });

  /** Archivar: deja de verse en el perfil (ni en la cuadrícula de nadie, ni en el feed) sin borrarse;
   *  solo quien la publicó puede volver a verla y desarchivarla. Se desfija sola al archivar. */
  route("POST", "/api/posts/:id/archive", true, async ({ req, params, me }) => {
    const p = postById(Number(params[0]));
    if (!p || p.user_id !== me.id) throw new HttpError(404, "No encontramos esa publicación");
    const b = await c.body(req);
    if (typeof b.on !== "boolean") throw new HttpError(400, "Valor no válido");
    db.query("UPDATE posts SET archived = ?, pinned_at = CASE WHEN ? THEN NULL ELSE pinned_at END WHERE id = ?").run(b.on ? 1 : 0, b.on ? 1 : 0, p.id);
    return json({ post: view(postById(p.id)!, me) });
  });

  // ---------- feed ----------
  const score = (p: Row, now: number, reacts: number, comments: number) => (reacts * 3 + comments * 5 + 1) / Math.pow((now - p.created_at) / 3_600_000 + 2, 1.3);

  /** Intereses reales de la persona (no solo a quién sigue): etiquetas de las publicaciones con las
   *  que de verdad interactuó hace poco. Guardar pesa más que comentar, y comentar más que
   *  reaccionar — es una escalera de intención real (guardar algo para después dice mucho más que
   *  un simple toque de reacción), no un conteo plano de "me gusta". Esto es lo que hace que "Para
   *  ti" aprenda de tu comportamiento y no solo repita lo que ya es popular para todo el mundo. */
  function myInterestTags(userId: number): Map<string, number> {
    const weight = new Map<string, number>();
    const bump = (ids: number[], w: number) => {
      if (!ids.length) return;
      const rows = db.query(`SELECT tag FROM post_hashtags WHERE post_id IN (${ids.map(() => "?").join(",")})`).all(...ids) as Row[];
      for (const r of rows) weight.set(r.tag as string, (weight.get(r.tag as string) ?? 0) + w);
    };
    bump((db.query("SELECT post_id FROM post_saves WHERE user_id = ? ORDER BY created_at DESC LIMIT 60").all(userId) as Row[]).map((r) => r.post_id as number), 3);
    bump((db.query("SELECT post_id FROM comments WHERE user_id = ? ORDER BY created_at DESC LIMIT 60").all(userId) as Row[]).map((r) => r.post_id as number), 2);
    bump((db.query("SELECT post_id FROM post_reactions WHERE user_id = ? ORDER BY created_at DESC LIMIT 60").all(userId) as Row[]).map((r) => r.post_id as number), 1);
    return weight;
  }

  /** Variación pequeña y estable (±10%) para que "Para ti" no muestre SIEMPRE el mismo orden exacto
   *  entre publicaciones de calidad parecida — la recompensa variable que hace que valga la pena
   *  volver a mirar. "Estable" es la parte importante: para un mismo `seed` (una sola sesión de
   *  feed, desde que se abre hasta que se recarga) el número es siempre el mismo para la misma
   *  publicación, así que recorrer varias páginas con scroll nunca repite ni se salta nada — solo
   *  cambia de verdad cuando se pide un `seed` nuevo (reload / deslizar para refrescar). Sin
   *  `seed` (compatibilidad con quien no lo manda) no hay variación: mismo orden de siempre. */
  function seededJitter(seed: string, id: number): number {
    let h = 2166136261;
    const s = `${seed}:${id}`;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return 0.9 + ((h >>> 0) / 4294967296) * 0.2;
  }

  /** "Para ti" se recalcula con la hora actual y con las publicaciones ya vistas: cada petición podría
   *  ordenar distinto, y entre páginas se repetirían o se saltarían publicaciones. Por eso la primera
   *  página guarda la lista de esa sesión (`seed`) y las siguientes salen de ahí. Vive en memoria, con
   *  caducidad y tope; si caduca o el servidor se reinicia, se recalcula como antes. */
  const FOR_YOU_SNAPSHOT_TTL = 6 * 3_600_000;
  const FOR_YOU_SNAPSHOT_MAX = 500;
  const forYouSnapshots = new Map<string, { ids: number[]; at: number }>();
  function rememberForYou(key: string, ids: number[], at: number) {
    forYouSnapshots.delete(key); // al volver a guardarla, pasa a ser la más reciente
    forYouSnapshots.set(key, { ids, at });
    while (forYouSnapshots.size > FOR_YOU_SNAPSHOT_MAX) forYouSnapshots.delete(forYouSnapshots.keys().next().value as string);
  }

  route("GET", "/api/feed", true, ({ url, me }) => {
    const tab = url.searchParams.get("tab") === "people" ? "following" : "foryou";
    const offset = Math.max(0, Math.floor(Number(url.searchParams.get("offset") ?? 0)) || 0);
    const seed = c.text(url.searchParams.get("seed") ?? "", 40); // una por sesión de feed, no por página (ver seededJitter)
    const now = Date.now();
    let list: Row[];
    let repostedBy: Map<number, Row | null> | null = null;
    // publicaciones que la persona marcó como "No me interesa": no vuelven a salir en ningún feed suyo
    const notInterested = new Set((db.query("SELECT post_id FROM post_not_interested WHERE user_id = ?").all(me.id) as Row[]).map((r) => r.post_id as number));
    const hush = c.quiet.ids(me.id, "posts"); // sus publicaciones silenciadas, y lo que esas personas comparten
    const snapKey = seed ? `${me.id}|${seed}` : "";
    const snap = tab === "following" || !snapKey || offset === 0 ? undefined : forYouSnapshots.get(snapKey);
    if (tab === "following") {
      // "Siguiendo": publicaciones de quien sigues, más las que alguien que sigues comparte
      // (repost) aunque no sigas a quien las publicó — igual que un retweet en el inicio de
      // Twitter. Si una publicación llega por las dos vías, manda la más reciente de las dos: casi
      // siempre el repost, que es justo lo que la hace sentir "nueva" otra vez en el feed.
      const organic = (db.query(`SELECT p.* FROM posts p WHERE p.hidden = 0 AND p.archived = 0 AND (p.user_id = ?1 OR p.user_id IN (SELECT followed_id FROM follows WHERE follower_id = ?1) OR p.id IN (SELECT x.post_id FROM post_collabs x WHERE x.accepted = 1 AND (x.user_id = ?1 OR x.user_id IN (SELECT followed_id FROM follows WHERE follower_id = ?1)))) ORDER BY p.id DESC LIMIT 300`).all(me.id) as Row[]).filter((p) => canSee(p, me) && !notInterested.has(p.id) && !hush.has(p.user_id));
      const repostRows = db.query(`SELECT pr.post_id AS post_id, pr.user_id AS reposter_id, pr.created_at AS repost_at FROM post_reposts pr WHERE pr.user_id IN (SELECT followed_id FROM follows WHERE follower_id = ?1) ORDER BY pr.created_at DESC LIMIT 300`).all(me.id) as Row[];
      const byId = new Map<number, { p: Row; at: number; by: Row | null }>();
      for (const p of organic) byId.set(p.id, { p, at: p.created_at, by: null });
      for (const r of repostRows) {
        if (notInterested.has(r.post_id as number) || hush.has(r.reposter_id as number)) continue;
        const p = postById(r.post_id as number);
        if (!p || p.archived || hush.has(p.user_id) || !canSee(p, me)) continue;
        const existing = byId.get(p.id);
        if (!existing || (r.repost_at as number) > existing.at) byId.set(p.id, { p, at: r.repost_at as number, by: c.userById(r.reposter_id as number) });
      }
      const merged = [...byId.values()].sort((a, b) => b.at - a.at || b.p.id - a.p.id);
      list = merged.map((x) => x.p);
      repostedBy = new Map(merged.map((x) => [x.p.id, x.by]));
    } else if (snap && now - snap.at < FOR_YOU_SNAPSHOT_TTL) {
      // siguientes páginas de una sesión que ya tiene lista guardada: la misma que la primera página
      list = snap.ids.map((id) => postById(id)).filter((p): p is Row => !!p && p.hidden === 0 && p.archived === 0 && p.audience === "everyone" && p.user_id !== me.id && canSee(p, me) && !notInterested.has(p.id) && !hush.has(p.user_id));
    } else {
      const seen = new Set((db.query("SELECT post_id FROM post_views WHERE user_id = ?").all(me.id) as Row[]).map((r) => r.post_id as number));
      const cand = (db.query("SELECT * FROM posts WHERE hidden = 0 AND archived = 0 AND audience = 'everyone' AND user_id != ? AND created_at > ? ORDER BY id DESC LIMIT 300").all(me.id, now - 30 * DAY) as Row[]).filter((p) => canSee(p, me) && !notInterested.has(p.id) && !hush.has(p.user_id));
      // etiquetas de todos los candidatos, en una sola consulta (no una por publicación) — y los
      // intereses reales de la persona, para que lo que de verdad le importa suba en el orden.
      const tagsByPost = new Map<number, string[]>();
      if (cand.length) {
        const ids = cand.map((p) => p.id);
        for (const r of db.query(`SELECT post_id, tag FROM post_hashtags WHERE post_id IN (${ids.map(() => "?").join(",")})`).all(...ids) as Row[]) {
          const arr = tagsByPost.get(r.post_id as number) ?? [];
          arr.push(r.tag as string);
          tagsByPost.set(r.post_id as number, arr);
        }
      }
      const interests = myInterestTags(me.id);
      const interestBoost = (p: Row) => {
        const tags = tagsByPost.get(p.id);
        if (!tags?.length) return 1;
        const hit = tags.reduce((s, t) => s + (interests.get(t) ?? 0), 0);
        return hit ? 1 + Math.min(hit / 10, 1.2) : 1; // tope +120%: un tema que te interesa pesa mucho, pero nunca tapa todo lo demás
      };
      // reacciones y comentarios de todos los candidatos en dos consultas agrupadas (antes, dos por publicación)
      const reactN = new Map<number, number>();
      const commentN = new Map<number, number>();
      if (cand.length) {
        const ids = cand.map((p) => p.id);
        const marks = ids.map(() => "?").join(",");
        for (const r of db.query(`SELECT post_id, COUNT(*) AS n FROM post_reactions WHERE post_id IN (${marks}) GROUP BY post_id`).all(...ids) as Row[]) reactN.set(r.post_id as number, r.n as number);
        for (const r of db.query(`SELECT post_id, COUNT(*) AS n FROM comments WHERE post_id IN (${marks}) AND filtered != 1 GROUP BY post_id`).all(...ids) as Row[]) commentN.set(r.post_id as number, r.n as number);
      }
      const scored = cand.map((p) => ({ p, s: score(p, now, reactN.get(p.id) ?? 0, commentN.get(p.id) ?? 0) * (seen.has(p.id) ? 0.05 : 1) * (iFollow(me.id, p.user_id) ? 1.5 : 1) * interestBoost(p) * (seed ? seededJitter(seed, p.id) : 1) }));
      scored.sort((a, b) => b.s - a.s || b.p.id - a.p.id);
      list = scored.map((x) => x.p);
      if (snapKey) rememberForYou(snapKey, list.map((p) => p.id), now);
    }
    if (url.searchParams.get("kind") === "video") list = list.filter((p) => p.kind === "video"); // el visor de vídeos
    const page = list.slice(offset, offset + PAGE);
    return json({ posts: page.map((p) => view(p, me, repostedBy?.get(p.id) ?? null)), next: offset + PAGE < list.length ? offset + PAGE : null, tab });
  });

  // Lo fijado (hasta 3) va siempre primero, como en Instagram; lo archivado nunca aparece aquí (solo
  // en "/api/archived-posts", y solo para quien lo publicó).
  route("GET", "/api/users/:username/posts", true, ({ params, url, me }) => {
    const u = c.userByName(decodeURIComponent(params[0]));
    if (!u || (u.id !== me.id && c.blockedEither(u.id, me.id))) return json({ posts: [], next: null });
    const offset = Math.max(0, Math.floor(Number(url.searchParams.get("offset") ?? 0)) || 0);
    // 24-dic: filtro opcional por tipo (`?kind=media`/`?kind=text`), pedido para las pestañas
    // "Publicaciones"/"Textos" del perfil (cada pestaña pinta solo su propio tipo, nunca las dos
    // mezcladas) — filtrado AQUÍ, antes de paginar, para que "Ver más" en la pestaña de Textos no
    // gaste páginas enteras trayendo solo fotos que luego se descartan sin mostrar nada nuevo.
    const kindFilter = url.searchParams.get("kind");
    if (kindFilter === "reposts") {
      const shared = (db.query("SELECT p.* FROM post_reposts r JOIN posts p ON p.id = r.post_id WHERE r.user_id = ? AND p.archived = 0 ORDER BY r.created_at DESC, r.rowid DESC").all(u.id) as Row[]).filter((p) => canSee(p, me));
      return json({ posts: shared.slice(offset, offset + 18).map((p) => view(p, me)), next: offset + 18 < shared.length ? offset + 18 : null });
    }
    // Donde le han etiquetado: son publicaciones de otras personas, así que manda lo que cada una deje ver.
    const tagged = () => (c.publicUser(u, me) as { limited?: boolean }).limited ? []
      : (db.query("SELECT p.* FROM post_tags t JOIN posts p ON p.id = t.post_id WHERE t.user_id = ? AND p.archived = 0 ORDER BY p.id DESC").all(u.id) as Row[]).filter((p) => canSee(p, me));
    if (kindFilter === "tagged") {
      const list = tagged();
      return json({ posts: list.slice(offset, offset + 18).map((p) => view(p, me)), next: offset + 18 < list.length ? offset + 18 : null });
    }
    let all = (db.query("SELECT *, CASE WHEN user_id = ?1 THEN pinned_at END AS my_pin FROM posts WHERE (user_id = ?1 OR id IN (SELECT post_id FROM post_collabs WHERE user_id = ?1 AND accepted = 1)) AND archived = 0 ORDER BY (my_pin IS NULL), my_pin DESC, id DESC").all(u.id) as Row[]).filter((p) => canSee(p, me));
    const texts = all.reduce((n, p) => n + Number(p.kind === "text"), 0);
    if (kindFilter === "text") all = all.filter((p) => p.kind === "text");
    else if (kindFilter === "video") all = all.filter((p) => p.kind === "video");
    else if (kindFilter === "media") all = all.filter((p) => p.kind !== "text");
    // La primera página dice qué otras pestañas tienen algo dentro: las vacías no se enseñan.
    const has = kindFilter === "media" && !offset ? { video: all.some((p) => p.kind === "video"), tagged: tagged().length > 0, text: texts > 0, reposts: !!db.query("SELECT 1 FROM post_reposts WHERE user_id = ? LIMIT 1").get(u.id) } : undefined;
    return json({ posts: all.slice(offset, offset + 18).map((p) => view(p, me)), next: offset + 18 < all.length ? offset + 18 : null, has });
  });

  /** Quitarme de una publicación donde me etiquetaron: la publicación sigue igual, solo desaparece mi nombre. */
  route("DELETE", "/api/posts/:id/tag", true, ({ params, me }) => {
    const gone = db.query("DELETE FROM post_tags WHERE post_id = ? AND user_id = ?").run(Number(params[0]), me.id).changes;
    if (!gone) throw new HttpError(404, "No estás en esa publicación");
    return json({ ok: true });
  });

  /** Publicaciones archivadas: solo quien las publicó puede verlas (para desarchivarlas). */
  route("GET", "/api/archived-posts", true, ({ url, me }) => {
    const offset = Math.max(0, Math.floor(Number(url.searchParams.get("offset") ?? 0)) || 0);
    const all = db.query("SELECT * FROM posts WHERE user_id = ? AND archived = 1 ORDER BY id DESC").all(me.id) as Row[];
    return json({ posts: all.slice(offset, offset + 18).map((p) => view(p, me)), next: offset + 18 < all.length ? offset + 18 : null });
  });

  /** Etiquetas en tendencia (sin saber el nombre de antemano): cuenta publicaciones con cada
   *  etiqueta en los últimos 7 días, contando solo las que de verdad puede ver quien pregunta (la
   *  misma regla `canSee` que el resto del feed — bloqueos, privacidad), para no filtrar que
   *  existe una etiqueta de alguien a quien no puedes ver. No es un algoritmo de verdad (nada de
   *  pesos por interacción ni personalización), solo un conteo simple y honesto.
   *  Cuidado de orden de rutas (ya costó un bug real antes en este proyecto, ver
   *  "/api/stories/archive"): esta ruta literal va ANTES que "/api/hashtags/:tag" con comodín, para
   *  que "trending" no se trague como si fuera una etiqueta. */
  route("GET", "/api/hashtags/trending", true, ({ me }) => {
    const since = Date.now() - 7 * DAY;
    // 22-dic: suma también las #etiquetas usadas dentro de un COMENTARIO (comment_hashtags), no solo
    // en el pie de foto — antes solo contaban estas últimas, aunque el cliente ya pintaba las de
    // comentario como enlaces desde hacía tiempo.
    const rows = (db.query(
      `SELECT h.tag AS tag, p.* FROM post_hashtags h JOIN posts p ON p.id = h.post_id WHERE p.created_at > ?
       UNION ALL
       SELECT h.tag AS tag, p.* FROM comment_hashtags h JOIN posts p ON p.id = h.post_id WHERE p.created_at > ?
       ORDER BY id DESC LIMIT 3000`
    ).all(since, since) as (Row & { tag: string })[]).filter((p) => canSee(p, me));
    const counts = new Map<string, number>();
    for (const r of rows) counts.set(r.tag, (counts.get(r.tag) ?? 0) + 1);
    const trending = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20).map(([tag, count]) => ({ tag, count, label: hashtagLabel(tag, rows.filter((r) => r.tag === tag).map((r) => String(r.caption ?? ""))) }));
    return json({ trending });
  });

  /** Buscar en lo que dicen las publicaciones (y en su lugar), sin tildes: deben estar todas las palabras. Se recorre de lo más
   *  nuevo a lo más viejo y solo salen las que esa persona puede ver; `next` es desde dónde seguir. */
  route("GET", "/api/search/posts", true, ({ url, me }) => {
    const words = foldText((url.searchParams.get("q") ?? "").trim().slice(0, 80)).split(/\s+/).filter(Boolean).slice(0, 6);
    if (words.join("").length < 2) return json({ posts: [], next: null });
    const like = words.map((w) => `%${w.replace(/[\\%_]/g, (x) => `\\${x}`)}%`);
    const where = words.map(() => `${foldSql("caption")} || ' ' || ${foldSql("COALESCE(location, '')")} LIKE ? ESCAPE '\\'`).join(" AND ");
    const find = db.query(`SELECT * FROM posts WHERE id < ? AND hidden = 0 AND archived = 0 AND ${where} ORDER BY id DESC LIMIT 60`);
    const found: Row[] = [];
    let before = Number(url.searchParams.get("before")) || Number.MAX_SAFE_INTEGER;
    for (let round = 0; round < 5 && found.length <= PAGE; round++) {
      const rows = find.all(before, ...like) as Row[];
      found.push(...rows.filter((p) => canSee(p, me)));
      if (rows.length < 60) { before = 0; break; }
      before = rows.at(-1)!.id;
    }
    const more = found.length > PAGE || before > 0;
    const posts = found.slice(0, PAGE);
    return json({ posts: posts.map((p) => view(p, me)), next: more ? (found.length > PAGE ? posts.at(-1)!.id : before) : null });
  });

  /** Publicaciones con una #etiqueta (estilo X/Instagram): la etiqueta se normaliza igual que al
   *  guardarla (minúscula, sin tildes), así que "#Música" y "#musica" encuentran lo mismo. Incluye
   *  tanto las etiquetas del pie de foto como las usadas dentro de cualquiera de sus comentarios
   *  (22-dic) — una publicación sin la etiqueta en su pie también puede "pertenecer" a ella si
   *  alguien la comentó con esa etiqueta, igual que ya pasa de forma visible en el cliente. */
  route("GET", "/api/hashtags/:tag", true, ({ params, url, me }) => {
    const tag = stripAccents(decodeURIComponent(params[0])).toLowerCase();
    const offset = Math.max(0, Math.floor(Number(url.searchParams.get("offset") ?? 0)) || 0);
    const rows = db.query(
      `SELECT p.* FROM post_hashtags h JOIN posts p ON p.id = h.post_id WHERE h.tag = ?
       UNION
       SELECT p.* FROM comment_hashtags h JOIN posts p ON p.id = h.post_id WHERE h.tag = ?
       ORDER BY id DESC LIMIT 500`
    ).all(tag, tag) as Row[];
    const all = rows.filter((p) => canSee(p, me));
    return json({ tag, label: hashtagLabel(tag, all.map((p) => String(p.caption ?? ""))), total: all.length, posts: all.slice(offset, offset + PAGE).map((p) => view(p, me)), next: offset + PAGE < all.length ? offset + PAGE : null });
  });

  /** "Guardados": sin ?collection=, la lista general (solo lo que no está en ninguna carpeta); con
   *  ?collection=<id>, el contenido de esa carpeta. */
  route("GET", "/api/saved", true, ({ url, me }) => {
    const col = url.searchParams.get("collection");
    // 2-ene: ?collection=all, «Todo»: lo guardado de todas las carpetas y de la lista general, lo último primero.
    if (col === "all") {
      const all = db.query("SELECT p.* FROM post_saves s JOIN posts p ON p.id = s.post_id WHERE s.user_id = ? ORDER BY s.created_at DESC, s.rowid DESC LIMIT 100").all(me.id) as Row[];
      return json({ posts: all.filter((p) => canSee(p, me)).map((p) => view(p, me)) });
    }
    const sql = col
      ? "SELECT p.* FROM post_saves s JOIN posts p ON p.id = s.post_id WHERE s.user_id = ? AND s.collection_id = ? ORDER BY s.created_at DESC LIMIT 100"
      : "SELECT p.* FROM post_saves s JOIN posts p ON p.id = s.post_id WHERE s.user_id = ? AND s.collection_id IS NULL ORDER BY s.created_at DESC LIMIT 100";
    const rows = (col ? db.query(sql).all(me.id, Number(col)) : db.query(sql).all(me.id)) as Row[];
    return json({ posts: rows.filter((p) => canSee(p, me)).map((p) => view(p, me)) });
  });

  // ---------- guardar, vistas ----------
  const toggle = (table: string, notify?: string) => async ({ req, params, me }: any) => {
    if (!likeLimit(String(me.id))) throw new HttpError(429, "Vas muy rápido, espera un momento");
    const p = postById(Number(params[0]));
    if (!p || !canSee(p, me)) throw new HttpError(404, "No encontramos esa publicación");
    const b = await c.body(req);
    if (typeof b.on !== "boolean") throw new HttpError(400, "Valor no válido");
    if (b.on) {
      const r = db.query(`INSERT OR IGNORE INTO ${table} (post_id, user_id, created_at) VALUES (?, ?, ?)`).run(p.id, me.id, Date.now());
      if (r.changes && notify && p.user_id !== me.id) c.push(p.user_id, { t: notify, post: p.id, from: { username: me.username, name: me.name } });
    } else db.query(`DELETE FROM ${table} WHERE post_id = ? AND user_id = ?`).run(p.id, me.id);
    return json({ on: b.on, count: num(`SELECT COUNT(*) AS n FROM ${table} WHERE post_id = ?`, p.id) });
  };
  /** Guardar (o quitar) una publicación, con carpeta opcional. Guardar de nuevo algo ya guardado solo
   *  cambia su carpeta (no hace falta quitarlo primero para moverlo de una a otra). */
  route("POST", "/api/posts/:id/save", true, async ({ req, params, me }) => {
    if (!likeLimit(String(me.id))) throw new HttpError(429, "Vas muy rápido, espera un momento");
    const p = postById(Number(params[0]));
    if (!p || !canSee(p, me)) throw new HttpError(404, "No encontramos esa publicación");
    const b = await c.body(req);
    if (typeof b.on !== "boolean") throw new HttpError(400, "Valor no válido");
    let collectionId: number | null = null;
    if (b.on) {
      if (b.collectionId !== undefined && b.collectionId !== null) {
        const col = db.query("SELECT * FROM collections WHERE id = ? AND user_id = ?").get(Number(b.collectionId), me.id) as Row | null;
        if (!col) throw new HttpError(404, "No encontramos esa colección");
        collectionId = col.id as number;
      }
      db.query("INSERT INTO post_saves (post_id, user_id, collection_id, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(post_id, user_id) DO UPDATE SET collection_id = excluded.collection_id").run(p.id, me.id, collectionId, Date.now());
    } else db.query("DELETE FROM post_saves WHERE post_id = ? AND user_id = ?").run(p.id, me.id);
    return json({ on: b.on, count: num("SELECT COUNT(*) AS n FROM post_saves WHERE post_id = ?", p.id) });
  });

  // ---------- colecciones (carpetas de "Guardados") ----------
  route("GET", "/api/collections", true, ({ me }) => {
    const rows = db.query("SELECT * FROM collections WHERE user_id = ? ORDER BY created_at DESC").all(me.id) as Row[];
    // cuántos guardados tiene cada carpeta, en una sola consulta (antes, una por carpeta)
    const counts = new Map((db.query("SELECT collection_id, COUNT(*) AS n FROM post_saves WHERE collection_id IN (SELECT id FROM collections WHERE user_id = ?) GROUP BY collection_id").all(me.id) as Row[]).map((r) => [r.collection_id as number, r.n as number]));
    return json({ collections: rows.map((r) => ({ id: r.id, name: r.name, count: counts.get(r.id as number) ?? 0 })) });
  });
  route("POST", "/api/collections", true, async ({ req, me }) => {
    const b = await c.body(req);
    const name = c.text(b.name, 40);
    if (!name) throw new HttpError(400, "Ponle un nombre a la colección");
    if (num("SELECT COUNT(*) AS n FROM collections WHERE user_id = ?", me.id) >= 50) throw new HttpError(400, "Ya tienes 50 colecciones, el máximo");
    const r = db.query("INSERT INTO collections (user_id, name, created_at) VALUES (?, ?, ?)").run(me.id, name, Date.now());
    return json({ collection: { id: Number(r.lastInsertRowid), name, count: 0 } }, 201);
  });
  route("PATCH", "/api/collections/:id", true, async ({ req, params, me }) => {
    const col = db.query("SELECT * FROM collections WHERE id = ? AND user_id = ?").get(Number(params[0]), me.id) as Row | null;
    if (!col) throw new HttpError(404, "No encontramos esa colección");
    const b = await c.body(req);
    const name = c.text(b.name, 40);
    if (!name) throw new HttpError(400, "Ponle un nombre a la colección");
    db.query("UPDATE collections SET name = ? WHERE id = ?").run(name, col.id);
    return json({ ok: true });
  });
  route("DELETE", "/api/collections/:id", true, ({ params, me }) => {
    const col = db.query("SELECT * FROM collections WHERE id = ? AND user_id = ?").get(Number(params[0]), me.id) as Row | null;
    if (!col) throw new HttpError(404, "No encontramos esa colección");
    // se borra la carpeta, no lo guardado dentro: vuelve a la lista general "Guardados"
    db.query("DELETE FROM collections WHERE id = ?").run(col.id);
    return json({ ok: true });
  });

  // ---------- repost: compartir la publicación de otra persona a tu propio feed, con tu crédito ----------
  // Distinto de "enviar a un chat" (openShare/sharedPostEl): esto la hace aparecer en el feed
  // "Siguiendo" de quien te sigue a ti, igual que un retweet — no duplica la publicación, solo
  // la asocia a quien la comparte; se borra sola si se quita el repost o se borra la publicación.
  route("POST", "/api/posts/:id/repost", true, async ({ req, params, me }) => {
    if (!likeLimit(String(me.id))) throw new HttpError(429, "Vas muy rápido, espera un momento");
    const p = postById(Number(params[0]));
    if (!p || !canSee(p, me)) throw new HttpError(404, "No encontramos esa publicación");
    if (p.user_id === me.id) throw new HttpError(400, "No puedes compartir tu propia publicación");
    const b = await c.body(req);
    if (typeof b.on !== "boolean") throw new HttpError(400, "Valor no válido");
    if (b.on) {
      const r = db.query("INSERT OR IGNORE INTO post_reposts (post_id, user_id, created_at) VALUES (?, ?, ?)").run(p.id, me.id, Date.now());
      // 24-dic: antes solo mandaba el toast en vivo (que el cliente tampoco sabía reconocer); ahora
      // también queda guardado en la "Actividad" durable, como ya pasa con reaccionar y comentar.
      if (r.changes) { c.push(p.user_id, { t: "postrepost", post: p.id, from: { username: me.username, name: me.name } }); c.notify(p.user_id, "repost", me.id, { postId: p.id }); }
    } else db.query("DELETE FROM post_reposts WHERE post_id = ? AND user_id = ?").run(p.id, me.id);
    return json({ post: view(p, me) });
  });

  // ---------- "No me interesa": deja de ver esta publicación concreta en cualquiera de tus feeds ----------
  // A propósito, de alcance simple y honesto: solo oculta esta publicación puntual (no "aprende" ni
  // intenta adivinar contenido parecido — eso necesitaría señales que esta app todavía no tiene).
  route("POST", "/api/posts/:id/not-interested", true, ({ params, me }) => {
    const p = postById(Number(params[0]));
    if (!p || !canSee(p, me)) throw new HttpError(404, "No encontramos esa publicación");
    if (p.user_id === me.id) throw new HttpError(400, "No puedes marcar tu propia publicación");
    db.query("INSERT OR IGNORE INTO post_not_interested (post_id, user_id, created_at) VALUES (?, ?, ?)").run(p.id, me.id, Date.now());
    return json({ ok: true });
  });

  route("POST", "/api/posts/:id/view", true, ({ params, me }) => {
    const p = postById(Number(params[0]));
    if (p && canSee(p, me)) db.query("INSERT OR IGNORE INTO post_views (post_id, user_id) VALUES (?, ?)").run(p.id, me.id);
    return json({ ok: true });
  });

  // ---------- reacciones con sticker (propio o del catálogo) sobre una publicación ----------
  /** Reaccionar, cambiar de sticker o quitar la reacción (sticker: null). Una reacción por persona y publicación. */
  route("POST", "/api/posts/:id/react", true, async ({ req, params, me }) => {
    if (!likeLimit(String(me.id))) throw new HttpError(429, "Vas muy rápido, espera un momento");
    const p = postById(Number(params[0]));
    if (!p || !canSee(p, me)) throw new HttpError(404, "No encontramos esa publicación");
    const b = await c.body(req);
    if (b.sticker !== null && typeof b.sticker !== "string") throw new HttpError(400, "Valor no válido");
    if (b.sticker === null) {
      db.query("DELETE FROM post_reactions WHERE post_id = ? AND user_id = ?").run(p.id, me.id);
    } else {
      c.checkReactionSticker(b.sticker, me);
      const prev = db.query("SELECT 1 FROM post_reactions WHERE post_id = ? AND user_id = ?").get(p.id, me.id);
      db.query("INSERT INTO post_reactions (post_id, user_id, sticker, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(post_id, user_id) DO UPDATE SET sticker = excluded.sticker, created_at = excluded.created_at").run(p.id, me.id, b.sticker, Date.now());
      if (!prev && p.user_id !== me.id) { c.push(p.user_id, { t: "postreact", post: p.id, from: { username: me.username, name: me.name } }); c.notify(p.user_id, "react", me.id, { postId: p.id }); }
    }
    return json({ reactions: reactionSummary(p.id, me, p.user_id, p.hide_likes === 1) });
  });
  /** Quién ha reaccionado y con qué sticker, más recientes primero (para el listado al tocar el resumen). */
  route("GET", "/api/posts/:id/reactions", true, ({ params, me }) => {
    const p = postById(Number(params[0]));
    if (!p || !canSee(p, me)) throw new HttpError(404, "No encontramos esa publicación");
    const rows = (db.query("SELECT * FROM post_reactions WHERE post_id = ? ORDER BY created_at DESC LIMIT 200").all(p.id) as Row[]).filter((r) => r.user_id === me.id || !c.blockedEither(r.user_id, me.id));
    // con iFollow, para poder seguir desde la lista (como en Instagram); null en la fila propia
    return json({ reactions: rows.map((r) => ({ user: { ...c.publicUser(c.userById(r.user_id)!, me), iFollow: r.user_id === me.id ? null : iFollow(me.id, r.user_id as number) }, sticker: r.sticker as string })) });
  });

  // ---------- comentarios ----------
  /** @menciones dentro de un comentario (igual que en el pie de foto, ver `saveMentionsAndTags`):
   *  se guardan en `comment_mentions` al crear el comentario (nunca se editan, los comentarios no
   *  se pueden editar) y avisan a cada persona mencionada, salvo a quien ya recibe aviso por ser
   *  autor/a de la publicación o del comentario padre (ver llamada en la ruta de abajo). */
  function saveCommentMentions(commentId: number, postId: number, me: Row, body: string, exclude: Set<number>) {
    let n = 0;
    for (const name of parseMentions(body)) {
      if (n >= MAX_MENTIONS) break;
      const u = c.userByName(name);
      if (!u || u.id === me.id || !c.canTag(u, me)) continue;
      db.query("INSERT OR IGNORE INTO comment_mentions (comment_id, user_id) VALUES (?, ?)").run(commentId, u.id);
      n++;
      if (exclude.has(u.id)) continue; // ya avisada por otro motivo (autora de la publicación o del comentario padre)
      c.push(u.id, { t: "commentmention", post: postId, from: { username: me.username, name: me.name } });
      c.notify(u.id, "mention", me.id, { postId, commentId });
    }
  }
  /** #etiquetas dentro de un comentario, igual que `saveMentionsAndTags` lo hace para el pie de
   *  foto — sin aviso (una etiqueta no notifica a nadie, solo sirve para descubrir), solo guardado
   *  para que la publicación aparezca en tendencias y en la página de esa etiqueta. */
  function saveCommentHashtags(commentId: number, postId: number, body: string) {
    for (const tag of parseHashtags(body)) db.query("INSERT OR IGNORE INTO comment_hashtags (comment_id, post_id, tag) VALUES (?, ?, ?)").run(commentId, postId, tag);
  }
  const commentView = (r: Row, me: Row, post: Row) => {
    const u = c.userById(r.user_id);
    const mentions = (db.query("SELECT user_id FROM comment_mentions WHERE comment_id = ?").all(r.id) as Row[])
      .map((m) => c.userById(m.user_id))
      .filter((mu): mu is Row => !!mu && !c.blockedEither(mu.id, me.id))
      .map((mu) => mu.username as string);
    return {
      id: r.id,
      parentId: r.parent_id,
      user: u ? c.publicUser(u, me) : null,
      body: r.body,
      mentions,
      at: r.created_at,
      likes: num("SELECT COUNT(*) AS n FROM comment_likes WHERE comment_id = ?", r.id),
      liked: !!db.query("SELECT 1 FROM comment_likes WHERE comment_id = ? AND user_id = ?").get(r.id, me.id),
      mine: r.user_id === me.id,
      canDelete: r.user_id === me.id || post.user_id === me.id,
      byAuthor: r.user_id === post.user_id,
      likedByAuthor: r.user_id !== post.user_id && !!db.query("SELECT 1 FROM comment_likes WHERE comment_id = ? AND user_id = ?").get(r.id, post.user_id),
      pinned: post.pinned_comment_id === r.id,
    };
  };
  /** Fijar el mejor comentario arriba del todo (uno solo, y solo de nivel superior — una respuesta no se puede fijar). */
  route("POST", "/api/posts/:id/comments/:cid/pin", true, async ({ req, params, me }) => {
    const p = postById(Number(params[0]));
    if (!p || p.user_id !== me.id) throw new HttpError(404, "No encontramos esa publicación");
    const b = await c.body(req);
    if (typeof b.on !== "boolean") throw new HttpError(400, "Valor no válido");
    if (b.on) {
      const cm = db.query("SELECT * FROM comments WHERE id = ? AND post_id = ?").get(Number(params[1]), p.id) as Row | null;
      if (!cm) throw new HttpError(404, "No encontramos ese comentario");
      if (cm.parent_id) throw new HttpError(400, "Solo se puede fijar un comentario de nivel superior");
      db.query("UPDATE posts SET pinned_comment_id = ? WHERE id = ?").run(cm.id, p.id);
    } else db.query("UPDATE posts SET pinned_comment_id = NULL WHERE id = ?").run(p.id);
    return json({ ok: true });
  });
  route("GET", "/api/posts/:id/comments", true, ({ params, url, me }) => {
    const p = postById(Number(params[0]));
    if (!p || !canSee(p, me)) throw new HttpError(404, "No encontramos esa publicación");
    if (!p.comments_on) return json({ commentsOn: false, comments: [] });
    // los 400 más recientes, en orden de llegada; con `before` se piden los anteriores
    const before = Number(url.searchParams.get("before")) || Number.MAX_SAFE_INTEGER;
    const page = db.query("SELECT * FROM (SELECT * FROM comments WHERE post_id = ? AND id < ? ORDER BY id DESC LIMIT 400) ORDER BY id").all(p.id, before) as Row[];
    // Palabras ocultas (server/hidden-words.ts): un comentario oculto lo sigue viendo quien lo escribió; quien publica, aparte.
    const owner = p.user_id === me.id;
    const wantHidden = owner && url.searchParams.get("hidden") === "1";
    const rows = page.filter((r) => (r.user_id === me.id || !c.blockedEither(r.user_id, me.id)) && (wantHidden ? r.filtered === 1 : r.filtered !== 1 || r.user_id === me.id));
    let list = rows.map((r) => commentView(r, me, p));
    if (url.searchParams.get("sort") === "top") {
      const top = list.filter((x) => !x.parentId).sort((a, b) => b.likes - a.likes || a.id - b.id);
      list = [...top, ...list.filter((x) => x.parentId)];
    }
    // el comentario fijado por el autor va siempre primero, gane quien gane por "me gusta" u orden
    if (p.pinned_comment_id) {
      const i = list.findIndex((x) => x.id === p.pinned_comment_id);
      if (i > 0) list = [list[i], ...list.slice(0, i), ...list.slice(i + 1)];
    }
    return json({ commentsOn: true, comments: list, more: page.length === 400, total: num("SELECT COUNT(*) AS n FROM comments WHERE post_id = ? AND filtered != 1", p.id), ...(owner ? { hidden: num("SELECT COUNT(*) AS n FROM comments WHERE post_id = ? AND filtered = 1", p.id) || undefined } : {}) });
  });
  /** Mostrar un comentario que ocultaron las palabras: solo quien publicó, y ya no se vuelve a ocultar. */
  route("POST", "/api/comments/:id/show", true, ({ params, me }) => {
    const { r, p } = commentOf(params[0], me);
    if (p.user_id !== me.id) throw new HttpError(403, "Solo puede hacerlo quien publicó");
    db.query("UPDATE comments SET filtered = 2 WHERE id = ?").run(r.id);
    return json({ ok: true });
  });
  route("POST", "/api/posts/:id/comments", true, async ({ req, params, me }) => {
    if (!commentLimit(String(me.id))) throw new HttpError(429, "Estás comentando muy rápido, espera un momento");
    const p = postById(Number(params[0]));
    if (!p || !canSee(p, me)) throw new HttpError(404, "No encontramos esa publicación");
    if (!p.comments_on) throw new HttpError(403, "Los comentarios están desactivados");
    const b = await c.body(req);
    const t = c.text(b.body, COMMENT_MAX);
    if (!t) throw new HttpError(400, "Escribe un comentario");
    if (LINK_RE.test(t)) throw new HttpError(400, "Por seguridad, no se pueden poner enlaces en los comentarios");
    c.checkSticker(t, me); // un comentario puede ser un sticker
    let parent: Row | null = null;
    if (b.parentId !== undefined && b.parentId !== null) {
      parent = db.query("SELECT * FROM comments WHERE id = ? AND post_id = ?").get(Number(b.parentId) || 0, p.id) as Row | null;
      if (!parent) throw new HttpError(400, "Ese comentario ya no existe");
      if (parent.parent_id) parent = db.query("SELECT * FROM comments WHERE id = ?").get(parent.parent_id) as Row; // las respuestas se agrupan en un nivel
      if (c.blockedEither(parent.user_id, me.id)) throw new HttpError(403, "No puedes responder a este comentario");
    }
    const r = db.query("INSERT INTO comments (post_id, user_id, parent_id, body, created_at) VALUES (?, ?, ?, ?, ?)").run(p.id, me.id, parent ? parent.id : null, t, Date.now());
    const row = db.query("SELECT * FROM comments WHERE id = ?").get(Number(r.lastInsertRowid)) as Row;
    if (p.user_id !== me.id && c.hiddenWords.hits(p.user_id as number, t)) {
      // no avisa a nadie ni cuenta; a quien lo escribe no se le dice
      db.query("UPDATE comments SET filtered = 1 WHERE id = ?").run(row.id);
      return json({ comment: commentView(row, me, p), total: num("SELECT COUNT(*) AS n FROM comments WHERE post_id = ? AND filtered != 1", p.id) }, 201);
    }
    const from = { username: me.username, name: me.name };
    if (p.user_id !== me.id) { c.push(p.user_id, { t: "postcomment", post: p.id, from }); c.notify(p.user_id, "comment", me.id, { postId: p.id, commentId: row.id }); }
    if (parent && parent.user_id !== me.id && parent.user_id !== p.user_id) { c.push(parent.user_id, { t: "postcomment", post: p.id, from, reply: true }); c.notify(parent.user_id, "comment", me.id, { postId: p.id, commentId: row.id }); }
    saveCommentMentions(row.id, p.id, me, t, new Set([p.user_id, ...(parent ? [parent.user_id] : [])]));
    saveCommentHashtags(row.id, p.id, t);
    return json({ comment: commentView(row, me, p), total: num("SELECT COUNT(*) AS n FROM comments WHERE post_id = ? AND filtered != 1", p.id) }, 201);
  });
  const commentOf = (id: string, me: Row) => {
    const r = db.query("SELECT * FROM comments WHERE id = ?").get(Number(id)) as Row | null;
    const p = r ? postById(r.post_id) : null;
    if (!r || !p || !canSee(p, me)) throw new HttpError(404, "No encontramos ese comentario");
    return { r, p };
  };
  route("DELETE", "/api/comments/:id", true, ({ params, me }) => {
    const { r, p } = commentOf(params[0], me);
    if (r.user_id !== me.id && p.user_id !== me.id && me.is_admin !== 1) throw new HttpError(403, "No puedes borrar este comentario");
    db.query("DELETE FROM comments WHERE id = ?").run(r.id);
    return json({ ok: true, total: num("SELECT COUNT(*) AS n FROM comments WHERE post_id = ? AND filtered != 1", p.id) });
  });
  route("POST", "/api/comments/:id/like", true, async ({ req, params, me }) => {
    if (!likeLimit(String(me.id))) throw new HttpError(429, "Vas muy rápido, espera un momento");
    const { r } = commentOf(params[0], me);
    const b = await c.body(req);
    if (typeof b.on !== "boolean") throw new HttpError(400, "Valor no válido");
    if (b.on) db.query("INSERT OR IGNORE INTO comment_likes (comment_id, user_id) VALUES (?, ?)").run(r.id, me.id);
    else db.query("DELETE FROM comment_likes WHERE comment_id = ? AND user_id = ?").run(r.id, me.id);
    return json({ on: b.on, count: num("SELECT COUNT(*) AS n FROM comment_likes WHERE comment_id = ?", r.id) });
  });
  // 21-dic: antes esto no dejaba elegir motivo ni escribir qué pasó — el admin solo veía el
  // comentario en sí, sin ningún contexto de la persona que denunció. Pedido directo de la persona
  // ("tienen que haber pruebas y cosas... se tiene que ver a fondo"): mismo motivo+detalle que
  // denunciar a una persona, y el texto del comentario queda guardado como prueba aunque se borre
  // después (target_kind/content_id apuntan a él para poder verlo en contexto si sigue existiendo).
  route("POST", "/api/comments/:id/report", true, async ({ req, params, me }) => {
    if (!reportLimit(String(me.id))) throw new HttpError(429, "Has enviado muchas denuncias seguidas, espera un poco");
    const { r } = commentOf(params[0], me);
    if (r.user_id === me.id) throw new HttpError(400, "Es tu propio comentario");
    const b = await c.body(req);
    if (!c.reportReasons.includes(b.reason)) throw new HttpError(400, "Elige un motivo");
    db
      .query(
        "INSERT INTO reports (reporter_id, target_id, message_body, reason, detail, created_at, target_kind, content_id) VALUES (?, ?, ?, ?, ?, ?, 'comment', ?)",
      )
      .run(me.id, r.user_id, r.body, b.reason, c.text(b.detail, 300), Date.now(), r.id);
    return json({ ok: true }, 201);
  });

  // ---------- denunciar una publicación: con 3 personas distintas se oculta sola ----------
  // 21-dic: mismo cambio que en comentarios (motivo + detalle reales, no un clic ciego) y, si la
  // publicación es de foto, se guarda una copia de la imagen como prueba en el momento de denunciar
  // (no un enlace a la foto real, que podría borrarse o editarse después) — así quien administra ve
  // de verdad qué se denunció, no solo el pie de foto.
  route("POST", "/api/posts/:id/report", true, async ({ req, params, me }) => {
    if (!reportLimit(String(me.id))) throw new HttpError(429, "Has enviado muchas denuncias seguidas, espera un poco");
    const p = postById(Number(params[0]));
    if (!p || !canSee(p, me)) throw new HttpError(404, "No encontramos esa publicación");
    if (p.user_id === me.id) throw new HttpError(400, "Es tu propia publicación");
    const b = await c.body(req);
    if (!c.reportReasons.includes(b.reason)) throw new HttpError(400, "Elige un motivo");
    const r = db.query("INSERT OR IGNORE INTO post_reports (post_id, reporter_id, created_at) VALUES (?, ?, ?)").run(p.id, me.id, Date.now());
    if (r.changes) {
      let evidenceMime: string | null = null;
      let evidenceImage: Uint8Array | null = null;
      if (p.kind === "image") {
        const img = db.query("SELECT data FROM post_images WHERE post_id = ? ORDER BY position LIMIT 1").get(p.id) as Row | null;
        if (img) { evidenceMime = p.mime as string; evidenceImage = img.data as Uint8Array; }
      }
      db
        .query(
          "INSERT INTO reports (reporter_id, target_id, message_body, reason, detail, created_at, target_kind, content_id, evidence_mime, evidence_image) VALUES (?, ?, ?, ?, ?, ?, 'post', ?, ?, ?)",
        )
        .run(me.id, p.user_id, p.caption, b.reason, c.text(b.detail, 300), Date.now(), p.id, evidenceMime, evidenceImage);
    }
    const n = num("SELECT COUNT(*) AS n FROM post_reports WHERE post_id = ?", p.id);
    if (n >= HIDE_AT) db.query("UPDATE posts SET hidden = 1 WHERE id = ?").run(p.id);
    return json({ ok: true, hidden: n >= HIDE_AT }, 201);
  });

  /** Un mensaje ":post:id:" comparte una publicación: debe existir y poder verla quien la comparte. */
  const checkShare = (msg: string, me: Row) => {
    const m = SHARE_RE.exec(msg);
    if (!m) return;
    const p = postById(Number(m[1]));
    if (!p || !canSee(p, me)) throw new HttpError(400, "Esa publicación ya no está disponible");
  };
  /** Para "Compartir en tu historia": la misma regla de visibilidad que cualquier otra forma de compartir. */
  const canSeePost = (postId: number, me: Row) => {
    const p = postById(postId);
    return !!p && canSee(p, me);
  };
  /** Encuestas que terminan: se avisa a quien la publicó y a quienes votaron y todavía pueden verla. */
  const sweepPolls = (now?: number) => polls.sweep((id, voters) => {
    const p = db.query("SELECT * FROM posts WHERE id = ? AND hidden = 0 AND archived = 0").get(id) as Row | null;
    if (!p) return;
    for (const uid of new Set([p.user_id as number, ...voters])) {
      const u = c.userById(uid);
      if (u && canSee(p, u)) { c.notify(uid, "pollend", p.user_id, { postId: id }); c.push(uid, { t: "pollend", post: id }); }
    }
  }, now);
  return { checkShare, canSeePost, sweepPolls };
}
