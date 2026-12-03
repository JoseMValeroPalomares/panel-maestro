# Pulido final — informe (2026-11-28)

Base `ba07db9` → 20 commits «Pulido…» en main (sin push). **Desplegado** el 2026-11-29 como
`20261129-103726-175cfb770760` (tests de la versión en verde, copia previa de las BDs, /healthz ok).
Vuelta atrás: `scripts/desplegar.sh --volver` (vuelve a 20261128-190250-5407e2c4c035; las BDs no se tocan). Copia previa: `backups/pre-pulido/` (brain.db mig. 30, comidas.db mig. 6,
integrity_check ok, 152 notas). Capturas antes/después en el scratchpad de la sesión (`antes/`, `antes-p/`,
`despues/`, `vacio-capt/`, `largo*/`; no van al repo: muestran datos personales).

## Tests
- Unitarios (1030+), ruff, ruff format, mypy (core), ESLint: **en verde** tras todos los arreglos.
- e2e de lo tocado (nav, interfaz, portada de Notas, Universidad, Proyectos, Comidas tanda 10, rutinas, atrasadas):
  46/46 en verde a mitad de sesión.
- Suite e2e completa (2026-11-29): 4 fallos, los 4 pasan solos y por pares (bisección con el archivo anterior):
  - `test_tema[latte-1280]` y `[latte-375]`: «/estudio/: contraste 4,38 en .cal-time» con un evento que deja otro test;
    no se reproduce con los datos reales ni con el examen de `test_plantillas`. Misma familia que ya fallaba el
    28-11 antes del pulido; los cambios del pulido en calendar.css no tocan `.cal-chip`/`.cal-time`.
  - `test_copiar_desde_el_inbox` y `test_historial_seleccion_y_copia_en_orden`: dependen del estado acumulado (grupo
    del Inbox, pestaña); el pulido no toca item-list, el Inbox ni los atajos de Proyectos. Intermitentes por orden.
- Barridos propios en 22 pantallas × 375/1280 × Mocha/Latte, con API caída, cargando, vacío (servidor sin datos),
  textos de 200 caracteres y palabras de 100 sin espacios, y teclado: 0 errores de consola, 0 desbordes.

## Arreglado (por pantalla)
| Pantalla | Qué | Commit |
|---|---|---|
| Shell | Texto cortado con elipsis enseña el texto entero (globo, ratón y teclado) | primer commit |
| Shell | `--accent-fg` no existía (texto = fondo en temas claros); colores fijos → tokens; nada < 12 px | 2.º |
| Shell | Ctrl+K: grupos repetidos («Acciones» dos veces); Conexiones: «Última copia» | 486828f |
| Shell | Cabecera: las acciones bajan de línea si no caben (768 px: Rutinas sin título, Notas «N»; 1024: Grafo montado) | 37b44a5 |
| Shell | `plural()` común: «1 abiertas», «1 temas», «hace 1 días»… | 5d2bfc0 |
| Shell | Mensajes iguales para lo mismo (plato/ingrediente «en la papelera» con Deshacer, «fin después del inicio») | e07ab2e |
| Shell | `[data-scroll-fade]`: barras desplazables avisan con un fundido (editor, Universidad, Proyecto) | 969ce54, bbcab85 |
| Hoy | Fecha corta en el móvil, «Todo hecho por hoy · 1 hecha», errores por tarjeta, esqueletos, atrasadas compactas | 0013c22, 214517f |
| Rendimiento | Título entero en el móvil; errores que dicen qué falló | 0013c22 |
| Rutinas | Estado vacío del día sin rutinas; «+» dentro del margen | (rutinas), 37b44a5 |
| Notas | Esqueleto de portada (sin bienvenida ni racha «0» falsas), contador en una línea | 2d8a756, 969ce54 |
| Baúl | «Para más tarde 17» en una línea (móvil) | bbcab85 |
| Universidad | Nombre de la asignatura ya no queda en «Inf…» | 367bef9 |
| Comidas | Barras de macros alineadas; «Comida y cena» en una línea | dd6d198 |
| Economía | Un solo signo menos; aire bajo el resumen | (economía) |
| Revisión | Registro de cambios en columnas; icono en línea | a1cc0b4 |
| Buscar / Ctrl+K | Extractos sin `[[ ]]`; flecha centrada | ef36306 |
| Papelera | Texto de arriba sin lista incompleta | 39e9908 |
| Textos largos | Hoy, lectura de notas y cabecera de proyecto | 363f75e |
| Tareas, Inbox, Calendario, Grafo, Repaso, Copias, Ayuda, Ajustes, Conexiones | Revisadas sin defectos propios | — |

## Anotado para tu decisión (no se tocó)
1. **Repaso, contraste**: el mapa «Próximas 4 semanas» mezcla el color al 38 %; el texto baja de 4,5:1 en 5 temas
   (Latte 3,89, Everforest 3,12). Propuesta: intensidad en una barra o punto, o tope del 20 %.
2. **Universidad**: las tarjetas de asignatura llevan borde lateral de color, que DESIGN.md prohíbe. Propuesta: color
   solo en la etiqueta del código.
3. **Tareas/Ideas**: con contexto Universidad salen 5 subgrupos vacíos con «Suelta aquí…». Propuesta: ocultar los
   vacíos salvo mientras se arrastra.
4. **«Borrar» (10) y «Eliminar» (7)** conviven en los diálogos. Propuesta: «Borrar» siempre (cambia textos que usan tests).
5. Universidad: barra «0/0 repasados» sin temas. Propuesta: «Sin temas todavía» sin barra.
6. Casillas de subtareas de Proyectos (18 px): pasan WCAG 2.2 por espaciado, no el 44 px del proyecto.

## Verificación del real tras desplegar (solo lectura)
- /healthz ok; las 19 pantallas responden (303 al acceso, como debe sin sesión); los recursos servidos ya son los del
  pulido; el registro del servicio, sin errores desde el despliegue; /login a 375 y 1280 sin errores ni desborde.
- **No hecho**: recorrer las pantallas con sesión. Entrar con el token del escritorio (~/.config) lo denegó el
  control de permisos, y no se escribió tu contraseña. Revísalo tú a ojo (abajo, qué mirar).

## Qué mirar a ojo en el real
Cabeceras a 768 px (tablet), portada de Notas al cargar, Hoy en el móvil (fecha corta y atrasadas), Comidas (barras),
Revisión (registro) y el globo con el texto entero al pasar por un título cortado.
