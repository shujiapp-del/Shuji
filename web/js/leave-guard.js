// Guardia de salida: una pantalla con cambios sin guardar (p. ej. Editar perfil) avisa antes de
// dejarse, sea por la flecha de volver, un enlace o el botón atrás del navegador/móvil.
// `main.js` la consulta en cada cambio de ruta. Si la persona cancela, se vuelve a la ruta de la
// pantalla con los cambios intactos.
export const leaveGuard = {
  /** () => boolean: ¿hay cambios sin guardar ahora mismo? null si la pantalla no tiene guardia. */
  dirty: null,
  /** Ruta (hash) de la pantalla protegida, a la que volver si se cancela. */
  hash: '',
  /** (onYes) => void: muestra la confirmación y llama a onYes si la persona sale. */
  ask: null,
  /** Interno: marca la vuelta automática que hace main.js tras cancelar, para no repintar. */
  restoring: false,
};

export function clearLeaveGuard() {
  leaveGuard.dirty = null;
  leaveGuard.ask = null;
  leaveGuard.hash = '';
}
