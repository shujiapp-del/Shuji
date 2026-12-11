// Crea personas y conversaciones de ejemplo para probar la app: bun run seed
import { join } from "node:path";
import { openDb } from "./app";

const db = openDb(process.env.DB_PATH ?? join(import.meta.dir, "..", "data", "app.db"));
const password = "demo-password-1";
const hash = await Bun.password.hash(password);
const now = Date.now();

const people = [
  { username: "marcos.vidal", name: "Marcos Vidal", bio: "Música, bici y café.", cover_style: "waves", cover_color: "#4FD1FF", frame: "pulse" },
  { username: "ana.lopez", name: "Ana López", bio: "Fotos, viajes y listas de reproducción.", cover_style: "particles", cover_color: "#FF6FA8", frame: "ring" },
  { username: "daniel.r", name: "Daniel R.", bio: "", cover_style: "aurora", cover_color: "#3DDC84", frame: "none" },
];

const ids: Record<string, number> = {};
for (const p of people) {
  const existing = db.query("SELECT id FROM users WHERE username = ?").get(p.username) as { id: number } | null;
  if (existing) {
    ids[p.username] = existing.id;
    continue;
  }
  const info = db
    .query("INSERT INTO users (username, name, pass, bio, frame, cover_style, cover_color, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .run(p.username, p.name, hash, p.bio, p.frame, p.cover_style, p.cover_color, now);
  ids[p.username] = Number(info.lastInsertRowid);
}

const talk = (from: string, to: string, body: string, minutesAgo: number) => {
  const [a, b] = [ids[from], ids[to]].sort((x, y) => x - y);
  db.query("INSERT INTO messages (a, b, sender, body, created_at) VALUES (?, ?, ?, ?, ?)").run(a, b, ids[from], body, now - minutesAgo * 60_000);
};
if (!db.query("SELECT 1 FROM messages LIMIT 1").get()) {
  talk("marcos.vidal", "ana.lopez", "¿Escuchaste la lista nueva?", 90);
  talk("ana.lopez", "marcos.vidal", "Sí, la segunda canción es increíble", 80);
}

console.log(`Listo. Entra con cualquiera de estos usuarios y la contraseña ${password}:`);
for (const p of people) console.log(`  ${p.username}`);
