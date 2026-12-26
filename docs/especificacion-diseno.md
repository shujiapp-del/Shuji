# Especificación de diseño escrita por la persona (15-dic-2026)

Texto literal de los tres encargos adjuntados en el chat. **Se lee antes de tocar cualquier pantalla.** Donde choque con una idea nueva de Claude, manda esto.

Imágenes de ejemplo que también envió: perfil de Instagram en oscuro (avatar a la izquierda con «+» azul, cifras centradas en tres columnas, nombre y biografía debajo, botón, destacadas, pestañas y cuadrícula), perfil de TikTok, editor de vídeo de TikTok y una idea de pantalla de entrada (pestañas Entrar / Crear cuenta, campos sin caja alrededor).

## 1. Sistema visual de toda la app

Usa las habilidades `frontend-design` y `Playwright` para aplicar un **Sistema de Diseño Visual idéntico en calidad, proporciones y elegancia a Instagram moderno** en toda la aplicación (Feed, Perfil, Explorar y Menús).

El objetivo es que abrir la aplicación dé gusto visualmente: limpia, sin ruido, con jerarquía perfecta y protagonismo total para las fotos y videos.

APLICA ESTAS 6 REGLAS ESTÉTICAS EXACTAS EN TODA LA APP:

1. **PALETA DE COLORES PURA Y CONTRASTE PERFECTO:**
   - **Modo Oscuro (OLED puro):** Fondo principal negro absoluto (`#000000`), superficies/modales en gris carbón sutil (`#121212` y `#262626`), bordes ultrafinos (`1px solid #262626`) y texto blanco nítido (`#F5F5F5`) con metadatos en gris suave (`#A8A8A8`).
   - **Modo Claro:** Fondo blanco puro (`#FFFFFF`), superficies en gris muy suave (`#FAFAFA` y `#EFEFEF`), bordes finos (`1px solid #DBDBDB`) y texto negro carbón (`#0F0F0F`).
   - **Acentos mínimos:** El color solo vive en las fotos/videos de los usuarios, en el anillo degradado de historias activas (ámbar-rosa-violeta sutil) y en el corazón rojo vibrante (`#FF3040`) al dar like. Cero botones de colores estridentes por toda la pantalla.

2. **TARJETAS DEL FEED SIN BORDES PESADOS (ESTILO INSTAGRAM ACTUAL):**
   - Elimina cajas con sombras gruesas o marcos toscos alrededor de cada publicación.
   - Usa diseño de ancho completo limpio separado solo por una línea divisoria finísima (`1px`) o aire respirable:
     - **Cabecera del post (`h-14`):** Avatar circular de `32px` (con anillo de historia si tiene una activa), nombre de usuario en negrita (`14px`) + insignia de verificado limpia + ubicación sutil debajo (`12px`), y el botón de tres puntos (`...`) perfectamente alineado a la derecha.
     - **Contenido visual:** Foto o video de borde a borde (`w-full`) con proporción estricta (`4:5` vertical o `1:1` cuadrado) y `object-cover` sin cortes raros. Si es carrusel, puntos indicadores minimalistas centrados abajo y contador discreto (`1/5`) tipo píldora translúcida arriba a la derecha.
     - **Barra de acciones (`h-11`):** Iconos finos de trazo uniforme (`24px`, grosor `1.75px`): **Corazón**, **Burbuja de comentario** y **Avión de compartir** juntos a la izquierda con separación exacta (`gap-4`), y **Marcador de guardar** solo en el extremo derecho.
     - **Pie del post:** Contador de *"Me gusta"* en negrita (`14px`), descripción limpia con `@menciones` y `#hashtags` en tono azul sutil, enlace gris *"Ver los X comentarios"* y marca de tiempo discreta (`12px` gris).

3. **BARRA DE HISTORIAS SUPERIOR FLUIDA:**
   - Avatares circulares de `64px` perfectamente alineados en fila horizontal con scroll suave, anillo degradado fino (`2px`) con separación interna blanca/negra (`2px`) alrededor de la foto, y nombre de usuario truncado limpiamente abajo (`12px`).

4. **NAVEGACIÓN INFERIOR MINIMALISTA (ESTILO APP NATIVA):**
   - Barra fija inferior (`h-12` o `h-14`) con efecto cristal translúcido (`backdrop-blur-md`) y borde superior de `1px`: únicamente **5 iconos limpios y simétricos** sin textos largos debajo: **Inicio (Casa)**, **Explorar (Lupa)**, **Crear (`+` en cuadrado redondeado)**, **Videos/Reels (Claqueta/Play)** y **Perfil (Avatar circular)**.

5. **TIPOGRAFÍA Y ICONOGRAFÍA COHESIVA:**
   - Usa tipografía geométrica limpia tipo sistema (`Inter` o `-apple-system`), pesos bien diferenciados (`600 SemiBold` para nombres y números, `400 Regular` para textos) y exactamente la misma librería de iconos lineales (`Lucide` con `strokeWidth={1.75}`) en toda la app.

6. **ANIMACIONES SEDOSAS (MICRO-INTERACCIONES):**
   - Al hacer doble toque en una imagen, aparece un corazón blanco/rojo con rebote elástico suave (`spring`) en el centro y desaparece con fluidez.
   - Al abrir comentarios o el menú `...`, desliza una hoja inferior (Bottom Sheet) con bordes superiores redondeados (`rounded-t-2xl`), tirador superior gris (`w-10 h-1 rounded-full`) y fondo oscurecido suave detrás.

EJECUCIÓN:
Aplica este sistema de diseño globalmente en los estilos y componentes principales, verifica con `Playwright` en modo claro y modo oscuro que cada pantalla tenga la armonía, simetría y limpieza de Instagram, y corrige cualquier elemento que desentone.


## 2. Perfil

ELIMINA Y RECONSTRUYE POR COMPLETO LA PANTALLA DEL PERFIL Y EL MODAL DE "EDITAR PERFIL". 
Lo que hay ahora se ve antiguo, desalineado y no cumple con nuestra Constitución de Diseño. 

Usa las habilidades `frontend-design` y `Playwright` para rehacer el perfil con la estética exacta, limpia, simétrica y elegante de **Instagram actual**, añadiendo los detalles modernos que hacen que dé gusto verlo y editarlo:

---

### 1. CABECERA DEL PERFIL (ESTRUCTURA EXACTA DE INSTAGRAM MODERNO)
- **Barra superior minimalista (`h-12`):** Nombre de usuario en negrita (`18px`) + insignia de verificado limpia (si aplica) + flecha discreta para cambiar de cuenta a la izquierda; y a la derecha exactamente dos iconos lineales (`24px`, `strokeWidth 1.75`): botón `+` para crear contenido y menú de tres líneas (`≡`) para ajustes/archivados.
- **Bloque principal simétrico:**
  - **Izquierda:** Avatar circular grande (`86px`) con anillo degradado sutil si tiene historia activa, y un pequeño botón `+` azul/blanco limpio en la esquina inferior derecha del avatar para añadir nota o historia rápida.
  - **Derecha:** Las 3 métricas perfectamente centradas y alineadas en columnas iguales: **Publicaciones**, **Seguidores**, **Seguidos** (número en negrita `17px` arriba, etiqueta limpia `13px` debajo).
- **Biografía y enlaces limpios:**
  - Nombre real en negrita (`14px`), categoría o insignia discreta en gris (`13px`), biografía bien espaciada (máx. 3-4 líneas con enlaces y `@menciones` resaltados) y enlace principal con icono sutil de clip.
  - Si tiene canción fijada en el perfil (estilo Instagram/TikTok moderno), mostrar una píldora minimalista con carátula mini y botón play/pause discreto.
- **Fila de botones principales simétricos (`h-9`, separación `gap-2`):**
  - En mi propio perfil: **[Editar perfil]** y **[Compartir perfil]** (que abre una tarjeta QR estética para compartir) exactamente del mismo ancho (`flex-1`), con fondo sutil (`#262626` en oscuro / `#EFEFEF` en claro), esquinas redondeadas (`rounded-lg`) y tipografía semi-negrita (`14px`).
  - En perfil ajeno: **[Seguir / Siguiendo]** + **[Mensaje]**.

### 2. HISTORIAS DESTACADAS (HIGHLIGHTS) ESTILO INSTAGRAM
- Fila horizontal limpia debajo de los botones con círculos de `62px`, borde fino de `1px`, portada personalizada y título corto centrado abajo (`12px`), más el botón circular `+ Nuevo` al final para crear una destacada desde historias archivadas.

### 3. BARRA DE PESTAÑAS Y CUADRÍCULA PERFECTA
- **Barra de pestañas (`h-11`) con indicador deslizante fino (`1.5px`) abajo:**
  1. **Cuadrícula** (todas las publicaciones)
  2. **Videos / Reels** (con icono de claqueta/play y contador de reproducciones discreto abajo a la izquierda de cada miniatura)
  3. **Reposts** (contenido reposteado o citado)
  4. **Guardados / Etiquetados**
- **Cuadrícula matemática:** 3 columnas exactas, separación uniforme `gap-0.5` (`2px`), proporción `aspect-[4/5]` con `object-cover` centrado.
- **Iconos de esquina impecables (`top-2 right-2`, `16px` blancos con sombra suave):** Solo icono minimalista de *Chincheta* para posts fijados (hasta 3), *Carrusel* o *Video*. Cero letras encima de las fotos.

### 4. NUEVO SISTEMA MODERNO DE "EDITAR PERFIL" (ADIÓS FORMULARIO ANTIGUO)
- Al pulsar **[Editar perfil]**, elimina ese formulario viejo y abre una vista limpia y moderna estilo **Instagram / iOS actual** con guardado instantáneo y vista previa en tiempo real:
  - **Cambio de foto y avatar:** Tocar la foto de perfil abre una hoja inferior limpia para subir foto nueva, recortarla en círculo perfecto con zoom táctil o eliminarla.
  - **Filas limpias y modernas (sin cajas cuadradas feas):** Campos claros y bien espaciados para **Nombre**, **Nombre de usuario** (con validación instantánea de disponibilidad), **Pronombres**, **Biografía** (con contador de 150 caracteres), **Enlaces** (permitiendo añadir múltiples enlaces con título), **Música del perfil** (buscador rápido de canción) y **Categoría / Insignia**.
  - **Privacidad y apariencia:** Interruptor moderno estilo iOS para *Cuenta privada* y acceso directo a *Personalizar cuadrícula* (reordenar posts fijados fácilmente).

EJECUCIÓN:
Reemplaza tanto el perfil como la pantalla de edición por completo, verifica con `Playwright` en móvil y escritorio (modo oscuro y claro) que la alineación, proporciones y botones sean idénticos en elegancia a Instagram moderno, y asegúrate de que no quede ni un solo elemento antiguo.


## 3. Editar perfil

PARA Y BORRA POR COMPLETO LA PANTALLA / MODAL DE "EDITAR PERFIL". 
Lo que has hecho está todo pegado, sin espacios, feo y parece una web antigua de hace 15 años. NO lo intentes parchear: elimínalo y constrúyelo desde cero siguiendo exactamente el diseño y las funciones reales de **Instagram + Apple iOS actual**.

Usa las habilidades `frontend-design` y `Playwright` para hacerlo perfecto hasta el último píxel:

---

### 1. ESTRUCTURA VISUAL Y ESPACIADO (PROHIBIDO QUE ESTÉ PEGADO)
- **Pantalla completa dedicada en móvil / Modal amplio y respirable en escritorio (`max-w-[540px]`):** Con fondo puro (`#000000` en oscuro / `#FFFFFF` en claro) y mucho aire entre secciones (`py-6`, `gap-6`). Nada puede tocarse ni verse amontonado.
- **Cabecera fija limpia (`h-14`, `px-4`, borde inferior `1px` sutil):**
  - Izquierda: Botón de texto limpio **"Cancelar"** (o flecha atrás).
  - Centro: Título **"Editar perfil"** en negrita (`16px`).
  - Derecha: Botón **"Listo" / "Guardar"** en azul vibrante (`#0095F6`, `font-semibold`), desactivado sutilmente si aún no has cambiado nada y activo al editar.

### 2. SECCIÓN DE FOTO Y AVATAR (CENTRADA Y CON AIRE)
- Bloque superior centrado con espacio generoso arriba y abajo (`py-6 flex flex-col items-center gap-3`):
  - **Avatar circular grande (`92px`)** con borde ultrafino sutil.
  - Debajo, botón de texto limpio en azul (`#0095F6`, `14px`, `font-semibold`): **"Editar foto o avatar"**.
  - Al tocarlo, despliega una hoja inferior (Bottom Sheet) moderna con iconos claros: **Elegir de la galería** (con recortador circular táctil y zoom suave), **Crear avatar / Sticker** y **Eliminar foto actual** (en rojo suave).

### 3. CAMPOS DE EDICIÓN MODERNOS (ESTILO INSTAGRAM / iOS, CERO CAJAS FEAS PEGADAS)
- **Prohibido usar cajas grises con bordes gruesos pegadas unas a otras.**
- Usa el diseño de filas limpias con etiqueta fija a la izquierda (`w-28`, `15px`) y valor editable a la derecha separado por una línea finísima (`1px`) con buen relleno vertical (`py-3.5 px-4`), o grupos redondeados estilo iOS (`rounded-2xl` con fondo `#121212` / `#F7F7F7` y separación `gap-5` entre bloques):
  1. **Nombre:** Campo limpio para el nombre visible.
  2. **Nombre de usuario (`@`):** Con comprobación instantánea (icono verde limpio si está disponible o aviso claro en rojo si ya existe).
  3. **Pronombres:** Selector rápido mediante píldoras limpias (opcional).
  4. **Biografía:** Área de texto limpia con salto de línea, soporte de `@menciones` y `#hashtags`, y contador discreto abajo a la derecha (`0 / 150`).
  5. **Enlaces (Gestor real estilo Instagram):** Fila que muestra *"Añadir enlaces"* o el número de enlaces activos; al tocar, abre sub-vista limpia para añadir múltiples enlaces (Web, YouTube, TikTok, etc.) con título personalizado y reordenarlos.
  6. **Música del perfil:** Fila con icono de nota musical para elegir o cambiar la canción destacada en el perfil (con vista previa de reproducción).
  7. **Categoría / Insignia:** Selector limpio (ej. *Creador digital*, *Deportista*, *Artista*, *Gamer*, *Ocultar*).

### 4. INTERRUPTORES Y AJUSTES MODERNOS DEL PERFIL (ESTILO iOS)
- Debajo de los datos, añade un bloque separado (`mt-6`) con **interruptores deslizantes reales estilo iOS** (`w-11 h-6 rounded-full` suaves, nunca checkboxes cuadrados viejos):
  - **Cuenta privada:** Interruptor suave con explicación breve debajo (*"Solo tus seguidores aprobados podrán ver tus fotos y videos"*).
  - **Mostrar estado de actividad:** Interruptor para mostrar el punto verde en línea en el chat.
  - **Mostrar insignia de suscriptor / hilos:** Interruptor limpio.

### 5. VERIFICACIÓN OBLIGATORIA CON PLAYWRIGHT
- Abre la vista de **"Editar perfil"** con `Playwright` en móvil (`390x844`) y escritorio (`1440x900`).
- Comprueba visualmente que hay **espacio generoso entre cada fila**, que ningún texto se monta ni se pega, que los botones *"Cancelar"* y *"Listo"* funcionan y guardan los cambios en tiempo real en el perfil sin recargar la página. No des por terminado el trabajo hasta que se vea impecable.
