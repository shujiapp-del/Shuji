// ---------- "reto del día" (23-dic) ----------
// Objetivo 2 de los Objetivos fijados con la persona (ver claude/plan-y-pendientes.md): la pieza
// que faltaba porque nada en la app hacía que alguien la abriera SOLA, sin depender de que otra
// persona estuviera activa. 5 preguntas cortas, las mismas para todo el mundo cada día, una sola
// vez al día — un hueco de 1-2 minutos, con racha por JUGAR (fallar no la rompe, no es un examen).
import { api, bus } from './core.js';
import { h, icon, toast } from './dom.js';
import { openSheet } from './views-groups.js';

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
        h('div', { class: 'daily-flame' }, icon('flame', 40)),
        streak > 0
          ? h('p', { class: 'daily-streak' }, `Llevas ${streak} ${streak === 1 ? 'día' : 'días'} seguidos`)
          : h('p', { class: 'daily-streak' }, 'Empieza tu racha hoy'),
        h('p', null, '5 preguntas rápidas, las mismas para todo el mundo hoy. Jugar cuenta, aciertes o no.'),
        h('button', { class: 'btn primary block', type: 'button', onClick: start }, 'Empezar')),
    );
  }

  function start() {
    step = 0;
    picked = [];
    paintQuestion();
  }

  function paintQuestion() {
    const q = questions[step];
    body.replaceChildren(
      h('div', { class: 'daily-q' },
        h('p', { class: 'daily-count' }, `Pregunta ${step + 1} de ${questions.length}`),
        h('h3', null, q.q),
        h('div', { class: 'daily-opts', role: 'group', 'aria-label': q.q },
          ...q.options.map((opt, i) => h('button', { class: 'daily-opt', type: 'button', onClick: () => choose(i) }, opt))),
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

  function paintResult(d) {
    body.replaceChildren(
      h('div', { class: 'daily-result' },
        h('div', { class: 'daily-flame' }, icon('flame', 40)),
        h('p', { class: 'daily-score' }, `${d.correct} de ${d.total} correctas`),
        h('p', { class: 'daily-streak' }, `Racha: ${d.streak} ${d.streak === 1 ? 'día' : 'días'}`),
        ...(d.review
          ? [h('div', { class: 'daily-review' }, ...d.review.map((r, i) => h(
            'div', { class: `daily-rev${r.correct ? ' ok' : ' bad'}` },
            icon(r.correct ? 'check' : 'close', 16),
            h('span', null, `${i + 1}. ${r.options[r.correctIndex]}`),
          )))]
          : [h('p', { class: 'daily-again' }, 'Ya jugaste el reto de hoy — vuelve mañana para seguir la racha.')]),
        h('button', { class: 'btn primary block', type: 'button', onClick: close }, 'Listo')),
    );
  }

  api('GET', '/api/daily').then((d) => {
    questions = d.questions;
    if (d.played) return paintResult(d.result);
    paintIntro(d.streak);
  }).catch((err) => { toast(err.message, true); close(); });
}
