// Silenciar avisos por un rato: 8 horas, 1 semana o siempre (chats y grupos).
import { HttpError } from "./app";

/** Momento en que vuelven los avisos, o null si es para siempre. */
export function muteUntil(hours: unknown): number | null {
  if (hours === undefined || hours === null) return null;
  if (hours !== 8 && hours !== 168) throw new HttpError(400, "Elige 8 horas, 1 semana o siempre");
  return Date.now() + hours * 3600_000;
}

export const mutedNow = (row: { muted?: number; muted_until?: number | null } | null) =>
  row?.muted === 1 && (row.muted_until == null || row.muted_until > Date.now());
