// Estilo del perfil al estilo Discord/Instagram: efectos animados, stickers y la «nota» del día
// (texto corto con menciones, música y GIF). Todo es decoración: nada da ventajas.
// Para añadir stickers de moda basta con sumar elementos a STICKERS (y su animación en el CSS).
import type { Database } from "bun:sqlite";
import { ITEM_PRICES, ownedItems, ownsItem, premiumTier } from "./premium";
import { COVERS, CUSTOM_PURPOSE, EFFECTS, FRAMES, NAME_STYLES, PURPOSES, STICKERS, THEME_COVERS, THEME_EFFECTS, THEMES, TIER_NAMES, allowed, byId, sortByTheme } from "./catalog";

type Row = Record<string, any>;
const DAY = 86_400_000;

export { EFFECTS, STICKERS } from "./catalog";
export const MAX_STICKERS = 5;
const STICKER_IDS = STICKERS.map((s) => s.id);
/** Nivel de Premium que hace falta para elegir un color de nombre exacto, propio e independiente de la portada. */
const NAME_COLOR_TIER = 2;
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

const NOTE_MAX = 60;
const NOTE_LIFE = DAY; // como en Instagram: dura 24 horas
// Color de fondo de la nota (opcional, gratis para cualquiera — no es decoración de pago): la misma
// paleta ya aprobada de "color de comunidad" que se usa en grupos (ver claude/plan-y-pendientes.md),
// para no inventar colores nuevos pantalla por pantalla. Unos pocos colores sólidos para elegir, no
// un selector de espectro completo — simple, como el de las notas de Instagram.
export const NOTE_COLORS = ["#8F7BF6", "#4FBDBE", "#D9A64E", "#E2735B", "#C97BA3", "#5C8FC9", "#B98B6B"];
const GIF_MAX_BYTES = 700 * 1024;
const GIF_MAX_PX = 480;
const MENTIONS_MAX = 3;
/** Webs de música permitidas para el enlace de la nota (no se aloja audio: solo se enlaza). */
const MUSIC_HOSTS = ["open.spotify.com", "spotify.link", "music.youtube.com", "www.youtube.com", "youtube.com", "youtu.be", "music.apple.com", "soundcloud.com", "www.deezer.com", "deezer.com", "tidal.com", "listen.tidal.com"];

export function gifInfo(b: Uint8Array): { w: number; h: number } | null {
  if (b.length < 10) return null;
  const head = String.fromCharCode(...b.slice(0, 6));
  if (head !== "GIF87a" && head !== "GIF89a") return null;
  return { w: b[6] | (b[7] << 8), h: b[8] | (b[9] << 8) };
}

/** Estilo guardado de una persona, tal como lo ven los demás (el Premium caducado se oculta, pero
 *  una pieza suelta comprada aparte —ver `premium.ts`— no caduca nunca con la suscripción). */
export function profileDecor(u: Row, db: Database) {
  const tier = premiumTier(u);
  let list: string[] = [];
  try {
    const v = JSON.parse(u.stickers ?? "[]");
    // un sticker comprado suelto (ver premium.ts) tampoco caduca con la suscripción, igual que el
    // marco/efecto/nombre de arriba — si no, "comprarlo" no serviría de nada en cuanto bajara de nivel.
    if (Array.isArray(v)) list = v.filter((x) => STICKER_IDS.includes(x) && ((byId(STICKERS, x)?.tier ?? 9) <= tier || ownsItem(db, u.id, "sticker", x))).slice(0, MAX_STICKERS);
  } catch {}
  // El color exacto del nombre es independiente del color de portada: ventaja de Premium Plus (nivel 2),
  // como el "nombre brillante, tú eliges el color" de Discord Nitro. Si baja de nivel, el valor se queda
  // guardado (no se borra solo) pero deja de aplicarse hasta que vuelva a tener Premium Plus.
  const nameColor = tier >= NAME_COLOR_TIER && u.name_color ? (u.name_color as string) : null;
  const effRaw = byId(EFFECTS, u.profile_effect);
  const effect = effRaw && (effRaw.tier <= tier || ownsItem(db, u.id, "effect", effRaw.id)) ? effRaw.id : EFFECTS[0].id;
  const nsRaw = byId(NAME_STYLES, u.name_style);
  const nameStyle = nsRaw && (nsRaw.tier <= tier || ownsItem(db, u.id, "nameStyle", nsRaw.id)) ? nsRaw.id : NAME_STYLES[0].id;
  return { effect, stickers: list, nameStyle, nameColor };
}

export function createExtrasSchema(db: Database) {
  const cols = (db.query("PRAGMA table_info(users)").all() as Row[]).map((c) => c.name);
  const add = (name: string, def: string) => {
    if (!cols.includes(name)) db.exec(`ALTER TABLE users ADD COLUMN ${name} ${def}`);
  };
  add("profile_effect", "TEXT NOT NULL DEFAULT 'none'");
  add("stickers", "TEXT NOT NULL DEFAULT '[]'");
  add("name_style", "TEXT NOT NULL DEFAULT 'none'");
  add("name_color", "TEXT");
  add("note_text", "TEXT NOT NULL DEFAULT ''");
  add("note_music", "TEXT");
  add("note_color", "TEXT");
  add("note_at", "INTEGER");
  db.exec(`
    CREATE TABLE IF NOT EXISTS note_gifs (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      data BLOB NOT NULL,
      ver INTEGER NOT NULL DEFAULT 1
    );
  `);
}

export interface ExtrasContext {
  db: Database;
  route: (method: string, path: string, auth: boolean, fn: (c: any) => Promise<Response> | Response) => void;
  json: (data: unknown, status?: number) => Response;
  body: (req: Request) => Promise<Row>;
  text: (v: unknown, max: number) => string;
  HttpError: new (status: number, message: string) => Error;
  push: (userId: number, payload: unknown) => void;
  /** ¿Puede `me` etiquetar o mencionar a `u`? */
  canTag: (u: Row, me: Row) => boolean;
  notify: (userId: number, type: "follow" | "comment" | "mention", actorId: number, extra?: { postId?: number; commentId?: number; noteText?: string }) => void;
  userById: (id: number) => Row | null;
  userByName: (name: string) => Row | null;
  publicUser: (u: Row, viewer: Row | null) => Row;
  selfUser: (u: Row) => Row;
  blockedEither: (a: number, b: number) => boolean;
  makeLimiter: (max: number, windowMs: number) => (key: string) => boolean;
}

export function registerExtras(c: ExtrasContext) {
  const { db, route, json, body, text, HttpError, push, notify, userById, userByName, publicUser } = c;
  const noteLimit = c.makeLimiter(30, 3_600_000);
  const gifLimit = c.makeLimiter(10, 3_600_000);

  route("GET", "/api/decor", true, ({ me }) => json({
    effects: sortByTheme(EFFECTS, me?.theme_tag, THEME_EFFECTS),
    stickers: STICKERS,
    frames: FRAMES,
    covers: sortByTheme(COVERS, me?.theme_tag, THEME_COVERS),
    nameStyles: NAME_STYLES,
    nameColorTier: NAME_COLOR_TIER,
    tierNames: TIER_NAMES,
    maxStickers: MAX_STICKERS,
    themes: THEMES,
    // para poder sugerir y aplicar de una vez una portada/efecto al elegir un tema, antes de guardar
    themeCovers: THEME_COVERS,
    themeEffects: THEME_EFFECTS,
    purposes: [...PURPOSES, CUSTOM_PURPOSE],
    note: { max: NOTE_MAX, gifMaxKb: GIF_MAX_BYTES / 1024, hosts: MUSIC_HOSTS, colors: NOTE_COLORS },
    // piezas sueltas (marco/efecto/estilo de nombre) que esta persona ya compró aparte, aunque su
    // suscripción de Premium no las cubra — para pintarlas como ya desbloqueadas en el editor.
    itemPrices: ITEM_PRICES,
    owned: me ? ownedItems(db, me.id) : [],
  }));

  route("PATCH", "/api/me/decor", true, async ({ req, me }) => {
    const b = await body(req);
    const tier = premiumTier(me);
    const need = (it: { id: string; tier: number }, what: string, current: boolean, kind: "effect" | "nameStyle") => {
      if (it.tier > tier && !current && !ownsItem(db, me.id, kind, it.id)) throw new HttpError(403, `${what} es parte de ${TIER_NAMES[it.tier]}`);
    };
    let effect = me.profile_effect as string;
    let nameStyle = me.name_style as string;
    let nameColor = (me.name_color as string | null) ?? null;
    let stickers = profileDecor(me, db).stickers;
    if (b.effect !== undefined) {
      const e = byId(EFFECTS, b.effect);
      if (!e) throw new HttpError(400, "Efecto no válido");
      need(e, "Este efecto", e.id === me.profile_effect, "effect");
      effect = e.id;
    }
    if (b.nameStyle !== undefined) {
      const n = byId(NAME_STYLES, b.nameStyle);
      if (!n) throw new HttpError(400, "Estilo de nombre no válido");
      need(n, "Este estilo de nombre", n.id === me.name_style, "nameStyle");
      nameStyle = n.id;
    }
    if (b.nameColor !== undefined) {
      if (b.nameColor === null) {
        nameColor = null;
      } else {
        if (typeof b.nameColor !== "string" || !HEX_COLOR_RE.test(b.nameColor)) throw new HttpError(400, "Color no válido");
        if (tier < NAME_COLOR_TIER && b.nameColor !== me.name_color) throw new HttpError(403, `Elegir el color exacto del nombre es parte de ${TIER_NAMES[NAME_COLOR_TIER]}`);
        nameColor = b.nameColor.toUpperCase();
      }
    }
    if (b.stickers !== undefined) {
      if (!Array.isArray(b.stickers) || b.stickers.length > MAX_STICKERS) throw new HttpError(400, `Puedes poner hasta ${MAX_STICKERS} stickers`);
      if (!b.stickers.every((x: unknown) => typeof x === "string" && STICKER_IDS.includes(x))) throw new HttpError(400, "Sticker no válido");
      const keep = new Set(stickers);
      for (const id of new Set<string>(b.stickers)) {
        const st = byId(STICKERS, id)!;
        if (st.tier > tier && !keep.has(id) && !ownsItem(db, me.id, "sticker", id)) throw new HttpError(403, `El sticker ${st.label} es parte de ${TIER_NAMES[st.tier]}`);
      }
      stickers = [...new Set<string>(b.stickers)];
    }
    db.query("UPDATE users SET profile_effect = ?, stickers = ?, name_style = ?, name_color = ? WHERE id = ?").run(effect, JSON.stringify(stickers), nameStyle, nameColor, me.id);
    return json({ user: c.selfUser(userById(me.id)!) });
  });

  // ---------- notas ----------
  const mentionsIn = (t: string): string[] => [...new Set([...t.matchAll(/@([a-z0-9._]{3,20})/gi)].map((m) => m[1].toLowerCase()))];
  const active = (u: Row) => !!u.note_at && Date.now() - u.note_at < NOTE_LIFE;
  const hasGif = (id: number) => !!db.query("SELECT 1 FROM note_gifs WHERE user_id = ?").get(id);
  /** Quién puede ver la nota: quien la puso, o quien puede ver su perfil y no hay bloqueo. */
  const canSeeNote = (u: Row, viewer: Row) => u.id === viewer.id || (!c.blockedEither(u.id, viewer.id) && !publicUser(u, viewer).limited);

  function noteView(u: Row) {
    if (!active(u) || (!u.note_text && !u.note_music && !hasGif(u.id))) return null;
    let music = null;
    try {
      music = u.note_music ? JSON.parse(u.note_music) : null;
    } catch {}
    const ver = (db.query("SELECT ver FROM note_gifs WHERE user_id = ?").get(u.id) as Row | null)?.ver;
    return {
      text: u.note_text,
      music,
      color: u.note_color && NOTE_COLORS.includes(u.note_color) ? u.note_color : null,
      gif: ver ? `/api/note-gif/${u.username}?v=${ver}` : null,
      at: u.note_at,
      expiresAt: u.note_at + NOTE_LIFE,
      mentions: mentionsIn(u.note_text).filter((n) => userByName(n)),
    };
  }

  function parseMusic(m: unknown) {
    if (m === null || m === undefined) return null;
    const x = (m ?? {}) as Row;
    const title = text(x.title, 40);
    if (!title) throw new HttpError(400, "Pon el título de la canción");
    const artist = text(x.artist, 30);
    let url = "";
    if (x.url) {
      let u: URL;
      try {
        u = new URL(String(x.url));
      } catch {
        throw new HttpError(400, "El enlace de la canción no es válido");
      }
      if (u.protocol !== "https:" || u.username || u.password || !MUSIC_HOSTS.includes(u.hostname)) {
        throw new HttpError(400, "Usa un enlace de Spotify, YouTube, Apple Music, SoundCloud, Deezer o Tidal");
      }
      url = u.toString().slice(0, 300);
    }
    return { title, artist, url };
  }

  route("PUT", "/api/me/note", true, async ({ req, me }) => {
    if (!noteLimit(String(me.id))) throw new HttpError(429, "Has cambiado la nota muchas veces, espera un poco");
    const b = await body(req);
    const t = text(b.text, NOTE_MAX);
    const music = parseMusic(b.music);
    if (b.color !== undefined && b.color !== null && !NOTE_COLORS.includes(b.color)) throw new HttpError(400, "Color no válido");
    const color = b.color && NOTE_COLORS.includes(b.color) ? b.color : null;
    if (!t && !music && !hasGif(me.id)) throw new HttpError(400, "Escribe algo, añade una canción o un GIF");
    // menciones: solo a personas que existen y no tienen bloqueo con quien escribe
    const names = mentionsIn(t);
    if (names.length > MENTIONS_MAX) throw new HttpError(400, `Puedes mencionar hasta ${MENTIONS_MAX} personas`);
    const targets: Row[] = [];
    for (const n of names) {
      const u = userByName(n);
      if (!u) throw new HttpError(400, `No encontramos a @${n}`);
      if (u.id !== me.id && c.canTag(u, me)) targets.push(u);
    }
    const before = active(me) ? mentionsIn(me.note_text as string) : [];
    db.query("UPDATE users SET note_text = ?, note_music = ?, note_color = ?, note_at = ? WHERE id = ?").run(t, music ? JSON.stringify(music) : null, color, Date.now(), me.id);
    const fresh = userById(me.id)!;
    const note = noteView(fresh);
    for (const u of targets) if (!before.includes(u.username.toLowerCase())) { push(u.id, { t: "mention", from: { username: me.username, name: me.name }, text: t }); notify(u.id, "mention", me.id, { noteText: t }); }
    return json({ note });
  });

  route("DELETE", "/api/me/note", true, ({ me }) => {
    db.query("UPDATE users SET note_text = '', note_music = NULL, note_color = NULL, note_at = NULL WHERE id = ?").run(me.id);
    db.query("DELETE FROM note_gifs WHERE user_id = ?").run(me.id);
    return json({ note: null });
  });

  route("PUT", "/api/me/note/gif", true, async ({ req, me }) => {
    if (!gifLimit(String(me.id))) throw new HttpError(429, "Has cambiado el GIF muchas veces, espera un poco");
    if (Number(req.headers.get("content-length") ?? 0) > GIF_MAX_BYTES) throw new HttpError(413, `El GIF pesa demasiado (máximo ${GIF_MAX_BYTES / 1024} KB)`);
    const bytes = new Uint8Array(await req.arrayBuffer());
    if (bytes.length === 0) throw new HttpError(400, "No se recibió ningún GIF");
    if (bytes.length > GIF_MAX_BYTES) throw new HttpError(413, `El GIF pesa demasiado (máximo ${GIF_MAX_BYTES / 1024} KB)`);
    const info = gifInfo(bytes);
    if (!info) throw new HttpError(415, "Usa un archivo GIF");
    if (!info.w || !info.h || info.w > GIF_MAX_PX || info.h > GIF_MAX_PX) throw new HttpError(400, `El GIF no puede pasar de ${GIF_MAX_PX} píxeles de lado`);
    db.query("INSERT INTO note_gifs (user_id, data, ver) VALUES (?1, ?2, 1) ON CONFLICT(user_id) DO UPDATE SET data = ?2, ver = note_gifs.ver + 1").run(me.id, bytes);
    // si la nota había caducado o no existía, empieza una nueva con el GIF
    if (!active(me)) db.query("UPDATE users SET note_text = '', note_music = NULL, note_color = NULL, note_at = ? WHERE id = ?").run(Date.now(), me.id);
    return json({ note: noteView(userById(me.id)!) });
  });

  route("DELETE", "/api/me/note/gif", true, ({ me }) => {
    db.query("DELETE FROM note_gifs WHERE user_id = ?").run(me.id);
    return json({ note: noteView(userById(me.id)!) });
  });

  route("GET", "/api/note-gif/:username", true, ({ params, me }) => {
    const u = userByName(decodeURIComponent(params[0]));
    if (!u || !canSeeNote(u, me) || !active(u)) throw new HttpError(404, "No encontramos ese GIF");
    const row = db.query("SELECT data FROM note_gifs WHERE user_id = ?").get(u.id) as Row | null;
    if (!row) throw new HttpError(404, "No encontramos ese GIF");
    return new Response(row.data as Uint8Array, { headers: { "Content-Type": "image/gif", "Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff" } });
  });

  route("GET", "/api/users/:username/note", true, ({ params, me }) => {
    const u = userByName(decodeURIComponent(params[0]));
    if (!u || !canSeeNote(u, me)) return json({ note: null });
    return json({ note: noteView(u) });
  });

  /** Notas de la gente con quien hablas, de quien te menciona, y la tuya. */
  route("GET", "/api/notes", true, ({ me }) => {
    const partners = (db.query("SELECT DISTINCT CASE WHEN a = ?1 THEN b ELSE a END AS other FROM messages WHERE a = ?1 OR b = ?1").all(me.id) as Row[]).map((r) => r.other as number);
    const since = Date.now() - NOTE_LIFE;
    const ids = new Set<number>(partners);
    const mentioned = new Set<number>();
    const mine = me.username.toLowerCase();
    for (const r of db.query("SELECT id, note_text FROM users WHERE note_at > ? AND note_text LIKE ?").all(since, `%@${mine}%`) as Row[]) {
      if (r.id !== me.id && mentionsIn(r.note_text).includes(mine)) {
        ids.add(r.id);
        mentioned.add(r.id);
      }
    }
    const notes = [...ids]
      .map((id) => userById(id))
      .filter((u): u is Row => !!u && u.id !== me.id && active(u) && canSeeNote(u, me))
      .map((u) => ({ user: publicUser(u, me), note: noteView(u), mentionsMe: mentioned.has(u.id) }))
      .filter((x) => x.note)
      .sort((a, b) => Number(b.mentionsMe) - Number(a.mentionsMe) || b.note!.at - a.note!.at)
      .slice(0, 40);
    return json({ mine: noteView(me), notes });
  });
}
