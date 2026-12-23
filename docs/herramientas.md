# Herramientas

**Vida → Herramientas** (`/herramientas`): una portada de tarjetas, como Universidad o Proyectos, con cuatro
herramientas. Cada una se abre a pantalla completa en `/herramientas/<herramienta>`; las hojas y las gráficas tienen
además su propia dirección (`/herramientas/hojas/<id>`, `/herramientas/graficas/<id>`).

| Herramienta | Qué hace | Dónde trabaja |
| --- | --- | --- |
| Hojas de cálculo | Tablas con fórmulas, casillas y columnas con tipo; las de un proyecto se enlazan con sus tareas | Navegador; se guardan en el panel |
| Gráficas | Escribes funciones y se dibujan al momento, con deslizadores, cortes y tablas | Navegador; se guardan en el panel |
| Convertidor | Imágenes, audio, vídeo, PDF, tablas y Markdown de un formato a otro | Servidor del panel o navegador; no se guarda nada |
| SinRastro | Quita metadatos y rastro de IA (prompts, C2PA, GPS, autor) | Navegador; audio y vídeo en el servidor; no se guarda nada |

## Hojas de cálculo

- **Crear**: «Nueva hoja» en la portada de Hojas o en un proyecto (pestaña **Hojas**, tecla `6`). Hay plantillas:
  En blanco, Componentes, Presupuesto y Seguimiento. Desde el menú de cada tarjeta se renombra, se duplica, se lleva a
  otro proyecto o se borra (con deshacer; también vuelve desde la Papelera).
- **Escribir**: como en Excel. Las flechas mueven, `Intro` o `F2` editan, `Supr` borra, `Ctrl+Z`/`Ctrl+Y` deshacen y
  rehacen, `Ctrl+C`/`Ctrl+V` copian y pegan también con Excel o Google Sheets, y el cuadradito de la esquina rellena
  arrastrando (series y fórmulas). Clic derecho para insertar, quitar, ordenar o vincular.
- **Fórmulas**: empiezan por `=`. Nombres en español o en inglés (`=SUMA(B2:B9)` o `=SUM(B2:B9)`), argumentos separados
  por `;` o `,`, coma decimal al escribir números (`3,5`). Mientras escribes una fórmula, pulsar una celda mete su
  referencia. Un texto que empiece por `'` se queda como texto (`'007`, `'=hola`).
- **Tipos de columna**: casilla, número, moneda, porcentaje, fecha o texto, con sus decimales (también por celda).
- **Excel**: «Más → Descargar Excel (.xlsx)», «Descargar CSV» e «Importar Excel o CSV…»; las fórmulas viajan en inglés
  con su valor.

### Tareas que cambian la hoja

Una tarea de un proyecto puede apuntar a una celda o a un rango de una hoja de ese proyecto: al completarla, la hoja
cambia sola, y al volver a ponerla pendiente se deshace.

1. Menú de la tarea → **«Vincular a una hoja…»** (o la sección «Hoja de cálculo» de su ficha en Proyectos).
2. Elige la hoja y la celda. Se propone una por el nombre: «Soldar la pantalla OLED» → la fila «Pantalla OLED», en la
   columna de casillas o la de «Hechos».
3. La acción sale de la celda: una casilla **se marca**, un número **suma 1** (o lo que digas), un texto **se pone**.
   Se puede elegir otra: marcar, sumar, restar o poner un valor.

La tarjeta de la tarea enseña la celda («Hechos · Pantalla OLED: 1») y su menú la cambia sin abrir la hoja. Desde la
hoja, clic derecho → «Vincular a una tarea…» o **«Una tarea por fila…»** crea de golpe una tarea por cada componente.
Funciona completes la tarea donde la completes: Tareas, Inbox, el lote, Waybar o la extensión. Las fórmulas nunca se
tocan desde una tarea.

## Gráficas

Escribe una línea por expresión; se dibuja mientras escribes.

- `y = x^2 - 2x`, `2x`, `sen x` o `sin(2x)`, `sen^2 x`, `√x` o `sqrt(x)`, `|x|`, `π`, `e^{2x}`; la coma decimal vale
  fuera de paréntesis (`y = 0,5x`).
- `x = y^2` (de lado), `x^2 + y^2 = 9` (implícita), `y < x + 1` (región sombreada; discontinua si es estricta),
  `(cos t, sen t)` (paramétrica), `r = 1 + cos θ` (polar), `(1, 2)` o una lista de puntos.
- `f(x) = x^3` define una función que se puede usar después (`f(2)`, `f′(x)`); `{x > 0}` al final limita el dominio.
- Una letra sin valor (`y = a·x`) ofrece un **deslizador**: arrastra, anima o cambia mínimo, máximo y paso.

En el lienzo: arrastra para moverte, rueda o pellizco para el zoom, `0` vuelve al origen y `F` ajusta. Al pasar por una
curva se ven sus coordenadas, y se marcan sus raíces, extremos, el corte con el eje Y y los cortes con otras. Cada línea
tiene color, grosor, estilo y una tabla de valores. «⋯» exporta PNG o SVG. Se guarda sola; si cambió en otro dispositivo,
pregunta qué versión quedarse.

## Convertidor

Suelta archivos (o pégalos, o «Elegir archivos»), mira a qué se va a convertir cada uno y pulsa «Convertir todo».

| Entra | Sale |
| --- | --- |
| JPG, PNG, WebP, GIF, BMP, TIFF, ICO, AVIF | cualquiera de ellos, o PDF |
| SVG (hace falta `rsvg-convert`) | igual que una imagen |
| HEIC (hace falta ImageMagick con libheif) | igual que una imagen |
| Audio: MP3, M4A, OGG, Opus, FLAC, WAV… | MP3, M4A, OGG, Opus, FLAC, WAV |
| Vídeo: MP4, MOV, MKV, WebM, AVI… | MP4, WebM, MKV, GIF animado o solo el audio |
| PDF | una imagen por página (PNG, JPG, WebP) o el texto |
| Tablas: CSV, TSV, JSON, Excel | entre sí, o tabla Markdown |
| Markdown | página HTML |

- **Calidad** y **Tamaño** (lado máximo) valen para imágenes, vídeo y las páginas de un PDF; se recuerdan.
- Con dos o más archivos del mismo tipo aparece «Imágenes a…» (o «Vídeo a…»): cambia todos a la vez.
- Con dos o más imágenes, **«Unir en un PDF»** hace un PDF con una por página, en el orden de la lista.
- Una animación (GIF, WebP) sigue animada si sale a GIF, WebP o PNG.
- La copia no lleva metadatos (GPS, autor, cámara); la imagen se gira según su EXIF antes de quitarlo.
- Al pasar una tabla a Excel, un texto que empieza por `=` sigue siendo texto: nunca se convierte en fórmula.

Límites: 100 MB por imagen, 300 MB por PDF unido, 2 GB y 15 minutos por audio o vídeo. Imágenes, audio y vídeo pasan
por el servidor del panel y se borran al devolver el resultado; PDF, tablas y Markdown no salen del navegador.

## SinRastro

Quita lo que un archivo dice de ti o de cómo se hizo. Dos pestañas:

- **Limpiador general**: fotos (JPG, PNG, WebP, GIF, HEIC, TIFF, AVIF), PDF, Word, Excel, PowerPoint, audio y vídeo.
  Enseña lo que hay antes de tocar nada (con aviso si lleva GPS —y enlace al mapa— o datos personales) y, tras limpiar,
  qué se quitó y qué queda.
- **Metadatos de IA**: busca prompts y parámetros (Stable Diffusion, ComfyUI, Midjourney…), credenciales C2PA y la marca
  «creado por IA»; enseña el contenido tal cual (se puede copiar), lo quita y da un informe en JSON.

**Opciones** (cabecera): volver a dibujar la imagen (lo más limpio, recomprime) o quitar los bloques sin recomprimir,
calidad, respetar la orientación, perfil de color, comentarios y cambios con seguimiento en Office, imágenes dentro de
documentos y el tamaño máximo. Se recuerdan.

Imágenes, PDF y Office se limpian en el navegador; audio y vídeo, con el ffmpeg del servidor, que no guarda nada. **No
detecta ni quita marcas de agua invisibles en los píxeles** (SynthID y similares): eso no son metadatos.

## Para quien lo mantiene

- Registro de herramientas: `HERRAMIENTAS` en `app/herramientas.py` (nombre, icono, color, JS y CSS que carga);
  plantilla `templates/herramientas.html`; front común `static/js/herramientas.js` (`Herramientas.registrar`).
- Hojas: `app/hojas.py` (migración 39: `hojas`, `hoja_vinculos`; `al_completar` desde `items.set_done`),
  `hoja-motor.js` (puro), `hoja.js`, `hojas.js`, `hoja-xlsx.js`, `hoja-vinculos.js`.
- Gráficas: `app/graficas.py`, `grafica-motor.js` (puro, sin `eval`), `grafica.js`.
- Convertidor: `app/convertir.py`, `convertir.js`. SinRastro: `app/sinrastro.py`, `static/js/sinrastro/` (módulos ES,
  traídos de `~/Projects/nometadatos`) y el cargador `sinrastro.js`.
- Tests: `tests/test_hojas.py`, `test_graficas.py`, `test_convertir.py`, `test_sinrastro.py` y en `tests/js/`
  `hoja-motor`, `hoja-xlsx`, `grafica-motor`, `convertir` y `sinrastro`.
