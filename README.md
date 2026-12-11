# App social (nombre provisional: M.A)

Primera parte de la app: **cuentas, perfil personalizable y chat 1 a 1 en tiempo real**.
Es una aplicación web instalable (PWA) con un servidor propio. No usa librerías externas:
solo [Bun](https://bun.sh) (servidor, base de datos SQLite, WebSocket y contraseñas) y JavaScript moderno en el navegador.

## En Windows (doble clic)

- `iniciar.bat`: instala Bun si falta, crea personas de ejemplo la primera vez y arranca la app. Abre `http://localhost:3000`.
- Desde el móvil o la tablet (misma wifi): usa la dirección "En tu móvil o tablet" que sale en la ventana.
- `probar.bat`: ejecuta las 78 pruebas automáticas.
- Usuarios de ejemplo: `marcos.vidal`, `ana.lopez`, `daniel.r`, contraseña `demo-password-1`.

Instalar como app (PWA) solo funciona en `localhost` o con HTTPS; por la red local la app se usa desde el navegador.

## Cómo arrancarla

```bash
bun run seed     # opcional: crea personas y un chat de ejemplo (contraseña: demo-password-1)
bun run start    # abre http://localhost:3000
bun test         # pruebas automáticas del servidor
```

Variables opcionales: `PORT` (3000 por defecto) y `DB_PATH` (donde se guarda la base de datos, `data/app.db` por defecto).

## Qué incluye ahora

- Registro, entrada y salida. Contraseñas con argon2, sesión en cookie `HttpOnly`.
- Perfil: nombre, "sobre ti", portada animada (aurora, ondas, partículas), color y marco de la foto.
- Buscar personas y ver su perfil.
- Chat 1 a 1 en tiempo real: mensajes, "escribiendo…", "Visto", en línea / última vez, mensajes sin leer.
- Privacidad (Perfil → Privacidad): mostrar en línea y última vez, confirmación de lectura, quién ve el perfil completo y modo fantasma. Si ocultas algo, tampoco ves lo mismo de los demás.
- Visitas a tu perfil (Perfil → Visitas), con modo fantasma para mirar sin dejar rastro.
- Niveles: cada persona sube de nivel hablando (1 punto por mensaje, con tope diario por conversación); cada pareja tiene su nivel de vínculo y su racha de días. El nivel 3 desbloquea el marco Órbita. Nada se compra.
- Mascota compartida de cada pareja: nace al hablar los dos el mismo día y crece con la mejor racha (huevo, cría, joven, grande, legendaria y mítica a los 100 días). Cambia de ánimo según si habéis hablado hoy, se le pone nombre, se viste en cinco partes (sombrero, cara, cuello, espalda y mano, más de 30 prendas) y hace acciones (saludar, saltar, bailar, girar, corazones, destellos) que la otra persona ve al instante. Todo se desbloquea con el nivel del vínculo o la racha, nunca con dinero. Su color y el del nivel cambian según el tiempo que lleváis hablando: plata, cian, verde, índigo, violeta y, al año, un degradado.
- Denunciar y bloquear: desde el perfil o el menú "⋯" del chat, o manteniendo pulsado un mensaje recibido. La denuncia es privada (la otra persona no lo sabe); el bloqueo corta mensajes, visitas y búsquedas en ambos sentidos y se deshace en Perfil → Bloqueados.
- Foto de perfil (Perfil → Editar): se recorta en cuadrado y se reduce en tu dispositivo; el servidor solo acepta PNG, JPG o WebP reales (se comprueban los bytes, no el nombre), hasta 512 KB y 1024 píxeles, con límite de 10 cambios por hora. Respeta la privacidad del perfil y los bloqueos.
- Grupos estilo Discord (pestaña Grupos): se crean con icono, color y portada, se entra con código o enlace, tienen nivel propio y por miembro, y avisos con animación al entrar, salir y subir de nivel. El dueño puede nombrar administradores; dueño y admins crean insignias propias (nombre, símbolo y color) y las dan o quitan con animación; los admins pueden expulsar a miembros.
- Logros: insignias y niveles de grupo se ven en la lista de miembros y en el perfil (solo de grupos que compartís). Cada persona los muestra u oculta (Perfil → Privacidad o el botón del propio perfil).
- Comunidades: un grupo con muchas personas (50 por defecto; `GROUP_VERIFY_AT` lo cambia) se verifica ✓ y su dueño puede publicarlo en Comunidades para que cualquiera entre sin código. Las personas con Premium pueden «mejorar» comunidades (máx. 2 a la vez; 2, 5 y 10 mejoras = niveles 1, 2 y 3): portada Nebulosa, marco animado y resplandor. Solo estilo, sin ventajas. Los grupos se pueden denunciar.
- Estilo del perfil: efectos animados sobre la portada (Destellos, Corazones, Nieve y, con Premium, Luciérnagas, Brasas y Galaxia), hasta 5 stickers animados (se añaden más en `server/extras.ts` → `STICKERS`) y la nota (Perfil → Mi nota): texto de 60 letras con @menciones (la persona recibe aviso), canción con título, artista y enlace permitido (Spotify, YouTube, Apple Music, SoundCloud, Deezer, Tidal) con ecualizador, y un GIF subido (hasta 700 KB y 480 px). Dura 24 horas y aparece arriba en Chats.
- Premium opcional y regalable (en modo prueba, sin cobro real) y registro de errores de la app (`errores.bat`).
- Se adapta a móvil, tablet y ordenador (en ordenador, la lista de chats queda fija a un lado).
- Diseño oscuro moderno basado en el esquema del prototipo, con animaciones y soporte de "reducir movimiento".

## Qué falta (lo iremos sumando poco a poco)

Más estilos por nivel, elegir quién ve tu racha, panel para revisar denuncias, portadas propias y fotos en mensajes,
publicaciones e historias, stickers de moda (tú los añadirás), buscador de GIF (necesita una clave externa), mensajes de voz,
llamadas, cobro real de Premium (Google Play Billing), panel para revisar denuncias de personas y de grupos.

## Estructura

```
server/app.ts     servidor: cuentas, perfil, chat, WebSocket, archivos estáticos
server/groups.ts  grupos, admins, insignias, verificación, mejoras  ·  server/premium.ts  Premium
server/extras.ts  efectos, stickers y notas del perfil  ·  server/errores.ts  registro de errores
server/index.ts   arranque     ·  server/seed.ts  datos de ejemplo
web/              la app (index.html, css/app.css, js/*.js, manifest, icono)
tests/api.test.ts pruebas automáticas
data/             base de datos (no se sube a git)
```

## Notas de seguridad

- Todo el texto de personas se pinta con `textContent`, nunca como HTML.
- Límite de intentos de acceso y de envío de mensajes; las peticiones de otro origen se rechazan.
- Para publicarla en internet hace falta servirla con HTTPS (la cookie ya se marca `Secure` automáticamente tras un proxy HTTPS).
- El nombre "M.A" es provisional y se cambia en `web/js/dom.js`, `web/index.html` y `web/manifest.webmanifest`.

## Publicación
Esta carpeta es la fuente de toda la app. El camino hacia la Play Store está en `PUBLICAR.md`.
