// Grupos estilo Discord: se crean, se entra con un código de invitación, con insignias y
// avisos de entrada y salida.
import type { ChatMedia } from "./chat-media";
import { FILE_RE, IMG_RE, ONCE_RE, PLACE_RE, searchHit, searchable } from "./chat-media";
import type { Database } from "bun:sqlite";
import { foldSql, foldText } from "./fold";
import { registerGroupModeration } from "./group-moderation";
import { EVENT_RE, createGroupEventsSchema, registerGroupEvents } from "./group-events";
import { mutedNow, muteUntil } from "./mute";
import { TIMERS } from "./timers";
import { neverReuseIds, nextId } from "./ids";
import { isPremium, premiumTier } from "./premium";
import { PROMO_DAY_MS, PROMO_PLANS, isPromoted, promoDays } from "./promotion";
import { GROUP_FX, WELCOME_MAX, allowed, byId, TIER_NAMES, THEME_IDS, byBoard, type FxKind } from "./catalog";

type Row = Record<string, any>;
const DAY = 86_400_000;

export const GROUP_ICONS = ["💬", "🎮", "🎵", "📚", "🌍", "⚽", "🎨", "🍕", "🚀", "🌙", "🔥", "🐾"];
/** Portadas de catálogo, libres para cualquier grupo desde el principio (nunca se paga por ellas,
 *  y ya no hace falta subir de nivel: el sistema de niveles se quitó por no aportar nada). */
export const GROUP_FREE_COVERS = ["aurora", "pro", "graphite", "waves", "mint", "particles", "forest", "lavender", "ocean", "cotton", "sunset"];
/** Las mejoras de la comunidad (personas con Premium que impulsan el grupo) desbloquean estilo, nunca ventajas. */
export const GROUP_BOOST_COVERS: Record<string, number> = { nebula: 1, disco: 1, cyber: 2, arena: 2, storm: 2, galaxy: 3, holo: 3, plasma: 4 };
export const BOOST_TIERS = [2, 5, 10]; // impulsos para el nivel 1, 2 y 3 de mejora
const BOOSTS_PER_USER = 2;
/** Personas a partir de las cuales un grupo es «verificado» (se puede cambiar al crear la app). */
export const VERIFY_AT = 50;
export const BADGE_EMOJIS = ["⭐", "🏆", "👑", "🔥", "💎", "🎯", "🛡️", "🌟", "❤️", "🚀", "🎨", "🎵"];
const MAX_CUSTOM_BADGES = 10;
const MAX_CHANNELS = 12;
const MAX_CATEGORIES = 8;
const MAX_PINS = 30;
const MAX_MENTIONS_PER_MSG = 10;
const MAX_THREADS_PER_CHANNEL = 50;
const THREAD_NAME_MAX = 60;
// Canales de foro (como en Discord): cada publicación es un hilo de verdad desde que se crea, con
// un título propio y hasta unas pocas etiquetas libres (sin catálogo cerrado, para no construir una
// pantalla de gestión de etiquetas aparte en esta primera versión).
const MAX_TAGS_PER_POST = 5;
const TAG_MAX = 20;
// Salas de "estudiar juntos": un temporizador compartido (enfoque/descanso) sobre un canal de voz ya
// existente — no es un canal nuevo de verdad, es una sala de voz con este modo encendido.
const STUDY_FOCUS_MS = 25 * 60_000;
const STUDY_BREAK_MS = 5 * 60_000;
// Canales de voz: la señalización WebRTC se relaya con el propio WebSocket, y las conexiones son
// en malla (cada persona conectada habla directo con cada otra), así que el tope se mantiene bajo
// a propósito — una sala grande de verdad necesitaría un servidor de media (SFU), no esto.
const MAX_VOICE_MEMBERS = 12;
const MAX_ROLES = 15;
const MAX_ROLES_PER_MEMBER = 6;
const MAX_ITEMS = 60;
const ITEM_TITLE_MAX = 60;
const ITEM_SUBTITLE_MAX = 40;
const ITEM_DETAIL_MAX = 220;
const ITEM_IMAGE_MAX_BYTES = 700 * 1024;
const ITEM_IMAGE_MAX_PX = 2000;
// Libertad de imagen en grupos: además del icono-emoji y las portadas de estilo, quien crea el grupo puede
// subir su propio icono y su propia imagen de portada (como la foto/portada de un perfil).
const GROUP_ICON_IMAGE_MAX_BYTES = 512 * 1024;
const GROUP_ICON_IMAGE_MAX_PX = 1024;
const GROUP_COVER_IMAGE_MAX_BYTES = 700 * 1024;
const GROUP_COVER_IMAGE_MAX_PX = 2400;
// Vídeo propio para el momento de unirse/salir del grupo (12-dic): en vez de elegir un estilo del
// catálogo (confeti, corazones...), quien administra el grupo puede subir su propio vídeo corto y
// ese reemplaza por completo el catálogo para ese momento. Reutiliza el mismo almacén de fondos de
// chat (server/backgrounds.ts, c.bg) con su propio "scope" (nada que ver con el fondo de la
// pantalla de llamada) — sin tablas ni rutas de subida de archivo nuevas desde cero. La duración se
// limita en el cliente, al mostrarlo (ver fx.js, FX_VIDEO_MAX_MS): dure lo que dure el archivo, a
// quien lo vea nunca le llega más de ese máximo.
export const GROUP_FX_VIDEO_MAX_BYTES = 10 * 1024 * 1024; // 10 MB
export const GROUP_FX_VIDEO_MAX_SECS = 5;

/** Permisos que se pueden marcar en cada rol. Son solo flags; el dueño del grupo los tiene todos. */
export const PERMISSIONS = [
  { key: "messages", label: "Borrar mensajes", text: "Puede borrar y fijar mensajes de cualquier persona." },
  { key: "kick", label: "Expulsar personas", text: "Puede sacar, vetar y silenciar a miembros del grupo." },
  { key: "badges", label: "Gestionar insignias", text: "Crea, borra y reparte las insignias del grupo." },
  { key: "roles", label: "Gestionar roles", text: "Crea, borra y asigna los roles (menos los del dueño)." },
  { key: "channels", label: "Gestionar canales", text: "Crea, renombra, ordena y borra los canales y categorías de texto." },
  { key: "fx", label: "Cambiar animaciones", text: "Decide las animaciones y la bienvenida del grupo." },
  { key: "publish", label: "Publicar en Comunidades", text: "Decide si el grupo aparece en el directorio de comunidades." },
  { key: "catalog", label: "Gestionar el tablón", text: "Agrega, edita, ordena y borra las publicaciones del catálogo/eventos del grupo." },
] as const;
export type Permission = typeof PERMISSIONS[number]["key"];
const PERMISSION_KEYS = PERMISSIONS.map((p) => p.key) as Permission[];
const parsePermissions = (list: unknown): Permission[] => {
  if (!Array.isArray(list)) return [];
  const out = new Set<Permission>();
  for (const v of list) if (typeof v === "string" && (PERMISSION_KEYS as string[]).includes(v)) out.add(v as Permission);
  return [...out];
};
const DAILY_CAP = 20; // mensajes por día y por persona que cuentan para la insignia "Voz del grupo"
const MAX_MEMBERS = 500;
const MAX_OWNED = 10;
const MAX_JOINED = 50;
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // sin letras y números que se confunden
const HEX_RE = /^#[0-9a-fA-F]{6}$/;

export const BADGES = [
  { id: "founder", label: "Fundador", hint: "Creó el grupo" },
  { id: "pioneer", label: "Pionero", hint: "Entre las primeras 5 personas" },
  { id: "voice", label: "Voz del grupo", hint: "100 puntos de actividad" },
  { id: "veteran", label: "Veterano", hint: "30 días en el grupo" },
];

export interface GroupsContext {
  db: Database;
  route: (method: string, path: string, auth: boolean, fn: (c: any) => Promise<Response> | Response) => void;
  json: (data: unknown, status?: number) => Response;
  body: (req: Request) => Promise<Row>;
  text: (v: unknown, max: number) => string;
  HttpError: new (status: number, message: string) => Error;
  push: (userId: number, payload: unknown) => void;
  /** Aviso de verdad al teléfono (Web Push, server/push.ts) — a diferencia de `push`, llega aunque
   *  la persona no tenga la app abierta en ese momento. */
  sendPush: (userId: number, notif: { title: string; body?: string; url?: string; tag?: string }) => void;
  noticeOn: (userId: number, kind: "groups" | "mentions") => boolean;
  /** Si la persona tiene la app abierta (conectada) en este instante, en algún aparato. */
  online: (userId: number) => boolean;
  /** Guarda en "Actividad": te dieron un rol, o te mencionaron en un canal de un grupo. */
  notify: (userId: number, type: "grouprole" | "groupmention" | "eventsoon", actorId: number, extra?: { postId?: number; noteText?: string }) => void;
  userById: (id: number) => Row | null;
  userByName: (name: string) => Row | null;
  publicUser: (u: Row, viewer: Row | null) => Row;
  hasBlocked: (a: number, b: number) => boolean;
  makeLimiter: (max: number, windowMs: number) => (key: string) => boolean;
  sendLimit: (key: string) => boolean;
  blockedEither: (a: number, b: number) => boolean;
  imageInfo: (b: Uint8Array) => { mime: string; w: number; h: number } | null;
  /** Personas a partir de las cuales un grupo es verificado. */
  verifyAt?: number;
  /** Comprueba que un sticker enviado existe y es del nivel de quien lo manda. */
  checkSticker: (msg: string, me: Row) => void;
  /** Comprueba que un CÓDIGO DE STICKER (no un mensaje entero) es válido, para usarlo como reacción. */
  checkReactionSticker: (code: string, me: Row) => void;
  /** Notas de voz (23-dic): mismo mecanismo ya construido para el chat 1 a 1 (server/app.ts),
   *  reutilizado aquí para canales de texto de un grupo — misma tabla `voice_notes`. */
  voice: {
    limiter: (key: string) => boolean;
    maxBytes: number;
    maxMs: number;
    newToken: () => string;
  };
  /** Fotos en los mensajes (server/chat-media.ts). */
  media: ChatMedia;
  /** Fondos de chat compartidos (server/backgrounds.ts), ya creados en app.ts. */
  bg: {
    getView: (scope: string, skey: string) => Record<string, any>;
    setPreset: (scope: string, skey: string, presetId: string, setBy: number) => void;
    setImage: (scope: string, skey: string, mime: string, bytes: Uint8Array, setBy: number) => void;
    setVideo: (scope: string, skey: string, mime: string, ext: string, bytes: Uint8Array, setBy: number) => void;
    clear: (scope: string, skey: string) => void;
    who: (scope: string, skey: string) => number | null;
    validatePreset: (presetId: unknown, tier: number) => string;
    readUpload: (req: Request, kind: unknown) => Promise<{ isVideo: boolean; mime: string; ext: string; bytes: Uint8Array }>;
    mediaResponse: (req: Request, scope: string, skey: string) => Response;
    setLimit: (key: string) => boolean;
  };
  reportReasons: string[];
  /** Modo prueba de monetización (ver server/premium.ts): activa la promoción de pago gratis para probar el diseño. */
  testMode?: boolean;
}

export function createGroupsSchema(db: Database) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS groups (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      icon TEXT NOT NULL DEFAULT '💬',
      color TEXT NOT NULL DEFAULT '#5B6EF5',
      cover_style TEXT NOT NULL DEFAULT 'aurora',
      code TEXT NOT NULL UNIQUE,
      owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS group_members (
      group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      joined_at INTEGER NOT NULL,
      last_read_id INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (group_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS idx_group_members_user ON group_members (user_id);
    CREATE TABLE IF NOT EXISTS group_messages (
      id INTEGER PRIMARY KEY,
      group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
      sender INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind TEXT NOT NULL DEFAULT 'text',
      body TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_group_messages ON group_messages (group_id, id);
    -- Reacciones a un mensaje de grupo (23-dic): a diferencia del chat 1 a 1 (message_reactions,
    -- limitado antes a 6 emojis fijos), aquí "value" admite desde el principio tanto un emoji suelto
    -- como el código de CUALQUIER sticker del catálogo o propio (":stk:id:"/":cstk:token:"), igual que
    -- ya se podía reaccionar a una publicación del feed — se valida con la misma checkReactionSticker.
    CREATE TABLE IF NOT EXISTS group_message_reactions (
      message_id INTEGER NOT NULL REFERENCES group_messages(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      value TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (message_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS idx_group_message_reactions ON group_message_reactions (message_id);
    -- Encuestas dentro de un canal de texto de un grupo (23-dic, pedido directo: "algo como las
    -- encuestas de wsp"): pregunta + 2-10 opciones, voto único o múltiple, aparece como un mensaje
    -- normal que apunta a la encuesta (":poll:id:", mismo patrón que ":ttt:id:"/":story:id:").
    CREATE TABLE IF NOT EXISTS group_polls (
      id INTEGER PRIMARY KEY,
      group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
      channel_id INTEGER NOT NULL REFERENCES group_channels(id) ON DELETE CASCADE,
      question TEXT NOT NULL,
      options TEXT NOT NULL,
      multi INTEGER NOT NULL DEFAULT 0,
      created_by INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL,
      closed INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS group_poll_votes (
      poll_id INTEGER NOT NULL REFERENCES group_polls(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      option_idx INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (poll_id, user_id, option_idx)
    );
    CREATE INDEX IF NOT EXISTS idx_group_poll_votes ON group_poll_votes (poll_id);
    CREATE TABLE IF NOT EXISTS group_channels (
      id INTEGER PRIMARY KEY,
      group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      pos INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_group_channels ON group_channels (group_id, pos, id);
    CREATE TABLE IF NOT EXISTS group_categories (
      id INTEGER PRIMARY KEY,
      group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      pos INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_group_categories ON group_categories (group_id, pos, id);
    CREATE TABLE IF NOT EXISTS group_pins (
      message_id INTEGER PRIMARY KEY REFERENCES group_messages(id) ON DELETE CASCADE,
      group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
      channel_id INTEGER NOT NULL REFERENCES group_channels(id) ON DELETE CASCADE,
      pinned_by INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_group_pins ON group_pins (channel_id, created_at);
    CREATE TABLE IF NOT EXISTS group_threads (
      id INTEGER PRIMARY KEY,
      group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
      channel_id INTEGER NOT NULL REFERENCES group_channels(id) ON DELETE CASCADE,
      root_message_id INTEGER NOT NULL UNIQUE REFERENCES group_messages(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      created_by INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL,
      closed INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_group_threads ON group_threads (channel_id, created_at);
    CREATE TABLE IF NOT EXISTS group_badges (
      id INTEGER PRIMARY KEY,
      group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      emoji TEXT NOT NULL,
      color TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_group_badges ON group_badges (group_id);
    CREATE TABLE IF NOT EXISTS group_awards (
      badge_id INTEGER NOT NULL REFERENCES group_badges(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
      by_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (badge_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS idx_group_awards_user ON group_awards (user_id);
    CREATE TABLE IF NOT EXISTS group_boosts (
      group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (group_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS group_roles (
      id INTEGER PRIMARY KEY,
      group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      color TEXT NOT NULL,
      pos INTEGER NOT NULL DEFAULT 0,
      perms TEXT NOT NULL DEFAULT '[]',
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_group_roles ON group_roles (group_id);
    CREATE TABLE IF NOT EXISTS group_member_roles (
      role_id INTEGER NOT NULL REFERENCES group_roles(id) ON DELETE CASCADE,
      group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (role_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS idx_gmr_member ON group_member_roles (group_id, user_id);
    CREATE TABLE IF NOT EXISTS group_reports (
      id INTEGER PRIMARY KEY,
      group_id INTEGER NOT NULL,
      reporter_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      reason TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS group_items (
      id INTEGER PRIMARY KEY,
      group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      subtitle TEXT NOT NULL DEFAULT '',
      detail TEXT NOT NULL DEFAULT '',
      link TEXT NOT NULL DEFAULT '',
      mime TEXT,
      image BLOB,
      ver INTEGER NOT NULL DEFAULT 1,
      pos INTEGER NOT NULL DEFAULT 0,
      created_by INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_group_items ON group_items (group_id, pos, id);
    CREATE TABLE IF NOT EXISTS group_icon_images (
      group_id INTEGER PRIMARY KEY REFERENCES groups(id) ON DELETE CASCADE,
      mime TEXT NOT NULL,
      data BLOB NOT NULL,
      ver INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS group_cover_images (
      group_id INTEGER PRIMARY KEY REFERENCES groups(id) ON DELETE CASCADE,
      mime TEXT NOT NULL,
      data BLOB NOT NULL,
      ver INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS group_voice_members (
      group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
      channel_id INTEGER NOT NULL REFERENCES group_channels(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      joined_at INTEGER NOT NULL,
      muted INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (channel_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS idx_group_voice_user ON group_voice_members (user_id);
  `);
  const voiceCols = (db.query("PRAGMA table_info(group_voice_members)").all() as Row[]).map((c) => c.name);
  for (const col of ["cam", "screen"]) if (!voiceCols.includes(col)) db.exec(`ALTER TABLE group_voice_members ADD COLUMN ${col} INTEGER NOT NULL DEFAULT 0`);
  db.exec("DELETE FROM group_voice_members"); // al arrancar no hay nadie conectado: si el servidor se cerró a media llamada, las filas mienten
  const grcols = (db.query("PRAGMA table_info(group_reports)").all() as Row[]).map((c) => c.name);
  if (!grcols.includes("status")) db.exec("ALTER TABLE group_reports ADD COLUMN status TEXT NOT NULL DEFAULT 'open'");
  // Canal de solo anuncios (26-dic): si está encendido, solo quien tiene el permiso de gestionar
  // mensajes (o es dueño/admin) puede escribir en él. Los demás lo leen y reaccionan.
  const gccols = (db.query("PRAGMA table_info(group_channels)").all() as Row[]).map((x) => x.name);
  if (!gccols.includes("locked")) db.exec("ALTER TABLE group_channels ADD COLUMN locked INTEGER NOT NULL DEFAULT 0");
  // 21-dic: antes una denuncia de grupo solo llevaba el motivo en una sola palabra, sin nada que
  // contara qué pasó ni cómo era el grupo en ese momento (si se renombra o se borra después, no
  // quedaba ningún rastro). Ahora lleva detalle libre, igual que denunciar a una persona, y una foto
  // fija (nombre + descripción) de cómo era el grupo al denunciarlo.
  if (!grcols.includes("detail")) db.exec("ALTER TABLE group_reports ADD COLUMN detail TEXT NOT NULL DEFAULT ''");
  if (!grcols.includes("content_snapshot")) db.exec("ALTER TABLE group_reports ADD COLUMN content_snapshot TEXT NOT NULL DEFAULT ''");
  const gcols = (db.query("PRAGMA table_info(groups)").all() as Row[]).map((c) => c.name);
  if (!gcols.includes("discoverable")) db.exec("ALTER TABLE groups ADD COLUMN discoverable INTEGER NOT NULL DEFAULT 0");
  // 15-dic, a pedido explícito: ya no vienen puestas de fábrica — "las de bienvenida, logros,
  // despedida las decidirán los admins y creadores". Un grupo nuevo arranca sin animación en
  // ninguna de las tres, y quien administra las activa desde "Animaciones del grupo" si quiere.
  if (!gcols.includes("fx_join")) db.exec("ALTER TABLE groups ADD COLUMN fx_join TEXT NOT NULL DEFAULT 'none'");
  if (!gcols.includes("fx_leave")) db.exec("ALTER TABLE groups ADD COLUMN fx_leave TEXT NOT NULL DEFAULT 'none'");
  if (!gcols.includes("welcome_text")) db.exec("ALTER TABLE groups ADD COLUMN welcome_text TEXT NOT NULL DEFAULT ''");
  if (!gcols.includes("theme_tag")) db.exec("ALTER TABLE groups ADD COLUMN theme_tag TEXT NOT NULL DEFAULT ''");
  if (!gcols.includes("promoted_until")) db.exec("ALTER TABLE groups ADD COLUMN promoted_until INTEGER");
  const mcols = (db.query("PRAGMA table_info(group_members)").all() as Row[]).map((c) => c.name);
  if (!mcols.includes("role")) db.exec("ALTER TABLE group_members ADD COLUMN role TEXT NOT NULL DEFAULT 'member'");
  // Color del nombre elegido por la propia persona para este grupo: manda sobre el automático
  // (rol personalizado o el fijo de dueño/admin) — ver roleColorMap más abajo.
  if (!mcols.includes("name_color")) db.exec("ALTER TABLE group_members ADD COLUMN name_color TEXT");
  // Silenciar notificaciones de este grupo (por persona): sigues dentro, pero no te llega aviso al
  // teléfono con cada mensaje nuevo. Por defecto no está silenciado (0) — quien se une a un grupo
  // espera enterarse de lo que pasa ahí, igual que en cualquier chat.
  if (!mcols.includes("muted")) db.exec("ALTER TABLE group_members ADD COLUMN muted INTEGER NOT NULL DEFAULT 0");
  if (!mcols.includes("muted_until")) db.exec("ALTER TABLE group_members ADD COLUMN muted_until INTEGER"); // hasta cuándo; vacío = siempre
  const ucols = (db.query("PRAGMA table_info(users)").all() as Row[]).map((c) => c.name);
  if (!ucols.includes("show_achievements")) db.exec("ALTER TABLE users ADD COLUMN show_achievements INTEGER NOT NULL DEFAULT 1");
  const rcols = (db.query("PRAGMA table_info(group_roles)").all() as Row[]).map((c) => c.name);
  if (rcols.length && !rcols.includes("perms")) db.exec("ALTER TABLE group_roles ADD COLUMN perms TEXT NOT NULL DEFAULT '[]'");
  const gmcols = (db.query("PRAGMA table_info(group_messages)").all() as Row[]).map((c) => c.name);
  if (gmcols.length && !gmcols.includes("channel_id")) db.exec("ALTER TABLE group_messages ADD COLUMN channel_id INTEGER NOT NULL DEFAULT 0");
  const chcols = (db.query("PRAGMA table_info(group_channels)").all() as Row[]).map((c) => c.name);
  if (chcols.length && !chcols.includes("category_id")) db.exec("ALTER TABLE group_channels ADD COLUMN category_id INTEGER REFERENCES group_categories(id) ON DELETE SET NULL");
  if (gmcols.length && !gmcols.includes("thread_id")) db.exec("ALTER TABLE group_messages ADD COLUMN thread_id INTEGER REFERENCES group_threads(id) ON DELETE CASCADE");
  // Igual que en messages (server/app.ts): un envío repetido por la app no crea otro mensaje.
  if (gmcols.length && !gmcols.includes("cid")) db.exec("ALTER TABLE group_messages ADD COLUMN cid TEXT; CREATE UNIQUE INDEX IF NOT EXISTS idx_group_messages_cid ON group_messages (sender, cid) WHERE cid IS NOT NULL");
  // 23-dic: "responder a un mensaje" (citarlo), como en el chat 1 a 1 — nunca había llegado a los
  // grupos (solo existía el hilo, un mecanismo más pesado para una sub-conversación sostenida).
  if (gmcols.length && !gmcols.includes("reply_to")) db.exec("ALTER TABLE group_messages ADD COLUMN reply_to INTEGER");
  // 24-dic: editar un mensaje de canal ya enviado — mismo hueco simétrico que en el chat 1 a 1
  // (ver messages.edited_at en server/app.ts), misma decisión de producto: sin límite de tiempo,
  // sin historial, solo la marca "Editado".
  if (gmcols.length && !gmcols.includes("edited_at")) db.exec("ALTER TABLE group_messages ADD COLUMN edited_at INTEGER");
  // Eliminar (26-dic): un mensaje borrado para todos se queda como línea "eliminado" (sin texto, sin reacciones);
  // "deleted_by" dice quién lo borró (la propia persona, o un moderador si no era suyo).
  if (gmcols.length && !gmcols.includes("deleted_at")) db.exec("ALTER TABLE group_messages ADD COLUMN deleted_at INTEGER");
  if (gmcols.length && !gmcols.includes("expires_at")) db.exec("ALTER TABLE group_messages ADD COLUMN expires_at INTEGER; CREATE INDEX IF NOT EXISTS idx_group_messages_expires ON group_messages (expires_at) WHERE expires_at IS NOT NULL;");
  if (!(db.query("PRAGMA table_info(groups)").all() as Row[]).some((r) => r.name === "timer")) db.exec("ALTER TABLE groups ADD COLUMN timer INTEGER NOT NULL DEFAULT 0");
  neverReuseIds(db, "group_messages"); // «leído hasta el número N» dejaría de valer si un número se repitiera
  // Un disparador, y no cada INSERT: así vale igual para texto, fotos, voz, encuestas, hilos y mensajes programados.
  db.exec(`CREATE TRIGGER IF NOT EXISTS group_messages_timer AFTER INSERT ON group_messages WHEN NEW.kind = 'text' AND (SELECT timer FROM groups WHERE id = NEW.group_id) > 0 BEGIN
    UPDATE group_messages SET expires_at = NEW.created_at + (SELECT timer FROM groups WHERE id = NEW.group_id) * 1000 WHERE id = NEW.id;
  END`);
  if (gmcols.length && !gmcols.includes("deleted_by")) db.exec("ALTER TABLE group_messages ADD COLUMN deleted_by INTEGER");
  // Eliminar para mí: cada persona oculta el mensaje solo para sí.
  // Hasta dónde ha leído cada persona en cada canal. «group_members.last_read_id» es solo el punto de partida al entrar.
  db.exec("CREATE TABLE IF NOT EXISTS group_channel_reads (channel_id INTEGER NOT NULL REFERENCES group_channels(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, last_read_id INTEGER NOT NULL, PRIMARY KEY (channel_id, user_id))");
  db.exec("CREATE TABLE IF NOT EXISTS group_message_hides (message_id INTEGER NOT NULL REFERENCES group_messages(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, PRIMARY KEY (message_id, user_id))");
  db.exec("CREATE INDEX IF NOT EXISTS idx_group_message_hides_user ON group_message_hides (user_id, message_id); CREATE INDEX IF NOT EXISTS idx_group_voice_group ON group_voice_members (group_id, channel_id);");
  if (chcols.length && !chcols.includes("kind")) db.exec("ALTER TABLE group_channels ADD COLUMN kind TEXT NOT NULL DEFAULT 'text'");
  // Salas de "estudiar juntos": un canal de voz con el modo de estudio encendido lleva un temporizador
  // compartido (enfoque/descanso) que cualquiera conectada puede ver y controlar.
  if (chcols.length && !chcols.includes("study_mode")) db.exec("ALTER TABLE group_channels ADD COLUMN study_mode INTEGER NOT NULL DEFAULT 0");
  if (chcols.length && !chcols.includes("timer_phase")) db.exec("ALTER TABLE group_channels ADD COLUMN timer_phase TEXT");
  if (chcols.length && !chcols.includes("timer_ends_at")) db.exec("ALTER TABLE group_channels ADD COLUMN timer_ends_at INTEGER");
  // Canales de foro: cada hilo (publicación) lleva sus propias etiquetas.
  const tcols = (db.query("PRAGMA table_info(group_threads)").all() as Row[]).map((c) => c.name);
  if (tcols.length && !tcols.includes("tags")) db.exec("ALTER TABLE group_threads ADD COLUMN tags TEXT NOT NULL DEFAULT '[]'");
}

export function registerGroups(c: GroupsContext) {
  const { db, route, json, body, text, HttpError, push, notify, userById, userByName, publicUser, hasBlocked, imageInfo, testMode, checkReactionSticker } = c;
  /** Set rápido de "quick taps" (igual que en el chat 1 a 1, server/app.ts, MSG_REACTIONS) — cualquier
   *  otro valor tiene que ser un código de sticker válido, comprobado con checkReactionSticker. */
  const QUICK_REACTIONS = ["❤️", "😂", "😮", "😢", "🔥", "👍"];
  function validateReaction(value: string, me: Row) {
    if (QUICK_REACTIONS.includes(value)) return;
    checkReactionSticker(value, me);
  }
  const createLimit = c.makeLimiter(10, 3_600_000);
  const joinLimit = c.makeLimiter(20, 3_600_000);
  const iconImgLimit = c.makeLimiter(10, 3_600_000);
  const coverImgLimit = c.makeLimiter(10, 3_600_000);

  // ---------- consultas ----------
  const groupById = (id: number): Row | null => db.query("SELECT * FROM groups WHERE id = ?").get(id) as Row | null;
  const groupIconVer = (gid: number): number => (db.query("SELECT ver FROM group_icon_images WHERE group_id = ?").get(gid) as Row | null)?.ver ?? 0;
  const groupCoverImgVer = (gid: number): number => (db.query("SELECT ver FROM group_cover_images WHERE group_id = ?").get(gid) as Row | null)?.ver ?? 0;
  /** URL versionada de la imagen personalizada del grupo, o null si no tiene (usa el icono-emoji/portada de estilo). */
  const groupIconImageUrl = (gid: number): string | null => { const v = groupIconVer(gid); return v ? `/api/groups/${gid}/icon-image?v=${v}` : null; };
  const groupCoverImageUrl = (gid: number): string | null => { const v = groupCoverImgVer(gid); return v ? `/api/groups/${gid}/cover-image?v=${v}` : null; };
  const memberIds = (gid: number): number[] => (db.query("SELECT user_id FROM group_members WHERE group_id = ? ORDER BY joined_at, user_id").all(gid) as Row[]).map((r) => r.user_id);
  const isMember = (gid: number, uid: number) => !!db.query("SELECT 1 FROM group_members WHERE group_id = ? AND user_id = ?").get(gid, uid);
  const countMembers = (gid: number) => (db.query("SELECT COUNT(*) AS n FROM group_members WHERE group_id = ?").get(gid) as Row).n as number;

  function activity(gid: number) {
    const rows = db.query("SELECT sender, created_at / 86400000 AS d, COUNT(*) AS n FROM group_messages WHERE group_id = ? AND kind = 'text' AND deleted_at IS NULL GROUP BY sender, d").all(gid) as Row[];
    const per = new Map<number, number>();
    let total = 0;
    for (const r of rows) {
      const x = Math.min(r.n as number, DAILY_CAP);
      per.set(r.sender as number, (per.get(r.sender as number) ?? 0) + x);
      total += x;
    }
    return { per, total };
  }

  function badgesFor(g: Row, uid: number, xp: number, joinedAt: number, rank: number) {
    const out: string[] = [];
    if (g.owner_id === uid) out.push("founder");
    if (rank < 5) out.push("pioneer");
    if (xp >= 100) out.push("voice");
    if (Date.now() - joinedAt >= 30 * DAY) out.push("veteran");
    return out;
  }

  const verifyAt = c.verifyAt ?? VERIFY_AT;
  const roleOf = (g: Row, uid: number): "owner" | "admin" | "member" => {
    if (g.owner_id === uid) return "owner";
    const r = db.query("SELECT role FROM group_members WHERE group_id = ? AND user_id = ?").get(g.id, uid) as Row | null;
    return r?.role === "admin" ? "admin" : "member";
  };
  const canManage = (g: Row, uid: number) => roleOf(g, uid) !== "member";
  /** El dueño siempre, los administradores también; los demás solo si alguno de sus roles trae el permiso. */
  function hasPerm(g: Row, uid: number, perm: Permission): boolean {
    const role = roleOf(g, uid);
    if (role === "owner" || role === "admin") return true;
    const rows = db.query("SELECT r.perms FROM group_member_roles mr JOIN group_roles r ON r.id = mr.role_id WHERE mr.group_id = ? AND mr.user_id = ?").all(g.id, uid) as Row[];
    for (const r of rows) {
      try {
        const p = JSON.parse((r.perms as string) || "[]");
        if (Array.isArray(p) && p.includes(perm)) return true;
      } catch {}
    }
    return false;
  }
  const isVerified = (g: Row) => countMembers(g.id) >= verifyAt;

  /** Impulsos activos: solo cuentan los de personas que siguen teniendo Premium. */
  function boostInfo(g: Row, me: Row | null) {
    const rows = db.query("SELECT b.user_id, u.premium_until FROM group_boosts b JOIN users u ON u.id = b.user_id WHERE b.group_id = ?").all(g.id) as Row[];
    const active = rows.filter((r) => isPremium(r));
    const count = active.length;
    const tier = BOOST_TIERS.filter((n) => count >= n).length;
    return { count, tier, next: tier < BOOST_TIERS.length ? BOOST_TIERS[tier] : null, tiers: BOOST_TIERS, mine: !!me && active.some((r) => r.user_id === me.id) };
  }
  /** Nivel de animaciones del grupo: el mejor entre el Premium de quien lo creó y las mejoras de la comunidad. */
  function groupTier(g: Row) {
    const owner = userById(g.owner_id);
    const bt = boostInfo(g, null).tier;
    return Math.max(premiumTier(owner), bt >= 3 ? 2 : bt >= 1 ? 1 : 0);
  }
  /** Clave del vídeo propio de unirse/salir de un grupo en el almacén de fondos (c.bg). */
  const fxVideoKey = (gid: number, kind: "join" | "leave") => `g${gid}-${kind}`;
  /** Animaciones que se usan ahora (si el grupo perdió el nivel, vuelven las básicas). Si el grupo
   *  subió su propio vídeo para unirse/salir, ese vídeo reemplaza al estilo de catálogo elegido —
   *  no hace falta Premium ni mejoras para esto, es contenido propio del grupo, no del catálogo. */
  function fxOf(g: Row) {
    const tier = groupTier(g);
    const jv = c.bg.getView("groupfx", fxVideoKey(g.id, "join"));
    const lv = c.bg.getView("groupfx", fxVideoKey(g.id, "leave"));
    return {
      join: allowed(GROUP_FX.join, g.fx_join, tier).id,
      leave: allowed(GROUP_FX.leave, g.fx_leave, tier).id,
      welcome: g.welcome_text as string,
      joinVideo: jv.kind === "video" ? jv.url : null,
      leaveVideo: lv.kind === "video" ? lv.url : null,
    };
  }
  const myBoostsUsed = (uid: number) => (db.query("SELECT COUNT(*) AS n FROM group_boosts WHERE user_id = ?").get(uid) as Row).n as number;

  function groupView(g: Row, me: Row) {
    const boost = boostInfo(g, me);
    const cover = GROUP_BOOST_COVERS[g.cover_style] && boost.tier < GROUP_BOOST_COVERS[g.cover_style] ? "aurora" : g.cover_style;
    const verified = isVerified(g);
    return {
      id: g.id,
      name: g.name,
      description: g.description,
      icon: g.icon,
      iconImage: groupIconImageUrl(g.id),
      color: g.color,
      cover: { style: cover, color: g.color, image: groupCoverImageUrl(g.id) },
      theme: g.theme_tag || null,
      members: countMembers(g.id),
      role: roleOf(g, me.id),
      verified,
      verifyAt,
      discoverable: verified && g.discoverable === 1,
      boost,
      fx: fxOf(g),
      fxTier: groupTier(g),
      boostsLeft: Math.max(0, BOOSTS_PER_USER - myBoostsUsed(me.id)),
      code: g.code,
      createdAt: g.created_at,
      boostUnlock: GROUP_BOOST_COVERS,
      sponsored: isPromoted(g),
      timer: (g.timer as number) ?? 0,
      muted: mutedNow(db.query("SELECT muted, muted_until FROM group_members WHERE group_id = ? AND user_id = ?").get(g.id, me.id) as Row | null),
    };
  }

  const badgeRows = (gid: number) => (db.query("SELECT id, name, emoji, color FROM group_badges WHERE group_id = ? ORDER BY id").all(gid) as Row[]);

  // ---------- tablón del grupo (catálogo, lanzamientos, eventos o partidos, según la temática) ----------
  const itemRows = (gid: number) =>
    (db.query("SELECT id, title, subtitle, detail, link, ver, mime, created_by, created_at FROM group_items WHERE group_id = ? ORDER BY pos, id").all(gid) as Row[]).map((r) => ({
      id: r.id,
      title: r.title,
      subtitle: r.subtitle,
      detail: r.detail,
      link: r.link || null,
      image: r.mime ? `/api/groups/${gid}/items/${r.id}/image?v=${r.ver}` : null,
      createdBy: r.created_by,
      createdAt: r.created_at,
    }));
  function parseItemLink(raw: unknown): string {
    if (raw === undefined || raw === null || raw === "") return "";
    const urlText = typeof raw === "string" ? raw.trim() : "";
    let u: URL;
    try {
      u = new URL(/^[a-z]+:\/\//i.test(urlText) ? urlText : "https://" + urlText);
    } catch {
      throw new HttpError(400, "Revisa el enlace: no parece una dirección válida");
    }
    if (u.protocol !== "https:" && u.protocol !== "http:") throw new HttpError(400, "Solo se pueden enlazar direcciones web (https)");
    if (!u.hostname.includes(".")) throw new HttpError(400, "Revisa el enlace: no parece una dirección válida");
    if (u.toString().length > 300) throw new HttpError(400, "Ese enlace es demasiado largo");
    return u.toString();
  }
  const parseBadge = (name: unknown, emoji: unknown, color: unknown) => {
    const n = text(name, 16);
    if (n.length < 2) throw new HttpError(400, "El nombre de la insignia debe tener al menos 2 letras");
    if (typeof emoji !== "string" || !BADGE_EMOJIS.includes(emoji)) throw new HttpError(400, "Símbolo no válido");
    if (typeof color !== "string" || !HEX_RE.test(color)) throw new HttpError(400, "Color no válido");
    return { name: n, emoji, color: color.toUpperCase() };
  };

  // ---------- canales de texto, agrupados en categorías (como en Discord) ----------
  const channelRows = (gid: number) =>
    db
      .query(
        "SELECT id, name, pos, kind, locked, slow, category_id as categoryId, study_mode as studyMode, timer_phase as timerPhase, timer_ends_at as timerEndsAt, (SELECT COUNT(*) FROM group_pins WHERE channel_id = group_channels.id) as pinCount, (SELECT COUNT(*) FROM group_voice_members WHERE channel_id = group_channels.id) as voiceCount, (SELECT COUNT(*) FROM group_threads WHERE channel_id = group_channels.id) as postCount FROM group_channels WHERE group_id = ? ORDER BY pos, id",
      )
      .all(gid)
      .map((r: any) => ({ ...r, studyMode: r.studyMode === 1, locked: r.locked === 1 })) as Row[];
  const categoryRows = (gid: number) => db.query("SELECT id, name, pos FROM group_categories WHERE group_id = ? ORDER BY pos, id").all(gid) as Row[];
  const pinnedIdsOf = (cid: number): Set<number> => new Set((db.query("SELECT message_id FROM group_pins WHERE channel_id = ?").all(cid) as Row[]).map((r) => r.message_id as number));
  /** Menciones @usuario dentro de un mensaje de canal: solo cuentan quienes son miembros del grupo. */
  function extractMentions(gid: number, bodyText: string): { id: number; username: string }[] {
    const out = new Map<number, string>();
    const re = /(^|[^\w])@([a-z0-9._]{3,20})/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(bodyText))) {
      const u = userByName(m[2].toLowerCase());
      if (u && isMember(gid, u.id)) out.set(u.id, u.username);
      if (out.size >= MAX_MENTIONS_PER_MSG) break;
    }
    return [...out].map(([id, username]) => ({ id, username }));
  }

  // ---------- hilos dentro de un canal (como en Discord) ----------
  const threadById = (gid: number, tid: number): Row | null => db.query("SELECT * FROM group_threads WHERE id = ? AND group_id = ?").get(tid, gid) as Row | null;
  const threadByRoot = (mid: number): Row | null => db.query("SELECT * FROM group_threads WHERE root_message_id = ?").get(mid) as Row | null;
  // Quién borró un mensaje, visto por quien mira: "me" (yo), "mod" (alguien con permiso de mensajes) o "sender" (su autor).
  // La burbuja y la lista de grupos usan esta misma regla, para que nunca digan cosas distintas.
  const deletedByFor = (viewerId: number, m: Row): "me" | "mod" | "sender" =>
    m.deleted_by === viewerId ? "me" : m.deleted_by == null || m.deleted_by === m.sender ? "sender" : "mod";
  const threadReplyCount = (tid: number): number => (db.query("SELECT COUNT(*) AS n FROM group_messages WHERE thread_id = ? AND deleted_at IS NULL").get(tid) as Row).n as number;
  const threadLastAt = (tid: number): number | null => (db.query("SELECT MAX(created_at) AS a FROM group_messages WHERE thread_id = ? AND deleted_at IS NULL").get(tid) as Row)?.a ?? null;
  /** Forma pública de un hilo (nunca el 0/1 crudo de SQLite para "cerrado"). */
  function threadView(t: Row) {
    const replies = threadReplyCount(t.id);
    let tags: string[] = [];
    try { const p = JSON.parse((t.tags as string) || "[]"); if (Array.isArray(p)) tags = p; } catch {}
    return { id: t.id, name: t.name, closed: t.closed === 1, channel: t.channel_id, rootMessage: t.root_message_id, createdBy: t.created_by, createdAt: t.created_at, replies, lastAt: replies ? threadLastAt(t.id) : t.created_at, tags };
  }
  /** Etiquetas libres de una publicación de foro: hasta MAX_TAGS_PER_POST, recortadas y sin repetidas. */
  function parseTags(raw: unknown): string[] {
    if (!Array.isArray(raw)) return [];
    const out = new Set<string>();
    for (const t0 of raw) {
      if (typeof t0 !== "string") continue;
      const t1 = t0.trim().toLowerCase().slice(0, TAG_MAX);
      if (t1) out.add(t1);
      if (out.size >= MAX_TAGS_PER_POST) break;
    }
    return [...out];
  }
  /** Resumen del hilo de un mensaje raíz, para mostrar la vista previa de respuestas en el canal. */
  function threadInfoOf(mid: number): Row | null {
    const t = threadByRoot(mid);
    return t ? threadView(t) : null;
  }
  function threadCountIn(cid: number): number {
    return (db.query("SELECT COUNT(*) AS n FROM group_threads WHERE channel_id = ?").get(cid) as Row).n as number;
  }
  /** Avisa a los miembros del grupo de un evento dentro de un hilo (nuevo mensaje, etc). */
  function broadcastThread(gid: number, payload: Record<string, unknown>, actorId: number | null = null) {
    for (const uid of memberIds(gid)) {
      if (actorId && uid !== actorId && hasBlocked(uid, actorId)) continue;
      const viewer = userById(uid)!;
      const out: Record<string, unknown> = { ...payload };
      if (payload.message) {
        const g = groupById(gid)!;
        out.message = messageView(payload.message as Row, viewer, roleColorMap(g));
      }
      push(uid, out);
    }
  }
  /** Asegura que el grupo tenga al menos un canal; los mensajes antiguos pasan al primero. */
  function ensureChannels(gid: number): Row[] {
    let rows = channelRows(gid);
    if (!rows.length) {
      db.query("INSERT INTO group_channels (group_id, name, pos, created_at) VALUES (?, 'general', 0, ?)").run(gid, Date.now());
      rows = channelRows(gid);
    }
    db.query("UPDATE group_messages SET channel_id = ? WHERE group_id = ? AND channel_id = 0").run(rows[0].id, gid);
    return rows;
  }
  const channelOf = (gid: number, cid: number) => db.query("SELECT * FROM group_channels WHERE id = ? AND group_id = ?").get(cid, gid) as Row | null;
  const categoryOf = (gid: number, catid: number) => db.query("SELECT * FROM group_categories WHERE id = ? AND group_id = ?").get(catid, gid) as Row | null;
  /** Canal de solo anuncios (26-dic): solo quien puede gestionar mensajes escribe en él. */
  const assertCanPost = (g: Row, ch: Row, uid: number) => {
    if (ch.locked && !hasPerm(g, uid, "messages")) throw new HttpError(403, "Solo quienes gestionan mensajes pueden escribir en este canal de anuncios");
    moderation.assertNotSilenced(g.id, uid);
    moderation.assertSlow(g, ch, uid);
  };

  // ---------- roles del grupo (como en Discord: nombre y color; los pone quien administra) ----------
  const roleRows = (gid: number) => (db.query("SELECT id, name, color, perms FROM group_roles WHERE group_id = ? ORDER BY pos, id").all(gid) as Row[]).map((r) => ({ id: r.id, name: r.name, color: r.color, perms: parsePermissions(JSON.parse((r.perms as string) || "[]")) }));
  const parseRoleBody = (name: unknown, color: unknown, perms: unknown) => {
    const n = text(name, 20);
    if (n.length < 2) throw new HttpError(400, "El nombre del rol debe tener al menos 2 letras");
    if (typeof color !== "string" || !HEX_RE.test(color)) throw new HttpError(400, "Color no válido");
    const p = parsePermissions(perms);
    return { name: n, color: color.toUpperCase(), perms: p };
  };
  /** Roles de cada miembro, en orden: el primero (el más antiguo del grupo) da el color del nombre. */
  function memberRolesMap(gid: number) {
    const map = new Map<number, Row[]>();
    for (const r of db.query("SELECT mr.user_id, r.id, r.name, r.color FROM group_member_roles mr JOIN group_roles r ON r.id = mr.role_id WHERE mr.group_id = ? ORDER BY r.pos, r.id").all(gid) as Row[]) {
      map.set(r.user_id, [...(map.get(r.user_id) ?? []), { id: r.id, name: r.name, color: r.color }]);
    }
    return map;
  }
  // Color del nombre en el chat y en la lista de miembros: por defecto, el rol propio del
  // dueño/administración (gratis, siempre presente) o el de un rol personalizado con color.
  // Pero, por encima de todo eso, **cada persona puede elegir su propio color** para su nombre
  // en este grupo (ver /api/groups/:id/my-color) — si lo eligió, ese manda siempre, incluso
  // sobre el dorado/naranja automático de dueño/admin: el color automático es solo el valor por
  // defecto hasta que la persona decide el suyo.
  const OWNER_NAME_COLOR = "#FFD166";
  const ADMIN_NAME_COLOR = "#FF7A5C";
  const personalNameColors = (gid: number): Map<number, string> => {
    const map = new Map<number, string>();
    for (const r of db.query("SELECT user_id, name_color FROM group_members WHERE group_id = ? AND name_color IS NOT NULL").all(gid) as Row[]) {
      map.set(r.user_id as number, r.name_color as string);
    }
    return map;
  };
  function roleColorMap(g: Row) {
    const custom = memberRolesMap(g.id);
    const mine = personalNameColors(g.id);
    const map = new Map<number, { color: string; tier: "owner" | "admin" | null; roleName: string | null }>();
    for (const uid of memberIds(g.id)) {
      const top = custom.get(uid)?.[0] as Row | undefined;
      const tier = g.owner_id === uid ? "owner" : roleOf(g, uid) === "admin" ? "admin" : null;
      const auto = (top?.color as string | undefined) ?? (tier === "owner" ? OWNER_NAME_COLOR : tier === "admin" ? ADMIN_NAME_COLOR : undefined);
      const color = mine.get(uid) ?? auto;
      // La etiqueta de texto junto al nombre: dueño/admin siempre dice "Creador"/"Admin"; alguien
      // sin cargo pero con rol personalizado propio lleva el nombre de ese rol (p. ej. "VIP"),
      // así se nota igual que al dueño/admin, no solo con color — mismo trato para todos. Elegir
      // un color propio no quita esta etiqueta, solo reemplaza de dónde viene el color.
      if (color) map.set(uid, { color, tier, roleName: tier ? null : ((top?.name as string | undefined) ?? null) });
    }
    return map;
  }

  function membersView(g: Row, me: Row) {
    const { per } = activity(g.id);
    // El orden de entrada solo sirve para calcular la insignia de "pionero"; la lista que se ve
    // va por jerarquía (dueño, administradores, con rol, miembros) y dentro de cada grupo por nombre,
    // como en Discord — no por quién entró primero.
    const rows = db.query("SELECT user_id, joined_at, role, name_color, silenced_until FROM group_members WHERE group_id = ? ORDER BY joined_at, user_id").all(g.id) as Row[];
    const rolesBy = memberRolesMap(g.id);
    const canModerate = hasPerm(g, me.id, "kick");
    const awards = new Map<number, Row[]>();
    for (const a of db.query("SELECT a.user_id, b.id, b.name, b.emoji, b.color FROM group_awards a JOIN group_badges b ON b.id = a.badge_id WHERE a.group_id = ? ORDER BY a.created_at").all(g.id) as Row[]) {
      awards.set(a.user_id, [...(awards.get(a.user_id) ?? []), { id: a.id, name: a.name, emoji: a.emoji, color: a.color }]);
    }
    const items = rows.map((r, rank) => {
      const u = userById(r.user_id)!;
      const xp = per.get(u.id) ?? 0;
      // Cada persona decide si enseña sus logros; los demás no los ven (ella sí).
      const show = u.id === me.id || u.show_achievements === 1;
      const role = g.owner_id === u.id ? "owner" : r.role === "admin" ? "admin" : "member";
      const myRoles = rolesBy.get(u.id) ?? [];
      const tier = role === "owner" ? 0 : role === "admin" ? 1 : myRoles.length ? 2 : 3;
      return {
        user: publicUser(u, me),
        role,
        roles: myRoles,
        nameColor: (r.name_color as string | null) ?? null,
        joinedAt: r.joined_at,
        badges: show ? badgesFor(g, u.id, xp, r.joined_at, rank) : [],
        awards: show ? (awards.get(u.id) ?? []) : [],
        achievementsHidden: !show,
        // el silencio solo lo sabe la propia persona y quien modera
        silencedUntil: (u.id === me.id || canModerate) && r.silenced_until > Date.now() ? r.silenced_until as number : 0,
        _tier: tier,
        _name: ((u.name as string) || (u.username as string) || "").toLowerCase(),
      };
    });
    items.sort((a, b) => a._tier - b._tier || a._name.localeCompare(b._name, "es"));
    return items.map(({ _tier, _name, ...rest }) => rest);
  }

  /** Reacciones de un mensaje de grupo, agrupadas por valor (igual que reactionsOf en server/app.ts
   *  para el chat 1 a 1), con "mine" calculado para quien mira — por eso `broadcast()` vuelve a pintar
   *  el mensaje entero (messageView) para cada miembro en vez de mandar un único paquete a todos. */
  function groupReactionsOf(messageId: number, viewerId: number) {
    const rows = db.query("SELECT user_id, value FROM group_message_reactions WHERE message_id = ? ORDER BY created_at, user_id").all(messageId) as Row[];
    const byValue = new Map<string, { value: string; count: number; mine: boolean }>();
    for (const r of rows) {
      const v = r.value as string;
      const entry = byValue.get(v) ?? { value: v, count: 0, mine: false };
      entry.count++;
      if (r.user_id === viewerId) entry.mine = true;
      byValue.set(v, entry);
    }
    return [...byValue.values()];
  }

  function messageView(
    m: Row,
    me: Row,
    roleColors: Map<number, { color: string; tier: "owner" | "admin" | null; roleName: string | null }> = new Map(),
    pinnedIds: Set<number> = new Set(),
  ) {
    const u = userById(m.sender)!;
    const rc = roleColors.get(u.id);
    if (m.deleted_at != null) {
      const deletedBy = deletedByFor(me.id, m);
      return {
        id: m.id, kind: m.kind, body: "", at: m.created_at, mine: m.sender === me.id, channel: m.channel_id,
        pinned: false, mentions: [], mentionsMe: false, thread: null, replyTo: null, reactions: [], edited: false,
        deleted: true, deletedBy,
        sender: { username: u.username, name: u.name, photo: publicUser(u, me).photo, roleColor: rc?.color ?? null, roleTier: rc?.tier ?? null, roleName: rc?.roleName ?? null },
      };
    }
    const mentions = m.kind === "text" ? extractMentions(m.group_id, m.body) : [];
    // "Responder a un mensaje" (23-dic): a diferencia del chat 1 a 1 (solo dos personas, "mine" ya
    // dice quién es), en un grupo hace falta además el NOMBRE de quien escribió el citado.
    let replyTo: { id: number; mine: boolean; senderName: string; body: string } | { id: number; gone: true } | null = null;
    if (m.reply_to != null) {
      const p = db.query("SELECT id, sender, body, deleted_at FROM group_messages WHERE id = ? AND group_id = ?").get(m.reply_to, m.group_id) as Row | null;
      const pu = p ? userById(p.sender as number) : null;
      replyTo = p && pu ? { id: p.id as number, mine: p.sender === me.id, senderName: p.sender === me.id ? "Tú" : pu.name, body: p.deleted_at != null ? "" : (p.body as string), deleted: p.deleted_at != null } : { id: m.reply_to as number, gone: true };
    }
    return {
      id: m.id,
      kind: m.kind,
      body: m.body,
      at: m.created_at,
      mine: m.sender === me.id,
      channel: m.channel_id,
      pinned: pinnedIds.has(m.id),
      mentions: mentions.map((x) => x.username),
      mentionsMe: mentions.some((x) => x.id === me.id),
      thread: m.thread_id ? null : threadInfoOf(m.id),
      replyTo,
      reactions: groupReactionsOf(m.id as number, me.id),
      sender: { username: u.username, name: u.name, photo: publicUser(u, me).photo, roleColor: rc?.color ?? null, roleTier: rc?.tier ?? null, roleName: rc?.roleName ?? null },
      edited: m.edited_at != null,
      once: c.media.onceView(m.body as string, me.id as number, m.sender as number),
      deleted: false,
    };
  }

  /** Mismo alcance que "Copiar"/"Reenviar" en el canal (ver isPlainText en views-groups.js): un
   *  mensaje de texto de verdad, nunca el token crudo de un sticker, nota de voz, encuesta o
   *  contenido compartido — editar uno de esos lo rompería en silencio. */
  function isEditableMessageBody(msg: string): boolean {
    if (!msg) return false;
    if (/^:post:\d{1,9}:$/.test(msg) || /^:story:\d{1,9}:$/.test(msg) || /^:user:[a-z0-9._]{3,20}:$/.test(msg) || PLACE_RE.test(msg)) return false;
    if (/^:stk:[a-z0-9]{2,20}:$/.test(msg) || /^:cs:[a-z0-9]{16}:$/.test(msg)) return false;
    if (/^:voice:[a-z0-9]{16}:\d{1,6}:$/.test(msg) || IMG_RE.test(msg) || ONCE_RE.test(msg) || FILE_RE.test(msg)) return false;
    if (/^:ttt:\d{1,9}:$/.test(msg) || /^:poll:\d{1,9}:$/.test(msg) || EVENT_RE.test(msg)) return false;
    return true;
  }

  function addSystem(gid: number, uid: number, kind: string, bodyText = "") {
    const main = ensureChannels(gid)[0];
    const info = db.query("INSERT INTO group_messages (id, group_id, sender, kind, body, channel_id, created_at) VALUES (" + nextId("group_messages") + ", ?, ?, ?, ?, ?, ?)").run(gid, uid, kind, bodyText, main.id, Date.now());
    return db.query("SELECT * FROM group_messages WHERE id = ?").get(Number(info.lastInsertRowid)) as Row;
  }

  /** Avisa a los miembros (menos a quienes han bloqueado a la persona que actúa). */
  function broadcast(gid: number, payload: Record<string, unknown>, actorId: number | null = null, exceptId: number | null = null) {
    for (const uid of memberIds(gid)) {
      if (uid === exceptId) continue;
      if (actorId && uid !== actorId && hasBlocked(uid, actorId)) continue;
      const viewer = userById(uid)!;
      const out: Record<string, unknown> = { ...payload };
      if (payload.message) {
        const g = groupById(gid)!;
        out.message = messageView(payload.message as Row, viewer, roleColorMap(g));
      }
      push(uid, out);
    }
  }

  /** Aviso de verdad al teléfono (llega aunque la app esté cerrada) para quien no tenga el grupo
   *  abierto en ese instante y no lo haya silenciado — antes un grupo solo "avisaba" si ya tenías la
   *  app abierta, así que nadie se enteraba de nada nuevo salvo que la tuviera abierta por casualidad;
   *  un chat 1 a 1 sí avisaba de verdad. Mismo criterio que ahí: nada de contenido del mensaje en el
   *  aviso, solo quién escribió y dónde. */
  function notifyGroupMessage(g: Row, from: Row, channelName: string | null, exclude: Set<number> = new Set()) {
    const rows = db.query("SELECT user_id, muted, muted_until FROM group_members WHERE group_id = ?").all(g.id) as Row[];
    for (const r of rows) {
      const uid = r.user_id as number;
      if (uid === from.id || exclude.has(uid) || mutedNow(r)) continue;
      if (hasBlocked(uid, from.id) || c.online(uid) || !c.noticeOn(uid, "groups")) continue;
      c.sendPush(uid, {
        title: `${from.name} escribió en ${g.name}`,
        body: channelName ? `#${channelName}` : "Toca para abrir el grupo",
        url: `#/grupo/${g.id}`,
        tag: `group-${g.id}`,
      });
    }
  }

  function newCode(): string {
    for (let tries = 0; tries < 20; tries++) {
      const bytes = crypto.getRandomValues(new Uint8Array(8));
      const code = [...bytes].map((b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join("");
      if (!db.query("SELECT 1 FROM groups WHERE code = ?").get(code)) return code;
    }
    throw new HttpError(500, "No se pudo crear el código");
  }

  function mustBeMember(idParam: string, me: Row) {
    const g = groupById(Number(idParam));
    if (!g || !isMember(g.id, me.id)) throw new HttpError(404, "No encontramos ese grupo");
    return g;
  }

  /** 24-dic, pedido directo tras el panel de denuncias ("tiene que haber algo que te lleve y te
   *  enfoque directamente a lo que denunciaron"): quien administra necesita poder ABRIR un grupo
   *  denunciado para revisar el mensaje real, aunque no sea miembro de ese grupo — con `mustBeMember`
   *  a secas, el enlace "Ver tal como está ahora" de una denuncia de grupo ya fallaba en silencio
   *  (404) si la cuenta administradora nunca se había unido. Usado SOLO en las rutas de solo lectura
   *  que hacen falta para revisar una denuncia (ver el grupo y sus mensajes) — nunca para publicar,
   *  gestionar ni ninguna acción que cambie el grupo, que siguen exigiendo ser miembro de verdad. */
  function mustBeMemberOrAdmin(idParam: string, me: Row) {
    const g = groupById(Number(idParam));
    if (!g) throw new HttpError(404, "No encontramos ese grupo");
    if (!isMember(g.id, me.id) && me.is_admin !== 1) throw new HttpError(404, "No encontramos ese grupo");
    return g;
  }

  function parseLook(b: Row, g: Row | null) {
    const name = b.name === undefined ? g?.name : text(b.name, 30);
    if (!name || name.length < 2) throw new HttpError(400, "El nombre debe tener al menos 2 letras");
    const description = b.description === undefined ? (g?.description ?? "") : text(b.description, 160);
    const icon = b.icon === undefined ? (g?.icon ?? GROUP_ICONS[0]) : b.icon;
    if (!GROUP_ICONS.includes(icon)) throw new HttpError(400, "Icono no válido");
    const color = b.color === undefined ? (g?.color ?? "#4F5DF0") : b.color;
    if (typeof color !== "string" || !HEX_RE.test(color)) throw new HttpError(400, "Color no válido");
    const style = b.cover === undefined ? (g?.cover_style ?? "aurora") : b.cover;
    // "photo" (imagen de portada personalizada) no es un estilo del catálogo: se pone sola al subir la imagen.
    if (style !== "photo" && !GROUP_FREE_COVERS.includes(style) && !(style in GROUP_BOOST_COVERS)) throw new HttpError(400, "Portada no válida");
    if (style !== g?.cover_style && style in GROUP_BOOST_COVERS && (!g || boostInfo(g, null).tier < GROUP_BOOST_COVERS[style])) throw new HttpError(403, "Esta portada se desbloquea con las mejoras de la comunidad");
    let theme = g?.theme_tag ?? "";
    if (b.theme !== undefined) {
      if (b.theme !== null && b.theme !== "" && !THEME_IDS.includes(b.theme)) throw new HttpError(400, "Tema no válido");
      theme = b.theme || "";
    }
    return { name, description, icon, color: color.toUpperCase(), style, theme };
  }

  // ---------- leído, canal por canal ----------
  const markRead = (cid: number, uid: number, upTo: number) =>
    db.query("INSERT INTO group_channel_reads (channel_id, user_id, last_read_id) VALUES (?1, ?2, ?3) ON CONFLICT(channel_id, user_id) DO UPDATE SET last_read_id = MAX(last_read_id, ?3)").run(cid, uid, upTo);
  /** Mensajes sin leer de `uid` en el grupo, por canal. */
  const unreadByChannel = (gid: number, uid: number) => new Map((db.query(`SELECT m.channel_id AS c, COUNT(*) AS n FROM group_messages m
      JOIN group_members gm ON gm.group_id = m.group_id AND gm.user_id = ?2
      LEFT JOIN group_channel_reads r ON r.channel_id = m.channel_id AND r.user_id = ?2
      WHERE m.group_id = ?1 AND m.kind = 'text' AND m.sender != ?2 AND m.deleted_at IS NULL AND m.id > MAX(gm.last_read_id, COALESCE(r.last_read_id, 0))
        AND m.id NOT IN (SELECT message_id FROM group_message_hides WHERE user_id = ?2) GROUP BY m.channel_id`).all(gid, uid) as Row[]).map((r) => [r.c as number, r.n as number]));

  const withUnread = (gid: number, uid: number) => { const n = unreadByChannel(gid, uid); return ensureChannels(gid).map((c) => ({ ...c, unread: n.get(c.id as number) ?? 0 })); };

  // ---------- rutas ----------
  route("GET", "/api/groups", true, ({ me }) => {
    const rows = db.query("SELECT g.* FROM groups g JOIN group_members gm ON gm.group_id = g.id WHERE gm.user_id = ? ORDER BY COALESCE((SELECT MAX(id) FROM group_messages WHERE group_id = g.id), 0) DESC").all(me.id) as Row[];
    const groups = rows.map((g) => {
      const last = db.query("SELECT * FROM group_messages WHERE group_id = ? AND kind = 'text' AND id NOT IN (SELECT message_id FROM group_message_hides WHERE user_id = ?) ORDER BY id DESC LIMIT 1").get(g.id, me.id) as Row | null;
      const unread = [...unreadByChannel(g.id, me.id).values()].reduce((a, n) => a + n, 0);
      return { ...groupView(g, me), inCall: (db.query("SELECT COUNT(*) AS n FROM group_voice_members WHERE group_id = ?").get(g.id) as Row).n as number, unread, last: last ? { body: last.deleted_at != null ? "" : last.body, deleted: last.deleted_at != null, deletedBy: last.deleted_at != null ? deletedByFor(me.id, last) : null, at: last.created_at, who: userById(last.sender)!.name, mine: last.sender === me.id } : null };
    });
    return json({ groups });
  });

  /** Los grupos en los que estáis las dos personas. */
  route("GET", "/api/users/:username/groups", true, ({ params, me }) => {
    const other = db.query("SELECT id FROM users WHERE username = ?").get(decodeURIComponent(params[0])) as Row | null;
    if (!other || other.id === me.id) throw new HttpError(404, "No encontramos a esa persona");
    const rows = db.query("SELECT g.* FROM groups g JOIN group_members a ON a.group_id = g.id AND a.user_id = ?1 JOIN group_members b ON b.group_id = g.id AND b.user_id = ?2 ORDER BY g.name LIMIT 50").all(me.id, other.id) as Row[];
    return json({ groups: rows.map((g) => ({ id: g.id, name: g.name, icon: g.icon, iconImage: groupIconImageUrl(g.id), color: g.color, members: countMembers(g.id) })) });
  });

  route("POST", "/api/groups", true, async ({ req, me }) => {
    if (!createLimit(String(me.id))) throw new HttpError(429, "Has creado muchos grupos seguidos, espera un poco");
    if ((db.query("SELECT COUNT(*) AS n FROM groups WHERE owner_id = ?").get(me.id) as Row).n >= MAX_OWNED) throw new HttpError(400, `Puedes ser dueño de hasta ${MAX_OWNED} grupos`);
    if ((db.query("SELECT COUNT(*) AS n FROM group_members WHERE user_id = ?").get(me.id) as Row).n >= MAX_JOINED) throw new HttpError(400, `Puedes estar en hasta ${MAX_JOINED} grupos`);
    const b = await body(req);
    // Antes esto ignoraba la portada elegida y siempre ponía "aurora": quien crea el grupo ya puede
    // elegir, desde el propio formulario de creación, cualquier estilo de catálogo que quiera (si sube
    // una imagen propia justo después, el PUT a icon-image/cover-image la pisa).
    const look = parseLook(b, null);
    const now = Date.now();
    const info = db.query("INSERT INTO groups (name, description, icon, color, cover_style, theme_tag, code, owner_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run(look.name, look.description, look.icon, look.color, look.style, look.theme, newCode(), me.id, now);
    const gid = Number(info.lastInsertRowid);
    db.query("INSERT INTO group_members (group_id, user_id, joined_at) VALUES (?, ?, ?)").run(gid, me.id, now);
    db.query("INSERT INTO group_channels (group_id, name, pos, created_at) VALUES (?, 'general', 0, ?)").run(gid, now);
    addSystem(gid, me.id, "create");
    return json({ group: groupView(groupById(gid)!, me) }, 201);
  });

  route("GET", "/api/groups/preview/:code", true, ({ params, me }) => {
    const g = db.query("SELECT * FROM groups WHERE code = ?").get(params[0].toUpperCase()) as Row | null;
    if (!g) throw new HttpError(404, "Ese código no corresponde a ningún grupo");
    // Para saber si te fías: quién lo lleva y a quién conoces dentro (a quien sigues o con quien hablas), nadie más.
    const known = (db.query(`SELECT u.* FROM group_members m JOIN users u ON u.id = m.user_id WHERE m.group_id = ?1 AND u.id != ?2 AND (
      EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = ?2 AND f.followed_id = u.id) OR EXISTS (SELECT 1 FROM messages x WHERE x.a = min(u.id, ?2) AND x.b = max(u.id, ?2)))
      ORDER BY u.id LIMIT 30`).all(g.id, me.id) as Row[]).filter((u) => !hasBlocked(me.id, u.id) && !hasBlocked(u.id, me.id));
    const owner = userById(g.owner_id as number);
    return json({ group: { owner: owner && { name: owner.name, username: owner.username }, known: known.map((u) => publicUser(u, me)), id: g.id, name: g.name, description: g.description, icon: g.icon, iconImage: groupIconImageUrl(g.id), color: g.color, cover: { style: g.cover_style, color: g.color, image: groupCoverImageUrl(g.id) }, members: countMembers(g.id), joined: isMember(g.id, me.id) } });
  });

  /** Al irse o ser expulsada, una persona deja sus insignias dadas y su impulso en el grupo. */
  function dropTraces(gid: number, uid: number) {
    db.query("DELETE FROM group_awards WHERE group_id = ? AND user_id = ?").run(gid, uid);
    db.query("DELETE FROM group_boosts WHERE group_id = ? AND user_id = ?").run(gid, uid);
    leaveAllVoiceInGroup(gid, uid);
  }

  function joinGroup(g: Row, me: Row) {
    if (isMember(g.id, me.id)) return json({ group: groupView(g, me), joined: false });
    moderation.assertCanEnter(g.id, me.id);
    if (countMembers(g.id) >= MAX_MEMBERS) throw new HttpError(400, "El grupo está lleno");
    if ((db.query("SELECT COUNT(*) AS n FROM group_members WHERE user_id = ?").get(me.id) as Row).n >= MAX_JOINED) throw new HttpError(400, `Puedes estar en hasta ${MAX_JOINED} grupos`);
    const wasVerified = isVerified(g);
    db.query("INSERT INTO group_members (group_id, user_id, joined_at, last_read_id) VALUES (?, ?, ?, (SELECT COALESCE(MAX(id), 0) FROM group_messages WHERE group_id = ?))").run(g.id, me.id, Date.now(), g.id);
    const m = addSystem(g.id, me.id, "join");
    broadcast(g.id, { t: "group", event: "join", group: g.id, who: { username: me.username, name: me.name, photo: publicUser(me, null).photo }, fx: fxOf(g), message: m }, me.id, me.id);
    if (!wasVerified && isVerified(g)) broadcast(g.id, { t: "group", event: "verified", group: g.id, name: g.name, message: addSystem(g.id, g.owner_id, "verified") });
    return json({ group: groupView(g, me), joined: true }, 201);
  }

  route("POST", "/api/groups/join", true, async ({ req, me }) => {
    if (!joinLimit(String(me.id))) throw new HttpError(429, "Demasiados intentos, espera un poco");
    const b = await body(req);
    const code = text(b.code, 16).toUpperCase();
    const g = db.query("SELECT * FROM groups WHERE code = ?").get(code) as Row | null;
    if (!g) throw new HttpError(404, "Ese código no corresponde a ningún grupo");
    return joinGroup(g, me);
  });

  // --- comunidades destacadas (solo grupos verificados que sus dueños quieren listar) ---
  route("GET", "/api/groups/discover", true, ({ url, me }) => {
    const q = foldText(text(url.searchParams.get("q") ?? "", 30));
    const rows = db.query("SELECT * FROM groups WHERE discoverable = 1").all() as Row[];
    const list = rows
      .filter((g) => isVerified(g) && !isMember(g.id, me.id) && (!q || foldText(g.name).includes(q)))
      .map((g) => {
        const boost = boostInfo(g, me);
        return { id: g.id, name: g.name, description: g.description, icon: g.icon, iconImage: groupIconImageUrl(g.id), color: g.color, cover: { style: GROUP_BOOST_COVERS[g.cover_style] && boost.tier < GROUP_BOOST_COVERS[g.cover_style] ? "aurora" : g.cover_style, color: g.color, image: groupCoverImageUrl(g.id) }, members: countMembers(g.id), verified: true, boostTier: boost.tier, full: countMembers(g.id) >= MAX_MEMBERS, sponsored: isPromoted(g) };
      })
      // patrocinados primero (visibilidad de pago, sin tocar el boost real de actividad), luego boost y tamaño
      .sort((a, b) => Number(b.sponsored) - Number(a.sponsored) || b.boostTier - a.boostTier || b.members - a.members)
      .slice(0, 30);
    return json({ groups: list });
  });

  // --- grupos que quizás te interesen: gente que sigues ya está dentro (gratis, sin nada externo) ---
  route("GET", "/api/groups/suggestions", true, ({ me }) => {
    const rows = db.query("SELECT * FROM groups WHERE discoverable = 1").all() as Row[];
    const friendCount = (gid: number) =>
      (db
        .query("SELECT COUNT(*) AS n FROM group_members gm JOIN follows f ON f.followed_id = gm.user_id WHERE gm.group_id = ? AND f.follower_id = ?")
        .get(gid, me.id) as Row).n as number;
    const sampleFriend = (gid: number) =>
      (db
        .query(
          `SELECT u.name AS name FROM group_members gm
           JOIN follows f ON f.followed_id = gm.user_id
           JOIN users u ON u.id = gm.user_id
           WHERE gm.group_id = ? AND f.follower_id = ? LIMIT 1`,
        )
        .get(gid, me.id) as Row | null)?.name as string | undefined;
    const list = rows
      .filter((g) => isVerified(g) && !isMember(g.id, me.id))
      .map((g) => ({ g, friends: friendCount(g.id) }))
      .filter((x) => x.friends > 0)
      .sort((a, b) => b.friends - a.friends || b.g.id - a.g.id)
      .slice(0, 10)
      .map(({ g, friends }) => {
        const boost = boostInfo(g, me);
        return {
          group: {
            id: g.id,
            name: g.name,
            description: g.description,
            icon: g.icon,
            iconImage: groupIconImageUrl(g.id),
            color: g.color,
            cover: { style: GROUP_BOOST_COVERS[g.cover_style] && boost.tier < GROUP_BOOST_COVERS[g.cover_style] ? "aurora" : g.cover_style, color: g.color, image: groupCoverImageUrl(g.id) },
            members: countMembers(g.id),
            verified: true,
            boostTier: boost.tier,
            full: countMembers(g.id) >= MAX_MEMBERS,
            sponsored: false,
          },
          friendsInGroup: friends,
          sampleFriend: sampleFriend(g.id) ?? null,
        };
      });
    // grupos que pagaron por visibilidad: hasta 2, al principio, marcados "Patrocinado" —
    // mismo patrón que los perfiles patrocinados en /api/users/suggestions, sin tocar miembros reales.
    const alreadyShown = new Set(list.map((x) => x.group.id as number));
    const sponsoredGroups = rows
      .filter((g) => isVerified(g) && !isMember(g.id, me.id) && isPromoted(g) && !alreadyShown.has(g.id))
      .sort((a, b) => (b.promoted_until as number) - (a.promoted_until as number))
      .slice(0, 2)
      .map((g) => {
        const boost = boostInfo(g, me);
        return {
          group: {
            id: g.id,
            name: g.name,
            description: g.description,
            icon: g.icon,
            iconImage: groupIconImageUrl(g.id),
            color: g.color,
            cover: { style: GROUP_BOOST_COVERS[g.cover_style] && boost.tier < GROUP_BOOST_COVERS[g.cover_style] ? "aurora" : g.cover_style, color: g.color, image: groupCoverImageUrl(g.id) },
            members: countMembers(g.id),
            verified: true,
            boostTier: boost.tier,
            full: countMembers(g.id) >= MAX_MEMBERS,
            sponsored: true,
          },
          friendsInGroup: 0,
          sampleFriend: null,
        };
      });
    return json({ suggestions: [...sponsoredGroups, ...list] });
  });

  route("POST", "/api/groups/discover/:gid/join", true, ({ params, me }) => {
    if (!joinLimit(String(me.id))) throw new HttpError(429, "Demasiados intentos, espera un poco");
    const g = groupById(Number(params[0]));
    if (!g || g.discoverable !== 1 || !isVerified(g)) throw new HttpError(404, "No encontramos esa comunidad");
    return joinGroup(g, me);
  });

  route("GET", "/api/groups/:id", true, ({ params, me }) => {
    // 24-dic: mustBeMemberOrAdmin (no mustBeMember) — quien administra puede necesitar abrir un
    // grupo denunciado para revisarlo aunque no sea miembro (ver nota en mustBeMemberOrAdmin). Esta
    // ruta solo LEE datos del grupo; publicar/gestionar algo sigue exigiendo membresía real.
    const g = mustBeMemberOrAdmin(params[0], me);
    const board = byBoard(g.theme_tag);
    return json({ group: groupView(g, me), members: membersView(g, me), channels: withUnread(g.id, me.id), maxChannels: MAX_CHANNELS, categories: categoryRows(g.id), maxCategories: MAX_CATEGORIES, roles: roleRows(g.id), maxRoles: MAX_ROLES, permissions: PERMISSIONS, myPermissions: PERMISSION_KEYS.filter((k) => hasPerm(g, me.id, k)), badges: BADGES, customBadges: badgeRows(g.id), badgeEmojis: BADGE_EMOJIS, fxOptions: GROUP_FX, fxWelcomeMax: WELCOME_MAX, fxVideoMaxMb: Math.round(GROUP_FX_VIDEO_MAX_BYTES / 1048576), fxVideoMaxSecs: GROUP_FX_VIDEO_MAX_SECS, tierNames: TIER_NAMES, board: board ?? null, items: board ? itemRows(g.id) : [], maxItems: MAX_ITEMS });
  });

  route("PATCH", "/api/groups/:id", true, async ({ req, params, me }) => {
    const g = mustBeMember(params[0], me);
    const b = await body(req);
    const onlyPublish = b.discoverable !== undefined && b.name === undefined && b.description === undefined && b.icon === undefined && b.color === undefined && b.cover === undefined && b.theme === undefined;
    // Cambiar solo discoverable requiere el permiso 'publish'; tocar nombre/portada sigue siendo cosa del dueño
    if (!onlyPublish && g.owner_id !== me.id) throw new HttpError(403, "Solo quien creó el grupo puede cambiarlo");
    if (onlyPublish && !hasPerm(g, me.id, "publish")) throw new HttpError(403, "No tienes permiso para cambiar si el grupo aparece en Comunidades");
    const look = onlyPublish ? { name: g.name, description: g.description, icon: g.icon, color: g.color, style: g.cover_style, theme: g.theme_tag } : parseLook(b, g);
    let discoverable = g.discoverable;
    if (b.discoverable !== undefined) {
      if (typeof b.discoverable !== "boolean") throw new HttpError(400, "Ajuste no válido");
      if (b.discoverable && !isVerified(g)) throw new HttpError(403, `Solo los grupos verificados (${verifyAt} personas o más) pueden aparecer en Comunidades`);
      discoverable = b.discoverable ? 1 : 0;
    }
    // Si deja de usar "photo" (imagen de portada personalizada), se olvida la imagen guardada.
    if (g.cover_style === "photo" && look.style !== "photo") db.query("DELETE FROM group_cover_images WHERE group_id = ?").run(g.id);
    db.query("UPDATE groups SET name = ?, description = ?, icon = ?, color = ?, cover_style = ?, theme_tag = ?, discoverable = ? WHERE id = ?").run(look.name, look.description, look.icon, look.color, look.style, look.theme, discoverable, g.id);
    broadcast(g.id, { t: "group", event: "update", group: g.id });
    return json({ group: groupView(groupById(g.id)!, me) });
  });

  // ---------- libertad de imagen: icono y portada propios (como la foto/portada de un perfil) ----------
  route("PUT", "/api/groups/:id/icon-image", true, async ({ req, params, me }) => {
    const g = mustBeMember(params[0], me);
    if (g.owner_id !== me.id) throw new HttpError(403, "Solo quien creó el grupo puede cambiar el icono");
    if (!iconImgLimit(String(me.id))) throw new HttpError(429, "Has cambiado el icono muchas veces, espera un poco");
    if (Number(req.headers.get("content-length") ?? 0) > GROUP_ICON_IMAGE_MAX_BYTES) throw new HttpError(413, "La imagen pesa demasiado (máximo 512 KB)");
    const bytes = new Uint8Array(await req.arrayBuffer());
    if (bytes.length === 0) throw new HttpError(400, "No se recibió ninguna imagen");
    if (bytes.length > GROUP_ICON_IMAGE_MAX_BYTES) throw new HttpError(413, "La imagen pesa demasiado (máximo 512 KB)");
    const info = imageInfo(bytes);
    if (!info) throw new HttpError(415, "Usa una imagen PNG, JPG o WebP");
    if (!info.w || !info.h || info.w > GROUP_ICON_IMAGE_MAX_PX || info.h > GROUP_ICON_IMAGE_MAX_PX) throw new HttpError(400, `La imagen no puede pasar de ${GROUP_ICON_IMAGE_MAX_PX} píxeles de lado`);
    db.query("INSERT INTO group_icon_images (group_id, mime, data, ver) VALUES (?, ?, ?, 1) ON CONFLICT(group_id) DO UPDATE SET mime = excluded.mime, data = excluded.data, ver = group_icon_images.ver + 1").run(g.id, info.mime, bytes);
    broadcast(g.id, { t: "group", event: "update", group: g.id });
    return json({ group: groupView(groupById(g.id)!, me) });
  });

  route("DELETE", "/api/groups/:id/icon-image", true, ({ params, me }) => {
    const g = mustBeMember(params[0], me);
    if (g.owner_id !== me.id) throw new HttpError(403, "Solo quien creó el grupo puede cambiar el icono");
    db.query("DELETE FROM group_icon_images WHERE group_id = ?").run(g.id);
    broadcast(g.id, { t: "group", event: "update", group: g.id });
    return json({ group: groupView(groupById(g.id)!, me) });
  });

  route("GET", "/api/groups/:id/icon-image", true, ({ params, me }) => {
    const g = mustBeMember(params[0], me);
    const row = db.query("SELECT mime, data FROM group_icon_images WHERE group_id = ?").get(g.id) as Row | null;
    if (!row) throw new HttpError(404, "No existe");
    return new Response(row.data as Uint8Array, { headers: { "Content-Type": row.mime as string, "Cache-Control": "private, max-age=86400" } });
  });

  route("PUT", "/api/groups/:id/cover-image", true, async ({ req, params, me }) => {
    const g = mustBeMember(params[0], me);
    if (g.owner_id !== me.id) throw new HttpError(403, "Solo quien creó el grupo puede cambiar la portada");
    if (!coverImgLimit(String(me.id))) throw new HttpError(429, "Has cambiado la portada muchas veces, espera un poco");
    if (Number(req.headers.get("content-length") ?? 0) > GROUP_COVER_IMAGE_MAX_BYTES) throw new HttpError(413, "La imagen pesa demasiado (máximo 700 KB)");
    const bytes = new Uint8Array(await req.arrayBuffer());
    if (bytes.length === 0) throw new HttpError(400, "No se recibió ninguna imagen");
    if (bytes.length > GROUP_COVER_IMAGE_MAX_BYTES) throw new HttpError(413, "La imagen pesa demasiado (máximo 700 KB)");
    const info = imageInfo(bytes);
    if (!info) throw new HttpError(415, "Usa una imagen PNG, JPG o WebP");
    if (!info.w || !info.h || info.w > GROUP_COVER_IMAGE_MAX_PX || info.h > GROUP_COVER_IMAGE_MAX_PX) throw new HttpError(400, `La imagen no puede pasar de ${GROUP_COVER_IMAGE_MAX_PX} píxeles de lado`);
    db.query("INSERT INTO group_cover_images (group_id, mime, data, ver) VALUES (?, ?, ?, 1) ON CONFLICT(group_id) DO UPDATE SET mime = excluded.mime, data = excluded.data, ver = group_cover_images.ver + 1").run(g.id, info.mime, bytes);
    db.query("UPDATE groups SET cover_style = 'photo' WHERE id = ?").run(g.id);
    broadcast(g.id, { t: "group", event: "update", group: g.id });
    return json({ group: groupView(groupById(g.id)!, me) });
  });

  route("DELETE", "/api/groups/:id/cover-image", true, ({ params, me }) => {
    const g = mustBeMember(params[0], me);
    if (g.owner_id !== me.id) throw new HttpError(403, "Solo quien creó el grupo puede cambiar la portada");
    db.query("DELETE FROM group_cover_images WHERE group_id = ?").run(g.id);
    if (g.cover_style === "photo") db.query("UPDATE groups SET cover_style = 'aurora' WHERE id = ?").run(g.id);
    broadcast(g.id, { t: "group", event: "update", group: g.id });
    return json({ group: groupView(groupById(g.id)!, me) });
  });

  route("GET", "/api/groups/:id/cover-image", true, ({ params, me }) => {
    const g = mustBeMember(params[0], me);
    const row = db.query("SELECT mime, data FROM group_cover_images WHERE group_id = ?").get(g.id) as Row | null;
    if (!row) throw new HttpError(404, "No existe");
    return new Response(row.data as Uint8Array, { headers: { "Content-Type": row.mime as string, "Cache-Control": "private, max-age=86400" } });
  });

  /** Animaciones del grupo (entrada y salida) y mensaje de bienvenida: las pone quien lo crea o lo administra. */
  route("PATCH", "/api/groups/:id/fx", true, async ({ req, params, me }) => {
    const g = mustBeMember(params[0], me);
    if (!hasPerm(g, me.id, "fx")) throw new HttpError(403, "No tienes permiso para cambiar las animaciones del grupo");
    const b = await body(req);
    const tier = groupTier(g);
    const next: Record<string, string> = { join: g.fx_join, leave: g.fx_leave };
    for (const kind of ["join", "leave"] as FxKind[]) {
      if (b[kind] === undefined) continue;
      const it = byId(GROUP_FX[kind], b[kind]);
      if (!it) throw new HttpError(400, "Animación no válida");
      if (it.tier > tier && it.id !== next[kind]) throw new HttpError(403, `Esta animación es de ${TIER_NAMES[it.tier]}: la desbloquea un Premium del grupo o sus mejoras`);
      next[kind] = it.id;
    }
    const welcome = b.welcome === undefined ? g.welcome_text : text(b.welcome, WELCOME_MAX);
    db.query("UPDATE groups SET fx_join = ?, fx_leave = ?, welcome_text = ? WHERE id = ?").run(next.join, next.leave, welcome, g.id);
    broadcast(g.id, { t: "group", event: "update", group: g.id });
    return json({ group: groupView(groupById(g.id)!, me) });
  });

  // ---------- vídeo propio para el momento de unirse/salir (reemplaza el catálogo de arriba) ----------
  route("PUT", "/api/groups/:id/fx/:kind/video", true, async ({ req, params, me }) => {
    const g = mustBeMember(params[0], me);
    if (!hasPerm(g, me.id, "fx")) throw new HttpError(403, "No tienes permiso para cambiar las animaciones del grupo");
    const kind = params[1];
    if (kind !== "join" && kind !== "leave") throw new HttpError(404, "Animación no válida");
    if (!c.bg.setLimit(String(me.id))) throw new HttpError(429, "Has cambiado esto muchas veces, espera un poco");
    const tooBig = `El vídeo pesa demasiado (máximo ${Math.round(GROUP_FX_VIDEO_MAX_BYTES / 1048576)} MB)`;
    if (Number(req.headers.get("content-length") ?? 0) > GROUP_FX_VIDEO_MAX_BYTES) throw new HttpError(413, tooBig);
    const up = await c.bg.readUpload(req, "video");
    if (up.bytes.length > GROUP_FX_VIDEO_MAX_BYTES) throw new HttpError(413, tooBig);
    c.bg.setVideo("groupfx", fxVideoKey(g.id, kind), up.mime, up.ext, up.bytes, me.id);
    broadcast(g.id, { t: "group", event: "update", group: g.id });
    return json({ group: groupView(groupById(g.id)!, me) }, 201);
  });

  route("DELETE", "/api/groups/:id/fx/:kind/video", true, ({ params, me }) => {
    const g = mustBeMember(params[0], me);
    if (!hasPerm(g, me.id, "fx")) throw new HttpError(403, "No tienes permiso para cambiar las animaciones del grupo");
    const kind = params[1];
    if (kind !== "join" && kind !== "leave") throw new HttpError(404, "Animación no válida");
    c.bg.clear("groupfx", fxVideoKey(g.id, kind));
    broadcast(g.id, { t: "group", event: "update", group: g.id });
    return json({ group: groupView(groupById(g.id)!, me) });
  });

  route("GET", "/api/bg/groupfx/:skey/media", true, ({ req, params, me }) => {
    const skey = decodeURIComponent(params[0]);
    const m = /^g(\d+)-(join|leave)$/.exec(skey);
    if (!m) throw new HttpError(404, "No existe");
    mustBeMember(m[1], me);
    return c.bg.mediaResponse(req, "groupfx", skey);
  });

  route("POST", "/api/groups/:id/code", true, ({ params, me }) => {
    const g = mustBeMember(params[0], me);
    if (g.owner_id !== me.id) throw new HttpError(403, "Solo quien creó el grupo puede cambiar el código");
    db.query("UPDATE groups SET code = ? WHERE id = ?").run(newCode(), g.id);
    moderation.log(g.id, me.id, "code");
    return json({ group: groupView(groupById(g.id)!, me) });
  });

  // --- promoción de pago del grupo (modo prueba, ver server/promotion.ts): solo quien lo creó ---
  route("GET", "/api/groups/:id/promotion", true, ({ params, me }) => {
    const g = mustBeMember(params[0], me);
    if (g.owner_id !== me.id) throw new HttpError(403, "Solo quien creó el grupo puede promocionarlo");
    return json({ promotion: { active: isPromoted(g), until: isPromoted(g) ? g.promoted_until : null, plans: PROMO_PLANS, testMode: testMode ?? true } });
  });

  route("POST", "/api/groups/:id/promotion/activate", true, async ({ params, me, req }) => {
    const g = mustBeMember(params[0], me);
    if (g.owner_id !== me.id) throw new HttpError(403, "Solo quien creó el grupo puede promocionarlo");
    if (!(testMode ?? true)) throw new HttpError(400, "Los pagos reales aún no están conectados");
    const b = await body(req);
    const days = promoDays(b.plan);
    if (!days) throw new HttpError(400, "Plan de promoción no válido");
    const base = Math.max(Date.now(), (g.promoted_until as number) ?? 0);
    db.query("UPDATE groups SET promoted_until = ? WHERE id = ?").run(base + days * PROMO_DAY_MS, g.id);
    const updated = groupById(g.id)!;
    return json({ promotion: { active: isPromoted(updated), until: updated.promoted_until, plans: PROMO_PLANS, testMode: testMode ?? true } });
  });

  route("POST", "/api/groups/:id/leave", true, ({ params, me }) => {
    const g = mustBeMember(params[0], me);
    const others = memberIds(g.id).filter((x) => x !== me.id);
    if (others.length === 0) {
      db.query("DELETE FROM groups WHERE id = ?").run(g.id);
      return json({ ok: true, deleted: true });
    }
    if (g.owner_id === me.id) db.query("UPDATE groups SET owner_id = ? WHERE id = ?").run(others[0], g.id); // pasa al miembro más antiguo
    const m = addSystem(g.id, me.id, "leave");
    db.query("DELETE FROM group_members WHERE group_id = ? AND user_id = ?").run(g.id, me.id);
    dropTraces(g.id, me.id);
    broadcast(g.id, { t: "group", event: "leave", group: g.id, who: { username: me.username, name: me.name }, fx: fxOf(g), message: m }, me.id);
    return json({ ok: true });
  });

  /** Mensajes temporales del grupo: los nuevos desaparecen para todos al pasar ese tiempo. */
  route("PUT", "/api/groups/:id/timer", true, async ({ req, params, me }) => {
    const g = mustBeMember(params[0], me);
    if (!hasPerm(g, me.id, "messages")) throw new HttpError(403, "Solo quien gestiona los mensajes puede cambiar esto");
    const { seconds } = await body(req);
    if (!TIMERS.includes(seconds)) throw new HttpError(400, "Elige 24 horas, 7 días, 90 días o nunca");
    if (g.timer !== seconds) {
      db.query("UPDATE groups SET timer = ? WHERE id = ?").run(seconds, g.id);
      const message = addSystem(g.id, me.id, "timer", String(seconds));
      broadcast(g.id, { t: "group", event: "timer", group: g.id, message });
    }
    return json({ group: groupView(groupById(g.id)!, me) });
  });

  /** Los vencidos se borran del todo, con su archivo. El que abrió un hilo se queda: borrarlo se llevaría el hilo entero. */
  function sweepExpired() {
    for (const m of db.query("SELECT * FROM group_messages WHERE expires_at <= ? AND id NOT IN (SELECT root_message_id FROM group_threads) LIMIT 500").all(Date.now()) as Row[]) {
      c.media.drop(m.body as string);
      db.query("DELETE FROM group_messages WHERE id = ?").run(m.id);
      broadcast(m.group_id as number, { t: "group", event: "msgdel", group: m.group_id, id: m.id, channel: m.channel_id, thread: m.thread_id, gone: true });
    }
  }

  route("PATCH", "/api/groups/:id/mute", true, async ({ req, params, me }) => {
    const g = mustBeMember(params[0], me);
    const b = await body(req);
    db.query("UPDATE group_members SET muted = ?, muted_until = ? WHERE group_id = ? AND user_id = ?").run(b.muted ? 1 : 0, b.muted ? muteUntil(b.hours) : null, g.id, me.id);
    return json({ group: groupView(g, me) });
  });

  route("DELETE", "/api/groups/:id", true, ({ params, me }) => {
    const g = mustBeMember(params[0], me);
    if (g.owner_id !== me.id) throw new HttpError(403, "Solo quien creó el grupo puede borrarlo");
    const ids = memberIds(g.id);
    db.query("DELETE FROM groups WHERE id = ?").run(g.id);
    for (const uid of ids) if (uid !== me.id) push(uid, { t: "group", event: "deleted", group: g.id, name: g.name });
    return json({ ok: true });
  });

  route("POST", "/api/groups/:id/kick", true, async ({ req, params, me }) => {
    const g = mustBeMember(params[0], me);
    if (!hasPerm(g, me.id, "kick")) throw new HttpError(403, "No tienes permiso para expulsar en este grupo");
    const b = await body(req);
    const target = userByName(text(b.username, 20));
    if (!target || !isMember(g.id, target.id)) throw new HttpError(404, "Esa persona no está en el grupo");
    if (target.id === me.id) throw new HttpError(400, "Para irte usa «Salir del grupo»");
    if (roleOf(g, target.id) !== "member" && g.owner_id !== me.id) throw new HttpError(403, "Solo quien creó el grupo puede expulsar a un administrador");
    const m = addSystem(g.id, target.id, "kick");
    db.query("DELETE FROM group_members WHERE group_id = ? AND user_id = ?").run(g.id, target.id);
    dropTraces(g.id, target.id);
    if (b.ban === true) moderation.ban(g.id, target.id, me.id);
    moderation.log(g.id, me.id, b.ban === true ? "ban" : "kick", target.id);
    push(target.id, { t: "group", event: "kicked", group: g.id, name: g.name });
    broadcast(g.id, { t: "group", event: "kick", group: g.id, who: { username: target.username, name: target.name }, message: m });
    return json({ ok: true });
  });

  /** Buscar en todos los canales del grupo, con las mismas exclusiones que al leerlo: ni lo borrado, ni lo que
   *  oculté, ni lo de quien tengo bloqueado. Los hilos se quedan fuera: no hay cómo saltar a uno de sus mensajes. */
  const readable = `m.group_id = ?1 AND m.kind = 'text' AND m.deleted_at IS NULL AND m.thread_id IS NULL AND m.id NOT IN (SELECT message_id FROM group_message_hides WHERE user_id = ?2)`;
  const seen = (rows: Row[], me: Row) => rows.filter((m) => m.sender === me.id || !hasBlocked(me.id, m.sender as number));
  const found = (m: Row, me: Row) => ({ id: m.id, channelId: m.channel_id, mine: m.sender === me.id, user: publicUser(userById(m.sender as number)!, me), body: m.body, at: m.created_at });
  route("GET", "/api/groups/:id/search", true, ({ url, params, me }) => {
    const g = mustBeMember(params[0], me);
    const q = foldText((url.searchParams.get("q") ?? "").trim().slice(0, 80));
    if (q.length < 2) return json({ messages: [] });
    const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const rows = db.query(`SELECT m.* FROM group_messages m WHERE ${readable} AND ${searchable("m.body")} AND ${foldSql("m.body")} LIKE ?3 ESCAPE '\\' ORDER BY m.id DESC LIMIT 60`).all(g.id, me.id, like) as Row[];
    return json({ messages: seen(rows, me).flatMap((m) => searchHit(m, q)).map((m) => found(m, me)) });
  });
  /** Lo compartido en el grupo, lo más nuevo primero: fotos y vídeos, o documentos. */
  for (const [path, like, re] of [["images", "(m.body LIKE ':img:%' OR m.body LIKE ':vid%:%')", IMG_RE], ["files", "m.body LIKE ':file:%'", FILE_RE]] as const) route("GET", `/api/groups/:id/${path}`, true, ({ url, params, me }) => {
    const g = mustBeMember(params[0], me);
    const before = Number(url.searchParams.get("before")) || Number.MAX_SAFE_INTEGER;
    const rows = db.query(`SELECT m.* FROM group_messages m WHERE ${readable} AND ${like} AND m.id < ?3 ORDER BY m.id DESC LIMIT 61`).all(g.id, me.id, before) as Row[];
    return json({ [path]: seen(rows.slice(0, 60), me).filter((m) => re.test(m.body as string)).map((m) => found(m, me)), more: rows.length > 60 });
  });

  route("GET", "/api/groups/:id/messages", true, ({ url, params, me }) => {
    const g = mustBeMemberOrAdmin(params[0], me); // 24-dic: ver nota de mustBeMemberOrAdmin, mismo motivo
    const channels = ensureChannels(g.id);
    const cid = Number(url.searchParams.get("channel")) || channels[0].id;
    if (!channelOf(g.id, cid)) throw new HttpError(404, "Ese canal no existe");
    const before = Number(url.searchParams.get("before")) || Number.MAX_SAFE_INTEGER;
    const limit = Math.min(Math.max(Number(url.searchParams.get("limit")) || 50, 1), 100);
    const rows = db.query("SELECT * FROM group_messages WHERE group_id = ? AND channel_id = ? AND id < ? AND thread_id IS NULL AND id NOT IN (SELECT message_id FROM group_message_hides WHERE user_id = ?) ORDER BY id DESC LIMIT ?").all(g.id, cid, before, me.id, limit) as Row[];
    rows.reverse();
    const visible = rows.filter((m) => m.sender === me.id || !hasBlocked(me.id, m.sender));
    const rc = roleColorMap(g);
    const pinned = pinnedIdsOf(cid);
    return json({ messages: visible.map((m) => messageView(m, me, rc, pinned)), more: rows.length === limit });
  });

  /** 24-dic, pedido directo ("tiene que haber algo que te lleve y te enfoque directamente a lo que
   *  denunciaron"): el panel de administración enlazaba a `#/grupo/:id` a secas para una denuncia de
   *  mensaje de grupo — abría el grupo entero en su primer canal, sin ir al mensaje real ni saber
   *  siquiera en qué canal vive. Esta ruta de solo lectura dice en qué canal está un mensaje concreto,
   *  para que el cliente pueda cambiar al canal correcto antes de pedir sus mensajes y saltar a él.
   *  `mustBeMemberOrAdmin` (no `mustBeMember`): quien administra puede necesitar revisar un grupo
   *  denunciado sin ser miembro — pero solo para ESTA lectura puntual, nunca para publicar ni
   *  gestionar nada del grupo, que sigue exigiendo membresía real. */
  route("GET", "/api/groups/:id/messages/:mid", true, ({ params, me }) => {
    const g = mustBeMemberOrAdmin(params[0], me);
    const m = db.query("SELECT * FROM group_messages WHERE id = ? AND group_id = ?").get(Number(params[1]) || 0, g.id) as Row | null;
    if (!m) throw new HttpError(404, "Ese mensaje ya no está disponible");
    const rc = roleColorMap(g);
    const pinned = pinnedIdsOf(m.channel_id as number);
    return json({ message: messageView(m, me, rc, pinned), channelId: m.channel_id });
  });

  /** Lógica compartida de "publicar un mensaje de texto en un canal", usada tanto por el envío en
   *  vivo (la ruta de abajo) como por el barrido de mensajes programados en grupo (ver
   *  sendScheduledGroupMessage y scheduledMessagesSweep en server/app.ts) — para no duplicar nada
   *  entre los dos caminos, el mismo motivo por el que ya se reutilizó "a/b a 0" en las notas de voz. */
  /** «replyTo» llega del cliente: un id de mensaje o nada (mismo helper que el chat 1 a 1). */
  const replyIdOf = (v: unknown): number | null => {
    if (v == null || v === "") return null;
    const n = Number(v);
    if (!Number.isInteger(n) || n <= 0) throw new HttpError(400, "Ese mensaje ya no está en la conversación");
    return n;
  };

  function postChannelMessage(g: Row, me: Row, cid: number, msg: string, replyTo: number | null = null) {
    const info = db.query("INSERT INTO group_messages (id, group_id, sender, kind, body, channel_id, reply_to, created_at) VALUES (" + nextId("group_messages") + ", ?, ?, 'text', ?, ?, ?, ?)").run(g.id, me.id, msg, cid, replyTo, Date.now());
    const row = db.query("SELECT * FROM group_messages WHERE id = ?").get(Number(info.lastInsertRowid)) as Row;
    markRead(row.channel_id as number, me.id, row.id as number);
    broadcast(g.id, { t: "gmsg", group: g.id, message: row }, me.id);
    const ch = channelOf(g.id, cid)!;
    // Menciones @usuario: aviso directo a cada persona mencionada que sea miembro del grupo (no a una misma, no a quien te bloqueó).
    // Una mención es más directa que un mensaje cualquiera del grupo — avisa al teléfono aunque el
    // grupo esté silenciado, igual que @alguien te encuentra en cualquier app aunque tengas el chat en mudo
    // (y para no duplicar el aviso, a quien se menciona no se le manda además el genérico de abajo).
    const mentioned = new Set<number>();
    for (const men of extractMentions(g.id, msg)) {
      if (men.id === me.id || hasBlocked(men.id, me.id)) continue;
      mentioned.add(men.id);
      push(men.id, { t: "groupmention", group: g.id, groupName: g.name, channel: cid, channelName: ch.name as string, message: row.id, from: { username: me.username, name: me.name } });
      notify(men.id, "groupmention", me.id, { postId: row.id, noteText: JSON.stringify({ id: String(g.id), name: g.name, channelId: cid, channelName: ch.name }) });
      if (!c.online(men.id) && c.noticeOn(men.id, "mentions")) c.sendPush(men.id, { title: `${me.name} te mencionó en ${g.name}`, body: `#${ch.name}`, url: `#/grupo/${g.id}`, tag: `group-${g.id}` });
    }
    notifyGroupMessage(g, me, ch.name as string, mentioned);
    return row;
  }

  route("POST", "/api/groups/:id/messages", true, async ({ req, params, me }) => {
    if (!c.sendLimit(String(me.id))) throw new HttpError(429, "Vas muy rápido, espera un momento");
    const g = mustBeMember(params[0], me);
    const b = await body(req);
    const msg = text(b.body, 2000);
    if (!msg) throw new HttpError(400, "El mensaje está vacío");
    const channels = ensureChannels(g.id);
    const cid = Number(b.channel) || channels[0].id;
    const ch0 = channelOf(g.id, cid);
    if (!ch0) throw new HttpError(404, "Ese canal no existe");
    if (ch0.kind === "forum") throw new HttpError(400, "En un canal de foro se escribe creando una publicación nueva");
    const sentId = typeof b.cid === "string" && /^[\w-]{1,64}$/.test(b.cid) ? b.cid : null;
    const already = sentId && (db.query("SELECT * FROM group_messages WHERE sender = ? AND cid = ? AND group_id = ?").get(me.id, sentId, g.id) as Row | null);
    if (already) return json({ message: messageView(already, me, roleColorMap(g)), group: groupView(g, me) });
    assertCanPost(g, ch0, me.id);
    c.checkSticker(msg, me);
    const replyTo = replyIdOf(b.replyTo);
    if (replyTo != null && !db.query("SELECT 1 FROM group_messages WHERE id = ? AND group_id = ? AND channel_id = ?").get(replyTo, g.id, cid)) throw new HttpError(400, "Ese mensaje ya no está en la conversación");
    const row = postChannelMessage(g, me, cid, c.media.rehome(msg, me, { groupId: g.id }), replyTo);
    if (sentId) db.query("UPDATE group_messages SET cid = ? WHERE id = ?").run(sentId, row.id as number);
    return json({ message: messageView(row, me, roleColorMap(g)), group: groupView(g, me) }, 201);
  });

  /** Programar un mensaje para más tarde en un canal de grupo (23-dic) — mismo mecanismo ya probado
   *  del chat 1 a 1 (server/app.ts), reutilizando la MISMA tabla scheduled_messages. Solo quien lo
   *  programó lo ve mientras sigue pendiente; el resto del grupo no se entera de nada hasta que de
   *  verdad llega la hora y el barrido lo convierte en un mensaje real. */
  route("POST", "/api/groups/:id/channels/:cid/schedule", true, async ({ req, params, me }) => {
    if (!c.sendLimit(String(me.id))) throw new HttpError(429, "Vas muy rápido, espera un momento");
    const g = mustBeMember(params[0], me);
    const ch = channelOf(g.id, Number(params[1]) || 0);
    if (!ch) throw new HttpError(404, "Ese canal no existe");
    if (ch.kind === "forum") throw new HttpError(400, "En un canal de foro se escribe creando una publicación nueva");
    assertCanPost(g, ch, me.id);
    const b = await body(req);
    const msg = text(b.body, 2000);
    if (!msg) throw new HttpError(400, "El mensaje está vacío");
    c.checkSticker(msg, me);
    const sendAt = Number(b.sendAt);
    if (!Number.isFinite(sendAt) || sendAt <= Date.now()) throw new HttpError(400, "Elige una fecha y hora futuras");
    if (sendAt > Date.now() + 1000 * 60 * 60 * 24 * 90) throw new HttpError(400, "No se puede programar con más de 90 días de antelación");
    const info = db
      .query("INSERT INTO scheduled_messages (a, b, sender, body, send_at, created_at, group_id, channel_id) VALUES (0, 0, ?, ?, ?, ?, ?, ?)")
      .run(me.id, msg, sendAt, Date.now(), g.id, ch.id);
    const row = db.query("SELECT * FROM scheduled_messages WHERE id = ?").get(Number(info.lastInsertRowid)) as Row;
    return json({ scheduled: { id: row.id, body: row.body, sendAt: row.send_at } }, 201);
  });

  /** Lista de lo que YO tengo programado en este canal (nunca lo del resto del grupo). */
  route("GET", "/api/groups/:id/channels/:cid/schedule", true, ({ params, me }) => {
    const g = mustBeMember(params[0], me);
    const rows = db.query("SELECT * FROM scheduled_messages WHERE group_id = ? AND channel_id = ? AND sender = ? ORDER BY send_at ASC").all(g.id, Number(params[1]) || 0, me.id) as Row[];
    return json({ scheduled: rows.map((s) => ({ id: s.id, body: s.body, sendAt: s.send_at })) });
  });

  /** Cancelar un mensaje programado propio en el grupo, antes de que le toque enviarse. */
  route("DELETE", "/api/groups/:id/schedule/:sid", true, ({ params, me }) => {
    mustBeMember(params[0], me);
    const info = db.query("DELETE FROM scheduled_messages WHERE id = ? AND sender = ? AND group_id = ?").run(Number(params[1]) || 0, me.id, Number(params[0]) || 0);
    if (info.changes === 0) throw new HttpError(404, "Ese mensaje ya se envió o no existe");
    return json({ ok: true });
  });

  // ---------- notas de voz en un canal de texto del grupo (23-dic) ----------
  // Mismo mecanismo que en el chat 1 a 1 (tabla `voice_notes` de server/app.ts), reutilizado aquí:
  // `a`/`b` quedan a 0 (sentinela, ningún usuario real tiene ese id) y `group_id`/`channel_id`
  // identifican la nota en su lugar — así no hace falta tocar el NOT NULL de `a`/`b`.
  route("PUT", "/api/groups/:id/channels/:cid/voice", true, async ({ req, params, me }) => {
    if (!c.sendLimit(String(me.id))) throw new HttpError(429, "Vas muy rápido, espera un momento");
    if (!c.voice.limiter(String(me.id))) throw new HttpError(429, "Has mandado muchas notas de voz seguidas, espera un poco");
    const g = mustBeMember(params[0], me);
    const cid = Number(params[1]);
    const ch0 = channelOf(g.id, cid);
    if (!ch0) throw new HttpError(404, "Ese canal no existe");
    if (ch0.kind === "forum") throw new HttpError(400, "En un canal de foro se escribe creando una publicación nueva");
    assertCanPost(g, ch0, me.id);
    const replyTo = replyIdOf(req.headers.get("x-reply-to"));
    if (replyTo != null && !db.query("SELECT 1 FROM group_messages WHERE id = ? AND group_id = ? AND channel_id = ?").get(replyTo, g.id, cid)) throw new HttpError(400, "Ese mensaje ya no está en la conversación");
    const ctype = (req.headers.get("content-type") ?? "").toLowerCase();
    if (!ctype.startsWith("audio/")) throw new HttpError(415, "Debe ser un audio");
    if (Number(req.headers.get("content-length") ?? 0) > c.voice.maxBytes) throw new HttpError(413, `La nota de voz pesa demasiado (máximo ${Math.round(c.voice.maxBytes / 1024)} KB)`);
    const bytes = new Uint8Array(await req.arrayBuffer());
    if (!bytes.length) throw new HttpError(400, "No se recibió ningún audio");
    if (bytes.length > c.voice.maxBytes) throw new HttpError(413, `La nota de voz pesa demasiado (máximo ${Math.round(c.voice.maxBytes / 1024)} KB)`);
    const dur = Number(req.headers.get("x-voice-duration-ms") ?? NaN);
    if (!Number.isFinite(dur) || dur <= 0 || dur > c.voice.maxMs + 500) throw new HttpError(400, `La nota de voz no puede durar más de ${c.voice.maxMs / 1000} segundos`);
    const token = c.voice.newToken();
    db.query("INSERT INTO voice_notes (token, a, b, sender, mime, data, duration_ms, created_at, group_id, channel_id) VALUES (?, 0, 0, ?, ?, ?, ?, ?, ?, ?)").run(token, me.id, ctype, bytes, Math.round(dur), Date.now(), g.id, cid);
    const msgBody = `:voice:${token}:${Math.round(dur)}:`;
    const row = postChannelMessage(g, me, cid, msgBody, replyTo);
    return json({ message: messageView(row, me, roleColorMap(g)), group: groupView(g, me) }, 201);
  });

  for (const kind of ["image", "file"] as const) route("PUT", `/api/groups/:id/channels/:cid/${kind}`, true, async ({ req, params, me }) => {
    if (!c.sendLimit(String(me.id))) throw new HttpError(429, "Vas muy rápido, espera un momento");
    const g = mustBeMember(params[0], me);
    const ch = channelOf(g.id, Number(params[1]));
    if (!ch) throw new HttpError(404, "Ese canal no existe");
    if (ch.kind === "forum") throw new HttpError(400, "En un canal de foro se escribe creando una publicación nueva");
    assertCanPost(g, ch, me.id);
    const replyTo = replyIdOf(req.headers.get("x-reply-to"));
    if (replyTo != null && !db.query("SELECT 1 FROM group_messages WHERE id = ? AND group_id = ? AND channel_id = ?").get(replyTo, g.id, ch.id)) throw new HttpError(400, "Ese mensaje ya no está en la conversación");
    const row = postChannelMessage(g, me, ch.id as number, await (kind === "image" ? c.media.store : c.media.storeFile)(req, me, { groupId: g.id }), replyTo);
    return json({ message: messageView(row, me, roleColorMap(g)), group: groupView(g, me) }, 201);
  });

  // ---------- mensajes fijados por canal (como en Discord/Telegram) ----------
  route("GET", "/api/groups/:id/channels/:cid/pins", true, ({ params, me }) => {
    const g = mustBeMember(params[0], me);
    const cid = Number(params[1]);
    if (!channelOf(g.id, cid)) throw new HttpError(404, "Ese canal no existe");
    const rows = db
      .query("SELECT m.* FROM group_pins p JOIN group_messages m ON m.id = p.message_id WHERE p.channel_id = ? ORDER BY p.created_at DESC")
      .all(cid) as Row[];
    const rc = roleColorMap(g);
    const pinned = pinnedIdsOf(cid);
    return json({ pins: rows.map((m) => messageView(m, me, rc, pinned)) });
  });

  route("POST", "/api/groups/:id/messages/:mid/pin", true, ({ params, me }) => {
    const g = mustBeMember(params[0], me);
    if (!hasPerm(g, me.id, "messages")) throw new HttpError(403, "No tienes permiso para fijar mensajes en este grupo");
    const m = db.query("SELECT * FROM group_messages WHERE id = ? AND group_id = ?").get(Number(params[1]), g.id) as Row | null;
    if (!m || m.kind !== "text" || m.deleted_at != null) throw new HttpError(404, "No encontramos ese mensaje");
    if (db.query("SELECT 1 FROM group_pins WHERE message_id = ?").get(m.id)) return json({ ok: true, pinned: true });
    if (pinnedIdsOf(m.channel_id).size >= MAX_PINS) throw new HttpError(400, `Un canal admite hasta ${MAX_PINS} mensajes fijados`);
    db.query("INSERT INTO group_pins (message_id, group_id, channel_id, pinned_by, created_at) VALUES (?, ?, ?, ?, ?)").run(m.id, g.id, m.channel_id, me.id, Date.now());
    broadcast(g.id, { t: "group", event: "pin", group: g.id, channel: m.channel_id, messageId: m.id });
    return json({ ok: true, pinned: true, channels: channelRows(g.id) });
  });

  route("DELETE", "/api/groups/:id/messages/:mid/pin", true, ({ params, me }) => {
    const g = mustBeMember(params[0], me);
    if (!hasPerm(g, me.id, "messages")) throw new HttpError(403, "No tienes permiso para desfijar mensajes en este grupo");
    const m = db.query("SELECT * FROM group_messages WHERE id = ? AND group_id = ?").get(Number(params[1]), g.id) as Row | null;
    if (!m) throw new HttpError(404, "No encontramos ese mensaje");
    db.query("DELETE FROM group_pins WHERE message_id = ?").run(m.id);
    broadcast(g.id, { t: "group", event: "unpin", group: g.id, channel: m.channel_id, messageId: m.id });
    return json({ ok: true, pinned: false, channels: channelRows(g.id) });
  });

  /** Editar un mensaje de canal ya enviado: solo quien lo escribió, solo si sigue siendo texto de
   *  verdad antes y después (ver isEditableMessageBody) — sin permiso especial, es tu propio mensaje,
   *  igual que "Copiar"/"Reenviar" ya no piden ningún permiso de rol. */
  route("PATCH", "/api/groups/:id/messages/:mid", true, async ({ req, params, me }) => {
    const g = mustBeMember(params[0], me);
    const m = db.query("SELECT * FROM group_messages WHERE id = ? AND group_id = ?").get(Number(params[1]), g.id) as Row | null;
    if (!m || m.sender !== me.id || m.deleted_at != null) throw new HttpError(404, "No encontramos ese mensaje");
    if (m.kind !== "text" || !isEditableMessageBody(m.body as string)) throw new HttpError(400, "Ese mensaje no se puede editar");
    const b = await body(req);
    const msg = text(b.body, 2000);
    if (!msg) throw new HttpError(400, "El mensaje no puede quedar vacío");
    if (!isEditableMessageBody(msg)) throw new HttpError(400, "Ese texto no es válido");
    if (msg === m.body) return json({ message: messageView(m, me, roleColorMap(g)) });
    db.query("UPDATE group_messages SET body = ?, edited_at = ? WHERE id = ?").run(msg, Date.now(), m.id);
    const row = db.query("SELECT * FROM group_messages WHERE id = ?").get(m.id) as Row;
    broadcast(g.id, { t: "group", event: "edit", group: g.id, channel: row.channel_id, message: row });
    return json({ message: messageView(row, me, roleColorMap(g)) });
  });

  // ---------- reaccionar a un mensaje de grupo (23-dic: "un + donde se pueda colocar cualquier sticker") ----------
  /** Quién reaccionó a un mensaje de texto del grupo, agrupado por emoji o sticker (26-dic). Solo miembros. */
  route("GET", "/api/groups/:id/messages/:mid/reactions", true, ({ params, me }) => {
    const g = mustBeMember(params[0], me);
    const m = db.query("SELECT id FROM group_messages WHERE id = ? AND group_id = ? AND kind = 'text'").get(Number(params[1]), g.id) as Row | null;
    if (!m) throw new HttpError(404, "No encontramos ese mensaje");
    const rows = db.query("SELECT r.value, r.user_id, u.* FROM group_message_reactions r JOIN users u ON u.id = r.user_id WHERE r.message_id = ? ORDER BY r.created_at, r.user_id").all(m.id) as Row[];
    const byValue = new Map<string, { emoji: string; users: { username: string; name: string; photo: string | null; mine: boolean }[] }>();
    for (const r of rows) {
      const value = r.value as string;
      let entry = byValue.get(value);
      if (!entry) byValue.set(value, (entry = { emoji: value, users: [] }));
      const pub = publicUser(r, me);
      entry.users.push({ username: r.username as string, name: r.name as string, photo: pub.photo ?? null, mine: r.user_id === me.id });
    }
    return json({ reactions: [...byValue.values()] });
  });

  route("POST", "/api/groups/:id/messages/:mid/react", true, async ({ req, params, me }) => {
    const g = mustBeMember(params[0], me);
    const m = db.query("SELECT * FROM group_messages WHERE id = ? AND group_id = ?").get(Number(params[1]), g.id) as Row | null;
    if (!m || m.kind !== "text" || m.deleted_at != null) throw new HttpError(404, "No encontramos ese mensaje");
    const b = await body(req);
    const value = b.value == null ? null : String(b.value);
    const prev = db.query("SELECT value FROM group_message_reactions WHERE message_id = ? AND user_id = ?").get(m.id, me.id) as Row | null;
    if (value !== null) validateReaction(value, me);
    if (value === null || prev?.value === value) db.query("DELETE FROM group_message_reactions WHERE message_id = ? AND user_id = ?").run(m.id, me.id);
    else db.query("INSERT INTO group_message_reactions (message_id, user_id, value, created_at) VALUES (?, ?, ?, ?) ON CONFLICT (message_id, user_id) DO UPDATE SET value = excluded.value, created_at = excluded.created_at").run(m.id, me.id, value, Date.now());
    broadcast(g.id, { t: "group", event: "react", group: g.id, message: m });
    return json({ reactions: groupReactionsOf(m.id as number, me.id) });
  });

  // ---------- encuestas dentro de un canal de texto (23-dic, "algo como las encuestas de wsp") ----------
  const MAX_POLL_OPTIONS = 10;
  function pollView(p: Row, me: Row) {
    const options = JSON.parse(p.options as string) as string[];
    const votes = db.query("SELECT user_id, option_idx FROM group_poll_votes WHERE poll_id = ?").all(p.id) as Row[];
    const counts = options.map((_, i) => votes.filter((v) => v.option_idx === i).length);
    const mine = votes.filter((v) => v.user_id === me.id).map((v) => v.option_idx as number);
    return { id: p.id, question: p.question, options, multi: p.multi === 1, closed: p.closed === 1, mine: mine.length ? mine : null, createdBy: p.created_by === me.id, total: new Set(votes.map((v) => v.user_id)).size, counts };
  }
  route("POST", "/api/groups/:id/polls", true, async ({ req, params, me }) => {
    const g = mustBeMember(params[0], me);
    const b = await body(req);
    const ch = channelOf(g.id, Number(b.channel));
    if (!ch) throw new HttpError(404, "Ese canal no existe");
    const question = text(b.question, 200);
    if (!question) throw new HttpError(400, "Escribe una pregunta para la encuesta");
    const options = (Array.isArray(b.options) ? b.options : []).map((o: unknown) => text(o, 80)).filter(Boolean);
    const uniq = [...new Set(options)];
    if (uniq.length < 2) throw new HttpError(400, "Pon al menos 2 opciones");
    if (uniq.length > MAX_POLL_OPTIONS) throw new HttpError(400, `Una encuesta admite hasta ${MAX_POLL_OPTIONS} opciones`);
    if (!c.sendLimit(String(me.id))) throw new HttpError(429, "Vas muy rápido, espera un momento");
    const info = db.query("INSERT INTO group_polls (group_id, channel_id, question, options, multi, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(g.id, ch.id, question, JSON.stringify(uniq), b.multi ? 1 : 0, me.id, Date.now());
    const pollId = Number(info.lastInsertRowid);
    const msgBody = `:poll:${pollId}:`;
    const minfo = db.query("INSERT INTO group_messages (id, group_id, sender, kind, body, channel_id, created_at) VALUES (" + nextId("group_messages") + ", ?, ?, 'text', ?, ?, ?)").run(g.id, me.id, msgBody, ch.id, Date.now());
    const row = db.query("SELECT * FROM group_messages WHERE id = ?").get(Number(minfo.lastInsertRowid)) as Row;
    markRead(row.channel_id as number, me.id, row.id as number);
    broadcast(g.id, { t: "gmsg", group: g.id, message: row }, me.id);
    notifyGroupMessage(g, me, ch.name as string, new Set());
    const poll = db.query("SELECT * FROM group_polls WHERE id = ?").get(pollId) as Row;
    return json({ message: messageView(row, me, roleColorMap(g)), poll: pollView(poll, me) }, 201);
  });
  route("GET", "/api/groups/:id/polls/:pid", true, ({ params, me }) => {
    const g = mustBeMember(params[0], me);
    const p = db.query("SELECT * FROM group_polls WHERE id = ? AND group_id = ?").get(Number(params[1]), g.id) as Row | null;
    if (!p) throw new HttpError(404, "Esta encuesta ya no está disponible");
    return json({ poll: pollView(p, me) });
  });
  route("POST", "/api/groups/:id/polls/:pid/vote", true, async ({ req, params, me }) => {
    const g = mustBeMember(params[0], me);
    const p = db.query("SELECT * FROM group_polls WHERE id = ? AND group_id = ?").get(Number(params[1]), g.id) as Row | null;
    if (!p) throw new HttpError(404, "Esta encuesta ya no está disponible");
    if (p.closed) throw new HttpError(400, "Esta encuesta ya está cerrada");
    const options = JSON.parse(p.options as string) as string[];
    const b = await body(req);
    const idx = Number(b.option);
    if (!Number.isInteger(idx) || idx < 0 || idx >= options.length) throw new HttpError(400, "Opción no válida");
    const already = db.query("SELECT 1 FROM group_poll_votes WHERE poll_id = ? AND user_id = ? AND option_idx = ?").get(p.id, me.id, idx);
    if (!p.multi) db.query("DELETE FROM group_poll_votes WHERE poll_id = ? AND user_id = ?").run(p.id, me.id);
    if (!already) db.query("INSERT INTO group_poll_votes (poll_id, user_id, option_idx, created_at) VALUES (?, ?, ?, ?)").run(p.id, me.id, idx, Date.now());
    broadcast(g.id, { t: "group", event: "pollvote", group: g.id, poll: p.id });
    return json({ poll: pollView(db.query("SELECT * FROM group_polls WHERE id = ?").get(p.id) as Row, me) });
  });
  route("POST", "/api/groups/:id/polls/:pid/close", true, ({ params, me }) => {
    const g = mustBeMember(params[0], me);
    const p = db.query("SELECT * FROM group_polls WHERE id = ? AND group_id = ?").get(Number(params[1]), g.id) as Row | null;
    if (!p) throw new HttpError(404, "Esta encuesta ya no está disponible");
    if (p.created_by !== me.id && !hasPerm(g, me.id, "messages")) throw new HttpError(403, "No tienes permiso para cerrar esta encuesta");
    db.query("UPDATE group_polls SET closed = 1 WHERE id = ?").run(p.id);
    broadcast(g.id, { t: "group", event: "pollvote", group: g.id, poll: p.id });
    return json({ poll: pollView(db.query("SELECT * FROM group_polls WHERE id = ?").get(p.id) as Row, me) });
  });

  // ---------- eventos (server/group-events.ts) ----------
  createGroupEventsSchema(db);
  const moderation = registerGroupModeration({
    db, route, json, body, text, HttpError, userById, userByName, publicUser, push, member: mustBeMember, isMember, can: hasPerm, roleOf, members: membersView,
    quietVoice: (gid, uid) => leaveAllVoiceInGroup(gid, uid),
  });

  const events = registerGroupEvents({
    db, route, json, body, text, HttpError, userById, publicUser, blockedEither: c.blockedEither, member: mustBeMember, isMember,
    canManage: (g, uid) => hasPerm(g, uid, "messages"),
    announce: (g, channel, me, msg) => {
      const ch = channelOf(g.id, channel);
      if (!ch || ch.kind === "forum") throw new HttpError(404, "Ese canal no existe");
      assertCanPost(g, ch, me.id);
      if (!c.sendLimit(String(me.id))) throw new HttpError(429, "Vas muy rápido, espera un momento");
      return messageView(postChannelMessage(g, me, ch.id as number, msg), me, roleColorMap(g));
    },
    changed: (g, id) => broadcast(g.id, { t: "group", event: "groupevent", group: g.id, ev: id }),
    remind: (uid, ev, g) => {
      notify(uid, "eventsoon", ev.created_by, { noteText: JSON.stringify({ id: String(g.id), name: g.name, eventId: ev.id, title: ev.title, startsAt: ev.starts_at }) });
      push(uid, { t: "eventsoon", group: g.id, groupName: g.name, title: ev.title, startsAt: ev.starts_at });
      if (!c.online(uid) && c.noticeOn(uid, "groups")) c.sendPush(uid, { title: `${ev.title}, dentro de poco`, body: g.name, url: `#/grupo/${g.id}`, tag: `event-${ev.id}` });
    },
  });

  // ---------- hilos dentro de un canal (como en Discord) ----------
  /** Crea un hilo a partir de un mensaje del canal (o devuelve el que ya existía, sin duplicar). */
  route("POST", "/api/groups/:id/messages/:mid/thread", true, async ({ req, params, me }) => {
    const g = mustBeMember(params[0], me);
    const m = db.query("SELECT * FROM group_messages WHERE id = ? AND group_id = ?").get(Number(params[1]), g.id) as Row | null;
    if (!m || m.kind !== "text" || m.deleted_at != null) throw new HttpError(404, "No encontramos ese mensaje");
    if (m.thread_id) throw new HttpError(400, "Un mensaje dentro de un hilo no puede abrir otro hilo");
    const existing = threadByRoot(m.id);
    if (existing) return json({ thread: threadView(existing) });
    if (threadCountIn(m.channel_id) >= MAX_THREADS_PER_CHANNEL) throw new HttpError(400, `Un canal admite hasta ${MAX_THREADS_PER_CHANNEL} hilos`);
    const b = await body(req);
    const name = text(b.name, THREAD_NAME_MAX) || (m.body as string).slice(0, THREAD_NAME_MAX) || "Hilo";
    const info = db.query("INSERT INTO group_threads (group_id, channel_id, root_message_id, name, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)").run(g.id, m.channel_id, m.id, name, me.id, Date.now());
    const thread = threadView(threadById(g.id, Number(info.lastInsertRowid))!);
    broadcast(g.id, { t: "group", event: "threadcreate", group: g.id, channel: m.channel_id, messageId: m.id, thread });
    return json({ thread }, 201);
  });

  route("GET", "/api/groups/:id/threads/:tid", true, ({ url, params, me }) => {
    const g = mustBeMember(params[0], me);
    const t = threadById(g.id, Number(params[1]));
    if (!t) throw new HttpError(404, "Ese hilo no existe");
    const root = db.query("SELECT * FROM group_messages WHERE id = ?").get(t.root_message_id) as Row | null;
    const before = Number(url.searchParams.get("before")) || Number.MAX_SAFE_INTEGER;
    const limit = Math.min(Math.max(Number(url.searchParams.get("limit")) || 50, 1), 100);
    const rows = db.query("SELECT * FROM group_messages WHERE thread_id = ? AND id < ? AND id NOT IN (SELECT message_id FROM group_message_hides WHERE user_id = ?) ORDER BY id DESC LIMIT ?").all(t.id, before, me.id, limit) as Row[];
    rows.reverse();
    const rc = roleColorMap(g);
    const visible = rows.filter((m) => m.sender === me.id || !hasBlocked(me.id, m.sender));
    return json({
      thread: threadView(t),
      root: root ? messageView(root, me, rc) : null,
      messages: visible.map((m) => messageView(m, me, rc)),
      more: rows.length === limit,
    });
  });

  route("POST", "/api/groups/:id/threads/:tid/messages", true, async ({ req, params, me }) => {
    if (!c.sendLimit(String(me.id))) throw new HttpError(429, "Vas muy rápido, espera un momento");
    const g = mustBeMember(params[0], me);
    const t = threadById(g.id, Number(params[1]));
    if (!t) throw new HttpError(404, "Ese hilo no existe");
    if (t.closed === 1) throw new HttpError(403, "Este hilo está cerrado");
    moderation.assertNotSilenced(g.id, me.id);
    const msg = text((await body(req)).body, 2000);
    if (!msg) throw new HttpError(400, "El mensaje está vacío");
    c.checkSticker(msg, me);
    const info = db.query("INSERT INTO group_messages (id, group_id, sender, kind, body, channel_id, thread_id, created_at) VALUES (" + nextId("group_messages") + ", ?, ?, 'text', ?, ?, ?, ?)").run(g.id, me.id, msg, t.channel_id, t.id, Date.now());
    const row = db.query("SELECT * FROM group_messages WHERE id = ?").get(Number(info.lastInsertRowid)) as Row;
    broadcastThread(g.id, { t: "gthreadmsg", group: g.id, channel: t.channel_id, thread: t.id, message: row }, me.id);
    broadcast(g.id, { t: "group", event: "threadupdate", group: g.id, channel: t.channel_id, messageId: t.root_message_id, threadId: t.id, replies: threadReplyCount(t.id), lastAt: row.created_at });
    for (const men of extractMentions(g.id, msg)) {
      if (men.id === me.id || hasBlocked(men.id, me.id)) continue;
      const ch = channelOf(g.id, t.channel_id)!;
      push(men.id, { t: "groupmention", group: g.id, groupName: g.name, channel: t.channel_id, channelName: ch.name as string, message: row.id, from: { username: me.username, name: me.name } });
      notify(men.id, "groupmention", me.id, { postId: row.id, noteText: JSON.stringify({ id: String(g.id), name: g.name, channelId: t.channel_id, channelName: ch.name }) });
      if (!c.online(men.id) && c.noticeOn(men.id, "mentions")) c.sendPush(men.id, { title: `${me.name} te mencionó en ${g.name}`, body: `#${ch.name} · ${t.name}`, url: `#/grupo/${g.id}`, tag: `group-${g.id}` });
    }
    return json({ message: messageView(row, me, roleColorMap(g)) }, 201);
  });

  route("PATCH", "/api/groups/:id/threads/:tid", true, async ({ req, params, me }) => {
    const g = mustBeMember(params[0], me);
    const t = threadById(g.id, Number(params[1]));
    if (!t) throw new HttpError(404, "Ese hilo no existe");
    if (t.created_by !== me.id && !hasPerm(g, me.id, "channels")) throw new HttpError(403, "No tienes permiso para cambiar este hilo");
    const b = await body(req);
    const name = b.name === undefined ? t.name : text(b.name, THREAD_NAME_MAX);
    if (!name) throw new HttpError(400, "El nombre del hilo no puede estar vacío");
    const closed = b.closed === undefined ? t.closed : (b.closed ? 1 : 0);
    db.query("UPDATE group_threads SET name = ?, closed = ? WHERE id = ?").run(name, closed, t.id);
    const updated = threadView(threadById(g.id, t.id)!);
    broadcast(g.id, { t: "group", event: "threadupdate", group: g.id, channel: t.channel_id, messageId: t.root_message_id, threadId: t.id, replies: updated.replies, name: updated.name, closed: updated.closed });
    return json({ thread: updated });
  });

  // ---------- canales de foro (como en Discord): cada publicación es un hilo desde que nace ----------
  /** Crea una publicación nueva en un canal de foro: un mensaje raíz + su propio hilo, con título y etiquetas. */
  route("POST", "/api/groups/:id/channels/:cid/posts", true, async ({ req, params, me }) => {
    if (!c.sendLimit(String(me.id))) throw new HttpError(429, "Vas muy rápido, espera un momento");
    const g = mustBeMember(params[0], me);
    const ch = channelOf(g.id, Number(params[1]));
    if (!ch || ch.kind !== "forum") throw new HttpError(404, "Ese canal de foro no existe");
    moderation.assertNotSilenced(g.id, me.id);
    if (threadCountIn(ch.id) >= MAX_THREADS_PER_CHANNEL) throw new HttpError(400, `Un canal admite hasta ${MAX_THREADS_PER_CHANNEL} publicaciones`);
    const b = await body(req);
    const title = text(b.title, THREAD_NAME_MAX);
    if (title.length < 2) throw new HttpError(400, "El título debe tener al menos 2 letras");
    const msg = text(b.body, 2000);
    if (!msg) throw new HttpError(400, "La publicación no puede estar vacía");
    c.checkSticker(msg, me);
    const tags = parseTags(b.tags);
    const info = db.query("INSERT INTO group_messages (id, group_id, sender, kind, body, channel_id, created_at) VALUES (" + nextId("group_messages") + ", ?, ?, 'text', ?, ?, ?)").run(g.id, me.id, msg, ch.id, Date.now());
    const row = db.query("SELECT * FROM group_messages WHERE id = ?").get(Number(info.lastInsertRowid)) as Row;
    const tinfo = db
      .query("INSERT INTO group_threads (group_id, channel_id, root_message_id, name, created_by, created_at, tags) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(g.id, ch.id, row.id, title, me.id, Date.now(), JSON.stringify(tags));
    const thread = threadView(threadById(g.id, Number(tinfo.lastInsertRowid))!);
    broadcast(g.id, { t: "gmsg", group: g.id, message: row }, me.id);
    broadcast(g.id, { t: "group", event: "threadcreate", group: g.id, channel: ch.id, messageId: row.id, thread });
    return json({ thread, message: messageView(row, me, roleColorMap(g)) }, 201);
  });

  // ---------- canales de voz (como en Discord): la señalización WebRTC se relaya por el WebSocket ----------
  /** Quién está conectado ahora mismo a un canal de voz, visto por "viewer" (respeta bloqueos/privacidad). */
  const voiceView = (cid: number, viewer: Row) =>
    (db.query("SELECT user_id, muted, cam, screen FROM group_voice_members WHERE channel_id = ? ORDER BY joined_at, rowid").all(cid) as Row[]).map((r) => {
      const u = userById(r.user_id as number)!;
      return { id: u.id, username: u.username, name: u.name, photo: publicUser(u, viewer).photo, muted: r.muted === 1, cam: r.cam === 1, screen: r.screen === 1 };
    });
  function voiceChannelOf(gid: number, cid: number): Row {
    const ch = channelOf(gid, cid);
    if (!ch || ch.kind !== "voice") throw new HttpError(404, "Ese canal de voz no existe");
    return ch;
  }
  const inVoice = (cid: number, uid: number): boolean => !!db.query("SELECT 1 FROM group_voice_members WHERE channel_id = ? AND user_id = ?").get(cid, uid);
  function broadcastVoice(gid: number, cid: number, actorId: number | null = null) {
    for (const uid of memberIds(gid)) {
      if (actorId && uid !== actorId && hasBlocked(uid, actorId)) continue;
      push(uid, { t: "group", event: "voiceupdate", group: gid, channel: cid, voice: voiceView(cid, userById(uid)!) });
    }
  }
  /** Alguien ha empezado una llamada: a quien tiene la app abierta se le ofrece entrar; a quien no, un aviso. Entrar y salir
   *  varias veces seguidas no vuelve a avisar. */
  const announced = new Map<number, number>();
  function announceCall(g: Row, ch: Row, by: Row) {
    if (Date.now() - (announced.get(ch.id) ?? 0) < 5 * 60_000) return;
    announced.set(ch.id, Date.now());
    for (const r of db.query("SELECT user_id, muted, muted_until FROM group_members WHERE group_id = ?").all(g.id) as Row[]) {
      const uid = r.user_id as number;
      if (uid === by.id || mutedNow(r) || hasBlocked(uid, by.id) || hasBlocked(by.id, uid) || !c.noticeOn(uid, "groups")) continue;
      if (c.online(uid)) push(uid, { t: "group", event: "callstart", group: g.id, channel: ch.id, name: g.name, by: { username: by.username, name: by.name } });
      else c.sendPush(uid, { title: `${by.name} ha empezado una llamada`, body: g.name, url: `#/grupo/${g.id}`, tag: `gcall-${g.id}` });
    }
  }
  /** Saca a alguien de un canal de voz y avisa a quien seguía dentro para que cierre su conexión con ella. */
  function leaveVoiceRow(gid: number, cid: number, uid: number) {
    if (!inVoice(cid, uid)) return;
    db.query("DELETE FROM group_voice_members WHERE channel_id = ? AND user_id = ?").run(cid, uid);
    for (const other of memberIds(gid)) {
      if (other !== uid) push(other, { t: "voicepeerleft", group: gid, channel: cid, from: uid });
    }
    broadcastVoice(gid, cid);
  }
  /** Saca a alguien de cualquier canal de voz de este grupo (al salir del grupo, que la expulsen, etc). */
  function leaveAllVoiceInGroup(gid: number, uid: number) {
    for (const r of db.query("SELECT channel_id FROM group_voice_members WHERE group_id = ? AND user_id = ?").all(gid, uid) as Row[]) {
      leaveVoiceRow(gid, r.channel_id as number, uid);
    }
  }
  /** Saca a alguien de todos los canales de voz en los que estuviera, de cualquier grupo (al desconectarse del todo). */
  function leaveAllVoiceEverywhere(uid: number) {
    for (const r of db.query("SELECT group_id, channel_id FROM group_voice_members WHERE user_id = ?").all(uid) as Row[]) {
      leaveVoiceRow(r.group_id as number, r.channel_id as number, uid);
    }
  }
  // Quién está conectada ahora mismo en cada canal de voz del grupo, sin unirse a ninguno — para pintar el
  // chat/la barra de llamada de un canal de voz nada más abrirlo (y la vitrina de la barra lateral), sin
  // depender solo de los avisos en vivo que llegaron mientras estabas conectada.
  route("GET", "/api/groups/:id/voice", true, ({ params, me }) => {
    const g = mustBeMember(params[0], me);
    const out: Record<number, ReturnType<typeof voiceView>> = {};
    for (const ch of channelRows(g.id)) if (ch.kind === "voice") out[ch.id as number] = voiceView(ch.id as number, me);
    return json({ voice: out });
  });

  route("POST", "/api/groups/:id/voice/:cid/join", true, ({ params, me }) => {
    const g = mustBeMember(params[0], me);
    const ch = voiceChannelOf(g.id, Number(params[1]));
    if (inVoice(ch.id, me.id)) return json({ voice: voiceView(ch.id, me), peers: [] });
    moderation.assertNotSilenced(g.id, me.id);
    const n = (db.query("SELECT COUNT(*) AS n FROM group_voice_members WHERE channel_id = ?").get(ch.id) as Row).n as number;
    if (n >= MAX_VOICE_MEMBERS) throw new HttpError(400, `Este canal de voz admite hasta ${MAX_VOICE_MEMBERS} personas conectadas a la vez`);
    const peers = (db.query("SELECT user_id FROM group_voice_members WHERE channel_id = ?").all(ch.id) as Row[]).map((r) => r.user_id as number);
    db.query("INSERT INTO group_voice_members (group_id, channel_id, user_id, joined_at) VALUES (?, ?, ?, ?)").run(g.id, ch.id, me.id, Date.now());
    broadcastVoice(g.id, ch.id, me.id);
    if (!peers.length) announceCall(g, ch, me);
    return json({ voice: voiceView(ch.id, me), peers }, 201);
  });
  /** Llamar al grupo: la llamada que ya haya, o si no el primer canal de voz (se crea si el grupo no tiene ninguno). */
  route("POST", "/api/groups/:id/call", true, ({ params, me }) => {
    const g = mustBeMember(params[0], me);
    moderation.assertNotSilenced(g.id, me.id);
    const rooms = () => ensureChannels(g.id).filter((ch) => ch.kind === "voice");
    const busy = db.query("SELECT channel_id AS id FROM group_voice_members WHERE group_id = ? GROUP BY channel_id ORDER BY COUNT(*) DESC LIMIT 1").get(g.id) as Row | null;
    if (!rooms().length) {
      const all = ensureChannels(g.id);
      if (all.length >= MAX_CHANNELS) throw new HttpError(400, `Un grupo puede tener hasta ${MAX_CHANNELS} canales`);
      db.query("INSERT INTO group_channels (group_id, name, pos, kind, created_at) VALUES (?, ?, ?, 'voice', ?)").run(g.id, all.some((ch) => ch.name === "llamada") ? "voz" : "llamada", all.length, Date.now());
      broadcast(g.id, { t: "group", event: "channels", group: g.id });
    }
    return json({ channel: rooms().find((ch) => ch.id === busy?.id) ?? rooms()[0] });
  });
  route("POST", "/api/groups/:id/voice/:cid/leave", true, ({ params, me }) => {
    const g = mustBeMember(params[0], me);
    const ch = voiceChannelOf(g.id, Number(params[1]));
    leaveVoiceRow(g.id, ch.id, me.id);
    return json({ ok: true });
  });
  route("POST", "/api/groups/:id/voice/:cid/state", true, async ({ req, params, me }) => {
    const g = mustBeMember(params[0], me);
    const ch = voiceChannelOf(g.id, Number(params[1]));
    if (!inVoice(ch.id, me.id)) throw new HttpError(400, "No estás conectada a este canal de voz");
    const b = await body(req);
    for (const k of ["muted", "cam", "screen"] as const) if (b[k] !== undefined) db.query(`UPDATE group_voice_members SET ${k} = ? WHERE channel_id = ? AND user_id = ?`).run(b[k] ? 1 : 0, ch.id, me.id);
    broadcastVoice(g.id, ch.id);
    return json({ ok: true });
  });
  /** Temporizador compartido de una sala "estudiar juntos": cualquiera conectada a la llamada puede
   *  arrancar un tramo de enfoque o de descanso, o pararlo; se ve igual para todas las conectadas. */
  route("POST", "/api/groups/:id/voice/:cid/timer", true, async ({ req, params, me }) => {
    const g = mustBeMember(params[0], me);
    const ch = voiceChannelOf(g.id, Number(params[1]));
    if (ch.study_mode !== 1) throw new HttpError(400, "Este canal de voz no tiene el modo de estudio activado");
    if (!inVoice(ch.id, me.id)) throw new HttpError(403, "Tienes que estar conectada a la llamada para manejar el temporizador");
    const b = await body(req);
    const action = b.action;
    let phase: string | null = null;
    let endsAt: number | null = null;
    if (action === "focus") { phase = "focus"; endsAt = Date.now() + STUDY_FOCUS_MS; }
    else if (action === "break") { phase = "break"; endsAt = Date.now() + STUDY_BREAK_MS; }
    else if (action === "stop") { phase = null; endsAt = null; }
    else throw new HttpError(400, "Acción no válida");
    db.query("UPDATE group_channels SET timer_phase = ?, timer_ends_at = ? WHERE id = ?").run(phase, endsAt, ch.id);
    broadcast(g.id, { t: "group", event: "studytimer", group: g.id, channel: ch.id, phase, endsAt });
    return json({ ok: true, phase, endsAt });
  });

  /** Relé de señalización WebRTC (oferta/respuesta/candidatos ICE) entre dos personas del mismo canal de voz. */
  route("POST", "/api/groups/:id/voice/:cid/signal", true, async ({ req, params, me }) => {
    const g = mustBeMember(params[0], me);
    const ch = voiceChannelOf(g.id, Number(params[1]));
    if (!inVoice(ch.id, me.id)) throw new HttpError(403, "No estás conectada a este canal de voz");
    const b = await body(req);
    const to = Number(b.to);
    if (!inVoice(ch.id, to)) throw new HttpError(404, "Esa persona ya no está en el canal");
    push(to, { t: "voicesignal", group: g.id, channel: ch.id, from: me.id, data: b.data });
    return json({ ok: true });
  });

  /** He leído un canal (`channel`) o, sin decir cuál, el grupo entero. */
  route("POST", "/api/groups/:id/read", true, async ({ req, params, me }) => {
    const g = mustBeMember(params[0], me);
    const { channel } = await body(req).catch((): Row => ({})); // la app antigua lo pide sin cuerpo
    const list = channel === undefined ? ensureChannels(g.id) : [channelOf(g.id, Number(channel))];
    if (!list[0]) throw new HttpError(404, "Ese canal no existe");
    for (const ch of list) markRead(ch!.id as number, me.id, (db.query("SELECT COALESCE(MAX(id), 0) AS n FROM group_messages WHERE channel_id = ?").get(ch!.id) as Row).n as number);
    return json({ ok: true });
  });

  /** Quién ha visto un mensaje mío. Quien no comparte sus lecturas sale con los que faltan; y si no las comparto yo, no veo las de nadie. */
  route("GET", "/api/groups/:id/messages/:mid/seen", true, ({ params, me }) => {
    const g = mustBeMember(params[0], me);
    const m = db.query("SELECT * FROM group_messages WHERE id = ? AND group_id = ? AND deleted_at IS NULL").get(Number(params[1]), g.id) as Row | null;
    if (!m) throw new HttpError(404, "No encontramos ese mensaje");
    if (m.sender !== me.id) throw new HttpError(403, "Solo lo ve quien lo escribió");
    if (me.read_receipts !== 1) return json({ off: true, seen: [], rest: [] });
    const rows = db.query(`SELECT u.*, MAX(gm.last_read_id, COALESCE(r.last_read_id, 0)) AS upto FROM group_members gm JOIN users u ON u.id = gm.user_id
      LEFT JOIN group_channel_reads r ON r.channel_id = ?1 AND r.user_id = u.id WHERE gm.group_id = ?2 AND u.id != ?3 AND gm.joined_at <= ?4 ORDER BY u.name`).all(m.channel_id, g.id, me.id, m.created_at) as Row[];
    const people = rows.filter((u) => !c.blockedEither(me.id, u.id));
    const saw = (u: Row) => u.read_receipts === 1 && u.upto >= m.id;
    return json({ seen: people.filter(saw).map((u) => publicUser(u, me)), rest: people.filter((u) => !saw(u)).map((u) => publicUser(u, me)) });
  });

  // ---------- canales de texto ----------
  /** Valida un category_id recibido del cliente: null/undefined = sin categoría; si viene, debe existir en el grupo. */
  function parseCategoryId(gid: number, raw: unknown): number | null {
    if (raw === undefined || raw === null || raw === "" || raw === 0) return null;
    const catid = Number(raw);
    if (!Number.isInteger(catid) || !categoryOf(gid, catid)) throw new HttpError(400, "Esa categoría no existe");
    return catid;
  }
  route("POST", "/api/groups/:id/channels", true, async ({ req, params, me }) => {
    const g = mustBeMember(params[0], me);
    if (!hasPerm(g, me.id, "channels")) throw new HttpError(403, "No tienes permiso para gestionar los canales de este grupo");
    const channels = ensureChannels(g.id);
    if (channels.length >= MAX_CHANNELS) throw new HttpError(400, `Un grupo puede tener hasta ${MAX_CHANNELS} canales`);
    const b = await body(req);
    const name = text(b.name, 24).toLowerCase().replace(/\s+/g, "-");
    if (name.length < 2) throw new HttpError(400, "El nombre del canal debe tener al menos 2 letras");
    if (channels.some((ch) => ch.name === name)) throw new HttpError(409, "Ya hay un canal con ese nombre");
    const categoryId = parseCategoryId(g.id, b.categoryId);
    const siblings = channels.filter((ch) => (ch.categoryId ?? null) === categoryId);
    const kind = b.kind === "voice" ? "voice" : b.kind === "forum" ? "forum" : "text";
    // "Estudiar juntos" es una sala de voz con el modo de estudio encendido, no un cuarto tipo de canal.
    const studyMode = kind === "voice" && b.studyMode ? 1 : 0;
    const locked = kind === "text" && b.locked === true ? 1 : 0;
    db.query("INSERT INTO group_channels (group_id, name, pos, category_id, kind, study_mode, created_at, locked) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(g.id, name, siblings.length, categoryId, kind, studyMode, Date.now(), locked);
    broadcast(g.id, { t: "group", event: "channels", group: g.id });
    moderation.log(g.id, me.id, "channel", null, name);
    return json({ channels: channelRows(g.id) }, 201);
  });

  route("PATCH", "/api/groups/:id/channels/:cid", true, async ({ req, params, me }) => {
    const g = mustBeMember(params[0], me);
    if (!hasPerm(g, me.id, "channels")) throw new HttpError(403, "No tienes permiso para gestionar los canales de este grupo");
    const ch = channelOf(g.id, Number(params[1]));
    if (!ch) throw new HttpError(404, "Ese canal no existe");
    const b = await body(req);
    if (b.locked !== undefined) {
      if (ch.kind !== "text") throw new HttpError(400, "Solo un canal de texto puede ser de anuncios");
      db.query("UPDATE group_channels SET locked = ? WHERE id = ?").run(b.locked === true ? 1 : 0, ch.id);
    }
    if (b.slow !== undefined && b.slow !== ch.slow) {
      if (ch.kind !== "text") throw new HttpError(400, "El modo lento es para canales de texto");
      db.query("UPDATE group_channels SET slow = ? WHERE id = ?").run(moderation.slowOf(b.slow), ch.id);
      moderation.log(g.id, me.id, b.slow ? "slow" : "unslow", null, ch.name as string);
    }
    if (b.name !== undefined) {
      const name = text(b.name, 24).toLowerCase().replace(/\s+/g, "-");
      if (name.length < 2) throw new HttpError(400, "El nombre del canal debe tener al menos 2 letras");
      if (channelRows(g.id).some((x) => x.name === name && x.id !== ch.id)) throw new HttpError(409, "Ya hay un canal con ese nombre");
      db.query("UPDATE group_channels SET name = ? WHERE id = ?").run(name, ch.id);
    }
    if (b.categoryId !== undefined) {
      const categoryId = parseCategoryId(g.id, b.categoryId);
      // solo cambia de sitio si cambia de categoría: al guardar cualquier otra cosa se iba al final de la lista
      if (categoryId !== (ch.category_id ?? null)) {
        const siblings = channelRows(g.id).filter((x) => (x.categoryId ?? null) === categoryId && x.id !== ch.id);
        db.query("UPDATE group_channels SET category_id = ?, pos = ? WHERE id = ?").run(categoryId, siblings.length, ch.id);
      }
    }
    broadcast(g.id, { t: "group", event: "channels", group: g.id });
    return json({ channels: channelRows(g.id) });
  });

  route("POST", "/api/groups/:id/channels/:cid/move", true, async ({ req, params, me }) => {
    const g = mustBeMember(params[0], me);
    if (!hasPerm(g, me.id, "channels")) throw new HttpError(403, "No tienes permiso para gestionar los canales de este grupo");
    const ch = channelOf(g.id, Number(params[1]));
    if (!ch) throw new HttpError(404, "Ese canal no existe");
    const dir = (await body(req)).dir;
    if (dir !== "up" && dir !== "down") throw new HttpError(400, "Dirección no válida");
    const siblings = channelRows(g.id).filter((x) => (x.categoryId ?? null) === (ch.category_id ?? null));
    const i = siblings.findIndex((x) => x.id === ch.id);
    const j = dir === "up" ? i - 1 : i + 1;
    if (j >= 0 && j < siblings.length) {
      db.query("UPDATE group_channels SET pos = ? WHERE id = ?").run(j, ch.id);
      db.query("UPDATE group_channels SET pos = ? WHERE id = ?").run(i, siblings[j].id);
    }
    broadcast(g.id, { t: "group", event: "channels", group: g.id });
    return json({ channels: channelRows(g.id) });
  });

  route("DELETE", "/api/groups/:id/channels/:cid", true, ({ params, me }) => {
    const g = mustBeMember(params[0], me);
    if (!hasPerm(g, me.id, "channels")) throw new HttpError(403, "No tienes permiso para gestionar los canales de este grupo");
    const ch = channelOf(g.id, Number(params[1]));
    if (!ch) throw new HttpError(404, "Ese canal no existe");
    if (channelRows(g.id).length <= 1) throw new HttpError(400, "Un grupo necesita al menos un canal");
    db.query("DELETE FROM group_messages WHERE group_id = ? AND channel_id = ?").run(g.id, ch.id);
    db.query("DELETE FROM group_channels WHERE id = ?").run(ch.id);
    moderation.log(g.id, me.id, "chandel", null, ch.name as string);
    broadcast(g.id, { t: "group", event: "channels", group: g.id });
    return json({ channels: channelRows(g.id) });
  });

  // ---------- categorías que agrupan los canales (como en Discord) ----------
  route("POST", "/api/groups/:id/categories", true, async ({ req, params, me }) => {
    const g = mustBeMember(params[0], me);
    if (!hasPerm(g, me.id, "channels")) throw new HttpError(403, "No tienes permiso para gestionar los canales de este grupo");
    const cats = categoryRows(g.id);
    if (cats.length >= MAX_CATEGORIES) throw new HttpError(400, `Un grupo puede tener hasta ${MAX_CATEGORIES} categorías`);
    const name = text((await body(req)).name, 24);
    if (name.length < 2) throw new HttpError(400, "El nombre de la categoría debe tener al menos 2 letras");
    db.query("INSERT INTO group_categories (group_id, name, pos, created_at) VALUES (?, ?, ?, ?)").run(g.id, name, cats.length, Date.now());
    broadcast(g.id, { t: "group", event: "channels", group: g.id });
    return json({ categories: categoryRows(g.id), channels: channelRows(g.id) }, 201);
  });

  route("PATCH", "/api/groups/:id/categories/:catid", true, async ({ req, params, me }) => {
    const g = mustBeMember(params[0], me);
    if (!hasPerm(g, me.id, "channels")) throw new HttpError(403, "No tienes permiso para gestionar los canales de este grupo");
    const cat = categoryOf(g.id, Number(params[1]));
    if (!cat) throw new HttpError(404, "Esa categoría no existe");
    const name = text((await body(req)).name, 24);
    if (name.length < 2) throw new HttpError(400, "El nombre de la categoría debe tener al menos 2 letras");
    db.query("UPDATE group_categories SET name = ? WHERE id = ?").run(name, cat.id);
    broadcast(g.id, { t: "group", event: "channels", group: g.id });
    return json({ categories: categoryRows(g.id) });
  });

  route("POST", "/api/groups/:id/categories/:catid/move", true, async ({ req, params, me }) => {
    const g = mustBeMember(params[0], me);
    if (!hasPerm(g, me.id, "channels")) throw new HttpError(403, "No tienes permiso para gestionar los canales de este grupo");
    const cat = categoryOf(g.id, Number(params[1]));
    if (!cat) throw new HttpError(404, "Esa categoría no existe");
    const dir = (await body(req)).dir;
    if (dir !== "up" && dir !== "down") throw new HttpError(400, "Dirección no válida");
    const cats = categoryRows(g.id);
    const i = cats.findIndex((x) => x.id === cat.id);
    const j = dir === "up" ? i - 1 : i + 1;
    if (j >= 0 && j < cats.length) {
      db.query("UPDATE group_categories SET pos = ? WHERE id = ?").run(j, cat.id);
      db.query("UPDATE group_categories SET pos = ? WHERE id = ?").run(i, cats[j].id);
    }
    broadcast(g.id, { t: "group", event: "channels", group: g.id });
    return json({ categories: categoryRows(g.id) });
  });

  route("DELETE", "/api/groups/:id/categories/:catid", true, ({ params, me }) => {
    const g = mustBeMember(params[0], me);
    if (!hasPerm(g, me.id, "channels")) throw new HttpError(403, "No tienes permiso para gestionar los canales de este grupo");
    const cat = categoryOf(g.id, Number(params[1]));
    if (!cat) throw new HttpError(404, "Esa categoría no existe");
    const uncategorized = channelRows(g.id).filter((x) => (x.categoryId ?? null) === null);
    const moving = channelRows(g.id).filter((x) => x.categoryId === cat.id);
    moving.forEach((ch, i) => db.query("UPDATE group_channels SET category_id = NULL, pos = ? WHERE id = ?").run(uncategorized.length + i, ch.id));
    db.query("DELETE FROM group_categories WHERE id = ?").run(cat.id);
    broadcast(g.id, { t: "group", event: "channels", group: g.id });
    return json({ categories: categoryRows(g.id), channels: channelRows(g.id) });
  });

  /** Borrar un mensaje: el propio siempre; los ajenos, con el permiso de moderación. */
  /** Eliminar un mensaje (26-dic). Dos formas, como en el chat 1 a 1:
   *  - scope=me: solo para mí; el mensaje desaparece de mi lista y nada más cambia.
   *  - scope=all (por defecto): para todos. Quien lo escribió, o quien gestiona mensajes. El mensaje queda
   *    como línea "eliminado" (sin texto ni reacciones), salvo que sea la raíz de un hilo: entonces el hilo
   *    entero se borra, como antes. */
  route("DELETE", "/api/groups/:id/messages/:mid", true, ({ params, me, url }) => {
    const g = mustBeMember(params[0], me);
    const scope = url.searchParams.get("scope") ?? "all";
    if (scope !== "me" && scope !== "all") throw new HttpError(400, "Elige si lo quitas solo para ti o para todos");
    const m = db.query("SELECT * FROM group_messages WHERE id = ? AND group_id = ?").get(Number(params[1]), g.id) as Row | null;
    if (!m) throw new HttpError(404, "Ese mensaje ya no está");
    if (scope === "me") {
      db.query("INSERT OR IGNORE INTO group_message_hides (message_id, user_id) VALUES (?, ?)").run(m.id, me.id);
      return json({ ok: true, scope: "me" });
    }
    if (m.deleted_at != null) throw new HttpError(404, "Ese mensaje ya no está");
    if (m.sender !== me.id && !hasPerm(g, me.id, "messages")) throw new HttpError(403, "No tienes permiso para borrar mensajes de otras personas");
    if (m.sender !== me.id) moderation.log(g.id, me.id, "msgdel", m.sender as number);
    const thread = m.thread_id as number | null;
    const ownThread = threadByRoot(m.id); // si el mensaje borrado era la raíz de un hilo, el hilo entero se borra en cascada
    c.media.drop(m.body as string);
    if (ownThread) {
      db.query("DELETE FROM group_messages WHERE id = ?").run(m.id);
      broadcast(g.id, { t: "group", event: "msgdel", group: g.id, id: m.id, channel: m.channel_id, thread, gone: true });
      broadcast(g.id, { t: "group", event: "threadgone", group: g.id, channel: m.channel_id, threadId: ownThread.id });
    } else {
      db.transaction(() => {
        db.query("UPDATE group_messages SET body = '', deleted_at = ?, deleted_by = ? WHERE id = ?").run(Date.now(), me.id, m.id);
        db.query("DELETE FROM group_message_reactions WHERE message_id = ?").run(m.id);
        db.query("DELETE FROM group_pins WHERE message_id = ?").run(m.id);
      })();
      broadcast(g.id, { t: "group", event: "msgdel", group: g.id, id: m.id, channel: m.channel_id, thread, gone: false, deletedBy: me.id, sender: m.sender });
    }
    if (thread) broadcast(g.id, { t: "group", event: "threadupdate", group: g.id, channel: m.channel_id, threadId: thread, replies: threadReplyCount(thread) });
    return json({ ok: true, scope: "all" });
  });

  /** Subir o bajar un rol en la lista: el primero manda en el color del nombre. */
  route("POST", "/api/groups/:id/roles/:rid/move", true, async ({ req, params, me }) => {
    const g = mustBeMember(params[0], me);
    if (!hasPerm(g, me.id, "roles")) throw new HttpError(403, "No tienes permiso para gestionar los roles de este grupo");
    const dir = (await body(req)).dir;
    if (dir !== "up" && dir !== "down") throw new HttpError(400, "Dirección no válida");
    const roles = roleRows(g.id);
    const i = roles.findIndex((r) => r.id === Number(params[1]));
    if (i < 0) throw new HttpError(404, "No encontramos ese rol");
    const j = dir === "up" ? i - 1 : i + 1;
    if (j < 0 || j >= roles.length) return json({ roles, members: membersView(g, me) });
    [roles[i], roles[j]] = [roles[j], roles[i]];
    for (const [pos, r] of roles.entries()) db.query("UPDATE group_roles SET pos = ? WHERE id = ?").run(pos, r.id);
    broadcast(g.id, { t: "group", event: "roles", group: g.id });
    return json({ roles: roleRows(g.id), members: membersView(g, me) });
  });

  // ---------- administradores ----------
  route("POST", "/api/groups/:id/admins", true, async ({ req, params, me }) => {
    const g = mustBeMember(params[0], me);
    if (g.owner_id !== me.id) throw new HttpError(403, "Solo quien creó el grupo puede nombrar administradores");
    const b = await body(req);
    const target = userByName(text(b.username, 20));
    if (!target || !isMember(g.id, target.id)) throw new HttpError(404, "Esa persona no está en el grupo");
    if (target.id === me.id) throw new HttpError(400, "Ya eres quien creó el grupo");
    if (typeof b.admin !== "boolean") throw new HttpError(400, "Ajuste no válido");
    db.query("UPDATE group_members SET role = ? WHERE group_id = ? AND user_id = ?").run(b.admin ? "admin" : "member", g.id, target.id);
    moderation.log(g.id, me.id, b.admin ? "admin" : "unadmin", target.id);
    const m = addSystem(g.id, target.id, b.admin ? "admin" : "unadmin");
    broadcast(g.id, { t: "group", event: b.admin ? "admin" : "unadmin", group: g.id, to: { username: target.username, name: target.name }, message: m });
    return json({ members: membersView(g, me) });
  });

  // ---------- color propio del nombre en este grupo ----------
  // Cualquier persona del grupo puede elegir su propio color (no hace falta ningún permiso: es
  // sobre cómo se ve su propio nombre, no sobre el grupo). `color: null` vuelve al automático
  // (rol personalizado si tiene, si no el dorado/naranja fijo de dueño/admin).
  route("PATCH", "/api/groups/:id/my-color", true, async ({ req, params, me }) => {
    const g = mustBeMember(params[0], me);
    const b = await body(req);
    let color: string | null = null;
    if (b.color !== null && b.color !== undefined) {
      if (typeof b.color !== "string" || !HEX_RE.test(b.color)) throw new HttpError(400, "Color no válido");
      color = b.color.toUpperCase();
    }
    db.query("UPDATE group_members SET name_color = ? WHERE group_id = ? AND user_id = ?").run(color, g.id, me.id);
    broadcast(g.id, { t: "group", event: "roles", group: g.id });
    return json({ members: membersView(g, me) });
  });

  // ---------- roles del grupo ----------
  route("POST", "/api/groups/:id/roles", true, async ({ req, params, me }) => {
    const g = mustBeMember(params[0], me);
    if (!hasPerm(g, me.id, "roles")) throw new HttpError(403, "No tienes permiso para gestionar los roles de este grupo");
    if (roleRows(g.id).length >= MAX_ROLES) throw new HttpError(400, `Un grupo puede tener hasta ${MAX_ROLES} roles`);
    const b = await body(req);
    const x = parseRoleBody(b.name, b.color, b.perms);
    const info = db.query("INSERT INTO group_roles (group_id, name, color, pos, perms, created_at) VALUES (?, ?, ?, ?, ?, ?)").run(g.id, x.name, x.color, roleRows(g.id).length, JSON.stringify(x.perms), Date.now());
    broadcast(g.id, { t: "group", event: "roles", group: g.id });
    return json({ role: { id: Number(info.lastInsertRowid), ...x }, roles: roleRows(g.id) }, 201);
  });

  route("PATCH", "/api/groups/:id/roles/:rid", true, async ({ req, params, me }) => {
    const g = mustBeMember(params[0], me);
    if (!hasPerm(g, me.id, "roles")) throw new HttpError(403, "No tienes permiso para gestionar los roles de este grupo");
    const role = db.query("SELECT * FROM group_roles WHERE id = ? AND group_id = ?").get(Number(params[1]), g.id) as Row | null;
    if (!role) throw new HttpError(404, "No encontramos ese rol");
    const b = await body(req);
    const currentPerms = (() => { try { return parsePermissions(JSON.parse((role.perms as string) || "[]")); } catch { return []; } })();
    const x = parseRoleBody(b.name === undefined ? role.name : b.name, b.color === undefined ? role.color : b.color, b.perms === undefined ? currentPerms : b.perms);
    db.query("UPDATE group_roles SET name = ?, color = ?, perms = ? WHERE id = ?").run(x.name, x.color, JSON.stringify(x.perms), role.id);
    broadcast(g.id, { t: "group", event: "roles", group: g.id });
    return json({ roles: roleRows(g.id), members: membersView(g, me) });
  });

  route("DELETE", "/api/groups/:id/roles/:rid", true, ({ params, me }) => {
    const g = mustBeMember(params[0], me);
    if (!hasPerm(g, me.id, "roles")) throw new HttpError(403, "No tienes permiso para gestionar los roles de este grupo");
    db.query("DELETE FROM group_roles WHERE id = ? AND group_id = ?").run(Number(params[1]), g.id);
    broadcast(g.id, { t: "group", event: "roles", group: g.id });
    return json({ roles: roleRows(g.id), members: membersView(g, me) });
  });

  route("POST", "/api/groups/:id/roles/:rid/assign", true, async ({ req, params, me }) => {
    const g = mustBeMember(params[0], me);
    if (!hasPerm(g, me.id, "roles")) throw new HttpError(403, "No tienes permiso para gestionar los roles de este grupo");
    const role = db.query("SELECT * FROM group_roles WHERE id = ? AND group_id = ?").get(Number(params[1]), g.id) as Row | null;
    if (!role) throw new HttpError(404, "No encontramos ese rol");
    const b = await body(req);
    const target = userByName(text(b.username, 20));
    if (!target || !isMember(g.id, target.id)) throw new HttpError(404, "Esa persona no está en el grupo");
    if (typeof b.on !== "boolean") throw new HttpError(400, "Ajuste no válido");
    if (b.on) {
      const had = !!db.query("SELECT 1 FROM group_member_roles WHERE role_id = ? AND user_id = ?").get(role.id, target.id);
      if (!had && (memberRolesMap(g.id).get(target.id)?.length ?? 0) >= MAX_ROLES_PER_MEMBER) throw new HttpError(400, `Una persona puede tener hasta ${MAX_ROLES_PER_MEMBER} roles`);
      if (!had) {
        db.query("INSERT INTO group_member_roles (role_id, group_id, user_id, created_at) VALUES (?, ?, ?, ?)").run(role.id, g.id, target.id, Date.now());
        if (target.id !== me.id && !hasBlocked(target.id, me.id)) {
          push(target.id, { t: "grouprole", group: { id: g.id, name: g.name }, role: { name: role.name, color: role.color }, by: { username: me.username, name: me.name } });
          notify(target.id, "grouprole", me.id, { noteText: JSON.stringify({ id: String(g.id), name: g.name, roleName: role.name, roleColor: role.color }) });
        }
      }
    } else {
      db.query("DELETE FROM group_member_roles WHERE role_id = ? AND user_id = ?").run(role.id, target.id);
    }
    broadcast(g.id, { t: "group", event: "roles", group: g.id });
    return json({ members: membersView(g, me) });
  });

  // ---------- insignias propias del grupo (se crean y se dan como en Discord) ----------
  route("POST", "/api/groups/:id/badges", true, async ({ req, params, me }) => {
    const g = mustBeMember(params[0], me);
    if (!hasPerm(g, me.id, "badges")) throw new HttpError(403, "No tienes permiso para gestionar las insignias de este grupo");
    if (badgeRows(g.id).length >= MAX_CUSTOM_BADGES) throw new HttpError(400, `Un grupo puede tener hasta ${MAX_CUSTOM_BADGES} insignias`);
    const b = await body(req);
    const x = parseBadge(b.name, b.emoji, b.color);
    const info = db.query("INSERT INTO group_badges (group_id, name, emoji, color, created_at) VALUES (?, ?, ?, ?, ?)").run(g.id, x.name, x.emoji, x.color, Date.now());
    return json({ badge: { id: Number(info.lastInsertRowid), ...x }, customBadges: badgeRows(g.id) }, 201);
  });

  route("DELETE", "/api/groups/:id/badges/:bid", true, ({ params, me }) => {
    const g = mustBeMember(params[0], me);
    if (!hasPerm(g, me.id, "badges")) throw new HttpError(403, "No tienes permiso para gestionar las insignias de este grupo");
    db.query("DELETE FROM group_badges WHERE id = ? AND group_id = ?").run(Number(params[1]), g.id);
    return json({ customBadges: badgeRows(g.id) });
  });

  route("POST", "/api/groups/:id/badges/:bid/award", true, async ({ req, params, me }) => {
    const g = mustBeMember(params[0], me);
    if (!hasPerm(g, me.id, "badges")) throw new HttpError(403, "No tienes permiso para gestionar las insignias de este grupo");
    const badge = db.query("SELECT * FROM group_badges WHERE id = ? AND group_id = ?").get(Number(params[1]), g.id) as Row | null;
    if (!badge) throw new HttpError(404, "No encontramos esa insignia");
    const target = userByName(text((await body(req)).username, 20));
    if (!target || !isMember(g.id, target.id)) throw new HttpError(404, "Esa persona no está en el grupo");
    if (target.id !== me.id && hasBlocked(target.id, me.id)) throw new HttpError(403, "No se pudo dar la insignia");
    if (db.query("SELECT 1 FROM group_awards WHERE badge_id = ? AND user_id = ?").get(badge.id, target.id)) throw new HttpError(409, "Esa persona ya tiene esta insignia");
    db.query("INSERT INTO group_awards (badge_id, user_id, group_id, by_id, created_at) VALUES (?, ?, ?, ?, ?)").run(badge.id, target.id, g.id, me.id, Date.now());
    const payload = JSON.stringify({ n: badge.name, e: badge.emoji, c: badge.color, by: me.name });
    const m = addSystem(g.id, target.id, "award", payload);
    broadcast(g.id, { t: "group", event: "award", group: g.id, to: { username: target.username, name: target.name }, by: { username: me.username, name: me.name }, badge: { id: badge.id, name: badge.name, emoji: badge.emoji, color: badge.color }, message: m }, me.id);
    return json({ members: membersView(g, me) }, 201);
  });

  route("DELETE", "/api/groups/:id/badges/:bid/award/:name", true, ({ params, me }) => {
    const g = mustBeMember(params[0], me);
    if (!hasPerm(g, me.id, "badges")) throw new HttpError(403, "No tienes permiso para gestionar las insignias de este grupo");
    const target = userByName(decodeURIComponent(params[2]));
    if (!target) throw new HttpError(404, "No encontramos a esa persona");
    db.query("DELETE FROM group_awards WHERE badge_id = ? AND user_id = ? AND group_id = ?").run(Number(params[1]), target.id, g.id);
    return json({ members: membersView(g, me) });
  });

  // ---------- tablón del grupo: catálogo, lanzamientos, eventos o partidos (idea 6 llevada a función real) ----------
  function mustHaveBoard(g: Row) {
    const board = byBoard(g.theme_tag);
    if (!board) throw new HttpError(400, "Este grupo no tiene una temática con tablón (negocios, música, gaming o deportes). Cámbiala en Editar grupo.");
    return board;
  }
  route("POST", "/api/groups/:id/items", true, async ({ req, params, me }) => {
    const g = mustBeMember(params[0], me);
    mustHaveBoard(g);
    if (!hasPerm(g, me.id, "catalog")) throw new HttpError(403, "No tienes permiso para publicar en el tablón de este grupo");
    if (itemRows(g.id).length >= MAX_ITEMS) throw new HttpError(400, `Un grupo puede tener hasta ${MAX_ITEMS} publicaciones en el tablón`);
    const b = await body(req);
    const title = text(b.title, ITEM_TITLE_MAX);
    if (title.length < 2) throw new HttpError(400, "Ponle un nombre (al menos 2 letras)");
    const subtitle = text(b.subtitle, ITEM_SUBTITLE_MAX);
    const detail = text(b.detail, ITEM_DETAIL_MAX);
    const link = parseItemLink(b.link);
    const pos = (db.query("SELECT COALESCE(MAX(pos), -1) AS m FROM group_items WHERE group_id = ?").get(g.id) as Row).m + 1;
    const info = db.query("INSERT INTO group_items (group_id, title, subtitle, detail, link, pos, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(g.id, title, subtitle, detail, link, pos, me.id, Date.now());
    broadcast(g.id, { t: "group", event: "items", group: g.id });
    return json({ items: itemRows(g.id) }, 201);
  });

  route("PATCH", "/api/groups/:id/items/:iid", true, async ({ req, params, me }) => {
    const g = mustBeMember(params[0], me);
    mustHaveBoard(g);
    if (!hasPerm(g, me.id, "catalog")) throw new HttpError(403, "No tienes permiso para publicar en el tablón de este grupo");
    const item = db.query("SELECT * FROM group_items WHERE id = ? AND group_id = ?").get(Number(params[1]), g.id) as Row | null;
    if (!item) throw new HttpError(404, "No encontramos esa publicación");
    const b = await body(req);
    const title = b.title === undefined ? item.title : text(b.title, ITEM_TITLE_MAX);
    if (title.length < 2) throw new HttpError(400, "Ponle un nombre (al menos 2 letras)");
    const subtitle = b.subtitle === undefined ? item.subtitle : text(b.subtitle, ITEM_SUBTITLE_MAX);
    const detail = b.detail === undefined ? item.detail : text(b.detail, ITEM_DETAIL_MAX);
    const link = b.link === undefined ? item.link : parseItemLink(b.link);
    db.query("UPDATE group_items SET title = ?, subtitle = ?, detail = ?, link = ? WHERE id = ?").run(title, subtitle, detail, link, item.id);
    broadcast(g.id, { t: "group", event: "items", group: g.id });
    return json({ items: itemRows(g.id) });
  });

  route("DELETE", "/api/groups/:id/items/:iid", true, ({ params, me }) => {
    const g = mustBeMember(params[0], me);
    mustHaveBoard(g);
    if (!hasPerm(g, me.id, "catalog")) throw new HttpError(403, "No tienes permiso para publicar en el tablón de este grupo");
    db.query("DELETE FROM group_items WHERE id = ? AND group_id = ?").run(Number(params[1]), g.id);
    broadcast(g.id, { t: "group", event: "items", group: g.id });
    return json({ items: itemRows(g.id) });
  });

  /** Reordenar: manda la lista completa de ids en el orden que quiere (botones de subir/bajar en la app). */
  route("POST", "/api/groups/:id/items/reorder", true, async ({ req, params, me }) => {
    const g = mustBeMember(params[0], me);
    mustHaveBoard(g);
    if (!hasPerm(g, me.id, "catalog")) throw new HttpError(403, "No tienes permiso para publicar en el tablón de este grupo");
    const b = await body(req);
    const order = Array.isArray(b.order) ? b.order.map(Number).filter(Number.isFinite) : [];
    const mine = new Set(itemRows(g.id).map((i) => i.id));
    if (order.length !== mine.size || !order.every((id: number) => mine.has(id))) throw new HttpError(400, "La lista no coincide con las publicaciones del grupo");
    const upd = db.query("UPDATE group_items SET pos = ? WHERE id = ? AND group_id = ?");
    order.forEach((id: number, i: number) => upd.run(i, id, g.id));
    broadcast(g.id, { t: "group", event: "items", group: g.id });
    return json({ items: itemRows(g.id) });
  });

  route("PUT", "/api/groups/:id/items/:iid/image", true, async ({ req, params, me }) => {
    const g = mustBeMember(params[0], me);
    mustHaveBoard(g);
    if (!hasPerm(g, me.id, "catalog")) throw new HttpError(403, "No tienes permiso para publicar en el tablón de este grupo");
    const item = db.query("SELECT * FROM group_items WHERE id = ? AND group_id = ?").get(Number(params[1]), g.id) as Row | null;
    if (!item) throw new HttpError(404, "No encontramos esa publicación");
    if (Number(req.headers.get("content-length") ?? 0) > ITEM_IMAGE_MAX_BYTES) throw new HttpError(413, "La imagen pesa demasiado (máximo 700 KB)");
    const bytes = new Uint8Array(await req.arrayBuffer());
    if (bytes.length === 0) throw new HttpError(400, "No se recibió ninguna imagen");
    if (bytes.length > ITEM_IMAGE_MAX_BYTES) throw new HttpError(413, "La imagen pesa demasiado (máximo 700 KB)");
    const info = imageInfo(bytes);
    if (!info) throw new HttpError(415, "Usa una imagen PNG, JPG o WebP");
    if (!info.w || !info.h || info.w > ITEM_IMAGE_MAX_PX || info.h > ITEM_IMAGE_MAX_PX) throw new HttpError(400, `La imagen no puede pasar de ${ITEM_IMAGE_MAX_PX} píxeles de lado`);
    db.query("UPDATE group_items SET mime = ?, image = ?, ver = ver + 1 WHERE id = ?").run(info.mime, bytes, item.id);
    broadcast(g.id, { t: "group", event: "items", group: g.id });
    return json({ items: itemRows(g.id) });
  });

  route("DELETE", "/api/groups/:id/items/:iid/image", true, ({ params, me }) => {
    const g = mustBeMember(params[0], me);
    mustHaveBoard(g);
    if (!hasPerm(g, me.id, "catalog")) throw new HttpError(403, "No tienes permiso para publicar en el tablón de este grupo");
    db.query("UPDATE group_items SET mime = NULL, image = NULL, ver = ver + 1 WHERE id = ? AND group_id = ?").run(Number(params[1]), g.id);
    broadcast(g.id, { t: "group", event: "items", group: g.id });
    return json({ items: itemRows(g.id) });
  });

  route("GET", "/api/groups/:id/items/:iid/image", true, ({ params, me }) => {
    const g = mustBeMember(params[0], me);
    const row = db.query("SELECT mime, image FROM group_items WHERE id = ? AND group_id = ?").get(Number(params[1]), g.id) as Row | null;
    if (!row || !row.mime) throw new HttpError(404, "No existe");
    return new Response(row.image as Uint8Array, { headers: { "Content-Type": row.mime as string, "Cache-Control": "private, max-age=86400" } });
  });

  // ---------- mejoras de la comunidad (impulsos de personas con Premium; solo estilo) ----------
  route("POST", "/api/groups/:id/boost", true, ({ params, me }) => {
    const g = mustBeMember(params[0], me);
    if (!isPremium(userById(me.id))) throw new HttpError(403, "Para mejorar una comunidad necesitas Premium");
    if (db.query("SELECT 1 FROM group_boosts WHERE group_id = ? AND user_id = ?").get(g.id, me.id)) throw new HttpError(409, "Ya mejoraste esta comunidad");
    if (myBoostsUsed(me.id) >= BOOSTS_PER_USER) throw new HttpError(400, `Puedes mejorar hasta ${BOOSTS_PER_USER} comunidades a la vez`);
    const before = boostInfo(g, me).tier;
    db.query("INSERT INTO group_boosts (group_id, user_id, created_at) VALUES (?, ?, ?)").run(g.id, me.id, Date.now());
    const after = boostInfo(g, me);
    const m = addSystem(g.id, me.id, "boost", String(after.tier));
    broadcast(g.id, { t: "group", event: "boost", group: g.id, who: { username: me.username, name: me.name }, tier: after.tier, tierUp: after.tier > before, message: m }, me.id);
    return json({ group: groupView(groupById(g.id)!, me), tierUp: after.tier > before }, 201);
  });

  route("DELETE", "/api/groups/:id/boost", true, ({ params, me }) => {
    const g = mustBeMember(params[0], me);
    db.query("DELETE FROM group_boosts WHERE group_id = ? AND user_id = ?").run(g.id, me.id);
    return json({ group: groupView(groupById(g.id)!, me) });
  });

  // ---------- denunciar un grupo ----------
  const reportLimit = c.makeLimiter(10, 3_600_000);
  route("POST", "/api/groups/:id/report", true, async ({ req, params, me }) => {
    const g = mustBeMember(params[0], me);
    if (!reportLimit(String(me.id))) throw new HttpError(429, "Has hecho muchas denuncias seguidas, espera un poco");
    const b = await body(req);
    const reason = text(b.reason, 300);
    if (reason.length < 3) throw new HttpError(400, "Cuéntanos qué pasa");
    const detail = text(b.detail, 300);
    // 21-dic: se guarda cómo era el grupo en ESTE momento (nombre + descripción) como prueba — si
    // el grupo cambia de nombre o se borra antes de que alguien lo revise, quien administra sigue
    // viendo qué fue exactamente lo denunciado, no un grupo ya distinto.
    const snapshot = JSON.stringify({ name: g.name, description: g.description || "" });
    db.query("INSERT INTO group_reports (group_id, reporter_id, reason, created_at, detail, content_snapshot) VALUES (?, ?, ?, ?, ?, ?)").run(g.id, me.id, reason, Date.now(), detail, snapshot);
    return json({ ok: true }, 201);
  });

  // ---------- logros en el perfil (solo si la persona los muestra) ----------
  route("GET", "/api/users/:username/achievements", true, ({ params, me }) => {
    const u = userByName(decodeURIComponent(params[0]));
    if (!u || c.blockedEither(u.id, me.id)) throw new HttpError(404, "No encontramos a esa persona");
    const self = u.id === me.id;
    if (!self && (u.show_achievements !== 1 || publicUser(u, me).limited)) return json({ hidden: true, groups: [], totals: { awards: 0, groups: 0 } });
    // Por privacidad, solo se ven los logros de grupos que las dos personas comparten.
    const groups = (db.query("SELECT g.* FROM groups g JOIN group_members gm ON gm.group_id = g.id WHERE gm.user_id = ? ORDER BY gm.joined_at").all(u.id) as Row[])
      .filter((g) => self || isMember(g.id, me.id))
      .map((g) => {
        const { per } = activity(g.id);
        const row = db.query("SELECT joined_at, role FROM group_members WHERE group_id = ? AND user_id = ?").get(g.id, u.id) as Row;
        const rank = memberIds(g.id).indexOf(u.id);
        const xp = per.get(u.id) ?? 0;
        const awards = (db.query("SELECT b.id, b.name, b.emoji, b.color FROM group_awards a JOIN group_badges b ON b.id = a.badge_id WHERE a.group_id = ? AND a.user_id = ? ORDER BY a.created_at").all(g.id, u.id) as Row[]);
        return { group: { id: g.id, name: g.name, icon: g.icon, color: g.color, verified: isVerified(g) }, role: g.owner_id === u.id ? "owner" : row.role === "admin" ? "admin" : "member", badges: badgesFor(g, u.id, xp, row.joined_at, rank), awards };
      });
    const awards = groups.reduce((t, x) => t + x.awards.length, 0);
    return json({ hidden: false, groups, totals: { awards, groups: groups.length } });
  });

  // ---------- fondo del chat del grupo (server/backgrounds.ts) ----------
  const bgKey = (gid: number) => `g${gid}`;
  route("GET", "/api/groups/:id/background", true, ({ params, me }) => {
    const g = mustBeMember(params[0], me);
    return json({ background: c.bg.getView("group", bgKey(g.id)), canSet: hasPerm(g, me.id, "fx") });
  });
  route("PUT", "/api/groups/:id/background", true, async ({ req, params, me }) => {
    const g = mustBeMember(params[0], me);
    if (!hasPerm(g, me.id, "fx")) throw new HttpError(403, "No tienes permiso para cambiar el fondo del grupo");
    if (!c.bg.setLimit(String(me.id))) throw new HttpError(429, "Has cambiado el fondo muchas veces, espera un poco");
    const b = await body(req);
    const id = c.bg.validatePreset(b.preset, premiumTier(me));
    c.bg.setPreset("group", bgKey(g.id), id, me.id);
    broadcast(g.id, { t: "group", event: "bg", group: g.id });
    return json({ background: c.bg.getView("group", bgKey(g.id)) });
  });
  route("POST", "/api/groups/:id/background/upload", true, async ({ req, url, params, me }) => {
    const g = mustBeMember(params[0], me);
    if (!hasPerm(g, me.id, "fx")) throw new HttpError(403, "No tienes permiso para cambiar el fondo del grupo");
    if (!c.bg.setLimit(String(me.id))) throw new HttpError(429, "Has cambiado el fondo muchas veces, espera un poco");
    const up = await c.bg.readUpload(req, url.searchParams.get("kind"));
    const skey = bgKey(g.id);
    if (up.isVideo) c.bg.setVideo("group", skey, up.mime, up.ext, up.bytes, me.id);
    else c.bg.setImage("group", skey, up.mime, up.bytes, me.id);
    broadcast(g.id, { t: "group", event: "bg", group: g.id });
    return json({ background: c.bg.getView("group", skey) }, 201);
  });
  route("DELETE", "/api/groups/:id/background", true, ({ params, me }) => {
    const g = mustBeMember(params[0], me);
    if (!hasPerm(g, me.id, "fx")) throw new HttpError(403, "No tienes permiso para cambiar el fondo del grupo");
    c.bg.clear("group", bgKey(g.id));
    broadcast(g.id, { t: "group", event: "bg", group: g.id });
    return json({ ok: true });
  });
  route("GET", "/api/bg/group/:skey/media", true, ({ req, params, me }) => {
    const skey = decodeURIComponent(params[0]);
    const gid = Number(skey.replace(/^g/, ""));
    mustBeMember(String(gid), me);
    return c.bg.mediaResponse(req, "group", skey);
  });
  /** Denunciar un mensaje de un canal (23-dic): el chat 1 a 1 ya podía denunciar un mensaje concreto
   *  (no solo a la persona en general); en los grupos solo se podía denunciar el fondo o el grupo
   *  entero — nunca un mensaje suelto de alguien dentro de él. Mismo "reports" de siempre. */
  route("POST", "/api/groups/:id/messages/:mid/report", true, async ({ req, params, me }) => {
    const g = mustBeMember(params[0], me);
    const m = db.query("SELECT * FROM group_messages WHERE id = ? AND group_id = ?").get(Number(params[1]) || 0, g.id) as Row | null;
    if (!m || m.kind !== "text") throw new HttpError(404, "Ese mensaje ya no está disponible");
    if (m.sender === me.id) throw new HttpError(400, "No puedes denunciarte a ti mismo");
    if (!reportLimit(String(me.id))) throw new HttpError(429, "Has hecho muchas denuncias seguidas, espera un poco");
    const b = await body(req);
    if (!c.reportReasons.includes(b.reason)) throw new HttpError(400, "Elige un motivo");
    db
      .query(
        "INSERT INTO reports (reporter_id, target_id, message_id, message_body, reason, detail, created_at, target_kind, content_id, content_group_id) VALUES (?, ?, ?, ?, ?, ?, ?, 'message', ?, ?)",
      )
      .run(me.id, m.sender, m.id, `[Grupo "${g.name}"] ${m.body}`, b.reason, text(b.detail, 300), Date.now(), m.id, g.id);
    return json({ ok: true }, 201);
  });

  route("POST", "/api/groups/:id/background/report", true, async ({ req, params, me }) => {
    const g = mustBeMember(params[0], me);
    const setBy = c.bg.who("group", bgKey(g.id));
    if (!setBy) throw new HttpError(404, "No hay fondo que denunciar");
    if (!reportLimit(String(me.id))) throw new HttpError(429, "Has hecho muchas denuncias seguidas, espera un poco");
    const b = await body(req);
    if (!c.reportReasons.includes(b.reason)) throw new HttpError(400, "Elige un motivo");
    db.query("INSERT INTO reports (reporter_id, target_id, message_body, reason, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)").run(me.id, setBy, `Fondo del grupo "${g.name}"`, b.reason, text(b.detail, 300), Date.now());
    return json({ ok: true });
  });

  /** 23-dic: indicador de "escribiendo…" para canales de grupo — el chat 1 a 1 ya lo tenía, los
   *  grupos nunca lo tuvieron. Reutiliza el mismo `broadcast` de siempre; no hace falta guardar nada,
   *  es un aviso del instante, igual que en el chat 1 a 1. */
  function broadcastTyping(gid: number, channelId: number, me: Row) {
    if (!isMember(gid, me.id)) return;
    broadcast(gid, { t: "group", event: "typing", group: gid, channel: channelId, username: me.username, name: me.name }, me.id, me.id);
  }

  /** Para el barrido de mensajes programados (ver scheduledMessagesSweep en server/app.ts): si para
   *  cuando toca enviarlo la persona ya no es miembro del grupo, o el canal ya no existe (lo borró
   *  alguien entre medias), se descarta sin más — igual que un bloqueo posterior descarta uno de
   *  chat 1 a 1 ya "congelado". */
  function sendScheduledGroupMessage(groupId: number, channelId: number, senderId: number, msgBody: string) {
    const g = groupById(groupId);
    const me = userById(senderId);
    if (!g || !me || !isMember(groupId, senderId)) return;
    const ch = channelOf(groupId, channelId);
    if (!ch || ch.kind === "forum") return;
    postChannelMessage(g, me, channelId, msgBody);
  }

  return { leaveAllVoiceEverywhere, isMember, broadcastTyping, sendScheduledGroupMessage, sweepExpired, sweepEvents: events.sweep };
}
