import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { backupNow } from "../server/backup";

const DAY = 86_400_000;

test("copia de seguridad: una al día, completa, con las fotos, y solo se guardan las últimas", () => {
  const dir = mkdtempSync(join(tmpdir(), "copia-"));
  const dbPath = join(dir, "app.db");
  const db = new Database(dbPath);
  db.exec("PRAGMA journal_mode = WAL; CREATE TABLE t (x TEXT); INSERT INTO t VALUES ('hola')");
  mkdirSync(join(dir, "media"));
  writeFileSync(join(dir, "media", "foto.jpg"), "1");
  const start = Date.UTC(2026, 0, 1, 12);

  const first = backupNow(dbPath, { now: start })!;
  expect((new Database(first, { readonly: true }).query("SELECT x FROM t").get() as any).x).toBe("hola"); // incluye lo que aún estaba en el WAL
  expect(existsSync(join(dir, "copias", "media", "foto.jpg"))).toBe(true);
  expect(backupNow(dbPath, { now: start + 3_600_000 })).toBeNull(); // la de hoy ya está

  for (let i = 1; i < 10; i++) backupNow(dbPath, { now: start + i * DAY, keep: 7 });
  const copies = readdirSync(join(dir, "copias")).filter((f) => f.endsWith(".db")).sort();
  expect(copies.length).toBe(7);
  expect(copies.at(-1)).toBe("app-2026-01-10.db");
});
