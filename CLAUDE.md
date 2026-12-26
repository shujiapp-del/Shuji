# Shuji — reglas de trabajo para Claude Code

**Antes de tocar una pantalla, lee `docs/especificacion-diseno.md`**: es lo que pidió la persona, con medidas. Manda sobre cualquier idea nueva.

Este archivo se lee antes de tocar el código. Las reglas del proyecto (contexto completo,
qué es Shuji, historial, pendientes) viven en los documentos del Proyecto Shuji en Claude
(`00-resumen-y-instrucciones.md` es la puerta de entrada allí) — léelos también.

## Constitución de diseño (ley obligatoria, pedida el 15-dic-2026)

1. **Estética única**: toda pantalla, botón, tarjeta o ventana nueva sigue el estilo visual
   de Instagram moderno + Apple iOS actual: fondos puros (`#000000` oscuro / `#FFFFFF`
   claro), bordes ultrafinos (1px), cristal translúcido (`backdrop-blur`), iconos lineales
   uniformes (Lucide, `strokeWidth 1.75`), cuadrícula de espaciado de 8px.
2. **Prohibido lo antiguo o raro**: nada de formularios de bordes gruesos, cajas grises
   cuadradas de web antigua, botones de colores chillones desordenados o iconos extraños.
   Si no parece hecho por el equipo de Instagram o WhatsApp en 2026, se rehace antes de
   entregarlo.
3. **Autoverificación visual obligatoria**: antes de dar por terminado cualquier cambio
   visual, abrirlo con Playwright en móvil y escritorio (oscuro y claro), comprobar que es
   simétrico, limpio y moderno, y corregir cualquier defecto antes de avisar.

**Nota activa, sin resolver todavía (ver aviso en el chat del 15-dic):** esta constitución,
leída al pie de la letra ("si no parece hecho por el equipo de Instagram o WhatsApp, está
mal"), choca con una regla ya fijada en `00-resumen-y-instrucciones.md`: *"Se toman ideas y
mecánicas de apps grandes, reinterpretadas 'a nuestro modo' — nunca copia exacta de diseño,
nombre o imagen"* — regla que nació, en parte, de que la propia persona pidió corregir una
pantalla (Explorar) por sentirse "copiada" de X. También afecta al tema visual del chat de
grupo (deliberadamente distinto, estilo Discord) y a la paleta de colores por comunidad.
No aplicar la letra más extrema de la regla 2 hasta que esto se hable con la persona.
