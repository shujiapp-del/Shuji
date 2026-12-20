// Premium opcional y regalable. Solo da estilo (insignia, marco Aura, portada Nebulosa): nada básico es de pago
// y nada da ventaja. Los pagos reales NO están conectados: en modo prueba se activa gratis para probar el diseño.
// Al publicar en la Play Store, el cobro se hará con Google Play Billing y su comprobación en el servidor
// llamará a `grantPremium` (más abajo) en lugar de las rutas de prueba.
import type { Database } from "bun:sqlite";
import { byId, COVERS, EFFECTS, FRAMES, NAME_STYLES, STICKERS } from "./catalog";

type Row = Record<string, any>;
const DAY = 86_400_000;
export const PREMIUM_COVERS = ["nebula"];

/** Piezas sueltas que se pueden comprar una por una, sin el paquete entero (19-dic, extendido a
 *  portada y stickers el 20-dic): marco, efecto, estilo de nombre, portada y un sticker concreto.
 *  Impulsos de grupo se quedan fuera — no son una pieza de catálogo con un `id`+`tier` fijo como
 *  las demás, sino un cupo de uso sobre una comunidad, así que no encajan en este mecanismo. */
export const ITEM_CATALOGS = { frame: FRAMES, effect: EFFECTS, nameStyle: NAME_STYLES, cover: COVERS, sticker: STICKERS } as const;
export type ItemKind = keyof typeof ITEM_CATALOGS;
/** Precio único por nivel del objeto suelto (no por objeto exacto, para no tener que mantener un
 *  precio distinto por cada uno de los ~28 objetos del catálogo): más barato que el paquete porque
 *  es solo esa pieza, para siempre, sin suscripción. */
export const ITEM_PRICES: Record<number, string> = { 1: "1,49 €", 2: "2,49 €" };
/** Dos niveles: Premium (1) y Premium Plus (2). Todo lo básico es gratis y nada da ventaja. */
export const PLANS = [
  { id: "month", label: "Un mes", days: 30, tier: 1, price: "3,99 €" },
  { id: "year", label: "Un año", days: 365, tier: 1, price: "29,99 €", saveLabel: "Ahorras un 37 %" },
  { id: "plus-month", label: "Plus · un mes", days: 30, tier: 2, price: "6,99 €" },
  { id: "plus-year", label: "Plus · un año", days: 365, tier: 2, price: "49,99 €", saveLabel: "Ahorras un 40 %" },
];
export const TRIAL_DAYS = 7;
export const TIERS = [
  {
    tier: 1,
    name: "Premium",
    text: "Tu perfil y tus grupos, con más estilo.",
    perks: [
      { icon: "star", title: "Insignia ✦ dorada", text: "Junto a tu nombre en todos los sitios de la app." },
      { icon: "frame", title: "Marcos elegantes", text: "Aura, Atardecer y Menta para tu foto de perfil." },
      { icon: "sparkle", title: "Efectos de perfil", text: "Luciérnagas, Brasas, Galaxia, Sakura y Aurora." },
      { icon: "cover", title: "Portada Nebulosa", text: "Una portada animada con estrellas y nebulosas." },
      { icon: "font", title: "Nombres con estilo", text: "Degradado y resplandor en tu nombre." },
      { icon: "sticker", title: "Más stickers", text: "Stickers animados exclusivos en chats y grupos." },
      { icon: "boost", title: "Impulsos de grupo", text: "Mejora las comunidades que te gustan y suben de nivel." },
    ],
  },
  {
    tier: 2,
    name: "Premium Plus",
    text: "Lo más espectacular. Todo desbloqueado.",
    perks: [
      { icon: "all", title: "Todo lo de Premium", text: "Más lo de abajo." },
      { icon: "frame", title: "Marcos top", text: "Llama, Holográfico, Corona, Halo y Rayo." },
      { icon: "sparkle", title: "Efectos top", text: "Fuegos artificiales, Tormenta, Código y Diamantes." },
      { icon: "sticker", title: "Stickers con brillo", text: "Stickers exclusivos con brillo y reflejos." },
      { icon: "font", title: "Nombres top", text: "Brillo que pasa y letras de neón." },
      { icon: "boost", title: "Animaciones top", text: "Aurora y Portal al entrar o salir de tu grupo." },
      { icon: "gift", title: "Dos impulsos", text: "Puedes mejorar hasta dos comunidades a la vez." },
    ],
  },
];
export const PERKS = TIERS.map((t) => ({ id: `tier${t.tier}`, title: t.name, text: t.text }));

export const isPremium = (u: Row | null | undefined) => !!u && (u.premium_until ?? 0) > Date.now();
/** 0 sin suscripción, 1 Premium, 2 Premium Plus. */
export const premiumTier = (u: Row | null | undefined): number => (isPremium(u) ? Math.min(2, Math.max(1, Number(u!.premium_tier) || 1)) : 0);

export interface PremiumContext {
  db: Database;
  route: (method: string, path: string, auth: boolean, fn: (c: any) => Promise<Response> | Response) => void;
  json: (data: unknown, status?: number) => Response;
  body: (req: Request) => Promise<Row>;
  text: (v: unknown, max: number) => string;
  HttpError: new (status: number, message: string) => Error;
  push: (userId: number, payload: unknown) => void;
  userById: (id: number) => Row | null;
  userByName: (name: string) => Row | null;
  selfUser: (u: Row) => Row;
  blockedEither: (a: number, b: number) => boolean;
  makeLimiter: (max: number, windowMs: number) => (key: string) => boolean;
  testMode: boolean;
}

export function createPremiumSchema(db: Database) {
  const cols = (db.query("PRAGMA table_info(users)").all() as Row[]).map((c) => c.name);
  if (!cols.includes("premium_until")) db.exec("ALTER TABLE users ADD COLUMN premium_until INTEGER");
  if (!cols.includes("premium_tier")) db.exec("ALTER TABLE users ADD COLUMN premium_tier INTEGER NOT NULL DEFAULT 1");
  if (!cols.includes("trial_used")) db.exec("ALTER TABLE users ADD COLUMN trial_used INTEGER NOT NULL DEFAULT 0");
  db.exec(`
    CREATE TABLE IF NOT EXISTS premium_gifts (
      id INTEGER PRIMARY KEY,
      from_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      to_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      plan TEXT NOT NULL,
      days INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      accepted_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_gifts_to ON premium_gifts (to_id, accepted_at);
    CREATE TABLE IF NOT EXISTS premium_owned (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind TEXT NOT NULL,
      item_id TEXT NOT NULL,
      acquired_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, kind, item_id)
    );
  `);
}

/** Si la persona tiene esta pieza suelta comprada aparte (independiente de si su suscripción de
 *  Premium la cubre hoy): una vez comprada, es para siempre, no caduca con la suscripción. */
export function ownsItem(db: Database, userId: number, kind: ItemKind, itemId: string): boolean {
  return !!db.query("SELECT 1 FROM premium_owned WHERE user_id = ? AND kind = ? AND item_id = ?").get(userId, kind, itemId);
}

/** Todas las piezas sueltas que la persona tiene compradas, para mostrarlas ya desbloqueadas en el editor. */
export function ownedItems(db: Database, userId: number): { kind: string; id: string }[] {
  return (db.query("SELECT kind, item_id AS id FROM premium_owned WHERE user_id = ?").all(userId) as Row[]).map((r) => ({ kind: r.kind, id: r.id }));
}

export function registerPremium(c: PremiumContext) {
  const { db, route, json, body, text, HttpError, push, userById, userByName } = c;
  const giftLimit = c.makeLimiter(5, 3_600_000);

  /** Suma días de Premium (si ya tiene, se añaden al final). Lo usará la compra real cuando exista. */
  function grantPremium(userId: number, days: number, tier = 1) {
    const u = userById(userId)!;
    const base = Math.max(Date.now(), u.premium_until ?? 0);
    const next = Math.max(premiumTier(u), tier); // si ya tenía un nivel más alto activo, se conserva
    db.query("UPDATE users SET premium_until = ?, premium_tier = ? WHERE id = ?").run(base + days * DAY, next, userId);
  }

  const plan = (id: unknown) => {
    const p = PLANS.find((x) => x.id === id);
    if (!p) throw new HttpError(400, "Plan no válido");
    return p;
  };

  function state(me: Row) {
    const gifts = (db.query("SELECT * FROM premium_gifts WHERE to_id = ? AND accepted_at IS NULL ORDER BY id").all(me.id) as Row[]).map((g) => {
      const from = userById(g.from_id)!;
      return { id: g.id, plan: g.plan, days: g.days, at: g.created_at, from: { username: from.username, name: from.name } };
    });
    const fresh = userById(me.id)!;
    return {
      active: isPremium(fresh),
      tier: premiumTier(fresh),
      tiers: TIERS,
      until: isPremium(fresh) ? fresh.premium_until : null,
      trialAvailable: fresh.trial_used === 0,
      trialDays: TRIAL_DAYS,
      testMode: c.testMode,
      plans: PLANS,
      perks: PERKS,
      gifts,
      itemPrices: ITEM_PRICES,
      owned: ownedItems(db, me.id),
    };
  }

  route("GET", "/api/premium", true, ({ me }) => json({ premium: state(me) }));

  /** Comprar una pieza suelta (un marco, un efecto o un estilo de nombre concretos) sin pagar el
   *  paquete entero — pedido explícito: "separar premium en varias cosas... así es más rentable y
   *  no tan costoso para las personas". Queda comprada para siempre, no depende de la suscripción. */
  route("POST", "/api/premium/buy-item", true, async ({ req, me }) => {
    if (!c.testMode) throw new HttpError(403, "Los pagos todavía no están activados");
    const b = await body(req);
    const kind = String(b.kind) as ItemKind;
    const catalog = ITEM_CATALOGS[kind];
    if (!catalog) throw new HttpError(400, "Tipo de pieza no válido");
    const item = byId(catalog, b.id);
    if (!item) throw new HttpError(400, "Pieza no válida");
    if (item.tier === 0) throw new HttpError(400, "Esto ya es gratis para todos");
    if (premiumTier(userById(me.id)!) >= item.tier) throw new HttpError(400, "Ya tienes esto incluido con tu Premium");
    if (ownsItem(db, me.id, kind, item.id)) throw new HttpError(400, "Ya compraste esta pieza");
    db.query("INSERT INTO premium_owned (user_id, kind, item_id, acquired_at) VALUES (?, ?, ?, ?)").run(me.id, kind, item.id, Date.now());
    return json({ premium: state(me) }, 201);
  });

  route("POST", "/api/premium/trial", true, ({ me }) => {
    const u = userById(me.id)!;
    if (u.trial_used) throw new HttpError(400, "Ya usaste tu prueba gratuita");
    db.query("UPDATE users SET trial_used = 1 WHERE id = ?").run(me.id);
    grantPremium(me.id, TRIAL_DAYS);
    return json({ premium: state(me), user: c.selfUser(userById(me.id)!) });
  });

  route("POST", "/api/premium/activate", true, async ({ req, me }) => {
    if (!c.testMode) throw new HttpError(403, "Los pagos todavía no están activados");
    const p = plan((await body(req)).plan);
    grantPremium(me.id, p.days, p.tier);
    return json({ premium: state(me), user: c.selfUser(userById(me.id)!) });
  });

  route("POST", "/api/premium/gift", true, async ({ req, me }) => {
    if (!c.testMode) throw new HttpError(403, "Los pagos todavía no están activados");
    if (!giftLimit(String(me.id))) throw new HttpError(429, "Has hecho muchos regalos seguidos, espera un poco");
    const b = await body(req);
    const to = userByName(text(b.username, 20));
    if (!to) throw new HttpError(404, "No encontramos a esa persona");
    if (to.id === me.id) throw new HttpError(400, "Para ti, usa «Activar Premium»");
    if (c.blockedEither(me.id, to.id)) throw new HttpError(403, "No se pudo enviar el regalo");
    const p = plan(b.plan);
    db.query("INSERT INTO premium_gifts (from_id, to_id, plan, days, created_at) VALUES (?, ?, ?, ?, ?)").run(me.id, to.id, p.id, p.days, Date.now());
    push(to.id, { t: "gift", from: { username: me.username, name: me.name }, plan: p.id });
    return json({ ok: true, to: { username: to.username, name: to.name }, plan: p.id }, 201);
  });

  route("POST", "/api/premium/gifts/:id/accept", true, ({ me, params }) => {
    const g = db.query("SELECT * FROM premium_gifts WHERE id = ? AND to_id = ? AND accepted_at IS NULL").get(Number(params[0]), me.id) as Row | null;
    if (!g) throw new HttpError(404, "No encontramos ese regalo");
    db.query("UPDATE premium_gifts SET accepted_at = ? WHERE id = ?").run(Date.now(), g.id);
    grantPremium(me.id, g.days, PLANS.find((x) => x.id === g.plan)?.tier ?? 1);
    return json({ premium: state(me), user: c.selfUser(userById(me.id)!), days: g.days });
  });
}
