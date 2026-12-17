# Estudio y dispositivos

- `/estudio/` redirige a Hoy. El navegador usa el puente autenticado `/estudio/ws`.
  Resuelve el destino en cada reconexión con `esp32_ws_url` y `core/red.py`. Evita IP fijas.
- El arranque actual en `main.py` usa `CalendarSyncBridge` de `calendar_sync.py` y el estado
  `config.CALENDAR_STATE` (por defecto `calendar_sync_v2.json`). Conserva la sincronización
  de Panel, iCloud y ESP32, las guardas ante lecturas vacías y la recuperación de borrados.
  El calendario puede funcionar con iCloud sin placa.
- `SpotifyBridge` comparte su conexión con `DiaBridge` para rutinas y pomodoro. Respeta el límite
  de clientes, las capacidades anunciadas por el firmware y la idempotencia de los mandos.
  Comprueba ambos extremos si cambia el protocolo.
- Usa `asyncio.to_thread` para llamadas bloqueantes de disco, BD, procesos o red. Prueba con dobles
  y estado temporal. Empieza por `tests/test_calendar_sync.py` para la sincronización.
- Consulta [la guía de red](../docs/red.md) y [el firmware](../esp32_deskclock/README.md).
  La referencia a `IcloudSyncBridge` en [CLAUDE.md](CLAUDE.md) describe la versión anterior.
