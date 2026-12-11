// Tarjetas de canción con enlace: se pega el link de Spotify, YouTube, SoundCloud, Deezer o Apple Music
// y se muestra su portada y título; quien la ve la escucha en esa plataforma (no se sube ningún audio).
export interface SongRef { service: string; label: string; url: string; oembed: string | null }
export interface SongInfo { service: string; label: string; url: string; title: string; artist: string; thumb: string | null }

const SERVICES: Record<string, { service: string; label: string }> = {
  "open.spotify.com": { service: "spotify", label: "Spotify" },
  "music.youtube.com": { service: "youtube", label: "YouTube Music" },
  "www.youtube.com": { service: "youtube", label: "YouTube" },
  "youtube.com": { service: "youtube", label: "YouTube" },
  "m.youtube.com": { service: "youtube", label: "YouTube" },
  "youtu.be": { service: "youtube", label: "YouTube" },
  "soundcloud.com": { service: "soundcloud", label: "SoundCloud" },
  "www.deezer.com": { service: "deezer", label: "Deezer" },
  "deezer.page.link": { service: "deezer", label: "Deezer" },
  "music.apple.com": { service: "apple", label: "Apple Music" },
};
const THUMB_HOSTS = ["i.scdn.co", "mosaic.scdn.co", "i.ytimg.com", "img.youtube.com", "i1.sndcdn.com", "i.sndcdn.com", "cdn-images.dzcdn.net", "e-cdns-images.dzcdn.net", "is1-ssl.mzstatic.com"];

const clean = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, max) : "");

/** Solo enlaces https de estas plataformas, sin usuario/contraseña ni puertos raros. */
export function parseSongUrl(raw: unknown): SongRef | null {
  if (typeof raw !== "string" || raw.length > 300) return null;
  let u: URL;
  try { u = new URL(raw.trim()); } catch { return null; }
  if (u.protocol !== "https:" || u.username || u.password || (u.port && u.port !== "443")) return null;
  const svc = SERVICES[u.hostname.toLowerCase()];
  if (!svc) return null;
  if (u.pathname.length < 3) return null;
  u.hash = "";
  const url = u.toString();
  let oembed: string | null = null;
  if (svc.service === "spotify") oembed = `https://open.spotify.com/oembed?url=${encodeURIComponent(url)}`;
  else if (svc.service === "youtube") oembed = `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(url.replace("music.youtube.com", "www.youtube.com"))}`;
  else if (svc.service === "soundcloud") oembed = `https://soundcloud.com/oembed?format=json&url=${encodeURIComponent(url)}`;
  else if (svc.service === "deezer") oembed = `https://api.deezer.com/oembed?format=json&url=${encodeURIComponent(url)}`;
  return { ...svc, url, oembed };
}

async function getJson(f: typeof fetch, url: string) {
  const res = await f(url, { redirect: "error", signal: AbortSignal.timeout(5000), headers: { Accept: "application/json" } });
  if (!res.ok) throw new Error("sin datos");
  const text = await res.text();
  if (text.length > 60_000) throw new Error("respuesta demasiado grande");
  return JSON.parse(text) as Record<string, unknown>;
}

async function getThumb(f: typeof fetch, raw: unknown): Promise<string | null> {
  if (typeof raw !== "string") return null;
  let u: URL;
  try { u = new URL(raw); } catch { return null; }
  if (u.protocol !== "https:" || !THUMB_HOSTS.some((h) => u.hostname === h || u.hostname.endsWith(`.${h}`))) return null;
  try {
    const res = await f(u.toString(), { redirect: "error", signal: AbortSignal.timeout(5000) });
    const type = res.headers.get("content-type") ?? "";
    if (!res.ok || !/^image\/(png|jpeg|webp)/.test(type)) return null;
    const buf = new Uint8Array(await res.arrayBuffer());
    if (!buf.length || buf.length > 400 * 1024) return null;
    return `data:${type.split(";")[0]};base64,${Buffer.from(buf).toString("base64")}`;
  } catch { return null; }
}

/** Título y portada de la canción. Si la plataforma no responde, devuelve lo básico para que la persona lo escriba. */
export async function lookupSong(ref: SongRef, f: typeof fetch = fetch): Promise<SongInfo> {
  const base: SongInfo = { service: ref.service, label: ref.label, url: ref.url, title: "", artist: "", thumb: null };
  if (!ref.oembed) return base;
  try {
    const j = await getJson(f, ref.oembed);
    const title = clean(j.title, 80);
    const artist = clean(j.author_name, 60);
    return { ...base, title, artist: ref.service === "spotify" ? "" : artist, thumb: await getThumb(f, j.thumbnail_url) };
  } catch { return base; }
}
