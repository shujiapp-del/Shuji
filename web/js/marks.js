// Los signos que dan formato a un mensaje (*negrita*, _cursiva_, ~tachado~, `código`, «> cita»). Sin DOM: también lo usan las pruebas.
// El signo abre pegado a la palabra y tras un espacio o un signo, y cierra igual al revés: así «3*4*5» o «mi_archivo_final» se quedan como están.
export const MARK = /(^|[\s([«"'¡¿.,;:*_~])([*_~`])(?!\2)(\S|\S[^\n]*?\S)\2(?=$|[\s)\]»"'!?.,;:*_~])/;

/** Lo mismo sin los signos: para las listas, las citas y los avisos. */
export function unmark(text) {
  let s = (text ?? '').replace(/^> ?(?=\S)/gm, '');
  for (let m = MARK.exec(s), n = 0; m && n < 40; m = MARK.exec(s), n++) { const at = m.index + m[1].length; s = s.slice(0, at) + m[3] + s.slice(at + m[3].length + 2); }
  return s;
}
