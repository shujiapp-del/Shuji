import { networkInterfaces } from "node:os";
import { join } from "node:path";
import { createApp } from "./app";
import { scheduleBackups } from "./backup";

// Un fallo inesperado se anota, pero no tumba el servidor.
process.on("uncaughtException", (e) => console.error(new Date().toISOString(), "uncaughtException:", e));
process.on("unhandledRejection", (e) => console.error(new Date().toISOString(), "unhandledRejection:", e));

const root = join(import.meta.dir, "..");
const host = process.env.HOST ?? "0.0.0.0";
const dbPath = process.env.DB_PATH ?? join(root, "data", "app.db");
const app = createApp({
  dbPath,
  webDir: join(root, "web"),
  port: Number(process.env.PORT ?? 3000),
  hostname: host,
  // Premium en modo prueba (sin cobro). Para desactivarlo: PREMIUM_TEST_MODE=0
  premiumTestMode: process.env.PREMIUM_TEST_MODE !== "0",
  groupVerifyAt: process.env.GROUP_VERIFY_AT ? Number(process.env.GROUP_VERIFY_AT) : undefined,
});

if (process.env.BACKUPS !== "0") scheduleBackups(dbPath);

console.log("");
console.log("La app está lista.");
console.log(`  En este ordenador:   http://localhost:${app.port}`);
if (host === "0.0.0.0") {
  for (const list of Object.values(networkInterfaces())) {
    for (const n of list ?? []) {
      if (n.family === "IPv4" && !n.internal) console.log(`  En tu móvil o tablet: http://${n.address}:${app.port}   (misma red wifi)`);
    }
  }
}
console.log("");
