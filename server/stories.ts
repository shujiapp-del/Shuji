// Historias de 24 horas (texto sobre degradado, foto o vídeo), con quién las ve, vistas y reacciones.
// Respeta bloqueos, el modo fantasma (no deja vista) y la privacidad del perfil.
import { nextId } from "./ids";
import type { Database } from "bun:sqlite";
import { copyFileSync, existsSync, mkdirSync, readdirSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { VIDEO_MAX_BYTES, clipOf, convertLater, videoFileResponse, videoKind } from "./posts";
import { lookupSong, parseSongUrl } from "./songlinks";

type Row = Record<string, any>;
const DAY = 86_400_000;
export const STORY_LIFE = DAY;
// Fondos de las historias de texto. Los paisajes (web/img/historias) son los de ahora; los de
// colores planos se quedan válidos para las historias que ya existen.
export const STORY_BACKGROUNDS = ["amanecer", "noche", "bosque", "costa", "dunas", "nieve", "indigo", "sunset", "ocean", "forest", "rose", "night"];
export const STORY_REACTIONS = ["❤️", "🔥", "😂", "😮", "👏", "😢"];
export const STORY_AUDIENCES = ["everyone", "followers", "contacts", "close"];
const MAX_CLOSE = 200;
const IMAGE_MAX_BYTES = 700 * 1024;
const IMAGE_MAX_PX = 1920;
const MAX_ACTIVE = 20;
/** Duración máxima de una historia en vídeo. El servidor no decodifica el vídeo, así que esto lo comprueba la app
 *  al elegirlo y el visor nunca reproduce más de esto (aunque alguien suba uno más largo saltándose la app). */
export const STORY_VIDEO_MAX_SECS = 60;
const MAX_MENTIONS = 5;
const ARCHIVE_DAYS = 90;
const MAX_HIGHLIGHTS = 10;
const MAX_HL_ITEMS = 30;
/** @usuario dentro de un texto (mismo formato que los nombres de usuario). */
const MENTION_RE = /(?<![a-z0-9._])@([a-z0-9._]{3,20})/gi;
export function parseMentions(...texts: string[]): string[] {
  const out: string[] = [];
  for (const t of texts) for (const m of t.matchAll(MENTION_RE)) {
    const name = m[1].toLowerCase().replace(/\.+$/, "");
    if (name.length >= 3 && !out.includes(name)) out.push(name);
  }
  return out;
}

export interface StoriesContext {
  db: Database;
  route: (method: string, path: string, auth: boolean, fn: (c: any) => Promise<Response> | Response) => void;
  json: (data: unknown, status?: number) => Response;
  body: (req: Request) => Promise<Row>;
  text: (v: unknown, max: number) => string;
  HttpError: new (status: number, message: string) => Error;
  push: (userId: number, payload: unknown) => void;
  /** Guarda en "Actividad" (menciones, reacciones, votos y republicaciones de historias —
   *  agrupadas salvo la mención, igual que en server/app.ts). */
  notify: (userId: number, type: "storymention" | "storyreact" | "storyvote" | "storyrepost" | "storychain", actorId: number, extra?: { postId?: number }) => void;
  userById: (id: number) => Row | null;
  userByName: (name: string) => Row | null;
  publicUser: (u: Row, viewer: Row | null) => Row;
  blockedEither: (a: number, b: number) => boolean;
  hasChat: (a: number, b: number) => boolean;
  /** Si quien llama puede ver esa publicación (para "Compartir en tu historia"). */
  canSeePost: (postId: number, me: Row) => boolean;
  imageInfo: (b: Uint8Array) => { mime: string; w: number; h: number } | null;
  makeLimiter: (max: number, windowMs: number) => (key: string) => boolean;
  reportReasons: string[];
  fetchImpl?: typeof fetch;
  quiet: import("./quiet").QuietApi;
  /** ¿Puede `me` etiquetar o mencionar a `u`? */
  canTag: (u: Row, me: Row) => boolean;
  /** Carpeta de vídeos en disco (la misma de las publicaciones); los de historias se guardan como "story-<id>.<ext>". */
  mediaDir: string;
}

export function createStoriesSchema(db: Database) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS stories (
      id INTEGER PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind TEXT NOT NULL,
      text TEXT NOT NULL DEFAULT '',
      bg TEXT NOT NULL DEFAULT 'indigo',
      caption TEXT NOT NULL DEFAULT '',
      audience TEXT NOT NULL DEFAULT 'contacts',
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_stories_user ON stories (user_id, expires_at);
    CREATE TABLE IF NOT EXISTS story_images (
      story_id INTEGER PRIMARY KEY REFERENCES stories(id) ON DELETE CASCADE,
      mime TEXT NOT NULL,
      data BLOB NOT NULL
    );
    CREATE TABLE IF NOT EXISTS close_friends (
      owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      friend_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (owner_id, friend_id)
    );
    CREATE TABLE IF NOT EXISTS story_audio (
      story_id INTEGER PRIMARY KEY REFERENCES stories(id) ON DELETE CASCADE,
      mime TEXT NOT NULL,
      data BLOB NOT NULL
    );
    CREATE TABLE IF NOT EXISTS user_stickers (
      id INTEGER PRIMARY KEY,
      token TEXT NOT NULL UNIQUE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      mime TEXT NOT NULL,
      data BLOB NOT NULL,
      hidden INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_user_stickers ON user_stickers (user_id, id);
    CREATE TABLE IF NOT EXISTS sticker_audio (
      sticker_id INTEGER PRIMARY KEY REFERENCES user_stickers(id) ON DELETE CASCADE,
      mime TEXT NOT NULL,
      data BLOB NOT NULL,
      duration_ms INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sticker_favs (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      sticker_id INTEGER NOT NULL REFERENCES user_stickers(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, sticker_id)
    );
    CREATE TABLE IF NOT EXISTS sticker_reports (
      sticker_id INTEGER NOT NULL REFERENCES user_stickers(id) ON DELETE CASCADE,
      reporter_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (sticker_id, reporter_id)
    );
    CREATE TABLE IF NOT EXISTS story_votes (
      story_id INTEGER NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      widget INTEGER NOT NULL,
      choice TEXT NOT NULL,
      PRIMARY KEY (story_id, user_id, widget)
    );
    CREATE TABLE IF NOT EXISTS story_mentions (
      story_id INTEGER NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      PRIMARY KEY (story_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS story_prefs (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      archive INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS highlights (
      id INTEGER PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_highlights_user ON highlights (user_id);
    CREATE TABLE IF NOT EXISTS highlight_items (
      highlight_id INTEGER NOT NULL REFERENCES highlights(id) ON DELETE CASCADE,
      story_id INTEGER NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
      position INTEGER NOT NULL,
      PRIMARY KEY (highlight_id, story_id)
    );
    CREATE TABLE IF NOT EXISTS story_views (
      story_id INTEGER NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
      viewer_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      at INTEGER NOT NULL,
      reaction TEXT,
      PRIMARY KEY (story_id, viewer_id)
    );
    -- A quién le oculta la persona TODAS sus historias (como "Ocultar historia a" de Instagram):
    -- una lista propia que se gestiona una vez, no algo que se elige historia por historia.
    CREATE TABLE IF NOT EXISTS story_hides (
      owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      hidden_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (owner_id, hidden_id)
    );
  `);
  // columnas nuevas en bases ya creadas
  const cols = (db.query("PRAGMA table_info(stories)").all() as Row[]).map((r) => r.name);
  if (!cols.includes("clip")) db.exec("ALTER TABLE stories ADD COLUMN clip TEXT"); // el trozo elegido del vídeo, mientras no esté cortado
  if (!cols.includes("alt")) db.exec("ALTER TABLE stories ADD COLUMN alt TEXT NOT NULL DEFAULT ''");
  if (!cols.includes("chain")) db.exec("ALTER TABLE stories ADD COLUMN chain INTEGER; CREATE INDEX IF NOT EXISTS idx_stories_chain ON stories (chain)"); // «Añade la tuya»: la historia que empezó la cadena
  if (!cols.includes("spots")) db.exec("ALTER TABLE stories ADD COLUMN spots TEXT"); // dónde está cada mención en la imagen, para poder tocarla
  if (!cols.includes("widgets")) db.exec("ALTER TABLE stories ADD COLUMN widgets TEXT");
  if (!cols.includes("link_url")) db.exec("ALTER TABLE stories ADD COLUMN link_url TEXT");
  if (!cols.includes("link_label")) db.exec("ALTER TABLE stories ADD COLUMN link_label TEXT");
  if (!cols.includes("shared_post_id")) db.exec("ALTER TABLE stories ADD COLUMN shared_post_id INTEGER");
  if (!cols.includes("from_user_id")) db.exec("ALTER TABLE stories ADD COLUMN from_user_id INTEGER");
  // historias en vídeo: el archivo va en disco (como los vídeos de publicaciones), no dentro de la base
  if (!cols.includes("video_file")) db.exec("ALTER TABLE stories ADD COLUMN video_file TEXT");
  if (!cols.includes("video_mime")) db.exec("ALTER TABLE stories ADD COLUMN video_mime TEXT");
  // "Quién puede responder" (6-dic): por defecto todo el mundo que ve la historia puede responder,
  // como siempre; al apagarlo, esa historia concreta no deja mandar respuestas (se decide al publicar).
  if (!cols.includes("allow_replies")) db.exec("ALTER TABLE stories ADD COLUMN allow_replies INTEGER NOT NULL DEFAULT 1");
}

export function registerStories(c: StoriesContext) {
  const { db, route, json, body, text, HttpError, push, notify, userById, userByName, publicUser } = c;
  const postLimit = c.makeLimiter(30, 3_600_000);
  const imageLimit = c.makeLimiter(15, 3_600_000);
  const reactLimit = c.makeLimiter(60, 3_600_000);
  const videoLimit = c.makeLimiter(15, 3_600_000); // igual que las fotos
  mkdirSync(c.mediaDir, { recursive: true });

  /** Vídeos de historias en disco cuya historia ya no existe (vencida y fuera del archivo, borrada, o cuenta borrada). */
  const sweepVideoFiles = () => {
    try {
      for (const f of readdirSync(c.mediaDir)) {
        const m = /^story-(\d+)(?:-m)?\.(mp4|mov|webm)$/.exec(f);
        if (m && !db.query("SELECT 1 FROM stories WHERE id = ?").get(Number(m[1]))) { try { unlinkSync(join(c.mediaDir, f)); } catch {} }
      }
    } catch {}
  };
  // los vencidos se borran solos (cada 10 minutos y al pedir la bandeja)
  // El archivo (solo lo ve su dueño) guarda las historias vencidas 90 días si la persona lo permite; las destacadas no se borran.
  const sweep = () => {
    const r = db.query("DELETE FROM stories WHERE expires_at < ?1 AND id NOT IN (SELECT story_id FROM highlight_items) AND (expires_at < ?2 OR user_id IN (SELECT user_id FROM story_prefs WHERE archive = 0))").run(Date.now(), Date.now() - ARCHIVE_DAYS * DAY);
    if (r.changes) sweepVideoFiles();
  };
  const timer = setInterval(() => { sweep(); sweepVideoFiles(); }, 600_000);
  (timer as any).unref?.();
  sweepVideoFiles();
  const videoPath = (s: Row) => (s.video_file ? join(c.mediaDir, s.video_file as string) : "");

  /** Sin mirar si venció: para el archivo y las destacadas. */
  // Miniatura (480 px) de la foto de una historia: la usan archivo, destacadas, notificaciones y compartidas.
  const siCols = (db.query("PRAGMA table_info(story_images)").all() as Row[]).map((c) => c.name);
  if (!siCols.includes("thumb")) db.exec("ALTER TABLE story_images ADD COLUMN thumb BLOB");
  const THUMB_MAX = 256 * 1024;
  const storyAny = (id: number): Row | null => db.query("SELECT * FROM stories WHERE id = ?").get(id) as Row | null;
  const inHighlight = (id: number) => !!db.query("SELECT 1 FROM highlight_items WHERE story_id = ?").get(id);
  /** Para fotos y audios: activa, o vencida si es tuya o está en una destacada que puedes ver. */
  const mediaStory = (id: number, me: Row): Row | null => {
    const s = storyAny(id);
    if (!s) return null;
    if (s.expires_at > Date.now()) return canSee(s, me) ? s : null;
    if (s.user_id === me.id) return s;
    return inHighlight(s.id) && s.audience !== "close" && canSee(s, me) ? s : null;
  };
  const storyById = (id: number): Row | null => db.query("SELECT * FROM stories WHERE id = ? AND expires_at > ?").get(id, Date.now()) as Row | null;

  /** Quién puede ver una historia: la persona, o quien puede ver su perfil (o habla con ella si es solo para contactos), sin bloqueos. */
  function canSee(s: Row, viewer: Row) {
    if (s.user_id === viewer.id) return true;
    const owner = userById(s.user_id);
    if (!owner || c.blockedEither(owner.id, viewer.id)) return false;
    // "Ocultar historia a": una decisión deliberada de quien publica, que pesa más que la mención
    if (db.query("SELECT 1 FROM story_hides WHERE owner_id = ? AND hidden_id = ?").get(owner.id, viewer.id)) return false;
    // quien es mencionado siempre puede ver esa historia, como en Instagram
    if (db.query("SELECT 1 FROM story_mentions WHERE story_id = ? AND user_id = ?").get(s.id, viewer.id)) return true;
    if (s.audience === "close") return !!db.query("SELECT 1 FROM close_friends WHERE owner_id = ? AND friend_id = ?").get(owner.id, viewer.id);
    if (s.audience === "contacts") return c.hasChat(owner.id, viewer.id);
    if (s.audience === "followers") return c.hasChat(owner.id, viewer.id) || !!db.query("SELECT 1 FROM follows WHERE follower_id = ? AND followed_id = ?").get(viewer.id, owner.id);
    return c.hasChat(owner.id, viewer.id) || !publicUser(owner, viewer).limited;
  }

  const view = (s: Row, me: Row) => {
    const seen = !!db.query("SELECT 1 FROM story_views WHERE story_id = ? AND viewer_id = ?").get(s.id, me.id);
    const mine = s.user_id === me.id;
    const stat = mine ? ((db.query("SELECT COUNT(*) AS n FROM story_views WHERE story_id = ?").get(s.id) as Row).n as number) : null;
    const reaction = (db.query("SELECT reaction FROM story_views WHERE story_id = ? AND viewer_id = ?").get(s.id, me.id) as Row | null)?.reaction ?? null;
    const mentions = (db.query("SELECT user_id FROM story_mentions WHERE story_id = ?").all(s.id) as Row[])
      .map((r) => userById(r.user_id))
      .filter((u): u is Row => !!u && !c.blockedEither(u.id, me.id))
      .map((u) => u.username as string);
    return {
      id: s.id,
      mentions,
      spots: (s.spots ? JSON.parse(s.spots) as { u: string }[] : []).filter((x) => mentions.includes(x.u)),
      alt: s.alt ?? "",
      repostOf: s.from_user_id ? (userById(s.from_user_id)?.username ?? null) : null,
      audio: !!db.query("SELECT 1 FROM story_audio WHERE story_id = ?").get(s.id) ? `/api/stories/${s.id}/audio` : null,
      link: s.link_url ? { url: s.link_url, label: s.link_label ?? "", service: parseSongUrl(s.link_url)?.label ?? "" } : null,
      widgets: widgetsView(s, me),
      mentionedMe: !mine && !!db.query("SELECT 1 FROM story_mentions WHERE story_id = ? AND user_id = ?").get(s.id, me.id),
      kind: s.kind,
      text: s.text,
      bg: s.bg,
      caption: s.caption,
      audience: s.audience,
      allowReplies: !!s.allow_replies,
      image: s.kind === "image" ? `/api/stories/${s.id}/image` : null,
      // historia en vídeo: el vídeo original y, encima, una capa transparente (PNG) con el texto, los stickers,
      // el dibujo y las menciones tal como se colocaron en el editor (el vídeo en sí no se modifica)
      video: s.kind === "video" ? `/api/stories/${s.id}/video${(s.video_file as string | null)?.includes("-m.") ? "?v=m" : ""}` : null,
      overlay: s.kind === "video" && db.query("SELECT 1 FROM story_images WHERE story_id = ?").get(s.id) ? `/api/stories/${s.id}/image` : null,
      clip: s.clip ? JSON.parse(s.clip) : null,
      sharedPostId: s.kind === "post" ? s.shared_post_id : null,
      at: s.created_at,
      expiresAt: s.expires_at,
      expired: s.expires_at <= Date.now(),
      seen: mine ? true : seen,
      views: stat,
      reaction,
    };
  };

  /** Las historias de una cadena «Añade la tuya» que esa persona puede ver, la más nueva primero. */
  const chainOf = (s: Row, me: Row) => (s.chain
    ? (db.query("SELECT * FROM stories WHERE chain = ? AND expires_at > ? AND from_user_id IS NULL ORDER BY id DESC LIMIT 200").all(s.chain, Date.now()) as Row[]).filter((x) => x.user_id === me.id || canSee(x, me))
    : []);
  /** Une la historia a la cadena de la que viene (con el mismo texto y avisando a quien la tenía), o empieza una nueva. */
  function joinChain(id: number, me: Row) {
    const list = parseWidgetsSafe(storyById(id)?.widgets);
    const w = list.find((x) => x.t === "yours");
    if (!w) return;
    const src = w.from ? storyById(w.from) : null;
    delete w.from;
    let chain = id;
    if (src?.chain && (src.user_id === me.id || canSee(src, me))) {
      chain = src.chain;
      w.q = parseWidgetsSafe(src.widgets).find((x) => x.t === "yours")?.q ?? w.q;
      if (src.user_id !== me.id) { notify(src.user_id, "storychain", me.id, { postId: src.id }); push(src.user_id, { t: "storychain", story: src.id }); }
    }
    db.query("UPDATE stories SET chain = ?, widgets = ? WHERE id = ?").run(chain, JSON.stringify(list), id);
  }
  /** Dónde se puso cada mención (en tanto por uno del lienzo). Lo que no cuadre se ignora: solo sirve para poder tocarla. */
  function saveSpots(id: number, url: URL) {
    let list: any;
    try { list = JSON.parse(url.searchParams.get("spots") ?? "[]"); } catch { return; }
    const n = (v: unknown, max: number) => (typeof v === "number" && v >= -0.5 && v <= max ? Math.round(v * 1000) / 1000 : NaN);
    const spots = (Array.isArray(list) ? list : []).slice(0, MAX_MENTIONS).map((x) => ({ u: String(x?.u ?? "").toLowerCase(), x: n(x?.x, 1.5), y: n(x?.y, 1.5), w: n(x?.w, 1.5), h: n(x?.h, 1.5) })).filter((x) => /^[a-z0-9._]{3,20}$/.test(x.u) && [x.x, x.y, x.w, x.h].every(Number.isFinite));
    if (spots.length) db.query("UPDATE stories SET spots = ? WHERE id = ?").run(JSON.stringify(spots), id);
  }
  /** Guarda las menciones (hasta 5, sin bloqueos, sin uno mismo) y avisa a cada persona. */
  function saveMentions(s: Row, me: Row, ...texts: string[]) {
    let n = 0;
    for (const name of parseMentions(...texts)) {
      if (n >= MAX_MENTIONS) break;
      const u = userByName(name);
      if (!u || u.id === me.id || !c.canTag(u, me)) continue;
      db.query("INSERT OR IGNORE INTO story_mentions (story_id, user_id) VALUES (?, ?)").run(s.id, u.id);
      push(u.id, { t: "storymention", story: s.id, from: { username: me.username, name: me.name } });
      notify(u.id, "storymention", me.id, { postId: s.id });
      n++;
    }
  }

  /** Pegatinas interactivas (encuesta, pregunta, cuenta atrás): se validan una a una y se guardan como JSON. */
  function parseWidgets(raw: string | null): Row[] {
    if (!raw) return [];
    let arr: unknown;
    try { arr = JSON.parse(raw); } catch { throw new HttpError(400, "Pegatinas no válidas"); }
    if (!Array.isArray(arr) || arr.length > 3) throw new HttpError(400, "Puedes poner hasta 3 pegatinas interactivas");
    const pos = (v: unknown) => Math.min(1, Math.max(0, Number(v) || 0.5));
    const out: Row[] = [];
    for (const w of arr as Row[]) {
      const base = { x: pos(w?.x), y: pos(w?.y), s: Math.min(2.5, Math.max(0.6, Number(w?.s) || 1)) };
      if (w?.t === "poll") {
        const q = text(w.q, 80); const a = text(w.a, 28); const b = text(w.b, 28);
        if (!q || !a || !b) throw new HttpError(400, "La encuesta necesita pregunta y dos opciones");
        out.push({ t: "poll", q, a, b, ...base });
      } else if (w?.t === "question") {
        const q = text(w.q, 80);
        if (!q) throw new HttpError(400, "Escribe tu pregunta");
        out.push({ t: "question", q, ...base });
      } else if (w?.t === "yours") {
        const q = text(w.q, 60);
        if (!q) throw new HttpError(400, "Escribe qué hay que añadir");
        if (out.some((x) => x.t === "yours")) throw new HttpError(400, "Solo cabe un «Añade la tuya» por historia");
        out.push({ t: "yours", q, ...(Number(w.from) > 0 ? { from: Number(w.from) } : {}), ...base });
      } else if (w?.t === "countdown") {
        const label = text(w.label, 40); const end = Math.floor(Number(w.end));
        if (!label || !Number.isFinite(end) || end < Date.now() || end > Date.now() + 90 * DAY) throw new HttpError(400, "La cuenta atrás necesita nombre y una fecha futura (máximo 90 días)");
        out.push({ t: "countdown", label, end, ...base });
      } else throw new HttpError(400, "Pegatina no válida");
    }
    return out;
  }
  const widgetsView = (s: Row, me: Row) => {
    const list = parseWidgetsSafe(s.widgets);
    return list.map((w, i) => {
      if (w.t === "yours") {
        const people = [...new Map(chainOf(s, me).map((x) => [x.user_id as number, x])).keys()].map((id) => userById(id)!);
        return { ...w, joined: people.some((u) => u.id === me.id), total: people.length, people: people.slice(0, 3).map((u) => publicUser(u, me)) };
      }
      if (w.t !== "poll") return w;
      const mineVote = (db.query("SELECT choice FROM story_votes WHERE story_id = ? AND user_id = ? AND widget = ?").get(s.id, me.id, i) as Row | null)?.choice ?? null;
      const showCounts = s.user_id === me.id || mineVote;
      const count = (ch: string) => (db.query("SELECT COUNT(*) AS n FROM story_votes WHERE story_id = ? AND widget = ? AND choice = ?").get(s.id, i, ch) as Row).n as number;
      return { ...w, mine: mineVote, votes: showCounts ? { a: count("a"), b: count("b") } : null };
    });
  };
  const parseWidgetsSafe = (raw: string | null): Row[] => { try { const a = raw ? JSON.parse(raw) : []; return Array.isArray(a) ? a : []; } catch { return []; } };

  const activeOf = (uid: number) => db.query("SELECT * FROM stories WHERE user_id = ? AND expires_at > ? ORDER BY id").all(uid, Date.now()) as Row[];

  function checkNew(me: Row) {
    if (!postLimit(String(me.id))) throw new HttpError(429, "Has publicado muchas historias seguidas, espera un poco");
    if (activeOf(me.id).length >= MAX_ACTIVE) throw new HttpError(400, `Puedes tener hasta ${MAX_ACTIVE} historias a la vez`);
  }
  const audienceOf = (v: unknown) => {
    const a = v ?? "contacts";
    if (typeof a !== "string" || !STORY_AUDIENCES.includes(a)) throw new HttpError(400, "Audiencia no válida");
    return a;
  };
  /** "Quién puede responder" (texto/body) y lo mismo leído de la URL (foto/vídeo): por defecto, sí se
   *  puede (como siempre); se apaga pasando explícitamente false/"0". */
  const allowRepliesOf = (v: unknown) => v === false || v === "0" || v === 0 ? 0 : 1;

  /** Mejores amigos: lista privada de quien puede ver las historias "solo mejores amigos". La otra persona no se entera. */
  const closeList = (me: Row) =>
    (db.query("SELECT friend_id FROM close_friends WHERE owner_id = ? ORDER BY created_at DESC").all(me.id) as Row[])
      .map((r) => userById(r.friend_id))
      .filter((u): u is Row => !!u)
      .map((u) => publicUser(u, me));
  route("GET", "/api/close-friends", true, ({ me }) => json({ friends: closeList(me), max: MAX_CLOSE }));
  route("PUT", "/api/close-friends/:username", true, ({ me, params }) => {
    const u = userByName(decodeURIComponent(params[0]));
    if (!u || u.id === me.id) throw new HttpError(404, "No encontramos a esa persona");
    if (c.blockedEither(me.id, u.id) || !c.hasChat(me.id, u.id)) throw new HttpError(400, "Solo puedes añadir a personas con quien ya hablas");
    const n = (db.query("SELECT COUNT(*) AS n FROM close_friends WHERE owner_id = ?").get(me.id) as Row).n as number;
    if (n >= MAX_CLOSE) throw new HttpError(400, `Tu lista puede tener hasta ${MAX_CLOSE} personas`);
    db.query("INSERT OR IGNORE INTO close_friends (owner_id, friend_id, created_at) VALUES (?, ?, ?)").run(me.id, u.id, Date.now());
    return json({ friends: closeList(me) });
  });
  route("DELETE", "/api/close-friends/:username", true, ({ me, params }) => {
    const u = userByName(decodeURIComponent(params[0]));
    if (u) db.query("DELETE FROM close_friends WHERE owner_id = ? AND friend_id = ?").run(me.id, u.id);
    return json({ friends: closeList(me) });
  });

  /** Busca título y portada de una canción a partir de su enlace (Spotify, YouTube, SoundCloud, Deezer, Apple Music). */
  const linkLimit = c.makeLimiter(40, 3_600_000);
  route("GET", "/api/song-link", true, async ({ url, me }) => {
    if (!linkLimit(String(me.id))) throw new HttpError(429, "Has buscado muchas canciones seguidas, espera un poco");
    const ref = parseSongUrl(url.searchParams.get("url"));
    if (!ref) throw new HttpError(400, "Pega un enlace de Spotify, YouTube, SoundCloud, Deezer o Apple Music");
    return json({ song: await lookupSong(ref, c.fetchImpl ?? fetch) });
  });

  route("GET", "/api/stories/options", true, () => json({ backgrounds: STORY_BACKGROUNDS, reactions: STORY_REACTIONS, audiences: STORY_AUDIENCES, imageMaxKb: IMAGE_MAX_BYTES / 1024, videoMaxMb: Math.round(VIDEO_MAX_BYTES / 1048576), videoMaxSecs: STORY_VIDEO_MAX_SECS, maxActive: MAX_ACTIVE }));

  /** Bandeja: tus historias, las de la gente con quien hablas y las de quien sigues (si te dejan verlas). */
  route("GET", "/api/stories", true, ({ me }) => {
    sweep();
    const partners = (db.query("SELECT DISTINCT CASE WHEN a = ?1 THEN b ELSE a END AS other FROM messages WHERE a = ?1 OR b = ?1").all(me.id) as Row[]).map((r) => r.other as number);
    const mine = activeOf(me.id).map((s) => view(s, me));
    const mentioners = (db.query("SELECT DISTINCT s.user_id AS id FROM story_mentions m JOIN stories s ON s.id = m.story_id WHERE m.user_id = ? AND s.expires_at > ?").all(me.id, Date.now()) as Row[]).map((r) => r.id as number);
    const followed = (db.query("SELECT DISTINCT f.followed_id AS id FROM follows f JOIN stories s ON s.user_id = f.followed_id WHERE f.follower_id = ? AND s.expires_at > ?").all(me.id, Date.now()) as Row[]).map((r) => r.id as number);
    const hush = c.quiet.ids(me.id, "stories"); // las silenciadas van al final, sin aro
    const people = [...new Set([...partners, ...followed, ...mentioners])]
      .map((id) => userById(id))
      .filter((u): u is Row => !!u && u.id !== me.id && !c.blockedEither(u.id, me.id))
      .map((u) => ({ user: publicUser(u, me), quiet: hush.has(u.id as number) || undefined, stories: activeOf(u.id).filter((s) => canSee(s, me)).map((s) => view(s, me)) }))
      .filter((x) => x.stories.length > 0)
      .map((x) => ({ ...x, unseen: x.stories.some((s) => !s.seen), latest: x.stories[x.stories.length - 1].at }))
      .sort((a, b) => Number(!!a.quiet) - Number(!!b.quiet) || Number(b.unseen) - Number(a.unseen) || b.latest - a.latest);
    return json({ mine, people });
  });

  /** Historias de una persona (para el aro de su perfil). */
  route("GET", "/api/users/:username/stories", true, ({ params, me }) => {
    const u = userByName(decodeURIComponent(params[0]));
    if (!u || (u.id !== me.id && c.blockedEither(u.id, me.id))) return json({ stories: [] });
    return json({ stories: activeOf(u.id).filter((s) => canSee(s, me)).map((s) => view(s, me)) });
  });

  route("POST", "/api/stories", true, async ({ req, me }) => {
    checkNew(me);
    const b = await body(req);
    const t = text(b.text, 180);
    if (!t) throw new HttpError(400, "Escribe algo para tu historia");
    if (typeof b.bg !== "string" || !STORY_BACKGROUNDS.includes(b.bg)) throw new HttpError(400, "Fondo no válido");
    const now = Date.now();
    const info = db.query("INSERT INTO stories (id, user_id, kind, text, bg, audience, allow_replies, created_at, expires_at) VALUES (" + nextId("stories") + ", ?, 'text', ?, ?, ?, ?, ?, ?)").run(me.id, t, b.bg, audienceOf(b.audience), allowRepliesOf(b.allowReplies), now, now + STORY_LIFE);
    const made = storyById(Number(info.lastInsertRowid))!;
    saveMentions(made, me, t);
    return json({ story: view(made, me) }, 201);
  });

  // Miniatura de tu historia con foto: la sube el cliente justo después de publicarla.
  route("PUT", "/api/stories/:id/thumb", true, async ({ req, params, me }) => {
    const s = storyAny(Number(params[0]));
    if (!s || s.user_id !== me.id) throw new HttpError(404, "No encontramos esa historia");
    if (s.kind !== "image") throw new HttpError(400, "Solo las historias con foto tienen miniatura");
    if (Number(req.headers.get("content-length") ?? 0) > THUMB_MAX) throw new HttpError(413, "La miniatura pesa demasiado");
    const bytes = new Uint8Array(await req.arrayBuffer());
    if (bytes.length === 0) throw new HttpError(411, "Falta la miniatura");
    if (bytes.length > THUMB_MAX) throw new HttpError(413, "La miniatura pesa demasiado");
    if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) throw new HttpError(400, "La miniatura tiene que ser JPEG");
    db.query("UPDATE story_images SET thumb = ? WHERE story_id = ?").run(bytes, s.id);
    return json({ ok: true });
  });

  /** Compartir una publicación en tu historia (al estilo TikTok/Instagram): la publicación debe existir
   *  y poder verla quien la comparte; la historia solo guarda su id, el contenido se muestra en vivo
   *  igual que una publicación compartida en un chat. */
  route("POST", "/api/stories/share-post", true, async ({ req, me }) => {
    checkNew(me);
    const b = await body(req);
    const postId = Number(b.postId);
    if (!Number.isFinite(postId) || !c.canSeePost(postId, me)) throw new HttpError(404, "Esa publicación ya no está disponible");
    const audience = audienceOf(b.audience);
    const now = Date.now();
    // fondo de paisaje fijo: la tarjeta de la publicación se lee bien sobre la noche (antes caía al índigo plano de la base de datos)
    const info = db.query("INSERT INTO stories (id, user_id, kind, audience, allow_replies, created_at, expires_at, shared_post_id, bg) VALUES (" + nextId("stories") + ", ?, 'post', ?, ?, ?, ?, ?, 'noche')").run(me.id, audience, allowRepliesOf(b.allowReplies), now, now + STORY_LIFE, postId);
    const made = storyById(Number(info.lastInsertRowid))!;
    return json({ story: view(made, me) }, 201);
  });

  /** Datos comunes de una historia con foto o vídeo, que llegan en la URL: audiencia, pie, texto alternativo,
   *  enlace de canción, pegatinas interactivas y personas mencionadas con la pegatina de mención. */
  const mediaParams = (url: URL) => {
    const audience = audienceOf(url.searchParams.get("audience"));
    const allowReplies = allowRepliesOf(url.searchParams.get("allowReplies") === "0" ? "0" : undefined);
    const caption = text(url.searchParams.get("caption") ?? "", 120);
    const alt = text(url.searchParams.get("alt") ?? "", 240);
    const linkRaw = url.searchParams.get("link");
    const ref = linkRaw ? parseSongUrl(linkRaw) : null;
    if (linkRaw && !ref) throw new HttpError(400, "Ese enlace no es de una plataforma de música admitida");
    const linkLabel = text(url.searchParams.get("linklabel") ?? "", 100);
    const widgets = parseWidgets(url.searchParams.get("widgets"));
    const tagged = (url.searchParams.get("mentions") ?? "").split(",").map((t) => t.trim().toLowerCase()).filter(Boolean);
    return { audience, allowReplies, caption, alt, linkUrl: ref ? ref.url : null, linkLabel: ref ? linkLabel : null, widgets: widgets.length ? JSON.stringify(widgets) : null, tagged };
  };

  route("PUT", "/api/stories", true, async ({ req, url, me }) => {
    checkNew(me);
    if (!imageLimit(String(me.id))) throw new HttpError(429, "Has subido muchas fotos seguidas, espera un poco");
    if (Number(req.headers.get("content-length") ?? 0) > IMAGE_MAX_BYTES) throw new HttpError(413, `La foto pesa demasiado (máximo ${IMAGE_MAX_BYTES / 1024} KB)`);
    const bytes = new Uint8Array(await req.arrayBuffer());
    if (bytes.length === 0) throw new HttpError(400, "No se recibió ninguna foto");
    if (bytes.length > IMAGE_MAX_BYTES) throw new HttpError(413, `La foto pesa demasiado (máximo ${IMAGE_MAX_BYTES / 1024} KB)`);
    const info = c.imageInfo(bytes);
    if (!info) throw new HttpError(415, "Usa una imagen PNG, JPG o WebP");
    if (!info.w || !info.h || info.w > IMAGE_MAX_PX || info.h > IMAGE_MAX_PX) throw new HttpError(400, `La foto no puede pasar de ${IMAGE_MAX_PX} píxeles de lado`);
    const x = mediaParams(url);
    const now = Date.now();
    const created = db.transaction(() => {
      const r = db.query("INSERT INTO stories (id, user_id, kind, caption, alt, audience, allow_replies, created_at, expires_at, link_url, link_label, widgets) VALUES (" + nextId("stories") + ", ?, 'image', ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(me.id, x.caption, x.alt, x.audience, x.allowReplies, now, now + STORY_LIFE, x.linkUrl, x.linkLabel, x.widgets);
      const id = Number(r.lastInsertRowid);
      db.query("INSERT INTO story_images (story_id, mime, data) VALUES (?, ?, ?)").run(id, info.mime, bytes);
      return id;
    })();
    saveSpots(created, url);
    joinChain(created, me);
    const made = storyById(created)!;
    saveMentions(made, me, x.caption, ...x.tagged.map((t) => `@${t}`));
    return json({ story: view(made, me) }, 201);
  });

  /** Historia en vídeo (multipart/form-data): "video" es el archivo original (MP4, MOV o WebM, como en las
   *  publicaciones) y "overlay", opcional, una imagen PNG/WebP transparente con lo que se puso encima en el
   *  editor (texto, stickers, dibujo, menciones). Los demás datos van en la URL, igual que en la de foto.
   *  Registrada aquí arriba, antes de cualquier ruta "/api/stories/:id…": el servidor usa la primera ruta que
   *  calce en el orden de registro, y una literal detrás de un comodín ya causó un bug real con "archive". */
  const OVERLAY_TYPES = ["image/png", "image/webp"];
  route("PUT", "/api/stories/video", true, async ({ req, url, me }) => {
    checkNew(me);
    if (!videoLimit(String(me.id))) throw new HttpError(429, "Has subido muchos vídeos seguidos, espera un poco");
    const tooBig = `El vídeo pesa demasiado (máximo ${Math.round(VIDEO_MAX_BYTES / 1048576)} MB)`;
    if (Number(req.headers.get("content-length") ?? 0) > VIDEO_MAX_BYTES + IMAGE_MAX_BYTES + 64 * 1024) throw new HttpError(413, tooBig);
    let form: FormData;
    try { form = await req.formData(); } catch { throw new HttpError(400, "No se recibió ningún vídeo"); }
    const vf = form.get("video");
    if (!(vf instanceof Blob) || vf.size === 0) throw new HttpError(400, "No se recibió ningún vídeo");
    if (vf.size > VIDEO_MAX_BYTES) throw new HttpError(413, tooBig);
    const bytes = new Uint8Array(await vf.arrayBuffer());
    const vk = videoKind(bytes);
    if (!vk) throw new HttpError(415, "Eso no es un vídeo válido (MP4, MOV o WebM)");
    let overlay: { mime: string; bytes: Uint8Array } | null = null;
    const of = form.get("overlay");
    if (of instanceof Blob && of.size > 0) {
      if (of.size > IMAGE_MAX_BYTES) throw new HttpError(413, `Lo que pusiste encima del vídeo pesa demasiado (máximo ${IMAGE_MAX_BYTES / 1024} KB)`);
      const ob = new Uint8Array(await of.arrayBuffer());
      const oi = c.imageInfo(ob);
      if (!oi || !OVERLAY_TYPES.includes(oi.mime)) throw new HttpError(415, "La capa de encima del vídeo debe ser una imagen PNG o WebP");
      if (!oi.w || !oi.h || oi.w > IMAGE_MAX_PX || oi.h > IMAGE_MAX_PX) throw new HttpError(400, `La capa de encima no puede pasar de ${IMAGE_MAX_PX} píxeles de lado`);
      overlay = { mime: oi.mime, bytes: ob };
    }
    const x = mediaParams(url);
    const clip = clipOf(url, STORY_VIDEO_MAX_SECS * 1000);
    const now = Date.now();
    const id = db.transaction(() => {
      const r = db.query("INSERT INTO stories (id, user_id, kind, caption, alt, audience, allow_replies, created_at, expires_at, link_url, link_label, widgets, video_mime) VALUES (" + nextId("stories") + ", ?, 'video', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(me.id, x.caption, x.alt, x.audience, x.allowReplies, now, now + STORY_LIFE, x.linkUrl, x.linkLabel, x.widgets, vk.mime);
      const nid = Number(r.lastInsertRowid);
      if (overlay) db.query("INSERT INTO story_images (story_id, mime, data) VALUES (?, ?, ?)").run(nid, overlay.mime, overlay.bytes);
      return nid;
    })();
    try {
      const file = `story-${id}.${vk.ext}`;
      writeFileSync(join(c.mediaDir, file), bytes);
      db.query("UPDATE stories SET video_file = ?, clip = ? WHERE id = ?").run(file, clip && JSON.stringify(clip), id);
    } catch (e) { db.query("DELETE FROM stories WHERE id = ?").run(id); throw e; }
    const old = join(c.mediaDir, `story-${id}.${vk.ext}`);
    await convertLater(old, vk.ext, (out) => {
      const file = `story-${id}-m.${out.ext}`;
      writeFileSync(join(c.mediaDir, file), out.bytes);
      if (!db.query("UPDATE stories SET video_file = ?, video_mime = ?, clip = NULL WHERE id = ?").run(file, out.mime, id).changes) unlinkSync(join(c.mediaDir, file));
      unlinkSync(old);
    }, STORY_VIDEO_MAX_SECS, clip);
    saveSpots(id, url);
    joinChain(id, me);
    const made = storyById(id);
    if (!made) throw new HttpError(404, "Esa historia ya no está");
    saveMentions(made, me, x.caption, ...x.tagged.map((t) => `@${t}`));
    return json({ story: view(made, me) }, 201);
  });

  // la foto de una historia de foto, o la capa transparente (texto, stickers…) de una historia en vídeo
  route("GET", "/api/stories/:id/image", true, ({ params, me, url }) => {
    const s = mediaStory(Number(params[0]), me);
    if (!s || (s.kind !== "image" && s.kind !== "video")) throw new HttpError(404, "No encontramos esa historia");
    // La miniatura se pide sin leer la imagen completa (que puede pesar cientos de KB).
    const meta = db.query("SELECT mime, thumb FROM story_images WHERE story_id = ?").get(s.id) as Row | null;
    if (!meta) throw new HttpError(404, "No encontramos esa historia");
    if (url.searchParams.get("thumb") === "1" && meta.thumb) {
      return new Response(meta.thumb as Uint8Array, { headers: { "Content-Type": "image/jpeg", "Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff" } });
    }
    const row = db.query("SELECT data FROM story_images WHERE story_id = ?").get(s.id) as Row;
    return new Response(row.data as Uint8Array, { headers: { "Content-Type": meta.mime, "Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff" } });
  });

  /** El vídeo de una historia en vídeo, por rangos (como el de las publicaciones), con las mismas reglas de quién
   *  la puede ver que la foto: canSee (audiencia, bloqueos, "ocultar historia a", menciones) vía mediaStory. */
  route("GET", "/api/stories/:id/video", true, ({ req, params, me }) => {
    const s = mediaStory(Number(params[0]), me);
    if (!s || s.kind !== "video") throw new HttpError(404, "No encontramos esa historia");
    const path = videoPath(s);
    if (!path || !existsSync(path)) throw new HttpError(404, "No encontramos el vídeo");
    return videoFileResponse(req, path, { "Content-Type": s.video_mime ?? "video/mp4", "Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff" });
  });

  /** Marca como vista (no deja rastro si la persona está en modo fantasma ni si es la suya). */
  route("POST", "/api/stories/:id/view", true, ({ params, me }) => {
    const s = storyById(Number(params[0]));
    if (!s || !canSee(s, me)) throw new HttpError(404, "No encontramos esa historia");
    if (s.user_id !== me.id && me.ghost !== 1) db.query("INSERT OR IGNORE INTO story_views (story_id, viewer_id, at) VALUES (?, ?, ?)").run(s.id, me.id, Date.now());
    return json({ ok: true });
  });

  route("POST", "/api/stories/:id/react", true, async ({ req, params, me }) => {
    if (!reactLimit(String(me.id))) throw new HttpError(429, "Vas muy rápido, espera un momento");
    const s = storyById(Number(params[0]));
    if (!s || !canSee(s, me)) throw new HttpError(404, "No encontramos esa historia");
    if (s.user_id === me.id) throw new HttpError(400, "No puedes reaccionar a tu propia historia");
    const emoji = (await body(req)).emoji;
    if (typeof emoji !== "string" || !STORY_REACTIONS.includes(emoji)) throw new HttpError(400, "Reacción no válida");
    db.query("INSERT INTO story_views (story_id, viewer_id, at, reaction) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(story_id, viewer_id) DO UPDATE SET reaction = ?4").run(s.id, me.id, Date.now(), emoji);
    push(s.user_id, { t: "storyreact", story: s.id, from: { username: me.username, name: me.name }, emoji });
    notify(s.user_id, "storyreact", me.id, { postId: s.id });
    return json({ ok: true, reaction: emoji });
  });

  route("POST", "/api/stories/:id/vote", true, async ({ req, params, me }) => {
    if (!reactLimit(String(me.id))) throw new HttpError(429, "Vas muy rápido, espera un momento");
    const s = storyById(Number(params[0]));
    if (!s || !canSee(s, me)) throw new HttpError(404, "No encontramos esa historia");
    if (s.user_id === me.id) throw new HttpError(400, "No puedes votar en tu propia encuesta");
    const b = await body(req);
    const idx = Number(b.widget);
    const w = parseWidgetsSafe(s.widgets)[idx];
    if (!w || w.t !== "poll" || (b.choice !== "a" && b.choice !== "b")) throw new HttpError(400, "Voto no válido");
    db.query("INSERT OR IGNORE INTO story_votes (story_id, user_id, widget, choice) VALUES (?, ?, ?, ?)").run(s.id, me.id, idx, b.choice);
    push(s.user_id, { t: "storyvote", story: s.id, from: { username: me.username, name: me.name } });
    // 24-dic: antes solo avisaba en vivo (si la autora estaba conectada justo en ese momento) — ahora
    // también queda en la Actividad durable, igual que ya pasa con reaccionar a una historia.
    notify(s.user_id, "storyvote", me.id, { postId: s.id });
    return json({ widgets: widgetsView(s, me) });
  });

  route("GET", "/api/stories/:id/chain", true, ({ params, me }) => {
    const s = storyById(Number(params[0]));
    if (!s || (s.user_id !== me.id && !canSee(s, me))) throw new HttpError(404, "No encontramos esa historia");
    const by = new Map<number, Row[]>();
    for (const x of chainOf(s, me)) by.set(x.user_id, [x, ...(by.get(x.user_id) ?? [])]);
    return json({ people: [...by].map(([id, list]) => ({ user: publicUser(userById(id)!, me), stories: list.map((x) => view(x, me)) })) });
  });

  route("GET", "/api/stories/:id/viewers", true, ({ params, me }) => {
    const s = storyById(Number(params[0]));
    if (!s || s.user_id !== me.id) throw new HttpError(404, "No encontramos esa historia");
    const rows = db.query("SELECT viewer_id, at, reaction FROM story_views WHERE story_id = ? ORDER BY at DESC").all(s.id) as Row[];
    const viewers = rows
      .filter((r) => !c.blockedEither(me.id, r.viewer_id))
      .map((r) => ({ user: publicUser(userById(r.viewer_id)!, me), at: r.at, reaction: r.reaction }));
    return json({ viewers });
  });

  /** Audio original (hasta 15 s) para una historia tuya ya publicada. */
  const AUDIO_MAX = 400 * 1024;
  const audioMime = (b: Uint8Array) => {
    const head = Buffer.from(b.slice(0, 12));
    if (head.subarray(0, 4).toString("latin1") === "\x1a\x45\xdf\xa3") return "audio/webm";
    if (head.subarray(0, 4).toString("latin1") === "OggS") return "audio/ogg";
    if (head.subarray(4, 8).toString("latin1") === "ftyp") return "audio/mp4";
    return null;
  };
  route("PUT", "/api/stories/:id/audio", true, async ({ req, params, me }) => {
    const s = storyById(Number(params[0]));
    if (!s || s.user_id !== me.id) throw new HttpError(404, "No encontramos esa historia");
    if (Number(req.headers.get("content-length") ?? 0) > AUDIO_MAX) throw new HttpError(413, "El audio pesa demasiado");
    const bytes = new Uint8Array(await req.arrayBuffer());
    if (!bytes.length || bytes.length > AUDIO_MAX) throw new HttpError(413, "El audio pesa demasiado");
    const mime = audioMime(bytes);
    if (!mime) throw new HttpError(415, "Formato de audio no válido");
    db.query("INSERT OR REPLACE INTO story_audio (story_id, mime, data) VALUES (?, ?, ?)").run(s.id, mime, bytes);
    return json({ story: view(s, me) });
  });
  route("GET", "/api/stories/:id/audio", true, ({ params, me }) => {
    const s = mediaStory(Number(params[0]), me);
    if (!s) throw new HttpError(404, "No encontramos esa historia");
    const row = db.query("SELECT mime, data FROM story_audio WHERE story_id = ?").get(s.id) as Row | null;
    if (!row) throw new HttpError(404, "Sin audio");
    return new Response(row.data as Uint8Array, { headers: { "Content-Type": row.mime, "Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff" } });
  });

  // 25-dic: antes el botón "Denunciar historia" del visor mandaba una denuncia de cuenta genérica
  // (sin story, sin foto, sin texto — campo `content` nulo en el cliente), así que quien administra
  // no veía NADA de lo que de verdad se denunció — ni siquiera el pie de foto, y menos una vez que la
  // historia venciera a las 24 horas, como ya le pasaba a una publicación antes de este mismo arreglo.
  // Misma solución que ya existe para publicaciones de foto: se guarda una copia de la imagen (si la
  // hay) y el texto/pie en el momento de denunciar, así sobrevive aunque la historia desaparezca.
  const reportLimit = c.makeLimiter(10, 3_600_000);
  route("POST", "/api/stories/:id/report", true, async ({ req, params, me }) => {
    if (!reportLimit(String(me.id))) throw new HttpError(429, "Has enviado muchas denuncias seguidas, espera un poco");
    // `storyAny` (no `storyById`, que descarta las vencidas): el botón de denunciar también se ve
    // viendo una destacada de un perfil ajeno (`openHighlight`), que por definición enseña historias
    // de hace más de 24 horas — con `storyById` esa denuncia habría fallado siempre con un 404.
    const s = storyAny(Number(params[0]));
    if (!s || !canSee(s, me)) throw new HttpError(404, "No encontramos esa historia");
    if (s.user_id === me.id) throw new HttpError(400, "Es tu propia historia");
    const b = await body(req);
    if (!c.reportReasons.includes(b.reason)) throw new HttpError(400, "Elige un motivo");
    let evidenceMime: string | null = null;
    let evidenceImage: Uint8Array | null = null;
    if (s.kind === "image" || s.kind === "video") {
      const img = db.query("SELECT mime, data FROM story_images WHERE story_id = ?").get(s.id) as Row | null;
      if (img) { evidenceMime = img.mime as string; evidenceImage = img.data as Uint8Array; }
    }
    const messageBody = s.kind === "text" ? (s.text as string) : (s.caption as string) || null;
    db
      .query(
        "INSERT INTO reports (reporter_id, target_id, message_body, reason, detail, created_at, target_kind, content_id, evidence_mime, evidence_image) VALUES (?, ?, ?, ?, ?, ?, 'story', ?, ?, ?)",
      )
      .run(me.id, s.user_id, messageBody, b.reason, text(b.detail, 300), Date.now(), s.id, evidenceMime, evidenceImage);
    return json({ ok: true }, 201);
  });

  /** Republicar: solo una historia donde te mencionaron (como "Añadir a tu historia" de Instagram). Queda con el crédito de quien la hizo. */
  route("POST", "/api/stories/:id/repost", true, async ({ req, params, me }) => {
    const s = storyById(Number(params[0]));
    if (!s || !canSee(s, me)) throw new HttpError(404, "No encontramos esa historia");
    if (s.user_id === me.id) throw new HttpError(400, "Esa historia ya es tuya");
    if (!db.query("SELECT 1 FROM story_mentions WHERE story_id = ? AND user_id = ?").get(s.id, me.id)) throw new HttpError(403, "Solo puedes republicar historias en las que te mencionan");
    checkNew(me);
    const b = await body(req).catch(() => ({} as Row));
    const audience = audienceOf(b.audience);
    const now = Date.now();
    const id = db.transaction(() => {
      const r = db.query("INSERT INTO stories (id, user_id, kind, text, bg, caption, alt, audience, created_at, expires_at, from_user_id, link_url, link_label, widgets, video_mime) VALUES (" + nextId("stories") + ", ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(me.id, s.kind, s.text, s.bg, s.caption, s.alt ?? "", audience, now, now + STORY_LIFE, s.user_id, s.link_url, s.link_label, s.widgets, s.video_mime ?? null);
      const nid = Number(r.lastInsertRowid);
      // la foto, o la capa de encima del vídeo
      if (s.kind === "image" || s.kind === "video") db.query("INSERT INTO story_images (story_id, mime, data, thumb) SELECT ?, mime, data, thumb FROM story_images WHERE story_id = ?").run(nid, s.id);
      db.query("INSERT INTO story_audio (story_id, mime, data) SELECT ?, mime, data FROM story_audio WHERE story_id = ?").run(nid, s.id);
      return nid;
    })();
    // el vídeo se copia a su propio archivo: cada historia vence y se borra por su cuenta
    if (s.kind === "video") {
      try {
        const src = videoPath(s);
        if (!src || !existsSync(src)) throw new Error("sin vídeo");
        const file = `story-${id}.${(s.video_file as string).split(".").pop()}`;
        copyFileSync(src, join(c.mediaDir, file));
        db.query("UPDATE stories SET video_file = ? WHERE id = ?").run(file, id);
      } catch { db.query("DELETE FROM stories WHERE id = ?").run(id); throw new HttpError(404, "No encontramos esa historia"); }
    }
    const made = storyById(id)!;
    push(s.user_id, { t: "storyrepost", story: s.id, from: { username: me.username, name: me.name } });
    // 24-dic: mismo hueco que "storyvote" arriba — antes solo avisaba en vivo, nunca en Actividad.
    notify(s.user_id, "storyrepost", me.id, { postId: s.id });
    return json({ story: view(made, me) }, 201);
  });

  /** Stickers propios: cada persona crea los suyos (imagen pequeña con transparencia). Se pueden mandar por chats,
   *  grupos y comunidades como «:cs:código:», y quien los recibe puede guardarlos en favoritos. Con 3 denuncias
   *  distintas se ocultan solos. Cada sticker puede además llevar, o no, un sonido corto grabado aparte (como los
   *  «sound stickers» de WhatsApp): quien lo recibe lo escucha tocando un botoncito, nunca en automático. */
  const STICKER_MAX = 30;
  const FAV_MAX = 100;
  const HIDE_AT = 3;
  const STICKER_BYTES = 150 * 1024;
  const STICKER_PX = 512;
  const STICKER_AUDIO_BYTES = 200 * 1024;
  const STICKER_AUDIO_MS_MAX = 10_000;
  const stickerLimit = c.makeLimiter(20, 3_600_000);
  const stickerReportLimit = c.makeLimiter(20, 3_600_000);
  const tokenRe = /^[a-z0-9]{16}$/;
  const newToken = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (x) => "abcdefghijklmnopqrstuvwxyz0123456789"[x % 36]).join("");
  const visible = (token: string): Row | null => (tokenRe.test(token) ? (db.query("SELECT * FROM user_stickers WHERE token = ? AND hidden = 0").get(token) as Row | null) : null);
  const stickerView = (r: Row) => ({
    token: r.token,
    url: `/api/sticker-img/${r.token}`,
    hasAudio: !!(db.query("SELECT 1 FROM sticker_audio WHERE sticker_id = ?").get(r.id as number)),
  });
  const stickerLists = (uid: number) => ({
    mine: (db.query("SELECT * FROM user_stickers WHERE user_id = ? AND hidden = 0 ORDER BY id DESC").all(uid) as Row[]).map(stickerView),
    saved: (db.query("SELECT s.* FROM sticker_favs f JOIN user_stickers s ON s.id = f.sticker_id WHERE f.user_id = ? AND s.hidden = 0 AND s.user_id != ? ORDER BY f.created_at DESC").all(uid, uid) as Row[]).map(stickerView),
    max: STICKER_MAX,
  });
  route("GET", "/api/my-stickers", true, ({ me }) => json(stickerLists(me.id)));
  route("PUT", "/api/my-stickers", true, async ({ req, me }) => {
    if (!stickerLimit(String(me.id))) throw new HttpError(429, "Has creado muchos stickers seguidos, espera un poco");
    if (Number(req.headers.get("content-length") ?? 0) > STICKER_BYTES) throw new HttpError(413, `El sticker pesa demasiado (máximo ${STICKER_BYTES / 1024} KB)`);
    const bytes = new Uint8Array(await req.arrayBuffer());
    if (!bytes.length) throw new HttpError(400, "No se recibió ninguna imagen");
    if (bytes.length > STICKER_BYTES) throw new HttpError(413, `El sticker pesa demasiado (máximo ${STICKER_BYTES / 1024} KB)`);
    const info = c.imageInfo(bytes);
    if (!info || info.mime === "image/gif") throw new HttpError(415, "Usa una imagen PNG, JPG o WebP");
    if (!info.w || !info.h || info.w > STICKER_PX || info.h > STICKER_PX) throw new HttpError(400, `El sticker no puede pasar de ${STICKER_PX} píxeles de lado`);
    const n = (db.query("SELECT COUNT(*) AS n FROM user_stickers WHERE user_id = ? AND hidden = 0").get(me.id) as Row).n as number;
    if (n >= STICKER_MAX) throw new HttpError(400, `Puedes tener hasta ${STICKER_MAX} stickers propios, borra alguno`);
    const token = newToken();
    db.query("INSERT INTO user_stickers (token, user_id, mime, data, created_at) VALUES (?, ?, ?, ?, ?)").run(token, me.id, info.mime, bytes, Date.now());
    return json({ created: token, ...stickerLists(me.id) }, 201);
  });
  /** La imagen la puede ver cualquiera con sesión que tenga el código (como llega en un mensaje). */
  route("GET", "/api/sticker-img/:token", true, ({ params }) => {
    const s = visible(params[0]);
    if (!s) throw new HttpError(404, "No encontramos ese sticker");
    return new Response(s.data as Uint8Array, { headers: { "Content-Type": s.mime, "Cache-Control": "private, max-age=86400", "X-Content-Type-Options": "nosniff" } });
  });
  /** Sonido corto adjunto a un sticker: opcional, quien lo creó decide ponerlo o no. */
  route("PUT", "/api/my-stickers/:token/audio", true, async ({ req, params, me }) => {
    if (!stickerLimit(String(me.id))) throw new HttpError(429, "Has creado muchos stickers seguidos, espera un poco");
    const s = db.query("SELECT * FROM user_stickers WHERE token = ? AND user_id = ? AND hidden = 0").get(params[0], me.id) as Row | null;
    if (!s) throw new HttpError(404, "No encontramos ese sticker");
    const ctype = (req.headers.get("content-type") ?? "").toLowerCase();
    if (!ctype.startsWith("audio/")) throw new HttpError(415, "Debe ser un audio");
    if (Number(req.headers.get("content-length") ?? 0) > STICKER_AUDIO_BYTES) throw new HttpError(413, `El sonido pesa demasiado (máximo ${Math.round(STICKER_AUDIO_BYTES / 1024)} KB)`);
    const bytes = new Uint8Array(await req.arrayBuffer());
    if (!bytes.length) throw new HttpError(400, "No se recibió ningún audio");
    if (bytes.length > STICKER_AUDIO_BYTES) throw new HttpError(413, `El sonido pesa demasiado (máximo ${Math.round(STICKER_AUDIO_BYTES / 1024)} KB)`);
    const dur = Number(req.headers.get("x-sticker-duration-ms") ?? NaN);
    if (!Number.isFinite(dur) || dur <= 0 || dur > STICKER_AUDIO_MS_MAX + 500) throw new HttpError(400, `El sonido no puede durar más de ${STICKER_AUDIO_MS_MAX / 1000} segundos`);
    db.query(
      "INSERT INTO sticker_audio (sticker_id, mime, data, duration_ms) VALUES (?, ?, ?, ?) ON CONFLICT(sticker_id) DO UPDATE SET mime = excluded.mime, data = excluded.data, duration_ms = excluded.duration_ms",
    ).run(s.id, ctype, bytes, Math.round(dur));
    return json({ ok: true, ...stickerLists(me.id) }, 201);
  });
  route("DELETE", "/api/my-stickers/:token/audio", true, ({ params, me }) => {
    const s = db.query("SELECT id FROM user_stickers WHERE token = ? AND user_id = ?").get(params[0], me.id) as Row | null;
    if (s) db.query("DELETE FROM sticker_audio WHERE sticker_id = ?").run(s.id);
    return json(stickerLists(me.id));
  });
  route("GET", "/api/sticker-audio/:token", true, ({ params }) => {
    const s = visible(params[0]);
    if (!s) throw new HttpError(404, "No encontramos ese sticker");
    const a = db.query("SELECT * FROM sticker_audio WHERE sticker_id = ?").get(s.id as number) as Row | null;
    if (!a) throw new HttpError(404, "Ese sticker no tiene sonido");
    return new Response(a.data as Uint8Array, { headers: { "Content-Type": a.mime, "Cache-Control": "private, max-age=86400", "X-Content-Type-Options": "nosniff" } });
  });
  route("DELETE", "/api/my-stickers/:token", true, ({ params, me }) => {
    db.query("DELETE FROM user_stickers WHERE token = ? AND user_id = ?").run(params[0], me.id);
    return json(stickerLists(me.id));
  });
  route("PUT", "/api/sticker-favs/:token", true, ({ params, me }) => {
    const s = visible(params[0]);
    if (!s) throw new HttpError(404, "No encontramos ese sticker");
    if (s.user_id === me.id) throw new HttpError(400, "Ese sticker ya es tuyo");
    const n = (db.query("SELECT COUNT(*) AS n FROM sticker_favs WHERE user_id = ?").get(me.id) as Row).n as number;
    if (n >= FAV_MAX) throw new HttpError(400, `Puedes guardar hasta ${FAV_MAX} stickers, quita alguno`);
    db.query("INSERT OR IGNORE INTO sticker_favs (user_id, sticker_id, created_at) VALUES (?, ?, ?)").run(me.id, s.id, Date.now());
    return json(stickerLists(me.id));
  });
  route("DELETE", "/api/sticker-favs/:token", true, ({ params, me }) => {
    const s = tokenRe.test(params[0]) ? (db.query("SELECT id FROM user_stickers WHERE token = ?").get(params[0]) as Row | null) : null;
    if (s) db.query("DELETE FROM sticker_favs WHERE user_id = ? AND sticker_id = ?").run(me.id, s.id);
    return json(stickerLists(me.id));
  });
  route("POST", "/api/sticker-img/:token/report", true, ({ params, me }) => {
    if (!stickerReportLimit(String(me.id))) throw new HttpError(429, "Has enviado muchas denuncias seguidas, espera un poco");
    const s = visible(params[0]);
    if (!s) throw new HttpError(404, "No encontramos ese sticker");
    if (s.user_id === me.id) throw new HttpError(400, "Es tu propio sticker");
    db.query("INSERT OR IGNORE INTO sticker_reports (sticker_id, reporter_id, created_at) VALUES (?, ?, ?)").run(s.id, me.id, Date.now());
    // 25-dic: antes esto no guardaba la propia imagen como prueba (mismo hueco que se encontró y
    // arregló para "Denunciar historia") — quien administra veía solo un texto "[sticker abc123…]",
    // sin la imagen real delante para decidir. `target_kind: 'sticker'` sigue el mismo patrón que
    // publicaciones e historias: imagen y token guardados en el momento, no un enlace que se rompe
    // si el sticker se oculta o se denuncia tanto que se auto-oculta solo.
    db
      .query(
        "INSERT INTO reports (reporter_id, target_id, message_body, reason, detail, created_at, target_kind, content_id, evidence_mime, evidence_image) VALUES (?, ?, ?, 'contenido', 'Sticker propio', ?, 'sticker', ?, ?, ?)",
      )
      .run(me.id, s.user_id, `[sticker ${s.token}]`, Date.now(), s.id, s.mime, s.data);
    const n = (db.query("SELECT COUNT(*) AS n FROM sticker_reports WHERE sticker_id = ?").get(s.id) as Row).n as number;
    if (n >= HIDE_AT) db.query("UPDATE user_stickers SET hidden = 1 WHERE id = ?").run(s.id);
    return json({ ok: true, hidden: n >= HIDE_AT }, 201);
  });

  route("DELETE", "/api/stories/:id", true, ({ params, me }) => {
    const s = storyAny(Number(params[0]));
    if (!s || s.user_id !== me.id) throw new HttpError(404, "No encontramos esa historia");
    db.query("DELETE FROM stories WHERE id = ?").run(s.id);
    if (s.video_file) try { unlinkSync(videoPath(s)); } catch {}
    return json({ ok: true });
  });

  // ---------- archivo y destacadas ----------
  const archiveOn = (uid: number) => ((db.query("SELECT archive FROM story_prefs WHERE user_id = ?").get(uid) as Row | null)?.archive ?? 1) === 1;
  route("GET", "/api/stories/archive", true, ({ me }) => {
    sweep();
    const rows = db.query("SELECT * FROM stories WHERE user_id = ? ORDER BY id DESC LIMIT 200").all(me.id) as Row[];
    // 25-dic: cada historia con foto dice si ya tiene miniatura; el archivo sube la que falte (historias antiguas).
    const withThumb = db.query("SELECT 1 FROM story_images WHERE story_id = ? AND thumb IS NOT NULL");
    return json({ on: archiveOn(me.id), days: ARCHIVE_DAYS, stories: rows.map((r) => ({ ...view(r, me), hasThumb: r.kind === "image" && !!withThumb.get(r.id) })) });
  });
  route("PUT", "/api/stories/archive/settings", true, async ({ req, me }) => {
    const b = await body(req);
    if (typeof b.on !== "boolean") throw new HttpError(400, "Valor no válido");
    db.query("INSERT INTO story_prefs (user_id, archive) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET archive = excluded.archive").run(me.id, b.on ? 1 : 0);
    if (!b.on) sweep();
    return json({ on: b.on });
  });

  // "Ocultar historia a" (como Instagram): una lista propia de personas a quienes NUNCA se les
  // muestra ninguna historia tuya, gestionada una vez (no historia por historia). Registradas
  // antes de la ruta "/api/stories/:id" de más abajo, para que "hidden" no quede atrapada como
  // si fuera un id (mismo cuidado de orden que ya costó un bug real con "archive").
  route("GET", "/api/stories/hidden", true, ({ me }) => {
    const rows = db.query("SELECT hidden_id FROM story_hides WHERE owner_id = ? ORDER BY created_at DESC").all(me.id) as Row[];
    const people = rows.map((r) => userById(r.hidden_id)).filter((u): u is Row => !!u).map((u) => publicUser(u, me));
    return json({ people });
  });
  route("GET", "/api/stories/hidden/:username", true, ({ params, me }) => {
    const u = userByName(decodeURIComponent(params[0]));
    if (!u) throw new HttpError(404, "No encontramos a esa persona");
    const hidden = !!db.query("SELECT 1 FROM story_hides WHERE owner_id = ? AND hidden_id = ?").get(me.id, u.id);
    return json({ hidden });
  });
  route("POST", "/api/stories/hidden/:username", true, ({ params, me }) => {
    const u = userByName(decodeURIComponent(params[0]));
    if (!u || u.id === me.id) throw new HttpError(404, "No encontramos a esa persona");
    db.query("INSERT INTO story_hides (owner_id, hidden_id, created_at) VALUES (?, ?, ?) ON CONFLICT(owner_id, hidden_id) DO NOTHING").run(me.id, u.id, Date.now());
    return json({ hidden: true });
  });
  route("DELETE", "/api/stories/hidden/:username", true, ({ params, me }) => {
    const u = userByName(decodeURIComponent(params[0]));
    if (!u) throw new HttpError(404, "No encontramos a esa persona");
    db.query("DELETE FROM story_hides WHERE owner_id = ? AND hidden_id = ?").run(me.id, u.id);
    return json({ hidden: false });
  });

  // Registrada al final a propósito: con rutas tipo "/api/stories/:id" el servidor compara en el
  // orden en que se registran y usa la primera que calce, así que si esta fuera más arriba se
  // comería por error rutas literales como "/api/stories/archive" (quedaría "archive" como id).
  /** Una historia suelta, para la tarjeta de vista previa cuando se comparte en un chat. */
  route("GET", "/api/stories/:id", true, ({ params, me }) => {
    const s = storyById(Number(params[0]));
    if (!s || !canSee(s, me)) throw new HttpError(404, "Esa historia ya no está disponible");
    const owner = userById(s.user_id);
    if (!owner) throw new HttpError(404, "Esa historia ya no está disponible");
    return json({ story: { ...view(s, me), user: publicUser(owner, me) } });
  });

  /** Destacadas visibles para quien mira: solo las historias que esa persona puede ver (nunca "mejores amigos"). */
  const itemsOf = (hid: number, viewer: Row): Row[] =>
    (db.query("SELECT s.* FROM highlight_items i JOIN stories s ON s.id = i.story_id WHERE i.highlight_id = ? ORDER BY i.position").all(hid) as Row[])
      .filter((s) => s.user_id === viewer.id || (s.audience !== "close" && canSee(s, viewer)));
  const hlView = (h: Row, viewer: Row) => {
    const items = itemsOf(h.id, viewer);
    return items.length || h.user_id === viewer.id ? { id: h.id, title: h.title, count: items.length, cover: items[0] ? { id: items[0].id, kind: items[0].kind, bg: items[0].bg, image: items[0].kind === "image" ? `/api/stories/${items[0].id}/image` : null, video: items[0].kind === "video" ? `/api/stories/${items[0].id}/video` : null } : null } : null;
  };
  route("GET", "/api/users/:username/highlights", true, ({ params, me }) => {
    const u = userByName(decodeURIComponent(params[0]));
    if (!u || (u.id !== me.id && c.blockedEither(u.id, me.id))) return json({ highlights: [] });
    if (u.id !== me.id && publicUser(u, me).limited && !c.hasChat(u.id, me.id)) return json({ highlights: [] });
    const list = (db.query("SELECT * FROM highlights WHERE user_id = ? ORDER BY id DESC").all(u.id) as Row[]).map((h) => hlView(h, me)).filter((x) => x);
    return json({ highlights: list });
  });
  route("GET", "/api/highlights/:id", true, ({ params, me }) => {
    const h = db.query("SELECT * FROM highlights WHERE id = ?").get(Number(params[0])) as Row | null;
    const owner = h ? userById(h.user_id) : null;
    if (!h || !owner || (owner.id !== me.id && (c.blockedEither(owner.id, me.id) || (publicUser(owner, me).limited && !c.hasChat(owner.id, me.id))))) throw new HttpError(404, "No encontramos esa destacada");
    return json({ highlight: { id: h.id, title: h.title }, user: publicUser(owner, me), stories: itemsOf(h.id, me).map((s) => view(s, me)) });
  });

  function readHighlight(b: Row, me: Row, creating: boolean) {
    const title = text(b.title, 20);
    if (creating && !title) throw new HttpError(400, "Ponle un nombre a la destacada");
    let ids: number[] | null = null;
    if (b.stories !== undefined || creating) {
      if (!Array.isArray(b.stories) || b.stories.length < 1 || b.stories.length > MAX_HL_ITEMS) throw new HttpError(400, `Elige entre 1 y ${MAX_HL_ITEMS} historias`);
      ids = [...new Set((b.stories as unknown[]).map((x) => Number(x)))];
      for (const id of ids) {
        const st = storyAny(id);
        if (!st || st.user_id !== me.id) throw new HttpError(400, "Una de las historias no es tuya o ya no existe");
        if (st.audience === "close") throw new HttpError(400, "Las historias de mejores amigos no se pueden destacar");
      }
    }
    return { title, ids };
  }
  // Una transacción: si algo falla a mitad, la destacada conserva sus historias de antes (no queda vacía).
  const setItems = db.transaction((hid: number, ids: number[]) => {
    db.query("DELETE FROM highlight_items WHERE highlight_id = ?").run(hid);
    ids.forEach((id, i) => db.query("INSERT INTO highlight_items (highlight_id, story_id, position) VALUES (?, ?, ?)").run(hid, id, i));
  });
  route("POST", "/api/highlights", true, async ({ req, me }) => {
    const n = (db.query("SELECT COUNT(*) AS n FROM highlights WHERE user_id = ?").get(me.id) as Row).n as number;
    if (n >= MAX_HIGHLIGHTS) throw new HttpError(400, `Puedes tener hasta ${MAX_HIGHLIGHTS} destacadas`);
    const { title, ids } = readHighlight(await body(req), me, true);
    const r = db.query("INSERT INTO highlights (user_id, title, created_at) VALUES (?, ?, ?)").run(me.id, title, Date.now());
    setItems(Number(r.lastInsertRowid), ids!);
    return json({ highlight: hlView(db.query("SELECT * FROM highlights WHERE id = ?").get(Number(r.lastInsertRowid)) as Row, me) }, 201);
  });
  route("PUT", "/api/highlights/:id", true, async ({ req, params, me }) => {
    const h = db.query("SELECT * FROM highlights WHERE id = ? AND user_id = ?").get(Number(params[0]), me.id) as Row | null;
    if (!h) throw new HttpError(404, "No encontramos esa destacada");
    const { title, ids } = readHighlight(await body(req), me, false);
    if (title) db.query("UPDATE highlights SET title = ? WHERE id = ?").run(title, h.id);
    if (ids) setItems(h.id, ids);
    return json({ highlight: hlView(db.query("SELECT * FROM highlights WHERE id = ?").get(h.id) as Row, me) });
  });
  route("DELETE", "/api/highlights/:id", true, ({ params, me }) => {
    const h = db.query("SELECT * FROM highlights WHERE id = ? AND user_id = ?").get(Number(params[0]), me.id) as Row | null;
    if (!h) throw new HttpError(404, "No encontramos esa destacada");
    db.query("DELETE FROM highlights WHERE id = ?").run(h.id);
    return json({ ok: true });
  });

  /** Para «:story:id:» al enviar un mensaje: solo se puede mandar una historia que de verdad puedas ver
   *  (incluye la propia, aunque ya haya vencido, siempre que no la hayan borrado). */
  const canSeeStory = (storyId: number, me: Row) => {
    const s = db.query("SELECT * FROM stories WHERE id = ?").get(storyId) as Row | null;
    return !!s && (s.user_id === me.id || (s.expires_at > Date.now() && canSee(s, me)));
  };
  /** "Quién puede responder": válido para responder solo si la historia sigue activa, se puede ver,
   *  no es tuya propia, y quien la publicó no apagó las respuestas en esa historia concreta.
   *  Devuelve a quien la publicó (para mandarle el mensaje) o null si no se puede responder. */
  const storyForReply = (storyId: number, me: Row): Row | null => {
    const s = storyById(storyId);
    if (!s || s.user_id === me.id || !canSee(s, me) || !s.allow_replies) return null;
    return userById(s.user_id as number);
  };
  /** Para el aro alrededor de la foto de alguien: «new» si tiene alguna sin ver, «seen» si ya las vi, null si no hay. */
  const storyState = (ownerId: number, me: Row): "new" | "seen" | null => {
    const live = activeOf(ownerId).filter((s) => canSee(s, me));
    if (!live.length) return null;
    return ownerId === me.id || live.some((s) => !db.query("SELECT 1 FROM story_views WHERE story_id = ? AND viewer_id = ?").get(s.id, me.id)) ? "new" : "seen";
  };
  return { canSeeStory, storyForReply, storyState };
}
