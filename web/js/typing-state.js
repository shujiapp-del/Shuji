// Quién está escribiendo en cada canal de un grupo (23-dic: los grupos no tenían «escribiendo…»;
// el chat 1 a 1 ya lo tenía). Sale de views-groups.js; la lógica es la misma.

// currentChannel(): id del canal que se ve ahora. repaint(): vuelve a pintar la cabecera.
export function createTypingState({ currentChannel, repaint }) {
  // id de canal -> Map(username -> {name, timer}); por canal, con varias personas a la vez.
  const byChannel = new Map();

  // Una persona deja de contar 3,5 s después de su última señal.
  function set(channelId, username, name) {
    let m = byChannel.get(channelId);
    if (!m) { m = new Map(); byChannel.set(channelId, m); }
    clearTimeout(m.get(username)?.timer);
    const timer = setTimeout(() => { m.delete(username); if (channelId === currentChannel()) repaint(); }, 3500);
    m.set(username, { name, timer });
    if (channelId === currentChannel()) repaint();
  }

  // Texto para la cabecera del canal actual, o null si nadie escribe.
  function text() {
    const names = [...(byChannel.get(currentChannel())?.values() ?? [])].map((x) => x.name);
    if (names.length === 0) return null;
    if (names.length === 1) return `${names[0]} está escribiendo…`;
    if (names.length === 2) return `${names[0]} y ${names[1]} están escribiendo…`;
    return 'Varias personas están escribiendo…';
  }

  return { set, text };
}
