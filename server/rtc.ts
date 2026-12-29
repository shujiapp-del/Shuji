// Servidores ICE para las llamadas (WebRTC). Sin variables de entorno solo hay STUN público: es gratis,
// pero entre algunas redes (NAT simétrico, wifi de hotel con cortafuegos) la llamada no llega a conectar.
// Con TURN_URLS y TURN_SECRET se añade un servidor de relevo (coturn con use-auth-secret). Las
// credenciales caducan y van ligadas a la persona, así que no se filtra una clave fija a los clientes.
import { createHmac } from "node:crypto";

export type IceServer = { urls: string | string[]; username?: string; credential?: string };

// Lista separada por comas, sin espacios vacíos.
const list = (v: string | undefined) => (v ?? "").split(",").map((s) => s.trim()).filter(Boolean);

/**
 * Servidores ICE para una persona concreta. Función pura: recibe el entorno y el reloj para poder probarla.
 * TURN_TTL_SECONDS: cuánto dura la credencial (por defecto 12 horas, más que cualquier llamada).
 */
export function iceServersFor(env: Record<string, string | undefined>, userId: number, now = Date.now()): IceServer[] {
  const stun = list(env.STUN_URLS);
  const servers: IceServer[] = [{ urls: stun.length ? stun : ["stun:stun.l.google.com:19302"] }];
  const turn = list(env.TURN_URLS);
  const secret = env.TURN_SECRET;
  if (turn.length && secret) {
    const ttl = Number(env.TURN_TTL_SECONDS) > 0 ? Number(env.TURN_TTL_SECONDS) : 12 * 3600;
    const username = `${Math.floor(now / 1000) + ttl}:${userId}`;
    const credential = createHmac("sha1", secret).update(username).digest("base64");
    servers.push({ urls: turn, username, credential });
  }
  return servers;
}
