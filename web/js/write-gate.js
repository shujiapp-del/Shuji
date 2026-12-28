// Qué impide escribir en el canal de un grupo: el silencio de una persona o un canal de solo
// anuncios (26-dic). En su lugar del cuadro de escribir aparece un aviso con el motivo.
// Sale de views-groups.js; la lógica es la misma.
import { store } from './core.js';
import { dayLabel, h, hour, icon } from './dom.js';

// composer: el cuadro de escribir que se oculta mientras no se puede escribir.
// members(): lista de miembros del grupo. perms(): permisos propios (Set). currentChannel(): objeto del canal actual.
export function createWriteGate({ composer, members, perms, currentChannel }) {
  // Quien no puede escribir ve este aviso en vez del cuadro de escribir.
  const el = h('div', { class: 'chan-locked', hidden: true }, icon('lock', 16), h('span', null, 'Solo quienes gestionan mensajes pueden escribir en este canal'));
  const quietUntil = () => { const t = members().find((m) => m.user.username === store.me.username)?.silencedUntil ?? 0; return t > Date.now() ? t : 0; };
  const cantWrite = (ch) => !!quietUntil() || (!!ch?.locked && !perms().has('messages'));
  let quietTimer;

  /** El cuadro de escribir o, en su lugar, por qué no se puede. */
  function paint(ch) {
    clearTimeout(quietTimer);
    const until = quietUntil();
    composer.hidden = ch?.kind === 'forum' || cantWrite(ch);
    el.hidden = !cantWrite(ch);
    el.lastElementChild.textContent = until ? `Estás en silencio hasta ${new Date(until).toDateString() === new Date().toDateString() ? `las ${hour(until)}` : dayLabel(until).toLowerCase()}` : 'Solo quienes gestionan mensajes pueden escribir en este canal';
    // Al acabar el silencio hay que volver a pintar: sin nueva señal, nadie más lo haría.
    if (until) quietTimer = setTimeout(() => paint(currentChannel()), Math.min(until - Date.now() + 500, 2_000_000_000));
  }

  return { el, paint };
}
