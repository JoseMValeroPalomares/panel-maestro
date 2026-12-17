# Interfaz del panel

- Conserva los scripts clásicos y su orden de carga en las plantillas Jinja. Reutiliza
  `templates/_layout.html`, los tokens y componentes de `static/css/ds.css` y las funciones de
  `ui.js` para API, avisos, menús, diálogos e iconos. Consulta [DESIGN.md](../../DESIGN.md).
- Usa recursos locales compatibles con la CSP. Para añadir un icono Lucide edita
  `scripts/icons.txt`, ejecuta `npm run vendor` desde la raíz y revisa el diff generado.
  No edites a mano el sprite ni las bibliotecas vendorizadas.
- Escribe tareas a través de `Items` y reutiliza `ItemList.mount`. Las preferencias pasan por
  `window.Prefs` y `/api/prefs`. Mantén los atajos compatibles con la edición de texto y los
  controles táctiles. Conserva el foco y el desplazamiento de `.page-body` al repintar.
- En notas y tableros conserva la cola de guardado y la pausa ante conflictos. Cambia la versión
  solo al adoptar su contenido. Añade cada acción nueva del tablero a `actionsList()`.
  Consulta [la referencia de interacción](CLAUDE.md) para rejillas, lápiz, lienzo y autoguardado.
- Usa `Mov` de `movimiento.js` y respeta `Mov.reduce()`. Comprueba teclado, foco visible, temas,
  consola y desbordamientos a 375, 768 y 1280 px. Para lógica pura usa `tests/js/` y `npm test`.
  Para interacciones usa Playwright en `tests/e2e/`, con `test_tema.py` como referencia visual.
