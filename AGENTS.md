# Panel Maestro · Guía de desarrollo para Codex

Panel personal de notas, organización, estudio y comidas. Se usa a diario en escritorio y móvil.
Responde en español. Mantén el código, los comentarios y la interfaz en español de España, respetando
los nombres y contratos existentes. Prioriza que se pueda actuar desde la pantalla actual y evita
pedir datos que el panel ya conoce.

## Al retomar el trabajo

1. Ejecuta `git status --short --branch` y revisa los cambios relevantes. Conserva el trabajo local.
   Para recuperar el contexto, mira `git log -5 --oneline` y el final de `PLAN.md` y `PROGRESS.md`
   si están disponibles. Las tareas históricas y las aparcadas no son encargos activos.
   Si el usuario dice «sigue» sin dar otro encargo y existe el apartado «Plan activo · Referencias»
   de `PLAN.md`, léelo completo y busca la última entrada «Referencias» de `PROGRESS.md`.
   Contrasta el siguiente paso con el diff, las pruebas y las imágenes de la fase. Continúa desde la
   primera tarea pendiente, sin repetir lo ya validado. Si falta una referencia, avanza en lo independiente.
   Al cerrar una fase o interrumpirla, actualiza las casillas y el siguiente paso en el plan y deja en
   el progreso los archivos, decisiones, pruebas, fallos y bloqueos. Si el plan está cerrado, no lo reinicies.
2. Lee el `AGENTS.md` de cada área afectada, incluso si empiezas desde la raíz. Para una función
   concreta busca su nombre en el `CLAUDE.md` raíz y en el de su carpeta. Contienen el inventario
   detallado de decisiones. Contrasta los detalles con las implementaciones y las pruebas actuales.
3. Revisa los tests cercanos y sigue los patrones del módulo. Mantén la compatibilidad de la API,
   los archivos Markdown y los clientes existentes. Actualiza la documentación afectada y registra
   los hitos de una tanda en el plan y el progreso locales. Si se piden commits, uno por tarea.

## Mapa del proyecto

- Ejecuta los comandos desde la raíz. `main.py` usa `app.main.app` como raíz FastAPI y monta
  `/estudio` y `/comidas`. Registra los ciclos de vida en `combined_lifespan` con `AsyncExitStack`.
  Starlette no inicia por sí sola el ciclo de vida de una subaplicación montada.
- [Cerebro y servicios](app/AGENTS.md) incluye notas, tareas, calendario, Universidad, Proyectos,
  Baúl, economía y copias. [Comidas](comidas/AGENTS.md) tiene su propia BD y sus propios recursos.
  [Estudio](estudio/AGENTS.md) conecta el calendario y la placa. El firmware vive en
  `esp32_deskclock/`, la extensión en `EXTENSION PANEL/` y las integraciones en `scripts/desktop/`.
- [Interfaz](static/js/AGENTS.md) también sirve de guía para `templates/`, `static/css/` y la UI
  de Comidas. Lee [DESIGN.md](DESIGN.md) antes de cambiar la interfaz. Consulta `PRODUCT.md` si
  está disponible, teniendo en cuenta qué decisiones aparecen como inferidas.
- `core/` reúne configuración, autenticación, seguridad, BD, ficheros, red y plantillas.
  Conserva la autenticación de HTTP y WebSocket y la CSP. Revisa el orden de los routers y coloca
  las rutas fijas antes de las parametrizadas que podrían interceptarlas.

## Datos y entorno

- Usa datos ficticios. Deja fuera de los cambios y capturas los secretos, las BDs, notas, archivos
  subidos, logs y copias reales. Consulta `.env.example` para conocer las variables. `core/config.py`
  las lee al importar. Desactivar los puentes y el programador por sí solo no aísla los datos.
- Usa `with get_db() as conn:` de cada aplicación. Evita abrir otra conexión de escritura dentro
  de la transacción. No uses `INSERT OR REPLACE` en tablas con hijos en cascada.
- Añade migraciones versionadas y aditivas en el módulo correspondiente. Mantén la copia previa de
  `core/migrations.py` y prueba la actualización desde el esquema anterior. Nunca borres datos para
  corregir una migración. Usa `core/files.py` para escrituras atómicas.
- Respeta la papelera y la restauración de contenido manual. Revisa `core/undo.py`, `app/trash.py`
  y las copias cuando introduzcas datos persistentes.
- Para Dotfiles usa exclusivamente un clon temporal con remoto local. Mantén separado el historial
  privado de `main` de la instantánea pública que genera `scripts/publicar.sh`. Publicar, desplegar,
  reiniciar el servicio real o flashear la placa son operaciones independientes del desarrollo.

## Verificación

Usa el entorno existente. La referencia de CI es [tests.yml](.github/workflows/tests.yml)
con Python 3.14 y Node 22. Ejecuta primero las pruebas de la zona modificada y amplía según el alcance.

```bash
source venv/bin/activate
python -m pytest --ignore=tests/e2e
npm test
ruff check . && ruff format --check . && mypy
./node_modules/.bin/eslint .
python -m pytest tests/e2e
```

- `tests/conftest.py` prepara datos temporales antes de importar la aplicación. Los e2e necesitan
  Chromium de Playwright. Para inspección manual usa `PANEL_DISABLE_SCHEDULER=1 python -m scripts.demo`
  en `http://127.0.0.1:8900`. La demo es local, sin contraseña y con datos desechables.
- Ruff usa líneas de 120 y mypy comprueba `core/`. Las dependencias directas están en
  `requirements.txt`, las fijadas en `requirements.lock` y las de pruebas en `requirements-dev.txt`.
- Termina revisando el diff y `git status --short`. Indica qué comprobaste, qué falló y qué quedó sin probar.
