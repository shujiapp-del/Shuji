// Recordatorio de tiempo de uso. Es opcional y lo activa la propia persona en Ajustes; por defecto
// está apagado. Todo se guarda solo en este dispositivo (localStorage) y no se envía a ningún servidor.
// Cuando se llega al límite del día avisa una sola vez, sin bloquear nada: la persona decide si sigue.
import { toast } from './dom.js';

const LIMIT_KEY = 'shuji.timeLimit';
const USAGE_KEY = 'shuji.usage';
const TICK_MS = 30_000;
export const LIMIT_OPTIONS = [0, 30, 60, 120];

const todayKey = () => new Date().toLocaleDateString('en-CA');

export function getTimeLimit() {
  const n = Number(localStorage.getItem(LIMIT_KEY) ?? 0);
  return LIMIT_OPTIONS.includes(n) ? n : 0;
}

export function setTimeLimit(minutes) {
  if (!LIMIT_OPTIONS.includes(minutes)) return;
  localStorage.setItem(LIMIT_KEY, String(minutes));
}

function readUsage() {
  try {
    const u = JSON.parse(localStorage.getItem(USAGE_KEY) ?? 'null');
    if (u && u.day === todayKey()) return u;
  } catch { /* dato roto: se empieza de cero hoy */ }
  return { day: todayKey(), ms: 0, notified: false };
}

function writeUsage(u) {
  localStorage.setItem(USAGE_KEY, JSON.stringify(u));
}

/** Minutos de uso de hoy en este dispositivo (solo cuenta con la pestaña visible). */
export function usageToday() {
  return Math.floor(readUsage().ms / 60_000);
}

let started = false;
export function startTimeLimit() {
  if (started) return;
  started = true;
  setInterval(() => {
    if (document.visibilityState !== 'visible') return;
    const limit = getTimeLimit();
    const u = readUsage();
    u.ms += TICK_MS;
    if (limit > 0 && !u.notified && u.ms >= limit * 60_000) {
      u.notified = true;
      toast(`Llevas ${limit} minutos hoy. Puedes seguir cuando quieras.`);
    }
    writeUsage(u);
  }, TICK_MS);
}
