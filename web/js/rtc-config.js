// Configuración de servidores ICE para WebRTC, compartida por las llamadas 1 a 1 y las salas de voz.
// La pide al servidor (GET /api/rtc), que decide si hay relevo TURN. Si la petición falla, se usa STUN
// público, así que una caída del servidor de configuración no impide llamar en redes sencillas.
import { api } from './core.js';

const STUN_ONLY = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] };
const MAX_AGE_MS = 60 * 60 * 1000; // las credenciales TURN duran más, pero se renuevan cada hora
let cached = null;
let loadedAt = 0;

/** Espera la configuración (la pide si no hay una reciente). Nunca rechaza: en el peor caso, STUN. */
export async function loadRtcConfig() {
  if (cached && Date.now() - loadedAt < MAX_AGE_MS) return cached;
  try {
    const d = await api('GET', '/api/rtc');
    if (Array.isArray(d?.iceServers) && d.iceServers.length) { cached = { iceServers: d.iceServers }; loadedAt = Date.now(); return cached; }
  } catch { /* sin sesión o sin red: se usa lo que hubiera */ }
  return cached ?? STUN_ONLY;
}

/** La configuración actual, sin pedirla. Usar después de loadRtcConfig(). */
export const rtcConfig = () => cached ?? STUN_ONLY;

/** Hay relevo TURN si algún servidor es de tipo turn: se usa para avisar al fallar. */
export const hasRelay = () => rtcConfig().iceServers.some((s) => [s.urls].flat().some((u) => String(u).startsWith('turn')));
