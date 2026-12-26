// Búsqueda sin acentos: «cafe» encuentra «Café» y «jose» encuentra «José». La consulta y los nombres de
// las comunidades se pliegan en JavaScript (foldText); los nombres de las personas y los mensajes, dentro
// de SQLite (foldSql), con la misma tabla de letras, para que las dos caras coincidan. Solo cambia las
// letras acentuadas del latín: el resto del texto queda igual.

// Letra acentuada → letra base. Van las minúsculas y las mayúsculas: SQLite solo pasa a minúscula las
// letras ASCII, así que las acentuadas en mayúscula (É, Ñ…) hay que plegarlas aquí, antes de lower().
const FOLD: ReadonlyArray<readonly [string, string]> = [
  ["á", "a"], ["à", "a"], ["â", "a"], ["ä", "a"], ["ã", "a"], ["å", "a"],
  ["é", "e"], ["è", "e"], ["ê", "e"], ["ë", "e"],
  ["í", "i"], ["ì", "i"], ["î", "i"], ["ï", "i"],
  ["ó", "o"], ["ò", "o"], ["ô", "o"], ["ö", "o"], ["õ", "o"],
  ["ú", "u"], ["ù", "u"], ["û", "u"], ["ü", "u"],
  ["ñ", "n"], ["ç", "c"], ["ý", "y"], ["ÿ", "y"],
  ["Á", "a"], ["À", "a"], ["Â", "a"], ["Ä", "a"], ["Ã", "a"], ["Å", "a"],
  ["É", "e"], ["È", "e"], ["Ê", "e"], ["Ë", "e"],
  ["Í", "i"], ["Ì", "i"], ["Î", "i"], ["Ï", "i"],
  ["Ó", "o"], ["Ò", "o"], ["Ô", "o"], ["Ö", "o"], ["Õ", "o"],
  ["Ú", "u"], ["Ù", "u"], ["Û", "u"], ["Ü", "u"],
  ["Ñ", "n"], ["Ç", "c"], ["Ý", "y"], ["Ÿ", "y"],
];

/** Versión para JavaScript: quita las tildes y diéresis (descomponiendo el carácter) y pasa a minúscula. */
export const foldText = (s: string): string => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** La misma plegadura como expresión SQL sobre una columna. Solo se llama con nombres de columna fijos
 *  (name, body) y con las constantes de FOLD: nunca con datos del usuario. */
export const foldSql = (col: string): string =>
  `lower(${FOLD.reduce((expr, [from, to]) => `replace(${expr}, '${from}', '${to}')`, col)})`;
