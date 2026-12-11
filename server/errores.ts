// Muestra los últimos errores que ha detectado la app en los navegadores, agrupados.
// Uso: bun server/errores.ts   (o doble clic en errores.bat)
import { Database } from "bun:sqlite";
import { existsSync } from "node:fs";
import { join } from "node:path";

const path = process.env.DB_PATH ?? join(import.meta.dir, "..", "data", "app.db");
if (!existsSync(path)) {
  console.log("Todavía no hay base de datos: inicia la app al menos una vez.");
  process.exit(0);
}
const db = new Database(path, { readonly: true });
let rows: { message: string; route: string; n: number; last: number }[] = [];
try {
  rows = db.query("SELECT message, route, COUNT(*) AS n, MAX(created_at) AS last FROM client_errors GROUP BY message, route ORDER BY last DESC LIMIT 40").all() as any;
} catch {
  console.log("Todavía no se ha registrado ningún error.");
  process.exit(0);
}
if (rows.length === 0) {
  console.log("No hay errores registrados. ¡Todo en orden!");
} else {
  console.log(`Errores registrados (los más recientes primero), ${rows.length} distintos:\n`);
  for (const r of rows) console.log(`${new Date(r.last).toLocaleString("es")}  ×${r.n}  [${r.route || "—"}]  ${r.message}`);
}
