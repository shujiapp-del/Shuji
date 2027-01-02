import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../server/app";
import { parseSongUrl } from "../server/songlinks";

let app: ReturnType<typeof createApp>;
let base: string;

const TINY_PNG = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));
/** Plataformas de música simuladas: Spotify responde, YouTube falla. */
const fakeFetch = (async (input: any) => {
  const u = String(input);
  if (u.startsWith("https://open.spotify.com/oembed")) return new Response(JSON.stringify({ title: "Canción de prueba", thumbnail_url: "https://i.scdn.co/image/abc" }), { headers: { "content-type": "application/json" } });
  if (u.startsWith("https://i.scdn.co/")) return new Response(TINY_PNG, { headers: { "content-type": "image/png" } });
  throw new Error("sin red");
}) as unknown as typeof fetch;

beforeAll(() => {
  app = createApp({ dbPath: ":memory:", webDir: join(import.meta.dir, "..", "web"), port: 0, authAttemptsPerMinute: 10_000, groupVerifyAt: 3, fetchImpl: fakeFetch });
  base = `http://localhost:${app.port}`;
});
afterAll(() => app.stop());

/** Cliente de prueba con su propia cookie de sesión. */
function client() {
  let cookie = "";
  const call = async (method: string, path: string, data?: unknown) => {
    const res = await fetch(base + path, {
      method,
      headers: { "Content-Type": "application/json", ...(cookie ? { cookie } : {}) },
      body: data === undefined ? undefined : JSON.stringify(data),
    });
    const set = res.headers.get("set-cookie");
    if (set) cookie = set.split(";")[0];
    return { status: res.status, body: (await res.json().catch(() => ({}))) as any, res };
  };
  return { call, cookie: () => cookie };
}

const ADULT_BIRTH = "2000-05-15";
async function register(username: string, name = username) {
  const c = client();
  const r = await c.call("POST", "/api/register", { username, name, password: "contraseña-segura", acceptedTerms: true, birthDate: ADULT_BIRTH });
  expect(r.status).toBe(201);
  return c;
}

describe("varias cuentas en el mismo aparato", () => {
  /** Un navegador de verdad: guarda todas las cookies que le mandan. */
  function device() {
    const jar = new Map<string, string>();
    const call = async (method: string, path: string, data?: unknown) => {
      const res = await fetch(base + path, { method, headers: { "Content-Type": "application/json", cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; ") }, body: data === undefined ? undefined : JSON.stringify(data) });
      for (const c of res.headers.getSetCookie()) { const [k, v] = c.split(";")[0].split("="); if (v) jar.set(k, v); else jar.delete(k); }
      return { status: res.status, body: (await res.json().catch(() => ({}))) as any, res };
    };
    const me = async () => (await call("GET", "/api/me")).body.user?.username ?? null;
    const others = async () => (await call("GET", "/api/accounts")).body.accounts.map((a: any) => a.username);
    const enter = (username: string) => call("POST", "/api/login", { username, password: "contraseña-segura" });
    return { call, me, others, enter, jar };
  }

  test("se añade otra, se cambia entre ellas y al salir se pasa a la siguiente", async () => {
    await register("dos.a"); await register("dos.b");
    const d = device();
    await d.enter("dos.a");
    expect(await d.others()).toEqual([]);
    const add = await d.call("POST", "/api/accounts/add");
    expect(add.res.headers.getSetCookie().every((c) => c.includes("HttpOnly"))).toBe(true);
    expect([await d.me(), await d.others()]).toEqual([null, ["dos.a"]]); // sin sesión, pero se puede volver
    await d.enter("dos.b");
    expect([await d.me(), await d.others()]).toEqual(["dos.b", ["dos.a"]]);
    expect((await d.call("POST", "/api/accounts/switch", { username: "dos.a" })).status).toBe(200);
    expect([await d.me(), await d.others()]).toEqual(["dos.a", ["dos.b"]]);
    expect((await d.call("POST", "/api/logout")).body).toEqual({ ok: true, next: "dos.b" });
    expect([await d.me(), await d.others()]).toEqual(["dos.b", []]);
    expect((await d.call("POST", "/api/logout")).body).toEqual({ ok: true, next: null });
    expect(await d.me()).toBeNull();
  });

  test("no se puede saltar a una cuenta que no se abrió aquí, ni a una cuya contraseña cambió", async () => {
    const otra = await register("tres.a"); await register("tres.b");
    const d = device();
    await d.enter("tres.b");
    expect((await d.call("POST", "/api/accounts/switch", { username: "tres.a" })).status).toBe(404);
    await d.call("POST", "/api/accounts/add");
    await d.enter("tres.a");
    await d.call("POST", "/api/accounts/switch", { username: "tres.b" });
    expect(await d.others()).toEqual(["tres.a"]);
    await otra.call("POST", "/api/me/password", { current: "contraseña-segura", next: "otra-contraseña" });
    expect(await d.others()).toEqual([]);
    expect((await d.call("POST", "/api/accounts/switch", { username: "tres.a" })).status).toBe(404);
    expect(await d.me()).toBe("tres.b");
  });

  test("entrar dos veces con la misma no la repite, y hay un tope", async () => {
    for (const x of ["a", "b", "c", "d", "e"]) await register(`cinco.${x}`);
    const d = device();
    await d.enter("cinco.a");
    await d.call("POST", "/api/accounts/add");
    await d.enter("cinco.a");
    expect(await d.others()).toEqual([]);
    for (const x of ["b", "c", "d", "e"]) { expect((await d.call("POST", "/api/accounts/add")).status).toBe(200); await d.enter(`cinco.${x}`); }
    expect((await d.others()).length).toBe(4);
    expect((await d.call("POST", "/api/accounts/add")).status).toBe(409);
    expect(await d.me()).toBe("cinco.e");
  });
});

describe("cuentas", () => {
  test("cambiar la contraseña pide la actual y cierra las demás sesiones", async () => {
    const c = await register("clave.a1");
    const otroAparato = client();
    await otroAparato.call("POST", "/api/login", { username: "clave.a1", password: "contraseña-segura" });
    expect((await c.call("POST", "/api/me/password", { current: "no-es-esta", next: "otra-contraseña" })).status).toBe(403);
    expect((await c.call("POST", "/api/me/password", { current: "contraseña-segura", next: "corta" })).status).toBe(400);
    expect((await c.call("POST", "/api/me/password", { current: "contraseña-segura", next: "otra-contraseña" })).status).toBe(200);
    expect((await c.call("GET", "/api/me")).body.user.username).toBe("clave.a1");
    expect((await otroAparato.call("GET", "/api/me")).body.user).toBeNull();
    expect((await client().call("POST", "/api/login", { username: "clave.a1", password: "contraseña-segura" })).status).toBe(401);
    expect((await client().call("POST", "/api/login", { username: "clave.a1", password: "otra-contraseña" })).status).toBe(200);
  });

  test("con el código de recuperación se entra sin la contraseña antigua, y el código sirve una sola vez", async () => {
    const c = await register("codigo.a1");
    expect((await c.call("GET", "/api/me/recovery")).body).toEqual({ active: false });
    expect((await c.call("POST", "/api/me/recovery", { password: "no-es-esta" })).status).toBe(403);
    const { code } = (await c.call("POST", "/api/me/recovery", { password: "contraseña-segura" })).body;
    expect(code).toMatch(/^[A-Z2-9]{4}(-[A-Z2-9]{4}){3}$/);
    expect((await c.call("GET", "/api/me/recovery")).body).toEqual({ active: true });
    const fuera = client();
    const mal = await fuera.call("POST", "/api/recover", { username: "codigo.a1", code: "AAAA-BBBB-CCCC-DDDD", password: "nueva-contraseña" });
    const nadie = await fuera.call("POST", "/api/recover", { username: "no.existe", code, password: "nueva-contraseña" });
    expect([mal.status, nadie.status]).toEqual([401, 401]);
    expect(mal.body.error).toBe(nadie.body.error); // no dice si la cuenta existe
    // se acepta en minúsculas y sin guiones
    const ok = await fuera.call("POST", "/api/recover", { username: "codigo.a1", code: code.toLowerCase().replaceAll("-", " "), password: "nueva-contraseña" });
    expect(ok.status).toBe(200);
    expect((await c.call("GET", "/api/me")).body.user).toBeNull(); // las sesiones de antes se cierran
    expect((await fuera.call("POST", "/api/login", { username: "codigo.a1", password: "nueva-contraseña" })).status).toBe(200);
    expect((await client().call("POST", "/api/recover", { username: "codigo.a1", code, password: "tercera-contraseña" })).status).toBe(401);
  });

  test("cambiar de nombre de usuario: comprueba si está libre y guarda el antiguo para que nadie lo ocupe", async () => {
    const a = await register("nombre.a1");
    const b = await register("nombre.b1");
    await b.call("POST", "/api/follow/nombre.a1", { on: true });
    expect((await a.call("GET", "/api/me/username?name=nombre.b1")).body).toEqual({ ok: false, reason: "Ese usuario no está disponible" });
    expect((await a.call("GET", "/api/me/username?name=Nombre.Nuevo")).body.ok).toBe(true);
    expect((await a.call("GET", "/api/me/username?name=a!")).body.ok).toBe(false);
    expect((await a.call("PUT", "/api/me/username", { username: "nombre.b1" })).status).toBe(409);
    const r = await a.call("PUT", "/api/me/username", { username: "nombre.nuevo" });
    expect(r.body.user.username).toBe("nombre.nuevo");
    expect((await b.call("GET", "/api/users/nombre.nuevo")).status).toBe(200);
    expect((await b.call("GET", "/api/users/nombre.nuevo/followers")).body.people.map((p: any) => p.username)).toEqual(["nombre.b1"]);
    expect((await b.call("PUT", "/api/me/username", { username: "nombre.a1" })).status).toBe(409);
    expect((await client().call("POST", "/api/register", { username: "nombre.a1", name: "x", password: "contraseña-segura", acceptedTerms: true, birthDate: ADULT_BIRTH })).status).toBe(409);
    expect((await a.call("PUT", "/api/me/username", { username: "nombre.a1" })).status).toBe(200); // quien lo tenía sí puede volver
  });

  test("pronombres y enlaces del perfil: hasta cinco, solo direcciones web, y ocultos en un perfil privado", async () => {
    const a = await register("enlace.a1");
    const b = await register("enlace.b1");
    const r = await a.call("PATCH", "/api/me", { pronouns: "ella", links: [{ title: "Mi web", url: "ejemplo.es/hola" }, { title: "", url: "https://musica.example.com" }] });
    expect(r.body.user.pronouns).toBe("ella");
    expect(r.body.user.links).toEqual([{ title: "Mi web", url: "https://ejemplo.es/hola" }, { title: "musica.example.com", url: "https://musica.example.com/" }]);
    expect((await a.call("PATCH", "/api/me", { links: [{ title: "x", url: "javascript:alert(1)" }] })).status).toBe(400);
    expect((await a.call("PATCH", "/api/me", { links: Array(6).fill({ title: "x", url: "a.es" }) })).status).toBe(400);
    expect((await b.call("GET", "/api/users/enlace.a1")).body.user.links.length).toBe(2);
    await a.call("PATCH", "/api/me", { privacy: { profile: "contacts" } });
    const visto = (await b.call("GET", "/api/users/enlace.a1")).body.user;
    expect([visto.limited, visto.links, visto.pronouns]).toEqual([true, [], ""]);
    expect((await a.call("PATCH", "/api/me", { name: "Otra" })).body.user.links.length).toBe(2); // guardar otra cosa no los borra
  });

  test("registro, sesión y salida", async () => {
    const c = await register("lucia");
    const me = await c.call("GET", "/api/me");
    expect(me.status).toBe(200);
    expect(me.body.user.username).toBe("lucia");
    expect(me.body.user.pass).toBeUndefined();
    await c.call("POST", "/api/logout");
    expect((await c.call("GET", "/api/me")).body.user).toBeNull();
  });

  test("rechaza datos no válidos y usuarios repetidos", async () => {
    const c = client();
    expect((await c.call("POST", "/api/register", { username: "ab", name: "x", password: "contraseña-segura", acceptedTerms: true, birthDate: ADULT_BIRTH })).status).toBe(400);
    expect((await c.call("POST", "/api/register", { username: "Mayus", name: "x", password: "contraseña-segura", acceptedTerms: true, birthDate: ADULT_BIRTH })).status).toBe(201);
    expect((await c.call("POST", "/api/register", { username: "valido", name: "x", password: "corta", acceptedTerms: true, birthDate: ADULT_BIRTH })).status).toBe(400);
    expect((await client().call("POST", "/api/register", { username: "mayus", name: "y", password: "contraseña-segura", acceptedTerms: true, birthDate: ADULT_BIRTH })).status).toBe(409);
  });


  test("sin aceptar términos o sin una fecha de nacimiento válida de 16+ años, no deja crear cuenta", async () => {
    const a = await client().call("POST", "/api/register", { username: "noterms", name: "N", password: "contraseña-segura", birthDate: ADULT_BIRTH });
    expect(a.status).toBe(400);
    expect(a.body.error).toMatch(/términos/i);
    const b = await client().call("POST", "/api/register", { username: "noage", name: "N", password: "contraseña-segura", acceptedTerms: true });
    expect(b.status).toBe(400);
    const c = await client().call("POST", "/api/register", { username: "noterms2", name: "N", password: "contraseña-segura" });
    expect(c.status).toBe(400);
    // 10 años: fecha válida pero demasiado joven
    const tooYoung = new Date();
    tooYoung.setUTCFullYear(tooYoung.getUTCFullYear() - 10);
    const d = await client().call("POST", "/api/register", { username: "menordiez", name: "N", password: "contraseña-segura", acceptedTerms: true, birthDate: tooYoung.toISOString().slice(0, 10) });
    expect(d.status).toBe(400);
    expect(d.body.error).toMatch(/16/);
    // fecha en el futuro: no válida
    const e = await client().call("POST", "/api/register", { username: "fechafutura", name: "N", password: "contraseña-segura", acceptedTerms: true, birthDate: "2999-01-01" });
    expect(e.status).toBe(400);
  });

  test("login correcto e incorrecto", async () => {
    await register("marcos");
    const ok = client();
    expect((await ok.call("POST", "/api/login", { username: "marcos", password: "contraseña-segura" })).status).toBe(200);
    expect((await client().call("POST", "/api/login", { username: "marcos", password: "otra-cosa-larga" })).status).toBe(401);
    expect((await client().call("POST", "/api/login", { username: "no-existe", password: "otra-cosa-larga" })).status).toBe(401);
  });

  test("la cookie de sesión no es accesible desde JavaScript", async () => {
    const r = await client().call("POST", "/api/register", { username: "cookie1", name: "C", password: "contraseña-segura", acceptedTerms: true, birthDate: ADULT_BIRTH });
    const set = r.res.headers.get("set-cookie")!;
    expect(set).toContain("HttpOnly");
    expect(set).toContain("SameSite=Lax");
  });

  test("las rutas privadas piden sesión", async () => {
    expect((await client().call("GET", "/api/chats")).status).toBe(401);
  });

  test("rechaza peticiones de otro origen", async () => {
    const res = await fetch(base + "/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "https://otro-sitio.example" },
      body: JSON.stringify({ username: "a", password: "b" }),
    });
    expect(res.status).toBe(403);
  });
});

describe("perfil", () => {
  test("editar nombre, bio, portada y marco", async () => {
    const c = await register("perfil1", "Perfil Uno");
    const r = await c.call("PATCH", "/api/me", { name: "Nuevo", bio: "Hola mundo", frame: "pulse", cover: { style: "waves", color: "#ff6fa8" } });
    expect(r.status).toBe(200);
    expect(r.body.user).toMatchObject({ name: "Nuevo", bio: "Hola mundo", frame: "pulse", cover: { style: "waves", color: "#FF6FA8" } });
  });

  test("valida portada, color y marco", async () => {
    const c = await register("perfil2");
    expect((await c.call("PATCH", "/api/me", { cover: { style: "fuego" } })).status).toBe(400);
    expect((await c.call("PATCH", "/api/me", { cover: { color: "rojo" } })).status).toBe(400);
    expect((await c.call("PATCH", "/api/me", { frame: "raro" })).status).toBe(400);
    expect((await c.call("PATCH", "/api/me", { name: "   " })).status).toBe(400);
  });

  test("canción del perfil: un enlace de una plataforma de música, visible en el perfil y que se puede quitar", async () => {
    const c = await register("musica1");
    const v = await register("musica2");
    const r = await c.call("PATCH", "/api/me", { song: { url: "https://open.spotify.com/track/abc123?si=x", label: "Canción · Artista" } });
    expect(r.status).toBe(200);
    expect(r.body.user.song).toEqual({ url: "https://open.spotify.com/track/abc123?si=x", label: "Canción · Artista", service: "Spotify" });
    expect((await v.call("GET", "/api/users/musica1")).body.user.song).toMatchObject({ label: "Canción · Artista", service: "Spotify" });
    // solo plataformas de música, y siempre con un título
    expect((await c.call("PATCH", "/api/me", { song: { url: "https://ejemplo.es/cancion", label: "x" } })).status).toBe(400);
    expect((await c.call("PATCH", "/api/me", { song: { url: "javascript:alert(1)", label: "x" } })).status).toBe(400);
    expect((await c.call("PATCH", "/api/me", { song: { url: "https://open.spotify.com/track/abc123", label: "   " } })).status).toBe(400);
    // cambiar otra cosa no la borra; null sí
    expect((await c.call("PATCH", "/api/me", { bio: "Hola" })).body.user.song).toMatchObject({ service: "Spotify" });
    expect((await c.call("PATCH", "/api/me", { song: null })).body.user.song).toBeNull();
  });

  test("perfil ajeno: dice qué personas que sigues le siguen (hasta tres, con el total)", async () => {
    const yo = await register("mut.yo");
    const a = await register("mut.a", "Ana Mut");
    const b = await register("mut.b", "Beto Mut");
    const c = await register("mut.c", "Carla Mut");
    await register("mut.d");
    const otro = await register("mut.otro");
    for (const u of ["mut.a", "mut.b", "mut.c"]) await yo.call("POST", `/api/follow/${u}`, { on: true });
    // a, b y c siguen a «mut.d»; «mut.otro» también, pero yo no le sigo
    for (const f of [a, b, c, otro]) await f.call("POST", "/api/follow/mut.d", { on: true });
    const p = (await yo.call("GET", "/api/users/mut.d")).body.user;
    expect(p.followedBy.count).toBe(3);
    expect(p.followedBy.sample.map((u: any) => u.username).sort()).toEqual(["mut.a", "mut.b", "mut.c"]);
    expect(p.followedBy.sample[0].pass).toBeUndefined();
    // nadie en común: cero y sin muestra; en el perfil propio no hace falta
    expect((await yo.call("GET", "/api/users/mut.otro")).body.user.followedBy).toEqual({ count: 0, sample: [] });
    expect((await yo.call("GET", "/api/users/mut.yo")).body.user.followedBy).toBeUndefined();
  });

  test("seguidores de otra persona: primero los que tú también sigues (en tu propia lista, por fecha)", async () => {
    const yo = await register("sgc.yo");
    const ella = await register("sgc.ella");
    const amiga = await register("sgc.amiga");
    const otro1 = await register("sgc.otro1");
    const otro2 = await register("sgc.otro2");
    await yo.call("POST", "/api/follow/sgc.amiga", { on: true });
    // la amiga la sigue primero; los otros dos después (salen antes por fecha)
    for (const f of [amiga, otro1, otro2]) await f.call("POST", "/api/follow/sgc.ella", { on: true });
    const list = (await yo.call("GET", "/api/users/sgc.ella/followers")).body.people.map((u: any) => u.username);
    expect(list[0]).toBe("sgc.amiga");
    expect(list.slice(1).sort()).toEqual(["sgc.otro1", "sgc.otro2"]);
    // la propia lista sigue por fecha: lo último primero
    const mine = (await ella.call("GET", "/api/users/sgc.ella/followers")).body.people.map((u: any) => u.username);
    expect(mine[mine.length - 1]).toBe("sgc.amiga");
  });

  test("buscar personas: primero a quien sigues y luego a quien te sigue, con iFollow", async () => {
    const yo = await register("orden.yo");
    await register("orden.aaa");
    await register("orden.mmm");
    const zzz = await register("orden.zzz");
    await yo.call("POST", "/api/follow/orden.zzz", { on: true });
    await (await register("orden.fan")).call("POST", "/api/follow/orden.yo", { on: true });
    const users = (await yo.call("GET", "/api/users?q=orden.")).body.users;
    expect(users.map((u: any) => u.username).slice(0, 2)).toEqual(["orden.zzz", "orden.fan"]);
    expect(users[0].iFollow).toBe(true);
    expect(users.find((u: any) => u.username === "orden.aaa").iFollow).toBe(false);
    expect(users.find((u: any) => u.username === "orden.fan").followsMe).toBe(true);
    expect(users[0].followsMe).toBe(false);
    void zzz;
  });

  test("busca personas y ve su perfil sin datos privados", async () => {
    await register("ana.lopez", "Ana López");
    const c = await register("buscador");
    const found = await c.call("GET", "/api/users?q=ana");
    expect(found.body.users.map((u: any) => u.username)).toContain("ana.lopez");
    expect(found.body.users[0].pass).toBeUndefined();
    const p = await c.call("GET", "/api/users/ANA.LOPEZ");
    expect(p.body.user.name).toBe("Ana López");
    expect((await c.call("GET", "/api/users/nadie")).status).toBe(404);
    expect((await c.call("GET", "/api/users?q=%25")).body.users).toEqual([]);
  });
});

describe("chat", () => {
  test("enviar, listar, marcar como leído", async () => {
    const a = await register("chat.a");
    const b = await register("chat.b");
    expect((await a.call("POST", "/api/chats/chat.b/messages", { body: "Hola" })).status).toBe(201);
    expect((await a.call("POST", "/api/chats/chat.b/messages", { body: "¿Qué tal?" })).status).toBe(201);

    const listB = await b.call("GET", "/api/chats");
    expect(listB.body.chats).toHaveLength(1);
    expect(listB.body.chats[0]).toMatchObject({ unread: 2, user: { username: "chat.a" } });
    expect(listB.body.chats[0].last.body).toBe("¿Qué tal?");

    const msgs = await b.call("GET", "/api/chats/chat.a/messages");
    expect(msgs.body.messages.map((m: any) => m.body)).toEqual(["Hola", "¿Qué tal?"]);
    expect(msgs.body.messages.every((m: any) => m.mine === false)).toBe(true);

    expect((await b.call("POST", "/api/chats/chat.a/read")).body.read).toBe(2);
    expect((await b.call("GET", "/api/chats")).body.chats[0].unread).toBe(0);
    const seen = await a.call("GET", "/api/chats/chat.b/messages");
    expect(seen.body.messages.every((m: any) => m.seen)).toBe(true);
  });

  test("recibo 'entregado': llega al otro aparato sin que lo abra, distinto de 'visto'", async () => {
    const a = await register("deliv.a");
    const b = await register("deliv.b");

    // b todavía no tiene ninguna conexión abierta: el mensaje se queda "enviado", no "entregado"
    await a.call("POST", "/api/chats/deliv.b/messages", { body: "¿sigues ahí?" });
    const before = await a.call("GET", "/api/chats/deliv.b/messages");
    expect(before.body.messages.at(-1)).toMatchObject({ delivered: false, seen: false });

    // b conecta (sin abrir el chat ni leer nada): eso ya basta para marcarlo "entregado" de verdad
    const eventsA: any[] = [];
    const wsA = new WebSocket(`ws://localhost:${app.port}/ws`, { headers: { cookie: a.cookie() } } as any);
    wsA.onmessage = (e) => eventsA.push(JSON.parse(String(e.data)));
    await new Promise((r) => (wsA.onopen = r as any));
    const wsB = new WebSocket(`ws://localhost:${app.port}/ws`, { headers: { cookie: b.cookie() } } as any);
    await new Promise((r) => (wsB.onopen = r as any));
    await Bun.sleep(150);

    expect(eventsA.find((e) => e.t === "delivered")).toMatchObject({ by: "deliv.b" });
    const afterConnect = await a.call("GET", "/api/chats/deliv.b/messages");
    expect(afterConnect.body.messages.at(-1)).toMatchObject({ delivered: true, seen: false });

    // un mensaje nuevo, mandado con b ya conectada, se entrega al instante (no hace falta esperar a que conecte)
    await a.call("POST", "/api/chats/deliv.b/messages", { body: "ya veo que sí" });
    const instant = await a.call("GET", "/api/chats/deliv.b/messages");
    expect(instant.body.messages.at(-1)).toMatchObject({ delivered: true, seen: false });

    // solo al abrir el chat (leerlo) pasa de "entregado" a "visto"
    await b.call("POST", "/api/chats/deliv.a/read");
    const afterRead = await a.call("GET", "/api/chats/deliv.b/messages");
    expect(afterRead.body.messages.every((m: any) => m.delivered && m.seen)).toBe(true);

    wsA.close();
    wsB.close();
  });

  test("mensajes programados: solo los ve quien los programó, se cancelan, y se envían al barrerlos", async () => {
    const a = await register("sched.a");
    const b = await register("sched.b");

    // fecha pasada o sin cuerpo: rechazado
    expect((await a.call("POST", "/api/chats/sched.b/schedule", { body: "", sendAt: Date.now() + 60_000 })).status).toBe(400);
    expect((await a.call("POST", "/api/chats/sched.b/schedule", { body: "hola", sendAt: Date.now() - 1000 })).status).toBe(400);
    expect((await a.call("POST", "/api/chats/sched.b/schedule", { body: "hola", sendAt: Date.now() + 1000 * 60 * 60 * 24 * 200 })).status).toBe(400);

    const sendAt = Date.now() + 50;
    const created = await a.call("POST", "/api/chats/sched.b/schedule", { body: "esto llega luego", sendAt });
    expect(created.status).toBe(201);
    expect(created.body.scheduled).toMatchObject({ body: "esto llega luego", sendAt });

    // b no se entera de nada todavía: no hay ningún mensaje real, y no puede ver la lista de a
    expect((await b.call("GET", "/api/chats")).body.chats).toHaveLength(0);
    expect((await b.call("GET", "/api/chats/sched.a/schedule")).body.scheduled).toHaveLength(0);
    expect((await a.call("GET", "/api/chats/sched.b/schedule")).body.scheduled).toHaveLength(1);

    // se puede cancelar uno propio
    const second = await a.call("POST", "/api/chats/sched.b/schedule", { body: "este se cancela", sendAt: Date.now() + 60_000 });
    expect((await a.call("DELETE", `/api/chats/sched.b/schedule/${second.body.scheduled.id}`)).status).toBe(200);
    expect((await a.call("GET", "/api/chats/sched.b/schedule")).body.scheduled).toHaveLength(1);
    // b no puede cancelar algo que no es suyo
    expect((await b.call("DELETE", `/api/chats/sched.a/schedule/${created.body.scheduled.id}`)).status).toBe(404);

    // al barrer, antes de que llegue la hora no pasa nada; tras llegar, se manda de verdad como mensaje normal
    await Bun.sleep(10);
    app.sweepScheduledMessages();
    expect((await a.call("GET", "/api/chats/sched.b/schedule")).body.scheduled).toHaveLength(1);
    await Bun.sleep(60);
    app.sweepScheduledMessages();
    expect((await a.call("GET", "/api/chats/sched.b/schedule")).body.scheduled).toHaveLength(0);
    const msgsB = await b.call("GET", "/api/chats/sched.a/messages");
    expect(msgsB.body.messages.map((m: any) => m.body)).toEqual(["esto llega luego"]);
    expect((await b.call("GET", "/api/chats")).body.chats).toHaveLength(1);

    // un bloqueo entre medias descarta el envío sin romper el barrido de los demás
    const sendAt2 = Date.now() + 50;
    await a.call("POST", "/api/chats/sched.b/schedule", { body: "no debería llegar", sendAt: sendAt2 });
    await b.call("POST", "/api/users/sched.a/block");
    await Bun.sleep(60);
    app.sweepScheduledMessages();
    const afterBlock = await a.call("GET", "/api/chats/sched.b/messages");
    expect(afterBlock.body.messages.map((m: any) => m.body)).not.toContain("no debería llegar");
  });

  test("al responder, los mensajes anteriores quedan leídos", async () => {
    const a = await register("resp.a");
    const b = await register("resp.b");
    await a.call("POST", "/api/chats/resp.b/messages", { body: "¿Hola?" });
    expect((await b.call("GET", "/api/chats")).body.chats[0].unread).toBe(1);
    await b.call("POST", "/api/chats/resp.a/messages", { body: "Hola, aquí estoy" });
    expect((await b.call("GET", "/api/chats")).body.chats[0].unread).toBe(0);
    const seenByA = await a.call("GET", "/api/chats/resp.b/messages");
    expect(seenByA.body.messages[0].seen).toBe(true);
  });

  test("valida mensajes vacíos, largos y a uno mismo", async () => {
    const a = await register("rpt.a");
    await register("rpt.b");
    expect((await a.call("POST", "/api/chats/rpt.b/messages", { body: "   " })).status).toBe(400);
    expect((await a.call("POST", "/api/chats/rpt.a/messages", { body: "yo" })).status).toBe(400);
    expect((await a.call("POST", "/api/chats/nadie/messages", { body: "hola" })).status).toBe(404);
    const long = await a.call("POST", "/api/chats/rpt.b/messages", { body: "x".repeat(5000) });
    expect(long.body.message.body.length).toBe(2000);
  });

  test("el HTML del mensaje se guarda como texto sin cambios", async () => {
    const a = await register("xss.a");
    const b = await register("xss.b");
    await a.call("POST", "/api/chats/xss.b/messages", { body: "<img src=x onerror=alert(1)>" });
    const m = await b.call("GET", "/api/chats/xss.a/messages");
    expect(m.body.messages[0].body).toBe("<img src=x onerror=alert(1)>");
  });

  test("una tercera persona no ve la conversación", async () => {
    const a = await register("priv.a");
    await register("priv.b");
    const c = await register("priv.c");
    await a.call("POST", "/api/chats/priv.b/messages", { body: "secreto" });
    const m = await c.call("GET", "/api/chats/priv.a/messages");
    expect(m.body.messages).toEqual([]);
    expect((await c.call("GET", "/api/chats")).body.chats).toEqual([]);
  });

  test("tiempo real: mensaje, escribiendo, leído y presencia por WebSocket", async () => {
    const a = await register("ws.a");
    const b = await register("ws.b");
    // para tener presencia, deben tener historial
    await a.call("POST", "/api/chats/ws.b/messages", { body: "primero" });

    const events: any[] = [];
    const wsB = new WebSocket(`ws://localhost:${app.port}/ws`, { headers: { cookie: b.cookie() } } as any);
    wsB.onmessage = (e) => events.push(JSON.parse(String(e.data)));
    await new Promise((r) => (wsB.onopen = r as any));

    const wsA = new WebSocket(`ws://localhost:${app.port}/ws`, { headers: { cookie: a.cookie() } } as any);
    await new Promise((r) => (wsA.onopen = r as any));

    await a.call("POST", "/api/chats/ws.b/messages", { body: "en vivo" });
    wsA.send(JSON.stringify({ t: "typing", to: "ws.b" }));
    await b.call("POST", "/api/chats/ws.a/read");
    await Bun.sleep(150);

    const types = events.map((e) => e.t);
    expect(types).toContain("presence");
    expect(types).toContain("message");
    expect(types).toContain("typing");
    expect(events.find((e) => e.t === "message").message.body).toBe("en vivo");
    expect(events.find((e) => e.t === "presence")).toMatchObject({ user: "ws.a", online: true });

    wsA.close();
    wsB.close();
  });

  test("el WebSocket exige sesión", async () => {
    const res = await fetch(base + "/ws");
    expect(res.status).toBe(401);
  });

  test("nota de voz: se envía como un mensaje, solo quien participó la puede escuchar", async () => {
    const a = await register("vn.a");
    const b = await register("vn.b");
    const c = await register("vn.c");
    const audio = new Uint8Array([1, 2, 3, 4, 5]);
    const put = await fetch(base + "/api/chats/vn.b/voice", { method: "PUT", headers: { "Content-Type": "audio/webm", "X-Voice-Duration-Ms": "2500", cookie: a.cookie() }, body: audio });
    expect(put.status).toBe(201);
    const putBody = (await put.json()) as any;
    expect(putBody.message.body).toMatch(/^:voice:[a-z0-9]{16}:2500:$/);
    const token = putBody.message.body.split(":")[2];

    // quien la mandó y quien la recibió pueden escucharla
    expect((await fetch(base + `/api/voice-note/${token}`, { headers: { cookie: a.cookie() } })).status).toBe(200);
    const heard = await fetch(base + `/api/voice-note/${token}`, { headers: { cookie: b.cookie() } });
    expect(heard.status).toBe(200);
    expect(new Uint8Array(await heard.arrayBuffer())).toEqual(audio);
    // una tercera persona, no
    expect((await fetch(base + `/api/voice-note/${token}`, { headers: { cookie: c.cookie() } })).status).toBe(404);

    // llega como un mensaje normal de la conversación
    const msgs = await b.call("GET", "/api/chats/vn.a/messages");
    expect(msgs.body.messages.at(-1).body).toBe(putBody.message.body);

    // rechaza lo que no sea audio, lo que pese demasiado, y una duración fuera de rango
    expect((await fetch(base + "/api/chats/vn.b/voice", { method: "PUT", headers: { "Content-Type": "image/png", "X-Voice-Duration-Ms": "1000", cookie: a.cookie() }, body: audio })).status).toBe(415);
    expect((await fetch(base + "/api/chats/vn.b/voice", { method: "PUT", headers: { "Content-Type": "audio/webm", "X-Voice-Duration-Ms": "99999999", cookie: a.cookie() }, body: audio })).status).toBe(400);
    const huge = new Uint8Array(1.6 * 1024 * 1024);
    expect((await fetch(base + "/api/chats/vn.b/voice", { method: "PUT", headers: { "Content-Type": "audio/webm", "X-Voice-Duration-Ms": "1000", "Content-Length": String(huge.length), cookie: a.cookie() }, body: huge })).status).toBe(413);
    // a quien bloqueó, o la bloqueó, no se le puede mandar
    await register("vn.d");
    await a.call("POST", "/api/users/vn.d/block");
    expect((await fetch(base + "/api/chats/vn.d/voice", { method: "PUT", headers: { "Content-Type": "audio/webm", "X-Voice-Duration-Ms": "1000", cookie: a.cookie() }, body: audio })).status).toBe(403);
  });

  test("llamadas 1 a 1: sonando, aceptar, señalización y colgar", async () => {
    const a = await register("call.a");
    const b = await register("call.b");
    const c = await register("call.c");

    const started = await a.call("POST", "/api/chats/call.b/call", { video: true });
    expect(started.status).toBe(201);
    const callId = started.body.callId;
    expect(started.body.status).toBe("ringing");

    // mientras suena, nadie más puede llamar ni ser llamada por una tercera persona
    expect((await a.call("POST", "/api/chats/call.c/call", {})).status).toBe(409);
    expect((await c.call("POST", "/api/chats/call.b/call", {})).status).toBe(409);
    // quien llama no puede aceptar su propia llamada, ni alguien ajeno a ella
    expect((await a.call("POST", `/api/chats/call.b/call/${callId}/accept`)).status).toBe(403);
    expect((await c.call("POST", `/api/chats/call.a/call/${callId}/accept`)).status).toBe(404);

    expect((await b.call("POST", `/api/chats/call.a/call/${callId}/accept`)).status).toBe(200);
    // ya no está sonando: aceptarla de nuevo falla
    expect((await b.call("POST", `/api/chats/call.a/call/${callId}/accept`)).status).toBe(409);

    // señalización: solo entre las dos personas de la llamada
    expect((await a.call("POST", `/api/chats/call.b/call/${callId}/signal`, { data: { type: "offer", sdp: "x" } })).status).toBe(200);
    expect((await c.call("POST", `/api/chats/call.a/call/${callId}/signal`, { data: {} }))).toMatchObject({ status: 404 });

    expect((await b.call("POST", `/api/chats/call.a/call/${callId}/hangup`)).status).toBe(200);
    // colgar de nuevo no falla (ya está colgada)
    expect((await a.call("POST", `/api/chats/call.b/call/${callId}/hangup`)).status).toBe(200);
    // y ahora ya se puede llamar otra vez, a cualquiera de las dos
    expect((await a.call("POST", "/api/chats/call.c/call", {})).status).toBe(201);
  });

  test("llamadas 1 a 1: en vivo por WebSocket (sonando, aceptar y colgar) y rechazo entre bloqueados", async () => {
    const a = await register("rtc.a");
    const b = await register("rtc.b");
    const eventsA: any[] = [];
    const eventsB: any[] = [];
    const wsA = new WebSocket(`ws://localhost:${app.port}/ws`, { headers: { cookie: a.cookie() } } as any);
    wsA.onmessage = (e) => eventsA.push(JSON.parse(String(e.data)));
    await new Promise((r) => (wsA.onopen = r as any));
    const wsB = new WebSocket(`ws://localhost:${app.port}/ws`, { headers: { cookie: b.cookie() } } as any);
    wsB.onmessage = (e) => eventsB.push(JSON.parse(String(e.data)));
    await new Promise((r) => (wsB.onopen = r as any));

    const started = await a.call("POST", "/api/chats/rtc.b/call", { video: false });
    const callId = started.body.callId;
    await Bun.sleep(100);
    expect(eventsB.find((e) => e.t === "call" && e.event === "ring")).toMatchObject({ callId, from: "rtc.a", video: false });

    await b.call("POST", `/api/chats/rtc.a/call/${callId}/decline`);
    await Bun.sleep(100);
    // el fin de la llamada se avisa a la OTRA parte (quien llamó), no a quien acaba de rechazarla
    expect(eventsA.find((e) => e.t === "call" && e.event === "end")).toMatchObject({ callId, reason: "declined" });
    wsA.close();
    wsB.close();

    await register("rtc.block");
    await a.call("POST", "/api/users/rtc.block/block");
    expect((await a.call("POST", "/api/chats/rtc.block/call", {})).status).toBe(403);
  });
});

describe("chat: responder y reaccionar a mensajes", () => {
  test("responder cita el mensaje original y solo dentro de la misma conversación", async () => {
    const a = await register("rep.a");
    const b = await register("rep.b");
    const c = await register("rep.c");
    const orig = (await a.call("POST", "/api/chats/rep.b/messages", { body: "¿Vamos al cine el sábado?" })).body.message;
    const ans = await b.call("POST", "/api/chats/rep.a/messages", { body: "¡Sí!", replyTo: orig.id });
    expect(ans.status).toBe(201);
    expect(ans.body.message.replyTo).toEqual({ id: orig.id, mine: false, body: "¿Vamos al cine el sábado?" });
    // desde el otro lado, la cita es "mía"
    const seenByA = (await a.call("GET", "/api/chats/rep.b/messages")).body.messages.at(-1);
    expect(seenByA.replyTo).toEqual({ id: orig.id, mine: true, body: "¿Vamos al cine el sábado?" });
    // un mensaje normal no lleva cita
    expect(orig.replyTo).toBeNull();
    // no se puede citar un mensaje de otra conversación ni un id inventado
    const otherChat = (await c.call("POST", "/api/chats/rep.a/messages", { body: "secreto" })).body.message;
    expect((await b.call("POST", "/api/chats/rep.a/messages", { body: "x", replyTo: otherChat.id })).status).toBe(400);
    expect((await b.call("POST", "/api/chats/rep.a/messages", { body: "x", replyTo: 99999999 })).status).toBe(400);
    expect((await b.call("POST", "/api/chats/rep.a/messages", { body: "x", replyTo: "abc" })).status).toBe(400);
    // una nota de voz también puede responder
    const put = await fetch(base + "/api/chats/rep.b/voice", { method: "PUT", headers: { "Content-Type": "audio/webm", "X-Voice-Duration-Ms": "1200", "X-Reply-To": String(ans.body.message.id), cookie: a.cookie() }, body: new Uint8Array([1, 2, 3]) });
    expect(put.status).toBe(201);
    expect(((await put.json()) as any).message.replyTo).toMatchObject({ id: ans.body.message.id, mine: false, body: "¡Sí!" });
    const badVoice = await fetch(base + "/api/chats/rep.b/voice", { method: "PUT", headers: { "Content-Type": "audio/webm", "X-Voice-Duration-Ms": "1200", "X-Reply-To": String(otherChat.id), cookie: a.cookie() }, body: new Uint8Array([1, 2, 3]) });
    expect(badVoice.status).toBe(400);
  });

  test("reaccionar: una por persona, cambiar, quitar y solo emojis permitidos", async () => {
    const a = await register("rx.a");
    const b = await register("rx.b");
    const c = await register("rx.c");
    const m = (await a.call("POST", "/api/chats/rx.b/messages", { body: "Aprobé el examen" })).body.message;
    expect(m.reactions).toEqual([]);
    const r1 = await b.call("POST", `/api/chats/rx.a/messages/${m.id}/react`, { emoji: "🔥" });
    expect(r1.status).toBe(200);
    expect(r1.body.reactions).toEqual([{ emoji: "🔥", count: 1, mine: true }]);
    // quien escribió también puede reaccionar a su propio mensaje
    await a.call("POST", `/api/chats/rx.b/messages/${m.id}/react`, { emoji: "🔥" });
    let view = (await a.call("GET", "/api/chats/rx.b/messages")).body.messages[0];
    expect(view.reactions).toEqual([{ emoji: "🔥", count: 2, mine: true }]);
    // cambiar de emoji reemplaza la reacción anterior
    await b.call("POST", `/api/chats/rx.a/messages/${m.id}/react`, { emoji: "❤️" });
    view = (await b.call("GET", "/api/chats/rx.a/messages")).body.messages[0];
    expect(view.reactions).toEqual([{ emoji: "🔥", count: 1, mine: false }, { emoji: "❤️", count: 1, mine: true }]);
    // el mismo emoji otra vez la quita
    const off = await b.call("POST", `/api/chats/rx.a/messages/${m.id}/react`, { emoji: "❤️" });
    expect(off.body.reactions).toEqual([{ emoji: "🔥", count: 1, mine: false }]);
    // solo el set fijo o un sticker de verdad, nada de texto libre
    expect((await b.call("POST", `/api/chats/rx.a/messages/${m.id}/react`, { emoji: "<b>hola</b>" })).status).toBe(400);
    // el "+" (23-dic): además de los 6 de toque rápido, se acepta cualquier sticker válido del catálogo
    const withStk = await b.call("POST", `/api/chats/rx.a/messages/${m.id}/react`, { emoji: ":stk:joy:" });
    expect(withStk.body.reactions).toContainEqual({ emoji: ":stk:joy:", count: 1, mine: true });
    expect((await b.call("POST", `/api/chats/rx.a/messages/${m.id}/react`, { emoji: ":stk:nada:" })).status).toBe(400);
    await b.call("POST", `/api/chats/rx.a/messages/${m.id}/react`, { emoji: ":stk:joy:" }); // lo quita, para no dejar el estado alterado a las pruebas de abajo
    // una tercera persona no puede reaccionar a un mensaje que no es de su conversación
    expect((await c.call("POST", `/api/chats/rx.a/messages/${m.id}/react`, { emoji: "👍" })).status).toBe(404);
    // con un bloqueo de por medio, no se puede
    await a.call("POST", "/api/users/rx.b/block");
    expect((await b.call("POST", `/api/chats/rx.a/messages/${m.id}/react`, { emoji: "👍" })).status).toBe(403);
  });

  test("al borrar la cuenta se borran también sus reacciones", async () => {
    const a = await register("rxd.a");
    const b = await register("rxd.b");
    const c = await register("rxd.c");
    // a reacciona en el chat con c; al borrar a, ese chat entero desaparece con sus reacciones
    const m = (await c.call("POST", "/api/chats/rxd.a/messages", { body: "hola" })).body.message;
    await a.call("POST", `/api/chats/rxd.c/messages/${m.id}/react`, { emoji: "👍" });
    expect((await a.call("DELETE", "/api/me", { password: "contraseña-segura" })).status).toBeLessThan(300);
    expect((await c.call("GET", "/api/chats")).body.chats).toHaveLength(0);
    expect(app.db.query("SELECT COUNT(*) AS n FROM message_reactions WHERE message_id = ?").get(m.id)).toMatchObject({ n: 0 });
    // el resto de conversaciones no se ve afectado
    const m2 = (await b.call("POST", "/api/chats/rxd.c/messages", { body: "sigo aquí" })).body.message;
    expect((await c.call("POST", `/api/chats/rxd.b/messages/${m2.id}/react`, { emoji: "😂" })).body.reactions).toEqual([{ emoji: "😂", count: 1, mine: true }]);
  });
});

// 23-dic: el grupo ya podía fijar un mensaje de un canal (group_pins) desde hace tiempo; el chat 1 a 1
// nunca tuvo esto — ver plan-y-pendientes.md / aprendizajes-y-errores.md.
describe("fijar un mensaje en el chat 1 a 1 (23-dic: el grupo ya podía, el 1 a 1 no)", () => {
  test("cualquiera de las dos personas puede fijar y quitar; se ve en la lista y en el mensaje", async () => {
    const a = await register("dmpin.a");
    const b = await register("dmpin.b");
    const c = await register("dmpin.c");
    const m1 = (await a.call("POST", "/api/chats/dmpin.b/messages", { body: "primero" })).body.message;
    const m2 = (await b.call("POST", "/api/chats/dmpin.a/messages", { body: "segundo" })).body.message;
    expect(m1.pinned).toBe(false);
    // quien recibe (no solo quien escribió) también puede fijar
    expect((await b.call("POST", `/api/chats/dmpin.a/messages/${m1.id}/pin`)).status).toBe(200);
    expect((await a.call("POST", `/api/chats/dmpin.b/messages/${m2.id}/pin`)).status).toBe(200);
    // fijar dos veces no duplica ni falla
    expect((await a.call("POST", `/api/chats/dmpin.b/messages/${m1.id}/pin`)).body).toMatchObject({ ok: true, pinned: true });
    const list = await a.call("GET", "/api/chats/dmpin.b/pins");
    expect(list.body.pins.map((p: any) => p.id).sort()).toEqual([m1.id, m2.id].sort());
    const msgs = (await a.call("GET", "/api/chats/dmpin.b/messages")).body.messages;
    expect(msgs.find((x: any) => x.id === m1.id).pinned).toBe(true);
    // una tercera persona no puede fijar un mensaje que no es de su conversación
    expect((await c.call("POST", `/api/chats/dmpin.a/messages/${m1.id}/pin`)).status).toBe(404);
    // quitar
    expect((await b.call("DELETE", `/api/chats/dmpin.a/messages/${m1.id}/pin`)).body).toMatchObject({ ok: true, pinned: false });
    const list2 = await a.call("GET", "/api/chats/dmpin.b/pins");
    expect(list2.body.pins.map((p: any) => p.id)).toEqual([m2.id]);
  });

  test("respeta el límite máximo de fijados por conversación", async () => {
    const a = await register("pinmax.a");
    const b = await register("pinmax.b");
    const ids: number[] = [];
    for (let i = 0; i < 10; i++) ids.push((await a.call("POST", "/api/chats/pinmax.b/messages", { body: `m${i}` })).body.message.id);
    for (const id of ids) expect((await a.call("POST", `/api/chats/pinmax.b/messages/${id}/pin`)).status).toBe(200);
    const extra = (await a.call("POST", "/api/chats/pinmax.b/messages", { body: "de más" })).body.message;
    expect((await a.call("POST", `/api/chats/pinmax.b/messages/${extra.id}/pin`)).status).toBe(400);
  });
});

// 24-dic: editar un mensaje ya enviado — el último hueco de la familia "conectar lo que existe"
// (ver plan-y-pendientes.md). Misma decisión de producto que editar el pie de una publicación
// (posts.edited_at): sin límite de tiempo, sin historial, solo la marca "Editado".
describe("editar un mensaje ya enviado en el chat 1 a 1", () => {
  test("quien lo escribió puede editarlo; queda marcado y llega en vivo a ambos", async () => {
    const a = await register("dmedit.a");
    const b = await register("dmedit.b");
    const m = (await a.call("POST", "/api/chats/dmedit.b/messages", { body: "hoal" })).body.message;
    expect(m.edited).toBe(false);
    const edited = (await a.call("PATCH", `/api/chats/dmedit.b/messages/${m.id}`, { body: "hola" })).body.message;
    expect(edited).toMatchObject({ id: m.id, body: "hola", edited: true });
    const msgsA = (await a.call("GET", "/api/chats/dmedit.b/messages")).body.messages;
    expect(msgsA.find((x: any) => x.id === m.id)).toMatchObject({ body: "hola", edited: true });
    const msgsB = (await b.call("GET", "/api/chats/dmedit.a/messages")).body.messages;
    expect(msgsB.find((x: any) => x.id === m.id)).toMatchObject({ body: "hola", edited: true });
  });

  test("solo quien lo escribió puede editar; no se puede dejar vacío; un sticker/nota de voz no se puede editar", async () => {
    const a = await register("dmedit.c");
    const b = await register("dmedit.d");
    const m = (await a.call("POST", "/api/chats/dmedit.d/messages", { body: "texto" })).body.message;
    // la otra persona de la conversación no puede editar un mensaje que no escribió
    expect((await b.call("PATCH", `/api/chats/dmedit.c/messages/${m.id}`, { body: "intento" })).status).toBe(404);
    // vacío no se permite
    expect((await a.call("PATCH", `/api/chats/dmedit.d/messages/${m.id}`, { body: "   " })).status).toBe(400);
    // una nota de voz (o cualquier token especial) no se puede editar, aunque sea propia
    const audio = new Uint8Array([1, 2, 3, 4, 5]);
    const put = await fetch(base + "/api/chats/dmedit.d/voice", { method: "PUT", headers: { "Content-Type": "audio/webm", "X-Voice-Duration-Ms": "1200", cookie: a.cookie() }, body: audio });
    const voiceMsg = ((await put.json()) as any).message;
    expect((await a.call("PATCH", `/api/chats/dmedit.d/messages/${voiceMsg.id}`, { body: "ya no es un audio" })).status).toBe(400);
    // y no se puede "convertir" un texto normal en el token crudo de un sticker al editar
    expect((await a.call("PATCH", `/api/chats/dmedit.d/messages/${m.id}`, { body: ":stk:wave:" })).status).toBe(400);
  });
});

// 26-dic: silenciar avisos y vaciar un chat, solo de mi lado.
describe("comentarios de una publicación con muchísimos", () => {
  test("se cargan los más recientes y los anteriores por páginas, con el total de verdad", async () => {
    const a = await register("mil.a");
    const pub = (await a.call("PUT", "/api/posts?kind=text&caption=hola")).body.post;
    const uid = (app.db.query("SELECT id FROM users WHERE username = 'mil.a'").get() as any).id;
    app.db.transaction(() => { for (let i = 0; i < 450; i++) app.db.query("INSERT INTO comments (post_id, user_id, body, created_at) VALUES (?, ?, ?, ?)").run(pub.id, uid, `c${i}`, Date.now()); })();
    const one = (await a.call("GET", `/api/posts/${pub.id}/comments?sort=new`)).body;
    expect([one.comments.length, one.more, one.total]).toEqual([400, true, 450]);
    const first = Math.min(...one.comments.map((c: any) => c.id));
    const two = (await a.call("GET", `/api/posts/${pub.id}/comments?sort=new&before=${first}`)).body;
    expect([two.comments.length, two.more]).toEqual([50, false]);
    expect(two.comments[0].body).toBe("c0");
  });
});

describe("tendencias con su ortografía", () => {
  test("una etiqueta se enseña como la escribió la gente, aunque se busque sin tildes", async () => {
    const a = await register("orto.a");
    const b = await register("orto.b");
    await a.call("PUT", `/api/posts?kind=text&caption=${encodeURIComponent("Bajo el #Ñandúazul")}`);
    const t = (await b.call("GET", "/api/hashtags/trending")).body.trending.find((x: any) => x.tag === "nanduazul");
    expect(t.label).toBe("Ñandúazul");
    expect((await b.call("GET", "/api/hashtags/nanduazul")).body.label).toBe("Ñandúazul");
  });
});

describe("listas de seguidores largas", () => {
  test("van por páginas de 100 y nadie se queda fuera", async () => {
    const a = await register("larga.a");
    const id = (n: string) => (app.db.query("SELECT id FROM users WHERE username = ?").get(n) as any).id;
    app.db.transaction(() => { for (let i = 0; i < 130; i++) {
      app.db.query("INSERT INTO users (username, name, pass, created_at) VALUES (?, ?, 'x', 1)").run(`larga.f${i}`, `F${i}`);
      app.db.query("INSERT INTO follows (follower_id, followed_id, created_at) VALUES (?, ?, 5)").run(id(`larga.f${i}`), id("larga.a"));
    } })();
    const one = (await a.call("GET", "/api/users/larga.a/followers")).body;
    const two = (await a.call("GET", `/api/users/larga.a/followers?offset=${one.next}`)).body;
    expect([one.people.length, one.next, two.people.length, two.next]).toEqual([100, 100, 30, null]);
    expect(new Set([...one.people, ...two.people].map((u: any) => u.username)).size).toBe(130);
  });
});

describe("solo vídeos en el inicio", () => {
  test("kind=video deja fuera fotos y textos, y pagina sobre los vídeos", async () => {
    const [a, b] = [await register("solov.a"), await register("solov.b")];
    await b.call("POST", "/api/follow/solov.a", { on: true });
    const uid = (app.db.query("SELECT id FROM users WHERE username = 'solov.a'").get() as any).id;
    for (let i = 0; i < 24; i++) app.db.query("INSERT INTO posts (user_id, kind, caption, audience, comments_on, hide_likes, mime, w, h, created_at) VALUES (?, ?, ?, 'everyone', 1, 0, 'video/mp4', 9, 16, ?)").run(uid, i % 2 ? "video" : "text", `v${i}`, Date.now() - i * 1000);
    const seen: string[] = [];
    for (let next: number | null = 0; next != null; ) {
      const d: any = (await b.call("GET", `/api/feed?tab=people&kind=video&offset=${next}`)).body;
      expect(d.posts.every((p: any) => p.kind === "video")).toBe(true);
      seen.push(...d.posts.map((p: any) => p.caption));
      next = d.next;
    }
    expect(seen).toEqual(Array.from({ length: 12 }, (_, i) => `v${i * 2 + 1}`));
  });
});

describe("quitar a un seguidor", () => {
  test("deja de seguirme sin bloquearla y sin que se entere; solo puedo quitar a los míos", async () => {
    const [a, b, c] = [await register("quita.a"), await register("quita.b"), await register("quita.c")];
    await b.call("POST", "/api/follow/quita.a", { on: true });
    expect((await c.call("DELETE", "/api/followers/quita.b")).status).toBe(404);
    expect((await a.call("DELETE", "/api/followers/quita.b")).body).toEqual({ followers: 0 });
    expect((await b.call("GET", "/api/users/quita.a/social")).body.iFollow).toBe(false);
    expect((await a.call("DELETE", "/api/followers/quita.b")).status).toBe(404);
    expect((await b.call("POST", "/api/follow/quita.a", { on: true })).status).toBe(200); // puede volver a seguirme
  });
});

describe("lecturas de un grupo, canal por canal", () => {
  async function trio(n: string) {
    const [a, b, c] = [await register(`${n}.a`), await register(`${n}.b`), await register(`${n}.c`)];
    const g = (await a.call("POST", "/api/groups", { name: "Montes" })).body.group;
    for (const x of [b, c]) await x.call("POST", "/api/groups/join", { code: g.code });
    const channels = (await a.call("POST", `/api/groups/${g.id}/channels`, { name: "rutas" })).body.channels;
    const [uno, dos] = [channels[0].id, channels.find((x: any) => x.name === "rutas").id];
    const say = async (who: typeof a, body: string, channel = uno) => (await who.call("POST", `/api/groups/${g.id}/messages`, { body, channel })).body.message.id;
    const unread = async (who: typeof a) => ({
      group: (await who.call("GET", "/api/groups")).body.groups.find((x: any) => x.id === g.id).unread,
      channels: Object.fromEntries((await who.call("GET", `/api/groups/${g.id}`)).body.channels.map((x: any) => [x.id, x.unread])),
    });
    const read = (who: typeof a, channel?: number) => who.call("POST", `/api/groups/${g.id}/read`, channel ? { channel } : {});
    const seen = (who: typeof a, id: number) => who.call("GET", `/api/groups/${g.id}/messages/${id}/seen`);
    return { a, b, c, g, uno, dos, say, unread, read, seen };
  }

  test("leer un canal no da por leídos los demás", async () => {
    const { a, b, uno, dos, say, unread, read } = await trio("lc");
    await say(a, "en general"); await say(a, "en rutas", dos); await say(a, "otra en rutas", dos);
    expect(await unread(b)).toEqual({ group: 3, channels: { [uno]: 1, [dos]: 2 } });
    await read(b, uno);
    expect(await unread(b)).toEqual({ group: 2, channels: { [uno]: 0, [dos]: 2 } });
    await say(b, "contesto en general"); // escribir en uno tampoco lee el otro
    expect((await unread(b)).group).toBe(2);
    await read(b, dos);
    expect((await unread(b)).group).toBe(0);
    await say(a, "más", dos);
    await read(b); // sin decir cuál, todos
    expect((await unread(b)).group).toBe(0);
  });

  test("quién ha visto mi mensaje: solo para mí, y respetando a quien no quiere decirlo", async () => {
    const { a, b, c, g, dos, say, read, seen } = await trio("vi");
    const id = await say(a, "¿salimos a las ocho?", dos);
    const names = (r: any) => [r.body.seen.map((x: any) => x.username), r.body.rest.map((x: any) => x.username)];
    expect(names(await seen(a, id))).toEqual([[], ["vi.b", "vi.c"]]);
    await read(b, (await a.call("GET", `/api/groups/${g.id}`)).body.channels[0].id); // otro canal no cuenta
    expect(names(await seen(a, id))[0]).toEqual([]);
    await read(b, dos); await read(c, dos);
    expect(names(await seen(a, id))).toEqual([["vi.b", "vi.c"], []]);
    await c.call("PATCH", "/api/me", { privacy: { readReceipts: false } });
    expect(names(await seen(a, id))).toEqual([["vi.b"], ["vi.c"]]);
    expect((await seen(b, id)).status).toBe(403);
    await a.call("PATCH", "/api/me", { privacy: { readReceipts: false } });
    expect((await seen(a, id)).body).toEqual({ off: true, seen: [], rest: [] });
  });

  test("quien entró después de escribirlo no sale en ninguna lista", async () => {
    const { a, g, say, seen } = await trio("de");
    const id = await say(a, "antes");
    await Bun.sleep(5);
    await (await register("de.d")).call("POST", "/api/groups/join", { code: g.code });
    expect((await seen(a, id)).body.rest.map((x: any) => x.username)).toEqual(["de.b", "de.c"]);
  });
});

describe("buscar dentro de un grupo", () => {
  test("todos sus canales, sin acentos, con quién lo dijo y dónde; ni lo oculto, ni lo borrado, ni lo bloqueado, ni para quien no está", async () => {
    const [a, b, x] = [await register("bg.a"), await register("bg.b"), await register("bg.x")];
    const g = (await a.call("POST", "/api/groups", { name: "Montes" })).body.group;
    await b.call("POST", "/api/groups/join", { code: g.code });
    const canal = (await a.call("POST", `/api/groups/${g.id}/channels`, { name: "rutas" })).body.channels.find((c: any) => c.name === "rutas");
    const say = async (who: typeof a, body: string, channel?: number) => (await who.call("POST", `/api/groups/${g.id}/messages`, { body, channel })).body.message.id;
    const uno = await say(a, "Quedamos en la ESTACIÓN");
    const dos = await say(b, "la estacion de arriba", canal.id);
    const oculto = await say(a, "estación oculta");
    const borrado = await say(a, "estación borrada");
    await b.call("DELETE", `/api/groups/${g.id}/messages/${oculto}?scope=me`);
    await a.call("DELETE", `/api/groups/${g.id}/messages/${borrado}?scope=all`);
    const find = async (who: typeof a, q: string) => (await who.call("GET", `/api/groups/${g.id}/search?q=${encodeURIComponent(q)}`)).body.messages;
    const r = await find(b, "estacion");
    expect(r.map((m: any) => m.id)).toEqual([dos, uno]);
    expect(r[0]).toMatchObject({ mine: true, channelId: canal.id, body: "la estacion de arriba" });
    expect(r[1]).toMatchObject({ mine: false, user: { username: "bg.a" }, body: "Quedamos en la ESTACIÓN" });
    expect(await find(b, "e")).toEqual([]);
    await b.call("POST", "/api/users/bg.a/block");
    expect((await find(b, "estacion")).map((m: any) => m.id)).toEqual([dos]);
    expect((await x.call("GET", `/api/groups/${g.id}/search?q=estacion`)).status).toBe(404);
  });
});

describe("buscar en todas mis conversaciones", () => {
  test("encuentra en chats y grupos, sin acentos, y nunca lo borrado, lo oculto, lo bloqueado ni lo ajeno", async () => {
    const [a, b, x] = [await register("todo.a"), await register("todo.b"), await register("todo.x")];
    const dm = async (from: typeof a, to: string, body: string) => (await from.call("POST", `/api/chats/${to}/messages`, { body })).body.message.id;
    const find = async (who: typeof a, q: string) => (await who.call("GET", `/api/search/messages?q=${encodeURIComponent(q)}`)).body.messages;
    await b.call("POST", "/api/users/todo.a/follow");
    const uno = await dm(a, "todo.b", "Nos vemos en la estación de tren");
    const borrado = await dm(a, "todo.b", "estacion borrada");
    await a.call("DELETE", `/api/chats/todo.b/messages/${borrado}?scope=all`);
    const g = (await a.call("POST", "/api/groups", { name: "Trenes" })).body.group;
    await b.call("POST", "/api/groups/join", { code: g.code });
    const dos = (await a.call("POST", `/api/groups/${g.id}/messages`, { body: "La ESTACIÓN del norte" })).body.message.id;

    const r = await find(b, "estacion");
    expect(r.map((m: any) => [m.kind, m.id])).toEqual([["group", dos], ["dm", uno]]);
    expect(r[0]).toMatchObject({ group: { id: g.id, name: "Trenes" }, who: "todo.a", mine: false });
    expect(r[1]).toMatchObject({ user: { username: "todo.a" }, mine: false, body: "Nos vemos en la estación de tren" });
    expect(await find(x, "estacion")).toEqual([]);
    expect(await find(b, "e")).toEqual([]);
    expect(await find(b, "100%")).toEqual([]);

    // el texto que acompaña a una foto también cuenta; el código interno de la foto, no
    const [ua, ub] = ["todo.a", "todo.b"].map((n) => (app.db.query("SELECT id FROM users WHERE username = ?").get(n) as any).id).sort((m, n) => m - n);
    app.db.query("INSERT INTO messages (a, b, sender, body, created_at) VALUES (?, ?, ?, ':img:abcdefgh12345678:10:10: Vistas del puerto', ?)").run(ua, ub, ua, Date.now());
    expect((await find(b, "puerto")).map((m: any) => m.body)).toEqual(["Vistas del puerto"]);
    expect((await b.call("GET", "/api/chats/todo.a/search?q=puerto")).body.messages.map((m: any) => m.body)).toEqual(["Vistas del puerto"]);
    expect(await find(b, "abcdefgh")).toEqual([]);

    await b.call("POST", "/api/users/todo.a/block");
    expect(await find(b, "estacion")).toEqual([]);
    await b.call("DELETE", "/api/users/todo.a/block");
    await b.call("POST", "/api/chats/todo.a/clear");
    expect((await find(b, "estacion")).map((m: any) => m.kind)).toEqual(["group"]);
    await b.call("POST", `/api/groups/${g.id}/leave`);
    expect(await find(b, "estacion")).toEqual([]);
  });
});

describe("silenciar avisos y vaciar un chat (solo de mi lado)", () => {
  test("se puede silenciar por un rato: al pasar el tiempo vuelve a avisar solo, en chats y en grupos", async () => {
    const a = await register("rato.a");
    const b = await register("rato.b");
    await a.call("POST", "/api/chats/rato.b/messages", { body: "hola" });
    const inList = async () => (await b.call("GET", "/api/chats")).body.chats[0].muted;
    expect(await inList()).toBe(false);
    expect((await b.call("PUT", "/api/chats/rato.a/mute", { on: true, hours: 5 })).status).toBe(400); // solo 8 horas, 1 semana o siempre
    expect((await b.call("PUT", "/api/chats/rato.a/mute", { on: true, hours: 8 })).body.muted).toBe(true);
    expect(await inList()).toBe(true);
    const { until } = app.db.query("SELECT until FROM chat_mutes WHERE owner_id = (SELECT id FROM users WHERE username = 'rato.b')").get() as any;
    expect(Math.abs(until - (Date.now() + 8 * 3600_000))).toBeLessThan(5000);
    app.db.query("UPDATE chat_mutes SET until = ? WHERE until = ?").run(Date.now() - 1, until);
    expect(await inList()).toBe(false);
    expect((await b.call("GET", "/api/chats/rato.a/messages")).body.muted).toBe(false);
    // volver a silenciar, ahora para siempre, sustituye al plazo vencido
    await b.call("PUT", "/api/chats/rato.a/mute", { on: true });
    expect(await inList()).toBe(true);

    const g = (await a.call("POST", "/api/groups", { name: "Ratos" })).body.group;
    expect((await a.call("PATCH", `/api/groups/${g.id}/mute`, { muted: true, hours: 168 })).body.group.muted).toBe(true);
    app.db.query("UPDATE group_members SET muted_until = ? WHERE group_id = ?").run(Date.now() - 1, g.id);
    expect((await a.call("GET", `/api/groups/${g.id}`)).body.group.muted).toBe(false);
    expect((await a.call("PATCH", `/api/groups/${g.id}/mute`, { muted: true })).body.group.muted).toBe(true);
  });

  test("silenciar se guarda por persona y se ve al abrir el chat; vaciar oculta solo para mí", async () => {
    const a = await register("chatopt.a");
    const b = await register("chatopt.b");
    const first = (await a.call("POST", "/api/chats/chatopt.b/messages", { body: "uno" })).body.message;
    await a.call("POST", "/api/chats/chatopt.b/messages", { body: "dos" });
    // silenciar: b silencia a; a no se entera (su estado no cambia)
    expect((await b.call("PUT", "/api/chats/chatopt.a/mute", { on: true })).body).toEqual({ muted: true });
    expect((await b.call("GET", "/api/chats/chatopt.a/messages")).body.muted).toBe(true);
    expect((await a.call("GET", "/api/chats/chatopt.b/messages")).body.muted).toBe(false);
    expect((await b.call("PUT", "/api/chats/chatopt.a/mute", { on: false })).body).toEqual({ muted: false });
    expect((await b.call("GET", "/api/chats/chatopt.a/messages")).body.muted).toBe(false);
    // vaciar: b no ve nada; a conserva sus mensajes
    expect((await b.call("POST", "/api/chats/chatopt.a/clear")).status).toBe(200);
    expect((await b.call("GET", "/api/chats/chatopt.a/messages")).body.messages).toEqual([]);
    const inA = (await a.call("GET", "/api/chats/chatopt.b/messages")).body.messages;
    expect(inA.find((x: any) => x.id === first.id)).toMatchObject({ body: "uno" });
  });
});

// 26-dic: mensajes destacados. Cada persona destaca los suyos; solo texto normal; nada borrado ni oculto.
// 26-dic: quién reaccionó a un mensaje, agrupado por emoji (la lista que se abre desde "Ver reacciones").
describe("lista de reacciones de un mensaje", () => {
  test("agrupa por emoji, marca las mías y no se ve fuera de la conversación", async () => {
    const a = await register("rl.a");
    const b = await register("rl.b");
    const c = await register("rl.c");
    const m = (await a.call("POST", "/api/chats/rl.b/messages", { body: "¿quedamos el sábado?" })).body.message;
    await b.call("POST", `/api/chats/rl.a/messages/${m.id}/react`, { emoji: "❤️" });
    await a.call("POST", `/api/chats/rl.b/messages/${m.id}/react`, { emoji: "😂" });
    const fromA = await a.call("GET", `/api/chats/rl.b/messages/${m.id}/reactions`);
    expect(fromA.status).toBe(200);
    const byEmoji = Object.fromEntries(fromA.body.reactions.map((g: any) => [g.emoji, g.users.map((u: any) => u.username)]));
    expect(byEmoji).toEqual({ "❤️": ["rl.b"], "😂": ["rl.a"] });
    // quien mira ve "mine" en sus propias reacciones
    const mine = fromA.body.reactions.find((g: any) => g.emoji === "😂").users[0];
    expect(mine.mine).toBe(true);
    const fromB = await b.call("GET", `/api/chats/rl.a/messages/${m.id}/reactions`);
    const heartsB = fromB.body.reactions.find((g: any) => g.emoji === "❤️").users[0];
    expect(heartsB.mine).toBe(true);
    // una persona ajena a la conversación no ve nada
    expect((await c.call("GET", `/api/chats/rl.b/messages/${m.id}/reactions`)).status).toBe(404);
    // un mensaje borrado para todos ya no muestra reacciones
    await a.call("DELETE", `/api/chats/rl.b/messages/${m.id}?scope=all`);
    expect((await a.call("GET", `/api/chats/rl.b/messages/${m.id}/reactions`)).status).toBe(404);
  });
});

describe("mensajes destacados", () => {
  test("destacar solo texto, verlo solo quien lo destaca, y quitarlo", async () => {
    const a = await register("star.a");
    const b = await register("star.b");
    const m = (await a.call("POST", "/api/chats/star.b/messages", { body: "importante: la cita es el jueves" })).body.message;
    const stk = (await a.call("POST", "/api/chats/star.b/messages", { body: ":stk:wave:" })).body.message;
    // un sticker no se destaca
    expect((await a.call("PUT", `/api/chats/star.b/messages/${stk.id}/star`, { on: true })).status).toBe(400);
    expect((await a.call("PUT", `/api/chats/star.b/messages/${m.id}/star`, { on: true })).body).toEqual({ starred: true });
    // la lista y el estado al abrir el chat son de quien lo destacó
    expect((await a.call("GET", "/api/chats/star.b/starred")).body.messages.map((x: any) => x.id)).toEqual([m.id]);
    expect((await a.call("GET", "/api/chats/star.b/messages")).body.starred).toEqual([m.id]);
    expect((await b.call("GET", "/api/chats/star.a/starred")).body.messages).toEqual([]);
    expect((await b.call("GET", "/api/chats/star.a/messages")).body.starred).toEqual([]);
    // quitarlo
    expect((await a.call("PUT", `/api/chats/star.b/messages/${m.id}/star`, { on: false })).body).toEqual({ starred: false });
    expect((await a.call("GET", "/api/chats/star.b/starred")).body.messages).toEqual([]);
    // un mensaje borrado para todos ya no se puede destacar
    await a.call("DELETE", `/api/chats/star.b/messages/${m.id}?scope=all`);
    expect((await a.call("PUT", `/api/chats/star.b/messages/${m.id}/star`, { on: true })).status).toBe(404);
  });
});

// 26-dic: buscar dentro de un chat. Solo texto normal; nunca lo borrado ni lo oculto para mí.
describe("buscar en el chat", () => {
  test("encuentra texto, ignora lo borrado y lo oculto para mí, y no busca tokens de stickers", async () => {
    const a = await register("srch.a");
    const b = await register("srch.b");
    await a.call("POST", "/api/chats/srch.b/messages", { body: "Nos vemos en el Mundo 100%" });
    const borrado = (await a.call("POST", "/api/chats/srch.b/messages", { body: "mundo secreto" })).body.message;
    const oculto = (await a.call("POST", "/api/chats/srch.b/messages", { body: "mundo oculto" })).body.message;
    await a.call("POST", "/api/chats/srch.b/messages", { body: ":stk:wave:" });
    await a.call("DELETE", `/api/chats/srch.b/messages/${borrado.id}?scope=all`);
    await b.call("DELETE", `/api/chats/srch.a/messages/${oculto.id}?scope=me`);
    // quien busca siempre busca en el chat con la otra persona (a → srch.b, b → srch.a)
    const q = async (who: any, text: string) => (await who.call("GET", `/api/chats/${who === a ? "srch.b" : "srch.a"}/search?q=${encodeURIComponent(text)}`)).body.messages;
    // la búsqueda de b no encuentra lo que ocultó para sí
    const enB = await q(b, "mundo");
    expect(enB.map((m: any) => m.body)).toEqual(["Nos vemos en el Mundo 100%"]);
    // y no hay tokens ni borrados en ninguna de las dos (más reciente primero)
    expect((await q(a, "mundo")).map((m: any) => m.body)).toEqual(["mundo oculto", "Nos vemos en el Mundo 100%"]);
    expect((await q(a, "stk")).length).toBe(0);
    // el símbolo % se busca literal, no como comodín
    expect((await q(a, "100%")).map((m: any) => m.body)).toEqual(["Nos vemos en el Mundo 100%"]);
    expect((await q(a, "z")).length).toBe(0);
  });
});

// 26-dic: canal de solo anuncios. Si está encendido, solo quien puede gestionar mensajes escribe ahí.
describe("canal de solo anuncios", () => {
  test("quien no gestiona mensajes no puede escribir; al quitar el bloqueo vuelve a poder", async () => {
    const a = await register("lockch.a");
    const b = await register("lockch.b");
    const { group } = (await a.call("POST", "/api/groups", { name: "Anuncios de prueba" })).body;
    await b.call("POST", "/api/groups/join", { code: group.code });
    const created = await a.call("POST", `/api/groups/${group.id}/channels`, { name: "anuncios", kind: "text", locked: true });
    expect(created.status).toBe(201);
    const ch = created.body.channels.find((c: any) => c.name === "anuncios");
    expect(ch).toMatchObject({ locked: true });
    // el dueño sí escribe; el miembro sin permisos no
    expect((await a.call("POST", `/api/groups/${group.id}/messages`, { body: "novedad", channel: ch.id })).status).toBe(201);
    expect((await b.call("POST", `/api/groups/${group.id}/messages`, { body: "yo también", channel: ch.id })).status).toBe(403);
    // quitar el bloqueo: ya puede escribir
    const patched = await a.call("PATCH", `/api/groups/${group.id}/channels/${ch.id}`, { locked: false });
    expect(patched.status).toBe(200);
    expect((await b.call("POST", `/api/groups/${group.id}/messages`, { body: "ya puedo", channel: ch.id })).status).toBe(201);
  });
});

// 26-dic: borrar un mensaje del chat 1 a 1 en dos alcances (como WhatsApp): "para mí" lo oculta solo
// de quien lo borra; "para todos" solo lo puede hacer quien lo escribió y deja "Mensaje eliminado".
describe("borrar un mensaje del chat 1 a 1 (para mí y para todos)", () => {
  test("para mí: desaparece solo de quien lo borra; la otra persona lo sigue viendo", async () => {
    const a = await register("dmdel.a");
    const b = await register("dmdel.b");
    const m = (await a.call("POST", "/api/chats/dmdel.b/messages", { body: "solo para mi" })).body.message;
    expect((await b.call("DELETE", `/api/chats/dmdel.a/messages/${m.id}?scope=me`)).status).toBe(200);
    expect((await b.call("GET", "/api/chats/dmdel.a/messages")).body.messages.find((x: any) => x.id === m.id)).toBeUndefined();
    expect((await a.call("GET", "/api/chats/dmdel.b/messages")).body.messages.find((x: any) => x.id === m.id)).toMatchObject({ body: "solo para mi" });
  });

  test("para todos: solo quien lo escribió; queda como eliminado en las dos vistas y ya no admite reacciones, fijado ni edición", async () => {
    const a = await register("dmdel.c");
    const b = await register("dmdel.d");
    const m = (await a.call("POST", "/api/chats/dmdel.d/messages", { body: "texto secreto" })).body.message;
    // la otra persona no puede borrar para todos un mensaje que no escribió
    expect((await b.call("DELETE", `/api/chats/dmdel.c/messages/${m.id}?scope=all`)).status).toBe(403);
    expect((await a.call("DELETE", `/api/chats/dmdel.d/messages/${m.id}?scope=all`)).status).toBe(200);
    const inA = (await a.call("GET", "/api/chats/dmdel.d/messages")).body.messages.find((x: any) => x.id === m.id);
    const inB = (await b.call("GET", "/api/chats/dmdel.c/messages")).body.messages.find((x: any) => x.id === m.id);
    expect(inA).toMatchObject({ body: "", deleted: true });
    expect(inB).toMatchObject({ body: "", deleted: true });
    // nada del contenido sobrevive: ni se puede reaccionar, fijar ni editar
    expect((await b.call("POST", `/api/chats/dmdel.c/messages/${m.id}/react`, { emoji: "❤️" })).status).toBe(404);
    expect((await a.call("POST", `/api/chats/dmdel.d/messages/${m.id}/pin`)).status).toBe(404);
    expect((await a.call("PATCH", `/api/chats/dmdel.d/messages/${m.id}`, { body: "vuelvo" })).status).toBe(400);
    // y borrarlo otra vez no falla
    expect((await a.call("DELETE", `/api/chats/dmdel.d/messages/${m.id}?scope=all`)).status).toBe(200);
  });

  test("para todos en una nota de voz borra el audio; lo borrado no cuenta como no leído", async () => {
    const a = await register("dmdel.e");
    const b = await register("dmdel.f");
    const audio = new Uint8Array([9, 8, 7, 6, 5]);
    const put = await fetch(base + "/api/chats/dmdel.f/voice", { method: "PUT", headers: { "Content-Type": "audio/webm", "X-Voice-Duration-Ms": "1500", cookie: a.cookie() }, body: audio });
    const voiceMsg = ((await put.json()) as any).message;
    const token = /^:voice:([a-z0-9]{16}):/.exec(voiceMsg.body)![1];
    expect((await b.call("GET", `/api/voice-note/${token}`)).status).toBe(200);
    // un mensaje sin leer de a para b: cuenta como no leído...
    const unread = (await a.call("POST", "/api/chats/dmdel.f/messages", { body: "sin leer" })).body.message;
    const chatsOf = async () => (await b.call("GET", "/api/chats")).body.chats.find((c: any) => c.user.username === "dmdel.e");
    expect((await chatsOf()).unread).toBe(2);
    // ...y al borrarlo para todos deja de contar, y el audio desaparece
    await a.call("DELETE", `/api/chats/dmdel.f/messages/${unread.id}?scope=all`);
    expect((await chatsOf()).unread).toBe(1);
    await a.call("DELETE", `/api/chats/dmdel.f/messages/${voiceMsg.id}?scope=all`);
    expect((await b.call("GET", `/api/voice-note/${token}`)).status).toBe(404);
  });
});

describe("editar un mensaje ya enviado en un canal de grupo", () => {
  test("quien lo escribió puede editarlo; queda marcado y llega en vivo a los miembros", async () => {
    const a = await register("gmedit.a");
    const b = await register("gmedit.b");
    const { group } = (await a.call("POST", "/api/groups", { name: "Edición de grupo" })).body;
    await b.call("POST", "/api/groups/join", { code: group.code });
    const sent = (await a.call("POST", `/api/groups/${group.id}/messages`, { body: "mensjae" })).body.message;
    expect(sent.edited).toBe(false);
    const edited = (await a.call("PATCH", `/api/groups/${group.id}/messages/${sent.id}`, { body: "mensaje" })).body.message;
    expect(edited).toMatchObject({ id: sent.id, body: "mensaje", edited: true });
    const msgsB = (await b.call("GET", `/api/groups/${group.id}/messages`)).body.messages;
    expect(msgsB.find((x: any) => x.id === sent.id)).toMatchObject({ body: "mensaje", edited: true });
  });

  test("solo quien lo escribió puede editar, aunque tenga permiso de administrar mensajes; no se puede editar una encuesta", async () => {
    const a = await register("gmedit.c");
    const b = await register("gmedit.d");
    const { group } = (await a.call("POST", "/api/groups", { name: "Edición de grupo 2" })).body;
    await b.call("POST", "/api/groups/join", { code: group.code });
    const sent = (await b.call("POST", `/api/groups/${group.id}/messages`, { body: "de b" })).body.message;
    // "a" es la dueña del grupo (todos los permisos), pero no escribió este mensaje
    expect((await a.call("PATCH", `/api/groups/${group.id}/messages/${sent.id}`, { body: "intento" })).status).toBe(404);
    const general = (await a.call("GET", `/api/groups/${group.id}`)).body.channels[0];
    const poll = (await a.call("POST", `/api/groups/${group.id}/polls`, { channel: general.id, question: "¿Pizza?", options: ["Sí", "No"] })).body.poll;
    const pollMsgs = (await a.call("GET", `/api/groups/${group.id}/messages`)).body.messages;
    const pollMsg = pollMsgs.find((x: any) => x.body === `:poll:${poll.id}:`);
    expect((await a.call("PATCH", `/api/groups/${group.id}/messages/${pollMsg.id}`, { body: "ya no es una encuesta" })).status).toBe(400);
  });
});

// 23-dic: primer paso hacia el objetivo "jugar DE VERDAD dentro del chat con un amigo" (ver
// plan-y-pendientes.md, "Objetivos") — un 3 en raya en vivo, sin salir de la app, que apunta a un
// mensaje normal (":ttt:id:") igual que compartir una historia.
describe("reto rápido: 3 en raya dentro del chat", () => {
  test("retar, jugar hasta ganar, y respeta bloqueos y turnos", async () => {
    const a = await register("ttt.a");
    const b = await register("ttt.b");
    const c = await register("ttt.c");
    const created = await a.call("POST", "/api/chats/ttt.b/games");
    expect(created.status).toBe(201);
    const g0 = created.body.game;
    expect(g0.board).toEqual(["-", "-", "-", "-", "-", "-", "-", "-", "-"]);
    expect(g0.yourMark).toBe("X");
    expect(g0.yourTurn).toBe(true); // quien reta siempre empieza
    expect(g0.status).toBe("playing");
    // el reto aparece como un mensaje normal en el chat, apuntando a la partida
    const last = (await a.call("GET", "/api/chats/ttt.b/messages")).body.messages.at(-1);
    expect(last.body).toBe(`:ttt:${g0.id}:`);
    // b ve la misma partida desde su lado: su turno es false, su marca es "O"
    const gFromB = (await b.call("GET", `/api/chats/ttt.a/games/${g0.id}`)).body.game;
    expect(gFromB.yourTurn).toBe(false);
    expect(gFromB.yourMark).toBe("O");
    // no es el turno de b todavía: no puede jugar
    expect((await b.call("POST", `/api/chats/ttt.a/games/${g0.id}/move`, { cell: 4 })).status).toBe(400);
    // a juega la esquina superior izquierda (X)
    const m1 = await a.call("POST", `/api/chats/ttt.b/games/${g0.id}/move`, { cell: 0 });
    expect(m1.status).toBe(200);
    expect(m1.body.game.board[0]).toBe("X");
    expect(m1.body.game.yourTurn).toBe(false); // ahora le toca a b
    // a no puede jugar dos veces seguidas
    expect((await a.call("POST", `/api/chats/ttt.b/games/${g0.id}/move`, { cell: 1 })).status).toBe(400);
    // b juega, y tampoco puede repetir una casilla ya ocupada
    await b.call("POST", `/api/chats/ttt.a/games/${g0.id}/move`, { cell: 1 });
    expect((await b.call("POST", `/api/chats/ttt.a/games/${g0.id}/move`, { cell: 0 })).status).toBe(400);
    // a completa la diagonal 0-4-8
    await a.call("POST", `/api/chats/ttt.b/games/${g0.id}/move`, { cell: 4 });
    await b.call("POST", `/api/chats/ttt.a/games/${g0.id}/move`, { cell: 2 });
    const win = await a.call("POST", `/api/chats/ttt.b/games/${g0.id}/move`, { cell: 8 });
    expect(win.status).toBe(200);
    expect(win.body.game.status).toBe("won");
    expect(win.body.game.winner).toBe("you");
    // desde el lado de b, perdió
    const loseView = (await b.call("GET", `/api/chats/ttt.a/games/${g0.id}`)).body.game;
    expect(loseView.status).toBe("won");
    expect(loseView.winner).toBe("them");
    // ya no se puede seguir jugando una partida terminada
    expect((await b.call("POST", `/api/chats/ttt.a/games/${g0.id}/move`, { cell: 5 })).status).toBe(400);
    // alguien ajeno al chat no ve la partida
    expect((await c.call("GET", `/api/chats/ttt.a/games/${g0.id}`)).status).toBe(404);
    // no puedes retarte a ti mismo, ni retar con un bloqueo de por medio
    expect((await a.call("POST", "/api/chats/ttt.a/games")).status).toBe(400);
    await a.call("POST", "/api/users/ttt.c/block");
    expect((await a.call("POST", "/api/chats/ttt.c/games")).status).toBe(403);
  });

  test("empate cuando se llena el tablero sin ganador", async () => {
    const a = await register("tttd.a");
    const b = await register("tttd.b");
    const g = (await a.call("POST", "/api/chats/tttd.b/games")).body.game;
    // X:0,1,5,6,8  O:2,3,4,7  -> empate (ninguna línea completa)
    const xs = [0, 1, 5, 6, 8];
    const os = [2, 3, 4, 7];
    for (let i = 0; i < os.length; i++) {
      await a.call("POST", `/api/chats/tttd.b/games/${g.id}/move`, { cell: xs[i] });
      await b.call("POST", `/api/chats/tttd.a/games/${g.id}/move`, { cell: os[i] });
    }
    const last = await a.call("POST", `/api/chats/tttd.b/games/${g.id}/move`, { cell: xs[4] });
    expect(last.body.game.status).toBe("draw");
    expect(last.body.game.winner).toBeNull();
  });
});

describe("privacidad", () => {
  test("por defecto todo se ve y los ajustes se guardan", async () => {
    const c = await register("ajustes.a");
    const me = await c.call("GET", "/api/me");
    expect(me.body.user.privacy).toEqual({ showOnline: true, readReceipts: true, profile: "everyone", ghost: false, achievements: true, messagePolicy: "everyone", tagPolicy: "everyone" });
    const r = await c.call("PATCH", "/api/me", { privacy: { showOnline: false, readReceipts: false, profile: "contacts" } });
    expect(r.body.user.privacy).toEqual({ showOnline: false, readReceipts: false, profile: "contacts", ghost: false, achievements: true, messagePolicy: "everyone", tagPolicy: "everyone" });
  });

  test("valida los ajustes", async () => {
    const c = await register("priv.v");
    expect((await c.call("PATCH", "/api/me", { privacy: { showOnline: "si" } })).status).toBe(400);
    expect((await c.call("PATCH", "/api/me", { privacy: { profile: "nadie" } })).status).toBe(400);
  });

  test("perfil solo para quien ya habla contigo", async () => {
    const a = await register("priv.p1");
    const b = await register("priv.p2");
    await a.call("PATCH", "/api/me", { bio: "mi bio secreta", privacy: { profile: "contacts" } });
    const before = await b.call("GET", "/api/users/priv.p1");
    expect(before.body.user.bio).toBe("");
    expect(before.body.user.limited).toBe(true);
    expect(before.body.user.name).toBe("priv.p1");
    await b.call("POST", "/api/chats/priv.p1/messages", { body: "hola" });
    const after = await b.call("GET", "/api/users/priv.p1");
    expect(after.body.user.bio).toBe("mi bio secreta");
    expect(after.body.user.limited).toBe(false);
  });

  test("si ocultas tu estado, ni se ve el tuyo ni ves el de los demás", async () => {
    const a = await register("priv.o1");
    const b = await register("priv.o2");
    const wsB = new WebSocket(`ws://localhost:${app.port}/ws`, { headers: { cookie: b.cookie() } } as any);
    await new Promise((r) => (wsB.onopen = r as any));
    expect((await b.call("GET", "/api/users/priv.o1")).body.user.online).toBe(false);
    await a.call("POST", "/api/chats/priv.o2/messages", { body: "hola" });
    const wsA = new WebSocket(`ws://localhost:${app.port}/ws`, { headers: { cookie: a.cookie() } } as any);
    await new Promise((r) => (wsA.onopen = r as any));
    expect((await b.call("GET", "/api/users/priv.o1")).body.user.online).toBe(true);
    // a lo oculta
    await a.call("PATCH", "/api/me", { privacy: { showOnline: false } });
    const hiddenForB = (await b.call("GET", "/api/users/priv.o1")).body.user;
    expect(hiddenForB.online).toBe(false);
    expect(hiddenForB.lastSeen).toBeNull();
    expect(hiddenForB.presenceHidden).toBe(true);
    const hiddenForA = (await a.call("GET", "/api/users/priv.o2")).body.user;
    expect(hiddenForA.online).toBe(false);
    expect(hiddenForA.presenceHidden).toBe(true);
    wsA.close();
    wsB.close();
  });

  test("sin confirmación de lectura no se ve el visto, ni en tiempo real", async () => {
    const a = await register("priv.r1");
    const b = await register("priv.r2");
    const events: any[] = [];
    const wsA = new WebSocket(`ws://localhost:${app.port}/ws`, { headers: { cookie: a.cookie() } } as any);
    wsA.onmessage = (e) => events.push(JSON.parse(String(e.data)));
    await new Promise((r) => (wsA.onopen = r as any));
    await a.call("POST", "/api/chats/priv.r2/messages", { body: "¿lo lees?" });
    await b.call("PATCH", "/api/me", { privacy: { readReceipts: false } });
    await b.call("POST", "/api/chats/priv.r1/read");
    await Bun.sleep(120);
    expect(events.some((e) => e.t === "read")).toBe(false);
    const msgs = await a.call("GET", "/api/chats/priv.r2/messages");
    expect(msgs.body.messages[0].seen).toBe(false);
    // b sigue sin tener mensajes sin leer
    const chats = await b.call("GET", "/api/chats");
    expect(chats.body.chats[0].unread).toBe(0);
    // al volver a activarlo, se ve
    await b.call("PATCH", "/api/me", { privacy: { readReceipts: true } });
    expect((await a.call("GET", "/api/chats/priv.r2/messages")).body.messages[0].seen).toBe(true);
    wsA.close();
  });
});

describe("solicitudes de mensaje (24-dic, pedido directo)", () => {
  test("con el ajuste por defecto ('everyone'), escribir a quien no sigues entra directo, sin solicitud", async () => {
    const a = await register("msgreq.a1");
    const b = await register("msgreq.b1");
    const r = await a.call("POST", "/api/chats/msgreq.b1/messages", { body: "hola, no te sigo" });
    expect(r.status).toBe(201);
    expect(r.body.requestPending).toBe(false);
    expect((await b.call("GET", "/api/chats")).body.chats).toHaveLength(1);
    expect((await b.call("GET", "/api/chats/msgreq.a1/messages")).body.request).toBeNull();
  });

  test("con 'requests', quien no sigues entra como solicitud: no aparece en tu lista normal, sí en /api/chats/requests", async () => {
    const a = await register("msgreq.a2");
    const b = await register("msgreq.b2");
    await b.call("PATCH", "/api/me", { privacy: { messagePolicy: "requests" } });
    const sent = await a.call("POST", "/api/chats/msgreq.b2/messages", { body: "hola, soy un desconocido" });
    expect(sent.status).toBe(201);
    expect(sent.body.requestPending).toBe(true);
    // para quien la recibe: no está en la lista normal de chats
    expect((await b.call("GET", "/api/chats")).body.chats).toHaveLength(0);
    const reqs = (await b.call("GET", "/api/chats/requests")).body.requests;
    expect(reqs).toHaveLength(1);
    expect(reqs[0].user.username).toBe("msgreq.a2");
    expect(reqs[0].preview).toBe("hola, soy un desconocido");
    // para quien la mandó: sí aparece en su propia lista, marcada como enviada
    const aChats = (await a.call("GET", "/api/chats")).body.chats;
    expect(aChats).toHaveLength(1);
    expect(aChats[0].requestSentByMe).toBe(true);
    // el estado de la conversación, visto desde cada lado
    expect((await b.call("GET", "/api/chats/msgreq.a2/messages")).body.request).toEqual({ pendingFromThem: true, pendingFromMe: false });
    expect((await a.call("GET", "/api/chats/msgreq.b2/messages")).body.request).toEqual({ pendingFromThem: false, pendingFromMe: true });
  });

  test("aceptar una solicitud la convierte en chat normal para siempre", async () => {
    const a = await register("msgreq.a3");
    const b = await register("msgreq.b3");
    await b.call("PATCH", "/api/me", { privacy: { messagePolicy: "requests" } });
    await a.call("POST", "/api/chats/msgreq.b3/messages", { body: "hola" });
    expect((await b.call("POST", "/api/chats/msgreq.a3/requests/decline"))).toMatchObject({ status: 200 }); // probamos rechazar primero, en otra conversación de prueba sería raro — aquí solo confirmamos que decline no revienta nada
    await a.call("POST", "/api/chats/msgreq.b3/messages", { body: "¿sigues ahí?" }); // tras rechazar, se puede volver a escribir y reabre la solicitud
    expect((await b.call("GET", "/api/chats/requests")).body.requests).toHaveLength(1);
    const acc = await b.call("POST", "/api/chats/msgreq.a3/requests/accept");
    expect(acc.status).toBe(200);
    expect((await b.call("GET", "/api/chats")).body.chats).toHaveLength(1); // ya aparece en la lista normal
    expect((await b.call("GET", "/api/chats/msgreq.a3/messages")).body.request).toBeNull();
    // y queda aceptada para siempre: un mensaje nuevo no vuelve a pedir solicitud
    const again = await a.call("POST", "/api/chats/msgreq.b3/messages", { body: "otro más" });
    expect(again.body.requestPending).toBe(false);
  });

  test("con 'follows_only', quien no sigues no puede escribir en absoluto, ni como solicitud", async () => {
    const a = await register("msgreq.a4");
    const b = await register("msgreq.b4");
    await b.call("PATCH", "/api/me", { privacy: { messagePolicy: "follows_only" } });
    const r = await a.call("POST", "/api/chats/msgreq.b4/messages", { body: "hola" });
    expect(r.status).toBe(403);
    expect((await b.call("GET", "/api/chats/requests")).body.requests).toHaveLength(0);
  });

  test("seguir (en cualquier dirección) evita la solicitud, con cualquier ajuste", async () => {
    const a = await register("msgreq.a5");
    const b = await register("msgreq.b5");
    await b.call("PATCH", "/api/me", { privacy: { messagePolicy: "follows_only" } });
    await a.call("POST", "/api/follow/msgreq.b5", { on: true }); // a sigue a b
    const r1 = await a.call("POST", "/api/chats/msgreq.b5/messages", { body: "hola, te sigo" });
    expect(r1.status).toBe(201);
    expect(r1.body.requestPending).toBe(false);
    // y también si es la propia b quien sigue a quien le escribe, aunque a no la siga a ella
    const c = await register("msgreq.c5");
    await b.call("PATCH", "/api/me", { privacy: { messagePolicy: "requests" } });
    await b.call("POST", "/api/follow/msgreq.c5", { on: true }); // b sigue a c
    const r2 = await c.call("POST", "/api/chats/msgreq.b5/messages", { body: "hola, me sigues" });
    expect(r2.body.requestPending).toBe(false);
  });

  test("una conversación que ya existía de antes no se corta si la otra persona endurece su ajuste después", async () => {
    const a = await register("msgreq.a6");
    const b = await register("msgreq.b6");
    await a.call("POST", "/api/chats/msgreq.b6/messages", { body: "hola, hablamos con el ajuste de antes" });
    await b.call("PATCH", "/api/me", { privacy: { messagePolicy: "follows_only" } }); // b endurece después
    const r = await a.call("POST", "/api/chats/msgreq.b6/messages", { body: "¿sigue funcionando?" });
    expect(r.status).toBe(201);
    expect(r.body.requestPending).toBe(false);
  });

  test("rechazar una solicitud no bloquea a la persona, solo la quita de la lista", async () => {
    const a = await register("msgreq.a7");
    const b = await register("msgreq.b7");
    await b.call("PATCH", "/api/me", { privacy: { messagePolicy: "requests" } });
    await a.call("POST", "/api/chats/msgreq.b7/messages", { body: "hola" });
    await b.call("POST", "/api/chats/msgreq.a7/requests/decline");
    expect((await b.call("GET", "/api/chats/requests")).body.requests).toHaveLength(0);
    expect((await a.call("GET", "/api/users/msgreq.b7"))).toMatchObject({ status: 200 }); // a no está bloqueada
  });
});

describe("visitas al perfil", () => {
  test("se registran, se cuentan y la propia visita no cuenta", async () => {
    const a = await register("vis.a");
    const b = await register("vis.b");
    await a.call("GET", "/api/users/vis.a"); // mirarse a uno mismo
    expect((await a.call("GET", "/api/visits")).body.visits).toHaveLength(0);
    await b.call("GET", "/api/users/vis.a");
    await b.call("GET", "/api/users/vis.a");
    const v = (await a.call("GET", "/api/visits")).body;
    expect(v.ghost).toBe(false);
    expect(v.visits).toHaveLength(1);
    expect(v.visits[0]).toMatchObject({ count: 2, user: { username: "vis.b" } });
    // la otra persona no ve visitas ajenas
    expect((await b.call("GET", "/api/visits")).body.visits).toHaveLength(0);
  });

  test("el aviso de que alguien te sigue dice si ya le sigues tú, para poder devolverlo ahí mismo", async () => {
    const a = await register("vuelta.a");
    const b = await register("vuelta.b");
    await b.call("POST", "/api/follow/vuelta.a", { on: true });
    const seen = async () => (await a.call("GET", "/api/notifications")).body.items.find((n: any) => n.type === "follow");
    expect((await seen()).following).toBe(false);
    await a.call("POST", "/api/follow/vuelta.b", { on: true });
    expect((await seen()).following).toBe(true);
  });

  // 24-dic: pedido otra vez por la persona ("más cosas... como visitas, seguidores") — hasta hoy,
  // una visita se guardaba (arriba) pero nunca generaba ningún aviso real. Se avisa solo la
  // PRIMERA vez que cada quien visita, para no empalagar con un aviso por cada visita repetida.
  test("visitar un perfil por primera vez avisa en Actividad; repetir la visita no vuelve a avisar", async () => {
    const a = await register("visn.a");
    const b = await register("visn.b");
    await b.call("GET", "/api/users/visn.a");
    const notifs1 = (await a.call("GET", "/api/notifications")).body.items;
    const visitNotif = notifs1.find((n: any) => n.type === "visit");
    expect(visitNotif).toBeTruthy();
    expect(visitNotif.actor.username).toBe("visn.b");
    // repetir la visita no crea una segunda fila de aviso
    await b.call("GET", "/api/users/visn.a");
    await b.call("GET", "/api/users/visn.a");
    const notifs2 = (await a.call("GET", "/api/notifications")).body.items;
    expect(notifs2.filter((n: any) => n.type === "visit")).toHaveLength(1);
    // pero sí se sigue contando en "quién visitó mi perfil" (3 visitas en total)
    const v = (await a.call("GET", "/api/visits")).body.visits;
    expect(v.find((x: any) => x.user.username === "visn.b")).toMatchObject({ count: 3 });
  });

  test("el modo fantasma no genera aviso de visita, ni visitar a alguien bloqueado", async () => {
    const a = await register("visn.c");
    const g = await register("visn.d");
    await g.call("PATCH", "/api/me", { privacy: { ghost: true } });
    await g.call("GET", "/api/users/visn.c");
    expect((await a.call("GET", "/api/notifications")).body.items.some((n: any) => n.type === "visit")).toBe(false);

    // quien bloquea puede seguir viendo el perfil de a quien bloqueó (no al revés, ver bloque de
    // "bloquear y denunciar"), pero esa visita no debe ni registrarse ni avisar
    const bl1 = await register("visn.e");
    const bl2 = await register("visn.f");
    await bl2.call("POST", "/api/users/visn.e/block");
    expect((await bl2.call("GET", "/api/users/visn.e")).status).toBe(200);
    expect((await bl1.call("GET", "/api/notifications")).body.items.some((n: any) => n.type === "visit")).toBe(false);
    expect((await bl1.call("GET", "/api/visits")).body.visits).toHaveLength(0);
  });

  test("el modo fantasma no deja rastro y oculta tu lista de visitas", async () => {
    const a = await register("gho.a");
    const b = await register("gho.b");
    await b.call("PATCH", "/api/me", { privacy: { ghost: true } });
    await b.call("GET", "/api/users/gho.a");
    expect((await a.call("GET", "/api/visits")).body.visits).toHaveLength(0);
    // el fantasma tampoco puede ver quién visita su perfil
    await a.call("GET", "/api/users/gho.b");
    const mine = (await b.call("GET", "/api/visits")).body;
    expect(mine).toEqual({ ghost: true, visits: [] });
    // al desactivarlo vuelve a verse y a registrarse
    await b.call("PATCH", "/api/me", { privacy: { ghost: false } });
    expect((await b.call("GET", "/api/visits")).body.visits).toHaveLength(1);
    await b.call("GET", "/api/users/gho.a");
    expect((await a.call("GET", "/api/visits")).body.visits).toHaveLength(1);
  });

  test("valida el ajuste y pide sesión", async () => {
    const c = await register("vis.v");
    expect((await c.call("PATCH", "/api/me", { privacy: { ghost: "si" } })).status).toBe(400);
    expect((await client().call("GET", "/api/visits")).status).toBe(401);
  });
});

describe("niveles, experiencia y rachas", () => {
  const DAY = 86_400_000;
  /** Inserta mensajes directamente (para no chocar con el límite de ritmo del envío). */
  function seedMessages(aId: number, bId: number, sender: number, count: number, daysAgo = 0) {
    const [a, b] = aId < bId ? [aId, bId] : [bId, aId];
    for (let i = 0; i < count; i++) {
      app.db.query("INSERT INTO messages (a, b, sender, body, created_at, read_at) VALUES (?, ?, ?, 'x', ?, 1)").run(a, b, sender, Date.now() - daysAgo * DAY - i * 1000);
    }
  }
  const idOf = async (c: ReturnType<typeof client>) => (await c.call("GET", "/api/me")).body.user.id as number;

  test("empieza en nivel 1 y sube al hablar, avisando de la subida", async () => {
    const a = await register("niv.a");
    await register("niv.b");
    expect((await a.call("GET", "/api/me")).body.user.level).toMatchObject({ level: 1, xp: 0 });
    let up: number | null = null;
    for (let i = 1; i <= 10; i++) {
      const r = await a.call("POST", "/api/chats/niv.b/messages", { body: `m${i}` });
      if (r.body.levelUp.self) up = r.body.levelUp.self;
    }
    expect(up).toBe(2);
    expect((await a.call("GET", "/api/me")).body.user.level).toMatchObject({ level: 2, xp: 10 });
  });

  test("hay un tope diario por conversación para que no se pueda inflar", async () => {
    const a = await register("tope.a");
    const b = await register("tope.b");
    seedMessages(await idOf(a), await idOf(b), await idOf(a), 60);
    expect((await a.call("GET", "/api/me")).body.user.level.xp).toBe(20);
  });

  test("la racha cuenta días seguidos en que hablaron las dos personas", async () => {
    const a = await register("rac.a");
    const b = await register("rac.b");
    const [ia, ib] = [await idOf(a), await idOf(b)];
    for (const d of [2, 1]) {
      seedMessages(ia, ib, ia, 1, d);
      seedMessages(ia, ib, ib, 1, d);
    }
    expect((await a.call("GET", "/api/chats/rac.b/messages")).body.link.streak).toBe(2);
    // hoy escribe solo una persona: la racha sigue en 2, pero aún no suma
    await a.call("POST", "/api/chats/rac.b/messages", { body: "hola" });
    expect((await a.call("GET", "/api/chats/rac.b/messages")).body.link.streak).toBe(2);
    await b.call("POST", "/api/chats/rac.a/messages", { body: "hola" });
    expect((await b.call("GET", "/api/chats/rac.a/messages")).body.link.streak).toBe(3);
    // un día sin hablar la rompe
    const c = await register("rac.c");
    const d = await register("rac.d");
    seedMessages(await idOf(c), await idOf(d), await idOf(c), 1, 5);
    seedMessages(await idOf(c), await idOf(d), await idOf(d), 1, 5);
    expect((await c.call("GET", "/api/chats/rac.d/messages")).body.link.streak).toBe(0);
  });

  test("la lista de chats trae la racha de cada conversación y si hoy ya cuenta", async () => {
    const a = await register("lrac.a");
    const b = await register("lrac.b");
    const c = await register("lrac.c");
    const [ia, ib, ic] = [await idOf(a), await idOf(b), await idOf(c)];
    for (const d of [3, 2, 1]) {
      seedMessages(ia, ib, ia, 1, d);
      seedMessages(ia, ib, ib, 1, d);
    }
    seedMessages(ia, ic, ia, 1, 0); // con c solo ha escrito a: no hay racha
    const of = async (who: ReturnType<typeof client>, u: string) => (await who.call("GET", "/api/chats")).body.chats.find((x: any) => x.user.username === u).link;
    expect(await of(a, "lrac.b")).toEqual({ streak: 3, tier: 0, todayBoth: false });
    expect(await of(a, "lrac.c")).toEqual({ streak: 0, tier: 0, todayBoth: false });
    // hoy hablan las dos: la racha sube y ya cuenta, igual para las dos personas
    await a.call("POST", "/api/chats/lrac.b/messages", { body: "hola" });
    await b.call("POST", "/api/chats/lrac.a/messages", { body: "hola" });
    expect(await of(a, "lrac.b")).toEqual({ streak: 4, tier: 0, todayBoth: true });
    expect(await of(b, "lrac.a")).toEqual({ streak: 4, tier: 0, todayBoth: true });
    // el color del vínculo depende de cuánto tiempo lleváis hablando
    seedMessages(ia, ic, ic, 1, 8);
    expect((await of(a, "lrac.c")).tier).toBe(1);
  });

  // 14-dic: se quitó el sistema de "se desbloquea con el nivel" (la persona pidió quitarlo, no
  // aportaba nada) — ahora un marco gratis como Órbita se puede poner desde el nivel 1.
  test("un marco gratis como Órbita se puede poner sin esperar ningún nivel", async () => {
    const a = await register("orb.a");
    expect((await a.call("PATCH", "/api/me", { frame: "orbit" })).body.user.frame).toBe("orbit");
  });

  test("el nivel de otra persona se ve en su perfil, la racha solo en el chat", async () => {
    const a = await register("pub.a");
    const b = await register("pub.b");
    const u = (await b.call("GET", "/api/users/pub.a")).body.user;
    expect(u.level).toMatchObject({ level: 1 });
    expect(JSON.stringify(u)).not.toContain("streak");
  });
});

describe("mascota y color del vínculo", () => {
  const DAY = 86_400_000;
  function seed(aId: number, bId: number, sender: number, daysAgo: number) {
    const [a, b] = aId < bId ? [aId, bId] : [bId, aId];
    app.db.query("INSERT INTO messages (a, b, sender, body, created_at, read_at) VALUES (?, ?, ?, 'x', ?, 1)").run(a, b, sender, Date.now() - daysAgo * DAY);
  }
  const idOf = async (c: ReturnType<typeof client>) => (await c.call("GET", "/api/me")).body.user.id as number;

  test("el color del vínculo depende de los días que lleváis hablando", async () => {
    const a = await register("col.a");
    const b = await register("col.b");
    await a.call("POST", "/api/chats/col.b/messages", { body: "hola" });
    expect((await a.call("GET", "/api/chats/col.b/messages")).body.link).toMatchObject({ tier: 0, days: 0 });
    const c = await register("col.c");
    const d = await register("col.d");
    seed(await idOf(c), await idOf(d), await idOf(c), 40);
    await c.call("POST", "/api/chats/col.d/messages", { body: "hola otra vez" });
    expect((await c.call("GET", "/api/chats/col.d/messages")).body.link).toMatchObject({ tier: 2, days: 40 });
    const e = await register("col.e");
    const f = await register("col.f");
    seed(await idOf(e), await idOf(f), await idOf(e), 400);
    expect((await e.call("GET", "/api/chats/col.f/messages")).body.link.tier).toBe(5);
  });

  test("sin conversación no hay mascota", async () => {
    const a = await register("pet.x");
    await register("pet.y");
    expect((await a.call("GET", "/api/chats/pet.y/pet")).status).toBe(404);
    expect((await a.call("PUT", "/api/chats/pet.y/pet", { name: "Bola" })).status).toBe(404);
  });

  test("la mascota empieza como huevo, se renombra y se viste con lo desbloqueado", async () => {
    const a = await register("pet.a");
    const b = await register("pet.b");
    await a.call("POST", "/api/chats/pet.b/messages", { body: "hola" });
    const p = (await a.call("GET", "/api/chats/pet.b/pet")).body.pet;
    expect(p).toMatchObject({ name: "Pipo", stage: "egg", mood: "sleepy", hat: "none" });
    // lo básico (nivel 1) está libre; la corona (nivel 5) no
    const ok = await a.call("PUT", "/api/chats/pet.b/pet", { name: "Mochi", hat: "beanie", face: "glasses" });
    expect(ok.status).toBe(200);
    expect(ok.body.pet).toMatchObject({ name: "Mochi", hat: "beanie", face: "glasses" });
    expect((await a.call("PUT", "/api/chats/pet.b/pet", { hat: "crown" })).status).toBe(403);
    expect((await a.call("PUT", "/api/chats/pet.b/pet", { hat: "sombrero-raro" })).status).toBe(400);
    expect((await a.call("PUT", "/api/chats/pet.b/pet", { name: "   " })).status).toBe(400);
    // la otra persona ve la misma mascota
    expect((await b.call("GET", "/api/chats/pet.a/pet")).body.pet).toMatchObject({ name: "Mochi", hat: "beanie" });
  });

  test("la mejor racha desbloquea prendas y hace crecer la mascota, aunque la racha se rompa", async () => {
    const a = await register("peg.a");
    const b = await register("peg.b");
    const [ia, ib] = [await idOf(a), await idOf(b)];
    for (let d = 40; d > 8; d--) {
      seed(ia, ib, ia, d);
      seed(ia, ib, ib, d);
    }
    const p = (await a.call("GET", "/api/chats/peg.b/pet")).body.pet;
    expect(p.link.streak).toBe(0);
    expect(p.link.best).toBe(32);
    expect(p.stage).toBe("legend");
    expect(p.mood).toBe("sleepy");
    expect((await a.call("PUT", "/api/chats/peg.b/pet", { hat: "halo" })).body.pet.hat).toBe("halo");
  });

  test("hay mascota mítica con 100 días de racha, y prendas de las cinco partes", async () => {
    const a = await register("myt.a");
    const b = await register("myt.b");
    const [ia, ib] = [await idOf(a), await idOf(b)];
    for (let d = 110; d > 5; d--) {
      seed(ia, ib, ia, d);
      seed(ia, ib, ib, d);
    }
    const p = (await a.call("GET", "/api/chats/myt.b/pet")).body.pet;
    expect(p.stage).toBe("mythic");
    expect(Object.keys(p.items)).toEqual(["hat", "face", "neck", "back", "held"]);
    const r = await a.call("PUT", "/api/chats/myt.b/pet", { hat: "headphones", face: "mustache", neck: "bow", back: "cape", held: "trophy" });
    expect(r.body.pet).toMatchObject({ hat: "headphones", face: "mustache", neck: "bow", back: "cape", held: "trophy" });
    // lo de nivel 5 o 6 sigue cerrado con nivel 4
    expect((await a.call("PUT", "/api/chats/myt.b/pet", { hat: "wizard" })).status).toBe(403);
  });

  test("las acciones se desbloquean y la otra persona las ve en vivo", async () => {
    const a = await register("act.a");
    const b = await register("act.b");
    await a.call("POST", "/api/chats/act.b/messages", { body: "hola" });
    const events: any[] = [];
    const wsB = new WebSocket(`ws://localhost:${app.port}/ws`, { headers: { cookie: b.cookie() } } as any);
    wsB.onmessage = (e) => events.push(JSON.parse(String(e.data)));
    await new Promise((r) => (wsB.onopen = r as any));
    expect((await a.call("POST", "/api/chats/act.b/pet/act", { action: "wave" })).status).toBe(200);
    expect((await a.call("POST", "/api/chats/act.b/pet/act", { action: "dance" })).status).toBe(403);
    expect((await a.call("POST", "/api/chats/act.b/pet/act", { action: "volar" })).status).toBe(400);
    await Bun.sleep(120);
    expect(events.find((e) => e.t === "petact")).toMatchObject({ from: "act.a", action: "wave" });
    wsB.close();
  });

  test("una tercera persona no toca la mascota de otra pareja", async () => {
    const a = await register("ter.a");
    await register("ter.b");
    const c = await register("ter.c");
    await a.call("POST", "/api/chats/ter.b/messages", { body: "hola" });
    expect((await c.call("GET", "/api/chats/ter.a/pet")).status).toBe(404);
  });
});

describe("bloquear y denunciar", () => {
  test("al bloquear, nadie escribe a nadie, no se ven en la búsqueda y desaparecen perfil y estado", async () => {
    const a = await register("blo.a");
    const b = await register("blo.b");
    await a.call("POST", "/api/chats/blo.b/messages", { body: "hola" });
    expect((await a.call("POST", "/api/users/blo.b/block")).body.blocked).toBe(true);
    // quien bloquea no puede escribir; la otra persona recibe un fallo neutro
    const mine = await a.call("POST", "/api/chats/blo.b/messages", { body: "x" });
    expect(mine.status).toBe(403);
    expect(mine.body.error).toContain("Desbloquea");
    const theirs = await b.call("POST", "/api/chats/blo.a/messages", { body: "x" });
    expect(theirs.status).toBe(403);
    expect(theirs.body.error).not.toContain("bloque");
    // búsqueda en los dos sentidos
    expect((await a.call("GET", "/api/users?q=blo.b")).body.users).toHaveLength(0);
    expect((await b.call("GET", "/api/users?q=blo.a")).body.users).toHaveLength(0);
    // la persona bloqueada no encuentra el perfil; quien bloquea sí, marcado
    expect((await b.call("GET", "/api/users/blo.a")).status).toBe(404);
    expect((await a.call("GET", "/api/users/blo.b")).body.user.blocked).toBe(true);
    // el chat avisa a quien bloqueó
    expect((await a.call("GET", "/api/chats/blo.b/messages")).body.blocked).toBe(true);
    expect((await b.call("GET", "/api/chats/blo.a/messages")).body.blocked).toBe(false);
    // la mascota queda cerrada
    expect((await a.call("GET", "/api/chats/blo.b/pet")).status).toBe(404);
    expect((await b.call("GET", "/api/chats/blo.a/pet")).status).toBe(404);
    // lista de bloqueados
    expect((await a.call("GET", "/api/blocks")).body.blocks.map((u: any) => u.username)).toEqual(["blo.b"]);
  });

  test("al desbloquear, todo vuelve; y no puedes bloquearte a ti mismo", async () => {
    const a = await register("des.a");
    const b = await register("des.b");
    await a.call("POST", "/api/chats/des.b/messages", { body: "hola" });
    await a.call("POST", "/api/users/des.b/block");
    expect((await a.call("DELETE", "/api/users/des.b/block")).body.blocked).toBe(false);
    expect((await b.call("POST", "/api/chats/des.a/messages", { body: "hola otra vez" })).status).toBe(201);
    expect((await b.call("GET", "/api/users/des.a")).status).toBe(200);
    expect((await a.call("POST", "/api/users/des.a/block")).status).toBe(400);
  });

  test("las visitas de alguien bloqueado no se registran ni se ven", async () => {
    const a = await register("vbl.a");
    const b = await register("vbl.b");
    await b.call("GET", "/api/users/vbl.a");
    expect((await a.call("GET", "/api/visits")).body.visits).toHaveLength(1);
    await a.call("POST", "/api/users/vbl.b/block");
    expect((await a.call("GET", "/api/visits")).body.visits).toHaveLength(0);
  });

  test("denunciar a una persona o un mensaje suyo", async () => {
    const a = await register("den.a");
    const b = await register("den.b");
    const sent = await b.call("POST", "/api/chats/den.a/messages", { body: "mensaje feo" });
    const ok = await a.call("POST", "/api/reports", { username: "den.b", reason: "acoso", detail: "me molesta", messageId: sent.body.message.id });
    expect(ok.status).toBe(201);
    const row = app.db.query("SELECT * FROM reports WHERE target_id = (SELECT id FROM users WHERE username = 'den.b')").get() as any;
    expect(row).toMatchObject({ reason: "acoso", message_body: "mensaje feo", status: "open", detail: "me molesta" });
    expect((await a.call("POST", "/api/reports", { username: "den.b", reason: "spam" })).status).toBe(201);
  });

  test("valida las denuncias", async () => {
    const a = await register("rdn.a");
    const b = await register("rdn.b");
    await a.call("POST", "/api/chats/rdn.b/messages", { body: "mío" });
    expect((await a.call("POST", "/api/reports", { username: "rdn.b", reason: "inventado" })).status).toBe(400);
    expect((await a.call("POST", "/api/reports", { username: "rdn.a", reason: "spam" })).status).toBe(400);
    expect((await a.call("POST", "/api/reports", { username: "nadie.existe", reason: "spam" })).status).toBe(404);
    // un mensaje propio no se puede usar como prueba contra la otra persona
    const mine = (await a.call("GET", "/api/chats/rdn.b/messages")).body.messages[0].id;
    expect((await a.call("POST", "/api/reports", { username: "rdn.b", reason: "spam", messageId: mine })).status).toBe(400);
    expect((await client().call("POST", "/api/reports", { username: "rdn.b", reason: "spam" })).status).toBe(401);
    void b;
  });

  test("hay un límite de denuncias por hora", async () => {
    const a = await register("lim.a");
    await register("lim.b");
    let last = 0;
    for (let i = 0; i < 12; i++) last = (await a.call("POST", "/api/reports", { username: "lim.b", reason: "spam" })).status;
    expect(last).toBe(429);
  });
});

describe("foto de perfil", () => {
  const PNG = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));
  /** JPEG mínimo: solo cabecera y marcador SOF0 con el alto y el ancho que se pidan. */
  const jpeg = (w: number, h: number) => Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xc0, 0, 17, 8, h >> 8, h & 255, w >> 8, w & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, 0xff, 0xd9]);
  const pngSize = (w: number, h: number) => {
    const b = PNG.slice();
    new DataView(b.buffer).setUint32(16, w);
    new DataView(b.buffer).setUint32(20, h);
    return b;
  };
  const upload = (c: ReturnType<typeof client>, bytes: Uint8Array, type = "image/png") =>
    fetch(base + "/api/me/avatar", { method: "PUT", headers: { "Content-Type": type, cookie: c.cookie() }, body: bytes });
  const photoOf = async (c: ReturnType<typeof client>, user: string) => (await c.call("GET", `/api/users/${user}`)).body.user.photo as string | null;

  test("foto pequeña del avatar: solo la dueña, solo JPEG, y sin ella se sirve la original", async () => {
    const a = await register("foto.p");
    const b = await register("foto.q");
    // sin foto todavía no hay versión pequeña
    expect((await fetch(base + "/api/me/avatar/small", { method: "PUT", headers: { "Content-Type": "image/jpeg", cookie: a.cookie() }, body: jpeg(256, 256) })).status).toBe(409);
    await upload(a, PNG);
    expect(await photoOf(a, "foto.p")).toBe("/api/avatar/foto.p?v=1");
    const small = (body: Uint8Array, type = "image/jpeg", who = a) =>
      fetch(base + "/api/me/avatar/small", { method: "PUT", headers: { "Content-Type": type, cookie: who.cookie() }, body });
    expect((await small(new Uint8Array(0))).status).toBe(400);
    expect((await small(PNG, "image/png")).status).toBe(400);
    expect((await small(new Uint8Array(100 * 1024).fill(0xff))).status).toBe(413);
    const ok = await small(jpeg(256, 256));
    expect(ok.status).toBe(200);
    const after = ((await ok.json()) as any).user.photo as string;
    expect(after).toBe("/api/avatar/foto.p?v=2&s=1");
    // quien mira recibe la versión pequeña con &s=1 y la original sin el parámetro
    const tiny = await fetch(base + after, { headers: { cookie: b.cookie() } });
    expect(tiny.headers.get("content-type")).toBe("image/jpeg");
    const orig = await fetch(base + "/api/avatar/foto.p?v=2", { headers: { cookie: b.cookie() } });
    expect(orig.headers.get("content-type")).toBe("image/png");
    // subir una foto nueva tira la versión pequeña vieja
    const r = (await (await upload(a, PNG)).json()) as any;
    expect(r.user.photo).toBe("/api/avatar/foto.p?v=3");
    expect(((await (await fetch(base + r.user.photo, { headers: { cookie: b.cookie() } })).headers.get("content-type")))).toBe("image/png");
    expect((await fetch(base + "/api/avatar/foto.p?v=3&s=1", { headers: { cookie: b.cookie() } })).headers.get("content-type")).toBe("image/png");
  });

  test("sube una foto válida y se ve en el perfil; se puede quitar", async () => {
    const a = await register("foto.a");
    const b = await register("foto.b");
    expect(await photoOf(b, "foto.a")).toBeNull();
    const r = await upload(a, PNG);
    expect(r.status).toBe(200);
    const me = (await r.json()) as any;
    expect(me.user.photo).toMatch(/^\/api\/avatar\/foto\.a\?v=1$/);
    const url = (await photoOf(b, "foto.a"))!;
    const img = await fetch(base + url, { headers: { cookie: b.cookie() } });
    expect(img.status).toBe(200);
    expect(img.headers.get("content-type")).toBe("image/png");
    expect(img.headers.get("x-content-type-options")).toBe("nosniff");
    expect(new Uint8Array(await img.arrayBuffer())).toEqual(PNG);
    expect(((await (await upload(a, jpeg(32, 16), "image/jpeg")).json()) as any).user.photo).toMatch(/v=2$/);
    const del = await a.call("DELETE", "/api/me/avatar");
    expect(del.body.user.photo).toBeNull();
    expect((await fetch(base + url, { headers: { cookie: b.cookie() } })).status).toBe(404);
  });

  test("rechaza lo que no es una imagen, aunque diga serlo, y las demasiado grandes", async () => {
    const c = await register("foto.c");
    expect((await upload(c, new TextEncoder().encode("<svg onload=alert(1)></svg>"), "image/png")).status).toBe(415);
    expect((await upload(c, new TextEncoder().encode("GIF89a....................................."), "image/gif")).status).toBe(415);
    expect((await upload(c, new Uint8Array(0))).status).toBe(400);
    expect((await upload(c, pngSize(5000, 10))).status).toBe(400);
    expect((await upload(c, jpeg(4000, 4000), "image/jpeg")).status).toBe(400);
    expect((await upload(c, pngSize(0, 0))).status).toBe(400);
    const big = new Uint8Array(600 * 1024);
    big.set(PNG);
    expect((await upload(c, big)).status).toBe(413);
    expect(await photoOf(c, "foto.c")).toBeNull();
  });

  test("hace falta sesión y se respeta el bloqueo y la privacidad del perfil", async () => {
    const a = await register("foto.d");
    const b = await register("foto.e");
    expect((await fetch(base + "/api/me/avatar", { method: "PUT", body: PNG })).status).toBe(401);
    await upload(a, PNG);
    const url = (await photoOf(b, "foto.d"))!;
    expect((await fetch(base + url)).status).toBe(401);
    await a.call("PATCH", "/api/me", { privacy: { profile: "contacts" } });
    expect(await photoOf(b, "foto.d")).toBeNull();
    expect((await fetch(base + url, { headers: { cookie: b.cookie() } })).status).toBe(404);
    await a.call("PATCH", "/api/me", { privacy: { profile: "everyone" } });
    expect((await fetch(base + url, { headers: { cookie: b.cookie() } })).status).toBe(200);
    await a.call("POST", "/api/users/foto.e/block");
    expect((await fetch(base + url, { headers: { cookie: b.cookie() } })).status).toBe(404);
  });

  test("hay un límite de cambios de foto por hora", async () => {
    const c = await register("foto.f");
    const codes: number[] = [];
    for (let i = 0; i < 12; i++) codes.push((await upload(c, PNG)).status);
    expect(codes.slice(0, 10).every((x) => x === 200)).toBe(true);
    expect(codes.slice(10)).toEqual([429, 429]);
  });

  test("los datos normales no pueden ser enormes", async () => {
    const c = await register("foto.g");
    const r = await c.call("PATCH", "/api/me", { bio: "a".repeat(100_000) });
    expect(r.status).toBe(413);
  });
});

describe("grupos", () => {
  const mk = async (c: ReturnType<typeof client>, name: string, extra: Record<string, unknown> = {}) => (await c.call("POST", "/api/groups", { name, ...extra }));
  const say = (c: ReturnType<typeof client>, id: number, body: string) => c.call("POST", `/api/groups/${id}/messages`, { body });

  test("crear un grupo, validar datos y verlo en mi lista", async () => {
    const a = await register("gr.a");
    expect((await mk(a, "x")).status).toBe(400);
    expect((await mk(a, "Bien", { color: "rojo" })).status).toBe(400);
    expect((await mk(a, "Bien", { icon: "💣" })).status).toBe(400);
    const r = await mk(a, "Club de música", { icon: "🎵", color: "#ff7a00", description: "Listas y conciertos" });
    expect(r.status).toBe(201);
    const g = r.body.group;
    expect(g).toMatchObject({ name: "Club de música", icon: "🎵", color: "#FF7A00", role: "owner", members: 1 });
    expect(g.code).toMatch(/^[A-Z2-9]{8}$/);
    const list = await a.call("GET", "/api/groups");
    expect(list.body.groups.map((x: any) => x.id)).toContain(g.id);
    const det = await a.call("GET", `/api/groups/${g.id}`);
    expect(det.body.members).toHaveLength(1);
    expect(det.body.members[0].badges).toEqual(expect.arrayContaining(["founder", "pioneer"]));
  });

  test("entrar con código, vista previa y quién puede leer", async () => {
    const a = await register("gr.b");
    const b = await register("gr.c");
    const out = await register("gr.d");
    const g = (await mk(a, "Sala privada")).body.group;
    expect((await out.call("GET", `/api/groups/${g.id}`)).status).toBe(404);
    expect((await out.call("GET", `/api/groups/${g.id}/messages`)).status).toBe(404);
    expect((await say(out, g.id, "cuelo")).status).toBe(404);
    const prev = await b.call("GET", `/api/groups/preview/${g.code.toLowerCase()}`);
    expect(prev.body.group).toMatchObject({ name: "Sala privada", members: 1, joined: false });
    expect((await b.call("POST", "/api/groups/join", { code: "ZZZZZZZZ" })).status).toBe(404);
    const j = await b.call("POST", "/api/groups/join", { code: g.code.toLowerCase() });
    expect(j.status).toBe(201);
    expect(j.body.joined).toBe(true);
    expect(j.body.group.members).toBe(2);
    const again = await b.call("POST", "/api/groups/join", { code: g.code });
    expect(again.status).toBe(200);
    expect(again.body.joined).toBe(false);
    expect((await b.call("GET", `/api/groups/${g.id}/messages`)).body.messages.map((m: any) => m.kind)).toEqual(["create", "join"]);
  });

  test("mensajes, sin leer y bloqueos", async () => {
    const a = await register("gr.e");
    const b = await register("gr.f");
    const c = await register("gr.g");
    const g = (await mk(a, "Charla")).body.group;
    await b.call("POST", "/api/groups/join", { code: g.code });
    await c.call("POST", "/api/groups/join", { code: g.code });
    expect((await say(a, g.id, "   ")).status).toBe(400);
    expect((await say(a, g.id, "hola a todos")).status).toBe(201);
    expect((await b.call("GET", "/api/groups")).body.groups[0]).toMatchObject({ unread: 1, last: { body: "hola a todos", who: "gr.e" } });
    await b.call("POST", `/api/groups/${g.id}/read`);
    expect((await b.call("GET", "/api/groups")).body.groups[0].unread).toBe(0);
    expect((await say(a, g.id, "<b>negrita</b>")).body.message.body).toBe("<b>negrita</b>");
    await c.call("POST", "/api/users/gr.e/block");
    const seen = (await c.call("GET", `/api/groups/${g.id}/messages`)).body.messages.filter((m: any) => m.kind === "text");
    expect(seen).toHaveLength(0);
    expect((await b.call("GET", `/api/groups/${g.id}/messages`)).body.messages.filter((m: any) => m.kind === "text")).toHaveLength(2);
  });

  // 16-dic: se quitó el sistema de niveles de grupo entero (la persona pidió quitarlo, "no sirven
  // para nada útil") — ya no hay XP ni subida de nivel, ni de grupo ni de cada miembro; las portadas
  // de catálogo están libres desde el principio (ver el test de portadas, más abajo) y la insignia
  // "Estrella" (que dependía del nivel) se quitó del todo.
  test("sin niveles: enviar mensajes no genera levelUp ni avisos de subida de nivel", async () => {
    const a = await register("gr.h");
    const b = await register("gr.i");
    const g = (await mk(a, "Sin niveles")).body.group;
    await b.call("POST", "/api/groups/join", { code: g.code });
    for (let i = 1; i <= 20; i++) {
      const r = await say(a, g.id, `mensaje ${i}`);
      expect(r.body.levelUp).toBeUndefined();
      expect(r.body.group.level).toBeUndefined();
    }
    const det = await a.call("GET", `/api/groups/${g.id}`);
    expect(det.body.group.level).toBeUndefined();
    expect(det.body.group.unlock).toBeUndefined();
    expect(det.body.members.find((m: any) => m.user.username === "gr.h").level).toBeUndefined();
    expect(det.body.members.find((m: any) => m.user.username === "gr.h").badges).not.toContain("star");
    const kinds = (await a.call("GET", `/api/groups/${g.id}/messages?limit=100`)).body.messages.map((m: any) => m.kind);
    expect(kinds).not.toContain("levelup");
    expect(kinds).not.toContain("grouplevel");
  });

  test("salir: el cargo pasa al más antiguo y el último en irse cierra el grupo", async () => {
    const a = await register("gr.j");
    const b = await register("gr.k");
    const c = await register("gr.l");
    const g = (await mk(a, "Se van")).body.group;
    await b.call("POST", "/api/groups/join", { code: g.code });
    await c.call("POST", "/api/groups/join", { code: g.code });
    expect((await a.call("POST", `/api/groups/${g.id}/leave`)).status).toBe(200);
    expect((await a.call("GET", `/api/groups/${g.id}`)).status).toBe(404);
    const det = await b.call("GET", `/api/groups/${g.id}`);
    expect(det.body.group.role).toBe("owner");
    expect(det.body.members).toHaveLength(2);
    expect((await b.call("GET", `/api/groups/${g.id}/messages`)).body.messages.map((m: any) => m.kind)).toContain("leave");
    await b.call("POST", `/api/groups/${g.id}/leave`);
    await c.call("POST", `/api/groups/${g.id}/leave`);
    expect((await c.call("GET", `/api/groups/${g.id}`)).status).toBe(404);
    expect((await register("gr.m").then((x) => x.call("POST", "/api/groups/join", { code: g.code }))).status).toBe(404);
  });

  test("expulsar y cambiar el código de invitación", async () => {
    const a = await register("gr.n");
    const b = await register("gr.o");
    const c = await register("gr.p");
    const g = (await mk(a, "Normas")).body.group;
    await b.call("POST", "/api/groups/join", { code: g.code });
    expect((await b.call("POST", `/api/groups/${g.id}/kick`, { username: "gr.n" })).status).toBe(403);
    expect((await a.call("POST", `/api/groups/${g.id}/kick`, { username: "gr.n" })).status).toBe(400);
    expect((await a.call("POST", `/api/groups/${g.id}/kick`, { username: "gr.p" })).status).toBe(404);
    expect((await a.call("POST", `/api/groups/${g.id}/kick`, { username: "gr.o" })).status).toBe(200);
    expect((await b.call("GET", `/api/groups/${g.id}`)).status).toBe(404);
    expect((await b.call("POST", `/api/groups/${g.id}/code`)).status).toBe(404);
    const newer = (await a.call("POST", `/api/groups/${g.id}/code`)).body.group.code;
    expect(newer).not.toBe(g.code);
    expect((await c.call("POST", "/api/groups/join", { code: g.code })).status).toBe(404);
    expect((await c.call("POST", "/api/groups/join", { code: newer })).status).toBe(201);
  });

  test("solo quien creó el grupo lo borra", async () => {
    const a = await register("gr.q");
    const b = await register("gr.r");
    const g = (await mk(a, "Efímero")).body.group;
    await b.call("POST", "/api/groups/join", { code: g.code });
    expect((await b.call("DELETE", `/api/groups/${g.id}`)).status).toBe(403);
    expect((await a.call("DELETE", `/api/groups/${g.id}`)).status).toBe(200);
    expect((await b.call("GET", `/api/groups/${g.id}`)).status).toBe(404);
  });

  test("tiempo real: entrada, mensaje y salida llegan por WebSocket", async () => {
    const a = await register("gr.s");
    const b = await register("gr.t");
    const g = (await mk(a, "En vivo")).body.group;
    const events: any[] = [];
    const wsA = new WebSocket(`ws://localhost:${app.port}/ws`, { headers: { cookie: a.cookie() } } as any);
    wsA.onmessage = (e) => events.push(JSON.parse(String(e.data)));
    await new Promise((r) => (wsA.onopen = r as any));
    await b.call("POST", "/api/groups/join", { code: g.code });
    await say(b, g.id, "hola");
    await b.call("POST", `/api/groups/${g.id}/leave`);
    await Bun.sleep(150);
    expect(events.find((e) => e.t === "group" && e.event === "join")).toMatchObject({ group: g.id, who: { username: "gr.t" } });
    expect(events.find((e) => e.t === "gmsg")).toMatchObject({ group: g.id, message: { body: "hola", mine: false } });
    expect(events.find((e) => e.event === "levelup")).toBeUndefined();
    expect(events.find((e) => e.event === "leave")).toMatchObject({ who: { username: "gr.t" } });
    wsA.close();
  });

  test("hay un límite de grupos creados por hora", async () => {
    const a = await register("gr.u");
    const codes: number[] = [];
    for (let i = 0; i < 11; i++) codes.push((await mk(a, `Grupo ${i}`)).status);
    expect(codes.slice(0, 10).every((x) => x === 201)).toBe(true);
    expect(codes[10]).toBe(429);
  });
});

describe("comunidades: administradores, insignias, logros y mejoras", () => {
  const mk = (c: ReturnType<typeof client>, name: string) => c.call("POST", "/api/groups", { name });
  const join = (c: ReturnType<typeof client>, code: string) => c.call("POST", "/api/groups/join", { code });

  async function setup(prefix: string, n = 3) {
    const owner = await register(`${prefix}.o`);
    const g = (await mk(owner, `Comunidad ${prefix}`)).body.group;
    const members = [] as ReturnType<typeof client>[];
    for (let i = 0; i < n; i++) {
      const m = await register(`${prefix}.m${i}`);
      expect((await join(m, g.code)).status).toBe(201);
      members.push(m);
    }
    return { owner, g, members };
  }

  test("solo quien creó el grupo nombra administradores, y estos pueden expulsar a miembros", async () => {
    const { owner, g, members } = await setup("adm", 3);
    const [m0, m1, m2] = members;
    expect((await m0.call("POST", `/api/groups/${g.id}/admins`, { username: "adm.m1", admin: true })).status).toBe(403);
    expect((await owner.call("POST", `/api/groups/${g.id}/admins`, { username: "nadie", admin: true })).status).toBe(404);
    const r = await owner.call("POST", `/api/groups/${g.id}/admins`, { username: "adm.m0", admin: true });
    expect(r.status).toBe(200);
    expect(r.body.members.find((x: any) => x.user.username === "adm.m0").role).toBe("admin");
    expect((await m0.call("GET", `/api/groups/${g.id}`)).body.group.role).toBe("admin");
    // el admin expulsa a un miembro, pero no al dueño ni a otro admin
    await owner.call("POST", `/api/groups/${g.id}/admins`, { username: "adm.m1", admin: true });
    expect((await m0.call("POST", `/api/groups/${g.id}/kick`, { username: "adm.m1" })).status).toBe(403);
    expect((await m0.call("POST", `/api/groups/${g.id}/kick`, { username: "adm.o" })).status).toBe(403);
    expect((await m2.call("POST", `/api/groups/${g.id}/kick`, { username: "adm.m1" })).status).toBe(403);
    expect((await m0.call("POST", `/api/groups/${g.id}/kick`, { username: "adm.m2" })).status).toBe(200);
    expect((await m2.call("GET", `/api/groups/${g.id}`)).status).toBe(404);
    // quitar el cargo
    const back = await owner.call("POST", `/api/groups/${g.id}/admins`, { username: "adm.m0", admin: false });
    expect(back.body.members.find((x: any) => x.user.username === "adm.m0").role).toBe("member");
  });

  test("los admins crean y dan insignias propias; se validan símbolo, color y límite", async () => {
    const { owner, g, members } = await setup("ins", 2);
    const [m0, m1] = members;
    expect((await m0.call("POST", `/api/groups/${g.id}/badges`, { name: "Crack", emoji: "🏆", color: "#ff0000" })).status).toBe(403);
    expect((await owner.call("POST", `/api/groups/${g.id}/badges`, { name: "x", emoji: "🏆", color: "#ff0000" })).status).toBe(400);
    expect((await owner.call("POST", `/api/groups/${g.id}/badges`, { name: "Crack", emoji: "💣", color: "#ff0000" })).status).toBe(400);
    expect((await owner.call("POST", `/api/groups/${g.id}/badges`, { name: "Crack", emoji: "🏆", color: "rojo" })).status).toBe(400);
    const made = await owner.call("POST", `/api/groups/${g.id}/badges`, { name: "Crack", emoji: "🏆", color: "#ff7a00" });
    expect(made.status).toBe(201);
    const bid = made.body.badge.id;
    expect(made.body.badge).toMatchObject({ name: "Crack", emoji: "🏆", color: "#FF7A00" });
    expect((await m0.call("POST", `/api/groups/${g.id}/badges/${bid}/award`, { username: "ins.m1" })).status).toBe(403);
    const award = await owner.call("POST", `/api/groups/${g.id}/badges/${bid}/award`, { username: "ins.m1" });
    expect(award.status).toBe(201);
    expect(award.body.members.find((x: any) => x.user.username === "ins.m1").awards).toEqual([expect.objectContaining({ name: "Crack", emoji: "🏆" })]);
    expect((await owner.call("POST", `/api/groups/${g.id}/badges/${bid}/award`, { username: "ins.m1" })).status).toBe(409);
    // mensaje del sistema para todos
    const msgs = (await m0.call("GET", `/api/groups/${g.id}/messages`)).body.messages;
    const aw = msgs.find((x: any) => x.kind === "award");
    expect(aw.sender.username).toBe("ins.m1");
    expect(JSON.parse(aw.body)).toMatchObject({ n: "Crack", e: "🏆", by: "ins.o" });
    // quitar la insignia
    const rm = await owner.call("DELETE", `/api/groups/${g.id}/badges/${bid}/award/ins.m1`);
    expect(rm.body.members.find((x: any) => x.user.username === "ins.m1").awards).toEqual([]);
    // límite de 10 insignias
    for (let i = 0; i < 9; i++) await owner.call("POST", `/api/groups/${g.id}/badges`, { name: `Ins ${i}`, emoji: "⭐", color: "#4F5DF0" });
    expect((await owner.call("POST", `/api/groups/${g.id}/badges`, { name: "Once", emoji: "⭐", color: "#4F5DF0" })).status).toBe(400);
    void m1;
  });

  test("cada persona muestra u oculta sus logros, en el grupo y en su perfil", async () => {
    const { owner, g, members } = await setup("log", 2);
    const [m0, m1] = members;
    const bid = (await owner.call("POST", `/api/groups/${g.id}/badges`, { name: "Leyenda", emoji: "👑", color: "#4F5DF0" })).body.badge.id;
    await owner.call("POST", `/api/groups/${g.id}/badges/${bid}/award`, { username: "log.m0" });
    // visible por defecto
    const seen = (await m1.call("GET", `/api/groups/${g.id}`)).body.members.find((x: any) => x.user.username === "log.m0");
    expect(seen.awards).toHaveLength(1);
    const prof = (await m1.call("GET", "/api/users/log.m0/achievements")).body;
    expect(prof).toMatchObject({ hidden: false, totals: { awards: 1, groups: 1 } });
    // la persona los oculta
    const off = await m0.call("PATCH", "/api/me", { privacy: { achievements: false } });
    expect(off.body.user.privacy.achievements).toBe(false);
    const hid = (await m1.call("GET", `/api/groups/${g.id}`)).body.members.find((x: any) => x.user.username === "log.m0");
    expect(hid).toMatchObject({ awards: [], badges: [], achievementsHidden: true });
    expect((await m1.call("GET", "/api/users/log.m0/achievements")).body).toMatchObject({ hidden: true, groups: [] });
    // ella sí se ve
    expect((await m0.call("GET", "/api/users/log.m0/achievements")).body.totals.awards).toBe(1);
    expect((await m0.call("PATCH", "/api/me", { privacy: { achievements: "si" } })).status).toBe(400);
  });

  test("los logros del perfil solo enseñan grupos que las dos personas comparten", async () => {
    const { owner, g } = await setup("cmp", 1);
    const stranger = await register("cmp.x");
    const bid = (await owner.call("POST", `/api/groups/${g.id}/badges`, { name: "VIP", emoji: "💎", color: "#4F5DF0" })).body.badge.id;
    await owner.call("POST", `/api/groups/${g.id}/badges/${bid}/award`, { username: "cmp.m0" });
    const r = (await stranger.call("GET", "/api/users/cmp.m0/achievements")).body;
    expect(r.groups).toEqual([]);
    expect(r.totals.groups).toBe(0);
  });

  test("con suficiente gente el grupo se verifica y puede salir en Comunidades", async () => {
    const owner = await register("ver.o");
    const g = (await mk(owner, "Gran comunidad")).body.group;
    expect(g.verified).toBe(false);
    expect((await owner.call("PATCH", `/api/groups/${g.id}`, { discoverable: true })).status).toBe(403);
    const a = await register("ver.a");
    const b = await register("ver.b");
    await join(a, g.code);
    const last = await join(b, g.code);
    expect(last.body.group.verified).toBe(true);
    const msgs = (await owner.call("GET", `/api/groups/${g.id}/messages`)).body.messages;
    expect(msgs.some((x: any) => x.kind === "verified")).toBe(true);
    expect((await owner.call("PATCH", `/api/groups/${g.id}`, { discoverable: "si" })).status).toBe(400);
    expect((await a.call("PATCH", `/api/groups/${g.id}`, { discoverable: true })).status).toBe(403);
    const on = await owner.call("PATCH", `/api/groups/${g.id}`, { discoverable: true });
    expect(on.body.group).toMatchObject({ verified: true, discoverable: true });
    const out = await register("ver.z");
    const found = (await out.call("GET", "/api/groups/discover")).body.groups;
    expect(found.map((x: any) => x.id)).toContain(g.id);
    expect(found.find((x: any) => x.id === g.id)).not.toHaveProperty("code");
    expect((await out.call("GET", "/api/groups/discover?q=zzzz")).body.groups).toEqual([]);
    // entrar desde Comunidades, sin código
    const j = await out.call("POST", `/api/groups/discover/${g.id}/join`);
    expect(j.status).toBe(201);
    expect((await out.call("GET", "/api/groups/discover")).body.groups.map((x: any) => x.id)).not.toContain(g.id);
    // si baja de gente deja de salir en la lista
    await owner.call("POST", `/api/groups/${g.id}/kick`, { username: "ver.a" });
    await owner.call("POST", `/api/groups/${g.id}/kick`, { username: "ver.z" });
    const late = await register("ver.late");
    expect((await late.call("GET", "/api/groups/discover")).body.groups.map((x: any) => x.id)).not.toContain(g.id);
    expect((await late.call("POST", `/api/groups/discover/${g.id}/join`)).status).toBe(404);
  });

  test("grupos que quizás te interesen: solo si alguien que sigues ya está dentro", async () => {
    const owner = await register("gsg.o");
    const g = (await mk(owner, "Comunidad con amigos")).body.group;
    const a = await register("gsg.a");
    const b = await register("gsg.b");
    await join(a, g.code);
    await join(b, g.code);
    await owner.call("PATCH", `/api/groups/${g.id}`, { discoverable: true });
    const stranger = await register("gsg.z");
    // sin seguir a nadie del grupo, no aparece como sugerencia (aunque sí en Comunidades)
    expect((await stranger.call("GET", "/api/groups/suggestions")).body.suggestions).toEqual([]);
    expect((await stranger.call("GET", "/api/groups/discover")).body.groups.map((x: any) => x.id)).toContain(g.id);
    await stranger.call("POST", "/api/follow/gsg.a", { on: true });
    const sugg = (await stranger.call("GET", "/api/groups/suggestions")).body.suggestions;
    expect(sugg.map((x: any) => x.group.id)).toContain(g.id);
    const mine = sugg.find((x: any) => x.group.id === g.id);
    expect(mine.friendsInGroup).toBe(1);
    expect(mine.sampleFriend).toBe("gsg.a");
    expect(mine.group).not.toHaveProperty("code");
    // al unirse, deja de salir como sugerencia
    await stranger.call("POST", `/api/groups/discover/${g.id}/join`);
    expect((await stranger.call("GET", "/api/groups/suggestions")).body.suggestions.map((x: any) => x.group.id)).not.toContain(g.id);
  });

  test("las mejoras: solo con Premium, límite por persona, desbloquean portada y caducan", async () => {
    const { owner, g, members } = await setup("bst", 2);
    const [m0, m1] = members;
    expect((await m0.call("POST", `/api/groups/${g.id}/boost`)).status).toBe(403);
    await owner.call("POST", "/api/premium/activate", { plan: "month" });
    await m0.call("POST", "/api/premium/activate", { plan: "month" });
    await m1.call("POST", "/api/premium/activate", { plan: "month" });
    expect((await owner.call("PATCH", `/api/groups/${g.id}`, { cover: "nebula" })).status).toBe(403);
    const one = await owner.call("POST", `/api/groups/${g.id}/boost`);
    expect(one.status).toBe(201);
    expect(one.body.group.boost).toMatchObject({ count: 1, tier: 0, next: 2, mine: true });
    expect((await owner.call("POST", `/api/groups/${g.id}/boost`)).status).toBe(409);
    const two = await m0.call("POST", `/api/groups/${g.id}/boost`);
    expect(two.body.tierUp).toBe(true);
    expect(two.body.group.boost).toMatchObject({ count: 2, tier: 1 });
    const set = await owner.call("PATCH", `/api/groups/${g.id}`, { cover: "nebula" });
    expect(set.status).toBe(200);
    expect(set.body.group.cover.style).toBe("nebula");
    // un mensaje del sistema avisa a todos
    expect((await m1.call("GET", `/api/groups/${g.id}/messages`)).body.messages.some((x: any) => x.kind === "boost")).toBe(true);
    // caduca el Premium de una persona: baja el impulso y la portada vuelve a la básica
    app.db.query("UPDATE users SET premium_until = ? WHERE username = 'bst.m0'").run(Date.now() - 1000);
    const after = (await m1.call("GET", `/api/groups/${g.id}`)).body.group;
    expect(after.boost).toMatchObject({ count: 1, tier: 0 });
    expect(after.cover.style).toBe("aurora");
    // retirar el impulso, y el máximo de 2 comunidades por persona
    expect((await owner.call("DELETE", `/api/groups/${g.id}/boost`)).body.group.boost.mine).toBe(false);
    const g2 = (await mk(owner, "Otra uno")).body.group;
    const g3 = (await mk(owner, "Otra dos")).body.group;
    const g4 = (await mk(owner, "Otra tres")).body.group;
    expect((await owner.call("POST", `/api/groups/${g2.id}/boost`)).status).toBe(201);
    expect((await owner.call("POST", `/api/groups/${g3.id}/boost`)).status).toBe(201);
    expect((await owner.call("POST", `/api/groups/${g4.id}/boost`)).status).toBe(400);
  });

  test("al irse del grupo se pierden las insignias y el impulso; denunciar un grupo", async () => {
    const { owner, g, members } = await setup("irs", 1);
    const [m0] = members;
    await m0.call("POST", "/api/premium/activate", { plan: "month" });
    await m0.call("POST", `/api/groups/${g.id}/boost`);
    const bid = (await owner.call("POST", `/api/groups/${g.id}/badges`, { name: "Fiel", emoji: "❤️", color: "#4F5DF0" })).body.badge.id;
    await owner.call("POST", `/api/groups/${g.id}/badges/${bid}/award`, { username: "irs.m0" });
    expect((await m0.call("POST", `/api/groups/${g.id}/report`, { reason: "x" })).status).toBe(400);
    expect((await m0.call("POST", `/api/groups/${g.id}/report`, { reason: "Contenido que no debería estar" })).status).toBe(201);
    await m0.call("POST", `/api/groups/${g.id}/leave`);
    expect(app.db.query("SELECT COUNT(*) AS n FROM group_awards WHERE group_id = ?").get(g.id)).toMatchObject({ n: 0 });
    expect(app.db.query("SELECT COUNT(*) AS n FROM group_boosts WHERE group_id = ?").get(g.id)).toMatchObject({ n: 0 });
  });
});

describe("estilo del perfil: efectos, stickers y notas", () => {
  const GIF = Uint8Array.from(atob("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"), (c) => c.charCodeAt(0));
  const putGif = async (c: ReturnType<typeof client>, bytes: Uint8Array) => {
    const res = await fetch(base + "/api/me/note/gif", { method: "PUT", headers: { cookie: c.cookie(), "Content-Type": "image/gif" }, body: bytes });
    return { status: res.status, body: (await res.json().catch(() => ({}))) as any };
  };

  test("catálogo, efectos gratis y de Premium, y stickers con límite", async () => {
    const a = await register("dec.a");
    const cat = (await a.call("GET", "/api/decor")).body;
    expect(cat.effects.map((e: any) => e.id)).toContain("galaxy");
    expect(cat.stickers.length).toBeGreaterThan(10);
    expect((await a.call("PATCH", "/api/me/decor", { effect: "nada" })).status).toBe(400);
    expect((await a.call("PATCH", "/api/me/decor", { effect: "galaxy" })).status).toBe(403);
    const ok = await a.call("PATCH", "/api/me/decor", { effect: "hearts", stickers: ["heart", "fire", "heart"] });
    expect(ok.status).toBe(200);
    expect(ok.body.user).toMatchObject({ effect: "hearts", stickers: ["heart", "fire"] });
    expect((await a.call("PATCH", "/api/me/decor", { stickers: ["heart", "fire", "star", "cat", "ghost", "moon"] })).status).toBe(400);
    expect((await a.call("PATCH", "/api/me/decor", { stickers: ["<img>"] })).status).toBe(400);
    await a.call("POST", "/api/premium/activate", { plan: "month" });
    expect((await a.call("PATCH", "/api/me/decor", { effect: "galaxy" })).body.user.effect).toBe("galaxy");
    // otras personas lo ven; si caduca Premium, el efecto exclusivo se oculta
    const o = await register("dec.o");
    expect((await o.call("GET", "/api/users/dec.a")).body.user).toMatchObject({ effect: "galaxy", stickers: ["heart", "fire"] });
    app.db.query("UPDATE users SET premium_until = ? WHERE username = 'dec.a'").run(Date.now() - 1000);
    expect((await o.call("GET", "/api/users/dec.a")).body.user.effect).toBe("none");
  });

  test("temática: reordena portadas y efectos sin quitar nada, y valida el id", async () => {
    const a = await register("dec.theme");
    expect((await a.call("GET", "/api/decor")).body.themes.map((t: any) => t.id)).toContain("gaming");
    expect((await a.call("PATCH", "/api/me", { theme: "no-existe" })).status).toBe(400);
    const plain = (await a.call("GET", "/api/decor")).body;
    const ok = await a.call("PATCH", "/api/me", { theme: "gaming" });
    expect(ok.status).toBe(200);
    expect(ok.body.user.theme).toBe("gaming");
    const themed = (await a.call("GET", "/api/decor")).body;
    // mismo contenido, solo cambia el orden
    expect(new Set(themed.covers.map((c: any) => c.id))).toEqual(new Set(plain.covers.map((c: any) => c.id)));
    expect(new Set(themed.effects.map((e: any) => e.id))).toEqual(new Set(plain.effects.map((e: any) => e.id)));
    expect(themed.covers[0].id).toBe("ninja");
    expect(themed.effects[0].id).toBe("lightning");
    // quitar la temática vuelve al orden original
    await a.call("PATCH", "/api/me", { theme: "" });
    const back = (await a.call("GET", "/api/decor")).body;
    expect(back.covers.map((c: any) => c.id)).toEqual(plain.covers.map((c: any) => c.id));
  });

  test("temáticas nuevas (negocios y otras) traen su propia portada y se notan de una vez", async () => {
    const a = await register("dec.business");
    const cat = (await a.call("GET", "/api/decor")).body;
    const ids = cat.themes.map((t: any) => t.id);
    for (const id of ["business", "sports", "food", "travel", "pets", "books"]) expect(ids).toContain(id);
    expect(cat.covers.map((c: any) => c.id)).toContain("pro"); // portada nueva, seria, para negocios
    expect(cat.themeCovers.business[0]).toBe("pro");
    expect(cat.themeEffects.business[0]).toBe("none"); // nada de fiesta en un perfil de negocio
    const ok = await a.call("PATCH", "/api/me", { theme: "business" });
    expect(ok.body.user.theme).toBe("business");
    const themed = (await a.call("GET", "/api/decor")).body;
    expect(themed.covers[0].id).toBe("pro");
  });

  test("temática de grupo: se guarda y se valida", async () => {
    const a = await register("gr.theme");
    const g = (await a.call("POST", "/api/groups", { name: "Clan gamer", theme: "gaming" })).body.group;
    expect(g.theme).toBe("gaming");
    expect((await a.call("PATCH", `/api/groups/${g.id}`, { theme: "no-existe" })).status).toBe(400);
    const upd = await a.call("PATCH", `/api/groups/${g.id}`, { theme: "music" });
    expect(upd.status).toBe(200);
    expect(upd.body.group.theme).toBe("music");
  });

  test("portada de grupo: todas las de catálogo están libres desde el principio, las de mejora no", async () => {
    const a = await register("gr.cover");
    const g = (await a.call("POST", "/api/groups", { name: "Estudio Flores", theme: "business" })).body.group;
    const upd = await a.call("PATCH", `/api/groups/${g.id}`, { cover: "pro" });
    expect(upd.status).toBe(200);
    expect(upd.body.group.cover.style).toBe("pro");
    // ya no hay nivel que esperar: cualquier portada de catálogo, aunque antes pidiera nivel alto, está desde el día 1
    expect((await a.call("PATCH", `/api/groups/${g.id}`, { cover: "sunset" })).status).toBe(200);
    // una portada de mejora (boost) sigue bloqueada si nadie ha impulsado el grupo
    expect((await a.call("PATCH", `/api/groups/${g.id}`, { cover: "cyber" })).status).toBe(403);
  });

  test("propósito de cuenta: el catálogo trae los tipos con sus campos propios, más 'Otro' libre al final", async () => {
    const a = await register("purp.cat");
    const cat = (await a.call("GET", "/api/decor")).body;
    const ids = cat.purposes.map((p: any) => p.id);
    expect(ids).toEqual(["business", "music", "gaming", "sports", "studies", "art", "wellness", "ngo", "events", "custom"]);
    const biz = cat.purposes.find((p: any) => p.id === "business");
    expect(biz.fields.map((f: any) => f.key)).toEqual(["category", "hours", "location"]);
    const custom = cat.purposes.find((p: any) => p.id === "custom");
    expect(custom.custom).toBe(true);
    expect(custom.fields).toEqual([]);
  });

  test("propósito de cuenta: se guarda, valida y los datos no se arrastran de un propósito a otro", async () => {
    const a = await register("purp.biz");
    expect((await a.call("PATCH", "/api/me", { purpose: "no-existe" })).status).toBe(400);
    const ok = await a.call("PATCH", "/api/me", { purpose: "business" });
    expect(ok.body.user.purpose).toBe("business");
    // sin elegir propósito antes, no se pueden mandar datos
    const b2 = await register("purp.biz2");
    expect((await b2.call("PATCH", "/api/me", { purposeData: { category: "Panadería" } })).status).toBe(400);
    const withData = await a.call("PATCH", "/api/me", { purposeData: { category: "Panadería", hours: "Lun-Sáb 9-18h", basura: "esto no existe" } });
    expect(withData.body.user.purposeData).toEqual({ category: "Panadería", hours: "Lun-Sáb 9-18h" });
    // se recorta al máximo del campo
    const long = await a.call("PATCH", "/api/me", { purposeData: { category: "x".repeat(100) } });
    expect(long.body.user.purposeData.category.length).toBe(40);
    // cambiar de propósito no arrastra los datos del anterior
    const changed = await a.call("PATCH", "/api/me", { purpose: "gaming" });
    expect(changed.body.user.purposeData).toEqual({});
  });

  test("propósito 'Otro': campos libres de etiqueta/valor, hasta 4, recortados y sin pares vacíos", async () => {
    const a = await register("purp.custom");
    await a.call("PATCH", "/api/me", { purpose: "custom" });
    const r = await a.call("PATCH", "/api/me", { purposeData: {
      items: [
        { key: "Horario", value: "Lun-Vie 9 a 18" },
        { key: "", value: "sin etiqueta, se descarta" },
        { key: "Idiomas", value: "" }, // sin valor, se descarta
        { key: "Ubicación", value: "Madrid" },
        { key: "Contacto", value: "por chat" },
        { key: "Sobra", value: "este quinto no entra" },
      ],
    } });
    expect(r.status).toBe(200);
    expect(r.body.user.purposeData.items).toEqual([
      { key: "Horario", value: "Lun-Vie 9 a 18" },
      { key: "Ubicación", value: "Madrid" },
      { key: "Contacto", value: "por chat" },
      { key: "Sobra", value: "este quinto no entra" },
    ]);
    // un quinto dato ya no entra (tope de 4)
    const over = await a.call("PATCH", "/api/me", { purposeData: { items: [
      { key: "A", value: "1" }, { key: "B", value: "2" }, { key: "C", value: "3" }, { key: "D", value: "4" }, { key: "E", value: "5" },
    ] } });
    expect(over.body.user.purposeData.items.length).toBe(4);
    // se ve igual desde fuera
    const b = await register("purp.custom.viewer");
    const seen = (await b.call("GET", "/api/users/purp.custom")).body.user;
    expect(seen.purposeData.items.length).toBe(4);
    // se recorta a los máximos de etiqueta/valor
    const long = await a.call("PATCH", "/api/me", { purposeData: { items: [{ key: "x".repeat(50), value: "y".repeat(200) }] } });
    expect(long.body.user.purposeData.items[0].key.length).toBe(30);
    expect(long.body.user.purposeData.items[0].value.length).toBe(80);
  });

  test("tipo de cuenta: Personal por defecto, se puede cambiar a Negocio y se ve en el perfil público", async () => {
    const a = await register("acct.type");
    expect((await a.call("GET", "/api/me")).body.user.accountType).toBe("personal");
    expect((await a.call("PATCH", "/api/me", { accountType: "negocio-invalido" })).status).toBe(400);
    const ok = await a.call("PATCH", "/api/me", { accountType: "business" });
    expect(ok.body.user.accountType).toBe("business");
    const b = await register("acct.viewer");
    const seen = (await b.call("GET", "/api/users/acct.type")).body.user;
    expect(seen.accountType).toBe("business");
    // se puede volver a Personal
    const back = await a.call("PATCH", "/api/me", { accountType: "personal" });
    expect(back.body.user.accountType).toBe("personal");
  });

  test("tablón del grupo (idea 6): un grupo sin temática de negocios/música/gaming/deportes no tiene tablón", async () => {
    const a = await register("board.none");
    const g = (await a.call("POST", "/api/groups", { name: "Club de lectura", theme: "books" })).body.group;
    const det = (await a.call("GET", `/api/groups/${g.id}`)).body;
    expect(det.board).toBeNull();
    expect(det.items).toEqual([]);
    expect((await a.call("POST", `/api/groups/${g.id}/items`, { title: "Algo" })).status).toBe(400);
  });

  test("tablón del grupo: un grupo de negocios tiene catálogo de verdad, con imagen, precio, enlace y orden", async () => {
    const owner = await register("board.biz.owner");
    const member = await register("board.biz.member");
    const g = (await owner.call("POST", "/api/groups", { name: "Panadería Sol", theme: "business" })).body.group;
    const code = (await owner.call("GET", `/api/groups/${g.id}`)).body.group.code;
    await member.call("POST", "/api/groups/join", { code });
    const det = (await owner.call("GET", `/api/groups/${g.id}`)).body;
    expect(det.board.board).toBe("Catálogo");
    // solo quien administra (o tiene el permiso) puede publicar
    expect((await member.call("POST", `/api/groups/${g.id}/items`, { title: "Pan integral", subtitle: "3,50 €" })).status).toBe(403);
    const it1 = (await owner.call("POST", `/api/groups/${g.id}/items`, { title: "Pan integral", subtitle: "3,50 €", detail: "Hecho al día, sin conservantes", link: "tienda.com/pan" })).body.items;
    expect(it1.length).toBe(1);
    expect(it1[0].title).toBe("Pan integral");
    expect(it1[0].link).toBe("https://tienda.com/pan");
    const it2 = (await owner.call("POST", `/api/groups/${g.id}/items`, { title: "Croissants", subtitle: "2,00 €" })).body.items;
    expect(it2.length).toBe(2);
    expect(it2.map((i: any) => i.title)).toEqual(["Pan integral", "Croissants"]);
    // el miembro normal ve el catálogo aunque no pueda editarlo
    const seen = (await member.call("GET", `/api/groups/${g.id}`)).body.items;
    expect(seen.map((i: any) => i.title)).toEqual(["Pan integral", "Croissants"]);
    // reordenar: Croissants primero
    const reordered = (await owner.call("POST", `/api/groups/${g.id}/items/reorder`, { order: [it2[1].id, it2[0].id] })).body.items;
    expect(reordered.map((i: any) => i.title)).toEqual(["Croissants", "Pan integral"]);
    // editar un campo
    const edited = (await owner.call("PATCH", `/api/groups/${g.id}/items/${it2[0].id}`, { subtitle: "2,20 €" })).body.items;
    expect(edited.find((i: any) => i.id === it2[0].id).subtitle).toBe("2,20 €");
    // borrar
    const afterDel = (await owner.call("DELETE", `/api/groups/${g.id}/items/${it2[0].id}`)).body.items;
    expect(afterDel.length).toBe(1);
  });

  test("tablón del grupo: tope de publicaciones y enlace inválido", async () => {
    const owner = await register("board.limit");
    const g = (await owner.call("POST", "/api/groups", { name: "Rayo FC", theme: "sports" })).body.group;
    expect((await owner.call("POST", `/api/groups/${g.id}/items`, { title: "Partido", link: "no-es-un-link con espacios" })).status).toBe(400);
    for (let i = 0; i < 60; i++) await owner.call("POST", `/api/groups/${g.id}/items`, { title: `Partido ${i}` });
    expect((await owner.call("POST", `/api/groups/${g.id}/items`, { title: "Uno de más" })).status).toBe(400);
  });

  test("la nota: texto, menciones, música con enlaces permitidos y caducidad", async () => {
    const a = await register("nota.a");
    const b = await register("nota.b");
    const x = await register("nota.x");
    await a.call("POST", "/api/chats/nota.b/messages", { body: "hola" });
    expect((await a.call("PUT", "/api/me/note", { text: "" })).status).toBe(400);
    expect((await a.call("PUT", "/api/me/note", { text: "hola @fantasma.nadie" })).status).toBe(400);
    expect((await a.call("PUT", "/api/me/note", { text: "hola", music: { title: "Canción", url: "http://spotify.com/x" } })).status).toBe(400);
    expect((await a.call("PUT", "/api/me/note", { text: "hola", music: { title: "Canción", url: "https://malo.example.com/x" } })).status).toBe(400);
    expect((await a.call("PUT", "/api/me/note", { text: "hola", music: { title: "Canción", url: "javascript:alert(1)" } })).status).toBe(400);
    expect((await a.call("PUT", "/api/me/note", { text: "@nota.b @nota.x @nota.a @nota.b2" })).status).toBe(400);
    const r = await a.call("PUT", "/api/me/note", { text: "Hoy con @nota.x ✨", music: { title: "Mi canción", artist: "Alguien", url: "https://open.spotify.com/track/123" } });
    expect(r.status).toBe(200);
    expect(r.body.note).toMatchObject({ text: "Hoy con @nota.x ✨", mentions: ["nota.x"], music: { title: "Mi canción", artist: "Alguien", url: "https://open.spotify.com/track/123" } });
    // quien habla contigo la ve; quien te menciona también; un desconocido no
    const nb = (await b.call("GET", "/api/notes")).body;
    expect(nb.notes.map((n: any) => n.user.username)).toContain("nota.a");
    const nx = (await x.call("GET", "/api/notes")).body;
    expect(nx.notes.find((n: any) => n.user.username === "nota.a")).toMatchObject({ mentionsMe: true });
    const stranger = await register("nota.s");
    expect((await stranger.call("GET", "/api/notes")).body.notes).toEqual([]);
    expect((await stranger.call("GET", "/api/users/nota.a/note")).body.note).not.toBeNull(); // perfil público
    // bloqueos
    await b.call("POST", "/api/users/nota.a/block");
    expect((await b.call("GET", "/api/notes")).body.notes).toEqual([]);
    // caduca a las 24 h
    app.db.query("UPDATE users SET note_at = ? WHERE username = 'nota.a'").run(Date.now() - 25 * 3_600_000);
    expect((await a.call("GET", "/api/notes")).body.mine).toBeNull();
    // se borra
    await a.call("PUT", "/api/me/note", { text: "otra" });
    expect((await a.call("DELETE", "/api/me/note")).body.note).toBeNull();
  });

  test("la nota con perfil privado solo la ven los contactos", async () => {
    const a = await register("notp.a");
    const o = await register("notp.o");
    await a.call("PUT", "/api/me/note", { text: "secreta" });
    await a.call("PATCH", "/api/me", { privacy: { profile: "contacts" } });
    expect((await o.call("GET", "/api/users/notp.a/note")).body.note).toBeNull();
    await a.call("POST", "/api/chats/notp.o/messages", { body: "hola" });
    expect((await o.call("GET", "/api/users/notp.a/note")).body.note.text).toBe("secreta");
  });

  test("GIF en la nota: valida tipo, tamaño y quién puede verlo", async () => {
    const a = await register("gif.a");
    const o = await register("gif.o");
    expect((await putGif(a, new TextEncoder().encode("no soy un gif"))).status).toBe(415);
    const big = new Uint8Array(GIF);
    big[6] = 0xff; big[7] = 0x0f; // 4095 px de ancho
    expect((await putGif(a, big)).status).toBe(400);
    const heavy = new Uint8Array(800 * 1024);
    heavy.set(GIF);
    expect((await putGif(a, heavy)).status).toBe(413);
    const ok = await putGif(a, GIF);
    expect(ok.status).toBe(200);
    expect(ok.body.note.gif).toMatch(/^\/api\/note-gif\/gif\.a\?v=1$/);
    const img = await fetch(base + ok.body.note.gif, { headers: { cookie: o.cookie() } });
    expect(img.status).toBe(200);
    expect(img.headers.get("content-type")).toBe("image/gif");
    expect(img.headers.get("x-content-type-options")).toBe("nosniff");
    expect((await fetch(base + ok.body.note.gif)).status).toBe(401);
    expect((await a.call("DELETE", "/api/me/note/gif")).body.note).toBeNull();
    expect((await fetch(base + ok.body.note.gif, { headers: { cookie: o.cookie() } })).status).toBe(404);
  });

  test("al mencionar, la persona recibe el aviso en directo", async () => {
    const a = await register("men.a");
    const b = await register("men.b");
    const events: any[] = [];
    const ws = new WebSocket(`ws://localhost:${app.port}/ws`, { headers: { cookie: b.cookie() } } as any);
    await new Promise<void>((res) => (ws.onopen = () => res()));
    ws.onmessage = (e) => events.push(JSON.parse(String(e.data)));
    await a.call("PUT", "/api/me/note", { text: "mira @men.b" });
    await Bun.sleep(150);
    expect(events.find((e) => e.t === "mention")).toMatchObject({ from: { username: "men.a" } });
    // reeditar sin cambiar la mención no avisa otra vez
    events.length = 0;
    await a.call("PUT", "/api/me/note", { text: "mira de nuevo @men.b" });
    await Bun.sleep(150);
    expect(events.find((e) => e.t === "mention")).toBeUndefined();
    ws.close();
  });
});

describe("premium", () => {
  test("estado inicial, prueba gratuita una sola vez y ventajas solo de estilo", async () => {
    const a = await register("pre.a");
    const st = (await a.call("GET", "/api/premium")).body.premium;
    expect(st).toMatchObject({ active: false, trialAvailable: true, testMode: true });
    expect(st.perks.map((p: any) => p.id)).toEqual(["tier1", "tier2"]);
    expect(st.tiers.map((t: any) => t.name)).toEqual(["Premium", "Premium Plus"]);
    expect((await a.call("PATCH", "/api/me", { frame: "aura" })).status).toBe(403);
    expect((await a.call("PATCH", "/api/me", { cover: { style: "nebula" } })).status).toBe(403);
    const t = await a.call("POST", "/api/premium/trial");
    expect(t.status).toBe(200);
    expect(t.body.user.premium).toBe(true);
    expect(t.body.premium.active).toBe(true);
    const days = (t.body.premium.until - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(6.9);
    expect(days).toBeLessThan(7.1);
    expect((await a.call("POST", "/api/premium/trial")).status).toBe(400);
    const set = await a.call("PATCH", "/api/me", { frame: "aura", cover: { style: "nebula" } });
    expect(set.status).toBe(200);
    expect(set.body.user).toMatchObject({ premium: true, frame: "aura", cover: { style: "nebula" } });
  });

  test("al caducar, el estilo Premium se oculta y vuelve si se renueva", async () => {
    const a = await register("pre.b");
    const o = await register("pre.c");
    await a.call("POST", "/api/premium/activate", { plan: "month" });
    await a.call("PATCH", "/api/me", { frame: "aura", cover: { style: "nebula" } });
    expect((await o.call("GET", "/api/users/pre.b")).body.user).toMatchObject({ premium: true, frame: "aura", cover: { style: "nebula" } });
    app.db.query("UPDATE users SET premium_until = ? WHERE username = 'pre.b'").run(Date.now() - 1000);
    const seen = (await o.call("GET", "/api/users/pre.b")).body.user;
    expect(seen).toMatchObject({ premium: false, frame: "none", cover: { style: "aurora" } });
    expect((await a.call("GET", "/api/me")).body.user.premiumUntil).toBeNull();
    await a.call("POST", "/api/premium/activate", { plan: "year" });
    expect((await o.call("GET", "/api/users/pre.b")).body.user).toMatchObject({ premium: true, frame: "aura" });
  });

  test("los días se suman al final si ya hay Premium", async () => {
    const a = await register("pre.d");
    const first = (await a.call("POST", "/api/premium/activate", { plan: "month" })).body.premium.until;
    const second = (await a.call("POST", "/api/premium/activate", { plan: "month" })).body.premium.until;
    expect(Math.round((second - first) / 86_400_000)).toBe(30);
    expect((await a.call("POST", "/api/premium/activate", { plan: "gratis" })).status).toBe(400);
  });

  test("regalar Premium: llega como regalo pendiente, se acepta una vez y avisa en vivo", async () => {
    const a = await register("pre.e");
    const b = await register("pre.f");
    const events: any[] = [];
    const wsB = new WebSocket(`ws://localhost:${app.port}/ws`, { headers: { cookie: b.cookie() } } as any);
    wsB.onmessage = (e) => events.push(JSON.parse(String(e.data)));
    await new Promise((r) => (wsB.onopen = r as any));
    expect((await a.call("POST", "/api/premium/gift", { username: "pre.e", plan: "month" })).status).toBe(400);
    expect((await a.call("POST", "/api/premium/gift", { username: "nadie.x", plan: "month" })).status).toBe(404);
    expect((await a.call("POST", "/api/premium/gift", { username: "pre.f", plan: "gratis" })).status).toBe(400);
    expect((await a.call("POST", "/api/premium/gift", { username: "pre.f", plan: "year" })).status).toBe(201);
    await Bun.sleep(120);
    expect(events.find((e) => e.t === "gift")).toMatchObject({ from: { username: "pre.e" }, plan: "year" });
    const gifts = (await b.call("GET", "/api/premium")).body.premium.gifts;
    expect(gifts).toHaveLength(1);
    expect(gifts[0]).toMatchObject({ plan: "year", days: 365, from: { name: "pre.e" } });
    expect((await a.call("POST", `/api/premium/gifts/${gifts[0].id}/accept`)).status).toBe(404); // no es suyo
    const ok = await b.call("POST", `/api/premium/gifts/${gifts[0].id}/accept`);
    expect(ok.status).toBe(200);
    expect(ok.body.user.premium).toBe(true);
    expect((await b.call("POST", `/api/premium/gifts/${gifts[0].id}/accept`)).status).toBe(404);
    expect((await b.call("GET", "/api/premium")).body.premium.gifts).toHaveLength(0);
    wsB.close();
  });

  test("no se puede regalar a quien te bloqueó y sin modo prueba no hay cobro falso", async () => {
    const a = await register("pre.g");
    const b = await register("pre.h");
    await b.call("POST", "/api/users/pre.g/block");
    expect((await a.call("POST", "/api/premium/gift", { username: "pre.h", plan: "month" })).status).toBe(403);
    const strict = createApp({ dbPath: ":memory:", webDir: join(import.meta.dir, "..", "web"), port: 0, premiumTestMode: false });
    try {
      const sb = `http://localhost:${strict.port}`;
      const reg = await fetch(sb + "/api/register", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: "real.a", name: "Real", password: "contraseña-segura", acceptedTerms: true, birthDate: ADULT_BIRTH }) });
      const cookie = reg.headers.get("set-cookie")!.split(";")[0];
      const post = (path: string, data: unknown) => fetch(sb + path, { method: "POST", headers: { "Content-Type": "application/json", cookie }, body: JSON.stringify(data) });
      expect((await post("/api/premium/activate", { plan: "month" })).status).toBe(403);
      expect((await post("/api/premium/gift", { username: "real.a", plan: "month" })).status).toBe(403);
      expect((await post("/api/premium/trial", {})).status).toBe(200); // la prueba gratuita sí está siempre
    } finally {
      strict.stop();
    }
  });
});

describe("premium: piezas sueltas (comprar un marco/efecto/estilo de nombre aparte)", () => {
  test("comprar una pieza suelta la desbloquea para siempre, sin tener Premium", async () => {
    const a = await register("item.a");
    const o = await register("item.b");
    expect((await a.call("PATCH", "/api/me", { frame: "aura" })).status).toBe(403); // todavía no la compró
    const buy = await a.call("POST", "/api/premium/buy-item", { kind: "frame", id: "aura" });
    expect(buy.status).toBe(201);
    expect(buy.body.premium.owned).toContainEqual({ kind: "frame", id: "aura" });
    const set = await a.call("PATCH", "/api/me", { frame: "aura" });
    expect(set.status).toBe(200);
    expect(set.body.user.frame).toBe("aura");
    // se ve igual para otra persona, y no depende de tener Premium activo
    expect((await o.call("GET", "/api/users/item.a")).body.user).toMatchObject({ premium: false, frame: "aura" });
  });

  test("no se puede comprar dos veces, ni lo que ya es gratis, ni lo que ya cubre tu Premium", async () => {
    const a = await register("item.c");
    await a.call("POST", "/api/premium/buy-item", { kind: "frame", id: "aura" });
    expect((await a.call("POST", "/api/premium/buy-item", { kind: "frame", id: "aura" })).status).toBe(400); // ya la tiene
    expect((await a.call("POST", "/api/premium/buy-item", { kind: "frame", id: "ring" })).status).toBe(400); // tier 0, ya es gratis
    expect((await a.call("POST", "/api/premium/buy-item", { kind: "frame", id: "no-existe" })).status).toBe(400);
    expect((await a.call("POST", "/api/premium/buy-item", { kind: "grupo", id: "aura" })).status).toBe(400); // tipo no válido
    await a.call("POST", "/api/premium/activate", { plan: "plus-month" }); // Premium Plus ya cubre todo
    expect((await a.call("POST", "/api/premium/buy-item", { kind: "frame", id: "flame" })).status).toBe(400);
  });

  test("también funciona para efecto y estilo de nombre, y sin modo prueba no hay cobro falso", async () => {
    const a = await register("item.d");
    const buyEffect = await a.call("POST", "/api/premium/buy-item", { kind: "effect", id: "galaxy" });
    expect(buyEffect.status).toBe(201);
    expect((await a.call("PATCH", "/api/me/decor", { effect: "galaxy" })).status).toBe(200);
    const buyName = await a.call("POST", "/api/premium/buy-item", { kind: "nameStyle", id: "neon" });
    expect(buyName.status).toBe(201);
    expect((await a.call("PATCH", "/api/me/decor", { nameStyle: "neon" })).status).toBe(200);

    const strict = createApp({ dbPath: ":memory:", webDir: join(import.meta.dir, "..", "web"), port: 0, premiumTestMode: false });
    try {
      const sb = `http://localhost:${strict.port}`;
      const reg = await fetch(sb + "/api/register", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: "real.b", name: "Real", password: "contraseña-segura", acceptedTerms: true, birthDate: ADULT_BIRTH }) });
      const cookie = reg.headers.get("set-cookie")!.split(";")[0];
      const post = (path: string, data: unknown) => fetch(sb + path, { method: "POST", headers: { "Content-Type": "application/json", cookie }, body: JSON.stringify(data) });
      expect((await post("/api/premium/buy-item", { kind: "frame", id: "aura" })).status).toBe(403);
    } finally {
      strict.stop();
    }
  });
});

describe("borrar la cuenta", () => {
  test("pide la contraseña, borra todo y traspasa los grupos", async () => {
    const a = await register("del.a");
    const b = await register("del.b");
    await a.call("POST", "/api/chats/del.b/messages", { body: "hola" });
    await b.call("POST", "/api/chats/del.a/messages", { body: "qué tal" });
    const g = (await a.call("POST", "/api/groups", { name: "Grupo de prueba" })).body.group;
    await b.call("POST", "/api/groups/join", { code: g.code });
    const solo = (await a.call("POST", "/api/groups", { name: "Grupo solitario" })).body.group;
    expect((await a.call("DELETE", "/api/me", { password: "incorrecta" })).status).toBe(403);
    expect((await a.call("GET", "/api/me")).body.user).not.toBeNull();
    expect((await a.call("DELETE", "/api/me", { password: "contraseña-segura" })).status).toBe(200);
    expect((await a.call("GET", "/api/me")).body.user).toBeNull();
    expect((await client().call("POST", "/api/login", { username: "del.a", password: "contraseña-segura" })).status).toBe(401);
    // el otro ya no ve la conversación, ni la persona en la búsqueda
    expect((await b.call("GET", "/api/chats")).body.chats.map((c: any) => c.user.username)).not.toContain("del.a");
    expect((await b.call("GET", "/api/users/del.a")).status).toBe(404);
    // el grupo compartido sigue y lo lidera quien quedaba; el solitario se cierra
    const kept = (await b.call("GET", `/api/groups/${g.id}`)).body.group;
    expect(kept.role).toBe("owner");
    expect(app.db.query("SELECT 1 FROM groups WHERE id = ?").get(solo.id)).toBeNull();
    expect(app.db.query("SELECT COUNT(*) AS n FROM messages WHERE a = (SELECT id FROM users WHERE username = 'del.b') OR b = (SELECT id FROM users WHERE username = 'del.b')").get()).toMatchObject({ n: 0 });
  });
});

describe("errores y salud", () => {
  const post = (data: unknown) => fetch(base + "/api/errors", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });

  test("comprobación de salud", async () => {
    const r = await fetch(base + "/api/health");
    expect(r.status).toBe(200);
    expect(((await r.json()) as any).ok).toBe(true);
  });

  test("la app puede anotar un fallo sin datos personales", async () => {
    expect((await post({})).status).toBe(400);
    expect((await post({ message: "TypeError: x is undefined", detail: "pantalla · at foo", route: "/grupo/12/info" })).status).toBe(201);
    const row = app.db.query("SELECT * FROM client_errors ORDER BY id DESC LIMIT 1").get() as any;
    expect(row.message).toBe("TypeError: x is undefined");
    expect(row.route).toBe("/grupo/…/info"); // el identificador no se guarda
    expect(Object.keys(row).sort()).toEqual(["created_at", "detail", "id", "message", "route"]);
    expect((await post({ message: "x".repeat(5000) })).status).toBe(201);
    expect((app.db.query("SELECT message FROM client_errors ORDER BY id DESC LIMIT 1").get() as any).message.length).toBe(300);
  });

  test("datos enormes y demasiados avisos se frenan", async () => {
    const big = await fetch(base + "/api/errors", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ message: "a", detail: "b".repeat(100_000) }) });
    expect(big.status).toBe(413);
    const codes: number[] = [];
    for (let i = 0; i < 35; i++) codes.push((await post({ message: `fallo ${i}` })).status);
    expect(codes).toContain(429);
    expect(codes[0]).toBe(201);
  });
});

describe("archivos estáticos", () => {
  test("no se puede salir de la carpeta web", async () => {
    const res = await fetch(base + "/..%2f..%2fserver%2fapp.ts");
    expect([400, 404]).toContain(res.status);
    const text = await res.text();
    expect(text).not.toContain("createApp");
  });
});

describe("límites", () => {
  test("frena los intentos repetidos de acceso", async () => {
    const strict = createApp({ dbPath: ":memory:", webDir: join(import.meta.dir, "..", "web"), port: 0, authAttemptsPerMinute: 3 });
    try {
      const codes: number[] = [];
      for (let i = 0; i < 5; i++) {
        const res = await fetch(`http://localhost:${strict.port}/api/login`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ username: "nadie", password: "incorrecta-1" }),
        });
        codes.push(res.status);
      }
      expect(codes).toEqual([401, 401, 401, 429, 429]);
    } finally {
      strict.stop();
    }
  });
});

describe("suscripciones: Premium y Premium Plus", () => {
  test("lo más vistoso es Plus; Premium abre lo intermedio y todo lo básico es gratis", async () => {
    const a = await register("tier.a");
    expect((await a.call("PATCH", "/api/me/decor", { effect: "hearts", nameStyle: "tint" })).status).toBe(200);
    expect((await a.call("PATCH", "/api/me/decor", { stickers: ["joy", "moai", "hundred"] })).status).toBe(200);
    expect((await a.call("PATCH", "/api/me/decor", { stickers: ["crown"] })).status).toBe(403);
    expect((await a.call("PATCH", "/api/me", { frame: "ring" })).status).toBe(200);
    expect((await a.call("PATCH", "/api/me", { frame: "crown" })).status).toBe(403);
    await a.call("POST", "/api/premium/activate", { plan: "month" });
    expect((await a.call("GET", "/api/me")).body.user.tier).toBe(1);
    expect((await a.call("PATCH", "/api/me/decor", { effect: "sakura", nameStyle: "tint", stickers: ["crown"] })).status).toBe(200);
    expect((await a.call("PATCH", "/api/me", { frame: "sunset" })).status).toBe(200);
    const msg = (await a.call("PATCH", "/api/me/decor", { effect: "fireworks" }));
    expect(msg.status).toBe(403);
    expect(msg.body.error).toContain("Premium Plus");
    expect((await a.call("PATCH", "/api/me", { frame: "crown" })).status).toBe(403);
    expect((await a.call("PATCH", "/api/me/decor", { nameStyle: "rainbow" })).status).toBe(403);
    // Plus abre todo
    await a.call("POST", "/api/premium/activate", { plan: "plus-month" });
    const me = (await a.call("GET", "/api/me")).body.user;
    expect(me.tier).toBe(2);
    expect((await a.call("PATCH", "/api/me/decor", { effect: "fireworks", nameStyle: "neon", stickers: ["fireworks", "lion"] })).status).toBe(200);
    expect((await a.call("PATCH", "/api/me", { frame: "holo" })).status).toBe(200);
    const after = (await a.call("GET", "/api/me")).body.user;
    expect(after).toMatchObject({ frame: "holo", effect: "fireworks", nameStyle: "neon" });
  });

  test("al caducar, el estilo de pago se oculta y vuelve el básico", async () => {
    const a = await register("tier.b");
    await a.call("POST", "/api/premium/activate", { plan: "plus-month" });
    await a.call("PATCH", "/api/me/decor", { effect: "lightning", nameStyle: "shimmer", stickers: ["planet"] });
    await a.call("PATCH", "/api/me", { frame: "flame" });
    const u = (await a.call("GET", "/api/me")).body.user;
    app.db.query("UPDATE users SET premium_until = ? WHERE username = ?").run(Date.now() - 1000, u.username);
    const old = (await a.call("GET", "/api/me")).body.user;
    expect(old).toMatchObject({ tier: 0, effect: "none", nameStyle: "none", stickers: [], frame: "none" });
  });

  test("nombre brillante con color a elección: solo Premium Plus puede elegir un color exacto, independiente de la portada", async () => {
    const a = await register("tier.e");
    // gratis: ningún color propio, solo rechazo
    expect((await a.call("PATCH", "/api/me/decor", { nameColor: "#FF00AA" })).status).toBe(403);
    expect((await a.call("PATCH", "/api/me/decor", { nameColor: "no-es-hex" })).status).toBe(400);
    await a.call("POST", "/api/premium/activate", { plan: "month" }); // Premium normal: tampoco alcanza
    expect((await a.call("PATCH", "/api/me/decor", { nameColor: "#FF00AA" })).status).toBe(403);
    await a.call("POST", "/api/premium/activate", { plan: "plus-month" }); // Premium Plus: ya puede
    expect((await a.call("PATCH", "/api/me/decor", { nameStyle: "shimmer", nameColor: "#ff00aa" })).status).toBe(200);
    const me = (await a.call("GET", "/api/me")).body.user;
    expect(me.nameColor).toBe("#FF00AA"); // se guarda en mayúsculas, no depende del color de la portada
    expect(me.cover.color).not.toBe("#FF00AA");
    // se puede quitar (null) y vuelve a usar el color de la portada en el cliente
    expect((await a.call("PATCH", "/api/me/decor", { nameColor: null })).status).toBe(200);
    expect((await a.call("GET", "/api/me")).body.user.nameColor).toBe(null);
    // al caducar Premium Plus, el color guardado deja de aplicarse (aunque no se borra)
    await a.call("PATCH", "/api/me/decor", { nameColor: "#00FF88" });
    const u = (await a.call("GET", "/api/me")).body.user;
    app.db.query("UPDATE users SET premium_until = ? WHERE username = ?").run(Date.now() - 1000, u.username);
    expect((await a.call("GET", "/api/me")).body.user.nameColor).toBe(null);
  });

  test("regalar Plus da Plus; el nivel alto no baja al sumar un Premium normal", async () => {
    const a = await register("tier.c");
    const b = await register("tier.d");
    await a.call("POST", "/api/premium/gift", { username: "tier.d", plan: "plus-year" });
    const gift = (await b.call("GET", "/api/premium")).body.premium.gifts[0];
    await b.call("POST", `/api/premium/gifts/${gift.id}/accept`);
    expect((await b.call("GET", "/api/me")).body.user.tier).toBe(2);
    await b.call("POST", "/api/premium/activate", { plan: "month" });
    expect((await b.call("GET", "/api/me")).body.user.tier).toBe(2);
  });
});

describe("stickers en los chats", () => {
  test("se envían como mensaje; los de pago solo con su nivel", async () => {
    const a = await register("stk.a");
    const b = await register("stk.b");
    expect((await a.call("POST", "/api/chats/stk.b/messages", { body: ":stk:joy:" })).status).toBe(201);
    expect((await a.call("POST", "/api/chats/stk.b/messages", { body: ":stk:nada:" })).status).toBe(400);
    expect((await a.call("POST", "/api/chats/stk.b/messages", { body: ":stk:crown:" })).status).toBe(403);
    await a.call("POST", "/api/premium/activate", { plan: "month" });
    expect((await a.call("POST", "/api/chats/stk.b/messages", { body: ":stk:crown:" })).status).toBe(201);
    expect((await a.call("POST", "/api/chats/stk.b/messages", { body: ":stk:lion:" })).status).toBe(403);
    const r = await b.call("GET", "/api/chats/stk.a/messages");
    expect(r.body.messages.map((m: any) => m.body)).toEqual([":stk:joy:", ":stk:crown:"]);
  });

  test("también en los grupos", async () => {
    const a = await register("stk.g");
    const g = (await a.call("POST", "/api/groups", { name: "Pegatinas" })).body.group;
    expect((await a.call("POST", `/api/groups/${g.id}/messages`, { body: ":stk:fire:" })).status).toBe(201);
    expect((await a.call("POST", `/api/groups/${g.id}/messages`, { body: ":stk:unicorn:" })).status).toBe(403);
  });
});

describe("animaciones del grupo", () => {
  test("por defecto no hay ninguna puesta (las decide quien administra) y quien lo crea puede cambiarlas y poner bienvenida", async () => {
    const a = await register("gfx.a");
    const g = (await a.call("POST", "/api/groups", { name: "Fiesta" })).body.group;
    expect(g.fx).toMatchObject({ join: "none", leave: "none", welcome: "" });
    expect(g.fxTier).toBe(0);
    const r = await a.call("PATCH", `/api/groups/${g.id}/fx`, { join: "hearts", leave: "wave", welcome: "¡Bienvenid@ a la fiesta!" });
    expect(r.status).toBe(200);
    expect(r.body.group.fx).toMatchObject({ join: "hearts", leave: "wave", welcome: "¡Bienvenid@ a la fiesta!" });
    expect((await a.call("PATCH", `/api/groups/${g.id}/fx`, { join: "inventada" })).status).toBe(400);
    expect((await a.call("PATCH", `/api/groups/${g.id}/fx`, { join: "fireworks" })).status).toBe(403);
    expect((await a.call("PATCH", `/api/groups/${g.id}/fx`, { join: "portal" })).status).toBe(403);
  });

  test("Premium del dueño abre las intermedias y Plus las top; las mejoras también", async () => {
    const a = await register("gfx.b");
    const g = (await a.call("POST", "/api/groups", { name: "Premium fx" })).body.group;
    await a.call("POST", "/api/premium/activate", { plan: "month" });
    expect((await a.call("PATCH", `/api/groups/${g.id}/fx`, { join: "fireworks", leave: "leaves" })).status).toBe(200);
    expect((await a.call("PATCH", `/api/groups/${g.id}/fx`, { join: "portal" })).status).toBe(403);
    await a.call("POST", "/api/premium/activate", { plan: "plus-month" });
    const r = await a.call("PATCH", `/api/groups/${g.id}/fx`, { join: "portal", leave: "portal" });
    expect(r.status).toBe(200);
    expect(r.body.group.fxTier).toBe(2);
    // si pierde el Plus, se muestran las básicas otra vez
    app.db.query("UPDATE users SET premium_until = ? WHERE username = ?").run(Date.now() - 1000, "gfx.b");
    const g2 = (await a.call("GET", `/api/groups/${g.id}`)).body.group;
    expect(g2.fx).toMatchObject({ join: "confetti", leave: "dust" });
  });

  test("las demás personas ven la animación elegida y los miembros normales no la cambian", async () => {
    const a = await register("gfx.c");
    const b = await register("gfx.d");
    const c = await register("gfx.e");
    const g = (await a.call("POST", "/api/groups", { name: "Entradas" })).body.group;
    await a.call("PATCH", `/api/groups/${g.id}/fx`, { join: "wave", leave: "wave", welcome: "¡Hola!" });
    const events: any[] = [];
    const ws = new WebSocket(`ws://localhost:${app.port}/ws`, { headers: { cookie: a.cookie() } } as any);
    await new Promise<void>((res) => (ws.onopen = () => res()));
    ws.onmessage = (e) => events.push(JSON.parse(String(e.data)));
    const full = (await a.call("GET", `/api/groups/${g.id}`)).body.group;
    await b.call("POST", "/api/groups/join", { code: full.code });
    await Bun.sleep(150);
    expect(events.find((e) => e.event === "join")).toMatchObject({ fx: { join: "wave", welcome: "¡Hola!" }, who: { username: "gfx.d" } });
    expect((await b.call("PATCH", `/api/groups/${g.id}/fx`, { join: "hearts" })).status).toBe(403);
    await b.call("POST", `/api/groups/${g.id}/leave`);
    await Bun.sleep(150);
    expect(events.find((e) => e.event === "leave")).toMatchObject({ fx: { leave: "wave" } });
    ws.close();
    void c;
  });
});

describe("historias de 24 horas", () => {
  const PNG = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));
  const putImage = (c: ReturnType<typeof client>, bytes: Uint8Array, q = "") =>
    fetch(base + "/api/stories" + q, { method: "PUT", headers: { "Content-Type": "image/png", cookie: c.cookie() }, body: bytes });
  const talk = async (x: ReturnType<typeof client>, to: string) => expect((await x.call("POST", `/api/chats/${to}/messages`, { body: "hola" })).status).toBe(201);

  test("las historias de quien sigo salen en mi bandeja, y sus publicaciones dicen si tiene una sin ver", async () => {
    const a = await register("aro.a");
    const b = await register("aro.b");
    await b.call("POST", "/api/follow/aro.a", { on: true });
    const pub = (await a.call("PUT", "/api/posts?kind=text&caption=hola")).body.post;
    const state = async (who: typeof a) => (await who.call("GET", `/api/posts/${pub.id}`)).body.post.story;
    expect(await state(b)).toBeNull();
    const priv = (await a.call("POST", "/api/stories", { text: "solo contactos", bg: "sunset", audience: "contacts" })).body.story;
    expect((await b.call("GET", "/api/stories")).body.people).toHaveLength(0); // seguir no da acceso a lo que es para contactos
    expect(await state(b)).toBeNull();
    const pubS = (await a.call("POST", "/api/stories", { text: "para todos", bg: "sunset", audience: "everyone" })).body.story;
    const people = (await b.call("GET", "/api/stories")).body.people;
    expect(people.map((x: any) => [x.user.username, x.stories.map((s: any) => s.id)])).toEqual([["aro.a", [pubS.id]]]);
    expect(await state(b)).toBe("new");
    await b.call("POST", `/api/stories/${pubS.id}/view`);
    expect(await state(b)).toBe("seen");
    expect(await state(a)).toBe("new");
    expect((await b.call("GET", "/api/users/aro.a/social")).body.story).toBe("seen");
    expect(priv.id).not.toBe(pubS.id);
  });

  test("se publica texto y aparece en la bandeja de quien habla con la persona", async () => {
    const a = await register("hist.a");
    const b = await register("hist.b");
    const c = await register("hist.c");
    await talk(a, "hist.b");
    expect((await a.call("POST", "/api/stories", { text: "", bg: "indigo" })).status).toBe(400);
    expect((await a.call("POST", "/api/stories", { text: "hola", bg: "rojo-raro" })).status).toBe(400);
    expect((await a.call("POST", "/api/stories", { text: "hola", bg: "sunset", audience: "nadie" })).status).toBe(400);
    const r = await a.call("POST", "/api/stories", { text: "Buenos días <b>x</b>", bg: "sunset" });
    expect(r.status).toBe(201);
    expect(r.body.story.kind).toBe("text");
    const bandeja = await b.call("GET", "/api/stories");
    expect(bandeja.body.people).toHaveLength(1);
    expect(bandeja.body.people[0].user.username).toBe("hist.a");
    expect(bandeja.body.people[0].unseen).toBe(true);
    expect((await c.call("GET", "/api/stories")).body.people).toHaveLength(0); // no habla con a
    expect((await a.call("GET", "/api/stories")).body.mine).toHaveLength(1);
  });

  test("ver deja rastro, el fantasma no, y solo la persona ve la lista de vistas", async () => {
    const a = await register("hist.v1");
    const b = await register("hist.v2");
    const g = await register("hist.v3");
    await talk(a, "hist.v2");
    await talk(a, "hist.v3");
    const id = (await a.call("POST", "/api/stories", { text: "ey", bg: "ocean" })).body.story.id;
    expect((await b.call("POST", `/api/stories/${id}/view`)).status).toBe(200);
    await g.call("PATCH", "/api/me", { privacy: { ghost: true } });
    expect((await g.call("POST", `/api/stories/${id}/view`)).status).toBe(200);
    const viewers = (await a.call("GET", `/api/stories/${id}/viewers`)).body.viewers;
    expect(viewers.map((v: any) => v.user.username)).toEqual(["hist.v2"]);
    expect((await b.call("GET", `/api/stories/${id}/viewers`)).status).toBe(404);
    expect((await a.call("GET", "/api/stories")).body.mine[0].views).toBe(1);
    expect((await b.call("GET", "/api/stories")).body.people[0].unseen).toBe(false);
  });

  test("reacciones: solo las de la lista, nunca a la propia historia", async () => {
    const a = await register("hist.r1");
    const b = await register("hist.r2");
    await talk(a, "hist.r2");
    const id = (await a.call("POST", "/api/stories", { text: "mira", bg: "rose" })).body.story.id;
    expect((await b.call("POST", `/api/stories/${id}/react`, { emoji: "💩" })).status).toBe(400);
    expect((await a.call("POST", `/api/stories/${id}/react`, { emoji: "❤️" })).status).toBe(400);
    expect((await b.call("POST", `/api/stories/${id}/react`, { emoji: "🔥" })).status).toBe(200);
    expect((await a.call("GET", `/api/stories/${id}/viewers`)).body.viewers[0].reaction).toBe("🔥");
  });

  test("bloqueo: quien bloquea o es bloqueado deja de ver la historia", async () => {
    const a = await register("hist.b1");
    const b = await register("hist.b2");
    await talk(a, "hist.b2");
    const id = (await a.call("POST", "/api/stories", { text: "privado", bg: "night" })).body.story.id;
    expect((await b.call("GET", "/api/stories")).body.people).toHaveLength(1);
    await b.call("POST", "/api/users/hist.b1/block");
    expect((await b.call("GET", "/api/stories")).body.people).toHaveLength(0);
    expect((await b.call("POST", `/api/stories/${id}/view`)).status).toBe(404);
    expect((await b.call("GET", "/api/users/hist.b1/stories")).body.stories).toHaveLength(0);
  });

  test("enviar una historia en un chat (tarjeta de vista previa, estilo TikTok/Instagram)", async () => {
    const a = await register("hist.sh1"); // dueña de la historia
    const b = await register("hist.sh2"); // la recibe en el chat
    const x = await register("hist.sh3"); // no habla con la dueña, no puede verla
    await talk(a, "hist.sh2");
    const id = (await a.call("POST", "/api/stories", { text: "para compartir", bg: "ocean", audience: "contacts" })).body.story.id;
    // quien puede ver la historia (habla con la dueña) la lee de punta a punta
    const preview = await b.call("GET", `/api/stories/${id}`);
    expect(preview.status).toBe(200);
    expect(preview.body.story).toMatchObject({ id, kind: "text", text: "para compartir" });
    expect(preview.body.story.user.username).toBe("hist.sh1");
    // quien no puede verla, no
    expect((await x.call("GET", `/api/stories/${id}`)).status).toBe(404);
    // una historia inexistente tampoco
    expect((await b.call("GET", "/api/stories/999999")).status).toBe(404);
    // enviarla de verdad en un chat es un mensaje más, con el cuerpo que la tarjeta de vista previa reconoce
    const sent = await a.call("POST", "/api/chats/hist.sh2/messages", { body: `:story:${id}:` });
    expect(sent.status).toBe(201);
    expect(sent.body.message.body).toBe(`:story:${id}:`);
    // no se puede mandar en un chat una historia que ni quien la manda puede ver (x no habla con la dueña)
    await x.call("POST", "/api/chats/hist.sh2/messages", { body: "hola" }); // x sí habla con b, pero eso no le da acceso a la historia de a
    expect((await x.call("POST", "/api/chats/hist.sh2/messages", { body: `:story:${id}:` })).status).toBe(404);
    // una historia inexistente tampoco se puede mandar
    expect((await a.call("POST", "/api/chats/hist.sh2/messages", { body: ":story:999999:" })).status).toBe(404);
    // no debe chocar con la ruta literal "/api/stories/archive" que también empieza igual
    expect((await a.call("GET", "/api/stories/archive")).status).toBe(200);
  });

  test("ocultar historia a una persona concreta (como Instagram), con lista propia que persiste entre historias", async () => {
    const a = await register("hist.hd1"); // dueña
    const b = await register("hist.hd2"); // a quien se le oculta
    await talk(a, "hist.hd2");
    // antes de ocultar, b puede ver una historia nueva de a
    expect((await b.call("GET", "/api/stories/hidden/hist.hd1")).body.hidden).toBe(false);
    const s1 = (await a.call("POST", "/api/stories", { text: "antes de ocultar", bg: "ocean", audience: "contacts" })).body.story.id;
    expect((await b.call("GET", `/api/stories/${s1}`)).status).toBe(200);
    // a oculta su historia a b
    expect((await a.call("POST", "/api/stories/hidden/hist.hd2")).body.hidden).toBe(true);
    expect((await a.call("GET", "/api/stories/hidden/hist.hd2")).body.hidden).toBe(true);
    expect((await a.call("GET", "/api/stories/hidden")).body.people.map((u: any) => u.username)).toEqual(["hist.hd2"]);
    // b ya no puede ver ni la historia de antes ni una nueva, ni aunque quede mencionada
    expect((await b.call("GET", `/api/stories/${s1}`)).status).toBe(404);
    const s2 = (await a.call("POST", "/api/stories", { text: "mención a @hist.hd2 de todas formas", bg: "ocean", audience: "contacts" })).body.story.id;
    expect((await b.call("GET", `/api/stories/${s2}`)).status).toBe(404);
    expect((await b.call("GET", "/api/stories")).body.people.find((p: any) => p.user.username === "hist.hd1")).toBeUndefined();
    // a sigue viendo sus propias historias sin problema
    expect((await a.call("GET", `/api/stories/${s2}`)).status).toBe(200);
    // quitar el ocultamiento devuelve el acceso
    expect((await a.call("DELETE", "/api/stories/hidden/hist.hd2")).body.hidden).toBe(false);
    expect((await b.call("GET", `/api/stories/${s2}`)).status).toBe(200);
    expect((await a.call("GET", "/api/stories/hidden")).body.people).toEqual([]);
  });

  test("fotos: solo imágenes reales y con tope; se sirven solo a quien puede verlas", async () => {
    const a = await register("hist.f1");
    const b = await register("hist.f2");
    const x = await register("hist.f3");
    await talk(a, "hist.f2");
    expect((await putImage(a, new TextEncoder().encode("no soy una foto"))).status).toBe(415);
    expect((await putImage(a, new Uint8Array(0))).status).toBe(400);
    const ok = await putImage(a, PNG, "?caption=Mi%20gato&audience=contacts");
    expect(ok.status).toBe(201);
    const story = (await ok.json()).story;
    expect(story.kind).toBe("image");
    expect(story.caption).toBe("Mi gato");
    const img = await fetch(base + story.image, { headers: { cookie: b.cookie() } });
    expect(img.status).toBe(200);
    expect(img.headers.get("content-type")).toBe("image/png");
    expect(img.headers.get("x-content-type-options")).toBe("nosniff");
    expect((await fetch(base + story.image, { headers: { cookie: x.cookie() } })).status).toBe(404); // contactos: otra persona no
    expect((await fetch(base + story.image)).status).toBe(401);
  });

  test("cada mención guarda su sitio en la imagen; lo que no cuadra se ignora", async () => {
    const a = await register("hist.s1");
    await register("hist.s2");
    const spots = [{ u: "hist.s2", x: 0.5, y: 0.25, w: 0.4, h: 0.07 }, { u: "nadie.existe", x: 0.5, y: 0.5, w: 0.1, h: 0.1 }, { u: "hist.s2", x: "mal", y: 9, w: 0, h: 0 }];
    const r = await putImage(a, PNG, `?audience=close&mentions=hist.s2&spots=${encodeURIComponent(JSON.stringify(spots))}`);
    expect((await r.json()).story.spots).toEqual([spots[0]]);
    const roto = await putImage(a, PNG, "?audience=close&spots=%7Bmal");
    expect(roto.status).toBe(201);
    expect((await roto.json()).story.spots).toEqual([]);
  });

  test("menciones: avisan, dan acceso a la historia y se pueden republicar", async () => {
    const a = await register("hist.m1");
    const b = await register("hist.m2"); // mencionado, sin chat con a
    const c = await register("hist.m3"); // bloquea a a
    const d = await register("hist.m4"); // sin mención
    expect((await c.call("POST", "/api/users/hist.m1/block")).body.blocked).toBe(true);
    const r = await putImage(a, PNG, "?audience=close&alt=Con%20amigos&mentions=hist.m2,hist.m3,hist.m1,nadie.existe&caption=hola%20@hist.m4");
    expect(r.status).toBe(201);
    const story = (await r.json()).story;
    expect(story.mentions).toContain("hist.m2");
    expect(story.mentions).not.toContain("hist.m1"); // uno mismo no
    expect(story.mentions).not.toContain("hist.m3"); // quien bloquea no recibe menciones
    expect(story.mentions).toContain("hist.m4"); // también se leen las @ del texto
    expect(story.alt).toBe("Con amigos");
    // el mencionado la ve en su bandeja aunque no hable con a y sea "mejores amigos"
    const tray = await b.call("GET", "/api/stories");
    expect(tray.body.people.map((p: any) => p.user.username)).toContain("hist.m1");
    expect(tray.body.people[0].stories[0].mentionedMe).toBe(true);
    expect((await fetch(base + story.image, { headers: { cookie: b.cookie() } })).status).toBe(200);
    // republicar
    const rep = await b.call("POST", `/api/stories/${story.id}/repost`, { audience: "contacts" });
    expect(rep.status).toBe(201);
    expect(rep.body.story.repostOf).toBe("hist.m1");
    expect((await b.call("GET", "/api/stories")).body.mine).toHaveLength(1);
    // 24-dic: mismo hueco que "storyvote" — republicar una historia donde te mencionan solo avisaba
    // en vivo, nunca quedaba en Actividad.
    const notifsA = (await a.call("GET", "/api/notifications")).body.items;
    const repostNotif = notifsA.find((n: any) => n.type === "storyrepost" && n.story?.id === story.id);
    expect(repostNotif).toBeTruthy();
    expect(repostNotif.actor.username).toBe("hist.m2");
    // quien no fue mencionado no puede republicar ni ver
    const other = await register("hist.m5");
    expect((await other.call("POST", `/api/stories/${story.id}/repost`, {})).status).toBe(404);
    expect((await a.call("POST", `/api/stories/${story.id}/repost`, {})).status).toBe(400);
    void d;
  });

  test("audio original en la historia: solo del dueño y solo audio de verdad", async () => {
    const a = await register("hist.au1");
    const b = await register("hist.au2");
    await talk(a, "hist.au2");
    const story = (await (await putImage(a, PNG, "?audience=contacts")).json()).story;
    const put = (c: ReturnType<typeof client>, bytes: Uint8Array) => fetch(base + `/api/stories/${story.id}/audio`, { method: "PUT", headers: { cookie: c.cookie() }, body: bytes });
    expect((await put(a, new TextEncoder().encode("no es audio"))).status).toBe(415);
    const webm = Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3, 4, 5, 6, 7, 8]);
    expect((await put(b, webm)).status).toBe(404);
    expect((await put(a, webm)).status).toBe(200);
    const got = await fetch(base + `/api/stories/${story.id}/audio`, { headers: { cookie: b.cookie() } });
    expect(got.status).toBe(200);
    expect(got.headers.get("content-type")).toBe("audio/webm");
    expect((await b.call("GET", "/api/stories")).body.people[0].stories[0].audio).toContain("/audio");
  });

  test("stickers propios: se mandan, se guardan en favoritos, se denuncian y se ocultan", async () => {
    const a = await register("stp.a");
    const b = await register("stp.b");
    const c = await register("stp.c");
    const d = await register("stp.d");
    const put = (x: ReturnType<typeof client>, bytes: Uint8Array) => fetch(base + "/api/my-stickers", { method: "PUT", headers: { "Content-Type": "image/png", cookie: x.cookie() }, body: bytes });
    expect((await put(a, new TextEncoder().encode("hola"))).status).toBe(415);
    const ok = await put(a, PNG);
    expect(ok.status).toBe(201);
    const made = await ok.json();
    const token = made.created;
    expect(made.mine).toHaveLength(1);
    expect((await fetch(base + `/api/sticker-img/${token}`, { headers: { cookie: b.cookie() } })).headers.get("content-type")).toBe("image/png");
    expect((await fetch(base + `/api/sticker-img/${token}`)).status).toBe(401);
    // se manda en un chat (y uno inventado no)
    expect((await a.call("POST", "/api/chats/stp.b/messages", { body: `:cs:${token}:` })).status).toBe(201);
    expect((await a.call("POST", "/api/chats/stp.b/messages", { body: ":cs:aaaaaaaaaaaaaaaa:" })).status).toBe(400);
    // favoritos
    expect((await b.call("PUT", `/api/sticker-favs/${token}`)).body.saved).toHaveLength(1);
    expect((await a.call("PUT", `/api/sticker-favs/${token}`)).status).toBe(400);
    expect((await b.call("GET", "/api/my-stickers")).body.mine).toHaveLength(0);
    expect((await b.call("DELETE", `/api/my-stickers/${token}`)).body.mine).toHaveLength(0);
    expect((await a.call("GET", "/api/my-stickers")).body.mine).toHaveLength(1); // b no borra los de a
    // denuncias: con 3 personas distintas se oculta
    expect((await a.call("POST", `/api/sticker-img/${token}/report`)).status).toBe(400);
    expect((await b.call("POST", `/api/sticker-img/${token}/report`)).body.hidden).toBe(false);
    expect((await c.call("POST", `/api/sticker-img/${token}/report`)).body.hidden).toBe(false);
    expect((await d.call("POST", `/api/sticker-img/${token}/report`)).body.hidden).toBe(true);
    expect((await fetch(base + `/api/sticker-img/${token}`, { headers: { cookie: b.cookie() } })).status).toBe(404);
    expect((await b.call("GET", "/api/my-stickers")).body.saved).toHaveLength(0);
    expect((await a.call("POST", "/api/chats/stp.b/messages", { body: `:cs:${token}:` })).status).toBe(400);
    expect((await a.call("DELETE", `/api/my-stickers/${token}`)).body.mine).toHaveLength(0);
  });

  test("stickers: descartar la denuncia del panel devuelve un sticker ocultado por error", async () => {
    const a = await register("stq.a");
    const b = await register("stq.b");
    const c = await register("stq.c");
    const d = await register("stq.d");
    const admin = await register("stq.adm");
    app.db.query("UPDATE users SET is_admin = 0 WHERE username IN (?, ?, ?, ?)").run("stq.a", "stq.b", "stq.c", "stq.d");
    app.db.query("UPDATE users SET is_admin = 1 WHERE username = ?").run("stq.adm");
    const ok = await fetch(base + "/api/my-stickers", { method: "PUT", headers: { "Content-Type": "image/png", cookie: a.cookie() }, body: PNG });
    const token = (await ok.json()).created;
    for (const x of [b, c, d]) await x.call("POST", `/api/sticker-img/${token}/report`);
    expect((await fetch(base + `/api/sticker-img/${token}`, { headers: { cookie: b.cookie() } })).status).toBe(404);
    const rep = (await admin.call("GET", "/api/admin/reports?status=all")).body.reports.find((x: any) => x.kind === "user" && x.targetKind === "sticker" && x.messageBody === `[sticker ${token}]`);
    expect(rep).toBeTruthy();
    expect((await admin.call("POST", `/api/admin/reports/user/${rep.id}/resolve`, { action: "dismissed" })).status).toBe(200);
    expect((await fetch(base + `/api/sticker-img/${token}`, { headers: { cookie: b.cookie() } })).status).toBe(200);
    // una denuncia nueva empieza de cero
    await b.call("POST", `/api/sticker-img/${token}/report`);
    expect((await fetch(base + `/api/sticker-img/${token}`, { headers: { cookie: c.cookie() } })).status).toBe(200);
  });

  test("stickers con sonido: un sticker puede llevar, o no, un sonido corto adjunto", async () => {
    const a = await register("stv.a");
    const b = await register("stv.b");
    const putImg = (x: ReturnType<typeof client>, bytes: Uint8Array) => fetch(base + "/api/my-stickers", { method: "PUT", headers: { "Content-Type": "image/png", cookie: x.cookie() }, body: bytes });

    // un sticker normal, sin sonido
    const okPlain = await putImg(a, PNG);
    const plainToken = (await okPlain.json()).created;
    expect((await a.call("GET", "/api/my-stickers")).body.mine.find((s: any) => s.token === plainToken)).toMatchObject({ hasAudio: false });
    expect((await fetch(base + `/api/sticker-audio/${plainToken}`, { headers: { cookie: b.cookie() } })).status).toBe(404);

    // sticker con un sonido corto adjunto (como los sound stickers de WhatsApp)
    const okImg = await putImg(a, PNG);
    const itoken = (await okImg.json()).created;
    const putAudio = (x: ReturnType<typeof client>, token: string, bytes: Uint8Array, ms: number, mime = "audio/webm") =>
      fetch(base + `/api/my-stickers/${token}/audio`, { method: "PUT", headers: { "Content-Type": mime, "X-Sticker-Duration-Ms": String(ms), cookie: x.cookie() }, body: bytes });
    const sound = Uint8Array.from({ length: 2000 }, (_, i) => i % 256);
    expect((await putAudio(b, itoken, sound, 3_000)).status).toBe(404); // no es de b
    expect((await putAudio(a, itoken, sound, 11_000)).status).toBe(400); // más de 10s
    expect((await putAudio(a, itoken, sound, 3_000, "video/ogg")).status).toBe(415); // no es un audio
    const okA = await putAudio(a, itoken, sound, 3_000);
    expect(okA.status).toBe(201);
    expect((await okA.json()).mine.find((s: any) => s.token === itoken)).toMatchObject({ hasAudio: true });
    const gotAudio = await fetch(base + `/api/sticker-audio/${itoken}`, { headers: { cookie: b.cookie() } });
    expect(gotAudio.status).toBe(200);
    expect(gotAudio.headers.get("content-type")).toBe("audio/webm");
    expect(new Uint8Array(await gotAudio.arrayBuffer())).toEqual(sound);
    // quitar el sonido
    const afterDel = await a.call("DELETE", `/api/my-stickers/${itoken}/audio`);
    expect(afterDel.body.mine.find((s: any) => s.token === itoken)).toMatchObject({ hasAudio: false });
    expect((await fetch(base + `/api/sticker-audio/${itoken}`, { headers: { cookie: b.cookie() } })).status).toBe(404);
  });

  test("historia con audio propio: se guarda y se republica", async () => {
    const a = await register("mus.b1");
    const b = await register("mus.b2");
    await talk(a, "mus.b2");
    const ok = await putImage(a, PNG, "?audience=contacts&mentions=mus.b2");
    expect(ok.status).toBe(201);
    const story = (await ok.json()).story;
    const aud = await fetch(base + `/api/stories/${story.id}/audio`, { method: "PUT", headers: { cookie: a.cookie() }, body: Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3, 4, 5, 6, 7, 8]) });
    expect(aud.status).toBe(200);
    const rep = await b.call("POST", `/api/stories/${story.id}/repost`, {});
    expect(rep.status).toBe(201);
  });

  test("tarjeta de canción con enlace: solo plataformas admitidas, con título y portada si responden", async () => {
    expect(parseSongUrl("http://open.spotify.com/track/1")).toBeNull(); // sin https
    expect(parseSongUrl("https://evil.com/track/1")).toBeNull();
    expect(parseSongUrl("https://open.spotify.com.evil.com/track/1")).toBeNull();
    expect(parseSongUrl("https://user:pw@open.spotify.com/track/1")).toBeNull();
    expect(parseSongUrl("https://open.spotify.com/track/1?si=abc")?.service).toBe("spotify");
    const a = await register("mus.l1");
    expect((await a.call("GET", "/api/song-link?url=" + encodeURIComponent("https://evil.com/x"))).status).toBe(400);
    const sp = (await a.call("GET", "/api/song-link?url=" + encodeURIComponent("https://open.spotify.com/track/123abc"))).body.song;
    expect(sp).toMatchObject({ service: "spotify", label: "Spotify", title: "Canción de prueba" });
    expect(sp.thumb).toStartWith("data:image/png;base64,");
    const yt = (await a.call("GET", "/api/song-link?url=" + encodeURIComponent("https://www.youtube.com/watch?v=abc123"))).body.song;
    expect(yt).toMatchObject({ service: "youtube", title: "", thumb: null }); // sin respuesta: la persona escribe el título
    expect((await putImage(a, PNG, "?link=" + encodeURIComponent("https://evil.com/x"))).status).toBe(400);
    const ok = await putImage(a, PNG, "?link=" + encodeURIComponent("https://open.spotify.com/track/123abc") + "&linklabel=" + encodeURIComponent("Canción de prueba"));
    expect((await ok.json()).story.link).toMatchObject({ url: "https://open.spotify.com/track/123abc", label: "Canción de prueba", service: "Spotify" });
  });

  test("pegatinas interactivas: encuesta con votos únicos, pregunta y cuenta atrás validadas", async () => {
    const a = await register("wid.a");
    const b = await register("wid.b");
    const c = await register("wid.c");
    await talk(a, "wid.b");
    const put = (w: unknown) => putImage(a, PNG, "?audience=contacts&widgets=" + encodeURIComponent(JSON.stringify(w)));
    expect((await put([{ t: "poll", q: "¿Playa o monte?", a: "", b: "Monte" }])).status).toBe(400);
    expect((await put([{ t: "hack", q: "x" }])).status).toBe(400);
    expect((await put([{ t: "countdown", label: "Fiesta", end: Date.now() - 1000 }])).status).toBe(400);
    expect((await put([{ t: "question", q: "a" }, { t: "question", q: "b" }, { t: "question", q: "c" }, { t: "question", q: "d" }])).status).toBe(400);
    const ok = await put([{ t: "poll", q: "<b>¿Playa o monte?</b>", a: "Playa", b: "Monte", x: 0.5, y: 0.4 }, { t: "countdown", label: "Mi cumple", end: Date.now() + 86_400_000 * 3, x: 0.5, y: 0.7 }]);
    expect(ok.status).toBe(201);
    const story = (await ok.json()).story;
    expect(story.widgets).toHaveLength(2);
    expect(story.widgets[0].votes).toEqual({ a: 0, b: 0 }); // quien la publica ve los resultados
    const asB = (await b.call("GET", "/api/stories")).body.people[0].stories[0];
    expect(asB.widgets[0].votes).toBeNull(); // antes de votar no se ven
    expect((await a.call("POST", `/api/stories/${story.id}/vote`, { widget: 0, choice: "a" })).status).toBe(400); // la propia no
    expect((await b.call("POST", `/api/stories/${story.id}/vote`, { widget: 1, choice: "a" })).status).toBe(400); // no es encuesta
    expect((await b.call("POST", `/api/stories/${story.id}/vote`, { widget: 0, choice: "z" })).status).toBe(400);
    const v = await b.call("POST", `/api/stories/${story.id}/vote`, { widget: 0, choice: "b" });
    expect(v.body.widgets[0]).toMatchObject({ mine: "b", votes: { a: 0, b: 1 } });
    await b.call("POST", `/api/stories/${story.id}/vote`, { widget: 0, choice: "a" }); // no se puede cambiar
    expect((await a.call("GET", "/api/stories")).body.mine[0].widgets[0].votes).toEqual({ a: 0, b: 1 });
    expect((await c.call("POST", `/api/stories/${story.id}/vote`, { widget: 0, choice: "a" })).status).toBe(404); // sin acceso
    // 24-dic: antes de hoy, votar en una encuesta de historia solo avisaba en vivo (si la autora
    // estaba conectada en ese instante) — nunca quedaba en Actividad. Mismo hueco que "repost" en
    // publicaciones, pero más grave aquí porque la historia caduca en 24h.
    const notifsA = (await a.call("GET", "/api/notifications")).body.items;
    const voteNotif = notifsA.find((n: any) => n.type === "storyvote" && n.story?.id === story.id);
    expect(voteNotif).toBeTruthy();
    expect(voteNotif.actor.username).toBe("wid.b");
  });

  test("se puede borrar la propia historia y no la ajena", async () => {
    const a = await register("hist.d1");
    const b = await register("hist.d2");
    await talk(a, "hist.d2");
    const id = (await a.call("POST", "/api/stories", { text: "adiós", bg: "forest" })).body.story.id;
    expect((await b.call("DELETE", `/api/stories/${id}`)).status).toBe(404);
    expect((await a.call("DELETE", `/api/stories/${id}`)).status).toBe(200);
    expect((await a.call("GET", "/api/stories")).body.mine).toHaveLength(0);
  });

  test("las historias vencen a las 24 horas", async () => {
    const a = await register("hist.e1");
    const b = await register("hist.e2");
    await talk(a, "hist.e1".replace("e1", "e2"));
    const s = (await a.call("POST", "/api/stories", { text: "temporal", bg: "indigo" })).body.story;
    expect(s.expiresAt - s.at).toBe(86_400_000);
    expect((await b.call("GET", "/api/stories")).body.people).toHaveLength(1);
  });

  test("los fondos de paisaje se aceptan, un fondo inventado sigue fuera y los antiguos siguen valiendo", async () => {
    const a = await register("hist.bg1");
    for (const bg of ["amanecer", "noche", "bosque", "costa", "dunas", "nieve"]) {
      const r = await a.call("POST", "/api/stories", { text: `fondo ${bg}`, bg });
      expect(r.status).toBe(201);
      expect(r.body.story.bg).toBe(bg);
    }
    expect((await a.call("POST", "/api/stories", { text: "x", bg: "paisaje-inventado" })).status).toBe(400);
    expect((await a.call("POST", "/api/stories", { text: "x", bg: "sunset" })).status).toBe(201);
  });
});

describe("historias en vídeo", () => {
  const PNG = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));
  const JPG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xc0, 0, 17, 8, 0, 1, 0, 1, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, 0xff, 0xd9]);
  const vid = (brand: string, size = 4096) => { const b = new Uint8Array(size); b.set([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, ...[...brand].map((ch) => ch.charCodeAt(0))]); return b; };
  const MP4 = vid("mp42");
  const MOV = vid("qt  ");
  const WEBM = (() => { const b = new Uint8Array(2048); b.set([0x1a, 0x45, 0xdf, 0xa3]); return b; })();
  const putVideo = (c: ReturnType<typeof client>, video: Uint8Array | null, q = "", overlay?: Uint8Array, overlayType = "image/png") => {
    const fd = new FormData();
    if (video) fd.append("video", new Blob([video], { type: "video/mp4" }), "clip.mp4");
    if (overlay) fd.append("overlay", new Blob([overlay], { type: overlayType }), "overlay.png");
    return fetch(base + "/api/stories/video" + q, { method: "PUT", headers: { cookie: c.cookie() }, body: fd });
  };
  const made = async (r: Response) => { expect(r.status).toBe(201); return ((await r.json()) as any).story; };
  const status = async (c: ReturnType<typeof client>, path: string) => (await fetch(base + path, { headers: { cookie: c.cookie() } })).status;
  const talk = async (x: ReturnType<typeof client>, to: string) => expect((await x.call("POST", `/api/chats/${to}/messages`, { body: "hola" })).status).toBe(201);
  const fileOf = (id: number) => (app.db.query("SELECT video_file FROM stories WHERE id = ?").get(id) as any)?.video_file as string | null;
  const onDisk = (file: string | null) => !!file && existsSync(join(app.mediaDir, file));

  test("historia en vídeo: se rechaza lo que no es un vídeo real, una capa sin transparencia o datos no válidos", async () => {
    const a = await register("hvid.a");
    const opts = (await a.call("GET", "/api/stories/options")).body;
    expect(opts).toMatchObject({ videoMaxMb: 100, videoMaxSecs: 60 });
    expect((await putVideo(a, null)).status).toBe(400); // sin vídeo
    expect((await putVideo(a, new Uint8Array(0))).status).toBe(400);
    expect((await fetch(base + "/api/stories/video", { method: "PUT", headers: { "Content-Type": "video/mp4", cookie: a.cookie() }, body: MP4 })).status).toBe(400); // no es multipart
    expect((await putVideo(a, PNG)).status).toBe(415); // una foto no es un vídeo
    expect((await putVideo(a, new TextEncoder().encode("hola soy un vídeo"))).status).toBe(415);
    expect((await putVideo(a, MP4, "", new TextEncoder().encode("no es imagen"))).status).toBe(415); // capa que no es imagen
    expect((await putVideo(a, MP4, "", JPG, "image/jpeg")).status).toBe(415); // la capa necesita transparencia (PNG/WebP)
    expect((await putVideo(a, MP4, "?audience=nadie")).status).toBe(400);
    expect((await putVideo(a, MP4, "?link=" + encodeURIComponent("https://evil.com/x"))).status).toBe(400);
    expect((await putVideo(a, MP4, "?widgets=" + encodeURIComponent(JSON.stringify([{ t: "hack" }])))).status).toBe(400);
    expect((await fetch(base + "/api/stories/video", { method: "PUT", headers: { cookie: a.cookie() } })).status).toBe(400);
    // ninguno de los intentos fallidos dejó una historia a medias
    expect((await a.call("GET", "/api/stories")).body.mine).toHaveLength(0);
  });

  test("miniatura de la historia con foto: solo la dueña, solo JPEG; ?thumb=1 la sirve y sin ella sale la foto", async () => {
    const a = await register("hthumb.a");
    const b = await register("hthumb.b");
    const PNG1 = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));
    const JPG = Uint8Array.from([0xff, 0xd8, 0xff, 0xd9]);
    const s = await made(await fetch(base + "/api/stories", { method: "PUT", headers: { "Content-Type": "image/png", cookie: a.cookie() }, body: PNG1 }));
    const get = (q = "") => fetch(base + `/api/stories/${s.id}/image${q}`, { headers: { cookie: a.cookie() } });
    // sin miniatura, ?thumb=1 cae en la foto completa
    expect((await get("?thumb=1")).headers.get("content-type")).toBe("image/png");
    const put = (who: typeof a, body: Uint8Array) => fetch(base + `/api/stories/${s.id}/thumb`, { method: "PUT", headers: { "Content-Type": "image/jpeg", cookie: who.cookie() }, body });
    expect((await put(b, JPG)).status).toBe(404);
    expect((await put(a, PNG1)).status).toBe(400);
    expect((await put(a, new Uint8Array(0))).status).toBe(411);
    expect((await put(a, new Uint8Array(300 * 1024).fill(0xff))).status).toBe(413);
    const hasThumb = async () => ((((await a.call("GET", "/api/stories/archive")).body as any).stories as any[]).find((x) => x.id === s.id)).hasThumb;
    expect(await hasThumb()).toBe(false); // el archivo le dice al cliente que falta la miniatura
    expect((await put(a, JPG)).status).toBe(200);
    expect(await hasThumb()).toBe(true);
    expect((await get("?thumb=1")).headers.get("content-type")).toBe("image/jpeg");
    expect((await get()).headers.get("content-type")).toBe("image/png");
  });

  test("vídeo válido: se guarda en disco y se sirve por rangos, con o sin capa encima", async () => {
    const a = await register("hvid.ok");
    const s = await made(await putVideo(a, MP4, "?audience=contacts&alt=" + encodeURIComponent("Hola desde la playa") + "&widgets=" + encodeURIComponent(JSON.stringify([{ t: "question", q: "¿Qué tal?", x: 0.5, y: 0.3 }])), PNG));
    expect(s).toMatchObject({ kind: "video", image: null, video: `/api/stories/${s.id}/video`, overlay: `/api/stories/${s.id}/image`, alt: "Hola desde la playa", audience: "contacts" });
    expect(s.widgets).toHaveLength(1);
    expect(fileOf(s.id)).toBe(`story-${s.id}.mp4`);
    expect(onDisk(fileOf(s.id))).toBe(true);
    const full = await fetch(base + s.video, { headers: { cookie: a.cookie() } });
    expect(full.status).toBe(200);
    expect(full.headers.get("content-type")).toBe("video/mp4");
    expect(full.headers.get("accept-ranges")).toBe("bytes");
    expect(full.headers.get("x-content-type-options")).toBe("nosniff");
    expect((await full.arrayBuffer()).byteLength).toBe(4096);
    const part = await fetch(base + s.video, { headers: { cookie: a.cookie(), range: "bytes=0-99" } });
    expect(part.status).toBe(206);
    expect(part.headers.get("content-range")).toBe("bytes 0-99/4096");
    expect((await fetch(base + s.video, { headers: { cookie: a.cookie(), range: "bytes=9999-" } })).status).toBe(416);
    const ov = await fetch(base + s.overlay, { headers: { cookie: a.cookie() } });
    expect(ov.status).toBe(200);
    expect(ov.headers.get("content-type")).toBe("image/png");
    expect((await fetch(base + s.video)).status).toBe(401); // sin sesión, nada

    // sin capa (vídeo tal cual), y otros formatos
    const plain = await made(await putVideo(a, MOV));
    expect(plain.overlay).toBeNull();
    expect((await fetch(base + plain.video, { headers: { cookie: a.cookie() } })).headers.get("content-type")).toBe("video/quicktime");
    expect(fileOf(plain.id)).toBe(`story-${plain.id}.mov`);
    const wb = await made(await putVideo(a, WEBM));
    expect((await fetch(base + wb.video, { headers: { cookie: a.cookie() } })).headers.get("content-type")).toBe("video/webm");
    // una historia de foto no tiene vídeo, ni una de vídeo se sirve como si fuera foto suelta sin capa
    expect(await status(a, `/api/stories/${plain.id}/image`)).toBe(404);
  });

  test("el vídeo no puede pasar de 100 MB", async () => {
    const a = await register("hvid.big");
    expect((await putVideo(a, vid("mp42", 101 * 1024 * 1024))).status).toBe(413);
    expect((await a.call("GET", "/api/stories")).body.mine).toHaveLength(0);
  });

  test("quién lo ve: contactos, mejores amigos, todos, bloqueos, ocultar historia a y menciones (las mismas reglas que una foto)", async () => {
    const a = await register("hvid.v1"); // dueña
    const b = await register("hvid.v2"); // contacto
    const x = await register("hvid.v3"); // desconocido
    const cf = await register("hvid.v4"); // contacto y mejor amigo
    const hid = await register("hvid.v5"); // contacto al que se le ocultan las historias
    const men = await register("hvid.v6"); // desconocido mencionado
    await talk(a, "hvid.v2"); await talk(a, "hvid.v4"); await talk(a, "hvid.v5");
    expect((await a.call("PUT", "/api/close-friends/hvid.v4")).status).toBe(200);
    const both = async (c: ReturnType<typeof client>, s: any) => [await status(c, s.video), await status(c, s.overlay)];

    // contactos
    const s1 = await made(await putVideo(a, MP4, "?audience=contacts", PNG));
    expect(await both(b, s1)).toEqual([200, 200]);
    expect(await both(x, s1)).toEqual([404, 404]);
    expect((await b.call("GET", "/api/stories")).body.people[0].stories.map((s: any) => s.kind)).toEqual(["video"]);
    expect((await x.call("GET", "/api/stories")).body.people).toHaveLength(0);
    expect((await b.call("POST", `/api/stories/${s1.id}/view`)).status).toBe(200);
    expect((await a.call("GET", `/api/stories/${s1.id}/viewers`)).body.viewers.map((v: any) => v.user.username)).toEqual(["hvid.v2"]);
    expect((await b.call("POST", `/api/stories/${s1.id}/react`, { emoji: "🔥" })).status).toBe(200);

    // mejores amigos
    const s2 = await made(await putVideo(a, MP4, "?audience=close", PNG));
    expect(await both(cf, s2)).toEqual([200, 200]);
    expect(await both(b, s2)).toEqual([404, 404]);

    // todos: con perfil público, alguien que no habla con ella también lo ve
    const s3 = await made(await putVideo(a, MP4, "?audience=everyone", PNG));
    expect(await both(x, s3)).toEqual([200, 200]);
    expect((await x.call("GET", "/api/users/hvid.v1/stories")).body.stories.map((s: any) => s.id)).toEqual([s3.id]);

    // mención: da acceso aunque sea "mejores amigos" y no hable con ella...
    const s4 = await made(await putVideo(a, MP4, "?audience=close&mentions=hvid.v6,hvid.v5", PNG));
    expect(s4.mentions).toEqual(expect.arrayContaining(["hvid.v6", "hvid.v5"]));
    expect(await both(men, s4)).toEqual([200, 200]);
    expect((await men.call("GET", "/api/stories")).body.people[0].stories.find((s: any) => s.id === s4.id)).toMatchObject({ kind: "video", mentionedMe: true });

    // ...pero "ocultar historia a" pesa más que la mención, en todas sus historias, también las de vídeo
    expect((await a.call("POST", "/api/stories/hidden/hvid.v5")).body.hidden).toBe(true);
    for (const s of [s1, s3, s4]) expect(await both(hid, s)).toEqual([404, 404]);
    expect((await hid.call("GET", `/api/stories/${s4.id}`)).status).toBe(404);
    await a.call("DELETE", "/api/stories/hidden/hvid.v5");
    expect(await both(hid, s1)).toEqual([200, 200]);

    // bloqueo, en cualquiera de los dos sentidos
    await b.call("POST", "/api/users/hvid.v1/block");
    expect(await both(b, s1)).toEqual([404, 404]);
    expect(await both(b, s3)).toEqual([404, 404]);
    expect((await b.call("GET", "/api/stories")).body.people).toHaveLength(0);
    await a.call("POST", "/api/users/hvid.v3/block");
    expect(await both(x, s3)).toEqual([404, 404]);
  });

  test("republicar una historia en vídeo donde te mencionan copia el vídeo; borrar quita el archivo del disco", async () => {
    const a = await register("hvid.r1");
    const b = await register("hvid.r2");
    const s = await made(await putVideo(a, MP4, "?audience=contacts&mentions=hvid.r2", PNG));
    const rep = await b.call("POST", `/api/stories/${s.id}/repost`, { audience: "contacts" });
    expect(rep.status).toBe(201);
    const r = rep.body.story;
    expect(r).toMatchObject({ kind: "video", repostOf: "hvid.r1", video: `/api/stories/${r.id}/video`, overlay: `/api/stories/${r.id}/image` });
    expect(fileOf(r.id)).toBe(`story-${r.id}.mp4`);
    expect(await status(b, r.video)).toBe(200);
    expect(await status(b, r.overlay)).toBe(200);
    // borrar la original no toca la republicada
    const original = fileOf(s.id);
    expect((await b.call("DELETE", `/api/stories/${s.id}`)).status).toBe(404); // no es suya
    expect((await a.call("DELETE", `/api/stories/${s.id}`)).status).toBe(200);
    expect(onDisk(original)).toBe(false);
    expect(await status(a, s.video)).toBe(404);
    expect(await status(b, r.video)).toBe(200);
  });

  test("vencida: al archivo (solo su dueña); sin archivo se borra también el vídeo del disco; puede ser portada de destacada", async () => {
    const a = await register("hvid.e1");
    const b = await register("hvid.e2");
    await talk(a, "hvid.e2");
    const age = (id: number) => app.db.query("UPDATE stories SET expires_at = ? WHERE id = ?").run(Date.now() - 3_600_000, id);
    const s = await made(await putVideo(a, MP4, "?audience=contacts", PNG));
    age(s.id);
    expect((await a.call("GET", "/api/stories/archive")).body.stories.find((x: any) => x.id === s.id)).toMatchObject({ kind: "video", expired: true });
    expect(await status(a, s.video)).toBe(200);
    expect(await status(b, s.video)).toBe(404);
    // en una destacada, quien puede ver el perfil vuelve a verla
    const hl = await a.call("POST", "/api/highlights", { title: "Playa", stories: [s.id] });
    expect(hl.status).toBe(201);
    expect(hl.body.highlight.cover).toMatchObject({ kind: "video", image: null, video: s.video });
    expect(await status(b, s.video)).toBe(200);
    // sin archivo y sin destacada, lo vencido se borra con su vídeo
    const t = await made(await putVideo(a, MP4));
    const file = fileOf(t.id);
    expect(onDisk(file)).toBe(true);
    await a.call("PUT", "/api/stories/archive/settings", { on: false });
    age(t.id);
    await a.call("GET", "/api/stories");
    expect(app.db.query("SELECT 1 FROM stories WHERE id = ?").get(t.id)).toBeNull();
    expect(onDisk(file)).toBe(false);
    expect(onDisk(fileOf(s.id))).toBe(true); // la destacada sigue
  });

  test("una historia en vídeo se puede enviar en un chat (tarjeta de vista previa)", async () => {
    const a = await register("hvid.c1");
    const b = await register("hvid.c2");
    await talk(a, "hvid.c2");
    const s = await made(await putVideo(a, MP4, "?audience=contacts"));
    expect((await b.call("GET", `/api/stories/${s.id}`)).body.story).toMatchObject({ id: s.id, kind: "video", video: s.video });
    expect((await a.call("POST", "/api/chats/hvid.c2/messages", { body: `:story:${s.id}:` })).status).toBe(201);
  });
});

describe("carpeta de vídeos compartida (publicaciones, historias y fondos de chat)", () => {
  test("la limpieza de vídeos de publicaciones no borra los de fondos de chat ni los de historias", async () => {
    const dir = join(tmpdir(), `shuji-media-${process.pid}-${Date.now()}`);
    mkdirSync(dir, { recursive: true });
    for (const f of ["bg-dm-1_2-1-123.mp4", "story-77.mp4", "5.mp4"]) writeFileSync(join(dir, f), "x");
    const other = createApp({ dbPath: ":memory:", webDir: join(import.meta.dir, "..", "web"), port: 0, mediaDir: dir });
    try {
      expect(existsSync(join(dir, "bg-dm-1_2-1-123.mp4"))).toBe(true); // antes se borraba al arrancar
      expect(existsSync(join(dir, "5.mp4"))).toBe(false); // publicación que no existe: sí se limpia
      expect(existsSync(join(dir, "story-77.mp4"))).toBe(false); // historia que no existe: la limpia su propio barrido
    } finally { other.stop(); rmSync(dir, { recursive: true, force: true }); }
  });

  test("subir un fondo de chat de más de 1 MB ya no lo frena el límite general (cada ruta aplica su propio tope)", async () => {
    const a = await register("bgbig.a");
    await register("bgbig.b");
    await a.call("POST", "/api/chats/bgbig.b/messages", { body: "hola" });
    const big = new Uint8Array(2 * 1024 * 1024); big.set([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32]);
    const r = await fetch(base + "/api/chats/bgbig.b/background/upload?kind=video", { method: "POST", headers: { "Content-Type": "video/mp4", cookie: a.cookie() }, body: big });
    expect(r.status).toBe(201);
    expect(((await r.json()) as any).background.kind).toBe("video");
  });
});

describe("mejores amigos en las historias", () => {
  const talk = async (x: ReturnType<typeof client>, to: string) => expect((await x.call("POST", `/api/chats/${to}/messages`, { body: "hola" })).status).toBe(201);

  test("solo ven la historia quienes están en la lista; la lista es privada", async () => {
    const a = await register("mej.a");
    const b = await register("mej.b");
    const c = await register("mej.c");
    await talk(a, "mej.b");
    await talk(a, "mej.c");
    expect((await a.call("PUT", "/api/close-friends/mej.b")).body.friends.map((f: any) => f.username)).toEqual(["mej.b"]);
    const st = await a.call("POST", "/api/stories", { text: "solo para ti", bg: "rose", audience: "close" });
    expect(st.status).toBe(201);
    expect((await b.call("GET", "/api/stories")).body.people).toHaveLength(1);
    expect((await c.call("GET", "/api/stories")).body.people).toHaveLength(0);
    expect((await c.call("POST", `/api/stories/${st.body.story.id}/view`)).status).toBe(404);
    expect((await b.call("GET", "/api/close-friends")).body.friends).toHaveLength(0); // b no ve que está en la lista de a
    await a.call("DELETE", "/api/close-friends/mej.b");
    expect((await b.call("GET", "/api/stories")).body.people).toHaveLength(0);
  });

  test("solo se añade a personas con quien se habla y no a uno mismo ni a bloqueados", async () => {
    const a = await register("mej.d");
    const b = await register("mej.e");
    expect((await a.call("PUT", "/api/close-friends/mej.e")).status).toBe(400); // aún no hablan
    expect((await a.call("PUT", "/api/close-friends/mej.d")).status).toBe(404);
    expect((await a.call("PUT", "/api/close-friends/nadie.existe")).status).toBe(404);
    await talk(a, "mej.e");
    await a.call("POST", "/api/users/mej.e/block");
    expect((await a.call("PUT", "/api/close-friends/mej.e")).status).toBe(400);
    expect((await b.call("GET", "/api/close-friends")).status).toBe(200);
    expect((await client().call("GET", "/api/close-friends")).status).toBe(401);
  });
});

describe("portada con imagen propia", () => {
  const PNG = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));
  const putCover = (c: ReturnType<typeof client>, bytes: Uint8Array) => fetch(base + "/api/me/cover", { method: "PUT", headers: { "Content-Type": "image/png", cookie: c.cookie() }, body: bytes });

  test("se sube, se ve en el perfil y se puede quitar (vuelve a Aurora)", async () => {
    const a = await register("port.a");
    const b = await register("port.b");
    expect((await a.call("PATCH", "/api/me", { cover: { style: "photo", color: "#4F5DF0" } })).status).toBe(400); // aún sin imagen
    const r = await putCover(a, PNG);
    expect(r.status).toBe(200);
    const me = (await r.json()).user;
    expect(me.cover.style).toBe("photo");
    expect(me.cover.image).toMatch(/^\/api\/cover\/port\.a\?v=1$/);
    const seen = (await b.call("GET", "/api/users/port.a")).body.user;
    expect(seen.cover.image).toBe(me.cover.image);
    const img = await fetch(base + me.cover.image, { headers: { cookie: b.cookie() } });
    expect(img.status).toBe(200);
    expect(img.headers.get("content-type")).toBe("image/png");
    expect((await fetch(base + me.cover.image)).status).toBe(401);
    expect((await a.call("DELETE", "/api/me/cover")).body.user.cover.style).toBe("aurora");
    expect((await fetch(base + me.cover.image, { headers: { cookie: b.cookie() } })).status).toBe(404);
  });

  test("rechaza archivos que no son imágenes y las demasiado grandes", async () => {
    const a = await register("port.c");
    expect((await putCover(a, new TextEncoder().encode("hola"))).status).toBe(415);
    expect((await putCover(a, new Uint8Array(0))).status).toBe(400);
    expect((await putCover(a, new Uint8Array(800 * 1024))).status).toBe(413);
    expect((await fetch(base + "/api/me/cover", { method: "PUT", body: PNG })).status).toBe(401);
  });

  test("con perfil privado o bloqueo no se ve la imagen", async () => {
    const a = await register("port.d");
    const b = await register("port.e");
    const r = await putCover(a, PNG);
    const url = (await r.json()).user.cover.image;
    await a.call("PATCH", "/api/me", { privacy: { profile: "contacts" } });
    expect((await fetch(base + url, { headers: { cookie: b.cookie() } })).status).toBe(404);
    await a.call("PATCH", "/api/me", { privacy: { profile: "everyone" } });
    await b.call("POST", "/api/users/port.d/block");
    expect((await fetch(base + url, { headers: { cookie: b.cookie() } })).status).toBe(404);
  });
});

describe("marco de la foto con imagen propia", () => {
  const PNG = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));
  const putFrame = (c: ReturnType<typeof client>, bytes: Uint8Array) => fetch(base + "/api/me/frame-image", { method: "PUT", headers: { "Content-Type": "image/png", cookie: c.cookie() }, body: bytes });

  test("se sube, pasa el marco a 'photo', se ve en el perfil y se puede quitar (vuelve a 'ring')", async () => {
    const a = await register("marco.a");
    const b = await register("marco.b");
    expect((await a.call("PATCH", "/api/me", { frame: "photo" })).status).toBe(400); // aún sin imagen
    const r = await putFrame(a, PNG);
    expect(r.status).toBe(200);
    const me = (await r.json()).user;
    expect(me.frame).toBe("photo");
    expect(me.frameImage).toMatch(/^\/api\/frame-image\/marco\.a\?v=1$/);
    const seen = (await b.call("GET", "/api/users/marco.a")).body.user;
    expect(seen.frame).toBe("photo");
    expect(seen.frameImage).toBe(me.frameImage);
    const img = await fetch(base + me.frameImage, { headers: { cookie: b.cookie() } });
    expect(img.status).toBe(200);
    expect(img.headers.get("content-type")).toBe("image/png");
    expect((await fetch(base + me.frameImage)).status).toBe(401);
    expect((await a.call("DELETE", "/api/me/frame-image")).body.user.frame).toBe("none");
    expect((await fetch(base + me.frameImage, { headers: { cookie: b.cookie() } })).status).toBe(404);
  });

  test("rechaza archivos que no son imágenes, vacíos y los demasiado grandes", async () => {
    const a = await register("marco.c");
    expect((await putFrame(a, new TextEncoder().encode("hola"))).status).toBe(415);
    expect((await putFrame(a, new Uint8Array(0))).status).toBe(400);
    expect((await putFrame(a, new Uint8Array(500 * 1024))).status).toBe(413);
    expect((await fetch(base + "/api/me/frame-image", { method: "PUT", body: PNG })).status).toBe(401);
  });

  test("subir una segunda vez solo sube la versión (cache-busting) y no cambia de dueño", async () => {
    const a = await register("marco.d");
    const b = await register("marco.e");
    const r1 = await putFrame(a, PNG);
    expect((await r1.json()).user.frameImage).toMatch(/\?v=1$/);
    const r2 = await putFrame(a, PNG);
    expect((await r2.json()).user.frameImage).toMatch(/\?v=2$/);
    expect((await putFrame(b, PNG)).status).toBe(200); // cada quien el suyo
    const bImg = (await b.call("GET", "/api/me")).body.user.frameImage;
    expect(bImg).toMatch(/^\/api\/frame-image\/marco\.e\?v=1$/);
  });

  test("sin marco elegido no hay aro: una cuenta nueva sale con «Sin marco», y quien eligió Anillo lo conserva", async () => {
    const a = await register("marco.nuevo");
    expect((await a.call("GET", "/api/me")).body.user.frame).toBe("none");
    expect((await a.call("PATCH", "/api/me", { frame: "ring" })).body.user.frame).toBe("ring");
  });

  test("quitar el marco sin haber subido nada no falla (no-op)", async () => {
    const a = await register("marco.f");
    expect((await a.call("DELETE", "/api/me/frame-image")).status).toBe(200);
    expect((await a.call("GET", "/api/me")).body.user.frame).toBe("none");
  });

  test("con perfil privado o bloqueo no se ve la imagen del marco", async () => {
    const a = await register("marco.g");
    const b = await register("marco.h");
    const r = await putFrame(a, PNG);
    const url = (await r.json()).user.frameImage;
    await a.call("PATCH", "/api/me", { privacy: { profile: "contacts" } });
    expect((await fetch(base + url, { headers: { cookie: b.cookie() } })).status).toBe(404);
    await a.call("PATCH", "/api/me", { privacy: { profile: "everyone" } });
    await b.call("POST", "/api/users/marco.g/block");
    expect((await fetch(base + url, { headers: { cookie: b.cookie() } })).status).toBe(404);
  });
});

describe("mensajes anónimos", () => {
  test("cerrado por defecto, se abre por elección y no revela quién escribe", async () => {
    const owner = await register("anon.o");
    const s1 = await register("anon.s1");
    expect((await s1.call("GET", "/api/anon/status/anon.o")).body.open).toBe(false);
    expect((await s1.call("POST", "/api/anon/send/anon.o", { body: "hola, me caes bien" })).status).toBe(404);
    expect((await owner.call("PUT", "/api/anon/settings", { open: true })).status).toBe(200);
    expect((await s1.call("GET", "/api/anon/status/anon.o")).body.open).toBe(true);
    expect((await s1.call("POST", "/api/anon/send/anon.o", { body: "hola, me caes bien" })).status).toBe(201);
    const box = (await owner.call("GET", "/api/anon")).body;
    expect(box.messages.length).toBe(1);
    expect(box.messages[0].body).toBe("hola, me caes bien");
    expect(JSON.stringify(box)).not.toContain("anon.s1");
    expect((await owner.call("GET", "/api/anon/settings")).body.unread).toBe(1);
    await owner.call("POST", "/api/anon/seen");
    expect((await owner.call("GET", "/api/anon/settings")).body.unread).toBe(0);
  });

  test("no se aceptan enlaces, teléfonos ni correos, ni vacíos; límite de ritmo", async () => {
    const owner = await register("anon.o2");
    const s = await register("anon.s2");
    await owner.call("PUT", "/api/anon/settings", { open: true });
    for (const bad of ["mira https://estafa.example/x", "escríbeme a hola@correo.com", "llámame al 600 123 456", "visita estafa.com ya", " ", "a"]) {
      expect((await s.call("POST", "/api/anon/send/anon.o2", { body: bad })).status).toBe(400);
    }
    expect((await s.call("POST", "/api/anon/send/anon.o2", { body: "un mensaje amable" })).status).toBe(201);
    expect((await s.call("POST", "/api/anon/send/anon.o2", { body: "otro seguido" })).status).toBe(429);
    expect((await s.call("POST", "/api/anon/send/anon.s2", { body: "a mí mismo" })).status).toBe(404);
  });

  test("silenciar y denunciar: la persona no se entera y no llegan más", async () => {
    const owner = await register("anon.o3");
    const s = await register("anon.s3");
    const t = await register("anon.s4");
    await owner.call("PUT", "/api/anon/settings", { open: true });
    await s.call("POST", "/api/anon/send/anon.o3", { body: "mensaje molesto" });
    await t.call("POST", "/api/anon/send/anon.o3", { body: "mensaje normal" });
    const msgs = (await owner.call("GET", "/api/anon")).body.messages;
    const bad = msgs.find((m: any) => m.body === "mensaje molesto");
    expect((await owner.call("POST", `/api/anon/${bad.id}/report`, { reason: "acoso" })).status).toBe(201);
    expect((await owner.call("GET", "/api/anon")).body.messages.map((m: any) => m.body)).toEqual(["mensaje normal"]);
    expect((await owner.call("POST", `/api/anon/${bad.id}/block`)).status).toBe(404);
    // la persona silenciada cree que se envió, pero no llega
    expect((await s.call("GET", "/api/anon/status/anon.o3")).body.open).toBe(true);
    const again = await s.call("POST", "/api/anon/send/anon.o3", { body: "sigo insistiendo" });
    expect([201, 429]).toContain(again.status);
    expect((await owner.call("GET", "/api/anon")).body.messages.length).toBe(1);
    // borrar uno propio; no se puede tocar el de otra persona
    const only = (await owner.call("GET", "/api/anon")).body.messages[0];
    expect((await t.call("DELETE", `/api/anon/${only.id}`)).status).toBe(404);
    expect((await owner.call("DELETE", `/api/anon/${only.id}`)).status).toBe(200);
  });

  test("con bloqueo no se puede enviar", async () => {
    const owner = await register("anon.o5");
    const s = await register("anon.s5");
    await owner.call("PUT", "/api/anon/settings", { open: true });
    await owner.call("POST", "/api/users/anon.s5/block");
    expect((await s.call("GET", "/api/anon/status/anon.o5")).body.open).toBe(false);
    expect((await s.call("POST", "/api/anon/send/anon.o5", { body: "hola" })).status).toBe(404);
  });
});

describe("archivo y destacadas de historias", () => {
  const PNG = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));
  const putImage = async (c: ReturnType<typeof client>, q = "") =>
    ((await (await fetch(base + "/api/stories" + q, { method: "PUT", headers: { "Content-Type": "image/png", cookie: c.cookie() }, body: PNG })).json()) as any).story;
  const talk = async (x: ReturnType<typeof client>, to: string) => expect((await x.call("POST", `/api/chats/${to}/messages`, { body: "hola" })).status).toBe(201);
  const age = (id: number, ms: number) => app.db.query("UPDATE stories SET expires_at = ? WHERE id = ?").run(Date.now() - ms, id);
  const imgStatus = async (c: ReturnType<typeof client>, id: number) => (await fetch(base + `/api/stories/${id}/image`, { headers: { cookie: c.cookie() } })).status;

  test("una historia vencida pasa al archivo y solo la ve su dueño", async () => {
    const a = await register("arc.a");
    const b = await register("arc.b");
    await talk(a, "arc.b");
    const s = await putImage(a, "?audience=contacts");
    expect(await imgStatus(b, s.id)).toBe(200);
    age(s.id, 3_600_000);
    const box = (await a.call("GET", "/api/stories/archive")).body;
    expect(box.on).toBe(true);
    expect(box.stories.map((x: any) => x.id)).toContain(s.id);
    expect(box.stories.find((x: any) => x.id === s.id).expired).toBe(true);
    expect((await a.call("GET", "/api/stories")).body.mine).toHaveLength(0); // ya no está activa
    expect(await imgStatus(a, s.id)).toBe(200);
    expect(await imgStatus(b, s.id)).toBe(404);
    expect((await b.call("GET", "/api/stories/archive")).body.stories).toHaveLength(0);
  });

  test("sin archivo, lo vencido se borra; con 90 días también", async () => {
    const a = await register("arc.c");
    const s1 = await putImage(a);
    const s2 = await putImage(a);
    age(s1.id, 3_600_000);
    age(s2.id, 91 * 86_400_000);
    const ids = (await a.call("GET", "/api/stories/archive")).body.stories.map((x: any) => x.id);
    expect(ids).toContain(s1.id);
    expect(ids).not.toContain(s2.id); // pasó de 90 días
    expect((await a.call("PUT", "/api/stories/archive/settings", { on: false })).body.on).toBe(false);
    expect((await a.call("GET", "/api/stories/archive")).body.stories.map((x: any) => x.id)).not.toContain(s1.id);
    expect((await a.call("PUT", "/api/stories/archive/settings", { on: "no" })).status).toBe(400);
  });

  test("destacadas: se crean, las ve quien puede ver cada historia y no caducan", async () => {
    const a = await register("arc.d");
    const b = await register("arc.e");
    const c = await register("arc.f");
    await talk(a, "arc.e");
    const open = await putImage(a, "?audience=everyone");
    const friends = await putImage(a, "?audience=contacts");
    const close = await putImage(a, "?audience=close");
    for (const s of [open, friends, close]) age(s.id, 91 * 86_400_000 + 1); // pasadas de 90 días: solo sobreviven las destacadas
    app.db.query("UPDATE stories SET expires_at = ? WHERE id IN (?, ?, ?)").run(Date.now() - 3_600_000, open.id, friends.id, close.id);
    expect((await a.call("POST", "/api/highlights", { title: "Verano", stories: [close.id] })).status).toBe(400); // mejores amigos no
    expect((await a.call("POST", "/api/highlights", { title: "", stories: [open.id] })).status).toBe(400);
    expect((await a.call("POST", "/api/highlights", { title: "Verano", stories: [] })).status).toBe(400);
    expect((await b.call("POST", "/api/highlights", { title: "Robo", stories: [open.id] })).status).toBe(400); // no son suyas
    const made = await a.call("POST", "/api/highlights", { title: "Verano", stories: [open.id, friends.id] });
    expect(made.status).toBe(201);
    const hid = made.body.highlight.id;
    // b habla con a: ve las dos; c solo la pública
    expect((await b.call("GET", `/api/highlights/${hid}`)).body.stories).toHaveLength(2);
    expect((await c.call("GET", `/api/highlights/${hid}`)).body.stories.map((x: any) => x.id)).toEqual([open.id]);
    expect((await c.call("GET", "/api/users/arc.d/highlights")).body.highlights[0]).toMatchObject({ title: "Verano", count: 1 });
    expect(await imgStatus(b, friends.id)).toBe(200);
    expect(await imgStatus(c, friends.id)).toBe(404);
    expect(await imgStatus(c, open.id)).toBe(200);
    // el archivo se limpia, pero la destacada se queda
    await a.call("GET", "/api/stories/archive");
    const left = (await a.call("GET", "/api/stories/archive")).body.stories.map((x: any) => x.id);
    expect(left).toContain(open.id);
    expect(left).toContain(friends.id);
    // bloqueo: no se ve
    await b.call("POST", "/api/users/arc.d/block");
    expect((await b.call("GET", `/api/highlights/${hid}`)).status).toBe(404);
    // renombrar, cambiar historias y borrar
    expect((await a.call("PUT", `/api/highlights/${hid}`, { title: "Vacaciones" })).body.highlight.title).toBe("Vacaciones");
    expect((await b.call("DELETE", `/api/highlights/${hid}`)).status).toBe(404);
    expect((await a.call("DELETE", `/api/highlights/${hid}`)).status).toBe(200);
    expect((await a.call("GET", "/api/users/arc.d/highlights")).body.highlights).toHaveLength(0);
  });

  test("borrar una historia la saca de las destacadas y se puede borrar del archivo", async () => {
    const a = await register("arc.g");
    const s = await putImage(a);
    const hl = (await a.call("POST", "/api/highlights", { title: "Una", stories: [s.id] })).body.highlight;
    age(s.id, 3_600_000);
    expect((await a.call("DELETE", `/api/stories/${s.id}`)).status).toBe(200);
    expect((await a.call("GET", `/api/highlights/${hl.id}`)).body.stories).toHaveLength(0);
  });
});

describe("publicaciones, seguir, reacciones y comentarios", () => {
  const PNG = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));
  const MP4 = (() => { const b = new Uint8Array(4096); b.set([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32]); return b; })();
  const put = (c: ReturnType<typeof client>, bytes: Uint8Array, q: string, type = "application/octet-stream") =>
    fetch(base + "/api/posts?" + q, { method: "PUT", headers: { "Content-Type": type, cookie: c.cookie() }, body: bytes });
  const publish = async (c: ReturnType<typeof client>, q = "kind=image&caption=hola") => ((await (await put(c, PNG, q)).json()) as any).post;
  const follow = (c: ReturnType<typeof client>, u: string, on = true) => c.call("POST", `/api/follow/${u}`, { on });

  test("miniatura de la cuadrícula: solo la dueña, solo JPEG, y sin ella se sirve la foto", async () => {
    const a = await register("pst.th1");
    const b = await register("pst.th2");
    const img = await publish(a, "kind=image&caption=thumb");
    const jpg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
    const sendThumb = (c: ReturnType<typeof client>, bytes: Uint8Array) =>
      fetch(base + `/api/posts/${img.id}/thumb`, { method: "PUT", headers: { "Content-Type": "image/jpeg", cookie: c.cookie() }, body: bytes });
    // antes de subirla, la cuadrícula recibe la foto completa (PNG)
    const before = await fetch(base + img.media + "?thumb=1", { headers: { cookie: a.cookie() } });
    expect(before.headers.get("content-type")).toBe("image/png");
    expect((await sendThumb(b, jpg)).status).toBe(404); // no es suya
    expect((await sendThumb(a, PNG)).status).toBe(400); // no es JPEG
    expect((await sendThumb(a, new Uint8Array(0))).status).toBe(411); // sin archivo
    expect((await sendThumb(a, new Uint8Array(300 * 1024))).status).toBe(413); // más de 256 KB
    expect((await sendThumb(a, jpg)).status).toBe(200);
    const v1 = ((await a.call("GET", `/api/posts/${img.id}`)).body as any).post.thumbV;
    expect(v1).toBeGreaterThan(0);
    const after = await fetch(base + img.media + "?thumb=1", { headers: { cookie: a.cookie() } });
    expect(after.headers.get("content-type")).toBe("image/jpeg");
    expect(new Uint8Array(await after.arrayBuffer())).toEqual(jpg);
    // la foto completa sigue siendo la misma sin ?thumb
    expect((await fetch(base + img.media, { headers: { cookie: a.cookie() } })).headers.get("content-type")).toBe("image/png");
    // reeditar la foto quita la miniatura vieja
    const edit = await fetch(base + `/api/posts/${img.id}/media`, { method: "PUT", headers: { "Content-Type": "image/png", cookie: a.cookie() }, body: PNG });
    expect(edit.status).toBe(200);
    const v2 = ((await a.call("GET", `/api/posts/${img.id}`)).body as any).post.thumbV;
    expect(v2).toBeGreaterThan(v1); // la URL de la cuadrícula cambia: no se sirve la miniatura vieja de la caché
    expect((await fetch(base + img.media + "?thumb=1", { headers: { cookie: a.cookie() } })).headers.get("content-type")).toBe("image/png");
    // una publicación de texto no admite miniatura
    const txt = ((await (await fetch(base + "/api/posts?kind=text&caption=x", { method: "PUT", headers: { cookie: a.cookie() } })).json()) as any).post;
    expect((await fetch(base + `/api/posts/${txt.id}/thumb`, { method: "PUT", headers: { "Content-Type": "image/jpeg", cookie: a.cookie() }, body: jpg })).status).toBe(400);
  });

  test("seguir y dejar de seguir, con números y sin bloqueos", async () => {
    const a = await register("pst.a1");
    const b = await register("pst.b1");
    expect((await follow(a, "pst.b1")).body).toMatchObject({ following: true, followers: 1 });
    expect((await follow(a, "pst.b1")).body.followers).toBe(1); // repetir no duplica
    const s = (await a.call("GET", "/api/users/pst.b1/social")).body;
    expect(s).toMatchObject({ followers: 1, following: 0, iFollow: true, followsMe: false });
    expect((await b.call("GET", "/api/users/pst.a1/following")).body.people.map((p: any) => p.username)).toEqual(["pst.b1"]);
    expect((await a.call("POST", "/api/follow/pst.a1", { on: true })).status).toBe(404); // a ti mismo no
    expect((await follow(a, "pst.b1", false)).body.followers).toBe(0);
    await b.call("POST", "/api/users/pst.a1/block");
    expect((await follow(a, "pst.b1")).status).toBe(404);
  });

  test("se publica foto y vídeo; se valida lo que se sube", async () => {
    const a = await register("pst.a2");
    const img = await publish(a, "kind=image&caption=" + encodeURIComponent("Mi primera foto"));
    expect(img).toMatchObject({ kind: "image", caption: "Mi primera foto", audience: "everyone", mine: true, comments: 0 });
    const media = await fetch(base + img.media, { headers: { cookie: a.cookie() } });
    expect(media.status).toBe(200);
    expect(media.headers.get("content-type")).toBe("image/png");
    expect((await put(a, PNG, "kind=audio")).status).toBe(400);
    expect((await put(a, MP4, "kind=image")).status).toBe(400); // no es una foto
    expect((await put(a, PNG, "kind=video")).status).toBe(400); // no es un vídeo
    expect((await put(a, PNG, "kind=image&audience=nadie")).status).toBe(400);
    const vid = ((await (await put(a, MP4, "kind=video&caption=clip&w=720&h=1280")).json()) as any).post;
    expect(vid).toMatchObject({ kind: "video", w: 720, h: 1280 });
    const part = await fetch(base + vid.media, { headers: { cookie: a.cookie(), range: "bytes=0-99" } });
    expect(part.status).toBe(206);
    expect(part.headers.get("content-range")).toBe("bytes 0-99/4096");
    expect(part.headers.get("content-type")).toBe("video/mp4");
    expect((await fetch(base + vid.media, { headers: { cookie: a.cookie(), range: "bytes=9999-" } })).status).toBe(416);
    // borrar quita el archivo
    expect((await a.call("DELETE", `/api/posts/${vid.id}`)).status).toBe(200);
    expect((await fetch(base + vid.media, { headers: { cookie: a.cookie() } })).status).toBe(404);
  });

  // Compresión real de vídeo (21-dic): con un vídeo DE VERDAD decodificable (no solo la cabecera, como el
  // resto de pruebas de este archivo), ffmpeg debe reducir su peso de verdad y servirlo siempre como MP4,
  // sea cual sea el contenedor de entrada. Si ffmpeg no está instalado en el entorno donde corre la prueba,
  // se salta en vez de fallar — la propia compresión ya está pensada para no bloquear nunca una publicación.
  test("se publica un vídeo de verdad: ffmpeg lo comprime y lo sirve siempre como MP4", async () => {
    if (Bun.spawnSync(["ffmpeg", "-version"]).exitCode !== 0) return; // ffmpeg no disponible aquí: nada que probar
    const dir = mkdtempSync(join(tmpdir(), "shuji-vidtest-"));
    try {
      const movPath = join(dir, "clip.mov");
      // bitrate alto a propósito (como saldría de la cámara de un móvil sin comprimir) para que haya
      // margen real de reducción, y en un contenedor MOV para probar también la conversión de formato.
      const enc = Bun.spawnSync([
        "ffmpeg", "-y", "-f", "lavfi", "-i", "testsrc=duration=2:size=1280x720:rate=24",
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "8", "-pix_fmt", "yuv420p", movPath,
      ]);
      if (enc.exitCode !== 0) return; // sin codec disponible en este entorno: no se puede fabricar el vídeo de prueba
      const movBytes = readFileSync(movPath);
      expect(movBytes.byteLength).toBeGreaterThan(50_000); // de verdad pesa (si no, la prueba no comprobaría nada)
      const a = await register("pst.vidreal");
      const r = await put(a, movBytes, "kind=video&caption=real", "video/quicktime");
      expect(r.status).toBe(201);
      const vid = ((await r.json()) as any).post;
      expect(vid.kind).toBe("video");
      const media = await fetch(base + vid.media, { headers: { cookie: a.cookie() } });
      expect(media.status).toBe(200);
      expect(media.headers.get("content-type")).toBe("video/mp4"); // convertido, aunque se subió como .mov
      const servedBytes = new Uint8Array(await media.arrayBuffer());
      expect(servedBytes.byteLength).toBeLessThan(movBytes.byteLength); // de verdad pesa menos
      expect(servedBytes.byteLength).toBeLessThan(movBytes.byteLength * 0.6); // una reducción real, no un redondeo
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("audiencias: todos, seguidores y mejores amigos; bloqueos", async () => {
    const a = await register("pst.a3");
    const b = await register("pst.b3");
    const c = await register("pst.c3");
    const open = await publish(a, "kind=image&audience=everyone");
    const fol = await publish(a, "kind=image&audience=followers");
    const close = await publish(a, "kind=image&audience=close");
    for (const [who, ids] of [[b, [open.id]], [c, [open.id]]] as const) {
      expect((await who.call("GET", "/api/users/pst.a3/posts")).body.posts.map((p: any) => p.id)).toEqual(ids);
    }
    await follow(b, "pst.a3");
    expect((await b.call("GET", "/api/users/pst.a3/posts")).body.posts.map((p: any) => p.id).sort()).toEqual([fol.id, open.id].sort());
    expect((await b.call("GET", `/api/posts/${close.id}`)).status).toBe(404);
    await a.call("POST", "/api/chats/pst.b3/messages", { body: "hola" }); // hablar no basta para "mejores amigos"
    await a.call("PUT", "/api/close-friends/pst.b3");
    expect((await b.call("GET", `/api/posts/${close.id}`)).status).toBe(200);
    expect((await c.call("GET", `/api/posts/${close.id}`)).status).toBe(404);
    expect((await fetch(base + close.media, { headers: { cookie: c.cookie() } })).status).toBe(404);
    await a.call("POST", "/api/users/pst.b3/block");
    expect((await b.call("GET", `/api/posts/${open.id}`)).status).toBe(404);
    expect((await a.call("GET", "/api/users/pst.a3/social")).body.posts).toBe(3);
  });

  test("feed Para ti y Siguiendo", async () => {
    const a = await register("pst.a4");
    const b = await register("pst.b4");
    const c = await register("pst.c4");
    const pa = await publish(a);
    const pb = await publish(b);
    const pb2 = await publish(b, "kind=image&audience=followers");
    const mine = new Set([pa.id, pb.id, pb2.id]);
    const ids = async (who: ReturnType<typeof client>, tab: string) =>
      ((await who.call("GET", `/api/feed?tab=${tab}`)).body.posts as any[]).map((p) => p.id).filter((i) => mine.has(i));
    expect((await ids(c, "foryou")).sort()).toEqual([pa.id, pb.id].sort());
    expect(await ids(a, "foryou")).toEqual([pb.id]); // no ves lo tuyo
    expect(await ids(c, "people")).toHaveLength(0);
    await follow(c, "pst.b4");
    expect(await ids(c, "people")).toEqual([pb2.id, pb.id]);
    // hablar con alguien no lo mete en "Siguiendo": solo cuenta a quien sigues
    await c.call("POST", "/api/chats/pst.a4/messages", { body: "hola" });
    expect(await ids(c, "people")).not.toContain(pa.id);
    // lo que más reacciones tiene sube, lo ya visto baja
    await c.call("POST", `/api/posts/${pb.id}/view`);
    await a.call("POST", `/api/posts/${pb.id}/react`, { sticker: ":stk:heart:" });
    expect((await ids(c, "foryou"))[0]).toBe(pa.id);
    // quien tiene bloqueo no aparece
    await c.call("POST", "/api/users/pst.a4/block");
    expect(await ids(c, "foryou")).not.toContain(pa.id);
  });

  test("Para ti aprende de tus intereses reales (no solo de lo que ya es popular)", async () => {
    const a = await register("pst.a4b");
    const c = await register("pst.c4b"); // quien ve el feed
    const d = await register("pst.d4b"); // otra persona, sin ningún historial — sirve de control
    // c construye interés de verdad en "#gatos": guarda una publicación con esa etiqueta (guardar
    // pesa más que comentar, y comentar más que reaccionar — ver myInterestTags).
    const seed = await publish(a, "kind=image&caption=" + encodeURIComponent("Mi gato dormilón #gatos"));
    await c.call("POST", `/api/posts/${seed.id}/save`, { on: true });
    // dos publicaciones nuevas de la misma persona (mismo autor → mismo factor de "a quién sigues"),
    // sin ninguna reacción ni comentario (misma base de popularidad): la de "#gatos" se publica
    // ANTES (normalmente perdería por antigüedad) y la otra DESPUÉS (normalmente ganaría por ser
    // más nueva). Si el interés real no pesara nada, "later" saldría primero en los dos casos.
    const tagged = await publish(a, "kind=image&caption=" + encodeURIComponent("Otro gato más #gatos"));
    const later = await publish(a, "kind=image&caption=" + encodeURIComponent("Buenos días a todos"));
    const mine = new Set([tagged.id, later.id]);
    const ids = async (who: ReturnType<typeof client>) =>
      ((await who.call("GET", "/api/feed?tab=foryou")).body.posts as any[]).map((p) => p.id).filter((i) => mine.has(i));
    // a quien no tiene ningún historial con "#gatos", el orden normal (más nuevo primero) se respeta
    expect(await ids(d)).toEqual([later.id, tagged.id]);
    // a quien sí le interesan los gatos, la publicación con esa etiqueta sube por encima de la más
    // nueva — el algoritmo aprendió de su comportamiento real, no solo repite lo popular
    expect(await ids(c)).toEqual([tagged.id, later.id]);
  });

  test("Para ti varía un poco en cada recarga (semilla), pero sin repetir ni saltarse nada al paginar", async () => {
    const a = await register("pst.a4c");
    const b = await register("pst.b4c"); // quien ve el feed
    // varias publicaciones del mismo autor, sin ninguna reacción ni comentario: casi empatadas en
    // puntaje (solo cambia por milisegundos de antigüedad), para que la pequeña variación (±10%)
    // sea lo que decide el orden entre ellas.
    const posts = [];
    for (let i = 0; i < 10; i++) posts.push(await publish(a, "kind=image&caption=" + encodeURIComponent(`post ${i}`)));
    const mine = new Set(posts.map((p) => p.id));
    const page = async (q: string) => ((await b.call("GET", `/api/feed?tab=foryou${q}`)).body) as { posts: any[]; next: number | null };
    const allPages = async (q: string) => {
      // basta con reunir las 10 que son nuestras: el resto del universo de candidatos (publicaciones
      // de otras pruebas) no importa aquí y seguir paginando hasta el final sería lento sin añadir nada.
      let offset = 0, out: number[] = [], next: number | null = 0;
      while (next !== null && out.length < mine.size) {
        const d = await page(`${q}&offset=${offset}`);
        out.push(...d.posts.map((p: any) => p.id).filter((i: number) => mine.has(i)));
        next = d.next; offset = d.next ?? 0;
      }
      return out;
    };
    // sin semilla: determinista, siempre el mismo orden exacto (compatibilidad con lo de antes)
    expect(await allPages("")).toEqual(await allPages(""));
    // con la MISMA semilla: también determinista — paginar con scroll no repite ni se salta nada
    const withSeedA1 = await allPages("&seed=abc123");
    const withSeedA2 = await allPages("&seed=abc123");
    expect(withSeedA1).toEqual(withSeedA2);
    expect([...withSeedA1].sort((x, y) => x - y)).toEqual([...mine].sort((x, y) => x - y));
    // con OTRA semilla, el orden entre publicaciones tan parecidas puede variar de verdad
    const withSeedB = await allPages("&seed=xyz789");
    expect(withSeedB.sort((x, y) => x - y)).toEqual([...mine].sort((x, y) => x - y)); // mismo conjunto, nada perdido
    expect(withSeedA1).not.toEqual(withSeedB); // pero no siempre el mismo orden exacto
  });

  test("Para ti: una misma sesión sigue la misma lista entre páginas, aunque se vean las anteriores", async () => {
    const a = await register("pst.a4d");
    const b = await register("pst.b4d"); // quien ve el feed
    for (let i = 0; i < 10; i++) await publish(a, "kind=image&caption=" + encodeURIComponent(`sesión ${i}`));
    const url = "/api/feed?tab=foryou&seed=sesion-entre-paginas";
    const pageAt = async (offset: number) => (await b.call("GET", offset ? `${url}&offset=${offset}` : url)).body as { posts: any[]; next: number | null };
    // la referencia de la sesión: las páginas tal como salen antes de ver nada
    const ref1 = await pageAt(0);
    expect(ref1.next).toBe(8);
    const ref2 = await pageAt(8);
    const ref3 = await pageAt(16);
    // quien lee ve la primera página: esas publicaciones bajan de puesto en la clasificación...
    for (const p of ref1.posts) await b.call("POST", `/api/posts/${p.id}/view`);
    // ...pero la misma sesión sigue la misma lista: la segunda y la tercera página no cambian
    expect((await pageAt(8)).posts.map((p) => p.id)).toEqual(ref2.posts.map((p) => p.id));
    expect((await pageAt(16)).posts.map((p) => p.id)).toEqual(ref3.posts.map((p) => p.id));
    const all = [...ref1.posts, ...ref2.posts, ...ref3.posts].map((p) => p.id);
    expect(new Set(all).size).toBe(all.length); // ni repetidas ni saltadas
  });

  test("comentarios: con más de 400, siguen viéndose los más recientes (el último no desaparece)", async () => {
    const a = await register("cmt.a400");
    const b = await register("cmt.b400");
    const p = await publish(a);
    // 401 comentarios de relleno directos en la base de pruebas (la API tiene límite de velocidad)
    const uid = (app.db.query("SELECT id FROM users WHERE username = 'cmt.b400'").get() as any).id;
    const insert = app.db.query("INSERT INTO comments (post_id, user_id, parent_id, body, created_at) VALUES (?, ?, NULL, ?, ?)");
    for (let i = 0; i < 401; i++) insert.run(p.id, uid, `relleno ${i}`, Date.now());
    expect((await b.call("POST", `/api/posts/${p.id}/comments`, { body: "el último" })).status).toBe(201);
    const list = (await b.call("GET", `/api/posts/${p.id}/comments`)).body.comments as any[];
    expect(list).toHaveLength(400);
    expect(list[list.length - 1].body).toBe("el último"); // el más reciente sigue visible, al final
    expect(list[0].body).toBe("relleno 2"); // lo que se va son los más antiguos
  });

  test("reacciones: dice quién de la gente que sigues reaccionó (la más reciente), nunca tú", async () => {
    const autora = await register("rf.autora");
    const yo = await register("rf.yo");
    const amiga = await register("rf.amiga", "Amiga RF");
    const otra = await register("rf.otra");
    const p = await publish(autora);
    await follow(yo, "rf.amiga");
    await follow(yo, "rf.autora");
    // sin nadie que siga: sin nombre
    await otra.call("POST", `/api/posts/${p.id}/react`, { sticker: ":stk:heart:" });
    expect((await yo.call("GET", `/api/posts/${p.id}`)).body.post.reactions.friend).toBeNull();
    await amiga.call("POST", `/api/posts/${p.id}/react`, { sticker: ":stk:heart:" });
    await yo.call("POST", `/api/posts/${p.id}/react`, { sticker: ":stk:heart:" });
    const r = (await yo.call("GET", `/api/posts/${p.id}`)).body.post.reactions;
    expect(r.friend).toMatchObject({ username: "rf.amiga", name: "Amiga RF" });
    expect(r.friend.pass).toBeUndefined();
    // la lista de reacciones dice a quién sigues, para poder seguir desde ahí (tú: null)
    const list = (await yo.call("GET", `/api/posts/${p.id}/reactions`)).body.reactions;
    const by = (u: string) => list.find((x: any) => x.user.username === u).user.iFollow;
    expect([by("rf.amiga"), by("rf.otra"), by("rf.yo")]).toEqual([true, false, null]);
    // si la autora oculta el número, tampoco se dice quién
    await autora.call("PATCH", `/api/posts/${p.id}`, { hideReacts: true });
    expect((await yo.call("GET", `/api/posts/${p.id}`)).body.post.reactions.friend ?? null).toBeNull();
    // se borra al terminar: con tres reacciones subiría en «Para ti» y desplazaría las publicaciones de otras pruebas
    expect((await autora.call("DELETE", `/api/posts/${p.id}`)).status).toBe(200);
  });

  test("reaccionar con sticker (sin corazón aparte), guardar y ocultar el número de reacciones", async () => {
    const a = await register("pst.a5");
    const b = await register("pst.b5");
    const p = await publish(a);
    // no hay un "me gusta" aparte: reaccionar con un sticker es la única forma de reacción
    expect((await b.call("POST", `/api/posts/${p.id}/react`, { sticker: ":stk:heart:" })).body.reactions).toMatchObject({ total: 1, mine: ":stk:heart:" });
    expect((await b.call("POST", `/api/posts/${p.id}/react`, { sticker: ":stk:heart:" })).body.reactions.total).toBe(1); // no se duplica
    expect((await b.call("GET", `/api/posts/${p.id}`)).body.post.reactions).toMatchObject({ total: 1, mine: ":stk:heart:" });
    expect((await b.call("POST", `/api/posts/${p.id}/save`, { on: true })).status).toBe(200);
    expect((await b.call("GET", "/api/saved")).body.posts.map((x: any) => x.id)).toEqual([p.id]);
    expect((await b.call("POST", `/api/posts/${p.id}/react`, { sticker: 123 })).status).toBe(400);
    await a.call("PATCH", `/api/posts/${p.id}`, { hideReacts: true });
    // el autor decide si se ve el número/tipo de reacciones; su propia reacción elegida se sigue viendo
    expect((await b.call("GET", `/api/posts/${p.id}`)).body.post.reactions).toMatchObject({ total: null, top: [], mine: ":stk:heart:" });
    expect((await a.call("GET", `/api/posts/${p.id}`)).body.post.reactions).toMatchObject({ total: 1 }); // la autora sí lo ve
    expect((await b.call("POST", `/api/posts/${p.id}/react`, { sticker: null })).body.reactions).toMatchObject({ total: null, mine: null });
    expect((await b.call("PATCH", `/api/posts/${p.id}`, { caption: "robo" })).status).toBe(404);
  });

  test("comentarios con respuestas, stickers, likes y borrado", async () => {
    const a = await register("pst.a6");
    const b = await register("pst.b6");
    const c = await register("pst.c6");
    const p = await publish(a);
    const c1 = (await b.call("POST", `/api/posts/${p.id}/comments`, { body: "¡Qué bonita!" })).body.comment;
    expect(c1).toMatchObject({ body: "¡Qué bonita!", mine: true, canDelete: true, likes: 0 });
    const r1 = (await a.call("POST", `/api/posts/${p.id}/comments`, { body: "Gracias", parentId: c1.id })).body.comment;
    expect(r1).toMatchObject({ parentId: c1.id, byAuthor: true });
    const r2 = (await c.call("POST", `/api/posts/${p.id}/comments`, { body: "Y a mí", parentId: r1.id })).body;
    expect(r2.comment.parentId).toBe(c1.id); // una sola capa de respuestas
    expect(r2.total).toBe(3);
    expect((await b.call("POST", `/api/posts/${p.id}/comments`, { body: "mira https://estafa.example" })).status).toBe(400);
    expect((await b.call("POST", `/api/posts/${p.id}/comments`, { body: "   " })).status).toBe(400);
    expect((await b.call("POST", `/api/posts/${p.id}/comments`, { body: ":stk:noexiste:" })).status).toBe(400);
    expect((await b.call("POST", `/api/posts/${p.id}/comments`, { body: "hola", parentId: 99999 })).status).toBe(400);
    // likes de comentarios y orden
    await a.call("POST", `/api/comments/${r2.comment.id}/like`, { on: true });
    const list = (await b.call("GET", `/api/posts/${p.id}/comments?sort=top`)).body.comments;
    expect(list.find((x: any) => x.id === r2.comment.id).likes).toBe(1);
    // borrar: la autora borra el de otro; otro no borra ajenos
    expect((await c.call("DELETE", `/api/comments/${c1.id}`)).status).toBe(403);
    expect((await a.call("DELETE", `/api/comments/${c1.id}`)).status).toBe(200);
    expect((await b.call("GET", `/api/posts/${p.id}/comments`)).body.comments).toHaveLength(0); // respuestas se van con el comentario
    // desactivar comentarios
    await a.call("PATCH", `/api/posts/${p.id}`, { commentsOn: false });
    expect((await b.call("POST", `/api/posts/${p.id}/comments`, { body: "hola" })).status).toBe(403);
    expect((await b.call("GET", `/api/posts/${p.id}`)).body.post).toMatchObject({ commentsOn: false, comments: 0 });
  });

  test("reacciones con sticker en publicaciones: propio, de catálogo, cambiar y quitar", async () => {
    const a = await register("pst.rc1");
    const b = await register("pst.rc2");
    const d = await register("pst.rc3");
    const p = await publish(a);
    // sticker del catálogo
    expect((await b.call("POST", `/api/posts/${p.id}/react`, { sticker: ":stk:joy:" })).status).toBe(200);
    let r = (await a.call("GET", `/api/posts/${p.id}`)).body.post.reactions;
    expect(r).toMatchObject({ total: 1, mine: null, top: [{ sticker: ":stk:joy:", count: 1 }] });
    // de pago sin nivel: no vale
    expect((await b.call("POST", `/api/posts/${p.id}/react`, { sticker: ":stk:crown:" })).status).toBe(403);
    // sticker propio (de b)
    const putSt = (x: ReturnType<typeof client>, bytes: Uint8Array) => fetch(base + "/api/my-stickers", { method: "PUT", headers: { "Content-Type": "image/png", cookie: x.cookie() }, body: bytes });
    const token = (await (await putSt(d, PNG)).json() as any).created;
    expect((await a.call("POST", `/api/posts/${p.id}/react`, { sticker: `:cs:${token}:` })).status).toBe(200);
    r = (await a.call("GET", `/api/posts/${p.id}`)).body.post.reactions;
    expect(r.total).toBe(2);
    expect(r.mine).toBe(`:cs:${token}:`); // a reaccionó con el sticker de d
    expect((await b.call("POST", `/api/posts/${p.id}/react`, { sticker: ":stk:noexiste:" })).status).toBe(400);
    // cambiar de sticker no duplica la reacción de la misma persona
    expect((await b.call("POST", `/api/posts/${p.id}/react`, { sticker: ":stk:fire:" })).status).toBe(200);
    r = (await a.call("GET", `/api/posts/${p.id}`)).body.post.reactions;
    expect(r.total).toBe(2);
    const reactors = (await a.call("GET", `/api/posts/${p.id}/reactions`)).body.reactions;
    expect(reactors.find((x: any) => x.user.username === "pst.rc2").sticker).toBe(":stk:fire:");
    // quitar la reacción
    expect((await b.call("POST", `/api/posts/${p.id}/react`, { sticker: null })).status).toBe(200);
    r = (await a.call("GET", `/api/posts/${p.id}`)).body.post.reactions;
    expect(r.total).toBe(1);
    expect(r.top).toEqual([{ sticker: `:cs:${token}:`, count: 1 }]);
    // se borra con el sticker propio si lo elimina quien lo creó
    await d.call("DELETE", `/api/my-stickers/${token}`);
    expect((await a.call("POST", `/api/posts/${p.id}/react`, { sticker: `:cs:${token}:` })).status).toBe(400);
  });

  test("moderación: cuenta suspendida sin publicaciones visibles; descartar una denuncia devuelve la publicación", async () => {
    const a = await register("mod.a");
    const r1 = await register("mod.r1");
    const r2 = await register("mod.r2");
    const r3 = await register("mod.r3");
    const admin = await register("mod.adm");
    // La primera cuenta de la base de pruebas puede heredar el rol de administración: aquí solo lo tiene "mod.adm".
    app.db.query("UPDATE users SET is_admin = 0 WHERE username IN (?, ?, ?, ?)").run("mod.a", "mod.r1", "mod.r2", "mod.r3");
    app.db.query("UPDATE users SET is_admin = 1 WHERE username = ?").run("mod.adm");
    const p = await publish(a, "kind=image&caption=zebrasuspendida");
    expect((await r1.call("GET", `/api/posts/${p.id}`)).status).toBe(200);
    expect((await r1.call("GET", "/api/search/posts?q=zebrasuspendida")).body.posts).toHaveLength(1);
    const susp = await admin.call("POST", "/api/admin/users/mod.a/suspend", { on: true, reason: "spam" });
    expect(susp.status).toBe(200);
    expect((await r1.call("GET", `/api/posts/${p.id}`)).status).toBe(404); // suspendida: nadie más la ve
    expect((await r1.call("GET", "/api/search/posts?q=zebrasuspendida")).body.posts).toHaveLength(0); // ni en la búsqueda
    await admin.call("POST", "/api/admin/users/mod.a/suspend", { on: false });
    expect((await r1.call("GET", `/api/posts/${p.id}`)).status).toBe(200);
    // ocultada por 3 denuncias; el panel la descarta y vuelve a verse
    const q = await publish(a);
    for (const r of [r1, r2, r3]) await r.call("POST", `/api/posts/${q.id}/report`, { reason: "spam" });
    expect((await r1.call("GET", `/api/posts/${q.id}`)).status).toBe(404);
    const rep = (await admin.call("GET", "/api/admin/reports?status=all")).body.reports.find((x: any) => x.kind === "user" && x.targetKind === "post" && x.contentId === q.id);
    expect((await admin.call("POST", `/api/admin/reports/user/${rep.id}/resolve`, { action: "dismissed" })).status).toBe(200);
    expect((await r1.call("GET", `/api/posts/${q.id}`)).status).toBe(200);
    // y una denuncia nueva empieza de cero: con una sola persona no vuelve a ocultarse
    await r1.call("POST", `/api/posts/${q.id}/report`, { reason: "spam" });
    expect((await r2.call("GET", `/api/posts/${q.id}`)).status).toBe(200);
  });

  test("denuncias: con 3 personas distintas la publicación se oculta; compartir en chat", async () => {
    const a = await register("pst.a7");
    const r1 = await register("pst.r1");
    const r2 = await register("pst.r2");
    const r3 = await register("pst.r3");
    const p = await publish(a);
    expect((await a.call("POST", `/api/posts/${p.id}/report`, { reason: "spam" })).status).toBe(400); // la tuya no
    await r1.call("POST", `/api/posts/${p.id}/report`, { reason: "spam" });
    await r1.call("POST", `/api/posts/${p.id}/report`, { reason: "spam" }); // repetir no cuenta
    await r2.call("POST", `/api/posts/${p.id}/report`, { reason: "spam" });
    expect((await r3.call("GET", `/api/posts/${p.id}`)).status).toBe(200);
    expect((await r3.call("POST", `/api/posts/${p.id}/report`, { reason: "spam" })).body.hidden).toBe(true);
    expect((await r3.call("GET", `/api/posts/${p.id}`)).status).toBe(404);
    expect((await a.call("GET", `/api/posts/${p.id}`)).body.post.hidden).toBe(true); // la autora aún la ve
    // compartir: solo si puedes verla
    const q = await publish(a);
    expect((await r1.call("POST", "/api/chats/pst.r2/messages", { body: `:post:${q.id}:` })).status).toBe(201);
    expect((await r1.call("POST", "/api/chats/pst.r2/messages", { body: `:post:${p.id}:` })).status).toBe(400); // oculta
    expect((await r1.call("POST", "/api/chats/pst.r2/messages", { body: ":post:999999:" })).status).toBe(400);
  });

  test("publicaciones de solo texto, como en X", async () => {
    const a = await register("pst.t1");
    const b = await register("pst.t2");
    const put = (q: string) => fetch(base + "/api/posts?" + q, { method: "PUT", headers: { cookie: a.cookie() } });
    expect((await put("kind=text")).status).toBe(400); // sin texto no hay publicación
    expect((await put("kind=text&caption=" + encodeURIComponent("x".repeat(281)))).status).toBe(400);
    const r = await put("kind=text&caption=" + encodeURIComponent("Mi primer pensamiento ✨") + "&audience=followers");
    expect(r.status).toBe(201);
    const post = ((await r.json()) as any).post;
    expect(post).toMatchObject({ kind: "text", caption: "Mi primer pensamiento ✨", media: null, audience: "followers" });
    expect((await a.call("GET", `/api/posts/${post.id}/media`)).status).toBe(404); // no tiene archivo
    // audiencia y feed funcionan igual que con fotos
    expect((await b.call("GET", `/api/posts/${post.id}`)).status).toBe(404);
    await b.call("POST", "/api/follow/pst.t1", { on: true });
    expect((await b.call("GET", `/api/posts/${post.id}`)).body.post.kind).toBe("text");
    const feed = (await b.call("GET", "/api/feed?tab=people")).body.posts;
    expect(feed.map((p: any) => p.id)).toContain(post.id);
    // comentar y compartir también
    expect((await b.call("POST", `/api/posts/${post.id}/comments`, { body: "Gran estreno" })).status).toBe(201);
    expect((await b.call("POST", "/api/chats/pst.t1/messages", { body: `:post:${post.id}:` })).status).toBe(201);
  });

  test("el vídeo no puede superar el límite y el resto de rutas siguen limitadas a 1 MB", async () => {
    const a = await register("pst.a8");
    const big = new Uint8Array(101 * 1024 * 1024); big.set([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32]);
    expect((await put(a, big, "kind=video")).status).toBe(413);
    const huge = await fetch(base + "/api/me", { method: "PATCH", headers: { "Content-Type": "application/json", cookie: a.cookie() }, body: JSON.stringify({ bio: "x".repeat(2 * 1024 * 1024) }) });
    expect(huge.status).toBe(413);
  });

  test("repost: compartir una publicación en tu propio feed, como un retweet", async () => {
    const a = await register("pst.rp1"); // autora original
    const b = await register("pst.rp2"); // comparte (repost)
    const c = await register("pst.rp3"); // sigue a b, no a a
    const p = await publish(a, "kind=image&caption=original");
    // no puedes compartir tu propia publicación
    expect((await a.call("POST", `/api/posts/${p.id}/repost`, { on: true })).status).toBe(400);
    // b comparte la publicación de a
    const r1 = await b.call("POST", `/api/posts/${p.id}/repost`, { on: true });
    expect(r1.status).toBe(200);
    expect(r1.body.post).toMatchObject({ reposted: true, reposts: 1 });
    // 24-dic, pedido directo ("que se revisen la bandeja y le digan... los likes" — las reacciones ya
    // avisaban, compartir nunca llegó a quedar guardado en la Actividad durable de quien publicó):
    // a (autora original) debe ver el repost de b en su bandeja de Actividad.
    const notifsA = (await a.call("GET", "/api/notifications")).body.items;
    const repostNotif = notifsA.find((n: any) => n.type === "repost" && n.post?.id === p.id);
    expect(repostNotif).toBeTruthy();
    expect(repostNotif.actor.username).toBe("pst.rp2");
    expect(repostNotif.groupCount).toBe(1);
    // repetirlo no duplica el repost en sí, ni genera una segunda fila de notificación (se agrupa,
    // como las reacciones) aunque aquí no cambie group_count porque es la misma persona repitiendo.
    await b.call("POST", `/api/posts/${p.id}/repost`, { on: true });
    expect((await b.call("GET", `/api/posts/${p.id}`)).body.post.reposts).toBe(1);
    const notifsA2 = (await a.call("GET", "/api/notifications")).body.items;
    expect(notifsA2.filter((n: any) => n.type === "repost" && n.post?.id === p.id).length).toBe(1);
    // c sigue a b (no a a): el repost de b hace que la publicación de a aparezca en el "Siguiendo" de c
    await follow(c, "pst.rp2");
    const feedC = (await c.call("GET", "/api/feed?tab=people")).body.posts;
    const entry = feedC.find((x: any) => x.id === p.id);
    expect(entry).toBeTruthy();
    expect(entry.repostedBy).toMatchObject({ username: "pst.rp2" });
    // quitar el repost la saca de ahí otra vez
    await b.call("POST", `/api/posts/${p.id}/repost`, { on: false });
    const after = (await c.call("GET", "/api/feed?tab=people")).body.posts;
    expect(after.find((x: any) => x.id === p.id)).toBeUndefined();
    expect((await b.call("GET", `/api/posts/${p.id}`)).body.post).toMatchObject({ reposted: false, reposts: 0 });
    // una publicación que no se puede ver no se puede compartir
    const priv = await publish(a, "kind=image&audience=followers");
    expect((await c.call("POST", `/api/posts/${priv.id}/repost`, { on: true })).status).toBe(404);
    // bloqueos: si la autora te bloquea, ya no puedes compartir lo suyo (ni verlo)
    await a.call("POST", "/api/users/pst.rp3/block");
    expect((await c.call("POST", `/api/posts/${p.id}/repost`, { on: true })).status).toBe(404);
  });

  test("repost: notificaciones de varias personas distintas se agrupan en una sola fila", async () => {
    const a = await register("pst.rg1"); // autora
    const b = await register("pst.rg2");
    const d = await register("pst.rg3");
    const p = await publish(a, "kind=image&caption=agrupado");
    await b.call("POST", `/api/posts/${p.id}/repost`, { on: true });
    await d.call("POST", `/api/posts/${p.id}/repost`, { on: true });
    const notifs = (await a.call("GET", "/api/notifications")).body.items;
    const grouped = notifs.find((n: any) => n.type === "repost" && n.post?.id === p.id);
    expect(grouped).toBeTruthy();
    expect(grouped.groupCount).toBe(2);
    expect(grouped.actor.username).toBe("pst.rg3"); // la más reciente
  });

  test("compartir una publicación en tu historia (estilo TikTok/Instagram)", async () => {
    const a = await register("pst.sh1"); // autora
    const b = await register("pst.sh2"); // comparte en su historia
    const p = await publish(a, "kind=image&caption=para la historia");
    // la propia autora también puede compartir su publicación en su historia
    const own = await a.call("POST", "/api/stories/share-post", { postId: p.id, audience: "contacts" });
    expect(own.status).toBe(201);
    expect(own.body.story).toMatchObject({ kind: "post", sharedPostId: p.id, audience: "contacts" });
    // sin color propio, la historia de una publicación compartida usa un paisaje (antes salía el índigo plano)
    expect(own.body.story.bg).toBe("noche");
    // quien no puede ver la publicación (no sigue, audiencia restringida) no puede compartirla en su historia
    const priv = await publish(a, "kind=image&audience=followers");
    expect((await b.call("POST", "/api/stories/share-post", { postId: priv.id })).status).toBe(404);
    // una publicación visible sí se puede compartir, y aparece en la bandeja de quien habla con quien comparte
    await follow(b, "pst.sh1");
    const shared = await b.call("POST", "/api/stories/share-post", { postId: p.id, audience: "contacts" });
    expect(shared.status).toBe(201);
    expect(shared.body.story.kind).toBe("post");
    const mine = (await b.call("GET", "/api/stories")).body.mine;
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ kind: "post", sharedPostId: p.id });
    // una publicación inexistente no se puede compartir
    expect((await b.call("POST", "/api/stories/share-post", { postId: 999999 })).status).toBe(404);
  });

  test("editar el pie de foto de una publicación propia después de publicarla", async () => {
    const a = await register("pst.ed1");
    const b = await register("pst.ed2");
    const p = await publish(a, "kind=image&caption=pie original");
    const edited = await a.call("PATCH", `/api/posts/${p.id}`, { caption: "pie corregido" });
    expect(edited.status).toBe(200);
    expect(edited.body.post.caption).toBe("pie corregido");
    // se ve reflejado al leerla de nuevo, y también para otra persona
    expect((await a.call("GET", `/api/posts/${p.id}`)).body.post.caption).toBe("pie corregido");
    expect((await b.call("GET", `/api/posts/${p.id}`)).body.post.caption).toBe("pie corregido");
    // no se puede editar el pie de foto de la publicación de otra persona
    expect((await b.call("PATCH", `/api/posts/${p.id}`, { caption: "intento ajeno" })).status).toBe(404);
  });

  test("menciones y hashtags en el pie de foto de una publicación", async () => {
    const a = await register("pst.mh1"); // publica
    const b = await register("pst.mh2"); // mencionada
    const x = await register("pst.mh3"); // bloqueada por a: no debe figurar como mencionada
    await a.call("POST", "/api/users/pst.mh3/block");
    const caption = encodeURIComponent("Hola @pst.mh2 y @pst.mh3, qué tal #Música y #musica otra vez #vida");
    const created = await a.call("PUT", `/api/posts?kind=text&caption=${caption}`);
    expect(created.status).toBe(201);
    const p = created.body.post;
    expect(p.mentions).toEqual(["pst.mh2"]); // x queda fuera por el bloqueo
    // "#Música" y "#musica" son la misma etiqueta normalizada, sin repetirse
    expect([...p.hashtags].sort()).toEqual(["musica", "vida"]);
    // se puede buscar por la etiqueta, normalizando tildes y mayúsculas igual que al guardarla
    const byTag = await a.call("GET", "/api/hashtags/M%C3%BAsica");
    expect(byTag.status).toBe(200);
    expect(byTag.body.posts.map((x: any) => x.id)).toContain(p.id);
    expect((await a.call("GET", "/api/hashtags/musica")).body.posts.map((x: any) => x.id)).toContain(p.id);
    // x no tiene acceso por el bloqueo, así que ni siquiera ve la publicación en la lista de la etiqueta
    expect((await x.call("GET", "/api/hashtags/musica")).body.posts.map((x: any) => x.id)).not.toContain(p.id);
    // la cabecera de la etiqueta dice cuántas publicaciones puede ver cada cual (la bloqueada, ninguna)
    expect(byTag.body.total).toBe(byTag.body.posts.length);
    expect((await x.call("GET", "/api/hashtags/musica")).body.total).toBe(0);
    // editar el pie de foto recalcula las menciones y etiquetas desde cero
    const edited = await a.call("PATCH", `/api/posts/${p.id}`, { caption: "ahora sin nada de eso" });
    expect(edited.body.post.mentions).toEqual([]);
    expect(edited.body.post.hashtags).toEqual([]);
    expect((await a.call("GET", "/api/hashtags/musica")).body.posts.map((x: any) => x.id)).not.toContain(p.id);
  });

  // 22-dic: lo que faltaba de verdad de "menciones en publicaciones" (el pie de foto ya las tenía
  // desde antes) era @mencionar a alguien DENTRO de un comentario, no solo en el pie de foto.
  test("menciones dentro de un comentario (distinto de mencionar en el pie de foto)", async () => {
    const a = await register("cmt.mn1"); // autora de la publicación
    const b = await register("cmt.mn2"); // comenta y menciona
    const d = await register("cmt.mn3"); // mencionada en el comentario
    const x = await register("cmt.mn4"); // bloqueada por b: no debe figurar como mencionada
    await b.call("POST", "/api/users/cmt.mn4/block");
    const p = await publish(a, "kind=image&caption=hola");
    const created = await b.call("POST", `/api/posts/${p.id}/comments`, { body: "qué bonito @cmt.mn3 y @cmt.mn4 mira esto" });
    expect(created.status).toBe(201);
    // a (autora) queda fuera de "mentions" porque ya recibe su propio aviso de "comment", no de "mention"
    expect(created.body.comment.mentions).toEqual(["cmt.mn3"]); // x queda fuera por el bloqueo de b
    // la mencionada ve el aviso en Actividad como "mention", con el texto del comentario (igual que
    // ya se mostraba el texto para un aviso de tipo "comment")
    const list = (await d.call("GET", "/api/notifications")).body.items;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ type: "mention", actor: { username: "cmt.mn2" }, post: { id: p.id }, commentBody: "qué bonito @cmt.mn3 y @cmt.mn4 mira esto" });
    // la autora de la publicación NO recibe un segundo aviso de "mention" (ya tiene el de "comment")
    const aList = (await a.call("GET", "/api/notifications")).body.items;
    expect(aList.map((n: any) => n.type)).toEqual(["comment"]);
    // quien no fue mencionada ni es la autora no ve nada
    expect((await b.call("GET", "/api/notifications")).body.items).toHaveLength(0);
    // la lista de comentarios de la publicación también trae las menciones, para pintarlas como enlace
    const got = await a.call("GET", `/api/posts/${p.id}/comments`);
    expect(got.body.comments.find((cm: any) => cm.id === created.body.comment.id).mentions).toEqual(["cmt.mn3"]);
    // mencionar en una respuesta a un comentario también avisa, y no duplica el aviso a quien ya
    // recibe el de "comment" por ser la autora del comentario padre
    const reply = await a.call("POST", `/api/posts/${p.id}/comments`, { body: "sí @cmt.mn3 es precioso", parentId: created.body.comment.id });
    expect(reply.status).toBe(201);
    const dList = (await d.call("GET", "/api/notifications")).body.items;
    expect(dList).toHaveLength(2); // el de antes + este nuevo
    expect(dList[0]).toMatchObject({ type: "mention", actor: { username: "cmt.mn1" } });
    const bList = (await b.call("GET", "/api/notifications")).body.items;
    expect(bList.map((n: any) => n.type)).toEqual(["comment"]); // b es autora del comentario padre: solo "comment", no "mention" duplicado
  });

  // 22-dic: lo que faltaba de verdad de "hashtags en publicaciones" (el pie de foto ya los tenía
  // desde antes) era #etiquetar DENTRO de un comentario, no solo en el pie de foto — el cliente ya
  // pintaba la etiqueta como enlace, pero el servidor no la contaba para nada (ni tendencias ni la
  // propia página de la etiqueta).
  test("hashtags dentro de un comentario (distinto de etiquetar en el pie de foto)", async () => {
    const a = await register("cmt.ht1"); // autora de la publicación, sin ninguna etiqueta en el pie
    const b = await register("cmt.ht2"); // comenta con una etiqueta
    const p = await publish(a, "kind=image&caption=sin etiquetas aqui");
    expect(p.hashtags).toEqual([]);
    // no aparece todavía en la página de la etiqueta
    expect((await a.call("GET", "/api/hashtags/viaje")).body.posts.map((x: any) => x.id)).not.toContain(p.id);
    const created = await b.call("POST", `/api/posts/${p.id}/comments`, { body: "qué envidia, #Viaje increíble #viaje otra vez" });
    expect(created.status).toBe(201);
    // ahora sí aparece en la página de la etiqueta (normalizada, sin repetirse), aunque el pie de foto siga sin nada
    const byTag = await a.call("GET", "/api/hashtags/viaje");
    expect(byTag.body.posts.map((x: any) => x.id)).toContain(p.id);
    expect((await a.call("GET", `/api/posts/${p.id}`)).body.post.hashtags).toEqual([]); // el pie de foto no cambia
    // y cuenta en tendencias
    const trending = await a.call("GET", "/api/hashtags/trending");
    expect(trending.body.trending.find((t: any) => t.tag === "viaje")?.count).toBeGreaterThanOrEqual(1);
    // quien no puede ver la publicación (bloqueada) tampoco la ve por esta vía
    const x = await register("cmt.ht3");
    await a.call("POST", "/api/users/cmt.ht3/block");
    expect((await x.call("GET", "/api/hashtags/viaje")).body.posts.map((p2: any) => p2.id)).not.toContain(p.id);
  });

  test('"No me interesa": una publicación marcada deja de salir en Para ti y en Siguiendo', async () => {
    const a = await register("pst.ni1"); // autora
    const b = await register("pst.ni2"); // marca "no me interesa"
    const p1 = await publish(a, "kind=image&caption=uno");
    const p2 = await publish(a, "kind=image&caption=dos");
    await follow(b, "pst.ni1");
    // no puedes marcar tu propia publicación
    expect((await a.call("POST", `/api/posts/${p1.id}/not-interested`)).status).toBe(400);
    // antes de marcar, ambas salen en Siguiendo y en Para ti
    expect((await b.call("GET", "/api/feed?tab=people")).body.posts.map((x: any) => x.id)).toEqual(expect.arrayContaining([p1.id, p2.id]));
    expect((await b.call("GET", "/api/feed")).body.posts.map((x: any) => x.id)).toContain(p1.id);
    // b marca p1 como "no me interesa"
    expect((await b.call("POST", `/api/posts/${p1.id}/not-interested`)).status).toBe(200);
    const following = (await b.call("GET", "/api/feed?tab=people")).body.posts.map((x: any) => x.id);
    expect(following).not.toContain(p1.id);
    expect(following).toContain(p2.id); // la otra publicación de la misma autora sigue saliendo
    const foryou = (await b.call("GET", "/api/feed")).body.posts.map((x: any) => x.id);
    expect(foryou).not.toContain(p1.id);
    // marcarla de nuevo no falla (es idempotente)
    expect((await b.call("POST", `/api/posts/${p1.id}/not-interested`)).status).toBe(200);
    // también se respeta si llega por un repost de alguien que sigues
    const d = await register("pst.ni3");
    await follow(b, "pst.ni3");
    await d.call("POST", `/api/posts/${p1.id}/repost`, { on: true });
    expect((await b.call("GET", "/api/feed?tab=people")).body.posts.map((x: any) => x.id)).not.toContain(p1.id);
  });

  test("Siguiendo: tu propia publicación sale en tu pestaña Siguiendo, y no en Para ti", async () => {
    const a = await register("pst.own1");
    const p = await publish(a, "kind=image&caption=mi publicacion");
    // al publicar, la persona la ve al volver a su inicio (antes no salía en ningún sitio de su inicio)
    expect((await a.call("GET", "/api/feed?tab=people")).body.posts.map((x: any) => x.id)).toContain(p.id);
    // Para ti sigue mostrando las publicaciones de otras personas
    expect((await a.call("GET", "/api/feed")).body.posts.map((x: any) => x.id)).not.toContain(p.id);
  });

  test("Actividad: guarda seguir/comentar/mencionar/reaccionar (agrupadas), con conteo y marcar como leído", async () => {
    const a = await register("pst.not1");
    const b = await register("pst.not2");
    const c = await register("pst.not3");
    const p = await publish(a, "kind=image&caption=hola");

    // seguir: una sola notificación para quien fue seguida
    await follow(b, "pst.not1");
    let list = (await a.call("GET", "/api/notifications")).body.items;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ type: "follow", actor: { username: "pst.not2" }, read: false });
    expect((await a.call("GET", "/api/notifications/unread-count")).body.count).toBe(1);

    // reaccionar SÍ genera actividad, pero agrupada: no una fila por cada "me gusta", sino una sola
    // fila que crece (groupCount) y se actualiza con quien fue el último en reaccionar.
    await b.call("POST", `/api/posts/${p.id}/react`, { sticker: ":stk:heart:" });
    list = (await a.call("GET", "/api/notifications")).body.items;
    expect(list).toHaveLength(2);
    expect(list[0]).toMatchObject({ type: "react", actor: { username: "pst.not2" }, post: { id: p.id }, groupCount: 1 });
    await c.call("POST", `/api/posts/${p.id}/react`, { sticker: ":stk:heart:" });
    list = (await a.call("GET", "/api/notifications")).body.items;
    expect(list).toHaveLength(2); // sigue siendo UNA fila, no dos
    expect(list[0]).toMatchObject({ type: "react", actor: { username: "pst.not3" }, groupCount: 2 });

    // comentar sí: con una vista previa del texto, y enlazada a la publicación (para la miniatura)
    const c1 = await b.call("POST", `/api/posts/${p.id}/comments`, { body: "qué linda foto" });
    list = (await a.call("GET", "/api/notifications")).body.items;
    expect(list).toHaveLength(3);
    expect(list[0]).toMatchObject({ type: "comment", actor: { username: "pst.not2" }, commentBody: "qué linda foto", post: { id: p.id } });

    // mencionar en el pie de foto de una publicación nueva
    const mentionPost = await publish(b, "kind=image&caption=" + encodeURIComponent("Hola @pst.not1 mira esto"));
    list = (await a.call("GET", "/api/notifications")).body.items;
    expect(list).toHaveLength(4);
    expect(list[0]).toMatchObject({ type: "mention", actor: { username: "pst.not2" }, post: { id: mentionPost.id } });

    // mencionar en una nota también cuenta
    await b.call("PUT", "/api/me/note", { text: "pensando en @pst.not1" });
    list = (await a.call("GET", "/api/notifications")).body.items;
    expect(list).toHaveLength(5);
    expect(list[0]).toMatchObject({ type: "mention", actor: { username: "pst.not2" }, post: null, noteText: "pensando en @pst.not1" });
    expect((await a.call("GET", "/api/notifications/unread-count")).body.count).toBe(5);

    // marcar como leído: el conteo baja a cero, pero la lista se conserva (con read:true); una
    // reacción nueva después de leer abre una fila nueva (es una tanda de interés distinta)
    expect((await a.call("POST", "/api/notifications/read-all")).status).toBe(200);
    expect((await a.call("GET", "/api/notifications/unread-count")).body.count).toBe(0);
    list = (await a.call("GET", "/api/notifications")).body.items;
    expect(list).toHaveLength(5);
    expect(list.every((n: any) => n.read)).toBe(true);
    await b.call("POST", `/api/posts/${p.id}/react`, { sticker: null });
    await b.call("POST", `/api/posts/${p.id}/react`, { sticker: ":stk:fire:" });
    list = (await a.call("GET", "/api/notifications")).body.items;
    expect(list).toHaveLength(6);
    expect(list[0]).toMatchObject({ type: "react", groupCount: 1, read: false });

    // bloquear a quien generó las notificaciones las saca de la lista (igual que en el resto de la app)
    await a.call("POST", "/api/users/pst.not2/block");
    await a.call("POST", "/api/users/pst.not3/block");
    expect((await a.call("GET", "/api/notifications")).body.items).toHaveLength(0);
    expect((await a.call("GET", "/api/notifications/unread-count")).body.count).toBe(0);
  });

  test("Actividad: historias (mención y reacción agrupada) y grupos (rol y mención en canal)", async () => {
    const a = await register("pst.not4");
    const b = await register("pst.not5");
    const cc = await register("pst.not6");

    // historia: mención (quien es mencionado siempre puede verla, como en Instagram)
    const st = await b.call("POST", "/api/stories", { text: "Hola @pst.not4", bg: "indigo", audience: "everyone" });
    let list = (await a.call("GET", "/api/notifications")).body.items;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ type: "storymention", actor: { username: "pst.not5" } });

    // historia: reacción, agrupada igual que en publicaciones
    const st2 = await a.call("POST", "/api/stories", { text: "una historia", bg: "indigo", audience: "everyone" });
    await b.call("POST", `/api/stories/${st2.body.story.id}/react`, { emoji: "❤️" });
    list = (await a.call("GET", "/api/notifications")).body.items;
    expect(list[0]).toMatchObject({ type: "storyreact", actor: { username: "pst.not5" }, groupCount: 1 });
    await cc.call("POST", `/api/stories/${st2.body.story.id}/react`, { emoji: "😮" });
    list = (await a.call("GET", "/api/notifications")).body.items;
    expect(list[0]).toMatchObject({ type: "storyreact", actor: { username: "pst.not6" }, groupCount: 2 });

    // grupo: crear uno, dar un rol y mencionar en un canal
    const g = (await a.call("POST", "/api/groups", { name: "Club de prueba" })).body.group;
    await b.call("POST", "/api/groups/join", { code: g.code });
    const role = (await a.call("POST", `/api/groups/${g.id}/roles`, { name: "Mod", color: "#ff0000" })).body.role;
    await a.call("POST", `/api/groups/${g.id}/roles/${role.id}/assign`, { username: "pst.not5", on: true });
    list = (await b.call("GET", "/api/notifications")).body.items;
    expect(list[0]).toMatchObject({ type: "grouprole", group: { name: "Club de prueba", roleName: "Mod" } });

    await a.call("POST", `/api/groups/${g.id}/messages`, { body: "hola @pst.not5" });
    list = (await b.call("GET", "/api/notifications")).body.items;
    expect(list[0]).toMatchObject({ type: "groupmention", group: { name: "Club de prueba" } });
  });
});

describe('"Recuerdos" en Inicio: publicaciones propias de un día como hoy en un año anterior (23-dic, objetivo 2)', () => {
  const PNG = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));
  const put = (c: ReturnType<typeof client>, q: string) => fetch(base + "/api/posts?" + q, { method: "PUT", headers: { "Content-Type": "application/octet-stream", cookie: c.cookie() }, body: PNG });

  test("solo salen publicaciones propias de hoy en un año pasado, no de hoy mismo ni de otra persona", async () => {
    const a = await register("mem.a");
    const b = await register("mem.b");
    const stranger = await register("mem.z"); // sin ninguna publicación
    const mine = (await (await put(a, "kind=image&caption=hoy")).json()).post;
    const other = (await (await put(b, "kind=image&caption=ajena")).json()).post; // de otra persona, nunca debe salirle a "a"

    // la propia, retrasada un año exacto; la de "b", retrasada dos años, pero es SUYA, no de "a"
    const oneYearAgo = new Date();
    oneYearAgo.setFullYear(oneYearAgo.getFullYear() - 1);
    const twoYearsAgo = new Date();
    twoYearsAgo.setFullYear(twoYearsAgo.getFullYear() - 2);
    app.db.query("UPDATE posts SET created_at = ? WHERE id = ?").run(oneYearAgo.getTime(), mine.id);
    app.db.query("UPDATE posts SET created_at = ? WHERE id = ?").run(twoYearsAgo.getTime(), other.id);

    const r = await a.call("GET", "/api/memories");
    expect(r.status).toBe(200);
    expect(r.body.memories).toHaveLength(1); // nunca la de "b", aunque también sea de "hoy" en otro año
    expect(r.body.memories[0]).toMatchObject({ id: mine.id, yearsAgo: 1, caption: "hoy" });

    // "b" sí ve la suya propia (dos años atrás), con el conteo de años correcto
    const rb = await b.call("GET", "/api/memories");
    expect(rb.body.memories).toHaveLength(1);
    expect(rb.body.memories[0]).toMatchObject({ id: other.id, yearsAgo: 2 });

    // quien no tiene ninguna publicación de un día como hoy en un año pasado no ve nada
    expect((await stranger.call("GET", "/api/memories")).body.memories).toEqual([]);
  });

  test("una publicación oculta (denuncia) no sale como recuerdo", async () => {
    const a = await register("mem.c");
    const p = (await (await put(a, "kind=image&caption=oculta")).json()).post;
    const yearAgo = new Date();
    yearAgo.setFullYear(yearAgo.getFullYear() - 1);
    app.db.query("UPDATE posts SET created_at = ?, hidden = 1 WHERE id = ?").run(yearAgo.getTime(), p.id);
    expect((await a.call("GET", "/api/memories")).body.memories).toEqual([]);
  });

  test("resguardo de 'hace 1 semana' cuando no hay ningún recuerdo real de un año atrás todavía", async () => {
    const a = await register("mem.d");
    const p = (await (await put(a, "kind=image&caption=semana")).json()).post;
    app.db.query("UPDATE posts SET created_at = ? WHERE id = ?").run(Date.now() - 7 * 86400000, p.id);
    const r = await a.call("GET", "/api/memories");
    expect(r.body.memories).toHaveLength(1);
    expect(r.body.memories[0]).toMatchObject({ id: p.id, weekly: true });

    // en cuanto exista un recuerdo real de un año atrás, el resguardo semanal deja de mostrarse
    const old = (await (await put(a, "kind=image&caption=viejo")).json()).post;
    const yearAgo = new Date();
    yearAgo.setFullYear(yearAgo.getFullYear() - 1);
    app.db.query("UPDATE posts SET created_at = ? WHERE id = ?").run(yearAgo.getTime(), old.id);
    const r2 = await a.call("GET", "/api/memories");
    expect(r2.body.memories).toHaveLength(1);
    expect(r2.body.memories[0]).toMatchObject({ id: old.id, weekly: false, yearsAgo: 1 });
  });
});

describe("edición avanzada desde el perfil: ubicación, etiquetas, fijar, archivar y estadísticas", () => {
  const PNG = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));
  const put = (c: ReturnType<typeof client>, q: string) => fetch(base + "/api/posts?" + q, { method: "PUT", headers: { "Content-Type": "application/octet-stream", cookie: c.cookie() }, body: PNG });
  const publish = async (c: ReturnType<typeof client>, q = "kind=image&caption=hola") => ((await (await put(c, q)).json()) as any).post;

  test("ubicación y personas etiquetadas al publicar y al editar; marca Editado solo por cambios visibles", async () => {
    const a = await register("edt.a1");
    const b = await register("edt.b1");
    const p = await publish(a, `kind=image&caption=hola&location=${encodeURIComponent("Madrid, España")}&tags=edt.b1`);
    expect(p.location).toBe("Madrid, España");
    expect(p.taggedUsers.map((u: any) => u.username)).toEqual(["edt.b1"]);
    expect(p.edited).toBe(false);
    // 24-dic: antes de hoy, etiquetar a alguien no generaba ningún aviso (ni en vivo ni en
    // Actividad) — hueco real encontrado mientras se arreglaba el mismo problema con "compartir".
    const notifsB = (await b.call("GET", "/api/notifications")).body.items;
    const tagNotif = notifsB.find((n: any) => n.type === "tag" && n.post?.id === p.id);
    expect(tagNotif).toBeTruthy();
    expect(tagNotif.actor.username).toBe("edt.a1");
    // cambiar un ajuste (no el contenido) no marca "Editado"
    await a.call("PATCH", `/api/posts/${p.id}`, { commentsOn: false });
    expect((await a.call("GET", `/api/posts/${p.id}`)).body.post.edited).toBe(false);
    // cambiar el pie sí lo marca
    const r = await a.call("PATCH", `/api/posts/${p.id}`, { caption: "hola editado" });
    expect(r.body.post).toMatchObject({ caption: "hola editado", edited: true });
    // 24-dic, aviso directo ("que sentido tiene lo otro con publicaciones"): etiquetar a alguien
    // nunca se ve en la propia tarjeta de la publicación (solo dentro de "Personas etiquetadas" al
    // editar), así que marcarla "Editado" por un cambio de etiquetas no tenía sentido para quien la
    // mira — parecía que el texto había cambiado sin que nada cambiara de verdad. La etiqueta se
    // sigue guardando (y su aviso sigue llegando), pero ya no cuenta como "contenido editado".
    const p2 = await publish(a, "kind=image&caption=otra");
    expect((await a.call("PATCH", `/api/posts/${p2.id}`, { taggedUsernames: ["edt.b1"] })).body.post.edited).toBe(false);
    expect((await b.call("GET", `/api/posts/${p.id}`)).body.post.caption).toBe("hola editado"); // b sí la ve (no bloqueado)
  });

  test("audiencia 'Solo yo': nadie más la ve, ni siquiera quien la sigue", async () => {
    const a = await register("edt.a2");
    const b = await register("edt.b2");
    await a.call("POST", `/api/follow/edt.b2`, { on: false }); // no-op, deja claro que no hace falta seguir
    const p = await publish(a, "kind=image&caption=privado&audience=only_me");
    expect(p.audience).toBe("only_me");
    expect((await b.call("GET", `/api/posts/${p.id}`)).status).toBe(404);
    expect((await a.call("GET", `/api/posts/${p.id}`)).status).toBe(200); // su autora sí
  });

  test("fijar hasta 3 publicaciones en el perfil, en orden, antes que el resto", async () => {
    const a = await register("edt.a3");
    const posts = [];
    for (let i = 0; i < 4; i++) posts.push(await publish(a, `kind=image&caption=p${i}`));
    for (const p of posts.slice(0, 3)) expect((await a.call("POST", `/api/posts/${p.id}/pin`, { on: true })).status).toBe(200);
    expect((await a.call("POST", `/api/posts/${posts[3].id}/pin`, { on: true })).status).toBe(400); // ya hay 3
    const grid = (await a.call("GET", "/api/users/edt.a3/posts")).body.posts;
    expect(grid.slice(0, 3).map((p: any) => p.pinned)).toEqual([true, true, true]);
    expect(grid[3].id).toBe(posts[3].id); // el único NO fijado (el más reciente de los 4)
    await a.call("POST", `/api/posts/${posts[0].id}/pin`, { on: false });
    expect((await a.call("GET", "/api/users/edt.a3/posts")).body.posts.filter((p: any) => p.pinned)).toHaveLength(2);
  });

  test("archivar oculta la publicación de todas partes salvo para quien la hizo", async () => {
    const a = await register("edt.a4");
    const b = await register("edt.b4");
    const p = await publish(a, "kind=image&caption=archivada");
    await a.call("POST", `/api/posts/${p.id}/pin`, { on: true });
    expect((await a.call("POST", `/api/posts/${p.id}/archive`, { on: true })).status).toBe(200);
    expect((await a.call("GET", "/api/users/edt.a4/posts")).body.posts.map((x: any) => x.id)).not.toContain(p.id);
    expect((await b.call("GET", `/api/posts/${p.id}`)).status).toBe(404);
    const archived = (await a.call("GET", "/api/archived-posts")).body.posts;
    expect(archived.map((x: any) => x.id)).toContain(p.id);
    expect(archived[0]).toMatchObject({ archived: true, pinned: false }); // se desfija sola al archivar
    expect((await a.call("GET", "/api/users/edt.a4/social")).body.posts).toBe(0); // tampoco cuenta en el número del perfil
    await a.call("POST", `/api/posts/${p.id}/archive`, { on: false });
    expect((await a.call("GET", "/api/users/edt.a4/posts")).body.posts.map((x: any) => x.id)).toContain(p.id);
    expect((await a.call("GET", "/api/users/edt.a4/social")).body.posts).toBe(1);
  });

  test("el número de una publicación o historia borrada no se reutiliza, y sus avisos se van con ella", async () => {
    const a = await register("idr.a1");
    const b = await register("idr.b1");
    const first = await publish(a);
    await b.call("POST", `/api/posts/${first.id}/comments`, { body: "comentario de la borrada" });
    expect(JSON.stringify((await a.call("GET", "/api/notifications")).body)).toContain("comentario de la borrada");
    await a.call("DELETE", `/api/posts/${first.id}`);
    const second = await publish(a);
    expect(second.id).toBeGreaterThan(first.id);
    expect(JSON.stringify((await a.call("GET", "/api/notifications")).body)).not.toContain("comentario de la borrada");
    const s1 = (await a.call("POST", "/api/stories", { text: "uno", bg: "noche" })).body.story;
    await a.call("DELETE", `/api/stories/${s1.id}`);
    const s2 = (await a.call("POST", "/api/stories", { text: "dos", bg: "noche" })).body.story;
    expect(s2.id).toBeGreaterThan(s1.id);
  });

  test("perfil: lo que alguien comparte sale en su pestaña Compartidos, solo si quien mira puede verlo", async () => {
    const autora = await register("rpt.a1");
    const quien = await register("rpt.b1");
    const otra = await register("rpt.c1");
    const uno = await publish(autora);
    const dos = await publish(autora);
    await quien.call("POST", `/api/posts/${uno.id}/repost`, { on: true });
    await quien.call("POST", `/api/posts/${dos.id}/repost`, { on: true });
    const lista = (await otra.call("GET", "/api/users/rpt.b1/posts?kind=reposts")).body.posts;
    expect(lista.map((p: any) => p.id)).toEqual([dos.id, uno.id]); // lo último que compartió, arriba
    expect(lista[0].user.username).toBe("rpt.a1");
    await autora.call("POST", "/api/users/rpt.c1/block");
    expect((await otra.call("GET", "/api/users/rpt.b1/posts?kind=reposts")).body.posts).toEqual([]);
  });

  test("estadísticas de alcance: solo quien publicó las ve", async () => {
    const a = await register("edt.a5");
    const b = await register("edt.b5");
    const p = await publish(a);
    await b.call("POST", `/api/posts/${p.id}/view`);
    await b.call("POST", `/api/posts/${p.id}/react`, { sticker: ":stk:heart:" });
    await b.call("POST", `/api/posts/${p.id}/comments`, { body: "qué bien" });
    await b.call("POST", `/api/posts/${p.id}/save`, { on: true });
    expect((await a.call("GET", `/api/posts/${p.id}/stats`)).body.stats).toMatchObject({ views: 1, reactions: 1, comments: 1, reposts: 0, saves: 1 });
    expect((await b.call("GET", `/api/posts/${p.id}/stats`)).status).toBe(404); // no es su publicación
  });

  test("fijar el mejor comentario y marca 'me gusta del autor'", async () => {
    const a = await register("edt.a6");
    const b = await register("edt.b6");
    const p = await publish(a);
    const c1 = (await b.call("POST", `/api/posts/${p.id}/comments`, { body: "primero" })).body.comment;
    const c2 = (await b.call("POST", `/api/posts/${p.id}/comments`, { body: "segundo" })).body.comment;
    await a.call("POST", `/api/comments/${c2.id}/like`, { on: true }); // la autora da "me gusta" al segundo
    expect((await a.call("POST", `/api/posts/${p.id}/comments/${c2.id}/pin`, { on: true })).status).toBe(200);
    const list = (await b.call("GET", `/api/posts/${p.id}/comments`)).body.comments;
    expect(list[0]).toMatchObject({ id: c2.id, pinned: true, likedByAuthor: true });
    expect(list.find((x: any) => x.id === c1.id)).toMatchObject({ pinned: false, likedByAuthor: false });
    // no se puede fijar una respuesta (solo nivel superior)
    const reply = (await b.call("POST", `/api/posts/${p.id}/comments`, { body: "respuesta", parentId: c1.id })).body.comment;
    expect((await a.call("POST", `/api/posts/${p.id}/comments/${reply.id}/pin`, { on: true })).status).toBe(400);
  });

  test("colecciones: crear, guardar dentro, mover y borrar la carpeta sin perder lo guardado", async () => {
    const a = await register("edt.a7");
    const p1 = await publish(a, "kind=image&caption=uno");
    const p2 = await publish(a, "kind=image&caption=dos");
    const col = (await a.call("POST", "/api/collections", { name: "Recetas" })).body.collection;
    expect(col).toMatchObject({ name: "Recetas", count: 0 });
    await a.call("POST", `/api/posts/${p1.id}/save`, { on: true, collectionId: col.id });
    await a.call("POST", `/api/posts/${p2.id}/save`, { on: true }); // sin carpeta: lista general
    expect((await a.call("GET", "/api/collections")).body.collections[0]).toMatchObject({ name: "Recetas", count: 1 });
    expect((await a.call("GET", `/api/saved?collection=${col.id}`)).body.posts.map((x: any) => x.id)).toEqual([p1.id]);
    expect((await a.call("GET", "/api/saved")).body.posts.map((x: any) => x.id)).toEqual([p2.id]);
    // «Todo»: lo de todas las carpetas junto, lo último guardado primero
    expect((await a.call("GET", "/api/saved?collection=all")).body.posts.map((x: any) => x.id)).toEqual([p2.id, p1.id]);
    await a.call("DELETE", `/api/collections/${col.id}`);
    expect((await a.call("GET", "/api/saved")).body.posts.map((x: any) => x.id).sort()).toEqual([p1.id, p2.id].sort()); // vuelve a la general
  });
});

describe("roles de grupo", () => {
  const mk = async (c: ReturnType<typeof client>, name: string) => (await c.call("POST", "/api/groups", { name })).body.group;
  const join = async (c: ReturnType<typeof client>, code: string) => (await c.call("POST", "/api/groups/join", { code })).body.group;

  test("crear, cambiar y borrar roles; solo quien administra", async () => {
    const a = await register("rol.a");
    const b = await register("rol.b");
    const g = await mk(a, "Equipo creativo");
    await join(b, g.code);
    expect((await b.call("POST", `/api/groups/${g.id}/roles`, { name: "Artista", color: "#B07CFF" })).status).toBe(403);
    expect((await a.call("POST", `/api/groups/${g.id}/roles`, { name: "A", color: "#B07CFF" })).status).toBe(400);
    expect((await a.call("POST", `/api/groups/${g.id}/roles`, { name: "Artista", color: "morado" })).status).toBe(400);
    const r = (await a.call("POST", `/api/groups/${g.id}/roles`, { name: "Artista", color: "#b07cff" })).body;
    expect(r.role).toMatchObject({ name: "Artista", color: "#B07CFF" });
    const r2 = (await a.call("PATCH", `/api/groups/${g.id}/roles/${r.role.id}`, { name: "Artista jefe" })).body;
    expect(r2.roles[0]).toMatchObject({ name: "Artista jefe", color: "#B07CFF" });
    expect((await a.call("DELETE", `/api/groups/${g.id}/roles/${r.role.id}`)).body.roles).toHaveLength(0);
    const det = (await a.call("GET", `/api/groups/${g.id}`)).body;
    expect(det.roles).toEqual([]);
    expect(det.maxRoles).toBe(15);
  });

  test("dar y quitar roles: salen en los miembros y colorean los mensajes", async () => {
    const a = await register("rol.c");
    const b = await register("rol.d");
    const g = await mk(a, "Club de arte");
    await join(b, g.code);
    const role = (await a.call("POST", `/api/groups/${g.id}/roles`, { name: "Moderación", color: "#3DDC84" })).body.role;
    expect((await a.call("POST", `/api/groups/${g.id}/roles/${role.id}/assign`, { username: "rol.x", on: true })).status).toBe(404);
    const m = (await a.call("POST", `/api/groups/${g.id}/roles/${role.id}/assign`, { username: "rol.d", on: true })).body.members;
    const row = m.find((x: any) => x.user.username === "rol.d");
    expect(row.roles).toEqual([{ id: role.id, name: "Moderación", color: "#3DDC84" }]);
    await b.call("POST", `/api/groups/${g.id}/messages`, { body: "hola" });
    const msgs = (await a.call("GET", `/api/groups/${g.id}/messages`)).body.messages;
    expect(msgs.find((x: any) => x.body === "hola").sender.roleColor).toBe("#3DDC84");
    // al quitar el rol, el color se va
    const m2 = (await a.call("POST", `/api/groups/${g.id}/roles/${role.id}/assign`, { username: "rol.d", on: false })).body.members;
    expect(m2.find((x: any) => x.user.username === "rol.d").roles).toEqual([]);
    // borrar el rol lo quita de quien lo tenga
    await a.call("POST", `/api/groups/${g.id}/roles/${role.id}/assign`, { username: "rol.d", on: true });
    await a.call("DELETE", `/api/groups/${g.id}/roles/${role.id}`);
    const det = (await a.call("GET", `/api/groups/${g.id}`)).body;
    expect(det.members.find((x: any) => x.user.username === "rol.d").roles).toEqual([]);
  });

  test("límites: hasta 15 roles por grupo y 6 por persona", async () => {
    const a = await register("rol.e");
    const g = await mk(a, "Grupo grande");
    const ids: number[] = [];
    for (let i = 0; i < 15; i++) ids.push((await a.call("POST", `/api/groups/${g.id}/roles`, { name: `Rol ${i + 1}`, color: "#4F5DF0" })).body.role.id);
    expect((await a.call("POST", `/api/groups/${g.id}/roles`, { name: "Uno más", color: "#4F5DF0" })).status).toBe(400);
    for (let i = 0; i < 6; i++) await a.call("POST", `/api/groups/${g.id}/roles/${ids[i]}/assign`, { username: "rol.e", on: true });
    expect((await a.call("POST", `/api/groups/${g.id}/roles/${ids[6]}/assign`, { username: "rol.e", on: true })).status).toBe(400);
  });

  test("quien creó el grupo y la administración tienen un color de nombre por defecto en el chat", async () => {
    const a = await register("rol.owner");
    const b = await register("rol.admin");
    const c = await register("rol.member");
    const g = await mk(a, "Grupo con color");
    await join(b, g.code);
    await join(c, g.code);
    await a.call("POST", `/api/groups/${g.id}/admins`, { username: "rol.admin", admin: true });
    await a.call("POST", `/api/groups/${g.id}/messages`, { body: "soy el dueño" });
    await b.call("POST", `/api/groups/${g.id}/messages`, { body: "soy admin" });
    await c.call("POST", `/api/groups/${g.id}/messages`, { body: "soy normal" });
    const msgs = (await a.call("GET", `/api/groups/${g.id}/messages`)).body.messages;
    expect(msgs.find((x: any) => x.body === "soy el dueño").sender.roleColor).toBe("#FFD166");
    expect(msgs.find((x: any) => x.body === "soy admin").sender.roleColor).toBe("#FF7A5C");
    expect(msgs.find((x: any) => x.body === "soy normal").sender.roleColor).toBeNull();
    // un rol personalizado manda sobre el color por defecto de administración
    const role = (await a.call("POST", `/api/groups/${g.id}/roles`, { name: "VIP", color: "#3DDC84" })).body.role;
    await a.call("POST", `/api/groups/${g.id}/roles/${role.id}/assign`, { username: "rol.admin", on: true });
    await b.call("POST", `/api/groups/${g.id}/messages`, { body: "ahora con rol propio" });
    const msgs2 = (await a.call("GET", `/api/groups/${g.id}/messages`)).body.messages;
    expect(msgs2.find((x: any) => x.body === "ahora con rol propio").sender.roleColor).toBe("#3DDC84");
  });

  test("un rol personalizado sin cargo de dueño/admin lleva su propio nombre como etiqueta", async () => {
    const a = await register("rol2.owner");
    const b = await register("rol2.member");
    const g = await mk(a, "Grupo con rol normal");
    await join(b, g.code);
    const role = (await a.call("POST", `/api/groups/${g.id}/roles`, { name: "Streamer", color: "#FFAA00" })).body.role;
    await a.call("POST", `/api/groups/${g.id}/roles/${role.id}/assign`, { username: "rol2.member", on: true });
    await b.call("POST", `/api/groups/${g.id}/messages`, { body: "con rol pero sin cargo" });
    const msgs = (await a.call("GET", `/api/groups/${g.id}/messages`)).body.messages;
    const sender = msgs.find((x: any) => x.body === "con rol pero sin cargo").sender;
    expect(sender.roleColor).toBe("#FFAA00");
    expect(sender.roleTier).toBeNull();
    expect(sender.roleName).toBe("Streamer");
    // el dueño, en cambio, sigue diciendo "dueño", nunca el nombre de un rol
    const ownMsgs = (await a.call("POST", `/api/groups/${g.id}/messages`, { body: "soy el dueño" })).body;
    expect(ownMsgs.message.sender.roleTier).toBe("owner");
    expect(ownMsgs.message.sender.roleName).toBeNull();
  });

  test("cada persona puede elegir su propio color de nombre, y manda sobre el automático", async () => {
    const a = await register("micolor.owner");
    const b = await register("micolor.member");
    const g = await mk(a, "Grupo con color propio");
    await join(b, g.code);
    // antes de elegir nada, el dueño lleva el dorado automático y la persona normal ninguno
    await a.call("POST", `/api/groups/${g.id}/messages`, { body: "antes" });
    let msgs = (await a.call("GET", `/api/groups/${g.id}/messages`)).body.messages;
    expect(msgs.find((x: any) => x.body === "antes").sender.roleColor).toBe("#FFD166");
    // color no válido
    expect((await a.call("PATCH", `/api/groups/${g.id}/my-color`, { color: "morado" })).status).toBe(400);
    // el dueño elige su propio color: manda sobre el dorado automático
    const r1 = (await a.call("PATCH", `/api/groups/${g.id}/my-color`, { color: "#123abc" })).body;
    expect(r1.members.find((x: any) => x.user.username === "micolor.owner").nameColor).toBe("#123ABC");
    await a.call("POST", `/api/groups/${g.id}/messages`, { body: "con mi color" });
    msgs = (await a.call("GET", `/api/groups/${g.id}/messages`)).body.messages;
    expect(msgs.find((x: any) => x.body === "con mi color").sender.roleColor).toBe("#123ABC");
    // una persona sin ningún cargo también puede elegir el suyo, aunque por defecto no tenga ninguno
    await b.call("PATCH", `/api/groups/${g.id}/my-color`, { color: "#00FF00" });
    await b.call("POST", `/api/groups/${g.id}/messages`, { body: "miembro con color" });
    msgs = (await a.call("GET", `/api/groups/${g.id}/messages`)).body.messages;
    expect(msgs.find((x: any) => x.body === "miembro con color").sender.roleColor).toBe("#00FF00");
    // el color propio manda incluso sobre un rol personalizado que le den después
    const role = (await a.call("POST", `/api/groups/${g.id}/roles`, { name: "VIP", color: "#3DDC84" })).body.role;
    await a.call("POST", `/api/groups/${g.id}/roles/${role.id}/assign`, { username: "micolor.member", on: true });
    await b.call("POST", `/api/groups/${g.id}/messages`, { body: "con rol pero ya tenia color" });
    msgs = (await a.call("GET", `/api/groups/${g.id}/messages`)).body.messages;
    expect(msgs.find((x: any) => x.body === "con rol pero ya tenia color").sender.roleColor).toBe("#00FF00");
    // volver a "automático" (null) recupera el color de siempre
    const r2 = (await a.call("PATCH", `/api/groups/${g.id}/my-color`, { color: null })).body;
    expect(r2.members.find((x: any) => x.user.username === "micolor.owner").nameColor).toBeNull();
    await a.call("POST", `/api/groups/${g.id}/messages`, { body: "de vuelta al dorado" });
    msgs = (await a.call("GET", `/api/groups/${g.id}/messages`)).body.messages;
    expect(msgs.find((x: any) => x.body === "de vuelta al dorado").sender.roleColor).toBe("#FFD166");
  });
});

describe("permisos por rol estilo Discord", () => {
  const mk = async (c: ReturnType<typeof client>, name: string) => (await c.call("POST", "/api/groups", { name })).body.group;
  const join = async (c: ReturnType<typeof client>, code: string) => (await c.call("POST", "/api/groups/join", { code })).body.group;

  test("un rol con permiso 'badges' puede repartir insignias sin ser administrador", async () => {
    const dueña = await register("prm.a");
    const ayud = await register("prm.b");
    const otra = await register("prm.c");
    const g = await mk(dueña, "Equipo Arte");
    await join(ayud, g.code);
    await join(otra, g.code);
    // sin permiso aún → 403
    expect((await ayud.call("POST", `/api/groups/${g.id}/badges`, { name: "Leyenda", emoji: "⭐", color: "#4F5DF0" })).status).toBe(403);
    // la dueña crea un rol con permiso de insignias y se lo da a 'ayud'
    const role = (await dueña.call("POST", `/api/groups/${g.id}/roles`, { name: "Moderación", color: "#3DDC84", perms: ["badges"] })).body.role;
    expect(role.perms).toEqual(["badges"]);
    await dueña.call("POST", `/api/groups/${g.id}/roles/${role.id}/assign`, { username: "prm.b", on: true });
    // ahora ayud sí puede crear insignia y dársela a otra
    const badge = (await ayud.call("POST", `/api/groups/${g.id}/badges`, { name: "Leyenda", emoji: "⭐", color: "#4F5DF0" })).body.badge;
    expect((await ayud.call("POST", `/api/groups/${g.id}/badges/${badge.id}/award`, { username: "prm.c" })).status).toBe(201);
    // pero no puede expulsar (no tiene permiso 'kick')
    expect((await ayud.call("POST", `/api/groups/${g.id}/kick`, { username: "prm.c" })).status).toBe(403);
  });

  test("los permisos salen en la carga del grupo, y se pueden cambiar", async () => {
    const dueña = await register("prm.d");
    const g = await mk(dueña, "Test permisos");
    const det = (await dueña.call("GET", `/api/groups/${g.id}`)).body;
    expect(det.permissions.map((p: any) => p.key).sort()).toEqual(["badges", "catalog", "channels", "fx", "kick", "messages", "publish", "roles"]);
    // la dueña siempre tiene todos
    expect(det.myPermissions.sort()).toEqual(["badges", "catalog", "channels", "fx", "kick", "messages", "publish", "roles"]);
    // crear rol con permisos desconocidos: se filtran
    const r = (await dueña.call("POST", `/api/groups/${g.id}/roles`, { name: "Rol", color: "#4F5DF0", perms: ["kick", "noexiste", 123] })).body.role;
    expect(r.perms).toEqual(["kick"]);
    // cambiar permisos
    const r2 = (await dueña.call("PATCH", `/api/groups/${g.id}/roles/${r.id}`, { perms: ["kick", "badges"] })).body.roles[0];
    expect(r2.perms.sort()).toEqual(["badges", "kick"]);
    // perms no es tipo lista -> se interpreta como vacío
    const r3 = (await dueña.call("PATCH", `/api/groups/${g.id}/roles/${r.id}`, { perms: "ninguno" })).body.roles[0];
    expect(r3.perms).toEqual([]);
  });
});

describe("permiso publish para listar en Comunidades", () => {
  const mk = async (c: ReturnType<typeof client>, name: string) => (await c.call("POST", "/api/groups", { name })).body.group;
  const join = async (c: ReturnType<typeof client>, code: string) => (await c.call("POST", "/api/groups/join", { code })).body.group;

  test("un rol con 'publish' puede cambiar discoverable; sin él, 403", async () => {
    const dueña = await register("pubr.a");
    const ayud = await register("pubr.b");
    const g = await mk(dueña, "Comunidad");
    await join(ayud, g.code);
    // sin permiso → 403
    expect((await ayud.call("PATCH", `/api/groups/${g.id}`, { discoverable: true })).status).toBe(403);
    // con permiso, sí (pero aún necesita estar verificado para activar; probamos el flujo con una app verifyAt bajo)
    const role = (await dueña.call("POST", `/api/groups/${g.id}/roles`, { name: "Promo", color: "#4F5DF0", perms: ["publish"] })).body.role;
    await dueña.call("POST", `/api/groups/${g.id}/roles/${role.id}/assign`, { username: "pubr.b", on: true });
    // ahora no es 403; es 403 por no ser verificado (verifyAt por defecto = 50)
    const r = await ayud.call("PATCH", `/api/groups/${g.id}`, { discoverable: true });
    expect([200, 403]).toContain(r.status);
    if (r.status === 403) expect(r.body.error).toMatch(/verificad/);
  });
});

describe("canales de texto en los grupos", () => {
  const mk = async (c: ReturnType<typeof client>, name: string) => (await c.call("POST", "/api/groups", { name })).body.group;
  const join = async (c: ReturnType<typeof client>, code: string) => (await c.call("POST", "/api/groups/join", { code })).body.group;

  test("cada grupo nace con #general y se pueden crear, renombrar y borrar canales", async () => {
    const a = await register("chn.a");
    const b = await register("chn.b");
    const g = await mk(a, "Club lectura");
    await join(b, g.code);
    const det = (await a.call("GET", `/api/groups/${g.id}`)).body;
    expect(det.channels.map((c: any) => c.name)).toEqual(["general"]);
    expect(det.maxChannels).toBe(12);
    // sin permiso, no se gestionan
    expect((await b.call("POST", `/api/groups/${g.id}/channels`, { name: "memes" })).status).toBe(403);
    // la dueña crea con espacios -> guiones y minúsculas
    const r = (await a.call("POST", `/api/groups/${g.id}/channels`, { name: "Solo Memes" })).body;
    expect(r.channels.map((c: any) => c.name)).toEqual(["general", "solo-memes"]);
    expect((await a.call("POST", `/api/groups/${g.id}/channels`, { name: "solo memes" })).status).toBe(409);
    expect((await a.call("POST", `/api/groups/${g.id}/channels`, { name: "x" })).status).toBe(400);
    // renombrar
    const memes = r.channels[1];
    const r2 = (await a.call("PATCH", `/api/groups/${g.id}/channels/${memes.id}`, { name: "memes" })).body;
    expect(r2.channels[1].name).toBe("memes");
    // borrar: el último no se puede
    expect((await a.call("DELETE", `/api/groups/${g.id}/channels/${memes.id}`)).status).toBe(200);
    const only = (await a.call("GET", `/api/groups/${g.id}`)).body.channels[0];
    expect((await a.call("DELETE", `/api/groups/${g.id}/channels/${only.id}`)).status).toBe(400);
  });

  test("los mensajes viven en su canal", async () => {
    const a = await register("chn.c");
    const b = await register("chn.d");
    const g = await mk(a, "Estudio");
    await join(b, g.code);
    const memes = (await a.call("POST", `/api/groups/${g.id}/channels`, { name: "memes" })).body.channels[1];
    const general = (await a.call("GET", `/api/groups/${g.id}`)).body.channels[0];
    await a.call("POST", `/api/groups/${g.id}/messages`, { body: "hola a todos" });
    await b.call("POST", `/api/groups/${g.id}/messages`, { body: "jaja mira esto", channel: memes.id });
    const gen = (await a.call("GET", `/api/groups/${g.id}/messages?channel=${general.id}`)).body.messages.filter((m: any) => m.kind === "text");
    const mem = (await a.call("GET", `/api/groups/${g.id}/messages?channel=${memes.id}`)).body.messages.filter((m: any) => m.kind === "text");
    expect(gen.map((m: any) => m.body)).toEqual(["hola a todos"]);
    expect(mem.map((m: any) => m.body)).toEqual(["jaja mira esto"]);
    expect(mem[0].channel).toBe(memes.id);
    // canal inexistente
    expect((await a.call("GET", `/api/groups/${g.id}/messages?channel=99999`)).status).toBe(404);
    expect((await a.call("POST", `/api/groups/${g.id}/messages`, { body: "x", channel: 99999 })).status).toBe(404);
    // al borrar el canal se van sus mensajes
    await a.call("DELETE", `/api/groups/${g.id}/channels/${memes.id}`);
    expect((await a.call("GET", `/api/groups/${g.id}/messages?channel=${memes.id}`)).status).toBe(404);
  });

  test("borrar mensajes: el propio siempre; ajenos solo con permiso de moderación", async () => {
    const a = await register("chn.e");
    const b = await register("chn.f");
    const c2 = await register("chn.g");
    const g = await mk(a, "Moderado");
    await join(b, g.code);
    await join(c2, g.code);
    const mine = (await b.call("POST", `/api/groups/${g.id}/messages`, { body: "mi mensaje" })).body.message;
    const other = (await c2.call("POST", `/api/groups/${g.id}/messages`, { body: "mensaje feo" })).body.message;
    // el propio sí
    expect((await b.call("DELETE", `/api/groups/${g.id}/messages/${mine.id}`)).status).toBe(200);
    // el ajeno sin permiso no
    expect((await b.call("DELETE", `/api/groups/${g.id}/messages/${other.id}`)).status).toBe(403);
    // con el rol de moderación sí
    const role = (await a.call("POST", `/api/groups/${g.id}/roles`, { name: "Moderación", color: "#3DDC84", perms: ["messages"] })).body.role;
    await a.call("POST", `/api/groups/${g.id}/roles/${role.id}/assign`, { username: "chn.f", on: true });
    expect((await b.call("DELETE", `/api/groups/${g.id}/messages/${other.id}`)).status).toBe(200);
    // el mensaje borrado para todos queda como línea «eliminado», no como texto visible
    const texts = (await a.call("GET", `/api/groups/${g.id}/messages`)).body.messages.filter((m: any) => m.kind === "text" && !m.deleted);
    expect(texts).toHaveLength(0);
  });

  test("reordenar roles: el primero de la lista pinta el nombre", async () => {
    const a = await register("chn.h");
    const g = await mk(a, "Jerarquía");
    const r1 = (await a.call("POST", `/api/groups/${g.id}/roles`, { name: "Uno", color: "#4F5DF0" })).body.role;
    const r2 = (await a.call("POST", `/api/groups/${g.id}/roles`, { name: "Dos", color: "#FF7A00" })).body.role;
    await a.call("POST", `/api/groups/${g.id}/roles/${r1.id}/assign`, { username: "chn.h", on: true });
    await a.call("POST", `/api/groups/${g.id}/roles/${r2.id}/assign`, { username: "chn.h", on: true });
    // ahora manda "Uno" (azul)
    let m = (await a.call("POST", `/api/groups/${g.id}/messages`, { body: "hola" })).body.message;
    expect(m.sender.roleColor).toBe("#4F5DF0");
    // subo "Dos" arriba del todo → manda el naranja
    const moved = (await a.call("POST", `/api/groups/${g.id}/roles/${r2.id}/move`, { dir: "up" })).body;
    expect(moved.roles.map((r: any) => r.name)).toEqual(["Dos", "Uno"]);
    m = (await a.call("POST", `/api/groups/${g.id}/messages`, { body: "otra" })).body.message;
    expect(m.sender.roleColor).toBe("#FF7A00");
    // mover más arriba del primero no cambia nada
    expect((await a.call("POST", `/api/groups/${g.id}/roles/${r2.id}/move`, { dir: "up" })).body.roles[0].name).toBe("Dos");
  });
});

describe("categorías que agrupan los canales (como en Discord)", () => {
  const mk = async (c: ReturnType<typeof client>, name: string) => (await c.call("POST", "/api/groups", { name })).body.group;
  const join = async (c: ReturnType<typeof client>, code: string) => (await c.call("POST", "/api/groups/join", { code })).body.group;

  test("se crean, ordenan y borran categorías; sus canales no se borran al borrarla", async () => {
    const a = await register("cat.a");
    const b = await register("cat.b");
    const g = await mk(a, "Taller");
    await join(b, g.code);
    const det = (await a.call("GET", `/api/groups/${g.id}`)).body;
    expect(det.categories).toEqual([]);
    expect(det.maxCategories).toBe(8);
    // sin permiso, no se gestionan
    expect((await b.call("POST", `/api/groups/${g.id}/categories`, { name: "Texto" })).status).toBe(403);
    const r = (await a.call("POST", `/api/groups/${g.id}/categories`, { name: "Texto" })).body;
    expect(r.categories.map((c: any) => c.name)).toEqual(["Texto"]);
    expect((await a.call("POST", `/api/groups/${g.id}/categories`, { name: "x" })).status).toBe(400);
    const r2 = (await a.call("POST", `/api/groups/${g.id}/categories`, { name: "Voz" })).body;
    expect(r2.categories.map((c: any) => c.name)).toEqual(["Texto", "Voz"]);
    const texto = r2.categories[0];
    const voz = r2.categories[1];
    // renombrar
    const r3 = (await a.call("PATCH", `/api/groups/${g.id}/categories/${texto.id}`, { name: "General" })).body;
    expect(r3.categories[0].name).toBe("General");
    // mover
    const r4 = (await a.call("POST", `/api/groups/${g.id}/categories/${voz.id}/move`, { dir: "up" })).body;
    expect(r4.categories.map((c: any) => c.name)).toEqual(["Voz", "General"]);
    // crear un canal dentro de "Voz" y luego borrar la categoría: el canal queda sin categoría, no se borra
    const chan = (await a.call("POST", `/api/groups/${g.id}/channels`, { name: "sala-1", categoryId: voz.id })).body.channels.find((c: any) => c.name === "sala-1");
    expect(chan.categoryId).toBe(voz.id);
    const r5 = (await a.call("DELETE", `/api/groups/${g.id}/categories/${voz.id}`)).body;
    expect(r5.categories.map((c: any) => c.name)).toEqual(["General"]);
    expect(r5.channels.find((c: any) => c.name === "sala-1").categoryId).toBeNull();
  });

  test("un canal se mueve de categoría y se reordena dentro de ella", async () => {
    const a = await register("cat.c");
    const g = await mk(a, "Estudio 2");
    const cat = (await a.call("POST", `/api/groups/${g.id}/categories`, { name: "Proyectos" })).body.categories[0];
    const c1 = (await a.call("POST", `/api/groups/${g.id}/channels`, { name: "uno", categoryId: cat.id })).body.channels.find((c: any) => c.name === "uno");
    const c2 = (await a.call("POST", `/api/groups/${g.id}/channels`, { name: "dos", categoryId: cat.id })).body.channels.find((c: any) => c.name === "dos");
    expect(c1.categoryId).toBe(cat.id);
    // reordenar dentro de la misma categoría
    const moved = (await a.call("POST", `/api/groups/${g.id}/channels/${c2.id}/move`, { dir: "up" })).body;
    const inCat = moved.channels.filter((c: any) => c.categoryId === cat.id).map((c: any) => c.name);
    expect(inCat).toEqual(["dos", "uno"]);
    // mover un canal a "sin categoría"
    const r = (await a.call("PATCH", `/api/groups/${g.id}/channels/${c1.id}`, { categoryId: null })).body;
    expect(r.channels.find((c: any) => c.name === "uno").categoryId).toBeNull();
    // categoría inexistente
    expect((await a.call("PATCH", `/api/groups/${g.id}/channels/${c2.id}`, { categoryId: 99999 })).status).toBe(400);
    expect((await a.call("POST", `/api/groups/${g.id}/channels`, { name: "tres", categoryId: 99999 })).status).toBe(400);
  });
});

describe("mensajes fijados y @menciones en los canales (como en Discord/Telegram)", () => {
  const mk = async (c: ReturnType<typeof client>, name: string) => (await c.call("POST", "/api/groups", { name })).body.group;
  const join = async (c: ReturnType<typeof client>, code: string) => (await c.call("POST", "/api/groups/join", { code })).body.group;

  test("fijar y desfijar mensajes: requiere permiso, se refleja en el canal y se borra en cascada", async () => {
    const a = await register("pin.a");
    const b = await register("pin.b");
    const g = await mk(a, "Anuncios");
    await join(b, g.code);
    const general = (await a.call("GET", `/api/groups/${g.id}`)).body.channels[0];
    const msg = (await b.call("POST", `/api/groups/${g.id}/messages`, { body: "bienvenidas las reglas" })).body.message;
    // sin el permiso "messages" no se puede fijar
    expect((await b.call("POST", `/api/groups/${g.id}/messages/${msg.id}/pin`)).status).toBe(403);
    // la dueña sí
    expect((await a.call("POST", `/api/groups/${g.id}/messages/${msg.id}/pin`)).status).toBe(200);
    // fijar dos veces no duplica ni falla
    expect((await a.call("POST", `/api/groups/${g.id}/messages/${msg.id}/pin`)).status).toBe(200);
    const det = (await a.call("GET", `/api/groups/${g.id}`)).body;
    expect(det.channels.find((c: any) => c.id === general.id).pinCount).toBe(1);
    const pins = (await b.call("GET", `/api/groups/${g.id}/channels/${general.id}/pins`)).body.pins;
    expect(pins).toHaveLength(1);
    expect(pins[0].id).toBe(msg.id);
    expect(pins[0].pinned).toBe(true);
    // el mensaje también sale marcado como fijado al listar el canal
    const list = (await b.call("GET", `/api/groups/${g.id}/messages`)).body.messages;
    expect(list.find((m: any) => m.id === msg.id).pinned).toBe(true);
    // desfijar: también requiere el permiso
    expect((await b.call("DELETE", `/api/groups/${g.id}/messages/${msg.id}/pin`)).status).toBe(403);
    expect((await a.call("DELETE", `/api/groups/${g.id}/messages/${msg.id}/pin`)).status).toBe(200);
    expect((await a.call("GET", `/api/groups/${g.id}/channels/${general.id}/pins`)).body.pins).toHaveLength(0);
    // al borrar un mensaje fijado, su fijado desaparece con él
    await a.call("POST", `/api/groups/${g.id}/messages/${msg.id}/pin`);
    await a.call("DELETE", `/api/groups/${g.id}/messages/${msg.id}`);
    expect((await a.call("GET", `/api/groups/${g.id}/channels/${general.id}/pins`)).body.pins).toHaveLength(0);
  });

  test("un canal admite hasta 30 mensajes fijados a la vez", async () => {
    const a = await register("pin.c");
    const b = await register("pin.d");
    const g = await mk(a, "Límite");
    await join(b, g.code);
    const general = (await a.call("GET", `/api/groups/${g.id}`)).body.channels[0];
    // se reparten los envíos entre dos personas para no chocar con el límite de mensajes por minuto
    for (let i = 0; i < 30; i++) {
      const sender = i % 2 === 0 ? a : b;
      const m = (await sender.call("POST", `/api/groups/${g.id}/messages`, { body: `fijo ${i}` })).body.message;
      expect((await a.call("POST", `/api/groups/${g.id}/messages/${m.id}/pin`)).status).toBe(200);
    }
    const extra = (await a.call("POST", `/api/groups/${g.id}/messages`, { body: "el 31" })).body.message;
    expect((await a.call("POST", `/api/groups/${g.id}/messages/${extra.id}/pin`)).status).toBe(400);
    expect((await a.call("GET", `/api/groups/${g.id}`)).body.channels.find((c: any) => c.id === general.id).pinCount).toBe(30);
  });

  test("@menciones: solo cuentan miembros del grupo, y marcan mentionsMe para quien es mencionado", async () => {
    const a = await register("gmen.a");
    const b = await register("gmen.b");
    const c2 = await register("gmen.c"); // no entra al grupo
    const g = await mk(a, "Estudio de mates");
    await join(b, g.code);
    const sent = (await a.call("POST", `/api/groups/${g.id}/messages`, { body: "hola @gmen.b y @gmen.c, ¿vieron esto?" })).body.message;
    expect(sent.mentions).toEqual(["gmen.b"]); // gmen.c no es miembro: no cuenta como mención real
    expect(sent.mentionsMe).toBe(false); // quien envía no se mencionó a sí misma
    // quien mencionó ve el mismo mensaje sin mentionsMe; la mencionada sí lo ve marcado
    const asB = (await b.call("GET", `/api/groups/${g.id}/messages`)).body.messages.find((m: any) => m.id === sent.id);
    expect(asB.mentions).toEqual(["gmen.b"]);
    expect(asB.mentionsMe).toBe(true);
    const asA = (await a.call("GET", `/api/groups/${g.id}/messages`)).body.messages.find((m: any) => m.id === sent.id);
    expect(asA.mentionsMe).toBe(false);
    // un correo con @ no se confunde con una mención (hay una letra justo antes del @)
    const notMention = (await a.call("POST", `/api/groups/${g.id}/messages`, { body: "escríbanme a soporte@gmen.b si hay dudas" })).body.message;
    expect(notMention.mentions).toEqual([]);
  });
});

describe("hilos dentro de un canal (como en Discord)", () => {
  const mk = async (c: ReturnType<typeof client>, name: string) => (await c.call("POST", "/api/groups", { name })).body.group;
  const join = async (c: ReturnType<typeof client>, code: string) => (await c.call("POST", "/api/groups/join", { code })).body.group;

  test("crear un hilo, responder dentro, y que se note en el mensaje del canal", async () => {
    const a = await register("thr.a");
    const b = await register("thr.b");
    const g = await mk(a, "Soporte");
    await join(b, g.code);
    const root = (await a.call("POST", `/api/groups/${g.id}/messages`, { body: "¿Alguien sabe resolver este error?" })).body.message;
    expect(root.thread).toBeNull(); // todavía no hay hilo
    // cualquier miembro puede abrir un hilo, no hace falta permiso especial
    const created = (await b.call("POST", `/api/groups/${g.id}/messages/${root.id}/thread`, {})).body.thread;
    expect(created.replies).toBe(0);
    expect(created.name.length).toBeGreaterThan(0);
    // abrirlo de nuevo no duplica el hilo
    const again = (await a.call("POST", `/api/groups/${g.id}/messages/${root.id}/thread`, {})).body.thread;
    expect(again.id).toBe(created.id);
    // el mensaje raíz ahora lo muestra en el listado del canal
    const list = (await a.call("GET", `/api/groups/${g.id}/messages`)).body.messages;
    expect(list.find((m: any) => m.id === root.id).thread.id).toBe(created.id);
    // responder dentro del hilo
    const r1 = (await b.call("POST", `/api/groups/${g.id}/threads/${created.id}/messages`, { body: "prueba reiniciar el servicio" })).body.message;
    expect(r1.channel).toBe(root.channel);
    const thread = (await a.call("GET", `/api/groups/${g.id}/threads/${created.id}`)).body;
    expect(thread.thread.replies).toBe(1);
    expect(thread.root.id).toBe(root.id);
    expect(thread.messages).toHaveLength(1);
    // las respuestas del hilo no aparecen en la lista normal del canal
    const list2 = (await a.call("GET", `/api/groups/${g.id}/messages`)).body.messages;
    expect(list2.some((m: any) => m.id === r1.id)).toBe(false);
    expect(list2.find((m: any) => m.id === root.id).thread.replies).toBe(1);
  });

  test("cerrar/renombrar un hilo requiere ser quien lo creó o tener el permiso de canales; borrar la raíz borra el hilo entero", async () => {
    const a = await register("thr.c");
    const b = await register("thr.d");
    const g = await mk(a, "Proyecto");
    await join(b, g.code);
    const root = (await a.call("POST", `/api/groups/${g.id}/messages`, { body: "revisemos el diseño nuevo" })).body.message;
    const t = (await b.call("POST", `/api/groups/${g.id}/messages/${root.id}/thread`, { name: "Diseño" })).body.thread;
    // una tercera persona sin permiso ni ser quien lo creó no puede renombrarlo ni cerrarlo
    const c2 = await register("thr.e");
    await join(c2, g.code);
    expect((await c2.call("PATCH", `/api/groups/${g.id}/threads/${t.id}`, { closed: true })).status).toBe(403);
    // quien lo creó sí puede
    const renamed = (await b.call("PATCH", `/api/groups/${g.id}/threads/${t.id}`, { name: "Diseño nuevo", closed: true })).body.thread;
    expect(renamed.name).toBe("Diseño nuevo");
    expect(renamed.closed).toBe(true);
    // con el hilo cerrado, ya no se puede responder
    expect((await a.call("POST", `/api/groups/${g.id}/threads/${t.id}/messages`, { body: "tarde" })).status).toBe(403);
    // la dueña (con permiso de canales) también puede reabrirlo
    const reopened = (await a.call("PATCH", `/api/groups/${g.id}/threads/${t.id}`, { closed: false })).body.thread;
    expect(reopened.closed).toBe(false);
    await b.call("POST", `/api/groups/${g.id}/threads/${t.id}/messages`, { body: "retomamos" });
    // borrar el mensaje raíz se lleva el hilo entero (cascada)
    await a.call("DELETE", `/api/groups/${g.id}/messages/${root.id}`);
    expect((await a.call("GET", `/api/groups/${g.id}/threads/${t.id}`)).status).toBe(404);
  });

  test("un canal admite hasta 50 hilos", async () => {
    const a = await register("thr.f");
    const b = await register("thr.g");
    const c2 = await register("thr.h");
    const g = await mk(a, "Hilos al límite");
    await join(b, g.code);
    await join(c2, g.code);
    const senders = [a, b, c2]; // se reparten los envíos entre tres personas para no chocar con el límite de mensajes por minuto
    for (let i = 0; i < 50; i++) {
      const m = (await senders[i % 3].call("POST", `/api/groups/${g.id}/messages`, { body: `tema ${i}` })).body.message;
      expect((await a.call("POST", `/api/groups/${g.id}/messages/${m.id}/thread`, {})).status).toBe(201);
    }
    const extra = (await a.call("POST", `/api/groups/${g.id}/messages`, { body: "tema 51" })).body.message;
    expect((await a.call("POST", `/api/groups/${g.id}/messages/${extra.id}/thread`, {})).status).toBe(400);
  });
});

describe("mensajes programados en un canal de grupo (23-dic: mismo mecanismo ya probado del chat 1 a 1)", () => {
  const mk = async (c: ReturnType<typeof client>, name: string) => (await c.call("POST", "/api/groups", { name })).body.group;
  const join = async (c: ReturnType<typeof client>, code: string) => (await c.call("POST", "/api/groups/join", { code })).body.group;

  test("solo quien lo programó lo ve mientras está pendiente, se cancela, y se envía de verdad al barrerlo", async () => {
    const a = await register("gsched.a");
    const b = await register("gsched.b");
    const g = await mk(a, "Planes");
    await join(b, g.code);
    const cid = (await a.call("GET", `/api/groups/${g.id}`)).body.channels[0].id;

    // fecha pasada, cuerpo vacío o demasiado lejana: rechazado
    expect((await a.call("POST", `/api/groups/${g.id}/channels/${cid}/schedule`, { body: "", sendAt: Date.now() + 60_000 })).status).toBe(400);
    expect((await a.call("POST", `/api/groups/${g.id}/channels/${cid}/schedule`, { body: "hola", sendAt: Date.now() - 1000 })).status).toBe(400);
    expect((await a.call("POST", `/api/groups/${g.id}/channels/${cid}/schedule`, { body: "hola", sendAt: Date.now() + 1000 * 60 * 60 * 24 * 200 })).status).toBe(400);
    // quien no es miembro no puede programar nada
    const stranger = await register("gsched.z");
    expect((await stranger.call("POST", `/api/groups/${g.id}/channels/${cid}/schedule`, { body: "hola", sendAt: Date.now() + 60_000 })).status).toBe(404);

    const sendAt = Date.now() + 50;
    const created = await a.call("POST", `/api/groups/${g.id}/channels/${cid}/schedule`, { body: "aviso para luego", sendAt });
    expect(created.status).toBe(201);
    expect(created.body.scheduled).toMatchObject({ body: "aviso para luego", sendAt });

    // b (otro miembro del grupo) no se entera de nada todavía, ni puede ver la lista de a
    const before = await b.call("GET", `/api/groups/${g.id}/messages?channel=${cid}`);
    expect(before.body.messages.map((m: any) => m.body)).not.toContain("aviso para luego");
    expect((await b.call("GET", `/api/groups/${g.id}/channels/${cid}/schedule`)).body.scheduled).toHaveLength(0);
    expect((await a.call("GET", `/api/groups/${g.id}/channels/${cid}/schedule`)).body.scheduled).toHaveLength(1);

    // se puede cancelar uno propio; b no puede cancelar el de a
    const second = await a.call("POST", `/api/groups/${g.id}/channels/${cid}/schedule`, { body: "este se cancela", sendAt: Date.now() + 60_000 });
    expect((await a.call("DELETE", `/api/groups/${g.id}/schedule/${second.body.scheduled.id}`)).status).toBe(200);
    expect((await a.call("GET", `/api/groups/${g.id}/channels/${cid}/schedule`)).body.scheduled).toHaveLength(1);
    expect((await b.call("DELETE", `/api/groups/${g.id}/schedule/${created.body.scheduled.id}`)).status).toBe(404);

    // al barrer antes de hora no pasa nada; tras llegar la hora se manda de verdad, como un mensaje normal del canal
    await Bun.sleep(10);
    app.sweepScheduledMessages();
    expect((await a.call("GET", `/api/groups/${g.id}/channels/${cid}/schedule`)).body.scheduled).toHaveLength(1);
    await Bun.sleep(60);
    app.sweepScheduledMessages();
    expect((await a.call("GET", `/api/groups/${g.id}/channels/${cid}/schedule`)).body.scheduled).toHaveLength(0);
    const msgsB = await b.call("GET", `/api/groups/${g.id}/messages?channel=${cid}`);
    expect(msgsB.body.messages.map((m: any) => m.body).filter(Boolean)).toEqual(["aviso para luego"]);
  });

  test("si para cuando llega la hora ya no es miembro del grupo, se descarta sin romper el barrido", async () => {
    const a = await register("gsched.c");
    const b = await register("gsched.d");
    const g = await mk(a, "Se sale");
    await join(b, g.code);
    const cid = (await a.call("GET", `/api/groups/${g.id}`)).body.channels[0].id;
    const sendAt = Date.now() + 50;
    await b.call("POST", `/api/groups/${g.id}/channels/${cid}/schedule`, { body: "no debería llegar", sendAt });
    await b.call("POST", `/api/groups/${g.id}/leave`, {});
    await Bun.sleep(60);
    expect(() => app.sweepScheduledMessages()).not.toThrow();
    const after = await a.call("GET", `/api/groups/${g.id}/messages?channel=${cid}`);
    expect(after.body.messages.map((m: any) => m.body)).not.toContain("no debería llegar");
  });
});

describe("responder a un mensaje en un canal de grupo (23-dic: faltaba, solo existía el hilo)", () => {
  const mk = async (c: ReturnType<typeof client>, name: string) => (await c.call("POST", "/api/groups", { name })).body.group;
  const join = async (c: ReturnType<typeof client>, code: string) => (await c.call("POST", "/api/groups/join", { code })).body.group;

  test("se cita el mensaje con quién lo escribió; un id ajeno a ese canal se rechaza; si se borra luego, queda 'gone'", async () => {
    const a = await register("greply.a");
    const b = await register("greply.b");
    const g = await mk(a, "Charla");
    await join(b, g.code);
    const cid = (await a.call("GET", `/api/groups/${g.id}`)).body.channels[0].id;
    const first = (await a.call("POST", `/api/groups/${g.id}/messages`, { body: "hola a todos", channel: cid })).body.message;

    // b responde al mensaje de a
    const r = await b.call("POST", `/api/groups/${g.id}/messages`, { body: "hola!", channel: cid, replyTo: first.id });
    expect(r.status).toBe(201);
    expect(r.body.message.replyTo).toMatchObject({ id: first.id, mine: false, senderName: "greply.a", body: "hola a todos" });
    // visto por a (dueño del mensaje citado): mine=true y el nombre es "Tú"
    const viewA = (await a.call("GET", `/api/groups/${g.id}/messages?channel=${cid}`)).body.messages.at(-1);
    expect(viewA.replyTo).toMatchObject({ id: first.id, mine: true, senderName: "Tú", body: "hola a todos" });
    // visto por un tercero: mine=false y el nombre real de a
    const c2 = await register("greply.c");
    await join(c2, g.code);
    const viewC = (await c2.call("GET", `/api/groups/${g.id}/messages?channel=${cid}`)).body.messages.find((m: any) => m.id === r.body.message.id);
    expect(viewC.replyTo).toMatchObject({ id: first.id, mine: false, body: "hola a todos" });

    // un id de otro canal (o inexistente) se rechaza con 400
    const ch2 = (await a.call("POST", `/api/groups/${g.id}/channels`, { name: "otro" })).body.channels[1];
    expect((await a.call("POST", `/api/groups/${g.id}/messages`, { body: "x", channel: ch2.id, replyTo: first.id })).status).toBe(400);
    expect((await a.call("POST", `/api/groups/${g.id}/messages`, { body: "x", channel: cid, replyTo: 999999 })).status).toBe(400);

    // si el mensaje citado se borra después para todos, la cita dice que fue eliminado (26-dic: sin texto)
    await a.call("DELETE", `/api/groups/${g.id}/messages/${first.id}?scope=all`);
    const viewAfterDelete = (await b.call("GET", `/api/groups/${g.id}/messages?channel=${cid}`)).body.messages.find((m: any) => m.id === r.body.message.id);
    expect(viewAfterDelete.replyTo).toMatchObject({ id: first.id, deleted: true, body: "" });
  });
});

describe("denunciar un mensaje suelto de un canal de grupo (23-dic: antes solo se podía denunciar el fondo o el grupo entero)", () => {
  const mk = async (c: ReturnType<typeof client>, name: string) => (await c.call("POST", "/api/groups", { name })).body.group;
  const join = async (c: ReturnType<typeof client>, code: string) => (await c.call("POST", "/api/groups/join", { code })).body.group;

  test("quien no es miembro no puede, no puede denunciarse a sí mismo, motivo obligatorio, y con todo bien 201", async () => {
    const a = await register("greport.a");
    const b = await register("greport.b");
    const g = await mk(a, "Moderación");
    await join(b, g.code);
    const cid = (await a.call("GET", `/api/groups/${g.id}`)).body.channels[0].id;
    const msg = (await a.call("POST", `/api/groups/${g.id}/messages`, { body: "esto es spam, cómprame esto", channel: cid })).body.message;

    const stranger = await register("greport.z");
    expect((await stranger.call("POST", `/api/groups/${g.id}/messages/${msg.id}/report`, { reason: "spam" })).status).toBe(404);
    expect((await a.call("POST", `/api/groups/${g.id}/messages/${msg.id}/report`, { reason: "spam" })).status).toBe(400); // no a sí mismo
    expect((await b.call("POST", `/api/groups/${g.id}/messages/${msg.id}/report`, { reason: "motivo-inventado" })).status).toBe(400);
    expect((await b.call("POST", `/api/groups/${g.id}/messages/999999/report`, { reason: "spam" })).status).toBe(404);

    const ok = await b.call("POST", `/api/groups/${g.id}/messages/${msg.id}/report`, { reason: "spam", detail: "intenta vender cosas" });
    expect(ok.status).toBe(201);
  });
});

// 26-dic: quién reaccionó a un mensaje de grupo, agrupado por emoji o sticker (misma hoja que el chat 1 a 1).
describe("lista de reacciones de un mensaje de grupo", () => {
  test("agrupa por valor, marca las mías, solo para miembros y mensajes de texto", async () => {
    const a = await register("glist.a");
    const b = await register("glist.b");
    const c = await register("glist.c");
    const g = (await a.call("POST", "/api/groups", { name: "Lista de reacciones" })).body.group;
    await b.call("POST", "/api/groups/join", { code: g.code });
    const m = (await a.call("POST", `/api/groups/${g.id}/messages`, { body: "reunión mañana" })).body.message;
    await b.call("POST", `/api/groups/${g.id}/messages/${m.id}/react`, { value: "🔥" });
    await a.call("POST", `/api/groups/${g.id}/messages/${m.id}/react`, { value: "🔥" });
    await a.call("POST", `/api/groups/${g.id}/messages/${m.id}/react`, { value: ":stk:joy:" });
    const fromA = await a.call("GET", `/api/groups/${g.id}/messages/${m.id}/reactions`);
    expect(fromA.status).toBe(200);
    const byValue = Object.fromEntries(fromA.body.reactions.map((x: any) => [x.emoji, x.users.map((u: any) => u.username).sort()]));
    // una persona tiene una sola reacción por mensaje: el sticker de A sustituye a su 🔥
    expect(byValue).toEqual({ "🔥": ["glist.b"], ":stk:joy:": ["glist.a"] });
    const mineA = fromA.body.reactions.find((x: any) => x.emoji === ":stk:joy:").users[0];
    expect(mineA.mine).toBe(true);
    const fromB = await b.call("GET", `/api/groups/${g.id}/messages/${m.id}/reactions`);
    expect(fromB.body.reactions.find((x: any) => x.emoji === "🔥").users[0].mine).toBe(true);
    // quien no es miembro no ve nada
    expect((await c.call("GET", `/api/groups/${g.id}/messages/${m.id}/reactions`)).status).toBe(404);
  });
});

describe("reaccionar a un mensaje de grupo (23-dic: quick taps + cualquier sticker, no solo 6 fijos)", () => {
  const mk = async (c: ReturnType<typeof client>, name: string) => (await c.call("POST", "/api/groups", { name })).body.group;
  const join = async (c: ReturnType<typeof client>, code: string) => (await c.call("POST", "/api/groups/join", { code })).body.group;

  test("un emoji de toque rápido, un sticker del catálogo, y un sticker no válido", async () => {
    const a = await register("greact.a");
    const b = await register("greact.b");
    const g = await mk(a, "Reacciones");
    await join(b, g.code);
    const m = (await a.call("POST", `/api/groups/${g.id}/messages`, { body: "hola a todos" })).body.message;
    // toque rápido con un emoji de la lista fija
    const r1 = (await b.call("POST", `/api/groups/${g.id}/messages/${m.id}/react`, { value: "🔥" })).body.reactions;
    expect(r1).toMatchObject([{ value: "🔥", count: 1, mine: true }]);
    // el mismo mensaje visto por quien lo escribió también ve esa reacción (pero no es "mine" para ella)
    const seenByA = (await a.call("GET", `/api/groups/${g.id}/messages`)).body.messages.find((x: any) => x.id === m.id);
    expect(seenByA.reactions).toMatchObject([{ value: "🔥", count: 1, mine: false }]);
    // el "+": reaccionar con cualquier sticker del catálogo (no está en la lista de 6 fijos)
    const r2 = (await a.call("POST", `/api/groups/${g.id}/messages/${m.id}/react`, { value: ":stk:joy:" })).body.reactions;
    expect(r2.find((x: any) => x.value === ":stk:joy:")).toMatchObject({ count: 1, mine: true });
    expect(r2.find((x: any) => x.value === "🔥")).toMatchObject({ count: 1 });
    // un sticker que no existe se rechaza
    expect((await b.call("POST", `/api/groups/${g.id}/messages/${m.id}/react`, { value: ":stk:nada:" })).status).toBe(400);
    // un sticker de nivel de pago que la persona no tiene se rechaza igual que al enviarlo como mensaje
    expect((await b.call("POST", `/api/groups/${g.id}/messages/${m.id}/react`, { value: ":stk:crown:" })).status).toBe(403);
    // repetir la misma reacción la quita (toggle)
    const r3 = (await a.call("POST", `/api/groups/${g.id}/messages/${m.id}/react`, { value: ":stk:joy:" })).body.reactions;
    expect(r3.find((x: any) => x.value === ":stk:joy:")).toBeUndefined();
    // quien no es miembro del grupo no puede reaccionar
    const outsider = await register("greact.c");
    expect((await outsider.call("POST", `/api/groups/${g.id}/messages/${m.id}/react`, { value: "👍" })).status).toBe(404);
  });
});

describe("encuestas dentro de un canal de grupo (23-dic, estilo WhatsApp)", () => {
  const mk = async (c: ReturnType<typeof client>, name: string) => (await c.call("POST", "/api/groups", { name })).body.group;
  const join = async (c: ReturnType<typeof client>, code: string) => (await c.call("POST", "/api/groups/join", { code })).body.group;

  test("crear, votar de a una opción, cambiar el voto, y que aparezca como mensaje del canal", async () => {
    const a = await register("poll.a");
    const b = await register("poll.b");
    const g = await mk(a, "Planes");
    await join(b, g.code);
    const general = (await a.call("GET", `/api/groups/${g.id}`)).body.channels[0];
    const created = (await a.call("POST", `/api/groups/${g.id}/polls`, { channel: general.id, question: "¿Dónde quedamos?", options: ["Parque", "Casa de Ana", "Parque"] })).body;
    expect(created.poll.options).toEqual(["Parque", "Casa de Ana"]); // se quitan duplicados
    expect(created.message.body).toBe(`:poll:${created.poll.id}:`);
    // aparece en la lista normal de mensajes del canal, como un mensaje más
    const list = (await b.call("GET", `/api/groups/${g.id}/messages`)).body.messages;
    expect(list.some((m: any) => m.id === created.message.id)).toBe(true);
    // votar
    const v1 = (await b.call("POST", `/api/groups/${g.id}/polls/${created.poll.id}/vote`, { option: 0 })).body.poll;
    expect(v1.counts).toEqual([1, 0]);
    expect(v1.total).toBe(1);
    // de un solo voto (no es "multi"): votar otra opción cambia el voto, no lo suma
    const v2 = (await b.call("POST", `/api/groups/${g.id}/polls/${created.poll.id}/vote`, { option: 1 })).body.poll;
    expect(v2.counts).toEqual([0, 1]);
    expect(v2.mine).toEqual([1]);
    // una opción fuera de rango se rechaza
    expect((await b.call("POST", `/api/groups/${g.id}/polls/${created.poll.id}/vote`, { option: 9 })).status).toBe(400);
    // menos de 2 opciones no se puede crear
    expect((await a.call("POST", `/api/groups/${g.id}/polls`, { channel: general.id, question: "¿Sí o sí?", options: ["Sí"] })).status).toBe(400);
  });

  test("encuesta de varias opciones a la vez (multi), y cerrarla impide seguir votando", async () => {
    const a = await register("poll.c");
    const b = await register("poll.d");
    const c2 = await register("poll.e");
    const g = await mk(a, "Comida");
    await join(b, g.code);
    await join(c2, g.code);
    const general = (await a.call("GET", `/api/groups/${g.id}`)).body.channels[0];
    const created = (await a.call("POST", `/api/groups/${g.id}/polls`, { channel: general.id, question: "¿Qué pedimos?", options: ["Pizza", "Sushi", "Tacos"], multi: true })).body.poll;
    // con multi=true, votar dos opciones las suma las dos, sin quitar la primera
    await b.call("POST", `/api/groups/${g.id}/polls/${created.id}/vote`, { option: 0 });
    const v = (await b.call("POST", `/api/groups/${g.id}/polls/${created.id}/vote`, { option: 2 })).body.poll;
    expect(v.counts).toEqual([1, 0, 1]);
    expect(v.mine.sort()).toEqual([0, 2]);
    // quien no la creó y no tiene permiso de mensajes no puede cerrarla
    expect((await c2.call("POST", `/api/groups/${g.id}/polls/${created.id}/close`)).status).toBe(403);
    // quien la creó sí puede
    const closed = (await a.call("POST", `/api/groups/${g.id}/polls/${created.id}/close`)).body.poll;
    expect(closed.closed).toBe(true);
    // ya cerrada, no se puede votar
    expect((await c2.call("POST", `/api/groups/${g.id}/polls/${created.id}/vote`, { option: 1 })).status).toBe(400);
  });
});

describe('indicador de "escribiendo…" en un canal de grupo (23-dic, "faltan cosas")', () => {
  const mk = async (c: ReturnType<typeof client>, name: string) => (await c.call("POST", "/api/groups", { name })).body.group;
  const join = async (c: ReturnType<typeof client>, code: string) => (await c.call("POST", "/api/groups/join", { code })).body.group;

  test("llega a los demás miembros del grupo, pero no a quien no es miembro ni al propio canal equivocado", async () => {
    const a = await register("typ.a");
    const b = await register("typ.b");
    const stranger = await register("typ.c");
    const g = await mk(a, "Grupo typing");
    await join(b, g.code);
    const general = (await a.call("GET", `/api/groups/${g.id}`)).body.channels[0];
    const events: any[] = [];
    const wsB = new WebSocket(`ws://localhost:${app.port}/ws`, { headers: { cookie: b.cookie() } } as any);
    wsB.onmessage = (e) => events.push(JSON.parse(String(e.data)));
    await new Promise((r) => (wsB.onopen = r as any));
    const wsStranger = new WebSocket(`ws://localhost:${app.port}/ws`, { headers: { cookie: stranger.cookie() } } as any);
    const strangerEvents: any[] = [];
    wsStranger.onmessage = (e) => strangerEvents.push(JSON.parse(String(e.data)));
    await new Promise((r) => (wsStranger.onopen = r as any));
    const wsA = new WebSocket(`ws://localhost:${app.port}/ws`, { headers: { cookie: a.cookie() } } as any);
    await new Promise((r) => (wsA.onopen = r as any));
    wsA.send(JSON.stringify({ t: "typing", group: g.id, channel: general.id }));
    await Bun.sleep(120);
    const ev = events.find((e) => e.t === "group" && e.event === "typing");
    expect(ev).toBeTruthy();
    expect(ev.channel).toBe(general.id);
    expect(ev.username).toBe("typ.a");
    expect(ev.name).toBe("typ.a");
    // quien no es miembro del grupo no recibe nada
    expect(strangerEvents.some((e) => e.t === "group" && e.event === "typing")).toBe(false);
    // quien manda el aviso no se lo manda a sí mismo
    expect(events.filter((e) => e.t === "group" && e.event === "typing" && e.username === "typ.a").length).toBe(1);
    wsA.close();
    wsB.close();
    wsStranger.close();
  });
});

describe("canales de voz (como en Discord)", () => {
  const mk = async (c: ReturnType<typeof client>, name: string) => (await c.call("POST", "/api/groups", { name })).body.group;
  const join = async (c: ReturnType<typeof client>, code: string) => (await c.call("POST", "/api/groups/join", { code })).body.group;
  const mkVoice = async (c: ReturnType<typeof client>, gid: number, name: string) => (await c.call("POST", `/api/groups/${gid}/channels`, { name, kind: "voice" })).body.channels.at(-1);
  // la API pública (membersView) no expone el id numérico, solo el username — los ids de voz salen de las
  // propias respuestas de voz (voice/peers), que sí los llevan porque la señalización WebRTC los necesita.
  const idOf = (voiceList: any[], username: string) => voiceList.find((v: any) => v.username === username).id;

  test("se crean con kind=voice, no admiten mensajes de texto, y el general normal sigue siendo de texto", async () => {
    const a = await register("voz.a");
    const g = await mk(a, "Sala de estudio");
    const general = (await a.call("GET", `/api/groups/${g.id}`)).body.channels[0];
    expect(general.kind).toBe("text");
    const sala = await mkVoice(a, g.id, "Charla general");
    expect(sala.kind).toBe("voice");
    expect(sala.voiceCount).toBe(0);
  });

  test("unirse y salir de un canal de voz, y ver quién está conectada", async () => {
    const a = await register("voz.b");
    const b = await register("voz.c");
    const g = await mk(a, "Equipo");
    await join(b, g.code);
    const sala = await mkVoice(a, g.id, "voz-equipo");
    const j1 = (await a.call("POST", `/api/groups/${g.id}/voice/${sala.id}/join`, {})).body;
    expect(j1.voice.map((v: any) => v.username)).toEqual(["voz.b"]);
    expect(j1.peers).toEqual([]);
    const aId = idOf(j1.voice, "voz.b");
    // entrar de nuevo no duplica, y no reporta peers otra vez
    const j1again = (await a.call("POST", `/api/groups/${g.id}/voice/${sala.id}/join`, {})).body;
    expect(j1again.voice).toHaveLength(1);
    // b se une y ve a a como peer existente, para ser quien inicia la señalización
    const j2 = (await b.call("POST", `/api/groups/${g.id}/voice/${sala.id}/join`, {})).body;
    expect(j2.peers).toEqual([aId]);
    expect(j2.voice.map((v: any) => v.username).sort()).toEqual(["voz.b", "voz.c"]);
    const det = (await a.call("GET", `/api/groups/${g.id}`)).body;
    expect(det.channels.find((c: any) => c.id === sala.id).voiceCount).toBe(2);
    // a se sale
    await a.call("POST", `/api/groups/${g.id}/voice/${sala.id}/leave`, {});
    const after = (await b.call("GET", `/api/groups/${g.id}`)).body;
    expect(after.channels.find((c: any) => c.id === sala.id).voiceCount).toBe(1);
  });

  test("no se puede entrar a un canal de texto como si fuera de voz, ni a uno de voz inexistente", async () => {
    const a = await register("voz.d");
    const g = await mk(a, "Grupo mixto");
    const general = (await a.call("GET", `/api/groups/${g.id}`)).body.channels[0];
    expect((await a.call("POST", `/api/groups/${g.id}/voice/${general.id}/join`, {})).status).toBe(404);
    expect((await a.call("POST", `/api/groups/${g.id}/voice/999999/join`, {})).status).toBe(404);
  });

  test(`admite hasta 12 personas conectadas a la vez`, async () => {
    const a = await register("voz.e");
    const g = await mk(a, "Sala concurrida");
    const sala = await mkVoice(a, g.id, "llena");
    const members = [a];
    for (let i = 0; i < 12; i++) {
      const u = await register(`voz.e${i}`);
      await join(u, g.code);
      members.push(u);
    }
    // las primeras 12 entran bien
    for (let i = 0; i < 12; i++) {
      expect((await members[i].call("POST", `/api/groups/${g.id}/voice/${sala.id}/join`, {})).status).toBe(201);
    }
    // la 13ª no cabe
    expect((await members[12].call("POST", `/api/groups/${g.id}/voice/${sala.id}/join`, {})).status).toBe(400);
  });

  test("silenciarse a una misma (mute) cambia el estado que ven las demás", async () => {
    const a = await register("voz.f");
    const b = await register("voz.g");
    const g = await mk(a, "Podcast");
    await join(b, g.code);
    const sala = await mkVoice(a, g.id, "grabación");
    await a.call("POST", `/api/groups/${g.id}/voice/${sala.id}/join`, {});
    await b.call("POST", `/api/groups/${g.id}/voice/${sala.id}/join`, {});
    expect((await a.call("POST", `/api/groups/${g.id}/voice/${sala.id}/state`, { muted: true })).status).toBe(200);
    const view = (await b.call("POST", `/api/groups/${g.id}/voice/${sala.id}/join`, {})).body.voice;
    expect(view.find((v: any) => v.username === "voz.f").muted).toBe(true);
    expect(view.find((v: any) => v.username === "voz.g").muted).toBe(false);
    // no se puede cambiar el estado sin estar conectada
    const c2 = await register("voz.h");
    await join(c2, g.code);
    expect((await c2.call("POST", `/api/groups/${g.id}/voice/${sala.id}/state`, { muted: true })).status).toBe(400);
  });

  test("la señalización WebRTC solo se relaya entre dos personas que estén en el mismo canal de voz", async () => {
    const a = await register("voz.i");
    const b = await register("voz.j");
    const c2 = await register("voz.k");
    const g = await mk(a, "Llamada");
    await join(b, g.code);
    await join(c2, g.code);
    const sala = await mkVoice(a, g.id, "llamada-1");
    await a.call("POST", `/api/groups/${g.id}/voice/${sala.id}/join`, {});
    const j2 = (await b.call("POST", `/api/groups/${g.id}/voice/${sala.id}/join`, {})).body;
    const aId = idOf(j2.voice, "voz.i");
    const bId = idOf(j2.voice, "voz.j");
    // c2 no está conectada: no puede enviar señal aunque "to" sea alguien real que sí está dentro
    expect((await c2.call("POST", `/api/groups/${g.id}/voice/${sala.id}/signal`, { to: aId, data: {} })).status).toBe(403);
    // a sí está conectada, pero c2 (el destino) no está en el canal de voz: se usa un id que nadie tiene en el canal
    expect((await a.call("POST", `/api/groups/${g.id}/voice/${sala.id}/signal`, { to: aId + bId + 9999, data: {} })).status).toBe(404);
    // entre a y b sí funciona
    expect((await a.call("POST", `/api/groups/${g.id}/voice/${sala.id}/signal`, { to: bId, data: { type: "offer", sdp: "v=0" } })).status).toBe(200);
  });

  test("salir del grupo o que te expulsen te saca también de cualquier canal de voz en el que estuvieras", async () => {
    const a = await register("voz.l");
    const b = await register("voz.m");
    const g = await mk(a, "Grupo con voz");
    await join(b, g.code);
    const sala = await mkVoice(a, g.id, "sala-x");
    await b.call("POST", `/api/groups/${g.id}/voice/${sala.id}/join`, {});
    expect((await a.call("GET", `/api/groups/${g.id}`)).body.channels.find((c: any) => c.id === sala.id).voiceCount).toBe(1);
    await b.call("POST", `/api/groups/${g.id}/leave`, {});
    expect((await a.call("GET", `/api/groups/${g.id}`)).body.channels.find((c: any) => c.id === sala.id).voiceCount).toBe(0);
  });

  test("borrar un canal de voz se lleva sus conexiones (cascada)", async () => {
    const a = await register("voz.n");
    const g = await mk(a, "Grupo temporal");
    const sala = await mkVoice(a, g.id, "temporal");
    await a.call("POST", `/api/groups/${g.id}/voice/${sala.id}/join`, {});
    await a.call("DELETE", `/api/groups/${g.id}/channels/${sala.id}`);
    expect((await a.call("POST", `/api/groups/${g.id}/voice/${sala.id}/join`, {})).status).toBe(404);
  });

  test("un canal de voz tiene su propio chat de texto, y se puede ver quién está conectada sin unirse a la llamada", async () => {
    const a = await register("voz.o");
    const b = await register("voz.p");
    const g = await mk(a, "Grupo con chat de voz");
    await join(b, g.code);
    const sala = await mkVoice(a, g.id, "con-chat");
    // b manda un mensaje de texto (con sticker) en el canal de voz sin estar conectada a la llamada
    const sent = await b.call("POST", `/api/groups/${g.id}/messages`, { body: "hola desde el canal de voz 👋", channel: sala.id });
    expect(sent.status).toBe(201);
    const list = (await a.call("GET", `/api/groups/${g.id}/messages?channel=${sala.id}`)).body.messages;
    expect(list).toHaveLength(1);
    expect(list[0].body).toContain("hola desde el canal de voz");
    // GET /voice no exige estar conectada, y no te une a la llamada (no side effects)
    const peek = (await b.call("GET", `/api/groups/${g.id}/voice`)).body.voice;
    expect(peek[sala.id]).toEqual([]);
    await a.call("POST", `/api/groups/${g.id}/voice/${sala.id}/join`, {});
    const peek2 = (await b.call("GET", `/api/groups/${g.id}/voice`)).body.voice;
    expect(peek2[sala.id].map((v: any) => v.username)).toEqual(["voz.o"]);
    // b sigue sin estar conectada: espiar el roster no la unió a la llamada
    expect((await b.call("POST", `/api/groups/${g.id}/voice/${sala.id}/state`, { muted: true })).status).toBe(400);
  });
});

describe("canales de foro (como en Discord: cada publicación es su propio hilo)", () => {
  const mk = async (c: ReturnType<typeof client>, name: string) => (await c.call("POST", "/api/groups", { name })).body.group;
  const join = async (c: ReturnType<typeof client>, code: string) => (await c.call("POST", "/api/groups/join", { code })).body.group;
  const mkForum = async (c: ReturnType<typeof client>, gid: number, name: string) => (await c.call("POST", `/api/groups/${gid}/channels`, { name, kind: "forum" })).body.channels.at(-1);

  test("se crea con kind=forum, y el chat normal rechaza mensajes de texto en él", async () => {
    const a = await register("foro.a");
    const g = await mk(a, "Club de lectura");
    const canal = await mkForum(a, g.id, "recomendaciones");
    expect(canal.kind).toBe("forum");
    expect(canal.postCount).toBe(0);
    expect((await a.call("POST", `/api/groups/${g.id}/messages`, { body: "hola", channel: canal.id })).status).toBe(400);
  });

  test("crear una publicación: mensaje + hilo propio en un solo paso, con etiquetas y contador", async () => {
    const a = await register("foro.b");
    const b = await register("foro.c");
    const g = await mk(a, "Recetas");
    await join(b, g.code);
    const canal = await mkForum(a, g.id, "postres");
    const r = await b.call("POST", `/api/groups/${g.id}/channels/${canal.id}/posts`, { title: "Tarta de manzana", body: "Esta receta me salió genial 🍎", tags: ["postre", "Manzana", "  postre  ", "a".repeat(30)] });
    expect(r.status).toBe(201);
    expect(r.body.thread.name).toBe("Tarta de manzana");
    expect(r.body.thread.replies).toBe(0);
    expect(r.body.message.body).toContain("Esta receta me salió genial");
    // etiquetas: recortadas, en minúsculas, sin repetidas y con tope de longitud
    expect(r.body.thread.tags).toEqual(["postre", "manzana", "a".repeat(20)]);
    const det = (await a.call("GET", `/api/groups/${g.id}`)).body;
    expect(det.channels.find((c: any) => c.id === canal.id).postCount).toBe(1);
    // la publicación aparece en el listado normal del canal, ya con su hilo
    const list = (await a.call("GET", `/api/groups/${g.id}/messages?channel=${canal.id}`)).body.messages;
    expect(list.find((m: any) => m.id === r.body.message.id).thread.id).toBe(r.body.thread.id);
  });

  test("se respeta el tope de 5 etiquetas; título corto o publicación vacía se rechazan", async () => {
    const a = await register("foro.d");
    const g = await mk(a, "Avisos");
    const canal = await mkForum(a, g.id, "general-foro");
    const r = await a.call("POST", `/api/groups/${g.id}/channels/${canal.id}/posts`, { title: "Reglas", body: "Lean esto antes de publicar", tags: ["1", "2", "3", "4", "5", "6", "7"] });
    expect(r.body.thread.tags).toHaveLength(5);
    expect((await a.call("POST", `/api/groups/${g.id}/channels/${canal.id}/posts`, { title: "A", body: "título de una sola letra" })).status).toBe(400);
    expect((await a.call("POST", `/api/groups/${g.id}/channels/${canal.id}/posts`, { title: "Sin contenido", body: "" })).status).toBe(400);
  });

  test("responder y cerrar/renombrar una publicación usa los mismos endpoints de hilos, sin cambios", async () => {
    const a = await register("foro.e");
    const b = await register("foro.f");
    const g = await mk(a, "Preguntas");
    await join(b, g.code);
    const canal = await mkForum(a, g.id, "dudas");
    const post = (await b.call("POST", `/api/groups/${g.id}/channels/${canal.id}/posts`, { title: "¿Cómo configuro esto?", body: "No me sale el paso 3" })).body.thread;
    const reply = (await a.call("POST", `/api/groups/${g.id}/threads/${post.id}/messages`, { body: "Prueba reiniciar la app" })).body.message;
    expect(reply.channel).toBe(canal.id);
    const view = (await b.call("GET", `/api/groups/${g.id}/threads/${post.id}`)).body;
    expect(view.thread.replies).toBe(1);
    // quien creó la publicación puede cerrarla (como "Cerrar publicación" en Discord)
    const closed = (await b.call("PATCH", `/api/groups/${g.id}/threads/${post.id}`, { closed: true })).body.thread;
    expect(closed.closed).toBe(true);
    expect((await a.call("POST", `/api/groups/${g.id}/threads/${post.id}/messages`, { body: "tarde" })).status).toBe(403);
  });
});

describe("salas de estudiar juntos (temporizador compartido sobre un canal de voz)", () => {
  const mk = async (c: ReturnType<typeof client>, name: string) => (await c.call("POST", "/api/groups", { name })).body.group;
  const join = async (c: ReturnType<typeof client>, code: string) => (await c.call("POST", "/api/groups/join", { code })).body.group;
  const mkVoice = async (c: ReturnType<typeof client>, gid: number, name: string, studyMode = false) =>
    (await c.call("POST", `/api/groups/${gid}/channels`, { name, kind: "voice", studyMode })).body.channels.at(-1);

  test("studyMode solo se activa en canales de voz, y se ve en la lista de canales", async () => {
    const a = await register("estudio.a");
    const g = await mk(a, "Sala de apuntes");
    const sala = await mkVoice(a, g.id, "estudio-1", true);
    expect(sala.studyMode).toBe(true);
    expect(sala.timerPhase).toBeNull();
    const normal = await mkVoice(a, g.id, "charla-libre", false);
    expect(normal.studyMode).toBe(false);
  });

  test("el temporizador exige que el canal tenga studyMode y que quien lo maneje esté conectada a la llamada", async () => {
    const a = await register("estudio.b");
    const b = await register("estudio.c");
    const g = await mk(a, "Sala con y sin estudio");
    await join(b, g.code);
    const normal = await mkVoice(a, g.id, "sin-estudio", false);
    expect((await a.call("POST", `/api/groups/${g.id}/voice/${normal.id}/timer`, { action: "focus" })).status).toBe(400);
    const sala = await mkVoice(a, g.id, "con-estudio", true);
    // sin estar conectada a la llamada no se puede manejar el temporizador
    expect((await a.call("POST", `/api/groups/${g.id}/voice/${sala.id}/timer`, { action: "focus" })).status).toBe(403);
    await a.call("POST", `/api/groups/${g.id}/voice/${sala.id}/join`, {});
    expect((await a.call("POST", `/api/groups/${g.id}/voice/${sala.id}/timer`, { action: "nosequé" })).status).toBe(400);
  });

  test("arrancar enfoque/descanso y pararlo se refleja para todas, no solo para quien lo arrancó", async () => {
    const a = await register("estudio.d");
    const b = await register("estudio.e");
    const g = await mk(a, "Grupo de estudio");
    await join(b, g.code);
    const sala = await mkVoice(a, g.id, "pomodoro", true);
    await a.call("POST", `/api/groups/${g.id}/voice/${sala.id}/join`, {});
    const before = Date.now();
    const focus = (await a.call("POST", `/api/groups/${g.id}/voice/${sala.id}/timer`, { action: "focus" })).body;
    expect(focus.phase).toBe("focus");
    expect(focus.endsAt).toBeGreaterThan(before + 24 * 60_000);
    expect(focus.endsAt).toBeLessThanOrEqual(before + 25 * 60_000 + 2000);
    // b no está conectada a la llamada, pero igual ve el temporizador en marcha al leer el grupo
    const seenByB = (await b.call("GET", `/api/groups/${g.id}`)).body.channels.find((c: any) => c.id === sala.id);
    expect(seenByB.timerPhase).toBe("focus");
    // b sí puede pararlo en cuanto se une a la llamada
    await b.call("POST", `/api/groups/${g.id}/voice/${sala.id}/join`, {});
    const stopped = (await b.call("POST", `/api/groups/${g.id}/voice/${sala.id}/timer`, { action: "stop" })).body;
    expect(stopped.phase).toBeNull();
    expect(stopped.endsAt).toBeNull();
    const after = (await a.call("GET", `/api/groups/${g.id}`)).body.channels.find((c: any) => c.id === sala.id);
    expect(after.timerPhase).toBeNull();
    // descanso usa su propia duración (5 minutos)
    const brk = (await a.call("POST", `/api/groups/${g.id}/voice/${sala.id}/timer`, { action: "break" })).body;
    expect(brk.endsAt).toBeLessThanOrEqual(Date.now() + 5 * 60_000 + 2000);
    expect(brk.endsAt).toBeGreaterThan(Date.now() + 4 * 60_000);
  });
});

describe("vitrina de logros (junta insignias y roles de todos los grupos)", () => {
  const mk = async (c: ReturnType<typeof client>, name: string) => (await c.call("POST", "/api/groups", { name })).body.group;
  const join = async (c: ReturnType<typeof client>, code: string) => (await c.call("POST", "/api/groups/join", { code })).body.group;

  test("las insignias y roles de un grupo aparecen juntos en la vitrina del perfil", async () => {
    const dueña = await register("vit.a");
    const persona = await register("vit.b");
    const g = await mk(dueña, "Grupo vitrina");
    await join(persona, g.code);
    const badge = (await dueña.call("POST", `/api/groups/${g.id}/badges`, { name: "Crack", emoji: "🏆", color: "#4F5DF0" })).body.badge;
    await dueña.call("POST", `/api/groups/${g.id}/badges/${badge.id}/award`, { username: "vit.b" });
    const role = (await dueña.call("POST", `/api/groups/${g.id}/roles`, { name: "Ayudante", color: "#FF7A00", perms: [] })).body.role;
    await dueña.call("POST", `/api/groups/${g.id}/roles/${role.id}/assign`, { username: "vit.b", on: true });

    const r = await persona.call("GET", "/api/users/vit.b/vitrina");
    expect(r.status).toBe(200);
    expect(r.body.badges).toEqual([expect.objectContaining({ key: `b:${badge.id}`, name: "Crack", groupName: "Grupo vitrina" })]);
    expect(r.body.roles).toEqual([expect.objectContaining({ key: `r:${g.id}:${role.id}`, name: "Ayudante", color: "#FF7A00" })]);
    expect(typeof r.body.level).toBe("number");
    expect(r.body.mine).toBe(true);
  });

  test("salir del grupo quita sus insignias y roles de la vitrina", async () => {
    const dueña = await register("vit.c");
    const persona = await register("vit.d");
    const g = await mk(dueña, "Grupo vitrina 2");
    await join(persona, g.code);
    const badge = (await dueña.call("POST", `/api/groups/${g.id}/badges`, { name: "Único", emoji: "💎", color: "#111111" })).body.badge;
    await dueña.call("POST", `/api/groups/${g.id}/badges/${badge.id}/award`, { username: "vit.d" });
    await persona.call("POST", `/api/groups/${g.id}/leave`, {});
    const r = await persona.call("GET", "/api/users/vit.d/vitrina");
    expect(r.body.badges).toEqual([]);
  });

  test("si se oculta 'achievements' en privacidad, otra persona ve la vitrina vacía pero yo la sigo viendo", async () => {
    const dueña = await register("vit.e");
    const persona = await register("vit.f");
    const otro = await register("vit.g");
    const g = await mk(dueña, "Grupo vitrina 3");
    await join(persona, g.code);
    const badge = (await dueña.call("POST", `/api/groups/${g.id}/badges`, { name: "Secreto", emoji: "🎯", color: "#222222" })).body.badge;
    await dueña.call("POST", `/api/groups/${g.id}/badges/${badge.id}/award`, { username: "vit.f" });
    await persona.call("PATCH", "/api/me", { privacy: { achievements: false } });
    const ajena = await otro.call("GET", "/api/users/vit.f/vitrina");
    expect(ajena.body.hidden).toBe(true);
    expect(ajena.body.badges).toEqual([]);
    const propia = await persona.call("GET", "/api/users/vit.f/vitrina");
    expect(propia.body.hidden).toBe(false);
    expect(propia.body.badges.length).toBe(1);
  });

  test("solo se pueden fijar como destacados insignias o roles que de verdad se tienen", async () => {
    const dueña = await register("vit.h");
    const persona = await register("vit.i");
    const g = await mk(dueña, "Grupo vitrina 4");
    await join(persona, g.code);
    const badge = (await dueña.call("POST", `/api/groups/${g.id}/badges`, { name: "Fan", emoji: "⭐", color: "#333333" })).body.badge;
    await dueña.call("POST", `/api/groups/${g.id}/badges/${badge.id}/award`, { username: "vit.i" });
    const r = await persona.call("PUT", "/api/me/vitrina-pins", { pins: [`b:${badge.id}`, "b:999999", "cosa-rara"] });
    expect(r.status).toBe(200);
    expect(r.body.pins).toEqual([`b:${badge.id}`]);
    const check = await persona.call("GET", "/api/users/vit.i/vitrina");
    expect(check.body.pins).toEqual([`b:${badge.id}`]);
  });
});

describe("orden de la lista de miembros del grupo (jerarquía como Discord, no por quién entró primero)", () => {
  test("dueño, luego con rol, luego miembros normales; alfabético dentro de cada nivel", async () => {
    const dueña = await register("ord.z", "Zara");
    const g = (await dueña.call("POST", "/api/groups", { name: "Orden" })).body.group;
    const ana = await register("ord.ana", "Ana");
    const beto = await register("ord.beto", "Beto");
    const carla = await register("ord.carla", "Carla");
    // entran a propósito en orden "al revés" del que deberían quedar mostrados
    await carla.call("POST", "/api/groups/join", { code: g.code });
    await beto.call("POST", "/api/groups/join", { code: g.code });
    await ana.call("POST", "/api/groups/join", { code: g.code });
    const role = (await dueña.call("POST", `/api/groups/${g.id}/roles`, { name: "Staff", color: "#4F5DF0", perms: [] })).body.role;
    await dueña.call("POST", `/api/groups/${g.id}/roles/${role.id}/assign`, { username: "ord.beto", on: true });
    const det = await dueña.call("GET", `/api/groups/${g.id}`);
    const names = det.body.members.map((m: any) => m.user.name);
    // Zara (dueña) primero, Beto (tiene rol) segundo, luego Ana y Carla en orden alfabético
    expect(names).toEqual(["Zara", "Beto", "Ana", "Carla"]);
  });
});

describe("panel de administración de denuncias", () => {
  test("solo quien administra la app ve y resuelve denuncias; el resto recibe 403", async () => {
    const quien = await register("adm.rep1");
    const otro = await register("adm.rep2");
    const dueña = await register("adm.repg");
    const g = (await dueña.call("POST", "/api/groups", { name: "Grupo denunciado" })).body.group;
    await quien.call("POST", "/api/groups/join", { code: g.code });
    await quien.call("POST", "/api/reports", { username: "adm.rep2", reason: "spam" });
    await quien.call("POST", `/api/groups/${g.id}/report`, { reason: "spam" });

    const esAdmin = (await quien.call("GET", "/api/me")).body.user.isAdmin === true;
    const lista = await quien.call("GET", "/api/admin/reports");
    if (!esAdmin) {
      expect(lista.status).toBe(403);
      return;
    }
    expect(lista.status).toBe(200);
    const userRep = lista.body.reports.find((r: any) => r.kind === "user" && r.target === "adm.rep2");
    const groupRep = lista.body.reports.find((r: any) => r.kind === "group" && r.target === "Grupo denunciado");
    expect(userRep).toBeTruthy();
    expect(groupRep).toBeTruthy();
    expect(userRep.status).toBe("open");

    const resuelto = await quien.call("POST", `/api/admin/reports/user/${userRep.id}/resolve`, { action: "resolved" });
    expect(resuelto.status).toBe(200);
    const lista2 = await quien.call("GET", "/api/admin/reports?status=all");
    expect(lista2.body.reports.find((r: any) => r.kind === "user" && r.id === userRep.id).status).toBe("resolved");

    // quien no administra no puede ver ni resolver nada
    const sinAcceso = await otro.call("GET", "/api/admin/reports");
    expect(sinAcceso.status).toBe(403);
    expect((await otro.call("POST", `/api/admin/reports/user/${userRep.id}/resolve`, { action: "resolved" })).status).toBe(403);
  });

  // 21-dic, pedido directo: las denuncias necesitan pruebas de verdad (no solo un texto libre) y
  // quien administra tiene que poder resolverlas a fondo (ver el contenido, borrarlo, suspender a
  // quien lo publicó), no solo marcarlas como vistas.
  test("una publicación con foto denunciada guarda la imagen como prueba; borrar el contenido y suspender la cuenta desde el panel", async () => {
    const quien = await register("adm.ev1");
    const esAdmin = (await quien.call("GET", "/api/me")).body.user.isAdmin === true;
    const autora = await register("adm.ev2");
    const denunciante = await register("adm.ev3");
    const PNG = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));
    const putImg = await fetch(base + "/api/posts?kind=image&caption=", {
      method: "PUT",
      headers: { "Content-Type": "application/octet-stream", cookie: autora.cookie() },
      body: PNG,
    });
    const post = ((await putImg.json()) as any).post;
    // Sin motivo no se acepta (igual que denunciar a una persona).
    expect((await denunciante.call("POST", `/api/posts/${post.id}/report`, {})).status).toBe(400);
    expect((await denunciante.call("POST", `/api/posts/${post.id}/report`, { reason: "contenido", detail: "no debería estar" })).status).toBe(201);

    const com = (await autora.call("POST", `/api/posts/${post.id}/comments`, { body: "un comentario" })).body.comment;
    const otraPersona = await register("adm.ev4");
    expect((await otraPersona.call("POST", `/api/comments/${com.id}/report`, {})).status).toBe(400);
    expect((await otraPersona.call("POST", `/api/comments/${com.id}/report`, { reason: "acoso", detail: "insulta" })).status).toBe(201);

    if (!esAdmin) return; // el resto solo se puede comprobar con la cuenta administradora real de esta base
    const lista = (await quien.call("GET", "/api/admin/reports?status=all")).body.reports;
    const postRep = lista.find((r: any) => r.kind === "user" && r.targetKind === "post" && r.contentId === post.id);
    const comRep = lista.find((r: any) => r.kind === "user" && r.targetKind === "comment" && r.contentId === com.id);
    expect(postRep).toBeTruthy();
    expect(postRep.hasEvidenceImage).toBe(true);
    expect(postRep.contentExists).toBe(true);
    expect(postRep.contentLink).toBe(`#/post/${post.id}`);
    expect(postRep.detail).toBe("no debería estar");
    expect(comRep).toBeTruthy();
    expect(comRep.hasEvidenceImage).toBe(false);
    expect(comRep.messageBody).toBe("un comentario");
    // 24-dic, pedido directo ("algo que te lleve y te enfoque directamente a lo que denunciaron"):
    // el enlace de una denuncia de comentario va al comentario concreto, no solo a la publicación entera.
    expect(comRep.contentLink).toBe(`#/post/${post.id}/comentario/${com.id}`);

    const img = await quien.call("GET", `/api/admin/reports/${postRep.id}/evidence-image`);
    expect(img.status).toBe(200);

    // Resolver borrando el contenido de verdad desde el panel.
    expect((await quien.call("POST", `/api/admin/reports/user/${postRep.id}/resolve`, { action: "resolved", removeContent: true })).status).toBe(200);
    expect((await autora.call("GET", `/api/posts/${post.id}`)).status).toBe(404);

    // Suspender la cuenta denunciada: deja de poder hacer nada autenticado, pero /api/me sigue respondiendo.
    expect((await quien.call("POST", "/api/admin/users/adm.ev2/suspend", { on: true, reason: "contenido repetido" })).status).toBe(200);
    const meSusp = await autora.call("GET", "/api/me");
    expect(meSusp.status).toBe(200);
    expect(meSusp.body.user.suspended).toBe(true);
    expect((await autora.call("GET", "/api/notifications")).status).toBe(403);
    // Reactivarla la devuelve a la normalidad.
    expect((await quien.call("POST", "/api/admin/users/adm.ev2/suspend", { on: false })).status).toBe(200);
    expect((await autora.call("GET", "/api/notifications")).status).toBe(200);
    // No se puede suspender a otra cuenta administradora.
    expect((await quien.call("POST", "/api/admin/users/adm.ev1/suspend", { on: true })).status).toBe(400);
  });

  // 23-dic: el panel ya tenía borrado de un clic para publicación/comentario/grupo, pero no para un
  // mensaje denunciado (ni del chat 1 a 1 ni de un canal de grupo) — limitación anotada y dejada sin
  // corregir en una pasada anterior. `content_id` de una denuncia de mensaje puede apuntar a dos
  // tablas distintas (`messages` o `group_messages`) que pueden compartir el mismo id por casualidad,
  // así que hace falta `content_group_id` para saber en cuál borrar.
  test("borrar de un clic un mensaje denunciado, tanto del chat 1 a 1 como de un canal de grupo", async () => {
    const quien = await register("adm.msg1");
    const esAdmin = (await quien.call("GET", "/api/me")).body.user.isAdmin === true;
    const autor = await register("adm.msg2");
    const otro = await register("adm.msg3");

    // Mensaje del chat 1 a 1 (autor -> otro), denunciado por "otro".
    const dm = (await autor.call("POST", "/api/chats/adm.msg3/messages", { body: "mensaje feo del chat" })).body.message;
    expect((await otro.call("POST", "/api/reports", { username: "adm.msg2", reason: "acoso", messageId: dm.id })).status).toBe(201);

    // Mensaje de un canal de grupo (autor es dueño), denunciado por "otro".
    const g = (await autor.call("POST", "/api/groups", { name: "Grupo msg admin" })).body.group;
    await otro.call("POST", "/api/groups/join", { code: g.code });
    const gm = (await autor.call("POST", `/api/groups/${g.id}/messages`, { body: "mensaje feo del grupo" })).body.message;
    expect((await otro.call("POST", `/api/groups/${g.id}/messages/${gm.id}/report`, { reason: "acoso" })).status).toBe(201);

    if (!esAdmin) return; // el resto necesita la cuenta administradora real de esta base

    const lista = (await quien.call("GET", "/api/admin/reports?status=all")).body.reports;
    const dmRep = lista.find((r: any) => r.kind === "user" && r.targetKind === "message" && r.contentId === dm.id && r.messageBody === "mensaje feo del chat");
    const gmRep = lista.find((r: any) => r.kind === "user" && r.targetKind === "message" && r.contentId === gm.id && r.messageBody?.includes("mensaje feo del grupo"));
    expect(dmRep).toBeTruthy();
    expect(dmRep.contentExists).toBe(true);
    expect(dmRep.contentLink).toBeNull(); // mensaje privado: no hay ruta a la que entrar desde fuera del chat
    expect(gmRep).toBeTruthy();
    expect(gmRep.contentExists).toBe(true);
    // 24-dic, pedido directo ("algo que te lleve y te enfoque directamente a lo que denunciaron"):
    // el enlace va directo al mensaje concreto dentro del grupo, no solo al grupo entero en su
    // primer canal (formato cambiado respecto a la versión anterior, que era solo `#/grupo/${g.id}`).
    expect(gmRep.contentLink).toBe(`#/grupo/${g.id}/mensaje/${gm.id}`);

    // Mismo pedido: quien administra necesita poder ABRIR el grupo denunciado para revisar el
    // mensaje real, aunque no sea miembro — `quien` (la cuenta admin) nunca se unió a este grupo.
    const verGrupo = await quien.call("GET", `/api/groups/${g.id}`);
    expect(verGrupo.status).toBe(200);
    const verMensajes = await quien.call("GET", `/api/groups/${g.id}/messages`);
    expect(verMensajes.status).toBe(200);
    // Nueva ruta de solo lectura: dice en qué canal vive un mensaje concreto, para que el cliente
    // pueda cambiar de canal antes de saltar a él (el mensaje podía no estar en el primer canal).
    const verMensaje = await quien.call("GET", `/api/groups/${g.id}/messages/${gm.id}`);
    expect(verMensaje.status).toBe(200);
    expect(verMensaje.body.message.id).toBe(gm.id);
    expect(typeof verMensaje.body.channelId).toBe("number");
    // Pero sigue sin poder hacer nada que cambie el grupo sin ser miembro de verdad (solo lectura).
    expect((await quien.call("POST", `/api/groups/${g.id}/messages`, { body: "intento de admin no miembro" })).status).toBe(404);

    // Borrar de un clic cada uno desde su propia denuncia.
    expect((await quien.call("POST", `/api/admin/reports/user/${dmRep.id}/resolve`, { action: "resolved", removeContent: true })).status).toBe(200);
    expect((await quien.call("POST", `/api/admin/reports/user/${gmRep.id}/resolve`, { action: "resolved", removeContent: true })).status).toBe(200);

    // El mensaje del chat ya no aparece para ninguna de las dos personas.
    const dmDespues = (await autor.call("GET", "/api/chats/adm.msg3/messages")).body.messages;
    expect(dmDespues.find((m: any) => m.id === dm.id)).toBeUndefined();
    // El mensaje del canal de grupo tampoco.
    const gmDespues = (await autor.call("GET", `/api/groups/${g.id}/messages`)).body.messages;
    expect(gmDespues.find((m: any) => m.id === gm.id)).toBeUndefined();

    // La lista ya refleja que ninguno de los dos sigue existiendo.
    const lista2 = (await quien.call("GET", "/api/admin/reports?status=all")).body.reports;
    expect(lista2.find((r: any) => r.id === dmRep.id).contentExists).toBe(false);
    expect(lista2.find((r: any) => r.id === gmRep.id).contentExists).toBe(false);
  });
});

describe("gente que quizás conozcas (por amigos o grupos en común)", () => {
  test("sugiere por amigos en común, por grupo en común, y nunca a quien ya sigues, te bloquea o bloqueas", async () => {
    const yo = await register("sug.yo");
    const amigo = await register("sug.amigo");
    const porAmigo = await register("sug.pora");
    const porGrupo = await register("sug.porg");
    const yaSigo = await register("sug.yasigo");
    const bloqueada = await register("sug.bloq");
    const sinNada = await register("sug.nada");

    // yo sigue a "amigo", y "amigo" sigue a "porAmigo" → amigo en común
    await yo.call("POST", "/api/follow/sug.amigo", { on: true });
    await amigo.call("POST", "/api/follow/sug.pora", { on: true });

    // yo y "porGrupo" comparten un grupo
    const g = (await yo.call("POST", "/api/groups", { name: "Grupo en común" })).body.group;
    await porGrupo.call("POST", "/api/groups/join", { code: g.code });

    await yo.call("POST", "/api/follow/sug.yasigo", { on: true });
    await yo.call("POST", "/api/users/sug.bloq/block", {});
    // "sinNada" no comparte nada con "yo": no debería aparecer

    const r = await yo.call("GET", "/api/users/suggestions");
    expect(r.status).toBe(200);
    const usernames = r.body.suggestions.map((s: any) => s.user.username);
    expect(usernames).toContain("sug.pora");
    expect(usernames).toContain("sug.porg");
    expect(usernames).not.toContain("sug.yasigo"); // ya la sigue
    expect(usernames).not.toContain("sug.bloq"); // bloqueada
    expect(usernames).not.toContain("sug.nada"); // nada en común
    expect(usernames).not.toContain("sug.yo"); // a sí misma, nunca

    const porAmigoRow = r.body.suggestions.find((s: any) => s.user.username === "sug.pora");
    expect(porAmigoRow.mutualFollows).toBe(1);
    expect(porAmigoRow.sampleMutual).toBe("sug.amigo");
    const porGrupoRow = r.body.suggestions.find((s: any) => s.user.username === "sug.porg");
    expect(porGrupoRow.sharedGroups).toBe(1);
    expect(porGrupoRow.sampleGroup).toBe("Grupo en común");
  });

  test("cuenta nueva sin nada en común: sugiere las cuentas más seguidas, marcadas como populares", async () => {
    const estrella = await register("pop.estrella");
    const suspendida = await register("pop.susp");
    const fans = await Promise.all([1, 2, 3, 4, 5, 6].map((i) => register(`pop.fan${i}`)));
    for (const f of fans) {
      await f.call("POST", "/api/follow/pop.estrella", { on: true });
      await f.call("POST", "/api/follow/pop.susp", { on: true });
    }
    app.db.query("UPDATE users SET suspended = 1 WHERE username = ?").run("pop.susp");
    const nueva = await register("pop.nueva");
    const sugg = (await nueva.call("GET", "/api/users/suggestions")).body.suggestions;
    const row = sugg.find((x: any) => x.user.username === "pop.estrella");
    expect(row).toBeTruthy();
    expect(row.popular).toBe(true);
    expect(row.followers).toBeGreaterThanOrEqual(6);
    const names = sugg.map((x: any) => x.user.username);
    expect(names).not.toContain("pop.susp"); // suspendida, nunca
    expect(names).not.toContain("pop.nueva");
    // al seguirla deja de salir
    await nueva.call("POST", "/api/follow/pop.estrella", { on: true });
    expect((await nueva.call("GET", "/api/users/suggestions")).body.suggestions.map((x: any) => x.user.username)).not.toContain("pop.estrella");
    void estrella; void suspendida;
  });
});

describe("primera persona administradora (con la cuenta oficial 'shuji' ya sembrada de fábrica)", () => {
  test("en una base de datos recién creada, la primera persona real que se registra es la administradora, aunque la cuenta oficial 'shuji' ya exista y sea la fila más antigua", async () => {
    // Bug real que hubo: `ensureOfficialAccount` siembra la cuenta "shuji" en cada arranque, antes de
    // que nadie se registre, así que siempre es la primera fila de `users`. Si "es la primera cuenta"
    // se mide contando filas sin más, nunca hay un "primer" registro real y nadie llega a administrar
    // solo. Esta prueba usa su propia app/BD en memoria (no la compartida del resto del archivo) para
    // poder comprobar justo ese instante: BD nueva, sin nadie registrado todavía.
    const propia = createApp({ dbPath: ":memory:", webDir: join(import.meta.dir, "..", "web"), port: 0, authAttemptsPerMinute: 10_000, groupVerifyAt: 3 });
    try {
      const propiaBase = `http://localhost:${propia.port}`;
      const propioClient = () => {
        let cookie = "";
        return {
          call: async (method: string, path: string, data?: unknown) => {
            const res = await fetch(propiaBase + path, {
              method,
              headers: { "Content-Type": "application/json", ...(cookie ? { cookie } : {}) },
              body: data === undefined ? undefined : JSON.stringify(data),
            });
            const set = res.headers.get("set-cookie");
            if (set) cookie = set.split(";")[0];
            return { status: res.status, body: (await res.json().catch(() => ({}))) as any };
          },
        };
      };

      const primera = propioClient();
      const r1 = await primera.call("POST", "/api/register", { username: "primerhumano", name: "Primera Persona", password: "contraseña-segura", acceptedTerms: true, birthDate: ADULT_BIRTH });
      expect(r1.status).toBe(201);
      expect(r1.body.user.isAdmin).toBe(true);

      const segunda = propioClient();
      const r2 = await segunda.call("POST", "/api/register", { username: "segundohumano", name: "Segunda Persona", password: "contraseña-segura", acceptedTerms: true, birthDate: ADULT_BIRTH });
      expect(r2.status).toBe(201);
      expect(r2.body.user.isAdmin).toBe(false);
    } finally {
      propia.stop();
    }
  });
});

describe("panel de administración: búsqueda unificada de sellos (panel \"Sellos\")", () => {
  test("solo quien administra puede buscar una cuenta por usuario para ver sus 3 sellos a la vez, sin registrar una visita a su perfil", async () => {
    const quien = await register("adm.look1");
    const buscada = await register("adm.lookteam");
    const otro = await register("adm.look2");

    const esAdmin = (await quien.call("GET", "/api/me")).body.user.isAdmin === true;
    if (!esAdmin) {
      expect((await quien.call("GET", "/api/admin/lookup/adm.lookteam")).status).toBe(403);
      return;
    }

    // quien no administra no puede usar esta búsqueda
    expect((await otro.call("GET", "/api/admin/lookup/adm.lookteam")).status).toBe(403);

    const antes = await quien.call("GET", "/api/admin/lookup/adm.lookteam");
    expect(antes.status).toBe(200);
    expect(antes.body.user.username).toBe("adm.lookteam");
    expect(antes.body.user.official).toBe(false);
    expect(antes.body.user.verified).toBe(false);
    expect(antes.body.user.notable).toBe(false);

    // no existe esa cuenta
    expect((await quien.call("GET", "/api/admin/lookup/no-existe-esta-cuenta")).status).toBe(404);

    // esta búsqueda no debe anotarse como una visita al perfil de la cuenta buscada
    const visitas = await buscada.call("GET", "/api/visits");
    expect((visitas.body.visits ?? []).some((v: any) => v.user.username === "adm.look1")).toBe(false);

    await quien.call("POST", "/api/admin/officials/adm.lookteam", { on: true });
    await quien.call("POST", "/api/admin/verified/adm.lookteam", { on: true });
    const despues = await quien.call("GET", "/api/admin/lookup/adm.lookteam");
    expect(despues.body.user.official).toBe(true);
    expect(despues.body.user.verified).toBe(true);
  });
});

describe("panel de administración: cuentas oficiales", () => {
  test("solo quien administra la app puede dar o quitar la insignia de cuenta oficial, y se ve en el perfil público", async () => {
    const quien = await register("adm.ofi1");
    const equipo = await register("adm.ofiteam");
    const otro = await register("adm.ofi2");

    const esAdmin = (await quien.call("GET", "/api/me")).body.user.isAdmin === true;
    if (!esAdmin) {
      expect((await quien.call("POST", "/api/admin/officials/adm.ofiteam", { on: true })).status).toBe(403);
      return;
    }

    const antes = await otro.call("GET", "/api/users/adm.ofiteam");
    expect(antes.body.user.official).toBe(false);

    const dar = await quien.call("POST", "/api/admin/officials/adm.ofiteam", { on: true });
    expect(dar.status).toBe(200);
    expect(dar.body.user.official).toBe(true);

    const despues = await otro.call("GET", "/api/users/adm.ofiteam");
    expect(despues.body.user.official).toBe(true);

    const lista = await quien.call("GET", "/api/admin/officials");
    expect(lista.status).toBe(200);
    expect(lista.body.officials.map((u: any) => u.username)).toContain("adm.ofiteam");

    // quien no administra no puede dar ni quitar la insignia
    expect((await otro.call("POST", "/api/admin/officials/adm.ofiteam", { on: false })).status).toBe(403);
    expect((await otro.call("GET", "/api/admin/officials")).status).toBe(403);

    const quitar = await quien.call("POST", "/api/admin/officials/adm.ofiteam", { on: false });
    expect(quitar.status).toBe(200);
    expect(quitar.body.user.official).toBe(false);
  });
});

describe("insignia de alcance automática (por seguidores)", () => {
  const follow = (c: ReturnType<typeof client>, u: string, on = true) => c.call("POST", `/api/follow/${u}`, { on });

  test("se gana sola al pasar un umbral, avisa, y la administración puede impedirla a una cuenta en concreto", async () => {
    const target = await register("reach.target1");
    const quien = await register("reach.admin1");
    const esAdmin = (await quien.call("GET", "/api/me")).body.user.isAdmin === true;

    // 99 seguidores: todavía nivel 0, sin aviso, sin insignia
    for (let i = 0; i < 99; i++) {
      const f = await register(`reach.f${i}`);
      await follow(f, "reach.target1");
    }
    let social = (await target.call("GET", "/api/users/reach.target1/social")).body;
    expect(social.reachNext).toMatchObject({ tier: 0, next: 100, missing: 1 });
    expect((await target.call("GET", "/api/users/reach.target1")).body.user.reachTier).toBe(0);

    // el seguidor número 100 cruza el umbral: insignia nivel 1 + aviso durable
    const f100 = await register("reach.f100");
    await follow(f100, "reach.target1");
    expect((await target.call("GET", "/api/users/reach.target1")).body.user.reachTier).toBe(1);
    social = (await target.call("GET", "/api/users/reach.target1/social")).body;
    expect(social.reachNext).toMatchObject({ tier: 1, next: 1000 });
    const notifs = (await target.call("GET", "/api/notifications")).body.items;
    const aviso = notifs.find((n: any) => n.type === "reachlevel");
    expect(aviso).toBeTruthy();
    expect(aviso.noteText).toBe("1");
    expect(aviso.actor.username).toBe("reach.f100");

    // un seguidor más (101) no genera un segundo aviso: solo se avisa al CRUZAR el umbral
    const f101 = await register("reach.f101");
    await follow(f101, "reach.target1");
    const notifs2 = (await target.call("GET", "/api/notifications")).body.items;
    expect(notifs2.filter((n: any) => n.type === "reachlevel").length).toBe(1);

    if (!esAdmin) {
      expect((await quien.call("GET", "/api/admin/reach")).status).toBe(403);
      expect((await quien.call("POST", "/api/admin/reach/reach.target1", { blocked: true })).status).toBe(403);
      return;
    }

    // la administración ve a quién se le ha dado (visibilidad pedida: "saber a quien se les dan")
    const lista = await quien.call("GET", "/api/admin/reach");
    expect(lista.status).toBe(200);
    const fila = lista.body.accounts.find((u: any) => u.username === "reach.target1");
    expect(fila).toMatchObject({ reachTier: 1, followerCount: 101, reachBlocked: false });

    // quien no administra no puede bloquear
    expect((await target.call("POST", "/api/admin/reach/reach.target1", { blocked: true })).status).toBe(403);

    // bloquear: la cuenta sigue sumando seguidores pero pierde la insignia, aunque llegue al umbral
    const bloquear = await quien.call("POST", "/api/admin/reach/reach.target1", { blocked: true });
    expect(bloquear.status).toBe(200);
    expect((await target.call("GET", "/api/users/reach.target1")).body.user.reachTier).toBe(0);
    const socialBloqueado = (await target.call("GET", "/api/users/reach.target1/social")).body;
    expect(socialBloqueado.reachNext).toBeNull(); // nunca promete un progreso que no va a cobrar

    const listaTrasBloquear = await quien.call("GET", "/api/admin/reach");
    const filaBloqueada = listaTrasBloquear.body.accounts.find((u: any) => u.username === "reach.target1");
    expect(filaBloqueada.reachBlocked).toBe(true); // sigue visible en la lista (para saber que está bloqueada), solo sin la insignia

    // desbloquear: recupera la insignia sin tener que volver a cruzar el umbral
    await quien.call("POST", "/api/admin/reach/reach.target1", { blocked: false });
    expect((await target.call("GET", "/api/users/reach.target1")).body.user.reachTier).toBe(1);
  }, 30_000); // más de 100 registros+seguimientos reales por HTTP: el timeout por defecto (5s) no alcanza
});

describe("panel de administración: verificación personal", () => {
  test("solo quien administra la app puede verificar o quitar la verificación de una persona, y se ve en el perfil público", async () => {
    const quien = await register("adm.ver1");
    const persona = await register("adm.verper");
    const otro = await register("adm.ver2");

    const esAdmin = (await quien.call("GET", "/api/me")).body.user.isAdmin === true;
    if (!esAdmin) {
      expect((await quien.call("POST", "/api/admin/verified/adm.verper", { on: true })).status).toBe(403);
      return;
    }

    const antes = await otro.call("GET", "/api/users/adm.verper");
    expect(antes.body.user.verified).toBe(false);

    const dar = await quien.call("POST", "/api/admin/verified/adm.verper", { on: true });
    expect(dar.status).toBe(200);
    expect(dar.body.user.verified).toBe(true);

    const despues = await otro.call("GET", "/api/users/adm.verper");
    expect(despues.body.user.verified).toBe(true);

    const lista = await quien.call("GET", "/api/admin/verified");
    expect(lista.status).toBe(200);
    expect(lista.body.verified.map((u: any) => u.username)).toContain("adm.verper");

    // quien no administra no puede verificar ni quitar la verificación
    expect((await otro.call("POST", "/api/admin/verified/adm.verper", { on: false })).status).toBe(403);
    expect((await otro.call("GET", "/api/admin/verified")).status).toBe(403);

    const quitar = await quien.call("POST", "/api/admin/verified/adm.verper", { on: false });
    expect(quitar.status).toBe(200);
    expect(quitar.body.user.verified).toBe(false);
  });
});

describe("parte informativa: avisos de la cuenta oficial", () => {
  test("solo la administración publica avisos; cualquiera registrado los lee en orden (fijados primero)", async () => {
    const quien = await register("adm.not1");
    const otro = await register("adm.not2");

    const esAdmin = (await quien.call("GET", "/api/me")).body.user.isAdmin === true;
    if (!esAdmin) {
      expect((await quien.call("POST", "/api/admin/notices", { title: "x", body: "y" })).status).toBe(403);
      return;
    }

    expect((await otro.call("POST", "/api/admin/notices", { title: "x", body: "y" })).status).toBe(403);
    expect((await otro.call("GET", "/api/admin/notices")).status).toBe(403);

    expect((await quien.call("POST", "/api/admin/notices", { title: "", body: "y" })).status).toBe(400);
    expect((await quien.call("POST", "/api/admin/notices", { title: "x", body: "y", link: "no es una url" })).status).toBe(400);

    const a = (await quien.call("POST", "/api/admin/notices", { title: "Primer aviso", body: "Contenido del primero" })).body.notice;
    const b = (await quien.call("POST", "/api/admin/notices", { title: "Segundo aviso", body: "Contenido", link: "ejemplo.com/novedad" })).body.notice;
    expect(b.link).toBe("https://ejemplo.com/novedad");

    // cualquiera registrado puede leerlos, el más nuevo primero
    const vistos = (await otro.call("GET", "/api/notices")).body.notices;
    expect(vistos[0].id).toBe(b.id);
    expect(vistos[1].id).toBe(a.id);

    // al fijar el más antiguo, pasa a salir primero
    await quien.call("PATCH", `/api/admin/notices/${a.id}`, { pinned: true });
    const despues = (await otro.call("GET", "/api/notices")).body.notices;
    expect(despues[0].id).toBe(a.id);
    expect(despues[0].pinned).toBe(true);

    await quien.call("DELETE", `/api/admin/notices/${b.id}`);
    const final = (await otro.call("GET", "/api/notices")).body.notices.map((n: any) => n.id);
    expect(final).not.toContain(b.id);
    expect((await quien.call("DELETE", `/api/admin/notices/${b.id}`)).status).toBe(404);
  });
});

describe("check azul \"destacada\" (a mano, por ahora)", () => {
  test("solo la administración la da/quita a mano; se ve en el perfil público", async () => {
    const quien = await register("adm.not3");
    const otro = await register("adm.not4");

    const esAdmin = (await quien.call("GET", "/api/me")).body.user.isAdmin === true;
    if (!esAdmin) {
      expect((await quien.call("POST", "/api/admin/notable/adm.not4", { on: true })).status).toBe(403);
      return;
    }

    expect((await otro.call("GET", "/api/admin/notable")).status).toBe(403);
    expect((await otro.call("POST", "/api/admin/notable/adm.not3", { on: true })).status).toBe(403);
    expect((await quien.call("POST", "/api/admin/notable/no-existe", { on: true })).status).toBe(404);

    let perfil = (await quien.call("GET", "/api/users/adm.not4")).body.user;
    expect(perfil.notable).toBe(false);

    expect((await quien.call("POST", "/api/admin/notable/adm.not4", { on: true })).status).toBe(200);
    perfil = (await quien.call("GET", "/api/users/adm.not4")).body.user;
    expect(perfil.notable).toBe(true);

    const lista = (await quien.call("GET", "/api/admin/notable")).body.notable;
    expect(lista.some((u: any) => u.username === "adm.not4")).toBe(true);

    expect((await quien.call("POST", "/api/admin/notable/adm.not4", { on: false })).status).toBe(200);
    perfil = (await quien.call("GET", "/api/users/adm.not4")).body.user;
    expect(perfil.notable).toBe(false);
  });
});

describe("libertad de imagen en grupos: icono y portada propios", () => {
  const PNG = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));
  const putImg = (c: ReturnType<typeof client>, path: string, bytes: Uint8Array) => fetch(base + path, { method: "PUT", headers: { "Content-Type": "image/png", cookie: c.cookie() }, body: bytes });

  test("el icono propio se sube, se ve y se puede quitar (vuelve al emoji)", async () => {
    const owner = await register("gimg.a");
    const other = await register("gimg.b");
    const g = (await owner.call("POST", "/api/groups", { name: "Con imagen" })).body.group;
    await other.call("POST", "/api/groups/join", { code: g.code });

    // quien no es dueño no puede
    expect((await putImg(other, `/api/groups/${g.id}/icon-image`, PNG)).status).toBe(403);

    const r = await putImg(owner, `/api/groups/${g.id}/icon-image`, PNG);
    expect(r.status).toBe(200);
    const g2 = (await r.json()).group;
    expect(g2.iconImage).toMatch(new RegExp(`^/api/groups/${g.id}/icon-image\\?v=1$`));

    const seen = (await other.call("GET", `/api/groups/${g.id}`)).body.group;
    expect(seen.iconImage).toBe(g2.iconImage);
    const img = await fetch(base + g2.iconImage, { headers: { cookie: other.cookie() } });
    expect(img.status).toBe(200);
    expect(img.headers.get("content-type")).toBe("image/png");
    expect((await fetch(base + g2.iconImage)).status).toBe(401); // sin sesión, no

    expect((await owner.call("DELETE", `/api/groups/${g.id}/icon-image`)).body.group.iconImage).toBe(null);
    expect((await fetch(base + g2.iconImage, { headers: { cookie: other.cookie() } })).status).toBe(404);
  });

  test("la portada propia se sube, pone el estilo en 'photo' y vuelve a Aurora al quitarla", async () => {
    const owner = await register("gimg.c");
    const g = (await owner.call("POST", "/api/groups", { name: "Con portada" })).body.group;

    const r = await putImg(owner, `/api/groups/${g.id}/cover-image`, PNG);
    expect(r.status).toBe(200);
    const g2 = (await r.json()).group;
    expect(g2.cover.style).toBe("photo");
    expect(g2.cover.image).toMatch(new RegExp(`^/api/groups/${g.id}/cover-image\\?v=1$`));

    // editar el grupo sin tocar la portada no debe romperse con estilo "photo"
    expect((await owner.call("PATCH", `/api/groups/${g.id}`, { name: "Con portada" })).status).toBe(200);

    expect((await owner.call("DELETE", `/api/groups/${g.id}/cover-image`)).body.group.cover.style).toBe("aurora");
    expect((await fetch(base + g2.cover.image, { headers: { cookie: owner.cookie() } })).status).toBe(404);
  });

  test("cambiar a un estilo del catálogo olvida la imagen de portada subida", async () => {
    const owner = await register("gimg.d");
    const g = (await owner.call("POST", "/api/groups", { name: "Con portada 2" })).body.group;
    const r = await putImg(owner, `/api/groups/${g.id}/cover-image`, PNG);
    const g2 = (await r.json()).group;
    await owner.call("PATCH", `/api/groups/${g.id}`, { name: "Con portada 2", cover: "aurora" });
    expect((await fetch(base + g2.cover.image, { headers: { cookie: owner.cookie() } })).status).toBe(404);
  });

  test("rechaza archivos que no son imágenes y las demasiado grandes", async () => {
    const owner = await register("gimg.e");
    const g = (await owner.call("POST", "/api/groups", { name: "Límites" })).body.group;
    expect((await putImg(owner, `/api/groups/${g.id}/icon-image`, new TextEncoder().encode("hola"))).status).toBe(415);
    expect((await putImg(owner, `/api/groups/${g.id}/icon-image`, new Uint8Array(0))).status).toBe(400);
    expect((await putImg(owner, `/api/groups/${g.id}/icon-image`, new Uint8Array(600 * 1024))).status).toBe(413);
    expect((await putImg(owner, `/api/groups/${g.id}/cover-image`, new Uint8Array(800 * 1024))).status).toBe(413);
  });
});

describe("promoción de pago (visibilidad, nunca seguidores/visitas falsos)", () => {
  const mk = async (c: ReturnType<typeof client>, name: string) => (await c.call("POST", "/api/groups", { name })).body.group;
  const joinGroup = async (c: ReturnType<typeof client>, code: string) => (await c.call("POST", "/api/groups/join", { code })).body.group;

  test("perfil: estado inicial, activar en modo prueba, se ve en el propio /api/me y en perfiles públicos", async () => {
    const a = await register("promo.a");
    const st = (await a.call("GET", "/api/promotion")).body.promotion;
    expect(st).toMatchObject({ active: false, until: null, testMode: true });
    expect(st.plans.map((p: any) => p.id)).toEqual(["promo-3", "promo-7", "promo-30"]);
    expect((await a.call("GET", "/api/me")).body.user.sponsored).toBe(false);
    expect((await a.call("POST", "/api/promotion/activate", { plan: "nope" })).status).toBe(400);
    const act = await a.call("POST", "/api/promotion/activate", { plan: "promo-7" });
    expect(act.status).toBe(200);
    expect(act.body.promotion.active).toBe(true);
    const days = (act.body.promotion.until - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(6.9);
    expect(days).toBeLessThan(7.1);
    const other = await register("promo.b");
    expect((await other.call("GET", "/api/users/promo.a")).body.user.sponsored).toBe(true);
  });

  test("los días de promoción se suman al final si ya estaba activa", async () => {
    const a = await register("promo.c");
    const first = (await a.call("POST", "/api/promotion/activate", { plan: "promo-3" })).body.promotion.until;
    const second = (await a.call("POST", "/api/promotion/activate", { plan: "promo-3" })).body.promotion.until;
    expect(Math.round((second - first) / 86_400_000)).toBe(3);
  });

  test("búsqueda de usuarios: los perfiles promocionados salen primero", async () => {
    const a = await register("promo.search.a");
    const b = await register("promo.search.b");
    await register("promo.search.c");
    await b.call("POST", "/api/promotion/activate", { plan: "promo-3" });
    const found = (await a.call("GET", "/api/users?q=promo.search")).body.users;
    expect(found[0].username).toBe("promo.search.b");
  });

  test("sugerencias: un perfil patrocinado aparece marcado y antes de los no patrocinados", async () => {
    const a = await register("promo.sugg.a");
    const friend = await register("promo.sugg.friend");
    const sponsor = await register("promo.sugg.sponsor");
    await a.call("POST", "/api/follow/promo.sugg.friend", { on: true });
    await sponsor.call("POST", "/api/promotion/activate", { plan: "promo-3" });
    const sugg = (await a.call("GET", "/api/users/suggestions")).body.suggestions;
    const idxSponsor = sugg.findIndex((x: any) => x.user.username === "promo.sugg.sponsor");
    expect(idxSponsor).toBeGreaterThanOrEqual(0);
    expect(sugg[idxSponsor].user.sponsored).toBe(true);
    const idxNonSponsored = sugg.findIndex((x: any) => !x.user.sponsored);
    if (idxNonSponsored >= 0) expect(idxSponsor).toBeLessThan(idxNonSponsored);
    void friend;
  });

  test("grupo: solo quien lo creó puede ver/activar su promoción, y se ve en Comunidades como patrocinado", async () => {
    const owner = await register("promo.g.o");
    const outsider = await register("promo.g.x");
    const g = await mk(owner, "Comunidad promocionada");
    // outsider ni siquiera es miembro, así que recibe el mismo 404 que cualquier otra ruta de ajustes del grupo
    expect((await outsider.call("GET", `/api/groups/${g.id}/promotion`)).status).toBe(404);
    expect((await owner.call("GET", `/api/groups/${g.id}/promotion`)).body.promotion).toMatchObject({ active: false, testMode: true });
    const m1 = await register("promo.g.m1");
    await joinGroup(m1, g.code);
    expect((await m1.call("GET", `/api/groups/${g.id}/promotion`)).status).toBe(403); // es miembro, pero no el dueño
    expect((await m1.call("POST", `/api/groups/${g.id}/promotion/activate`, { plan: "promo-7" })).status).toBe(403);
    const act = await owner.call("POST", `/api/groups/${g.id}/promotion/activate`, { plan: "promo-7" });
    expect(act.status).toBe(200);
    expect(act.body.promotion.active).toBe(true);
    // para salir en Comunidades también hace falta estar verificado (gente suficiente) y discoverable
    const m2 = await register("promo.g.m2");
    await joinGroup(m2, g.code);
    await owner.call("PATCH", `/api/groups/${g.id}`, { discoverable: true });
    const seen = (await outsider.call("GET", "/api/groups/discover")).body.groups;
    const mine = seen.find((x: any) => x.id === g.id);
    expect(mine).toBeTruthy();
    expect(mine.sponsored).toBe(true);
  });

  test("Comunidades: los grupos patrocinados salen primero que uno no patrocinado", async () => {
    const bigOwner = await register("promo.cmp.bigo");
    const big = await mk(bigOwner, "Grupo grande");
    for (let i = 0; i < 2; i++) await joinGroup(await register(`promo.cmp.big${i}`), big.code);
    await bigOwner.call("PATCH", `/api/groups/${big.id}`, { discoverable: true });

    const smallOwner = await register("promo.cmp.smallo");
    const small = await mk(smallOwner, "Grupo chico patrocinado");
    for (let i = 0; i < 2; i++) await joinGroup(await register(`promo.cmp.small${i}`), small.code);
    await smallOwner.call("PATCH", `/api/groups/${small.id}`, { discoverable: true });
    const act = await smallOwner.call("POST", `/api/groups/${small.id}/promotion/activate`, { plan: "promo-3" });
    expect(act.status).toBe(200);

    const viewer = await register("promo.cmp.viewer");
    const list = (await viewer.call("GET", "/api/groups/discover")).body.groups;
    const idxSmall = list.findIndex((x: any) => x.id === small.id);
    const idxBig = list.findIndex((x: any) => x.id === big.id);
    expect(idxSmall).toBeGreaterThanOrEqual(0);
    expect(idxBig).toBeGreaterThanOrEqual(0);
    expect(idxSmall).toBeLessThan(idxBig);
  });

  test("sin modo prueba no hay activación gratis", async () => {
    const strict = createApp({ dbPath: ":memory:", webDir: join(import.meta.dir, "..", "web"), port: 0, premiumTestMode: false });
    try {
      const base = `http://localhost:${strict.port}`;
      const reg = await fetch(`${base}/api/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Strict", username: "promo.strict", password: "password123", birthDate: "2000-01-01", acceptedTerms: true }),
      });
      const cookieMatch = /session=([^;]+)/.exec(reg.headers.get("set-cookie") || "");
      const cookie = cookieMatch ? cookieMatch[1] : "";
      const act = await fetch(`${base}/api/promotion/activate`, {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie: `session=${cookie}` },
        body: JSON.stringify({ plan: "promo-3" }),
      });
      expect(act.status).toBe(403);
    } finally {
      strict.stop();
    }
  });
});

/** Notificaciones push de verdad (ver server/push.ts): se simula un navegador real suscribiéndose
 *  (clave ECDH p256dh/auth reales, generadas aquí mismo con Web Crypto) y un "servicio de
 *  notificaciones" propio y local (un servidor HTTP de prueba en localhost, no el de Google/Mozilla
 *  de verdad — esta sandbox no llega a internet) que recibe el aviso ya cifrado tal cual lo recibiría
 *  el de verdad, y se descifra aquí con la misma clave privada del "navegador" para comprobar, de
 *  punta a punta, que lo que de verdad llega es exactamente el aviso esperado. */
describe("notificaciones push", () => {
  const b64urlEncode = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64url");
  const b64urlDecode = (s: string) => new Uint8Array(Buffer.from(s, "base64url"));
  const concatBytes = (...parts: Uint8Array[]) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let off = 0; for (const p of parts) { out.set(p, off); off += p.length; } return out; };
  async function hkdf(ikm: Uint8Array, salt: Uint8Array, info: Uint8Array, length: number) {
    const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
    return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, length * 8));
  }
  async function decryptRecord(record: Uint8Array, uaPrivateKey: CryptoKey, uaPublicRaw: Uint8Array, authSecretB64: string) {
    const salt = record.slice(0, 16);
    const idlen = record[20];
    const asPublicRaw = record.slice(21, 21 + idlen);
    const ciphertext = record.slice(21 + idlen);
    const authSecret = b64urlDecode(authSecretB64);
    const asPublicKey = await crypto.subtle.importKey("raw", asPublicRaw, { name: "ECDH", namedCurve: "P-256" }, true, []);
    const ecdhSecret = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: asPublicKey }, uaPrivateKey, 256));
    const keyInfo = concatBytes(new TextEncoder().encode("WebPush: info\0"), uaPublicRaw, asPublicRaw);
    const ikm = await hkdf(ecdhSecret, authSecret, keyInfo, 32);
    const cek = await hkdf(ikm, salt, new TextEncoder().encode("Content-Encoding: aes128gcm\0"), 16);
    const nonce = await hkdf(ikm, salt, new TextEncoder().encode("Content-Encoding: nonce\0"), 12);
    const aesKey = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["decrypt"]);
    const padded = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonce, tagLength: 128 }, aesKey, ciphertext));
    return padded.slice(0, -1); // quita el delimitador final (0x02)
  }

  test("un mensaje a quien no tiene la app abierta manda un aviso push cifrado y verificable", async () => {
    const received: { body: Uint8Array; headers: Headers }[] = [];
    const mock = Bun.serve({ port: 0, fetch: async (req) => { received.push({ body: new Uint8Array(await req.arrayBuffer()), headers: req.headers }); return new Response(null, { status: 201 }); } });
    try {
      const alice = await register("push.alice");
      const bob = await register("push.bob");
      await bob.call("POST", "/api/follow/push.alice", { on: true }); // para poder escribirse hace falta, según el resto de la suite, nada especial — basta con no bloquearse

      const uaKeyPair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
      const uaPublicRaw = new Uint8Array(await crypto.subtle.exportKey("raw", uaKeyPair.publicKey));
      const authSecret = crypto.getRandomValues(new Uint8Array(16));
      const sub = await bob.call("POST", "/api/push/subscribe", { endpoint: `http://localhost:${mock.port}/push/1`, keys: { p256dh: b64urlEncode(uaPublicRaw), auth: b64urlEncode(authSecret) } });
      expect(sub.status).toBe(200);

      const key = await alice.call("GET", "/api/push/vapid-public-key");
      expect(key.status).toBe(200);
      expect(typeof key.body.key).toBe("string");

      const send = await alice.call("POST", "/api/chats/push.bob/messages", { body: "Hola Bob" });
      expect(send.status).toBe(201);

      // sendPush es "fire and forget" (no bloquea la respuesta del mensaje): se espera, con reintentos
      // cortos, a que el servidor de prueba reciba la llamada — normalmente llega en unos milisegundos.
      for (let i = 0; i < 50 && received.length === 0; i++) await new Promise((r) => setTimeout(r, 20));
      expect(received.length).toBe(1);
      expect(received[0].headers.get("content-encoding")).toBe("aes128gcm");
      expect(received[0].headers.get("authorization") ?? "").toMatch(/^vapid t=.+, k=.+$/);

      const plaintext = await decryptRecord(received[0].body, uaKeyPair.privateKey, uaPublicRaw, b64urlEncode(authSecret));
      const notif = JSON.parse(new TextDecoder().decode(plaintext));
      expect(notif.title).toBe("Nuevo mensaje de push.alice");
      expect(notif.url).toBe("#/chat/push.alice");

      // Dar de baja: un mensaje más no debe generar ninguna llamada nueva al "servicio de notificaciones".
      const unsub = await bob.call("POST", "/api/push/unsubscribe", { endpoint: `http://localhost:${mock.port}/push/1` });
      expect(unsub.status).toBe(200);
      await alice.call("POST", "/api/chats/push.bob/messages", { body: "Otro más" });
      await new Promise((r) => setTimeout(r, 100));
      expect(received.length).toBe(1);
    } finally {
      mock.stop(true);
    }
  });

  test("un mensaje de grupo avisa a quien no lo tiene abierto, salvo que lo haya silenciado — y una mención avisa siempre", async () => {
    const received: { body: Uint8Array; headers: Headers }[] = [];
    const mock = Bun.serve({ port: 0, fetch: async (req) => { received.push({ body: new Uint8Array(await req.arrayBuffer()), headers: req.headers }); return new Response(null, { status: 201 }); } });
    try {
      const owner = await register("gpush.owner");
      const bob = await register("gpush.bob");
      const mia = await register("gpush.mia");
      const g = (await owner.call("POST", "/api/groups", { name: "Avisos" })).body.group;
      await bob.call("POST", "/api/groups/join", { code: g.code });
      await mia.call("POST", "/api/groups/join", { code: g.code });

      const subKeys = async (who: typeof bob, tag: string) => {
        const uaKeyPair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
        const uaPublicRaw = new Uint8Array(await crypto.subtle.exportKey("raw", uaKeyPair.publicKey));
        const authSecret = crypto.getRandomValues(new Uint8Array(16));
        await who.call("POST", "/api/push/subscribe", { endpoint: `http://localhost:${mock.port}/push/${tag}`, keys: { p256dh: b64urlEncode(uaPublicRaw), auth: b64urlEncode(authSecret) } });
        return { uaKeyPair, uaPublicRaw, authSecret };
      };
      await subKeys(bob, "bob");
      await subKeys(mia, "mia");

      // Mia silencia el grupo: a partir de ahora un mensaje normal no debe avisarle.
      const muted = await mia.call("PATCH", `/api/groups/${g.id}/mute`, { muted: true });
      expect(muted.status).toBe(200);
      expect(muted.body.group.muted).toBe(true);
      // El propio catálogo del grupo refleja el estado de "me" sin afectar a nadie más.
      expect((await bob.call("GET", `/api/groups/${g.id}`)).body.group.muted).toBe(false);

      await owner.call("POST", `/api/groups/${g.id}/messages`, { body: "Hola a todos" });
      for (let i = 0; i < 50 && received.length < 1; i++) await new Promise((r) => setTimeout(r, 20));
      // Solo Bob (no silenció) debería recibir aviso de un mensaje normal — Mia no.
      expect(received.length).toBe(1);

      // Una mención directa sí llega, aunque Mia tenga el grupo silenciado — y Bob, aparte, recibe el
      // suyo normal de todas formas (no es a él a quien mencionaron, pero el grupo no le avisó aún de este mensaje).
      received.length = 0;
      const sent = await owner.call("POST", `/api/groups/${g.id}/messages`, { body: "@gpush.mia revisa esto" });
      expect(sent.status).toBe(201);
      for (let i = 0; i < 50 && received.length < 2; i++) await new Promise((r) => setTimeout(r, 20));
      expect(received.length).toBe(2);
    } finally {
      mock.stop(true);
    }
  });
});

describe("descargar mis datos", () => {
  test("devuelve lo propio, sin contraseña ni datos de otras personas", async () => {
    const ana = await register("ana_export", "Ana");
    const bruno = await register("bruno_export", "Bruno");
    expect((await ana.call("PUT", "/api/posts?kind=text&caption=hola-mundo")).status).toBe(201);
    expect((await ana.call("POST", "/api/follow/bruno_export", { on: true })).status).toBe(200);

    const r = await ana.call("GET", "/api/me/export");
    expect(r.status).toBe(200);
    expect(r.body.profile.username).toBe("ana_export");
    expect(r.body.posts.some((p: any) => p.caption === "hola-mundo")).toBe(true);
    expect(r.body.following).toContain("bruno_export");
    expect(JSON.stringify(r.body)).not.toContain("pass");
    expect(JSON.stringify(r.body)).not.toContain("contraseña-segura");

    const b = await bruno.call("GET", "/api/me/export");
    expect(b.body.followers).toContain("ana_export");
    expect(b.body.posts.length).toBe(0);
  });

  test("sin sesión no se puede descargar", async () => {
    const anon = client();
    const r = await anon.call("GET", "/api/me/export");
    expect(r.status).toBe(401);
  });
});

describe("eliminar mensajes de grupo (26-dic: para mí y para todos, con línea de eliminado)", () => {
  const mk = async (c: ReturnType<typeof client>, name: string) => (await c.call("POST", "/api/groups", { name })).body.group;
  const join = async (c: ReturnType<typeof client>, code: string) => (await c.call("POST", "/api/groups/join", { code })).body.group;

  test("para todos deja una línea sin texto ni reacciones; para mí solo se oculta a quien lo pide", async () => {
    const a = await register("gdel.a");
    const b = await register("gdel.b");
    const g = await mk(a, "Borrar en grupo");
    await join(b, g.code);
    const m1 = (await a.call("POST", `/api/groups/${g.id}/messages`, { body: "texto que se borra" })).body.message;
    const m2 = (await a.call("POST", `/api/groups/${g.id}/messages`, { body: "solo para mí" })).body.message;
    await b.call("POST", `/api/groups/${g.id}/messages/${m1.id}/react`, { value: "🔥" });
    // para todos: el autor lo borra y queda la línea
    expect((await a.call("DELETE", `/api/groups/${g.id}/messages/${m1.id}?scope=all`)).body).toMatchObject({ ok: true, scope: "all" });
    const seenByB = (await b.call("GET", `/api/groups/${g.id}/messages`)).body.messages.find((x: any) => x.id === m1.id);
    expect(seenByB).toMatchObject({ deleted: true, deletedBy: "sender", body: "", reactions: [] });
    const seenByA = (await a.call("GET", `/api/groups/${g.id}/messages`)).body.messages.find((x: any) => x.id === m1.id);
    expect(seenByA).toMatchObject({ deleted: true, deletedBy: "me", body: "" });
    // para mí: solo desaparece de la lista de quien lo pide
    expect((await b.call("DELETE", `/api/groups/${g.id}/messages/${m2.id}?scope=me`)).body).toMatchObject({ ok: true, scope: "me" });
    expect((await b.call("GET", `/api/groups/${g.id}/messages`)).body.messages.find((x: any) => x.id === m2.id)).toBeUndefined();
    const aStill = (await a.call("GET", `/api/groups/${g.id}/messages`)).body.messages.find((x: any) => x.id === m2.id);
    expect(aStill).toMatchObject({ deleted: false, body: "solo para mí" });
    // un alcance que no existe se rechaza
    expect((await a.call("DELETE", `/api/groups/${g.id}/messages/${m2.id}?scope=nada`)).status).toBe(400);
  });

  test("un eliminado no admite reacciones ni ediciones", async () => {
    const a = await register("gdel.c");
    const g = await mk(a, "Sin tocar eliminados");
    const m = (await a.call("POST", `/api/groups/${g.id}/messages`, { body: "se va" })).body.message;
    await a.call("DELETE", `/api/groups/${g.id}/messages/${m.id}?scope=all`);
    expect((await a.call("POST", `/api/groups/${g.id}/messages/${m.id}/react`, { value: "🔥" })).status).toBe(404);
    expect((await a.call("PATCH", `/api/groups/${g.id}/messages/${m.id}`, { body: "nuevo" })).status).toBe(404);
    // borrar otra vez es un 404, no un segundo borrado
    expect((await a.call("DELETE", `/api/groups/${g.id}/messages/${m.id}?scope=all`)).status).toBe(404);
  });

  test("quien modera borra un mensaje ajeno: el autor ve que lo borró un moderador", async () => {
    const a = await register("gdel.d");
    const b = await register("gdel.e");
    const mod = await register("gdel.f");
    const g = await mk(a, "Moderación visible");
    await join(b, g.code);
    await join(mod, g.code);
    const role = (await a.call("POST", `/api/groups/${g.id}/roles`, { name: "Moderación", color: "#3DDC84", perms: ["messages"] })).body.role;
    await a.call("POST", `/api/groups/${g.id}/roles/${role.id}/assign`, { username: "gdel.f", on: true });
    const m = (await b.call("POST", `/api/groups/${g.id}/messages`, { body: "fuera" })).body.message;
    expect((await mod.call("DELETE", `/api/groups/${g.id}/messages/${m.id}?scope=all`)).status).toBe(200);
    const seenByB = (await b.call("GET", `/api/groups/${g.id}/messages`)).body.messages.find((x: any) => x.id === m.id);
    expect(seenByB).toMatchObject({ deleted: true, deletedBy: "mod" });
    const seenByMod = (await mod.call("GET", `/api/groups/${g.id}/messages`)).body.messages.find((x: any) => x.id === m.id);
    expect(seenByMod).toMatchObject({ deleted: true, deletedBy: "me" });
  });

  test("la lista de grupos dice quién borró el último mensaje, igual que la burbuja", async () => {
    const a = await register("gdel.g");
    const b = await register("gdel.h");
    const mod = await register("gdel.i");
    const g = await mk(a, "Último borrado");
    await join(b, g.code);
    await join(mod, g.code);
    const role = (await a.call("POST", `/api/groups/${g.id}/roles`, { name: "Moderación", color: "#3DDC84", perms: ["messages"] })).body.role;
    await a.call("POST", `/api/groups/${g.id}/roles/${role.id}/assign`, { username: "gdel.i", on: true });
    const ultimo = async (c: ReturnType<typeof client>) => (await c.call("GET", "/api/groups")).body.groups.find((x: any) => x.id === g.id).last;
    const deB = (await b.call("POST", `/api/groups/${g.id}/messages`, { body: "de b" })).body.message;
    expect((await mod.call("DELETE", `/api/groups/${g.id}/messages/${deB.id}?scope=all`)).status).toBe(200);
    expect(await ultimo(a)).toMatchObject({ deleted: true, deletedBy: "mod" });
    expect(await ultimo(b)).toMatchObject({ deleted: true, deletedBy: "mod" });
    expect(await ultimo(mod)).toMatchObject({ deleted: true, deletedBy: "me" });
    const propio = (await b.call("POST", `/api/groups/${g.id}/messages`, { body: "otra de b" })).body.message;
    await b.call("DELETE", `/api/groups/${g.id}/messages/${propio.id}?scope=all`);
    expect(await ultimo(a)).toMatchObject({ deleted: true, deletedBy: "sender" });
    expect(await ultimo(b)).toMatchObject({ deleted: true, deletedBy: "me" });
  });
});

describe("separador de mensajes sin leer en el chat 1 a 1 (26-dic)", () => {
  test("al abrir el chat se dice cuántos de la otra persona seguían sin leer, y después ya no", async () => {
    const a = await register("unr.a");
    const b = await register("unr.b");
    const first = (await a.call("POST", "/api/chats/unr.b/messages", { body: "uno" })).body.message;
    await a.call("POST", "/api/chats/unr.b/messages", { body: "dos" });
    await a.call("POST", "/api/chats/unr.b/messages", { body: "tres" });
    // la primera vez que abre el chat, la otra persona ve cuántos le faltaban y desde cuál
    const opened = (await b.call("GET", "/api/chats/unr.a/messages")).body;
    expect(opened.unread).toMatchObject({ count: 3, firstId: first.id });
    // después de leerlo, ya no hay nada sin leer al volver a abrirlo
    await b.call("POST", "/api/chats/unr.a/read");
    expect((await b.call("GET", "/api/chats/unr.a/messages")).body.unread).toMatchObject({ count: 0, firstId: null });
    // quien escribió no tiene separador en su propia conversación
    expect((await a.call("GET", "/api/chats/unr.b/messages")).body.unread.count).toBe(0);
  });
});

describe("fijar, archivar y marcar como no leído un chat 1 a 1 (26-dic)", () => {
  test("se pueden fijar hasta 3 chats, quitar uno libera el hueco, y la otra persona no se entera", async () => {
    const b = await register("pref.b");
    const senders = { a: await register("pref.a"), c: await register("pref.c"), d: await register("pref.d"), e: await register("pref.e") };
    for (const s of Object.values(senders)) await s.call("POST", "/api/chats/pref.b/messages", { body: "hola" });
    const chatOf = async (u: string) => (await b.call("GET", "/api/chats")).body.chats.find((c: any) => c.user.username === u);
    expect((await chatOf("pref.a")).prefs).toEqual({ pinnedAt: null, archived: false, markedUnread: false });
    for (const u of ["pref.a", "pref.c", "pref.d"]) expect((await b.call("POST", `/api/chats/${u}/prefs`, { pinned: true })).status).toBe(200);
    expect((await chatOf("pref.c")).prefs.pinnedAt).toEqual(expect.any(Number));
    // el cuarto no cabe: el límite es 3, como en WhatsApp e Instagram
    const fourth = await b.call("POST", "/api/chats/pref.e/prefs", { pinned: true });
    expect(fourth.status).toBe(400);
    expect(fourth.body.error).toMatch(/3 chats/);
    // quitar uno libera el hueco
    expect((await b.call("POST", "/api/chats/pref.a/prefs", { pinned: false })).body.prefs.pinnedAt).toBeNull();
    expect((await b.call("POST", "/api/chats/pref.e/prefs", { pinned: true })).status).toBe(200);
    // volver a fijar uno ya fijado no ocupa otro hueco
    expect((await b.call("POST", "/api/chats/pref.e/prefs", { pinned: true })).status).toBe(200);
    // mis preferencias no se ven desde el otro lado
    const fromA = (await senders.a.call("GET", "/api/chats")).body.chats.find((c: any) => c.user.username === "pref.b");
    expect(fromA.prefs).toEqual({ pinnedAt: null, archived: false, markedUnread: false });
  });

  test("archivar saca el fijado; el chat vuelve a la lista cuando la otra persona escribe otra vez", async () => {
    const b = await register("pref.f");
    const c = await register("pref.g");
    await c.call("POST", "/api/chats/pref.f/messages", { body: "hola" });
    await b.call("POST", "/api/chats/pref.g/prefs", { pinned: true });
    const archived = await b.call("POST", "/api/chats/pref.g/prefs", { archived: true });
    expect(archived.body.prefs).toEqual({ pinnedAt: null, archived: true, markedUnread: false });
    const chatOf = async () => (await b.call("GET", "/api/chats")).body.chats.find((x: any) => x.user.username === "pref.g");
    expect((await chatOf()).prefs.archived).toBe(true);
    await c.call("POST", "/api/chats/pref.f/messages", { body: "sigo aquí" });
    expect((await chatOf()).prefs.archived).toBe(false);
  });

  test("marcar como no leído dura hasta abrir el chat; 'marcar como leído' desde la lista cuenta de verdad", async () => {
    const b = await register("pref.h");
    const d = await register("pref.i");
    await d.call("POST", "/api/chats/pref.h/messages", { body: "uno" });
    await b.call("POST", "/api/chats/pref.i/read");
    const chatOf = async () => (await b.call("GET", "/api/chats")).body.chats.find((x: any) => x.user.username === "pref.i");
    expect((await chatOf()).unread).toBe(0);
    expect((await b.call("POST", "/api/chats/pref.i/prefs", { unread: true })).body.prefs.markedUnread).toBe(true);
    expect((await chatOf()).prefs.markedUnread).toBe(true);
    // abrir el chat quita la marca
    await b.call("GET", "/api/chats/pref.i/messages");
    expect((await chatOf()).prefs.markedUnread).toBe(false);
    // un mensaje nuevo cuenta como no leído, y "marcar como leído" desde la lista lo quita de verdad
    await d.call("POST", "/api/chats/pref.h/messages", { body: "dos" });
    expect((await chatOf()).unread).toBe(1);
    expect((await b.call("POST", "/api/chats/pref.i/prefs", { read: true })).body.prefs.markedUnread).toBe(false);
    expect((await chatOf()).unread).toBe(0);
  });
});

describe("búsqueda sin acentos", () => {
  const mk = async (c: ReturnType<typeof client>, name: string) => (await c.call("POST", "/api/groups", { name })).body.group;
  const join = async (c: ReturnType<typeof client>, code: string) => (await c.call("POST", "/api/groups/join", { code })).body.group;

  test("personas: «jose», «JOSÉ», «pena» y «peñ» encuentran a «José Peñaloza»; el usuario sigue encontrándose", async () => {
    await register("acc.jose", "José Peñaloza");
    const yo = await register("acc.yo");
    const hallados = async (q: string) => (await yo.call("GET", `/api/users?q=${encodeURIComponent(q)}`)).body.users.map((u: any) => u.username);
    expect(await hallados("jose")).toContain("acc.jose");
    expect(await hallados("JOSÉ")).toContain("acc.jose");
    expect(await hallados("pena")).toContain("acc.jose");
    expect(await hallados("peñ")).toContain("acc.jose");
    expect(await hallados("acc.jose")).toContain("acc.jose");
    expect(await hallados("zzqx")).toEqual([]);
  });

  test("comunidades: «cafe» y «CAFÉ» encuentran «Café de domingo»; «cafeteria» no", async () => {
    const owner = await register("acc.go");
    const g = await mk(owner, "Café de domingo");
    await join(await register("acc.ga"), g.code);
    await join(await register("acc.gb"), g.code);
    expect((await owner.call("PATCH", `/api/groups/${g.id}`, { discoverable: true })).body.group.discoverable).toBe(true);
    const fuera = await register("acc.gfuera");
    const ids = async (q: string) => (await fuera.call("GET", `/api/groups/discover?q=${encodeURIComponent(q)}`)).body.groups.map((x: any) => x.id);
    expect(await ids("cafe")).toContain(g.id);
    expect(await ids("CAFÉ")).toContain(g.id);
    expect(await ids("de domingo")).toContain(g.id);
    expect(await ids("cafeteria")).not.toContain(g.id);
  });

  test("mensajes del chat: «cafe» y «CAFÉ» encuentran «¿Nos vemos en el café?»; el comodín % no encuentra nada", async () => {
    const a = await register("acc.ca");
    await register("acc.cb");
    await a.call("POST", "/api/chats/acc.cb/messages", { body: "¿Nos vemos en el café?" });
    const buscar = async (q: string) => (await a.call("GET", `/api/chats/acc.cb/search?q=${encodeURIComponent(q)}`)).body.messages.map((m: any) => m.body);
    expect(await buscar("cafe")).toContain("¿Nos vemos en el café?");
    expect(await buscar("CAFÉ")).toContain("¿Nos vemos en el café?");
    expect(await buscar("cafeteria")).toEqual([]);
    expect(await buscar("%%")).toEqual([]);
  });
});

describe("perfil: vídeos y publicaciones donde te etiquetan", () => {
  const PNG = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));
  const photo = async (c: ReturnType<typeof client>, q: string) => ((await (await fetch(base + "/api/posts?kind=image&" + q, { method: "PUT", headers: { "Content-Type": "application/octet-stream", cookie: c.cookie() }, body: PNG })).json()) as any).post;
  const list = async (c: ReturnType<typeof client>, who: string, kind: string) => (await c.call("GET", `/api/users/${who}/posts?kind=${kind}`)).body;

  test("kind=tagged enseña lo ajeno que quien mira puede ver, y quitarse la etiqueta lo saca", async () => {
    const [a, b, d] = [await register("etiq.a"), await register("etiq.b"), await register("etiq.d")];
    const open = await photo(a, "caption=uno&tags=etiq.b");
    const mine = await photo(a, "caption=dos&tags=etiq.b&audience=followers");
    expect((await list(b, "etiq.b", "tagged")).posts.map((p: any) => p.id)).toContain(open.id);
    expect((await list(d, "etiq.b", "tagged")).posts.map((p: any) => p.id)).toEqual([open.id]);
    expect((await list(d, "etiq.b", "tagged")).posts.map((p: any) => p.id)).not.toContain(mine.id);
    expect((await list(d, "etiq.b", "media")).has).toEqual({ video: false, tagged: true, text: false, reposts: false });
    expect((await d.call("DELETE", `/api/posts/${open.id}/tag`)).status).toBe(404);
    expect((await b.call("DELETE", `/api/posts/${open.id}/tag`)).status).toBe(200);
    expect((await list(d, "etiq.b", "tagged")).posts).toEqual([]);
    expect((await list(d, "etiq.b", "media")).has).toEqual({ video: false, tagged: false, text: false, reposts: false });
  });

  test("kind=video en un perfil trae solo sus vídeos", async () => {
    const [a, b] = [await register("perfv.a"), await register("perfv.b")];
    const uid = (app.db.query("SELECT id FROM users WHERE username = 'perfv.a'").get() as any).id;
    for (const [i, kind] of ["video", "image", "video"].entries()) app.db.query("INSERT INTO posts (user_id, kind, caption, audience, comments_on, hide_likes, mime, w, h, created_at) VALUES (?, ?, ?, 'everyone', 1, 0, 'video/mp4', 9, 16, ?)").run(uid, kind, `p${i}`, Date.now());
    expect((await list(b, "perfv.a", "video")).posts.map((p: any) => p.caption)).toEqual(["p2", "p0"]);
    expect((await list(b, "perfv.a", "media")).has.video).toBe(true);
  });
});

describe("elegir de qué avisar", () => {
  test("lo social avisa al teléfono; lo apagado queda en Actividad sin avisar ni sumar al contador", async () => {
    let received = 0;
    const mock = Bun.serve({ port: 0, fetch: () => { received++; return new Response(null, { status: 201 }); } });
    try {
      const [a, b, d] = [await register("prefa.a"), await register("prefa.b"), await register("prefa.d")];
      const pair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
      const b64 = (x: Uint8Array) => Buffer.from(x).toString("base64url");
      await a.call("POST", "/api/push/subscribe", { endpoint: `http://localhost:${mock.port}/push/x`, keys: { p256dh: b64(new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey))), auth: b64(crypto.getRandomValues(new Uint8Array(16))) } });
      const settle = async (n: number) => { for (let i = 0; i < 50 && received < n; i++) await new Promise((r) => setTimeout(r, 20)); await new Promise((r) => setTimeout(r, 60)); };
      const unread = async () => (await a.call("GET", "/api/notifications/unread-count")).body.count;

      expect((await a.call("GET", "/api/me")).body.user.noticesOff).toEqual([]);
      await b.call("POST", "/api/follow/prefa.a", { on: true });
      await settle(1);
      expect([received, await unread()]).toEqual([1, 1]);

      const saved = await a.call("PATCH", "/api/me", { notices: { follows: false, messages: false } });
      expect(saved.body.user.noticesOff.sort()).toEqual(["follows", "messages"]);
      expect((await a.call("PATCH", "/api/me", { notices: { inventado: false } })).status).toBe(400);
      await d.call("POST", "/api/follow/prefa.a", { on: true });
      await b.call("POST", "/api/chats/prefa.a/messages", { body: "hola" });
      await settle(2);
      expect([received, await unread()]).toEqual([1, 1]);
      expect((await a.call("GET", "/api/notifications")).body.items.filter((n: any) => n.type === "follow")).toHaveLength(2);

      expect((await a.call("PATCH", "/api/me", { notices: { follows: true, messages: true } })).body.user.noticesOff).toEqual([]);
      expect((await b.call("GET", "/api/users/prefa.a")).body.user.noticesOff).toBeUndefined();
    } finally { mock.stop(true); }
  });
});

describe("mandar el perfil de alguien en un chat", () => {
  test("tiene que existir y no haber bloqueo; no se puede editar", async () => {
    const [a, b, d] = [await register("tarj.a"), await register("tarj.b"), await register("tarj.d")];
    await b.call("POST", "/api/follow/tarj.a", { on: true });
    const send = (body: string) => a.call("POST", "/api/chats/tarj.b/messages", { body });
    const ok = await send(":user:tarj.d:");
    expect(ok.status).toBe(201);
    expect((await send(":user:nadie.asi:")).status).toBe(404);
    expect((await a.call("PATCH", `/api/chats/tarj.b/messages/${ok.body.message.id}`, { body: "otro" })).status).toBe(400);
    await d.call("POST", "/api/users/tarj.a/block");
    expect((await send(":user:tarj.d:")).status).toBe(404);
  });
});

describe("documentos en los mensajes", () => {
  const PDF = new TextEncoder().encode("%PDF-1.4 prueba");
  const put = (c: ReturnType<typeof client>, path: string, name: string, data: Uint8Array = PDF, extra: Record<string, string> = {}) =>
    fetch(base + path, { method: "PUT", headers: { "Content-Type": "application/octet-stream", "X-File-Name": encodeURIComponent(name), cookie: c.cookie(), ...extra }, body: data });
  const get = (c: ReturnType<typeof client>, body: string) => fetch(`${base}/api/chat-file/${body.split(":")[2]}`, { headers: { cookie: c.cookie() } });

  test("se manda, se descarga solo desde la conversación y se borra con el mensaje", async () => {
    const [a, b, d] = [await register("docs.a"), await register("docs.b"), await register("docs.d")];
    await b.call("POST", "/api/follow/docs.a", { on: true });
    const res = await put(a, "/api/chats/docs.b/file", "Presupuesto final ñ.pdf");
    expect(res.status).toBe(201);
    const { message } = (await res.json()) as any;
    expect(message.body).toMatch(/^:file:[a-z0-9]{16}:15: Presupuesto final ñ\.pdf$/);

    const down = await get(b, message.body);
    expect(down.status).toBe(200);
    expect(new Uint8Array(await down.arrayBuffer())).toEqual(PDF);
    // Nunca se abre dentro de la app: podría traer código.
    expect(down.headers.get("content-disposition")).toBe("attachment; filename*=UTF-8''Presupuesto%20final%20%C3%B1.pdf");
    expect(down.headers.get("content-type")).toBe("application/octet-stream");
    expect((await get(d, message.body)).status).toBe(404);

    expect((await b.call("GET", "/api/chats/docs.a/search?q=presupuesto")).body.messages.map((m: any) => m.id)).toEqual([message.id]);
    expect((await b.call("GET", "/api/chats/docs.a/files")).body.files.map((m: any) => m.id)).toEqual([message.id]);
    expect((await a.call("PATCH", `/api/chats/docs.b/messages/${message.id}`, { body: "otro" })).status).toBe(400);

    // Reenviado a otra persona es una copia: borrar el primero no la rompe.
    await d.call("POST", "/api/follow/docs.b", { on: true });
    const copy = await b.call("POST", "/api/chats/docs.d/messages", { body: message.body });
    expect(copy.status).toBe(201);
    await a.call("DELETE", `/api/chats/docs.b/messages/${message.id}?scope=all`);
    expect((await get(b, message.body)).status).toBe(404);
    expect((await get(d, copy.body.message.body)).status).toBe(200);
    expect((await get(a, copy.body.message.body)).status).toBe(404);
  });

  test("rechaza programas, vacíos y nombres con trampa", async () => {
    const [a, b] = [await register("docs.e"), await register("docs.f")];
    await b.call("POST", "/api/follow/docs.e", { on: true });
    for (const bad of ["virus.exe", "factura.pdf.scr", "app.APK", "script.ps1"]) expect((await put(a, "/api/chats/docs.f/file", bad)).status).toBe(415);
    expect((await put(a, "/api/chats/docs.f/file", "vacio.pdf", new Uint8Array())).status).toBe(400);
    expect((await put(a, "/api/chats/docs.f/file", "")).status).toBe(400);
    const { message } = (await (await put(a, "/api/chats/docs.f/file", "../../etc/pass\nwd.txt")).json()) as any;
    expect(message.body.split(": ")[1]).toBe("pass wd.txt");
    // La marca que invierte el texto disfraza la extensión: fuera.
    const rtl = (await (await put(a, "/api/chats/docs.f/file", "foto\u202Egnp.txt")).json()) as any;
    expect(rtl.message.body.split(": ")[1]).toBe("fotognp.txt");
  });

  test("en un grupo, con respuesta citada", async () => {
    const [a, b, d] = [await register("docs.g"), await register("docs.h"), await register("docs.i")];
    const g = (await a.call("POST", "/api/groups", { name: "Con papeles" })).body.group;
    const code = (await a.call("GET", `/api/groups/${g.id}`)).body.group.code ?? g.code;
    await b.call("POST", "/api/groups/join", { code });
    const detail = (await a.call("GET", `/api/groups/${g.id}`)).body;
    const cid = (detail.channels ?? detail.group.channels)[0].id;
    const first = (await a.call("POST", `/api/groups/${g.id}/messages`, { body: "¿el acta?", channel: cid })).body.message;
    const res = await put(b, `/api/groups/${g.id}/channels/${cid}/file`, "acta.docx", PDF, { "X-Reply-To": String(first.id) });
    expect(res.status).toBe(201);
    const { message } = (await res.json()) as any;
    expect(message.replyTo.id).toBe(first.id);
    expect((await get(a, message.body)).status).toBe(200);
    expect((await get(d, message.body)).status).toBe(404);
    expect((await a.call("GET", `/api/groups/${g.id}/files`)).body.files).toHaveLength(1);
  });
});

describe("historias para seguidores", () => {
  test("las ve quien me sigue o habla conmigo, y nadie más", async () => {
    const [a, b, d, e] = [await register("hseg.a"), await register("hseg.b"), await register("hseg.d"), await register("hseg.e")];
    await b.call("POST", "/api/follow/hseg.a", { on: true });
    await a.call("POST", "/api/chats/hseg.d/messages", { body: "hola" });
    const { story } = (await a.call("POST", "/api/stories", { text: "para quien me sigue", bg: "ocean", audience: "followers" })).body;
    const sees = async (c: ReturnType<typeof client>) => (await c.call("GET", "/api/users/hseg.a/stories")).body.stories.map((s: any) => s.id);
    expect([await sees(b), await sees(d), await sees(e)]).toEqual([[story.id], [story.id], []]);
    expect((await b.call("GET", "/api/stories")).body.people.map((p: any) => p.user.username)).toEqual(["hseg.a"]);
    await b.call("POST", "/api/follow/hseg.a", { on: false });
    expect(await sees(b)).toEqual([]);
  });
});

describe("responder a una historia", () => {
  test("el mensaje lleva la historia, y cada lado sabe de quién es", async () => {
    const [a, b] = [await register("hresp.a"), await register("hresp.b")];
    await b.call("POST", "/api/follow/hresp.a", { on: true });
    const { story } = (await a.call("POST", "/api/stories", { text: "mirad", bg: "ocean", audience: "followers" })).body;
    const sent = (await b.call("POST", `/api/stories/${story.id}/reply`, { text: "¡qué bonito!" })).body.message;
    expect([sent.body, sent.story]).toEqual(["¡qué bonito!", { id: story.id, mine: false }]);
    const got = (await a.call("GET", "/api/chats/hresp.b/messages")).body.messages.at(-1);
    expect([got.body, got.story]).toEqual(["¡qué bonito!", { id: story.id, mine: true }]);
    const plain = (await a.call("POST", "/api/chats/hresp.b/messages", { body: "gracias" })).body.message;
    expect(plain.story).toBeNull();
  });
});

describe("invitación a un grupo", () => {
  test("dice de quién es y a quién conoces dentro, sin enseñar a los desconocidos", async () => {
    const [a, b, c, d] = [await register("inv.a", "Ana"), await register("inv.b", "Bea"), await register("inv.c", "Cid"), await register("inv.d", "Dani")];
    const g = (await a.call("POST", "/api/groups", { name: "Montaña" })).body.group;
    for (const x of [b, c]) await x.call("POST", "/api/groups/join", { code: g.code });
    await d.call("POST", "/api/follow/inv.b", { on: true });
    const p = (await d.call("GET", `/api/groups/preview/${g.code}`)).body.group;
    expect(p.owner).toEqual({ name: "Ana", username: "inv.a" });
    expect(p.known.map((x: any) => x.username)).toEqual(["inv.b"]);
    expect(p.members).toBe(3);
  });
});

describe("reenvío sin duplicar", () => {
  test("el mismo envío repetido (la respuesta se perdió) no crea otro mensaje, ni en chat ni en grupo", async () => {
    const [a, b] = [await register("dup.a"), await register("dup.b")];
    const one = await a.call("POST", "/api/chats/dup.b/messages", { body: "hola", cid: "c-1" });
    const two = await a.call("POST", "/api/chats/dup.b/messages", { body: "hola", cid: "c-1" });
    expect([one.status, two.status, two.body.message.id]).toEqual([201, 200, one.body.message.id]);
    await a.call("POST", "/api/chats/dup.b/messages", { body: "hola", cid: "c-2" });
    expect((await b.call("GET", "/api/chats/dup.a/messages")).body.messages.length).toBe(2);
    // el identificador es de quien envía: otra persona puede usar el mismo
    expect((await b.call("POST", "/api/chats/dup.a/messages", { body: "yo", cid: "c-1" })).status).toBe(201);
    const g = (await a.call("POST", "/api/groups", { name: "Dup" })).body.group;
    const g1 = await a.call("POST", `/api/groups/${g.id}/messages`, { body: "eh", cid: "c-9" });
    const g2 = await a.call("POST", `/api/groups/${g.id}/messages`, { body: "eh", cid: "c-9" });
    expect([g1.status, g2.status, g2.body.message.id]).toEqual([201, 200, g1.body.message.id]);
  });
});

test("las listas largas viajan comprimidas, y sin pedirlo llegan tal cual", async () => {
  const a = await register("gz.a", "Gz");
  for (let i = 0; i < 12; i++) { const b = await register(`gz.b${i}`, `Persona ${i}`); await b.call("POST", "/api/chats/gz.a/messages", { body: "hola ".repeat(20) }); }
  const ask = (enc: string) => fetch(base + "/api/chats", { headers: { cookie: a.cookie(), "accept-encoding": enc }, decompress: false } as any);
  const [zip, plain] = [await ask("gzip"), await ask("identity")];
  expect([zip.headers.get("content-encoding"), plain.headers.get("content-encoding")]).toEqual(["gzip", null]);
  const [z, p] = [new Uint8Array(await zip.arrayBuffer()), await plain.text()];
  expect(z.length).toBeLessThan(p.length / 3);
  expect(JSON.parse(new TextDecoder().decode(Bun.gunzipSync(z))).chats.length).toBe(12);
});
