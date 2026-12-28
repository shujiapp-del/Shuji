// Barra de fijado de un grupo: el mensaje fijado más reciente del canal actual, siempre visible
// debajo de la cabecera (23-dic, pedido directo: "que la gente pueda ver que escribieron" sin abrir
// la lista). Sale de views-groups.js; la lógica es la misma, con sus dependencias inyectadas.
import { api } from './core.js';
import { h, icon, toast } from './dom.js';

// groupId: id del grupo. channelId(): id del canal actual. canUnpin(): si esta persona puede quitar fijados.
// previewOf(m): nodo con la vista previa del mensaje (stickers, fotos compartidas… lo resuelve quien llama).
// jumpTo(id): lleva a un mensaje. onUnpinned(messageId): se llama antes de actualizar la barra, para que
// quien llama corrija el mensaje en su lista. setPinCount(n): cuenta de fijados del canal.
export function createPinBanner({ groupId, channelId, canUnpin, previewOf, jumpTo, onUnpinned, setPinCount }) {
  let pins = [];
  const el = h('div', { class: 'pin-banner', hidden: true });

  function paint() {
    const top = pins[0];
    el.hidden = !top;
    if (!top) { el.replaceChildren(); return; }
    el.replaceChildren(
      h('button', { class: 'pin-banner-body', type: 'button', onClick: () => jumpTo(top.id) },
        icon('pin', 16),
        h('div', { class: 't' }, h('b', null, top.sender.name), h('span', null, previewOf(top))),
        pins.length > 1 && h('span', { class: 'n' }, `+${pins.length - 1}`),
      ),
      canUnpin() && h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Quitar de fijados', onClick: async () => {
        try {
          await api('DELETE', `/api/groups/${groupId}/messages/${top.id}/pin`);
          onUnpinned(top.id);
          pins = pins.filter((p) => p.id !== top.id);
          setPinCount(pins.length);
          paint();
        } catch (err) {
          toast(err.message, true);
        }
      } }, icon('close', 16)),
    );
  }

  async function load() {
    try {
      const d = await api('GET', `/api/groups/${groupId}/channels/${channelId()}/pins`);
      pins = d.pins;
    } catch {
      pins = [];
    }
    paint();
  }

  // Al cambiar de canal se vacía antes de pedir los fijados del nuevo.
  function reset() {
    pins = [];
    paint();
  }

  return { el, paint, load, reset, list: () => pins };
}
