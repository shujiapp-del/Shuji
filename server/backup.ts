// Copias de seguridad en data/copias: una al día de la base de datos (se guardan las últimas) y las fotos y vídeos nuevos.
// Una copia en el mismo disco protege de un borrado o de una base dañada, no de que se rompa el disco: para eso
// hay que llevarse la carpeta a otro sitio de vez en cuando.
import { Database } from "bun:sqlite";
import { constants, copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";

export function backupNow(dbPath: string, { now = Date.now(), keep = 7 } = {}): string | null {
  const dir = join(dirname(dbPath), "copias");
  const target = join(dir, `app-${new Date(now).toISOString().slice(0, 10)}.db`);
  if (existsSync(target)) return null;
  mkdirSync(dir, { recursive: true });
  // se escribe aparte y se renombra al final: una copia a medias nunca pasa por buena
  const partial = `${target}.parcial`;
  rmSync(partial, { force: true });
  const db = new Database(dbPath);
  try { db.query("VACUUM INTO ?").run(partial); } finally { db.close(); }
  renameSync(partial, target);
  copyMedia(join(dirname(dbPath), "media"), join(dir, "media"));
  const all = readdirSync(dir).filter((f) => /^app-\d{4}-\d{2}-\d{2}\.db$/.test(f)).sort();
  for (const old of all.slice(0, -keep)) rmSync(join(dir, old));
  return target;
}

/** Los archivos subidos no cambian una vez escritos, así que basta con copiar los que falten. */
function copyMedia(from: string, to: string) {
  if (!existsSync(from)) return;
  mkdirSync(to, { recursive: true });
  for (const f of readdirSync(from, { withFileTypes: true })) {
    if (f.isDirectory()) copyMedia(join(from, f.name), join(to, f.name));
    else if (f.isFile() && !existsSync(join(to, f.name))) copyFileSync(join(from, f.name), join(to, f.name), constants.COPYFILE_FICLONE);
  }
}

/** Una copia al arrancar (si falta la de hoy) y otra cada día mientras el servidor esté encendido. */
export function scheduleBackups(dbPath: string) {
  const run = () => {
    try {
      const file = backupNow(dbPath);
      if (file) console.log(`Copia de seguridad guardada: ${file}`);
    } catch (e) {
      console.error(new Date().toISOString(), "No se pudo hacer la copia de seguridad:", e);
    }
  };
  setTimeout(run, 5_000);
  setInterval(run, 6 * 3_600_000);
}
