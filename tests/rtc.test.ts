import { describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { iceServersFor } from "../server/rtc";

describe("servidores para llamadas (server/rtc.ts)", () => {
  test("sin variables: solo STUN público, sin credenciales", () => {
    const s = iceServersFor({}, 7, 1_000_000);
    expect(s).toEqual([{ urls: ["stun:stun.l.google.com:19302"] }]);
  });

  test("STUN propio desde STUN_URLS, lista separada por comas", () => {
    const s = iceServersFor({ STUN_URLS: "stun:a.example:3478, stun:b.example:3478," }, 7, 1);
    expect(s).toEqual([{ urls: ["stun:a.example:3478", "stun:b.example:3478"] }]);
  });

  test("TURN solo aparece con URLs y secreto a la vez", () => {
    expect(iceServersFor({ TURN_URLS: "turn:t.example:3478" }, 7, 1)).toHaveLength(1);
    expect(iceServersFor({ TURN_SECRET: "x" }, 7, 1)).toHaveLength(1);
    expect(iceServersFor({ TURN_URLS: "turn:t.example:3478", TURN_SECRET: "x" }, 7, 1)).toHaveLength(2);
  });

  test("la credencial TURN es HMAC-SHA1 del usuario con caducidad, como pide coturn", () => {
    const now = 1_700_000_000_000;
    const s = iceServersFor({ TURN_URLS: "turn:t.example:3478", TURN_SECRET: "secreto" }, 42, now);
    const turn = s[1];
    const expires = Math.floor(now / 1000) + 12 * 3600;
    expect(turn.username).toBe(`${expires}:42`);
    expect(turn.credential).toBe(createHmac("sha1", "secreto").update(`${expires}:42`).digest("base64"));
    expect(turn.urls).toEqual(["turn:t.example:3478"]);
  });

  test("TURN_TTL_SECONDS cambia la caducidad; un valor no válido usa 12 horas", () => {
    const now = 1_700_000_000_000;
    const base = { TURN_URLS: "turn:t.example:3478", TURN_SECRET: "k" };
    const corta = iceServersFor({ ...base, TURN_TTL_SECONDS: "600" }, 1, now)[1].username;
    expect(corta).toBe(`${Math.floor(now / 1000) + 600}:1`);
    const mala = iceServersFor({ ...base, TURN_TTL_SECONDS: "nope" }, 1, now)[1].username;
    expect(mala).toBe(`${Math.floor(now / 1000) + 12 * 3600}:1`);
  });

  test("credenciales distintas por persona", () => {
    const base = { TURN_URLS: "turn:t.example:3478", TURN_SECRET: "k" };
    const a = iceServersFor(base, 1, 5_000)[1].credential;
    const b = iceServersFor(base, 2, 5_000)[1].credential;
    expect(a).not.toBe(b);
  });
});
