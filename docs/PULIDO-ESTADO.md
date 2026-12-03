# Pulido final — estado (para retomar)

Inicio: 2026-11-28 19:35 · Base: `ba07db9` (main) · Informe: `docs/PULIDO-INFORME.md`.

## Cómo retomar

1. Copia previa ya hecha: `backups/pre-pulido/` (brain.db en la 30 y comidas.db en la 6, `integrity_check` ok, 152 notas,
   `manifest.json`). No repetirla.
2. Servidor de pruebas: `…/scratchpad/servir.sh` (8811, copia de `/mnt/datos/panel-maestro` en `scratchpad/datos`, sin
   puentes ni programador, sin login). Si el scratchpad se borró: copiar `{data,comidas,uploads,estudio}` de
   `/mnt/datos/panel-maestro` y quitar `data/panel-cerrojo.json`; `.env` sin secretos.
3. Barrido medible: `scratchpad/barrido.py SALIDA [--error] [--lento] [--paginas …]` (consola, desborde, nombres
   accesibles, objetivos < 24 px, letra < 12 px, elipsis sin tooltip, contraste AA) + capturas.
4. Seguir por la primera casilla sin marcar. Un commit por arreglo o grupo; sin push.

## Pantallas

- [x] Shell global y componentes (menú, barra móvil, cabecera, toasts, modales, avisos, contador, atrasadas, Ajustes, Conexiones, Ctrl+K)
- [x] Hoy
- [x] Tareas
- [x] Inbox
- [x] Calendario
- [x] Rutinas
- [x] Notas
- [x] Baúl
- [x] Universidad
- [x] Proyectos
- [x] Comidas
- [x] Economía
- [x] Revisión
- [x] Rendimiento
- [x] Grafo
- [x] Repaso
- [x] Ajustes
- [x] Copias
- [x] Conexiones
- [x] Ayuda
- [x] Buscar
- [x] Suite completa (unitarios, lint, e2e: 4 intermitentes por orden, ver informe)
- [x] Despliegue 20261129-103726-175cfb770760 y verificación sin sesión (con sesión: denegado el token)
- [x] Informe final y PROGRESS.md (informe provisional, falta despliegue)

## Notas de la sesión

- Shell: tooltips en truncados (ui.js), tokens (--accent-fg no existía), letra ≥ 12 px, paleta agrupada, Conexiones.
- Hoy: fecha corta en móvil, subtítulo, errores, esqueletos, atrasadas compactas.
- ANOTAR: Repaso, mapa de calor al 38 % → contraste < 4,5 en 5 temas (Latte 3,89).
- El modo --lento de barrido.py no retrasa; usar pant.py (retrasa fetch 4 s con un init script).
- Tareas/Inbox/Calendario: sin arreglos propios (microtextos comunes unificados en e07ab2e). ANOTAR: subgrupos vacíos
  de Ideas con «Suelta aquí…» (5 cajas vacías en Universidad).
- Rutinas: estado vacío del día. Notas: esqueleto de portada, racha «–», barra del editor con fundido.
- ANOTAR: «Borrar» (10) y «Eliminar» (7) conviven en los diálogos de confirmación.
- Baúl/Universidad/Proyectos: plural() común (5d2bfc0), pestañas móviles, título de asignatura. ANOTAR: tarjetas de
  asignatura con borde lateral de color (DESIGN.md lo prohíbe), barra «0/0 repasados» sin temas.
- Cabecera común: acciones a 2.ª línea si no caben (37b44a5). Comidas: barras alineadas, segmento móvil. Economía: −.
- e2e tras el bloque (nav, interfaz, portada, universidad, proyectos, comidas10, rutinas, atrasadas): 46 en verde.
- Revisión: registro en columnas. Rendimiento/Grafo/Repaso: sin arreglos propios aparte de cabecera y errores.
- Ajustes/Conexiones (con el shell), Copias, Ayuda: sin arreglos propios. Buscar: extractos sin [[ ]], flecha. Papelera: texto.
- Falta: revisión final con impeccable polish + web-design-guidelines, suite, despliegue, informe.
- 2026-11-28 ~23:30: límite de uso. Hecho todo el recorrido + vacío/largos/teclado; unitarios y lint en verde.
  SIGUIENTE: e2e completos → scripts/desplegar.sh → verificación solo lectura → marcar casillas.
- 2026-11-29: e2e completos, desplegado y verificado sin sesión. TERMINADO salvo el recorrido con sesión (a ojo, el usuario).
