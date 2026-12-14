// Fase 0 de la auditoría de escalabilidad (14-dic): qué rutas van lentas de verdad y qué errores
// de servidor (500) ha habido, agrupados — para decidir con datos, no a ciegas, qué tocar primero
// del núcleo (ver claude/plan-y-pendientes.md).
// Uso: bun server/metrics.ts   (o doble clic en metrics.bat)
import { Database } from "bun:sqlite";
import { existsSync } from "node:fs";
import { join } from "node:path";

const path = process.env.DB_PATH ?? join(import.meta.dir, "..", "data", "app.db");
if (!existsSync(path)) {
  console.log("Todavía no hay base de datos: inicia la app al menos una vez.");
  process.exit(0);
}
const db = new Database(path, { readonly: true });

function section(title: string) {
  console.log(`\n${title}\n${"-".repeat(title.length)}`);
}

section("Rutas más lentas (últimas 2000 peticiones por encima de 150 ms)");
try {
  const rows = db
    .query("SELECT route, method, COUNT(*) AS n, ROUND(AVG(ms)) AS avg_ms, MAX(ms) AS max_ms FROM slow_requests GROUP BY route, method ORDER BY avg_ms DESC LIMIT 20")
    .all() as { route: string; method: string; n: number; avg_ms: number; max_ms: number }[];
  if (!rows.length) console.log("Ninguna petición ha pasado de 150 ms todavía. Bien.");
  else for (const r of rows) console.log(`×${r.n}  [${r.method} ${r.route}]  media ${r.avg_ms} ms, peor caso ${r.max_ms} ms`);
} catch {
  console.log("Todavía no hay datos (reinicia el servidor para que empiece a medir).");
}

section("Errores de servidor (500), agrupados");
try {
  const rows = db
    .query("SELECT message, route, COUNT(*) AS n, MAX(created_at) AS last FROM server_errors GROUP BY message, route ORDER BY last DESC LIMIT 20")
    .all() as { message: string; route: string; n: number; last: number }[];
  if (!rows.length) console.log("No hay errores de servidor registrados. ¡Todo en orden!");
  else for (const r of rows) console.log(`${new Date(r.last).toLocaleString("es")}  ×${r.n}  [${r.route || "—"}]  ${r.message}`);
} catch {
  console.log("Todavía no hay datos (reinicia el servidor para que empiece a medir).");
}
