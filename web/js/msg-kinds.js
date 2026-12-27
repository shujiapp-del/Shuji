// Qué es un mensaje según su cuerpo: texto, foto, documento, sticker, tarjeta… Un solo sitio para que las listas,
// las citas, los menús y las burbujas de los chats y de los grupos digan siempre lo mismo.
import { h, icon, timerOf, timerText } from './dom.js';
import { callOf, callText } from './call-log.js';
import { unmark } from './marks.js';
import { photoOf } from './chat-photo.js';
import { placeOf, PLACE_RE } from './place-card.js';
import { onceOf } from './once.js';
import { voiceNoteOf, fmtVoiceDur } from './voice-note.js';

const FILE_RE = /^:file:([a-z0-9]{16}):(\d{1,9}): (.+)$/;
export const fileOf = (body) => { const m = FILE_RE.exec(body ?? ''); return m ? { token: m[1], size: Number(m[2]), name: m[3], href: `/api/chat-file/${m[1]}` } : null; };

/** Lo que se pinta sin burbuja de color: stickers y tarjetas. */
const CARDS = [
  [/^:(?:stk:[a-z0-9]{2,20}|cs:[a-z0-9]{16}):$/, 'sticker', () => 'Sticker'],
  [/^:post:\d{1,12}:$/, 'image', () => 'Publicación'],
  [/^:story:\d{1,9}:$/, 'story', () => 'Historia'],
  [/^:user:([a-z0-9._]{3,20}):$/, 'user', (m) => `Perfil de @${m[1]}`],
  [PLACE_RE, 'map-pin', (m) => m[3] || 'Ubicación'],
  [/^:ttt:\d{1,9}:$/, 'grid', () => '3 en raya'],
  [/^:poll:\d{1,9}:$/, 'poll', () => 'Encuesta'],
  [/^:call:(?:voice|video):[a-z]+:\d{1,6}:$/, 'phone', (m) => callText(callOf(m[0]))],
  [/^:event:\d{1,9}:$/, 'calendar', () => 'Evento'],
];

/** { ic, text }: el icono y el resumen de un mensaje que no es texto; null si lo es. */
export function summary(body) {
  const timer = timerOf(body);
  if (timer != null) return { ic: 'clock', text: timer ? `Mensajes temporales: ${timerText(timer)}` : 'Mensajes temporales desactivados' };
  const voice = voiceNoteOf(body);
  if (voice) return { ic: 'mic', text: `Nota de voz (${fmtVoiceDur(voice.ms)})` };
  const photo = photoOf(body);
  if (photo) return { ic: photo.video ? 'video' : 'image', text: photo.caption || (photo.video ? 'Vídeo' : 'Foto') };
  const once = onceOf(body);
  if (once) return { ic: 'once', text: once.secs ? 'Vídeo' : 'Foto' };
  const file = fileOf(body);
  if (file) return { ic: 'file', text: file.name };
  for (const [re, ic, text] of CARDS) { const m = re.exec(body ?? ''); if (m) return { ic, text: text(m) }; }
  return null;
}

export const isCard = (body) => CARDS.some(([re]) => re.test(body ?? ''));
/** Texto escrito por alguien: se puede copiar y editar. */
export const isPlain = (body) => !!body && !summary(body);
/** Lo que se puede mandar a otra conversación tal cual. */
export const canForwardBody = (body) => isPlain(body) || !!photoOf(body) || !!voiceNoteOf(body) || !!fileOf(body) || /^:user:/.test(body ?? '') || !!placeOf(body);

/** Resumen en texto (citas, avisos). */
export const previewText = (body) => summary(body)?.text ?? unmark(body);
/** Resumen para listas: con el icono delante cuando no es texto, como en WhatsApp. */
export function previewEl(body) {
  const s = summary(body);
  return s ? [h('span', { class: 'pv-ic', 'aria-hidden': 'true' }, icon(s.ic, 16)), s.text] : [unmark(body)];
}
