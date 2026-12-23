// Catálogo de estilo: efectos de perfil, marcos de foto, estilos de nombre, stickers y animaciones de grupo.
// Cada cosa tiene un nivel de suscripción: 0 = gratis, 1 = Premium, 2 = Premium Plus.
// Es solo decoración: ninguna da ventajas. Para añadir más basta con sumar elementos aquí (y su CSS en la web).

export type Tier = 0 | 1 | 2;
export const TIER_NAMES = ["Gratis", "Premium", "Premium Plus"];

export interface Item {
  id: string;
  label: string;
  tier: Tier;
  /** Nivel que lo abre gratis, aunque sea tier 0 (progresión real: subir de nivel desbloquea algo). */
  unlock?: number;
}

export const EFFECTS: Item[] = [
  { id: "none", label: "Sin efecto", tier: 0 },
  { id: "sparkles", label: "Destellos", tier: 0 },
  { id: "hearts", label: "Corazones", tier: 0 },
  { id: "snow", label: "Nieve", tier: 0 },
  { id: "confetti", label: "Confeti", tier: 0 },
  { id: "bubbles", label: "Burbujas", tier: 0 },
  { id: "rain", label: "Lluvia", tier: 0 },
  { id: "leaves", label: "Hojas de otoño", tier: 0 },
  { id: "stars", label: "Estrellas", tier: 0 },
  { id: "music", label: "Notas musicales", tier: 0 },
  { id: "fireflies", label: "Luciérnagas", tier: 1 },
  { id: "embers", label: "Brasas", tier: 1 },
  { id: "galaxy", label: "Galaxia", tier: 1 },
  { id: "sakura", label: "Sakura", tier: 1 },
  { id: "aurora", label: "Aurora boreal", tier: 1 },
  { id: "butterflies", label: "Mariposas", tier: 1 },
  { id: "clovers", label: "Tréboles", tier: 1 },
  { id: "paws", label: "Huellitas", tier: 1 },
  { id: "ghosts", label: "Fantasmitas", tier: 1 },
  { id: "bats", label: "Murciélagos", tier: 1 },
  { id: "fireworks", label: "Fuegos artificiales", tier: 2 },
  { id: "lightning", label: "Tormenta", tier: 2 },
  { id: "matrix", label: "Código", tier: 2 },
  { id: "diamonds", label: "Diamantes", tier: 2 },
  { id: "shuriken", label: "Shuriken", tier: 2 },
  { id: "fire", label: "Fuego", tier: 2 },
  { id: "rockets", label: "Cohetes", tier: 2 },
  { id: "planets", label: "Planetas", tier: 2 },
];

/** Portadas animadas del perfil. */
export const COVERS: Item[] = [
  { id: "photo", label: "Tu foto", tier: 0 },
  // vídeo propio de portada (14-dic): reutiliza el mismo almacenamiento que los fondos de chat.
  { id: "video", label: "Tu vídeo", tier: 0 },
  { id: "aurora", label: "Aurora", tier: 0 },
  { id: "waves", label: "Ondas", tier: 0 },
  { id: "particles", label: "Partículas", tier: 0 },
  { id: "sunset", label: "Atardecer", tier: 0 },
  { id: "night", label: "Noche estrellada", tier: 0 },
  { id: "tint", label: "Tu color", tier: 0 },
  { id: "cotton", label: "Algodón de azúcar", tier: 0 },
  { id: "peach", label: "Melocotón", tier: 0 },
  { id: "lavender", label: "Lavanda", tier: 0 },
  { id: "ocean", label: "Océano", tier: 0 },
  { id: "mint", label: "Menta", tier: 0 },
  { id: "bokeh", label: "Luces cálidas", tier: 0 },
  { id: "snow", label: "Nieve", tier: 0 },
  { id: "rainsoft", label: "Lluvia", tier: 0 },
  { id: "hearts", label: "Corazones", tier: 0 },
  { id: "stardust", label: "Polvo de estrellas", tier: 0 },
  { id: "forest", label: "Bosque", tier: 0 },
  { id: "nebula", label: "Nebulosa", tier: 1 },
  { id: "sakura", label: "Templo sakura", tier: 1 },
  { id: "aquarium", label: "Acuario", tier: 1 },
  { id: "galaxy", label: "Galaxia espiral", tier: 1 },
  { id: "dream", label: "Ensueño", tier: 1 },
  { id: "northern", label: "Auroras boreales", tier: 1 },
  { id: "pulse", label: "Latidos de luz", tier: 1 },
  { id: "disco", label: "Discoteca", tier: 1 },
  { id: "autumn", label: "Otoño", tier: 1 },
  { id: "cherry", label: "Cerezos", tier: 1 },
  { id: "lava", label: "Lámpara de lava", tier: 1 },
  { id: "prism", label: "Prisma", tier: 1 },
  { id: "spring", label: "Primavera", tier: 1 },
  { id: "ninja", label: "Ninja", tier: 2 },
  { id: "cyber", label: "Ciudad neón", tier: 2 },
  { id: "storm", label: "Tormenta", tier: 2 },
  { id: "volcano", label: "Volcán", tier: 2 },
  { id: "holo", label: "Holográfica", tier: 2 },
  { id: "gold", label: "Oro líquido", tier: 2 },
  { id: "plasma", label: "Plasma", tier: 2 },
  { id: "synthwave", label: "Synthwave", tier: 2 },
  { id: "tunnel", label: "Túnel de luz", tier: 2 },
  { id: "matrix", label: "Código", tier: 2 },
  { id: "space", label: "Espacio", tier: 2 },
  { id: "ember", label: "Brasas", tier: 2 },
  { id: "diamond", label: "Diamantes", tier: 2 },
  { id: "pro", label: "Profesional", tier: 0 },
  { id: "graphite", label: "Grafito", tier: 0 },
  { id: "arena", label: "Arena", tier: 1 },
  // Portadas de archivo: animaciones SVG propias guardadas en /anim/ (archivos de verdad)
  { id: "anim-cometas", label: "Cometas", tier: 0 },
  { id: "anim-burbujas", label: "Burbujas", tier: 0 },
  { id: "anim-lluvia-estrellas", label: "Lluvia de estrellas", tier: 0 },
  { id: "anim-medusas", label: "Medusas", tier: 1 },
  { id: "anim-faroles", label: "Festival de faroles", tier: 1 },
  { id: "anim-mariposas", label: "Mariposas", tier: 1 },
  { id: "anim-ciervo-nieve", label: "Noche de invierno", tier: 1 },
  { id: "anim-orbitas", label: "Sistema solar", tier: 2 },
  { id: "anim-fuegos", label: "Fuegos artificiales", tier: 2 },
];

/** Fondos predeterminados para el chat (1 a 1 y grupos): las mismas portadas, menos las que son
 *  personales ("tu foto", "tu color") porque un fondo de chat lo ve más de una persona. */
export const CHAT_BG_PRESETS: Item[] = COVERS.filter((c) => c.id !== "photo" && c.id !== "tint");

/** Temas de perfil/grupo: no cambian lo que se puede hacer, solo qué portadas y efectos aparecen primero
 *  al elegir, para que "música" vea antes algo musical y "gaming" algo gaming, etc. Nada se bloquea ni se
 *  quita: el resto del catálogo sigue ahí debajo, por si alguien prefiere otra cosa igualmente. */
export interface Theme {
  id: string;
  label: string;
  emoji: string;
}
export const THEMES: Theme[] = [
  { id: "music", label: "Música", emoji: "🎵" },
  { id: "gaming", label: "Gaming", emoji: "🎮" },
  { id: "art", label: "Arte", emoji: "🎨" },
  { id: "nature", label: "Naturaleza", emoji: "🌿" },
  { id: "night", label: "Fiesta", emoji: "🌃" },
  { id: "tech", label: "Ninja / Tech", emoji: "🥷" },
  { id: "space", label: "Espacio", emoji: "🪐" },
  { id: "calm", label: "Calma", emoji: "🤍" },
  { id: "business", label: "Negocios", emoji: "💼" },
  { id: "sports", label: "Deportes", emoji: "⚽" },
  { id: "food", label: "Comida", emoji: "🍕" },
  { id: "travel", label: "Viajes", emoji: "🌍" },
  { id: "pets", label: "Mascotas", emoji: "🐾" },
  { id: "books", label: "Lectura", emoji: "📚" },
];
export const THEME_IDS = THEMES.map((t) => t.id);

/** Qué portadas (COVERS) se adelantan primero por cada tema. La primera de la lista es la que se
 *  sugiere aplicar de una vez al elegir el tema (así se nota el cambio, no solo se reordena un menú). */
export const THEME_COVERS: Record<string, string[]> = {
  music: ["disco", "pulse", "anim-faroles", "bokeh", "synthwave", "lava"],
  gaming: ["ninja", "arena", "cyber", "matrix", "plasma", "tunnel", "storm"],
  art: ["prism", "holo", "dream", "sakura", "cherry", "aquarium"],
  nature: ["forest", "autumn", "spring", "anim-mariposas", "anim-ciervo-nieve", "mint"],
  night: ["disco", "synthwave", "cyber", "northern", "storm", "plasma"],
  tech: ["ninja", "cyber", "matrix", "storm", "tunnel", "pro", "graphite"],
  space: ["galaxy", "nebula", "space", "anim-orbitas", "stardust", "northern"],
  calm: ["aurora", "lavender", "mint", "ocean", "cotton", "snow"],
  business: ["pro", "graphite", "tint", "aurora", "ocean", "mint", "holo"],
  sports: ["storm", "volcano", "plasma", "ember", "lava", "cyber"],
  food: ["sunset", "peach", "lava", "autumn", "ember", "cherry"],
  travel: ["sunset", "ocean", "galaxy", "stardust", "night", "aquarium"],
  pets: ["cotton", "peach", "bokeh", "hearts", "spring", "forest"],
  books: ["lavender", "dream", "forest", "mint", "aurora", "snow"],
};

/** Qué efectos (EFFECTS) se adelantan primero por cada tema; el primero es el que se sugiere aplicar. */
export const THEME_EFFECTS: Record<string, string[]> = {
  music: ["music", "sparkles", "confetti", "fireflies"],
  gaming: ["lightning", "matrix", "fire", "shuriken"],
  art: ["butterflies", "sakura", "bubbles", "sparkles"],
  nature: ["leaves", "butterflies", "clovers", "rain"],
  night: ["confetti", "fireworks", "lightning", "sparkles"],
  tech: ["matrix", "shuriken", "lightning", "diamonds"],
  space: ["galaxy", "stars", "fireworks", "rockets", "planets"],
  calm: ["snow", "stars", "aurora", "none"],
  business: ["none", "sparkles", "diamonds"],
  sports: ["lightning", "fire", "confetti", "fireworks"],
  food: ["embers", "fire", "sparkles"],
  travel: ["stars", "galaxy", "butterflies", "fireflies"],
  pets: ["paws", "hearts", "butterflies", "clovers"],
  books: ["stars", "aurora", "snow", "fireflies"],
};

/** Reordena una lista del catálogo poniendo primero lo que combina con el tema, sin quitar nada. */
export function sortByTheme<T extends Item>(items: T[], themeId: string | undefined | null, map: Record<string, string[]>): T[] {
  const picks = themeId ? map[themeId] : null;
  if (!picks || !picks.length) return items;
  const rank = new Map(picks.map((id, i) => [id, i]));
  return [...items].sort((a, b) => (rank.get(a.id) ?? 999) - (rank.get(b.id) ?? 999));
}

/** Marcos de la foto (como las decoraciones de avatar de Discord). `unlock` = nivel que los abre gratis. */
export interface Frame extends Item {
  unlock?: number;
}
export const FRAMES: Frame[] = [
  { id: "none", label: "Sin marco", tier: 0 },
  { id: "photo", label: "Tu imagen", tier: 0 },
  { id: "ring", label: "Anillo", tier: 0 },
  { id: "pulse", label: "Pulso", tier: 0 },
  { id: "dashed", label: "Guiones", tier: 0 },
  { id: "glow", label: "Resplandor", tier: 0 },
  { id: "dots", label: "Puntos que giran", tier: 0 },
  { id: "orbit", label: "Órbita", tier: 0 },
  { id: "twin", label: "Doble órbita", tier: 0 },
  { id: "aura", label: "Aura", tier: 1 },
  { id: "sunset", label: "Atardecer", tier: 1 },
  { id: "mint", label: "Menta", tier: 1 },
  { id: "rainbow", label: "Arcoíris", tier: 1 },
  { id: "neonpink", label: "Neón rosa", tier: 1 },
  { id: "sparkle", label: "Destellos", tier: 1 },
  { id: "hearts", label: "Corazones", tier: 1 },
  { id: "catears", label: "Orejas de gato", tier: 1 },
  { id: "bunnyears", label: "Orejas de conejo", tier: 1 },
  { id: "flame", label: "Llama", tier: 2 },
  { id: "holo", label: "Holográfico", tier: 2 },
  { id: "crown", label: "Corona", tier: 2 },
  { id: "halo", label: "Halo", tier: 2 },
  { id: "bolt", label: "Rayo", tier: 2 },
  { id: "ninja", label: "Cinta ninja", tier: 2 },
  { id: "horns", label: "Cuernitos", tier: 2 },
];

export const NAME_STYLES: Item[] = [
  { id: "none", label: "Normal", tier: 0 },
  { id: "tint", label: "Con tu color", tier: 0 },
  { id: "gradient", label: "Degradado", tier: 0 },
  { id: "glow", label: "Resplandor", tier: 0 },
  { id: "shimmer", label: "Brillo que pasa", tier: 1 },
  { id: "neon", label: "Neón", tier: 1 },
  { id: "gold", label: "Oro", tier: 1 },
  { id: "ice", label: "Hielo", tier: 1 },
  { id: "rainbow", label: "Arcoíris", tier: 2 },
  { id: "fire", label: "Fuego", tier: 2 },
  { id: "glitch", label: "Glitch", tier: 2 },
];

/** Stickers animados (emoji con movimiento). `anim` es una clase CSS. Los más usados de las apps, con animación propia. */
export interface Sticker extends Item {
  emoji: string;
  anim: string;
  /** Si existe, es un sticker ilustrado («animal:humor[:accesorio]») que dibuja la web. */
  art?: string;
  pack: string;
}
const s = (id: string, emoji: string, anim: string, label: string, tier: Tier): Sticker => ({ id, emoji, anim, label, tier, pack: tier === 0 ? "Emojis animados" : "Especiales" });
/** Personajes ilustrados propios: cada animal con muchos humores (así hay cientos de combinaciones sin copiar a nadie). */
const KIND = { cat: ["Gato", "🐱", 0], bear: ["Osito", "🐻", 0], panda: ["Panda", "🐼", 0], bunny: ["Conejito", "🐰", 1], frog: ["Rana", "🐸", 1], chick: ["Pollito", "🐥", 1], ninja: ["Ninja", "🥷", 2] } as const;
const MOOD: Record<string, [string, string]> = { happy: ["feliz", "bounce"], laugh: ["se ríe", "shake"], cry: ["llora", "jelly"], love: ["enamorado", "beat"], cool: ["cool", "swing"], angry: ["enfadado", "shake"], sleep: ["duerme", "float"], shock: ["sorprendido", "pop"], kiss: ["manda un beso", "bounce"], dance: ["baila", "dance"], thumbs: ["pulgar arriba", "bounce"] };
const ACC: [string, string, string, Tier][] = [
  ["cat", "love", "crown", 1], ["bear", "happy", "hat", 1], ["panda", "cool", "crown", 1], ["bunny", "happy", "hat", 1], ["frog", "cool", "crown", 1], ["chick", "laugh", "hat", 1], ["ninja", "cool", "crown", 2], ["ninja", "laugh", "crown", 2],
];
const buddies = (): Sticker[] => {
  const out: Sticker[] = [];
  for (const [kind, [name, emoji, tier]] of Object.entries(KIND)) {
    for (const [mood, [label, anim]] of Object.entries(MOOD)) out.push({ id: `${kind}${mood}`, emoji, anim, label: `${name} ${label}`, tier: tier as Tier, art: `${kind}:${mood}`, pack: name });
  }
  for (const [kind, mood, acc, tier] of ACC) {
    const [name, emoji] = KIND[kind as keyof typeof KIND];
    out.push({ id: `${kind}${mood}${acc}`, emoji, anim: MOOD[mood][1], label: `${name} ${MOOD[mood][0]} ${acc === "crown" ? "con corona" : "con gorro"}`, tier, art: `${kind}:${mood}:${acc}`, pack: "Con accesorios" });
  }
  return out;
};
const EMOJI_STICKERS: Sticker[] = [
  // gratis: los de siempre
  s("heart", "💖", "pulse", "Corazón", 0),
  s("fire", "🔥", "flicker", "Fuego", 0),
  s("sparkle", "✨", "twinkle", "Brillos", 0),
  s("skull", "💀", "wiggle", "Calavera", 0),
  s("cry", "🥹", "bounce", "Ojitos", 0),
  s("party", "🎉", "pop", "Fiesta", 0),
  s("star", "🌟", "spin", "Estrella", 0),
  s("cat", "🐱", "bounce", "Gatito", 0),
  s("ghost", "👻", "float", "Fantasma", 0),
  s("moon", "🌙", "float", "Luna", 0),
  s("rocket", "🚀", "float", "Cohete", 0),
  s("eyes", "👀", "look", "Ojos", 0),
  s("clap", "👏", "pop", "Aplauso", 0),
  s("disco", "🪩", "spin", "Disco", 0),
  s("wave", "👋", "wave", "Hola", 0),
  s("evil", "🧿", "pulse", "Amuleto", 0),
  // gratis: los más usados en WhatsApp, Instagram, TikTok y Discord
  s("joy", "😂", "shake", "Risa", 0),
  s("sob", "😭", "jelly", "Llanto", 0),
  s("hearteyes", "😍", "beat", "Enamorado", 0),
  s("cool", "😎", "swing", "Cool", 0),
  s("mindblown", "🤯", "pop", "Mente en llamas", 0),
  s("pray", "🙏", "float", "Gracias", 0),
  s("hundred", "💯", "tada", "Cien", 0),
  s("thumbs", "👍", "bounce", "Vale", 0),
  s("hug", "🤗", "jelly", "Abrazo", 0),
  s("kiss", "😘", "pop", "Beso", 0),
  s("think", "🤔", "swing", "Mmm", 0),
  s("sleep", "😴", "float", "Sueño", 0),
  s("partyface", "🥳", "tada", "Cumple", 0),
  s("clown", "🤡", "wiggle", "Payaso", 0),
  s("moai", "🗿", "zoom", "Moai", 0),
  s("nails", "💅", "sway", "Uñas", 0),
  s("pizza", "🍕", "spin", "Pizza", 0),
  s("coffee", "☕", "float", "Café", 0),
  s("game", "🎮", "wiggle", "Mando", 0),
  s("music", "🎧", "beat", "Música", 0),
  s("dog", "🐶", "bounce", "Perrito", 0),
  s("butterfly", "🦋", "sway", "Mariposa", 0),
  s("rainbow", "🌈", "glow", "Arcoíris", 0),
  s("clover", "🍀", "spin", "Trébol", 0),
  s("bolt", "⚡", "flicker", "Rayo", 0),
  s("rose", "🌹", "sway", "Rosa", 0),
  s("sun", "☀️", "spin", "Sol", 0),
  // Premium
  s("crown", "👑", "glow", "Corona", 1),
  s("gem", "💎", "twinkle", "Diamante", 1),
  s("unicorn", "🦄", "float", "Unicornio", 1),
  s("dragon", "🐉", "sway", "Dragón", 1),
  s("sakura", "🌸", "sway", "Sakura", 1),
  s("comet", "☄️", "drop", "Cometa", 1),
  s("trophy", "🏆", "tada", "Trofeo", 1),
  s("fox", "🦊", "swing", "Zorro", 1),
  s("wolf", "🐺", "look", "Lobo", 1),
  s("ufo", "🛸", "float", "Ovni", 1),
  s("crystal", "🔮", "glow", "Bola mágica", 1),
  s("snowflake", "❄️", "spin", "Copo", 1),
  // Premium Plus: los más vistosos
  s("fireworks", "🎆", "tada", "Fuegos", 2),
  s("shooting", "🌠", "drop", "Estrella fugaz", 2),
  s("dizzy", "💫", "spin", "Mareo de luz", 2),
  s("planet", "🪐", "spin", "Planeta", 2),
  s("whale", "🐋", "float", "Ballena", 2),
  s("shark", "🦈", "swing", "Tiburón", 2),
  s("genie", "🧞", "float", "Genio", 2),
  s("mage", "🧙", "wiggle", "Mago", 2),
  s("ninja", "🥷", "swing", "Ninja", 2),
  s("peacock", "🦚", "sway", "Pavo real", 2),
  s("lion", "🦁", "zoom", "León", 2),
  s("diamondheart", "💝", "beat", "Regalo del corazón", 2),
];
// 23-dic, feedback directo ("tenemos que cambiar esos stickers y poner los que seguro se usen"): el
// panel mostraba primero los 7 paquetes de personajes ilustrados (decenas de variantes de humor de
// Gato/Osito/Panda/Conejito/Rana/Pollito/Ninja) antes de llegar a los emojis de siempre (corazón,
// fuego, risa, pulgar arriba...) — los que de verdad se usan a diario quedaban enterrados varias
// pantallas más abajo. Los emojis conocidos van primero; los personajes ilustrados, después.
export const STICKERS: Sticker[] = [...EMOJI_STICKERS, ...buddies()];
/** Sticker creado por una persona: «:cs:código:». */
export const CUSTOM_STICKER_RE = /^:cs:([a-z0-9]{16}):$/;
export const STICKER_RE = /^:stk:([a-z0-9]{2,20}):$/;

/** Animaciones que quien crea un grupo puede poner a sus eventos (como los mensajes de bienvenida de Discord). */
export const GROUP_FX = {
  join: [
    { id: "confetti", label: "Confeti", tier: 0 },
    { id: "wave", label: "Ola de saludos", tier: 0 },
    { id: "hearts", label: "Corazones", tier: 0 },
    { id: "balloons", label: "Globos", tier: 1 },
    { id: "stars", label: "Lluvia de estrellas", tier: 1 },
    { id: "fireworks", label: "Fuegos artificiales", tier: 1 },
    { id: "aurora", label: "Aurora", tier: 2 },
    { id: "portal", label: "Portal", tier: 2 },
    { id: "none", label: "Sin animación", tier: 0 },
  ],
  leave: [
    { id: "dust", label: "Polvo de luz", tier: 0 },
    { id: "wave", label: "Adiós con la mano", tier: 0 },
    { id: "leaves", label: "Hojas al viento", tier: 1 },
    { id: "rain", label: "Lluvia suave", tier: 1 },
    { id: "bats", label: "Lluvia de murciélagos", tier: 1 },
    { id: "portal", label: "Portal que se cierra", tier: 2 },
    { id: "none", label: "Sin animación", tier: 0 },
  ],
} satisfies Record<string, Item[]>;
export type FxKind = keyof typeof GROUP_FX;
export const WELCOME_MAX = 90;

export const byId = <T extends Item>(list: T[], id: unknown): T | undefined => list.find((x) => x.id === id);
/** El elemento pedido si la persona (o el grupo) alcanza su nivel; si no, el primero de la lista (el básico). */
export const allowed = <T extends Item>(list: T[], id: unknown, tier: number, fallback = 0): T => {
  const it = byId(list, id);
  return it && it.tier <= tier ? it : list[fallback];
};

/** Propósito de cuenta (idea 9 llevada al fondo): no es decoración, cada propósito da datos propios de verdad
 *  y un botón protagonista en el perfil que usa esos datos (abre el enlace principal o muestra la info).
 *  Gratis para todos — ayudar a la persona no puede depender de pagar. */
export interface PurposeField {
  key: string;
  label: string;
  placeholder: string;
  max: number;
}
export interface Purpose {
  id: string;
  label: string;
  emoji: string;
  /** Texto del botón protagonista cuando hay un enlace principal elegido. */
  ctaWithLink: string;
  /** Texto del botón cuando no hay enlace (abre la tarjeta con los datos). */
  ctaInfo: string;
  fields: PurposeField[];
  /** Verdadero solo para el propósito "Otro": en vez de campos fijos, la persona escribe sus propias
   *  etiquetas y valores (hasta CUSTOM_PURPOSE_MAX pares). */
  custom?: boolean;
}
export const PURPOSES: Purpose[] = [
  {
    id: "business", label: "Negocios / profesional", emoji: "💼",
    ctaWithLink: "Ver catálogo / contactar", ctaInfo: "Ver información",
    fields: [
      { key: "category", label: "Rubro", placeholder: "Panadería, abogada, diseño...", max: 40 },
      { key: "hours", label: "Horario de atención", placeholder: "Lun-Sáb 9:00-18:00", max: 60 },
      { key: "location", label: "Ubicación", placeholder: "Centro, envíos a domicilio...", max: 80 },
    ],
  },
  {
    id: "music", label: "Música / creador", emoji: "🎵",
    ctaWithLink: "Escuchar ahora", ctaInfo: "Ver información",
    fields: [
      { key: "genre", label: "Género / qué haces", placeholder: "Reggaetón, covers, podcast...", max: 40 },
      { key: "release", label: "Último lanzamiento", placeholder: "Nombre de tu última canción o video", max: 60 },
    ],
  },
  {
    id: "gaming", label: "Gaming / streaming", emoji: "🎮",
    ctaWithLink: "Ver en vivo / seguir", ctaInfo: "Ver información",
    fields: [
      { key: "game", label: "Juego principal", placeholder: "Valorant, Free Fire, variado...", max: 40 },
      { key: "schedule", label: "Horario de stream", placeholder: "Mar y jue, 8pm", max: 60 },
    ],
  },
  {
    id: "sports", label: "Deportes / club", emoji: "⚽",
    ctaWithLink: "Unirme / contactar", ctaInfo: "Ver horario",
    fields: [
      { key: "sport", label: "Deporte", placeholder: "Fútbol, básquet, running...", max: 40 },
      { key: "schedule", label: "Horario de entreno", placeholder: "Mié y vie, 6pm", max: 60 },
      { key: "location", label: "Sede / cancha", placeholder: "Polideportivo municipal...", max: 80 },
    ],
  },
  // Ampliación del catálogo (28-nov): la persona pidió que los propósitos de perfil sirvan para
  // "cualquier persona, no solo para los 4 propósitos de hoy" (negocios/música/gaming/deportes).
  {
    id: "studies", label: "Estudios / educación", emoji: "📚",
    ctaWithLink: "Ver más", ctaInfo: "Ver información",
    fields: [
      { key: "subject", label: "Qué estudias o enseñas", placeholder: "Medicina, inglés, repostería...", max: 40 },
      { key: "institution", label: "Institución", placeholder: "Universidad, academia, autodidacta...", max: 60 },
    ],
  },
  {
    id: "art", label: "Arte / creatividad", emoji: "🎨",
    ctaWithLink: "Ver portafolio", ctaInfo: "Ver información",
    fields: [
      { key: "discipline", label: "Disciplina", placeholder: "Pintura, fotografía, escritura...", max: 40 },
      { key: "latest", label: "Último trabajo", placeholder: "Nombre de tu última obra o proyecto", max: 60 },
    ],
  },
  {
    id: "wellness", label: "Salud / bienestar", emoji: "🧘",
    ctaWithLink: "Agendar / contactar", ctaInfo: "Ver información",
    fields: [
      { key: "specialty", label: "Especialidad", placeholder: "Nutrición, yoga, psicología...", max: 40 },
      { key: "hours", label: "Horario de atención", placeholder: "Lun-Vie 9:00-17:00", max: 60 },
    ],
  },
  {
    id: "ngo", label: "ONG / causa social", emoji: "🤝",
    ctaWithLink: "Sumarme / donar", ctaInfo: "Ver información",
    fields: [
      { key: "cause", label: "Causa", placeholder: "Medioambiente, educación, animales...", max: 40 },
      { key: "howtohelp", label: "Cómo ayudar", placeholder: "Voluntariado, donaciones, difusión...", max: 60 },
    ],
  },
  {
    id: "events", label: "Eventos", emoji: "🎉",
    ctaWithLink: "Ver entradas / inscribirme", ctaInfo: "Ver información",
    fields: [
      { key: "eventname", label: "Próximo evento", placeholder: "Nombre del evento", max: 60 },
      { key: "when", label: "Cuándo y dónde", placeholder: "Sáb 14, Centro Cultural", max: 80 },
    ],
  },
];
/** Propósito "Otro": para quien no encaja en ningún propósito fijo. En vez de campos predefinidos,
 *  la persona escribe hasta CUSTOM_PURPOSE_MAX pares de etiqueta/valor libres (ver server/app.ts). */
export const CUSTOM_PURPOSE_MAX = 4;
export const CUSTOM_KEY_MAX = 30;
export const CUSTOM_VALUE_MAX = 80;
export const CUSTOM_PURPOSE: Purpose = {
  id: "custom", label: "Otro (tú decides)", emoji: "✨",
  ctaWithLink: "Ver más", ctaInfo: "Ver información",
  fields: [], custom: true,
};
export const PURPOSE_IDS = [...PURPOSES.map((p) => p.id), CUSTOM_PURPOSE.id];
export const byPurpose = (id: unknown) => (id === CUSTOM_PURPOSE.id ? CUSTOM_PURPOSE : PURPOSES.find((p) => p.id === id));

/** Tipo de cuenta (idea 3 del 17-nov): Personal o Negocio, elegido al registrarse o después — nunca
 *  "detectado" automáticamente. Una cuenta Negocio solo lleva una etiqueta visual discreta junto al
 *  nombre ("Negocio"); no cambia ningún límite ni función — eso vendría después, junto con la
 *  promoción de pago (punto 2 del 17-nov), que todavía no existe. */
export const ACCOUNT_TYPES = ["personal", "business"] as const;
export type AccountType = (typeof ACCOUNT_TYPES)[number];

/** Lo mismo que el propósito de cuenta (arriba) pero para un GRUPO entero (idea 6): según la temática que ya
 *  elige el grupo (business/music/gaming/sports), se habilita un tablón de verdad donde cualquier administrador
 *  puede publicar productos, lanzamientos, torneos o partidos — con imagen, un dato corto (precio/fecha) y un
 *  enlace — y ordenarlos. No es una sección vacía con el nombre del grupo: cada publicación ayuda de verdad. */
export interface GroupBoard {
  theme: string;
  board: string;
  addLabel: string;
  itemCta: string;
  subtitleLabel: string;
  subtitlePlaceholder: string;
  empty: string;
}
export const GROUP_BOARDS: Record<string, GroupBoard> = {
  business: { theme: "business", board: "Catálogo", addLabel: "Agregar producto o servicio", itemCta: "Pedir / contactar", subtitleLabel: "Precio", subtitlePlaceholder: "12,50 €", empty: "Todavía no hay productos. Así es como tus clientes van a ver lo que ofreces." },
  music: { theme: "music", board: "Lanzamientos", addLabel: "Agregar lanzamiento", itemCta: "Escuchar", subtitleLabel: "Detalle", subtitlePlaceholder: "Single · 2026", empty: "Todavía no hay lanzamientos. Aquí verán tu música quienes entren al grupo." },
  gaming: { theme: "gaming", board: "Eventos y torneos", addLabel: "Agregar evento", itemCta: "Ver más / unirme", subtitleLabel: "Fecha y hora", subtitlePlaceholder: "Sáb 21, 20:00", empty: "Todavía no hay eventos. Anuncia aquí el próximo torneo o partida." },
  sports: { theme: "sports", board: "Partidos y eventos", addLabel: "Agregar partido", itemCta: "Ver más", subtitleLabel: "Fecha y hora", subtitlePlaceholder: "Dom 22, 10:00 vs Rivas", empty: "Todavía no hay partidos. Avisa aquí del próximo encuentro." },
};
export const byBoard = (theme: unknown) => (typeof theme === "string" ? GROUP_BOARDS[theme] : undefined);
