# Iconos del Panel

Generado por `python -m scripts.iconos_doc` a partir del sprite y del código: no se edita a mano.

## Reglas

- **Una sola familia**: [Lucide](https://lucide.dev) 0.460 (licencia ISC: uso, copia y modificación libres manteniendo
  el aviso) más los iconos propios de `assets/icons/propios/`, dibujados con la misma gramática: rejilla de 24,
  `viewBox="0 0 24 24"`, trazo 1,75, extremos redondeados y `currentColor` (heredan el color del tema).
- **Sprite**: `scripts/icons.txt` (nombres de Lucide) + `assets/icons/propios/` → `npm run vendor` →
  `static/icons.svg`. Uso: `icon('nombre')` en Jinja (`core/templating.py`) y en JS (`static/js/ui.js`).
- **Tamaños**: 16 (`icon-sm`), 18 (base), 22 (`icon-lg`), 32 (`icon-xl`); 17 dentro de botones y azulejos.
- **Accesibilidad**: sin `label` el icono es decorativo (`aria-hidden`) y el control lleva `aria-label`; con
  `icon(nombre, clase, label)` el icono se anuncia por sí solo. Los botones de solo icono muestran un tooltip
  (`data-tip`, también con el foco del teclado).
- **Un significado por icono**: si se sustituye uno, la metáfora tiene que seguir siendo reconocible.
- **Ilustraciones** de los estados (`assets/ilustraciones/` → `static/ilustraciones.svg`, rejilla de 120×96, trazo 2):
  vacío, hecho, sin resultados, error y sin conexión. Las usa `stateView()` de `ui.js`.
- **Icono de la app**: `assets/icons/app/` (oscuro, claro, enmascarable y favicon adaptable) → PNG de la PWA.
- **Muestra** con todos los iconos en tema claro y oscuro: `docs/muestras/iconos.html` (`python -m scripts.muestra_iconos`).

## Inventario (350 iconos)

| Icono | Significado | Dónde | Origen y licencia |
|---|---|---|---|
| `a-large-small` | — | dinámico (nombre construido en el código) o reserva | Lucide 0.460 (ISC) |
| `activity` | Rendimiento | `static/js/item-list.js`, `static/js/proyectos.js`, `static/js/red.js`, `templates/hoy.html`, `templates/index.html`, `templates/rendimiento.html` | Lucide 0.460 (ISC) |
| `alarm-clock` | — | dinámico (nombre construido en el código) o reserva | Lucide 0.460 (ISC) |
| `align-center` | — | `static/js/hoja.js` | Lucide 0.460 (ISC) |
| `align-left` | Alineación | `static/js/hoja.js` | Lucide 0.460 (ISC) |
| `align-right` | — | `static/js/hoja.js` | Lucide 0.460 (ISC) |
| `apple` | Franja merienda | `comidas/static/js/comidas.js`, `templates/comidas.html` | Lucide 0.460 (ISC) |
| `archive` | Name, Manda, Mandar « | `static/js/proyectos.js`, `static/js/universidad.js` | Lucide 0.460 (ISC) |
| `archive-restore` | Devolver «, Devolver a las tareas (H) | `static/js/backups.js`, `static/js/papelera.js`, `static/js/proyectos.js` | Lucide 0.460 (ISC) |
| `arrow-down` | Bajar | `static/js/board.js`, `static/js/categorias.js`, `static/js/esquema.js`, `static/js/proyectos-vistas.js`, `static/js/registro.js`, `static/js/rutas.js` | Lucide 0.460 (ISC) |
| `arrow-down-a-z` | Por, Ordenar A → Z | `static/js/hoja.js` | Lucide 0.460 (ISC) |
| `arrow-down-up` | Ordenar | `static/js/hoja.js`, `static/js/proyectos-vistas.js` | Lucide 0.460 (ISC) |
| `arrow-down-z-a` | Por, Ordenar Z → A | `static/js/hoja.js` | Lucide 0.460 (ISC) |
| `arrow-left` | Hojas, Volver, Gráficas | `static/js/board.js`, `static/js/esquema.js`, `static/js/grafica.js`, `static/js/hojas.js`, `static/js/item-list.js`, `templates/404.html`, `templates/inbox.html` | Lucide 0.460 (ISC) |
| `arrow-left-right` | Cambiar a otra, Invertir sentido | `static/js/board.js`, `static/js/economia.js`, `static/js/item-list.js`, `static/js/timer.js` | Lucide 0.460 (ISC) |
| `arrow-right` | Alinear a la derecha | `static/js/board.js`, `static/js/convertir.js`, `static/js/hoy.js` | Lucide 0.460 (ISC) |
| `arrow-right-left` | Convertir todo | `static/js/convertir.js` | Lucide 0.460 (ISC) |
| `arrow-up` | Subir | `static/js/board.js`, `static/js/categorias.js`, `static/js/esquema.js`, `static/js/proyectos-vistas.js`, `static/js/registro.js`, `static/js/rutas.js` | Lucide 0.460 (ISC) |
| `arrow-up-down` | Ordenar categorías, Ordenar los platos, Distribuir en vertical | `static/js/board.js`, `templates/comidas.html`, `templates/vault.html` | Lucide 0.460 (ISC) |
| `arrow-up-left` | Sacar de «, Sacar de su versión | `static/js/categorias.js`, `static/js/proyectos.js` | Lucide 0.460 (ISC) |
| `ban` | g ·, kcal · P, fuera del generador | `comidas/static/js/comidas.js` | Lucide 0.460 (ISC) |
| `banknote` | — | `static/js/economia.js` | Lucide 0.460 (ISC) |
| `baseline` | — | dinámico (nombre construido en el código) o reserva | Lucide 0.460 (ISC) |
| `bed` | — | dinámico (nombre construido en el código) o reserva | Lucide 0.460 (ISC) |
| `beef` | — | dinámico (nombre construido en el código) o reserva | Lucide 0.460 (ISC) |
| `bell` | Avisos | `static/js/calendar.js`, `static/js/calendario.js`, `static/js/palette.js`, `templates/_layout.html` | Lucide 0.460 (ISC) |
| `bell-off` | Hoy no (H), Hoy no a todas, Hoy no: callar « | `static/js/atrasadas.js` | Lucide 0.460 (ISC) |
| `bell-ring` | Permitir notificaciones | `comidas/static/js/comidas.js`, `static/js/reminders.js` | Lucide 0.460 (ISC) |
| `between-horizontal-start` | Insertar, Fila debajo, Fila encima | `static/js/hoja.js` | Lucide 0.460 (ISC) |
| `between-vertical-start` | Columna a la derecha, Columna a la izquierda, Insertar columna a la derecha | `static/js/hoja.js` | Lucide 0.460 (ISC) |
| `bold` | Negrita, Negrita (Ctrl+B) | `static/js/cuaderno.js`, `static/js/dar-formato.js`, `static/js/hoja.js`, `templates/index.html` | Lucide 0.460 (ISC) |
| `book` | — | dinámico (nombre construido en el código) o reserva | Lucide 0.460 (ISC) |
| `book-open` | Leer aquí, Abrir nota, Ver la receta | `comidas/static/js/comidas-mover.js`, `static/js/lienzo-paneles.js`, `static/js/palette.js`, `static/js/reminders.js`, `static/js/universidad.js`, `templates/ayuda.html`, `templates/graph.html`, `templates/index.html` | Lucide 0.460 (ISC) |
| `book-open-text` | Leer | `static/js/cuaderno.js` | Lucide 0.460 (ISC) |
| `bookmark` | Guardar filtro | `static/js/board.js`, `static/js/buscar.js`, `static/js/gestion.js`, `static/js/rutas.js`, `templates/buscar.html`, `templates/gestion.html` | Lucide 0.460 (ISC) |
| `bookmark-check` | Guardado para más tarde (Baúl) | `static/js/rutas-lienzo.js`, `static/js/rutas.js`, `static/js/vault.js`, `templates/comidas.html` | Lucide 0.460 (ISC) |
| `bookmark-plus` | Guardar para más tarde (Baúl) | `comidas/static/js/comidas.js`, `static/js/rutas-lienzo.js`, `static/js/rutas.js`, `static/js/vault.js` | Lucide 0.460 (ISC) |
| `brain` | Recordar sin mirar, Recordar sin mirar (recuerdo activo), Recordar sin mirar: escribe lo que recuerdas y compáralo con | `static/js/cerebro.js`, `static/js/registro.js`, `static/js/rendimiento.js`, `templates/index.html` | Lucide 0.460 (ISC) |
| `bring-to-front` | Al frente, Traer al frente | `static/js/board.js` | Lucide 0.460 (ISC) |
| `bus` | Transporte | `static/js/economia.js` | Lucide 0.460 (ISC) |
| `calendar` | Calendario / fecha | `comidas/static/js/comidas.js`, `static/js/atrasadas.js`, `static/js/buscar.js`, `static/js/calendar.js`, `static/js/calendario-dia.js`, `static/js/campos.js`, `static/js/cerebro.js`, `static/js/esquema.js`, `static/js/hoja.js`, `static/js/hoy.js`, `static/js/item-list.js`, `static/js/items.js`, `static/js/lienzo-paneles.js`, `static/js/palette.js`, `static/js/proyectos.js`, `static/js/reminders.js`, `static/js/rendimiento.js`, `static/js/tareas-mapa.js`, `static/js/universidad.js`, `templates/_items.html`, `templates/buscar.html`, `templates/calendario.html`, `templates/comidas.html`, `templates/hoy.html` | Lucide 0.460 (ISC) |
| `calendar-check` | — | dinámico (nombre construido en el código) o reserva | Lucide 0.460 (ISC) |
| `calendar-clock` | Name, Agenda, Tu día | `static/js/atrasadas.js`, `static/js/item-list.js`, `static/js/items.js`, `static/js/universidad.js`, `templates/hoy.html`, `templates/universidad.html` | Lucide 0.460 (ISC) |
| `calendar-days` | Elegir fecha…, Añadir lo del plan de la semana, Añade los ingredientes del plan de la semana que se ve en «P | `static/js/atrasadas.js`, `static/js/plantillas.js`, `templates/comidas.html` | Lucide 0.460 (ISC) |
| `calendar-off` | Quitar una comida ese día | `comidas/static/js/comidas.js`, `static/js/items.js` | Lucide 0.460 (ISC) |
| `calendar-plus` | Nuevo evento | `comidas/static/js/comidas.js`, `static/js/calendario-dia.js`, `static/js/palette.js`, `templates/comidas.html` | Lucide 0.460 (ISC) |
| `calendar-range` | Name, Semana, Semana (R) | `comidas/static/js/comidas-mover.js`, `comidas/static/js/comidas.js`, `static/js/calendario-dia.js`, `static/js/item-list.js`, `static/js/proyectos.js`, `static/js/rendimiento.js`, `static/js/rutinas.js`, `templates/comidas.html`, `templates/hoy.html`, `templates/rutinas.html` | Lucide 0.460 (ISC) |
| `calendar-x` | Quitar la fecha | `static/js/item-list.js`, `static/js/proyectos.js` | Lucide 0.460 (ISC) |
| `chart-column` | La semana, Tu semana | `static/js/board.js`, `templates/hoy.html`, `templates/revision.html` | Lucide 0.460 (ISC) |
| `chart-gantt` | Name, Sin fechas | `static/js/proyectos-vistas.js`, `static/js/proyectos.js` | Lucide 0.460 (ISC) |
| `chart-line` | Name, Sin datos en este periodo | `static/js/rendimiento.js` | Lucide 0.460 (ISC) |
| `chart-scatter` | Name, Datos insuficientes | `static/js/rendimiento.js` | Lucide 0.460 (ISC) |
| `chart-spline` | Name, Sin gráficas todavía, No se pudieron cargar las gráficas | `static/js/grafica.js`, `static/js/herramientas.js` | Lucide 0.460 (ISC) |
| `check` | Hecho / opción elegida | `comidas/static/js/comidas.js`, `static/js/atrasadas.js`, `static/js/board.js`, `static/js/calendar.js`, `static/js/campos.js`, `static/js/dar-formato.js`, `static/js/hoja-vinculos.js`, `static/js/hoja.js`, `static/js/hoy.js`, `static/js/ia-notas.js`, `static/js/item-list.js`, `static/js/lapiz-perfecto.js`, `static/js/registro.js`, `static/js/rendimiento.js`, `static/js/routines.js`, `static/js/rutas.js`, `static/js/rutinas.js`, `static/js/tareas-mapa.js`, `static/js/tareas-vistas.js`, `static/js/timer.js`, `static/js/ui.js`, `static/js/uni-ejercicios.js`, `static/js/universidad.js`, `static/js/vault.js` | Lucide 0.460 (ISC) |
| `check-check` | Quitar los del carro, Quitar lo que ya está en el carro | `comidas/static/js/comidas.js`, `static/js/board.js` | Lucide 0.460 (ISC) |
| `chef-hat` | kcal, Cocinar, Cocinado | `comidas/static/js/comidas.js`, `templates/comidas.html` | Lucide 0.460 (ISC) |
| `chevron-down` | Bajar, Bajar «, Insertar | `comidas/static/js/comidas.js`, `static/js/board.js`, `static/js/calendar.js`, `static/js/cerebro.js`, `static/js/esquema.js`, `static/js/hoja.js`, `static/js/hoy.js`, `static/js/item-list.js`, `static/js/proyectos.js`, `static/js/rutinas.js`, `static/js/universidad.js`, `static/js/vault.js`, `templates/_items.html`, `templates/_layout.html`, `templates/inbox.html`, `templates/index.html` | Lucide 0.460 (ISC) |
| `chevron-left` | Notas, Volver, Anterior | `static/js/calendario-dia.js`, `static/js/calendario.js`, `static/js/campos.js`, `static/js/grafo-explorar.js`, `static/js/pdf-visor.js`, `static/js/routines.js`, `templates/calendario.html`, `templates/comidas.html`, `templates/economia.html`, `templates/herramientas.html`, `templates/index.html`, `templates/proyectos.html`, `templates/rendimiento.html`, `templates/revision.html`, `templates/rutinas.html`, `templates/universidad.html` | Lucide 0.460 (ISC) |
| `chevron-right` | Raíz, Siguiente, Descartadas | `static/js/buscar.js`, `static/js/calendario-dia.js`, `static/js/calendario.js`, `static/js/campos.js`, `static/js/cerebro.js`, `static/js/dar-formato.js`, `static/js/enlaces-sugeridos.js`, `static/js/grafo-descubrir.js`, `static/js/grafo-explorar.js`, `static/js/herramientas.js`, `static/js/pdf-visor.js`, `static/js/proyectos.js`, `static/js/red.js`, `static/js/repaso.js`, `static/js/repos.js`, `static/js/routines.js`, `static/js/rutas.js`, `static/js/uni-temas.js`, `templates/_items.html`, `templates/_layout.html`, `templates/calendario.html`, `templates/comidas.html`, `templates/economia.html`, `templates/rendimiento.html`, `templates/revision.html`, `templates/rutinas.html` | Lucide 0.460 (ISC) |
| `chevron-up` | Subir, Subir «, Alinear arriba | `comidas/static/js/comidas.js`, `static/js/board.js`, `static/js/calendar.js`, `static/js/gestion.js`, `static/js/item-list.js`, `static/js/rutinas.js`, `static/js/vault.js` | Lucide 0.460 (ISC) |
| `chevrons-down` | — | `static/js/board.js` | Lucide 0.460 (ISC) |
| `chevrons-up` | — | `static/js/board.js` | Lucide 0.460 (ISC) |
| `circle` | Color de «, Pendientes, Óvalo (O o 4) | `static/js/calendar.js`, `static/js/calendario-dia.js`, `static/js/proyectos-ficha.js`, `static/js/proyectos.js`, `static/js/rutas.js`, `templates/inbox.html`, `templates/tareas.html` | Lucide 0.460 (ISC) |
| `circle-check` | kcal, Name, Bien | `comidas/static/js/comidas.js`, `static/js/atrasadas.js`, `static/js/board.js`, `static/js/calendar.js`, `static/js/calendario-dia.js`, `static/js/cerebro.js`, `static/js/dar-formato.js`, `static/js/esquema.js`, `static/js/grafo-explorar.js`, `static/js/hoy.js`, `static/js/ia-flashcards.js`, `static/js/ia-notas.js`, `static/js/proyectos-ficha.js`, `static/js/proyectos.js`, `static/js/registro.js`, `static/js/rendimiento.js`, `static/js/repaso.js`, `static/js/routines.js`, `static/js/rutas.js`, `static/js/tema-propio.js`, `static/js/ui.js`, `static/js/universidad.js`, `static/js/vault.js`, `templates/revision.html`, `templates/tareas.html` | Lucide 0.460 (ISC) |
| `circle-check-big` | — | `static/js/rutas-lienzo.js`, `static/js/rutas.js` | Lucide 0.460 (ISC) |
| `circle-dashed` | Sin ver, Repasado, Sin datos | `static/js/hoy.js`, `static/js/proyectos.js`, `static/js/rendimiento.js`, `static/js/rutas.js`, `static/js/tareas-vistas.js`, `static/js/universidad.js` | Lucide 0.460 (ISC) |
| `circle-dollar-sign` | — | dinámico (nombre construido en el código) o reserva | Lucide 0.460 (ISC) |
| `circle-dot` | Sin ver, Repasado, En curso | `static/js/board.js`, `static/js/item-list.js`, `static/js/proyectos-ficha.js`, `static/js/universidad.js`, `templates/graph.html` | Lucide 0.460 (ISC) |
| `circle-help` | Marcar para entender mejor | `static/js/cerebro.js`, `static/js/lapiz-perfecto.js`, `templates/buscar.html` | Lucide 0.460 (ISC) |
| `circle-pause` | — | dinámico (nombre construido en el código) o reserva | Lucide 0.460 (ISC) |
| `circle-play` | Usar | `static/js/plantillas.js`, `static/js/simulacion.js` | Lucide 0.460 (ISC) |
| `circle-plus` | — | dinámico (nombre construido en el código) o reserva | Lucide 0.460 (ISC) |
| `circle-stop` | — | dinámico (nombre construido en el código) o reserva | Lucide 0.460 (ISC) |
| `circle-x` | — | dinámico (nombre construido en el código) o reserva | Lucide 0.460 (ISC) |
| `clipboard-check` | Revisión semanal | `core/templating.py`, `static/js/palette.js`, `templates/revision.html` | Lucide 0.460 (ISC) |
| `clipboard-copy` | Copiar prompt para la IA, Copia al portapapeles el prompt de siempre para la IA (se ed | `static/js/calendario.js`, `static/js/universidad.js`, `templates/universidad.html` | Lucide 0.460 (ISC) |
| `clipboard-list` | — | `static/js/board.js` | Lucide 0.460 (ISC) |
| `clipboard-paste` | Crear, Pegar líneas…, Pega una lista: una tarea por línea; las sangradas, subtarea | `static/js/board.js`, `static/js/grafica.js`, `static/js/proyectos.js` | Lucide 0.460 (ISC) |
| `clock` | Name, Empieza a las, Quitar la hora | `comidas/static/js/comidas.js`, `static/js/calendar.js`, `static/js/calendario.js`, `static/js/campos.js`, `static/js/item-list.js`, `static/js/rutinas.js`, `static/js/vault.js`, `templates/calendario.html`, `templates/comidas.html` | Lucide 0.460 (ISC) |
| `clock-3` | — | dinámico (nombre construido en el código) o reserva | Lucide 0.460 (ISC) |
| `clock-alert` | — | `static/js/atrasadas.js`, `static/js/reminders.js` | Lucide 0.460 (ISC) |
| `cloud` | — | dinámico (nombre construido en el código) o reserva | Lucide 0.460 (ISC) |
| `cloud-fog` | — | dinámico (nombre construido en el código) o reserva | Lucide 0.460 (ISC) |
| `code` | Código, JSON ·, Código en línea | `static/js/cerebro.js`, `static/js/cuaderno.js`, `static/js/dar-formato.js`, `static/js/gestion.js`, `templates/index.html` | Lucide 0.460 (ISC) |
| `coffee` | Franja desayuno | `comidas/static/js/comidas.js`, `templates/comidas.html` | Lucide 0.460 (ISC) |
| `columns-2` | Vista previa al lado, Centrar en horizontal, Editor y previsualización | `static/js/board.js`, `static/js/cuaderno.js`, `templates/index.html` | Lucide 0.460 (ISC) |
| `columns-3` | — | dinámico (nombre construido en el código) o reserva | Lucide 0.460 (ISC) |
| `command` | Atajo Ctrl | `templates/inbox.html` | Lucide 0.460 (ISC) |
| `compass` | Name, Aún no hay conexiones, Viajes entre notas, estadísticas y qué escribir ahora | `static/js/grafo-explorar.js`, `templates/404.html`, `templates/graph.html` | Lucide 0.460 (ISC) |
| `cookie` | Franja extras | `comidas/static/js/comidas.js` | Lucide 0.460 (ISC) |
| `copy` | Abrir, Copiar, Copiar « | `static/js/board.js`, `static/js/calendar.js`, `static/js/grafica.js`, `static/js/hoja.js`, `static/js/hojas.js`, `static/js/item-copy.js`, `static/js/item-list.js`, `static/js/nota-lectura.js`, `static/js/plantillas.js`, `static/js/proyectos.js`, `static/js/red.js`, `static/js/rutinas.js`, `static/js/universidad.js`, `static/js/vault.js`, `templates/gestion.html`, `templates/inbox.html`, `templates/index.html` | Lucide 0.460 (ISC) |
| `copy-plus` | 1.º y 2.º en, Primero y segundo, Hacer una copia mía | `comidas/static/js/comidas.js`, `static/js/board.js`, `static/js/calendario.js`, `static/js/plantillas.js` | Lucide 0.460 (ISC) |
| `corner-down-right` | Conviene ver antes…, Hacerla subtarea de…, Llevarla a otra tarea… | `static/js/board.js`, `static/js/esquema.js`, `static/js/item-list.js`, `static/js/rutas.js` | Lucide 0.460 (ISC) |
| `corner-left-up` | — | `static/js/uni-temas.js` | Lucide 0.460 (ISC) |
| `cpu` | Pantalla del ESP32 (repaso de notas y fondo) | `static/js/hojas.js`, `static/js/palette.js`, `static/js/red.js` | Lucide 0.460 (ISC) |
| `credit-card` | — | `static/js/economia.js` | Lucide 0.460 (ISC) |
| `crosshair` | Ver en el grafo | `static/js/grafo-descubrir.js` | Lucide 0.460 (ISC) |
| `crown` | — | dinámico (nombre construido en el código) o reserva | Lucide 0.460 (ISC) |
| `database-backup` | Copias de seguridad | `core/templating.py`, `static/js/backups.js`, `static/js/palette.js`, `templates/backups.html` | Lucide 0.460 (ISC) |
| `diamond` | Rombo (D o 3) | `static/js/board.js`, `static/js/trazos.js`, `templates/inbox.html` | Lucide 0.460 (ISC) |
| `dices` | Sorpréndeme | `static/js/grafo-explorar.js` | Lucide 0.460 (ISC) |
| `download` | JSON, Tus datos, Descargar | `comidas/static/js/comidas.js`, `static/js/backups.js`, `static/js/board.js`, `static/js/calendario.js`, `static/js/convertir.js`, `static/js/cuaderno.js`, `static/js/facturas.js`, `static/js/proyectos-ficha.js`, `static/js/rendimiento.js`, `templates/economia.html`, `templates/gestion.html` | Lucide 0.460 (ISC) |
| `droplet` | — | dinámico (nombre construido en el código) o reserva | Lucide 0.460 (ISC) |
| `droplets` | — | dinámico (nombre construido en el código) o reserva | Lucide 0.460 (ISC) |
| `dumbbell` | Entrenamiento | `static/js/registro.js` | Lucide 0.460 (ISC) |
| `egg` | — | dinámico (nombre construido en el código) o reserva | Lucide 0.460 (ISC) |
| `ellipsis` | Más acciones | `comidas/static/js/comidas.js`, `static/js/backups.js`, `static/js/esquema.js`, `static/js/facturas.js`, `static/js/grafica.js`, `static/js/hoja.js`, `static/js/hojas.js`, `static/js/item-list.js`, `static/js/plantillas.js`, `static/js/proyectos-ficha.js`, `static/js/proyectos.js`, `static/js/rutas.js`, `static/js/rutinas.js`, `static/js/tareas-mapa.js`, `static/js/universidad.js`, `static/js/vault.js`, `templates/_layout.html`, `templates/calendario.html`, `templates/comidas.html`, `templates/inbox.html`, `templates/index.html`, `templates/proyectos.html`, `templates/universidad.html` | Lucide 0.460 (ISC) |
| `ellipsis-vertical` | Opciones de la línea | `static/js/grafica.js` | Lucide 0.460 (ISC) |
| `eraser` | Vaciar, Borrador (E), Vaciar el tablero | `static/js/board.js`, `static/js/hoja.js`, `templates/inbox.html` | Lucide 0.460 (ISC) |
| `euro` | — | `static/js/hoja.js` | Lucide 0.460 (ISC) |
| `external-link` | Abrir, Abrir «, Abrir la nota | `static/js/board.js`, `static/js/calendar.js`, `static/js/cerebro.js`, `static/js/economia.js`, `static/js/hoja-vinculos.js`, `static/js/item-list.js`, `static/js/pdf-visor.js`, `static/js/proyectos-ficha.js`, `static/js/proyectos.js`, `static/js/repos.js`, `static/js/rutas.js`, `static/js/universidad.js`, `static/js/vault.js`, `templates/inbox.html` | Lucide 0.460 (ISC) |
| `eye` | Ver, Previsualizar, Vídeos quitados ( | `static/js/facturas.js`, `static/js/grafica.js`, `static/js/rutas.js`, `templates/index.html` | Lucide 0.460 (ISC) |
| `eye-off` | Quitar de «, Quitar de la hoja, No sugerir nunca « | `static/js/enlaces-sugeridos.js`, `static/js/grafica.js`, `static/js/rutas.js`, `static/js/universidad.js` | Lucide 0.460 (ISC) |
| `file` | Cambiar el fondo… | `static/js/esp32-pantalla.js`, `static/js/facturas.js`, `static/js/proyectos-ficha.js`, `templates/economia.html` | Lucide 0.460 (ISC) |
| `file-audio` | — | dinámico (nombre construido en el código) o reserva | Lucide 0.460 (ISC) |
| `file-code` | — | `static/js/convertir.js` | Lucide 0.460 (ISC) |
| `file-down` | Descargar CSV | `static/js/hoja.js` | Lucide 0.460 (ISC) |
| `file-image` | Descargar vector (SVG) | `static/js/grafica.js` | Lucide 0.460 (ISC) |
| `file-input` | Importar Excel o CSV… | `static/js/hoja.js` | Lucide 0.460 (ISC) |
| `file-json` | Exportar como JSON | `static/js/board.js` | Lucide 0.460 (ISC) |
| `file-plus` | Nueva nota, Crear los apuntes, Llevar a una nota… | `static/js/item-list.js`, `static/js/palette.js`, `static/js/universidad.js` | Lucide 0.460 (ISC) |
| `file-search` | — | `static/js/palette.js` | Lucide 0.460 (ISC) |
| `file-spreadsheet` | Descargar Excel (.xlsx) | `static/js/hoja.js` | Lucide 0.460 (ISC) |
| `file-symlink` | — | dinámico (nombre construido en el código) o reserva | Lucide 0.460 (ISC) |
| `file-text` | Notas, Abrir, Facturas | `static/js/convertir.js`, `static/js/facturas.js`, `static/js/grafo-explorar.js`, `static/js/item-copy.js`, `static/js/item-list.js`, `static/js/lienzo-paneles.js`, `static/js/pdf-visor.js`, `static/js/plantillas.js`, `static/js/proyectos-ficha.js`, `static/js/uni-ejercicios.js`, `static/js/uni-temas.js`, `static/js/universidad.js`, `templates/economia.html` | Lucide 0.460 (ISC) |
| `file-type` | — | dinámico (nombre construido en el código) o reserva | Lucide 0.460 (ISC) |
| `file-up` | Importar JSON… | `static/js/board.js`, `static/js/proyectos-ficha.js`, `templates/economia.html` | Lucide 0.460 (ISC) |
| `file-video` | — | dinámico (nombre construido en el código) o reserva | Lucide 0.460 (ISC) |
| `file-x` | No encontrados ( | `static/js/convertir.js`, `static/js/universidad.js` | Lucide 0.460 (ISC) |
| `files` | Unir en un PDF | `static/js/convertir.js` | Lucide 0.460 (ISC) |
| `film` | Ocio | `static/js/convertir.js`, `static/js/economia.js` | Lucide 0.460 (ISC) |
| `filter` | por los filtros. | `static/js/buscar.js`, `static/js/calendario-dia.js` | Lucide 0.460 (ISC) |
| `fingerprint` | — | dinámico (nombre construido en el código) o reserva | Lucide 0.460 (ISC) |
| `fish` | — | dinámico (nombre construido en el código) o reserva | Lucide 0.460 (ISC) |
| `flag` | Prioridad | `static/js/cerebro.js`, `static/js/hoy.js`, `static/js/item-list.js`, `static/js/items.js`, `static/js/proyectos.js`, `static/js/tareas-mapa.js`, `static/js/tareas-vistas.js`, `static/js/universidad.js`, `templates/_items.html`, `templates/universidad.html` | Lucide 0.460 (ISC) |
| `flag-off` | Sin prioridad | `static/js/item-list.js`, `static/js/proyectos.js` | Lucide 0.460 (ISC) |
| `flame` | Racha | `comidas/static/js/comidas.js`, `static/js/item-list.js`, `static/js/registro.js`, `static/js/rutinas.js`, `templates/graph.html`, `templates/index.html` | Lucide 0.460 (ISC) |
| `flask-conical` | — | `static/js/universidad.js` | Lucide 0.460 (ISC) |
| `folder` | Categoría, Documentos | `static/js/categorias.js`, `static/js/item-list.js`, `static/js/proyectos.js`, `static/js/tareas-mapa.js`, `static/js/tareas-vistas.js`, `static/js/tareas.js`, `static/js/uni-temas.js`, `static/js/universidad.js`, `templates/_items.html`, `templates/index.html` | Lucide 0.460 (ISC) |
| `folder-check` | Existe | `static/js/universidad.js` | Lucide 0.460 (ISC) |
| `folder-input` | Llevar «, Meter en «, Mover a otra rama… | `static/js/item-list.js`, `static/js/proyectos.js`, `static/js/rutas.js`, `static/js/tareas-mapa.js`, `static/js/tareas.js`, `static/js/universidad.js` | Lucide 0.460 (ISC) |
| `folder-open` | Abrir, Copiar ruta, Abrir la carpeta | `static/js/palette.js`, `static/js/proyectos.js`, `static/js/universidad.js` | Lucide 0.460 (ISC) |
| `folder-plus` | Nueva categoría…, Nueva categoría dentro de, Un título para agrupar tareas (y versiones) debajo; con tare | `static/js/categorias.js`, `static/js/proyectos.js`, `templates/tareas.html` | Lucide 0.460 (ISC) |
| `folder-search` | Examinar… | `static/js/universidad.js` | Lucide 0.460 (ISC) |
| `folder-sync` | Sincronizar con carpeta, Añade los temas nuevos de las carpetas; no borra nada ni toc | `static/js/universidad.js`, `templates/universidad.html` | Lucide 0.460 (ISC) |
| `folder-tree` | Asignaturas desde las carpetas, Todo lo de la carpeta (también código) | `static/js/universidad.js` | Lucide 0.460 (ISC) |
| `folder-x` | Carpeta, Sin categoría | `static/js/categorias.js`, `static/js/universidad.js` | Lucide 0.460 (ISC) |
| `gauge` | La semana frente a tu objetivo | `templates/comidas.html` | Lucide 0.460 (ISC) |
| `gift` | — | dinámico (nombre construido en el código) o reserva | Lucide 0.460 (ISC) |
| `git-branch` | Proyecto | `static/js/board.js`, `static/js/proyectos.js`, `templates/backups.html` | Lucide 0.460 (ISC) |
| `git-branch-plus` | — | `static/js/board.js` | Lucide 0.460 (ISC) |
| `git-commit-horizontal` | Git | `static/js/proyectos.js` | Lucide 0.460 (ISC) |
| `git-compare` | Ver diferencias | `static/js/conflict.js` | Lucide 0.460 (ISC) |
| `globe` | Web, Web y artículos | `static/js/compartir.js`, `static/js/palette.js`, `static/js/universidad.js`, `static/js/vault.js`, `templates/compartir.html`, `templates/vault.html` | Lucide 0.460 (ISC) |
| `graduation-cap` | Estudio | `core/templating.py`, `static/js/board.js`, `static/js/calendar.js`, `static/js/calendario-dia.js`, `static/js/contexto.js`, `static/js/economia.js`, `static/js/lienzo-paneles.js`, `static/js/registro.js`, `static/js/rendimiento.js`, `static/js/tareas-vistas.js`, `static/js/tareas.js` | Lucide 0.460 (ISC) |
| `grid-3x3` | Cuadrícula (G), Cuadrícula y ajuste | `static/js/board.js`, `templates/inbox.html` | Lucide 0.460 (ISC) |
| `grip-vertical` | Mover «, Arrastra para colocarlo: toma la hora de ese sitio | `static/js/esquema.js`, `static/js/item-list.js`, `static/js/proyectos.js`, `static/js/rejilla.js`, `static/js/rutinas.js`, `static/js/uni-temas.js`, `static/js/universidad.js`, `static/js/vault.js` | Lucide 0.460 (ISC) |
| `group` | Estado, Vista (V), Herramienta | `static/js/board.js`, `static/js/pdf-notas.js`, `static/js/proyectos-ficha.js`, `static/js/proyectos.js` | Lucide 0.460 (ISC) |
| `hand` | Desplazar el lienzo (H), Hecha a mano: añade vídeos de YouTube, en, Desplazar el lienzo (H o Espacio + arrastrar) | `static/js/rutas.js`, `templates/inbox.html` | Lucide 0.460 (ISC) |
| `hand-coins` | Deudas | `static/js/economia.js`, `templates/economia.html` | Lucide 0.460 (ISC) |
| `hash` | Sección, Sección nueva en, Llevar a la sección… | `static/js/esquema.js`, `static/js/hoja.js` | Lucide 0.460 (ISC) |
| `heading` | — | `static/js/hoja.js` | Lucide 0.460 (ISC) |
| `heading-1` | Título 1 | `templates/index.html` | Lucide 0.460 (ISC) |
| `heading-2` | Título, Título 2 | `static/js/cuaderno.js`, `static/js/dar-formato.js`, `templates/index.html` | Lucide 0.460 (ISC) |
| `heading-3` | Título 3 | `templates/index.html` | Lucide 0.460 (ISC) |
| `heart-pulse` | Salud | `static/js/economia.js` | Lucide 0.460 (ISC) |
| `hexagon` | — | dinámico (nombre construido en el código) o reserva | Lucide 0.460 (ISC) |
| `highlighter` | Tiene anotaciones, Marcar el párrafo | `static/js/universidad.js`, `templates/index.html` | Lucide 0.460 (ISC) |
| `history` | Historial (versiones, seguir escribiendo, registro) | `static/js/board.js`, `static/js/buscar.js`, `static/js/cerebro.js`, `static/js/proyectos.js`, `static/js/rendimiento.js`, `static/js/timer.js`, `templates/revision.html` | Lucide 0.460 (ISC) |
| `hourglass` | Pomodoro, Pomodoro 25 + 5, Fecha límite: hacerla antes de ese día, no ese día | `static/js/hoy.js`, `static/js/item-list.js`, `static/js/items.js`, `static/js/palette.js`, `static/js/tareas-mapa.js`, `static/js/timer.js` | Lucide 0.460 (ISC) |
| `house` | Raíz, Casa, Volver al origen | `static/js/economia.js`, `static/js/grafica.js`, `static/js/uni-temas.js` | Lucide 0.460 (ISC) |
| `image` | Buscar foto, Cambiar el fondo…, Descargar imagen (PNG) | `comidas/static/js/comidas.js`, `static/js/convertir.js`, `static/js/esp32-pantalla.js`, `static/js/facturas.js`, `static/js/grafica.js`, `templates/comidas.html` | Lucide 0.460 (ISC) |
| `image-down` | Exportar como PNG | `static/js/board.js` | Lucide 0.460 (ISC) |
| `inbox` | Inbox | `static/js/inbox.js`, `static/js/item-list.js`, `static/js/palette.js`, `static/js/proyectos.js`, `static/js/tareas.js`, `static/js/ui.js`, `templates/inbox.html` | Lucide 0.460 (ISC) |
| `info` | Este proyecto tenía su bitácora como nota, Con 3 pesajes en al menos una semana verá | `comidas/static/js/comidas.js`, `static/js/cuaderno.js`, `static/js/red.js`, `static/js/ui.js` | Lucide 0.460 (ISC) |
| `italic` | Cursiva, Cursiva (Ctrl+I) | `static/js/cuaderno.js`, `static/js/hoja.js`, `templates/index.html` | Lucide 0.460 (ISC) |
| `kanban` | Tablero de la tarea… | `static/js/item-list.js` | Lucide 0.460 (ISC) |
| `key-round` | — | dinámico (nombre construido en el código) o reserva | Lucide 0.460 (ISC) |
| `keyboard` | Atajos de teclado | `static/js/hoja.js` | Lucide 0.460 (ISC) |
| `landmark` | — | `static/js/economia.js` | Lucide 0.460 (ISC) |
| `laptop` | — | `static/js/red.js` | Lucide 0.460 (ISC) |
| `layers` | Repaso y flashcards | `static/js/board.js`, `static/js/buscar.js`, `static/js/calendar.js`, `static/js/cerebro.js`, `static/js/contexto.js`, `static/js/hoy.js`, `static/js/ia-flashcards.js`, `static/js/palette.js`, `templates/hoy.html`, `templates/inbox.html`, `templates/index.html`, `templates/repaso.html` | Lucide 0.460 (ISC) |
| `layout-dashboard` | Tablero en blanco | `static/js/board.js`, `static/js/rutas.js` | Lucide 0.460 (ISC) |
| `layout-grid` | Organizar, Cuadrícula, Cuadrícula (R) | `static/js/board.js`, `static/js/plantillas.js`, `static/js/proyectos.js`, `static/js/rejilla.js`, `static/js/rutas.js`, `templates/comidas.html`, `templates/economia.html`, `templates/inbox.html`, `templates/tareas.html`, `templates/universidad.html` | Lucide 0.460 (ISC) |
| `layout-list` | Lista, Lista (R) | `templates/comidas.html` | Lucide 0.460 (ISC) |
| `layout-template` | Plantillas, Desde una plantilla, Empezar con «Mi día» | `comidas/static/js/comidas.js`, `static/js/board.js`, `static/js/calendario.js`, `static/js/item-list.js`, `static/js/rutinas.js`, `templates/rutinas.html` | Lucide 0.460 (ISC) |
| `leaf` | — | dinámico (nombre construido en el código) o reserva | Lucide 0.460 (ISC) |
| `library` | Baúl | `static/js/buscar.js`, `static/js/compartir.js`, `static/js/vault.js`, `templates/buscar.html`, `templates/compartir.html`, `templates/vault.html` | Lucide 0.460 (ISC) |
| `lightbulb` | Idea | `comidas/static/js/comidas.js`, `static/js/buscar.js`, `static/js/calendario-dia.js`, `static/js/cerebro.js`, `static/js/hoy.js`, `static/js/item-list.js`, `static/js/lienzo-paneles.js`, `static/js/palette.js`, `static/js/proyectos.js`, `static/js/revision.js`, `static/js/rutinas.js`, `static/js/timer.js`, `templates/_items.html`, `templates/tareas.html` | Lucide 0.460 (ISC) |
| `link` | Editar, Enlaces, Enlazar | `static/js/calendario.js`, `static/js/cerebro.js`, `static/js/compartir.js`, `static/js/cuaderno.js`, `static/js/grafo-descubrir.js`, `static/js/hoja-vinculos.js`, `static/js/hoja.js`, `static/js/hojas.js`, `static/js/item-list.js`, `static/js/proyectos-ficha.js`, `static/js/proyectos.js`, `static/js/rutas-lienzo.js`, `static/js/rutas.js`, `static/js/rutinas.js`, `templates/graph.html`, `templates/index.html` | Lucide 0.460 (ISC) |
| `link-2` | Ver «, Enlazar una tarea o idea | `static/js/cerebro.js`, `static/js/facturas.js`, `static/js/universidad.js` | Lucide 0.460 (ISC) |
| `list` | Todas, Lista, Lista (R) | `static/js/cuaderno.js`, `static/js/dar-formato.js`, `static/js/tareas.js`, `templates/index.html`, `templates/tareas.html`, `templates/universidad.html` | Lucide 0.460 (ISC) |
| `list-checks` | Subtareas, Checklist, Seleccionar | `static/js/board.js`, `static/js/hojas.js`, `static/js/item-copy.js`, `static/js/item-list.js`, `static/js/proyectos-ficha.js`, `static/js/proyectos.js`, `static/js/rutas-lienzo.js`, `static/js/rutas.js`, `static/js/tareas-mapa.js`, `templates/_items.html`, `templates/inbox.html`, `templates/tareas.html` | Lucide 0.460 (ISC) |
| `list-collapse` | Marcar para resumir | `static/js/cerebro.js` | Lucide 0.460 (ISC) |
| `list-filter` | Ninguna de las, Nada del historial coincide con « | `static/js/proyectos.js`, `templates/comidas.html` | Lucide 0.460 (ISC) |
| `list-ordered` | Lista numerada, Editar los pasos… | `comidas/static/js/comidas.js`, `static/js/plantillas.js`, `static/js/rutinas.js`, `templates/index.html` | Lucide 0.460 (ISC) |
| `list-plus` | Añadir un paso | `static/js/board.js`, `static/js/hoja.js`, `static/js/item-list.js`, `static/js/proyectos.js`, `templates/comidas.html` | Lucide 0.460 (ISC) |
| `list-todo` | Tareas | `core/templating.py`, `static/js/calendario-dia.js`, `static/js/item-list.js`, `static/js/palette.js`, `static/js/proyectos-ficha.js`, `static/js/proyectos.js`, `static/js/rutinas.js`, `static/js/tareas.js`, `static/js/universidad.js`, `templates/hoy.html`, `templates/inbox.html`, `templates/tareas.html` | Lucide 0.460 (ISC) |
| `list-tree` | Esquema | `templates/graph.html`, `templates/universidad.html` | Lucide 0.460 (ISC) |
| `locate-fixed` | — | dinámico (nombre construido en el código) o reserva | Lucide 0.460 (ISC) |
| `lock` | Name, Nota cifrada, Versión cifrada | `static/js/board.js`, `static/js/buscar.js`, `static/js/cerebro.js`, `static/js/gestion.js`, `static/js/graph.js`, `static/js/ia-flashcards.js`, `static/js/ia-notas.js`, `static/js/nota-lectura.js`, `templates/graph.html`, `templates/inbox.html` | Lucide 0.460 (ISC) |
| `lock-open` | Cifrar nota, Nota privada (cifrada en el navegador) | `static/js/board.js`, `static/js/cerebro.js`, `templates/index.html` | Lucide 0.460 (ISC) |
| `log-out` | Cerrar sesión | `templates/_layout.html` | Lucide 0.460 (ISC) |
| `map` | Minimapa, Minimapa (M) | `templates/inbox.html` | Lucide 0.460 (ISC) |
| `map-pin` | Dónde | `static/js/calendar.js`, `static/js/item-list.js`, `static/js/items.js`, `static/js/rutinas.js`, `static/js/universidad.js`, `templates/_items.html` | Lucide 0.460 (ISC) |
| `maximize-2` | Pantalla completa, Pantalla completa (F), Pantalla completa (Ctrl+Mayús+F) | `static/js/board.js`, `static/js/cuaderno.js`, `static/js/rutas.js`, `static/js/simulacion.js`, `templates/inbox.html` | Lucide 0.460 (ISC) |
| `menu` | del, Ordenar, Insertar | `comidas/static/js/comidas.js`, `static/js/atrasadas.js`, `static/js/backups.js`, `static/js/dar-formato.js`, `static/js/enlaces-sugeridos.js`, `static/js/esquema.js`, `static/js/facturas.js`, `static/js/grafica.js`, `static/js/hoja.js`, `static/js/hojas.js`, `static/js/item-list.js`, `static/js/plantillas.js`, `static/js/proyectos-ficha.js`, `static/js/proyectos.js`, `static/js/rutas.js`, `static/js/rutinas.js`, `static/js/tareas-mapa.js`, `static/js/ui.js`, `static/js/universidad.js`, `static/js/vault.js`, `templates/calendario.html`, `templates/comidas.html`, `templates/gestion.html`, `templates/inbox.html`, `templates/index.html`, `templates/proyectos.html`, `templates/universidad.html` | Lucide 0.460 (ISC) |
| `merge` | Incluye, Fusionar con otro tema… | `static/js/universidad.js` | Lucide 0.460 (ISC) |
| `message-square` | Adjuntos, Comentarios, <span class= | `static/js/proyectos-ficha.js`, `static/js/proyectos.js` | Lucide 0.460 (ISC) |
| `messages-square` | — | dinámico (nombre construido en el código) o reserva | Lucide 0.460 (ISC) |
| `milestone` | Name, Versión, Meter en | `static/js/categorias.js`, `static/js/esquema.js`, `static/js/hoy.js`, `static/js/item-list.js`, `static/js/proyectos-vistas.js`, `static/js/proyectos.js`, `templates/_items.html` | Lucide 0.460 (ISC) |
| `milk` | — | dinámico (nombre construido en el código) o reserva | Lucide 0.460 (ISC) |
| `minimize-2` | — | `static/js/board.js`, `static/js/cuaderno.js`, `static/js/simulacion.js` | Lucide 0.460 (ISC) |
| `minus` | Separador, Línea (L o 6), Menos decimales | `static/js/board.js`, `static/js/campos.js`, `static/js/cerebro.js`, `static/js/hoja-vinculos.js`, `static/js/hoja.js`, `templates/inbox.html` | Lucide 0.460 (ISC) |
| `monitor` | — | dinámico (nombre construido en el código) o reserva | Lucide 0.460 (ISC) |
| `monitor-off` | — | dinámico (nombre construido en el código) o reserva | Lucide 0.460 (ISC) |
| `moon` | Franja cena | `comidas/static/js/comidas.js`, `static/js/board.js`, `static/js/rendimiento.js`, `templates/comidas.html`, `templates/inbox.html` | Lucide 0.460 (ISC) |
| `moon-star` | — | `static/js/reminders.js`, `static/js/rendimiento.js`, `static/js/timer.js` | Lucide 0.460 (ISC) |
| `mouse-pointer-2` | Seleccionar y mover (V o 1) | `static/js/board.js`, `static/js/pdf-notas.js`, `templates/inbox.html` | Lucide 0.460 (ISC) |
| `move` | A Ideas, Pasar a, Al Inbox | `comidas/static/js/comidas-mover.js`, `comidas/static/js/comidas.js`, `static/js/item-list.js`, `static/js/universidad.js` | Lucide 0.460 (ISC) |
| `move-horizontal` | Ajustar el ancho | `static/js/hoja.js` | Lucide 0.460 (ISC) |
| `move-right` | Conector: arrastra de una forma a otra (A o 5) | `static/js/board.js`, `templates/inbox.html` | Lucide 0.460 (ISC) |
| `move-vertical` | — | dinámico (nombre construido en el código) o reserva | Lucide 0.460 (ISC) |
| `music` | — | `static/js/convertir.js` | Lucide 0.460 (ISC) |
| `network` | Red y dispositivos | `templates/_layout.html` | Lucide 0.460 (ISC) |
| `notebook-pen` | Notas | `core/templating.py`, `static/js/buscar.js`, `static/js/cerebro.js`, `static/js/gestion.js`, `static/js/item-list.js`, `static/js/nota-lectura.js`, `static/js/palette.js`, `static/js/rendimiento.js`, `static/js/tareas-vistas.js`, `static/js/universidad.js`, `templates/_items.html`, `templates/_layout.html`, `templates/buscar.html`, `templates/comidas.html`, `templates/gestion.html`, `templates/index.html` | Lucide 0.460 (ISC) |
| `notebook-text` | Name, Cuadernos, Cuaderno de | `static/js/buscar.js`, `static/js/cuaderno.js`, `static/js/palette.js`, `static/js/proyectos.js`, `static/js/universidad.js`, `templates/buscar.html` | Lucide 0.460 (ISC) |
| `octagon-alert` | Alerta | `static/js/hoy.js`, `static/js/rendimiento.js` | Lucide 0.460 (ISC) |
| `paint-bucket` | Color de fondo | `static/js/board.js`, `static/js/hoja.js` | Lucide 0.460 (ISC) |
| `paintbrush` | Pincel (copiar estilo), Pincel: copia este estilo y pinta con clic lo que quieras (E | `static/js/board.js` | Lucide 0.460 (ISC) |
| `palette` | Colores, Ver todos, Color y trazo… | `static/js/calendar.js`, `static/js/grafica.js`, `static/js/grafo-explorar.js`, `static/js/rutas.js`, `templates/_layout.html`, `templates/calendario.html` | Lucide 0.460 (ISC) |
| `panel` | Marca del Panel (tres azulejos y un nodo enlazado) | `templates/backups.html` | Propio (MIT del proyecto) |
| `panel-bottom` | Elementos, Elementos del panel, Elementos del panel: tareas, eventos, proyectos, notas… (I) | `static/js/board.js`, `templates/inbox.html` | Lucide 0.460 (ISC) |
| `panel-left` | Plegar o desplegar el menú | `static/js/palette.js` | Lucide 0.460 (ISC) |
| `panel-left-close` | Plegar menú, Plegar menú (Ctrl+.) | `templates/_layout.html` | Lucide 0.460 (ISC) |
| `panel-left-open` | Plegar menú, Plegar menú (Ctrl+.) | `templates/_layout.html` | Lucide 0.460 (ISC) |
| `panel-right` | Detalles, Ver detalle, Detalles de « | `static/js/esquema.js`, `static/js/tareas.js` | Lucide 0.460 (ISC) |
| `paperclip` | Adjuntos, Comentarios, <span class= | `static/js/economia.js`, `static/js/facturas.js`, `static/js/proyectos-ficha.js`, `static/js/proyectos.js` | Lucide 0.460 (ISC) |
| `pause` | Pausar el contador | `static/js/grafica.js`, `static/js/grafo-explorar.js`, `static/js/hoy.js`, `static/js/item-list.js`, `static/js/routines.js`, `static/js/simulacion.js`, `static/js/timer.js` | Lucide 0.460 (ISC) |
| `pencil` | Editar | `comidas/static/js/comidas.js`, `static/js/board.js`, `static/js/categorias.js`, `static/js/cerebro.js`, `static/js/cuaderno.js`, `static/js/facturas.js`, `static/js/grafica.js`, `static/js/grafo-explorar.js`, `static/js/hoja-vinculos.js`, `static/js/hojas.js`, `static/js/hoy.js`, `static/js/item-list.js`, `static/js/plantillas.js`, `static/js/proyectos-ficha.js`, `static/js/proyectos.js`, `static/js/rendimiento.js`, `static/js/rutas.js`, `static/js/rutinas.js`, `static/js/tareas-vistas.js`, `static/js/universidad.js`, `static/js/vault.js`, `templates/comidas.html`, `templates/graph.html`, `templates/inbox.html`, `templates/index.html`, `templates/rendimiento.html` | Lucide 0.460 (ISC) |
| `pencil-ruler` | Name, Nuevo ejercicio, Ejercicios hechos | `static/js/uni-ejercicios.js`, `static/js/universidad.js` | Lucide 0.460 (ISC) |
| `percent` | — | `static/js/hoja.js` | Lucide 0.460 (ISC) |
| `piggy-bank` | — | `static/js/economia.js` | Lucide 0.460 (ISC) |
| `pin` | del, Name, Fijar | `comidas/static/js/comidas.js`, `static/js/cerebro.js`, `templates/graph.html`, `templates/index.html` | Lucide 0.460 (ISC) |
| `pin-off` | — | `comidas/static/js/comidas.js` | Lucide 0.460 (ISC) |
| `play` | Empezar, Empezar «, Seguir hoy | `static/js/cerebro.js`, `static/js/grafica.js`, `static/js/grafo-explorar.js`, `static/js/hoy.js`, `static/js/item-list.js`, `static/js/registro.js`, `static/js/routines.js`, `static/js/rutinas.js`, `static/js/simulacion.js`, `static/js/timer.js`, `static/js/vault.js` | Lucide 0.460 (ISC) |
| `plug-zap` | Estado de las conexiones | `static/js/ia-flashcards.js`, `static/js/ia-notas.js`, `static/js/palette.js`, `static/js/rendimiento.js`, `templates/_layout.html` | Lucide 0.460 (ISC) |
| `plus` | Crear / capturar | `comidas/static/js/comidas.js`, `static/js/board.js`, `static/js/calendario-dia.js`, `static/js/campos.js`, `static/js/cerebro.js`, `static/js/convertir.js`, `static/js/economia.js`, `static/js/esquema.js`, `static/js/grafica.js`, `static/js/hoja-vinculos.js`, `static/js/hoja.js`, `static/js/hojas.js`, `static/js/ia-flashcards.js`, `static/js/item-list.js`, `static/js/palette.js`, `static/js/proyectos-ficha.js`, `static/js/proyectos.js`, `static/js/rendimiento.js`, `static/js/routines.js`, `static/js/rutas.js`, `static/js/rutinas.js`, `static/js/tareas-vistas.js`, `static/js/tiempo-auto.js`, `static/js/ui.js`, `static/js/uni-ejercicios.js`, `static/js/universidad.js`, `templates/_items.html`, `templates/comidas.html`, `templates/economia.html`, `templates/inbox.html`, `templates/index.html`, `templates/proyectos.html`, `templates/rutinas.html`, `templates/tareas.html`, `templates/universidad.html`, `templates/vault.html` | Lucide 0.460 (ISC) |
| `printer` | — | dinámico (nombre construido en el código) o reserva | Lucide 0.460 (ISC) |
| `puzzle` | — | `static/js/red.js` | Lucide 0.460 (ISC) |
| `quote` | Cita | `static/js/dar-formato.js`, `templates/index.html` | Lucide 0.460 (ISC) |
| `radar` | Redetectar | `static/js/red.js` | Lucide 0.460 (ISC) |
| `receipt` | Name | `static/js/economia.js`, `templates/economia.html` | Lucide 0.460 (ISC) |
| `redo-2` | Rehacer, Rehacer (Ctrl+Y), Rehacer (Ctrl+Shift+Z) | `static/js/board.js`, `static/js/hoja.js`, `static/js/pdf-notas.js`, `templates/inbox.html` | Lucide 0.460 (ISC) |
| `refresh-cw` | Llegó desde, Buscar nuevos, Recolocar con la física | `static/js/calendar.js`, `static/js/calendario.js`, `static/js/ia-ajustes.js`, `static/js/rutas.js`, `templates/graph.html` | Lucide 0.460 (ISC) |
| `repeat` | Rutina | `static/js/board.js`, `static/js/buscar.js`, `static/js/calendar.js`, `static/js/calendario-dia.js`, `static/js/cerebro.js`, `static/js/item-list.js`, `static/js/lienzo-paneles.js`, `static/js/palette.js`, `static/js/plantillas.js`, `static/js/registro.js`, `static/js/reminders.js`, `static/js/rendimiento.js`, `static/js/revision.js`, `static/js/rutinas.js`, `static/js/timer.js`, `static/js/universidad.js`, `templates/_items.html`, `templates/economia.html`, `templates/inbox.html`, `templates/revision.html`, `templates/rutinas.html` | Lucide 0.460 (ISC) |
| `replace` | Pegar estilo | `static/js/board.js` | Lucide 0.460 (ISC) |
| `rocket` | Name, Proyectos, Ir a Proyectos | `static/js/board.js`, `static/js/contexto.js`, `static/js/herramientas.js`, `static/js/hojas.js`, `static/js/hoy.js`, `static/js/lienzo-paneles.js`, `static/js/palette.js`, `static/js/proyectos.js`, `static/js/tareas-vistas.js`, `static/js/tareas.js`, `templates/hoy.html`, `templates/proyectos.html` | Lucide 0.460 (ISC) |
| `rotate-ccw` | Reintentar / restaurar | `static/js/backups.js`, `static/js/board.js`, `static/js/calendar.js`, `static/js/enlaces-sugeridos.js`, `static/js/grafo-descubrir.js`, `static/js/item-list.js`, `static/js/proyectos.js`, `static/js/rejilla.js`, `static/js/rendimiento.js`, `static/js/simulacion.js`, `static/js/ui.js` | Lucide 0.460 (ISC) |
| `route` | Hoja de ruta…, Viajar desde aquí, Revisar la hoja de ruta: ramas, orden y dependencias | `static/js/board.js`, `static/js/rutas-lienzo.js`, `static/js/rutas.js`, `templates/graph.html`, `templates/inbox.html` | Lucide 0.460 (ISC) |
| `rows-3` | — | dinámico (nombre construido en el código) o reserva | Lucide 0.460 (ISC) |
| `ruler` | — | dinámico (nombre construido en el código) o reserva | Lucide 0.460 (ISC) |
| `salad` | Ingredientes | `static/js/gestion.js`, `templates/gestion.html` | Lucide 0.460 (ISC) |
| `save` | Guardar, Guardar ahora, Guardar selección | `comidas/static/js/comidas.js`, `static/js/board.js`, `static/js/cerebro.js`, `static/js/rendimiento.js`, `templates/comidas.html`, `templates/graph.html`, `templates/inbox.html` | Lucide 0.460 (ISC) |
| `scale` | Peso y medidas | `templates/comidas.html` | Lucide 0.460 (ISC) |
| `scan` | Ajustar a pantalla, Ajustar a lo dibujado, Encuadrar todo el grafo | `static/js/grafica.js`, `templates/graph.html`, `templates/inbox.html` | Lucide 0.460 (ISC) |
| `scan-eye` | — | dinámico (nombre construido en el código) o reserva | Lucide 0.460 (ISC) |
| `scan-search` | Temas nuevos de la carpeta | `static/js/board.js`, `static/js/universidad.js` | Lucide 0.460 (ISC) |
| `school` | Name, Ir a Universidad, Tu universidad, por asignaturas | `static/js/hoy.js`, `static/js/palette.js`, `static/js/rutinas.js`, `static/js/universidad.js`, `templates/universidad.html` | Lucide 0.460 (ISC) |
| `scissors` | Dividir en nota nueva, Mover selección a nota nueva, Mover la selección a una nota nueva | `static/js/cerebro.js`, `templates/index.html` | Lucide 0.460 (ISC) |
| `search` | Buscar | `comidas/static/js/comidas.js`, `static/js/board.js`, `static/js/campos.js`, `static/js/cerebro.js`, `static/js/hoja-vinculos.js`, `static/js/hoja.js`, `static/js/palette.js`, `static/js/plantillas.js`, `static/js/proyectos.js`, `static/js/rutas.js`, `static/js/ui.js`, `static/js/universidad.js`, `static/js/vault.js`, `templates/404.html`, `templates/_layout.html`, `templates/buscar.html`, `templates/comidas.html`, `templates/economia.html`, `templates/gestion.html`, `templates/inbox.html`, `templates/index.html`, `templates/tareas.html`, `templates/universidad.html`, `templates/vault.html` | Lucide 0.460 (ISC) |
| `send` | Comentar | `static/js/proyectos-ficha.js` | Lucide 0.460 (ISC) |
| `send-to-back` | Al fondo, Enviar al fondo | `static/js/board.js` | Lucide 0.460 (ISC) |
| `settings` | Ajustes | `static/js/universidad.js`, `templates/_layout.html` | Lucide 0.460 (ISC) |
| `shapes` | Name, Formas, Sin esquemas | `static/js/board.js`, `static/js/convertir.js`, `static/js/proyectos.js`, `templates/inbox.html` | Lucide 0.460 (ISC) |
| `share` | — | `templates/compartir.html` | Lucide 0.460 (ISC) |
| `sheet` | Name, Hoja «, Hoja de cálculo | `static/js/convertir.js`, `static/js/herramientas.js`, `static/js/hoja-vinculos.js`, `static/js/hojas.js`, `static/js/item-list.js`, `static/js/proyectos-ficha.js`, `static/js/proyectos.js` | Lucide 0.460 (ISC) |
| `shield-check` | Name, Nada pendiente, Cómo activar HTTPS | `static/js/backups.js`, `static/js/cerebro.js`, `static/js/convertir.js`, `static/js/rendimiento.js`, `static/js/repos.js`, `templates/backups.html` | Lucide 0.460 (ISC) |
| `shield-off` | Name, No se pudo cargar SinRastro | `static/js/sinrastro.js` | Lucide 0.460 (ISC) |
| `shirt` | — | dinámico (nombre construido en el código) o reserva | Lucide 0.460 (ISC) |
| `shopping-bag` | Compras, Quiero comprar | `static/js/economia.js`, `templates/economia.html` | Lucide 0.460 (ISC) |
| `shopping-cart` | Name, A la compra, Supermercado | `comidas/static/js/comidas-mover.js`, `comidas/static/js/comidas.js`, `static/js/economia.js`, `static/js/palette.js`, `templates/comidas.html` | Lucide 0.460 (ISC) |
| `shuffle` | Una al azar, Repasar una nota al azar: primero la recuerdas sin mirar | `static/js/cerebro.js`, `templates/index.html` | Lucide 0.460 (ISC) |
| `sigma` | Fórmula LaTeX | `static/js/cerebro.js`, `static/js/dar-formato.js` | Lucide 0.460 (ISC) |
| `signal` | — | dinámico (nombre construido en el código) o reserva | Lucide 0.460 (ISC) |
| `signature` | Trazo a mano | `static/js/board.js` | Lucide 0.460 (ISC) |
| `skip-back` | — | dinámico (nombre construido en el código) o reserva | Lucide 0.460 (ISC) |
| `skip-forward` | Saltar | `static/js/routines.js`, `static/js/rutinas.js` | Lucide 0.460 (ISC) |
| `slash` | — | `static/js/board.js` | Lucide 0.460 (ISC) |
| `sliders-horizontal` | Paso del deslizador…, Panel de propiedades, Todas las propiedades | `static/js/board.js`, `static/js/grafica.js`, `templates/buscar.html`, `templates/inbox.html`, `templates/rendimiento.html` | Lucide 0.460 (ISC) |
| `smartphone` | Cerrar las demás sesiones | `templates/_layout.html` | Lucide 0.460 (ISC) |
| `smile` | Cómo estás | `static/js/rendimiento.js` | Lucide 0.460 (ISC) |
| `sparkles` | Name, Generar, Perfecto | `comidas/static/js/comidas.js`, `static/js/grafica.js`, `static/js/graph.js`, `static/js/ia-notas.js`, `static/js/rendimiento.js`, `templates/_layout.html`, `templates/graph.html`, `templates/inbox.html`, `templates/index.html` | Lucide 0.460 (ISC) |
| `spline` | — | `static/js/board.js`, `static/js/grafica.js` | Lucide 0.460 (ISC) |
| `split` | — | dinámico (nombre construido en el código) o reserva | Lucide 0.460 (ISC) |
| `square` | Solo editor, Caja (R o 2) | `static/js/esquema.js`, `static/js/hoja-vinculos.js`, `templates/inbox.html`, `templates/index.html` | Lucide 0.460 (ISC) |
| `square-check` | Tarea | `static/js/buscar.js`, `static/js/cerebro.js`, `static/js/compartir.js`, `static/js/cuaderno.js`, `static/js/hoja-vinculos.js`, `static/js/hoja.js`, `static/js/hoy.js`, `static/js/item-list.js`, `static/js/lienzo-paneles.js`, `static/js/palette.js`, `static/js/reminders.js`, `static/js/rendimiento.js`, `static/js/revision.js`, `static/js/rutinas.js`, `static/js/timer.js`, `static/js/universidad.js`, `templates/_items.html`, `templates/buscar.html`, `templates/compartir.html`, `templates/index.html` | Lucide 0.460 (ISC) |
| `square-dashed` | — | `static/js/board.js` | Lucide 0.460 (ISC) |
| `square-function` | Es una fórmula: se cambia en la hoja | `static/js/hoja-vinculos.js`, `static/js/hoja.js` | Lucide 0.460 (ISC) |
| `square-kanban` | — | `static/js/calendar.js`, `static/js/calendario-dia.js`, `static/js/proyectos.js` | Lucide 0.460 (ISC) |
| `square-pen` | Nueva nota, Formulario completo, Formulario completo (foto, ración…) | `static/js/cerebro.js`, `templates/comidas.html`, `templates/gestion.html`, `templates/index.html` | Lucide 0.460 (ISC) |
| `star` | Favorito | `comidas/static/js/comidas.js`, `static/js/cerebro.js`, `static/js/universidad.js`, `templates/comidas.html` | Lucide 0.460 (ISC) |
| `star-off` | — | `comidas/static/js/comidas.js` | Lucide 0.460 (ISC) |
| `sticky-note` | Nota adhesiva (S o 9) | `static/js/board.js`, `templates/inbox.html` | Lucide 0.460 (ISC) |
| `strikethrough` | Tachado | `templates/index.html` | Lucide 0.460 (ISC) |
| `sun` | Hoy | `static/js/board.js`, `static/js/calendario-dia.js`, `static/js/palette.js`, `static/js/reminders.js`, `templates/404.html`, `templates/hoy.html` | Lucide 0.460 (ISC) |
| `sun-moon` | — | `static/js/board.js` | Lucide 0.460 (ISC) |
| `sunrise` | Mañana, Mañana · | `static/js/atrasadas.js`, `static/js/reminders.js`, `static/js/rendimiento.js` | Lucide 0.460 (ISC) |
| `sunset` | Tarde | `static/js/rendimiento.js` | Lucide 0.460 (ISC) |
| `table` | Tabla, CSV ·, Ver como tabla | `static/js/cerebro.js`, `static/js/dar-formato.js`, `static/js/gestion.js`, `static/js/grafica.js`, `static/js/rendimiento.js` | Lucide 0.460 (ISC) |
| `table-2` | Gestión | `core/templating.py`, `static/js/proyectos.js`, `templates/gestion.html`, `templates/index.html` | Lucide 0.460 (ISC) |
| `tag` | — | `comidas/static/js/comidas.js`, `static/js/item-list.js`, `static/js/items.js`, `static/js/proyectos.js` | Lucide 0.460 (ISC) |
| `tags` | — | dinámico (nombre construido en el código) o reserva | Lucide 0.460 (ISC) |
| `target` | Presupuestos, Objetivo diario | `comidas/static/js/comidas.js`, `static/js/rendimiento.js`, `templates/comidas.html`, `templates/economia.html` | Lucide 0.460 (ISC) |
| `telescope` | Name, Nada por descubrir, Notas que hablan de lo mismo y no están enlazadas | `static/js/grafo-descubrir.js`, `templates/graph.html` | Lucide 0.460 (ISC) |
| `thermometer` | — | dinámico (nombre construido en el código) o reserva | Lucide 0.460 (ISC) |
| `timer` | Duración, Empezar contador, Actividad libre… | `comidas/static/js/comidas.js`, `static/js/item-list.js`, `static/js/palette.js`, `static/js/rendimiento.js`, `static/js/revision.js`, `static/js/timer.js`, `templates/_items.html`, `templates/_layout.html`, `templates/revision.html` | Lucide 0.460 (ISC) |
| `timer-off` | Quitar | `static/js/hoy.js`, `static/js/timer.js` | Lucide 0.460 (ISC) |
| `trash` | — | dinámico (nombre construido en el código) o reserva | Lucide 0.460 (ISC) |
| `trash-2` | Borrar / Papelera | `comidas/static/js/comidas.js`, `core/templating.py`, `static/js/atrasadas.js`, `static/js/backups.js`, `static/js/board.js`, `static/js/calendar.js`, `static/js/categorias.js`, `static/js/cerebro.js`, `static/js/convertir.js`, `static/js/economia.js`, `static/js/esquema.js`, `static/js/facturas.js`, `static/js/grafica.js`, `static/js/hoja.js`, `static/js/hojas.js`, `static/js/item-list.js`, `static/js/palette.js`, `static/js/papelera.js`, `static/js/plantillas.js`, `static/js/proyectos-ficha.js`, `static/js/proyectos.js`, `static/js/rendimiento.js`, `static/js/routines.js`, `static/js/rutas.js`, `static/js/rutinas.js`, `static/js/universidad.js`, `static/js/vault.js`, `templates/comidas.html`, `templates/gestion.html`, `templates/inbox.html`, `templates/papelera.html` | Lucide 0.460 (ISC) |
| `trending-down` | — | dinámico (nombre construido en el código) o reserva | Lucide 0.460 (ISC) |
| `trending-up` | — | dinámico (nombre construido en el código) o reserva | Lucide 0.460 (ISC) |
| `triangle` | — | `static/js/board.js` | Lucide 0.460 (ISC) |
| `triangle-alert` | Aviso / marcar como erróneo | `comidas/static/js/comidas.js`, `static/js/backups.js`, `static/js/cerebro.js`, `static/js/gestion.js`, `static/js/grafica.js`, `static/js/hoy.js`, `static/js/ia-ajustes.js`, `static/js/ia-flashcards.js`, `static/js/ia-notas.js`, `static/js/item-list.js`, `static/js/items.js`, `static/js/rendimiento.js`, `static/js/repos.js`, `static/js/rutas.js`, `static/js/tema-propio.js`, `static/js/tiempo-auto.js`, `static/js/ui.js`, `static/js/uni-temas.js`, `static/js/universidad.js`, `templates/backups.html` | Lucide 0.460 (ISC) |
| `trophy` | — | `static/js/registro.js` | Lucide 0.460 (ISC) |
| `type` | Texto (T o 8) | `static/js/board.js`, `static/js/hoja.js`, `templates/inbox.html` | Lucide 0.460 (ISC) |
| `underline` | Subrayado | `templates/index.html` | Lucide 0.460 (ISC) |
| `undo-2` | Deshacer, Sin sugerencias, Deshacer (Ctrl+Z) | `static/js/board.js`, `static/js/hoja.js`, `static/js/ia-notas.js`, `static/js/pdf-notas.js`, `static/js/uni-temas.js`, `static/js/universidad.js`, `templates/graph.html`, `templates/inbox.html` | Lucide 0.460 (ISC) |
| `ungroup` | Desagrupar (Ctrl+Shift+G) | `static/js/board.js` | Lucide 0.460 (ISC) |
| `unlink` | Revocar, Quitar «, Quitar del bloque | `static/js/calendario.js`, `static/js/cerebro.js`, `static/js/hoja-vinculos.js`, `static/js/item-list.js`, `static/js/rutinas.js` | Lucide 0.460 (ISC) |
| `upload` | Name, Primera subida, Subir a GitHub | `static/js/convertir.js`, `static/js/repos.js`, `templates/backups.html`, `templates/gestion.html` | Lucide 0.460 (ISC) |
| `user` | Tus datos | `static/js/universidad.js`, `templates/comidas.html` | Lucide 0.460 (ISC) |
| `users` | — | dinámico (nombre construido en el código) o reserva | Lucide 0.460 (ISC) |
| `utensils` | Todos, Comida, Platos | `comidas/static/js/comidas.js`, `static/js/economia.js`, `static/js/palette.js`, `templates/comidas.html` | Lucide 0.460 (ISC) |
| `utensils-crossed` | Comidas / franja comida | `comidas/static/js/comidas-mover.js`, `comidas/static/js/comidas.js`, `core/templating.py`, `static/js/gestion.js`, `static/js/palette.js`, `templates/comidas.html`, `templates/gestion.html`, `templates/hoy.html` | Lucide 0.460 (ISC) |
| `variable` | — | dinámico (nombre construido en el código) o reserva | Lucide 0.460 (ISC) |
| `volume-2` | — | dinámico (nombre construido en el código) o reserva | Lucide 0.460 (ISC) |
| `wallet` | Economía | `static/js/economia.js`, `static/js/hojas.js`, `templates/economia.html`, `templates/hoy.html` | Lucide 0.460 (ISC) |
| `wand-sparkles` | Sugerido, Recolocar, Dar formato | `comidas/static/js/comidas.js`, `static/js/board.js`, `static/js/cerebro.js`, `static/js/cuaderno.js`, `static/js/dar-formato.js`, `static/js/hoja.js`, `static/js/lapiz-perfecto.js`, `static/js/proyectos.js`, `static/js/rejilla.js`, `static/js/uni-temas.js`, `static/js/universidad.js`, `templates/comidas.html`, `templates/economia.html`, `templates/inbox.html`, `templates/index.html`, `templates/tareas.html`, `templates/universidad.html` | Lucide 0.460 (ISC) |
| `waypoints` | Grafo | `static/js/board.js`, `static/js/cerebro.js`, `static/js/enlaces-sugeridos.js`, `static/js/graph.js`, `templates/graph.html`, `templates/index.html` | Lucide 0.460 (ISC) |
| `wheat` | — | dinámico (nombre construido en el código) o reserva | Lucide 0.460 (ISC) |
| `wifi` | — | dinámico (nombre construido en el código) o reserva | Lucide 0.460 (ISC) |
| `wifi-off` | Sin conexión | dinámico (nombre construido en el código) o reserva | Lucide 0.460 (ISC) |
| `workflow` | Name, Mapa, Mapa (R) | `static/js/board.js`, `static/js/proyectos.js`, `static/js/tareas-vistas.js`, `static/js/tareas.js`, `templates/tareas.html` | Lucide 0.460 (ISC) |
| `wrench` | Name, Todavía en el taller, No se pudieron cargar las herramientas | `static/js/herramientas.js`, `templates/herramientas.html` | Lucide 0.460 (ISC) |
| `x` | Cerrar / quitar | `comidas/static/js/comidas-mover.js`, `comidas/static/js/comidas.js`, `static/js/atrasadas.js`, `static/js/board.js`, `static/js/buscar.js`, `static/js/calendar.js`, `static/js/calendario-dia.js`, `static/js/calendario.js`, `static/js/campos.js`, `static/js/cerebro.js`, `static/js/conflict.js`, `static/js/dar-formato.js`, `static/js/economia.js`, `static/js/enlaces-sugeridos.js`, `static/js/facturas.js`, `static/js/gestion.js`, `static/js/grafo-descubrir.js`, `static/js/graph.js`, `static/js/ia-ajustes.js`, `static/js/ia-flashcards.js`, `static/js/ia-notas.js`, `static/js/item-copy.js`, `static/js/item-list.js`, `static/js/palette.js`, `static/js/papelera.js`, `static/js/pdf-visor.js`, `static/js/plantillas.js`, `static/js/proyectos-ficha.js`, `static/js/proyectos.js`, `static/js/red.js`, `static/js/rendimiento.js`, `static/js/routines.js`, `static/js/rutas.js`, `static/js/rutinas.js`, `static/js/status.js`, `static/js/tareas-vistas.js`, `static/js/tiempo-auto.js`, `static/js/timer.js`, `static/js/ui.js`, `static/js/uni-temas.js`, `templates/_items.html`, `templates/_layout.html`, `templates/backups.html`, `templates/buscar.html`, `templates/comidas.html`, `templates/compartir.html`, `templates/gestion.html`, `templates/graph.html`, `templates/inbox.html`, `templates/index.html`, `templates/vault.html` | Lucide 0.460 (ISC) |
| `youtube` | Vídeos, Vídeos vistos, Devolver a la hoja | `static/js/compartir.js`, `static/js/palette.js`, `static/js/rutas-lienzo.js`, `static/js/rutas.js`, `static/js/vault.js`, `templates/vault.html` | Lucide 0.460 (ISC) |
| `zap` | Puntual, Corregir al instante | `static/js/contexto.js`, `static/js/lapiz-perfecto.js`, `static/js/palette.js`, `static/js/rendimiento.js` | Lucide 0.460 (ISC) |
| `zoom-in` | Acercar, Acercar (+) | `static/js/board.js`, `static/js/grafica.js`, `static/js/pdf-visor.js`, `templates/inbox.html` | Lucide 0.460 (ISC) |
| `zoom-out` | Alejar, Alejar (-), Alejar (−) | `static/js/board.js`, `static/js/grafica.js`, `static/js/pdf-visor.js`, `templates/inbox.html` | Lucide 0.460 (ISC) |
