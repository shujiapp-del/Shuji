# Cómo llegar a la Play Store

Esta carpeta es la fuente de la app: todo lo que se hace se guarda aquí. Este documento recoge el camino hacia la Play Store para tenerlo claro desde el principio. Se actualiza cuando cambie algo.

## La idea
La app es una web instalable (PWA). Para la Play Store se envuelve en una pequeña app de Android (Trusted Web Activity) que abre la web a pantalla completa. Así hay una sola base de código para móvil, tablet y ordenador.
Más adelante, si hiciera falta algo que la web no permite bien (por ejemplo, llamadas o notificaciones avanzadas), se puede pasar a una app nativa sin perder lo hecho.

## Lo que hace falta (en este orden)
1. **Alojamiento con HTTPS.** El servidor (`server/`) debe estar encendido siempre en internet, con dirección propia y HTTPS. El portátil no sirve para eso. Hará falta un alojamiento que ejecute Bun con disco persistente para la base de datos (`data/app.db`) y copias de seguridad.
2. **Nombre definitivo**: ya decidido y aplicado en todo el código (**Shuji** — `web/manifest.webmanifest`, `web/index.html`, `web/js/dom.js`, `package.json`). Comprobado contra marcas registradas y nombres de apps existentes (ver `claude/aprendizajes-y-errores.md`, sección "Nombres y marcas"); queda registrar el dominio y el nombre en la propia ficha de Play Console al llegar a ese punto.
3. **Calidad de la PWA:** manifiesto, iconos (hecho), funcionamiento sin conexión (hecho), rendimiento. Revisar con Lighthouse cuando esté en HTTPS.
4. **Cuenta de desarrollador de Google Play.** Tiene un pago único; comprobar el importe actual al crearla.
5. **Envolver la web en Android con Bubblewrap:** instalar la herramienta con npm, generar el proyecto a partir de la dirección del manifiesto (`bubblewrap init --manifest=<dirección>`) y construir el paquete (`bubblewrap build`).
6. **Clave de firma:** guardarla en lugar seguro y con copia. Si se pierde, no se pueden publicar actualizaciones.
7. **Digital Asset Links:** publicar `/.well-known/assetlinks.json` en la web con el nombre del paquete y la huella de la clave de firma de Google Play (la de "firma de aplicaciones" de Play Console, no la de subida). Debe servirse como `application/json`. Si falla, Chrome muestra una barra azul y la app parece un marcador.
8. **Ficha en Play Console:** textos, iconos, capturas, política de privacidad, formulario de seguridad de los datos, clasificación de contenido.
9. **Prueba cerrada:** para cuentas personales nuevas, Google suele pedir un grupo de probadores (unos 12) durante unos 14 días seguidos antes de pasar a producción. Comprobar la regla vigente al llegar a este punto. Conviene ir reuniendo gente de confianza con tiempo.
10. **Producción.**

## Lo que la app necesita antes de abrirse a todo el mundo
- **Denunciar y bloquear:** al haber contenido de usuarios, hay que poder denunciar mensajes, perfiles y contenido, y bloquear personas. Google Play lo pide para apps con contenido generado por usuarios (comprobar la política vigente).
- **Protección de menores y moderación activa**: hecho el bloqueo/denuncia y el panel de revisión (ver tabla abajo); falta sobre todo moderación con más gente y reglas de comunidad más detalladas antes de abrir a desconocidos sin invitación.
- **Política de privacidad y condiciones de uso** en español, claras y reales: qué datos se guardan (usuario, nombre, mensajes, estado), para qué y cómo se borran. Opción de borrar la cuenta y todos sus datos.
- **Pagos (Premium y regalos):** Google exige su sistema de pagos (Play Billing) para vender bienes digitales dentro de una app de la Play Store. Definir precios y diseño antes de montarlo.
- **Seguridad en producción:** HTTPS obligatorio (la cookie ya sale con `Secure` tras HTTPS), copias de seguridad, límites de tamaño y de ritmo, registros de errores, actualización de dependencias (Bun).
- **Escala:** SQLite en un solo servidor vale para empezar. Si la app crece, se pasa a una base de datos de servidor sin cambiar la interfaz.

## Estado de cada punto
| Punto | Estado |
|---|---|
| PWA con manifiesto e iconos | Hecho |
| Funciona sin conexión | Hecho |
| Cuentas, perfil, chat, privacidad, visitas | Hecho |
| Publicaciones, feed, historias | Hecho (primera versión) |
| Alojamiento con HTTPS | Pendiente |
| Nombre definitivo | Hecho (Shuji, aplicado en todo el código) |
| Denunciar y bloquear | Hecho, con panel de administración para revisar denuncias (`web/js/views-admin.js`, `/api/admin/reports`) |
| Política de privacidad y condiciones | Hecho (`web/privacidad.html`, `web/terminos.html`) — revisar con una persona con formación legal antes de publicar |
| Borrar cuenta y datos | Hecho (`DELETE /api/me`, con confirmación de contraseña) |
| Grupos, comunidades, insignias, notas y efectos de perfil | Hecho (canales de texto/voz, roles, hilos, mejoras); el panel de administración cubre denuncias de grupos también |
| Premium y regalos | En modo prueba: no cobra. Falta Google Play Billing (en el servidor, llamar a `grantPremium` tras validar la compra) |
| Copias de seguridad | Hecho en el propio equipo: una al día en `data/copias` (últimas 7) con fotos y vídeos. Para recuperar: parar la app, cambiar `data/app.db` por la copia (borrando `app.db-wal` y `app.db-shm`) y volver a abrir. Falta llevarlas a otro sitio cuando haya servidor |
| Cambiar y recuperar la contraseña | Hecho (`server/account.ts`): código de recuperación de un solo uso, sin correo |
| Registro de errores y métricas | Hecho (`errores.bat`, `metrics.bat`) |
| Cuenta de Google Play y Bubblewrap | Pendiente |

Este estado se revisa junto con `claude/plan-y-pendientes.md` (documentos del Proyecto Shuji), que lleva el detalle fino de qué queda de cada apartado.

## Fuentes
- Google, "List your Progressive Web App in Google Play": https://chromeos.dev/en/publish/pwa-in-play
- Experiencia real de una publicación como TWA (problemas con la huella y el requisito de probadores): https://dev.to/markusbnet/how-i-shipped-my-pwa-to-google-play-as-a-twa-and-what-actually-went-wrong-392j
