// ---------- "reto del día" (23-dic, revisado el mismo día tras feedback directo) ----------
// Objetivo 2 de los Objetivos fijados con la persona (ver claude/plan-y-pendientes.md): la pieza
// que faltaba porque nada en la app hacía que alguien la abriera SOLA, sin depender de que otra
// persona estuviera activa. 5 datos curiosos y un poco locos (nunca un examen de colegio — ver
// DAILY_BANK en server/app.ts), las mismas para todo el mundo cada día, una sola vez al día — un
// hueco de 1-2 minutos, con racha por JUGAR (fallar no la rompe). Feedback directo de la persona
// que forzó la reescritura del banco de preguntas: *"tienen que ser retos divertidos no unos
// aburridos raros... sino para que serviria"* — si no engancha, no sirve de nada que exista.
import { api, bus, store } from './core.js';
import { avatar, groupIcon, h, icon, toast } from './dom.js';
import { openSheet, sendToGroupChannel } from './views-groups.js';

const enc = encodeURIComponent;
const plural = (n, s, p) => (n === 1 ? s : p);

/** Icono con racha en la cabecera de Inicio: un punto si el reto de hoy sigue sin jugarse. */
export function dailyBadge(root) {
  const dot = h('span', { class: 'bell-count', hidden: true });
  const btn = h('button', { class: 'icon-btn has-badge', type: 'button', 'aria-label': 'Reto del día', onClick: () => openDailyChallenge(root, refresh) }, icon('flame'), dot);
  const refresh = () => {
    api('GET', '/api/daily').then((d) => { dot.hidden = d.played; }).catch(() => {});
  };
  refresh();
  const off = bus.on('reconnected', refresh);
  return { el: btn, stop: () => off() };
}

export function openDailyChallenge(root, onDone) {
  const body = h('div', { class: 'daily-body' }, h('div', { class: 'daily-loading' }, 'Cargando…'));
  const close = openSheet(root, 'Reto del día', body);

  let picked = [];
  let step = 0;
  let questions = [];

  function paintIntro(streak) {
    body.replaceChildren(
      h('div', { class: 'daily-intro' },
        h('div', { class: 'daily-badge' }, icon('flame', 34)),
        streak > 0
          ? h('p', { class: 'daily-streak' }, `Llevas ${streak} ${streak === 1 ? 'día' : 'días'} seguidos`)
          : h('p', { class: 'daily-streak' }, 'Empieza tu racha hoy'),
        h('p', { class: 'daily-sub' }, '5 datos curiosos y un poco locos, los mismos para todo el mundo hoy. Nada de examen: jugar cuenta, aciertes o no.'),
        h('button', { class: 'btn primary block', type: 'button', onClick: start }, 'Vamos')),
    );
  }

  function start() {
    step = 0;
    picked = [];
    paintQuestion();
  }

  const LETTERS = ['A', 'B', 'C', 'D'];

  function paintQuestion() {
    const q = questions[step];
    body.replaceChildren(
      h('div', { class: 'daily-q' },
        h('div', { class: 'daily-progress' }, ...questions.map((_, i) => h('span', { class: i < step ? 'done' : i === step ? 'current' : '' }))),
        h('p', { class: 'daily-count' }, `Pregunta ${step + 1} de ${questions.length}`),
        h('h3', null, q.q),
        h('div', { class: 'daily-opts', role: 'group', 'aria-label': q.q },
          ...q.options.map((opt, i) => h('button', { class: 'daily-opt', type: 'button', onClick: () => choose(i) }, h('span', { class: 'daily-opt-let' }, LETTERS[i]), h('span', { class: 'daily-opt-txt' }, opt)))),
      ),
    );
  }

  function choose(i) {
    picked.push(i);
    step += 1;
    if (step < questions.length) return paintQuestion();
    submit();
  }

  async function submit() {
    body.replaceChildren(h('div', { class: 'daily-loading' }, 'Calculando…'));
    try {
      const d = await api('POST', '/api/daily/answer', { answers: picked });
      paintResult(d);
      onDone?.();
    } catch (err) {
      toast(err.message, true);
      close();
    }
  }

  /** Reacción con un poco de personalidad en vez de solo la cifra seca — parte de hacer que el
   *  reto se sienta un juego, no un boletín de notas. */
  function scoreLine(correct, total) {
    if (correct === total) return `¡Las ${total}! Nivel sabelotodo 🧠`;
    if (correct >= total - 1) return `${correct} de ${total} — te faltó un pelo`;
    if (correct >= Math.ceil(total / 2)) return `${correct} de ${total} — nada mal`;
    if (correct > 0) return `${correct} de ${total} — mañana te vengas`;
    return `0 de ${total}... bueno, al menos jugaste 😅`;
  }

  function paintResult(d) {
    body.replaceChildren(
      h('div', { class: 'daily-result' },
        h('div', { class: 'daily-badge' }, icon('flame', 34)),
        h('p', { class: 'daily-score' }, scoreLine(d.correct, d.total)),
        h('p', { class: 'daily-streak' }, `Racha: ${d.streak} ${d.streak === 1 ? 'día' : 'días'}`),
        ...(d.review
          ? [h('div', { class: 'daily-divider' }),
            h('div', { class: 'daily-review' }, ...d.review.map((r, i) => h(
              'div', { class: `daily-rev${r.correct ? ' ok' : ' bad'}` },
              h('div', { class: 'daily-rev-ic' }, icon(r.correct ? 'check' : 'close', 14)),
              h('div', { class: 'daily-rev-body' },
                h('p', { class: 'daily-rev-q' }, `${i + 1}. ${r.q}`),
                r.correct
                  ? h('p', { class: 'daily-rev-a ok' }, r.options[r.correctIndex])
                  : h('p', { class: 'daily-rev-a' },
                    r.chosenIndex >= 0 ? h('span', { class: 'bad' }, `Tu respuesta: ${r.options[r.chosenIndex]}`) : h('span', { class: 'bad' }, 'No respondiste'),
                    h('br'),
                    h('span', { class: 'ok' }, `Correcta: ${r.options[r.correctIndex]}`))),
            )))]
          : [h('p', { class: 'daily-again' }, 'Ya jugaste el reto de hoy — vuelve mañana para seguir la racha.')]),
        h('button', { class: 'btn line block', type: 'button', onClick: () => { close(); openShareResult(root, d); } }, icon('share', 18), 'Compartir resultado'),
        h('button', { class: 'btn primary block', type: 'button', onClick: close }, 'Listo')),
    );
  }

  api('GET', '/api/daily').then((d) => {
    questions = d.questions;
    if (d.played) return paintResult(d.result);
    paintIntro(d.streak);
  }).catch((err) => { toast(err.message, true); close(); });
}

/** Compartir el resultado a un chat o grupo, como un mensaje de texto normal — mismo espíritu que
 *  el emoji-grid de Wordle: una tira de ✅/❌ (cuando hay repaso) o solo el marcador, más la racha.
 *  Es texto plano porque lo interesante aquí es presumir el resultado del día, no abrir el reto de
 *  la otra persona desde dentro del mensaje (eso ya lo hace el punto de la cabecera, para todos). */
function openShareResult(root, d) {
  const grid = d.review ? d.review.map((r) => (r.correct ? '✅' : '❌')).join('') : null;
  const text = [
    `🔥 Reto del día: ${d.correct}/${d.total}${grid ? `\n${grid}` : ''}`,
    `Racha: ${d.streak} ${plural(d.streak, 'día', 'días')}`,
  ].join('\n');
  const sendChip = (send) => {
    const btn = h('button', { class: 'chip', type: 'button' }, 'Enviar');
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      try {
        if (await send()) btn.textContent = 'Enviado'; else btn.disabled = false;
      } catch (e) { toast(e.message, true); btn.disabled = false; }
    });
    return btn;
  };
  const row = (lead, name, sub, trailing) => h('div', { class: 'row', style: { cursor: 'default' } },
    lead, h('div', { class: 'body' }, h('div', { class: 'name' }, name), h('div', { class: 'sub' }, sub)), trailing);
  const chatRows = store.chats.slice(0, 30).map((c) => row(
    avatar(c.user, { size: 44 }), c.user.name, `@${c.user.username}`,
    sendChip(async () => {
      await api('POST', `/api/chats/${enc(c.user.username)}/messages`, { body: text });
      return true;
    })));
  const groupRows = store.groups.slice(0, 30).map((g) => row(
    groupIcon(g, 44), g.name, `${g.members} ${plural(g.members, 'miembro', 'miembros')}`,
    sendChip(() => sendToGroupChannel(root, g, text))));
  const allRows = [...chatRows, ...groupRows];
  openSheet(root, 'Compartir resultado', h('div', { class: 'stack' },
    allRows.length ? h('div', { class: 'list share-list' }, ...allRows) : h('p', { class: 'hint' }, 'Aún no tienes chats ni grupos para compartirlo.')));
}
