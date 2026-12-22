// Fondos de chat (estilo Discord): cada conversación (1 a 1 o grupo) puede tener un fondo.
// Por defecto no hay ninguno (se ve el estilo normal de la app). Se puede elegir uno de los
// fondos animados del catálogo, o subir una imagen o un vídeo propio, siempre dentro de los
// límites de tamaño y respetando las normas (se puede denunciar un fondo como cualquier otro contenido).
import type { Database } from "bun:sqlite";
import { existsSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { byId, CHAT_BG_PRESETS } from "./catalog";
import { compressVideo, videoFileResponse, videoKind } from "./posts";

type Row = Record<string, any>;

export const BG_IMAGE_MAX_BYTES = 3_000_000; // 3 MB
export const BG_IMAGE_MAX_PX = 4096;
export const BG_VIDEO_MAX_BYTES = 20 * 1024 * 1024; // 20 MB

export function createBackgroundsSchema(db: Database) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS chat_backgrounds (
      scope TEXT NOT NULL,
      skey TEXT NOT NULL,
      kind TEXT NOT NULL,
      preset TEXT,
      mime TEXT,
      file TEXT,
      data BLOB,
      set_by INTEGER NOT NULL,
      ver INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (scope, skey)
    );
  `);
}

export interface BgContext {
  db: Database;
  HttpError: new (status: number, message: string) => Error;
  makeLimiter: (max: number, windowMs: number) => (key: string) => boolean;
  imageInfo: (b: Uint8Array) => { mime: string; w: number; h: number } | null;
  mediaDir: string;
}

export function registerBackgrounds(c: BgContext) {
  const { db, HttpError } = c;
  const setLimit = c.makeLimiter(20, 3_600_000);

  const row = (scope: string, skey: string): Row | null => db.query("SELECT * FROM chat_backgrounds WHERE scope = ? AND skey = ?").get(scope, skey) as Row | null;

  function getView(scope: string, skey: string) {
    const r = row(scope, skey);
    if (!r) return { kind: "default", preset: null, url: null, mime: null, setBy: null };
    return {
      kind: r.kind as string,
      preset: (r.preset as string) ?? null,
      url: r.kind === "preset" ? null : `/api/bg/${scope}/${encodeURIComponent(skey)}/media?v=${r.ver}`,
      mime: (r.mime as string) ?? null,
      setBy: r.set_by as number,
    };
  }

  function dropFile(r: Row | null) {
    if (r?.file) try { unlinkSync(join(c.mediaDir, r.file as string)); } catch {}
  }

  function setPreset(scope: string, skey: string, presetId: string, setBy: number) {
    dropFile(row(scope, skey));
    const ver = ((row(scope, skey)?.ver as number) ?? 0) + 1;
    db.query(
      "INSERT INTO chat_backgrounds (scope, skey, kind, preset, mime, file, data, set_by, ver, created_at) VALUES (?,?,'preset',?,NULL,NULL,NULL,?,?,?) " +
        "ON CONFLICT(scope,skey) DO UPDATE SET kind='preset', preset=excluded.preset, mime=NULL, file=NULL, data=NULL, set_by=excluded.set_by, ver=excluded.ver, created_at=excluded.created_at",
    ).run(scope, skey, presetId, setBy, ver, Date.now());
  }

  function setImage(scope: string, skey: string, mime: string, bytes: Uint8Array, setBy: number) {
    const r = row(scope, skey);
    dropFile(r);
    const ver = ((r?.ver as number) ?? 0) + 1;
    db.query(
      "INSERT INTO chat_backgrounds (scope, skey, kind, preset, mime, file, data, set_by, ver, created_at) VALUES (?,?,'image',NULL,?,NULL,?,?,?,?) " +
        "ON CONFLICT(scope,skey) DO UPDATE SET kind='image', preset=NULL, mime=excluded.mime, file=NULL, data=excluded.data, set_by=excluded.set_by, ver=excluded.ver, created_at=excluded.created_at",
    ).run(scope, skey, mime, bytes, setBy, ver, Date.now());
  }

  function setVideo(scope: string, skey: string, mime: string, ext: string, bytes: Uint8Array, setBy: number) {
    const r = row(scope, skey);
    dropFile(r);
    const ver = ((r?.ver as number) ?? 0) + 1;
    const file = `bg-${scope}-${skey.replace(/[^a-z0-9]/gi, "_")}-${ver}-${Date.now()}.${ext}`;
    writeFileSync(join(c.mediaDir, file), bytes);
    db.query(
      "INSERT INTO chat_backgrounds (scope, skey, kind, preset, mime, file, data, set_by, ver, created_at) VALUES (?,?,'video',NULL,?,?,NULL,?,?,?) " +
        "ON CONFLICT(scope,skey) DO UPDATE SET kind='video', preset=NULL, mime=excluded.mime, file=excluded.file, data=NULL, set_by=excluded.set_by, ver=excluded.ver, created_at=excluded.created_at",
    ).run(scope, skey, mime, file, setBy, ver, Date.now());
  }

  function clear(scope: string, skey: string) {
    dropFile(row(scope, skey));
    db.query("DELETE FROM chat_backgrounds WHERE scope = ? AND skey = ?").run(scope, skey);
  }

  function who(scope: string, skey: string): number | null {
    return (row(scope, skey)?.set_by as number) ?? null;
  }

  function validatePreset(presetId: unknown, tier: number): string {
    if (typeof presetId !== "string") throw new HttpError(400, "Fondo no válido");
    const it = byId(CHAT_BG_PRESETS, presetId);
    if (!it) throw new HttpError(400, "Fondo no válido");
    if (it.tier > tier) throw new HttpError(403, "Ese fondo es parte de Premium");
    return it.id;
  }

  async function readUpload(req: Request, kind: unknown): Promise<{ isVideo: boolean; mime: string; ext: string; bytes: Uint8Array }> {
    if (kind !== "image" && kind !== "video") throw new HttpError(400, "Elige una imagen o un vídeo para el fondo");
    const max = kind === "video" ? BG_VIDEO_MAX_BYTES : BG_IMAGE_MAX_BYTES;
    const len = Number(req.headers.get("content-length") ?? 0);
    if (!len) throw new HttpError(411, "Falta el archivo");
    if (len > max) throw new HttpError(413, kind === "video" ? `El vídeo pesa demasiado (máximo ${Math.round(BG_VIDEO_MAX_BYTES / 1048576)} MB)` : `La imagen pesa demasiado (máximo ${Math.round(BG_IMAGE_MAX_BYTES / 1024)} KB)`);
    const bytes = new Uint8Array(await req.arrayBuffer());
    if (bytes.length === 0) throw new HttpError(400, "No se recibió ningún archivo");
    if (bytes.length > max) throw new HttpError(413, "El archivo pesa demasiado");
    if (kind === "image") {
      const info = c.imageInfo(bytes);
      if (!info) throw new HttpError(415, "Usa una imagen PNG, JPG, WebP o GIF");
      if (info.w > BG_IMAGE_MAX_PX || info.h > BG_IMAGE_MAX_PX) throw new HttpError(400, "La imagen es demasiado grande");
      return { isVideo: false, mime: info.mime, ext: "", bytes };
    }
    const vk = videoKind(bytes);
    if (!vk) throw new HttpError(400, "Eso no es un vídeo válido (MP4, MOV o WebM)");
    const compressed = await compressVideo(bytes, vk.ext);
    if (compressed) return { isVideo: true, mime: compressed.mime, ext: compressed.ext, bytes: compressed.bytes };
    return { isVideo: true, mime: vk.mime, ext: vk.ext, bytes };
  }

  function mediaResponse(req: Request, scope: string, skey: string): Response {
    const r = row(scope, skey);
    if (!r || r.kind === "preset") throw new HttpError(404, "No hay fondo");
    const base = { "Cache-Control": "private, max-age=604800", "X-Content-Type-Options": "nosniff" } as Record<string, string>;
    if (r.kind === "image") return new Response(r.data as Uint8Array, { headers: { ...base, "Content-Type": r.mime as string } });
    const path = join(c.mediaDir, (r.file as string) ?? "");
    if (!r.file || !existsSync(path)) throw new HttpError(404, "No encontramos el vídeo");
    return videoFileResponse(req, path, { ...base, "Content-Type": r.mime as string });
  }

  return { getView, setPreset, setImage, setVideo, clear, who, validatePreset, readUpload, mediaResponse, setLimit };
}
