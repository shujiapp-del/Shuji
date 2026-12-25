# Shuji

App social (chat, publicaciones, historias, grupos estilo Discord y perfiles con personalidad),
hecha como aplicación web instalable (PWA) con servidor propio. Sin librerías externas: solo
[Bun](https://bun.sh) (servidor, base de datos SQLite, WebSocket y contraseñas) y JavaScript
moderno en el navegador, sin paso de compilación.

## En Windows (doble clic)

- `iniciar.bat`: instala Bun si falta, crea personas de ejemplo la primera vez y arranca la app. Abre `http://localhost:3000`.
- Desde el móvil o la tablet (misma wifi): usa la dirección "En tu móvil o tablet" que sale en la ventana.
- `probar.bat`: ejecuta las pruebas automáticas del servidor.
- `errores.bat`: muestra el registro de errores de la app. `metrics.bat`: muestra sus métricas.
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

- **Cuentas**: registro, entrada y salida, contraseñas con argon2, sesión en cookie `HttpOnly`, borrar la cuenta y todos sus datos.
- **Perfil**: nombre, bio, portada animada, color y marco de foto, nota de 24 horas (texto, canción enlazada, GIF), efectos y stickers sobre la portada, enlaces, propósito de cuenta (negocios, música, gaming, deportes), vitrina de logros, visitas con modo fantasma.
- **Chat 1 a 1**: mensajes en tiempo real, "escribiendo…", enviado/entregado/visto, en línea/última vez, notas de voz, responder a un mensaje concreto (cita, deslizar para responder) y reacciones rápidas (❤️😂😮😢🔥👍, doble toque = ❤️), llamadas de voz, fondo de chat personalizado, mascota de pareja (nace, crece y se viste según la racha hablando).
- **Publicaciones y feed**: fotos, vídeo o solo texto, reacciones, comentarios, republicar, guardar, archivar, hashtags, "no me interesa", denunciar.
- **Historias**: foto, vídeo o texto; encuestas, preguntas y cuenta atrás interactivas; archivo de 24 horas en adelante, ocultar a personas concretas, compartir publicaciones como historia.
- **Grupos** (estilo Discord): canales de texto y de voz, categorías, roles e insignias propias, hilos, fijar mensajes, comunidades verificadas y mejoras (boosts) de estilo, código/enlace de invitación, moderación (expulsar, silenciar, denunciar).
- **Premium**: niveles con ventajas de estilo (en modo prueba, sin cobro real), regalo de Premium a otra persona.
- **Seguridad y convivencia**: bloquear y denunciar (perfiles, mensajes, publicaciones, historias, grupos), mensajes anónimos opcionales, panel de administración para revisar denuncias y gestionar cuentas oficiales/verificadas/destacadas.
- **Notificaciones**: en la app y por push (web push con VAPID).
- Se adapta a móvil, tablet y ordenador (en ordenador, la lista de chats/navegación queda fija a un lado).
- Diseño moderno (Instagram/iOS), con animaciones y soporte de "reducir movimiento"; funciona sin conexión (service worker).

## Qué falta (lo iremos sumando poco a poco)

- Cobro real de Premium (Google Play Billing): hoy Premium está en modo prueba, sin cobro.
- Recuperación de contraseña por correo y verificación en dos pasos.
- Cifrado de extremo a extremo de los mensajes.
- Servidor TURN para que las llamadas funcionen con redes muy restrictivas.

Ver `claude/plan-y-pendientes.md` (documentos del Proyecto Shuji) para el orden previsto y el historial.

## Estructura

```
server/app.ts       cuentas, perfil, chat, publicaciones, historias, WebSocket, archivos estáticos
server/groups.ts    grupos, canales, roles, insignias, verificación, mejoras
server/posts.ts     publicaciones y feed   ·  server/stories.ts  historias
server/premium.ts   Premium                ·  server/promotion.ts  promoción de grupos/comunidades
server/anon.ts      mensajes anónimos      ·  server/push.ts  notificaciones push
server/catalog.ts   catálogo de stickers/efectos/decoraciones (con niveles 0/1/2)
server/extras.ts    efectos, stickers y notas del perfil
server/backgrounds.ts  fondos personalizados (chat/grupo/perfil)
server/songlinks.ts enlaces de canción permitidos (lista blanca)
server/metrics.ts   métricas  ·  server/errores.ts  registro de errores
server/index.ts     arranque  ·  server/seed.ts  datos de ejemplo
web/                la app (index.html, css/app.css, js/*.js, manifest, iconos)
tests/api.test.ts   pruebas automáticas del servidor
data/                base de datos y medios subidos (no se sube a git; se crea al arrancar)
```

## Notas de seguridad

- Todo el texto de personas se pinta con `textContent`, nunca como HTML.
- Límite de intentos de acceso y de envío de mensajes; las peticiones de otro origen se rechazan.
- Para publicarla en internet hace falta servirla con HTTPS (la cookie ya se marca `Secure` automáticamente tras un proxy HTTPS).

## Publicación

Esta carpeta es la fuente de toda la app. El camino hacia la Play Store está en `PUBLICAR.md`.
El historial de trabajo, lecciones aprendidas y plan de pendientes viven en los documentos del
Proyecto Shuji en Claude (`claude/00-resumen-y-instrucciones.md` es la puerta de entrada).
