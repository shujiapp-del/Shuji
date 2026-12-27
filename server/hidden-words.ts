// «Palabras ocultas», como en Instagram: quien publica elige palabras (o la lista de insultos comunes) y los comentarios
// que las llevan dejan de verse. A quien los escribió no se le dice nada.
import type { Database } from "bun:sqlite";
import { foldText } from "./fold";

type Row = Record<string, any>;
export type HiddenWords = { words: string[]; common: boolean };
const MAX_WORDS = 100;
const MAX_LEN = 40;

/** Insultos corrientes en español, ya sin tildes. Se revisan enteros, nunca dentro de otra palabra. */
const COMMON = "asqueroso,asquerosa,basura,bastardo,bastarda,cabron,cabrona,cerda,cerdo,cretino,cretina,das asco,dais asco,estupida,estupido,fracasado,fracasada,gilipollas,guarra,guarro,hijo de puta,hija de puta,hdp,idiota,imbecil,inutil,maldito,maldita,matate,mierda,muerete,ojala te mueras,parguela,patetica,patetico,payasa,payaso,pendeja,pendejo,perdedor,perdedora,pringado,puta,puto,que asco das,retrasada,retrasado,subnormal,tonta,tonto,vete a la mierda,zorra".split(",");

/** Limpia lo que manda la app: sin vacías, sin repetidas (tampoco por una tilde) y con un máximo. */
export function cleanWords(list: unknown): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of Array.isArray(list) ? list : []) {
    if (typeof raw !== "string") continue;
    const w = raw.replace(/\s+/g, " ").trim().slice(0, MAX_LEN).trim();
    const key = foldText(w);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(w);
    if (out.length === MAX_WORDS) break;
  }
  return out;
}

const isWord = (ch: string | undefined) => !!ch && /[\p{L}\p{N}]/u.test(ch);
/** ¿Lleva `text` alguna de esas palabras? */
export function hits(h: HiddenWords, text: string): boolean {
  if (!h.words.length && !h.common) return false;
  const t = foldText(text).replace(/\s+/g, " ");
  for (const word of [...h.words.map(foldText), ...(h.common ? COMMON : [])]) {
    for (let i = t.indexOf(word); i >= 0; i = t.indexOf(word, i + 1)) {
      const cut = (inside: string | undefined, outside: string | undefined) => !(isWord(inside) && isWord(outside));
      if (cut(word[0], t[i - 1]) && cut(word.at(-1), t[i + word.length])) return true;
    }
  }
  return false;
}

export function createHiddenWords(db: Database) {
  const cols = (t: string) => (db.query(`PRAGMA table_info(${t})`).all() as Row[]).map((r) => r.name);
  if (!cols("users").includes("hidden_words")) db.exec("ALTER TABLE users ADD COLUMN hidden_words TEXT NOT NULL DEFAULT ''");
  const of = (userId: number): HiddenWords => {
    const raw = (db.query("SELECT hidden_words FROM users WHERE id = ?").get(userId) as Row | null)?.hidden_words as string | undefined;
    if (!raw) return { words: [], common: false };
    try { const v = JSON.parse(raw); return { words: cleanWords(v.words), common: v.common === true }; } catch { return { words: [], common: false }; }
  };
  return {
    of,
    hits: (userId: number, text: string) => hits(of(userId), text),
    save(userId: number, body: Row): HiddenWords {
      const next = { words: cleanWords(body.words), common: body.common === true };
      db.query("UPDATE users SET hidden_words = ? WHERE id = ?").run(JSON.stringify(next), userId);
      // Lo ya comentado en sus publicaciones se vuelve a mirar; lo que decidió mostrar (2) se respeta.
      const rows = db.query("SELECT c.id, c.body, c.filtered FROM comments c JOIN posts p ON p.id = c.post_id WHERE p.user_id = ? AND c.user_id != ? AND c.filtered != 2").all(userId, userId) as Row[];
      const set = db.query("UPDATE comments SET filtered = ? WHERE id = ?");
      db.transaction(() => { for (const r of rows) { const f = hits(next, r.body as string) ? 1 : 0; if (f !== r.filtered) set.run(f, r.id as number); } })();
      return next;
    },
  };
}
export type HiddenWordsApi = ReturnType<typeof createHiddenWords>;
