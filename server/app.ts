// Servidor de la app: cuentas, perfil básico y chat 1 a 1 en tiempo real.
// Sin dependencias externas: solo Bun (servidor, SQLite, WebSocket y hash de contraseñas).
import { KIND_OF, PUSH_TEXT, changeOff, offList, type NoticeKind } from "./notices";
import { Database } from "bun:sqlite";
import { mkdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, extname, join, resolve, sep } from "node:path";
import { createExtrasSchema, profileDecor, registerExtras } from "./extras";
import { createAccountSchema, heldByOther, linksOf, parseLinks, registerAccount } from "./account";
import { deviceName, registerSecurity, securitySchema } from "./security";
import { createHiddenWords } from "./hidden-words";
import { createQuiet } from "./quiet";
import { registerLinkPreview, type LinkFetch } from "./link-preview";
import { FILE_RE, ONCE_RE, searchable, searchHit, IMG_RE, createChatMedia, createChatMediaSchema, PLACE_RE } from "./chat-media";
import { createGroupsSchema, registerGroups } from "./groups";
import { EVENT_RE } from "./group-events";
import { awardStep, registerAwards } from "./awards";
import { createInvites } from "./invites";
import { registerChatLists } from "./chat-lists";
import { registerReminders, type Ref } from "./reminders";
import { CALL_RE, registerCalls } from "./calls";
import { createPremiumSchema, isPremium, ownsItem, premiumTier, registerPremium } from "./premium";
import { PROMO_DAY_MS, PROMO_PLANS, isPromoted, promoDays } from "./promotion";
import { createStoriesSchema, registerStories } from "./stories";
import { createAnonSchema, registerAnon } from "./anon";
import { neverReuseIds } from "./ids";
import { createPostsSchema, registerPosts, SHARE_RE } from "./posts";
import { ACCOUNT_TYPES, CHAT_BG_PRESETS, COVERS, CUSTOM_KEY_MAX, CUSTOM_PURPOSE_MAX, CUSTOM_STICKER_RE, CUSTOM_VALUE_MAX, FRAMES, PURPOSES, PURPOSE_IDS, STICKER_RE, STICKERS, THEME_COVERS, THEME_EFFECTS, THEME_IDS, THEMES, TIER_NAMES, byId, byPurpose, sortByTheme } from "./catalog";
import { BG_IMAGE_MAX_BYTES, BG_VIDEO_MAX_BYTES, createBackgroundsSchema, registerBackgrounds } from "./backgrounds";
import { registerPush } from "./push";
import { muteUntil } from "./mute";
import { TIMERS } from "./timers";
import { createAccounts } from "./accounts";
import { foldSql, foldText } from "./fold";

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export const USERNAME_RE = /^[a-z0-9._]{3,20}$/;
const HEX_RE = /^#[0-9a-fA-F]{6}$/;
export const COVER_STYLES = COVERS.map((c) => c.id);
export const PROFILE_VISIBILITY = ["everyone", "contacts"];
/** "everyone": cualquiera te escribe directo (el de siempre). "requests": quien no sigues te manda
 *  una solicitud de mensaje en vez de un chat normal, hasta que la aceptas. "follows_only": quien no
 *  sigues no puede escribirte en absoluto, ni como solicitud. */
export const TAG_POLICIES = ["everyone", "following", "nobody"];
export const MESSAGE_POLICIES = ["everyone", "requests", "follows_only"];
const DAY = 86_400_000;
/** Cuántos días lleváis hablando decide el color del vínculo y de la mascota. */
const TIER_DAYS = [0, 7, 30, 90, 180, 365];
/** Insignia automática de alcance: nivel 1/2/3 según el número de seguidores, sin intervención
 *  de administración (al contrario que official/verified/notable, que siguen siendo manuales).
 *  Mismo patrón ya usado para las mejoras de comunidad (BOOST_TIERS en groups.ts). Pedido el
 *  24-dic para dar más motivo a conseguir seguidores; con la app recién lanzada, cualquier umbral
 *  sería arbitrario — se eligen números redondos y alcanzables, fáciles de explicar. */
export const REACH_TIERS = [100, 1_000, 10_000];
/** Ropa de la mascota. Se desbloquea con el nivel del vínculo o con la mejor racha (nunca con dinero). */
type Need = { level?: number; streak?: number };
type Slot = "hat" | "face" | "neck" | "back" | "held";
const PET_ITEMS: Record<Slot, { id: string; label: string; need: Need }[]> = {
  hat: [
    { id: "none", label: "Sin sombrero", need: {} },
    { id: "beanie", label: "Gorro", need: { level: 1 } },
    { id: "leaf", label: "Hoja", need: { level: 2 } },
    { id: "cap", label: "Gorra", need: { level: 2 } },
    { id: "party", label: "Fiesta", need: { level: 3 } },
    { id: "flower", label: "Flor", need: { level: 3 } },
    { id: "headphones", label: "Auriculares", need: { level: 4 } },
    { id: "crown", label: "Corona", need: { level: 5 } },
    { id: "wizard", label: "Mago", need: { level: 6 } },
    { id: "halo", label: "Aureola", need: { streak: 30 } },
  ],
  face: [
    { id: "none", label: "Sin nada", need: {} },
    { id: "glasses", label: "Gafas", need: { level: 1 } },
    { id: "freckles", label: "Pecas", need: { level: 2 } },
    { id: "shades", label: "Gafas de sol", need: { level: 3 } },
    { id: "mustache", label: "Bigote", need: { level: 4 } },
    { id: "hearts", label: "Ojos de corazón", need: { level: 6 } },
    { id: "blush", label: "Mejillas", need: { streak: 7 } },
  ],
  neck: [
    { id: "none", label: "Sin nada", need: {} },
    { id: "scarf", label: "Bufanda", need: { level: 2 } },
    { id: "tie", label: "Corbata", need: { level: 3 } },
    { id: "bandana", label: "Pañuelo", need: { level: 3 } },
    { id: "bow", label: "Lazo", need: { level: 4 } },
    { id: "pearls", label: "Perlas", need: { level: 5 } },
    { id: "medal", label: "Medalla", need: { streak: 14 } },
  ],
  back: [
    { id: "none", label: "Nada", need: {} },
    { id: "backpack", label: "Mochila", need: { level: 2 } },
    { id: "cape", label: "Capa", need: { level: 3 } },
    { id: "wings", label: "Alas", need: { level: 5 } },
  ],
  held: [
    { id: "none", label: "Nada", need: {} },
    { id: "flower", label: "Flor", need: { level: 1 } },
    { id: "balloon", label: "Globo", need: { level: 2 } },
    { id: "icecream", label: "Helado", need: { level: 2 } },
    { id: "wand", label: "Varita", need: { level: 4 } },
    { id: "trophy", label: "Trofeo", need: { streak: 60 } },
  ],
};
const REPORT_REASONS = ["spam", "acoso", "contenido", "derechos_autor", "suplantacion", "menor", "otro"];
const PET_SLOTS: Slot[] = ["hat", "face", "neck", "back", "held"];
/** Acciones que la mascota hace y que la otra persona ve al instante. */
const PET_ACTIONS: { id: string; label: string; need: Need }[] = [
  { id: "wave", label: "Saludar", need: {} },
  { id: "jump", label: "Saltar", need: { level: 1 } },
  { id: "dance", label: "Bailar", need: { level: 2 } },
  { id: "spin", label: "Girar", need: { level: 3 } },
  { id: "heart", label: "Corazones", need: { level: 4 } },
  { id: "sparkle", label: "Destellos", need: { streak: 7 } },
];
/** Máximo de mensajes por día y por conversación que dan experiencia (para que no se pueda inflar). */
const DAILY_XP_CAP = 20;
const PERSON_SCALE = 10;
const LINK_SCALE = 20;
const SESSION_DAYS = 30;
/** Foto de perfil: tamaño máximo en bytes y en píxeles (el navegador la reduce antes de subirla). */
const AVATAR_MAX_BYTES = 512 * 1024;
const AVATAR_MAX_PX = 1024;
const AVATAR_SMALL_MAX_BYTES = 96 * 1024; // la versión de 256 px pesa unos 20-30 KB
const JSON_MAX_BYTES = 64 * 1024;

/** Reconoce PNG, JPEG y WebP por sus primeros bytes (no por lo que diga el nombre o la cabecera) y lee sus dimensiones. */
export function imageInfo(b: Uint8Array): { mime: string; w: number; h: number } | null {
  const u16 = (i: number) => (b[i] << 8) | b[i + 1];
  const u32 = (i: number) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
  const le16 = (i: number) => b[i] | (b[i + 1] << 8);
  const le24 = (i: number) => b[i] | (b[i + 1] << 8) | (b[i + 2] << 16);
  if (b.length > 24 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) {
    return { mime: "image/png", w: u32(16), h: u32(20) };
  }
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) return null;
      const m = b[i + 1];
      if (m === 0xff) { i += 1; continue; }
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { mime: "image/jpeg", h: u16(i + 5), w: u16(i + 7) };
      i += 2 + u16(i + 2);
    }
    return null;
  }
  const tag = (i: number, t: string) => b.length > i + 3 && String.fromCharCode(b[i], b[i + 1], b[i + 2], b[i + 3]) === t;
  if (b.length > 30 && tag(0, "RIFF") && tag(8, "WEBP")) {
    if (tag(12, "VP8 ")) return { mime: "image/webp", w: le16(26) & 0x3fff, h: le16(28) & 0x3fff };
    if (tag(12, "VP8L")) {
      const v = (b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24)) >>> 0;
      return { mime: "image/webp", w: (v & 0x3fff) + 1, h: ((v >>> 14) & 0x3fff) + 1 };
    }
    if (tag(12, "VP8X")) return { mime: "image/webp", w: le24(24) + 1, h: le24(27) + 1 };
  }
  return null;
}

type Row = Record<string, any>;
type WSData = { userId: number };

export interface AppOptions {
  dbPath: string;
  webDir: string;
  port?: number;
  /** Dirección donde escucha (0.0.0.0 permite entrar desde otros dispositivos de la red). */
  hostname?: string;
  /** Intentos de registro o acceso por minuto y por conexión (por defecto 12). */
  authAttemptsPerMinute?: number;
  /** Premium en modo prueba (sin cobro real). Por defecto activado hasta conectar Google Play Billing. */
  premiumTestMode?: boolean;
  /** Personas a partir de las cuales un grupo es verificado (50 por defecto). */
  groupVerifyAt?: number;
  /** Carpeta de la biblioteca de música libre (catalogo.json + audios). */
  /** Carpeta donde se guardan los vídeos de las publicaciones (por defecto, junto a la base de datos). */
  mediaDir?: string;
  /** Para pruebas: sustituye a fetch al consultar plataformas de música. */
  fetchImpl?: typeof fetch;
  /** Solo en pruebas: cómo se descargan las páginas de las vistas previas de enlaces. */
  linkFetch?: LinkFetch;
}

function text(v: unknown, max: number): string {
  if (typeof v !== "string") return "";
  // quita caracteres de control salvo salto de línea y tabulación
  return v.normalize("NFC").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim().slice(0, max);
}

export function openDb(path: string): Database {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path, { create: true });
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA synchronous = NORMAL; PRAGMA temp_store = MEMORY; PRAGMA cache_size = -20000;"); // NORMAL con WAL: menos esperas en cada escritura; lo último puede perderse solo si se corta la luz
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      name TEXT NOT NULL,
      pass TEXT NOT NULL,
      bio TEXT NOT NULL DEFAULT '',
      frame TEXT NOT NULL DEFAULT 'ring',
      cover_style TEXT NOT NULL DEFAULT 'aurora',
      cover_color TEXT NOT NULL DEFAULT '#9AA3C4',
      created_at INTEGER NOT NULL,
      last_seen INTEGER,
      show_online INTEGER NOT NULL DEFAULT 1,
      read_receipts INTEGER NOT NULL DEFAULT 1,
      profile_visibility TEXT NOT NULL DEFAULT 'everyone',
      ghost INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS profile_visits (
      profile_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      visitor_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      last_at INTEGER NOT NULL,
      count INTEGER NOT NULL DEFAULT 1,
      PRIMARY KEY (profile_id, visitor_id)
    );
    CREATE TABLE IF NOT EXISTS pair_pets (
      a INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      b INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL DEFAULT 'Pipo',
      hat TEXT NOT NULL DEFAULT 'none',
      face TEXT NOT NULL DEFAULT 'none',
      neck TEXT NOT NULL DEFAULT 'none',
      back TEXT NOT NULL DEFAULT 'none',
      held TEXT NOT NULL DEFAULT 'none',
      PRIMARY KEY (a, b)
    );
    CREATE TABLE IF NOT EXISTS blocks (
      blocker_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      blocked_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (blocker_id, blocked_id)
    );
    CREATE TABLE IF NOT EXISTS reports (
      id INTEGER PRIMARY KEY,
      reporter_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      target_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      message_id INTEGER,
      message_body TEXT,
      reason TEXT NOT NULL,
      detail TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'open',
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS avatars (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      mime TEXT NOT NULL,
      data BLOB NOT NULL,
      ver INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS cover_images (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      mime TEXT NOT NULL,
      data BLOB NOT NULL,
      ver INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS frame_images (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      mime TEXT NOT NULL,
      data BLOB NOT NULL,
      ver INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS client_errors (
      id INTEGER PRIMARY KEY,
      message TEXT NOT NULL,
      detail TEXT NOT NULL DEFAULT '',
      route TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS notices (
      id INTEGER PRIMARY KEY,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      link TEXT NOT NULL DEFAULT '',
      pinned INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );
    -- Fase 0 de la auditoría de escalabilidad (14-dic): antes de tocar nada del núcleo, medir qué
    -- rutas fallan y cuáles van lentas de verdad, en vez de adivinar. Se consulta con
    -- "bun server/metrics.ts" (igual que "bun server/errores.ts" ya hacía con los errores del navegador).
    CREATE TABLE IF NOT EXISTS server_errors (
      id INTEGER PRIMARY KEY,
      message TEXT NOT NULL,
      route TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS slow_requests (
      id INTEGER PRIMARY KEY,
      route TEXT NOT NULL,
      method TEXT NOT NULL,
      ms INTEGER NOT NULL,
      status INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_reports_target ON reports (target_id, status);
    CREATE INDEX IF NOT EXISTS idx_visits_profile ON profile_visits (profile_id, last_at);
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY,
      a INTEGER NOT NULL,
      b INTEGER NOT NULL,
      sender INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      body TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      delivered_at INTEGER,
      read_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_messages_pair ON messages (a, b, id);
    CREATE INDEX IF NOT EXISTS idx_messages_b ON messages (b, id); -- la lista de chats mira también «b = yo» (el OR de a/b)
    CREATE INDEX IF NOT EXISTS idx_messages_unread ON messages (sender, read_at);
    -- Fijar un mensaje del chat 1 a 1 (23-dic): el grupo ya podía fijar un mensaje de un canal
    -- (ver group_pins en server/groups.ts) desde hace tiempo, pero el chat 1 a 1 nunca tuvo esto.
    -- Cualquiera de las dos personas de la conversación puede fijar o quitar (no hay roles en un chat
    -- 1 a 1, a diferencia de un grupo).
    CREATE TABLE IF NOT EXISTS message_pins (
      message_id INTEGER PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
      a INTEGER NOT NULL,
      b INTEGER NOT NULL,
      pinned_by INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_message_pins ON message_pins (a, b, created_at);
    -- Reacciones a mensajes del chat 1 a 1 (como WhatsApp): una por persona y mensaje; tocar otra la cambia.
    CREATE TABLE IF NOT EXISTS message_reactions (
      message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      emoji TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (message_id, user_id)
    );
    -- Borrar "para mí" (26-dic): el mensaje sigue existiendo para la otra persona; solo se oculta
    -- para quien lo borró. Borrar "para todos" no usa esta tabla (ver deleted_at en messages).
    CREATE TABLE IF NOT EXISTS message_hides (
      message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      PRIMARY KEY (message_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS idx_message_hides_user ON message_hides (user_id, message_id); -- casi todas las consultas filtran por user_id
    -- Mensajes destacados (26-dic): cada persona guarda los suyos; solo texto normal, y se ven solo en su lado.
    CREATE TABLE IF NOT EXISTS message_stars (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, message_id)
    );
    -- Silenciar una conversación (26-dic): solo quita el aviso push de esa persona para quien la silencia.
    CREATE TABLE IF NOT EXISTS chat_mutes (
      owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      other_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      until INTEGER, -- hasta cuándo; vacío = siempre
      PRIMARY KEY (owner_id, other_id)
    );
    -- Mensajes temporales: cuánto duran los nuevos de un chat (segundos). Sin fila, no vencen.
    CREATE TABLE IF NOT EXISTS chat_timers (
      a INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      b INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      seconds INTEGER NOT NULL,
      PRIMARY KEY (a, b)
    );
    -- Fijar, archivar y marcar como no leído (26-dic): preferencias de cada persona sobre SU lista de
    -- chats 1 a 1. La otra persona no se entera de nada. Sin fila = chat normal.
    CREATE TABLE IF NOT EXISTS chat_prefs (
      owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      other_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      pinned_at INTEGER,
      archived INTEGER NOT NULL DEFAULT 0,
      marked_unread INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (owner_id, other_id)
    );
    -- Mensajes programados (22-dic): se guardan aparte de "messages" hasta que les toca enviarse de
    -- verdad — solo quien los programó los ve mientras están pendientes (la otra persona no se entera
    -- de nada hasta que de verdad llega la hora). Un barrido periódico (ver scheduledMessagesSweep) los
    -- convierte en un mensaje real llamando a sendDirectMessage, exactamente igual que si se mandaran a mano.
    CREATE TABLE IF NOT EXISTS scheduled_messages (
      id INTEGER PRIMARY KEY,
      a INTEGER NOT NULL,
      b INTEGER NOT NULL,
      sender INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      body TEXT NOT NULL,
      reply_to INTEGER,
      send_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_scheduled_messages_due ON scheduled_messages (send_at);
    -- 23-dic: mensajes programados también en un canal de grupo (ya existían solo en el chat 1 a 1).
    -- Misma tabla, nunca una paralela: para un mensaje de grupo, a/b quedan a 0 (sentinela, igual
    -- que ya se hizo con las notas de voz de grupo) y group_id/channel_id identifican el destino.
    CREATE TABLE IF NOT EXISTS voice_notes (
      id INTEGER PRIMARY KEY,
      token TEXT NOT NULL UNIQUE,
      a INTEGER NOT NULL,
      b INTEGER NOT NULL,
      sender INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      mime TEXT NOT NULL,
      data BLOB NOT NULL,
      duration_ms INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS dm_calls (
      id INTEGER PRIMARY KEY,
      a INTEGER NOT NULL,
      b INTEGER NOT NULL,
      caller INTEGER NOT NULL,
      video INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      ended_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_dm_calls_pair ON dm_calls (a, b, status);
    -- 23-dic: "reto rápido" — 3 en raya jugable DENTRO de un chat 1 a 1, sin salir de la app. Quien
    -- reta siempre empieza con "X". El tablero vive en una fila propia (no en "messages": una partida
    -- cambia muchas veces y no tiene sentido guardar un mensaje nuevo por cada jugada) — el chat solo
    -- lleva un mensaje ":ttt:id:" que apunta a esta fila, igual que ":story:id:" apunta a una historia.
    CREATE TABLE IF NOT EXISTS chat_games (
      id INTEGER PRIMARY KEY,
      a INTEGER NOT NULL,
      b INTEGER NOT NULL,
      starter INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      board TEXT NOT NULL DEFAULT '---------',
      turn INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'playing',
      winner INTEGER,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_chat_games_pair ON chat_games (a, b);
    -- Actividad que de verdad importa (dic-2026): quién te siguió, quién comentó tu publicación y
    -- quién te mencionó — no reacciones, que son más ruido que señal (ver aprendizajes-y-errores).
    -- Esto es lo que queda guardado para verse después en "Actividad"; el aviso al momento (toast en
    -- vivo, mientras la persona está dentro de la app) ya existe por separado vía WebSocket.
    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      type TEXT NOT NULL,
      actor_id INTEGER NOT NULL,
      post_id INTEGER,
      comment_id INTEGER,
      note_text TEXT,
      created_at INTEGER NOT NULL,
      read_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications (user_id, id DESC);
  `);
  // "Actividad" (15-dic): ahora también reacciones (agrupadas, no una fila por cada "me gusta"),
  // menciones/reacciones en historias y actividad de grupos (rol asignado, te mencionan en un canal).
  const notifCols = (db.query("PRAGMA table_info(notifications)").all() as Row[]).map((c) => c.name);
  if (!notifCols.includes("group_count")) db.exec("ALTER TABLE notifications ADD COLUMN group_count INTEGER NOT NULL DEFAULT 1");
  // 23-dic: "reto del día" quitado (feedback directo: "mala idea", "molesta", "tiene que ser util") —
  // se borra también la tabla, sin dejar nada muerto colgando.
  db.exec("DROP TABLE IF EXISTS daily_results");
  // 23-dic: notas de voz también en canales de texto de un grupo, no solo en el chat 1 a 1 — misma
  // tabla `voice_notes`, con `group_id`/`channel_id` nulos para una nota 1 a 1 (ya existente, `a`/`b`
  // identifican el par) y `a`/`b` a 0 (sentinela, nunca un id real) para una nota de grupo.
  const voiceCols = (db.query("PRAGMA table_info(voice_notes)").all() as Row[]).map((c) => c.name);
  if (!voiceCols.includes("group_id")) db.exec("ALTER TABLE voice_notes ADD COLUMN group_id INTEGER");
  if (!voiceCols.includes("channel_id")) db.exec("ALTER TABLE voice_notes ADD COLUMN channel_id INTEGER");
  // 23-dic: mismo mecanismo para mensajes programados en un canal de grupo (ver nota arriba, junto a
  // la creación de scheduled_messages) — misma tabla que el chat 1 a 1, columnas nuevas nulas.
  const schedCols = (db.query("PRAGMA table_info(scheduled_messages)").all() as Row[]).map((c) => c.name);
  if (!schedCols.includes("group_id")) db.exec("ALTER TABLE scheduled_messages ADD COLUMN group_id INTEGER");
  if (!schedCols.includes("channel_id")) db.exec("ALTER TABLE scheduled_messages ADD COLUMN channel_id INTEGER");
  createGroupsSchema(db);
  createPremiumSchema(db);
  createStoriesSchema(db);
  neverReuseIds(db, "stories");
  createAnonSchema(db);
  createPostsSchema(db);
  neverReuseIds(db, "posts");
  createExtrasSchema(db);
  createAccountSchema(db);
  createChatMediaSchema(db);
  createBackgroundsSchema(db);
  // Bases creadas antes de existir los ajustes de privacidad.
  const cols = (db.query("PRAGMA table_info(users)").all() as Row[]).map((c) => c.name);
  if (!cols.includes("show_online")) db.exec("ALTER TABLE users ADD COLUMN show_online INTEGER NOT NULL DEFAULT 1");
  if (!cols.includes("read_receipts")) db.exec("ALTER TABLE users ADD COLUMN read_receipts INTEGER NOT NULL DEFAULT 1");
  const petCols = (db.query("PRAGMA table_info(pair_pets)").all() as Row[]).map((c) => c.name);
  if (!petCols.includes("back")) db.exec("ALTER TABLE pair_pets ADD COLUMN back TEXT NOT NULL DEFAULT 'none'");
  if (!petCols.includes("held")) db.exec("ALTER TABLE pair_pets ADD COLUMN held TEXT NOT NULL DEFAULT 'none'");
  if (!cols.includes("notices_off")) db.exec("ALTER TABLE users ADD COLUMN notices_off TEXT NOT NULL DEFAULT ''");
  securitySchema(db);
  if (!cols.includes("ghost")) db.exec("ALTER TABLE users ADD COLUMN ghost INTEGER NOT NULL DEFAULT 0");
  if (!cols.includes("profile_visibility")) db.exec("ALTER TABLE users ADD COLUMN profile_visibility TEXT NOT NULL DEFAULT 'everyone'");
  if (!cols.includes("terms_accepted_at")) db.exec("ALTER TABLE users ADD COLUMN terms_accepted_at INTEGER NOT NULL DEFAULT 0");
  if (!cols.includes("vitrina_pins")) db.exec("ALTER TABLE users ADD COLUMN vitrina_pins TEXT NOT NULL DEFAULT '[]'");
  if (!cols.includes("is_admin")) db.exec("ALTER TABLE users ADD COLUMN is_admin INTEGER NOT NULL DEFAULT 0");
  if (!cols.includes("birth_date")) db.exec("ALTER TABLE users ADD COLUMN birth_date TEXT NOT NULL DEFAULT ''");
  if (!cols.includes("is_official")) db.exec("ALTER TABLE users ADD COLUMN is_official INTEGER NOT NULL DEFAULT 0");
  if (!cols.includes("theme_tag")) db.exec("ALTER TABLE users ADD COLUMN theme_tag TEXT NOT NULL DEFAULT ''");
  if (!cols.includes("purpose")) db.exec("ALTER TABLE users ADD COLUMN purpose TEXT NOT NULL DEFAULT ''");
  if (!cols.includes("purpose_data")) db.exec("ALTER TABLE users ADD COLUMN purpose_data TEXT NOT NULL DEFAULT '{}'");
  if (!cols.includes("is_verified")) db.exec("ALTER TABLE users ADD COLUMN is_verified INTEGER NOT NULL DEFAULT 0");
  if (!cols.includes("is_notable")) db.exec("ALTER TABLE users ADD COLUMN is_notable INTEGER NOT NULL DEFAULT 0");
  // 24-dic, pedido directo tras construir la insignia de alcance automática: "ay que saber a quien
  // se les dan, no a cualquiera" — la insignia sigue siendo automática por seguidores para todo el
  // mundo, pero la administración puede impedirla a una cuenta en concreto (spam, seguidores
  // comprados, etc.), igual que ya puede dar/quitar los otros 3 sellos a mano.
  if (!cols.includes("reach_blocked")) db.exec("ALTER TABLE users ADD COLUMN reach_blocked INTEGER NOT NULL DEFAULT 0");
  if (!cols.includes("account_type")) db.exec("ALTER TABLE users ADD COLUMN account_type TEXT NOT NULL DEFAULT 'personal'");
  if (!cols.includes("promoted_until")) db.exec("ALTER TABLE users ADD COLUMN promoted_until INTEGER");
  // 21-dic, a pedido directo ("el sistema de administración tiene que estar más avanzado"): hasta
  // ahora quien administraba solo podía marcar una denuncia como resuelta/descartada, sin ninguna
  // consecuencia real para la cuenta denunciada. Con esto, además de borrar el contenido denunciado,
  // puede suspender la cuenta (bloquea el inicio de sesión y toda acción autenticada, ver más abajo).
  if (!cols.includes("suspended")) db.exec("ALTER TABLE users ADD COLUMN suspended INTEGER NOT NULL DEFAULT 0");
  if (!cols.includes("suspended_reason")) db.exec("ALTER TABLE users ADD COLUMN suspended_reason TEXT NOT NULL DEFAULT ''");
  if (!cols.includes("suspended_at")) db.exec("ALTER TABLE users ADD COLUMN suspended_at INTEGER");
  // Segundo color de la portada: antes cada portada tenía un solo color plano; ahora es un dúo
  // (principal + secundario) para que se vea con más carácter. Bases viejas quedan con el dúo
  // "Violeta" (el morado de marca + su sombra), que es también el nuevo valor por defecto.
  if (!cols.includes("cover_color2")) db.exec("ALTER TABLE users ADD COLUMN cover_color2 TEXT NOT NULL DEFAULT '#17151F'");
  // "Entregado": un tercer estado entre "Enviado" y "Visto", para bases creadas antes de que existiera.
  if (!(db.query("PRAGMA table_info(chat_mutes)").all() as Row[]).some((c) => c.name === "until")) db.exec("ALTER TABLE chat_mutes ADD COLUMN until INTEGER");
  const msgCols = (db.query("PRAGMA table_info(messages)").all() as Row[]).map((c) => c.name);
  if (!msgCols.includes("expires_at")) db.exec("ALTER TABLE messages ADD COLUMN expires_at INTEGER; CREATE INDEX IF NOT EXISTS idx_messages_expires ON messages (expires_at) WHERE expires_at IS NOT NULL;");
  if (!msgCols.includes("delivered_at")) db.exec("ALTER TABLE messages ADD COLUMN delivered_at INTEGER");
  // Responder a un mensaje concreto (la cita que sale encima de la burbuja). Sin FK: si el original
  // desaparece, la respuesta sigue viva y la cita se muestra como "mensaje no disponible".
  if (!msgCols.includes("reply_to")) db.exec("ALTER TABLE messages ADD COLUMN reply_to INTEGER");
  // El identificador que pone la app a cada envío: si se repite (la respuesta se perdió por el camino), no se duplica.
  if (!msgCols.includes("cid")) db.exec("ALTER TABLE messages ADD COLUMN cid TEXT; CREATE UNIQUE INDEX IF NOT EXISTS idx_messages_cid ON messages (sender, cid) WHERE cid IS NOT NULL");
  // Respuesta a una historia: a cuál (0 = no se sabe). Antes iba escrito dentro del texto, «↩ Tu historia: …».
  if (!msgCols.includes("story_id")) db.exec("ALTER TABLE messages ADD COLUMN story_id INTEGER; UPDATE messages SET body = substr(body, 16), story_id = 0 WHERE body LIKE '↩ Tu historia: %';");
  // 24-dic: editar un mensaje ya enviado — el último hueco de la familia "conectar lo que existe"
  // (reenviar, fijar, responder, denunciar... ya estaban). Mismo patrón que editar el pie de una
  // publicación (posts.edited_at, ver server/posts.ts): sin límite de tiempo, sin historial, solo
  // la marca "Editado" — se reutiliza esa misma decisión de producto ya tomada y probada en la app,
  // en vez de inventar una nueva (¿se marca? ¿se guarda historial? ¿hasta cuándo?).
  if (!msgCols.includes("edited_at")) db.exec("ALTER TABLE messages ADD COLUMN edited_at INTEGER");
  // Borrar "para todos" (26-dic): la fila se conserva con deleted_at y el texto vacío, para que las
  // respuestas citadas y el orden de la conversación no se rompan. Ver DELETE de un mensaje más abajo.
  if (!msgCols.includes("deleted_at")) db.exec("ALTER TABLE messages ADD COLUMN deleted_at INTEGER");
  // 24-dic, pedido directo ("si no sigues a alguien solo puedes mandarlo un mensaje o una solicitud
  // de mensaje, o depende de como lo tengan activado o quieran ponerlo las personas"): quien recibe
  // decide, en Privacidad, quién puede escribirle directo. Mismo valor por defecto ("everyone") que
  // el comportamiento de siempre, para no romper ninguna conversación existente sin que nadie lo pida.
  if (!cols.includes("tag_policy")) db.exec("ALTER TABLE users ADD COLUMN tag_policy TEXT NOT NULL DEFAULT 'everyone'"); // quién puede etiquetarle y mencionarle
  if (!cols.includes("message_policy")) db.exec("ALTER TABLE users ADD COLUMN message_policy TEXT NOT NULL DEFAULT 'everyone'");
  db.exec(`
    CREATE TABLE IF NOT EXISTS chat_requests (
      a INTEGER NOT NULL,
      b INTEGER NOT NULL,
      requester_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at INTEGER NOT NULL,
      responded_at INTEGER,
      PRIMARY KEY (a, b)
    );
  `);
  // Si la base de datos ya tenía cuentas de antes de que existiera "is_admin", la primera persona
  // que se registró (la que construye la aplicación) se convierte en administradora.
  const anyAdmin = (db.query("SELECT COUNT(*) AS n FROM users WHERE is_admin = 1").get() as Row).n > 0;
  if (!anyAdmin) db.exec("UPDATE users SET is_admin = 1 WHERE id = (SELECT MIN(id) FROM users)");
  // 21-dic: el panel de administración solo tenía el texto libre que escribía quien denunciaba, sin
  // ninguna prueba real del contenido en sí (ni rastro de qué publicación/comentario era, ni la foto
  // si la llevaba) — pedido directo de la persona ("tienen que haber pruebas y cosas"). Columnas
  // nuevas: a qué tipo de contenido apunta la denuncia y su id (para enlazar o borrar desde el panel
  // si sigue existiendo) y una copia de la imagen tal como estaba en el momento de denunciar (no un
  // enlace a la foto real, que se puede editar o borrar después).
  const reportCols = (db.query("PRAGMA table_info(reports)").all() as Row[]).map((c) => c.name);
  if (!reportCols.includes("target_kind")) db.exec("ALTER TABLE reports ADD COLUMN target_kind TEXT NOT NULL DEFAULT 'account'");
  if (!reportCols.includes("content_id")) db.exec("ALTER TABLE reports ADD COLUMN content_id INTEGER");
  if (!reportCols.includes("evidence_mime")) db.exec("ALTER TABLE reports ADD COLUMN evidence_mime TEXT");
  if (!reportCols.includes("evidence_image")) db.exec("ALTER TABLE reports ADD COLUMN evidence_image BLOB");
  // 23-dic: para una denuncia de mensaje (target_kind 'message'), `content_id` es el id de la fila
  // denunciada — pero esa fila puede vivir en `messages` (chat 1 a 1) o en `group_messages` (canal de
  // grupo), dos tablas con sus propios ids que pueden coincidir por casualidad. Sin esto, el panel no
  // podía saber en cuál buscar ni borrar de un clic (limitación ya anotada y dejada sin corregir
  // entonces). `content_group_id` guarda el id del grupo solo cuando el mensaje es de un canal;
  // queda NULL para un mensaje del chat 1 a 1.
  if (!reportCols.includes("content_group_id")) db.exec("ALTER TABLE reports ADD COLUMN content_group_id INTEGER");
  ensureUserIdsNeverReused(db);
  ensureOfficialAccount(db);
  return db;
}

/** Bug real encontrado el 19-dic (al revisar el perfil a fondo): `users.id` era un `INTEGER PRIMARY
 *  KEY` normal, SIN `AUTOINCREMENT` — SQLite puede reutilizar el id de una cuenta borrada en la
 *  siguiente persona que se registre. Combinado con alguna tabla sin borrado en cascada (como pasó
 *  con "notifications", corregido el 19-dic también), esa nueva persona podía heredar en silencio
 *  avisos — o, peor, publicaciones o fotos — de una cuenta completamente distinta y ya borrada.
 *  `AUTOINCREMENT` hace que SQLite recuerde el id más alto usado alguna vez y nunca lo repita,
 *  aunque se borren cuentas. Como SQLite no permite añadir `AUTOINCREMENT` con `ALTER TABLE`, se
 *  reconstruye la tabla entera una sola vez (se detecta mirando el SQL guardado de la propia tabla),
 *  conservando exactamente las mismas columnas, tipos, valores por defecto e ids ya existentes. */
function ensureUserIdsNeverReused(db: Database) {
  const row = db.query("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'users'").get() as Row | null;
  if (!row || /AUTOINCREMENT/i.test(row.sql as string)) return;
  const colInfo = db.query("PRAGMA table_info(users)").all() as Row[];
  const colDefs = colInfo.map((c) =>
    `${c.name} ${c.type}${c.pk ? " PRIMARY KEY AUTOINCREMENT" : ""}${c.notnull ? " NOT NULL" : ""}${c.dflt_value != null ? ` DEFAULT ${c.dflt_value}` : ""}`);
  const colNames = colInfo.map((c) => c.name).join(", ");
  db.exec("PRAGMA foreign_keys = OFF;");
  db.transaction(() => {
    db.exec(`CREATE TABLE users_new (${colDefs.join(", ")});`);
    db.exec(`INSERT INTO users_new (${colNames}) SELECT ${colNames} FROM users;`);
    db.exec("DROP TABLE users;");
    db.exec("ALTER TABLE users_new RENAME TO users;");
    db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username ON users (username COLLATE NOCASE);");
  })();
  db.exec("PRAGMA foreign_keys = ON;");
}

/** Cuenta oficial de la app ("shuji"), verificada de fábrica, para anuncios o presencia de marca. Nadie puede iniciar sesión con ella: la contraseña es aleatoria y no se comunica. */
function ensureOfficialAccount(db: Database) {
  const exists = db.query("SELECT id FROM users WHERE username = 'shuji'").get() as Row | undefined;
  if (exists) {
    db.query("UPDATE users SET is_official = 1 WHERE id = ?").run(exists.id);
    return;
  }
  const hash = sha256(crypto.randomUUID() + crypto.randomUUID());
  db.query(
    "INSERT INTO users (username, name, pass, bio, is_official, is_admin, created_at, terms_accepted_at, birth_date) VALUES (?, ?, ?, ?, 1, 0, ?, ?, ?)",
  ).run("shuji", "Shuji", hash, "Cuenta oficial de Shuji. Novedades y avisos de la aplicación.", Date.now(), Date.now(), "2020-01-01");
}

const sha256 = (s: string) => new Bun.CryptoHasher("sha256").update(s).digest("hex");

function getCookie(req: Request, name: string): string | null {
  const header = req.headers.get("cookie") ?? "";
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) {
      try {
        return decodeURIComponent(part.slice(i + 1).trim());
      } catch {
        return null;
      }
    }
  }
  return null;
}

/** Limitador sencillo en memoria: máximo `max` eventos en `windowMs` por clave. */
function makeLimiter(max: number, windowMs: number) {
  const hits = new Map<string, number[]>();
  return (key: string): boolean => {
    const now = Date.now();
    const list = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
    if (list.length >= max) {
      hits.set(key, list);
      return false;
    }
    list.push(now);
    hits.set(key, list);
    return true;
  };
}

const SECURITY_HEADERS: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "same-origin",
  "X-Frame-Options": "DENY",
  "Content-Security-Policy":
    // "img-src ... blob:" (11-dic): hace falta para previsualizar, antes de subirla, una imagen propia
    // de icono/portada elegida en el formulario de creación de grupo (se muestra con un blob: URL
    // local mientras no existe todavía el id del grupo al que subirla de verdad).
    "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; " +
    "font-src 'self'; script-src 'self'; connect-src 'self' ws: wss:; frame-ancestors 'none'; base-uri 'none'",
};

export function createApp(opts: AppOptions) {
  const db = openDb(opts.dbPath);
  const webDir = resolve(opts.webDir);
  const sockets = new Map<number, Set<any>>();
  const authLimit = makeLimiter(opts.authAttemptsPerMinute ?? 12, 60_000);
  const sendLimit = makeLimiter(20, 10_000);
  const reportLimit = makeLimiter(10, 3_600_000);
  const photoLimit = makeLimiter(10, 3_600_000);
  const errorLimit = makeLimiter(30, 3_600_000);
  const voiceNoteLimit = makeLimiter(30, 3_600_000);
  const callLimit = makeLimiter(15, 600_000);
  const dummyHash = Bun.password.hashSync("contraseña-falsa-para-igualar-tiempos");

  // ---------- utilidades ----------
  const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(data), {
      status,
      headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...SECURITY_HEADERS, ...headers },
    });

  const online = (id: number) => (sockets.get(id)?.size ?? 0) > 0;

  function push(userId: number, payload: unknown) {
    const set = sockets.get(userId);
    if (!set) return;
    const msg = JSON.stringify(payload);
    for (const ws of set) ws.send(msg);
  }

  /** Guarda en "Actividad" lo que de verdad importa: seguir, comentar, mencionar (en publicación o
   *  nota), reaccionar (agrupado: "X y N más", nunca una fila por cada "me gusta"), compartir una
   *  publicación (repost, agrupado igual que reaccionar), menciones y reacciones en historias, y
   *  actividad de grupos (rol asignado, mención en un canal). Esto es la memoria durable; el aviso
   *  al momento (toast, vía `push`) ya pasa aparte en cada sitio donde se llama. No se guarda un
   *  autoaviso de una misma persona hacia ella misma (no debería llegar aquí, pero por si acaso).
   *  Para "react"/"storyreact"/"repost": en vez de una fila nueva por cada una, se reutiliza la
   *  última fila sin leer de ese mismo tipo+publicación/historia, sumando a group_count y
   *  refrescando quién fue la última persona — así se lee "María y 12 más", no 13 avisos sueltos.
   *  Si ya se marcó como leída, se abre una fila nueva (es una tanda de interés distinta).
   *  24-dic: "repost" se añadió porque ya existía el botón de compartir en el feed (`post_reposts`)
   *  y un `push` en vivo (`postrepost`), pero ninguno de los dos llegaba nunca a esta memoria
   *  durable ni el cliente sabía reconocer ese `push` — quien compartía una publicación mientras la
   *  autora no estaba conectada no se enteraba nunca (confirmado explícitamente como pedido por la
   *  persona: "que se revisen la bandeja y le digan... los likes" — reacciones ya avisaban, compartir
   *  no). "tag" se añadió el mismo día, al encontrar un hueco más grave aún mientras se arreglaba lo
   *  del repost: "Personas etiquetadas" (distinto de una @mención en el pie de foto) ya existía como
   *  función completa (`post_tags`, `setTaggedUsers()` en server/posts.ts) y mandaba su propio
   *  `push` en vivo (`posttag`), pero sin ningún `notify()` — quien etiquetaba a alguien en una
   *  publicación nunca generaba aviso alguno, ni en vivo (el cliente tampoco reconocía ese `push`,
   *  igual que pasaba con "postrepost") ni durable. No se agrupa (como "mention"/"follow"): etiquetar
   *  a la misma persona varias veces en publicaciones distintas son avisos distintos de verdad, no
   *  ruido repetido como reaccionar.
   *  24-dic, misma sesión, mismo hueco encontrado en historias: "storyvote" (votar en una encuesta de
   *  una historia) y "storyrepost" (republicar una historia donde te mencionan) ya mandaban su `push`
   *  en vivo, y el cliente sí lo reconocía (toast al momento, en `views-stories.js`) — pero ninguno de
   *  los dos llegaba nunca a esta memoria durable, a diferencia de sus hermanos "storyreact"/
   *  "storymention" que sí la tenían desde antes. Como una historia caduca en 24h, el hueco era aún
   *  más grave que el de "repost" en publicaciones: quien votaba o republicaba mientras la autora no
   *  estaba conectada en ese instante no se enteraba NUNCA, ni siquiera revisando Actividad después.
   *  Se agrupan igual que "storyreact" (varias personas votando o republicando la misma historia son
   *  "María y N más", no una fila por cada una). */
  /** 24-dic: "visitas al perfil" quedó pendiente desde el 16-dic por una ambigüedad real de
   *  producto sin resolver con la persona (¿se avisa en cada visita? ¿una vez al día? ¿solo la
   *  primera vez de cada quien?). Vuelto a pedir el 24-dic ("tendrían que aparecer más cosas de
   *  información... como visitas, seguidores"), y resuelto con el criterio menos intrusivo posible,
   *  sin inventar un umbral arbitrario de tiempo: se avisa solo la PRIMERA vez que una persona
   *  concreta visita tu perfil (como un "follow" — un hecho discreto, no ruido repetido cada vez que
   *  alguien vuelve a mirar). Quien entra a tu perfil varias veces seguidas no te bombardea de
   *  avisos; quien te visita por primera vez, sí te enteras. La vista "quién visitó mi perfil" (ya
   *  existente, privada) sigue siendo la fuente completa si quieres ver cada visita, con hora y
   *  contador — esto solo añade el aviso puntual del primer contacto. */
  const noticeOn = (userId: number, kind: NoticeKind) => !offList(userById(userId)?.notices_off).includes(kind);

  function notify(
    userId: number,
    type: "follow" | "comment" | "mention" | "react" | "storymention" | "storyreact" | "grouprole" | "groupmention" | "repost" | "tag" | "storyvote" | "storyrepost" | "storychain" | "visit" | "reachlevel" | "eventsoon" | "award" | "joined" | "collab" | "collabok" | "reminder" | "pollend",
    actorId: number,
    extra: { postId?: number; commentId?: number; noteText?: string } = {},
  ) {
    if (userId === actorId && type !== "eventsoon" && type !== "award" && type !== "reminder" && type !== "pollend") return; // lo propio que sí se avisa
    const postId = extra.postId ?? null;
    const kind = KIND_OF[type];
    const wanted = !kind || noticeOn(userId, kind);
    if (type === "react" || type === "storyreact" || type === "repost" || type === "storyvote" || type === "storyrepost") {
      const existing = db.query(
        "SELECT id, group_count FROM notifications WHERE user_id = ? AND type = ? AND post_id = ? AND read_at IS NULL ORDER BY id DESC LIMIT 1",
      ).get(userId, type, postId) as Row | null;
      if (existing) {
        db.query("UPDATE notifications SET actor_id = ?, created_at = ?, group_count = ? WHERE id = ?")
          .run(actorId, Date.now(), (existing.group_count as number) + 1, existing.id);
        return;
      }
    }
    // dejar de seguir y volver a seguir, o dar otra vez el mismo rol: queda solo el último aviso, no uno por vez
    if (type === "follow" || type === "grouprole") {
      db.query("DELETE FROM notifications WHERE user_id = ? AND type = ? AND actor_id = ? AND note_text IS ?").run(userId, type, actorId, extra.noteText ?? null);
    }
    db.query("INSERT INTO notifications (user_id, type, actor_id, post_id, comment_id, note_text, created_at, read_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .run(userId, type, actorId, postId, extra.commentId ?? null, extra.noteText ?? null, Date.now(), wanted ? null : Date.now());
    const say = PUSH_TEXT[type];
    if (!wanted || !say || online(userId)) return;
    const actor = userById(actorId)!;
    const onStory = type.startsWith("story");
    sendPush(userId, { title: say(actor.name as string), url: postId && !onStory ? `#/post/${postId}` : `#/u/${actor.username}`, tag: `${type}-${postId ?? actorId}` });
  }

  const userById = (id: number): Row | null => db.query("SELECT * FROM users WHERE id = ?").get(id) as Row | null;
  const userByName = (name: string): Row | null =>
    db.query("SELECT * FROM users WHERE username = ?").get(name.toLowerCase()) as Row | null;

  const hasChat = (x: number, y: number) => {
    const [a, b] = pair(x, y);
    return !!db.query("SELECT 1 FROM messages WHERE a = ? AND b = ? LIMIT 1").get(a, b);
  };

  /** Bloqueos: `a` bloqueó a `b`. */
  const hasBlocked = (a: number, b: number) => !!db.query("SELECT 1 FROM blocks WHERE blocker_id = ? AND blocked_id = ?").get(a, b);
  /** `a` sigue a `b` (usado para la solicitud de mensaje: quién sigue a quién, no si es mutuo). */
  const isFollowing = (a: number, b: number) => !!db.query("SELECT 1 FROM follows WHERE follower_id = ? AND followed_id = ?").get(a, b);
  const blockedEither = (x: number, y: number) => hasBlocked(x, y) || hasBlocked(y, x);
  /** Se puede interactuar (mascota, acciones) si ya hablan y nadie bloqueó a nadie. */
  const canInteract = (x: number, y: number) => hasChat(x, y) && !blockedEither(x, y);

  /** En línea y última vez: se ve solo si las dos personas lo muestran (como en WhatsApp). */
  const presenceVisible = (u: Row, viewer: Row | null) => !!viewer && (viewer.id === u.id || (u.show_online === 1 && viewer.show_online === 1 && !blockedEither(u.id, viewer.id)));
  /** Visto: se ve solo si las dos personas tienen activada la confirmación de lectura. */
  const receiptsVisible = (u: Row, viewer: Row) => u.read_receipts === 1 && viewer.read_receipts === 1;
  const canSeeProfile = (u: Row, viewer: Row | null) => !!viewer && (viewer.id === u.id || u.profile_visibility === "everyone" || hasChat(u.id, viewer.id));

  const coverVersion = (id: number): number | null => (db.query("SELECT ver FROM cover_images WHERE user_id = ?").get(id) as Row | null)?.ver ?? null;
  // Foto pequeña (256 px) junto a la original: se usa en avatares de listas, chats y notificaciones.
  const avCols = (db.query("PRAGMA table_info(avatars)").all() as Row[]).map((c) => c.name);
  if (!avCols.includes("small")) db.exec("ALTER TABLE avatars ADD COLUMN small BLOB");
  // Dirección de la foto de una persona; &s=1 solo si ya existe la versión pequeña.
  const photoUrl = (id: number, username: string): string | null => {
    const r = db.query("SELECT ver, small IS NOT NULL AS hs FROM avatars WHERE user_id = ?").get(id) as Row | null;
    return r ? `/api/avatar/${username}?v=${r.ver}${r.hs ? "&s=1" : ""}` : null;
  };
  const frameVersion = (id: number): number | null => (db.query("SELECT ver FROM frame_images WHERE user_id = ?").get(id) as Row | null)?.ver ?? null;

  /** Portada de una persona; «photo» es su propia imagen de la galería (si la quitó, vuelve a Aurora).
   *  «video» (14-dic) es un vídeo corto propio, con el mismo almacenamiento que los fondos de chat. */
  function coverOf(u: Row) {
    const raw = byId(COVERS, u.cover_style);
    // una pieza comprada suelta no caduca con la suscripción (igual que el marco, en frameOf, abajo)
    const style = raw && (raw.tier <= premiumTier(u) || ownsItem(db, u.id, "cover", raw.id)) ? raw.id : COVERS[0].id;
    if (style === "video") {
      const v = bg.getView("profile", String(u.id));
      if (v.kind !== "video") return { style: "aurora", color: u.cover_color, color2: u.cover_color2 };
      return { style: "video", color: u.cover_color, color2: u.cover_color2, video: v.url };
    }
    const ver = style === "photo" ? coverVersion(u.id) : null;
    if (style === "photo" && !ver) return { style: "aurora", color: u.cover_color, color2: u.cover_color2 };
    return { style, color: u.cover_color, color2: u.cover_color2, image: ver ? `/api/cover/${u.username}?v=${ver}` : null };
  }

  /** Marco de la foto de perfil; «photo» es un diseño propio (igual que el icono/portada de un grupo): se
   *  recorta en cuadrado y se pinta como anillo con una máscara CSS, no como una foto encima de la cara.
   *  Si quitó la imagen, vuelve al marco por defecto («ring»). */
  function frameOf(u: Row) {
    const raw = byId(FRAMES, u.frame);
    // una pieza comprada suelta no caduca con la suscripción, así que no se puede clampar solo por nivel
    const id = raw && (raw.tier <= premiumTier(u) || ownsItem(db, u.id, "frame", raw.id)) ? raw.id : FRAMES[2].id;
    const ver = id === "photo" ? frameVersion(u.id) : null;
    if (id === "photo" && !ver) return { id: "ring", image: null };
    return { id, image: ver ? `/api/frame-image/${u.username}?v=${ver}` : null };
  }

  /** Datos propios del propósito de cuenta, ya filtrados por lo que ese propósito realmente define
   *  (si cambió de propósito, los campos viejos no se arrastran). */
  function purposeDataOf(u: Row): Row {
    const p = byPurpose(u.purpose);
    if (!p) return {};
    let raw: Row = {};
    try {
      raw = JSON.parse((u.purpose_data as string) ?? "{}") ?? {};
    } catch {}
    const out: Row = {};
    if (p.custom) {
      const items = Array.isArray(raw.items) ? raw.items : [];
      out.items = items
        .filter((it: Row) => typeof it?.key === "string" && it.key && typeof it?.value === "string" && it.value)
        .slice(0, CUSTOM_PURPOSE_MAX);
    } else {
      for (const f of p.fields) if (typeof raw[f.key] === "string" && raw[f.key]) out[f.key] = raw[f.key];
    }
    return out;
  }

  /** Check azul: por ahora solo lo da la administración a mano a personas reconocidas. Más adelante, cuando la
   * app tenga gente de verdad usándola, se puede sumar un umbral automático por número de seguidores con un
   * número que tenga sentido entonces (antes del lanzamiento, cualquier número sería arbitrario). */
  function isNotable(u: Row): boolean {
    return u.is_notable === 1;
  }

  /** Nivel 0-3 de la insignia automática de alcance, según el número de seguidores — 0 si la
   *  administración la bloqueó para esta cuenta en concreto (ver reach_blocked, panel Sellos). */
  function reachTier(u: Row): number {
    if (u.reach_blocked === 1) return 0;
    const n = db.query("SELECT COUNT(*) AS n FROM follows WHERE followed_id = ?").get(u.id) as Row;
    const count = (n?.n as number) ?? 0;
    return REACH_TIERS.filter((t) => count >= t).length;
  }

  /** Datos que una persona registrada puede ver de otra, según la privacidad de esa otra. */
  function publicUser(u: Row, viewer: Row | null) {
    const full = canSeeProfile(u, viewer);
    const showPresence = presenceVisible(u, viewer);
    const frameInfo = full ? frameOf(u) : { id: "none", image: null };
    return {
      username: u.username,
      name: u.name,
      bio: full ? u.bio : "",
      pronouns: full ? u.pronouns : "",
      links: full ? linksOf(u) : [],
      premium: isPremium(u),
      sponsored: isPromoted(u),
      official: u.is_official === 1,
      verified: u.is_verified === 1,
      notable: isNotable(u),
      reachTier: reachTier(u),
      theme: u.theme_tag || null,
      accountType: u.account_type === "business" ? "business" : "personal",
      purpose: u.purpose || null,
      purposeData: full ? purposeDataOf(u) : {},
      tier: premiumTier(u),
      frame: frameInfo.id,
      frameImage: frameInfo.image,
      cover: full ? coverOf(u) : { style: "aurora", color: "#9AA3C4", color2: "#17151F" },
      photo: full ? photoUrl(u.id, u.username) : null,
      ...(full ? profileDecor(u, db) : { effect: "none", stickers: [], nameStyle: "none", nameColor: null }),
      limited: !full,
      presenceHidden: !showPresence,
      online: showPresence && online(u.id),
      lastSeen: showPresence && !online(u.id) ? u.last_seen : null,
      createdAt: u.created_at,
    };
  }

  // ---------- notas de voz en el chat 1 a 1 (como WhatsApp: un audio corto, propio del mensaje) ----------
  const VOICE_NOTE_BYTES = 1.5 * 1024 * 1024; // más generoso que el sonido de un sticker (dura más)
  const VOICE_NOTE_MS_MAX = 120_000; // 2 minutos
  const VOICE_RE = /^:voice:([a-z0-9]{16}):(\d{1,6}):$/;
  /** Aviso dentro de la conversación: alguien cambió los mensajes temporales. */
  const TIMER_RE = /^:timer:\d{1,8}:$/;
  const timerOf = (a: number, b: number) => ((db.query("SELECT seconds FROM chat_timers WHERE a = ? AND b = ?").get(a, b) as Row | null)?.seconds as number) ?? 0;
  const voiceTokenRe = /^[a-z0-9]{16}$/;
  // Autoriza lo que se mandó a un grupo (audio o foto): solo mientras sigas dentro. Se asigna al registrar groups.ts.
  let isGroupMember: (groupId: number, userId: number) => boolean = () => false;
  const newVoiceToken = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (x) => "abcdefghijklmnopqrstuvwxyz0123456789"[x % 36]).join("");
  const media = createChatMedia({ db, HttpError, text, imageInfo, newToken: newVoiceToken, limiter: makeLimiter(120, 3_600_000), isMember: (gid, uid) => isGroupMember(gid, uid), dir: () => mediaDir });

  /** Un mensaje «:stk:id:» es un sticker: debe existir y estar al alcance de quien lo envía. */
  let checkShare: (msg: string, me: Row) => void = () => {};
  /** Visibilidad de una publicación para "Compartir en tu historia" (se asigna más abajo, tras registrar posts.ts). */
  let canSeePost: (postId: number, me: Row) => boolean = () => false;
  let sweepPolls = (_now?: number) => {};
  /** Un mensaje «:story:id:» comparte una historia dentro de un chat (se asigna tras registrar stories.ts). */
  const STORY_SHARE_RE = /^:story:(\d{1,9}):$/;
  let canSeeStoryToShare: (storyId: number, me: Row) => boolean = () => false;
  /** "Quién puede responder" a una historia: devuelve a quien la publicó, o null si no se puede (se asigna tras registrar stories.ts). */
  let storyForReply: (storyId: number, me: Row) => Row | null = () => null;
  /** Aviso push de verdad (llega aunque la app esté cerrada): se asigna tras registrar push.ts, más
   *  abajo — se declara aquí para poder usarlo dentro de sendDirectMessage y la nota de voz. */
  let sendPush: (userId: number, notif: { title: string; body?: string; url?: string; tag?: string }) => void = () => {};
  function checkSticker(msg: string, me: Row) {
    if (CALL_RE.test(msg)) throw new HttpError(400, "Ese mensaje no se puede enviar"); // solo lo escribe el servidor al terminar una llamada
    if (TIMER_RE.test(msg)) throw new HttpError(400, "Ese texto lo usa la app para sus avisos");
    if (SHARE_RE.test(msg)) { checkShare(msg, me); return; }
    const sharedStory = STORY_SHARE_RE.exec(msg);
    if (sharedStory) { if (!canSeeStoryToShare(Number(sharedStory[1]), me)) throw new HttpError(404, "Esa historia ya no está disponible"); return; }
    const person = /^:user:([a-z0-9._]{3,20}):$/.exec(msg); // la tarjeta de una persona
    if (person) {
      const u = userByName(person[1]);
      if (!u || blockedEither(u.id, me.id)) throw new HttpError(404, "Esa cuenta ya no está disponible");
      return;
    }
    const place = PLACE_RE.exec(msg);
    if (place) { if (Math.abs(Number(place[1])) > 90 || Math.abs(Number(place[2])) > 180) throw new HttpError(400, "Esa ubicación no existe"); return; }
    const custom = CUSTOM_STICKER_RE.exec(msg);
    if (custom) {
      if (!db.query("SELECT 1 FROM user_stickers WHERE token = ? AND hidden = 0").get(custom[1])) throw new HttpError(400, "Ese sticker ya no está disponible");
      return;
    }
    const m = STICKER_RE.exec(msg);
    if (!m) return;
    const st = byId(STICKERS, m[1]);
    if (!st) throw new HttpError(400, "Sticker no válido");
    if (st.tier > premiumTier(me)) throw new HttpError(403, `Este sticker es parte de ${TIER_NAMES[st.tier]}`);
  }

  /** Para una reacción con sticker en una publicación: igual que checkSticker, pero nunca acepta compartir un post («:post:id:»). */
  function checkReactionSticker(code: string, me: Row) {
    const custom = CUSTOM_STICKER_RE.exec(code);
    if (custom) {
      if (!db.query("SELECT 1 FROM user_stickers WHERE token = ? AND hidden = 0").get(custom[1])) throw new HttpError(400, "Ese sticker ya no está disponible");
      return;
    }
    const m = STICKER_RE.exec(code);
    if (!m) throw new HttpError(400, "Sticker no válido");
    const st = byId(STICKERS, m[1]);
    if (!st) throw new HttpError(400, "Sticker no válido");
    if (st.tier > premiumTier(me)) throw new HttpError(403, `Este sticker es parte de ${TIER_NAMES[st.tier]}`);
  }

  const selfUser = (u: Row) => ({
    ...publicUser(u, u),
    id: u.id,
    level: personLevel(u.id),
    premiumUntil: isPremium(u) ? u.premium_until : null,
    privacy: { tagPolicy: u.tag_policy || "everyone", showOnline: u.show_online === 1, readReceipts: u.read_receipts === 1, profile: u.profile_visibility, ghost: u.ghost === 1, achievements: u.show_achievements !== 0, messagePolicy: u.message_policy ?? "everyone" },
    noticesOff: offList(u.notices_off),
    isAdmin: u.is_admin === 1,
    suspended: u.suspended === 1,
    suspendedReason: (u.suspended_reason as string) || "",
  });

  // ---------- niveles, experiencia y rachas ----------
  // Todo se calcula a partir de los mensajes: 1 punto por mensaje, con tope diario por conversación.
  const levelInfo = (xp: number, scale: number) => {
    const level = Math.floor(Math.sqrt(xp / scale)) + 1;
    return { level, xp, from: scale * (level - 1) ** 2, to: scale * level ** 2 };
  };

  function personLevel(id: number) {
    const rows = db.query("SELECT COUNT(*) AS n FROM messages WHERE sender = ? GROUP BY a, b, created_at / 86400000").all(id) as Row[];
    return levelInfo(rows.reduce((t, r) => t + Math.min(r.n as number, DAILY_XP_CAP), 0), PERSON_SCALE);
  }

  /** Nivel de la pareja, racha, mejor racha y tiempo hablando (color del vínculo). */
  function linkStats(x: number, y: number) {
    const [a, b] = pair(x, y);
    const rows = db.query("SELECT sender, created_at / 86400000 AS d, COUNT(*) AS n FROM messages WHERE a = ? AND b = ? GROUP BY sender, d").all(a, b) as Row[];
    let xp = 0;
    const senders = new Map<number, Set<number>>();
    for (const r of rows) {
      xp += Math.min(r.n as number, DAILY_XP_CAP);
      const set = senders.get(r.d as number) ?? new Set<number>();
      set.add(r.sender as number);
      senders.set(r.d as number, set);
    }
    const both = (d: number) => (senders.get(d)?.size ?? 0) === 2;
    const today = Math.floor(Date.now() / DAY);
    let day = both(today) ? today : both(today - 1) ? today - 1 : null;
    let streak = 0;
    while (day !== null && both(day)) {
      streak++;
      day--;
    }
    // mejor racha de siempre (las mascotas y la ropa no se pierden al romper la racha)
    const bothDays = [...senders.keys()].filter(both).sort((p, q) => p - q);
    let best = 0;
    let run = 0;
    bothDays.forEach((d, i) => {
      run = i > 0 && d === bothDays[i - 1] + 1 ? run + 1 : 1;
      best = Math.max(best, run);
    });
    const first = rows.length ? Math.min(...rows.map((r) => r.d as number)) : today;
    const days = Math.max(0, today - first);
    const tier = TIER_DAYS.reduce((t, limit, i) => (days >= limit ? i : t), 0);
    return { ...levelInfo(xp, LINK_SCALE), streak, best, days, tier, todayBoth: both(today) };
  }

  // ---------- mascota de la pareja ----------
  const unlocked = (need: Need, link: { level: number; best: number }) => (need.level ?? 0) <= link.level && (need.streak ?? 0) <= link.best;

  function petView(x: number, y: number) {
    const [a, b] = pair(x, y);
    const link = linkStats(x, y);
    const row = (db.query("SELECT * FROM pair_pets WHERE a = ? AND b = ?").get(a, b) as Row | null) ?? { name: "Pipo", hat: "none", face: "none", neck: "none", back: "none", held: "none" };
    const stage = link.best >= 100 ? "mythic" : link.best >= 30 ? "legend" : link.best >= 7 ? "grown" : link.best >= 3 ? "teen" : link.best >= 1 ? "baby" : "egg";
    const mood = link.todayBoth ? "happy" : link.streak > 0 ? "waiting" : "sleepy";
    const items = Object.fromEntries(
      PET_SLOTS.map((slot) => [slot, PET_ITEMS[slot].map((it) => ({ id: it.id, label: it.label, need: it.need, unlocked: unlocked(it.need, link) }))]),
    );
    const actions = PET_ACTIONS.map((ac) => ({ id: ac.id, label: ac.label, need: ac.need, unlocked: unlocked(ac.need, link) }));
    return { name: row.name, hat: row.hat, face: row.face, neck: row.neck, back: row.back, held: row.held, stage, mood, items, actions, link };
  }

  function createSession(userId: number, secure: boolean, req: Request) {
    const token = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("hex");
    const expires = Date.now() + SESSION_DAYS * 86_400_000;
    db.query("INSERT INTO sessions (token_hash, user_id, expires_at, device, created_at, last_seen) VALUES (?, ?, ?, ?, ?, ?)").run(sha256(token), userId, expires, deviceName(req.headers.get("user-agent") ?? ""), Date.now(), Date.now());
    const cookie = `session=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_DAYS * 86400}${secure ? "; Secure" : ""}`;
    return cookie;
  }

  function authUser(req: Request): Row | null {
    const token = getCookie(req, "session");
    if (!token) return null;
    const hash = sha256(token);
    const found = db
      .query("SELECT u.*, s.last_seen AS session_seen FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?")
      .get(hash, Date.now()) as Row | null;
    // Para «Sesiones abiertas»: cuándo se usó por última vez, apuntado como mucho cada 10 minutos.
    if (found && (found.session_seen ?? 0) < Date.now() - 600_000) db.query("UPDATE sessions SET last_seen = ?, device = CASE device WHEN '' THEN ? ELSE device END WHERE token_hash = ?").run(Date.now(), deviceName(req.headers.get("user-agent") ?? ""), hash);
    return found;
  }

  const isSecure = (req: Request) => new URL(req.url).protocol === "https:" || req.headers.get("x-forwarded-proto") === "https";
  const clientIp = (req: Request, server: any) => req.headers.get("x-forwarded-for")?.split(",")[0].trim() || server.requestIP(req)?.address || "x";

  function sameOrigin(req: Request): boolean {
    const origin = req.headers.get("origin");
    if (!origin) return true;
    try {
      return new URL(origin).host === req.headers.get("host");
    } catch {
      return false;
    }
  }

  async function body(req: Request): Promise<Row> {
    if (Number(req.headers.get("content-length") ?? 0) > JSON_MAX_BYTES) throw new HttpError(413, "Datos demasiado grandes");
    try {
      const data = await req.json();
      return data && typeof data === "object" ? data : {};
    } catch {
      throw new HttpError(400, "Datos no válidos");
    }
  }

  const pair = (x: number, y: number) => (x < y ? [x, y] : [y, x]);

  /** Reacciones rápidas permitidas en el chat 1 a 1: un set corto y fijo (como WhatsApp), nunca texto libre. */
  const MSG_REACTIONS = ["❤️", "😂", "😮", "😢", "🔥", "👍"];
  /** Reacciones de un mensaje agrupadas por emoji, en el orden en que aparecieron, marcando la propia. */
  function reactionsOf(messageId: number, viewerId: number) {
    const rows = db.query("SELECT user_id, emoji FROM message_reactions WHERE message_id = ? ORDER BY created_at, user_id").all(messageId) as Row[];
    const out: { emoji: string; count: number; mine: boolean }[] = [];
    for (const r of rows) {
      let e = out.find((x) => x.emoji === r.emoji);
      if (!e) out.push((e = { emoji: r.emoji as string, count: 0, mine: false }));
      e.count++;
      if (r.user_id === viewerId) e.mine = true;
    }
    return out;
  }

  const MSG_MAX_PINS = 10;
  /** Ids de mensajes fijados de esta conversación — mismo patrón que pinnedIdsOf en server/groups.ts. */
  function pinnedIdsOf(a: number, b: number): Set<number> {
    return new Set((db.query("SELECT message_id FROM message_pins WHERE a = ? AND b = ?").all(a, b) as Row[]).map((r) => r.message_id as number));
  }

  function messageView(m: Row, viewer: Row, other: Row, pinnedIds: Set<number> = new Set()) {
    const mine = m.sender === viewer.id;
    // Borrado para todos (26-dic): nadie ve el contenido, solo el aviso "Mensaje eliminado".
    if (m.deleted_at != null) return { id: m.id as number, mine, body: "", at: m.created_at as number, delivered: false, seen: false, deleted: true, replyTo: null, reactions: [], pinned: false, edited: false };
    let replyTo: { id: number; mine: boolean; body: string; deleted?: boolean } | { id: number; gone: true } | null = null;
    if (m.reply_to != null) {
      const p = db.query("SELECT id, sender, body, deleted_at FROM messages WHERE id = ? AND a = ? AND b = ?").get(m.reply_to, m.a, m.b) as Row | null;
      replyTo = p
        ? p.deleted_at != null
          ? { id: p.id as number, mine: p.sender === viewer.id, body: "", deleted: true }
          : { id: p.id as number, mine: p.sender === viewer.id, body: p.body as string }
        : { id: m.reply_to as number, gone: true };
    }
    // "Entregado" (tercer estado, entre enviado y visto): llegó de verdad al otro lado (su app lo
    // recibió, esté viendo el chat o no), a diferencia de "visto" que exige que lo haya abierto.
    return { id: m.id, mine, body: m.body, at: m.created_at, delivered: mine && m.delivered_at != null, seen: mine && m.read_at != null && receiptsVisible(other, viewer), replyTo, story: m.story_id == null ? null : { id: m.story_id as number, mine: !mine }, once: media.onceView(m.body as string, viewer.id as number, m.sender as number), reactions: reactionsOf(m.id as number, viewer.id as number), pinned: pinnedIds.has(m.id as number), edited: m.edited_at != null };
  }

  /** Un mensaje de texto de verdad, no el token crudo de un sticker, nota de voz, encuesta, reto de
   *  3 en raya o contenido compartido — mismo alcance exacto que ya usan "Copiar"/"Reenviar" en el
   *  cliente (isPlainText en views-chat.js/views-groups.js): editar uno de esos convertiría el token
   *  en texto literal y lo rompería en silencio, así que no se puede editar lo que no se puede copiar. */
  function isEditableMessageBody(msg: string): boolean {
    if (!msg) return false;
    if (SHARE_RE.test(msg) || STORY_SHARE_RE.test(msg) || /^:user:[a-z0-9._]{3,20}:$/.test(msg) || PLACE_RE.test(msg)) return false;
    if (STICKER_RE.test(msg) || CUSTOM_STICKER_RE.test(msg)) return false;
    if (VOICE_RE.test(msg) || IMG_RE.test(msg) || ONCE_RE.test(msg) || FILE_RE.test(msg)) return false;
    if (TIMER_RE.test(msg) || /^:ttt:\d{1,9}:$/.test(msg) || /^:poll:\d{1,9}:$/.test(msg) || EVENT_RE.test(msg) || CALL_RE.test(msg)) return false;
    return true;
  }

  /** Lo que ve quien programó un mensaje (solo ella) mientras sigue pendiente de enviarse. */
  function scheduledMessageView(s: Row) {
    return { id: s.id, body: s.body, sendAt: s.send_at, replyTo: s.reply_to };
  }

  /** Barrido periódico (como el de historias/publicaciones caducadas): convierte en un mensaje real,
   *  vía sendDirectMessage, cualquier mensaje programado cuya hora ya pasó. Si la otra persona ya
   *  bloqueó a quien lo programó (o al revés) entre medias, se descarta sin enviar, sin romper el
   *  barrido — un bloqueo posterior no debe colar igualmente un mensaje ya "congelado". 23-dic: una
   *  fila con group_id es de un canal de grupo (ver registerGroups) en vez de un chat 1 a 1 — se
   *  reenvía a groupsApi.sendScheduledGroupMessage, que descarta igual de silencioso si para
   *  entonces la persona ya no es miembro o el canal ya no existe. */
  function scheduledMessagesSweep() {
    const due = db.query("SELECT * FROM scheduled_messages WHERE send_at <= ?").all(Date.now()) as Row[];
    for (const s of due) {
      db.query("DELETE FROM scheduled_messages WHERE id = ?").run(s.id);
      if (s.group_id != null) {
        try {
          groupsApi.sendScheduledGroupMessage(s.group_id as number, s.channel_id as number, s.sender as number, s.body as string);
        } catch {
          // canal borrado, grupo borrado, etc. — se descarta sin romper el resto del barrido
        }
        continue;
      }
      const sender = userById(s.sender as number);
      const other = userById((s.a === s.sender ? s.b : s.a) as number);
      if (!sender || !other) continue;
      if (hasBlocked(sender.id, other.id) || hasBlocked(other.id, sender.id)) continue;
      try {
        sendDirectMessage(sender, other, s.body as string, s.reply_to as number | null);
      } catch {
        // el mensaje citado puede haberse borrado entre medias: se manda igual, sin la cita
        sendDirectMessage(sender, other, s.body as string, null);
      }
    }
  }

  /** Mensajes temporales vencidos: se borra lo que decían (y su foto, vídeo o audio) y desaparecen para los dos.
   *  La fila vacía se queda, porque de ella dependen la racha y el vínculo. */
  function expiredMessagesSweep() {
    groupsApi.sweepExpired();
    for (const m of db.query("SELECT * FROM messages WHERE expires_at <= ? LIMIT 500").all(Date.now()) as Row[]) {
      db.transaction(() => {
        media.drop(m.body as string);
        db.query("UPDATE messages SET body = '', deleted_at = COALESCE(deleted_at, ?), expires_at = NULL WHERE id = ?").run(Date.now(), m.id);
        for (const t of ["message_pins", "message_reactions", "message_stars"]) db.query(`DELETE FROM ${t} WHERE message_id = ?`).run(m.id);
        for (const uid of [m.a, m.b]) db.query("INSERT OR IGNORE INTO message_hides (message_id, user_id) VALUES (?, ?)").run(m.id, uid);
      })();
      const [a, b] = [userById(m.a), userById(m.b)];
      if (a && b) { push(a.id, { t: "msghide", from: b.username, id: m.id }); push(b.id, { t: "msghide", from: a.username, id: m.id }); }
    }
  }

  /** Al conectar: todo lo que le mandaron mientras no tenía ninguna conexión abierta ya "llegó" de
   *  verdad a su aparato. Se marca entregado y se avisa a quien lo mandó, por cada chat distinto. */
  function flushDeliveries(userId: number) {
    const rows = db.query("SELECT DISTINCT CASE WHEN a = ? THEN b ELSE a END AS sender FROM messages WHERE (a = ? OR b = ?) AND sender != ? AND delivered_at IS NULL").all(userId, userId, userId, userId) as Row[];
    if (!rows.length) return;
    const now = Date.now();
    db.query("UPDATE messages SET delivered_at = ? WHERE (a = ? OR b = ?) AND sender != ? AND delivered_at IS NULL").run(now, userId, userId, userId);
    const me = userById(userId);
    if (!me) return;
    for (const r of rows) push(r.sender as number, { t: "delivered", by: me.username });
  }

  // ---------- rutas de la API ----------
  type Ctx = { req: Request; url: URL; me: Row; params: string[]; server: any };
  type Handler = (c: Ctx) => Promise<Response> | Response;
  const routes: { method: string; re: RegExp; auth: boolean; fn: Handler }[] = [];
  const route = (method: string, path: string, auth: boolean, fn: Handler) =>
    routes.push({ method, re: new RegExp("^" + path.replace(/:[a-z]+/g, "([^/]+)") + "$"), auth, fn });

  const invites = createInvites(db);
  route("POST", "/api/register", false, async ({ req, server }) => {
    if (!authLimit(clientIp(req, server))) throw new HttpError(429, "Demasiados intentos, espera un minuto");
    const b = await body(req);
    const username = text(b.username, 20).toLowerCase();
    const name = text(b.name, 40);
    const password = typeof b.password === "string" ? b.password : "";
    if (!USERNAME_RE.test(username)) throw new HttpError(400, "El usuario debe tener 3 a 20 letras minúsculas, números, punto o guion bajo");
    if (!name) throw new HttpError(400, "Escribe tu nombre");
    if (password.length < 8 || password.length > 200) throw new HttpError(400, "La contraseña debe tener al menos 8 caracteres");
    if (b.acceptedTerms !== true) throw new HttpError(400, "Para crear tu cuenta tienes que aceptar los términos y la política de privacidad");
    const birthDate = typeof b.birthDate === "string" ? b.birthDate : "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(birthDate)) throw new HttpError(400, "Escribe tu fecha de nacimiento");
    const bd = new Date(birthDate + "T00:00:00Z");
    if (Number.isNaN(bd.getTime()) || bd.getUTCFullYear() < 1900 || bd.getTime() > Date.now()) throw new HttpError(400, "Esa fecha de nacimiento no es válida");
    const ageMs = Date.now() - bd.getTime();
    const age = ageMs / (365.25 * DAY);
    if (age < 16) throw new HttpError(400, "Tienes que tener al menos 16 años para crear una cuenta");
    if (userByName(username) || heldByOther(db, username)) throw new HttpError(409, "Ese usuario ya existe");
    const hash = await Bun.password.hash(password);
    // La primera cuenta que se crea en toda la aplicación es la administradora (quien la está
    // construyendo) — se cuenta sin la cuenta oficial "shuji" (que siempre existe de fábrica,
    // creada por `ensureOfficialAccount` antes de que nadie se registre; si se contara, nunca
    // habría un "primer" registro real y nadie llegaría a ser administradora sola).
    const isFirst = (db.query("SELECT COUNT(*) AS n FROM users WHERE username != 'shuji'").get() as Row).n === 0;
    // cover_color/cover_color2 se ponen explícitos (no basta con el DEFAULT de la columna: en una
    // base ya migrada, ALTER TABLE no cambia el default de una columna que ya existía — cambiar el
    // DEFAULT en el CREATE TABLE del código no mueve nada en una base real que ya pasó por ahí).
    const info = db
      .query("INSERT INTO users (username, name, pass, created_at, terms_accepted_at, is_admin, birth_date, cover_color, cover_color2) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(username, name, hash, Date.now(), Date.now(), isFirst ? 1 : 0, birthDate, "#9AA3C4", "#17151F");
    const user = userById(Number(info.lastInsertRowid))!;
    const by = invites.ownerOf(b.invite);
    if (by && by !== user.id) {
      invites.join(user.id as number, by);
      notify(by, "joined", user.id as number);
      push(by, { t: "follow", from: { username: user.username, name: user.name } }); // enciende la campana al momento
    }
    return json({ user: selfUser(user) }, 201, { "Set-Cookie": createSession(user.id, isSecure(req), req) });
  });

  // ---------- invitar a amigos (server/invites.ts) ----------
  route("GET", "/api/me/invite", true, ({ me }) => json({ code: invites.codeOf(me.id), joined: invites.joinedWith(me.id).map((id) => userById(id)).filter((u): u is Row => !!u && !blockedEither(u.id, me.id)).map((u) => publicUser(u, me)) }));
  // Sin sesión: lo justo para que quien abre el enlace sepa quién le invita.
  route("GET", "/api/invites/:code", false, ({ params }) => {
    const u = userById(invites.ownerOf(params[0]) ?? 0);
    if (!u || u.suspended === 1) throw new HttpError(404, "Esta invitación ya no sirve");
    return json({ from: { username: u.username, name: u.name, photo: photoUrl(u.id, u.username) ? `/api/invites/${params[0]}/photo` : null } });
  });
  route("GET", "/api/invites/:code/photo", false, ({ params }) => {
    const owner = invites.ownerOf(params[0]) ?? 0;
    const small = (db.query("SELECT small FROM avatars WHERE user_id = ?").get(owner) as Row | null)?.small;
    if (small) return new Response(small as Uint8Array, { headers: { "Content-Type": "image/jpeg", "Cache-Control": "private, max-age=600", ...SECURITY_HEADERS } });
    const r = db.query("SELECT mime, data FROM avatars WHERE user_id = ?").get(owner) as Row | null;
    if (!r) throw new HttpError(404, "Sin foto");
    return new Response(r.data, { headers: { "Content-Type": r.mime, "Cache-Control": "private, max-age=600", ...SECURITY_HEADERS } });
  });

  // ---------- palabras ocultas (server/hidden-words.ts) ----------
  const hiddenWords = createHiddenWords(db);
  /** ¿Puede `me` etiquetar o mencionar a `u`? Lo decide `u` en Privacidad. Si no, su nombre queda como texto y no se le avisa. */
  const canTag = (u: Row, me: Row) => {
    if (u.id === me.id) return true;
    if (blockedEither(u.id, me.id) || u.tag_policy === "nobody") return false;
    return u.tag_policy !== "following" || !!db.query("SELECT 1 FROM follows WHERE follower_id = ? AND followed_id = ?").get(u.id, me.id);
  };
  route("GET", "/api/users/:username/taggable", true, ({ params, me }) => {
    const u = userByName(decodeURIComponent(params[0]));
    if (!u) throw new HttpError(404, "Esa persona no existe");
    return json({ ok: canTag(u, me) });
  });

  // ---------- personas silenciadas (server/quiet.ts) ----------
  const quiet = createQuiet(db);
  route("GET", "/api/me/quiet", true, ({ me }) => json({ people: quiet.list(me.id).map((q) => ({ user: publicUser(userById(q.id)!, me), posts: q.posts, stories: q.stories })) }));
  const quietTarget = (name: string, me: Row) => {
    const u = userByName(decodeURIComponent(name));
    if (!u) throw new HttpError(404, "Esa persona no existe");
    if (u.id === me.id) throw new HttpError(400, "No puedes silenciarte");
    return u;
  };
  route("GET", "/api/users/:username/quiet", true, ({ params, me }) => json(quiet.of(me.id, quietTarget(params[0], me).id as number)));
  route("PUT", "/api/users/:username/quiet", true, async ({ req, params, me }) => {
    const u = quietTarget(params[0], me);
    const b = await body(req);
    const change: { posts?: boolean; stories?: boolean } = {};
    for (const k of ["posts", "stories"] as const) {
      if (b[k] === undefined) continue;
      if (typeof b[k] !== "boolean") throw new HttpError(400, "Datos no válidos");
      change[k] = b[k];
    }
    return json(quiet.set(me.id, u.id as number, change));
  });
  route("GET", "/api/me/hidden-words", true, ({ me }) => json(hiddenWords.of(me.id)));
  route("PUT", "/api/me/hidden-words", true, async ({ req, me }) => json(hiddenWords.save(me.id, await body(req))));

  route("GET", "/api/health", false, () => json({ ok: true, time: Date.now() }));

  // ---------- actividad (lo que de verdad importa: te siguieron, comentaron o te mencionaron) ----------
  const NOTIF_PAGE = 20;
  route("GET", "/api/notifications", true, ({ url, me }) => {
    const offset = Math.max(0, Math.floor(Number(url.searchParams.get("offset") ?? 0)) || 0);
    const rows = db.query("SELECT * FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT ? OFFSET ?").all(me.id, NOTIF_PAGE + 1, offset) as Row[];
    const hasMore = rows.length > NOTIF_PAGE;
    const items = rows
      .slice(0, NOTIF_PAGE)
      .map((n) => {
        const actor = userById(n.actor_id as number);
        if (!actor || blockedEither(actor.id, me.id)) return null; // quien bloqueaste, o cuenta ya borrada: no vuelve a aparecer
        const type = n.type as string;
        let post: { id: number; kind: string; media: string | null; thumbV?: number } | null = null;
        if (n.post_id != null && (type === "comment" || type === "mention" || type === "react" || type === "repost" || type === "tag" || type === "collab" || type === "collabok" || type === "pollend")) {
          const p = db.query("SELECT id, kind, hidden, archived FROM posts WHERE id = ?").get(n.post_id) as Row | null;
          if (p && !p.hidden && !p.archived) {
            post = { id: p.id as number, kind: p.kind as string, media: p.kind === "text" ? null : `/api/posts/${p.id}/media` };
            // versión de la miniatura: la notificación la usa para una foto de 50 px, no la original
            if (p.kind === "image") post.thumbV = num("SELECT COALESCE(MAX(thumb_v), 0) AS n FROM post_images WHERE post_id = ? AND position = 0", p.id as number);
          }
        }
        let story: { id: number; kind: string; media: string | null } | null = null;
        if (n.post_id != null && (type === "storymention" || type === "storyreact" || type === "storyvote" || type === "storyrepost" || type === "storychain")) {
          const s = db.query("SELECT id, kind, expires_at, shared_post_id FROM stories WHERE id = ?").get(n.post_id) as Row | null;
          const live = !!s && (s.expires_at as number) > Date.now();
          if (s && live && s.kind === "post") {
            // comparte una publicación: no tiene foto propia, enseña la de la publicación (si aún la puede ver)
            const p = db.query("SELECT id, kind FROM posts WHERE id = ? AND hidden = 0 AND archived = 0").get(s.shared_post_id as number | null) as Row | null;
            const pic = p && p.kind !== "text" && canSeePost(p.id as number, me) ? `/api/posts/${p.id}/media` : null;
            story = { id: s.id as number, kind: pic ? (p!.kind as string) : "text", media: pic };
          } else if (s && live) story = { id: s.id as number, kind: s.kind as string, media: s.kind === "text" ? null : `/api/stories/${s.id}/${s.kind === "video" ? "video" : "image"}` };
        }
        let commentBody: string | null = null;
        // 22-dic: una mención ahora también puede venir de dentro de un comentario (no solo del pie
        // de foto) — si la trae, se muestra el texto igual que ya se hacía para "comment".
        if ((type === "comment" || type === "mention") && n.comment_id != null) {
          const cm = db.query("SELECT body FROM comments WHERE id = ?").get(n.comment_id) as Row | null;
          commentBody = cm ? (cm.body as string) : null;
        }
        let group: { id: string; name: string; channelId?: string; channelName?: string; roleName?: string; roleColor?: string } | null = null;
        if ((type === "grouprole" || type === "groupmention" || type === "eventsoon" || type === "award" || type === "reminder") && n.note_text) {
          try { group = JSON.parse(n.note_text as string); } catch { group = null; }
        }
        let remind: ReturnType<typeof reminders.find> = null;
        if (type === "reminder") {
          const ref = group as unknown as Ref | null;
          remind = ref && reminders.find(ref.group ? "group" : "chat", ref.message, me.id);
          if (!remind) return null; // el mensaje se borró: el recordatorio se va con él
        }
        return {
          id: n.id as number,
          type,
          ...(type === "pollend" ? { mine: actor.id === me.id } : {}),
          ...(remind ? { remind: { ...remind.ref, body: remind.body, mine: remind.sender === me.id } } : {}),
          actor: publicUser(actor, me),
          ...(type === "follow" || type === "joined" ? { following: isFollowing(me.id, actor.id) } : {}),
          post,
          ...(type === "collab" ? { pending: !!db.query("SELECT 1 FROM post_collabs WHERE post_id = ? AND user_id = ? AND accepted = 0").get(n.post_id, me.id) } : {}),
          story,
          group,
          commentBody,
          noteText: type === "mention" || type === "reachlevel" ? (n.note_text as string | null) ?? null : null,
          groupCount: n.group_count as number,
          at: n.created_at as number,
          read: n.read_at != null,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
    return json({ items, next: hasMore ? offset + NOTIF_PAGE : null });
  });
  // Igual que en la lista: lo de quien bloqueaste no cuenta como pendiente (si no, el número de la
  // campana no cuadraría con lo que de verdad se ve al entrar en "Actividad").
  route("GET", "/api/notifications/unread-count", true, ({ me }) => {
    // Cuenta por autor (no trae cada aviso) y descarta a quien bloqueaste: el mismo resultado, con menos filas.
    const byActor = db.query("SELECT actor_id, COUNT(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL GROUP BY actor_id").all(me.id) as Row[];
    const count = byActor.reduce((sum, r) => sum + (blockedEither(r.actor_id as number, me.id) ? 0 : (r.n as number)), 0);
    return json({ count });
  });
  route("POST", "/api/notifications/read-all", true, ({ me }) => {
    db.query("UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL").run(Date.now(), me.id);
    return json({ ok: true });
  });

  // Errores que la app detecta en el navegador. Sin datos personales: solo el mensaje, la pantalla (sin parámetros) y la hora.
  route("POST", "/api/errors", false, async ({ req, server }) => {
    if (!errorLimit(clientIp(req, server))) throw new HttpError(429, "Demasiados avisos");
    const b = await body(req);
    const message = text(b.message, 300);
    if (!message) throw new HttpError(400, "Falta el mensaje");
    const route = text(b.route, 60).replace(/\/[^/#?]*\d[^/#?]*/g, "/…"); // quita identificadores
    db.query("INSERT INTO client_errors (message, detail, route, created_at) VALUES (?, ?, ?, ?)").run(message, text(b.detail, 500), route, Date.now());
    db.query("DELETE FROM client_errors WHERE id <= (SELECT MAX(id) FROM client_errors) - 2000").run(); // guarda solo los últimos 2000
    return json({ ok: true }, 201);
  });

  route("POST", "/api/login", false, async ({ req, server }) => {
    if (!authLimit(clientIp(req, server))) throw new HttpError(429, "Demasiados intentos, espera un minuto");
    const b = await body(req);
    const user = userByName(text(b.username, 20));
    const password = typeof b.password === "string" ? b.password : "";
    const ok = await Bun.password.verify(password, user ? user.pass : dummyHash);
    if (!user || !ok) throw new HttpError(401, "Usuario o contraseña incorrectos");
    if (!security.secondStep(user, b.code)) return json({ needsCode: true });
    return json({ user: selfUser(user) }, 200, { "Set-Cookie": createSession(user.id, isSecure(req), req) });
  });

  const accounts = createAccounts({ db, route, json, body, HttpError, getCookie, isSecure, publicUser, days: SESSION_DAYS });
  route("POST", "/api/logout", false, ({ req }) => accounts.leave(req));

  route("GET", "/api/me", false, ({ req }) => {
    const me = authUser(req);
    return json({ user: me ? selfUser(me) : null });
  });

  route("PATCH", "/api/me", true, async ({ req, me }) => {
    const b = await body(req);
    const name = b.name === undefined ? me.name : text(b.name, 40);
    if (!name) throw new HttpError(400, "El nombre no puede estar vacío");
    const bio = b.bio === undefined ? me.bio : text(b.bio, 160);
    const frame = b.frame === undefined ? me.frame : b.frame;
    const fr = byId(FRAMES, frame);
    if (!fr) throw new HttpError(400, "Marco no válido");
    if (frame === "photo" && !frameVersion(me.id)) throw new HttpError(400, "Primero sube una imagen para tu marco");
    if (frame !== me.frame && fr.tier > premiumTier(me) && !ownsItem(db, me.id, "frame", fr.id)) throw new HttpError(403, `Este marco es parte de ${TIER_NAMES[fr.tier]}`);
    let style = me.cover_style;
    let color = me.cover_color;
    let color2 = me.cover_color2;
    if (b.cover !== undefined) {
      const c = (b.cover ?? {}) as Row;
      if (c.style !== undefined) {
        if (!COVER_STYLES.includes(c.style)) throw new HttpError(400, "Portada no válida");
        if (c.style === "photo" && !coverVersion(me.id)) throw new HttpError(400, "Primero sube una imagen para tu portada");
        if (c.style === "video" && bg.getView("profile", String(me.id)).kind !== "video") throw new HttpError(400, "Primero sube un vídeo para tu portada");
        if (c.style !== me.cover_style && (byId(COVERS, c.style)?.tier ?? 0) > premiumTier(me) && !ownsItem(db, me.id, "cover", c.style)) throw new HttpError(403, "Esta portada es parte de Premium");
        style = c.style;
      }
      if (c.color !== undefined) {
        if (typeof c.color !== "string" || !HEX_RE.test(c.color)) throw new HttpError(400, "Color no válido");
        color = c.color.toUpperCase();
      }
      // Segundo color del dúo (ver COVER_DUOS en el cliente); si solo llega `color`, el secundario
      // no cambia, para no romper a quien todavía mande el formato viejo de un color.
      if (c.color2 !== undefined) {
        if (typeof c.color2 !== "string" || !HEX_RE.test(c.color2)) throw new HttpError(400, "Color secundario no válido");
        color2 = c.color2.toUpperCase();
      }
    }
    let showOnline = me.show_online;
    let receipts = me.read_receipts;
    let visibility = me.profile_visibility;
    let ghost = me.ghost;
    let achievements = me.show_achievements;
    let messagePolicy = (me.message_policy as string) || "everyone";
    let tagPolicy = (me.tag_policy as string) || "everyone";
    if (b.privacy !== undefined) {
      const p = (b.privacy ?? {}) as Row;
      if (p.showOnline !== undefined) {
        if (typeof p.showOnline !== "boolean") throw new HttpError(400, "Ajuste no válido");
        showOnline = p.showOnline ? 1 : 0;
      }
      if (p.readReceipts !== undefined) {
        if (typeof p.readReceipts !== "boolean") throw new HttpError(400, "Ajuste no válido");
        receipts = p.readReceipts ? 1 : 0;
      }
      if (p.ghost !== undefined) {
        if (typeof p.ghost !== "boolean") throw new HttpError(400, "Ajuste no válido");
        ghost = p.ghost ? 1 : 0;
      }
      if (p.achievements !== undefined) {
        if (typeof p.achievements !== "boolean") throw new HttpError(400, "Ajuste no válido");
        achievements = p.achievements ? 1 : 0;
      }
      if (p.profile !== undefined) {
        if (!PROFILE_VISIBILITY.includes(p.profile)) throw new HttpError(400, "Ajuste no válido");
        visibility = p.profile;
      }
      if (p.messagePolicy !== undefined) {
        if (!MESSAGE_POLICIES.includes(p.messagePolicy)) throw new HttpError(400, "Ajuste no válido");
        messagePolicy = p.messagePolicy;
      }
      if (p.tagPolicy !== undefined) {
        if (!TAG_POLICIES.includes(p.tagPolicy)) throw new HttpError(400, "Ajuste no válido");
        tagPolicy = p.tagPolicy;
      }
    }
    let theme = me.theme_tag;
    if (b.theme !== undefined) {
      if (b.theme !== null && b.theme !== "" && !THEME_IDS.includes(b.theme)) throw new HttpError(400, "Tema no válido");
      theme = b.theme || "";
    }
    let purpose = me.purpose;
    let purposeData = me.purpose_data;
    if (b.purpose !== undefined) {
      if (b.purpose !== null && b.purpose !== "" && !PURPOSE_IDS.includes(b.purpose)) throw new HttpError(400, "Propósito no válido");
      purpose = b.purpose || "";
      if (!purpose) purposeData = "{}"; // sin propósito, no se arrastran datos sueltos
      // Cambiar a otro propósito sin mandar sus datos: no se arrastran los campos del anterior
      // (si no, la tarjeta del perfil mostraría datos de un propósito que ya no es el tuyo).
      else if (purpose !== me.purpose && b.purposeData === undefined) purposeData = "{}";
    }
    if (b.purposeData !== undefined) {
      const p = byPurpose(purpose);
      if (!p) throw new HttpError(400, "Primero elige un propósito de cuenta");
      const raw = (b.purposeData ?? {}) as Row;
      const out: Row = {};
      if (p.custom) {
        const items = Array.isArray(raw.items) ? raw.items : [];
        const outItems: Row[] = [];
        for (const it of items) {
          const key = text((it as Row)?.key, CUSTOM_KEY_MAX);
          const value = text((it as Row)?.value, CUSTOM_VALUE_MAX);
          if (key && value) outItems.push({ key, value });
          if (outItems.length >= CUSTOM_PURPOSE_MAX) break;
        }
        out.items = outItems;
      } else {
        for (const f of p.fields) {
          const v = text(raw[f.key], f.max);
          if (v) out[f.key] = v;
        }
      }
      purposeData = JSON.stringify(out);
    }
    let accountType = (me.account_type as string) || "personal";
    if (b.accountType !== undefined) {
      if (!ACCOUNT_TYPES.includes(b.accountType)) throw new HttpError(400, "Tipo de cuenta no válido");
      accountType = b.accountType;
    }
    const pronouns = b.pronouns === undefined ? me.pronouns : text(b.pronouns, 20);
    const links = b.links === undefined ? linksOf(me) : parseLinks(b.links, text);
    if (!links) throw new HttpError(400, "Revisa los enlaces: hasta 5, y con una dirección web válida (por ejemplo, miweb.es)");
    db.query("UPDATE users SET pronouns = ?, links = ? WHERE id = ?").run(pronouns, JSON.stringify(links), me.id);
    db.query("UPDATE users SET name = ?, bio = ?, frame = ?, cover_style = ?, cover_color = ?, cover_color2 = ?, show_online = ?, read_receipts = ?, profile_visibility = ?, ghost = ?, show_achievements = ?, theme_tag = ?, purpose = ?, purpose_data = ?, account_type = ?, message_policy = ?, tag_policy = ? WHERE id = ?").run(name, bio, frame, style, color, color2, showOnline, receipts, visibility, ghost, achievements, theme, purpose, purposeData, accountType, messagePolicy, tagPolicy, me.id);
    if (b.notices !== undefined) {
      const off = changeOff(me.notices_off, b.notices);
      if (off === null) throw new HttpError(400, "Ajuste no válido");
      db.query("UPDATE users SET notices_off = ? WHERE id = ?").run(off, me.id);
    }
    if (showOnline !== me.show_online) notifyPresence(me.id);
    return json({ user: selfUser(userById(me.id)!) });
  });

  /** Borrar la cuenta y todos sus datos (lo pide Google Play). Pide la contraseña para evitar borrados por error o robo de sesión. */
  route("DELETE", "/api/me", true, async ({ req, me, server }) => {
    if (!authLimit(clientIp(req, server))) throw new HttpError(429, "Demasiados intentos, espera un minuto");
    const b = await body(req);
    const password = typeof b.password === "string" ? b.password : "";
    if (!(await Bun.password.verify(password, me.pass))) throw new HttpError(403, "La contraseña no es correcta");
    groupsApi.leaveAllVoiceEverywhere(me.id); // avisar a quien siguiera con ella en una llamada, antes de que la cascada borre las filas
    calls.endAll(me.id); // igual, pero para una llamada 1 a 1 en curso
    db.transaction(() => {
      // los grupos que lideraba pasan a la persona más antigua; si no queda nadie, se cierran
      for (const g of db.query("SELECT id FROM groups WHERE owner_id = ?").all(me.id) as Row[]) {
        const next = db.query("SELECT user_id FROM group_members WHERE group_id = ? AND user_id != ? ORDER BY joined_at, user_id LIMIT 1").get(g.id, me.id) as Row | null;
        if (next) db.query("UPDATE groups SET owner_id = ? WHERE id = ?").run(next.user_id, g.id);
        else db.query("DELETE FROM groups WHERE id = ?").run(g.id);
      }
      db.query("DELETE FROM messages WHERE a = ?1 OR b = ?1").run(me.id);
      db.query("DELETE FROM pair_pets WHERE a = ?1 OR b = ?1").run(me.id);
      db.query("DELETE FROM notifications WHERE user_id = ?1 OR actor_id = ?1").run(me.id); // esta tabla no tiene FK (se añadió después); si no se borra a mano, los ids reciclados pueden heredar avisos de otra persona
      db.query("DELETE FROM users WHERE id = ?").run(me.id); // el resto se borra en cascada (sesiones, foto, bloqueos, visitas, denuncias, grupos…)
    })();
    for (const ws of sockets.get(me.id) ?? []) {
      try {
        ws.close();
      } catch {}
    }
    sockets.delete(me.id);
    return json({ ok: true }, 200, { "Set-Cookie": "session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0" });
  });

  // Descargar una copia de lo propio (perfil, publicaciones, destacadas y conexiones). Solo datos de
  // la propia cuenta: sin contraseña, sin mensajes privados de otras personas ni datos de terceros.
  route("GET", "/api/me/export", true, ({ me }) => {
    const posts = (db.query("SELECT id, kind, caption, location, created_at FROM posts WHERE user_id = ? ORDER BY created_at DESC").all(me.id) as Row[])
      .map((p) => ({ id: p.id, kind: p.kind, caption: p.caption, location: p.location ?? "", createdAt: new Date(p.created_at as number).toISOString() }));
    const highlights = (db.query("SELECT id, title, created_at FROM highlights WHERE user_id = ? ORDER BY id DESC").all(me.id) as Row[])
      .map((h) => ({ id: h.id, title: h.title, createdAt: new Date(h.created_at as number).toISOString() }));
    const following = (db.query("SELECT u.username FROM follows f JOIN users u ON u.id = f.followed_id WHERE f.follower_id = ? ORDER BY u.username").all(me.id) as Row[]).map((r) => r.username);
    const followers = (db.query("SELECT u.username FROM follows f JOIN users u ON u.id = f.follower_id WHERE f.followed_id = ? ORDER BY u.username").all(me.id) as Row[]).map((r) => r.username);
    const exported = {
      exportedAt: new Date().toISOString(),
      profile: { username: me.username, name: me.name, bio: me.bio ?? "", pronouns: me.pronouns, links: linksOf(me), createdAt: new Date(me.created_at as number).toISOString() },
      posts,
      highlights,
      following,
      followers,
    };
    return new Response(JSON.stringify(exported, null, 2), {
      headers: { "Content-Type": "application/json; charset=utf-8", "Content-Disposition": `attachment; filename="shuji-mis-datos-${me.username}.json"`, "Cache-Control": "private, no-store" },
    });
  });

  route("PUT", "/api/me/avatar", true, async ({ req, me }) => {
    if (!photoLimit(String(me.id))) throw new HttpError(429, "Has cambiado la foto muchas veces, espera un poco");
    if (Number(req.headers.get("content-length") ?? 0) > AVATAR_MAX_BYTES) throw new HttpError(413, "La foto pesa demasiado (máximo 512 KB)");
    const bytes = new Uint8Array(await req.arrayBuffer());
    if (bytes.length === 0) throw new HttpError(400, "No se recibió ninguna foto");
    if (bytes.length > AVATAR_MAX_BYTES) throw new HttpError(413, "La foto pesa demasiado (máximo 512 KB)");
    const info = imageInfo(bytes);
    if (!info) throw new HttpError(415, "Usa una imagen PNG, JPG o WebP");
    if (!info.w || !info.h || info.w > AVATAR_MAX_PX || info.h > AVATAR_MAX_PX) throw new HttpError(400, `La foto no puede pasar de ${AVATAR_MAX_PX} píxeles de lado`);
    db.query("INSERT INTO avatars (user_id, mime, data, ver) VALUES (?1, ?2, ?3, 1) ON CONFLICT(user_id) DO UPDATE SET mime = ?2, data = ?3, small = NULL, ver = avatars.ver + 1").run(me.id, info.mime, bytes);
    return json({ user: selfUser(userById(me.id)!) });
  });

  // Versión pequeña de la propia foto (JPEG, 256 px): la sube el cliente justo después de la original.
  // Sin el límite de cambios de foto: es un derivado de la foto ya subida, solo sustituye su propia copia (y tiene tamaño máximo).
  route("PUT", "/api/me/avatar/small", true, async ({ req, me }) => {
    if (!db.query("SELECT 1 FROM avatars WHERE user_id = ?").get(me.id)) throw new HttpError(409, "Primero sube tu foto");
    if (Number(req.headers.get("content-length") ?? 0) > AVATAR_SMALL_MAX_BYTES) throw new HttpError(413, "La miniatura pesa demasiado");
    const bytes = new Uint8Array(await req.arrayBuffer());
    if (bytes.length === 0) throw new HttpError(400, "No se recibió ninguna foto");
    if (bytes.length > AVATAR_SMALL_MAX_BYTES) throw new HttpError(413, "La miniatura pesa demasiado");
    if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) throw new HttpError(400, "La miniatura tiene que ser JPEG");
    db.query("UPDATE avatars SET small = ?, ver = ver + 1 WHERE user_id = ?").run(bytes, me.id);
    return json({ user: selfUser(userById(me.id)!) });
  });

  route("DELETE", "/api/me/avatar", true, ({ me }) => {
    db.query("DELETE FROM avatars WHERE user_id = ?").run(me.id);
    return json({ user: selfUser(userById(me.id)!) });
  });

  // ---------- portada con imagen propia (de la galería) ----------
  const COVER_MAX_BYTES = 700 * 1024;
  const COVER_MAX_PX = 2400;
  const coverLimit = makeLimiter(10, 3_600_000);
  route("PUT", "/api/me/cover", true, async ({ req, me }) => {
    if (!coverLimit(String(me.id))) throw new HttpError(429, "Has cambiado la portada muchas veces, espera un poco");
    if (Number(req.headers.get("content-length") ?? 0) > COVER_MAX_BYTES) throw new HttpError(413, "La imagen pesa demasiado (máximo 700 KB)");
    const bytes = new Uint8Array(await req.arrayBuffer());
    if (bytes.length === 0) throw new HttpError(400, "No se recibió ninguna imagen");
    if (bytes.length > COVER_MAX_BYTES) throw new HttpError(413, "La imagen pesa demasiado (máximo 700 KB)");
    const info = imageInfo(bytes);
    if (!info) throw new HttpError(415, "Usa una imagen PNG, JPG o WebP");
    if (!info.w || !info.h || info.w > COVER_MAX_PX || info.h > COVER_MAX_PX) throw new HttpError(400, `La imagen no puede pasar de ${COVER_MAX_PX} píxeles de lado`);
    db.query("INSERT INTO cover_images (user_id, mime, data, ver) VALUES (?1, ?2, ?3, 1) ON CONFLICT(user_id) DO UPDATE SET mime = ?2, data = ?3, ver = cover_images.ver + 1").run(me.id, info.mime, bytes);
    db.query("UPDATE users SET cover_style = 'photo' WHERE id = ?").run(me.id);
    return json({ user: selfUser(userById(me.id)!) });
  });

  route("DELETE", "/api/me/cover", true, ({ me }) => {
    db.query("DELETE FROM cover_images WHERE user_id = ?").run(me.id);
    db.query("UPDATE users SET cover_style = 'aurora' WHERE id = ? AND cover_style = 'photo'").run(me.id);
    return json({ user: selfUser(userById(me.id)!) });
  });

  route("GET", "/api/cover/:username", true, ({ params, me }) => {
    const u = userByName(params[0]);
    if (!u || (u.id !== me.id && (blockedEither(u.id, me.id) || !canSeeProfile(u, me)))) throw new HttpError(404, "No existe");
    const row = db.query("SELECT mime, data FROM cover_images WHERE user_id = ?").get(u.id) as Row | null;
    if (!row) throw new HttpError(404, "No existe");
    return new Response(row.data, { headers: { "Content-Type": row.mime, "Cache-Control": "private, max-age=86400", ...SECURITY_HEADERS } });
  });

  // ---------- portada en vídeo propio (14-dic: reutiliza el mismo almacenamiento que los fondos de
  // chat — "bg" se crea más abajo, pero estas rutas solo se ejecutan por petición, después de que
  // toda la app ya está montada, así que ya existe para entonces) ----------
  route("PUT", "/api/me/cover/video", true, async ({ req, me }) => {
    const up = await bg.readUpload(req, "video");
    bg.setVideo("profile", String(me.id), up.mime, up.ext, up.bytes, me.id);
    db.query("UPDATE users SET cover_style = 'video' WHERE id = ?").run(me.id);
    return json({ user: selfUser(userById(me.id)!) });
  });
  route("DELETE", "/api/me/cover/video", true, ({ me }) => {
    bg.clear("profile", String(me.id));
    db.query("UPDATE users SET cover_style = 'aurora' WHERE id = ? AND cover_style = 'video'").run(me.id);
    return json({ user: selfUser(userById(me.id)!) });
  });
  route("GET", "/api/bg/profile/:skey/media", true, ({ req, me, params }) => {
    const u = userById(Number(params[0]));
    if (!u || (u.id !== me.id && (blockedEither(u.id, me.id) || !canSeeProfile(u, me)))) throw new HttpError(404, "No existe");
    return bg.mediaResponse(req, "profile", String(u.id));
  });

  // ---------- marco de la foto con imagen propia (mismo patrón que la portada; gratis, como el icono/portada de un grupo) ----------
  const FRAME_MAX_BYTES = 400 * 1024;
  const FRAME_MAX_PX = 1024;
  const frameLimit = makeLimiter(10, 3_600_000);
  route("PUT", "/api/me/frame-image", true, async ({ req, me }) => {
    if (!frameLimit(String(me.id))) throw new HttpError(429, "Has cambiado el marco muchas veces, espera un poco");
    if (Number(req.headers.get("content-length") ?? 0) > FRAME_MAX_BYTES) throw new HttpError(413, `La imagen pesa demasiado (máximo ${FRAME_MAX_BYTES / 1024} KB)`);
    const bytes = new Uint8Array(await req.arrayBuffer());
    if (bytes.length === 0) throw new HttpError(400, "No se recibió ninguna imagen");
    if (bytes.length > FRAME_MAX_BYTES) throw new HttpError(413, `La imagen pesa demasiado (máximo ${FRAME_MAX_BYTES / 1024} KB)`);
    const info = imageInfo(bytes);
    if (!info) throw new HttpError(415, "Usa una imagen PNG, JPG o WebP");
    if (!info.w || !info.h || info.w > FRAME_MAX_PX || info.h > FRAME_MAX_PX) throw new HttpError(400, `La imagen no puede pasar de ${FRAME_MAX_PX} píxeles de lado`);
    db.query("INSERT INTO frame_images (user_id, mime, data, ver) VALUES (?1, ?2, ?3, 1) ON CONFLICT(user_id) DO UPDATE SET mime = ?2, data = ?3, ver = frame_images.ver + 1").run(me.id, info.mime, bytes);
    db.query("UPDATE users SET frame = 'photo' WHERE id = ?").run(me.id);
    return json({ user: selfUser(userById(me.id)!) });
  });

  route("DELETE", "/api/me/frame-image", true, ({ me }) => {
    db.query("DELETE FROM frame_images WHERE user_id = ?").run(me.id);
    db.query("UPDATE users SET frame = 'ring' WHERE id = ? AND frame = 'photo'").run(me.id);
    return json({ user: selfUser(userById(me.id)!) });
  });

  route("GET", "/api/frame-image/:username", true, ({ params, me }) => {
    const u = userByName(params[0]);
    if (!u || (u.id !== me.id && (blockedEither(u.id, me.id) || !canSeeProfile(u, me)))) throw new HttpError(404, "No existe");
    const row = db.query("SELECT mime, data FROM frame_images WHERE user_id = ?").get(u.id) as Row | null;
    if (!row) throw new HttpError(404, "No existe");
    return new Response(row.data, { headers: { "Content-Type": row.mime, "Cache-Control": "private, max-age=86400", ...SECURITY_HEADERS } });
  });

  route("GET", "/api/avatar/:username", true, ({ params, me, url }) => {
    const u = userByName(params[0]);
    if (!u || (u.id !== me.id && (blockedEither(u.id, me.id) || !canSeeProfile(u, me)))) throw new HttpError(404, "No existe");
    // La versión pequeña (la que piden las listas) no lee la foto completa.
    const small = url.searchParams.get("s") === "1" ? (db.query("SELECT small FROM avatars WHERE user_id = ?").get(u.id) as Row | null)?.small : null;
    if (small) return new Response(small as Uint8Array, { headers: { "Content-Type": "image/jpeg", "Cache-Control": "private, max-age=86400", ...SECURITY_HEADERS } });
    const row = db.query("SELECT mime, data FROM avatars WHERE user_id = ?").get(u.id) as Row | null;
    if (!row) throw new HttpError(404, "No existe");
    return new Response(row.data, { headers: { "Content-Type": row.mime, "Cache-Control": "private, max-age=86400", ...SECURITY_HEADERS } });
  });

  route("GET", "/api/users", true, ({ url, me }) => {
    const q = foldText(text(url.searchParams.get("q"), 30)).replace(/[%_\\]/g, "");
    if (q.length < 2) return json({ users: [] });
    const rows = db
      .query(
        `SELECT * FROM users WHERE id != ?1 AND (username LIKE ?2 ESCAPE '\\' OR ${foldSql("name")} LIKE ?3 ESCAPE '\\')
         AND id NOT IN (SELECT blocked_id FROM blocks WHERE blocker_id = ?1) AND id NOT IN (SELECT blocker_id FROM blocks WHERE blocked_id = ?1)
         ORDER BY (promoted_until IS NOT NULL AND promoted_until > ?4) DESC, username LIMIT 12`,
      )
      .all(me.id, q + "%", "%" + q + "%", Date.now()) as Row[];
    return json({ users: rows.map((r) => publicUser(r, me)) });
  });

  // ---------- gente que quizás conozcas: por amigos en común o grupos en común (gratis, sin nada externo) ----------
  route("GET", "/api/users/suggestions", true, ({ me }) => {
    const rows = db
      .query(
        `SELECT u.*, COALESCE(mf.cnt, 0) AS mutual_follows, COALESCE(sg.cnt, 0) AS shared_groups
         FROM users u
         LEFT JOIN (
           SELECT f2.followed_id AS id, COUNT(*) AS cnt
           FROM follows f1 JOIN follows f2 ON f2.follower_id = f1.followed_id
           WHERE f1.follower_id = ?1
           GROUP BY f2.followed_id
         ) mf ON mf.id = u.id
         LEFT JOIN (
           SELECT gm2.user_id AS id, COUNT(*) AS cnt
           FROM group_members gm1 JOIN group_members gm2 ON gm2.group_id = gm1.group_id
           WHERE gm1.user_id = ?1
           GROUP BY gm2.user_id
         ) sg ON sg.id = u.id
         WHERE u.id != ?1
           AND u.id NOT IN (SELECT followed_id FROM follows WHERE follower_id = ?1)
           AND u.id NOT IN (SELECT blocked_id FROM blocks WHERE blocker_id = ?1)
           AND u.id NOT IN (SELECT blocker_id FROM blocks WHERE blocked_id = ?1)
           AND (COALESCE(mf.cnt, 0) > 0 OR COALESCE(sg.cnt, 0) > 0)
         ORDER BY (COALESCE(mf.cnt, 0) * 2 + COALESCE(sg.cnt, 0)) DESC, u.id DESC
         LIMIT 20`,
      )
      .all(me.id) as Row[];
    const sampleMutual = (uid: number) =>
      (db
        .query(
          `SELECT u2.name AS name FROM follows f1
           JOIN follows f2 ON f2.follower_id = f1.followed_id AND f2.followed_id = ?2
           JOIN users u2 ON u2.id = f1.followed_id
           WHERE f1.follower_id = ?1 LIMIT 1`,
        )
        .get(me.id, uid) as Row | null)?.name as string | undefined;
    const sampleGroup = (uid: number) =>
      (db
        .query(
          `SELECT g.name AS name FROM group_members gm1
           JOIN group_members gm2 ON gm2.group_id = gm1.group_id AND gm2.user_id = ?2
           JOIN groups g ON g.id = gm1.group_id
           WHERE gm1.user_id = ?1 LIMIT 1`,
        )
        .get(me.id, uid) as Row | null)?.name as string | undefined;
    // Perfiles que pagaron por promocionarse: aparecen primero, marcados "Patrocinado" — hasta 3,
    // sin importar si hay o no conexión en común (eso es justamente lo que compran: alcance fuera
    // de su red). No pisan ni duplican a quien ya saliera por conexión real.
    // Quien te invitó va primero, hasta que le sigas.
    const by = userById(invites.inviterOf(me.id) ?? 0);
    const host = by && !isFollowing(me.id, by.id) && !blockedEither(by.id, me.id) ? by : null;
    if (host) rows.splice(0, rows.length, ...rows.filter((r) => r.id !== host.id));
    const alreadyShown = new Set([...rows.map((r) => r.id as number), ...(host ? [host.id as number] : [])]);
    const sponsoredRows = (db
      .query(
        `SELECT * FROM users WHERE id != ?1 AND promoted_until IS NOT NULL AND promoted_until > ?2
         AND id NOT IN (SELECT followed_id FROM follows WHERE follower_id = ?1)
         AND id NOT IN (SELECT blocked_id FROM blocks WHERE blocker_id = ?1)
         AND id NOT IN (SELECT blocker_id FROM blocks WHERE blocked_id = ?1)
         ORDER BY promoted_until DESC LIMIT 3`,
      )
      .all(me.id, Date.now()) as Row[]).filter((r) => !alreadyShown.has(r.id as number));
    return json({
      suggestions: [
        ...(host ? [{ user: publicUser(host, me), mutualFollows: 0, sharedGroups: 0, sampleMutual: null, sampleGroup: null, invitedYou: true }] : []),
        ...sponsoredRows.map((r) => ({ user: publicUser(r, me), mutualFollows: 0, sharedGroups: 0, sampleMutual: null, sampleGroup: null })),
        ...rows.map((r) => ({
          user: publicUser(r, me),
          mutualFollows: r.mutual_follows as number,
          sharedGroups: r.shared_groups as number,
          sampleMutual: (r.mutual_follows as number) > 0 ? (sampleMutual(r.id as number) ?? null) : null,
          sampleGroup: (r.shared_groups as number) > 0 ? (sampleGroup(r.id as number) ?? null) : null,
        })),
      ],
    });
  });

  route("GET", "/api/users/:username", true, ({ params, me }) => {
    const u = userByName(decodeURIComponent(params[0]));
    if (!u || hasBlocked(u.id, me.id)) throw new HttpError(404, "No encontramos a esa persona");
    const blockedByMe = hasBlocked(me.id, u.id);
    // Visita al perfil: no cuenta la propia, ni la de quien está en modo fantasma, ni si hay un bloqueo.
    // 24-dic: se avisa en "Actividad" solo la primera vez que esta persona concreta visita este
    // perfil — se mira si la fila ya existía ANTES de guardar esta visita, no después (el UPSERT de
    // abajo sucede siempre, así que mirar después nunca distinguiría primera vez de repetida).
    if (u.id !== me.id && me.ghost !== 1 && !blockedByMe) {
      const firstVisit = !db.query("SELECT 1 FROM profile_visits WHERE profile_id = ? AND visitor_id = ?").get(u.id, me.id);
      db.query(
        "INSERT INTO profile_visits (profile_id, visitor_id, last_at, count) VALUES (?1, ?2, ?3, 1) ON CONFLICT (profile_id, visitor_id) DO UPDATE SET last_at = ?3, count = count + 1",
      ).run(u.id, me.id, Date.now());
      if (firstVisit) {
        push(u.id, { t: "visit", from: { username: me.username, name: me.name } });
        notify(u.id, "visit", me.id);
      }
    }
    return json({ user: { ...publicUser(u, me), level: personLevel(u.id), blocked: blockedByMe } });
  });

  // ---------- vitrina de logros: junta insignias y roles de todos los grupos en un solo sitio ----------
  route("GET", "/api/users/:username/vitrina", true, ({ params, me }) => {
    const u = userByName(decodeURIComponent(params[0]));
    if (!u || hasBlocked(u.id, me.id) || hasBlocked(me.id, u.id)) throw new HttpError(404, "No encontramos a esa persona");
    const mine = u.id === me.id;
    if (!mine && u.show_achievements === 0) return json({ level: personLevel(u.id).level, badges: [], roles: [], pins: [], mine, hidden: true });
    const badges = db
      .query(
        `SELECT gb.id, gb.name, gb.emoji, gb.color, g.id AS group_id, g.name AS group_name, ga.created_at
         FROM group_awards ga
         JOIN group_badges gb ON gb.id = ga.badge_id
         JOIN groups g ON g.id = ga.group_id
         JOIN group_members gm ON gm.group_id = ga.group_id AND gm.user_id = ga.user_id
         WHERE ga.user_id = ?
         ORDER BY ga.created_at DESC`,
      )
      .all(u.id) as Row[];
    const roles = db
      .query(
        `SELECT gr.id, gr.name, gr.color, g.id AS group_id, g.name AS group_name
         FROM group_member_roles gmr
         JOIN group_roles gr ON gr.id = gmr.role_id
         JOIN groups g ON g.id = gmr.group_id
         JOIN group_members gm ON gm.group_id = gmr.group_id AND gm.user_id = gmr.user_id
         WHERE gmr.user_id = ?
         ORDER BY gr.pos ASC`,
      )
      .all(u.id) as Row[];
    let pins: string[] = [];
    try {
      const parsed = JSON.parse((u.vitrina_pins as string) || "[]");
      if (Array.isArray(parsed)) pins = parsed.filter((x) => typeof x === "string");
    } catch {}
    return json({
      level: personLevel(u.id).level,
      badges: badges.map((b) => ({ key: `b:${b.id}`, name: b.name, emoji: b.emoji, color: b.color, groupId: b.group_id as number, groupName: b.group_name as string, at: b.created_at as number })),
      roles: roles.map((r) => ({ key: `r:${r.group_id}:${r.id}`, name: r.name, color: r.color, groupId: r.group_id as number, groupName: r.group_name as string })),
      pins,
      mine,
      hidden: false,
    });
  });

  route("PUT", "/api/me/vitrina-pins", true, async ({ req, me }) => {
    const b = await body(req);
    if (!Array.isArray(b.pins)) throw new HttpError(400, "Lista no válida");
    const seen = new Set<string>();
    const pins: string[] = [];
    for (const raw of b.pins) {
      if (typeof raw !== "string" || seen.has(raw)) continue;
      const mBadge = /^b:(\d+)$/.exec(raw);
      const mRole = /^r:(\d+):(\d+)$/.exec(raw);
      if (mBadge) {
        const ok = db.query("SELECT 1 FROM group_awards WHERE badge_id = ? AND user_id = ?").get(Number(mBadge[1]), me.id);
        if (!ok) continue;
      } else if (mRole) {
        const ok = db.query("SELECT 1 FROM group_member_roles WHERE group_id = ? AND role_id = ? AND user_id = ?").get(Number(mRole[1]), Number(mRole[2]), me.id);
        if (!ok) continue;
      } else continue;
      seen.add(raw);
      pins.push(raw);
      if (pins.length >= 6) break;
    }
    db.query("UPDATE users SET vitrina_pins = ? WHERE id = ?").run(JSON.stringify(pins), me.id);
    return json({ pins });
  });

  // ---------- bloquear y denunciar ----------
  route("POST", "/api/users/:username/block", true, ({ me, params }) => {
    const u = userByName(decodeURIComponent(params[0]));
    if (!u) throw new HttpError(404, "No encontramos a esa persona");
    if (u.id === me.id) throw new HttpError(400, "No puedes bloquearte a ti mismo");
    db.query("INSERT OR IGNORE INTO blocks (blocker_id, blocked_id, created_at) VALUES (?, ?, ?)").run(me.id, u.id, Date.now());
    notifyPresence(me.id);
    return json({ blocked: true });
  });

  route("DELETE", "/api/users/:username/block", true, ({ me, params }) => {
    const u = userByName(decodeURIComponent(params[0]));
    if (!u) throw new HttpError(404, "No encontramos a esa persona");
    db.query("DELETE FROM blocks WHERE blocker_id = ? AND blocked_id = ?").run(me.id, u.id);
    notifyPresence(me.id);
    return json({ blocked: false });
  });

  route("GET", "/api/blocks", true, ({ me }) => {
    const rows = db.query("SELECT blocked_id, created_at FROM blocks WHERE blocker_id = ? ORDER BY created_at DESC").all(me.id) as Row[];
    const users = rows.flatMap((r) => {
      const u = userById(r.blocked_id as number);
      return u ? [{ username: u.username, name: u.name, since: r.created_at }] : [];
    });
    return json({ blocks: users });
  });

  route("POST", "/api/reports", true, async ({ req, me }) => {
    if (!reportLimit(String(me.id))) throw new HttpError(429, "Has enviado muchas denuncias seguidas, espera un poco");
    const b = await body(req);
    const target = userByName(text(b.username, 20));
    if (!target) throw new HttpError(404, "No encontramos a esa persona");
    if (target.id === me.id) throw new HttpError(400, "No puedes denunciarte a ti mismo");
    if (!REPORT_REASONS.includes(b.reason)) throw new HttpError(400, "Elige un motivo");
    let messageId: number | null = null;
    let messageBody: string | null = null;
    if (b.messageId !== undefined && b.messageId !== null) {
      const [x, y] = pair(me.id, target.id);
      const m = db.query("SELECT * FROM messages WHERE id = ? AND a = ? AND b = ? AND sender = ?").get(Number(b.messageId) || 0, x, y, target.id) as Row | null;
      if (!m) throw new HttpError(400, "Ese mensaje no es de esa persona");
      messageId = m.id as number;
      messageBody = m.body as string;
    }
    db
      .query(
        "INSERT INTO reports (reporter_id, target_id, message_id, message_body, reason, detail, created_at, target_kind, content_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .run(me.id, target.id, messageId, messageBody, b.reason, text(b.detail, 300), Date.now(), messageId ? "message" : "account", messageId);
    return json({ ok: true }, 201);
  });

  // ---------- panel de administración: ver y resolver denuncias ----------
  const mustBeAdmin = (me: Row) => {
    if (me.is_admin !== 1) throw new HttpError(403, "No tienes acceso a la administración");
  };
  // 21-dic, ampliación pedida directamente ("el sistema de administración tiene que estar más
  // avanzado... tienen que haber pruebas y cosas... se tiene que ver a fondo y resolver a fondo"):
  // cada denuncia ahora llega con todo el contexto que hace falta para decidir sin tener que salir
  // del panel — a qué contenido apunta exactamente, si ese contenido sigue existiendo (y un enlace
  // para verlo tal cual), si lleva una foto guardada como prueba, cuántas denuncias más (abiertas o
  // ya resueltas) tiene encima esa misma cuenta, y si ya está suspendida.
  const num = (sql: string, ...args: any[]) => (db.query(sql).get(...args) as Row).n as number;
  function targetReportCount(targetId: number, excludeId: number) {
    return num("SELECT COUNT(*) AS n FROM reports WHERE target_id = ? AND id != ?", targetId, excludeId);
  }
  route("GET", "/api/admin/reports", true, ({ me, url }) => {
    mustBeAdmin(me);
    const status = url.searchParams.get("status") === "all" ? null : (url.searchParams.get("status") ?? "open");
    const userReports = (status ? db.query(`SELECT * FROM reports WHERE status = ? ORDER BY created_at DESC LIMIT 200`).all(status) : db.query(`SELECT * FROM reports ORDER BY created_at DESC LIMIT 200`).all()) as Row[];
    const groupReports = (
      status ? db.query(`SELECT * FROM group_reports WHERE status = ? ORDER BY created_at DESC LIMIT 200`).all(status) : db.query(`SELECT * FROM group_reports ORDER BY created_at DESC LIMIT 200`).all()
    ) as Row[];
    const items = [
      ...userReports.map((r) => {
        const reporter = userById(r.reporter_id as number);
        const target = userById(r.target_id as number);
        const targetKind = (r.target_kind as string) || "account";
        const contentId = r.content_id as number | null;
        let contentExists = false;
        let contentLink: string | null = null;
        if (targetKind === "post" && contentId != null) {
          contentExists = !!db.query("SELECT 1 FROM posts WHERE id = ?").get(contentId);
          contentLink = `#/post/${contentId}`;
        } else if (targetKind === "comment" && contentId != null) {
          const com = db.query("SELECT post_id FROM comments WHERE id = ?").get(contentId) as Row | null;
          contentExists = !!com;
          // 24-dic, pedido directo ("algo que te lleve y te enfoque directamente a lo que
          // denunciaron"): antes el enlace abría la publicación entera sin ir al comentario
          // concreto — con muchos comentarios, quien administra tenía que buscarlo a mano.
          if (com) contentLink = `#/post/${com.post_id}/comentario/${contentId}`;
        } else if (targetKind === "message" && contentId != null) {
          const contentGroupId = r.content_group_id as number | null;
          if (contentGroupId != null) {
            const gm = db.query("SELECT 1 FROM group_messages WHERE id = ? AND group_id = ? AND kind = 'text'").get(contentId, contentGroupId);
            contentExists = !!gm;
            // Mismo motivo que el comentario: ir directo al mensaje real, no solo al grupo entero
            // en su primer canal (que, además, podía no ser el canal donde vive este mensaje).
            contentLink = `#/grupo/${contentGroupId}/mensaje/${contentId}`;
          } else {
            // Un mensaje del chat 1 a 1 es privado entre dos personas — no hay ninguna ruta a la que
            // quien administra pueda entrar a verlo (no es parte de ese chat), así que no se ofrece
            // enlace, solo si sigue existiendo (para decidir si borrarlo tiene sentido).
            contentExists = !!db.query("SELECT 1 FROM messages WHERE id = ?").get(contentId);
          }
        } else if (targetKind === "story" && contentId != null) {
          // Igual que un mensaje del chat 1 a 1: una historia es privada y no tiene una ruta a la
          // que quien administra pueda entrar — por eso esta denuncia guarda una copia de la foto y
          // el texto en el momento (ver /api/stories/:id/report), para que sirvan de prueba aunque la
          // historia ya haya vencido (24 horas) o se haya borrado. Solo hace falta saber si sigue viva.
          contentExists = !!db.query("SELECT 1 FROM stories WHERE id = ? AND expires_at > ?").get(contentId, Date.now());
        } else if (targetKind === "sticker" && contentId != null) {
          // "sigue existiendo" aquí quiere decir "sigue visible" (no oculto ya, a mano o solo por
          // acumular denuncias) — la imagen de prueba se guardó aparte al denunciar, así que no hace
          // falta más que esto para decidir si todavía tiene sentido actuar sobre el sticker en sí.
          contentExists = !!db.query("SELECT 1 FROM user_stickers WHERE id = ? AND hidden = 0").get(contentId);
        }
        return {
          kind: "user" as const,
          id: r.id as number,
          reporter: reporter ? reporter.username : "(cuenta borrada)",
          target: target ? target.username : "(cuenta borrada)",
          targetName: target ? (target.name as string) : null,
          targetPhoto: target ? publicUser(target, me).photo : null,
          targetSuspended: target ? target.suspended === 1 : false,
          targetKind,
          contentId,
          contentExists,
          contentLink,
          hasEvidenceImage: r.evidence_image != null,
          reason: r.reason as string,
          detail: (r.detail as string) || "",
          messageBody: (r.message_body as string) || null,
          status: r.status as string,
          createdAt: r.created_at as number,
          targetReportCount: target ? targetReportCount(target.id as number, r.id as number) : 0,
        };
      }),
      ...groupReports.map((r) => {
        const reporter = userById(r.reporter_id as number);
        const group = db.query("SELECT name FROM groups WHERE id = ?").get(r.group_id) as Row | null;
        let snapshot: { name?: string; description?: string } = {};
        try { snapshot = r.content_snapshot ? JSON.parse(r.content_snapshot as string) : {}; } catch {}
        return {
          kind: "group" as const,
          id: r.id as number,
          reporter: reporter ? reporter.username : "(cuenta borrada)",
          target: group ? group.name : "(grupo borrado)",
          targetSuspended: false,
          targetKind: "group" as const,
          contentId: r.group_id as number,
          contentExists: !!group,
          contentLink: group ? `#/grupo/${r.group_id}` : null,
          hasEvidenceImage: false,
          reason: r.reason as string,
          detail: (r.detail as string) || "",
          messageBody: snapshot.name ? `${snapshot.name}${snapshot.description ? ` — ${snapshot.description}` : ""}` : null,
          status: r.status as string,
          createdAt: r.created_at as number,
          targetReportCount: num("SELECT COUNT(*) AS n FROM group_reports WHERE group_id = ? AND id != ?", r.group_id, r.id),
        };
      }),
    ].sort((a, b) => b.createdAt - a.createdAt);
    return json({ reports: items });
  });

  // Evidencia en imagen de una denuncia de publicación (solo si se guardó al denunciar).
  route("GET", "/api/admin/reports/:id/evidence-image", true, ({ me, params }) => {
    mustBeAdmin(me);
    const r = db.query("SELECT evidence_mime, evidence_image FROM reports WHERE id = ?").get(Number(params[0])) as Row | null;
    if (!r || !r.evidence_image) throw new HttpError(404, "Esa denuncia no tiene foto guardada");
    return new Response(r.evidence_image as Uint8Array, { headers: { "Content-Type": (r.evidence_mime as string) || "image/jpeg", "Cache-Control": "private, max-age=3600" } });
  });

  route("POST", "/api/admin/reports/:kind/:id/resolve", true, async ({ req, me, params }) => {
    mustBeAdmin(me);
    const kind = params[0];
    const id = Number(params[1]);
    const b = await body(req);
    const action = b.action === "dismissed" ? "dismissed" : "resolved";
    if (kind === "user") {
      const r = db.query("SELECT * FROM reports WHERE id = ?").get(id) as Row | null;
      if (!r) throw new HttpError(404, "No encontramos esa denuncia");
      // Además de marcarla, quien administra puede borrar ya mismo el contenido denunciado (si
      // sigue existiendo) directamente desde la tarjeta, sin tener que ir a buscarlo a mano.
      if (b.removeContent === true) {
        if (r.target_kind === "post" && r.content_id != null) db.query("DELETE FROM posts WHERE id = ?").run(r.content_id);
        else if (r.target_kind === "comment" && r.content_id != null) db.query("DELETE FROM comments WHERE id = ?").run(r.content_id);
        else if (r.target_kind === "message" && r.content_id != null) {
          if (r.content_group_id != null) db.query("DELETE FROM group_messages WHERE id = ? AND group_id = ?").run(r.content_id, r.content_group_id);
          else db.query("DELETE FROM messages WHERE id = ?").run(r.content_id);
        } else if (r.target_kind === "story" && r.content_id != null) db.query("DELETE FROM stories WHERE id = ?").run(r.content_id);
        else if (r.target_kind === "sticker" && r.content_id != null) db.query("UPDATE user_stickers SET hidden = 1 WHERE id = ?").run(r.content_id);
      }
      // Descartar una denuncia de publicación devuelve la publicación si el ocultado automático
      // (3 personas distintas) fue un falso positivo: se quitan sus denuncias y se cierran las demás
      // abiertas sobre el mismo contenido, así una denuncia nueva empieza de cero.
      if (action === "dismissed" && r.target_kind === "post" && r.content_id != null) {
        db.query("UPDATE posts SET hidden = 0 WHERE id = ?").run(r.content_id);
        db.query("DELETE FROM post_reports WHERE post_id = ?").run(r.content_id);
        db.query("UPDATE reports SET status = 'dismissed' WHERE target_kind = 'post' AND content_id = ? AND status != 'dismissed'").run(r.content_id);
      }
      // Igual con un sticker propio ocultado por 3 denuncias: si era un falso positivo, vuelve a verse.
      if (action === "dismissed" && r.target_kind === "sticker" && r.content_id != null) {
        db.query("UPDATE user_stickers SET hidden = 0 WHERE id = ?").run(r.content_id);
        db.query("DELETE FROM sticker_reports WHERE sticker_id = ?").run(r.content_id);
        db.query("UPDATE reports SET status = 'dismissed' WHERE target_kind = 'sticker' AND content_id = ? AND status != 'dismissed'").run(r.content_id);
      }
      db.query("UPDATE reports SET status = ? WHERE id = ?").run(action, id);
    } else if (kind === "group") {
      const r = db.query("SELECT * FROM group_reports WHERE id = ?").get(id) as Row | null;
      if (!r) throw new HttpError(404, "No encontramos esa denuncia");
      if (b.removeContent === true) db.query("DELETE FROM groups WHERE id = ?").run(r.group_id);
      db.query("UPDATE group_reports SET status = ? WHERE id = ?").run(action, id);
    } else {
      throw new HttpError(400, "Tipo de denuncia no válido");
    }
    return json({ ok: true });
  });

  // ---------- suspender/reactivar una cuenta, directamente desde una denuncia ----------
  route("POST", "/api/admin/users/:username/suspend", true, async ({ req, me, params }) => {
    mustBeAdmin(me);
    const target = userByName(params[0]);
    if (!target) throw new HttpError(404, "No encontramos a esa persona");
    if (target.is_admin === 1) throw new HttpError(400, "No puedes suspender a otra cuenta administradora");
    const b = await body(req);
    const on = b.on !== false;
    db.query("UPDATE users SET suspended = ?, suspended_reason = ?, suspended_at = ? WHERE id = ?").run(on ? 1 : 0, on ? text(b.reason, 200) : "", on ? Date.now() : null, target.id);
    // No hace falta borrar sus sesiones: el filtro central de autenticación (más abajo, donde se
    // resuelve "me" en cada petición) corta cualquier acción en cuanto suspended = 1, sin esperar a
    // que la sesión caduque sola.
    return json({ ok: true, suspended: on });
  });

  // ---------- panel de administración: cuentas oficiales ----------
  /** Buscar una cuenta por usuario, para dar/quitar cualquiera de los 3 sellos desde un solo sitio
   * (panel "Sellos" unificado, en vez de 3 pestañas/buscadores separados) — a diferencia de
   * `GET /api/users/:username`, esto no registra una visita al perfil (no tiene sentido anotar que
   * la administración "visitó" un perfil solo por buscarlo aquí). */
  route("GET", "/api/admin/lookup/:username", true, ({ me, params }) => {
    mustBeAdmin(me);
    const u = userByName(decodeURIComponent(params[0]));
    if (!u) throw new HttpError(404, "No encontramos a esa persona");
    // reachBlocked es un dato de moderación (panel Sellos), no algo que publicUser() deba exponer
    // a cualquiera que mire un perfil — se añade aparte, solo en esta ruta de administración.
    return json({ user: { ...publicUser(u, me), reachBlocked: u.reach_blocked === 1 } });
  });

  route("GET", "/api/admin/officials", true, ({ me }) => {
    mustBeAdmin(me);
    const rows = db.query("SELECT * FROM users WHERE is_official = 1 ORDER BY username").all() as Row[];
    return json({ officials: rows.map((u) => publicUser(u, me)) });
  });

  route("POST", "/api/admin/officials/:username", true, async ({ req, me, params }) => {
    mustBeAdmin(me);
    const target = userByName(decodeURIComponent(params[0]));
    if (!target) throw new HttpError(404, "No encontramos a esa persona");
    const b = await body(req);
    db.query("UPDATE users SET is_official = ? WHERE id = ?").run(b.on ? 1 : 0, target.id);
    return json({ ok: true, user: publicUser(userById(target.id)!, me) });
  });

  // ---------- panel de administración: verificación personal (sello distinto del de cuentas oficiales) ----------
  route("GET", "/api/admin/verified", true, ({ me }) => {
    mustBeAdmin(me);
    const rows = db.query("SELECT * FROM users WHERE is_verified = 1 ORDER BY username").all() as Row[];
    return json({ verified: rows.map((u) => publicUser(u, me)) });
  });

  route("POST", "/api/admin/verified/:username", true, async ({ req, me, params }) => {
    mustBeAdmin(me);
    const target = userByName(decodeURIComponent(params[0]));
    if (!target) throw new HttpError(404, "No encontramos a esa persona");
    const b = await body(req);
    db.query("UPDATE users SET is_verified = ? WHERE id = ?").run(b.on ? 1 : 0, target.id);
    return json({ ok: true, user: publicUser(userById(target.id)!, me) });
  });

  // ---------- panel de administración: check azul "destacada" (a mano para personas reconocidas; también se gana solo al pasar NOTABLE_FOLLOWERS_THRESHOLD seguidores) ----------
  route("GET", "/api/admin/notable", true, ({ me }) => {
    mustBeAdmin(me);
    const rows = db.query("SELECT * FROM users WHERE is_notable = 1 ORDER BY username").all() as Row[];
    return json({ notable: rows.map((u) => publicUser(u, me)) });
  });

  route("POST", "/api/admin/notable/:username", true, async ({ req, me, params }) => {
    mustBeAdmin(me);
    const target = userByName(decodeURIComponent(params[0]));
    if (!target) throw new HttpError(404, "No encontramos a esa persona");
    const b = await body(req);
    db.query("UPDATE users SET is_notable = ? WHERE id = ?").run(b.on ? 1 : 0, target.id);
    return json({ ok: true, user: publicUser(userById(target.id)!, me) });
  });

  // ---------- panel de administración: insignia de alcance automática (por seguidores) ----------
  // A diferencia de los 3 sellos de arriba, esta no se "da": se gana sola al pasar cada umbral. Lo
  // que la administración necesita aquí es otra cosa, pedida el 24-dic: ver A QUIÉN se le ha dado
  // (visibilidad) y poder impedírsela a una cuenta en concreto si no corresponde — seguidores
  // comprados, una cuenta de prueba, spam — sin tener que tocar el umbral para todo el mundo.
  route("GET", "/api/admin/reach", true, ({ me }) => {
    mustBeAdmin(me);
    const rows = db.query("SELECT u.*, (SELECT COUNT(*) FROM follows f WHERE f.followed_id = u.id) AS follower_count FROM users u WHERE (SELECT COUNT(*) FROM follows f WHERE f.followed_id = u.id) >= ? ORDER BY follower_count DESC").all(REACH_TIERS[0]) as Row[];
    return json({ accounts: rows.map((u) => ({ ...publicUser(u, me), followerCount: u.follower_count as number, reachBlocked: u.reach_blocked === 1 })) });
  });

  route("POST", "/api/admin/reach/:username", true, async ({ req, me, params }) => {
    mustBeAdmin(me);
    const target = userByName(decodeURIComponent(params[0]));
    if (!target) throw new HttpError(404, "No encontramos a esa persona");
    const b = await body(req);
    db.query("UPDATE users SET reach_blocked = ? WHERE id = ?").run(b.blocked ? 1 : 0, target.id);
    return json({ ok: true, user: publicUser(userById(target.id)!, me) });
  });

  // ---------- parte informativa: avisos de la cuenta oficial "Shuji" (los escribe la administración) ----------
  const noticeView = (r: Row) => ({ id: r.id, title: r.title, body: r.body, link: r.link || null, pinned: r.pinned === 1, at: r.created_at });
  function parseNoticeLink(raw: unknown): string {
    const urlText = typeof raw === "string" ? raw.trim() : "";
    if (!urlText) return "";
    let u: URL;
    try {
      u = new URL(/^[a-z]+:\/\//i.test(urlText) ? urlText : "https://" + urlText);
    } catch {
      throw new HttpError(400, "Revisa el enlace: no parece una dirección válida");
    }
    if (u.protocol !== "https:" && u.protocol !== "http:") throw new HttpError(400, "Solo se pueden enlazar direcciones web (https)");
    if (!u.hostname.includes(".") || u.toString().length > 300) throw new HttpError(400, "Revisa el enlace: no parece una dirección válida");
    return u.toString();
  }
  route("GET", "/api/notices", true, () => {
    const rows = db.query("SELECT * FROM notices ORDER BY pinned DESC, created_at DESC LIMIT 30").all() as Row[];
    return json({ notices: rows.map(noticeView) });
  });
  route("GET", "/api/admin/notices", true, ({ me }) => {
    mustBeAdmin(me);
    const rows = db.query("SELECT * FROM notices ORDER BY pinned DESC, created_at DESC LIMIT 100").all() as Row[];
    return json({ notices: rows.map(noticeView) });
  });
  route("POST", "/api/admin/notices", true, async ({ req, me }) => {
    mustBeAdmin(me);
    const b = await body(req);
    const title = text(b.title, 80);
    const bodyText = text(b.body, 500);
    if (!title || !bodyText) throw new HttpError(400, "Escribe un título y un texto");
    const link = parseNoticeLink(b.link);
    const id = db.query("INSERT INTO notices (title, body, link, created_at) VALUES (?, ?, ?, ?)").run(title, bodyText, link, Date.now()).lastInsertRowid as number;
    return json({ notice: noticeView(db.query("SELECT * FROM notices WHERE id = ?").get(id) as Row) }, 201);
  });
  route("PATCH", "/api/admin/notices/:id", true, async ({ req, me, params }) => {
    mustBeAdmin(me);
    const row = db.query("SELECT * FROM notices WHERE id = ?").get(Number(params[0])) as Row | null;
    if (!row) throw new HttpError(404, "No encontramos ese aviso");
    const b = await body(req);
    const title = b.title !== undefined ? text(b.title, 80) : row.title;
    const bodyText = b.body !== undefined ? text(b.body, 500) : row.body;
    if (!title || !bodyText) throw new HttpError(400, "Escribe un título y un texto");
    const link = b.link !== undefined ? parseNoticeLink(b.link) : row.link;
    const pinned = typeof b.pinned === "boolean" ? (b.pinned ? 1 : 0) : row.pinned;
    db.query("UPDATE notices SET title = ?, body = ?, link = ?, pinned = ? WHERE id = ?").run(title, bodyText, link, pinned, row.id);
    return json({ notice: noticeView(db.query("SELECT * FROM notices WHERE id = ?").get(row.id) as Row) });
  });
  route("DELETE", "/api/admin/notices/:id", true, ({ me, params }) => {
    mustBeAdmin(me);
    const r = db.query("DELETE FROM notices WHERE id = ?").run(Number(params[0]));
    if (!r.changes) throw new HttpError(404, "No encontramos ese aviso");
    return json({ ok: true });
  });

  /** Quién ha visitado tu perfil. Con el modo fantasma activado no ves esta lista (a cambio, nadie ve tus visitas). */
  route("GET", "/api/visits", true, ({ me }) => {
    if (me.ghost === 1) return json({ ghost: true, visits: [] });
    const rows = db
      .query("SELECT visitor_id, last_at, count FROM profile_visits WHERE profile_id = ? ORDER BY last_at DESC LIMIT 50")
      .all(me.id) as Row[];
    const visits = rows.flatMap((r) => {
      const v = userById(r.visitor_id as number);
      return v && !blockedEither(me.id, v.id) ? [{ user: publicUser(v, me), at: r.last_at, count: r.count }] : [];
    });
    return json({ ghost: false, visits });
  });

  route("GET", "/api/chats/:username/pet", true, ({ me, params }) => {
    const other = userByName(decodeURIComponent(params[0]));
    if (!other || !canInteract(me.id, other.id)) throw new HttpError(404, "Primero escribíos algo para tener mascota");
    return json({ pet: petView(me.id, other.id) });
  });

  route("PUT", "/api/chats/:username/pet", true, async ({ req, me, params }) => {
    if (!sendLimit(String(me.id))) throw new HttpError(429, "Vas muy rápido, espera un momento");
    const other = userByName(decodeURIComponent(params[0]));
    if (!other || !canInteract(me.id, other.id)) throw new HttpError(404, "Primero escribíos algo para tener mascota");
    const b = await body(req);
    const current = petView(me.id, other.id);
    const name = b.name === undefined ? current.name : text(b.name, 16);
    if (!name) throw new HttpError(400, "La mascota necesita un nombre");
    const next: Record<string, string> = Object.fromEntries(PET_SLOTS.map((slot) => [slot, current[slot]]));
    for (const slot of PET_SLOTS) {
      if (b[slot] === undefined) continue;
      const item = PET_ITEMS[slot].find((it) => it.id === b[slot]);
      if (!item) throw new HttpError(400, "Prenda no válida");
      if (item.id !== current[slot] && !unlocked(item.need, current.link)) throw new HttpError(403, "Todavía no está desbloqueada");
      next[slot] = item.id;
    }
    const [x, y] = pair(me.id, other.id);
    db.query(
      "INSERT INTO pair_pets (a, b, name, hat, face, neck, back, held) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8) ON CONFLICT (a, b) DO UPDATE SET name = ?3, hat = ?4, face = ?5, neck = ?6, back = ?7, held = ?8",
    ).run(x, y, name, next.hat, next.face, next.neck, next.back, next.held);
    push(other.id, { t: "pet", from: me.username });
    return json({ pet: petView(me.id, other.id) });
  });

  route("POST", "/api/chats/:username/pet/act", true, async ({ req, me, params }) => {
    if (!sendLimit(String(me.id))) throw new HttpError(429, "Vas muy rápido, espera un momento");
    const other = userByName(decodeURIComponent(params[0]));
    if (!other || !canInteract(me.id, other.id)) throw new HttpError(404, "Primero escribíos algo para tener mascota");
    const b = await body(req);
    const action = PET_ACTIONS.find((ac) => ac.id === b.action);
    if (!action) throw new HttpError(400, "Acción no válida");
    if (!unlocked(action.need, linkStats(me.id, other.id))) throw new HttpError(403, "Todavía no está desbloqueada");
    push(other.id, { t: "petact", from: me.username, action: action.id });
    return json({ ok: true });
  });

  /** Fila de `chat_requests` para el par (a,b) de estas dos personas, o null si nunca hubo ninguna. */
  const requestRowOf = (x: number, y: number) => {
    const [a, bb] = pair(x, y);
    return db.query("SELECT * FROM chat_requests WHERE a = ? AND b = ?").get(a, bb) as Row | null;
  };

  /** Cuántos chats 1 a 1 puede tener fijados cada persona arriba de su lista (como WhatsApp e Instagram). */
  const MAX_PINNED_CHATS = 3;
  /** Lo que una persona tiene decidido sobre un chat suyo (26-dic). Sin fila = nada de eso. */
  const chatPrefView = (p: Row | null) => ({ pinnedAt: (p?.pinned_at as number | null) ?? null, archived: !!p?.archived, markedUnread: !!p?.marked_unread });

  route("GET", "/api/chats", true, ({ me }) => {
    const last = db
      .query(
        `SELECT m.* FROM messages m
         JOIN (SELECT a, b, MAX(id) AS mid FROM messages WHERE (a = ?1 OR b = ?1) AND id NOT IN (SELECT message_id FROM message_hides WHERE user_id = ?1) GROUP BY a, b) l ON m.id = l.mid
         ORDER BY m.id DESC`,
      )
      .all(me.id) as Row[];
    const unreadRows = db
      .query("SELECT sender, COUNT(*) AS n FROM messages WHERE (a = ?1 OR b = ?1) AND sender != ?1 AND read_at IS NULL AND deleted_at IS NULL AND id NOT IN (SELECT message_id FROM message_hides WHERE user_id = ?1) GROUP BY sender")
      .all(me.id) as Row[];
    const unread = new Map(unreadRows.map((r) => [r.sender as number, r.n as number]));
    const prefMap = new Map((db.query("SELECT * FROM chat_prefs WHERE owner_id = ?").all(me.id) as Row[]).map((p) => [p.other_id as number, p]));
    // Solicitudes y silencios de todas mis conversaciones en dos consultas, en vez de una por chat.
    const reqMap = new Map((db.query("SELECT * FROM chat_requests WHERE a = ?1 OR b = ?1").all(me.id) as Row[]).map((r) => [(r.a === me.id ? r.b : r.a) as number, r]));
    const nowMs = Date.now();
    const mutedSet = new Set((db.query("SELECT other_id FROM chat_mutes WHERE owner_id = ? AND (until IS NULL OR until > ?)").all(me.id, nowMs) as Row[]).map((r) => r.other_id as number));
    const chats = last
      .map((m) => {
        const other = userById(m.a === me.id ? m.b : m.a)!;
        const req = reqMap.get(other.id) ?? null;
        return { user: publicUser(other, me), last: messageView(m, me, other), unread: unread.get(other.id) ?? 0, prefs: chatPrefView(prefMap.get(other.id) ?? null), muted: mutedSet.has(other.id), req };
      })
      // Una solicitud pendiente que ME mandaron a MÍ no aparece en la lista normal de chats — vive
      // aparte, en "Solicitudes de mensaje", hasta que la acepto o la rechazo. La que yo mandé SÍ
      // aparece en mi propia lista (quiero verla), solo que marcada como "solicitud enviada".
      .filter((c) => !(c.req?.status === "pending" && c.req.requester_id !== me.id))
      .map(({ req, ...c }) => ({ ...c, requestSentByMe: req?.status === "pending" && req.requester_id === me.id }));
    return json({ chats });
  });

  route("GET", "/api/chats/:username/messages", true, ({ url, me, params }) => {
    const other = userByName(decodeURIComponent(params[0]));
    if (!other) throw new HttpError(404, "No encontramos a esa persona");
    const [a, b] = pair(me.id, other.id);
    const before = Number(url.searchParams.get("before")) || Number.MAX_SAFE_INTEGER;
    const limit = Math.min(Math.max(Number(url.searchParams.get("limit")) || 50, 1), 100);
    const rows = db.query("SELECT * FROM messages WHERE a = ? AND b = ? AND id < ? AND id NOT IN (SELECT message_id FROM message_hides WHERE user_id = ?) ORDER BY id DESC LIMIT ?").all(a, b, before, me.id, limit) as Row[];
    rows.reverse();
    const pinned = pinnedIdsOf(a, b);
    const req = requestRowOf(me.id, other.id);
    // "pendingFromThem": la otra persona me escribió y espero mi decisión (aceptar/rechazar) antes de
    // poder responder normal. "pendingFromMe": yo le escribí sin seguirla y espero que ella decida.
    const request = req?.status === "pending" ? { pendingFromThem: req.requester_id !== me.id, pendingFromMe: req.requester_id === me.id } : null;
    // Separador "N mensajes sin leer" (26-dic): cuántos de los suyos seguían sin leer antes de que se marquen.
    const unreadRow = db.query("SELECT COUNT(*) AS n, MIN(id) AS first FROM messages WHERE a = ? AND b = ? AND sender = ? AND read_at IS NULL AND deleted_at IS NULL AND id NOT IN (SELECT message_id FROM message_hides WHERE user_id = ?)").get(a, b, other.id, me.id) as Row;
    const unread = { count: Number(unreadRow.n) || 0, firstId: (unreadRow.first as number | null) ?? null };
    // Abrir el chat quita la marca de "no leído" que se le puso a mano (26-dic).
    db.query("UPDATE chat_prefs SET marked_unread = 0 WHERE owner_id = ? AND other_id = ? AND marked_unread = 1").run(me.id, other.id);
    return json({ user: publicUser(other, me), unread, messages: rows.map((m) => messageView(m, me, other, pinned)), more: rows.length === limit, link: linkStats(me.id, other.id), blocked: hasBlocked(me.id, other.id), muted: isMuted(me.id, other.id), timer: timerOf(a, b), starred: starredIdsOf(me.id, a, b), request });
  });

  /** Núcleo de "mandar un mensaje de chat": lo usan tanto la ruta normal de chat como la respuesta
   *  a una historia (que no pasa por checkSticker, porque no es un sticker/compartido, es texto libre). */
  /** Ids de mis mensajes destacados en esta conversación (26-dic). */
  const starredIdsOf = (uid: number, a: number, b: number): number[] =>
    (db.query("SELECT s.message_id AS id FROM message_stars s JOIN messages m ON m.id = s.message_id WHERE s.user_id = ? AND m.a = ? AND m.b = ?").all(uid, a, b) as Row[]).map((r) => r.id as number);
  /** ¿Silenció `owner` esta conversación con `other`? (26-dic) */
  const isMuted = (owner: number, other: number) => !!db.query("SELECT 1 FROM chat_mutes WHERE owner_id = ? AND other_id = ? AND (until IS NULL OR until > ?)").get(owner, other, Date.now());
  const cidOf = (v: unknown) => (typeof v === "string" && /^[\w-]{1,64}$/.test(v) ? v : null);

  function sendDirectMessage(me: Row, other: Row, msg: string, replyTo: number | null = null, storyId: number | null = null) {
    const [a, bb] = pair(me.id, other.id);
    // solo se puede citar un mensaje de esta misma conversación (nunca de otra, aunque se adivine el id)
    if (replyTo != null && !db.query("SELECT 1 FROM messages WHERE id = ? AND a = ? AND b = ?").get(replyTo, a, bb)) throw new HttpError(400, "Ese mensaje ya no está en la conversación");
    const before = { self: personLevel(me.id).level, link: linkStats(me.id, other.id).level };
    // al responder, lo anterior de la otra persona queda como leído
    const seen = db.query("UPDATE messages SET read_at = ? WHERE a = ? AND b = ? AND sender = ? AND read_at IS NULL").run(Date.now(), a, bb, other.id);
    if (seen.changes > 0 && receiptsVisible(me, other)) push(other.id, { t: "read", by: me.username });
    // si ya está conectada (una pestaña abierta de verdad), el mensaje "llega" al momento; si no,
    // queda sin entregar hasta que abra la app y conecte (ver flushDeliveries, al conectar)
    const deliveredAt = online(other.id) ? Date.now() : null;
    // Si no tiene la app abierta en ningún aparato en este instante, además del evento en vivo
    // (que solo le llega si está conectada) se manda un aviso push de verdad — el único sitio
    // donde no haría falta es si ya se iba a enterar al momento de todas formas.
    if (!deliveredAt && !isMuted(other.id, me.id) && noticeOn(other.id as number, "messages")) sendPush(other.id, { title: `Nuevo mensaje de ${me.name}`, body: "Toca para abrir el chat", url: `#/chat/${me.username}`, tag: `msg-${other.id}` });
    const info = db.query("INSERT INTO messages (a, b, sender, body, created_at, delivered_at, reply_to, story_id, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run(a, bb, me.id, msg, Date.now(), deliveredAt, replyTo, storyId, timerOf(a, bb) ? Date.now() + timerOf(a, bb) * 1000 : null);
    const row = db.query("SELECT * FROM messages WHERE id = ?").get(Number(info.lastInsertRowid)) as Row;
    // Si la otra persona tenía este chat archivado, vuelve a su lista en cuanto le llega algo nuevo (26-dic).
    db.query("UPDATE chat_prefs SET archived = 0 WHERE owner_id = ? AND other_id = ? AND archived = 1").run(other.id, me.id);
    push(other.id, { t: "message", from: me.username, message: messageView(row, other, me) });
    push(me.id, { t: "message", from: other.username, message: messageView(row, me, other), echo: true });
    const link = linkStats(me.id, other.id);
    const self = personLevel(me.id);
    const levelUp = { self: self.level > before.self ? self.level : null, link: link.level > before.link ? link.level : null };
    push(other.id, { t: "link", from: me.username, link, levelUp: levelUp.link });
    return { message: messageView(row, me, other), link, level: self, levelUp };
  }
  /** «replyTo» llega del cliente: un id de mensaje o nada. */
  const replyIdOf = (v: unknown): number | null => {
    if (v == null || v === "") return null;
    const n = Number(v);
    if (!Number.isInteger(n) || n <= 0) throw new HttpError(400, "Ese mensaje ya no está en la conversación");
    return n;
  };

  /** Solicitud de mensaje (24-dic, pedido directo): decide si escribirle a `other` entra directo, se
   *  bloquea del todo, o crea/reabre una solicitud pendiente — según el ajuste de PRIVACIDAD de QUIEN
   *  RECIBE (`other.message_policy`), nunca de quien escribe. Nunca corta una conversación que ya
   *  existía antes de que se activara este ajuste (o antes de que la otra persona lo endureciera) —
   *  solo aplica a una conversación nueva de verdad. */
  function messageGate(me: Row, other: Row, ask = true): { pending: boolean } {
    const policy = (other.message_policy as string) || "everyone";
    if (policy === "everyone") return { pending: false };
    if (isFollowing(me.id, other.id) || isFollowing(other.id, me.id)) return { pending: false };
    const [a, bb] = pair(me.id, other.id);
    const existing = db.query("SELECT * FROM chat_requests WHERE a = ? AND b = ?").get(a, bb) as Row | null;
    if (existing?.status === "accepted") return { pending: false };
    // Resguardo ("grandfather"): una conversación que ya tenía mensajes ANTES de que existiera este
    // ajuste (o antes de que la otra persona lo endureciera) no se corta en seco — pero solo cuando
    // nunca hubo ninguna fila de solicitud para este par; si la hubo (pendiente o rechazada), manda
    // esa fila, no el mero hecho de que haya mensajes — si no, rechazar y reescribir "reabriría" la
    // solicitud pero este resguardo la volvería a saltar en silencio, por los mensajes ya existentes.
    if (!existing && db.query("SELECT 1 FROM messages WHERE a = ? AND b = ?").get(a, bb)) return { pending: false };
    if (policy === "follows_only") throw new HttpError(403, `${other.name} solo acepta mensajes de personas que sigue`);
    if (!ask) return { pending: true }; // solo comprobar, sin dejar una solicitud
    if (!existing) db.query("INSERT INTO chat_requests (a, b, requester_id, status, created_at) VALUES (?, ?, ?, 'pending', ?)").run(a, bb, me.id, Date.now());
    else if (existing.status !== "pending") db.query("UPDATE chat_requests SET status = 'pending', requester_id = ?, created_at = ?, responded_at = NULL WHERE a = ? AND b = ?").run(me.id, Date.now(), a, bb);
    return { pending: true };
  }

  route("POST", "/api/chats/:username/messages", true, async ({ req, me, params }) => {
    if (!sendLimit(String(me.id))) throw new HttpError(429, "Vas muy rápido, espera un momento");
    const other = userByName(decodeURIComponent(params[0]));
    if (!other) throw new HttpError(404, "No encontramos a esa persona");
    if (other.id === me.id) throw new HttpError(400, "No puedes escribirte a ti mismo");
    if (hasBlocked(me.id, other.id)) throw new HttpError(403, "Desbloquea a esta persona para escribirle");
    if (hasBlocked(other.id, me.id)) throw new HttpError(403, "No se pudo enviar el mensaje");
    const b = await body(req);
    const msg = text(b.body, 2000);
    if (!msg) throw new HttpError(400, "El mensaje está vacío");
    const [a, bb] = pair(me.id, other.id);
    const cid = cidOf(b.cid);
    const already = cid && (db.query("SELECT * FROM messages WHERE sender = ? AND cid = ? AND a = ? AND b = ?").get(me.id, cid, a, bb) as Row | null);
    if (already) return json({ message: messageView(already, me, other), link: linkStats(me.id, other.id), level: personLevel(me.id), levelUp: { self: null, link: null }, requestPending: false });
    checkSticker(msg, me);
    const replyTo = replyIdOf(b.replyTo);
    const gate = messageGate(me, other);
    const sent = sendDirectMessage(me, other, media.rehome(msg, me, { a, b: bb }), replyTo);
    if (cid) db.query("UPDATE messages SET cid = ? WHERE id = ?").run(cid, sent.message.id as number);
    return json({ ...sent, requestPending: gate.pending }, 201);
  });

  /** Solicitudes de mensaje pendientes dirigidas a mí (nunca las que yo mismo mandé — esas se ven
   *  normales en mi propia lista de chats, con su propio aviso de "solicitud enviada"). */
  route("GET", "/api/chats/requests", true, ({ me }) => {
    const rows = db
      .query(
        `SELECT cr.*, m.id AS mid, m.body AS mbody, m.created_at AS mcreated
         FROM chat_requests cr
         LEFT JOIN messages m ON m.id = (
           SELECT id FROM messages WHERE a = cr.a AND b = cr.b ORDER BY id DESC LIMIT 1
         )
         WHERE cr.status = 'pending' AND cr.requester_id != ?1 AND (cr.a = ?1 OR cr.b = ?1)
         ORDER BY cr.created_at DESC`,
      )
      .all(me.id) as Row[];
    const requests = rows.map((r) => {
      const other = userById(r.requester_id as number)!;
      const filtered = hiddenWords.hits(me.id, (r.mbody as string) ?? "");
      return { user: publicUser(other, me), at: r.created_at, preview: filtered ? "" : (r.mbody as string) ?? "", ...(filtered ? { filtered } : {}) };
    });
    return json({ requests });
  });

  route("POST", "/api/chats/:username/requests/accept", true, ({ me, params }) => {
    const other = userByName(decodeURIComponent(params[0]));
    if (!other) throw new HttpError(404, "No encontramos a esa persona");
    const [a, bb] = pair(me.id, other.id);
    const r = db.query("SELECT * FROM chat_requests WHERE a = ? AND b = ?").get(a, bb) as Row | null;
    if (!r || r.status !== "pending" || r.requester_id === me.id) throw new HttpError(404, "No hay ninguna solicitud pendiente de esa persona");
    db.query("UPDATE chat_requests SET status = 'accepted', responded_at = ? WHERE a = ? AND b = ?").run(Date.now(), a, bb);
    push(other.id, { t: "chatrequest", event: "accepted", from: me.username });
    return json({ ok: true });
  });

  route("POST", "/api/chats/:username/requests/decline", true, ({ me, params }) => {
    const other = userByName(decodeURIComponent(params[0]));
    if (!other) throw new HttpError(404, "No encontramos a esa persona");
    const [a, bb] = pair(me.id, other.id);
    const r = db.query("SELECT * FROM chat_requests WHERE a = ? AND b = ?").get(a, bb) as Row | null;
    if (!r || r.status !== "pending" || r.requester_id === me.id) throw new HttpError(404, "No hay ninguna solicitud pendiente de esa persona");
    // Se marca "declined", no se borra: si la persona insiste y escribe otra vez, `messageGate`
    // ve esta fila y la reabre como pendiente nueva (rechazar no es lo mismo que bloquear) — pero si
    // se borrara del todo, el resguardo de "ya había mensajes antes" la confundiría con una
    // conversación que nunca pasó por aquí y dejaría pasar el mensaje nuevo sin pedir nada.
    db.query("UPDATE chat_requests SET status = 'declined', responded_at = ? WHERE a = ? AND b = ?").run(Date.now(), a, bb);
    return json({ ok: true });
  });

  /** Editar un mensaje de texto ya enviado (último hueco de "conectar lo que existe"): solo quien lo
   *  escribió, solo si sigue siendo texto de verdad antes y después del cambio (ver isEditableMessageBody),
   *  sin límite de tiempo ni historial — misma decisión que ya se tomó para el pie de una publicación. */
  route("PATCH", "/api/chats/:username/messages/:id", true, async ({ req, me, params }) => {
    const other = userByName(decodeURIComponent(params[0]));
    if (!other || other.id === me.id) throw new HttpError(404, "No encontramos a esa persona");
    const [a, bb] = pair(me.id, other.id);
    const m = db.query("SELECT * FROM messages WHERE id = ? AND a = ? AND b = ?").get(Number(params[1]) || 0, a, bb) as Row | null;
    if (!m || m.sender !== me.id) throw new HttpError(404, "Ese mensaje ya no está en la conversación");
    if (!isEditableMessageBody(m.body as string)) throw new HttpError(400, "Ese mensaje no se puede editar");
    const b = await body(req);
    const msg = text(b.body, 2000);
    if (!msg) throw new HttpError(400, "El mensaje no puede quedar vacío");
    if (!isEditableMessageBody(msg)) throw new HttpError(400, "Ese texto no es válido");
    if (msg === m.body) return json({ message: messageView(m, me, other) });
    db.query("UPDATE messages SET body = ?, edited_at = ? WHERE id = ?").run(msg, Date.now(), m.id);
    const row = db.query("SELECT * FROM messages WHERE id = ?").get(m.id) as Row;
    push(other.id, { t: "msgedit", from: me.username, message: messageView(row, other, me) });
    push(me.id, { t: "msgedit", from: other.username, message: messageView(row, me, other), echo: true });
    return json({ message: messageView(row, me, other) });
  });

  /** Borrar un mensaje del chat 1 a 1 (26-dic). Dos alcances, como WhatsApp:
   *  - "me": solo se oculta de mi lado (message_hides); la otra persona lo sigue viendo.
   *  - "all": solo quien lo escribió. Queda como "Mensaje eliminado" en las dos vistas: se vacía el
   *    texto y se quitan fijado y reacciones; si era una nota de voz, se borra el audio. La fila se
   *    conserva a propósito, para no romper las respuestas citadas ni el orden de la conversación. */
  route("DELETE", "/api/chats/:username/messages/:id", true, ({ url, me, params }) => {
    const other = userByName(decodeURIComponent(params[0]));
    if (!other || other.id === me.id) throw new HttpError(404, "No encontramos a esa persona");
    const [a, bb] = pair(me.id, other.id);
    const m = db.query("SELECT * FROM messages WHERE id = ? AND a = ? AND b = ?").get(Number(params[1]) || 0, a, bb) as Row | null;
    if (!m) throw new HttpError(404, "Ese mensaje ya no está en la conversación");
    const scope = url.searchParams.get("scope");
    if (scope === "me") {
      db.query("INSERT OR IGNORE INTO message_hides (message_id, user_id) VALUES (?, ?)").run(m.id, me.id);
      push(me.id, { t: "msghide", from: other.username, id: m.id });
      return json({ ok: true, scope: "me" });
    }
    if (scope !== "all") throw new HttpError(400, "Elige si lo borras solo para ti o para todos");
    if (m.sender !== me.id) throw new HttpError(403, "Solo quien lo escribió puede borrarlo para todos");
    if (m.deleted_at != null) return json({ ok: true, scope: "all" });
    db.transaction(() => {
      db.query("UPDATE messages SET body = '', deleted_at = ? WHERE id = ?").run(Date.now(), m.id);
      db.query("DELETE FROM message_pins WHERE message_id = ?").run(m.id);
      db.query("DELETE FROM message_reactions WHERE message_id = ?").run(m.id);
      media.drop(m.body as string);
    })();
    push(other.id, { t: "msgdel", from: me.username, id: m.id });
    push(me.id, { t: "msgdel", from: other.username, id: m.id, echo: true });
    return json({ ok: true, scope: "all" });
  });

  /** Quién reaccionó a un mensaje, agrupado por emoji (26-dic): para ver la lista al estilo WhatsApp/Instagram.
   *  Solo se ve dentro de la conversación; un mensaje borrado no tiene reacciones que mostrar. */
  route("GET", "/api/chats/:username/messages/:id/reactions", true, ({ me, params }) => {
    const other = userByName(decodeURIComponent(params[0]));
    if (!other || other.id === me.id) throw new HttpError(404, "No encontramos a esa persona");
    if (hasBlocked(me.id, other.id) || hasBlocked(other.id, me.id)) throw new HttpError(403, "No puedes ver las reacciones de este chat");
    const [a, bb] = pair(me.id, other.id);
    const m = db.query("SELECT id FROM messages WHERE id = ? AND a = ? AND b = ? AND deleted_at IS NULL").get(Number(params[1]) || 0, a, bb) as Row | null;
    if (!m) throw new HttpError(404, "Ese mensaje ya no está en la conversación");
    const rows = db.query("SELECT r.emoji, r.user_id, u.username, u.name FROM message_reactions r JOIN users u ON u.id = r.user_id WHERE r.message_id = ? ORDER BY r.created_at, r.user_id").all(m.id) as Row[];
    const groups = new Map<string, { emoji: string; users: { username: string; name: string; photo: string | null; mine: boolean }[] }>();
    for (const r of rows) {
      let g = groups.get(r.emoji as string);
      if (!g) groups.set(r.emoji as string, (g = { emoji: r.emoji as string, users: [] }));
      g.users.push({ username: r.username as string, name: r.name as string, photo: photoUrl(r.user_id as number, r.username as string), mine: r.user_id === me.id });
    }
    return json({ reactions: [...groups.values()] });
  });

  /** Reaccionar a un mensaje (de cualquiera de los dos): el mismo emoji otra vez lo quita, otro lo cambia. */
  route("POST", "/api/chats/:username/messages/:id/react", true, async ({ req, me, params }) => {
    if (!sendLimit(String(me.id))) throw new HttpError(429, "Vas muy rápido, espera un momento");
    const other = userByName(decodeURIComponent(params[0]));
    if (!other || other.id === me.id) throw new HttpError(404, "No encontramos a esa persona");
    if (hasBlocked(me.id, other.id) || hasBlocked(other.id, me.id)) throw new HttpError(403, "No puedes reaccionar en este chat");
    const [a, bb] = pair(me.id, other.id);
    const m = db.query("SELECT * FROM messages WHERE id = ? AND a = ? AND b = ?").get(Number(params[1]) || 0, a, bb) as Row | null;
    if (!m || m.deleted_at != null) throw new HttpError(404, "Ese mensaje ya no está en la conversación");
    const b = await body(req);
    const emoji = b.emoji == null ? null : String(b.emoji);
    // 23-dic: antes solo aceptaba los 6 emojis fijos de MSG_REACTIONS (como el "+" que ya existía para
    // reaccionar a una publicación del feed); ahora, además de esos 6 de toque rápido, se acepta
    // cualquier código de sticker válido (catálogo o propio) con la misma comprobación que ya usan
    // las reacciones de publicaciones — así el botón "+" puede abrir el mismo panel de stickers.
    if (emoji !== null && !MSG_REACTIONS.includes(emoji)) checkReactionSticker(emoji, me);
    const prev = db.query("SELECT emoji FROM message_reactions WHERE message_id = ? AND user_id = ?").get(m.id, me.id) as Row | null;
    if (emoji === null || prev?.emoji === emoji) db.query("DELETE FROM message_reactions WHERE message_id = ? AND user_id = ?").run(m.id, me.id);
    else db.query("INSERT INTO message_reactions (message_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?) ON CONFLICT (message_id, user_id) DO UPDATE SET emoji = excluded.emoji, created_at = excluded.created_at").run(m.id, me.id, emoji, Date.now());
    const added = emoji !== null && prev?.emoji !== emoji;
    push(other.id, { t: "msgreact", from: me.username, id: m.id, reactions: reactionsOf(m.id as number, other.id as number) });
    push(me.id, { t: "msgreact", from: other.username, id: m.id, reactions: reactionsOf(m.id as number, me.id as number) });
    // como WhatsApp: si reaccionan a TU mensaje y no tienes la app abierta, te llega un aviso
    if (added && m.sender === other.id && !online(other.id) && noticeOn(other.id as number, "messages")) sendPush(other.id, { title: me.name, body: `Reaccionó ${emoji} a tu mensaje`, url: `#/chat/${me.username}`, tag: `msg-${other.id}` });
    return json({ id: m.id, reactions: reactionsOf(m.id as number, me.id as number) });
  });

  /** Fijar/quitar/listar mensajes fijados del chat 1 a 1 — mismo mecanismo ya probado en los grupos
   *  (group_pins), con la única diferencia de que aquí no hay roles: las dos personas pueden fijar y
   *  quitar cualquier mensaje de su propia conversación. */
  route("POST", "/api/chats/:username/messages/:id/pin", true, ({ params, me }) => {
    const other = userByName(decodeURIComponent(params[0]));
    if (!other || other.id === me.id) throw new HttpError(404, "No encontramos a esa persona");
    const [a, bb] = pair(me.id, other.id);
    const m = db.query("SELECT * FROM messages WHERE id = ? AND a = ? AND b = ?").get(Number(params[1]) || 0, a, bb) as Row | null;
    if (!m) throw new HttpError(404, "Ese mensaje ya no está en la conversación");
    if (m.deleted_at != null) throw new HttpError(404, "Ese mensaje ya no está en la conversación");
    if (db.query("SELECT 1 FROM message_pins WHERE message_id = ?").get(m.id)) return json({ ok: true, pinned: true });
    if (pinnedIdsOf(a, bb).size >= MSG_MAX_PINS) throw new HttpError(400, `Una conversación admite hasta ${MSG_MAX_PINS} mensajes fijados`);
    db.query("INSERT INTO message_pins (message_id, a, b, pinned_by, created_at) VALUES (?, ?, ?, ?, ?)").run(m.id, a, bb, me.id, Date.now());
    push(other.id, { t: "msgpin", by: me.username, id: m.id, pinned: true });
    return json({ ok: true, pinned: true });
  });

  route("DELETE", "/api/chats/:username/messages/:id/pin", true, ({ params, me }) => {
    const other = userByName(decodeURIComponent(params[0]));
    if (!other || other.id === me.id) throw new HttpError(404, "No encontramos a esa persona");
    const [a, bb] = pair(me.id, other.id);
    const m = db.query("SELECT * FROM messages WHERE id = ? AND a = ? AND b = ?").get(Number(params[1]) || 0, a, bb) as Row | null;
    if (!m) throw new HttpError(404, "Ese mensaje ya no está en la conversación");
    db.query("DELETE FROM message_pins WHERE message_id = ?").run(m.id);
    push(other.id, { t: "msgpin", by: me.username, id: m.id, pinned: false });
    return json({ ok: true, pinned: false });
  });

  route("GET", "/api/chats/:username/pins", true, ({ params, me }) => {
    const other = userByName(decodeURIComponent(params[0]));
    if (!other) throw new HttpError(404, "No encontramos a esa persona");
    const [a, bb] = pair(me.id, other.id);
    const rows = db.query("SELECT m.* FROM message_pins p JOIN messages m ON m.id = p.message_id WHERE p.a = ? AND p.b = ? ORDER BY p.created_at DESC").all(a, bb) as Row[];
    const pinned = pinnedIdsOf(a, bb);
    return json({ pins: rows.map((m) => messageView(m, me, other, pinned)) });
  });

  /** Programar un mensaje para más tarde: se guarda aparte de "messages" y nadie más que quien lo
   *  programa lo ve hasta que de verdad llega la hora — el barrido (ver scheduledMessagesSweep, al
   *  final de esta función) lo convierte en un mensaje real llamando a sendDirectMessage. */
  route("POST", "/api/chats/:username/schedule", true, async ({ req, me, params }) => {
    if (!sendLimit(String(me.id))) throw new HttpError(429, "Vas muy rápido, espera un momento");
    const other = userByName(decodeURIComponent(params[0]));
    if (!other) throw new HttpError(404, "No encontramos a esa persona");
    if (other.id === me.id) throw new HttpError(400, "No puedes escribirte a ti mismo");
    if (hasBlocked(me.id, other.id) || hasBlocked(other.id, me.id)) throw new HttpError(403, "No se pudo programar el mensaje");
    const b = await body(req);
    const msg = text(b.body, 2000);
    if (!msg) throw new HttpError(400, "El mensaje está vacío");
    checkSticker(msg, me);
    const sendAt = Number(b.sendAt);
    if (!Number.isFinite(sendAt) || sendAt <= Date.now()) throw new HttpError(400, "Elige una fecha y hora futuras");
    if (sendAt > Date.now() + 1000 * 60 * 60 * 24 * 90) throw new HttpError(400, "No se puede programar con más de 90 días de antelación");
    const replyTo = replyIdOf(b.replyTo);
    const [a, bb] = pair(me.id, other.id);
    if (replyTo != null && !db.query("SELECT 1 FROM messages WHERE id = ? AND a = ? AND b = ?").get(replyTo, a, bb)) throw new HttpError(400, "Ese mensaje ya no está en la conversación");
    const info = db
      .query("INSERT INTO scheduled_messages (a, b, sender, body, reply_to, send_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(a, bb, me.id, msg, replyTo, sendAt, Date.now());
    const row = db.query("SELECT * FROM scheduled_messages WHERE id = ?").get(Number(info.lastInsertRowid)) as Row;
    return json({ scheduled: scheduledMessageView(row) }, 201);
  });

  /** Lista de lo que YO tengo programado en este chat (nunca lo de la otra persona, que no se entera). */
  route("GET", "/api/chats/:username/schedule", true, ({ me, params }) => {
    const other = userByName(decodeURIComponent(params[0]));
    if (!other) throw new HttpError(404, "No encontramos a esa persona");
    const [a, bb] = pair(me.id, other.id);
    const rows = db.query("SELECT * FROM scheduled_messages WHERE a = ? AND b = ? AND sender = ? ORDER BY send_at ASC").all(a, bb, me.id) as Row[];
    return json({ scheduled: rows.map(scheduledMessageView) });
  });

  /** Cancelar un mensaje programado propio, antes de que le toque enviarse. */
  route("DELETE", "/api/chats/:username/schedule/:id", true, ({ me, params }) => {
    const other = userByName(decodeURIComponent(params[0]));
    if (!other) throw new HttpError(404, "No encontramos a esa persona");
    const info = db.query("DELETE FROM scheduled_messages WHERE id = ? AND sender = ?").run(Number(params[1]) || 0, me.id);
    if (info.changes === 0) throw new HttpError(404, "Ese mensaje ya se envió o no existe");
    return json({ ok: true });
  });

  // ---------- "reto rápido" (3 en raya dentro de un chat, 23-dic) ----------
  const TTT_WINS = [
    [0, 1, 2], [3, 4, 5], [6, 7, 8], // filas
    [0, 3, 6], [1, 4, 7], [2, 5, 8], // columnas
    [0, 4, 8], [2, 4, 6], // diagonales
  ];
  function tttGameOf(id: number, me: Row): Row {
    const g = db.query("SELECT * FROM chat_games WHERE id = ?").get(id) as Row | null;
    if (!g || (g.a !== me.id && g.b !== me.id)) throw new HttpError(404, "Esa partida ya no existe");
    return g;
  }
  function tttView(g: Row, me: Row) {
    const otherId = g.a === me.id ? g.b : g.a;
    const youAreX = g.starter === me.id;
    return {
      id: g.id,
      board: (g.board as string).split(""),
      yourMark: youAreX ? "X" : "O",
      yourTurn: g.status === "playing" && g.turn === me.id,
      status: g.status as string, // "playing" | "won" | "draw"
      winner: g.status === "won" ? (g.winner === me.id ? "you" : "them") : null,
      otherId,
    };
  }
  /** Retar a alguien a un 3 en raya: crea la partida y manda un mensaje normal que apunta a ella
   *  (":ttt:id:"), igual que compartir una historia — así el reto aparece en el propio chat. */
  route("POST", "/api/chats/:username/games", true, ({ me, params }) => {
    if (!sendLimit(String(me.id))) throw new HttpError(429, "Vas muy rápido, espera un momento");
    const other = userByName(decodeURIComponent(params[0]));
    if (!other) throw new HttpError(404, "No encontramos a esa persona");
    if (other.id === me.id) throw new HttpError(400, "No puedes retarte a ti mismo");
    if (hasBlocked(me.id, other.id)) throw new HttpError(403, "Desbloquea a esta persona para escribirle");
    if (hasBlocked(other.id, me.id)) throw new HttpError(403, "No se pudo enviar el reto");
    messageGate(me, other);
    const [a, bb] = pair(me.id, other.id);
    const info = db
      .query("INSERT INTO chat_games (a, b, starter, turn, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)")
      .run(a, bb, me.id, me.id, Date.now(), Date.now());
    const g = db.query("SELECT * FROM chat_games WHERE id = ?").get(Number(info.lastInsertRowid)) as Row;
    sendDirectMessage(me, other, `:ttt:${g.id}:`);
    return json({ game: tttView(g, me) }, 201);
  });
  route("GET", "/api/chats/:username/games/:id", true, ({ me, params }) => {
    const other = userByName(decodeURIComponent(params[0]));
    if (!other) throw new HttpError(404, "No encontramos a esa persona");
    const g = tttGameOf(Number(params[1]) || 0, me);
    if (g.a !== Math.min(me.id, other.id) || g.b !== Math.max(me.id, other.id)) throw new HttpError(404, "Esa partida ya no existe");
    return json({ game: tttView(g, me) });
  });
  /** Jugar una casilla (0-8). Quien retó siempre es "X" y empieza; se turnan por id de usuario, no por marca. */
  route("POST", "/api/chats/:username/games/:id/move", true, async ({ req, me, params }) => {
    const other = userByName(decodeURIComponent(params[0]));
    if (!other) throw new HttpError(404, "No encontramos a esa persona");
    if (hasBlocked(me.id, other.id) || hasBlocked(other.id, me.id)) throw new HttpError(403, "No puedes jugar en este chat");
    const g = tttGameOf(Number(params[1]) || 0, me);
    if (g.a !== Math.min(me.id, other.id) || g.b !== Math.max(me.id, other.id)) throw new HttpError(404, "Esa partida ya no existe");
    if (g.status !== "playing") throw new HttpError(400, "Esa partida ya terminó");
    if (g.turn !== me.id) throw new HttpError(400, "No es tu turno");
    const b = await body(req);
    const cell = Number(b.cell);
    if (!Number.isInteger(cell) || cell < 0 || cell > 8) throw new HttpError(400, "Casilla no válida");
    const board = (g.board as string).split("");
    if (board[cell] !== "-") throw new HttpError(400, "Esa casilla ya está ocupada");
    const mark = g.starter === me.id ? "X" : "O";
    board[cell] = mark;
    const won = TTT_WINS.some((line) => line.every((i) => board[i] === mark));
    const draw = !won && board.every((c) => c !== "-");
    const status = won ? "won" : draw ? "draw" : "playing";
    const nextTurn = other.id; // se turnan por persona, no por marca
    db.query("UPDATE chat_games SET board = ?, turn = ?, status = ?, winner = ?, updated_at = ? WHERE id = ?").run(board.join(""), nextTurn, status, won ? me.id : null, Date.now(), g.id);
    const fresh = db.query("SELECT * FROM chat_games WHERE id = ?").get(g.id) as Row;
    // avisa en vivo a quien tenga el chat/la partida abiertos, igual que con los cambios de pareja/nivel
    push(other.id, { t: "game", id: g.id });
    push(me.id, { t: "game", id: g.id });
    return json({ game: tttView(fresh, me) });
  });

  /** Responder a una historia (desde el visor): a diferencia de un mensaje de chat normal, hace falta
   *  comprobar "quién puede responder" de esa historia en concreto, no solo bloqueos. El
   *  mensaje guarda a qué historia responde, para enseñarla encima del texto. */
  route("POST", "/api/stories/:id/reply", true, async ({ req, me, params }) => {
    if (!sendLimit(String(me.id))) throw new HttpError(429, "Vas muy rápido, espera un momento");
    const storyId = Number(params[0]);
    const other = storyForReply(storyId, me);
    if (!other) throw new HttpError(403, "No se puede responder a esta historia");
    if (hasBlocked(me.id, other.id)) throw new HttpError(403, "Desbloquea a esta persona para escribirle");
    if (hasBlocked(other.id, me.id)) throw new HttpError(403, "No se pudo enviar el mensaje");
    const b = await body(req);
    const t = text(b.text, 300);
    if (!t) throw new HttpError(400, "Escribe algo para responder");
    return json(sendDirectMessage(me, other, t, null, storyId), 201);
  });

  /** Nota de voz: un audio corto grabado con el micrófono, como mensaje propio del chat (no un sticker). */
  route("PUT", "/api/chats/:username/voice", true, async ({ req, me, params }) => {
    if (!sendLimit(String(me.id))) throw new HttpError(429, "Vas muy rápido, espera un momento");
    if (!voiceNoteLimit(String(me.id))) throw new HttpError(429, "Has mandado muchas notas de voz seguidas, espera un poco");
    const other = userByName(decodeURIComponent(params[0]));
    if (!other) throw new HttpError(404, "No encontramos a esa persona");
    if (other.id === me.id) throw new HttpError(400, "No puedes escribirte a ti mismo");
    if (hasBlocked(me.id, other.id)) throw new HttpError(403, "Desbloquea a esta persona para escribirle");
    if (hasBlocked(other.id, me.id)) throw new HttpError(403, "No se pudo enviar el mensaje");
    const ctype = (req.headers.get("content-type") ?? "").toLowerCase();
    if (!ctype.startsWith("audio/")) throw new HttpError(415, "Debe ser un audio");
    if (Number(req.headers.get("content-length") ?? 0) > VOICE_NOTE_BYTES) throw new HttpError(413, `La nota de voz pesa demasiado (máximo ${Math.round(VOICE_NOTE_BYTES / 1024)} KB)`);
    const bytes = new Uint8Array(await req.arrayBuffer());
    if (!bytes.length) throw new HttpError(400, "No se recibió ningún audio");
    if (bytes.length > VOICE_NOTE_BYTES) throw new HttpError(413, `La nota de voz pesa demasiado (máximo ${Math.round(VOICE_NOTE_BYTES / 1024)} KB)`);
    const dur = Number(req.headers.get("x-voice-duration-ms") ?? NaN);
    if (!Number.isFinite(dur) || dur <= 0 || dur > VOICE_NOTE_MS_MAX + 500) throw new HttpError(400, `La nota de voz no puede durar más de ${VOICE_NOTE_MS_MAX / 1000} segundos`);
    const [a, bb] = pair(me.id, other.id);
    // la cita se valida antes de guardar el audio, para no dejar notas de voz huérfanas si falla
    const replyTo = replyIdOf(req.headers.get("x-reply-to"));
    if (replyTo != null && !db.query("SELECT 1 FROM messages WHERE id = ? AND a = ? AND b = ?").get(replyTo, a, bb)) throw new HttpError(400, "Ese mensaje ya no está en la conversación");
    const gate = messageGate(me, other);
    const token = newVoiceToken();
    db.query("INSERT INTO voice_notes (token, a, b, sender, mime, data, duration_ms, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(token, a, bb, me.id, ctype, bytes, Math.round(dur), Date.now());
    const msg = `:voice:${token}:${Math.round(dur)}:`;
    return json({ ...sendDirectMessage(me, other, msg, replyTo), requestPending: gate.pending }, 201);
  });

  /** Una foto o un vídeo (con pie opcional) o un documento. Pasan por las mismas puertas que un mensaje escrito. */
  for (const kind of ["image", "file"] as const) route("PUT", `/api/chats/:username/${kind}`, true, async ({ req, me, params }) => {
    if (!sendLimit(String(me.id))) throw new HttpError(429, "Vas muy rápido, espera un momento");
    const other = userByName(decodeURIComponent(params[0]));
    if (!other) throw new HttpError(404, "No encontramos a esa persona");
    if (other.id === me.id) throw new HttpError(400, "No puedes escribirte a ti mismo");
    if (hasBlocked(me.id, other.id)) throw new HttpError(403, "Desbloquea a esta persona para escribirle");
    if (hasBlocked(other.id, me.id)) throw new HttpError(403, kind === "image" ? "No se pudo enviar la foto" : "No se pudo enviar el archivo");
    const [a, bb] = pair(me.id, other.id);
    const replyTo = replyIdOf(req.headers.get("x-reply-to"));
    if (replyTo != null && !db.query("SELECT 1 FROM messages WHERE id = ? AND a = ? AND b = ?").get(replyTo, a, bb)) throw new HttpError(400, "Ese mensaje ya no está en la conversación");
    const gate = messageGate(me, other);
    const msg = await (kind === "image" ? media.store : media.storeFile)(req, me, { a, b: bb });
    return json({ ...sendDirectMessage(me, other, msg, replyTo), requestPending: gate.pending }, 201);
  });
  route("GET", "/api/chat-file/:token", true, ({ params, me }) => media.serveFile(params[0], me));
  route("GET", "/api/chat-image/:token", true, ({ params, me }) => media.serve(params[0], me));
  route("POST", "/api/chat-once/:token", true, ({ params, me }) => media.openOnce(params[0], me));
  route("POST", "/api/chat-once/:token/seen", true, ({ params, me }) => {
    const sender = media.sawOnce(params[0], me);
    if (sender != null) push(sender, { t: "once", token: params[0] }); // a quien la mandó le cambia a «Abierta» al momento
    return json({ ok: true });
  });
  route("GET", "/api/chat-video/:token", true, ({ params, req, me }) => media.serveVideo(params[0], me, req));
  /** Lo compartido en esta conversación, de lo más nuevo a lo más antiguo: fotos y vídeos, o documentos. */
  for (const [path, like, re] of [["images", "(body LIKE ':img:%' OR body LIKE ':vid%:%')", IMG_RE], ["files", "body LIKE ':file:%'", FILE_RE]] as const) route("GET", `/api/chats/:username/${path}`, true, ({ url, me, params }) => {
    const other = userByName(decodeURIComponent(params[0]));
    if (!other) throw new HttpError(404, "No encontramos a esa persona");
    const [a, bb] = pair(me.id, other.id);
    const before = Number(url.searchParams.get("before")) || Number.MAX_SAFE_INTEGER;
    const rows = db.query(`SELECT id, body, sender, created_at FROM messages WHERE a = ? AND b = ? AND id < ? AND deleted_at IS NULL AND ${like} AND id NOT IN (SELECT message_id FROM message_hides WHERE user_id = ?) ORDER BY id DESC LIMIT 61`).all(a, bb, before, me.id) as Row[];
    return json({ [path]: rows.slice(0, 60).filter((r) => re.test(r.body as string)).map((r) => ({ id: r.id, body: r.body, mine: r.sender === me.id, at: r.created_at })), more: rows.length > 60 });
  });
  /** El audio de una nota de voz solo lo puede escuchar quien participó en esa conversación
   *  (o, si es de un grupo, quien siga siendo miembro de ese grupo). */
  route("GET", "/api/voice-note/:token", true, ({ params, me }) => {
    if (!voiceTokenRe.test(params[0])) throw new HttpError(404, "No encontramos esa nota de voz");
    const v = db.query("SELECT * FROM voice_notes WHERE token = ?").get(params[0]) as Row | null;
    if (!v) throw new HttpError(404, "No encontramos esa nota de voz");
    const allowed = v.group_id != null ? isGroupMember(v.group_id as number, me.id) : v.a === me.id || v.b === me.id;
    if (!allowed) throw new HttpError(404, "No encontramos esa nota de voz");
    return new Response(v.data as Uint8Array, { headers: { "Content-Type": v.mime, "Cache-Control": "private, max-age=86400", "X-Content-Type-Options": "nosniff" } });
  });

  // ---------- llamadas (server/calls.ts) ----------
  const calls = registerCalls({
    db, route, json: (d, st) => json(d, st), body, HttpError, push, sendPush: (uid, n) => sendPush(uid, n), online, userById, userByName, publicUser, photoUrl, blockedEither, limit: callLimit,
    wantsPush: (uid, from) => !isMuted(uid, from) && noticeOn(uid, "messages"),
    gatePending: (me, other) => messageGate(me, other, false).pending,
    log: (me, other, msg, seen) => {
      const [a, b] = pair(me.id, other.id);
      const now = Date.now();
      const here = online(other.id);
      const id = Number(db.query("INSERT INTO messages (a, b, sender, body, created_at, delivered_at, read_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(a, b, me.id, msg, now, here || seen ? now : null, seen ? now : null, timerOf(a, b) ? now + timerOf(a, b) * 1000 : null).lastInsertRowid);
      const row = db.query("SELECT * FROM messages WHERE id = ?").get(id) as Row;
      push(other.id, { t: "message", from: me.username, message: messageView(row, other, me) });
      push(me.id, { t: "message", from: other.username, message: messageView(row, me, other), echo: true });
    },
  });

  // ---------- logros (server/awards.ts) ----------
  const awards = registerAwards({
    db, route, json: (d, st) => json(d, st), body, HttpError, userByName, blockedEither,
    streak: (uid) => {
      let now = 0;
      let best = 0;
      for (const r of db.query("SELECT DISTINCT CASE WHEN a = ?1 THEN b ELSE a END AS other FROM messages WHERE a = ?1 OR b = ?1").all(uid) as Row[]) {
        const l = linkStats(uid, r.other);
        now = Math.max(now, l.streak);
        best = Math.max(best, l.best);
      }
      return { now, best };
    },
    won: (uid, award, tier) => {
      const n = awardStep(award, tier);
      notify(uid, "award", uid, { noteText: JSON.stringify({ award, tier, n }) });
      push(uid, { t: "award", award, tier, n });
    },
  });

  /** Destacar o quitar de destacados (26-dic). Solo texto normal: un sticker, nota de voz o contenido
   *  compartido no se destaca (sus tokens no se leen como texto en la lista). Solo lo ve quien lo destaca. */
  route("PUT", "/api/chats/:username/messages/:id/star", true, async ({ req, me, params }) => {
    const other = userByName(decodeURIComponent(params[0]));
    if (!other || other.id === me.id) throw new HttpError(404, "No encontramos a esa persona");
    const [a, bb] = pair(me.id, other.id);
    const m = db.query("SELECT * FROM messages WHERE id = ? AND a = ? AND b = ?").get(Number(params[1]) || 0, a, bb) as Row | null;
    if (!m || m.deleted_at != null || db.query("SELECT 1 FROM message_hides WHERE message_id = ? AND user_id = ?").get(m.id, me.id)) {
      throw new HttpError(404, "Ese mensaje ya no está en la conversación");
    }
    const on = (await body(req)).on === true;
    if (on) {
      if (!isEditableMessageBody(m.body as string)) throw new HttpError(400, "Solo se pueden destacar mensajes de texto");
      db.query("INSERT OR IGNORE INTO message_stars (user_id, message_id, created_at) VALUES (?, ?, ?)").run(me.id, m.id, Date.now());
    } else {
      db.query("DELETE FROM message_stars WHERE user_id = ? AND message_id = ?").run(me.id, m.id);
    }
    return json({ starred: on });
  });

  /** Mis mensajes destacados de esta conversación, del más reciente al más antiguo (26-dic). */
  route("GET", "/api/chats/:username/starred", true, ({ me, params }) => {
    const other = userByName(decodeURIComponent(params[0]));
    if (!other) throw new HttpError(404, "No encontramos a esa persona");
    const [a, bb] = pair(me.id, other.id);
    const rows = db
      .query("SELECT m.* FROM messages m JOIN message_stars s ON s.message_id = m.id AND s.user_id = ? WHERE m.a = ? AND m.b = ? AND m.deleted_at IS NULL AND m.id NOT IN (SELECT message_id FROM message_hides WHERE user_id = ?) ORDER BY m.id DESC LIMIT 100")
      .all(me.id, a, bb, me.id) as Row[];
    return json({ messages: rows.map((m) => ({ id: m.id, mine: m.sender === me.id, body: m.body, at: m.created_at })) });
  });

  /** Buscar dentro de una conversación (26-dic). Solo busca texto normal: nunca mensajes borrados,
   *  ocultos para mí, ni stickers, notas de voz o contenido compartido (sus tokens no son texto). */
  route("GET", "/api/chats/:username/search", true, ({ url, me, params }) => {
    const other = userByName(decodeURIComponent(params[0]));
    if (!other || other.id === me.id) throw new HttpError(404, "No encontramos a esa persona");
    const q = foldText((url.searchParams.get("q") ?? "").trim().slice(0, 80));
    if (q.length < 2) return json({ messages: [] });
    const [a, b] = pair(me.id, other.id);
    const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const rows = db
      .query(`SELECT * FROM messages WHERE a = ? AND b = ? AND deleted_at IS NULL AND ${searchable()} AND ${foldSql("body")} LIKE ? ESCAPE '\\' AND id NOT IN (SELECT message_id FROM message_hides WHERE user_id = ?) ORDER BY id DESC LIMIT 40`)
      .all(a, b, like, me.id) as Row[];
    return json({ messages: rows.flatMap((m) => searchHit(m, q)).map((m) => ({ id: m.id, mine: m.sender === me.id, body: m.body, at: m.created_at })) });
  });

  /** Buscar en todas mis conversaciones, chats y grupos a la vez, con las mismas exclusiones que dentro
   *  de una: ni borrados, ni ocultos para mí, ni bloqueos, ni solicitudes que aún no he aceptado. */
  route("GET", "/api/search/messages", true, ({ url, me }) => {
    const q = foldText((url.searchParams.get("q") ?? "").trim().slice(0, 80));
    if (q.length < 2) return json({ messages: [] });
    const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const dms = (db.query(`SELECT * FROM messages WHERE (a = ?1 OR b = ?1) AND deleted_at IS NULL AND ${searchable()} AND ${foldSql("body")} LIKE ?2 ESCAPE '\\' AND id NOT IN (SELECT message_id FROM message_hides WHERE user_id = ?1) ORDER BY id DESC LIMIT 60`).all(me.id, like) as Row[])
      .flatMap((m) => searchHit(m, q))
      .flatMap((m) => {
        const other = userById(m.a === me.id ? m.b : m.a);
        const req = other && requestRowOf(me.id, other.id);
        if (!other || hasBlocked(me.id, other.id) || hasBlocked(other.id, me.id) || (req?.status === "pending" && req.requester_id !== me.id)) return [];
        return [{ kind: "dm", id: m.id, user: publicUser(other, me), mine: m.sender === me.id, body: m.body, at: m.created_at }];
      });
    const inGroups = (db.query(`SELECT m.*, g.name AS group_name FROM group_messages m JOIN group_members gm ON gm.group_id = m.group_id AND gm.user_id = ?1 JOIN groups g ON g.id = m.group_id
      WHERE m.kind = 'text' AND m.deleted_at IS NULL AND m.thread_id IS NULL AND ${searchable("m.body")} AND ${foldSql("m.body")} LIKE ?2 ESCAPE '\\' AND m.id NOT IN (SELECT message_id FROM group_message_hides WHERE user_id = ?1) ORDER BY m.id DESC LIMIT 60`).all(me.id, like) as Row[])
      .flatMap((m) => searchHit(m, q))
      .filter((m) => m.sender === me.id || !hasBlocked(me.id, m.sender))
      .map((m) => ({ kind: "group", id: m.id, group: { id: m.group_id, name: m.group_name }, who: userById(m.sender)?.name ?? "", mine: m.sender === me.id, body: m.body, at: m.created_at }));
    return json({ messages: [...dms, ...inGroups].sort((x, y) => (y.at as number) - (x.at as number)).slice(0, 60) });
  });

  /** Mensajes temporales: vale para los mensajes nuevos de los dos, y queda dicho en la conversación. */
  route("PUT", "/api/chats/:username/timer", true, async ({ req, me, params }) => {
    if (!sendLimit(String(me.id))) throw new HttpError(429, "Vas muy rápido, espera un momento");
    const other = userByName(decodeURIComponent(params[0]));
    if (!other || other.id === me.id) throw new HttpError(404, "No encontramos a esa persona");
    if (hasBlocked(me.id, other.id) || hasBlocked(other.id, me.id)) throw new HttpError(403, "No se pudo cambiar en este chat");
    if (requestRowOf(me.id, other.id)?.status === "pending" || !hasChat(me.id, other.id)) throw new HttpError(403, "Podrás usarlos cuando ya estéis hablando");
    const { seconds } = await body(req);
    if (!TIMERS.includes(seconds)) throw new HttpError(400, "Elige 24 horas, 7 días, 90 días o nunca");
    const [a, bb] = pair(me.id, other.id);
    if (timerOf(a, bb) === seconds) return json({ timer: seconds });
    const now = Date.now();
    const id = db.transaction(() => {
      db.query("INSERT OR REPLACE INTO chat_timers (a, b, seconds) VALUES (?, ?, ?)").run(a, bb, seconds);
      return Number(db.query("INSERT INTO messages (a, b, sender, body, created_at, delivered_at, read_at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(a, bb, me.id, `:timer:${seconds}:`, now, now, now).lastInsertRowid);
    })();
    const row = db.query("SELECT * FROM messages WHERE id = ?").get(id) as Row;
    push(other.id, { t: "message", from: me.username, message: messageView(row, other, me) });
    push(me.id, { t: "message", from: other.username, message: messageView(row, me, other), echo: true });
    return json({ timer: seconds });
  });

  /** Silenciar o volver a activar los avisos de una conversación (26-dic). Solo afecta al aviso push
   *  de quien silencia: los mensajes siguen llegando al chat, y la otra persona no se entera. */
  route("PUT", "/api/chats/:username/mute", true, async ({ req, me, params }) => {
    const other = userByName(decodeURIComponent(params[0]));
    if (!other || other.id === me.id) throw new HttpError(404, "No encontramos a esa persona");
    const b = await body(req);
    const on = b.on === true;
    if (on) db.query("INSERT OR REPLACE INTO chat_mutes (owner_id, other_id, until) VALUES (?, ?, ?)").run(me.id, other.id, muteUntil(b.hours));
    else db.query("DELETE FROM chat_mutes WHERE owner_id = ? AND other_id = ?").run(me.id, other.id);
    return json({ muted: on });
  });

  /** Vaciar la conversación solo para mí (26-dic): cada mensaje se oculta de mi lado, igual que borrar
   *  "para mí", pero en bloque. La otra persona conserva todos sus mensajes. */
  route("POST", "/api/chats/:username/clear", true, ({ me, params }) => {
    const other = userByName(decodeURIComponent(params[0]));
    if (!other || other.id === me.id) throw new HttpError(404, "No encontramos a esa persona");
    const [a, bb] = pair(me.id, other.id);
    db.query("INSERT OR IGNORE INTO message_hides (message_id, user_id) SELECT id, ? FROM messages WHERE a = ? AND b = ?").run(me.id, a, bb);
    return json({ ok: true });
  });

  /** Marca como leído lo que me mandó `other` y, de paso, como entregado. Lo usan la ruta de leer y
   *  "Marcar como leído" desde la lista de chats (26-dic). Devuelve cuántos mensajes cambiaron. */
  const markChatRead = (me: Row, other: Row): number => {
    const [a, b] = pair(me.id, other.id);
    // leerlo implica que de verdad llegó a este aparato, así que de paso se marca "entregado" si por
    // lo que sea no se había marcado ya (p. ej. se leyó justo al conectar, antes del aviso de arriba)
    const now = Date.now();
    db.query("UPDATE messages SET delivered_at = ? WHERE a = ? AND b = ? AND sender = ? AND delivered_at IS NULL").run(now, a, b, other.id);
    const res = db.query("UPDATE messages SET read_at = ? WHERE a = ? AND b = ? AND sender = ? AND read_at IS NULL").run(now, a, b, other.id);
    if (res.changes > 0 && receiptsVisible(me, other)) push(other.id, { t: "read", by: me.username });
    return res.changes;
  };

  route("POST", "/api/chats/:username/read", true, ({ me, params }) => {
    const other = userByName(decodeURIComponent(params[0]));
    if (!other) throw new HttpError(404, "No encontramos a esa persona");
    return json({ read: markChatRead(me, other) });
  });

  /** Fijar (hasta 3), archivar o marcar como no leído un chat 1 a 1 (26-dic). Como WhatsApp e Instagram:
   *  son preferencias de quien lo hace; la otra persona no se entera. Con `read: true` lo marca como leído. */
  route("POST", "/api/chats/:username/prefs", true, async ({ req, me, params }) => {
    const other = userByName(decodeURIComponent(params[0]));
    if (!other) throw new HttpError(404, "No encontramos a esa persona");
    const input = await body(req);
    const current = db.query("SELECT * FROM chat_prefs WHERE owner_id = ? AND other_id = ?").get(me.id, other.id) as Row | null;
    let pinnedAt = (current?.pinned_at as number | null) ?? null;
    let archived = Number(current?.archived ?? 0);
    let markedUnread = Number(current?.marked_unread ?? 0);
    if (typeof input?.pinned === "boolean") {
      if (!input.pinned) pinnedAt = null;
      else if (pinnedAt == null) {
        const pinnedNow = Number((db.query("SELECT COUNT(*) AS n FROM chat_prefs WHERE owner_id = ? AND pinned_at IS NOT NULL").get(me.id) as Row).n);
        if (pinnedNow >= MAX_PINNED_CHATS) throw new HttpError(400, `Solo puedes fijar ${MAX_PINNED_CHATS} chats`);
        pinnedAt = Date.now();
      }
    }
    if (typeof input?.archived === "boolean") {
      archived = input.archived ? 1 : 0;
      if (archived) pinnedAt = null; // un chat archivado no se queda fijado arriba
    }
    if (typeof input?.unread === "boolean") markedUnread = input.unread ? 1 : 0;
    if (input?.read === true) {
      markChatRead(me, other);
      markedUnread = 0;
    }
    db.query("INSERT INTO chat_prefs (owner_id, other_id, pinned_at, archived, marked_unread) VALUES (?, ?, ?, ?, ?) ON CONFLICT(owner_id, other_id) DO UPDATE SET pinned_at = excluded.pinned_at, archived = excluded.archived, marked_unread = excluded.marked_unread").run(me.id, other.id, pinnedAt, archived, markedUnread);
    return json({ prefs: chatPrefView(db.query("SELECT * FROM chat_prefs WHERE owner_id = ? AND other_id = ?").get(me.id, other.id) as Row) });
  });

  // ---------- fondos de chat (server/backgrounds.ts): mismos para 1 a 1 y grupos ----------
  const mediaDir = opts.mediaDir ?? join(dirname(opts.dbPath === ":memory:" ? join(tmpdir(), "app-mem") : opts.dbPath), "media" + (opts.dbPath === ":memory:" ? "-" + process.pid + "-" + Date.now() : ""));
  const bg = registerBackgrounds({ db, HttpError, makeLimiter, imageInfo, mediaDir });
  const pairKey = (x: number, y: number) => pair(x, y).join("-");
  const reportBg = (reporterId: number, targetId: number, detail: string, b: Row) => {
    if (!REPORT_REASONS.includes(b.reason)) throw new HttpError(400, "Elige un motivo");
    db.query("INSERT INTO reports (reporter_id, target_id, message_body, reason, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)").run(reporterId, targetId, detail, b.reason, text(b.detail, 300), Date.now());
  };

  route("GET", "/api/bg/presets", true, () => json({ presets: CHAT_BG_PRESETS, imageMaxKb: Math.round(BG_IMAGE_MAX_BYTES / 1024), videoMaxMb: Math.round(BG_VIDEO_MAX_BYTES / 1048576) }));

  route("GET", "/api/chats/:username/background", true, ({ me, params }) => {
    const other = userByName(decodeURIComponent(params[0]));
    if (!other) throw new HttpError(404, "No encontramos a esa persona");
    return json({ background: bg.getView("dm", pairKey(me.id, other.id)) });
  });
  route("PUT", "/api/chats/:username/background", true, async ({ req, me, params }) => {
    const other = userByName(decodeURIComponent(params[0]));
    if (!other) throw new HttpError(404, "No encontramos a esa persona");
    if (blockedEither(me.id, other.id)) throw new HttpError(403, "No podéis compartir fondo de chat");
    if (!bg.setLimit(String(me.id))) throw new HttpError(429, "Has cambiado el fondo muchas veces, espera un poco");
    const b = await body(req);
    const id = bg.validatePreset(b.preset, premiumTier(me));
    bg.setPreset("dm", pairKey(me.id, other.id), id, me.id);
    push(other.id, { t: "bg", scope: "dm", with: me.username });
    return json({ background: bg.getView("dm", pairKey(me.id, other.id)) });
  });
  route("POST", "/api/chats/:username/background/upload", true, async ({ req, url, me, params }) => {
    const other = userByName(decodeURIComponent(params[0]));
    if (!other) throw new HttpError(404, "No encontramos a esa persona");
    if (blockedEither(me.id, other.id)) throw new HttpError(403, "No podéis compartir fondo de chat");
    if (!bg.setLimit(String(me.id))) throw new HttpError(429, "Has cambiado el fondo muchas veces, espera un poco");
    const up = await bg.readUpload(req, url.searchParams.get("kind"));
    const skey = pairKey(me.id, other.id);
    if (up.isVideo) bg.setVideo("dm", skey, up.mime, up.ext, up.bytes, me.id);
    else bg.setImage("dm", skey, up.mime, up.bytes, me.id);
    push(other.id, { t: "bg", scope: "dm", with: me.username });
    return json({ background: bg.getView("dm", skey) }, 201);
  });
  route("DELETE", "/api/chats/:username/background", true, ({ me, params }) => {
    const other = userByName(decodeURIComponent(params[0]));
    if (!other) throw new HttpError(404, "No encontramos a esa persona");
    bg.clear("dm", pairKey(me.id, other.id));
    push(other.id, { t: "bg", scope: "dm", with: me.username });
    return json({ ok: true });
  });
  route("GET", "/api/bg/dm/:skey/media", true, ({ req, me, params }) => {
    const skey = decodeURIComponent(params[0]);
    const [a, b2] = skey.split("-").map(Number);
    if (![a, b2].includes(me.id)) throw new HttpError(404, "No hay fondo");
    return bg.mediaResponse(req, "dm", skey);
  });
  route("POST", "/api/chats/:username/background/report", true, async ({ req, me, params }) => {
    const other = userByName(decodeURIComponent(params[0]));
    if (!other) throw new HttpError(404, "No encontramos a esa persona");
    const skey = pairKey(me.id, other.id);
    const setBy = bg.who("dm", skey);
    if (!setBy) throw new HttpError(404, "No hay fondo que denunciar");
    const b = await body(req);
    reportBg(me.id, setBy, `Fondo del chat con @${other.username}`, b);
    return json({ ok: true });
  });

  // ---------- grupos (server/groups.ts) ----------
  const groupsApi = registerGroups({ db, route, json: (d, st) => json(d, st), body, text, HttpError, push, notify, userById, userByName, publicUser, hasBlocked, blockedEither, makeLimiter, sendLimit, verifyAt: opts.groupVerifyAt, checkSticker, checkReactionSticker, bg, reportReasons: REPORT_REASONS, imageInfo, testMode: opts.premiumTestMode ?? true, sendPush: (uid, notif) => sendPush(uid, notif), online, noticeOn, voice: { limiter: voiceNoteLimit, maxBytes: VOICE_NOTE_BYTES, maxMs: VOICE_NOTE_MS_MAX, newToken: newVoiceToken }, media });
  registerChatLists({ db, route, json: (d, st) => json(d, st), body, text, HttpError });
  const reminders = registerReminders({
    db, route, json: (d, st) => json(d, st), body, HttpError,
    due: (uid, sender, ref) => {
      notify(uid, "reminder", sender, { noteText: JSON.stringify(ref) });
      push(uid, { t: "reminder", ...ref });
      if (!online(uid)) sendPush(uid, { title: "Me pediste que te lo recordara", body: `Un mensaje de ${ref.name}`, url: ref.group ? `#/grupo/${ref.group}/mensaje/${ref.message}` : `#/chat/${ref.chat}/mensaje/${ref.message}`, tag: `reminder-${ref.message}` });
    },
  });
  isGroupMember = groupsApi.isMember;

  // ---------- estilo del perfil y notas (server/extras.ts) ----------
  const security = registerSecurity({
    db, route, json: (d, st) => json(d, st), body, HttpError, makeLimiter,
    limitAttempts: (req, server) => { if (!authLimit(clientIp(req, server))) throw new HttpError(429, "Demasiados intentos, espera un minuto"); },
    sessionHash: (req) => sha256(getCookie(req, "session") ?? ""),
    closeSockets: (id) => { for (const ws of sockets.get(id) ?? []) try { ws.close(); } catch {} },
  });
  registerAccount({
    db, route, json: (d, st) => json(d, st), body, text, HttpError, userByName, userById, selfUser, sha256, usernameRe: USERNAME_RE,
    sessionToken: (req) => getCookie(req, "session"),
    limitAttempts: (req, server) => { if (!authLimit(clientIp(req, server as any))) throw new HttpError(429, "Demasiados intentos, espera un minuto"); },
    closeSockets: (id) => { for (const ws of sockets.get(id) ?? []) try { ws.close(); } catch {} },
  });
  registerExtras({ canTag, db, route, json: (d, st) => json(d, st), body, text, HttpError, push, notify, userById, userByName, publicUser, selfUser, blockedEither, makeLimiter });

  // ---------- Premium (server/premium.ts) ----------
  registerPremium({ db, route, json: (d, st) => json(d, st), body, text, HttpError, push, userById, userByName, selfUser, blockedEither, makeLimiter, testMode: opts.premiumTestMode ?? true });

  // ---------- Promoción de pago del propio perfil (server/promotion.ts; ver también groups.ts para grupos) ----------
  route("GET", "/api/promotion", true, ({ me }) => {
    const u = userById(me.id)!;
    return json({ promotion: { active: isPromoted(u), until: isPromoted(u) ? u.promoted_until : null, plans: PROMO_PLANS, testMode: opts.premiumTestMode ?? true } });
  });
  route("POST", "/api/promotion/activate", true, async ({ req, me }) => {
    if (!(opts.premiumTestMode ?? true)) throw new HttpError(403, "Los pagos todavía no están activados");
    const b = await body(req);
    const days = promoDays(b.plan);
    if (!days) throw new HttpError(400, "Plan no válido");
    const u = userById(me.id)!;
    const base = Math.max(Date.now(), u.promoted_until ?? 0);
    db.query("UPDATE users SET promoted_until = ? WHERE id = ?").run(base + days * PROMO_DAY_MS, me.id);
    const updated = userById(me.id)!;
    return json({ promotion: { active: isPromoted(updated), until: updated.promoted_until, plans: PROMO_PLANS, testMode: opts.premiumTestMode ?? true } });
  });

  // ---------- historias de 24 h (server/stories.ts) ----------
  let storyState: ReturnType<typeof registerStories>["storyState"];
  {
    const storiesApi = registerStories({ quiet, canTag, db, route, json: (d, st) => json(d, st), body, text, HttpError, push, notify, userById, userByName, publicUser, blockedEither, hasChat, imageInfo, makeLimiter, fetchImpl: opts.fetchImpl, canSeePost: (postId, me) => canSeePost(postId, me), mediaDir, reportReasons: REPORT_REASONS });
    canSeeStoryToShare = storiesApi.canSeeStory;
    storyForReply = storiesApi.storyForReply;
    storyState = storiesApi.storyState;
  }

  // ---------- vista previa de enlaces (server/link-preview.ts) ----------
  const linkPreviews = registerLinkPreview({ db, route, json: (d, st) => json(d, st), HttpError, makeLimiter, imageInfo, fetchImpl: opts.linkFetch });

  // ---------- mensajes anónimos (server/anon.ts) ----------
  registerAnon({ db, route, json: (d, st) => json(d, st), body, text, HttpError, push, userByName, blockedEither, makeLimiter });

  // ---------- notificaciones push de verdad, aunque la app esté cerrada (server/push.ts) ----------
  ({ sendPush } = registerPush({ db, route, json: (d, st) => json(d, st), body, text, HttpError, makeLimiter }));

  // ---------- publicaciones, feed, seguir y comentarios (server/posts.ts) ----------
  {
    const postsApi = registerPosts({ hiddenWords, quiet, canTag, storyState, db, route, json: (d, st) => json(d, st), body, text, HttpError, push, notify, userById, userByName, publicUser, blockedEither, hasChat, imageInfo, makeLimiter, checkSticker, checkReactionSticker, mediaDir, reportReasons: REPORT_REASONS });
    checkShare = postsApi.checkShare;
    canSeePost = postsApi.canSeePost;
    sweepPolls = postsApi.sweepPolls;
  }

  // ---------- presencia ----------
  function notifyPresence(userId: number) {
    const u = userById(userId);
    if (!u) return;
    const partners = db
      .query("SELECT DISTINCT CASE WHEN a = ?1 THEN b ELSE a END AS other FROM messages WHERE a = ?1 OR b = ?1")
      .all(userId) as Row[];
    for (const p of partners) {
      const viewer = userById(p.other as number);
      if (!viewer) continue;
      const v = publicUser(u, viewer);
      push(viewer.id, { t: "presence", user: u.username, online: v.online, lastSeen: v.lastSeen, hidden: v.presenceHidden });
    }
  }

  // ---------- archivos estáticos ----------
  // Caché en memoria de los estáticos ya leídos/comprimidos, con su huella (tamaño + fecha de cambio).
  // Así un archivo no se vuelve a leer ni a comprimir en cada petición, y el navegador puede
  // preguntar "¿sigue igual?" (ETag → 304 sin cuerpo) en vez de descargarlo otra vez.
  const staticCache = new Map<string, { etag: string; type: string; raw: Uint8Array; gz: Uint8Array | null }>();
  const COMPRESSIBLE = /^(text\/|application\/(javascript|json|xml)|image\/svg\+xml)/;
  // Precarga del arranque (dic-2026): el navegador descubre cada módulo al leer el anterior, así que
  // el arranque es una cascada de ida y vuelta por archivo (~33 peticiones). El servidor recorre los
  // import ESTÁTICOS desde main.js y los pone como <link rel="modulepreload"> en index.html, para que
  // se pidan todos a la vez. Los import() dinámicos (pantallas poco usadas) no se precargan a propósito.
  const STATIC_IMPORT_RE = /(?:^|\n)\s*(?:import|export)\b[^'"`;]*?\bfrom\s*['"](\.{1,2}\/[^'"]+)['"]|(?:^|\n)\s*import\s*['"](\.{1,2}\/[^'"]+)['"]/g;
  function startupModules(entry = "js/main.js", seen = new Set<string>()): string[] {
    const order: string[] = [];
    const walk = (rel: string) => {
      if (seen.has(rel)) return;
      seen.add(rel);
      let src = "";
      try { src = readFileSync(join(webDir, rel), "utf8"); } catch { return; }
      order.push(rel);
      for (const m of src.matchAll(STATIC_IMPORT_RE)) walk(join(dirname(rel), m[1] ?? m[2]));
    };
    walk(entry);
    return order;
  }
  function indexWithPreloads(html: string): string {
    const first = startupModules();
    // Y los de cada pantalla, por la primera parte de la dirección (el # no llega al servidor): route-boot.js pide los de
    // la que se está abriendo a la vez que el arranque, en vez de esperar a que main.js los descubra.
    const view = (name: string) => startupModules(`js/views-${name}.js`, new Set(first));
    const [feed, chat, groups, profile] = ["feed", "chat", "groups", "profile"].map(view);
    const screens = JSON.stringify({ inicio: feed, post: feed, tag: feed, crear: feed, chat, grupos: groups, grupo: groups, perfil: profile, u: profile });
    const tags = `<script type="application/json" id="screens">${screens}</script><script src="/js/route-boot.js"></script>${first.map((rel) => `<link rel="modulepreload" href="/${rel}">`).join("")}`;
    return html.replace('<script type="module" src="/js/main.js"></script>', `${tags}<script type="module" src="/js/main.js"></script>`);
  }

  /** Las respuestas de datos largas (listas de chats, mensajes, grupos) viajan comprimidas: ocupan unas diez veces menos. */
  async function squeeze(req: Request, res: Response): Promise<Response> {
    if (!/\bgzip\b/.test(req.headers.get("accept-encoding") ?? "") || !res.headers.get("content-type")?.startsWith("application/json") || res.headers.has("content-disposition") || res.headers.has("set-cookie")) return res;
    const raw = new Uint8Array(await res.arrayBuffer());
    const headers = new Headers(res.headers);
    if (raw.length < 1500) return new Response(raw, { status: res.status, headers });
    headers.set("Content-Encoding", "gzip");
    headers.append("Vary", "Accept-Encoding");
    return new Response(Bun.gzipSync(raw, { level: 4 }), { status: res.status, headers });
  }

  async function serveStatic(pathname: string, req: Request): Promise<Response> {
    if (pathname === "/favicon.ico") pathname = "/icons/icon-192.png";
    const hasExt = extname(pathname) !== "";
    const rel = pathname === "/" || !hasExt ? "/index.html" : pathname;
    const full = resolve(webDir, "." + rel);
    if (full !== webDir && !full.startsWith(webDir + sep)) return new Response("No encontrado", { status: 404 });
    const file = Bun.file(full);
    if (!(await file.exists())) return new Response("No encontrado", { status: 404 });
    const etag = `W/"${file.size}-${Math.floor(file.lastModified)}"`;
    let hit = staticCache.get(full);
    if (!hit || hit.etag !== etag) {
      const raw = new Uint8Array(await file.arrayBuffer());
      hit = { etag, type: file.type, raw, gz: COMPRESSIBLE.test(file.type) ? Bun.gzipSync(raw, { level: 6 }) : null };
      staticCache.set(full, hit);
    }
    const base = { "Cache-Control": "no-cache", ETag: hit.etag, Vary: "Accept-Encoding", ...SECURITY_HEADERS };
    if (rel === "/index.html") {
      // misma huella que index.html: la versión con precargas se calcula una vez y se guarda aparte
      const pkey = full + "#preload";
      let pre = staticCache.get(pkey);
      if (!pre || pre.etag !== hit.etag) {
        const raw = new TextEncoder().encode(indexWithPreloads(new TextDecoder().decode(hit.raw)));
        pre = { etag: hit.etag, type: hit.type, raw, gz: COMPRESSIBLE.test(hit.type) ? Bun.gzipSync(raw, { level: 6 }) : null };
        staticCache.set(pkey, pre);
      }
      hit = pre;
    }
    if (req.headers.get("if-none-match") === hit.etag) return new Response(null, { status: 304, headers: base });
    const gzipOk = !!hit.gz && /\bgzip\b/.test(req.headers.get("accept-encoding") ?? "");
    const body = gzipOk ? hit.gz! : hit.raw;
    return new Response(req.method === "HEAD" ? null : body, { headers: { ...base, "Content-Type": hit.type, ...(gzipOk ? { "Content-Encoding": "gzip" } : {}), "Content-Length": String(body.byteLength) } });
  }

  // Mensajes programados: barrido cada 15s (mucho más frecuente que el de archivos/historias
  // caducadas porque aquí "a tiempo" importa de verdad — a alguien le puede molestar que su mensaje
  // programado para las 18:00 en punto llegue con minutos de retraso).
  scheduledMessagesSweep();
  const scheduledTimer = setInterval(() => { scheduledMessagesSweep(); expiredMessagesSweep(); groupsApi.sweepEvents(); reminders.sweep(); sweepPolls(); calls.sweep(); awards.sweep(sockets.keys()); }, 15_000);
  const sweepMedia = () => { media.sweep(); linkPreviews.sweep(); };
  sweepMedia();
  const mediaTimer = setInterval(sweepMedia, 3_600_000);
  (scheduledTimer as any).unref?.();
  (mediaTimer as any).unref?.();

  // ---------- servidor ----------
  // Fase 0 de la auditoría de escalabilidad (14-dic): medir antes de tocar nada del núcleo. Quita
  // los identificadores de la ruta para que /api/posts/123 y /api/posts/456 se agrupen juntos
  // (mismo criterio que ya usaba /api/errors para los errores del navegador).
  const anonRoute = (p: string) => p.replace(/\/[^/#?]*\d[^/#?]*/g, "/…");
  const SLOW_MS = 150;
  const logSlow = (method: string, path: string, ms: number, status: number) => {
    if (ms < SLOW_MS) return;
    db.query("INSERT INTO slow_requests (route, method, ms, status, created_at) VALUES (?, ?, ?, ?, ?)").run(anonRoute(path), method, Math.round(ms), status, Date.now());
    db.query("DELETE FROM slow_requests WHERE id <= (SELECT MAX(id) FROM slow_requests) - 2000").run();
  };
  const logServerError = (e: unknown, path: string) => {
    try {
      db.query("INSERT INTO server_errors (message, route, created_at) VALUES (?, ?, ?)").run(String(e instanceof Error ? e.message : e).slice(0, 300), anonRoute(path), Date.now());
      db.query("DELETE FROM server_errors WHERE id <= (SELECT MAX(id) FROM server_errors) - 2000").run();
    } catch { /* el propio registro de errores nunca debe tirar abajo la petición */ }
  };
  const BIG_UPLOADS: [string, RegExp][] = [
    ["PUT", /^\/api\/posts$/],
    ["PUT", /^\/api\/stories\/video$/],
    ["POST", /^\/api\/posts\/[^/]+\/images$/],
    ["PUT", /^\/api\/chats\/[^/]+\/(image|file|voice)$/],
    ["PUT", /^\/api\/groups\/[^/]+\/channels\/[^/]+\/(image|file|voice)$/],
    ["PUT", /^\/api\/groups\/[^/]+\/fx\/[^/]+\/video$/],
    ["PUT", /^\/api\/me\/cover\/video$/],
    ["POST", /^\/api\/chats\/[^/]+\/background\/upload$/],
    ["POST", /^\/api\/groups\/[^/]+\/background\/upload$/],
  ];
  const server = Bun.serve<WSData, undefined>({
    port: opts.port ?? 0,
    hostname: opts.hostname ?? "127.0.0.1",
    maxRequestBodySize: 104 * 1024 * 1024, // un vídeo de 100 MB con su portada; cada ruta pone su propio tope
    async fetch(req, srv) {
      const url = new URL(req.url);
      try {
        if (url.pathname === "/ws") {
          if (!sameOrigin(req)) return new Response("Origen no permitido", { status: 403 });
          const user = authUser(req);
          if (!user) return new Response("No autorizado", { status: 401 });
          return srv.upgrade(req, { data: { userId: user.id } }) ? undefined : new Response("No se pudo abrir el canal", { status: 400 });
        }
        if (url.pathname.startsWith("/api/")) {
          const method = req.method;
          if (method !== "GET" && method !== "HEAD" && !sameOrigin(req)) throw new HttpError(403, "Origen no permitido");
          // Solo las rutas de BIG_UPLOADS admiten más de 1 MB (cada una aplica luego su propio tope). Una ruta nueva
          // que reciba archivos grandes tiene que estar en esa lista: si falta, se rechaza aquí sin que se note por qué.
          if (method !== "GET" && method !== "HEAD" && !BIG_UPLOADS.some(([m, re]) => m === method && re.test(url.pathname))) {
            const cl = req.headers.get("content-length");
            if (Number(cl ?? 0) > 1024 * 1024 || (cl === null && req.headers.has("transfer-encoding"))) throw new HttpError(413, "Datos demasiado grandes");
          }
          for (const r of routes) {
            const m = r.re.exec(url.pathname);
            // HEAD se responde con la misma ruta que GET, sin cuerpo (semántica estándar de HTTP).
            if (!m || (r.method !== method && !(method === "HEAD" && r.method === "GET"))) continue;
            const me = r.auth ? authUser(req) : null;
            if (r.auth && !me) throw new HttpError(401, "Inicia sesión para continuar");
            // Cuenta suspendida por quien administra (panel de denuncias, 21-dic): corta toda acción
            // autenticada al instante, sin esperar a que la sesión caduque — "/api/me" sigue
            // funcionando (auth: false, resuelve su propio "me" aparte) para que la app pueda mostrar
            // la pantalla de "cuenta suspendida" en vez de quedarse pegada en una carga infinita.
            if (r.auth && me && me.suspended === 1) throw new HttpError(403, "Tu cuenta ha sido suspendida por incumplir las normas de Shuji.");
            const started = performance.now();
            const res = await r.fn({ req, url, me: me as Row, params: m.slice(1), server: srv });
            logSlow(method, url.pathname, performance.now() - started, res.status);
            if (method === "HEAD") return new Response(null, { status: res.status, headers: res.headers });
            return await squeeze(req, res);
          }
          throw new HttpError(404, "No existe");
        }
        // «Compartir → Shuji» lo recibe el service worker; si aún no está listo, al menos se abre la app.
        if (req.method === "POST" && url.pathname === "/compartir") return new Response(null, { status: 303, headers: { Location: "/#/compartir" } });
        if (req.method !== "GET" && req.method !== "HEAD") return new Response("No permitido", { status: 405 });
        return await serveStatic(url.pathname, req);
      } catch (e) {
        if (e instanceof HttpError) return json({ error: e.message }, e.status);
        console.error(e);
        logServerError(e, url.pathname);
        return json({ error: "Algo salió mal" }, 500);
      }
    },
    websocket: {
      idleTimeout: 120,
      open(ws) {
        const id = ws.data.userId;
        const set = sockets.get(id) ?? new Set();
        const first = set.size === 0;
        set.add(ws);
        sockets.set(id, set);
        if (first) { notifyPresence(id); flushDeliveries(id); calls.connected(id); }
      },
      message(ws, raw) {
        let data: Row;
        try {
          data = JSON.parse(String(raw));
        } catch {
          return;
        }
        if (data.t === "typing" && typeof data.to === "string") {
          const me = userById(ws.data.userId);
          const other = userByName(data.to);
          if (me && other) push(other.id, { t: "typing", from: me.username });
        }
        // 23-dic: mismo evento, pero para un canal de grupo en vez de un chat 1 a 1
        if (data.t === "typing" && typeof data.group === "number" && typeof data.channel === "number") {
          const me = userById(ws.data.userId);
          if (me) groupsApi.broadcastTyping(data.group, data.channel, me);
        }
      },
      close(ws) {
        const id = ws.data.userId;
        const set = sockets.get(id);
        if (!set) return;
        set.delete(ws);
        if (set.size === 0) {
          sockets.delete(id);
          db.query("UPDATE users SET last_seen = ? WHERE id = ?").run(Date.now(), id);
          groupsApi.leaveAllVoiceEverywhere(id);
          calls.endAll(id);
          notifyPresence(id);
        }
      },
    },
  });

  return {
    server,
    db,
    mediaDir,
    port: server.port,
    // Expuesto solo para que las pruebas puedan disparar el barrido de mensajes programados al
    // instante, en vez de esperar de verdad los 15s reales del intervalo (ver scheduledMessagesSweep).
    sweepScheduledMessages: scheduledMessagesSweep,
    sweepMessages: expiredMessagesSweep,
    sweepEvents: () => groupsApi.sweepEvents(),
    sweepPolls: (now?: number) => sweepPolls(now),
    sweepReminders: (now?: number) => reminders.sweep(now),
    sweepCalls: () => calls.sweep(),
    stop() {
      clearInterval(scheduledTimer);
      clearInterval(mediaTimer);
      server.stop(true);
      db.close();
    },
  };
}
