// Vista previa de un enlace (título, descripción, web y foto), como en WhatsApp. La pide el servidor, así la web enlazada
// no ve a quién se le mandó. Reglas: solo http(s) en su puerto normal, solo direcciones públicas de internet (la dirección
// comprobada es la misma a la que se conecta), pocos saltos, poco tamaño y poco tiempo.
import type { Database } from "bun:sqlite";
import { lookup as dnsLookup } from "node:dns";
import http from "node:http";
import https from "node:https";
import { isIP } from "node:net";
import { gunzipSync } from "node:zlib";

type Row = Record<string, any>;
export type Fetched = { status: number; type: string; body: Uint8Array; location: string | null };
export type LinkFetch = (url: URL, maxBytes: number) => Promise<Fetched>;

const DAY = 86_400_000;
const PAGE_MAX = 700_000;
const IMAGE_MAX = 1_500_000;
const TIMEOUT_MS = 6000;

/** ¿Es una dirección de internet de verdad? Nunca la propia máquina, redes privadas, enlaces locales ni rangos reservados. */
export function isPublicAddress(ip: string): boolean {
  if (isIP(ip) === 4) {
    const [a, b, c] = ip.split(".").map(Number);
    return !(a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168) || (a === 192 && b === 0 && (c === 0 || c === 2)) || (a === 198 && (b === 18 || b === 19)) || (a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113));
  }
  if (isIP(ip) === 6) {
    const parts = ip.toLowerCase().split("%")[0].split(":");
    const first = parseInt(parts[0] || "0", 16);
    const second = parseInt(parts[1] || "0", 16);
    // Solo lo repartido en internet (2000::/3), sin túneles que esconden otra dirección dentro ni el rango de ejemplo.
    return first >= 0x2000 && first <= 0x3fff && first !== 0x2002 && !(first === 0x2001 && (second === 0 || second === 0xdb8));
  }
  return false;
}

/** La dirección lista para visitar, o null si no se debe visitar. */
export function safeUrl(raw: string): URL | null {
  if (raw.length > 1500) return null;
  let u: URL;
  try { u = new URL(raw); } catch { return null; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  if (u.port || u.username || u.password) return null;
  const host = u.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (isIP(host) || !host.includes(".") || /\.(local|localhost|internal|lan|home|corp|test|invalid|example|onion)$/i.test(host)) return null;
  u.hash = "";
  return u;
}

/** Una petición, sin seguir saltos. La conexión se hace a una dirección ya comprobada, no se vuelve a preguntar el nombre. */
const realFetch: LinkFetch = (url, maxBytes) => new Promise((ok, no) => {
  const req = (url.protocol === "https:" ? https : http).request(url, {
    headers: { "User-Agent": "Mozilla/5.0 (compatible; ShujiBot/1.0; vista previa de enlaces)", Accept: "text/html,application/xhtml+xml,image/*;q=0.8", "Accept-Language": "es,en;q=0.7", "Accept-Encoding": "gzip" },
    lookup: ((host: string, opts: any, cb: any) => dnsLookup(host, { all: true }, (err, list) => {
      const good = (list ?? []).filter((x) => isPublicAddress(x.address));
      if (err || !good.length || good.length !== list!.length) return cb(err ?? new Error("dirección no permitida"));
      if (opts?.all) cb(null, good); else cb(null, good[0].address, good[0].family);
    })) as any,
  }, (res) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const done = () => {
      let body: Uint8Array = Buffer.concat(chunks);
      if (res.headers["content-encoding"] === "gzip") try { body = gunzipSync(body, { maxOutputLength: maxBytes * 4, finishFlush: 2 /* Z_SYNC_FLUSH: vale aunque esté cortado */ }); } catch { body = new Uint8Array(); }
      ok({ status: res.statusCode ?? 0, type: String(res.headers["content-type"] ?? ""), body, location: res.headers.location ?? null });
    };
    res.on("data", (d: Buffer) => { size += d.length; if (size > maxBytes) { chunks.push(d.subarray(0, d.length - (size - maxBytes))); res.destroy(); done(); } else chunks.push(d); });
    res.on("end", done);
    res.on("error", no);
  });
  const timer = setTimeout(() => req.destroy(new Error("tardó demasiado")), TIMEOUT_MS);
  req.on("close", () => clearTimeout(timer));
  req.on("error", no);
  req.end();
});

const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", hellip: "…", ndash: "–", mdash: "—", laquo: "«", raquo: "»", rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”", ntilde: "ñ", aacute: "á", eacute: "é", iacute: "í", oacute: "ó", uacute: "ú", iexcl: "¡", iquest: "¿" };
const point = (n: number) => (n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : "");
const plain = (s: string, max: number) => {
  const t = s.replace(/&#x([0-9a-f]{1,6});/gi, (_, x) => point(parseInt(x, 16))).replace(/&#(\d{1,7});/g, (_, d) => point(Number(d))).replace(/&([a-z]+);/gi, (m, n) => ENT[n.toLowerCase()] ?? m)
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]+/g, " ").replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
};

/** Título, descripción, web y foto que anuncia una página en su cabecera. */
export function readPage(html: string, base: URL): { title: string; text: string; site: string; image: string | null } {
  const head = html.slice(0, PAGE_MAX).replace(/<!--[\s\S]*?-->/g, "").replace(/<(script|style|noscript)\b[\s\S]*?<\/\1>/gi, "");
  const meta = new Map<string, string>();
  for (const [tag] of head.matchAll(/<meta\b[^>]{0,3000}>/gi)) {
    const at = (n: string) => { const m = new RegExp(`\\b${n}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, "i").exec(tag); return m ? m[1] ?? m[2] ?? m[3] : null; };
    const key = (at("property") ?? at("name"))?.toLowerCase();
    const value = at("content");
    if (key && value && !meta.has(key)) meta.set(key, value);
  }
  const first = (...keys: string[]) => keys.map((k) => meta.get(k)?.trim()).find(Boolean) ?? "";
  const image = first("og:image:secure_url", "og:image", "og:image:url", "twitter:image", "twitter:image:src");
  let src: string | null = null;
  try { src = image ? new URL(plain(image, 1500), base).href : null; } catch { /* mal escrita: sin foto */ }
  return {
    title: plain(first("og:title", "twitter:title") || (/<title\b[^>]*>([\s\S]{0,1000}?)<\/title>/i.exec(head)?.[1] ?? ""), 140),
    text: plain(first("og:description", "twitter:description", "description"), 220),
    site: plain(first("og:site_name"), 40) || base.hostname.replace(/^www\./, ""),
    image: src,
  };
}

function decode(b: Uint8Array, type: string): string {
  const quick = new TextDecoder("latin1").decode(b.subarray(0, 2048));
  const charset = /charset=["']?([\w-]+)/i.exec(type)?.[1] ?? /<meta[^>]+charset=["']?([\w-]+)/i.exec(quick)?.[1] ?? "utf-8";
  try { return new TextDecoder(charset as any).decode(b); } catch { return new TextDecoder().decode(b); }
}

export interface LinkPreviewContext {
  db: Database;
  route: (method: string, path: string, auth: boolean, fn: (c: any) => Response | Promise<Response>) => void;
  json: (d: unknown, status?: number) => Response;
  HttpError: new (status: number, message: string) => Error;
  makeLimiter: (n: number, ms: number) => (key: string) => boolean;
  imageInfo: (b: Uint8Array) => { mime: string; w: number; h: number } | null;
  fetchImpl?: LinkFetch;
}

export function registerLinkPreview(c: LinkPreviewContext) {
  const { db, route, json, HttpError } = c;
  const get = c.fetchImpl ?? realFetch;
  db.exec(`CREATE TABLE IF NOT EXISTS link_previews (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    url TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL DEFAULT '',
    text TEXT NOT NULL DEFAULT '',
    site TEXT NOT NULL DEFAULT '',
    image BLOB, mime TEXT, w INTEGER, h INTEGER,
    fetched_at INTEGER NOT NULL
  );`);
  const limit = c.makeLimiter(60, 3_600_000); // páginas nuevas por persona y hora; lo ya guardado no cuenta
  const going = new Map<string, Promise<Row>>();

  async function follow(url: URL, max: number): Promise<{ res: Fetched; url: URL }> {
    for (let hops = 0; hops < 5; hops++) {
      const res = await get(url, max);
      if (res.status < 300 || res.status >= 400 || !res.location) return { res, url };
      const next = safeUrl(new URL(res.location, url).href);
      if (!next) throw new Error("salto no permitido");
      url = next;
    }
    throw new Error("demasiados saltos");
  }

  async function load(start: URL): Promise<Row> {
    let page = { title: "", text: "", site: "", image: null as string | null };
    let image: { bytes: Uint8Array; mime: string; w: number; h: number } | null = null;
    try {
      const { res, url } = await follow(start, PAGE_MAX);
      if (res.status >= 200 && res.status < 300 && /^(text\/html|application\/xhtml)/i.test(res.type)) page = readPage(decode(res.body, res.type), url);
      const src = page.title && page.image ? safeUrl(page.image) : null;
      if (src) {
        const pic = (await follow(src, IMAGE_MAX + 1)).res;
        const info = pic.status === 200 && pic.body.length <= IMAGE_MAX ? c.imageInfo(pic.body) : null; // por sus bytes, no por lo que diga
        if (info && info.w >= 80 && info.h >= 80) image = { bytes: pic.body, ...info };
      }
    } catch { /* sin conexión, sin permiso o página rota: se queda el enlace solo */ }
    return db.query(`INSERT INTO link_previews (url, title, text, site, image, mime, w, h, fetched_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
      ON CONFLICT(url) DO UPDATE SET title = ?2, text = ?3, site = ?4, image = ?5, mime = ?6, w = ?7, h = ?8, fetched_at = ?9 RETURNING *`)
      .get(start.href, page.title, page.text, page.site, image?.bytes ?? null, image?.mime ?? null, image?.w ?? null, image?.h ?? null, Date.now()) as Row;
  }

  const view = (r: Row) => (r.title ? { title: r.title, text: r.text, site: r.site, image: r.mime ? { src: `/api/link-preview/${r.id}/image?v=${r.fetched_at}`, w: r.w, h: r.h } : null } : null);
  const LIGHT = "id, url, title, text, site, mime, w, h, fetched_at";

  route("GET", "/api/link-preview", true, async ({ url, me }) => {
    const target = safeUrl(url.searchParams.get("url") ?? "");
    if (!target) return json({ preview: null });
    const kept = db.query(`SELECT ${LIGHT} FROM link_previews WHERE url = ?`).get(target.href) as Row | null;
    if (kept && Date.now() - kept.fetched_at < (kept.title ? 14 * DAY : DAY)) return json({ preview: view(kept) });
    if (going.size >= 8 || (!going.has(target.href) && !limit(String(me.id)))) return json({ preview: kept ? view(kept) : null });
    let job = going.get(target.href);
    if (!job) { job = load(target).finally(() => going.delete(target.href)); going.set(target.href, job); }
    return json({ preview: view(await job) });
  });

  route("GET", "/api/link-preview/:id/image", true, ({ params }) => {
    const r = db.query("SELECT image, mime FROM link_previews WHERE id = ?").get(Number(params[0]) || 0) as Row | null;
    if (!r?.image) throw new HttpError(404, "Esa foto ya no está");
    return new Response(r.image as Uint8Array, { headers: { "Content-Type": r.mime, "Cache-Control": "private, max-age=1209600, immutable", "X-Content-Type-Options": "nosniff" } });
  });

  return { sweep: () => void db.query("DELETE FROM link_previews WHERE fetched_at < ?").run(Date.now() - 45 * DAY) };
}
