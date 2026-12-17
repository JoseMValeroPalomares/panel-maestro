# Cerebro y servicios

- `main.py` compone routers, arranque y trabajos programados. Evita importar desde `app.main`.
  Usa `notes_core.py` para utilidades compartidas y valida cada identificador de nota con `note_path()`.
- El Markdown de `data/notes/` manda sobre el índice de notas de SQLite. Guarda los campos nuevos
  de nota en el frontmatter, conserva los desconocidos y usa `indexer.upsert_note` para preservar
  las columnas exclusivas de la BD. Otras tablas de la misma BD contienen datos irreemplazables.
  Respeta la protección contra desapariciones masivas de `sync_notes_to_db`.
- Al guardar notas y tableros conserva el control de versiones, las respuestas 409 y el historial.
  Prueba dos clientes con versiones distintas. Cuida que el texto de notas cifradas o sensibles
  quede fuera del índice de búsqueda.
- `items.py` gestiona tareas, ideas y rutinas en `inbox`. Las casillas de las notas se sincronizan
  con `note_tasks.sync_note_items`. El Markdown determina texto, estado, orden y anidado.
  Comprueba que se conservan los metadatos al reindexar y al restaurar desde la papelera.
- Mantén en paralelo las reglas compartidas de Python y JS, especialmente enlaces
  (`tests/fixtures/enlaces.json`) y contextos (`contextos.py` y `static/js/contexto.js`).
  En Universidad accede a los documentos originales en solo lectura y guarda las anotaciones aparte.
- Para borrados recuperables devuelve `undo_token` y `undo_db`. Si añades una carpeta persistente
  revisa `backup.TREES` y prueba la ida y vuelta en `tests/test_backups.py`. Al restaurar Cerebro
  se invalida el estado del calendario para evitar propagar borrados a otros dispositivos.
- Consulta [la referencia del módulo](CLAUDE.md) para conflictos, rutinas, Dotfiles y publicación,
  y [la guía de copias](../docs/copias.md) para cambios en el formato de respaldo.
