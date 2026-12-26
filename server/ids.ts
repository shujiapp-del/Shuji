import type { Database } from "bun:sqlite";

type NumberedTable = "posts" | "stories" | "group_messages";

/** Números que nunca se repiten. SQLite reutiliza el número de la última fila si esta se borra, y entonces un
 *  aviso, un enlace o un «:post:12:» antiguo pasaría a señalar el contenido de otra persona. Un disparador
 *  recuerda el número más alto que ha existido y cada alta usa el siguiente. */
export function neverReuseIds(db: Database, table: NumberedTable) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS id_floor (name TEXT PRIMARY KEY, last INTEGER NOT NULL);
    CREATE TRIGGER IF NOT EXISTS ${table}_id_floor AFTER DELETE ON ${table} BEGIN
      INSERT INTO id_floor (name, last) VALUES ('${table}', OLD.id)
        ON CONFLICT(name) DO UPDATE SET last = MAX(last, excluded.last);
    END;
  `);
}

/** Expresión SQL con el siguiente número libre de la tabla. */
export const nextId = (table: NumberedTable) =>
  `(SELECT MAX(COALESCE((SELECT MAX(id) FROM ${table}), 0), COALESCE((SELECT last FROM id_floor WHERE name = '${table}'), 0)) + 1)`;
