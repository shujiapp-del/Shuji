// Animaciones de grupo que llegan en tiempo real, en cualquier pantalla (antes en views-groups.js).
import { bus, store } from './core.js';
import { toast } from './dom.js';

// las animaciones pesan y salen pocas veces: se cargan al hacer falta
const fx = (name) => (opts) => import('./fx.js').then((m) => m[name](opts)).catch(() => {});
const [badgeFx, boostFx, verifiedFx] = ['badgeFx', 'boostFx', 'verifiedFx'].map(fx);

/** Muestra las animaciones de grupo que llegan en tiempo real, estés donde estés. */
export function startGroupAlerts() {
  bus.on('grouprole', (ev) => badgeFx({ name: ev.role.name, emoji: '🏷️', color: ev.role.color, eyebrow: 'Nuevo rol', text: `${ev.by.name} te lo dio en ${ev.group.name}` }));
  bus.on('eventsoon', (ev) => toast(`${ev.title} empieza dentro de poco`));
  bus.on('reminder', (ev) => toast(`Recordatorio de ${ev.name}`, false, { label: 'Ver', run: () => { location.hash = ev.group ? `#/grupo/${encodeURIComponent(ev.group)}/mensaje/${ev.message}` : `#/chat/${encodeURIComponent(ev.chat)}/mensaje/${ev.message}`; } }));
  return bus.on('group', (ev) => {
    if (ev.event === 'award' && ev.to.username === store.me.username) {
      const g = store.groups.find((x) => x.id === ev.group);
      badgeFx({ name: ev.badge.name, emoji: ev.badge.emoji, color: ev.badge.color, text: `${ev.by.name} te la dio${g ? ` en ${g.name}` : ''}` });
    } else if (ev.event === 'admin' && ev.to.username === store.me.username) {
      const g = store.groups.find((x) => x.id === ev.group);
      badgeFx({ name: 'Administrador', emoji: '🛡️', color: g?.color ?? '#4F5DF0', eyebrow: 'Nuevo cargo', text: g ? `Ahora ayudas a cuidar ${g.name}` : '' });
    } else if (ev.event === 'boost' && (ev.tierUp || ev.who.username === store.me.username)) {
      const g = store.groups.find((x) => x.id === ev.group);
      boostFx({ name: g?.name ?? 'La comunidad', icon: g?.icon ?? '💬', color: g?.color ?? '#4F5DF0', tier: ev.tier, tierUp: ev.tierUp, who: ev.who.name });
    } else if (ev.event === 'verified') {
      const g = store.groups.find((x) => x.id === ev.group);
      verifiedFx({ name: ev.name, icon: g?.icon ?? '💬', color: g?.color ?? '#4F5DF0' });
    } else if (ev.event === 'kicked') {
      toast(`Te expulsaron de ${ev.name}`, true);
    } else if (ev.event === 'deleted') {
      toast(`El grupo ${ev.name} fue borrado`, true);
    }
  });
}
