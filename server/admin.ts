import { REACH_TIERS } from "./posts";

type Row = Record<string, any>;

/** Lo que el panel de administración necesita de app.ts (mismo patrón que registerGroups). */
export type AdminContext = {
  db: any;
  route: (method: string, path: string, auth: boolean, fn: (ctx: any) => any) => void;
  json: (data: unknown, status?: number) => Response;
  body: (req: Request) => Promise<any>;
  text: (v: unknown, max: number) => string;
  HttpError: new (status: number, message: string) => Error;
  userById: (id: number) => any;
  userByName: (name: string) => any;
  publicUser: (u: any, me?: any) => any;
  [name: string]: any;
};

export function registerAdmin(c: AdminContext) {
  const { db, route, json, body, text, HttpError, userById, userByName, publicUser } = c;
  // ---------- panel de administración: ver y resolver denuncias ----------
  const mustBeAdmin = (me: Row) => {
    if (me.is_admin !== 1) throw new HttpError(403, "No tienes acceso a la administración");
  };
  // 21-dic, ampliación pedida directamente ("el sistema de administración tiene que estar más
  // avanzado... tienen que haber pruebas y cosas... se tiene que ver a fondo y resolver a fondo"):
  // cada denuncia ahora llega con todo el contexto que hace falta para decidir sin tener que salir
  // del panel — a qué contenido apunta exactamente, si ese contenido sigue existiendo (y un enlace
  // para verlo tal cual), si lleva una foto guardada como prueba, cuántas denuncias más (abiertas o
  // ya resueltas) tiene encima esa misma cuenta, y si ya está suspendida.
  const num = (sql: string, ...args: any[]) => (db.query(sql).get(...args) as Row).n as number;
  function targetReportCount(targetId: number, excludeId: number) {
    return num("SELECT COUNT(*) AS n FROM reports WHERE target_id = ? AND id != ?", targetId, excludeId);
  }
  route("GET", "/api/admin/reports", true, ({ me, url }) => {
    mustBeAdmin(me);
    const status = url.searchParams.get("status") === "all" ? null : (url.searchParams.get("status") ?? "open");
    const userReports = (status ? db.query(`SELECT * FROM reports WHERE status = ? ORDER BY created_at DESC LIMIT 200`).all(status) : db.query(`SELECT * FROM reports ORDER BY created_at DESC LIMIT 200`).all()) as Row[];
    const groupReports = (
      status ? db.query(`SELECT * FROM group_reports WHERE status = ? ORDER BY created_at DESC LIMIT 200`).all(status) : db.query(`SELECT * FROM group_reports ORDER BY created_at DESC LIMIT 200`).all()
    ) as Row[];
    const items = [
      ...userReports.map((r) => {
        const reporter = userById(r.reporter_id as number);
        const target = userById(r.target_id as number);
        const targetKind = (r.target_kind as string) || "account";
        const contentId = r.content_id as number | null;
        let contentExists = false;
        let contentLink: string | null = null;
        if (targetKind === "post" && contentId != null) {
          contentExists = !!db.query("SELECT 1 FROM posts WHERE id = ?").get(contentId);
          contentLink = `#/post/${contentId}`;
        } else if (targetKind === "comment" && contentId != null) {
          const com = db.query("SELECT post_id FROM comments WHERE id = ?").get(contentId) as Row | null;
          contentExists = !!com;
          // 24-dic, pedido directo ("algo que te lleve y te enfoque directamente a lo que
          // denunciaron"): antes el enlace abría la publicación entera sin ir al comentario
          // concreto — con muchos comentarios, quien administra tenía que buscarlo a mano.
          if (com) contentLink = `#/post/${com.post_id}/comentario/${contentId}`;
        } else if (targetKind === "message" && contentId != null) {
          const contentGroupId = r.content_group_id as number | null;
          if (contentGroupId != null) {
            const gm = db.query("SELECT 1 FROM group_messages WHERE id = ? AND group_id = ? AND kind = 'text'").get(contentId, contentGroupId);
            contentExists = !!gm;
            // Mismo motivo que el comentario: ir directo al mensaje real, no solo al grupo entero
            // en su primer canal (que, además, podía no ser el canal donde vive este mensaje).
            contentLink = `#/grupo/${contentGroupId}/mensaje/${contentId}`;
          } else {
            // Un mensaje del chat 1 a 1 es privado entre dos personas — no hay ninguna ruta a la que
            // quien administra pueda entrar a verlo (no es parte de ese chat), así que no se ofrece
            // enlace, solo si sigue existiendo (para decidir si borrarlo tiene sentido).
            contentExists = !!db.query("SELECT 1 FROM messages WHERE id = ?").get(contentId);
          }
        } else if (targetKind === "story" && contentId != null) {
          // Igual que un mensaje del chat 1 a 1: una historia es privada y no tiene una ruta a la
          // que quien administra pueda entrar — por eso esta denuncia guarda una copia de la foto y
          // el texto en el momento (ver /api/stories/:id/report), para que sirvan de prueba aunque la
          // historia ya haya vencido (24 horas) o se haya borrado. Solo hace falta saber si sigue viva.
          contentExists = !!db.query("SELECT 1 FROM stories WHERE id = ? AND expires_at > ?").get(contentId, Date.now());
        } else if (targetKind === "sticker" && contentId != null) {
          // "sigue existiendo" aquí quiere decir "sigue visible" (no oculto ya, a mano o solo por
          // acumular denuncias) — la imagen de prueba se guardó aparte al denunciar, así que no hace
          // falta más que esto para decidir si todavía tiene sentido actuar sobre el sticker en sí.
          contentExists = !!db.query("SELECT 1 FROM user_stickers WHERE id = ? AND hidden = 0").get(contentId);
        }
        return {
          kind: "user" as const,
          id: r.id as number,
          reporter: reporter ? reporter.username : "(cuenta borrada)",
          target: target ? target.username : "(cuenta borrada)",
          targetName: target ? (target.name as string) : null,
          targetPhoto: target ? publicUser(target, me).photo : null,
          targetSuspended: target ? target.suspended === 1 : false,
          targetKind,
          contentId,
          contentExists,
          contentLink,
          hasEvidenceImage: r.evidence_image != null,
          reason: r.reason as string,
          detail: (r.detail as string) || "",
          messageBody: (r.message_body as string) || null,
          status: r.status as string,
          createdAt: r.created_at as number,
          targetReportCount: target ? targetReportCount(target.id as number, r.id as number) : 0,
        };
      }),
      ...groupReports.map((r) => {
        const reporter = userById(r.reporter_id as number);
        const group = db.query("SELECT name FROM groups WHERE id = ?").get(r.group_id) as Row | null;
        let snapshot: { name?: string; description?: string } = {};
        try { snapshot = r.content_snapshot ? JSON.parse(r.content_snapshot as string) : {}; } catch {}
        return {
          kind: "group" as const,
          id: r.id as number,
          reporter: reporter ? reporter.username : "(cuenta borrada)",
          target: group ? group.name : "(grupo borrado)",
          targetSuspended: false,
          targetKind: "group" as const,
          contentId: r.group_id as number,
          contentExists: !!group,
          contentLink: group ? `#/grupo/${r.group_id}` : null,
          hasEvidenceImage: false,
          reason: r.reason as string,
          detail: (r.detail as string) || "",
          messageBody: snapshot.name ? `${snapshot.name}${snapshot.description ? ` — ${snapshot.description}` : ""}` : null,
          status: r.status as string,
          createdAt: r.created_at as number,
          targetReportCount: num("SELECT COUNT(*) AS n FROM group_reports WHERE group_id = ? AND id != ?", r.group_id, r.id),
        };
      }),
    ].sort((a, b) => b.createdAt - a.createdAt);
    return json({ reports: items });
  });

  // Evidencia en imagen de una denuncia de publicación (solo si se guardó al denunciar).
  route("GET", "/api/admin/reports/:id/evidence-image", true, ({ me, params }) => {
    mustBeAdmin(me);
    const r = db.query("SELECT evidence_mime, evidence_image FROM reports WHERE id = ?").get(Number(params[0])) as Row | null;
    if (!r || !r.evidence_image) throw new HttpError(404, "Esa denuncia no tiene foto guardada");
    return new Response(r.evidence_image as Uint8Array, { headers: { "Content-Type": (r.evidence_mime as string) || "image/jpeg", "Cache-Control": "private, max-age=3600" } });
  });

  route("POST", "/api/admin/reports/:kind/:id/resolve", true, async ({ req, me, params }) => {
    mustBeAdmin(me);
    const kind = params[0];
    const id = Number(params[1]);
    const b = await body(req);
    const action = b.action === "dismissed" ? "dismissed" : "resolved";
    if (kind === "user") {
      const r = db.query("SELECT * FROM reports WHERE id = ?").get(id) as Row | null;
      if (!r) throw new HttpError(404, "No encontramos esa denuncia");
      // Además de marcarla, quien administra puede borrar ya mismo el contenido denunciado (si
      // sigue existiendo) directamente desde la tarjeta, sin tener que ir a buscarlo a mano.
      if (b.removeContent === true) {
        if (r.target_kind === "post" && r.content_id != null) db.query("DELETE FROM posts WHERE id = ?").run(r.content_id);
        else if (r.target_kind === "comment" && r.content_id != null) db.query("DELETE FROM comments WHERE id = ?").run(r.content_id);
        else if (r.target_kind === "message" && r.content_id != null) {
          if (r.content_group_id != null) db.query("DELETE FROM group_messages WHERE id = ? AND group_id = ?").run(r.content_id, r.content_group_id);
          else db.query("DELETE FROM messages WHERE id = ?").run(r.content_id);
        } else if (r.target_kind === "story" && r.content_id != null) db.query("DELETE FROM stories WHERE id = ?").run(r.content_id);
        else if (r.target_kind === "sticker" && r.content_id != null) db.query("UPDATE user_stickers SET hidden = 1 WHERE id = ?").run(r.content_id);
      }
      // Descartar una denuncia de publicación devuelve la publicación si el ocultado automático
      // (3 personas distintas) fue un falso positivo: se quitan sus denuncias y se cierran las demás
      // abiertas sobre el mismo contenido, así una denuncia nueva empieza de cero.
      if (action === "dismissed" && r.target_kind === "post" && r.content_id != null) {
        db.query("UPDATE posts SET hidden = 0 WHERE id = ?").run(r.content_id);
        db.query("DELETE FROM post_reports WHERE post_id = ?").run(r.content_id);
        db.query("UPDATE reports SET status = 'dismissed' WHERE target_kind = 'post' AND content_id = ? AND status != 'dismissed'").run(r.content_id);
      }
      // Igual con un sticker propio ocultado por 3 denuncias: si era un falso positivo, vuelve a verse.
      if (action === "dismissed" && r.target_kind === "sticker" && r.content_id != null) {
        db.query("UPDATE user_stickers SET hidden = 0 WHERE id = ?").run(r.content_id);
        db.query("DELETE FROM sticker_reports WHERE sticker_id = ?").run(r.content_id);
        db.query("UPDATE reports SET status = 'dismissed' WHERE target_kind = 'sticker' AND content_id = ? AND status != 'dismissed'").run(r.content_id);
      }
      db.query("UPDATE reports SET status = ? WHERE id = ?").run(action, id);
    } else if (kind === "group") {
      const r = db.query("SELECT * FROM group_reports WHERE id = ?").get(id) as Row | null;
      if (!r) throw new HttpError(404, "No encontramos esa denuncia");
      if (b.removeContent === true) db.query("DELETE FROM groups WHERE id = ?").run(r.group_id);
      db.query("UPDATE group_reports SET status = ? WHERE id = ?").run(action, id);
    } else {
      throw new HttpError(400, "Tipo de denuncia no válido");
    }
    return json({ ok: true });
  });

  // ---------- suspender/reactivar una cuenta, directamente desde una denuncia ----------
  route("POST", "/api/admin/users/:username/suspend", true, async ({ req, me, params }) => {
    mustBeAdmin(me);
    const target = userByName(params[0]);
    if (!target) throw new HttpError(404, "No encontramos a esa persona");
    if (target.is_admin === 1) throw new HttpError(400, "No puedes suspender a otra cuenta administradora");
    const b = await body(req);
    const on = b.on !== false;
    db.query("UPDATE users SET suspended = ?, suspended_reason = ?, suspended_at = ? WHERE id = ?").run(on ? 1 : 0, on ? text(b.reason, 200) : "", on ? Date.now() : null, target.id);
    // No hace falta borrar sus sesiones: el filtro central de autenticación (más abajo, donde se
    // resuelve "me" en cada petición) corta cualquier acción en cuanto suspended = 1, sin esperar a
    // que la sesión caduque sola.
    return json({ ok: true, suspended: on });
  });

  // ---------- panel de administración: cuentas oficiales ----------
  /** Buscar una cuenta por usuario, para dar/quitar cualquiera de los 3 sellos desde un solo sitio
   * (panel "Sellos" unificado, en vez de 3 pestañas/buscadores separados) — a diferencia de
   * `GET /api/users/:username`, esto no registra una visita al perfil (no tiene sentido anotar que
   * la administración "visitó" un perfil solo por buscarlo aquí). */
  route("GET", "/api/admin/lookup/:username", true, ({ me, params }) => {
    mustBeAdmin(me);
    const u = userByName(decodeURIComponent(params[0]));
    if (!u) throw new HttpError(404, "No encontramos a esa persona");
    // reachBlocked es un dato de moderación (panel Sellos), no algo que publicUser() deba exponer
    // a cualquiera que mire un perfil — se añade aparte, solo en esta ruta de administración.
    return json({ user: { ...publicUser(u, me), reachBlocked: u.reach_blocked === 1 } });
  });

  route("GET", "/api/admin/officials", true, ({ me }) => {
    mustBeAdmin(me);
    const rows = db.query("SELECT * FROM users WHERE is_official = 1 ORDER BY username").all() as Row[];
    return json({ officials: rows.map((u) => publicUser(u, me)) });
  });

  route("POST", "/api/admin/officials/:username", true, async ({ req, me, params }) => {
    mustBeAdmin(me);
    const target = userByName(decodeURIComponent(params[0]));
    if (!target) throw new HttpError(404, "No encontramos a esa persona");
    const b = await body(req);
    db.query("UPDATE users SET is_official = ? WHERE id = ?").run(b.on ? 1 : 0, target.id);
    return json({ ok: true, user: publicUser(userById(target.id)!, me) });
  });

  // ---------- panel de administración: verificación personal (sello distinto del de cuentas oficiales) ----------
  route("GET", "/api/admin/verified", true, ({ me }) => {
    mustBeAdmin(me);
    const rows = db.query("SELECT * FROM users WHERE is_verified = 1 ORDER BY username").all() as Row[];
    return json({ verified: rows.map((u) => publicUser(u, me)) });
  });

  route("POST", "/api/admin/verified/:username", true, async ({ req, me, params }) => {
    mustBeAdmin(me);
    const target = userByName(decodeURIComponent(params[0]));
    if (!target) throw new HttpError(404, "No encontramos a esa persona");
    const b = await body(req);
    db.query("UPDATE users SET is_verified = ? WHERE id = ?").run(b.on ? 1 : 0, target.id);
    return json({ ok: true, user: publicUser(userById(target.id)!, me) });
  });

  // ---------- panel de administración: check azul "destacada" (a mano para personas reconocidas; también se gana solo al pasar NOTABLE_FOLLOWERS_THRESHOLD seguidores) ----------
  route("GET", "/api/admin/notable", true, ({ me }) => {
    mustBeAdmin(me);
    const rows = db.query("SELECT * FROM users WHERE is_notable = 1 ORDER BY username").all() as Row[];
    return json({ notable: rows.map((u) => publicUser(u, me)) });
  });

  route("POST", "/api/admin/notable/:username", true, async ({ req, me, params }) => {
    mustBeAdmin(me);
    const target = userByName(decodeURIComponent(params[0]));
    if (!target) throw new HttpError(404, "No encontramos a esa persona");
    const b = await body(req);
    db.query("UPDATE users SET is_notable = ? WHERE id = ?").run(b.on ? 1 : 0, target.id);
    return json({ ok: true, user: publicUser(userById(target.id)!, me) });
  });

  // ---------- panel de administración: insignia de alcance automática (por seguidores) ----------
  // A diferencia de los 3 sellos de arriba, esta no se "da": se gana sola al pasar cada umbral. Lo
  // que la administración necesita aquí es otra cosa, pedida el 24-dic: ver A QUIÉN se le ha dado
  // (visibilidad) y poder impedírsela a una cuenta en concreto si no corresponde — seguidores
  // comprados, una cuenta de prueba, spam — sin tener que tocar el umbral para todo el mundo.
  route("GET", "/api/admin/reach", true, ({ me }) => {
    mustBeAdmin(me);
    const rows = db.query("SELECT u.*, (SELECT COUNT(*) FROM follows f WHERE f.followed_id = u.id) AS follower_count FROM users u WHERE (SELECT COUNT(*) FROM follows f WHERE f.followed_id = u.id) >= ? ORDER BY follower_count DESC").all(REACH_TIERS[0]) as Row[];
    return json({ accounts: rows.map((u) => ({ ...publicUser(u, me), followerCount: u.follower_count as number, reachBlocked: u.reach_blocked === 1 })) });
  });

  route("POST", "/api/admin/reach/:username", true, async ({ req, me, params }) => {
    mustBeAdmin(me);
    const target = userByName(decodeURIComponent(params[0]));
    if (!target) throw new HttpError(404, "No encontramos a esa persona");
    const b = await body(req);
    db.query("UPDATE users SET reach_blocked = ? WHERE id = ?").run(b.blocked ? 1 : 0, target.id);
    return json({ ok: true, user: publicUser(userById(target.id)!, me) });
  });

  // ---------- parte informativa: avisos de la cuenta oficial "Shuji" (los escribe la administración) ----------
  const noticeView = (r: Row) => ({ id: r.id, title: r.title, body: r.body, link: r.link || null, pinned: r.pinned === 1, at: r.created_at });
  function parseNoticeLink(raw: unknown): string {
    const urlText = typeof raw === "string" ? raw.trim() : "";
    if (!urlText) return "";
    let u: URL;
    try {
      u = new URL(/^[a-z]+:\/\//i.test(urlText) ? urlText : "https://" + urlText);
    } catch {
      throw new HttpError(400, "Revisa el enlace: no parece una dirección válida");
    }
    if (u.protocol !== "https:" && u.protocol !== "http:") throw new HttpError(400, "Solo se pueden enlazar direcciones web (https)");
    if (!u.hostname.includes(".") || u.toString().length > 300) throw new HttpError(400, "Revisa el enlace: no parece una dirección válida");
    return u.toString();
  }
  route("GET", "/api/notices", true, () => {
    const rows = db.query("SELECT * FROM notices ORDER BY pinned DESC, created_at DESC LIMIT 30").all() as Row[];
    return json({ notices: rows.map(noticeView) });
  });
  route("GET", "/api/admin/notices", true, ({ me }) => {
    mustBeAdmin(me);
    const rows = db.query("SELECT * FROM notices ORDER BY pinned DESC, created_at DESC LIMIT 100").all() as Row[];
    return json({ notices: rows.map(noticeView) });
  });
  route("POST", "/api/admin/notices", true, async ({ req, me }) => {
    mustBeAdmin(me);
    const b = await body(req);
    const title = text(b.title, 80);
    const bodyText = text(b.body, 500);
    if (!title || !bodyText) throw new HttpError(400, "Escribe un título y un texto");
    const link = parseNoticeLink(b.link);
    const id = db.query("INSERT INTO notices (title, body, link, created_at) VALUES (?, ?, ?, ?)").run(title, bodyText, link, Date.now()).lastInsertRowid as number;
    return json({ notice: noticeView(db.query("SELECT * FROM notices WHERE id = ?").get(id) as Row) }, 201);
  });
  route("PATCH", "/api/admin/notices/:id", true, async ({ req, me, params }) => {
    mustBeAdmin(me);
    const row = db.query("SELECT * FROM notices WHERE id = ?").get(Number(params[0])) as Row | null;
    if (!row) throw new HttpError(404, "No encontramos ese aviso");
    const b = await body(req);
    const title = b.title !== undefined ? text(b.title, 80) : row.title;
    const bodyText = b.body !== undefined ? text(b.body, 500) : row.body;
    if (!title || !bodyText) throw new HttpError(400, "Escribe un título y un texto");
    const link = b.link !== undefined ? parseNoticeLink(b.link) : row.link;
    const pinned = typeof b.pinned === "boolean" ? (b.pinned ? 1 : 0) : row.pinned;
    db.query("UPDATE notices SET title = ?, body = ?, link = ?, pinned = ? WHERE id = ?").run(title, bodyText, link, pinned, row.id);
    return json({ notice: noticeView(db.query("SELECT * FROM notices WHERE id = ?").get(row.id) as Row) });
  });
  route("DELETE", "/api/admin/notices/:id", true, ({ me, params }) => {
    mustBeAdmin(me);
    const r = db.query("DELETE FROM notices WHERE id = ?").run(Number(params[0]));
    if (!r.changes) throw new HttpError(404, "No encontramos ese aviso");
    return json({ ok: true });
  });
}
