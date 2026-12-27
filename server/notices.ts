// De qué se avisa a cada persona: ocho clases que se apagan por separado en Ajustes → Avisos.
// Lo apagado sigue saliendo en Actividad, pero ni suma al contador de la campana ni llega al teléfono.

export const NOTICE_KINDS = ["messages", "groups", "follows", "reacts", "comments", "mentions", "shares", "visits"] as const;
export type NoticeKind = (typeof NOTICE_KINDS)[number];

export const KIND_OF: Record<string, NoticeKind> = {
  follow: "follows", joined: "follows", reachlevel: "follows",
  react: "reacts", storyreact: "reacts", storyvote: "reacts", storychain: "reacts",
  comment: "comments",
  mention: "mentions", collab: "mentions", collabok: "mentions", storymention: "mentions", groupmention: "mentions", tag: "mentions",
  repost: "shares", storyrepost: "shares",
  visit: "visits",
  eventsoon: "groups",
};

/** Lo que dice el aviso del teléfono. Sin entrada no se manda: las visitas y los niveles solo se ven dentro, y la
 *  mención en un grupo ya envía el suyo. Nunca lleva lo que se escribió, solo quién y dónde. */
export const PUSH_TEXT: Record<string, (name: string) => string> = {
  follow: (n) => `${n} empezó a seguirte`,
  joined: (n) => `${n} se ha unido con tu invitación`,
  react: (n) => `${n} reaccionó a tu publicación`,
  storyreact: (n) => `${n} reaccionó a tu historia`,
  storyvote: (n) => `${n} respondió en tu historia`,
  storychain: (n) => `${n} ha añadido la suya a tu historia`,
  comment: (n) => `${n} comentó tu publicación`,
  mention: (n) => `${n} te mencionó`,
  storymention: (n) => `${n} te mencionó en su historia`,
  tag: (n) => `${n} te etiquetó en una publicación`,
  collab: (n) => `${n} te invita a publicar juntos`,
  collabok: (n) => `${n} ha aceptado publicar contigo`,
  repost: (n) => `${n} compartió tu publicación`,
  storyrepost: (n) => `${n} republicó tu historia`,
};

export const offList = (raw: unknown): NoticeKind[] => String(raw ?? "").split(",").filter((k): k is NoticeKind => (NOTICE_KINDS as readonly string[]).includes(k));

/** Aplica { clase: sí/no } sobre lo que ya estaba apagado. Devuelve null si algo no es válido. */
export function changeOff(raw: unknown, change: unknown): string | null {
  if (!change || typeof change !== "object") return null;
  const off = new Set<string>(offList(raw));
  for (const [kind, on] of Object.entries(change)) {
    if (!(NOTICE_KINDS as readonly string[]).includes(kind) || typeof on !== "boolean") return null;
    if (on) off.delete(kind); else off.add(kind);
  }
  return [...off].join(",");
}
