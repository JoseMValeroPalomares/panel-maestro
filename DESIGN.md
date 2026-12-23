---
name: Panel
description: Panel personal (notas, inbox, tareas, comidas, estudio) con aspecto de app de sistema de Apple y temas intercambiables (Catppuccin Mocha por defecto).
colors:
  # Tema por defecto: Catppuccin Mocha. Los demás (26 + «Sistema» + «Mi paleta», la propia de static/js/tema-propio.js: ver Colors) redefinen los mismos tokens:
  # core/themes.py → static/css/themes.css.
  bg: "#181825"
  bg-elev: "#1e1e2e"
  bg-elev-2: "#262637"
  bg-sunken: "#11111b"
  text: "#cdd6f4"
  text-2: "#bac2de"
  text-3: "#a6adc8"
  text-on-accent: "#11111b"
  accent: "#89b4fa"
  accent-fill: "#89b4fa"
  accent-hover: "#b4befe"
  danger: "#f38ba8"
  warning: "#fab387"
  success: "#a6e3a1"
  status-draft: "#9399b2"
  status-wip: "#fab387"
  status-done: "#a6e3a1"
  status-index: "#cba6f7"
  tile-fg: "#11111b"
  tile-hoy: "#f9e2af"
  tile-calendario: "#89b4fa"
  tile-rutinas: "#f5c2e7"
  tile-tareas: "#94e2d5"
  tile-inbox: "#fab387"
  tile-revision: "#f5e0dc"
  tile-notas: "#b4befe"
  tile-grafo: "#74c7ec"
  tile-baul: "#f2cdcd"
  tile-repaso: "#cba6f7"
  tile-buscar: "#bac2de"
  tile-comidas: "#a6e3a1"
  tile-estudio: "#f38ba8"
  tile-economia: "#89dceb"
  tile-rendimiento: "#eba0ac"
  tile-gestion: "#9399b2"
  tile-backups: "#7f849c"
  tile-papelera: "#6c7086"
  board-canvas: "#1e1e2e"
typography:
  display:
    fontFamily: "-apple-system, BlinkMacSystemFont, SF Pro Display, Inter Var, Segoe UI, system-ui, sans-serif"
    fontSize: "1.75rem"
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: "-0.02em"
  title:
    fontFamily: "-apple-system, BlinkMacSystemFont, SF Pro Display, Inter Var, Segoe UI, system-ui, sans-serif"
    fontSize: "1.25rem"
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: "-0.02em"
  body:
    fontFamily: "-apple-system, BlinkMacSystemFont, SF Pro Text, Inter Var, Segoe UI, system-ui, sans-serif"
    fontSize: "0.9375rem"
    fontWeight: 400
    lineHeight: 1.45
    letterSpacing: "-0.006em"
  label:
    fontFamily: "-apple-system, BlinkMacSystemFont, SF Pro Text, Inter Var, Segoe UI, system-ui, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 600
    lineHeight: 1.3
  caption:
    fontFamily: "-apple-system, BlinkMacSystemFont, SF Pro Text, Inter Var, Segoe UI, system-ui, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 500
    lineHeight: 1.3
  mono:
    fontFamily: "ui-monospace, SF Mono, JetBrains Mono, Menlo, Consolas, monospace"
    fontSize: "0.875rem"
rounded:
  xs: "6px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "22px"
  pill: "999px"
spacing:
  "1": "4px"
  "2": "8px"
  "3": "12px"
  "4": "16px"
  "5": "20px"
  "6": "24px"
  "8": "32px"
  "10": "40px"
  "12": "48px"
  touch: "44px"
components:
  button:
    backgroundColor: "rgba(118, 118, 128, 0.12)"
    textColor: "{colors.text}"
    rounded: "{rounded.sm}"
    height: "36px"
    padding: "0 16px"
  button-primary:
    backgroundColor: "{colors.accent-fill}"
    textColor: "{colors.text-on-accent}"
    rounded: "{rounded.sm}"
    height: "36px"
  button-primary-hover:
    backgroundColor: "{colors.accent-hover}"
  button-tinted:
    backgroundColor: "accent-soft (acento al 10–16 %)"
    textColor: "accent-text (acento mezclado al 60 % con text)"
    rounded: "{rounded.sm}"
  button-danger-solid:
    backgroundColor: "{colors.danger}"
    textColor: "text-on-danger"
    rounded: "{rounded.sm}"
  panel:
    backgroundColor: "{colors.bg-elev}"
    rounded: "{rounded.lg}"
  list-row:
    backgroundColor: "{colors.bg-elev}"
    height: "44px"
    padding: "8px 16px"
  input:
    backgroundColor: "{colors.bg-elev}"
    textColor: "{colors.text}"
    rounded: "{rounded.sm}"
    height: "38px"
  chip:
    backgroundColor: "rgba(118, 118, 128, 0.12)"
    textColor: "{colors.text}"
    rounded: "{rounded.pill}"
    height: "30px"
  chip-active:
    backgroundColor: "{colors.text}"
    textColor: "{colors.bg-elev}"
  tile:
    textColor: "{colors.tile-fg}"
    rounded: "7px"
    size: "28px"
  modal:
    backgroundColor: "{colors.bg-elev}"
    rounded: "{rounded.xl}"
    width: "560px"
---

# DESIGN.md — Panel

Fuente normativa: `static/css/ds.css` (tokens de forma, tipografía y movimiento) y `static/css/themes.css` (colores, un
bloque `:root[data-theme="…"]` por tema, generado desde `core/themes.py` con `python -m scripts.themes`). Si este
documento y el CSS discrepan, manda el CSS y hay que actualizar esto.

## Overview

Una herramienta que desaparece en la tarea, como las apps de sistema de Apple (Ajustes, Notas, Recordatorios).
Modo **Operate** en todas las pantallas: escaneo rápido, controles estándar, nada decorativo. El color solo
identifica una sección (azulejo) o un estado; todo lo demás es gris neutro más un único acento azul para acciones
y selección.

La firma del sistema son los **azulejos de color por sección** (28 px, radio 7 px, glifo `tile-fg`: oscuro sobre los
acentos pastel de los temas oscuros, blanco sobre los saturados de los claros): se repiten en la
barra lateral, junto al título grande de cada pantalla, en la hoja «Más» del móvil y en los encabezados de grupo
(p. ej. Tareas agrupadas por Inbox o por nota). **Cada una de las 18 secciones tiene su propio color en cada tema**
(`core/themes.py`, `tests/test_themes.py`: sin repetidos, glifo ≥ 3:1, vecinos del menú con ΔE ≥ 15; Sistema es una
familia de grises a propósito). La marca (`brand_mark`) son tres azulejos (Notas, Inbox, Tareas) y un nodo (Hoy) con
los colores del tema activo.

## Colors

- **Temas** (Ajustes → Tema, agrupados en oscuros y claros; se guarda en `localStorage` y `theme-init.js` lo aplica
  antes de pintar). Oscuros: Catppuccin Mocha (por defecto) y Macchiato, Oscuro (Apple), Nord, Dracula, Gruvbox, Tokyo
  Night, Rosé Pine, Kanagawa, Everforest y Alto contraste. Claros: Catppuccin Latte, Claro (Apple), Rosé Pine Dawn,
  Solarized Claro y Papel (propio: sepia cálido para leer muchas horas). Y Sistema (Claro u Oscuro según el equipo).
  Todos definen los mismos tokens; los valores que no son de la paleta oficial están ajustados para AA y
  `tests/e2e/test_tema.py` lo comprueba en todas las páginas y temas. Un tema nuevo es una entrada en
  `core/themes.py` + `python -m scripts.themes` (los azulejos los vigila `tests/test_themes.py`).
- Capas: `bg-sunken` < `bg` < `bg-elev` < `bg-elev-2` (en Mocha: crust, mantle, base y una intermedia).
- Texto en tres niveles: `text`, `text-2` y `text-3` (mínimo para texto, ≥ 4,5:1 en todos los temas).
- Acento único: `accent` para enlaces, `accent-fill` + `text-on-accent` para el botón primario, `accent-soft` para
  selección y botón «tinted». Texto de color sobre su fondo suave: `accent-text`, `danger-text`, `warning-text`,
  `success-text` (el color mezclado al 60 % con `text`, para pasar AA en cualquier tema).
- Estados de nota: por escribir (gris), en desarrollo (`warning`), consolidado (`success`), índice (morado), siempre
  como punto de 8 px + etiqueta, nunca solo color.
- Categorías (Notas, Baúl, Grafo): `--cat-0…9` del tema activo, solo en puntos y en los nodos del grafo.
- Azulejos: un color por sección (`tile-*`) con su glifo `tile-fg`. Eventos, ideas y rutinas tienen su color propio
  (`--c-event`, `--c-idea`, `--c-routine`), que no depende del de ninguna sección. El lienzo del tablero (`board-bg`) es la
  superficie del tema en los oscuros y Mocha base en los claros: oscuro por defecto, porque las formas se guardan
  pensadas para él. El lienzo claro (preferencia `tablero.lienzo`: oscuro, claro o como el panel) invierte solo en
  pantalla lo dibujado (`filter: invert(0.93) hue-rotate(180deg)`) sobre `#f7f7f9`: los colores guardados no cambian.

## Typography

Pila del sistema (SF en Apple) con Inter Variable autoalojada como respaldo (`static/fonts`). Escala fija de Apple:
12 / 13 / 15 / 17 / 20 / 22 / 28 / 34 px (`--fs-*`); **nada por debajo de 12 px** (también el código en línea). Cuerpo 15 px, interlineado 1,45, tracking −0,006em; titulares
700 con −0,02em y `text-wrap: balance`. Cifras en tablas, contadores y fechas con `font-variant-numeric:
tabular-nums` (clase `.tabular`). Monoespaciada solo para código y para mostrar sintaxis (`- [ ]`).

## Layout

- Escritorio (≥1024 px): barra lateral de 232 px translúcida + contenido con cabecera de página (título grande a la
  izquierda, acciones a la derecha; entre medias, el subtítulo de una línea y la barra propia de la página: periodo,
  pestañas, contexto) y `page-body` con 24 px de margen (16 px arriba). Nada de filas sueltas de botones encima del
  contenido: van a la cabecera. Si no caben, las etiquetas pasan a icono (con nombre accesible y `title`) antes que
  partir la cabecera; el subtítulo nunca pide ancho (se corta con «…»). Herramientas con ancho de lectura limitado
  (Tareas y Buscar 820 px, Copias 880 px, Repaso 960 px, Gestión 1180 px).
- Tablet (768–1023 px): carril de iconos en lugar de la barra lateral.
- Móvil (<768 px): barra de pestañas inferior con 4 destinos elegibles en Ajustes (por defecto Hoy, Calendario,
  Tareas, Notas) + «Más», que se marca si la sección actual no está y lleva la insignia del Inbox si el Inbox no está.
  `page-body` de 16 px, tablas convertidas en tarjetas, modales como hoja inferior que respeta el teclado (`--vvh`).
  Nunca desplazamiento horizontal de página. El FAB de captura solo existe por debajo de 1024 px.
- Barra lateral: la lista de secciones se desplaza; marca y pie (Capturar, Conexiones, Ajustes) siempre visibles.
- Espaciado en múltiplos de 4 px (`--sp-*`); objetivos táctiles de 44 px (`--touch`, `.check-hit`). Con puntero grueso,
  lo que se ve pequeño (asa, fecha, enlaces de cabecera, títulos de fila) toca en 44 × 44 con un `::after` centrado que
  no cambia el aspecto; dentro de algo que recorta (`overflow`), el hueco va en el relleno del contenedor
  (`.chips-scroll`, `.il-meta`) o la zona cuelga de un antecesor (`.yt-info`, la tarjeta de un evento). Se mide con
  `elementFromPoint` en una rejilla, no con la caja del elemento.
- **Calendario** reúne el periodo, el contexto y la vista en la misma barra. En escritorio, el lateral
  contiene el mes, la captura y la leyenda al pie. Por debajo de 1024 px se puede plegar a una semana.
  Los eventos con poco espacio conservan primero el título y después el horario.
- **Economía** adapta la vista normal al ancho útil. A partir de 960 px tiene cuatro columnas con
  Tu dinero, el mes y Quiero comprar juntos, Cada mes y Deudas. Facturas y Movimientos se reparten a partes iguales
  la fila inferior. Entre 600 y 959 px hay dos columnas y por debajo de 600 px una.
  Colocar conserva su propia rejilla. En escritorio los movimientos, los gastos o ingresos recurrentes
  y las facturas usan el diálogo de 560 px. Los demás formularios de Economía usan el de 400 px.
- **Tareas** mantiene la captura al pie de la columna. El detalle se abre a la derecha a partir de
  1120 px y en un diálogo por debajo de ese ancho. El grafo incluye un selector de tareas para teclado.
- **Universidad** distribuye las asignaturas en una, dos, tres o cuatro columnas según el espacio útil,
  con saltos a 600, 860 y 960 px. La ficha coloca el resumen a la derecha desde 860 px y debajo en
  pantallas más estrechas. Cada indicador circular lleva cifras legibles junto a él.
- **Tareas en el móvil** (< 768 px): chips de la tarjeta en una sola fila que se desplaza (fundida al final si no cabe),
  notas a dos líneas con «Más», copiar en el menú «…», y la captura plegada en «Nueva tarea o idea»
  cuando ya hay tareas. Al menos tres tareas a la vista a 375 × 812.

## Elevation & Depth

Tres sombras suaves con desplazamiento (`--shadow-1/2/3`) más un filo de 0,5 px con `--separator`. Paneles y listas:
`shadow-1`. Menús y barra flotante de selección: `shadow-2/3`. La translucidez con `backdrop-filter` se reserva a
elementos fijos sobre contenido que se desplaza (barra lateral, pestañas, menús, barra de selección de Gestión).

## Shapes

Radios `xs 6 · sm 8 · md 12 · lg 16 · xl 22 · pill`. Botones y campos 8 px; listas y tablas 12 px; paneles 16 px;
modales 22 px; chips en píldora; azulejos 7 px (9 px el grande). Iconos Lucide con trazo 1,75 desde
`static/icons.svg` (añadir nombres a `scripts/icons.txt` y `npm run vendor`).

## Components

- **Botones** (`.btn`): neutro, `-primary`, `-tinted`, `-ghost`, `-danger`, `-danger-solid`; tamaños `-sm` (30 px),
  normal (36 px), `-lg` (44 px) e `-icon`. Estado de carga con `.is-loading`; deshabilitado al 45 %.
- **Lista agrupada** (`.list` + `.list-row`, estilo iOS inset grouped): filas de 44 px con separador interior que
  empieza a 16 px. Es el contenedor por defecto de resultados, copias, tareas y notas.
- **Tabla** (`.table-wrap` + `.table`): cabecera fija, filas seleccionadas con `accent-soft`, columnas numéricas
  `.num`. En Gestión, la tabla pasa a tarjetas en móvil y la selección muestra una barra flotante.
- **Control segmentado** y **chips** (`.segmented`, `.chip` con `aria-pressed`) para filtros; el chip activo se
  invierte (texto sobre fondo de texto).
- **Modal único** (`dialog.modal`) con `ui.js:openModal`. Centrado en escritorio con `margin: auto` y como hoja
  inferior en móvil. Anchos máximos de 400 px en `modal-sm`, 560 px por defecto, 880 px en `modal-lg` y
  1180 px en `modal-xl`. Confirmaciones con `uiConfirm`. Las destructivas usan `danger: true`.
  Restaurar una copia pide escribir RESTAURAR.
- **Formularios en diálogos**. `crearModalFormulario(titulo, camposHtml, opciones)` de `ui.js` crea la
  cabecera, el formulario desplazable y el pie con las acciones. Admite subtítulo, acciones adicionales,
  botón secundario y etiqueta de envío. Con `guardar: ''` solo se ofrece cerrar junto a las acciones extra.
  Los fragmentos HTML se construyen en la aplicación con los valores externos escapados. Cada pantalla
  conecta sus controles, valida y guarda. Después de conectar los controles, se abre con `openModal`,
  indicando el foco inicial y la retirada del diálogo en `onClose`. Los nombres largos se parten y las
  acciones pueden ocupar varias líneas. El desplazamiento vertical queda dentro del cuerpo del diálogo.
- Los filtros de contexto usan un grupo de opciones con una sola parada de tabulación. Las flechas
  cambian la selección. Los controles segmentados desplazan el resaltado en 190 ms al pulsarlos con
  el puntero. Con el teclado la selección se muestra directamente.
- Los campos de formulario conservan el aro de foco al corregir un error. En los diálogos, los textos
  largos se parten y las acciones se adaptan al espacio disponible.
- **Toast** con acción opcional («Deshacer» tras borrar en lote, 12 s). Es un HUD oscuro igual en todos los temas
  (`#313244`, filo `#45475a`) con texto claro fijo (`#e6e9f5`) y la acción en el acento aclarado con blanco: así se lee
  también en los temas claros. Con acción, una línea al pie dice cuánto queda para pulsarla y se para con el ratón o el
  foco encima.
- **Sonido** (`sonido.js`, guía `docs/sonido-y-efectos.md`): confirma un gesto o avisa, nunca adorna solo. Notas cortas y
  bajas de una misma escala; lo importante suena siempre y los detalles (menús, botones, arrastrar) se apagan aparte y
  nunca pisan a otro sonido. Encendido de serie, con timbre y volumen en Ajustes. Lo único continuo es el ambiente, que se
  elige a mano y solo suena con el contador en marcha.
- **Celebraciones** (`efectos.js`): chispas al completar (≤ 0,6 s, menos de 16) y confeti solo al llegar al 100 % por un
  gesto. Es la única excepción a los ~600 ms (hasta 1,5 s): va en su lienzo, no quita el clic ni mueve nada de sitio, y se
  puede apagar.
- **Concentración** (`dialog.foco`): a pantalla completa, solo el reloj, el título, sus pasos y el ambiente; un velo quieto
  del color de la fase.
- **Movimiento** (regla, `docs/plan-animaciones.md`): responde a un gesto del usuario o a un cambio de datos, nunca es
  ambiental ni en bucle (nada que respire, brille o se repita solo). Lo que confirma o sigue a un gesto puede durar
  hasta ~600 ms y llevar muelle (`--spring` 8 %, `--spring-suave` 2 % para lo que viaja lejos, `--spring-bote` 20 % solo
  para iconos pequeños); fundidos y salidas, ≤ 260 ms sin rebote. Nada bloquea el clic siguiente y lo interrumpido parte
  de donde está. Solo se anima `transform`/`translate`/`scale`, `opacity`, `clip-path` y trazos. Colores siempre de
  tokens. Motor común en `static/js/movimiento.js` (`Mov`: un único rAF que se apaga en reposo, muelles, FLIP, cifras
  que ruedan, ✓ que se dibuja, cascadas con tope de 12, resaltado que se desliza). Con «reducir movimiento», estado
  final directo.
- **Micro-interacciones**: al marcar una casilla, el ✓ entra
  y un halo del color del tipo se expande (`check-in`/`check-ring`; se escala el icono, no el botón, para no mover el
  scroll); en «Pendientes» la tarea recién completada sigue ~900 ms y se desvanece (`is-leaving`, no cuenta ni se
  recorre con flechas); lo recién creado entra con `item-in`. ItemList usa `Items.recent`; las demás pantallas, el
  mecanismo común de `ui.js` (anima la casilla pulsada aunque la lista se repinte; si hay duda, ninguna).
- **Plegables, desplegables y cambio de sección** (ui.js / ds.css): cualquier botón con `aria-expanded` que controla una
  zona (`aria-controls` o `[data-il-fold]`) y los `<details>` abren con altura + fundido (220 ms, curva exponencial) y
  cierran en 160 ms; en zonas más altas que la ventana se anima solo lo visible (1,2 pantallas). Los menús entran (160 ms)
  y salen (110 ms; el que sale lleva `aria-hidden`). Entre secciones solo se mueve `.main` (la anterior se va en 90 ms,
  la nueva sube 10 px en 240 ms); la selección viaja en 260 ms y el resto del marco se mantiene estable. La hoja de ajustes entra como una pieza. Nada de esto con «reducir movimiento».
- **Página 404** (`templates/404.html`): el estado «sin resultados» centrado, con la ruta pedida y tres salidas (Hoy,
  Buscar, Volver). Solo para navegaciones del navegador; la API sigue respondiendo JSON.
- **Estado vacío** (`emptyState`) con icono en círculo, título y una frase de qué hacer; **skeletons** al cargar con tres cambios suaves de opacidad como máximo.
- **Estados ilustrados** (`stateView` / `showState` / `loadFailed`): vacío, hecho, sin resultados, error y sin
  conexión, con ilustración propia (`static/ilustraciones.svg`) cuyo acento dice el tono; error y sin conexión llevan
  «Reintentar» y se anuncian.
- **Tooltip** (`data-tip`): un único globo en la capa superior; con ratón (retardo) y con el foco del teclado, nunca
  con el dedo. Los botones de solo icono con `title` lo adoptan solos.
- **Menús**: opciones de un grupo como `menuitemradio` con el icono `check` al final (nunca un «✓» de texto).
- **Acciones** (`data-call="nombre"` + `data-args='[…]'` en JSON, `"$el"` = el propio botón; varias con `;`): la CSP
  no permite JS en línea, así que ningún HTML lleva `onclick`. Lo interpreta `ui.js:runCall`; el contenido de
  notas y tareas se sanea sin atributos `data-*`.
- **Barra de Tareas**: el buscador lleva dentro Pendientes/Hechas/Todas (a la izquierda del «/»; en el móvil, iconos),
  seguido de «Categoría» y «Seleccionar» (una pulsación elige, dos eligen todo); contexto e Ideas en la cabecera.
- **Recolocar** (varita): en toda cuadrícula de tarjetas, solo visible con ella; rellena huecos en orden de lectura.
- **Insignia de estado** (`.status` + `.status-dot[data-status]`) y **etiqueta** (`.tag`).

## Do's and Don'ts

- Do: usar un azulejo de sección solo para identificar la sección; un único color de acento para acciones.
- Do: un icono = un significado en todo el panel (`docs/ICONOS.md`); la prioridad solo lleva color cuando es alta.
- Do: mostrar el estado con punto + texto; escribir la interfaz en español de España con verbos de acción.
- Do: comprobar 375 / 768 / 1280 en todos los temas (test_tema.py), sin errores de consola ni desbordamientos.
- Don't: emojis como iconos, texto con degradado, bordes laterales de color en tarjetas, glass decorativo.
- Don't: tarjetas de «número grande + etiqueta» como resumen; un resumen va en una línea de texto con las cifras en
  negrita (ver Repaso) o en datos compactos dentro de un panel (ver Copias).
- Don't: abrir un modal para algo que no necesita proteger el foco; movimiento ambiental o en bucle, rebote en lo que
  no responde a un gesto, o más de ~600 ms.
- Do: foco con contorno sólido de 2 px en `accent` (visible en todos los temas); cambiar de sección o de tema con un
  fundido corto (View Transitions) que la barra lateral no sigue; nada de movimiento con «reducir movimiento».
